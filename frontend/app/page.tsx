import Link from "next/link";
import {
  ArrowRight,
  Bot,
  Check,
  Code2,
  Eye,
  FileDiff,
  GitBranch,
  Globe,
  History,
  KeyRound,
  Laptop,
  Lock,
  MonitorSmartphone,
  Play,
  Rocket,
  Search,
  ShieldCheck,
  Sparkles,
  SquareTerminal,
  TestTube2,
  TriangleAlert,
  Users,
  Workflow,
} from "lucide-react";
import { DroneHiveCredit, DroneHiveLogo, HexIcon, Logo } from "@/components/brand";
import { LandingNavActions } from "./landing-nav";

const pillars = [
  { icon: Code2, title: "Developer workspace", text: "Monaco editor, split views, terminals, Git, a test runner and a time-travel debugger in one tab." },
  { icon: Sparkles, title: "AI development", text: "Ask, plan, build, debug, review and architect with an agent that works inside your real project." },
  { icon: MonitorSmartphone, title: "Live preview & deploy", text: "Preview on phone, tablet and desktop sizes, then publish with version history and rollback." },
  { icon: Bot, title: "Discord bots", text: "discord.py and discord.js templates, encrypted tokens, real status and a console that explains crashes." },
];

const deepDives = [
  {
    id: "ai",
    eyebrow: "AI development",
    title: "An agent that plans first and never edits without you.",
    text: "Six modes cover the whole job: ask questions, plan a feature, build it, debug a failure, review a change or map the architecture. Every edit arrives as a diff you approve, and a whole run can be reverted.",
    points: ["Reads the files that matter, and shows you which ones", "Diffs for every change, risky edits flagged", "Runs checks and tests after applying", "Works with Gemini, Groq, OpenRouter or Ollama"],
    shot: "/marketing/agent.jpg",
    alt: "The Hive Code agent panel with its six modes next to the editor",
  },
  {
    id: "bots",
    eyebrow: "Discord bot development",
    title: "Write, run and host Discord bots from the same workspace.",
    text: "Start from a discord.py, discord.js or TypeScript template, store the token encrypted, and press Start. Hive Code reports the status the process really has, and Online appears only after Discord confirms the login.",
    points: ["Starting, Online, Offline, Crashed, Restarting and Error states", "Live console with secrets masked", "Plain-English hints for bad tokens, intents and missing packages", "A bot assistant: “why is my bot offline?”"],
    shot: "/marketing/bot.jpg",
    alt: "The Discord bot panel showing status, restarts and the console",
  },
  {
    id: "preview",
    eyebrow: "Live preview & deployment",
    title: "See it on every screen, then ship it with one approval.",
    text: "Websites refresh as you type, with phone, tablet and desktop frames. Dev servers for Vite, Next.js, Flask and FastAPI run in an isolated sandbox. Publishing keeps every version, so rolling back takes one click.",
    points: ["Device presets and rotation", "Deploy history with promote and rollback", "Custom domains verified by DNS before they go live", "Production changes always ask for confirmation"],
    shot: "/marketing/preview.jpg",
    alt: "A website preview in a phone frame beside the code",
  },
  {
    id: "workspace",
    eyebrow: "Developer workspace",
    title: "The tools of a desktop IDE, without the install.",
    text: "A command palette for everything, side-by-side editing, real Git with diffs and branches, a test runner that counts passes and failures, and a Python debugger that can step backwards through a run.",
    points: ["Command palette, quick open and go to symbol", "Real Git: commit, branch, merge, push and pull", "Time-travel debugging with breakpoints", "Live warnings as you type, with one-click fixes"],
    shot: "/marketing/debugger.jpg",
    alt: "The time-travel debugger stopped at a breakpoint with variables listed",
  },
];

const capabilities = [
  { icon: TriangleAlert, title: "Live warnings", text: "Problems are underlined as you type, with a plain-English reason." },
  { icon: Workflow, title: "Command palette", text: "Every action is two keystrokes away: Ctrl+Shift+P." },
  { icon: GitBranch, title: "Real Git", text: "Stage, commit, branch, merge and diff. GitHub import built in." },
  { icon: TestTube2, title: "Test runner", text: "pytest, Jest and node --test results with pass and fail counts." },
  { icon: SquareTerminal, title: "Terminals", text: "Several sessions with live streamed output and a stop button." },
  { icon: Search, title: "Global search", text: "Files, code, symbols, chats and history across all projects." },
  { icon: History, title: "Snapshots", text: "Take, compare, download and restore project snapshots." },
  { icon: Users, title: "Teams", text: "Share projects as viewer or editor; roles are enforced on the server." },
  { icon: FileDiff, title: "Diffs everywhere", text: "Compare with the last commit, the saved file or another file." },
  { icon: KeyRound, title: "Environment", text: "Secrets are encrypted, masked and never sent to the AI." },
  { icon: Globe, title: "Custom domains", text: "TXT and DNS checks before a domain is marked connected." },
  { icon: Laptop, title: "Runs in the browser", text: "Python, JavaScript and TypeScript run without a server." },
];

