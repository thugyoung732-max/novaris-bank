"use client";
import React from 'react';
import { useActionState } from "react";
import { ArrowRight, ShieldCheck } from "lucide-react";
import { provisionAdmin, type ActionResult } from "@/app/actions";
import { ThemeToggle } from "@/components/theme-toggle";
import { BrandMark } from "@/components/brand-logo";

const initial: ActionResult = { ok:false, message:"" };

export default function ProvisionPage() {
  const [state, action, pending] = useActionState(provisionAdmin, initial);

  return <main className="auth-page">
    <section className="auth-story">
      <div className="brand-mark"><BrandMark/><span className="brand-name">NOVARIS BANK</span></div>
      <div className="story-copy"><div className="eyebrow"><ShieldCheck size={14}/> OPERATOR CONSOLE</div><h1>Create a<br/><span>new admin.</span></h1><p>Fill in the new admin&apos;s login details, enter your root key, and click create. The new admin gets their own fully isolated workspace.</p></div>
      <div className="safety-list"><span><ShieldCheck/> Separate login</span><span><ShieldCheck/> Isolated data</span><span><ShieldCheck/> Hidden from other admins</span></div>
    </section>
    <section className="auth-panel">
      <div className="auth-theme"><ThemeToggle compact/></div>
      <div className="auth-card">
        <div><p className="section-kicker">3 SIMPLE STEPS</p><h2>New admin account</h2><p className="auth-sub">1. Enter the new admin&apos;s name, username, email and password. 2. Enter your operator root key. 3. Click &quot;Create admin&quot;.</p></div>
        <form action={action} className="auth-form">
          <label>Admin full name<input name="displayName" placeholder="Jordan Lee" required/></label>
          <label>Username<div className="input-prefix"><span>@</span><input name="username" placeholder="jordan" required/></div></label>
          <label>Email<input name="email" type="email" placeholder="jordan@company.com" required/></label>
          <label>Password<input name="password" type="password" placeholder="8+ characters" required/></label>
          <label>Operator root key<input name="rootKey" type="password" placeholder="Your secret root key" required/></label>
          {state.message && <p className={`form-message ${state.ok?"success":"error"}`}>{state.message}</p>}
          <button className="primary-btn" disabled={pending}>{pending?"Creating…":"Create admin"}<ArrowRight size={18}/></button>
        </form>
      </div>
    </section>
  </main>;
}
