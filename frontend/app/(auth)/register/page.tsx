"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, X } from "lucide-react";
import { post } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { User } from "@/lib/types";
import { ErrorBox, Spinner } from "@/components/ui";
import { GoogleButton } from "@/components/GoogleButton";

export default function RegisterPage() {
  const router = useRouter();
  const { setUser } = useAuth();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const rules = [
    { ok: password.length >= 10, text: "At least 10 characters" },
    { ok: /[a-z]/.test(password) && /[A-Z]/.test(password), text: "Upper and lower case letters" },
    { ok: /\d/.test(password), text: "At least one number" },
  ];

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!rules.every((r) => r.ok)) return setError("Please choose a stronger password.");
    setBusy(true);
    setError(null);
    try {
      const { user } = await post<{ user: User }>("/auth/register", { name, email, password });
      setUser(user);
      router.push("/welcome");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-line bg-card p-7 shadow-panel sm:p-8">
      <h1 className="text-[22px] font-semibold tracking-tight">Create your Hive Code account</h1>
      <p className="mt-1.5 mb-7 text-[13.5px] text-mute">Free forever. Takes 30 seconds.</p>
      <GoogleButton next="/welcome" label="Sign up with Google" />
      <form onSubmit={submit} className="space-y-4">
        <div>
          <label className="label" htmlFor="name">Name</label>
          <input id="name" autoComplete="name" className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
        </div>
        <div>
          <label className="label" htmlFor="email">Email</label>
          <input id="email" type="email" autoComplete="email" required className="input" value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="password">Password</label>
          <input id="password" type="password" autoComplete="new-password" required className="input" value={password} onChange={(e) => setPassword(e.target.value)} />
          <ul className="mt-2 space-y-1">
            {rules.map((r) => (
              <li key={r.text} className={`flex items-center gap-1.5 text-xs ${r.ok ? "text-ok" : "text-mute"}`}>
                {r.ok ? <Check className="h-3 w-3" /> : <X className="h-3 w-3" />} {r.text}
              </li>
            ))}
          </ul>
        </div>
        <ErrorBox message={error} />
        <button className="btn-primary btn-lg w-full" disabled={busy}>{busy && <Spinner />} Create account</button>
      </form>
      <p className="mt-6 text-center text-sm text-mute">
        Already have an account? <Link href="/login" className="text-accent2 hover:underline">Sign in</Link>
      </p>
    </div>
  );
}
