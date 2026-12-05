export type User = {
  id: string;
  email: string;
  name: string;
  avatar_url: string | null;
  role: "user" | "admin";
  email_verified: boolean;
  skill_level: "beginner" | "intermediate" | "advanced" | null;
  onboarding: { score: number; goals: string[]; languages: string[] } | null;
  preferences: Record<string, unknown>;
  has_password: boolean;
  google_linked: boolean;
  drive_connected: boolean;
  created_at: string;
};

export type Project = {
  id: string;
  name: string;
  description: string;
  language: string;
  archived: boolean;
  size_bytes: number;
  created_at: string;
  updated_at: string;
};

export type ProjectFile = { id: string; path: string; is_dir: boolean; size_bytes: number; updated_at: string };

export type Conversation = { id: string; title: string; project_id: string | null; created_at: string; updated_at: string };

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  provider?: string | null;
  model?: string | null;
  error?: string | null;
  created_at?: string;
};

export type ProviderInfo = {
  name: string;
  label: string;
  configured: boolean;
  source: "platform" | "user" | null;
  model: string;
  fast_model: string;
};

export type Diagnostic = {
  line: number;
  column: number;
  end_line: number;
  end_column: number;
  severity: "error" | "warning" | "info";
  message: string;
  hint?: string;
  source: string;
};

export type ProposalChange = {
  id: string;
  action: "create" | "edit" | "delete" | "rename" | "mkdir";
  path: string;
  new_path?: string;
  reason: string;
  risks: string[];
  before?: string | null;
  after?: string | null;
};

export type AgentEvent = { ts: string; kind: string; message: string; state: string; data?: Record<string, unknown> };

export type AgentRun = {
  id: string;
  project_id: string;
  request: string;
  state: string;
  plan: string[] | null;
  proposal: ProposalChange[] | null;
  test_command: string | null;
  report: {
    summary?: string;
    created?: string[];
    modified?: string[];
    deleted?: string[];
    renamed?: string[];
    skipped?: string[];
    tests?: { command?: string; exit_code?: number; stdout?: string; stderr?: string; skipped?: boolean; reason?: string; error?: string } | null;
    remaining_problems?: string[];
  } | null;
  events: AgentEvent[];
  error: string | null;
  provider: string | null;
  model: string | null;
  tool_calls?: { tool: string; ok: boolean; summary: string; duration_ms: number }[];
  created_at: string;
  finished_at: string | null;
};

export type Template = { id: string; title: string; description: string; language: string; files: string[] };
