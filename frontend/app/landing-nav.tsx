"use client";

import Link from "next/link";
import { useAuth } from "@/lib/auth";

export function LandingNavActions() {
  const { user, loading } = useAuth();
  if (!loading && user) {
    return (
      <Link href="/dashboard" className="btn-primary">
        Open dashboard
      </Link>
    );
  }
  return (
    <div className="flex items-center gap-2">
      <Link href="/login" className="btn-ghost hidden sm:inline-flex">
        Sign in
      </Link>
      <Link href="/register" className="btn-primary">
        Get started
      </Link>
    </div>
  );
}
