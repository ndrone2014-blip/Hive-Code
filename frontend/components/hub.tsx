import clsx from "clsx";

/** Honest pricing labels shared by the AI Providers page, API Hub and Integrations. */
const KINDS: Record<string, { label: string; cls: string; title: string }> = {
  free: { label: "Free", cls: "border-ok/35 bg-ok/10 text-ok", title: "Has a free tier (with limits set by the provider)." },
  limited: { label: "Limited free", cls: "border-ok/25 bg-ok/5 text-ok", title: "A small free allowance, then paid." },
  trial: { label: "Trial", cls: "border-warn/35 bg-warn/10 text-warn", title: "Free trial key or credits, not meant for production." },
  local: { label: "Self-hosted", cls: "border-line2 bg-bg2 text-info", title: "Runs on your own machine or server." },
  subscription: { label: "Subscription", cls: "border-bad/30 bg-bad/10 text-[#f08a82]", title: "Needs a paid plan." },
  paid: { label: "Paid", cls: "border-bad/30 bg-bad/10 text-[#f08a82]", title: "No free tier for API use." },
};

export function PriceBadge({ kind, className }: { kind: string; className?: string }) {
  const k = KINDS[kind] ?? { label: kind, cls: "", title: "" };
  return (
    <span title={k.title} className={clsx("chip", k.cls, className)}>
      {k.label}
    </span>
  );
}

export function ago(seconds: number): string {
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`;
  return `${Math.round(seconds / 3600)} h ago`;
}

export const FAILURE_TEXT: Record<string, string> = {
  rate_limit: "Rate limited",
  auth: "Key rejected",
  payment: "Needs credits",
  model: "Model unavailable",
  outage: "Provider error",
  error: "Request failed",
};
