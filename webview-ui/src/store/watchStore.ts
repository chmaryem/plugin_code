import { create } from "zustand";

export type WatchSeverity = "info" | "warning" | "error" | "critical";
export type WatchTab = "issues" | "fixes" | "raw";

export interface WatchFix {
  id?: string;
  title?: string;
  file_path?: string;
  file?: string;
  line?: number | null;
  current_code?: string;
  fixed_code?: string;
  explanation?: string;
  fix_preview?: string;
  language?: string;
  apply_mode?: "replace_snippet" | "replace_method" | "full_file" | string;
}

export interface WatchIssue {
  id: string;
  filePath: string;
  fileName: string;
  language?: string;
  title: string;
  message: string;
  severity: WatchSeverity;
  line?: number | null;
  rule?: string;
  suggestion?: string;
  current_code?: string;
  fixed_code?: string;
  fix_preview?: string;
  fix_explanation?: string;
  fix?: WatchFix;
  raw?: unknown;
}

export interface TestGapState {
  filePath: string;
  fileName: string;
  recommendation: string;
  missingTests: boolean;
}

export interface GitRecommendationState {
  status: string;
  shouldCommit: boolean;
  message: string;
  risk: "low" | "medium" | "high" | string;
  blockingReasons: string[];
}

export interface DependencyImpactState {
  filePath: string;
  fileName: string;
  impactedFiles: string[];
  risk: "low" | "medium" | "high" | string;
  reason: string;
}

export interface WatchRawEvent {
  type: string;
  [key: string]: unknown;
}

interface WatchState {
  activeTab: WatchTab;
  issues: WatchIssue[];
  fixes: WatchFix[];
  rawEvents: WatchRawEvent[];
  testGaps: Record<string, TestGapState>;
  dependencyImpacts: Record<string, DependencyImpactState>;
  gitRecommendation?: GitRecommendationState;
  selectedIssueId?: string;
  lastUpdated?: number;

  setActiveTab: (tab: WatchTab) => void;
  selectIssue: (issueId: string) => void;
  ingestMessage: (message: unknown) => void;
  clear: () => void;
  loadDemoData: () => void;
}

function fileNameOf(filePath?: string): string {
  if (!filePath) return "unknown";
  return filePath.split(/[/\\]/).pop() || filePath;
}

function normalizeSeverity(value: unknown): WatchSeverity {
  const raw = String(value || "info").toLowerCase();

  if (raw === "critical") return "critical";
  if (raw === "error" || raw === "high") return "error";
  if (raw === "warning" || raw === "warn" || raw === "medium") return "warning";
  return "info";
}

function isBadTitle(value: string): boolean {
  const trimmed = value.trim();
  return !trimmed || /^[^a-zA-Z0-9]+$/.test(trimmed);
}

function makeId(seed: string): string {
  let hash = 0;

  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }

  return `watch-${hash.toString(16)}`;
}

function asRecord(value: unknown): Record<string, any> {
  return value && typeof value === "object" ? (value as Record<string, any>) : {};
}

function normalizeFix(rawFix: unknown, filePath: string, index: number): WatchFix {
  const raw = asRecord(rawFix);

  return {
    id: makeId(`${filePath}:fix:${index}:${raw.title || raw.line || ""}`),
    title: String(raw.title || `Suggested fix ${index + 1}`),
    file_path: String(raw.file_path || filePath),
    file: String(raw.file || fileNameOf(filePath)),
    line: typeof raw.line === "number" ? raw.line : null,
    current_code: String(raw.current_code || ""),
    fixed_code: String(raw.fixed_code || ""),
    explanation: String(raw.explanation || ""),
    fix_preview: String(raw.fix_preview || ""),
    language: String(raw.language || ""),
    apply_mode: String(raw.apply_mode || "replace_snippet"),
  };
}

function matchFixForIssue(issue: Record<string, any>, fixes: WatchFix[], index: number): WatchFix | undefined {
  if (!fixes.length) return undefined;

  const line = typeof issue.line === "number" ? issue.line : null;

  if (line !== null) {
    const byLine = fixes.find((fix) => fix.line === line);
    if (byLine) return byLine;
  }

  return fixes[index] || fixes[0];
}

