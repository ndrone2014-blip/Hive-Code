import Link from "next/link";
import {
  ArrowRight,
  Bot,
  Braces,
  CheckCircle2,
  ClipboardCheck,
  Cloud,
  Eye,
  FileDiff,
  GraduationCap,
  History,
  KeyRound,
  Lock,
  MessageSquareCode,
  Play,
  ShieldCheck,
  Sparkles,
  TriangleAlert,
  Wand2,
  Zap,
} from "lucide-react";
import { DroneHiveCredit, Logo } from "@/components/ui";
import { LandingNavActions } from "./landing-nav";

const features = [
  { icon: TriangleAlert, title: "Hive Guard live warnings", text: "Your code is checked as you type. Syntax errors, undefined names, unclosed brackets and infinite loops get underlined before you ever press Run, with a plain-English hint." },
  { icon: Wand2, title: "One-click AI fixes", text: "Hover any problem and choose “Fix with Hive AI”. You see the explanation and the exact change before it's applied." },
  { icon: Sparkles, title: "Smart autofill", text: "Ghost-text AI completions (press Tab to accept), snippets for 15 languages and Emmet for HTML and CSS, so you type a lot less." },
  { icon: MessageSquareCode, title: "Comment-to-code", text: "Write a comment describing what you want, press Ctrl+Enter, and Hive writes the code right below it." },
  { icon: Bot, title: "AI agent you stay in control of", text: "The agent reads your project, writes a plan, and proposes real file changes as diffs. Nothing is written until you approve it." },
  { icon: GraduationCap, title: "Adapts to your level", text: "A 2-minute skill check at sign-up tunes every explanation, from total beginner to expert." },
  { icon: History, title: "Time machine", text: "Every save and every agent edit is recorded. Roll any file back with one click." },
  { icon: Play, title: "Run code instantly", text: "Run Python, JavaScript and TypeScript right in your browser, preview websites live, or run tests in an isolated server sandbox." },
  { icon: Cloud, title: "Google sign-in and Drive backups", text: "Sign in with Google and back your projects up to your own Google Drive in one click." },
];

const steps = [
  { n: "1", title: "Tell Hive what you want", text: "“Add a login form”, “why does this crash?”, or “write tests for main.py”." },
  { n: "2", title: "Review the plan and diffs", text: "See every file the agent wants to create, edit or delete, with risky changes flagged." },
  { n: "3", title: "Approve, and it's built", text: "Approved changes are applied, checked for errors and tested. Undo it all with one click." },
];

const providers = [
  { name: "Google Gemini", text: "Generous free tier. Great default." },
  { name: "Groq", text: "Very fast open models with a free tier." },
  { name: "OpenRouter", text: "Many models, including free ones." },
  { name: "Ollama", text: "Run models on your own machine." },
];

const faqs = [
  { q: "Is Hive Code free?", a: "Yes. Hive Code itself is free. AI features use providers like Google Gemini, Groq and OpenRouter, which offer free tiers with their own rate limits. You can add your own free API key in Settings, and daily limits keep usage fair." },
  { q: "Which languages are supported?", a: "The editor highlights and autocompletes dozens of languages. The AI helps with Python, JavaScript, TypeScript, HTML, CSS, Java, C++, C#, Lua, SQL, PHP, Go, Rust, Ruby and Swift. Python, JavaScript and TypeScript run in your browser; the server sandbox (when enabled) also runs Lua, Ruby, C and C++." },
  { q: "Can the AI change my files without asking?", a: "No. The agent can read your project on its own, but every create, edit, delete or command needs your approval first, and everything it changes can be reverted." },
  { q: "Is my code private?", a: "Projects belong to your account only and are never visible to other users. Code you send to the AI is processed by the AI provider you choose. API keys you add are encrypted and never shown again." },
  { q: "Do I need to install anything?", a: "No. Hive Code runs in your browser. Sign in with Google or email and start coding." },
];

