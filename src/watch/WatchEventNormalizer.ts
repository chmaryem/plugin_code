import * as path from "path";
import {
  AnalysisResultEvent,
  AnalysisStartedEvent,
  DependencyImpactEvent,
  DiagnosticsUpdateEvent,
  FileDeletedEvent,
  GitRecommendationEvent,
  KnownIssueEvent,
  NormalizedWatchEvent,
  RawWatchEvent,
  TestGapEvent,
  WatchFix,
  WatchIssue,
  WatchSeverity,
} from "./WatchEventTypes";

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function asBoolean(value: unknown, fallback = false): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function asNullableNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((v): v is string => typeof v === "string")
    : [];
}

function normalizeSeverity(value: unknown): WatchSeverity {
  const raw = asString(value, "info").toLowerCase();

  if (raw === "critical") return "critical";
  if (raw === "error" || raw === "high") return "error";
  if (raw === "warning" || raw === "warn" || raw === "medium") return "warning";
  return "info";
}

function normalizeDiagnosticSeverity(value: unknown): WatchSeverity {
  const sev = typeof value === "number" ? value : 1;

  // VS Code severity: 0=Error, 1=Warning, 2=Info, 3=Hint
  if (sev === 0) return "error";
  if (sev === 1) return "warning";
  if (sev === 2) return "info";
  return "info";
}

function severityRank(severity: WatchSeverity): number {
  switch (severity) {
    case "critical":
      return 4;
    case "error":
      return 3;
    case "warning":
      return 2;
    default:
      return 1;
  }
}

function maxSeverity(values: WatchSeverity[], fallback: WatchSeverity = "info"): WatchSeverity {
  if (values.length === 0) {
    return fallback;
  }

  return values.reduce((best, current) =>
    severityRank(current) > severityRank(best) ? current : best
  );
}

function getFileName(filePath?: string): string | undefined {
  if (!filePath) {
    return undefined;
  }

  return path.basename(filePath);
}

function makeId(type: string, filePath: string | undefined, message: string): string {
  const base = `${type}:${filePath || "global"}:${message}`;
  let hash = 0;

  for (let i = 0; i < base.length; i++) {
    hash = (hash * 31 + base.charCodeAt(i)) >>> 0;
  }

  return `${type}-${hash.toString(16)}`;
}

function normalizeIssue(value: unknown): WatchIssue {
  const raw = asRecord(value);

  const title = asString(raw.title, asString(raw.message, "Code Auditor issue"));
  const message = asString(raw.message, title);

  return {
    id: asString(raw.id, ""),
    fix_id: asString(raw.fix_id, "") || null,
    fix_available: asBoolean(raw.fix_available, false),
    title,
    message,
    line: asNullableNumber(raw.line),
    column: asNullableNumber(raw.column),
    end_line: asNullableNumber(raw.end_line),
    end_column: asNullableNumber(raw.end_column),
    severity: normalizeSeverity(raw.severity),
    rule: asString(raw.rule, "code-auditor"),
    suggestion: asString(raw.suggestion, ""),

    current_code: asString(raw.current_code, ""),
    fixed_code: asString(raw.fixed_code, ""),
    fix_preview: asString(raw.fix_preview, ""),
    fix_explanation: asString(raw.fix_explanation, ""),
  };
}

function normalizeDiagnosticToIssue(value: unknown): WatchIssue {
  const raw = asRecord(value);
  const message = asString(raw.message, "Code Auditor diagnostic");

  return {
    title: message,
    message,
    line: asNullableNumber(raw.line),
    column: asNullableNumber(raw.column),
    end_line: asNullableNumber(raw.end_line),
    end_column: asNullableNumber(raw.end_column),
    severity: normalizeDiagnosticSeverity(raw.severity),
    rule: asString(raw.rule, asString(raw.code, "code-auditor")),
    suggestion: asString(raw.suggestion, ""),
  };
}

function normalizeIssues(value: unknown): WatchIssue[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.map(normalizeIssue);
}

function normalizeDiagnostics(value: unknown): WatchIssue[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.map(normalizeDiagnosticToIssue);
}