function normalizeIssueFromAnalysis(
  rawIssue: unknown,
  filePath: string,
  language: string,
  fixes: WatchFix[],
  index: number
): WatchIssue {
  const raw = asRecord(rawIssue);

  let title = String(raw.title || raw.message || "Code Auditor issue");
  let message = String(raw.message || title);

  if (isBadTitle(title)) {
    title = String(raw.suggestion || "Code Auditor issue");
  }

  if (isBadTitle(message)) {
    message = title;
  }

  const fix = matchFixForIssue(raw, fixes, index);

  return {
    id: makeId(`${filePath}:${index}:${title}:${raw.line || ""}`),
    filePath,
    fileName: fileNameOf(filePath),
    language,
    title,
    message,
    severity: normalizeSeverity(raw.severity),
    line: typeof raw.line === "number" ? raw.line : null,
    rule: String(raw.rule || "code-auditor"),
    suggestion: String(raw.suggestion || ""),
    current_code: String(raw.current_code || fix?.current_code || ""),
    fixed_code: String(raw.fixed_code || fix?.fixed_code || ""),
    fix_preview: String(raw.fix_preview || fix?.fix_preview || ""),
    fix_explanation: String(raw.fix_explanation || fix?.explanation || ""),
    fix,
    raw,
  };
}

function normalizeIssueFromDiagnostic(rawDiagnostic: unknown, filePath: string, language: string, index: number): WatchIssue {
  const raw = asRecord(rawDiagnostic);

  let title = String(raw.message || "Code Auditor diagnostic");

  if (isBadTitle(title)) {
    title = String(raw.suggestion || "Code Auditor diagnostic");
  }

  return {
    id: makeId(`${filePath}:diagnostic:${index}:${title}:${raw.line || ""}`),
    filePath,
    fileName: fileNameOf(filePath),
    language,
    title,
    message: title,
    severity: normalizeSeverity(
      typeof raw.severity === "number"
        ? raw.severity === 0
          ? "error"
          : raw.severity === 1
            ? "warning"
            : "info"
        : raw.severity
    ),
    line: typeof raw.line === "number" ? raw.line : null,
    rule: String(raw.code || raw.rule || "code-auditor"),
    suggestion: String(raw.suggestion || ""),
    raw,
  };
}

function upsertIssues(existing: WatchIssue[], incoming: WatchIssue[], filePath: string): WatchIssue[] {
  const others = existing.filter((issue) => issue.filePath !== filePath);
  return [...incoming, ...others];
}

function upsertFixes(existing: WatchFix[], incoming: WatchFix[], filePath: string): WatchFix[] {
  const others = existing.filter((fix) => fix.file_path !== filePath);
  return [...incoming, ...others];
}

