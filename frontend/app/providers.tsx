"use client";

import { AuthProvider } from "@/lib/auth";
import { DialogProvider } from "@/components/ui";

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <AuthProvider>
      <DialogProvider>{children}</DialogProvider>
    </AuthProvider>
  );
}
