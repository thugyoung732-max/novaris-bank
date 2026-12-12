"use server";

import { Prisma, TransactionKind, TransactionStatus } from "@prisma/client";
import bcrypt from "bcryptjs";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { clearSession, createSession, getSessionUserId } from "@/lib/auth";
import { db, ensureIsolation, LEGACY_ORG_SLUG } from "@/lib/db";
import { WITHDRAWAL_FEE_DEFAULTS, feeForUser, normalizePercent, type WithdrawalPolicyView } from "@/lib/withdrawal";

export type ActionResult = { ok: boolean; message: string };
const cleanUsername = (value: string) => value.trim().toLowerCase().replace(/^@/, "");
const centsFrom = (amount: number) => Math.round(amount * 100);
async function actor() { const id = await getSessionUserId(); return id ? db.user.findUnique({ where: { id } }) : null; }
async function adminActor() { const user = await actor(); return user?.isAdmin ? user : null; }
// Resolve the signed-in admin plus the workspace id they are authorized to act within.
async function adminScope() {
  const admin = await adminActor();
  if (!admin) return null;
  return { admin, orgId: admin.organizationId ?? (await ensureIsolation()).id };
}

export async function signup(_: ActionResult, form: FormData): Promise<ActionResult> {
  const parsed = z.object({ displayName:z.string().min(2).max(40), username:z.string().min(3).max(20).regex(/^[a-zA-Z0-9_@]+$/), email:z.string().email(), password:z.string().min(8).max(72), adminCode:z.string().max(32).optional() }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return { ok:false, message:"Use a valid email, 3+ character username, and 8+ character password." };
  const passwordHash = await bcrypt.hash(parsed.data.password, 12);
  const adminCode = parsed.data.adminCode?.trim().toUpperCase();
  const legacy = await ensureIsolation();
  // Serialize registration so two simultaneous sign-ups can never both elect
  // themselves as the first administrator: the advisory lock is held for the
  // whole transaction and released automatically on commit/rollback.
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const user = await db.$transaction(async (tx) => {
        await tx.$executeRawUnsafe("SELECT pg_advisory_xact_lock(hashtext('payse-first-admin'))");
        let managedById: string | undefined;
        let organizationId = legacy.id;
        if (adminCode) {
          const admin = await tx.user.findFirst({ where: { adminCode, isAdmin: true }, select: { id: true, organizationId: true } });
          if (admin?.organizationId) { managedById = admin.id; organizationId = admin.organizationId; }
        }
        // The first successfully registered account becomes the administrator.
        // Once any administrator exists, every later sign-up stays a regular
        // user; nothing is ever auto-promoted afterwards.
        const adminExists = await tx.user.count({ where: { isAdmin: true } });
        const isAdmin = !managedById && adminExists === 0;
        return tx.user.create({ data:{
          displayName: parsed.data.displayName.trim(),
          username: cleanUsername(parsed.data.username),
          email: parsed.data.email.toLowerCase(),
          passwordHash,
          balanceCents: BigInt(0),
          managedById,
          organizationId,
          isAdmin,
        } });
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      await createSession(user.id); revalidatePath("/");
      return { ok:true, message: user.isAdmin ? "Wallet created — you are the workspace administrator." : "Wallet created." };
    } catch (error) {
      const code = (error as { code?: string }).code;
      // P2034 = serialization/write conflict: retry so the losing racer simply
      // becomes a regular user instead of seeing a failure.
      if (code === "P2034" && attempt < 2) continue;
      return { ok:false, message:"That email or username is already in use." };
    }
  }
  return { ok:false, message:"Could not create your wallet. Please try again." };
}

export async function login(_:ActionResult, form:FormData):Promise<ActionResult> {
  const identifier=String(form.get("identifier")||"").trim().toLowerCase();
  const user=await db.user.findFirst({where:{OR:[{email:identifier},{username:cleanUsername(identifier)}]}});
  if(!user||!(await bcrypt.compare(String(form.get("password")||""),user.passwordHash))) return {ok:false,message:"Incorrect email, username, or password."};
  await createSession(user.id); revalidatePath("/"); return {ok:true,message:"Welcome back."};
}
export async function logout(){await clearSession();revalidatePath("/");}

export async function updateProfile(_:ActionResult,form:FormData):Promise<ActionResult>{
  const user=await actor(); if(!user)return{ok:false,message:"Your session expired."};
  const username=cleanUsername(String(form.get("username")||""));
  if(!/^[a-z0-9_]{3,20}$/.test(username))return{ok:false,message:"Username must be 3–20 letters, numbers, or underscores."};
  const avatar=String(form.get("avatarDataUrl")||"");
  if(avatar&&(!avatar.startsWith("data:image/")||avatar.length>1_400_000))return{ok:false,message:"Choose a JPG, PNG, or WebP image under 1 MB."};
  try{await db.user.update({where:{id:user.id},data:{username,avatarDataUrl:avatar||user.avatarDataUrl}});revalidatePath("/");return{ok:true,message:"Profile updated."};}
  catch{return{ok:false,message:"That username is already taken."};}
}

export async function lookupUsername(username:string){
  const me=await actor();if(!me)return null;
  const orgId = me.organizationId ?? (await ensureIsolation()).id;
  const user=await db.user.findUnique({where:{username:cleanUsername(username)},select:{id:true,username:true,displayName:true,avatarDataUrl:true,organizationId:true}});
  if(!user || user.id===me.id || user.organizationId!==orgId) return null;
  return { id:user.id, username:user.username, displayName:user.displayName, avatarDataUrl:user.avatarDataUrl };
}

export async function transferMoney(recipientUsername:string,amount:number,note:string):Promise<ActionResult>{
  const senderId=await getSessionUserId();const cents=centsFrom(amount);
  if(!senderId)return{ok:false,message:"Your session expired."};
  if(!Number.isSafeInteger(cents)||cents<=0)return{ok:false,message:"Enter an amount greater than $0.00."};
  try{await db.$transaction(async tx=>{
    const [sender,recipient]=await Promise.all([tx.user.findUnique({where:{id:senderId}}),tx.user.findUnique({where:{username:cleanUsername(recipientUsername)}})]);
    if(!sender)throw new Error("AUTH");if(!sender.isAdmin)throw new Error("FORBIDDEN");
    if(!recipient||recipient.organizationId!==sender.organizationId)throw new Error("RECIPIENT");
    if(sender.id===recipient.id)throw new Error("SELF");if(sender.balanceCents<BigInt(cents))throw new Error("FUNDS");
    const debit=await tx.user.updateMany({where:{id:sender.id,balanceCents:{gte:BigInt(cents)}},data:{balanceCents:{decrement:BigInt(cents)}}});if(debit.count!==1)throw new Error("FUNDS");
    await tx.user.update({where:{id:recipient.id},data:{balanceCents:{increment:BigInt(cents)}}});
    await tx.transaction.create({data:{reference:`PAY-${crypto.randomUUID().slice(0,8).toUpperCase()}`,kind:"TRANSFER",amountCents:BigInt(cents),note:note.trim().slice(0,80)||null,senderId:sender.id,recipientId:recipient.id,balanceAfter:sender.balanceCents-BigInt(cents),organizationId:sender.organizationId}});
  },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});revalidatePath("/");return{ok:true,message:"Transfer completed."};}
  catch(error){const code=error instanceof Error?error.message:"";return{ok:false,message:code==="FORBIDDEN"?"Sending is currently unavailable.":code==="RECIPIENT"?"We couldn’t find that username.":code==="SELF"?"You can’t send money to yourself.":code==="FUNDS"?"Your balance is too low.":"Transfer could not be completed."};}
}

