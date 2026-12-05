"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { post } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { User } from "@/lib/types";
import { ErrorBox, Spinner } from "@/components/ui";
import { GoogleButton } from "@/components/GoogleButton";

function LoginForm() {
  const params = useSearchParams();
  const next = params.get("next") || "/dashboard";
  const router = useRouter();
  const { setUser } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(params.get("error"));
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<"password" | "2fa">(params.get("step") === "2fa" ? "2fa" : "password");
  const [code, setCode] = useState("");

  function done(user: User) {
    setUser(user);
    router.push(user.onboarding ? (next.startsWith("/") ? next : "/dashboard") : "/welcome");
  }

  async function submitCode(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { user } = await post<{ user: User }>("/auth/2fa/verify", { code });
      done(user);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await post<{ user?: User; totp_required?: boolean }>("/auth/login", { email, password });
      if (r.totp_required) {
        setStep("2fa");
        return;
      }
      done(r.user!);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (step === "2fa") {
    return (
      <div className="rounded-xl border border-line bg-card p-7 shadow-panel sm:p-8">
        <h1 className="text-[22px] font-semibold tracking-tight">Two-factor sign-in</h1>
        <p className="mt-1.5 mb-7 text-[13.5px] text-mute">Enter the 6-digit code from your authenticator app, or one of your recovery codes.</p>
        <form onSubmit={submitCode} className="space-y-4">
          <input
            className="input text-center font-mono text-lg tracking-[0.3em]"
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            maxLength={20}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            aria-label="Authentication code"
          />
          <ErrorBox message={error} />
          <button className="btn-primary btn-lg w-full" disabled={busy || code.length < 6}>{busy && <Spinner />} Verify</button>
        </form>
        <button className="mt-4 w-full text-center text-xs text-mute hover:text-ink" onClick={() => { setStep("password"); setError(null); setCode(""); }}>
          Back to sign in
        </button>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-line bg-card p-7 shadow-panel sm:p-8">
      <h1 className="text-[22px] font-semibold tracking-tight">Welcome back</h1>
      <p className="mt-1.5 mb-7 text-[13.5px] text-mute">Sign in to continue building.</p>
      <GoogleButton next={next} />
      <form onSubmit={submit} className="space-y-4">
        <div>
          <label className="label" htmlFor="email">Email</label>
          <input id="email" type="email" autoComplete="email" required className="input" value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div>
          <div className="flex items-center justify-between">
            <label className="label" htmlFor="password">Password</label>
            <Link href="/forgot-password" className="mb-1.5 text-xs text-accent2 hover:underline">Forgot password?</Link>
          </div>
          <input id="password" type="password" autoComplete="current-password" required className="input" value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        <ErrorBox message={error} />
        <button className="btn-primary btn-lg w-full" disabled={busy}>{busy && <Spinner />} Sign in</button>
      </form>
      <p className="mt-6 text-center text-sm text-mute">
        New to Hive Code? <Link href="/register" className="text-accent2 hover:underline">Create an account</Link>
      </p>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
