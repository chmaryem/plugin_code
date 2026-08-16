import { apiFetch } from "./client";

// ── Types ─────────────────────────────────────────────────────────────────────

export interface HistorySummary {
  conversations_count: number;
  cicd_analyses_count: number;
  git_reviews_count: number;
  fixes_count: number;
  open_issues_count: number;
  last_activity: string | null;
  active_repository: string | null;
  conversations_this_week: number;
  cicd_this_week: number;
  git_reviews_this_week: number;
  fixes_this_week: number;
}

/** Compact, source-aware metadata attached to each timeline event by the
 *  backend so rows can render rich, source-specific signal inline. */
export interface SourceMeta {
  kind: "cicd" | "smart_git" | "chat";
  // cicd
  outcome?: string | null;
  stage_failed?: string | null;
  repo?: string | null;
  // smart_git
  verdict?: string | null;
  total_score?: number | null;
  report_type?: string | null;
  branch?: string | null;
  // chat
  turn_count?: number | null;
  intent?: string | null;
}

export interface HistoryEvent {
  id: string;
  event_type: string;
  source_module: "chat" | "cicd" | "smart_git" | "fixes";
  source_id: string | null;
  title: string;
  summary: string | null;
  severity: "info" | "warning" | "error" | "critical";
  status: "completed" | "failed" | "pending";
  metadata: Record<string, unknown> | null;
  created_at: string;
  source_data?: Record<string, unknown> | null;
  source_meta?: SourceMeta | null;
}

export interface TimelineResponse {
  events: HistoryEvent[];
  next_cursor: string | null;
  has_more: boolean;
}

export interface ConversationItem {
  id: string;
  session_id: string;
  title: string;
  intent: string | null;
  turn_count: number;
  created_at: string;
  updated_at: string;
}

export interface ConversationsResponse {
  conversations: ConversationItem[];
  next_cursor: string | null;
  has_more: boolean;
}

export interface CICDItem {
  id: string;
  repo: string | null;
  outcome: string | null;
  failure_type: string | null;
  stage_failed: string | null;
  root_cause: string | null;
  pr_number: number | null;
  elapsed_seconds: number | null;
  created_at: string;
}

export interface CICDResponse {
  analyses: CICDItem[];
  next_cursor: string | null;
  has_more: boolean;
}

export interface GitReviewItem {
  id: string;
  report_type: string;
  branch: string | null;
  base_branch: string | null;
  pr_number: number | null;
  verdict: string | null;
  total_score: number | null;
  summary: string | null;
  created_at: string;
}

export interface GitResponse {
  reviews: GitReviewItem[];
  next_cursor: string | null;
  has_more: boolean;
}

export interface FixItem {
  id: string;
  source_module: string;
  source_id: string | null;
  title: string;
  description: string | null;
  status: string;
  files_changed: unknown[] | null;
  applied_at: string | null;
  created_at: string;
}

export interface FixesResponse {
  fixes: FixItem[];
  next_cursor: string | null;
  has_more: boolean;
}

export interface MemoryFact {
  id: string;
  fact_type: string;
  content: string;
  confidence: number;
  source_module: string | null;
  project_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface MemoryResponse {
  facts: MemoryFact[];
}

export interface TimelineParams {
  module?: string;
  status?: string;
  severity?: string;
  q?: string;
  date_from?: string;
  date_to?: string;
  limit?: number;
  cursor?: string;
  [key: string]: unknown;
}

// ── API functions ─────────────────────────────────────────────────────────────

function buildQS(params: Record<string, unknown>): string {
  const entries = Object.entries(params).filter(
    ([, v]) => v !== undefined && v !== null && v !== "" && v !== "all",
  );
  if (!entries.length) return "";
  return "?" + entries.map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join("&");
}

export const historyApi = {
  getSummary(): Promise<HistorySummary> {
    return apiFetch("/api/history/summary");
  },

  getTimeline(params: TimelineParams = {}): Promise<TimelineResponse> {
    return apiFetch(`/api/history/timeline${buildQS(params)}`);
  },

  getConversations(cursor?: string): Promise<ConversationsResponse> {
    return apiFetch(`/api/history/conversations${buildQS({ cursor, limit: 30 })}`);
  },

  getCICD(cursor?: string, outcome?: string): Promise<CICDResponse> {
    return apiFetch(`/api/history/cicd${buildQS({ cursor, outcome, limit: 30 })}`);
  },

  getGit(cursor?: string, report_type?: string): Promise<GitResponse> {
    return apiFetch(`/api/history/git${buildQS({ cursor, report_type, limit: 30 })}`);
  },

  getFixes(cursor?: string): Promise<FixesResponse> {
    return apiFetch(`/api/history/fixes${buildQS({ cursor, limit: 30 })}`);
  },

  getMemory(fact_type?: string): Promise<MemoryResponse> {
    return apiFetch(`/api/history/memory${buildQS({ fact_type })}`);
  },

  getEventDetail(id: string): Promise<HistoryEvent> {
    return apiFetch(`/api/history/events/${encodeURIComponent(id)}`);
  },
};
