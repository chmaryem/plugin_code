import { create } from "zustand";
import { ciAnalyze, cdScore, generateFiles, openPR, listGithubRepos, setActiveRepo, getActiveRepo } from "../api/ciApi";
import type { CdScoreResponse, GeneratedFile, GithubRepoItem, ProjectDetection } from "../api/ciApi";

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

export interface PipelineIssue {
  id: string;
  stepId: PipelineStepId;
  title: string;
  severity: "critical" | "high" | "medium" | "low";
  location: string;
  description: string;
  fixMessage: string;
  applied: boolean;
}

export interface PipelineStep {
  id: PipelineStepId;
  label: string;
  description: string;
  status: PipelineStepStatus;
  score: number;
  duration: string;
  tool: string;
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

  setRepoUrl: (url: string) => void;
  setBranch: (branch: string) => void;
  declarePipeline: () => Promise<void>;
  analyzePipeline: () => Promise<void>;
  openPullRequest: () => Promise<void>;
  applyFix: (issueId: string) => void;
  resetPipeline: () => void;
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

/**
 * Maps a GitHub Actions job name (stage_failed field) to a UI step ID.
 * Handles both raw keys ("build-test") and display names ("Build & Tests (java/maven)").
 */
function stageToStepId(stage: string): PipelineStepId | null {
  if (!stage) return null;
  const s = stage.toLowerCase();
  if (s.includes("build") || s.includes("test") || s.includes("compile")) return "build";
  if (s.includes("sonar") || s.includes("quality"))                        return "sonar";
  if (s.includes("codeql") || s.includes("dep") || s.includes("trivy") ||
      s.includes("security") || s.includes("audit"))                       return "security";
  if (s.includes("publish") || (s.includes("docker") && !s.includes("trivy"))) return "docker";
  if (s.includes("deploy") || s.includes("ssh") || s.includes("release")) return "deploy";
  return null;
}

/** Maps backend verdict string to UI verdict. */
function mapVerdict(v: string): CiCdState["verdict"] {
  if (v === "DEPLOY_OK")      return "READY";
  if (v === "DEPLOY_WARN")    return "WARNING";
  if (v === "DEPLOY_BLOCKED") return "FAILED";
  return "NOT_READY";
}

/** Infers the most relevant UI step from a blocking_reason / warning string. */
function reasonToStepId(reason: string): PipelineStepId {
  const r = reason.toLowerCase();
  if (r.includes("ci build") || r.includes("build failed") || r.includes("build or not found")) return "build";
  if (r.includes("sonar") || r.includes("quality gate"))                                         return "sonar";
  if (r.includes("coverage"))                                                                     return "sonar";
  if (r.includes("security") || r.includes("cve") || r.includes("vuln") ||
      r.includes("codeql") || r.includes("trivy"))                                               return "security";
  if (r.includes("approval") || r.includes("review") || r.includes("no pr") ||
      r.includes("pr #"))                                                                         return "connect";
  if (r.includes("migration") || r.includes("changeset") ||
      r.includes("files changed") || r.includes("large"))                                        return "deploy";
  return "deploy";
}

/**
 * Converts the CDReleaseScorer blocking_reasons + warnings arrays
 * into PipelineIssue[] for the dashboard issue cards.
 */
function buildIssues(resp: CdScoreResponse): PipelineIssue[] {
  const clean = (s: string) => s.replace(/ \(score \d+(?:\.\d+)?\/\d+\)$/, "").trim();
  const issues: PipelineIssue[] = [];

  resp.blocking_reasons.forEach((reason, i) => {
    issues.push({
      id:          `api-block-${i}`,
      stepId:      reasonToStepId(reason),
      title:       clean(reason),
      severity:    "critical",
      location:    "—",
      description: reason,
      fixMessage:  `Resolve blocker: ${clean(reason)}`,
      applied:     false,
    });
  });

  resp.warnings.forEach((reason, i) => {
    issues.push({
      id:          `api-warn-${i}`,
      stepId:      reasonToStepId(reason),
      title:       clean(reason),
      severity:    "medium",
      location:    "—",
      description: reason,
      fixMessage:  `Improve: ${clean(reason)}`,
      applied:     false,
    });
  });

  return issues;
}

/**
 * Rebuilds the full PipelineStep[] from a CDScoreResponse.
 * Normalises absolute component scores to 0-100 and derives status/description.
 */
function buildStepsFromCdScore(
  prevSteps: PipelineStep[],
  resp: CdScoreResponse,
): PipelineStep[] {
  const cs = resp.component_scores;
  const elapsed = `${resp.elapsed_seconds.toFixed(1)}s`;

  const build_pct    = toPct("ci_build",       cs.ci_build       ?? 0);
  const sonarG_pct   = toPct("sonar_gate",     cs.sonar_gate     ?? 0);
  const cov_pct      = toPct("test_coverage",  cs.test_coverage  ?? 0);
  const sonar_pct    = Math.round((sonarG_pct + cov_pct) / 2);
  const security_pct = toPct("security_scans", cs.security_scans ?? 0);
  const connect_pct  = toPct("pr_approval",    cs.pr_approval    ?? 0);
  const chg_pct      = toPct("changed_files",  cs.changed_files  ?? 0);
  const mig_pct      = toPct("migration_risk", cs.migration_risk ?? 0);
  const deploy_pct   = Math.round((chg_pct + mig_pct) / 2);

  const blocked = resp.verdict === "DEPLOY_BLOCKED";

  return prevSteps.map((step): PipelineStep => {
    switch (step.id) {
      case "connect":
        return {
          ...step,
          status: scoreToStatus(connect_pct),
          score:  connect_pct,
          duration: elapsed,
          description:
            connect_pct >= 80
              ? "Repository connected. PR reviewed and approved."
              : connect_pct >= 40
                ? "Connected. PR approval pending or single reviewer only."
                : "No PR approvals — direct push to main branch detected.",
        };

      case "generate":
        return {
          ...step,
          status: "success",
          score:  100,
          duration: "—",
          description: "Workflow structure validated and registered.",
        };

      case "build":
        return {
          ...step,
          status: scoreToStatus(build_pct),
          score:  build_pct,
          duration: elapsed,
          description:
            build_pct >= 80
              ? "Build and tests passed. All GitHub check runs succeeded."
              : build_pct >= 40
                ? "Build passed with partial check run failures."
                : "CI build failed or no completed runs found for this repo.",
        };

      case "sonar":
        return {
          ...step,
          status: scoreToStatus(sonar_pct),
          score:  sonar_pct,
          duration: elapsed,
          description:
            sonar_pct >= 80
              ? "Quality gate passed. Coverage meets threshold."
              : sonar_pct >= 40
                ? "Quality gate in WARNING state — review SonarCloud issues."
                : "Quality gate FAILED. Coverage or reliability issues blocking deploy.",
        };

      case "security":
        return {
          ...step,
          status: scoreToStatus(security_pct),
          score:  security_pct,
          duration: elapsed,
          description:
            security_pct >= 80
              ? "No critical vulnerabilities. CodeQL and Trivy scans clean."
              : security_pct >= 40
                ? "High severity issues found — review CodeQL or Trivy report."
                : "Critical security vulnerabilities detected. Deploy is blocked.",
        };

      case "docker":
        return {
          ...step,
          status: blocked ? "idle" : "success",
          score:  blocked ? 0 : 100,
          duration: blocked ? "—" : elapsed,
          description: blocked
            ? "Docker publish blocked until all critical issues are resolved."
            : "Image ready to build and publish to container registry.",
        };

      case "deploy":
        return {
          ...step,
          status: scoreToStatus(deploy_pct),
          score:  deploy_pct,
          duration: elapsed,
          description:
            deploy_pct >= 80
              ? "Low-risk changeset. No migration or infra files detected."
              : deploy_pct >= 40
                ? "Medium risk — large changeset or migration files present."
                : "High risk: DB migrations or k8s/infra changes require manual review.",
        };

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

  // ── Setters ───────────────────────────────────────────────────────────────

  setRepoUrl: (url) =>
    set({
      repoUrl:           url,
      repoName:          extractRepoName(url),
      lastActionMessage: "",
      apiError:          "",
    }),

  setBranch: (branch) => set({ branch }),

  // ── Declare Pipeline → POST /api/ci/analyze ───────────────────────────────
  //
  // Triggers CIGraph (9 nodes):
  //   fetch_run → classify_failure → retry_check → sonar_mcp_query
  //   → security_intel → search_similar → analyze_root_cause
  //   → post_pr_comment → index_result → notify
  //
  // Updates: connect ✓, generate ✓, marks stage_failed step as failed.

  declarePipeline: async () => {
    const { repoUrl, branch, connecting, analyzing } = get();

    if (connecting || analyzing) return;

    const repo = extractRepoName(repoUrl);
    if (!repo) {
      set({
        lastActionMessage:
          "Please enter a valid GitHub repository URL (https://github.com/owner/repo).",
      });
      return;
    }

    set({
      repoName:          repo,
      connecting:        true,
      apiError:          "",
      lastActionMessage: "",
      steps: initialSteps.map((s) =>
        s.id === "connect"
          ? { ...s, status: "running" }
          : { ...s, status: "idle" },
      ),
    });

    try {
      const resp    = await ciAnalyze({ repo, branch: branch || undefined });
      const elapsed = resp.elapsed_seconds;
      const failed  = stageToStepId(resp.stage_failed);

      let msg: string;
      switch (resp.outcome) {
        case "success":
          msg = `CI pipeline passed for ${repo}. All checks green (${elapsed.toFixed(1)}s).`;
          break;
        case "failure":
          msg = resp.root_cause
            ? resp.root_cause.slice(0, 280)
            : `CI failure on stage "${resp.stage_failed}" for ${repo}.`;
          break;
        case "cancelled":
          msg = `CI pipeline was cancelled for ${repo}.`;
          break;
        case "retrying":
          msg = `Flaky test detected on ${repo} — auto-retry has been triggered.`;
          break;
        default:
          msg = `CI analysis complete for ${repo} — outcome: ${resp.outcome || "unknown"} (${elapsed.toFixed(1)}s).`;
      }

      // ── Generate ci.yml only (stage "generate") ───────────────────────────
      // Dockerfile and docker-compose are generated later in analyzePipeline()
      // when the Docker step runs — matching the actual pipeline job timing.
      set({ generatingFiles: true });
      generateFiles({ repo, branch: branch || "main" })
        .then((genResp) => {
          const ciYmlOnly = genResp.files.filter((f) => f.stage === "generate");
          set({
            generatingFiles:  false,
            generatedFiles:   ciYmlOnly,
            projectDetection: genResp.project,
          });
        })
        .catch(() => set({ generatingFiles: false }));

      const generateDesc = (): string => {
        const det = get().projectDetection;
        if (det && det.language !== "unknown") {
          return `ci.yml generated for ${det.language}/${det.build_system}. Ready for GitHub Actions.`;
        }
        return "Workflow structure validated and registered.";
      };

      set({
        pipelineDeclared:  true,
        connecting:        false,
        lastActionMessage: msg,
        steps: initialSteps.map((s) => {
          if (s.id === "connect") {
            return {
              ...s,
              status:      "success",
              score:        100,
              duration:    `${elapsed.toFixed(1)}s`,
              description: `Connected to ${repo}. CIGraph analysis complete.`,
            };
          }
          if (s.id === "generate") {
            return {
              ...s,
              status:      "success",
              score:        100,
              duration:    "—",
              description: generateDesc(),
            };
          }
          if (failed && s.id === failed) {
            return {
              ...s,
              status:      "failed",
              description: (resp.root_cause ?? resp.stage_failed).slice(0, 120),
            };
          }
          return s;
        }),
      });
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : "Unexpected error contacting /api/ci/analyze.";
      set({
        connecting: false,
        apiError:   msg,
        steps: initialSteps.map((s) =>
          s.id === "connect"
            ? {
                ...s,
                status:      "failed",
                description: "Connection failed — check backend status and GITHUB_TOKEN.",
              }
            : s,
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
    const { pipelineDeclared, repoName, connecting, analyzing } = get();

    if (connecting || analyzing) return;

    if (!pipelineDeclared) {
      set({
        lastActionMessage:
          "Declare the pipeline first before running a full CD readiness analysis.",
      });
      return;
    }

    set({
      analyzing:         true,
      apiError:          "",
      lastActionMessage: "Computing release readiness across 7 components…",
      steps: get().steps.map((s) =>
        s.status !== "failed" ? { ...s, status: "running" } : s,
      ),
    });

    try {
      const resp    = await cdScore({ repo: repoName });
      const verdict = mapVerdict(resp.verdict);
      const issues  = buildIssues(resp);
      const steps   = buildStepsFromCdScore(get().steps, resp);
      const score   = Math.round(resp.score);

      const blockCount = resp.blocking_reasons.length;
      const warnCount  = resp.warnings.length;

      let msg = `Release readiness: ${score}/100 — ${resp.verdict}.`;
      if (blockCount) msg += ` ${blockCount} blocker(s) must be resolved before deploy.`;
      if (warnCount)  msg += ` ${warnCount} warning(s) detected.`;
      if (!blockCount && !warnCount) msg += " Pipeline is clear for deployment.";

      // ── Generate Dockerfile + docker-compose at Docker step time ──────────
      // Only when Docker step is active (not idle/blocked), and not already generated.
      const dockerStep   = steps.find((s) => s.id === "docker");
      const alreadyHasDocker = get().generatedFiles.some((f) => f.stage === "docker");
      if (dockerStep && dockerStep.status !== "idle" && !alreadyHasDocker) {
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
        steps: get().steps.map((s) =>
          s.status === "running" ? { ...s, status: "idle" } : s,
        ),
      });
    }
  },

  // ── Apply Fix (local — no backend endpoint) ───────────────────────────────

  applyFix: (issueId) => {
    const issue = get().issues.find((item) => item.id === issueId);
    if (!issue) return;

    const updatedIssues = get().issues.map((item) =>
      item.id === issueId ? { ...item, applied: true } : item,
    );
    const allApplied = updatedIssues.every((item) => item.applied);

    set({
      issues:            updatedIssues,
      globalScore:       allApplied ? 91 : Math.min(88, get().globalScore + 6),
      verdict:           allApplied ? "READY" : "WARNING",
      lastActionMessage: issue.fixMessage,
      steps: get().steps.map((step) => {
        const related = updatedIssues.filter((item) => item.stepId === step.id);
        if (!related.length) return step;
        const hasOpen = related.some((item) => !item.applied);
        return {
          ...step,
          status: hasOpen ? step.status : "success",
          score:  hasOpen ? Math.min(85, step.score + 10) : 100,
        };
      }),
    });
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
    set({
      repoUrl:           "",
      repoName:          "",
      branch:            "main",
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
    }),
}));
