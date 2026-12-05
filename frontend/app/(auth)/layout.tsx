import Link from "next/link";
import { DroneHiveCredit, Logo } from "@/components/ui";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="hex-bg flex min-h-screen flex-col">
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_top,rgba(121,103,248,0.15),transparent_55%)]" />
      <header className="relative mx-auto flex w-full max-w-6xl items-center px-5 py-5">
        <Link href="/" aria-label="Hive Code home"><Logo /></Link>
      </header>
      <main id="main" className="relative flex flex-1 items-start justify-center px-4 pt-6 pb-16 md:pt-14">
        <div className="fade-up w-full max-w-md">{children}</div>
      </main>
      <footer className="relative pb-6 text-center"><DroneHiveCredit /></footer>
    </div>
  );
}
