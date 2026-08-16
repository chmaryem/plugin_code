import { apiFetch } from "./client";

// ── Types mirroring backend Pydantic schemas ──────────────────────────────────

export interface UserSettingsOut {
  theme: "dark" | "light" | "system";
  language: "en" | "fr";
  density: "comfortable" | "compact";
  default_landing_page: "assistant" | "cicd" | "git" | "history" | "watch";
  show_ai_context_panel: boolean;
  show_sidebar_labels: boolean;
  show_cicd_in_sidebar: boolean;
  notifications: Record<string, boolean>;
  updated_at: string | null;
}

export interface WorkspaceSettingsOut {
  environment: "local" | "staging" | "production";
  backend_url: string | null;
  websocket_url: string | null;
  default_branch: string | null;
  updated_at: string | null;
}

export interface AISettingsOut {
  ai_mode: "fast" | "balanced" | "deep" | "strict";
  response_style: "concise" | "detailed" | "professional" | "step_by_step";
  use_repository_context: boolean;
  use_conversation_memory: boolean;
  use_rag: boolean;
  use_cicd_context: boolean;
  use_smart_git_context: boolean;
  streaming_enabled: boolean;
  proactive_enabled: boolean;
  temperature: number;
  max_context_size: number;
  updated_at: string | null;
}

export interface GitSettingsOut {
  provider: string;
  default_branch: string;
  safe_mode: boolean;
  pr_analysis_mode: "fast" | "deep";
  auto_refresh_prs: boolean;
  active_repo: string | null;
  updated_at: string | null;
}

export interface CICDSettingsOut {
  provider: string;
  pipeline_template: string;
  quality_gate_threshold: number;
  auto_generate_pipeline: boolean;
  open_pr_after_generation: boolean;
  sonar_organization: string | null;
  sonar_project_key: string | null;
  docker_registry: string;
  deploy_provider: string;
  required_secrets: Record<string, unknown>;
  updated_at: string | null;
}

export interface SecretStatus {
  name: string;
  status: "set" | "not_set";
  updated_at: string | null;
}

export interface SecuritySettingsOut {
  auth_mode: string;
  session_timeout: number;
  auto_logout_enabled: boolean;
  mask_sensitive_values: boolean;
  updated_at: string | null;
}

export interface AllSettings {
  user: UserSettingsOut;
  workspace: WorkspaceSettingsOut;
  ai: AISettingsOut;
  git: GitSettingsOut;
  cicd: CICDSettingsOut;
  security: SecuritySettingsOut;
}

export interface ComponentStatus {
  ok: boolean;
  label: string;
  detail: string | null;
  latency_ms: number | null;
}

export interface SystemStatus {
  backend: ComponentStatus;
  postgres: ComponentStatus;
  redis: ComponentStatus;
  github: ComponentStatus;
  ai: ComponentStatus;
  cicd: ComponentStatus;
  active_repo: string | null;
  checked_at: string;
}

export interface TestResult {
  ok: boolean;
  latency_ms: number | null;
  detail: string | null;
}

export interface SavedResult {
  saved: boolean;
  updated_at: string;
}

// ── API functions ─────────────────────────────────────────────────────────────

export const settingsApi = {
  getAll: () =>
    apiFetch<AllSettings>("/api/settings"),

  getStatus: () =>
    apiFetch<SystemStatus>("/api/settings/status"),

  patchUser: (data: Partial<UserSettingsOut>) =>
    apiFetch<SavedResult>("/api/settings/user", {
      method: "PATCH",
      body: JSON.stringify(data),
    }),

  patchWorkspace: (data: Partial<WorkspaceSettingsOut>) =>
    apiFetch<SavedResult>("/api/settings/workspace", {
      method: "PATCH",
      body: JSON.stringify(data),
    }),

  patchAI: (data: Partial<AISettingsOut>) =>
    apiFetch<SavedResult>("/api/settings/ai", {
      method: "PATCH",
      body: JSON.stringify(data),
    }),

  patchGit: (data: Partial<GitSettingsOut>) =>
    apiFetch<SavedResult>("/api/settings/git", {
      method: "PATCH",
      body: JSON.stringify(data),
    }),

  patchCICD: (data: Partial<CICDSettingsOut>) =>
    apiFetch<SavedResult>("/api/settings/cicd", {
      method: "PATCH",
      body: JSON.stringify(data),
    }),

  patchSecurity: (data: Partial<SecuritySettingsOut>) =>
    apiFetch<SavedResult>("/api/settings/security", {
      method: "PATCH",
      body: JSON.stringify(data),
    }),

  testBackend: () =>
    apiFetch<TestResult>("/api/settings/test/backend", { method: "POST" }),

  testPostgres: () =>
    apiFetch<TestResult>("/api/settings/test/postgres", { method: "POST" }),

  testRedis: () =>
    apiFetch<TestResult>("/api/settings/test/redis", { method: "POST" }),

  testGitHub: () =>
    apiFetch<TestResult>("/api/settings/test/github", { method: "POST" }),

  clearCache: () =>
    apiFetch<{ cleared: number; message: string }>("/api/settings/cache/clear", {
      method: "POST",
    }),

  disconnectGitHub: () =>
    apiFetch<{ connected: boolean }>("/api/user/github-disconnect", {
      method: "POST",
    }),

  resetUser: () =>
    apiFetch<SavedResult>("/api/settings/reset/user", { method: "POST" }),

  resetAI: () =>
    apiFetch<SavedResult>("/api/settings/reset/ai", { method: "POST" }),

  export: () =>
    apiFetch<AllSettings>("/api/settings/export"),

  // ── CI/CD Secrets ─────────────────────────────────────────────────────────

  getSecrets: () =>
    apiFetch<SecretStatus[]>("/api/settings/cicd/secrets"),

  setSecret: (name: string, value: string) =>
    apiFetch<SecretStatus>("/api/settings/cicd/secrets", {
      method: "POST",
      body: JSON.stringify({ name, value }),
    }),

  deleteSecret: (name: string) =>
    apiFetch<SecretStatus>(`/api/settings/cicd/secrets/${name}`, {
      method: "DELETE",
    }),
};
