"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { ArrowLeft, ArrowRight, CheckCircle2, PartyPopper, Sparkles, XCircle } from "lucide-react";
import { post } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { User } from "@/lib/types";
import { LANGUAGE_LABEL, LANGUAGES } from "@/lib/format";
import { ErrorBox, Logo, PageLoader, Spinner } from "@/components/ui";

type Q = {
  id: string;
  question: string;
  code?: string;
  options: string[];
  // index of the correct answer for quiz questions; points per option for the self-rating question
  correct?: number;
  points?: number[];
  explain?: string;
};

const QUESTIONS: Q[] = [
  {
    id: "experience",
    question: "How well do you know code right now?",
    options: ["I've never written code", "I've tried a little", "I code regularly", "I code professionally"],
    points: [0, 10, 20, 30],
  },
  {
    id: "variable",
    question: "What is a variable?",
    options: ["A kind of loop", "A named place to store a value", "A web browser", "An error message"],
    correct: 1,
    explain: "A variable is a name that holds a value, like score = 10.",
  },
  {
    id: "math",
    question: "What does this print?",
    code: "print(2 + 3 * 4)",
    options: ["20", "14", "24", "An error"],
    correct: 1,
    explain: "Multiplication happens first: 3 × 4 = 12, then 2 + 12 = 14.",
  },
  {
    id: "loop",
    question: "Which keyword repeats code?",
    options: ["if", "return", "for", "import"],
    correct: 2,
    explain: "for (and while) loops repeat a block of code.",
  },
  {
    id: "bug",
    question: "Why won't this Python code work?",
    code: "if score = 10:\n    print('Winner!')",
    options: ["print needs quotes", "It should be == to compare", "if must be capitalised", "Nothing is wrong"],
    correct: 1,
    explain: "= assigns a value; == compares two values.",
  },
  {
    id: "map",
    question: "What is the result in JavaScript?",
    code: "[1, 2, 3].map(n => n * 2)",
    options: ["[1, 2, 3]", "6", "[2, 4, 6]", "undefined"],
    correct: 2,
    explain: "map runs the function on every item and returns a new array.",
  },
  {
    id: "api",
    question: "What does an API let you do?",
    options: ["Style a web page", "Let programs talk to each other", "Make code run faster", "Store passwords"],
    correct: 1,
    explain: "An API is a set of rules for programs to request data or actions from each other.",
  },
  {
    id: "bigo",
    question: "How fast is binary search on a sorted list of n items?",
    options: ["O(n²)", "O(n)", "O(log n)", "O(1)"],
    correct: 2,
    explain: "Each step halves the list, so it takes about log₂(n) steps.",
  },
];

const GOALS = [
  ["websites", "Build websites"],
  ["games", "Make games"],
  ["bots", "Bots & automation"],
  ["apps", "Apps & tools"],
  ["data", "Data & AI"],
  ["school", "Learn for school"],
] as const;

const SUGGEST: Record<string, { template: string; text: string }> = {
  websites: { template: "website", text: "a starter website with live preview" },
  games: { template: "canvas-game", text: "a little browser game to remix" },
  bots: { template: "python", text: "a Python project with tests" },
  apps: { template: "node", text: "a JavaScript project" },
  data: { template: "python", text: "a Python project with tests" },
  school: { template: "python", text: "a Python starter" },
};

