"use client";
import React from 'react';
import { useActionState, useEffect, useState } from "react";
import { ArrowRight, CheckCircle2, Sparkles } from "lucide-react";
import { login, signup, type ActionResult } from "@/app/actions";
import { ThemeToggle } from "@/components/theme-toggle";
import { BrandMark } from "@/components/brand-logo";

const initial: ActionResult = { ok:false, message:"" };
type Mode = "login" | "signup";

export function AuthScreen() {
  const [mode,setMode] = useState<Mode>("login");
  const [loginState,loginAction,pendingLogin] = useActionState(login,initial);
  const [signupState,signupAction,pendingSignup] = useActionState(signup,initial);
  const state = mode === "login" ? loginState : signupState;
  useEffect(() => { if (state.ok) window.location.reload(); },[state]);

  return <main className="auth-page">
    <section className="auth-story">
      <div className="brand-mark"><BrandMark/><span className="brand-name">NOVARIS BANK</span></div>
      <div className="story-copy"><div className="eyebrow"><Sparkles size={14}/> YOUR MONEY, IN MOTION</div><h1>Move money.<br/><span>Stay in control.</span></h1><p>A focused digital wallet experience for balances, payments, deposits, and account activity.</p></div>
      <div className="safety-list"><span><CheckCircle2/> Instant internal transfers</span><span><CheckCircle2/> Clear transaction status</span><span><CheckCircle2/> Server-verified balances</span></div>
    </section>
    <section className="auth-panel">
      <div className="auth-theme"><ThemeToggle compact/></div>
      <div className="auth-card">
        <div className="auth-switch"><button className={mode==="login"?"active":""} onClick={()=>setMode("login")}>Log in</button><button className={mode==="signup"?"active":""} onClick={()=>setMode("signup")}>Create wallet</button></div>
        <div><p className="section-kicker">{mode === "login" ? "WELCOME BACK" : "NEW ACCOUNT"}</p><h2>{mode === "login" ? "Enter your wallet" : "Create your NOVARIS BANK ID"}</h2></div>
        <form action={mode === "login" ? loginAction : signupAction} className="auth-form">
          {mode === "signup" && <><label>Display name<input name="displayName" placeholder="Alex Rivera" required/></label><label>Username<div className="input-prefix"><span>@</span><input name="username" placeholder="alex" required/></div></label><label>Admin code <small>(optional)</small><input name="adminCode" placeholder="ADM-XXXXXX"/></label></>}
          <label>{mode === "login" ? "Email or username" : "Email"}<input name={mode === "login" ? "identifier" : "email"} type={mode === "login" ? "text":"email"} placeholder="you@example.com" required/></label>
          <label>Password<input name="password" type="password" placeholder="8+ characters" required/></label>
          {state.message && <p className={`form-message ${state.ok?"success":"error"}`}>{state.message}</p>}
          <button className="primary-btn" disabled={pendingLogin||pendingSignup}>{pendingLogin||pendingSignup?"Working…":mode === "login" ? "Open NOVARIS BANK":"Create wallet"}<ArrowRight size={18}/></button>
        </form>
      </div>
    </section>
  </main>;
}
