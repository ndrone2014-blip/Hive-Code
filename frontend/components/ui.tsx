"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import clsx from "clsx";
import { AlertTriangle, CheckCircle2, Info, Loader2, X } from "lucide-react";
import { HexIcon } from "./brand";

export { DroneHiveCredit, DroneHiveLogo, HexIcon, Logo } from "./brand";

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={clsx("animate-spin", className || "h-4 w-4")} aria-label="Loading" />;
}

export function PageLoader() {
  return (
    <div className="flex h-[60vh] flex-col items-center justify-center gap-4 text-mute" role="status" aria-label="Loading">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/emblem-white.png" alt="" width={34} height={35} className="animate-pulse opacity-60" style={{ width: 34, height: "auto" }} />
      <div className="progress-bar w-28 rounded-full" />
    </div>
  );
}

export function ErrorBox({ message, className }: { message: string | null | undefined; className?: string }) {
  if (!message) return null;
  return (
    <div role="alert" className={clsx("flex items-start gap-2.5 rounded-md border border-bad/30 bg-bad/[0.07] px-3 py-2.5 text-[13px] text-[#f08a82]", className)}>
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
        "flex items-start gap-2.5 rounded-md border px-3 py-2.5 text-[13px]",
        tone === "ok" && "border-ok/30 bg-ok/[0.07] text-[#8fd1aa]",
        tone === "warn" && "border-accent/30 bg-accent/[0.07] text-accent2",
        tone === "info" && "border-line2 bg-card text-info",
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
    <div className="hex-bg flex flex-col items-center justify-center rounded-lg border border-dashed border-line2 px-6 py-14 text-center">
      <HexIcon icon={Icon} size={48} className="mb-4" />
      <p className="text-[15px] font-semibold">{title}</p>
      {text && <p className="mt-1.5 max-w-sm text-[13px] leading-relaxed text-mute">{text}</p>}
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
  if (!open || typeof document === "undefined") return null;
  // Portal to <body>: a transformed ancestor (page enter animation) would otherwise trap `position: fixed`.
  return createPortal(
    <div className="overlay-in fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onMouseDown={onClose}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={clsx("animate-pop max-h-[90vh] w-full overflow-auto rounded-xl border border-line2 bg-card shadow-float", wide ? "max-w-4xl" : "max-w-md")}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <h2 className="text-[15px] font-semibold tracking-tight">{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div data-modal-body className="p-5">{children}</div>
      </div>
    </div>,
    document.body,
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
        {toasts.map((t) => {
          const Icon = t.tone === "ok" ? CheckCircle2 : t.tone === "bad" ? AlertTriangle : Info;
          return (
            <div
              key={t.id}
              className="animate-pop pointer-events-auto flex max-w-sm items-start gap-2.5 rounded-lg border border-line2 bg-card py-2.5 pl-3 pr-4 text-[13px] text-ink shadow-float"
            >
              <Icon className={clsx("mt-0.5 h-4 w-4 shrink-0", t.tone === "ok" ? "text-ok" : t.tone === "bad" ? "text-bad" : "text-accent")} />
              <span className="leading-relaxed">{t.message}</span>
            </div>
          );
        })}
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
    <div className="card relative overflow-hidden p-4">
      <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-[0.14em] text-mute">
        {label}
        {Icon && <Icon className="h-4 w-4 text-faint" strokeWidth={1.75} />}
      </div>
      <div className="mt-2.5 text-[26px] font-semibold tabular-nums tracking-tight">{value}</div>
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
      <div className="h-1.5 overflow-hidden rounded-full bg-card2" role="meter" aria-valuenow={value} aria-valuemax={max} aria-label={label}>
        <div
          className={clsx("h-full rounded-full transition-[width] duration-500 ease-out", pct > 90 ? "bg-bad" : pct > 70 ? "bg-warn" : "bg-accent")}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

export function TextLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="text-accent2 underline-offset-2 hover:underline">
      {children}
    </Link>
  );
}
