"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import clsx from "clsx";
import {
  BarChart3,
  Bot,
  Code2,
  FolderKanban,
  LayoutDashboard,
  LayoutTemplate,
  LogOut,
  Menu,
  Settings,
  Shield,
  Wrench,
  X,
} from "lucide-react";
import { post } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { DroneHiveCredit, Logo, NoticeBox, PageLoader, useDialogs } from "./ui";

const NAV = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/assistant", label: "AI Assistant", icon: Bot },
  { href: "/projects", label: "My Projects", icon: FolderKanban },
  { href: "/workspace", label: "Workspace", icon: Code2 },
  { href: "/tools", label: "AI Tools", icon: Wrench },
  { href: "/templates", label: "Templates", icon: LayoutTemplate },
  { href: "/usage", label: "Usage", icon: BarChart3 },
  { href: "/settings", label: "Settings", icon: Settings },
];

export function useRequireAuth() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  useEffect(() => {
    if (!loading && !user) router.replace(`/login?next=${encodeURIComponent(pathname)}`);
  }, [loading, user, router, pathname]);
  return { user, loading };
}

export function VerifyBanner() {
  const { user } = useAuth();
  const { toast } = useDialogs();
  const [sent, setSent] = useState(false);
  if (!user || user.email_verified) return null;
  return (
    <NoticeBox tone="warn" className="mb-5">
      Please verify your email ({user.email}) to use the AI features.{" "}
      <button
        className="underline"
        disabled={sent}
        onClick={async () => {
          try {
            const r = await post<{ email_delivery: boolean }>("/auth/resend-verification");
            setSent(true);
            toast(r.email_delivery ? "Verification email sent." : "Email sending isn't configured on this server; check the server log for the link.", r.email_delivery ? "ok" : "info");
          } catch (e) {
            toast((e as Error).message, "bad");
          }
        }}
      >
        {sent ? "Sent!" : "Resend the email"}
      </button>
    </NoticeBox>
  );
}

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const { user, logout } = useAuth();
  const items = user?.role === "admin" ? [...NAV, { href: "/admin", label: "Admin", icon: Shield }] : NAV;
  return (
    <div className="flex h-full flex-col">
      <div className="px-4 py-5">
        <Link href="/dashboard" onClick={onNavigate} aria-label="Dashboard">
          <Logo />
        </Link>
      </div>
      <nav className="flex-1 space-y-0.5 px-2" aria-label="App">
        {items.map((n) => {
          const active = pathname === n.href || (n.href !== "/dashboard" && pathname.startsWith(n.href));
          return (
            <Link
              key={n.href}
              href={n.href}
              onClick={onNavigate}
              aria-current={active ? "page" : undefined}
              className={clsx(
                "flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors",
                active ? "bg-accent/12 text-ink ring-1 ring-accent/25" : "text-mute hover:bg-card hover:text-ink",
              )}
            >
              <n.icon className={clsx("h-4 w-4", active && "text-accent")} />
              {n.label}
            </Link>
          );
        })}
      </nav>
      <div className="border-t border-line p-3">
        {user && (
          <div className="mb-3 flex items-center gap-2.5 px-1">
            {user.avatar_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={user.avatar_url} alt="" className="h-8 w-8 rounded-full" referrerPolicy="no-referrer" />
            ) : (
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-accent/20 text-sm font-semibold text-accent">
                {(user.name || user.email)[0]?.toUpperCase()}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm">{user.name || user.email}</div>
              <div className="truncate text-[11px] capitalize text-mute">{user.skill_level || "new"} · {user.role}</div>
            </div>
            <button className="icon-btn" onClick={logout} aria-label="Sign out" title="Sign out">
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        )}
        <div className="px-1">
          <DroneHiveCredit compact />
        </div>
      </div>
    </div>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, loading } = useRequireAuth();
  const [open, setOpen] = useState(false);
  if (loading || !user) return <PageLoader />;
  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 border-r border-line bg-bg2/60 md:block">
        <Sidebar />
      </aside>
      {open && (
        <div className="fixed inset-0 z-40 bg-black/60 md:hidden" onClick={() => setOpen(false)}>
          <aside className="h-full w-64 border-r border-line bg-bg2" onClick={(e) => e.stopPropagation()}>
            <Sidebar onNavigate={() => setOpen(false)} />
          </aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-3 border-b border-line px-4 py-3 md:hidden">
          <button className="icon-btn" onClick={() => setOpen(!open)} aria-label="Open menu">
            {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
          <Logo size={22} />
        </div>
        <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-5 py-7 md:px-8">
          <VerifyBanner />
          {children}
        </main>
      </div>
    </div>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: React.ReactNode }) {
  return (
    <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-mute">{subtitle}</p>}
      </div>
      {actions && <div className="flex gap-2">{actions}</div>}
    </div>
  );
}