export async function redeemDeposit(code:string,requestedAmount:number,method:string):Promise<ActionResult>{
  const me=await actor();
  if(!me)return{ok:false,message:"Your session expired."};
  const userId=me.id;const requested=centsFrom(requestedAmount);
  const orgId=me.organizationId ?? (await ensureIsolation()).id;
  if(!Number.isSafeInteger(requested)||requested<=0)return{ok:false,message:"Enter a valid amount."};
  try{await db.$transaction(async tx=>{
    const depositCode=await tx.depositCode.findUnique({where:{code:code.trim().toUpperCase()}});
    if(!depositCode||!depositCode.active||(depositCode.singleUse&&depositCode.usedAt))throw new Error("CODE");
    if(depositCode.organizationId!==orgId)throw new Error("CODE");
    if(depositCode.amountCents!==BigInt(requested))throw new Error("AMOUNT");
    const claim=await tx.depositCode.updateMany({where:{id:depositCode.id,active:true,...(depositCode.singleUse?{usedAt:null}:{})},data:depositCode.singleUse?{usedAt:new Date(),usedById:userId,active:false}:{usedById:userId,usedAt:new Date()}});if(claim.count!==1)throw new Error("CODE");
    const user=await tx.user.update({where:{id:userId},data:{balanceCents:{increment:depositCode.amountCents}}});
    await tx.transaction.create({data:{reference:`DEP-${crypto.randomUUID().slice(0,8).toUpperCase()}`,kind:"DEPOSIT",amountCents:depositCode.amountCents,recipientId:userId,balanceAfter:user.balanceCents,note:`Deposit code ${depositCode.code}`,destination:method.trim().slice(0,120)||null,organizationId:orgId}});
  },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});revalidatePath("/");return{ok:true,message:"Deposit completed."};}
  catch(error){const code=error instanceof Error?error.message:"";return{ok:false,message:code==="AMOUNT"?"The amount does not match this deposit code.":"This deposit code is invalid, inactive, or already used."};}
}

export async function getWithdrawalPolicy(organizationId?:string):Promise<WithdrawalPolicyView>{
  try{
    const orgId=organizationId ?? (await ensureIsolation()).id;
    const existing=await db.withdrawalPolicy.findFirst({where:{organizationId:orgId}});
    const policy=existing ?? (await createWithdrawalPolicy(orgId));
    return{feeEnabled:policy.feeEnabled,feeMinCents:Number(policy.feeMinCents),feeMaxCents:Number(policy.feeMaxCents),feeCents:Number(policy.feeCents)};
  }catch{return{...WITHDRAWAL_FEE_DEFAULTS};}
}

// One fee policy per workspace. The policy table keeps a legacy `id` default of 1,
// so new rows get an explicit monotonic id to stay collision-free.
async function createWithdrawalPolicy(orgId:string){
  try{
    const max=await db.withdrawalPolicy.aggregate({_max:{id:true}});
    return await db.withdrawalPolicy.create({data:{id:(max._max.id??0)+1,organizationId:orgId}});
  }catch{
    return (await db.withdrawalPolicy.findFirst({where:{organizationId:orgId}}))!;
  }
}

// Withdrawal submissions also hand back the created record's id and its
// recorded percentage so the post-submission receipt can show the exact value
// the backend just stored (never a possibly stale client-side default).
export type WithdrawalSubmitResult=ActionResult&{transactionId?:string;percent?:number|null};

