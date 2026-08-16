import { create } from "zustand";
import { ciAnalyze, ciDeclare, ciRunStatus, cdScore, cdAnalyze, mergePr, fetchOpenPRs, generateFiles, openPR, listGithubRepos, setActiveRepo, getActiveRepo, getGithubStatus, startGithubOAuth } from "../api/ciApi";
import type { CdScoreResponse, CdAnalyzeResponse, MergePrResponse, GeneratedFile, GithubRepoItem, OpenPrItem, ProjectDetection, CiJobStatus as RawCiJobStatus } from "../api/ciApi";
import { useSettingsStore } from "./settingsStore";

export type { OpenPrItem };

// ── Types ──────────────────────────────────────────────────────────────────────

export type PipelineStepStatus =
  | "idle"
  | "running"
  | "success"
  | "warning"
  | "failed";

export type PipelineStepId =
  | "connect"
  | "generate"
  | "build"
  | "sonar"
  | "security"
  | "docker"
  | "deploy";

export type IssueCategory =
  | "build"      // compile/test failures — GitHub Actions logs
  | "quality"    // SonarCloud quality gate
  | "test"       // test coverage — SonarCloud metrics
  | "security"   // CodeQL / Trivy
  | "docker"     // Docker build/publish
  | "approval"   // PR review status
  | "deploy";    // migration risk, changeset, CD gates

export interface IssueAnalysis {
  root_cause:    string;
  suggested_fix: string;
  source:        "redis_cache" | "llm_analysis" | "none";
  confidence:    number;
  /** Real GitHub Actions job name the analysis was actually run against —
   *  shown to the user so a security issue with several failing jobs
   *  doesn't leave ambiguity about which one was analyzed. */
  analyzedJob?:  string;
}

export interface PipelineIssue {
  id:          string;
  stepId:      PipelineStepId;
  category:    IssueCategory;
  title:       string;
  severity:    "critical" | "high" | "medium" | "low";
  location:    string;       // source label shown in the header chip
  description: string;       // contextual — always distinct from title
  fixMessage:  string;
  evidence:    string[];     // real metric values / counts from scorer details
  source:      string;       // "GitHub Actions" | "SonarCloud" | "CodeQL + Trivy" | "GitHub PR" | "CDGraph"
  logsUrl?:    string;       // direct link to the GitHub Actions job that failed
  prUrl?:      string;       // direct link to the GitHub PR
  /** Real GitHub Actions job id/name this issue is tied to — passed to
   *  /api/ci/analyze so root-cause analysis targets the right job's logs
   *  instead of an auto-detected (possibly wrong) one. */
  jobId?:      string;
  jobName?:    string;
  /** true when backend analysis result has been received */
  applied:     boolean;
  /** true while /api/ci/analyze is in-flight */
  analysing?:  boolean;
  /** result from PipelineFailureAnalyzer */
  analysis?:   IssueAnalysis;
}

export interface StepSubScore {
  label: string;
  score: number;
  max:   number;
  pct:   number;
}

export interface JobStepDetail {
  name:       string;
  status:     string;
  conclusion: string | null;
  number:     number;
}

/**
 * One real GitHub Actions job's breakdown. A single dashboard step (e.g.
 * "Security Scan") can map to several real jobs (CodeQL + Dependency Scan +
 * Trivy) — each is kept here individually so none of them is silently
 * dropped behind another when they're aggregated onto one card.
 */
export interface SubJobDetail {
  /** Numeric GitHub Actions job id — used to target this exact job for a
   *  scoped root-cause analysis instead of guessing from the whole run. */
  jobId?:      string;
  name:        string;
  status:      string;
  conclusion:  string | null;
  jobSteps:    JobStepDetail[];
  failedStep?: string;
  htmlUrl?:    string;
}

export interface StepDetails {
  subScores:   StepSubScore[];
  blockers:    string[];
  warnings:    string[];
  /** Individual steps within the GitHub Actions job (from polling) — only set
   *  when this step maps to a single real job. */
  jobSteps?:   JobStepDetail[];
  /** Name of the first step that failed, if any (single-job steps only) */
  failedStep?: string;
  /** Direct link to the job on GitHub Actions (single-job steps only) */
  htmlUrl?:    string;
  /** Numeric GitHub Actions job id for this step (single-job steps only) */
  jobId?:      string;
  /** Real GitHub Actions job name for this step (single-job steps only) */
  jobName?:    string;
  /** Set instead of jobSteps/failedStep/htmlUrl when this step maps to
   *  multiple real GitHub Actions jobs — one entry per job. */
  subJobs?:    SubJobDetail[];
}

export interface PipelineStep {
  id: PipelineStepId;
  label: string;
  description: string;
  status: PipelineStepStatus;
  score: number;
  duration: string;
  tool: string;
  details?: StepDetails;
}

// Re-export so consumers don't need to import from ciApi directly
export type { GeneratedFile, GithubRepoItem, ProjectDetection };

export interface CiCdState {
  repoUrl: string;
  repoName: string;
  branch: string;
  pipelineDeclared: boolean;
  /** true while POST /api/ci/analyze is in-flight */
  connecting: boolean;
  /** true while POST /api/cd/score is in-flight */
  analyzing: boolean;
  /** true while POST /api/ci/generate-files is in-flight */
  generatingFiles: boolean;
  /** true while POST /api/ci/open-pr is in-flight */
  openingPR: boolean;
  apiError: string;
  lastActionMessage: string;
  globalScore: number;
  verdict: "NOT_READY" | "READY" | "WARNING" | "FAILED";
  steps: PipelineStep[];
  issues: PipelineIssue[];
  /** Files generated: ci.yml at declare time, Dockerfile+compose after docker step */
  generatedFiles: GeneratedFile[];
  projectDetection: ProjectDetection | null;
  prUrl: string;

  /** Repo picker state */
  githubRepos: GithubRepoItem[];
  loadingRepos: boolean;
  /** true when the user has a GitHub OAuth token stored in DB */
  githubConnected: boolean;

  /** PR picker state — developer must select a PR before analyzing */
  openPrs: OpenPrItem[];
  loadingPrs: boolean;
  selectedPr: OpenPrItem | null;

