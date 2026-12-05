"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import clsx from "clsx";
import {
  BarChart3,
  BookOpen,
  Bot,
  Blocks,
  Code2,
  Cpu,
  Gem,
  Network,
  Plug,
  FolderKanban,
  Rocket,
  Search,
  Users,
  WifiOff,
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

type NavItem = { href: string; label: string; icon: React.ElementType };
const NAV_GROUPS: { title: string; items: NavItem[] }[] = [
  {
    title: "Build",
    items: [
      { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
      { href: "/projects", label: "Projects", icon: FolderKanban },
      { href: "/workspace", label: "Workspace", icon: Code2 },
      { href: "/assistant", label: "AI Assistant", icon: Bot },
      { href: "/tools", label: "AI Tools", icon: Wrench },
      { href: "/templates", label: "Templates", icon: LayoutTemplate },
    ],
  },
  {
    title: "Ship",
    items: [
      { href: "/deployments", label: "Deployments", icon: Rocket },
      { href: "/teams", label: "Teams", icon: Users },
    ],
  },
  {
    title: "Connect",
    items: [
      { href: "/ai-providers", label: "AI Providers", icon: Cpu },
      { href: "/api-hub", label: "API Hub", icon: Network },
      { href: "/integrations", label: "Integrations", icon: Plug },
    ],
  },
  {
    title: "Platform",
    items: [
      { href: "/extensions", label: "Extensions", icon: Blocks },
      { href: "/usage", label: "Usage", icon: BarChart3 },
      { href: "/plans", label: "Plans", icon: Gem },
      { href: "/docs", label: "Docs", icon: BookOpen },
      { href: "/settings", label: "Settings", icon: Settings },
    ],
  },
];

/** Shows a banner while the browser is offline; requests resume on their own when it's back. */
export function NetworkBanner() {
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => { window.removeEventListener("online", update); window.removeEventListener("offline", update); };
  }, []);
  if (!offline) return null;
  return (
    <div className="fixed inset-x-0 top-0 z-[60] flex items-center justify-center gap-2 bg-warn px-3 py-1 text-xs font-medium text-black" role="status">
      <WifiOff className="h-3.5 w-3.5" /> You're offline. Unsaved edits stay in the editor; save again once you're back online.
    </div>
  );
}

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
  const groups = user?.role === "admin"
    ? NAV_GROUPS.map((g) => (g.title === "Platform" ? { ...g, items: [...g.items, { href: "/admin", label: "Admin", icon: Shield }] } : g))
    : NAV_GROUPS;
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-16 shrink-0 items-center px-5">
        <Link href="/dashboard" onClick={onNavigate} aria-label="Hive Code dashboard">
          <Logo size={28} />
        </Link>
      </div>
      <div className="px-3 pb-3">
        <Link
          href="/search"
          onClick={onNavigate}
          className="flex h-8 items-center gap-2 rounded-md border border-line bg-bg px-2.5 text-[13px] text-mute transition-colors hover:border-line2 hover:text-ink"
        >
          <Search className="h-3.5 w-3.5 shrink-0" /> <span className="whitespace-nowrap">Search everything</span>
          <span className="ml-auto flex gap-0.5"><kbd className="kbd">Ctrl</kbd><kbd className="kbd">K</kbd></span>
        </Link>
      </div>
      <nav className="flex-1 overflow-y-auto px-3 pb-3" aria-label="App">
        {groups.map((g) => (
          <div key={g.title} className="mt-4 first:mt-1">
            <div className="mb-1.5 px-2.5 text-[10px] font-semibold uppercase tracking-[0.2em] text-faint">{g.title}</div>
            <div className="space-y-px">
              {g.items.map((n) => {
                const active = pathname === n.href || (n.href !== "/dashboard" && pathname.startsWith(n.href));
                return (
                  <Link
                    key={n.href}
                    href={n.href}
                    onClick={onNavigate}
                    aria-current={active ? "page" : undefined}
                    className={clsx(
                      "group relative flex h-8 items-center gap-2.5 rounded-md px-2.5 text-[13px] transition-colors duration-150",
                      active ? "bg-card2 font-medium text-ink" : "text-mute hover:bg-card hover:text-ink",
                    )}
                  >
                    <span
                      className={clsx(
                        "absolute left-0 top-1/2 h-4 w-[2px] -translate-y-1/2 rounded-full bg-accent transition-opacity duration-150",
                        active ? "opacity-100" : "opacity-0",
                      )}
                    />
                    <n.icon className={clsx("h-4 w-4 shrink-0", active ? "text-accent" : "text-faint group-hover:text-mute")} strokeWidth={1.75} />
                    {n.label}
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>
      <div className="border-t border-line p-3">
        {user && (
          <div className="flex items-center gap-2.5 rounded-md px-1.5 py-1">
            <UserAvatar name={user.name || user.email} url={user.avatar_url} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-medium">{user.name || user.email}</div>
              <div className="truncate text-[11px] capitalize text-mute">{user.skill_level || "new"} · {user.role}</div>
            </div>
            <button className="icon-btn" onClick={logout} aria-label="Sign out" data-tip="Sign out">
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        )}
        <div className="mt-2 px-1.5">
          <DroneHiveCredit compact />
        </div>
      </div>
    </div>
  );
}

/** Hexagon avatar (the hive cell), with the user's photo or initial. */
export function UserAvatar({ name, url, size = 32 }: { name: string; url?: string | null; size?: number }) {
  return (
    <span className="hex relative inline-flex shrink-0 items-center justify-center bg-accent/90" style={{ width: size, height: Math.round(size * 1.1) }}>
      <span className="hex absolute inset-[1.5px] flex items-center justify-center bg-card2 text-[12px] font-semibold text-accent">
        {url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt="" className="h-full w-full object-cover" referrerPolicy="no-referrer" />
        ) : (
          name[0]?.toUpperCase()
        )}
      </span>
    </span>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, loading } = useRequireAuth();
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const pathname = usePathname();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); router.push("/search"); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router]);
  if (loading || !user) return <PageLoader />;
  return (
    <div className="flex min-h-screen">
      <NetworkBanner />
      <aside className="sticky top-0 hidden h-screen w-[248px] shrink-0 border-r border-line bg-bg2 md:block">
        <Sidebar />
      </aside>
      <div
        className={clsx("fixed inset-0 z-40 bg-black/70 transition-opacity duration-200 md:hidden", open ? "opacity-100" : "pointer-events-none opacity-0")}
        onClick={() => setOpen(false)}
        aria-hidden={!open}
      >
        <aside
          className={clsx("h-full w-[268px] border-r border-line bg-bg2 shadow-float transition-transform duration-250 ease-[var(--ease-out-quint)]", open ? "translate-x-0" : "-translate-x-full")}
          onClick={(e) => e.stopPropagation()}
        >
          <Sidebar onNavigate={() => setOpen(false)} />
        </aside>
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-line bg-bg/95 px-4 md:hidden">
          <button className="icon-btn" onClick={() => setOpen(!open)} aria-label={open ? "Close menu" : "Open menu"}>
            {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
          <Link href="/dashboard" aria-label="Dashboard"><Logo size={22} /></Link>
        </div>
        <main id="main" key={pathname} className="page-enter mx-auto w-full max-w-[1180px] flex-1 px-5 py-8 md:px-10 md:py-10">
          <VerifyBanner />
          {children}
        </main>
      </div>
    </div>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: React.ReactNode }) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-line pb-6">
      <div className="min-w-0">
        <h1 className="text-[26px] font-semibold leading-tight tracking-tight">{title}</h1>
        {subtitle && <p className="mt-1.5 max-w-2xl text-[13.5px] leading-relaxed text-mute">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}