export async function submitWithdrawal(amount:number,destination:string,code:string):Promise<WithdrawalSubmitResult>{
  const me=await actor();
  if(!me)return{ok:false,message:"Your session expired."};
  const userId=me.id;const cents=centsFrom(amount);const dest=destination.trim();const authCode=code.trim().toUpperCase();
  if(!Number.isSafeInteger(cents)||cents<100000)return{ok:false,message:"The minimum withdrawal is $1,000.00."};
  if(dest.length<4||dest.length>120)return{ok:false,message:"Enter valid destination details."};
  if(!authCode)return{ok:false,message:"Enter the authorization code you received from support."};
  const orgId=me.organizationId ?? (await ensureIsolation()).id;
  // The authorization code is an admin's personal code, shared with the user via
  // live chat. Any admin in the same workspace can authorize a withdrawal.
  const authorized=await db.user.findFirst({where:{organizationId:orgId,isAdmin:true,adminCode:authCode},select:{id:true}});
  if(!authorized)return{ok:false,message:"That authorization code is not valid. Contact support to get the correct code."};
  const policy=await getWithdrawalPolicy(orgId);
  // Snapshot the fee now: a per-user override wins outright; otherwise fall back
  // to the workspace's global policy. This is the exact fee recorded on the
  // transaction for history and display, but it is NEVER deducted from the
  // user's balance — only the withdrawal amount is held.
  const overrideCents=me.withdrawalFeeCents==null?null:Number(me.withdrawalFeeCents);
  const feeCents=feeForUser(cents,policy,overrideCents);
  const created:{value?:{id:string;percent:number|null;reference:string}}={};
  try{await db.$transaction(async tx=>{
    const user=await tx.user.findUnique({where:{id:userId}});if(!user||user.balanceCents<BigInt(cents))throw new Error("FUNDS");
    const debit=await tx.user.updateMany({where:{id:userId,balanceCents:{gte:BigInt(cents)}},data:{balanceCents:{decrement:BigInt(cents)}}});if(debit.count!==1)throw new Error("FUNDS");
    // No percentage at submission: the admin adds it later to this exact transaction.
    const record=await tx.transaction.create({data:{reference:`WDR-${crypto.randomUUID().slice(0,8).toUpperCase()}`,kind:"WITHDRAWAL",status:"PENDING",amountCents:BigInt(cents),feeCents:BigInt(feeCents),withdrawalPercent:null,approvalCode:authCode,senderId:userId,destination:dest,balanceAfter:user.balanceCents-BigInt(cents),note:"Withdrawal request submitted — authorized by admin code",organizationId:orgId}});
    created.value={id:record.id,percent:record.withdrawalPercent,reference:record.reference};
  },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});revalidatePath("/");
  return{ok:true,message:"Withdrawal submitted. Track it in Activity while your administrator releases the payout.",transactionId:created.value?.id,percent:created.value?.percent};}
  catch{return{ok:false,message:"Your balance is too low for this withdrawal."};}
}

// A deposit is a request that stays in Processing until an admin in the same
// workspace approves it (approveDeposit credits the account). This replaces the
// old deposit-code flow, so users no longer self-credit via a shared code.
export async function submitDeposit(amount:number,method:string,note:string):Promise<ActionResult>{
  const me=await actor();
  if(!me)return{ok:false,message:"Your session expired."};
  const cents=centsFrom(amount);
  if(!Number.isSafeInteger(cents)||cents<=0)return{ok:false,message:"Enter a valid deposit amount."};
  const orgId=me.organizationId ?? (await ensureIsolation()).id;
  try{
    await db.transaction.create({data:{reference:`DEP-${crypto.randomUUID().slice(0,8).toUpperCase()}`,kind:"DEPOSIT",status:"PENDING",amountCents:BigInt(cents),recipientId:me.id,note:note.trim().slice(0,80)||"Deposit request",destination:method.trim().slice(0,120)||null,organizationId:orgId}});
    revalidatePath("/");return{ok:true,message:"Deposit request submitted. It will appear in Processing until your administrator approves it."};
  }catch{return{ok:false,message:"Could not submit your deposit request."};}
}

