"use client";
import React,{useEffect,useState}from"react";
import{motion}from"framer-motion";
import{Check,Copy,ShieldCheck,X}from"lucide-react";
import{getTransactionDetail,type TransactionDetailView}from"@/app/actions";
import{BrandMark}from"@/components/brand-logo";

export const percentNotice=(percent:number)=>`Withdrawal is at ${percent}%.`;

const money=(c:number)=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(c/100);
const statusLabel=(value:string)=>value==="PENDING"?"Processing":value.charAt(0).toUpperCase()+value.slice(1).toLowerCase();
const kindLabel=(value:string)=>(({TRANSFER:"Transfer",DEPOSIT:"Deposit",WITHDRAWAL:"Withdrawal",ADMIN_CREDIT:"Balance adjustment",RESET:"Balance reset"}as Record<string,string>)[value]??value);
const longWhen=(value:string)=>new Intl.DateTimeFormat("en-US",{month:"long",day:"numeric",year:"numeric",hour:"numeric",minute:"2-digit",second:"2-digit"}).format(new Date(value));

// Shared sentence for a specific withdrawal, used after submission (receipt and
// transaction details) so the wording never drifts. It is intentionally NOT
// rendered on the withdrawal request form.
export function WithdrawalPercentNotice({percent,variant="default"}:{percent:number;variant?:"default"|"compact"}){
  return <p className={`percent-notice ${variant}`}>
    <ShieldCheck/>
    <span><em className="notice-label">WITHDRAWAL STATUS</em><b>{percentNotice(percent)}</b><small>Recorded on this withdrawal · informational only</small></span>
  </p>;
}

// Read-only rendering of one transaction. Kept separate from the fetching
// wrapper so it stays a pure view of server-provided data.
export function TransactionDetailBody({tx,onClose}:{tx:TransactionDetailView;onClose?:()=>void}){
  const[copied,setCopied]=useState(false);
  const copy=async(value:string)=>{try{await navigator.clipboard.writeText(value);setCopied(true);setTimeout(()=>setCopied(false),1800)}catch{}};
  return <>
    <p className="section-kicker">TRANSACTION DETAILS</p>
    <h2>{kindLabel(tx.kind)}</h2>
    <div className="tx-detail-head">
      <strong className={tx.direction==="out"?"amount out":"amount in"}>{tx.direction==="out"?"−":"+"}{money(tx.amountCents)}</strong>
      <span className={`mini-status ${tx.status.toLowerCase()}`}>{statusLabel(tx.status)}</span>
    </div>
    {tx.kind==="WITHDRAWAL"&&tx.withdrawalPercent!=null&&<WithdrawalPercentNotice percent={tx.withdrawalPercent}/>}
    <dl className="detail-rows">
      <div><dt>Reference</dt><dd><code>{tx.reference}</code><button type="button" className="detail-copy" onClick={()=>copy(tx.reference)} aria-label="Copy transaction reference">{copied?<Check/>:<Copy/>}</button></dd></div>
      <div><dt>Type</dt><dd>{kindLabel(tx.kind)}</dd></div>
      <div><dt>Amount</dt><dd>{money(tx.amountCents)}</dd></div>
     {tx.kind==="WITHDRAWAL"&&tx.feeCents>0&&<div><dt>{tx.feeName||"Authorization Code Fee"} (recorded)</dt><dd>{money(tx.feeCents)}</dd></div>}
{tx.kind==="WITHDRAWAL"&&tx.feeReason&&<div><dt>Fee reason</dt><dd>{tx.feeReason}</dd></div>}
      <div><dt>Status</dt><dd><span className={`mini-status ${tx.status.toLowerCase()}`}>{statusLabel(tx.status)}</span></dd></div>
      <div><dt>Date and time</dt><dd>{longWhen(tx.createdAt)}</dd></div>
      {tx.sender&&<div><dt>From</dt><dd>@{tx.sender.username} · {tx.sender.displayName}</dd></div>}
      {tx.recipient&&<div><dt>To</dt><dd>@{tx.recipient.username} · {tx.recipient.displayName}</dd></div>}
      {tx.destination&&<div><dt>Destination</dt><dd>{tx.destination}</dd></div>}
      <div><dt>Description</dt><dd>{tx.note||"—"}</dd></div>
      {tx.balanceAfter!=null&&<div><dt>Balance after</dt><dd>{money(tx.balanceAfter)}</dd></div>}
      {tx.approvalCode&&<div><dt>Authorization code</dt><dd><code>{tx.approvalCode}</code></dd></div>}
    </dl>
    {onClose&&<button type="button" className="secondary-btn" onClick={onClose}>Close</button>}
  </>;
}

// Opens one transaction by id. The record is re-read on the server for the
// signed-in user, so the browser can never ask for somebody else's transaction.
export function TransactionDetailsModal({transactionId,onClose}:{transactionId:string;onClose:()=>void}){
  // The loaded record is keyed by id, so switching to another transaction shows
  // the loading state again without a synchronous setState inside the effect.
  const[state,setState]=useState<{id:string;loading:boolean;message:string;transaction?:TransactionDetailView}>({id:transactionId,loading:true,message:""});
  useEffect(()=>{
    let alive=true;
    getTransactionDetail(transactionId).then(r=>{if(alive)setState({id:transactionId,loading:false,message:r.ok?"":r.message,transaction:r.transaction})}).catch(()=>{if(alive)setState({id:transactionId,loading:false,message:"Could not load that transaction."})});
    return()=>{alive=false};
  },[transactionId]);
  useEffect(()=>{const onKey=(e:KeyboardEvent)=>{if(e.key==="Escape")onClose()};window.addEventListener("keydown",onKey);return()=>window.removeEventListener("keydown",onKey)},[onClose]);
  const fresh=state.id===transactionId;
  const tx=fresh?state.transaction:undefined;
  const loading=!fresh||state.loading;
  const message=fresh?state.message:"";
  return <motion.div className="modal-backdrop" initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0}} onClick={onClose}>
    <motion.div className="confirm-modal tx-detail-modal" role="dialog" aria-modal="true" aria-label="Transaction details" initial={{y:60,scale:.96}} animate={{y:0,scale:1}} exit={{y:40,opacity:0}} transition={{duration:.35,ease:[.22,1,.36,1]}} onClick={e=>e.stopPropagation()}>
      <button className="modal-close" onClick={onClose} aria-label="Close transaction details"><X/></button>
      {loading?<div className="tx-detail-loading"><BrandMark size="sm"/><span className="spinner"/><p>Loading transaction…</p></div>
      :!tx?<div className="tx-detail-loading"><p className="inline-error">{message||"That transaction is not available."}</p></div>
      :<TransactionDetailBody tx={tx} onClose={onClose}/>}
    </motion.div>
  </motion.div>;
}
