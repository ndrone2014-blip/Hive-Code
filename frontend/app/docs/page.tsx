import Link from "next/link";
import { Logo, DroneHiveCredit } from "@/components/ui";
import { LandingNavActions } from "../landing-nav";

export const metadata = { title: "Docs · Hive Code" };

const SECTIONS: { id: string; title: string; body: React.ReactNode }[] = [
  {
    id: "shortcuts", title: "Keyboard shortcuts",
    body: (
      <table className="w-full text-sm">
        <tbody>
          {[
            ["Ctrl/⌘ + Shift + P", "Command palette: every Hive action (save, run, split, deploy, git, agent…)"],
            ["Ctrl/⌘ + P", "Go to file. Type : then a number for a line, @ for a symbol"],
            ["Ctrl/⌘ + T", "Go to any function or class in the project"],
            ["Ctrl/⌘ + K", "Search everything (outside the editor)"],
            ["Ctrl/⌘ + S", "Save (auto-save is on by default; format on save is in Editor settings)"],
            ["F5 / F9", "Run the file / toggle a breakpoint"],
            ["Ctrl/⌘ + \\", "Split the editor"],
            ["Ctrl/⌘ + B", "Show or hide the side bar"],
            ["Ctrl/⌘ + Shift + E / F / H / D", "Explorer, search in files, Git, Run & Debug"],
            ["Alt + Z", "Word wrap"],
            ["Ctrl/⌘ + D, Alt + Click", "Multi-cursor editing"],
            ["Ctrl/⌘ + F / H", "Find / replace in the file"],
            ["Ctrl/⌘ + Enter", "On a comment: AI writes the code it describes"],
            ["Ctrl/⌘ + .", "On an underlined problem: Fix with Hive AI / Explain"],
          ].map(([k, v]) => <tr key={k} className="border-b border-line"><td className="py-1.5 pr-4 font-mono text-xs">{k}</td><td className="py-1.5 text-mute">{v}</td></tr>)}
        </tbody>
      </table>
    ),
  },
  {
    id: "running", title: "Run and test code",
    body: <>
      <p><b>Browser</b> runs Python (Pyodide), JavaScript and TypeScript on your own computer with no server needed. <b>Server</b> runs anything the sandbox supports (Python, Node, Lua, tests, npm) in an isolated Docker container with no network, memory and CPU limits, and a time limit. Every run shows its real exit code.</p>
      <p>Type answers for <code>input()</code> in the <b>Program input</b> box, one per line. Open several terminals with the + button; each keeps its own output. The <b>Tests</b> tab shows real pass/fail counts parsed from pytest, Jest or node --test output; if Hive can&apos;t parse the counts it says so instead of guessing.</p>
      <p><b>Run &amp; Debug</b> lists recent runs with parsed errors and stack frames (click a frame to jump there) and an AI explanation. For Python, <b>Record &amp; replay</b> runs the file with tracing and lets you step forwards and backwards through every line with the variables at that moment (a time-travel debugger). Breakpoints (F9) are used by Continue and Reverse-continue in the replay.</p>
    </>,
  },
  {
    id: "git", title: "Git and GitHub",
    body: <>
      <p>The Git panel runs real Git on the server: init, stage, commit, branches, merge (with conflict markers you resolve in the editor), revert, history and diffs. Hive snapshots your files before checkout, merge, pull and revert, so you can always go back.</p>
      <p>To push and pull, connect GitHub in <Link className="text-accent2 underline" href="/settings#github">Settings</Link> and set the remote in the Git panel. Your GitHub token is encrypted on the server and never sent to your browser or the AI. Push and pull always ask you to confirm first, and only the project owner can do them. <b>Import from Git</b> on My Projects copies any public repository (or a private one with GitHub connected).</p>
    </>,
  },
  {
    id: "bots", title: "Discord bots",
    body: <>
      <p>Start from the <b>Discord bot</b> templates (discord.py, discord.js or TypeScript). Put your bot token in the Bot panel&apos;s secrets box, never in your code or a chat message: Hive refuses chat messages that contain tokens. Press <b>Start</b> and the bot runs in its own isolated container with memory and CPU limits.</p>
      <p>The status is <b>Online</b> only when the process is running <i>and</i> the bot has printed its ready line after connecting to Discord. Other states: Starting, Offline, Crashed (with the reason from the logs), Restarting, Error. Tokens are masked in the console. You can also type “Start my bot” or “Why is my bot offline?” in the panel&apos;s assistant. Bots run while your Hive server runs; free hosting tiers that sleep will stop them.</p>
    </>,
  },
  {
    id: "preview", title: "Live preview",
    body: <>
      <p><b>Instant</b> preview renders HTML/CSS/JS as you type, with a console. <b>Dev server</b> preview starts your project&apos;s real dev server (Vite, Next.js, Create React App, Flask, FastAPI, Node.js, static sites, or your own command) in an isolated container and shows it in an embedded browser with an address bar, back/forward, refresh, open-in-new-tab, full screen and its logs.</p>
      <p>The device toolbar previews Desktop, Laptop, Tablet, Mobile or a custom size, with rotation.</p>
    </>,
  },
  {
    id: "deploy", title: "Deploy a site",
    body: <>
      <p>The Deploy panel publishes your site&apos;s static files (after an optional build command that runs in the sandbox). Every deploy is a numbered version: redeploy, roll back to any version, see build logs, or unpublish. Publishing always asks you to confirm.</p>
      <p><b>Custom domains:</b> add your domain, then create the TXT record (to prove you own it) and the CNAME or A record Hive shows you at your DNS provider. Hive marks the domain <b>verified</b> only after both checks pass; HTTPS certificates are then issued automatically by the server&apos;s Caddy proxy. Deployed sites run in a sandbox with no access to your account or Hive&apos;s keys.</p>
      <p>Cost: deploying on your own Hive server is free; your host may charge for bandwidth beyond its free tier.</p>
    </>,
  },
  {
    id: "ai", title: "AI assistant and agent modes",
    body: <>
      <p>The <b>Assistant</b> answers questions using only the files relevant to your question (it shows how many files it read). The <b>Agent</b> has six modes:</p>
      <ul className="list-disc pl-5">
        <li><b>Ask</b>, <b>Plan</b>, <b>Architect</b>, <b>Review</b>: read-only. They never change files.</li>
        <li><b>Agent</b>: plans changes across files, shows each change with a diff for your approval, applies only what you approve, then runs your tests in the sandbox.</li>
        <li><b>Debug</b>: starts from your latest real error and proposes a fix for approval.</li>
      </ul>
      <p>You can pause, resume, stop and retry runs, and revert everything a run changed. Runs have step and time limits. Project files are treated as untrusted: instructions written inside your code can&apos;t make the agent skip approval or run commands.</p>
    </>,
  },
  {
    id: "teams", title: "Teams and sharing",
    body: <p>Share a project with a person or a team as a <b>viewer</b> (read, run in their browser, ask the AI) or <b>editor</b> (also edit, sandbox runs, Git commits). Only the owner can deploy, push to GitHub, manage secrets or delete. Create teams on the <Link className="text-accent2 underline" href="/teams">Teams</Link> page and invite people by email; if email isn&apos;t set up, Hive gives you the invite link to send yourself.</p>,
  },
  {
    id: "backups", title: "Snapshots and backups",
    body: <p>Every save is in the History panel&apos;s <b>Changes</b> tab with Undo. <b>Snapshots</b> capture the whole project (manually, or automatically before risky Git operations); compare one with now, download it as a zip, or restore it. <b>Deleted files</b> lets you bring back files you deleted. Google Drive backups are in Settings.</p>,
  },
  {
    id: "env", title: "Environment variables and secrets",
    body: <p>The Environment panel stores variables encrypted on the server. Values are never shown again after you save them (you can replace or delete them), they&apos;re hidden from the AI, and they&apos;re masked in run and bot output. They&apos;re passed to your code only when it runs in the sandbox.</p>,
  },
];

