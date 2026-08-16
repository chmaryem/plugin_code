import { apiFetch } from "./client";

// ── Request types ──────────────────────────────────────────────────────────────

export interface CiAnalyzeRequest {
  repo: string;
  run_id?: string;
  pr_number?: number;
  branch?: string;
  project_key?: string;
  /** Target a specific GitHub Actions job's logs instead of the whole run. */
  job_id?: string;
  /** Real job/stage name — overrides auto-detection in the LLM prompt. */
  stage_failed?: string;
}

export interface CdScoreRequest {
  repo: string;
  sha?: string;
  pr_number?: number;
  branch?: string;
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
  suggested_fix:      string;
  analysis_source:    string;   // "redis_cache" | "llm_analysis" | "none"
  confidence:         number;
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
  details:          Record<string, unknown>;
}

// ── CD Analyze (on-demand CDGraph preview) ────────────────────────────────────
// workflow_dispatch never satisfies the generated publish/deploy jobs'
// `event_name == 'push'` condition, so the automatic CDGraph trigger (via
// CIPoller reacting to a real publish/deploy job) is unreachable from the
// dashboard. This calls the full CDGraph directly, in preview mode (no Redis
// persistence, no PR comment — see cd_graph.py's dry_run).

export interface CdAnalyzeRequest {
  repo:        string;
  sha?:        string;
  pr_number?:  number;
  branch?:     string;
  project_key?: string;
  environment?: string;
  run_id?:     string;
}

export interface CdAnalyzeResponse {
  readiness_score:            number;
  readiness_verdict:          string;
  readiness_blocking_reasons: string[];
  readiness_warnings:         string[];
  readiness_components:       Record<string, number>;
  env_state:                  Record<string, unknown>;
  last_ok_deploy:              Record<string, unknown>;
  monitor_grade:               string;
  monitor_availability:        number;
  monitor_avg_latency_ms:      number;
  monitor_issues:              string[];
  deploy_failure_reason:       string;
  deploy_suggested_fix:        string;
  rollback_available:          boolean;
  rollback_command:            string;
  rollback_risk:               string;
  rollback_risk_reasons:       string[];
  report_markdown:             string;
  notification_level:          string;
  dry_run:                     boolean;
  elapsed_seconds:             number;
}

export function cdAnalyze(req: CdAnalyzeRequest): Promise<CdAnalyzeResponse> {
  return apiFetch<CdAnalyzeResponse>("/api/cd/analyze", {
    method: "POST",
    body: JSON.stringify(req),
  });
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

// ── Merge PR (real GitHub merge) ──────────────────────────────────────────────
// The only way to satisfy the generated publish/deploy jobs' `event_name ==
// 'push'` condition — workflow_dispatch (how the dashboard triggers
// pipelines) never does. See cd_graph.py / workflow_generator.py.

export interface MergePrRequest {
  repo:      string;
  pr_number: number;
}

export interface MergePrResponse {
  merged:      boolean;
  sha:         string;
  message:     string;
  actions_url: string;
}

export function mergePr(req: MergePrRequest): Promise<MergePrResponse> {
  return apiFetch<MergePrResponse>("/api/ci/merge-pr", {
    method: "POST",
    body: JSON.stringify(req),
  });
}

// ── Declare Pipeline types ────────────────────────────────────────────────────

export interface CiDeclareRequest {
  repo:       string;
  pr_number?: number;
  branch?:    string;
  sha?:       string;
}

export interface CiDeclareResponse {
  files_pushed:    string[];
  run_id:          string | null;
  run_url:         string;
  coherence_ok:    boolean;
  coherence_notes: string[];
  replaced:        string[];
  elapsed_seconds: number;
}

export interface CiJobStep {
  name:       string;
  status:     string;       // queued | in_progress | completed
  conclusion: string | null;
  number:     number;
}

export interface CiJobStatus {
  id:          string;
  name:        string;
  status:      string;      // queued | in_progress | completed
  conclusion:  string | null;
  step_id:     string;      // PipelineStepId
  html_url:    string;      // link to the job on GitHub Actions
  duration_s:  number;      // real duration in seconds (0 if not completed)
  steps:       CiJobStep[]; // individual steps within the job
  failed_step: string;      // name of the first step that failed (empty if none)
}

export interface CiRunStatusResponse {
  run_id:     string;
  status:     string;
  conclusion: string | null;
  jobs:       CiJobStatus[];
  run_url:    string;
}

// ── GitHub repo picker types ──────────────────────────────────────────────────

export interface OpenPrItem {
  number:     number;
  title:      string;
  branch:     string;
  author:     string;
  updated_at: string;
  sha:        string;
}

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

export function ciDeclare(req: CiDeclareRequest): Promise<CiDeclareResponse> {
  return apiFetch<CiDeclareResponse>("/api/ci/declare", {
    method: "POST",
    body: JSON.stringify(req),
  });
}

export function ciRunStatus(repo: string, runId: string): Promise<CiRunStatusResponse> {
  return apiFetch<CiRunStatusResponse>(
    `/api/ci/run-status?repo=${encodeURIComponent(repo)}&run_id=${encodeURIComponent(runId)}`,
  );
}

// ── User repo preference ───────────────────────────────────────────────────────

export function fetchOpenPRs(repo: string): Promise<OpenPrItem[]> {
  return apiFetch<OpenPrItem[]>(`/api/ci/prs?repo=${encodeURIComponent(repo)}`);
}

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

export function getGithubStatus(): Promise<{ connected: boolean }> {
  return apiFetch<{ connected: boolean }>("/api/user/github-status");
}

export function startGithubOAuth(): Promise<{ url: string }> {
  return apiFetch<{ url: string }>("/api/auth/github/start");
}