function normalizeFix(value: unknown): WatchFix {
  const raw = asRecord(value);

  return {
    id: asString(raw.id, ""),
    issue_id: asString(raw.issue_id, "") || null,
    title: asString(raw.title, "Suggested fix"),
    file_path: asString(raw.file_path),
    file: asString(raw.file),
    line: typeof raw.line === "number" ? raw.line : null,
    current_code: asString(raw.current_code),
    fixed_code: asString(raw.fixed_code),
    explanation: asString(raw.explanation),
    fix_preview: asString(raw.fix_preview),
    language: asString(raw.language),
    apply_mode: asString(raw.apply_mode, "replace_snippet"),
    // Preserve the backend anchoring flag. Default true for backward-compat with
    // older payloads that did not send it; new payloads set it explicitly.
    applicable: typeof raw.applicable === "boolean" ? raw.applicable : true,
    diff_hunks: Array.isArray(raw.diff_hunks) ? (raw.diff_hunks as any) : [],
  };
}

function normalizeFixes(value: unknown): WatchFix[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .map(normalizeFix)
    .filter((fix) => Boolean(fix.current_code || fix.fixed_code || (fix.diff_hunks?.length ?? 0) > 0));
}

function emptyCommon(rawEvent: RawWatchEvent): Pick<
  NormalizedWatchEvent,
  "issues" | "fixes" | "impactedFiles" | "relatedTestFiles" | "blockingReasons" | "raw"
> {
  return {
    issues: [],
    fixes: [],
    impactedFiles: [],
    relatedTestFiles: [],
    blockingReasons: [],
    raw: rawEvent,
  };
}

