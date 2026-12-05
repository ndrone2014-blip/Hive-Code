"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { post } from "@/lib/api";
import { ErrorBox, NoticeBox, Spinner } from "@/components/ui";

function ResetForm() {
  const token = useSearchParams().get("token") || "";
  const [password, setPassword] = useState("");
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(token ? null : "This reset link is missing its token.");
  const [busy, setBusy] = useState(false);
  return (
    <div className="rounded-xl border border-line bg-card p-7 shadow-panel sm:p-8">
      <h1 className="text-[22px] font-semibold tracking-tight">Choose a new password</h1>
      {done ? (
        <NoticeBox tone="ok" className="mt-5">
          Password updated. <Link href="/login" className="underline">Sign in</Link> with your new password.
        </NoticeBox>
      ) : (
        <form
          className="mt-6 space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError(null);
            try {
              await post("/auth/reset-password", { token, password });
              setDone(true);
            } catch (err) {
              setError((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <div>
            <label className="label" htmlFor="password">New password</label>
            <input id="password" type="password" autoComplete="new-password" required minLength={10} className="input" value={password} onChange={(e) => setPassword(e.target.value)} />
            <p className="mt-1.5 text-xs text-mute">At least 10 characters with upper and lower case letters and a number.</p>
          </div>
          <ErrorBox message={error} />
          <button className="btn-primary btn-lg w-full" disabled={busy || !token}>{busy && <Spinner />} Update password</button>
        </form>
      )}
    </div>
  );
}

export default function ResetPage() {
  return (
    <Suspense>
      <ResetForm />
    </Suspense>
  );
}
