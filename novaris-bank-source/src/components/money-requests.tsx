"use client";

import React, { useState, useTransition } from "react";
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  Clock3,
  HandCoins,
  Info,
  Search,
  Send,
  WalletCards,
} from "lucide-react";
import { createMoneyRequest, declineMoneyRequest, payMoneyRequest, cancelMoneyRequest } from "@/app/request-actions";
import { lookupUsername } from "@/app/actions";

export type RequestParty = { username: string; displayName: string; avatarDataUrl: string | null } | null;
export type RequestStatusValue = "PENDING" | "PAID" | "DECLINED" | "CANCELLED";
export type RequestItem = {
  id: string;
  reference: string;
  amountCents: number;
  note: string | null;
  status: RequestStatusValue;
  requesterId: string;
  targetId: string;
  transactionId: string | null;
  createdAt: string;
  settledAt: string | null;
  requester: RequestParty;
  target: RequestParty;
};

const money = (c: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(c / 100);
const when = (d: string) =>
  new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(d));
const STATUS_LABEL: Record<RequestStatusValue, string> = {
  PENDING: "Awaiting reply",
  PAID: "Paid",
  DECLINED: "Declined",
  CANCELLED: "Withdrawn",
};

function Party({ party, fallback }: { party: RequestParty; fallback: string }) {
  const name = party?.displayName ?? fallback;
  return (
    <span className="user-avatar sm" title={name}>
      {party?.avatarDataUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- data-URL avatar; next/image gives no benefit here
        <img src={party.avatarDataUrl} alt={`${name} profile picture`} />
      ) : (
        name.slice(0, 2).toUpperCase()
      )}
    </span>
  );
}

function RequestRow({
  request,
  direction,
  canPay,
  pending,
  onPay,
  onDecline,
  onCancel,
}: {
  request: RequestItem;
  direction: "incoming" | "outgoing";
  canPay: boolean;
  pending: boolean;
  onPay: () => void;
  onDecline: () => void;
  onCancel: () => void;
}) {
  const other = direction === "incoming" ? request.requester : request.target;
  const open = request.status === "PENDING";
  return (
    <article className={`request-row ${open ? "open" : "settled"}`}>
      <Party party={other} fallback={direction === "incoming" ? "Member" : "Member"} />
      <div className="request-main">
        <b>
          {direction === "incoming" ? (
            <>
              {other?.displayName ?? "A member"} asked you
            </>
          ) : (
            <>
              You asked {other?.displayName ?? "a member"}
            </>
          )}
        </b>
        <small>
          <span className={`request-status ${request.status.toLowerCase()}`}>{STATUS_LABEL[request.status]}</span>
          <span className="request-meta">
            {when(request.createdAt)} · {request.reference}
          </span>
        </small>
        {request.note && <p className="request-note">{request.note}</p>}
      </div>
      <div className="request-side">
        <strong className={direction === "incoming" ? "out" : "in"} title={direction === "incoming" ? "Leaves your balance if you pay" : "Arrives in your balance if they pay"}>
          {direction === "incoming" ? "−" : "+"}
          {money(request.amountCents)}
        </strong>
        {open && direction === "incoming" && (
          <div className="request-actions">
            <button className="primary-btn compact" onClick={onPay} disabled={pending || !canPay} title={canPay ? "Pay this request" : "Your balance is too low"}>
              Pay
            </button>
            <button className="ghost-btn compact" onClick={onDecline} disabled={pending}>
              Decline
            </button>
          </div>
        )}
        {open && direction === "outgoing" && (
          <div className="request-actions">
            <button className="ghost-btn compact" onClick={onCancel} disabled={pending}>
              Cancel
            </button>
          </div>
        )}
        {open && direction === "incoming" && !canPay && <small className="request-warn">Balance too low</small>}
        {!open && request.transactionId && <small className="request-meta">Settled in your ledger</small>}
      </div>
    </article>
  );
}

