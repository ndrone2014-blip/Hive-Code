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
  username: string | null;
  totp_enabled: boolean;
  created_at: string;
};

export type ProjectRole = "owner" | "editor" | "viewer";

export type ProjectSettings = {
  run_command?: string;
  test_command?: string;
  build_command?: string;
  output_dir?: string;
  preview_command?: string;
  preview_port?: number;
  bot_entry?: string;
  format_on_save?: boolean;
};

export type Project = {
  id: string;
  owner_id?: string;
  name: string;
  description: string;
  language: string;
  archived: boolean;
  size_bytes: number;
  folder?: string;
  tags?: string[];
  favorite?: boolean;
  settings?: ProjectSettings;
  last_opened_at?: string | null;
  role?: ProjectRole;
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

export type ProviderCatalogEntry = {
  name: string;
  label: string;
  base_url: string;
  model: string;
  fast_model: string;
  docs_url: string;
  signup_url: string;
  keys_url: string;
  auth: "api_key" | "api_key_and_account" | "none_or_url";
  free_kind: "free" | "trial" | "local" | "paid";
  free_note: string;
  source_url: string;
  capabilities: string[];
  models_endpoint: boolean;
  key_hint: string;
  extra_fields: string[];
  verified: string;
};

export type ProviderInfo = {
  name: string;
  label: string;
  configured: boolean;
  source: "platform" | "user" | null;
  model: string;
  fast_model: string;
  priority?: number;
  has_own_key?: boolean;
  platform_key?: boolean;
  admin_disabled?: boolean;
  user_disabled?: boolean;
  allowed_models?: string[];
  recent_failure?: { kind: string; message: string; seconds_ago: number } | null;
  info?: ProviderCatalogEntry;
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
  mode?: AgentMode;
  paused?: boolean;
  parent_run_id?: string | null;
  writes_allowed?: boolean;
  steps_used?: number;
  report: {
    summary?: string;
    answer?: string;
    read_only?: boolean;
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

export type Template = { id: string; title: string; description: string; language: string; files: string[]; category?: string; settings?: ProjectSettings };

export type AgentMode = "ask" | "plan" | "agent" | "debug" | "architect" | "review";

export type JobStatus = "starting" | "online" | "offline" | "crashed" | "restarting" | "error" | "stopped";
export type Job = {
  id: string; kind: "bot" | "preview"; status: JobStatus; framework: string; command: string; started_at: string | null;
  ready_at: string | null; stopped_at: string | null; exit_code: number | null; restarts: number; hint: string | null;
  uptime_s: number | null; port: number | null; url: string | null;
};
export type RuntimeStatus = {
  available: boolean; detected: { framework: string; command: string; entry?: string; required_env?: string[] } | null;
  detect_error: string | null; job: Job | null; missing_env: string[];
};

export type GitFile = { path: string; orig_path: string | null; index: string; worktree: string; staged: boolean; unstaged: boolean; untracked: boolean; conflicted: boolean };
export type GitStatus = {
  initialized: boolean; available?: boolean; branch?: string | null; has_commits?: boolean; upstream?: string | null; ahead?: number; behind?: number;
  merging?: boolean; files?: GitFile[]; remote_url?: string | null;
};
export type GitCommit = { sha: string; short: string; author: string; email: string; date: string; parents: string[]; subject: string };

export type ParsedError = {
  language?: string; type: string; message: string; category: string; hint?: string | null; path?: string | null; line?: number | null;
  frames?: { path: string; line: number; column?: number; function?: string | null }[];
};
export type ParsedTests = {
  framework: string | null; total: number | null; passed: number | null; failed: number | null; skipped: number | null; errors: number | null;
  duration_s: number | null; failures: { name: string; message?: string; path?: string; line?: number }[]; ok: boolean;
};
export type ExecRunInfo = {
  id: string; kind: string; where: string; command: string; exit_code: number | null; timed_out: boolean; duration_ms: number; created_at: string;
  stdout: string; stderr: string; errors?: ParsedError[]; tests?: ParsedTests | null;
};
