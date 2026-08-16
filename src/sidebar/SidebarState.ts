/** Central state types for the unified Code Auditor sidebar. */

export type TabId = "overview" | "hardening" | "issues" | "tests" | "git" | "chat";

// ─── Issues ───────────────────────────────────────────────────────────────────

export type IssueSeverity = "CRITICAL" | "HIGH" | "WARNING" | "INFO";
export type IssueSource   = "watch" | "hardening" | "one-shot";
export type IssueStatus   = "open" | "stale" | "ignored" | "false_positive";
export type IssueType     = "security" | "bug" | "reliability" | "performance" | "maintainability" | "unknown";

export interface IssueSidebarItem {
  /** Stable hash: sha32(filePath+severity+line+title[:60]) */
  id: string;

  severity:   IssueSeverity;
  type:       IssueType;
  source:     IssueSource;
  status:     IssueStatus;

  /** Short title — max 80 chars, prefer issue.title over issue.message */
  title:   string;
  /** Full detail message */
  message: string;

  ruleId?:     string;
  confidence?: number;   // 0–1
  line?:       number;
  column?:     number;

  fixAvailable:     boolean;
  safeFixAvailable: boolean;
  fixCode?:         string;
  currentCode?:     string;
  fixExplanation?:  string;

  /** Epoch ms when this issue was captured */
  scannedAt: number;
}

export interface IssueSidebarFile {
  fileName:    string;
  filePath:    string;
  issueCount:  number;
  maxSeverity: IssueSeverity;
  issues:      IssueSidebarItem[];
  scannedAt:   number;
}

export interface IssuesSidebarData {
  totalCount:    number;
  criticalCount: number;
  highCount:     number;
  warningCount:  number;
  infoCount:     number;
  files:         IssueSidebarFile[];
  scanStatus:    "idle" | "scanning" | "error";
  lastScanAt?:   number;
  backendOnline: boolean;
}

// ─── Hardening ────────────────────────────────────────────────────────────────

export interface HardeningCandidate {
  filePath:      string;
  fileName:      string;
  issueCount:    number;
  criticalCount: number;
  highCount:     number;
  warningCount:  number;
  riskScore:     number;
  language:      string;
  lastScanned:   string | null;
  isStale:       boolean;
}

export interface HardeningSessionSummary {
  filePath:      string;
  fileName:      string;
  status:        string;
  scoreBefore:   number;
  scoreAfter:    number;
  iteration:     number;
  maxIterations: number;
  progress:      string;
  currentIssue?: string;
  patchCount:    number;
  errorMsg:      string;
  language:      string;
  isStale:       boolean;
}

export interface HardeningSidebarData {
  candidates:      HardeningCandidate[];
  sessions:        HardeningSessionSummary[];
  backendOnline:   boolean;
  activeFile:      string | null;
  activeFileLang:  string | null;
  lastScanTime:    string | null;
}

// ─── Tests ───────────────────────────────────────────────────────────────────

export interface TestCaseSummary {
  name:    string;
  status:  "pass" | "fail" | "pending" | "gap";
  error?:  string;
  line?:   number;
}

export interface TestSidebarFile {
  filePath:          string;
  fileName:          string;
  language:          string;
  framework?:        string;
  status:            string;
  testCount:         number;
  passCount:         number;
  failCount:         number;
  coverage?:         number;
  // Rich detail fields
  testFilePath?:     string;
  functions?:        TestCaseSummary[];
  runErrorSummary?:  string;
  gapRecommendation?: string;
  cached?:           boolean;
  validated?:        boolean;
  incremental?:      boolean;
  ragDocsUsed?:      number;
}

export interface TestsSidebarData {
  files: TestSidebarFile[];
}

// ─── Git ──────────────────────────────────────────────────────────────────────

export interface GitCheckSummary {
  id:          string;
  label:       string;
  command:     string;
  state:       string;
  description: string;
  blocking:    boolean;
}

export interface GitStagedFile {
  path:     string;
  fileName: string;
  status:   string;   // M | A | D | R | ?
  risk:     "high" | "medium" | "low" | "test" | "none";
  staged:   boolean;
}

export interface GitSidebarData {
  repo?:          string;
  branch?:        string;
  stagedCount:    number;
  changedLines?:  string;
  verdict:        "READY" | "WARN" | "BLOCKED" | "UNKNOWN";
  readinessScore: number;
  blockers:       string[];
  warnings:       string[];
  checks:         GitCheckSummary[];
  lastScan?:      string;   // ISO date string
  stale?:         boolean;
  backendDown?:   boolean;
  available?:     boolean;  // false = no Git repo in workspace
  stagedFiles?:   GitStagedFile[];
  hookInstalled?: boolean;  // pre-commit hook installed in project .git/hooks
  hookBlock?: {             // set when the hook blocked the last commit attempt
    reason:    string;
    score:     number;
    critical:  number;
    timestamp: string;
  };
}

// ─── Auth Profile ────────────────────────────────────────────────────────────

export interface AuthInfoData {
  isAuthenticated: boolean;
  authState: "unauthenticated" | "signing-in" | "authenticated" | "expired" | "backend-unreachable";
  email?: string;
  name?: string;
  role?: string;
}

// ─── Overview ─────────────────────────────────────────────────────────────────

export interface KbPendingRule {
  pattern:  string;
  language: string;
  severity: string;
  preview:  string;
}

export interface ImpactEntry {
  srcFile:     string;
  srcPath:     string;
  files:       string[];
  risk:        string;
  explanation: string;
}

export interface OverviewSidebarData {
  criticalCount:    number;
  warningCount:     number;
  totalIssues:      number;
  testsStatus:      "ok" | "missing" | "failing" | "unknown";
  gitReadiness:     "ready" | "warning" | "blocked" | "unknown";
  backendConnected: boolean;
  activeFile?:      string;
  activeLang?:      string;
  lastScan?:        string;
  kbPending?:       KbPendingRule[];
  impactedFiles?:   ImpactEntry[];
}