export function RequestsView({
  me,
  requests,
  toast,
}: {
  me: { id: string; balanceCents: number };
  requests: RequestItem[];
  toast: (message: string) => void;
}) {
  const [view, setView] = useState<"incoming" | "outgoing">("incoming");
  const [step, setStep] = useState<1 | 2>(1);
  const [username, setUsername] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [target, setTarget] = useState<{ username: string; displayName: string; avatarDataUrl: string | null } | null>(null);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();

  const incoming = requests.filter((r) => r.targetId === me.id);
  const outgoing = requests.filter((r) => r.requesterId === me.id);
  const pendingIn = incoming.filter((r) => r.status === "PENDING");
  const pendingOut = outgoing.filter((r) => r.status === "PENDING");
  const rows = view === "incoming" ? incoming : outgoing;

  const resolve = () =>
    start(async () => {
      setError("");
      const found = await lookupUsername(username);
      if (!found) {
        setError("No member with that username in your workspace.");
        return;
      }
      setTarget(found);
      setStep(2);
    });

  const submit = () =>
    start(async () => {
      setError("");
      const result = await createMoneyRequest(username, Number(amount), note);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setAmount("");
      setNote("");
      setUsername("");
      setTarget(null);
      setStep(1);
      setView("outgoing");
      toast(result.message);
    });

  const act = (fn: () => Promise<{ ok: boolean; message: string }>) =>
    start(async () => {
      const result = await fn();
      if (!result.ok) setError(result.message);
      else {
        setError("");
        toast(result.message);
      }
    });

  return (
    <div className="request-layout">
      <section className="request-card composer">
        <div className="request-head">
          <span className="request-icon">
            <HandCoins />
          </span>
          <div>
            <p className="section-kicker">GET PAID</p>
            <h2>Request money</h2>
          </div>
        </div>
        <p className="request-lede">Ask another NOVARIS BANK member to send you funds. They approve it, and the transfer lands in your ledger.</p>

        {step === 1 ? (
          <div className="request-flow">
            <label className="username-field">
              <span>@</span>
              <input
                autoFocus
                value={username.replace(/^@/, "")}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="username"
                onKeyDown={(e) => e.key === "Enter" && username.trim().length >= 2 && resolve()}
              />
            </label>
            <button className="primary-btn" onClick={resolve} disabled={pending || username.trim().length < 2}>
              {pending ? "Checking…" : "Continue"} <ArrowRight />
            </button>
          </div>
        ) : (
          <div className="request-flow">
            {target && (
              <div className="recipient-chip">
                <Party party={target} fallback={target.displayName} />
                <div>
                  <b>{target.displayName}</b>
                  <small>@{target.username}</small>
                </div>
              </div>
            )}
            <p className="section-kicker">AMOUNT IN USD</p>
            <div className="amount-input">
              <span>$</span>
              <input
                autoFocus
                type="number"
                min="0.01"
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
              />
            </div>
            <label className="note-field">
              What is it for? (optional)
              <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={80} placeholder="Dinner, rent share, invoice…" />
            </label>
            <button className="primary-btn" onClick={submit} disabled={pending || !amount || Number(amount) <= 0}>
              <Send /> {pending ? "Sending…" : "Send request"}
            </button>
            <button
              className="text-btn"
              onClick={() => {
                setStep(1);
                setError("");
              }}
            >
              ← Change member
            </button>
          </div>
        )}

        {error && <p className="inline-error">{error}</p>}
        <p className="request-footnote">
          <Info /> A request never moves money on its own. Nothing leaves your balance until you pay someone else’s request.
        </p>
      </section>

      <section className="request-card list">
        <div className="request-tabs">
          <button className={view === "incoming" ? "active" : ""} onClick={() => setView("incoming")}>
            <ArrowDownLeft /> To pay {pendingIn.length > 0 && <i className="pill-count">{pendingIn.length}</i>}
          </button>
          <button className={view === "outgoing" ? "active" : ""} onClick={() => setView("outgoing")}>
            <ArrowUpRight /> Requested {pendingOut.length > 0 && <i className="pill-count">{pendingOut.length}</i>}
          </button>
        </div>

        {rows.length === 0 ? (
          <div className="empty">
            <WalletCards />
            <b>{view === "incoming" ? "No one has asked you for money" : "You haven’t requested money yet"}</b>
            <span>
              {view === "incoming"
                ? "When a member requests funds, it appears here for you to pay or decline."
                : "Use the form to ask a member for funds — they get it instantly."}
            </span>
          </div>
        ) : (
          <div className="request-list">
            {rows.map((request) => (
              <RequestRow
                key={request.id}
                request={request}
                direction={view}
                canPay={me.balanceCents >= request.amountCents}
                pending={pending}
                onPay={() => act(() => payMoneyRequest(request.id))}
                onDecline={() => act(() => declineMoneyRequest(request.id))}
                onCancel={() => act(() => cancelMoneyRequest(request.id))}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

// Compact home-surface summary of requests waiting on the signed-in member.
export function IncomingRequestsCard({
  requests,
  onOpen,
}: {
  requests: RequestItem[];
  onOpen: () => void;
}) {
  const waiting = requests.filter((r) => r.status === "PENDING");
  if (!waiting.length) return null;
  const total = waiting.reduce((sum, r) => sum + r.amountCents, 0);
  return (
    <section className="insight-card requests-waiting">
      <Clock3 />
      <p className="section-kicker">WAITING ON YOU</p>
      <h3>{`${waiting.length} ${waiting.length === 1 ? "request" : "requests"} · ${money(total)}`}</h3>
      <p>
        {`${waiting[0].requester?.displayName ?? "A member"} asked for ${money(waiting[0].amountCents)}`}
        {waiting.length > 1
          ? `, and ${waiting.length - 1} more ${waiting.length - 1 === 1 ? "member is" : "members are"} waiting.`
          : "."}
      </p>
      <button className="ghost-btn compact" onClick={onOpen}>
        <Search /> Review requests
      </button>
    </section>
  );
}