const faqs = [
  { q: "Is Hive Code free?", a: "Yes. Hive Code itself is free. AI features use providers like Google Gemini, Groq and OpenRouter, which offer free tiers with their own rate limits. You can add your own key on the AI Providers page, and daily limits keep usage fair." },
  { q: "Can I host Discord bots for free?", a: "Bots run on a Hive Code runner host. If the deployment you use has one, you can run bots within its limits (by default two running bots or previews per person). Hive Code never promises unlimited free hosting." },
  { q: "Which languages are supported?", a: "The editor highlights and completes dozens of languages. The AI helps with Python, JavaScript, TypeScript, HTML, CSS, Java, C++, C#, Lua, SQL, PHP, Go, Rust, Ruby and Swift. Python, JavaScript and TypeScript run in your browser; a runner host also runs Lua, Ruby, C and C++." },
  { q: "Can the AI change my files without asking?", a: "No. The agent can read your project on its own, but every create, edit, delete or command needs your approval first, and everything it changes can be reverted." },
  { q: "Is my code private?", a: "Projects belong to your account and the people you share them with. Code you send to the AI is processed by the provider you choose. Keys and secrets are encrypted and never shown again." },
];

function ProductShot({ src, alt, priority = false }: { src: string; alt: string; priority?: boolean }) {
  return (
    <figure className="overflow-hidden rounded-xl border border-line2 bg-bg2 shadow-float">
      <div className="flex h-8 items-center gap-1.5 border-b border-line bg-card px-3" aria-hidden>
        <span className="h-2 w-2 rounded-full bg-line2" />
        <span className="h-2 w-2 rounded-full bg-line2" />
        <span className="h-2 w-2 rounded-full bg-line2" />
        <span className="ml-3 truncate font-mono text-[10.5px] text-faint">hivecode · workspace</span>
      </div>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={alt} width={1440} height={900} loading={priority ? "eager" : "lazy"} decoding="async" className="block h-auto w-full" />
    </figure>
  );
}