export const useWatchStore = create<WatchState>((set, get) => ({
  activeTab: "issues",
  issues: [],
  fixes: [],
  rawEvents: [],
  testGaps: {},
  dependencyImpacts: {},
  selectedIssueId: undefined,

  setActiveTab: (tab) => set({ activeTab: tab }),
  selectIssue: (issueId) => set({ selectedIssueId: issueId }),

  ingestMessage: (message) => {
    const event = asRecord(message) as WatchRawEvent;
    const type = String(event.type || "");

    if (!type) return;

    set((state) => ({
      rawEvents: [event, ...state.rawEvents].slice(0, 100),
      lastUpdated: Date.now(),
    }));

    if (type === "analysis_result") {
      const filePath = String(event.file_path || "");
      const language = String(event.language || "");
      const fixes = Array.isArray(event.fixes)
        ? event.fixes.map((fix, index) => normalizeFix(fix, filePath, index))
        : [];

      const issues = Array.isArray(event.issues)
        ? event.issues.map((issue, index) =>
            normalizeIssueFromAnalysis(issue, filePath, language, fixes, index)
          )
        : [];

      set((state) => ({
        issues: upsertIssues(state.issues, issues, filePath),
        fixes: upsertFixes(state.fixes, fixes, filePath),
        selectedIssueId: state.selectedIssueId || issues[0]?.id,
      }));

      return;
    }

    if (type === "diagnostics_update") {
      const filePath = String(event.file_path || "");
      const language = String(event.language || "");
      const issues = Array.isArray(event.diagnostics)
        ? event.diagnostics.map((diagnostic, index) =>
            normalizeIssueFromDiagnostic(diagnostic, filePath, language, index)
          )
        : [];

      set((state) => ({
        issues: issues.length > 0 ? upsertIssues(state.issues, issues, filePath) : state.issues,
        selectedIssueId: state.selectedIssueId || issues[0]?.id,
      }));

      return;
    }

    if (type === "test_gap") {
      const filePath = String(event.file_path || "");
      const item: TestGapState = {
        filePath,
        fileName: fileNameOf(filePath),
        recommendation: String(event.recommendation || "Missing tests"),
        missingTests: Boolean(event.missing_tests),
      };

      set((state) => ({
        testGaps: {
          ...state.testGaps,
          [filePath]: item,
        },
      }));

      return;
    }

    if (type === "dependency_impact") {
      const filePath = String(event.file_path || "");
      const item: DependencyImpactState = {
        filePath,
        fileName: fileNameOf(filePath),
        impactedFiles: Array.isArray(event.impacted_files)
          ? event.impacted_files.map(String)
          : [],
        risk: String(event.risk || "low"),
        reason: String(event.reason || ""),
      };

      set((state) => ({
        dependencyImpacts: {
          ...state.dependencyImpacts,
          [filePath]: item,
        },
      }));

      return;
    }

    if (type === "git_recommendation") {
      set({
        gitRecommendation: {
          status: String(event.status || ""),
          shouldCommit: Boolean(event.should_commit),
          message: String(event.message || ""),
          risk: String(event.risk || "low"),
          blockingReasons: Array.isArray(event.blocking_reasons)
            ? event.blocking_reasons.map(String)
            : [],
        },
      });
    }
  },

  clear: () =>
    set({
      issues: [],
      fixes: [],
      rawEvents: [],
      testGaps: {},
      dependencyImpacts: {},
      gitRecommendation: undefined,
      selectedIssueId: undefined,
      lastUpdated: undefined,
    }),

  loadDemoData: () => {
    get().ingestMessage({
      type: "analysis_result",
      file_path: "C:\\Users\\Asus\\Desktop\\sample-projet\\src\\main\\java\\tn\\esprit\\sampleprojet\\UserController.java",
      language: "java",
      severity: "error",
      strategy: "full_class",
      issues: [
        {
          title: "Unhandled exception in controller login flow",
          message:
            "The login method throws runtime exceptions without returning a controlled response to the caller.",
          line: 84,
          severity: "critical",
          rule: "code-auditor",
          suggestion: "Wrap the risky branch in a controlled exception path and return a safe response.",
          current_code:
            "if (user == null) {\n  LOGGER.log(Level.SEVERE, \"Authentication succeeded but user not found.\");\n  throw new RuntimeException(\"Authentication succeeded but user not found.\");\n}",
          fixed_code:
            "if (user == null) {\n  LOGGER.log(Level.WARNING, \"Authentication succeeded but user not found.\");\n  throw new IllegalStateException(\"User lookup failed after authentication.\");\n}",
        },
        {
          title: "Missing input validation on reset password",
          message: "The resetPassword method accepts unchecked input.",
          line: 143,
          severity: "warning",
          rule: "input.validation",
          suggestion: "Validate username and new password before any service call.",
        },
      ],
      fixes: [
        {
          title: "Replace unsafe login branch",
          line: 84,
          current_code:
            "if (user == null) {\n  LOGGER.log(Level.SEVERE, \"Authentication succeeded but user not found.\");\n  throw new RuntimeException(\"Authentication succeeded but user not found.\");\n}",
          fixed_code:
            "if (user == null) {\n  LOGGER.log(Level.WARNING, \"Authentication succeeded but user not found.\");\n  throw new IllegalStateException(\"User lookup failed after authentication.\");\n}",
          explanation: "Return a safer failure path and avoid exposing internal inconsistency as a generic runtime exception.",
          apply_mode: "replace_snippet",
        },
      ],
    });

    get().ingestMessage({
      type: "test_gap",
      file_path: "C:\\Users\\Asus\\Desktop\\sample-projet\\src\\main\\java\\tn\\esprit\\sampleprojet\\UserController.java",
      missing_tests: true,
      recommendation: "Missing tests for UserController.java — login, register, resetPassword",
    });

    get().ingestMessage({
      type: "git_recommendation",
      status: "recommended",
      should_commit: true,
      message: "Your changes look stable. Commit recommended with test warning.",
      risk: "low",
      blocking_reasons: ["Missing tests for UserController.java"],
    });
  },
}));