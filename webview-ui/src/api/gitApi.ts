import { apiFetch } from "./client";
import { useSettingsStore } from "../store/settingsStore";
import { useAuthStore } from "../store/authStore";

export interface GitStatusResponse {
  connected: boolean;
  owner: string;
  repo: string;
  full_name: string;
}

export async function fetchGitStatus(): Promise<GitStatusResponse> {
  return apiFetch<GitStatusResponse>("/api/git/status");
}

// ── GitHub OAuth + repo selection (same backend endpoints as CI/CD) ───────────
export {
  startGithubOAuth as startGitHubOAuth,
  getGithubStatus as getGitHubStatus,
  listGithubRepos as listGitHubRepos,
  setActiveRepo   as saveActiveRepo,
  getActiveRepo,
  type GithubRepoItem,
} from "./ciApi";

export interface ReviewFinding {
  file:         string;
  line:         number | null;
  severity:     "critical" | "error" | "warning" | "info";
  title:        string;
  message:      string;
  rule:         string;
  hint:         string;
  current_code: string;
  fixed_code:   string;
  apply_mode:   string;
  in_diff:      boolean;
}

export interface ApplySuggestionResult {
  success:    boolean;
  sha:        string;
  commit_url: string;
  file_path:  string;
  branch:     string;
}

export interface PrListItem {
  number: number;
  title: string;
  state: string;
  draft: boolean;
  head: string;
  base: string;
  author: string;
  avatar_url: string;
  created_at: string;
  updated_at: string;
  labels: string[];
  html_url: string;
  mergeable: boolean | null;
  mergeable_state: string;
  comments: number;
  review_comments: number;
  commits: number;
  changed_files: number;
}

export interface GitApiResponse {
  response: string;
  intent: string;
  confidence: number;
  safe_mode: boolean;
  elapsed_seconds: number;
  readiness_report: Record<string, unknown>;
  pr_report: Record<string, unknown>;
  cross_pr_report: Record<string, unknown>;
  pr_description: Record<string, unknown>;
  errors: string[];
  [key: string]: unknown;
}

export async function listOpenPrs(
  owner: string,
  repo: string,
  base = "",
): Promise<PrListItem[]> {
  const p = new URLSearchParams({ owner, repo, per_page: "30" });
  if (base) p.set("base", base);
  return apiFetch<PrListItem[]>(`/api/git/prs?${p}`);
}

/**
 * Authoritative single-PR detail (GET /pulls/{number}).
 * The list endpoint omits mergeable/commits/changed_files — this fills them in.
 * Used to enrich the selected PR so every tab reads one source of truth.
 */
export async function fetchPrDetail(
  owner: string,
  repo: string,
  number: number,
): Promise<PrListItem & { additions: number; deletions: number }> {
  const p = new URLSearchParams({ owner, repo, number: String(number) });
  return apiFetch(`/api/git/pr/detail?${p}`);
}

export async function fetchPrReadiness(
  owner: string,
  repo: string,
  prNumber: number,
): Promise<GitApiResponse> {
  return apiFetch<GitApiResponse>("/api/git/pr/readiness", {
    method: "POST",
    body: JSON.stringify({ owner, repo, pr_number: prNumber }),
  });
}

export async function fetchPrReview(
  owner: string,
  repo: string,
  prNumber: number,
): Promise<GitApiResponse> {
  return apiFetch<GitApiResponse>("/api/git/pr/review", {
    method: "POST",
    body: JSON.stringify({ owner, repo, pr_number: prNumber }),
  });
}

export async function fetchPrDescription(
  owner: string,
  repo: string,
  prNumber: number,
  branch = "HEAD",
  base = "main",
): Promise<GitApiResponse> {
  return apiFetch<GitApiResponse>("/api/git/pr/description", {
    method: "POST",
    body: JSON.stringify({ owner, repo, pr_number: prNumber, branch, base }),
  });
}

