import type { Metadata } from "next";
import type { ReactNode } from "react";
import { ThemeProvider } from "@/components/theme-provider";
import { LiveChat } from "@/components/live-chat";
import { BRAND_LOGO_HEIGHT, BRAND_LOGO_URL, BRAND_LOGO_WIDTH, BRAND_NAME } from "@/lib/brand";
import "./fonts.css";
import "./globals.css";

// The published app's tab icon and link preview use the owner's logo artwork, so
// a shared NOVARIS link shows the brand mark instead of a generic favicon.
const DESCRIPTION = "NOVARIS BANK keeps balances, transfers, deposits, and withdrawals in one place.";

export const metadata: Metadata = {
  title: { default: `${BRAND_NAME} — Digital Wallet`, template: `%s · ${BRAND_NAME}` },
  description: DESCRIPTION,
  applicationName: BRAND_NAME,
  icons: {
    icon: [{ url: BRAND_LOGO_URL, type: "image/jpeg", sizes: `${BRAND_LOGO_WIDTH}x${BRAND_LOGO_HEIGHT}` }],
    shortcut: [{ url: BRAND_LOGO_URL, type: "image/jpeg" }],
    apple: [{ url: BRAND_LOGO_URL, type: "image/jpeg", sizes: "180x180" }],
  },
  openGraph: {
    title: `${BRAND_NAME} — Digital Wallet`,
    description: DESCRIPTION,
    siteName: BRAND_NAME,
    type: "website",
    images: [{ url: BRAND_LOGO_URL, width: BRAND_LOGO_WIDTH, height: BRAND_LOGO_HEIGHT, alt: `${BRAND_NAME} logo` }],
  },
  twitter: {
    card: "summary",
    title: `${BRAND_NAME} — Digital Wallet`,
    description: DESCRIPTION,
    images: [BRAND_LOGO_URL],
  },
};

// Root layout is intentionally a server component (no "use client") so the
import React from 'react';
// production build renders the shell + metadata on the server and the CSS/font
// imports stay build-time only.
export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
          {children}
        </ThemeProvider>
        <LiveChat />
      </body>
    </html>
  );
}
