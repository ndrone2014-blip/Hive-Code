import Link from "next/link";
import { Bot, Code2, MonitorSmartphone } from "lucide-react";
import { DroneHiveCredit, DroneHiveLogo, HexIcon, Logo } from "@/components/brand";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
      {/* Brand panel (desktop) */}
      <aside className="relative hidden overflow-hidden border-r border-line bg-bg2 lg:flex lg:flex-col">
        <div className="hex-bg pointer-events-none absolute inset-0 [mask-image:linear-gradient(160deg,#000_10%,transparent_75%)]" aria-hidden />
        <div className="pointer-events-none absolute -left-40 -top-40 h-[520px] w-[520px] bg-[radial-gradient(circle,rgba(211,142,11,0.10),transparent_65%)]" aria-hidden />
        <div className="relative flex flex-1 flex-col justify-between p-12 xl:p-16">
          <Link href="/" aria-label="Hive Code home" className="w-fit">
            <Logo size={30} />
          </Link>
          <div className="max-w-md">
            <div className="eyebrow">Hive Code</div>
            <h2 className="mt-4 text-[34px] font-semibold leading-[1.12] tracking-[-0.02em]">The development platform from Drone Hive Studios.</h2>
            <ul className="mt-10 space-y-6">
              {[
                [Code2, "A professional IDE in your browser", "Git, terminals, tests and a time-travel debugger."],
                [MonitorSmartphone, "Preview and ship", "Device previews, deploy history and one-click rollback."],
                [Bot, "Discord bots, hosted", "Real status, masked logs and crash explanations."],
              ].map(([Icon, title, text]) => (
                <li key={title as string} className="flex gap-4">
                  <HexIcon icon={Icon as React.ElementType} size={36} />
                  <div>
                    <div className="text-[14px] font-semibold">{title as string}</div>
                    <div className="mt-0.5 text-[13px] text-mute">{text as string}</div>
                  </div>
                </li>
              ))}
            </ul>
          </div>
          <div className="flex items-end justify-between gap-6">
            <DroneHiveLogo width={120} className="opacity-80" />
            <span className="text-[11px] uppercase tracking-[0.2em] text-faint">Websites · Bots · Games</span>
          </div>
        </div>
      </aside>

      {/* Form */}
      <div className="relative flex min-h-screen flex-col">
        <header className="flex h-16 items-center px-6 lg:hidden">
          <Link href="/" aria-label="Hive Code home"><Logo size={26} /></Link>
        </header>
        <main id="main" className="flex flex-1 items-start justify-center px-5 pb-12 pt-6 sm:items-center sm:pt-0">
          <div className="page-enter w-full max-w-[400px]">{children}</div>
        </main>
        <footer className="flex justify-center pb-6"><DroneHiveCredit /></footer>
      </div>
    </div>
  );
}