  /** Active GitHub Actions run (set after Declare Pipeline) */
  activeRunId:  string | null;
  activeRunUrl: string;
  /** Last run id seen — survives after the run finishes, so cd/score can
   *  analyze the exact run the dashboard just showed (not a stale push run). */
  lastRunId:    string | null;
  /** true while polling the run status */
  pollingRun:   boolean;

  /** On-demand CDGraph preview (readiness + health + rollback) — see
   *  analyzeDeployment(). Independent of the Deploy Readiness card, which
   *  only calls CDReleaseScorer directly (no health-check, no LLM failure
   *  analysis, no rollback advice). */
  cdAnalyzing:   boolean;
  cdPreview:     CdAnalyzeResponse | null;
  cdPreviewError: string;

  /** Real GitHub merge of the selected PR into main — see mergePullRequest().
   *  Only meaningful once the polled GitHub Actions jobs finish clean. */
  merging:      boolean;
  mergeResult:  MergePrResponse | null;
  mergeError:   string;

  setRepoUrl: (url: string) => void;
  setBranch: (branch: string) => void;
  /** Fetch repos from GitHub API (optionally filtered by q) */
  fetchGithubRepos: (q?: string) => Promise<void>;
  /** Select a repo, persist to PG, and set repoName */
  pickRepo: (repo: string) => Promise<void>;
  /** On mount: restore saved repo and GitHub connection status from DB */
  initActiveRepo: () => Promise<void>;
  /** Poll DB to refresh GitHub connection status */
  checkGithubStatus: () => Promise<void>;
  /** Open GitHub OAuth URL in browser */
  connectGithub: () => Promise<void>;
  declarePipeline: () => Promise<void>;
  analyzePipeline: () => Promise<void>;
  openPullRequest: () => Promise<void>;
  analyzeIssue: (issueId: string) => Promise<void>;
  resetPipeline: () => void;
  /** Load open PRs for the selected repo */
  fetchOpenPrs: () => Promise<void>;
  /** Select a PR to analyze (also updates branch to PR head branch) */
  pickPr: (pr: OpenPrItem | null) => void;
  /** Poll the active GitHub Actions run once and update steps */
  pollRunStatus: () => Promise<void>;
  /** Run the full CDGraph as an on-demand, side-effect-free preview */
  analyzeDeployment: () => Promise<void>;
  /** Real GitHub merge of the selected PR into main (squash) */
  mergePullRequest: () => Promise<void>;
}

// ── Backend component weights (mirrors cd_release_scorer.py WEIGHTS) ──────────
// component_scores values are ABSOLUTE points, not percentages.

const COMP_MAX: Record<string, number> = {
  ci_build:        25,
  sonar_gate:      20,
  security_scans:  20,
  pr_approval:     15,
  test_coverage:   10,
  changed_files:    5,
  migration_risk:   5,
};

// ── Pure mapping helpers ───────────────────────────────────────────────────────

/** SonarCloud project_key lives in Settings (CI/CD section) — read it there
 *  instead of duplicating it. Without it, /cd/score and /cd/analyze can
 *  never resolve real SonarCloud data (falls back to "not configured"). */
async function resolveSonarProjectKey(): Promise<string> {
  let settingsState = useSettingsStore.getState();
  if (!settingsState.settings) {
    await settingsState.loadSettings();
    settingsState = useSettingsStore.getState();
  }
  return settingsState.settings?.cicd?.sonar_project_key ?? "";
}

function extractRepoName(url: string): string {
  const m = url.trim().replace(/\.git$/, "").match(/github\.com\/([^/]+)\/([^/]+)/);
  return m ? `${m[1]}/${m[2]}` : "";
}

/** Converts an absolute component score to a 0-100 percentage. */
function toPct(key: string, value: number): number {
  const max = COMP_MAX[key] ?? 100;
  return Math.min(100, Math.round((value / max) * 100));
}

/** Derives a step status from its normalised score. */
function scoreToStatus(pct: number): PipelineStepStatus {
  if (pct >= 80) return "success";
  if (pct >= 40) return "warning";
  return "failed";
}


/** Maps backend verdict string to UI verdict. */
function mapVerdict(v: string): CiCdState["verdict"] {
  if (v === "DEPLOY_OK")      return "READY";
  if (v === "DEPLOY_WARN")    return "WARNING";
  if (v === "DEPLOY_BLOCKED") return "FAILED";
  return "NOT_READY";
}

// ── Issue classification helpers ───────────────────────────────────────────────

/** Stable hash of a string — content-based issue IDs that survive re-analyses. */
function hashStr(s: string): string {
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  }
  return Math.abs(h).toString(36);
}

/** Classify the problem category from the scorer reason string. */
function classifyCategory(reason: string): IssueCategory {
  const r = reason.toLowerCase();
  if (r.includes("ci build") || r.includes("build failed") || r.includes("build or not found")) return "build";
  // Coverage must be checked before the generic "sonar" match — messages
  // like "Test coverage unknown — SonarCloud analysis did not complete"
  // mention both, and coverage is the more specific signal here.
  if (r.includes("coverage"))                             return "test";
  if (r.includes("sonar") || r.includes("quality gate")) return "quality";
  if (r.includes("security") || r.includes("cve") || r.includes("vuln") ||
      r.includes("codeql") || r.includes("trivy"))        return "security";
  if (r.includes("docker") || r.includes("publish") || r.includes("container")) return "docker";
  if (r.includes("approval") || r.includes("review") || r.includes("no pr") ||
      r.includes("pr #"))                                  return "approval";
  return "deploy";
}

/** Map category → pipeline step card (determines which card highlights). */
function categoryToStepId(cat: IssueCategory): PipelineStepId {
  switch (cat) {
    case "build":    return "build";
    case "quality":  return "sonar";
    case "test":     return "sonar";
    case "security": return "security";
    case "docker":   return "docker";
    case "approval": return "deploy";  // PR approval is a deploy gate, not a connection issue
    case "deploy":   return "deploy";
  }
}

/** Human-readable source label for the issue chip. */
function categoryToSource(cat: IssueCategory): string {
  switch (cat) {
    case "build":    return "GitHub Actions";
    case "quality":  return "SonarCloud";
    case "test":     return "SonarCloud";
    case "security": return "CodeQL + Trivy";
    case "docker":   return "GitHub Actions";
    case "approval": return "GitHub PR";
    case "deploy":   return "CDGraph";
  }
}

