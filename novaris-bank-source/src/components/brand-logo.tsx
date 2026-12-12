import React from "react";
import { BRAND_LOGO_HEIGHT, BRAND_LOGO_URL, BRAND_LOGO_WIDTH, BRAND_NAME, BRAND_TAGLINE } from "@/lib/brand";

// Full lockup (tile + emblem + NOVARIS-BANK wording + tagline). Used where the
// artwork has room to breathe, e.g. the sign-in screen and the link preview.
// Shown at its own 1:1 ratio with object-fit: contain, so it is never distorted.
export function BrandLockup({ className = "" }: { className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- locally hosted brand asset; no optimisation needed
    <img
      className={`brand-lockup ${className}`.trim()}
      src={BRAND_LOGO_URL}
      alt={`${BRAND_NAME} — ${BRAND_TAGLINE}`}
      width={BRAND_LOGO_WIDTH}
      height={BRAND_LOGO_HEIGHT}
      loading="eager"
      decoding="async"
    />
  );
}

// Compact square brand tile for the sidebar, the auth screen and the operator
// console. The same artwork is scaled down whole (contain, 1:1) inside a rounded
// tile — no cropping — and the tile's dark backing keeps the artwork's black
// corners blending in both light and dark themes.
export function BrandMark({ size = "md" }: { size?: "sm" | "md" }) {
  return (
    <span className={`logo-mark ${size}`} aria-hidden="true">
      {/* eslint-disable-next-line @next/next/no-img-element -- locally hosted brand asset; no optimisation needed */}
      <img
        src={BRAND_LOGO_URL}
        alt=""
        width={BRAND_LOGO_WIDTH}
        height={BRAND_LOGO_HEIGHT}
        loading="eager"
        decoding="async"
      />
    </span>
  );
}
