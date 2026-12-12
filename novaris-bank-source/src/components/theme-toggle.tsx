"use client";
import React, { useSyncExternalStore } from "react";
import { useTheme } from "next-themes";
import { Monitor, Moon, Sun } from "lucide-react";

const options = [
  { id: "light", label: "Light theme", Icon: Sun },
  { id: "dark", label: "Dark theme", Icon: Moon },
  { id: "system", label: "System default theme", Icon: Monitor },
] as const;

// `mounted` mirrors the classic "hydrated on the client yet?" check without
// calling setState inside an effect: the server snapshot is false, and React
// switches to the client snapshot (true) after hydration completes.
const subscribe = () => () => {};
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

export function ThemeToggle({ compact = false }: { compact?: boolean }) {
  const { theme, setTheme } = useTheme();
  const mounted = useSyncExternalStore(subscribe, getClientSnapshot, getServerSnapshot);
  const active = mounted ? theme ?? "system" : "system";
  return (
    <div className={`theme-toggle${compact ? " compact" : ""}`} role="group" aria-label="Colour theme">
      {options.map(({ id, label, Icon }) => (
        <button
          key={id}
          type="button"
          className={active === id ? "active" : ""}
          aria-label={label}
          aria-pressed={active === id}
          title={label}
          onClick={() => setTheme(id)}
        >
          <Icon />
        </button>
      ))}
    </div>
  );
}
