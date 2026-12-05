"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { AlertTriangle, CheckCircle2, Info, Loader2, X } from "lucide-react";

export function Logo({ size = 28, withText = true, className }: { size?: number; withText?: boolean; className?: string }) {
  return (
    <span className={clsx("inline-flex items-center gap-2.5", className)}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/logo.svg" width={size} height={size} alt="Hive Code logo" />
      {withText && (
        <span className="text-[17px] font-semibold tracking-tight">
          Hive <span className="bg-gradient-to-r from-accent to-accent2 bg-clip-text text-transparent">Code</span>
        </span>
      )}
    </span>
  );
}

export function DroneHiveCredit({ compact = false }: { compact?: boolean }) {
  return (
    <a
      href="/#about"
      className="inline-flex items-center gap-2 text-xs text-mute hover:text-ink"
      title="Drone Hive Studios | Developer ndrone40"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/dronehive-emblem.png" alt="Drone Hive Studios" width={18} height={18} className="opacity-80" />
      {compact ? "Drone Hive Studios" : "Drone Hive Studios | Developer ndrone40"}
    </a>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={clsx("animate-spin", className || "h-4 w-4")} aria-label="Loading" />;
}

export function PageLoader() {
  return (
    <div className="flex h-[60vh] items-center justify-center text-mute">
      <Spinner className="h-6 w-6" />
    </div>
  );
}

export function ErrorBox({ message, className }: { message: string | null | undefined; className?: string }) {
  if (!message) return null;
  return (
    <div role="alert" className={clsx("flex items-start gap-2 rounded-lg border border-bad/30 bg-bad/10 px-3 py-2 text-sm text-bad", className)}>
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{message}</span>
    </div>
  );
}

export function NoticeBox({ children, tone = "info", className }: { children: React.ReactNode; tone?: "info" | "ok" | "warn"; className?: string }) {
  const Icon = tone === "ok" ? CheckCircle2 : tone === "warn" ? AlertTriangle : Info;
  return (
    <div
      className={clsx(
        "flex items-start gap-2 rounded-lg border px-3 py-2 text-sm",
        tone === "ok" && "border-ok/30 bg-ok/10 text-ok",
        tone === "warn" && "border-warn/30 bg-warn/10 text-warn",
        tone === "info" && "border-accent2/30 bg-accent2/10 text-[#9cc2ff]",
        className,
      )}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0" />
      <div>{children}</div>
    </div>
  );
}

export function EmptyState({ icon: Icon, title, text, action }: { icon: React.ElementType; title: string; text?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-line px-6 py-12 text-center">
      <Icon className="mb-3 h-8 w-8 text-mute" />
      <p className="font-medium">{title}</p>
      {text && <p className="mt-1 max-w-sm text-sm text-mute">{text}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closeRef.current();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  // Move focus into the dialog once, when it opens: the first field, else the first action (not the ✕).
  useEffect(() => {
    if (!open) return;
    const root = ref.current;
    const target = root?.querySelector<HTMLElement>("input:not([type=hidden]),textarea,select") ||
      root?.querySelector<HTMLElement>("[data-modal-body] button") || root?.querySelector<HTMLElement>("button");
    target?.focus();
  }, [open]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" onMouseDown={onClose}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={clsx("card fade-up max-h-[90vh] w-full overflow-auto p-5 shadow-2xl", wide ? "max-w-4xl" : "max-w-md")}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-semibold">{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div data-modal-body>{children}</div>
      </div>
    </div>
  );
}

type ConfirmOpts = { title: string; message: string; confirmLabel?: string; danger?: boolean };
type PromptOpts = { title: string; label: string; initial?: string; placeholder?: string; confirmLabel?: string };

type DialogCtx = {
  confirm: (o: ConfirmOpts) => Promise<boolean>;
  prompt: (o: PromptOpts) => Promise<string | null>;
  toast: (message: string, tone?: "ok" | "bad" | "info") => void;
};

const DialogContext = createContext<DialogCtx | null>(null);

export function DialogProvider({ children }: { children: React.ReactNode }) {
  const [confirmState, setConfirm] = useState<(ConfirmOpts & { resolve: (v: boolean) => void }) | null>(null);
  const [promptState, setPrompt] = useState<(PromptOpts & { resolve: (v: string | null) => void }) | null>(null);
  const [value, setValue] = useState("");
  const [toasts, setToasts] = useState<{ id: number; message: string; tone: string }[]>([]);

  const confirm = useCallback((o: ConfirmOpts) => new Promise<boolean>((resolve) => setConfirm({ ...o, resolve })), []);
  const prompt = useCallback(
    (o: PromptOpts) =>
      new Promise<string | null>((resolve) => {
        setValue(o.initial || "");
        setPrompt({ ...o, resolve });
      }),
    [],
  );
  const toast = useCallback((message: string, tone: "ok" | "bad" | "info" = "ok") => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, message, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4200);
  }, []);

  return (
    <DialogContext.Provider value={{ confirm, prompt, toast }}>
      {children}
      <Modal open={!!confirmState} title={confirmState?.title || ""} onClose={() => { confirmState?.resolve(false); setConfirm(null); }}>
        <p className="text-sm text-mute">{confirmState?.message}</p>
        <div className="mt-5 flex justify-end gap-2">
          <button className="btn-secondary" onClick={() => { confirmState?.resolve(false); setConfirm(null); }}>Cancel</button>
          <button
            className={confirmState?.danger ? "btn-danger" : "btn-primary"}
            onClick={() => { confirmState?.resolve(true); setConfirm(null); }}
          >
            {confirmState?.confirmLabel || "Confirm"}
          </button>
        </div>
      </Modal>
      <Modal open={!!promptState} title={promptState?.title || ""} onClose={() => { promptState?.resolve(null); setPrompt(null); }}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            promptState?.resolve(value.trim() || null);
            setPrompt(null);
          }}
        >
          <label className="label" htmlFor="prompt-input">{promptState?.label}</label>
          <input id="prompt-input" className="input" value={value} placeholder={promptState?.placeholder} onChange={(e) => setValue(e.target.value)} autoFocus />
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={() => { promptState?.resolve(null); setPrompt(null); }}>Cancel</button>
            <button type="submit" className="btn-primary">{promptState?.confirmLabel || "OK"}</button>
          </div>
        </form>
      </Modal>
      <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex flex-col gap-2" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={clsx(
              "fade-up pointer-events-auto max-w-sm rounded-lg border px-4 py-2.5 text-sm shadow-xl",
              t.tone === "ok" && "border-ok/30 bg-[#10241d] text-ok",
              t.tone === "bad" && "border-bad/30 bg-[#2a1416] text-bad",
              t.tone === "info" && "border-line bg-card text-ink",
            )}
          >
            {t.message}
          </div>
        ))}
      </div>
    </DialogContext.Provider>
  );
}