/** Severity based on category + whether the issue is a hard blocker. */
function classifySeverity(cat: IssueCategory, isBlocker: boolean): PipelineIssue["severity"] {
  if (isBlocker) {
    if (cat === "security" || cat === "build") return "critical";
    if (cat === "quality"  || cat === "docker") return "high";
    return "medium";
  }
  if (cat === "security") return "high";
  return "medium";
}

type RawDetails = Record<string, unknown>;

/**
 * Build a contextual description from scorer component details.
 * Always returns a sentence distinct from the issue title.
 */
function buildContextualDescription(category: IssueCategory, details: RawDetails): string {
  const sonar = details.sonar        as Record<string, unknown> | undefined;
  const sec   = details.security     as Record<string, unknown> | undefined;
  const pr    = details.pr           as Record<string, unknown> | undefined;
  const ci    = details.ci           as Record<string, unknown> | undefined;
  const cov   = details.coverage     as Record<string, unknown> | undefined;
  const chg   = details.changed_files as Record<string, unknown> | undefined;
  const mig   = details.migrations   as Record<string, unknown> | undefined;

  switch (category) {
    case "build": {
      const failed = (ci?.failed as number | undefined) ?? 0;
      const total  = (ci?.total  as number | undefined) ?? 0;
      const names  = (ci?.build_job_names as string[] | undefined) ?? [];
      if (names.length)
        return `${failed}/${total} build job(s) failed: ${names.slice(0, 2).join(", ")}.`;
      return "CI build failed — check GitHub Actions logs for details.";
    }
    case "quality": {
      const status   = sonar?.status as string | undefined;
      const coverage = sonar?.coverage as string | number | undefined;
      const bugs     = (sonar?.bugs  as number | undefined) ?? 0;
      const vulns    = (sonar?.vulns as number | undefined) ?? 0;
      const cov = (coverage !== undefined && coverage !== "N/A") ? `${coverage}%` : "N/A";
      if (status === "UNKNOWN")
        return (sonar?.note as string | undefined)
          ?? "SonarCloud analysis did not complete (job crashed) — quality gate not verified.";
      if (!status || status === "NONE" || status === "N/A")
        return `SonarCloud project key not configured — gate status unknown (coverage: ${cov}, bugs: ${bugs}).`;
      return `SonarCloud gate ${status} — coverage: ${cov}, bugs: ${bugs}, vulns: ${vulns}.`;
    }
    case "test": {
      const rawCov = (cov?.coverage ?? sonar?.coverage);
      if (sonar?.status === "UNKNOWN")
        return "Test coverage unknown — SonarCloud analysis did not complete (job crashed).";
      if (rawCov === undefined || rawCov === "N/A")
        return "Test coverage could not be retrieved — SonarCloud project key may not be configured.";
      return `SonarCloud reports ${rawCov}% test coverage — threshold not met.`;
    }
    case "security": {
      if (sec?.unknown)
        return (sec?.note as string | undefined)
          ?? "Security scan incomplete — a CodeQL or Trivy job crashed, vulnerabilities not verified.";
      const cqCrit = (sec?.codeql_critical as number | undefined) ?? 0;
      const cqHigh = (sec?.codeql_high     as number | undefined) ?? 0;
      const tvCrit = (sec?.trivy_critical  as number | undefined) ?? 0;
      const tvHigh = (sec?.trivy_high      as number | undefined) ?? 0;
      const parts: string[] = [];
      if (cqCrit || cqHigh) parts.push(`CodeQL: ${cqCrit} critical, ${cqHigh} high`);
      if (tvCrit || tvHigh) parts.push(`Trivy: ${tvCrit} critical, ${tvHigh} high`);
      return parts.length
        ? parts.join(" · ")
        : "Security vulnerabilities detected — review GitHub Advanced Security.";
    }
    case "approval": {
      const approvals = (pr?.approvals         as number | undefined) ?? 0;
      const changes   = (pr?.changes_requested as number | undefined) ?? 0;
      if (changes > 0)
        return `${changes} reviewer(s) requested changes — PR cannot be merged as-is.`;
      return `${approvals} approval(s) found — at least 1 required before deploying.`;
    }
    case "docker":
      return "Docker job failed — check Dockerfile and build context in GitHub Actions.";
    case "deploy": {
      const count = (chg?.count as number | undefined) ?? 0;
      const files = (mig?.files as string[] | undefined) ?? [];
      if (files.length)
        return `Migration files detected: ${files.slice(0, 2).join(", ")} — manual review required.`;
      if (count)
        return `Large changeset (${count} files changed) — review carefully before deploying.`;
      return "Deploy gate not met — review all blocking conditions.";
    }
  }
}

/** Extract concrete evidence items (metric values, counts) from scorer details. */
function buildEvidence(category: IssueCategory, details: RawDetails): string[] {
  const sonar = details.sonar        as Record<string, unknown> | undefined;
  const sec   = details.security     as Record<string, unknown> | undefined;
  const pr    = details.pr           as Record<string, unknown> | undefined;
  const ci    = details.ci           as Record<string, unknown> | undefined;
  const cov   = details.coverage     as Record<string, unknown> | undefined;
  const chg   = details.changed_files as Record<string, unknown> | undefined;

  switch (category) {
    case "build": {
      const ev: string[] = [];
      if (ci?.passed !== undefined) ev.push(`passed: ${ci.passed}`);
      if (ci?.failed !== undefined) ev.push(`failed: ${ci.failed}`);
      if (ci?.total  !== undefined) ev.push(`total: ${ci.total}`);
      return ev;
    }
    case "quality": {
      const ev: string[] = [];
      const status = sonar?.status as string | undefined;
      if (status) ev.push(`gate: ${status}`);
      const coverage = sonar?.coverage;
      if (coverage !== undefined && coverage !== "N/A") ev.push(`coverage: ${coverage}%`);
      const bugs  = sonar?.bugs  as number | undefined;
      const vulns = sonar?.vulns as number | undefined;
      if (bugs  !== undefined) ev.push(`bugs: ${bugs}`);
      if (vulns !== undefined) ev.push(`vulns: ${vulns}`);
      return ev;
    }
    case "test": {
      const rawCov = (cov?.coverage ?? sonar?.coverage);
      return rawCov !== undefined && rawCov !== "N/A" ? [`coverage: ${rawCov}%`] : [];
    }
    case "security": {
      const ev: string[] = [];
      const cqCrit = (sec?.codeql_critical as number | undefined) ?? 0;
      const cqHigh = (sec?.codeql_high     as number | undefined) ?? 0;
      const tvCrit = (sec?.trivy_critical  as number | undefined) ?? 0;
      const tvHigh = (sec?.trivy_high      as number | undefined) ?? 0;
      if (cqCrit || cqHigh) ev.push(`CodeQL ${cqCrit}c/${cqHigh}h`);
      if (tvCrit || tvHigh) ev.push(`Trivy ${tvCrit}c/${tvHigh}h`);
      return ev;
    }
    case "approval": {
      const ev: string[] = [];
      const approvals = pr?.approvals as number | undefined;
      const chgReq    = pr?.changes_requested as number | undefined;
      if (approvals !== undefined) ev.push(`approvals: ${approvals}`);
      if (chgReq) ev.push(`changes requested: ${chgReq}`);
      return ev;
    }
    case "deploy": {
      const count = chg?.count as number | undefined;
      return count !== undefined ? [`files changed: ${count}`] : [];
    }
    case "docker":
      return [];
  }
}

