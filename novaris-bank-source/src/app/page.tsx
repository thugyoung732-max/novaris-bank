import React from 'react';
import type { Metadata } from "next";

import { getSessionUserId } from "@/lib/auth";
import { getWithdrawalPolicy } from "@/app/actions";
import { db, ensureIsolation } from "@/lib/db";
import { AuthScreen } from "@/components/auth-screen";
import { WalletApp } from "@/components/wallet-app";

const serializeUser=(u:{id:string;username:string;displayName:string;email:string;avatarDataUrl:string|null;balanceCents:bigint;withdrawalFeeCents:bigint|null;withdrawalFeeName:string|null;withdrawalFeeReason:string|null;isAdmin:boolean;adminCode:string|null;managedById:string|null;organizationId:string|null;organization?:{id:string;name:string;smartsuppKey:string|null;telegramUrl:string|null}|null})=>({id:u.id,username:u.username,displayName:u.displayName,email:u.email,avatarDataUrl:u.avatarDataUrl,balanceCents:Number(u.balanceCents),withdrawalFeeCents:u.withdrawalFeeCents==null?null:Number(u.withdrawalFeeCents),
withdrawalFeeName:u.withdrawalFeeName,
withdrawalFeeReason:u.withdrawalFeeReason,
isAdmin:u.isAdmin,adminCode:u.adminCode,managedById:u.managedById,organizationId:u.organizationId??"",organizationName:u.organization?.name??"NOVARIS BANK",smartsuppKey:u.organization?.smartsuppKey??"",telegramUrl:u.organization?.telegramUrl??""});
const serializeTx=<T extends {amountCents:bigint;feeCents:bigint;balanceAfter:bigint|null;createdAt:Date;updatedAt:Date}>(t:T)=>({...t,amountCents:Number(t.amountCents),feeCents:Number(t.feeCents),balanceAfter:t.balanceAfter==null?null:Number(t.balanceAfter),createdAt:t.createdAt.toISOString(),updatedAt:t.updatedAt.toISOString()});
export const metadata: Metadata = { title:"NOVARIS BANK — Digital Wallet", description:"NOVARIS BANK keeps balances, transfers, deposits, and withdrawals in one place." };

// This page reads the session cookie and live database state on every request,
// so it must never be statically prerendered.
export const dynamic = "force-dynamic";

export default async function Home(){
 const userId=await getSessionUserId();
 // Anonymous requests (including the deploy health check, which probes "/") must
 // return fast and DB-free so a cold or unreachable database can never hang the
 // rollout's readiness check.
 if(!userId)return <AuthScreen/>;
 const user=await db.user.findUnique({where:{id:userId},include:{organization:{select:{id:true,name:true,smartsuppKey:true,telegramUrl:true}}}});if(!user)return <AuthScreen/>;
 const orgId=user.organizationId ?? (await ensureIsolation()).id;
 const include={sender:{select:{username:true,displayName:true,avatarDataUrl:true}},recipient:{select:{username:true,displayName:true,avatarDataUrl:true}}} as const;
 const transactions=await db.transaction.findMany({where:{organizationId:orgId,OR:[{senderId:user.id},{recipientId:user.id}]},include,orderBy:{createdAt:"desc"},take:60});
 const adminUsers = user.isAdmin
  ? await db.user.findMany({
      where: { isAdmin: false },
      orderBy: { createdAt: "desc" },
    })
  : [];
 const allTransactions=user.isAdmin?await db.transaction.findMany({where:{organizationId:orgId},include,orderBy:{createdAt:"desc"},take:150}):[];
 const policy=await getWithdrawalPolicy(orgId);
 // Payment requests the member sent or received. Scoped to the workspace so a
 // request from another organization can never surface here.
 const moneyRequests=await db.moneyRequest.findMany({where:{organizationId:orgId,OR:[{requesterId:user.id},{targetId:user.id}]},include:{requester:{select:{username:true,displayName:true,avatarDataUrl:true}},target:{select:{username:true,displayName:true,avatarDataUrl:true}}},orderBy:{createdAt:"desc"},take:60});
 const serializeRequest=(r:(typeof moneyRequests)[number])=>({...r,amountCents:Number(r.amountCents),createdAt:r.createdAt.toISOString(),updatedAt:r.updatedAt.toISOString(),settledAt:r.settledAt?r.settledAt.toISOString():null});
 // The withdrawal authorization code is admin-only: it is surfaced in the admin
 // payout queue (allTransactions) but stripped from the requester's own ledger.
 // Only a withdrawal with an admin-set, visible percentage sends a value to the
 // customer's browser; admins still receive it for their dashboard.
 const personalTransactions=transactions.map(t=>({...serializeTx(t),approvalCode:null,withdrawalPercent:t.kind==="WITHDRAWAL"&&t.withdrawalPercent!=null&&(user.isAdmin||t.showWithdrawalPercent)?t.withdrawalPercent:null}));
 const adminTransactions=allTransactions.map(serializeTx);
 return <WalletApp user={serializeUser(user)} transactions={personalTransactions} adminUsers={adminUsers.map(serializeUser)} allTransactions={adminTransactions} policy={policy} requests={moneyRequests.map(serializeRequest)}/>;
}
