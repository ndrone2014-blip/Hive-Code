"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import clsx from "clsx";
import { RefreshCw } from "lucide-react";
import type { JobStatus } from "@/lib/types";

/** Load data from the API, with loading/error state and a reload function. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const d = await fnRef.current();
      setData(d);
      setError(null);
      return d;
    } catch (e) {
      setError((e as Error).message);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { reload(); }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return { data, setData, error, loading, reload };
}

export function PanelHeader({ title, children, onRefresh, loading }: { title: string; children?: React.ReactNode; onRefresh?: () => void; loading?: boolean }) {
  return (
    <div className="flex h-9 shrink-0 items-center gap-1 border-b border-line px-2">
      <h2 className="truncate text-[11px] font-semibold uppercase tracking-wide text-mute">{title}</h2>
      <div className="ml-auto flex items-center gap-0.5">
        {children}
        {onRefresh && (
          <button className="icon-btn" onClick={onRefresh} aria-label={`Refresh ${title}`} title="Refresh">
            <RefreshCw className={clsx("h-3.5 w-3.5", loading && "animate-spin")} />
          </button>
        )}
      </div>
    </div>
  );
}

export function Section({ title, children, right, className }: { title: string; children: React.ReactNode; right?: React.ReactNode; className?: string }) {
  return (
    <section className={clsx("border-b border-line/70 px-2 py-2", className)}>
      <div className="mb-1.5 flex items-center gap-2">
        <h3 className="text-[11px] font-semibold uppercase tracking-wide text-mute">{title}</h3>
        <div className="ml-auto">{right}</div>
      </div>
      {children}
    </section>
  );
}

const STATUS_STYLE: Record<string, { dot: string; label: string }> = {
  online: { dot: "bg-ok", label: "Online" },
  starting: { dot: "bg-warn animate-pulse", label: "Starting" },
  restarting: { dot: "bg-warn animate-pulse", label: "Restarting" },
  offline: { dot: "bg-mute", label: "Offline" },
  stopped: { dot: "bg-mute", label: "Stopped" },
  crashed: { dot: "bg-bad", label: "Crashed" },
  error: { dot: "bg-bad", label: "Error" },
};

export function StatusBadge({ status }: { status: JobStatus | "never" | null | undefined }) {
  const s = STATUS_STYLE[status || ""] || { dot: "bg-mute", label: status === "never" || !status ? "Not started" : status };
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-bg px-2 py-0.5 text-[11px]" data-status={status || "never"}>
      <span className={clsx("h-2 w-2 rounded-full", s.dot)} aria-hidden /> {s.label}
    </span>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="px-2 py-3 text-xs text-mute">{children}</div>;
}

export function Err({ message }: { message: string | null | undefined }) {
  if (!message) return null;
  return <div className="m-2 rounded-md border border-bad/40 bg-bad/10 px-2 py-1.5 text-xs text-bad" role="alert">{message}</div>;
}

export function timeAgo(iso: string | null | undefined): string {
  if (!iso) return "";
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return new Date(iso).toLocaleDateString();
}

export function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
