"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { Bell, BellOff, Check, Info } from "lucide-react";
import { get, post } from "@/lib/api";
import { PageHeader } from "@/components/AppShell";
import { ErrorBox, PageLoader, useDialogs } from "@/components/ui";

type Plan = { id: string; name: string; price: string; tagline: string; available: boolean; features: string[]; limits?: Record<string, number> };
type Plans = { billing_enabled: boolean; current: string; plans: Plan[]; waitlist: string[] };

export default function PlansPage() {
  const { toast } = useDialogs();
  const [d, setD] = useState<Plans | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { get<Plans>("/plans").then(setD).catch((e) => setError(e.message)); }, []);
  if (error) return <ErrorBox message={error} />;
  if (!d) return <PageLoader />;
  const free = d.plans.find((p) => p.id === "free");
  return (
    <div>
      <PageHeader title="Plans" subtitle="Hive Code is free while it's being built. Paid plans are planned, but nothing can be bought yet and no payment details are ever asked for." />
      {!d.billing_enabled && (
        <div className="mb-6 flex gap-2.5 rounded-lg border border-line bg-bg2 p-3.5 text-[13px] text-mute">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-accent2" />
          <span>Billing is switched off. Pro and Ultimate are previews of what&apos;s planned; their details can change before launch. Free cloud hosting is limited and can sleep or stop, so it isn&apos;t unlimited on any plan.</span>
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-3">
        {d.plans.map((p) => {
          const current = d.current === p.id;
          const waiting = d.waitlist.includes(p.id);
          return (
            <section key={p.id} className={clsx("card relative flex flex-col p-6", current && "border-accent/60 shadow-[0_0_0_1px_var(--color-accent)]")}>
              {current && <span className="chip-accent absolute right-4 top-4">Your plan</span>}
              <h2 className="text-lg font-semibold">{p.name}</h2>
              <div className="mt-1 text-2xl font-semibold tracking-tight">{p.price}</div>
              <p className="mt-1 text-sm text-mute">{p.tagline}</p>
              <ul className="mt-4 space-y-2 text-[13px]">
                {p.features.map((f) => <li key={f} className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent2" />{f}</li>)}
              </ul>
              <div className="mt-auto pt-6">
                {current ? (
                  <Link className="btn-secondary w-full" href="/usage">See your usage</Link>
                ) : (
                  <button className="btn-secondary w-full" onClick={async () => {
                    const r = await post<{ waitlist: string[] }>("/plans/waitlist", { plan_id: p.id, join: !waiting });
                    setD({ ...d, waitlist: r.waitlist });
                    toast(waiting ? "You won't be notified" : `We'll let you know in Hive Code when ${p.name} launches`);
                  }}>
                    {waiting ? <><BellOff className="h-4 w-4" /> Stop notifying me</> : <><Bell className="h-4 w-4" /> Notify me when it launches</>}
                  </button>
                )}
              </div>
            </section>
          );
        })}
      </div>
      {free?.limits && (
        <section className="card mt-6 p-5">
          <h2 className="font-medium">Free plan limits on this site</h2>
          <p className="mt-0.5 text-sm text-mute">Set by the site admin. Your own AI keys use your provider&apos;s limits for the AI part.</p>
          <dl className="mt-4 grid gap-x-6 gap-y-2 text-[13px] sm:grid-cols-2 lg:grid-cols-4">
            {[["AI requests / day", free.limits.daily_ai_requests], ["AI requests / month", free.limits.monthly_ai_requests], ["Agent runs / month", free.limits.monthly_agent_runs],
              ["Code run time / day", `${free.limits.daily_exec_seconds}s`], ["Storage", `${free.limits.storage_mb} MB`], ["Projects", free.limits.max_projects],
              ["Running bots / jobs", free.limits.max_running_jobs], ["Deployments", free.limits.max_deployments]].map(([k, v]) => (
              <div key={String(k)} className="flex justify-between border-b border-line/60 py-1.5"><dt className="text-mute">{k}</dt><dd className="tabular-nums">{typeof v === "number" ? v.toLocaleString() : v}</dd></div>
            ))}
          </dl>
        </section>
      )}
    </div>
  );
}