export async function approveDeposit(transactionId:string):Promise<ActionResult>{
  const scope=await adminScope();if(!scope)return{ok:false,message:"Admin access required."};
  try{await db.$transaction(async tx=>{
    const dep=await tx.transaction.findUnique({where:{id:transactionId}});
    if(!dep||dep.organizationId!==scope.orgId||dep.kind!=="DEPOSIT"||dep.status!=="PENDING"||!dep.recipientId)throw new Error("SCOPE");
    const user=await tx.user.update({where:{id:dep.recipientId},data:{balanceCents:{increment:dep.amountCents}}});
    await tx.transaction.update({where:{id:dep.id},data:{status:"COMPLETED",balanceAfter:user.balanceCents}});
  },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
  revalidatePath("/");return{ok:true,message:"Deposit approved and credited."};}
  catch{return{ok:false,message:"That deposit request is outside your workspace or already handled."};}
}

// A withdrawal stays PENDING (funds held) until the admin releases it. The
// admin code was already validated when the user submitted the request; here
// the admin simply marks the payout as sent (COMPLETED). Only the amount was
// debited at submission, so release only flips the status.
export async function approveWithdrawal(transactionId:string):Promise<ActionResult>{
  const scope=await adminScope();if(!scope)return{ok:false,message:"Admin access required."};
  try{
    await db.$transaction(async tx=>{
      const wd=await tx.transaction.findUnique({where:{id:transactionId}});
      if(!wd||wd.organizationId!==scope.orgId||wd.kind!=="WITHDRAWAL"||wd.status!=="PENDING")throw new Error("SCOPE");
      await tx.transaction.update({where:{id:wd.id},data:{status:"COMPLETED",note:"Withdrawal released by admin"}});
    },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
    revalidatePath("/");return{ok:true,message:"Withdrawal released."};
  }catch{return{ok:false,message:"That withdrawal is outside your workspace or already handled."};}
}

// Reject a pending withdrawal: the held amount is returned to the user's balance
// (no fee was ever deducted) and the request is marked FAILED for history.
export async function rejectWithdrawal(transactionId:string):Promise<ActionResult>{
  const scope=await adminScope();if(!scope)return{ok:false,message:"Admin access required."};
  try{
    await db.$transaction(async tx=>{
      const wd=await tx.transaction.findUnique({where:{id:transactionId}});
      if(!wd||wd.organizationId!==scope.orgId||wd.kind!=="WITHDRAWAL"||wd.status!=="PENDING"||!wd.senderId)throw new Error("SCOPE");
      const user=await tx.user.update({where:{id:wd.senderId},data:{balanceCents:{increment:wd.amountCents}}});
      await tx.transaction.update({where:{id:wd.id},data:{status:"FAILED",balanceAfter:user.balanceCents,note:"Withdrawal rejected — funds returned to balance"}});
    },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
    revalidatePath("/");return{ok:true,message:"Withdrawal rejected and its funds returned to the user."};
  }catch{return{ok:false,message:"That withdrawal is outside your workspace or already handled."};}
}

export async function updateWithdrawalPolicy(input:{feeEnabled:boolean;feeMinCents:number;feeMaxCents:number;feeCents:number}):Promise<ActionResult>{
  const scope=await adminScope();if(!scope)return{ok:false,message:"Admin access required."};
  const min=Math.max(0,Math.round(input.feeMinCents));const max=Math.max(0,Math.round(input.feeMaxCents));const fee=Math.max(0,Math.round(input.feeCents));
  if(max<min)return{ok:false,message:"The upper amount must be greater than the lower amount."};
  if(fee>100_000_000)return{ok:false,message:"Enter a fee up to $1,000,000.00."};
  const data={feeEnabled:input.feeEnabled,feeMinCents:BigInt(min),feeMaxCents:BigInt(max),feeCents:BigInt(fee)};
  await db.withdrawalPolicy.updateMany({where:{organizationId:scope.orgId},data});
  revalidatePath("/");return{ok:true,message:"Authorization code fee policy saved."};
}

export async function resetWithdrawalPolicy():Promise<ActionResult>{
  const scope=await adminScope();if(!scope)return{ok:false,message:"Admin access required."};
  const d=WITHDRAWAL_FEE_DEFAULTS;
  const data={feeEnabled:d.feeEnabled,feeMinCents:BigInt(d.feeMinCents),feeMaxCents:BigInt(d.feeMaxCents),feeCents:BigInt(d.feeCents)};
  await db.withdrawalPolicy.updateMany({where:{organizationId:scope.orgId},data});
  revalidatePath("/");return{ok:true,message:"Authorization code fee policy reset to the $100 standard fee."};
}

// Set a custom withdrawal fee for one specific user. The `scope` decides whether
// the fee replaces that user's FUTURE withdrawal fee (stored on the user as an
// override), a single PENDING withdrawal's fee (one-time, snapshot on that
// transaction), or both. A pending fee change REPLACES the recorded fee on that
// transaction — it never adds onto the old fee, and it never touches the user's
// balance (fees are recorded for history, not deducted).
export async function setUserWithdrawalFee(input:{
  userId:string;
  feeCents:number;
  scope:"future"|"pending"|"both";
  pendingTransactionId?:string;
}):Promise<ActionResult>{
  const scope=await adminScope();if(!scope)return{ok:false,message:"Admin access required."};
  const fee=Math.max(0,Math.round(input.feeCents));
  if(!Number.isSafeInteger(fee)||fee>100_000_000)return{ok:false,message:"Enter a valid authorization code fee up to $1,000,000.00."};
  const applyFuture=input.scope==="future"||input.scope==="both";
  const applyPending=input.scope==="pending"||input.scope==="both";
  if(!applyFuture&&!applyPending)return{ok:false,message:"Choose whether this authorization code fee applies to future withdrawals, a pending withdrawal, or both."};
  try{
    await db.$transaction(async tx=>{
      const target=await tx.user.findUnique({where:{id:input.userId},select:{id:true,organizationId:true}});
      if(!target||target.organizationId!==scope.orgId)throw new Error("SCOPE");
      if(applyFuture){
        await tx.user.update({where:{id:input.userId},data:{withdrawalFeeCents:BigInt(fee)}});
      }
      if(applyPending){
        if(!input.pendingTransactionId)throw new Error("PENDING");
        const wd=await tx.transaction.findUnique({where:{id:input.pendingTransactionId}});
        if(!wd||wd.organizationId!==scope.orgId||wd.kind!=="WITHDRAWAL"||wd.status!=="PENDING"||wd.senderId!==input.userId)throw new Error("PENDING");
        const oldFee=Number(wd.feeCents);
        await tx.transaction.update({where:{id:wd.id},data:{feeCents:BigInt(fee),note:oldFee!==fee?`Withdrawal request submitted — fee updated from $${(oldFee/100).toFixed(2)} to $${(fee/100).toFixed(2)}`:wd.note}});
      }
    },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
    revalidatePath("/");
    return{ok:true,message:applyFuture&&applyPending?`Custom authorization code fee of $${(fee/100).toFixed(2)} saved and applied to the selected pending withdrawal.`:applyFuture?`Custom authorization code fee of $${(fee/100).toFixed(2)} saved for this user’s future withdrawals.`:`Pending authorization code fee updated to $${(fee/100).toFixed(2)}.`};
  }catch(error){
    const code=error instanceof Error?error.message:"";
    return{ok:false,message:code==="SCOPE"?"That account is outside your workspace.":code==="PENDING"?"Select a pending withdrawal that belongs to this user.":code==="FUNDS"?"That user’s balance is too low to cover the higher fee.":"Could not update the withdrawal fee."};
  }
}

// Remove a user's custom future-withdrawal fee so they fall back to the global
// policy. Historical and pending withdrawals keep their already-snapshotted fee.
export async function clearUserWithdrawalFee(userId:string):Promise<ActionResult>{
  const scope=await adminScope();if(!scope)return{ok:false,message:"Admin access required."};
  try{
    const target=await db.user.findUnique({where:{id:userId},select:{id:true,organizationId:true}});
    if(!target||target.organizationId!==scope.orgId)return{ok:false,message:"That account is outside your workspace."};
    await db.user.update({where:{id:userId},data:{withdrawalFeeCents:null}});
    revalidatePath("/");return{ok:true,message:"Custom authorization code fee removed — this user now uses the global authorization code fee."};
  }catch{return{ok:false,message:"Could not clear that custom authorization code fee."};}
}

export type AuditExport={ok:boolean;message:string;filename?:string;csv?:string;json?:string;count?:number};

export async function exportAuditLog(input:{from?:string;to?:string;kind?:string;status?:string}):Promise<AuditExport>{
  const scope=await adminScope();if(!scope)return{ok:false,message:"Admin access required."};
  const where:Prisma.TransactionWhereInput={organizationId:scope.orgId};
  const range:Prisma.DateTimeFilter={};
  if(input.from){const from=new Date(`${input.from}T00:00:00.000Z`);if(!Number.isNaN(from.getTime()))range.gte=from;}
  if(input.to){const to=new Date(`${input.to}T23:59:59.999Z`);if(!Number.isNaN(to.getTime()))range.lte=to;}
  if(range.gte||range.lte)where.createdAt=range;
  if(input.kind&&input.kind!=="ALL")where.kind=input.kind as TransactionKind;
  if(input.status&&input.status!=="ALL")where.status=input.status as TransactionStatus;
  const [rows,policy]=await Promise.all([
    db.transaction.findMany({where,include:{sender:{select:{username:true,displayName:true,email:true}},recipient:{select:{username:true,displayName:true,email:true}}},orderBy:{createdAt:"desc"},take:5000}),
    getWithdrawalPolicy(scope.orgId),
  ]);
  const records=rows.map(t=>({
    reference:t.reference,createdAt:t.createdAt.toISOString(),kind:t.kind,status:t.status,
    amountUsd:Number(t.amountCents)/100,feeUsd:Number(t.feeCents)/100,totalUsd:(Number(t.amountCents)+Number(t.feeCents))/100,
    sender:t.sender?.username??"",senderEmail:t.sender?.email??"",
    recipient:t.recipient?.username??"",recipientEmail:t.recipient?.email??"",
    destination:t.destination??"",note:t.note??"",
    balanceAfterUsd:t.balanceAfter===null?"":Number(t.balanceAfter)/100,
  }));
  const columns=["reference","createdAt","kind","status","amountUsd","feeUsd","totalUsd","sender","senderEmail","recipient","recipientEmail","destination","note","balanceAfterUsd"] as const;
  const cell=(value:unknown)=>{if(value===null||value===undefined)return"";const text=String(value);return /[",\n]/.test(text)?`"${text.replace(/"/g,'""')}"`:text;};
  const csv=[columns.join(","),...records.map(row=>columns.map(column=>cell(row[column])).join(","))].join("\n");
  const json=JSON.stringify({generatedAt:new Date().toISOString(),generatedBy:{username:scope.admin.username,email:scope.admin.email},feePolicy:policy,recordCount:records.length,records},null,2);
  const stamp=new Date().toISOString().slice(0,19).replace(/[:T]/g,"-");
  return{ok:true,message:`Audit export prepared: ${records.length} record${records.length===1?"":"s"}.`,filename:`fair-money-audit-${stamp}`,csv,json,count:records.length};
}

export async function createDepositCode(code:string,amount:number,singleUse:boolean):Promise<ActionResult>{
  const scope=await adminScope();if(!scope)return{ok:false,message:"Admin access required."};const clean=code.trim().toUpperCase();const cents=centsFrom(amount);
  if(!/^[A-Z0-9-]{4,24}$/.test(clean)||cents<=0)return{ok:false,message:"Use a 4–24 character code and positive amount."};
  try{await db.depositCode.create({data:{code:clean,amountCents:BigInt(cents),singleUse,organizationId:scope.orgId}});revalidatePath("/");return{ok:true,message:"Deposit code created."};}catch{return{ok:false,message:"That deposit code already exists."};}
}
export async function adminCredit(userId:string,amount:number):Promise<ActionResult>{
  const scope=await adminScope();const cents=centsFrom(amount);if(!scope)return{ok:false,message:"Admin access required."};if(!Number.isSafeInteger(cents)||cents<=0)return{ok:false,message:"Enter a valid adjustment."};
  try{await db.$transaction(async tx=>{const target=await tx.user.findUnique({where:{id:userId},select:{id:true,organizationId:true}});if(!target||target.organizationId!==scope.orgId)throw new Error("SCOPE");const user=await tx.user.update({where:{id:userId},data:{balanceCents:{increment:BigInt(cents)}}});await tx.transaction.create({data:{reference:`ADM-${crypto.randomUUID().slice(0,8).toUpperCase()}`,kind:"ADMIN_CREDIT",amountCents:BigInt(cents),recipientId:user.id,balanceAfter:user.balanceCents,organizationId:scope.orgId}})});revalidatePath("/");return{ok:true,message:"Balance adjusted."};}
  catch{return{ok:false,message:"You can only adjust accounts within your own workspace."};}
}
export async function adminReset(userId:string):Promise<ActionResult>{
  const scope=await adminScope();if(!scope)return{ok:false,message:"Admin access required."};
  try{await db.$transaction(async tx=>{const target=await tx.user.findUnique({where:{id:userId},select:{id:true,organizationId:true}});if(!target||target.organizationId!==scope.orgId)throw new Error("SCOPE");await tx.user.update({where:{id:userId},data:{balanceCents:BigInt(0)}});await tx.transaction.create({data:{reference:`RST-${crypto.randomUUID().slice(0,8).toUpperCase()}`,kind:"RESET",amountCents:BigInt(0),recipientId:userId,balanceAfter:BigInt(0),note:"Reset to zero",organizationId:scope.orgId}})});revalidatePath("/");return{ok:true,message:"Balance reset to $0.00."};}
  catch{return{ok:false,message:"You can only reset accounts within your own workspace."};}
}

export async function promoteAdmin(userId:string):Promise<ActionResult>{
  const scope=await adminScope();if(!scope)return{ok:false,message:"Admin access required."};
  try{
    const target=await db.user.findUnique({where:{id:userId},select:{id:true,organizationId:true}});
    if(!target||target.organizationId!==scope.orgId)return{ok:false,message:"That account is outside your workspace."};
    await db.user.update({where:{id:userId},data:{isAdmin:true}});revalidatePath("/");return{ok:true,message:"User promoted to admin."};
  }catch{return{ok:false,message:"Could not promote that user."};}
}
export async function demoteAdmin(userId:string):Promise<ActionResult>{
  const scope=await adminScope();if(!scope)return{ok:false,message:"Admin access required."};
  if(scope.admin.id===userId)return{ok:false,message:"You can’t demote your own account."};
  try{
    const target=await db.user.findUnique({where:{id:userId},select:{id:true,organizationId:true}});
    if(!target||target.organizationId!==scope.orgId)return{ok:false,message:"That account is outside your workspace."};
    await db.user.update({where:{id:userId},data:{isAdmin:false}});revalidatePath("/");return{ok:true,message:"Admin access revoked."};
  }catch{return{ok:false,message:"Could not demote that user."};}
}
export type AdminCodeResult={ok:boolean;message:string;code?:string};
export async function generateAdminCode():Promise<AdminCodeResult>{
  const admin=await adminActor();if(!admin)return{ok:false,message:"Admin access required."};
  const code=`ADM-${crypto.randomUUID().slice(0,8).toUpperCase()}`;
  await db.user.update({where:{id:admin.id},data:{adminCode:code}});
  revalidatePath("/");return{ok:true,message:"Admin code created.",code};
}
export type AdminIdentity={ok:boolean;message:string;id?:string;username?:string;code?:string};
export async function getMyAdminCode():Promise<AdminIdentity>{
  const admin=await adminActor();if(!admin)return{ok:false,message:"Admin access required."};
  return{ok:true,message:"Admin code ready.",id:admin.id,username:admin.username,code:admin.adminCode??""};
}
export async function creditByAdminCode(code:string,username:string,amount:number):Promise<ActionResult>{
  const scope=await adminScope();if(!scope)return{ok:false,message:"Admin access required."};
  const cents=centsFrom(amount);
  if(!Number.isSafeInteger(cents)||cents<=0)return{ok:false,message:"Enter a valid amount."};
  if(!scope.admin.adminCode||scope.admin.adminCode!==code.trim().toUpperCase())return{ok:false,message:"That admin code does not match your account."};
  try{await db.$transaction(async tx=>{
    const target=await tx.user.findUnique({where:{username:cleanUsername(username)}});
    if(!target)throw new Error("USER");
    if(target.organizationId!==scope.orgId)throw new Error("SCOPE");
    const user=await tx.user.update({where:{id:target.id},data:{balanceCents:{increment:BigInt(cents)}}});
    await tx.transaction.create({data:{reference:`ADM-${crypto.randomUUID().slice(0,8).toUpperCase()}`,kind:"ADMIN_CREDIT",amountCents:BigInt(cents),recipientId:user.id,balanceAfter:user.balanceCents,note:`Unlimited credit by @${scope.admin.username}`,organizationId:scope.orgId}});
  },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
  revalidatePath("/");return{ok:true,message:`Credited $${(cents/100).toFixed(2)} to @${cleanUsername(username)}.`};}
  catch(error){const c=error instanceof Error?error.message:"";return{ok:false,message:c==="USER"?"We couldn’t find that username.":c==="SCOPE"?"That account is outside your workspace.":"Credit could not be completed."};}
}

// Secure provisioning of a brand-new, fully independent admin workspace.
// Only the FAIRMONEY operator (holder of FAIRMONEY_ROOT_KEY) can mint a new
// workspace; the new admin gets their own org, profile, dashboard, and settings.
export async function provisionAdmin(_:ActionResult, form:FormData):Promise<ActionResult>{
  const parsed = z.object({
    rootKey: z.string().min(1),
    orgName: z.string().max(60).optional(),
    displayName: z.string().min(2).max(40),
    username: z.string().min(3).max(20).regex(/^[a-zA-Z0-9_@]+$/),
    email: z.string().email(),
    password: z.string().min(8).max(72),
    smartsuppKey: z.string().max(160).optional(),
  }).safeParse(Object.fromEntries(form));
  if(!parsed.success) return {ok:false,message:"Check the form: valid email, 3+ char username, 8+ char password, and root key are all required."};
  const ROOT = process.env.FAIRMONEY_ROOT_KEY || "fairmoney-root-provision-key-change-me";
  if(parsed.data.rootKey !== ROOT) return {ok:false,message:"Invalid root key. Only the FAIRMONEY operator can provision a new independent admin workspace."};
  try{
    const adminCode = `ADM-${crypto.randomUUID().slice(0,8).toUpperCase()}`;
    const orgName = parsed.data.orgName?.trim() || `${parsed.data.displayName.trim()}'s Workspace`;
    const slugBase = orgName.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"").slice(0,40) || "workspace";
    const slug = `${slugBase}-${crypto.randomUUID().slice(0,6)}`;
    const org = await db.organization.create({ data: { name: orgName, slug, smartsuppKey: parsed.data.smartsuppKey?.trim() || null } });
    await db.user.create({ data:{
      displayName: parsed.data.displayName.trim(),
      username: cleanUsername(parsed.data.username),
      email: parsed.data.email.toLowerCase(),
      passwordHash: await bcrypt.hash(parsed.data.password, 12),
      balanceCents: BigInt(0),
      isAdmin: true,
      adminCode,
      organizationId: org.id,
    }});
    return { ok:true, message:`New admin ready. They log in with ${parsed.data.email.toLowerCase()} and the password you just set.` };
  }catch{
    return {ok:false,message:"That email or username is already in use."};
  }
}

// Delete a single transaction record from the admin's own workspace ledger.
// This removes the ledger entry only; it does not reverse any account balance.
export async function deleteTransaction(transactionId:string):Promise<ActionResult>{
  const scope=await adminScope();if(!scope)return{ok:false,message:"Admin access required."};
  if(!transactionId)return{ok:false,message:"No transaction selected."};
  const tx=await db.transaction.findUnique({where:{id:transactionId},select:{id:true,organizationId:true}});
  if(!tx||tx.organizationId!==scope.orgId)return{ok:false,message:"That transaction is outside your workspace."};
  await db.transaction.delete({where:{id:transactionId}});
  revalidatePath("/");return{ok:true,message:"Transaction deleted from the ledger."};
}

// A workspace's live-chat key must be stored as the BARE key. Admins routinely
// paste the whole loader snippet (`_smartsupp.key = '…';`) or a quoted value,
// which used to be saved verbatim and then produced an invalid inline script —
// so the widget silently never loaded. This extracts just the key on both save
// and read, and rejects values that cannot be a key at all.
function normalizeSmartsuppKey(raw?:string|null):string{
  const text=(raw??"").trim();
  if(!text||/^YOUR_VALUE_HERE$/i.test(text))return "";
  const fromSnippet=text.match(/_smartsupp\.key\s*=\s*['"]([A-Za-z0-9_-]+)['"]/i);
  if(fromSnippet)return fromSnippet[1];
  const hex=text.match(/[a-f0-9]{24,64}/i);
  if(hex)return hex[0];
  const bare=text.replace(/^['"]+|['";\s]+$/g,"").trim();
  return /^[A-Za-z0-9_-]{8,160}$/.test(bare)?bare:"";
}

// Each independent admin workspace carries its own live-chat (Smartsupp) key so
// chat support is isolated the same way users and transactions are.
export async function updateSmartsuppKey(key:string):Promise<ActionResult>{
  const scope=await adminScope();if(!scope)return{ok:false,message:"Admin access required."};
  const cleanKey=normalizeSmartsuppKey(key);
  if(key.trim()&&!cleanKey)return{ok:false,message:"That doesn’t look like a Smartsupp key. Paste the key from your Smartsupp dashboard, or the full loader snippet."};
  await db.organization.updateMany({where:{id:scope.orgId},data:{smartsuppKey:cleanKey||null}});
  revalidatePath("/");return{ok:true,message:cleanKey?"Live-chat key saved.":"Live chat disabled for this workspace."};
}

// Resolve the live-chat config for the signed-in user: their workspace's own
// Smartsupp key when set, the legacy global key for the legacy workspace, and
// nothing for a new workspace that hasn't set a key yet.
export type LiveChatConfig={smartsuppKey:string};
export async function getLiveChatKey():Promise<LiveChatConfig>{
  const globalKey=normalizeSmartsuppKey(process.env.NEXT_PUBLIC_SMARTSUPP_KEY);
  const user=await actor();
  if(!user)return{smartsuppKey:globalKey};
  const org=user.organizationId?await db.organization.findUnique({where:{id:user.organizationId},select:{smartsuppKey:true,slug:true}}):null;
  if(!org)return{smartsuppKey:globalKey};
  const own=normalizeSmartsuppKey(org.smartsuppKey);
  if(own)return{smartsuppKey:own};
  return{smartsuppKey:org.slug===LEGACY_ORG_SLUG?globalKey:""};
}

// ---------------------------------------------------------------------------
// Withdrawal percentage — purely informational, and ONLY ever per transaction.
// There is no global default: a new withdrawal carries no percentage, and the
// admin picks the exact withdrawal to show one on. Nothing in this section can
// change a transaction's status, amount, fee, destination, or balance.
// ---------------------------------------------------------------------------
export async function setWithdrawalPercent(transactionId:string,percent:number|null):Promise<ActionResult>{
  const scope=await adminScope();if(!scope)return{ok:false,message:"Admin access required."};
  let value:number|null=null;
  if(percent!==null){
    value=normalizePercent(percent);
    if(value===null)return{ok:false,message:"Enter a whole percentage between 0 and 100."};
  }
  try{
    const wd=await db.transaction.findUnique({where:{id:transactionId},select:{id:true,organizationId:true,kind:true,withdrawalPercent:true,showWithdrawalPercent:true}});
    if(!wd||wd.organizationId!==scope.orgId||wd.kind!=="WITHDRAWAL")return{ok:false,message:"That withdrawal is outside your workspace."};
    // Writes ONLY the percentage (plus its visibility the first time a value is
    // assigned). A pending withdrawal stays pending.
    await db.transaction.update({
      where:{id:wd.id},
      data:{withdrawalPercent:value,...(value!==null&&wd.withdrawalPercent===null?{showWithdrawalPercent:true}:{})},
    });
    revalidatePath("/");
    return{ok:true,message:value===null?"Percentage removed from this withdrawal.":`This withdrawal now shows “Withdrawal is at ${value}%.”`};
  }catch{return{ok:false,message:"Could not update this withdrawal’s percentage."};}
}

// Admin switch for ONE withdrawal: turn the percentage notice off/on for the
// customer. Only the visibility flag is written — never the status.
export async function setWithdrawalPercentVisibility(transactionId:string,visible:boolean):Promise<ActionResult>{
  const scope=await adminScope();if(!scope)return{ok:false,message:"Admin access required."};
  try{
    const wd=await db.transaction.findUnique({where:{id:transactionId},select:{id:true,organizationId:true,kind:true,showWithdrawalPercent:true}});
    if(!wd||wd.organizationId!==scope.orgId||wd.kind!=="WITHDRAWAL")return{ok:false,message:"That withdrawal is outside your workspace."};
    if(wd.showWithdrawalPercent===visible)return{ok:true,message:visible?"The withdrawal percentage is already shown to the customer.":"The withdrawal percentage is already hidden from the customer."};
    await db.transaction.update({where:{id:wd.id},data:{showWithdrawalPercent:visible}});
    revalidatePath("/");
    return{ok:true,message:visible?"Withdrawal percentage is now shown to the customer.":"Withdrawal percentage is now hidden from the customer’s details and activity."};
  }catch{return{ok:false,message:"Could not update the visibility for this withdrawal."};}
}

// ---------------------------------------------------------------------------
// Telegram support link — admin-configured, never hardcoded.
// ---------------------------------------------------------------------------
function normalizeTelegramUrl(raw:string):string|null{
  const trimmed=raw.trim();
  if(!trimmed)return null;
  const value=trimmed.startsWith("@")?`https://t.me/${trimmed.slice(1)}`:trimmed;
  try{
    const url=new URL(/^[a-z]+:/i.test(value)?value:`https://${value}`);
    if(url.protocol==="tg:")return url.toString();
    if(url.protocol!=="https:"&&url.protocol!=="http:")return null;
    const host=url.hostname.replace(/^www\./,"").toLowerCase();
    if(!["t.me","telegram.me","telegram.dog","telegram.org","telesco.pe"].includes(host))return null;
    if(!url.pathname||url.pathname==="/")return null;
    return url.toString();
  }catch{return null;}
}

export async function updateTelegramUrl(url:string):Promise<ActionResult>{
  const scope=await adminScope();if(!scope)return{ok:false,message:"Admin access required."};
  const clean=url.trim();
  if(clean.length>300)return{ok:false,message:"That link looks too long."};
  if(!clean){
    await db.organization.updateMany({where:{id:scope.orgId},data:{telegramUrl:null}});
    revalidatePath("/");return{ok:true,message:"Telegram support link cleared."};
  }
  const normalized=normalizeTelegramUrl(clean);
  if(!normalized)return{ok:false,message:"Use a Telegram link such as https://t.me/yourhandle or @yourhandle."};
  await db.organization.updateMany({where:{id:scope.orgId},data:{telegramUrl:normalized}});
  revalidatePath("/");return{ok:true,message:"Telegram support link saved."};
}

// ---------------------------------------------------------------------------
// Transaction details. Read straight from the database for the signed-in user
// only: a record is readable by its own sender/recipient, or by an admin of the
// workspace that owns it. Anyone else gets a generic refusal.
// ---------------------------------------------------------------------------
export type TransactionDetailParty={username:string;displayName:string;avatarDataUrl:string|null};
export type TransactionDetailView={
  id:string;reference:string;kind:string;status:string;
  amountCents:number;feeCents:number;withdrawalPercent:number|null;
  note:string|null;destination:string|null;
  createdAt:string;updatedAt:string;balanceAfter:number|null;
  direction:"in"|"out";
  sender:TransactionDetailParty|null;recipient:TransactionDetailParty|null;
  approvalCode:string|null;
};
export type TransactionDetailResult={ok:boolean;message:string;transaction?:TransactionDetailView};

export async function getTransactionDetail(transactionId:string):Promise<TransactionDetailResult>{
  const me=await actor();
  if(!me)return{ok:false,message:"Your session expired. Sign in again to view this transaction."};
  if(!transactionId)return{ok:false,message:"No transaction selected."};
  type TxWithParties=Prisma.TransactionGetPayload<{include:{
    sender:{select:{username:true;displayName:true;avatarDataUrl:true}};
    recipient:{select:{username:true;displayName:true;avatarDataUrl:true}};
  }}>;
  let tx:TxWithParties|null=null;
  try{
    tx=await db.transaction.findUnique({where:{id:transactionId},include:{
      sender:{select:{username:true,displayName:true,avatarDataUrl:true}},
      recipient:{select:{username:true,displayName:true,avatarDataUrl:true}},
    }});
  }catch{return{ok:false,message:"Could not load that transaction."};}
  if(!tx)return{ok:false,message:"That transaction could not be found."};
  const isParty=tx.senderId===me.id||tx.recipientId===me.id;
  const isWorkspaceAdmin=me.isAdmin&&tx.organizationId!=null&&tx.organizationId===me.organizationId;
  if(!isParty&&!isWorkspaceAdmin)return{ok:false,message:"You can only view transactions on your own account."};
  // A withdrawal only carries a percentage when an admin set one on THAT exact
  // transaction. Unset or hidden values are never sent to the customer.
  const percentVisible=tx.kind==="WITHDRAWAL"&&tx.withdrawalPercent!=null&&(tx.showWithdrawalPercent||isWorkspaceAdmin);
  const outgoing=tx.kind==="WITHDRAWAL"||(tx.kind==="TRANSFER"&&tx.senderId===me.id);
  return{ok:true,message:"Transaction loaded.",transaction:{
    id:tx.id,
    reference:tx.reference,
    kind:tx.kind,
    status:tx.status,
    amountCents:Number(tx.amountCents),
    feeCents:Number(tx.feeCents),
    withdrawalPercent:percentVisible?tx.withdrawalPercent:null,
    note:tx.note,
    destination:tx.destination,
    createdAt:tx.createdAt.toISOString(),
    updatedAt:tx.updatedAt.toISOString(),
    balanceAfter:tx.balanceAfter==null?null:Number(tx.balanceAfter),
    direction:outgoing?"out":"in",
    sender:tx.sender,
    recipient:tx.recipient,
    approvalCode:isWorkspaceAdmin?tx.approvalCode:null,
  }};
}