export default function Landing() {
  return (
    <div className="min-h-screen bg-bg">
      <header className="sticky top-0 z-40 border-b border-line bg-bg/95">
        <nav className="mx-auto flex h-16 max-w-[1200px] items-center justify-between px-5 md:px-8" aria-label="Main">
          <Link href="/" aria-label="Hive Code home">
            <Logo size={28} />
          </Link>
          <div className="hidden items-center gap-1 text-[13px] text-mute lg:flex">
            {[
              ["#platform", "Platform"],
              ["#ai", "AI"],
              ["#bots", "Bots"],
              ["#preview", "Deploy"],
              ["#security", "Security"],
              ["#pricing", "Pricing"],
              ["/docs", "Docs"],
            ].map(([href, label]) => (
              <a key={href} href={href} className="rounded-md px-3 py-1.5 transition-colors hover:bg-card hover:text-ink">
                {label}
              </a>
            ))}
          </div>
          <LandingNavActions />
        </nav>
      </header>

      <main id="main">
        {/* ---------------------------------------------------------------- Hero */}
        <section className="relative overflow-hidden border-b border-line">
          <div className="hex-bg hex-fade pointer-events-none absolute inset-0" aria-hidden />
          <div className="relative mx-auto max-w-[1200px] px-5 pb-20 pt-16 md:px-8 md:pt-24">
            <div className="stagger mx-auto max-w-3xl text-center">
              <div className="flex justify-center">
                <span className="inline-flex items-center gap-2.5 rounded-full border border-line2 bg-card/80 py-1 pl-1.5 pr-3.5 text-[12px] text-mute">
                  <span className="rounded-full bg-accent px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-onaccent">New</span>
                  Discord bot hosting, live deploys and a full IDE
                </span>
              </div>
              <h1 className="mt-7 text-[40px] font-semibold leading-[1.04] tracking-[-0.03em] text-ink sm:text-[56px] md:text-[68px]">
                Build, run and ship
                <br className="hidden sm:block" /> from <span className="whitespace-nowrap text-accent">one workspace.</span>
              </h1>
              <p className="mx-auto mt-6 max-w-2xl text-[16px] leading-relaxed text-mute md:text-[18px]">
                Hive Code is the development platform from Drone Hive Studios: a professional browser IDE with an AI agent that works inside
                your project, live previews, real Git, one-click deploys and Discord bot hosting.
              </p>
              <div className="mt-9 flex flex-wrap justify-center gap-3">
                <Link href="/register" className="btn-primary btn-lg">
                  Get started free <ArrowRight className="h-4 w-4" />
                </Link>
                <Link href="/login" className="btn-secondary btn-lg">
                  Sign in
                </Link>
              </div>
              <div className="mt-8 flex items-center justify-center gap-4 text-[11px] font-semibold uppercase tracking-[0.3em] text-mute">
                <span>Websites</span>
                <span className="h-3.5 w-[2px] bg-accent" aria-hidden />
                <span>Bots</span>
                <span className="h-3.5 w-[2px] bg-accent" aria-hidden />
                <span>Games</span>
              </div>
            </div>

            <div className="relative mx-auto mt-16 max-w-[1080px] fade-up" style={{ animationDelay: "0.25s" }}>
              <div className="pointer-events-none absolute -inset-x-24 -top-24 bottom-1/3 bg-[radial-gradient(ellipse_at_center,rgba(211,142,11,0.10),transparent_65%)]" aria-hidden />
              <ProductShot src="/marketing/workspace.jpg" alt="The Hive Code workspace: file explorer, split editor, terminal and AI panel" priority />
            </div>
          </div>
        </section>

        {/* ----------------------------------------------------------- Pillars */}
        <section id="platform" className="scroll-mt-20 border-b border-line bg-bg2">
          <div className="mx-auto grid max-w-[1200px] gap-px overflow-hidden px-5 py-0 sm:grid-cols-2 md:px-8 lg:grid-cols-4">
            {pillars.map((p) => (
              <div key={p.title} className="flex gap-4 border-line py-10 sm:pr-8 lg:border-r lg:pl-8 lg:first:pl-0 lg:last:border-r-0">
                <HexIcon icon={p.icon} size={40} />
                <div>
                  <h3 className="text-[15px] font-semibold">{p.title}</h3>
                  <p className="mt-1.5 text-[13px] leading-relaxed text-mute">{p.text}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* -------------------------------------------------------- Deep dives */}
        {deepDives.map((d, i) => (
          <section key={d.id} id={d.id} className="scroll-mt-20 border-b border-line">
            <div className="mx-auto grid max-w-[1200px] items-center gap-12 px-5 py-20 md:px-8 md:py-28 lg:grid-cols-[0.85fr_1.15fr]">
              <div className={i % 2 ? "lg:order-2" : ""}>
                <div className="eyebrow">{d.eyebrow}</div>
                <h2 className="mt-4 text-[30px] font-semibold leading-[1.12] tracking-[-0.02em] md:text-[38px]">{d.title}</h2>
                <p className="mt-5 text-[15px] leading-relaxed text-mute">{d.text}</p>
                <ul className="mt-7 space-y-3">
                  {d.points.map((pt) => (
                    <li key={pt} className="flex items-start gap-3 text-[14px]">
                      <span className="hex mt-0.5 flex h-[18px] w-4 shrink-0 items-center justify-center bg-accent/15">
                        <Check className="h-3 w-3 text-accent" strokeWidth={2.5} />
                      </span>
                      <span className="text-ink/90">{pt}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div className={i % 2 ? "lg:order-1" : ""}>
                <ProductShot src={d.shot} alt={d.alt} />
              </div>
            </div>
          </section>
        ))}

        {/* ------------------------------------------------------ Capabilities */}
        <section className="relative border-b border-line bg-bg2">
          <div className="mx-auto max-w-[1200px] px-5 py-20 md:px-8 md:py-24">
            <div className="max-w-2xl">
              <div className="eyebrow">Everything in the hive</div>
              <h2 className="mt-4 text-[30px] font-semibold tracking-[-0.02em] md:text-[38px]">Every tool a serious project needs.</h2>
              <p className="mt-4 text-[15px] leading-relaxed text-mute">Each of these is working in the product today. Nothing is a mockup.</p>
            </div>
            <div className="mt-12 grid overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-2 lg:grid-cols-4" style={{ gap: 1 }}>
              {capabilities.map((c) => (
                <div key={c.title} className="group bg-card p-6 transition-colors duration-200 hover:bg-card2">
                  <c.icon className="h-[18px] w-[18px] text-accent" strokeWidth={1.75} />
                  <h3 className="mt-4 text-[14px] font-semibold">{c.title}</h3>
                  <p className="mt-1.5 text-[13px] leading-relaxed text-mute">{c.text}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ---------------------------------------------------------- Security */}
        <section id="security" className="scroll-mt-20 border-b border-line">
          <div className="mx-auto grid max-w-[1200px] gap-12 px-5 py-20 md:px-8 md:py-24 lg:grid-cols-[0.9fr_1.1fr]">
            <div>
              <div className="eyebrow">Security</div>
              <h2 className="mt-4 text-[30px] font-semibold tracking-[-0.02em] md:text-[38px]">Built like it holds something valuable. It does.</h2>
              <p className="mt-4 text-[15px] leading-relaxed text-mute">
                Your projects are yours. Code that runs on a Hive Code server runs in a locked container, never inside the application itself.
              </p>
            </div>
            <ul className="grid gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-2">
              {[
                [Lock, "Accounts", "Argon2id passwords, server-side sessions, secure cookies and CSRF protection."],
                [ShieldCheck, "Permissions", "Every request checks your role on the server, not in the browser."],
                [KeyRound, "Secrets", "Keys and bot tokens are AES-256-GCM encrypted and masked in every log."],
                [Eye, "Sandboxing", "Code runs as a non-root user in containers with strict limits."],
                [Rocket, "Approvals", "Production deploys, domain changes and Git pushes need your confirmation."],
                [Play, "AI safety", "The agent treats project files as data and can't bypass platform controls."],
              ].map(([Icon, title, text]) => {
                const I = Icon as React.ElementType;
                return (
                  <li key={title as string} className="bg-card p-5">
                    <div className="flex items-center gap-2.5">
                      <I className="h-4 w-4 text-accent" strokeWidth={1.75} />
                      <span className="text-[14px] font-semibold">{title as string}</span>
                    </div>
                    <p className="mt-2 text-[13px] leading-relaxed text-mute">{text as string}</p>
                  </li>
                );
              })}
            </ul>
          </div>
        </section>

        {/* ----------------------------------------------------------- Pricing */}
        <section id="pricing" className="scroll-mt-20 border-b border-line bg-bg2">
          <div className="mx-auto max-w-[1200px] px-5 py-20 md:px-8 md:py-24">
            <div className="mx-auto max-w-xl text-center">
              <div className="eyebrow">Pricing</div>
              <h2 className="mt-4 text-[30px] font-semibold tracking-[-0.02em] md:text-[38px]">Start free. Stay free.</h2>
              <p className="mt-4 text-[15px] text-mute">AI providers set their own free-tier limits. Hive Code tells you clearly when one is reached.</p>
            </div>
            <div className="mx-auto mt-12 grid max-w-4xl gap-5 md:grid-cols-2">
              <div className="relative overflow-hidden rounded-xl border border-accent/50 bg-card p-7 shadow-panel">
                <div className="hex-bg-gold pointer-events-none absolute inset-0 opacity-60 [mask-image:linear-gradient(to_bottom,#000,transparent_60%)]" aria-hidden />
                <div className="relative">
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-semibold uppercase tracking-[0.16em] text-accent">Hive</span>
                    <span className="chip-accent">Recommended</span>
                  </div>
                  <div className="mt-5 flex items-baseline gap-1.5">
                    <span className="text-[44px] font-semibold tracking-tight">$0</span>
                    <span className="text-[13px] text-mute">forever</span>
                  </div>
                  <p className="mt-1 text-[13px] text-mute">The complete platform.</p>
                  <ul className="mt-6 space-y-2.5 text-[13.5px]">
                    {["Full IDE: Git, terminals, tests and debugger", "AI assistant, tools and the agent in six modes", "Live previews and static site deploys", "Discord bot workspace and templates", "Teams, sharing and snapshots"].map((x) => (
                      <li key={x} className="flex gap-2.5"><Check className="mt-0.5 h-4 w-4 shrink-0 text-accent" /> {x}</li>
                    ))}
                  </ul>
                  <Link href="/register" className="btn-primary mt-8 w-full">Create your account</Link>
                </div>
              </div>
              <div className="rounded-xl border border-line bg-card p-7">
                <span className="text-[13px] font-semibold uppercase tracking-[0.16em] text-mute">Bring your own key</span>
                <div className="mt-5 flex items-baseline gap-1.5">
                  <span className="text-[44px] font-semibold tracking-tight">$0</span>
                  <span className="text-[13px] text-mute">with your provider</span>
                </div>
                <p className="mt-1 text-[13px] text-mute">Your own AI limits and models.</p>
                <ul className="mt-6 space-y-2.5 text-[13.5px]">
                  {["Your own provider limits", "Any model the provider offers", "Keys encrypted at rest", "Switch providers at any time"].map((x) => (
                    <li key={x} className="flex gap-2.5"><Check className="mt-0.5 h-4 w-4 shrink-0 text-mute" /> {x}</li>
                  ))}
                </ul>
                <Link href="/register" className="btn-secondary mt-8 w-full">Get started</Link>
              </div>
            </div>
          </div>
        </section>

        {/* --------------------------------------------------------------- FAQ */}
        <section id="faq" className="scroll-mt-20 border-b border-line">
          <div className="mx-auto grid max-w-[1200px] gap-10 px-5 py-20 md:px-8 md:py-24 lg:grid-cols-[0.7fr_1.3fr]">
            <div>
              <div className="eyebrow">FAQ</div>
              <h2 className="mt-4 text-[30px] font-semibold tracking-[-0.02em] md:text-[38px]">Questions, answered.</h2>
            </div>
            <div className="divide-y divide-line border-y border-line">
              {faqs.map((f) => (
                <details key={f.q} className="group py-5">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[15px] font-medium transition-colors hover:text-accent2">
                    {f.q}
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-line2 text-mute transition-transform duration-200 group-open:rotate-45">+</span>
                  </summary>
                  <p className="mt-3 max-w-2xl text-[14px] leading-relaxed text-mute">{f.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* ------------------------------------------------------------ Studio */}
        <section id="studio" className="hex-bg-light relative scroll-mt-20 bg-ivory text-onaccent">
          <div className="mx-auto flex max-w-[1200px] flex-col items-center px-5 py-20 text-center md:px-8 md:py-24">
            <DroneHiveLogo width={260} tone="dark" />
            <div className="mt-8 flex items-center gap-4 text-[12px] font-semibold uppercase tracking-[0.32em] text-[#1d1d1b]">
              <span>Websites</span>
              <span className="h-4 w-[2px] bg-accent" aria-hidden />
              <span>Bots</span>
              <span className="h-4 w-[2px] bg-accent" aria-hidden />
              <span>Games</span>
            </div>
            <p className="mt-7 max-w-xl text-[15px] leading-relaxed text-[#4a4842]">
              Hive Code is designed and built by Drone Hive Studios, the studio behind websites, Discord bots and games.
              Developer: <span className="font-semibold text-onaccent">ndrone40</span>.
            </p>
            <Link href="/register" className="btn mt-9 h-11 bg-onaccent px-6 text-sm text-ivory hover:bg-[#2a2926]">
              Start building with Hive Code <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </section>
      </main>

      <footer className="bg-bg">
        <div className="mx-auto grid max-w-[1200px] gap-10 px-5 py-14 md:grid-cols-[1.4fr_1fr_1fr_1fr] md:px-8">
          <div>
            <Logo size={30} />
            <p className="mt-4 max-w-xs text-[13px] leading-relaxed text-mute">The development platform from Drone Hive Studios.</p>
          </div>
          {[
            ["Product", [["#platform", "Platform"], ["#ai", "AI agent"], ["#bots", "Discord bots"], ["#preview", "Preview & deploy"]]],
            ["Resources", [["/docs", "Documentation"], ["#security", "Security"], ["#pricing", "Pricing"], ["#faq", "FAQ"]]],
            ["Account", [["/login", "Sign in"], ["/register", "Create account"], ["/dashboard", "Dashboard"]]],
          ].map(([title, links]) => (
            <div key={title as string}>
              <div className="text-[11px] font-semibold uppercase tracking-[0.2em] text-faint">{title as string}</div>
              <ul className="mt-4 space-y-2.5 text-[13px]">
                {(links as string[][]).map(([href, label]) => (
                  <li key={href}><a href={href} className="text-mute transition-colors hover:text-ink">{label}</a></li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="border-t border-line">
          <div className="mx-auto flex max-w-[1200px] flex-col items-center justify-between gap-3 px-5 py-6 text-[12px] text-faint md:flex-row md:px-8">
            <span>© {new Date().getFullYear()} Drone Hive Studios. All rights reserved.</span>
            <DroneHiveCredit />
          </div>
        </div>
      </footer>
    </div>
  );
}
