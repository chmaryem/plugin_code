import { apiFetch } from "./client";

// ── Request types ──────────────────────────────────────────────────────────────

export interface CiAnalyzeRequest {
  repo: string;
  run_id?: string;
  pr_number?: number;
  branch?: string;
  project_key?: string;
}

export interface CdScoreRequest {
  repo: string;
  sha?: string;
  pr_number?: number;
  project_key?: string;
  environment?: string;
  run_id?: string;
}

export interface GenerateFilesRequest {
  repo:    string;
  branch?: string;
}

export interface OpenPRRequest {
  repo:      string;
  files:     { path: string; content: string; name: string; stage: string }[];
  base?:     string;
  branch?:   string;
  pr_title?: string;
  pr_body?:  string;
}

// ── Response types ─────────────────────────────────────────────────────────────

export interface CiAnalyzeResponse {
  outcome:            string;
  failure_type:       string;
  stage_failed:       string;
  root_cause:         string;
  pr_number:          number | null;
  comment_posted:     boolean;
  notification_level: string;
  elapsed_seconds:    number;
}

export interface CdScoreResponse {
  verdict:          string;
  score:            number;
  component_scores: Record<string, number>;
  blocking_reasons: string[];
  warnings:         string[];
  elapsed_seconds:  number;
}

export interface CdStatusResponse {
  repo:        string;
  environment: string;
  current:     Record<string, unknown>;
  last_success: { version: string | null; commit_sha: string | null; at: string | null } | null;
  stats:        { total: number; success_rate: number; avg_duration_s: number };
  recent:       { status: string; version: string | null; at: string | null }[];
}

export interface GeneratedFile {
  name:    string;   // "ci.yml" | "Dockerfile" | "docker-compose.yml"
  path:    string;   // ".github/workflows/ci.yml"
  content: string;
  label:   string;   // "7 jobs · Java/maven"
  stage:   string;   // "generate" | "docker"
}

export interface ProjectDetection {
  language:       string;
  build_system:   string;
  java_version:   string;
  python_version: string;
  node_version:   string;
  has_dockerfile: boolean;
}

export interface GenerateFilesResponse {
  files:           GeneratedFile[];
  project:         ProjectDetection | null;
  elapsed_seconds: number;
}

export interface OpenPRResponse {
  pr_url:          string;
  branch:          string;
  files_pushed:    number;
  elapsed_seconds: number;
}

// ── GitHub repo picker types ──────────────────────────────────────────────────

export interface GithubRepoItem {
  full_name:   string;   // "owner/repo"
  name:        string;
  description: string;
  private:     boolean;
  language:    string | null;
  updated_at:  string;
  html_url:    string;
}

// ── API functions ──────────────────────────────────────────────────────────────

export function ciAnalyze(req: CiAnalyzeRequest): Promise<CiAnalyzeResponse> {
  return apiFetch<CiAnalyzeResponse>("/api/ci/analyze", {
    method: "POST",
    body: JSON.stringify(req),
  });
}

export function cdScore(req: CdScoreRequest): Promise<CdScoreResponse> {
  return apiFetch<CdScoreResponse>("/api/cd/score", {
    method: "POST",
    body: JSON.stringify(req),
  });
}

export function cdStatus(repo: string, environment = "production"): Promise<CdStatusResponse> {
  return apiFetch<CdStatusResponse>("/api/cd/status", {
    method: "POST",
    body: JSON.stringify({ repo, environment }),
  });
}

export function generateFiles(req: GenerateFilesRequest): Promise<GenerateFilesResponse> {
  return apiFetch<GenerateFilesResponse>("/api/ci/generate-files", {
    method: "POST",
    body: JSON.stringify(req),
  });
}

export function openPR(req: OpenPRRequest): Promise<OpenPRResponse> {
  return apiFetch<OpenPRResponse>("/api/ci/open-pr", {
    method: "POST",
    body: JSON.stringify(req),
  });
}

// ── User repo preference ───────────────────────────────────────────────────────

export function listGithubRepos(q = ""): Promise<GithubRepoItem[]> {
  const qs = q ? `?q=${encodeURIComponent(q)}` : "";
  return apiFetch<GithubRepoItem[]>(`/api/user/github-repos${qs}`);
}

export function setActiveRepo(repo: string): Promise<{ repo: string | null }> {
  return apiFetch<{ repo: string | null }>("/api/user/repo", {
    method: "POST",
    body: JSON.stringify({ repo }),
  });
}

export function getActiveRepo(): Promise<{ repo: string | null }> {
  return apiFetch<{ repo: string | null }>("/api/user/repo");
}