interface BuildIssuesOpts {
  repoName:  string;
  prNumber?: number;
  steps:     PipelineStep[];
}

/** Priority order for auto-selecting which job to analyze when a step maps
 *  to several real GitHub Actions jobs (e.g. "security" = CodeQL + Trivy +
 *  OWASP Dependency Scan) — picks the first FAILED job matching this order,
 *  so the most critical scanner is the one analyzed when several fail. */
const JOB_PRIORITY = ["codeql", "trivy", "container scan", "owasp", "dependency"];

/** Resolves which real GitHub Actions job an issue's "Analyze root cause"
 *  should target, whether the step maps to one job or several. */
function resolveJobTarget(
  stepId: PipelineStepId,
  steps: PipelineStep[],
): { jobId?: string; jobName?: string } {
  const details = steps.find((s) => s.id === stepId)?.details;
  if (!details) return {};

  if (details.subJobs && details.subJobs.length > 0) {
    const failed = details.subJobs.filter((j) => j.conclusion === "failure");
    if (failed.length === 0) {
      const first = details.subJobs[0];
      return { jobId: first.jobId, jobName: first.name };
    }
    for (const keyword of JOB_PRIORITY) {
      const match = failed.find((j) => j.name.toLowerCase().includes(keyword));
      if (match) return { jobId: match.jobId, jobName: match.name };
    }
    return { jobId: failed[0].jobId, jobName: failed[0].name };
  }

  return { jobId: details.jobId, jobName: details.jobName };
}

/**
 * Converts CDReleaseScorer blocking_reasons + warnings into PipelineIssue[].
 *
 * Each issue carries:
 *  - category & severity derived from semantic content (not list position)
 *  - a contextual description built from the scorer's details dict (≠ title)
 *  - evidence list of real metric values
 *  - logsUrl from the already-polled step's GitHub Actions job URL
 *  - prUrl constructed from repo + pr_number
 *
 * IDs are content-hash based → stable across re-analyses.
 */
function buildIssues(resp: CdScoreResponse, opts: BuildIssuesOpts): PipelineIssue[] {
  const clean   = (s: string) => s.replace(/ \(score \d+(?:\.\d+)?\/\d+\)$/, "").trim();
  const details = (resp.details ?? {}) as RawDetails;
  const prUrl   = opts.prNumber
    ? `https://github.com/${opts.repoName}/pull/${opts.prNumber}`
    : undefined;

  const make = (reason: string, isBlocker: boolean): PipelineIssue => {
    const category    = classifyCategory(reason);
    const stepId      = categoryToStepId(category);
    const severity    = classifySeverity(category, isBlocker);
    const source      = categoryToSource(category);
    const title       = clean(reason);
    const description = buildContextualDescription(category, details);
    const evidence    = buildEvidence(category, details);
    const logsUrl     = opts.steps.find((s) => s.id === stepId)?.details?.htmlUrl;
    const { jobId, jobName } = resolveJobTarget(stepId, opts.steps);

    return {
      id:          isBlocker ? `block-${hashStr(reason)}` : `warn-${hashStr(reason)}`,
      stepId,
      category,
      title,
      severity,
      location:    source,
      description,
      fixMessage:  isBlocker ? `Resolve blocker: ${title}` : `Improve: ${title}`,
      evidence,
      source,
      logsUrl,
      prUrl,
      jobId,
      jobName,
      applied:     false,
    };
  };

  const issues: PipelineIssue[] = [];
  resp.blocking_reasons.forEach((reason) => issues.push(make(reason, true)));
  resp.warnings.forEach((reason)         => issues.push(make(reason, false)));
  return issues;
}

/**
 * Applies the CDReleaseScorer result to the pipeline steps.
 *
 * "Polling = vérité" : the real GitHub Actions job statuses (build, sonar,
 * security, docker) are owned EXCLUSIVELY by pollRunStatus() and must NEVER be
 * overwritten by cd/score — otherwise the dashboard contradicts GitHub Actions.
 *
 * cd/score only governs the deployment-readiness dimension, so it updates:
 *   - connect  (PR approval — a deploy gate, not a CI job)
 *   - deploy   (Deploy Readiness — the CD verdict + changeset/migration risk)
 * Every other step is returned untouched (keeps its polled status).
 */