export default function DocsPage() {
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-10 flex items-center gap-4 border-b border-line bg-bg/90 px-5 py-3 backdrop-blur">
        <Link href="/" aria-label="Home"><Logo /></Link>
        <span className="text-sm text-mute">Docs</span>
        <div className="ml-auto"><LandingNavActions /></div>
      </header>
      <div className="mx-auto flex max-w-6xl gap-10 px-5 py-10">
        <nav className="sticky top-20 hidden h-fit w-52 shrink-0 md:block" aria-label="Docs sections">
          <ul className="space-y-1 text-sm">
            {SECTIONS.map((s) => <li key={s.id}><a href={`#${s.id}`} className="block rounded px-2 py-1 text-mute hover:bg-card hover:text-ink">{s.title}</a></li>)}
          </ul>
        </nav>
        <main className="min-w-0 flex-1 space-y-10">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight">Hive Code docs</h1>
            <p className="mt-2 text-mute">How to get the most out of the editor, the AI, Git, bots and deployments.</p>
          </div>
          {SECTIONS.map((s) => (
            <section key={s.id} id={s.id} className="scroll-mt-20">
              <h2 className="mb-3 text-xl font-semibold">{s.title}</h2>
              <div className="space-y-3 text-[15px] leading-relaxed text-ink/90 [&_code]:rounded [&_code]:bg-card [&_code]:px-1">{s.body}</div>
            </section>
          ))}
          <DroneHiveCredit />
        </main>
      </div>
    </div>
  );
}
