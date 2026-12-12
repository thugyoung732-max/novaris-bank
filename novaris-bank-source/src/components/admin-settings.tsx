"use client";
import React,{useState,useTransition}from"react";
import{useRouter}from"next/navigation";
import{Check,Percent,Send,ShieldCheck}from"lucide-react";
import{setWithdrawalPercent,setWithdrawalPercentVisibility,updateTelegramUrl}from"@/app/actions";

const money=(c:number)=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(c/100);
const when=(d:string)=>new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",hour:"numeric",minute:"2-digit"}).format(new Date(d));
const notice=(percent:number)=>`Withdrawal is at ${percent}%.`;
const statusLabel=(value:string)=>value==="PENDING"?"Pending payout":value.charAt(0).toUpperCase()+value.slice(1).toLowerCase();

export type WithdrawalPercentRowData={
  id:string;reference:string;username:string;amountCents:number;status:string;
  percent:number|null;showPercent:boolean;createdAt:string;
};

// One place for the whole feature: pick the exact withdrawal and decide whether
// it carries a percentage. There is no global default percentage, and none of
// these controls can move money or change a transaction's status.
export function AdminWithdrawalPercentList({rows,toast}:{rows:WithdrawalPercentRowData[];toast:(s:string)=>void}){
  return <section className="data-card">
    <div className="data-toolbar"><div><p className="section-kicker">WITHDRAWAL PERCENTAGE</p><h2>Set it on one transaction</h2></div><span className="pill-note"><Percent/> Per transaction</span></div>
    <p className="card-note">Choose the exact withdrawal you want to show a percentage on. This never applies to other withdrawals and there is no global default — new requests start with no percentage at all. Adding, changing, removing or hiding the percentage leaves the transaction’s status, amount, fee, destination, and balance exactly as they were, so a pending withdrawal stays pending.</p>
    <div className="percent-list">
      {rows.length?rows.map(row=><WithdrawalPercentRow key={row.id} row={row} toast={toast}/>):<p className="empty-small">No withdrawals yet.</p>}
    </div>
  </section>;
}

function WithdrawalPercentRow({row,toast}:{row:WithdrawalPercentRowData;toast:(s:string)=>void}){
  const router=useRouter();
  const[value,setValue]=useState(row.percent==null?"":String(row.percent));
  const[pendingState,start]=useTransition();
  const parsed=Number(value);
  const valid=value.trim()!==""&&Number.isFinite(parsed)&&parsed>=0&&parsed<=100;
  const dirty=row.percent==null?valid:Math.round(parsed)!==row.percent;

  const save=()=>start(async()=>{
    const r=await setWithdrawalPercent(row.id,Math.round(parsed));
    toast(r.message);
    if(r.ok)router.refresh();
  });
  const clear=()=>start(async()=>{
    const r=await setWithdrawalPercent(row.id,null);
    toast(r.message);
    if(r.ok)router.refresh();
  });
  const toggle=(next:boolean)=>start(async()=>{
    const r=await setWithdrawalPercentVisibility(row.id,next);
    toast(r.message);
    if(r.ok)router.refresh();
  });

  return <div className="percent-row">
    <div className="percent-row-head">
      <code>{row.reference}</code>
      <b>@{row.username} · {money(row.amountCents)}</b>
      <small>{statusLabel(row.status)} · {when(row.createdAt)}</small>
    </div>
    <div className="percent-inline">
      <span className="percent-inline-note">
        <ShieldCheck/>
        {row.percent==null?"No percentage on this withdrawal":row.showPercent?notice(row.percent):"Set, but hidden from the customer"}
      </span>
      <label className="percent-inline-field">Percentage
        <input aria-label={`Withdrawal percentage for ${row.reference}`} type="number" min="0" max="100" step="1" value={value} onChange={e=>setValue(e.target.value)} placeholder="—"/>
      </label>
      <button className="ghost-btn" disabled={pendingState||!valid||!dirty} onClick={save}>{pendingState?"Saving…":row.percent==null?"Add percentage":"Update"}</button>
      {row.percent!=null&&<button className="ghost-btn" disabled={pendingState} onClick={clear}>Remove</button>}
      {row.percent!=null&&<label className="percent-inline-toggle">
        <input type="checkbox" checked={row.showPercent} disabled={pendingState} onChange={e=>toggle(e.target.checked)}/>
        Show to customer
      </label>}
      {value.trim()!==""&&!valid&&<span className="percent-inline-error">Enter 0–100.</span>}
    </div>
  </div>;
}

// Admin-configured Telegram support contact. Invalid links are rejected on the
// server; an empty field clears the link so users are told it is not configured.
export function AdminSupportCard({telegramUrl,toast}:{telegramUrl:string;toast:(s:string)=>void}){
  const router=useRouter();
  const[value,setValue]=useState(telegramUrl);
  const[pendingState,start]=useTransition();
  const save=()=>start(async()=>{
    const r=await updateTelegramUrl(value);
    toast(r.message);
    if(r.ok)router.refresh();
  });
  return <section className="data-card">
    <div className="data-toolbar"><div><p className="section-kicker">SUPPORT CONTACT</p><h2>Telegram support link</h2></div><span className="pill-note"><Send/> Shown to users</span></div>
    <p className="card-note">Add the Telegram contact your customers should reach. Users get a “Contact Support on Telegram” button that opens this link. Leave it blank to show “support not configured” instead of a broken button.</p>
    <div className="code-form">
      <input value={value} onChange={e=>setValue(e.target.value)} placeholder="https://t.me/yourhandle" autoComplete="off" spellCheck={false}/>
      <button className="primary-btn" disabled={pendingState} onClick={save}>{pendingState?"Saving…":"Save Telegram link"}<Check/></button>
    </div>
    <div className="policy-actions">
      {telegramUrl?<a className="ghost-btn" href={telegramUrl} target="_blank" rel="noopener noreferrer"><Send/> Test current link</a>:<span className="pill-note"><ShieldCheck/> No link configured</span>}
      {telegramUrl&&<button className="ghost-btn" disabled={pendingState} onClick={()=>{setValue("");start(async()=>{const r=await updateTelegramUrl("");toast(r.message);if(r.ok)router.refresh()})}}>Clear link</button>}
    </div>
  </section>;
}