export default function WelcomePage() {
  const { user, loading, setUser } = useAuth();
  const router = useRouter();
  const [step, setStep] = useState(0); // 0 intro, 1..N questions, N+1 goals, N+2 result
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [goals, setGoals] = useState<string[]>([]);
  const [langs, setLangs] = useState<string[]>([]);
  const [result, setResult] = useState<{ level: string; score: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!loading && !user) router.replace("/login?next=/welcome");
  }, [loading, user, router]);

  const score = useMemo(() => {
    let s = 0;
    for (const q of QUESTIONS) {
      const a = answers[q.id];
      if (a === undefined) continue;
      if (q.points) s += q.points[a];
      else if (a === q.correct) s += 10;
    }
    return Math.min(100, s);
  }, [answers]);

  if (loading || !user) return <PageLoader />;

  const qIndex = step - 1;
  const q = QUESTIONS[qIndex];
  const total = QUESTIONS.length + 2;

  async function finish(skip = false) {
    setBusy(true);
    setError(null);
    try {
      const finalScore = skip ? 45 : score;
      const res = await post<{ user: User; skill_level: string }>("/auth/onboarding", {
        score: finalScore,
        answers: skip ? { skipped: true } : answers,
        goals,
        languages: langs,
      });
      setUser(res.user);
      if (skip) return router.push("/dashboard");
      setResult({ level: res.skill_level, score: finalScore });
      setStep(total);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function startProject() {
    const pick = SUGGEST[goals[0] || "school"];
    setBusy(true);
    try {
      const p = await post<{ id: string }>("/projects", { name: "My first Hive project", template: pick.template });
      router.push(`/workspace/${p.id}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="hex-bg min-h-screen">
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_top,rgba(211,142,11,0.08),transparent_55%)]" />
      <header className="relative mx-auto flex max-w-3xl items-center justify-between px-5 py-5">
        <Logo />
        {step < total && (
          <button className="btn-ghost btn-sm" onClick={() => finish(true)} disabled={busy}>
            Skip for now
          </button>
        )}
      </header>
      <main id="main" className="relative mx-auto max-w-2xl px-5 pb-20 pt-4">
        {step > 0 && step < total && (
          <div className="mb-6 h-1.5 overflow-hidden rounded-full bg-card" aria-label={`Step ${step} of ${total - 1}`}>
            <div className="h-full rounded-full bg-accent transition-all duration-500 ease-out" style={{ width: `${(step / (total - 1)) * 100}%` }} />
          </div>
        )}

        {step === 0 && (
          <div className="card fade-up p-8 text-center">
            <Sparkles className="mx-auto h-10 w-10 text-accent" />
            <h1 className="mt-4 text-2xl font-semibold">Welcome to Hive Code{user.name ? `, ${user.name.split(" ")[0]}` : ""}</h1>
            <p className="mx-auto mt-3 max-w-md text-mute">
              How well do you know code? Answer {QUESTIONS.length} quick questions (about 2 minutes) and Hive will explain things at exactly your level.
              There are no wrong answers here; it only tunes the AI.
            </p>
            <button className="btn-primary mt-7 px-6 py-2.5" onClick={() => setStep(1)}>
              Start the skill check <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        )}

        {q && (
          <div key={q.id} className="card fade-up p-7">
            <p className="text-xs text-mute">Question {qIndex + 1} of {QUESTIONS.length}</p>
            <h2 className="mt-1 text-lg font-semibold">{q.question}</h2>
            {q.code && <pre className="mt-4 rounded-lg border border-line bg-bg2 p-3 font-mono text-sm">{q.code}</pre>}
            <div className="mt-5 grid gap-2" role="radiogroup" aria-label={q.question}>
              {q.options.map((opt, i) => {
                const chosen = answers[q.id] === i;
                const answered = answers[q.id] !== undefined;
                const isCorrect = q.correct === i;
                return (
                  <button
                    key={opt}
                    role="radio"
                    aria-checked={chosen}
                    disabled={answered && q.correct !== undefined}
                    onClick={() => setAnswers((a) => ({ ...a, [q.id]: i }))}
                    className={clsx(
                      "flex items-center justify-between rounded-lg border px-4 py-3 text-left text-sm transition-colors",
                      !answered && "border-line bg-bg2 hover:border-accent/60",
                      answered && q.correct === undefined && chosen && "border-accent bg-accent/10",
                      answered && q.correct === undefined && !chosen && "border-line bg-bg2 hover:border-accent/60",
                      answered && q.correct !== undefined && isCorrect && "border-ok/60 bg-ok/10",
                      answered && q.correct !== undefined && chosen && !isCorrect && "border-bad/60 bg-bad/10",
                      answered && q.correct !== undefined && !chosen && !isCorrect && "border-line bg-bg2 opacity-60",
                    )}
                  >
                    <span className={q.code !== undefined ? "font-mono" : ""}>{opt}</span>
                    {answered && q.correct !== undefined && isCorrect && <CheckCircle2 className="h-4 w-4 text-ok" />}
                    {answered && q.correct !== undefined && chosen && !isCorrect && <XCircle className="h-4 w-4 text-bad" />}
                  </button>
                );
              })}
            </div>
            {answers[q.id] !== undefined && q.explain && <p className="fade-up mt-4 text-sm text-mute"><span className="font-medium text-accent2">Why:</span> {q.explain}</p>}
            <div className="mt-6 flex justify-between">
              <button className="btn-ghost" onClick={() => setStep(step - 1)}><ArrowLeft className="h-4 w-4" /> Back</button>
              <div className="flex gap-2">
                {q.correct !== undefined && answers[q.id] === undefined && (
                  <button className="btn-ghost" onClick={() => { setAnswers((a) => ({ ...a, [q.id]: -1 })); setStep(step + 1); }}>
                    I don&apos;t know
                  </button>
                )}
                <button className="btn-primary" disabled={answers[q.id] === undefined} onClick={() => setStep(step + 1)}>
                  Next <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        )}

        {step === QUESTIONS.length + 1 && (
          <div className="card fade-up p-7">
            <h2 className="text-lg font-semibold">What do you want to build?</h2>
            <p className="mt-1 text-sm text-mute">Pick any that apply.</p>
            <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
              {GOALS.map(([id, label]) => (
                <button
                  key={id}
                  aria-pressed={goals.includes(id)}
                  onClick={() => setGoals((g) => (g.includes(id) ? g.filter((x) => x !== id) : [...g, id]))}
                  className={clsx("rounded-lg border px-3 py-2.5 text-sm", goals.includes(id) ? "border-accent bg-accent/10" : "border-line bg-bg2 hover:border-accent/50")}
                >
                  {label}
                </button>
              ))}
            </div>
            <h2 className="mt-7 text-lg font-semibold">Languages you want to use</h2>
            <div className="mt-3 flex flex-wrap gap-2">
              {LANGUAGES.map((l) => (
                <button
                  key={l}
                  aria-pressed={langs.includes(l)}
                  onClick={() => setLangs((x) => (x.includes(l) ? x.filter((y) => y !== l) : [...x, l]))}
                  className={clsx("rounded-full border px-3 py-1 text-xs", langs.includes(l) ? "border-accent bg-accent/10 text-ink" : "border-line text-mute hover:text-ink")}
                >
                  {LANGUAGE_LABEL[l]}
                </button>
              ))}
            </div>
            <ErrorBox message={error} className="mt-4" />
            <div className="mt-7 flex justify-between">
              <button className="btn-ghost" onClick={() => setStep(step - 1)}><ArrowLeft className="h-4 w-4" /> Back</button>
              <button className="btn-primary" onClick={() => finish()} disabled={busy}>
                {busy && <Spinner />} See my result
              </button>
            </div>
          </div>
        )}

        {step === total && result && (
          <div className="card fade-up p-8 text-center">
            <PartyPopper className="mx-auto h-10 w-10 text-accent" />
            <h2 className="mt-4 text-2xl font-semibold">
              You&apos;re set up as <span className="capitalize text-accent">{result.level}</span>
            </h2>
            <p className="mt-2 text-sm text-mute">Skill score: {result.score}/100</p>
            <p className="mx-auto mt-4 max-w-md text-mute">
              {result.level === "beginner" &&
                "Hive will explain things step by step in plain English, add comments to code, and point out mistakes gently. Everyone starts here!"}
              {result.level === "intermediate" &&
                "Hive will be practical and explain the why behind non-obvious choices, without repeating the basics."}
              {result.level === "advanced" && "Hive will be terse and precise, focusing on trade-offs, edge cases and idiomatic code."}
            </p>
            <p className="mt-2 text-xs text-mute">You can change this any time in Settings.</p>
            <ErrorBox message={error} className="mt-4" />
            <div className="mt-7 flex flex-col justify-center gap-2 sm:flex-row">
              <button className="btn-primary px-5 py-2.5" onClick={startProject} disabled={busy}>
                {busy && <Spinner />} Start {SUGGEST[goals[0] || "school"].text}
              </button>
              <button className="btn-secondary px-5 py-2.5" onClick={() => router.push("/dashboard")}>Go to dashboard</button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