function buildStepsFromCdScore(
  prevSteps: PipelineStep[],
  resp: CdScoreResponse,
): PipelineStep[] {
  const cs = resp.component_scores;
  const elapsed = `${resp.elapsed_seconds.toFixed(1)}s`;

  const connect_pct  = toPct("pr_approval",    cs.pr_approval    ?? 0);
  const chg_pct      = toPct("changed_files",  cs.changed_files  ?? 0);
  const mig_pct      = toPct("migration_risk", cs.migration_risk ?? 0);

  const byStep = (id: PipelineStepId, arr: string[]) =>
    arr.filter((r) => categoryToStepId(classifyCategory(r)) === id);

  // "GitHub Connection" reflects connectivity, NOT PR approval. The connection
  // already succeeded at declare time (score 100), so cd/score must not flip it
  // to FAILED. PR-approval is a deployment gate → surfaced on Deploy Readiness.
  // Deploy Readiness aggregates the actual deploy gates: PR approval + changeset
  // risk + migration risk. This is the only card cd/score writes to.
  const deployScore = Math.round((connect_pct + chg_pct + mig_pct) / 3);

  return prevSteps.map((step): PipelineStep => {
    switch (step.id) {
      case "deploy":
        return {
          ...step,
          status: scoreToStatus(deployScore),
          score:  deployScore,
          duration: elapsed,
          description:
            deployScore >= 80
              ? "Ready to deploy. PR approved, low-risk changeset."
              : deployScore >= 40
                ? "Deploy with caution — review PR approval or changeset risk."
                : "Deploy blocked — missing PR approval or high-risk changes.",
          details: {
            subScores: [
              { label: "PR Approval",    score: cs.pr_approval    ?? 0, max: 15, pct: connect_pct },
              { label: "Changed Files",  score: cs.changed_files  ?? 0, max: 5,  pct: chg_pct },
              { label: "Migration Risk", score: cs.migration_risk ?? 0, max: 5,  pct: mig_pct },
            ],
            // Deploy-related blockers/warnings (PR approval + changeset risk)
            blockers: [...byStep("connect", resp.blocking_reasons), ...byStep("deploy", resp.blocking_reasons)],
            warnings: [...byStep("connect", resp.warnings),         ...byStep("deploy", resp.warnings)],
          },
        };

      // connect → stays as set by declare (connection succeeded, score 100).
      // build / sonar / security / docker / generate → keep the polled status.
      // GitHub Actions is the single source of truth for these.
      default:
        return step;
    }
  });
}

// ── Initial step definitions ──────────────────────────────────────────────────

const initialSteps: PipelineStep[] = [
  {
    id: "connect",  label: "GitHub Connection",
    description: "Validate repository URL and access.",
    status: "idle", score: 0, duration: "—", tool: "GitHub API",
  },
  {
    id: "generate", label: "Pipeline Declaration",
    description: "Generate GitHub Actions workflow.",
    status: "idle", score: 0, duration: "—", tool: "Workflow Generator",
  },
  {
    id: "build",    label: "Build & Tests",
    description: "Compile project and run tests.",
    status: "idle", score: 0, duration: "—", tool: "GitHub Actions",
  },
  {
    id: "sonar",    label: "SonarCloud Quality",
    description: "Quality gate, bugs, coverage and smells.",
    status: "idle", score: 0, duration: "—", tool: "SonarCloud",
  },
  {
    id: "security", label: "Security Scan",
    description: "CodeQL, dependency scan and Trivy CVEs.",
    status: "idle", score: 0, duration: "—", tool: "CodeQL + Trivy",
  },
  {
    id: "docker",   label: "Docker Publish",
    description: "Build image and publish artifact.",
    status: "idle", score: 0, duration: "—", tool: "Docker Hub",
  },
  {
    id: "deploy",   label: "Deploy Readiness",
    description: "Compute CD score and deployment decision.",
    status: "idle", score: 0, duration: "—", tool: "CDGraph",
  },
];

// ── Zustand store ─────────────────────────────────────────────────────────────

