export type WatchSeverity = "info" | "warning" | "error" | "critical";
export type DependencyRisk = "low" | "medium" | "high";
export type GitRecommendationStatus = "recommended" | "not_recommended";

export interface WSDiffHunk {
  start_line: number;
  end_line: number;
  original_lines: string[];
  new_lines: string[];
  context?: string;
}

export interface WatchFix {
  id?: string;
  issue_id?: string | null;
  title?: string;
  file_path?: string;
  file?: string;
  line?: number | null;
  current_code: string;
  fixed_code: string;
  explanation?: string;
  fix_preview?: string;
  language?: string;
  apply_mode?: "replace_snippet" | "replace_method" | "full_file" | "manual" | string;
  applicable?: boolean;
  diff_hunks?: WSDiffHunk[];
}

export interface WatchIssue {
  id?: string;
  fix_id?: string | null;
  fix_available?: boolean;
  title: string;
  message: string;
  line?: number | null;
  column?: number | null;
  end_line?: number | null;
  end_column?: number | null;
  severity: WatchSeverity;
  rule: string;
  suggestion?: string;

  current_code?: string;
  fixed_code?: string;
  fix_preview?: string;
  fix_explanation?: string;
}

export interface WatchDiagnostic {
  message: string;
  severity: number; 
  code: string;
  source: string;
  line?: number | null;
  suggestion?: string;
  rule?: string;
}

export interface AnalysisResultEvent {
  type: "analysis_result";
  file_path: string;
  language: string;
  severity: WatchSeverity;
  strategy?: string;
  issues: WatchIssue[];
  fixes?: WatchFix[];
  schema_version?: string;
  request_id?: string;
  file_name?: string;
  strategy_reason?: string;
  change_score?: number;
  elapsed_ms?: number;
  analyzed_at?: string;
  rag_docs_used?: number;
}

export interface DiagnosticsUpdateEvent {
  type: "diagnostics_update";
  file_path: string;
  file?: string;
  language?: string;
  diagnostics: WatchDiagnostic[];
  timestamp?: number;
}

export interface DependencyImpactEvent {
  type: "dependency_impact";
  file_path: string;
  impacted_files: string[];
  risk: DependencyRisk;
  reason: string;
}

export interface TestGapEvent {
  type: "test_gap";
  file_path: string;
  severity: WatchSeverity;
  missing_tests: boolean;
  related_test_files: string[];
  recommendation: string;
}

export interface GitRecommendationEvent {
  type: "git_recommendation";
  status: GitRecommendationStatus;
  should_commit: boolean;
  message: string;
  modified_files: number;
  staged_files: number;
  risk: DependencyRisk;
  blocking_reasons: string[];
  suggested_commit_message?: string;
}

export interface KnownIssueEvent {
  type: "known_issue";
  file_path: string;
  issue_title: string;
  similarity: number;
  previous_fix: string;
  seen_count: number;
}

export interface FileDeletedEvent {
  type: "file_deleted";
  file?: string;
  file_path?: string;
}

export interface ConnectedEvent {
  type: "connected";
  version: string;
  clients: number;
}

export interface WatchErrorEvent {
  type: "error";
  detail?: string;
  message?: string;
}

export interface WatchBasicEvent {
  type: "watch_event";
  file_path?: string;
  file?: string;
  language?: string;
  strategy?: string;
  skip_reason?: string;
  raw_analysis?: string;
}

export interface AnalysisStartedEvent {
  type: "analysis_started";
  file_path: string;
  file_name: string;
  language: string;
  timestamp: string;
}

export type RawWatchEvent =
  | AnalysisResultEvent
  | DiagnosticsUpdateEvent
  | DependencyImpactEvent
  | TestGapEvent
  | GitRecommendationEvent
  | KnownIssueEvent
  | FileDeletedEvent
  | ConnectedEvent
  | WatchErrorEvent
  | WatchBasicEvent
  | AnalysisStartedEvent
  | Record<string, unknown>;

export interface NormalizedWatchEvent {
  id: string;
  type:
    | "analysis_result"
    | "diagnostics_update"
    | "dependency_impact"
    | "test_gap"
    | "git_recommendation"
    | "known_issue"
    | "file_deleted"
    | "connected"
    | "watch_event"
    | "analysis_started"
    | "error"
    | "unknown";

  timestamp: number;

  filePath?: string;
  fileName?: string;

  severity: WatchSeverity;
  message: string;

  issues: WatchIssue[];
  fixes: WatchFix[];

  impactedFiles: string[];
  relatedTestFiles: string[];
  blockingReasons: string[];

  gitStatus?: GitRecommendationStatus;
  shouldCommit?: boolean;
  risk?: DependencyRisk;

  previousFix?: string;
  seenCount?: number;

  /** Number of RAG/KG documents used to back this analysis. Surfaced in hover
   *  as a quality signal ("Verified against N patterns") — never as raw count. */
  ragDocsUsed?: number;

  /** True when this analysis_result is an upstream-impact check on a dependent
   *  file (not the file the developer edited). Used to group it under the
   *  edited file and keep it out of the headline status. */
  isDependent?: boolean;
  /** Absolute path of the edited file that triggered a dependent analysis. */
  triggeredBy?: string;

  raw: RawWatchEvent;
}

export interface WatchSnapshot {
  events: NormalizedWatchEvent[];
  issuesByFile: Map<string, WatchIssue[]>;
  impactedByFile: Map<string, string[]>;
  testGapsByFile: Map<string, TestGapEvent>;
  latestGitRecommendation?: GitRecommendationEvent;
}

export function fixHasReplacement(fix: WatchFix | undefined): fix is WatchFix {
  if (!fix) return false;
  // Respect the backend safety flag: advisory ("manual"/applicable=false) fixes
  // are never one-click applicable — the backend could not anchor current_code
  // to the real file, so applying would patch the wrong place.
  if (fix.applicable === false || fix.apply_mode === "manual") return false;
  return (
    (fix.diff_hunks?.length ?? 0) > 0 ||
    (!!fix.fixed_code?.trim() && !!fix.current_code?.trim()) ||
    (fix.apply_mode === "full_file" && !!fix.fixed_code?.trim())
  );
}

export function findFixForIssue(issue: WatchIssue | undefined, fixes: WatchFix[] = []): WatchFix | undefined {
  if (!issue) {
    return undefined;
  }

  if (issue.fix_id) {
    const byFixId = fixes.find((fix) => fix.id === issue.fix_id);
    if (byFixId) {
      return byFixId;
    }
  }

  if (issue.id) {
    const byIssueId = fixes.find((fix) => fix.issue_id === issue.id);
    if (byIssueId) {
      return byIssueId;
    }
  }

  if (issue.line != null) {
    const byLine = fixes.find((fix) => fix.line === issue.line);
    if (byLine) {
      return byLine;
    }
  }

  return undefined;
}
