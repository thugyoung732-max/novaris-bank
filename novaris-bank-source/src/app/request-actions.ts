"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { getSessionUserId } from "@/lib/auth";
import { db, ensureIsolation } from "@/lib/db";
import type { ActionResult } from "@/app/actions";

// Payment requests live in their own module so the wallet's core money actions
// stay untouched. Every mutation re-reads the session, scopes the row to the
// caller's workspace, and transitions the request with a guard so two clicks
// (or two tabs) can never settle the same request twice.

const MAX_REQUEST_CENTS = 100_000_000; // $1,000,000.00 per request
const cleanUsername = (value: string) => value.trim().toLowerCase().replace(/^@/, "");
const centsFrom = (amount: number) => Math.round(amount * 100);
const reference = (prefix: string) => `${prefix}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

async function actor() {
  const id = await getSessionUserId();
  return id ? db.user.findUnique({ where: { id } }) : null;
}

export async function createMoneyRequest(targetUsername: string, amount: number, note: string): Promise<ActionResult> {
  const me = await actor();
  if (!me) return { ok: false, message: "Your session expired. Please log in again." };
  const cents = centsFrom(amount);
  if (!Number.isSafeInteger(cents) || cents <= 0) return { ok: false, message: "Enter an amount greater than $0.00." };
  if (cents > MAX_REQUEST_CENTS) return { ok: false, message: "Single requests are limited to $1,000,000.00." };
  const orgId = me.organizationId ?? (await ensureIsolation()).id;
  const target = await db.user.findUnique({
    where: { username: cleanUsername(targetUsername) },
    select: { id: true, organizationId: true, displayName: true },
  });
  if (!target || target.organizationId !== orgId) return { ok: false, message: "We couldn’t find that member in your workspace." };
  if (target.id === me.id) return { ok: false, message: "You can’t request money from yourself." };
  const duplicate = await db.moneyRequest.findFirst({
    where: { requesterId: me.id, targetId: target.id, amountCents: BigInt(cents), status: "PENDING" },
    select: { id: true },
  });
  if (duplicate) return { ok: false, message: "That exact request is already waiting on their reply." };
  try {
    await db.moneyRequest.create({
      data: {
        reference: reference("REQ"),
        amountCents: BigInt(cents),
        note: note.trim().slice(0, 80) || null,
        requesterId: me.id,
        targetId: target.id,
        organizationId: orgId,
      },
    });
    revalidatePath("/");
    return { ok: true, message: `Request sent to ${target.displayName}.` };
  } catch {
    return { ok: false, message: "That request could not be sent. Please try again." };
  }
}

export async function payMoneyRequest(requestId: string): Promise<ActionResult> {
  const me = await actor();
  if (!me) return { ok: false, message: "Your session expired. Please log in again." };
  try {
    await db.$transaction(async (tx) => {
      const request = await tx.moneyRequest.findUnique({ where: { id: requestId } });
      if (!request) throw new Error("GONE");
      if (request.targetId !== me.id) throw new Error("NOT_YOURS");
      if (request.status !== "PENDING") throw new Error("SETTLED");
      if (request.organizationId !== me.organizationId) throw new Error("GONE");
      // Claim the request first so a concurrent pay/decline cannot settle twice.
      const claim = await tx.moneyRequest.updateMany({
        where: { id: request.id, status: "PENDING" },
        data: { status: "PAID", settledAt: new Date() },
      });
      if (claim.count !== 1) throw new Error("SETTLED");
      const payer = await tx.user.findUnique({ where: { id: me.id } });
      if (!payer || payer.balanceCents < request.amountCents) throw new Error("FUNDS");
      const debit = await tx.user.updateMany({
        where: { id: payer.id, balanceCents: { gte: request.amountCents } },
        data: { balanceCents: { decrement: request.amountCents } },
      });
      if (debit.count !== 1) throw new Error("FUNDS");
      await tx.user.update({ where: { id: request.requesterId }, data: { balanceCents: { increment: request.amountCents } } });
      const transaction = await tx.transaction.create({
        data: {
          reference: reference("PAY"),
          kind: "TRANSFER",
          amountCents: request.amountCents,
          note: request.note ? `Request ${request.reference} · ${request.note}` : `Request ${request.reference}`,
          senderId: payer.id,
          recipientId: request.requesterId,
          balanceAfter: payer.balanceCents - request.amountCents,
          organizationId: request.organizationId,
        },
        select: { id: true },
      });
      await tx.moneyRequest.update({ where: { id: request.id }, data: { transactionId: transaction.id } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    revalidatePath("/");
    return { ok: true, message: "Request paid." };
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    return {
      ok: false,
      message:
        code === "FUNDS"
          ? "Your balance is too low to pay this request."
          : code === "SETTLED"
            ? "This request was already settled."
            : code === "NOT_YOURS"
              ? "That request isn’t addressed to you."
              : "This request is no longer available.",
    };
  }
}

export async function declineMoneyRequest(requestId: string): Promise<ActionResult> {
  const me = await actor();
  if (!me) return { ok: false, message: "Your session expired. Please log in again." };
  const updated = await db.moneyRequest.updateMany({
    where: { id: requestId, targetId: me.id, status: "PENDING" },
    data: { status: "DECLINED", settledAt: new Date() },
  }).catch(() => ({ count: 0 }));
  revalidatePath("/");
  return updated.count === 1
    ? { ok: true, message: "Request declined." }
    : { ok: false, message: "This request was already settled." };
}

export async function cancelMoneyRequest(requestId: string): Promise<ActionResult> {
  const me = await actor();
  if (!me) return { ok: false, message: "Your session expired. Please log in again." };
  const updated = await db.moneyRequest.updateMany({
    where: { id: requestId, requesterId: me.id, status: "PENDING" },
    data: { status: "CANCELLED", settledAt: new Date() },
  }).catch(() => ({ count: 0 }));
  revalidatePath("/");
  return updated.count === 1
    ? { ok: true, message: "Request withdrawn." }
    : { ok: false, message: "This request was already settled." };
}