export async function applyPrSuggestion(
  owner:       string,
  repo:        string,
  prNumber:    number,
  headRef:     string,
  filePath:    string,
  currentCode: string,
  fixedCode:   string,
  hintLine:    number = 0,
): Promise<ApplySuggestionResult> {
  return apiFetch<ApplySuggestionResult>("/api/git/pr/apply-suggestion", {
    method: "POST",
    body: JSON.stringify({
      owner,
      repo,
      pr_number:    prNumber,
      head_ref:     headRef,
      file_path:    filePath,
      current_code: currentCode,
      fixed_code:   fixedCode,
      hint_line:    hintLine,
    }),
  });
}

// ── Conflict Resolution SSE types ────────────────────────────────────────────

export type ConflictResolveMethod =
  | "3way"
  | "conservative"
  | "interactive_llm"
  | "identical"
  | "fallback";

export type ConflictResolveEventKind =
  | "detected"
  | "no_conflicts"
  | "resolving_file"
  | "file_resolved"
  | "file_failed"
  | "done"
  | "error";

export interface ConflictResolveEvent {
  event:       ConflictResolveEventKind;
  // detected
  has_conflicts?: boolean;
  base_ref?:      string;
  head_ref?:      string;
  file_count?:    number;
  files?:         string[];
  // resolving_file / file_resolved / file_failed
  file?:     string;
  method?:   ConflictResolveMethod;
  details?:  { type: string; choice: string; ours?: string; theirs?: string }[];
  lines?:    { base: number; head: number; resolved: number };
  reason?:   string;
  // done
  resolved?: string[];
  failed?:   string[];
  branch?:   string;
  pr_url?:   string;
  // no_conflicts / error
  message?:  string;
}

/**
 * POST /api/git/pr/resolve-conflicts as text/event-stream.
 * Returns a cancel function — call it to abort the SSE stream.
 */
export function streamResolveConflicts(
  owner:    string,
  repo:     string,
  prNumber: number,
  onEvent:  (evt: ConflictResolveEvent) => void,
): () => void {
  const controller = new AbortController();
  const base  = useSettingsStore.getState().backendUrl.replace(/\/+$/, "");
  const token = useAuthStore.getState().accessToken;

  void (async () => {
    try {
      const res = await fetch(`${base}/api/git/pr/resolve-conflicts`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body:   JSON.stringify({ owner, repo, pr_number: prNumber }),
        signal: controller.signal,
      });

      if (!res.body) return;
      const reader = res.body.getReader();
      const dec    = new TextDecoder();
      let   buf    = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const chunks = buf.split("\n\n");
        buf = chunks.pop() ?? "";
        for (const chunk of chunks) {
          const dataLine = chunk.split("\n").find((l) => l.startsWith("data: "));
          if (!dataLine) continue;
          try {
            onEvent(JSON.parse(dataLine.slice(6)) as ConflictResolveEvent);
          } catch { /* skip malformed frame */ }
        }
      }
    } catch { /* aborted or network error */ }
  })();

  return () => controller.abort();
}

// ── Resolve Diff ─────────────────────────────────────────────────────────────

export interface ResolveDiffFile {
  filename:  string;
  status:    string;
  additions: number;
  deletions: number;
  patch?:    string;
}

export async function fetchResolveDiff(
  owner:  string,
  repo:   string,
  branch: string,
  base = "main",
): Promise<ResolveDiffFile[]> {
  const p = new URLSearchParams({ owner, repo, branch, base });
  return apiFetch<ResolveDiffFile[]>(`/api/git/pr/resolve-diff?${p}`);
}

export async function fetchCrossConflicts(
  owner: string,
  repo: string,
  base = "main",
  prNumber = 0,
): Promise<GitApiResponse> {
  return apiFetch<GitApiResponse>("/api/git/pr/cross-conflicts", {
    method: "POST",
    body: JSON.stringify({ owner, repo, base, pr_number: prNumber }),
  });
}
