"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { post } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { ErrorBox, NoticeBox, Spinner } from "@/components/ui";

function Verify() {
  const token = useSearchParams().get("token") || "";
  const { refresh, user } = useAuth();
  const [state, setState] = useState<"working" | "ok" | "error">("working");
  const [error, setError] = useState<string | null>(null);
  const ran = useRef(false);
  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    if (!token) {
      setState("error");
      setError("This link is missing its token.");
      return;
    }
    post("/auth/verify-email", { token })
      .then(() => {
        setState("ok");
        refresh();
      })
      .catch((e) => {
        setState("error");
        setError(e.message);
      });
  }, [token, refresh]);
  return (
    <div className="rounded-xl border border-line bg-card p-7 shadow-panel sm:p-8">
      <h1 className="mb-5 text-[22px] font-semibold tracking-tight">Email verification</h1>
      {state === "working" && <div className="flex items-center gap-2 text-mute"><Spinner /> Verifying…</div>}
      {state === "ok" && (
        <NoticeBox tone="ok">
          Your email is verified. <Link className="underline" href={user ? (user.onboarding ? "/dashboard" : "/welcome") : "/login"}>Continue</Link>
        </NoticeBox>
      )}
      {state === "error" && <ErrorBox message={error} />}
    </div>
  );
}

export default function VerifyPage() {
  return (
    <Suspense>
      <Verify />
    </Suspense>
  );
}
