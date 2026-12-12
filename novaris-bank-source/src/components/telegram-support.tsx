"use client";
import React from "react";
import{Send,ShieldCheck}from"lucide-react";

// Admin-configured Telegram support entry point. When no link has been saved the
// panel explains that plainly instead of rendering a dead button.
export function TelegramSupportButton({url,meta="Your administrator answers here."}:{url:string;meta?:string}){
  if(!url){
    return <div className="support-empty" role="status">
      <ShieldCheck/>
      <span><b>Telegram support not configured</b><small>Your administrator hasn’t added a Telegram contact yet. Please use live chat in the meantime.</small></span>
    </div>;
  }
  return <a className="chat-btn telegram-btn" href={url} target="_blank" rel="noopener noreferrer">
    <Send/>
    <span><b>Contact Support on Telegram</b><small>{meta}</small></span>
  </a>;
}
