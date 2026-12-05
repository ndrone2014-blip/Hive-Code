"use client";

import { useState } from "react";
import Link from "next/link";
import { post } from "@/lib/api";
import { ErrorBox, NoticeBox, Spinner } from "@/components/ui";

export default function ForgotPage() {
  const [email, setEmail] = useState("");
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="card p-7">
      <h1 className="text-xl font-semibold">Reset your password</h1>
      <p className="mt-1 mb-6 text-sm text-mute">We&apos;ll email you a link to choose a new password.</p>
      {done ? (
        <NoticeBox tone="ok">If an account exists for {email}, a reset link is on its way. It expires in 1 hour.</NoticeBox>
      ) : (
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError(null);
            try {
              await post("/auth/forgot-password", { email });
              setDone(true);
            } catch (err) {
              setError((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <div>
            <label className="label" htmlFor="email">Email</label>
            <input id="email" type="email" required className="input" value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <ErrorBox message={error} />
          <button className="btn-primary w-full py-2.5" disabled={busy}>{busy && <Spinner />} Send reset link</button>
        </form>
      )}
      <p className="mt-6 text-center text-sm"><Link href="/login" className="text-accent2 hover:underline">Back to sign in</Link></p>
    </div>
  );
}
