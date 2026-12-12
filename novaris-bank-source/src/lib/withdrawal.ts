export type WithdrawalPolicyView = {
  feeEnabled: boolean;
  feeMinCents: number;
  feeMaxCents: number;
  feeCents: number;
  feeName: string;
};

export const WITHDRAWAL_FEE_DEFAULTS: WithdrawalPolicyView = {
  feeEnabled: true,
  feeMinCents: 300000,
  feeMaxCents: 500000,
  feeCents: 10000,
  feeName: "Authorization Code Fee",
};
export function feeForAmount(amountCents: number, policy: WithdrawalPolicyView): number {
  if (!Number.isFinite(amountCents) || amountCents <= 0) return 0;
  if (!policy.feeEnabled) return 0;
  if (amountCents < policy.feeMinCents || amountCents > policy.feeMaxCents) return 0;
  return policy.feeCents;
}

// Resolve the fee for one specific user. A per-user override (`overrideCents`)
// is a flat fee that is fully independent of the workspace's global policy:
// when present it always applies (including `0` = no fee), ignoring the global
// enabled flag and amount band. `null` falls back to the global policy.
export function feeForUser(amountCents: number, policy: WithdrawalPolicyView, overrideCents: number | null): number {
  if (overrideCents != null) return Math.max(0, Math.round(overrideCents));
  return feeForAmount(amountCents, policy);
}

// Clamp an admin-supplied percentage into the only range the UI supports.
export function normalizePercent(value: number): number | null {
  if (!Number.isFinite(value)) return null;
  const rounded = Math.round(value);
  if (rounded < 0 || rounded > 100) return null;
  return rounded;
}

// One shared sentence so every screen shows the same notice wording.
export function withdrawalPercentNotice(percent: number): string {
  return `Withdrawal is at ${percent}%.`;
}