export function useDialogs() {
  const c = useContext(DialogContext);
  if (!c) throw new Error("useDialogs must be inside DialogProvider");
  return c;
}

export function StatCard({ label, value, hint, icon: Icon }: { label: string; value: React.ReactNode; hint?: string; icon?: React.ElementType }) {
  return (
    <div className="card p-4">
      <div className="flex items-center justify-between text-xs text-mute">
        {label}
        {Icon && <Icon className="h-4 w-4" />}
      </div>
      <div className="mt-2 text-2xl font-semibold tracking-tight">{value}</div>
      {hint && <div className="mt-1 text-xs text-mute">{hint}</div>}
    </div>
  );
}

export function Meter({ value, max, label }: { value: number; max: number; label: string }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div>
      <div className="mb-1 flex justify-between text-xs">
        <span className="text-mute">{label}</span>
        <span className="tabular-nums">
          {Math.round(value).toLocaleString()} / {max.toLocaleString()}
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-bg2" role="meter" aria-valuenow={value} aria-valuemax={max} aria-label={label}>
        <div
          className={clsx("h-full rounded-full", pct > 90 ? "bg-bad" : pct > 70 ? "bg-warn" : "bg-accent")}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

export function TextLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="text-accent2 hover:underline">
      {children}
    </Link>
  );
}