export function normalizeWatchEvent(rawEvent: RawWatchEvent): NormalizedWatchEvent {
  const raw = asRecord(rawEvent);
  const type = asString(raw.type, "unknown");

  if (type === "analysis_result") {
    const event = raw as unknown as AnalysisResultEvent;
    const issues = normalizeIssues(event.issues);
    const fixes = normalizeFixes(event.fixes);
    const filePath = asString(event.file_path);

    const severity =
      issues.length > 0
        ? maxSeverity(issues.map((issue) => issue.severity), normalizeSeverity(event.severity))
        : normalizeSeverity(event.severity);

    const isDependent = raw.is_dependent === true;
    const triggeredBy = asString(raw.triggered_by);

    const message =
      issues.length > 0
        ? `${issues.length} issue(s) found in ${getFileName(filePath) || "file"}`
        : `Analysis completed for ${getFileName(filePath) || "file"}`;

    const ragDocsUsed = asNumber(event.rag_docs_used, 0);

    return {
      id: makeId(type, filePath, message),
      type,
      timestamp: Date.now(),
      filePath,
      fileName: asString(raw.file_name, getFileName(filePath) || ""),
      severity,
      message,
      issues,
      fixes,
      impactedFiles: [],
      relatedTestFiles: [],
      blockingReasons: [],
      ragDocsUsed: ragDocsUsed > 0 ? ragDocsUsed : undefined,
      isDependent,
      triggeredBy: triggeredBy || undefined,
      raw: rawEvent,
    };
  }

  if (type === "diagnostics_update") {
    const event = raw as unknown as DiagnosticsUpdateEvent;
    const filePath = asString(event.file_path);
    const issues = normalizeDiagnostics(event.diagnostics);

    const severity =
      issues.length > 0
        ? maxSeverity(issues.map((issue) => issue.severity), "warning")
        : "info";

    const message =
      issues.length > 0
        ? `${issues.length} diagnostic(s) updated in ${getFileName(filePath) || "file"}`
        : `Diagnostics updated for ${getFileName(filePath) || "file"}`;

    return {
      id: makeId(type, filePath, message),
      type,
      timestamp: Date.now(),
      filePath,
      fileName: getFileName(filePath),
      severity,
      message,
      issues,
      fixes: [],
      impactedFiles: [],
      relatedTestFiles: [],
      blockingReasons: [],
      raw: rawEvent,
    };
  }

  if (type === "dependency_impact") {
    const event = raw as unknown as DependencyImpactEvent;
    const filePath = asString(event.file_path);
    const impactedFiles = asStringArray(event.impacted_files);
    const risk = event.risk === "high" || event.risk === "medium" ? event.risk : "low";
    const severity: WatchSeverity = risk === "high" || risk === "medium" ? "warning" : "info";

    const message = `${getFileName(filePath) || "File"} impacts ${impactedFiles.length} dependent file(s)`;

    return {
      id: makeId(type, filePath, message),
      type,
      timestamp: Date.now(),
      filePath,
      fileName: getFileName(filePath),
      severity,
      message,
      ...emptyCommon(rawEvent),
      impactedFiles,
      risk,
    };
  }

  if (type === "test_gap") {
    const event = raw as unknown as TestGapEvent;
    const filePath = asString(event.file_path);
    const relatedTestFiles = asStringArray(event.related_test_files);
    const severity = normalizeSeverity(event.severity);
    const recommendation = asString(event.recommendation, "Generate or update tests");

    return {
      id: makeId(type, filePath, recommendation),
      type,
      timestamp: Date.now(),
      filePath,
      fileName: getFileName(filePath),
      severity,
      message: recommendation,
      ...emptyCommon(rawEvent),
      relatedTestFiles,
    };
  }

  if (type === "git_recommendation") {
    const event = raw as unknown as GitRecommendationEvent;
    const shouldCommit = asBoolean(event.should_commit);
    const status = shouldCommit ? "recommended" : "not_recommended";
    const risk = event.risk === "high" || event.risk === "medium" ? event.risk : "low";
    const severity: WatchSeverity = shouldCommit
      ? "info"
      : risk === "high"
        ? "error"
        : "warning";

    const message = asString(
      event.message,
      shouldCommit ? "Commit recommended" : "Commit not recommended"
    );

    const blockingReasons = asStringArray(event.blocking_reasons);

    return {
      id: makeId(type, undefined, message),
      type,
      timestamp: Date.now(),
      severity,
      message,
      ...emptyCommon(rawEvent),
      blockingReasons,
      gitStatus: status,
      shouldCommit,
      risk,
    };
  }

  if (type === "known_issue") {
    const event = raw as unknown as KnownIssueEvent;
    const filePath = asString(event.file_path);
    const issueTitle = asString(event.issue_title, "Known issue");
    const seenCount = asNumber(event.seen_count);
    const previousFix = asString(event.previous_fix, "");

    return {
      id: makeId(type, filePath, issueTitle),
      type,
      timestamp: Date.now(),
      filePath,
      fileName: getFileName(filePath),
      severity: "warning",
      message: `${issueTitle} seen ${seenCount} time(s) before`,
      ...emptyCommon(rawEvent),
      previousFix,
      seenCount,
    };
  }

  if (type === "file_deleted") {
    const event = raw as unknown as FileDeletedEvent;
    const filePath = asString(event.file_path, asString(event.file));
    const message = `${getFileName(filePath) || filePath || "File"} deleted`;

    return {
      id: makeId(type, filePath, message),
      type,
      timestamp: Date.now(),
      filePath,
      fileName: getFileName(filePath),
      severity: "info",
      message,
      ...emptyCommon(rawEvent),
    };
  }

  if (type === "connected") {
    const version = asString(raw.version, "");
    const clients = asNumber(raw.clients, 0);
    const message = `Watch WebSocket connected${version ? ` · API v${version}` : ""} · ${clients} client(s)`;

    return {
      id: makeId(type, undefined, message),
      type,
      timestamp: Date.now(),
      severity: "info",
      message,
      ...emptyCommon(rawEvent),
    };
  }

  if (type === "error") {
    const message = asString(raw.detail, asString(raw.message, "Watch error"));

    return {
      id: makeId(type, undefined, message),
      type,
      timestamp: Date.now(),
      severity: "error",
      message,
      ...emptyCommon(rawEvent),
    };
  }

  if (type === "analysis_started") {
    const event = raw as unknown as AnalysisStartedEvent;
    const filePath = asString(event.file_path);
    const fileName = asString(event.file_name, getFileName(filePath) || "");
    const message  = `Analyzing ${fileName || "file"}…`;

    return {
      id:        makeId(type, filePath, message),
      type:      "analysis_started",
      timestamp: Date.now(),
      filePath,
      fileName,
      severity:  "info",
      message,
      ...emptyCommon(rawEvent),
    };
  }

  if (type === "watch_event") {
    const filePath = asString(raw.file_path, asString(raw.file));
    const skipReason = asString(raw.skip_reason);
    const message = skipReason
      ? `Skipped ${getFileName(filePath) || "file"}: ${skipReason}`
      : `Watch event for ${getFileName(filePath) || "file"}`;

    return {
      id: makeId(type, filePath, message),
      type,
      timestamp: Date.now(),
      filePath,
      fileName: getFileName(filePath),
      severity: skipReason ? "info" : "warning",
      message,
      ...emptyCommon(rawEvent),
    };
  }

  const message = `Unknown watch event: ${type}`;

  return {
    id: makeId("unknown", undefined, message),
    type: "unknown",
    timestamp: Date.now(),
    severity: "info",
    message,
    ...emptyCommon(rawEvent),
  };
} 