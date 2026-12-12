"use client";
import React from 'react';
import { useEffect, useState } from "react";
import Script from "next/script";
import { getLiveChatKey } from "@/app/actions";

// Loads the live-chat widget for the signed-in user's OWN workspace. Each
// independent admin workspace carries its own Smartsupp key, so support chat is
// isolated exactly like users and transactions.
// The key is embedded with JSON.stringify so a stray quote, semicolon, or pasted
// snippet can never turn the injected script into a syntax error (which used to
// stop the widget from loading at all).
const smartsuppSnippet = (key: string) => `var _smartsupp=_smartsupp||{};
_smartsupp.key=${JSON.stringify(key)};
_smartsupp.offsetY=Math.max(0,Math.round(window.innerHeight/2-32));
window.smartsupp||(function(d){var s,c,o=smartsupp=function(){o._.push(arguments)};o._=[];s=d.getElementsByTagName('script')[0];c=d.createElement('script');c.type='text/javascript';c.charset='utf-8';c.async=true;c.src='https://www.smartsuppchat.com/loader.js?';s.parentNode.insertBefore(c,s);})(document);`;

export function LiveChat() {
  const [key, setKey] = useState("");
  useEffect(() => {
    let alive = true;
    getLiveChatKey().then((r) => {
      if (!alive) return;
      // Only ever inject a key-shaped value; anything else is treated as "no chat".
      if (/^[A-Za-z0-9_-]{8,160}$/.test(r.smartsuppKey)) setKey(r.smartsuppKey);
    }).catch(() => {});
    return () => { alive = false; };
  }, []);

  if (key) return <Script id="smartsupp-live-chat" strategy="afterInteractive" dangerouslySetInnerHTML={{ __html: smartsuppSnippet(key) }} />;
  return null;
}