export default function Landing() {
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-40 border-b border-line/60 bg-bg/80 backdrop-blur">
        <nav className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5" aria-label="Main">
          <Link href="/" aria-label="Hive Code home">
            <Logo />
          </Link>
          <div className="hidden items-center gap-7 text-sm text-mute md:flex">
            <a href="#features" className="hover:text-ink">Features</a>
            <a href="#how" className="hover:text-ink">How it works</a>
            <a href="#security" className="hover:text-ink">Security</a>
            <a href="#pricing" className="hover:text-ink">Pricing</a>
            <a href="#faq" className="hover:text-ink">FAQ</a>
          </div>
          <LandingNavActions />
        </nav>
      </header>

      <main id="main">
        {/* Hero */}
        <section className="hex-bg relative overflow-hidden">
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(121,103,248,0.18),transparent_60%)]" />
          <div className="relative mx-auto grid max-w-6xl items-center gap-12 px-5 py-20 md:grid-cols-[1.1fr_1fr] md:py-28">
            <div className="fade-up">
              <span className="chip mb-5 !text-xs">
                <Zap className="h-3 w-3 text-accent" /> Free AI coding workspace in your browser
              </span>
              <h1 className="text-4xl font-semibold leading-[1.1] tracking-tight md:text-6xl">
                Code that tells you it&apos;s broken{" "}
                <span className="bg-gradient-to-r from-accent to-accent2 bg-clip-text text-transparent">before you run it.</span>
              </h1>
              <p className="mt-5 max-w-xl text-lg text-mute">
                Hive Code is an editor, an AI assistant and an AI agent in one tab. It catches mistakes as you type, fills in code for you,
                and builds features you approve, at your skill level.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <Link href="/register" className="btn-primary px-5 py-2.5 text-base">
                  Get started free <ArrowRight className="h-4 w-4" />
                </Link>
                <Link href="/login" className="btn-secondary px-5 py-2.5 text-base">Sign in</Link>
                <a href="#features" className="btn-ghost px-5 py-2.5 text-base">Explore features</a>
              </div>
              <p className="mt-4 text-xs text-mute">No credit card. Sign in with Google or email.</p>
            </div>

            {/* Editor illustration */}
            <div className="fade-up card overflow-hidden shadow-2xl shadow-accent/10" aria-hidden="true">
              <div className="flex items-center gap-1.5 border-b border-line bg-bg2 px-3 py-2">
                <span className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]" />
                <span className="h-2.5 w-2.5 rounded-full bg-[#febc2e]" />
                <span className="h-2.5 w-2.5 rounded-full bg-[#28c840]" />
                <span className="ml-3 rounded bg-card px-2 py-0.5 font-mono text-[11px] text-mute">game.py</span>
              </div>
              <pre className="overflow-hidden p-4 font-mono text-[13px] leading-6">
                <span className="text-[#b4a7ff]">def</span> <span className="text-[#7ab8ff]">score</span>(hits, misses):{"\n"}
                {"    "}total = hits + misses{"\n"}
                {"    "}<span className="text-[#b4a7ff]">return</span> hits / <span className="underline decoration-bad decoration-wavy underline-offset-4">totl</span>{"\n"}
                {"\n"}
                <span className="text-[#6b7488]"># hive: print the score for 8 hits and 2 misses</span>{"\n"}
                <span className="text-mute/60">print(score(8, 2))</span>
              </pre>
              <div className="mx-4 mb-4 rounded-lg border border-bad/30 bg-bad/10 p-3 text-xs">
                <div className="flex items-center gap-1.5 font-medium text-bad">
                  <TriangleAlert className="h-3.5 w-3.5" /> undefined name &apos;totl&apos;
                </div>
                <p className="mt-1 text-mute">This name hasn&apos;t been defined yet. Did you mean <code className="text-ink">total</code>?</p>
                <div className="mt-2 flex gap-2">
                  <span className="rounded bg-accent px-2 py-0.5 text-white">✨ Fix with Hive AI</span>
                  <span className="rounded border border-line px-2 py-0.5 text-mute">Explain</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Intro */}
        <section className="border-y border-line bg-bg2/50">
          <div className="mx-auto grid max-w-6xl gap-6 px-5 py-12 text-center md:grid-cols-4">
            {[
              ["15+", "languages the AI understands"],
              ["4", "AI providers, with automatic fallback"],
              ["0", "changes without your approval"],
              ["$0", "to start coding today"],
            ].map(([n, t]) => (
              <div key={t}>
                <div className="text-3xl font-semibold">{n}</div>
                <div className="mt-1 text-sm text-mute">{t}</div>
              </div>
            ))}
          </div>
        </section>

        {/* Features */}
        <section id="features" className="mx-auto max-w-6xl scroll-mt-20 px-5 py-20">
          <h2 className="text-3xl font-semibold tracking-tight">Everything you need, nothing to install</h2>
          <p className="mt-2 max-w-2xl text-mute">Built for people learning their first language and for pros who want an AI pair programmer that actually edits the project.</p>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {features.map((f) => (
              <div key={f.title} className="card p-5 transition-colors hover:border-accent/40">
                <f.icon className="h-5 w-5 text-accent" />
                <h3 className="mt-3 font-medium">{f.title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-mute">{f.text}</p>
              </div>
            ))}
          </div>
        </section>

        {/* How it works */}
        <section id="how" className="scroll-mt-20 border-y border-line bg-bg2/50">
          <div className="mx-auto max-w-6xl px-5 py-20">
            <h2 className="text-3xl font-semibold tracking-tight">How the Hive Agent works</h2>
            <p className="mt-2 text-mute">Understand → Plan → Propose → Execute → Verify → Report. You approve every step that changes something.</p>
            <div className="mt-10 grid gap-4 md:grid-cols-3">
              {steps.map((s) => (
                <div key={s.n} className="card p-6">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent/15 font-semibold text-accent">{s.n}</div>
                  <h3 className="mt-4 font-medium">{s.title}</h3>
                  <p className="mt-1.5 text-sm text-mute">{s.text}</p>
                </div>
              ))}
            </div>
            <div className="mt-6 grid gap-3 text-sm text-mute sm:grid-cols-3">
              <div className="flex items-center gap-2"><FileDiff className="h-4 w-4 text-accent2" /> Side-by-side diffs for every change</div>
              <div className="flex items-center gap-2"><ClipboardCheck className="h-4 w-4 text-accent2" /> Automatic checks and tests after edits</div>
              <div className="flex items-center gap-2"><History className="h-4 w-4 text-accent2" /> One-click revert of a whole agent run</div>
            </div>
          </div>
        </section>

        {/* Providers */}
        <section className="mx-auto max-w-6xl px-5 py-20">
          <h2 className="text-3xl font-semibold tracking-tight">Pick your AI, or let Hive pick</h2>
          <p className="mt-2 max-w-2xl text-mute">
            “Automatic” uses whichever provider is available and falls back to the next one if a provider is busy. Bring your own free key for higher limits.
          </p>
          <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {providers.map((p) => (
              <div key={p.name} className="card p-5">
                <Braces className="h-5 w-5 text-accent2" />
                <h3 className="mt-3 font-medium">{p.name}</h3>
                <p className="mt-1 text-sm text-mute">{p.text}</p>
              </div>
            ))}
          </div>
          <p className="mt-4 text-xs text-mute">Free tiers are set by each provider and have rate limits. Hive Code shows a clear message when a limit is hit.</p>
        </section>

        {/* Security */}
        <section id="security" className="scroll-mt-20 border-y border-line bg-bg2/50">
          <div className="mx-auto grid max-w-6xl gap-10 px-5 py-20 md:grid-cols-2">
            <div>
              <h2 className="text-3xl font-semibold tracking-tight">Secure by design</h2>
              <p className="mt-2 text-mute">Your projects are yours. Code that runs on our servers runs in a locked box.</p>
            </div>
            <ul className="space-y-3 text-sm">
              {[
                [Lock, "Passwords hashed with Argon2id; sessions are server-side with secure cookies and CSRF protection."],
                [ShieldCheck, "Every project, chat and key is tied to your account, and every request checks ownership."],
                [KeyRound, "Your API keys are encrypted with AES-256-GCM and never sent back to the browser."],
                [Eye, "Server code runs in throwaway containers with no network, no root and strict time and memory limits."],
                [CheckCircle2, "The agent treats file contents as data and ignores instructions hidden in your project."],
              ].map(([Icon, text]) => {
                const I = Icon as React.ElementType;
                return (
                  <li key={text as string} className="flex gap-3">
                    <I className="mt-0.5 h-4 w-4 shrink-0 text-ok" />
                    <span className="text-mute">{text as string}</span>
                  </li>
                );
              })}
            </ul>
          </div>
        </section>

        {/* Pricing */}
        <section id="pricing" className="mx-auto max-w-6xl scroll-mt-20 px-5 py-20">
          <h2 className="text-center text-3xl font-semibold tracking-tight">Simple pricing</h2>
          <div className="mx-auto mt-10 grid max-w-3xl gap-4 md:grid-cols-2">
            <div className="card border-accent/50 p-6 ring-1 ring-accent/30">
              <div className="text-sm text-accent">Free</div>
              <div className="mt-2 text-4xl font-semibold">$0</div>
              <p className="mt-1 text-sm text-mute">Everything in Hive Code.</p>
              <ul className="mt-5 space-y-2 text-sm text-mute">
                {["Editor, live warnings and autofill", "AI assistant, tools and agent", "Daily AI request allowance", "Browser code runner and previews", "Google Drive backups"].map((x) => (
                  <li key={x} className="flex gap-2"><CheckCircle2 className="h-4 w-4 text-ok" /> {x}</li>
                ))}
              </ul>
              <Link href="/register" className="btn-primary mt-6 w-full">Get started</Link>
            </div>
            <div className="card p-6">
              <div className="text-sm text-accent2">Bring your own key</div>
              <div className="mt-2 text-4xl font-semibold">$0</div>
              <p className="mt-1 text-sm text-mute">Use your own free provider key.</p>
              <ul className="mt-5 space-y-2 text-sm text-mute">
                {["Your own provider limits", "Choose any model the provider offers", "Keys encrypted at rest", "Switch providers any time"].map((x) => (
                  <li key={x} className="flex gap-2"><CheckCircle2 className="h-4 w-4 text-ok" /> {x}</li>
                ))}
              </ul>
              <Link href="/register" className="btn-secondary mt-6 w-full">Create account</Link>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="mx-auto max-w-3xl scroll-mt-20 px-5 pb-20">
          <h2 className="text-3xl font-semibold tracking-tight">Questions</h2>
          <div className="mt-6 divide-y divide-line rounded-xl border border-line">
            {faqs.map((f) => (
              <details key={f.q} className="group p-5">
                <summary className="flex cursor-pointer list-none items-center justify-between font-medium">
                  {f.q}
                  <span className="text-mute transition-transform group-open:rotate-45">+</span>
                </summary>
                <p className="mt-2 text-sm leading-relaxed text-mute">{f.a}</p>
              </details>
            ))}
          </div>
        </section>

        {/* About / developer */}
        <section id="about" className="border-t border-line bg-bg2/50">
          <div className="mx-auto flex max-w-6xl flex-col items-center gap-6 px-5 py-16 text-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/dronehive-logo.png" alt="Drone Hive Studios" width={220} height={141} className="opacity-90" />
            <p className="max-w-xl text-sm text-mute">
              Hive Code is built by <span className="text-ink">Drone Hive Studios</span>, makers of websites, bots and games. Developer: <span className="text-ink">ndrone40</span>.
            </p>
          </div>
        </section>
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-5 py-8 text-sm text-mute md:flex-row">
          <Logo size={22} />
          <DroneHiveCredit />
          <div className="flex gap-5">
            <Link href="/login" className="hover:text-ink">Sign in</Link>
            <Link href="/register" className="hover:text-ink">Register</Link>
            <a href="#security" className="hover:text-ink">Security</a>
          </div>
        </div>
      </footer>
    </div>
  );
}