export const useCicdStore = create<CiCdState>((set, get) => ({
  repoUrl:          "",
  repoName:         "",
  branch:           "main",
  pipelineDeclared: false,
  connecting:       false,
  analyzing:        false,
  generatingFiles:  false,
  openingPR:        false,
  apiError:         "",
  lastActionMessage: "",
  globalScore:      0,
  verdict:          "NOT_READY",
  steps:            initialSteps,
  issues:           [],
  generatedFiles:   [],
  projectDetection: null,
  prUrl:            "",
  githubRepos:      [],
  loadingRepos:     false,
  githubConnected:  false,
  openPrs:          [],
  loadingPrs:       false,
  selectedPr:       null,
  activeRunId:      null,
  activeRunUrl:     "",
  lastRunId:        null,
  pollingRun:       false,

  cdAnalyzing:      false,
  cdPreview:        null,
  cdPreviewError:   "",

  merging:          false,
  mergeResult:      null,
  mergeError:       "",

  // ── Setters ───────────────────────────────────────────────────────────────

  setRepoUrl: (url) =>
    set({
      repoUrl:           url,
      repoName:          extractRepoName(url),
      lastActionMessage: "",
      apiError:          "",
    }),

  setBranch: (branch) => set({ branch }),

  // ── Repo picker ───────────────────────────────────────────────────────────

  fetchGithubRepos: async (q = "") => {
    set({ loadingRepos: true });
    try {
      const repos = await listGithubRepos(q);
      set({ githubRepos: repos, loadingRepos: false });
    } catch {
      set({ loadingRepos: false });
    }
  },

  pickRepo: async (repo) => {
    await setActiveRepo(repo);
    set({ repoName: repo, repoUrl: repo, lastActionMessage: "", apiError: "" });
  },

  initActiveRepo: async () => {
    try {
      const [statusResult, repoResult] = await Promise.all([
        getGithubStatus(),
        getActiveRepo(),
      ]);
      const update: Partial<CiCdState> = { githubConnected: statusResult.connected };
      if (repoResult.repo) {
        update.repoName = repoResult.repo;
        update.repoUrl  = repoResult.repo;
      }
      set(update);
    } catch {
      // no-op: backend not available or not authenticated yet
    }
  },

  checkGithubStatus: async () => {
    try {
      const { connected } = await getGithubStatus();
      set({ githubConnected: connected });
    } catch {
      // no-op
    }
  },

  connectGithub: async () => {
    try {
      const { url } = await startGithubOAuth();
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (err) {
      set({ apiError: err instanceof Error ? err.message : "Failed to start GitHub OAuth." });
    }
  },

  // ── Declare Pipeline → POST /api/ci/analyze ───────────────────────────────
  //
  // Triggers CIGraph (9 nodes):
  //   fetch_run → classify_failure → retry_check → sonar_mcp_query
  //   → security_intel → search_similar → analyze_root_cause
  //   → post_pr_comment → index_result → notify
  //
  // Updates: connect ✓, generate ✓, marks stage_failed step as failed.

  declarePipeline: async () => {
    const { repoName, branch, connecting, analyzing, selectedPr } = get();

    if (connecting || analyzing) return;

    const repo = repoName;
    if (!repo) {
      set({ lastActionMessage: "Please select a GitHub repository before declaring the pipeline." });
      return;
    }
    if (!selectedPr) {
      set({ lastActionMessage: "Select a pull request first." });
      return;
    }

    set({
      connecting:        true,
      apiError:          "",
      lastActionMessage: "Pushing CI/CD files and triggering pipeline…",
      activeRunId:       null,
      activeRunUrl:      "",
      // A new run invalidates any merge result/preview tied to the previous one.
      mergeResult:       null,
      mergeError:        "",
      steps: initialSteps.map((s) =>
        s.id === "connect" || s.id === "generate"
          ? { ...s, status: "running" }
          : { ...s, status: "idle" },
      ),
    });

    try {
      const resp = await ciDeclare({
        repo,
        pr_number: selectedPr.number,
        branch:    selectedPr.branch || branch,
        sha:       selectedPr.sha,
      });

      const elapsed   = resp.elapsed_seconds;
      const pushed    = resp.files_pushed;
      const replaced  = resp.replaced;
      const runId     = resp.run_id ?? null;
      const runUrl    = resp.run_url ?? "";

      const connectDesc = resp.coherence_ok
        ? `Connected to ${repo}. CI/CD files ${pushed.length ? "pushed" : "already up to date"}.`
        : `Connected. Replaced ${replaced.join(", ")} (coherence issues detected).`;

      const generateDesc = pushed.length
        ? `${pushed.join(", ")} pushed to branch ${selectedPr.branch}.`
        : "All CI/CD files already up to date on branch.";

      set({
        pipelineDeclared:  true,
        connecting:        false,
        activeRunId:       runId,
        activeRunUrl:      runUrl,
        lastRunId:         runId ?? get().lastRunId,
        lastActionMessage: runId
          ? `Pipeline triggered (run #${runId}). Monitoring in real time…`
          : `Files ready. ${generateDesc}`,
        steps: initialSteps.map((s) => {
          if (s.id === "connect") return { ...s, status: "success", score: 100, duration: `${elapsed.toFixed(1)}s`, description: connectDesc };
          // generate = SUCCESS when files are already up to date, regardless of runId
          if (s.id === "generate") return {
            ...s,
            status: pushed.length > 0 ? (runId ? "running" : "success") : "success",
            score:  pushed.length > 0 ? (runId ? 0 : 100) : 100,
            description: generateDesc,
          };
          if (runId) return { ...s, status: "running" };
          return s;
        }),
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Unexpected error contacting /api/ci/declare.";
      set({
        connecting: false,
        apiError:   msg,
        steps: initialSteps.map((s) =>
          s.id === "connect" ? { ...s, status: "failed", description: "Declaration failed — check GitHub connection." } : s,
        ),
      });
    }
  },

  // ── Analyze Pipeline → POST /api/cd/score ────────────────────────────────
  //
  // Runs CDReleaseScorer — aggregates 7 components:
  //   ci_build(25) + sonar_gate(20) + security_scans(20) + pr_approval(15)
  //   + test_coverage(10) + changed_files(5) + migration_risk(5) = 100 pts
  //
  // Verdict thresholds: DEPLOY_OK(≥85) | DEPLOY_WARN(≥60) | DEPLOY_BLOCKED(<60)
  //
  // Updates: all 7 step scores, global score, verdict, issues list.

  analyzePipeline: async () => {
    const { pipelineDeclared, repoName, connecting, analyzing, activeRunId } = get();

    if (connecting || analyzing) return;

    if (!pipelineDeclared) {
      set({
        lastActionMessage:
          "Declare the pipeline first before running a full CD readiness analysis.",
      });
      return;
    }

    // Analysis only runs AFTER the pipeline has finished on GitHub Actions.
    // While activeRunId is set, the run is still polling → block analysis so
    // the CD score reflects the real, completed job outcomes.
    if (activeRunId) {
      set({
        lastActionMessage:
          "Pipeline still running on GitHub Actions — wait for it to complete before analyzing.",
      });
      return;
    }

    set({
      analyzing:         true,
      apiError:          "",
      lastActionMessage: "Computing release readiness (deploy gate + CD verdict)…",
      // Only Deploy Readiness spins — every other card (connect + the real CI
      // jobs) keeps its existing status untouched.
      steps: get().steps.map((s) =>
        s.id === "deploy" && s.status !== "failed"
          ? { ...s, status: "running" }
          : s,
      ),
    });

    try {
      const { selectedPr, lastRunId } = get();
      const projectKey = await resolveSonarProjectKey();

      const resp    = await cdScore({
        repo:        repoName,
        run_id:      lastRunId ?? "",
        pr_number:   selectedPr?.number,
        sha:         selectedPr?.sha,
        branch:      selectedPr?.branch,
        project_key: projectKey,
      });
      const verdict = mapVerdict(resp.verdict);
      const issues  = buildIssues(resp, {
        repoName,
        prNumber: selectedPr?.number,
        steps:    get().steps,
      });
      const steps   = buildStepsFromCdScore(get().steps, resp);
      const score   = Math.round(resp.score);

      const blockCount = resp.blocking_reasons.length;
      const warnCount  = resp.warnings.length;

      let msg = `Release readiness: ${score}/100 — ${resp.verdict}.`;
      if (blockCount) msg += ` ${blockCount} blocker(s) must be resolved before deploy.`;
      if (warnCount)  msg += ` ${warnCount} warning(s) detected.`;
      if (!blockCount && !warnCount) msg += " Pipeline is clear for deployment.";

      // ── Generate Dockerfile + docker-compose for the file preview ─────────
      // Fetch once after analysis, independent of the (polled) docker job state.
      const alreadyHasDocker = get().generatedFiles.some((f) => f.stage === "docker");
      if (!alreadyHasDocker) {
        generateFiles({ repo: repoName, branch: get().branch || "main" })
          .then((genResp) => {
            const dockerFiles = genResp.files.filter((f) => f.stage === "docker");
            set((s) => ({ generatedFiles: [...s.generatedFiles, ...dockerFiles] }));
          })
          .catch(() => { /* non-blocking */ });
      }

      set({
        analyzing:         false,
        globalScore:       score,
        verdict,
        issues,
        steps,
        lastActionMessage: msg,
      });
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : "Unexpected error contacting /api/cd/score.";
      set({
        analyzing: false,
        apiError:  msg,
        // Only revert Deploy Readiness if we put it into "running" — leave the
        // connect card and the real CI job statuses (from polling) untouched.
        steps: get().steps.map((s) =>
          s.id === "deploy" && s.status === "running"
            ? { ...s, status: "idle" }
            : s,
        ),
      });
    }
  },

  // ── Analyze Issue → POST /api/ci/analyze (PipelineFailureAnalyzer) ─────────
  //
  // Uniquement pour les issues CI (build, sonar, security) qui ont des logs
  // GitHub Actions réels. Les issues CD (deploy, connect) n'appellent pas
  // ce endpoint — elles affichent un message statique côté composant.
  //
  // globalScore et verdict ne sont JAMAIS modifiés ici.
  // Ils ne changent qu'après un appel réel à analyzePipeline() (cd/score).

  analyzeIssue: async (issueId: string) => {
    const { issues, repoName, selectedPr, lastRunId } = get();
    const issue = issues.find((item) => item.id === issueId);
    if (!issue || issue.analysing) return;

    set({
      issues: issues.map((item) =>
        item.id === issueId ? { ...item, analysing: true } : item,
      ),
    });

    try {
      const result = await ciAnalyze({
        repo:         repoName,
        run_id:       lastRunId ?? "",
        pr_number:    selectedPr?.number,
        branch:       selectedPr?.branch ?? "",
        // Target the exact job this issue is about (when known) instead of
        // letting the backend guess the failed stage from the whole run.
        job_id:       issue.jobId,
        stage_failed: issue.jobName,
      });

      set({
        issues: get().issues.map((item) =>
          item.id === issueId
            ? {
                ...item,
                analysing: false,
                applied:   true,
                analysis: {
                  root_cause:    result.root_cause    || "Aucune cause racine identifiée.",
                  suggested_fix: result.suggested_fix || "Consulter les logs GitHub Actions.",
                  source:        (result.analysis_source as IssueAnalysis["source"]) || "none",
                  confidence:    result.confidence ?? 0,
                  analyzedJob:   result.stage_failed || issue.jobName || undefined,
                },
              }
            : item,
        ),
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Analyse échouée.";
      set({
        issues: get().issues.map((item) =>
          item.id === issueId ? { ...item, analysing: false } : item,
        ),
        lastActionMessage: `Erreur analyse issue : ${msg}`,
      });
    }
  },

  // ── Open Pull Request → POST /api/ci/open-pr ─────────────────────────────
  //
  // Takes all generatedFiles from state and creates a GitHub PR on a
  // feature/ci-cd-setup-{timestamp} branch against the configured base branch.

  openPullRequest: async () => {
    const { repoName, generatedFiles, openingPR, connecting, analyzing } = get();
    if (openingPR || connecting || analyzing) return;
    if (!generatedFiles.length) {
      set({ lastActionMessage: "Generate files first by declaring the pipeline." });
      return;
    }

    set({ openingPR: true, apiError: "", lastActionMessage: "Opening PR on GitHub…" });

    try {
      const resp = await openPR({
        repo:  repoName,
        files: generatedFiles.map((f) => ({
          path:    f.path,
          content: f.content,
          name:    f.name,
          stage:   f.stage,
        })),
      });

      set({
        openingPR:         false,
        prUrl:             resp.pr_url,
        lastActionMessage: `PR opened — ${resp.files_pushed} file(s) pushed to branch "${resp.branch}".`,
      });
    } catch (err: unknown) {
      set({
        openingPR: false,
        apiError:  err instanceof Error ? err.message : "Failed to open PR on GitHub.",
      });
    }
  },

  // ── Reset ─────────────────────────────────────────────────────────────────

  resetPipeline: () =>
    set((s) => ({
      // Keep the selected repo and the fetched repo list — the user stays
      // connected to the same repository when resetting the pipeline state.
      repoUrl:           s.repoUrl,
      repoName:          s.repoName,
      githubRepos:       s.githubRepos,
      loadingRepos:      false,
      branch:            "main",
      openPrs:           s.openPrs,
      loadingPrs:        false,
      selectedPr:        null,
      pipelineDeclared:  false,
      connecting:        false,
      analyzing:         false,
      generatingFiles:   false,
      openingPR:         false,
      apiError:          "",
      lastActionMessage: "",
      globalScore:       0,
      verdict:           "NOT_READY",
      steps:             initialSteps,
      issues:            [],
      generatedFiles:    [],
      projectDetection:  null,
      prUrl:             "",
      activeRunId:       null,
      activeRunUrl:      "",
      lastRunId:         null,
      pollingRun:        false,
      cdAnalyzing:       false,
      cdPreview:         null,
      cdPreviewError:    "",
      merging:           false,
      mergeResult:       null,
      mergeError:        "",
    })),

  // ── PR Picker ─────────────────────────────────────────────────────────────

  fetchOpenPrs: async () => {
    const { repoName } = get();
    if (!repoName) return;
    set({ loadingPrs: true });
    try {
      const prs = await fetchOpenPRs(repoName);
      set({ openPrs: prs, loadingPrs: false });
    } catch {
      set({ loadingPrs: false });
    }
  },

  pickPr: (pr) =>
    set({
      selectedPr: pr,
      branch:     pr?.branch ?? get().branch,
    }),

  // ── Poll GitHub Actions run status ────────────────────────────────────────

  pollRunStatus: async () => {
    const { repoName, activeRunId, pollingRun } = get();
    if (!activeRunId || pollingRun) return;

    set({ pollingRun: true });
    try {
      const status = await ciRunStatus(repoName, activeRunId);

      // Group ALL jobs by step — a step_id can map to several real GitHub
      // Actions jobs (e.g. "security" covers CodeQL + Dependency Scan +
      // Trivy). Every job is kept; none are dropped in favor of another.
      const jobsByStep: Record<string, RawCiJobStatus[]> = {};
      for (const job of status.jobs) {
        if (!jobsByStep[job.step_id]) jobsByStep[job.step_id] = [];
        jobsByStep[job.step_id].push(job);
      }

      /** Aggregates a group of jobs mapped to the same step — worst case
       *  wins: any running/failure trumps a partial success, so a card never
       *  looks "clean" while one of its underlying jobs is actually failing. */
      const aggregateStatus = (jobs: RawCiJobStatus[]): PipelineStepStatus => {
        if (jobs.some((j) => j.status === "in_progress")) return "running";
        if (jobs.some((j) => j.conclusion === "failure"))  return "failed";
        if (jobs.every((j) => j.conclusion === "success")) return "success";
        // queued, skipped, cancelled, null → idle (visually neutral)
        return "idle";
      };

      const stepDescription = (step: PipelineStep, jobs: RawCiJobStatus[]): string => {
        if (jobs.length === 1) {
          const job = jobs[0];
          if (job.conclusion === "success")  return `${step.label} passed.`;
          if (job.conclusion === "failure") {
            return job.failed_step
              ? `${step.label} failed at step: "${job.failed_step}".`
              : `${step.label} failed — check GitHub Actions logs.`;
          }
          if (job.conclusion === "skipped")  return `${step.label} skipped — conditional job not triggered on this run.`;
          if (job.status    === "in_progress") return `${step.label} running…`;
          if (job.status    === "queued")    return `${step.label} queued — waiting for previous jobs.`;
          return step.description;
        }
        // Multiple underlying jobs — name the ones that actually failed
        // instead of collapsing them into a single pass/fail verdict.
        const failed  = jobs.filter((j) => j.conclusion === "failure");
        const running = jobs.filter((j) => j.status === "in_progress");
        if (failed.length)  return `${failed.length}/${jobs.length} job(s) failed: ${failed.map((j) => j.name).join(", ")}.`;
        if (running.length) return `${step.label} running (${jobs.length} jobs)…`;
        if (jobs.every((j) => j.conclusion === "success")) return `${step.label} passed (${jobs.length} jobs).`;
        return step.description;
      };

      const runFinished = status.status === "completed";

      set((state) => ({
        pollingRun:  false,
        activeRunId: runFinished ? null : activeRunId,
        steps: state.steps.map((step) => {
          if (step.id === "connect" || step.id === "generate") return step;

          const jobs = jobsByStep[step.id];

          // No job found for this step after the run has completed → not configured.
          if (!jobs || jobs.length === 0) {
            if (runFinished && step.id === "docker") {
              return {
                ...step,
                description: "Docker Publish not configured — no publish job found in this workflow.",
              };
            }
            return step;
          }

          const newStatus = aggregateStatus(jobs);
          const newScore  =
            newStatus === "success" ? 100 :
            newStatus === "failed"  ? 0   :
            step.score;
          const maxDuration = Math.max(0, ...jobs.map((j) => j.duration_s || 0));

          return {
            ...step,
            status:      newStatus,
            score:       newScore,
            duration:    maxDuration > 0 ? `${maxDuration.toFixed(1)}s` : step.duration,
            description: stepDescription(step, jobs),
            details: jobs.length === 1
              ? {
                  subScores:   step.details?.subScores  ?? [],
                  blockers:    step.details?.blockers   ?? [],
                  warnings:    step.details?.warnings   ?? [],
                  jobSteps:    jobs[0].steps,
                  failedStep:  jobs[0].failed_step || undefined,
                  htmlUrl:     jobs[0].html_url    || undefined,
                  jobId:       jobs[0].id           || undefined,
                  jobName:     jobs[0].name         || undefined,
                }
              : {
                  subScores:   step.details?.subScores  ?? [],
                  blockers:    step.details?.blockers   ?? [],
                  warnings:    step.details?.warnings   ?? [],
                  subJobs:     jobs.map((j) => ({
                    jobId:       j.id || undefined,
                    name:        j.name,
                    status:      j.status,
                    conclusion:  j.conclusion,
                    jobSteps:    j.steps,
                    failedStep:  j.failed_step || undefined,
                    htmlUrl:     j.html_url    || undefined,
                  })),
                },
          };
        }),
        lastActionMessage: runFinished
          ? status.conclusion === "success"
            ? "Pipeline completed successfully. Click Analyze for the full CD readiness score."
            : `Pipeline ${status.conclusion ?? "completed"}. Check failed steps above.`
          : get().lastActionMessage,
        pipelineDeclared: runFinished ? true : state.pipelineDeclared,
      }));
    } catch {
      set({ pollingRun: false });
    }
  },

  // ── Deployment Intelligence preview → POST /api/cd/analyze ───────────────
  //
  // Runs the full CDGraph (9 nodes: fetch_deployment → pre_deploy_risk_score
  // → check_environment → monitor_health → [analyze_failure → suggest_
  // rollback] → post_deploy_report → index_result → notify), on demand and
  // side-effect free (dry_run — no Redis persistence, no PR comment).
  //
  // Exists because workflow_dispatch (how this dashboard always triggers
  // pipelines) never satisfies the generated publish/deploy jobs'
  // `event_name == 'push'` condition, so the graph's real automatic trigger
  // (CIPoller reacting to a completed publish/deploy job) is otherwise
  // never reachable from here.

  analyzeDeployment: async () => {
    const { repoName, selectedPr, lastRunId, cdAnalyzing } = get();
    if (cdAnalyzing) return;

    if (!repoName) {
      set({ cdPreviewError: "Select a GitHub repository first." });
      return;
    }

    set({ cdAnalyzing: true, cdPreviewError: "" });

    try {
      const projectKey = await resolveSonarProjectKey();
      const resp = await cdAnalyze({
        repo:        repoName,
        run_id:      lastRunId ?? "",
        pr_number:   selectedPr?.number,
        sha:         selectedPr?.sha,
        branch:      selectedPr?.branch,
        project_key: projectKey,
      });
      set({ cdAnalyzing: false, cdPreview: resp });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Unexpected error contacting /api/cd/analyze.";
      set({ cdAnalyzing: false, cdPreviewError: msg });
    }
  },

  // ── Merge PR → POST /api/ci/merge-pr ──────────────────────────────────────
  //
  // Real GitHub merge (squash) of the selected PR into main. This is the only
  // way to satisfy the generated publish/deploy jobs' `event_name == 'push'`
  // condition — the dashboard's workflow_dispatch trigger never does. The UI
  // only surfaces this once the polled GitHub Actions jobs finish clean.

  mergePullRequest: async () => {
    const { repoName, selectedPr, merging } = get();
    if (merging) return;
    if (!selectedPr) {
      set({ mergeError: "Select a pull request first." });
      return;
    }

    set({ merging: true, mergeError: "" });

    try {
      const resp = await mergePr({ repo: repoName, pr_number: selectedPr.number });
      set({ merging: false, mergeResult: resp });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Unexpected error contacting /api/ci/merge-pr.";
      set({ merging: false, mergeError: msg });
    }
  },
}));
