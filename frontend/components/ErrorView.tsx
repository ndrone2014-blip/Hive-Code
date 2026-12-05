"use client";

import { useEffect } from "react";
import Link from "next/link";
import { AlertTriangle, RotateCcw } from "lucide-react";

/** Shown by the route error boundaries: the page crashed, but the rest of the app (and saved work) is fine. */
export function ErrorView({ error, reset, home = "/dashboard" }: { error: Error & { digest?: string }; reset: () => void; home?: string }) {
  useEffect(() => { console.error(error); }, [error]);
  return (
    <div className="flex min-h-[60vh] items-center justify-center p-6">
      <div className="max-w-md rounded-xl border border-line bg-card p-6 text-center">
        <AlertTriangle className="mx-auto mb-3 h-8 w-8 text-warn" />
        <h1 className="text-lg font-semibold">This page hit a problem</h1>
        <p className="mt-2 text-sm text-mute">
          Everything you saved is safe. Try again, and if it keeps happening, reload the page.
          {error.digest && <span className="mt-1 block font-mono text-[11px]">Reference: {error.digest}</span>}
        </p>
        <div className="mt-5 flex justify-center gap-2">
          <button className="btn-primary" onClick={reset}><RotateCcw className="h-4 w-4" /> Try again</button>
          <Link className="btn-secondary" href={home}>Go to dashboard</Link>
        </div>
      </div>
    </div>
  );
}
