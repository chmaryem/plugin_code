import type React from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Download,
  ExternalLink,
  FileCode,
  GitBranch,
  GitPullRequest,
  Loader2,
  PlayCircle,
  Rocket,
  ShieldAlert,
  Sparkles,
  Workflow,
  XCircle,
} from "lucide-react";
import { useState } from "react";
import {
  useCicdStore,
  type GeneratedFile,
  type PipelineIssue,
  type PipelineStep,
  type PipelineStepStatus,
  type ProjectDetection,
} from "../../store/cicdStore";

function cn(...classes: Array<string | false | null | undefined>) {
  return classes.filter(Boolean).join(" ");
}

function Card({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        "rounded-3xl border border-caBorder bg-caSurface p-5 shadow-xl shadow-black/10",
        className,
      )}
    >
      {children}
    </section>
  );
}

function statusColor(status: PipelineStepStatus) {
  switch (status) {
    case "success":
      return {
        text: "text-caSuccess",
        border: "border-caSuccess/30",
        bg: "bg-caSuccess/10",
        bar: "bg-caSuccess",
      };

    case "warning":
      return {
        text: "text-caWarning",
        border: "border-caWarning/30",
        bg: "bg-caWarning/10",
        bar: "bg-caWarning",
      };

    case "failed":
      return {
        text: "text-caDanger",
        border: "border-caDanger/30",
        bg: "bg-caDanger/10",
        bar: "bg-caDanger",
      };

    case "running":
      return {
        text: "text-caInfo",
        border: "border-caInfo/30",
        bg: "bg-caInfo/10",
        bar: "bg-caInfo",
      };

    default:
      return {
        text: "text-slate-500",
        border: "border-caBorder",
        bg: "bg-caBg",
        bar: "bg-slate-700",
      };
  }
}

function severityClass(severity: PipelineIssue["severity"]) {
  switch (severity) {
    case "critical":
      return "border-rose-500/30 bg-rose-500/10 text-rose-200";

    case "high":
      return "border-orange-400/30 bg-orange-400/10 text-orange-200";

    case "medium":
      return "border-yellow-400/30 bg-yellow-400/10 text-yellow-200";

    default:
      return "border-emerald-400/30 bg-emerald-400/10 text-emerald-200";
  }
}

function SectionHeader({
  label,
  title,
  description,
}: {
  label: string;
  title: string;
  description?: string;
}) {
  return (
    <div className="mb-5">
      <p className="text-xs font-semibold uppercase tracking-[0.2em] text-caPrimary">
        {label}
      </p>

      <h2 className="mt-1 text-xl font-black text-white">{title}</h2>

      {description ? (
        <p className="mt-2 text-sm leading-6 text-slate-400">{description}</p>
      ) : null}
    </div>
  );
}

function MiniStat({
  label,
  value,
  tone,
}: {
  label: string;
  value: number | string;
  tone: "success" | "warning" | "danger" | "info";
}) {
  const color =
    tone === "success"
      ? "text-caSuccess"
      : tone === "warning"
        ? "text-caWarning"
        : tone === "danger"
          ? "text-caDanger"
          : "text-caInfo";

  return (
    <div className="rounded-2xl border border-caBorder bg-caSurface p-4">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={cn("mt-1 text-2xl font-black", color)}>{value}</div>
    </div>
  );
}

function PipelineStepChart({
  steps,
  generatedFiles,
}: {
  steps: PipelineStep[];
  generatedFiles: GeneratedFile[];
}) {
  const averageScore = steps.length
    ? Math.round(
        steps.reduce((sum, step) => sum + step.score, 0) / steps.length,
      )
    : 0;

  return (
    <div className="space-y-4">
      <div className="grid gap-3 xl:grid-cols-7">
        {steps.map((step, index) => {
          const tone = statusColor(step.status);

          return (
            <div key={step.id} className="relative">
              {index < steps.length - 1 ? (
                <div className="absolute left-1/2 top-6 hidden h-0.5 w-full bg-caBorder xl:block" />
              ) : null}

              <div
                className={cn(
                  "relative min-h-[235px] rounded-2xl border p-4",
                  tone.border,
                  tone.bg,
                )}
              >
                <div
                  className={cn(
                    "mb-3 flex h-9 w-9 items-center justify-center rounded-xl border",
                    tone.border,
                    tone.bg,
                    tone.text,
                  )}
                >
                  {step.status === "success" ? (
                    <CheckCircle2 size={18} />
                  ) : step.status === "failed" ? (
                    <XCircle size={18} />
                  ) : step.status === "warning" ? (
                    <AlertTriangle size={18} />
                  ) : step.status === "running" ? (
                    <Loader2 size={18} className="animate-spin" />
                  ) : (
                    <Workflow size={18} />
                  )}
                </div>

                <h3 className="text-sm font-black text-white">{step.label}</h3>

                <p className="mt-2 min-h-[42px] text-xs leading-5 text-slate-400">
                  {step.description}
                </p>

                <div className="mt-4">
                  <div className="mb-1 flex items-center justify-between text-[11px]">
                    <span className="text-slate-500">Score</span>
                    <span className={tone.text}>{step.score}%</span>
                  </div>

                  <div className="h-2 overflow-hidden rounded-full bg-caBg">
                    <div
                      className={cn("h-full rounded-full", tone.bar)}
                      style={{ width: `${step.score}%` }}
                    />
                  </div>
                </div>

                <div className="mt-3 flex items-center justify-between text-[11px] text-slate-500">
                  <span>{step.tool}</span>
                  <span>{step.duration}</span>
                </div>

                <div
                  className={cn(
                    "mt-3 rounded-full border px-2 py-1 text-center text-[10px] font-black uppercase",
                    tone.border,
                    tone.text,
                    tone.bg,
                  )}
                >
                  {step.status}
                </div>

                {/* Discrete file chips for steps that produce generated files */}
                {(step.id === "generate" || step.id === "docker") && (() => {
                  const stageFiles = generatedFiles.filter(
                    (f) => f.stage === (step.id === "generate" ? "generate" : "docker")
                  );
                  if (stageFiles.length === 0) return null;
                  return (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {stageFiles.map((f) => (
                        <span
                          key={f.name}
                          className="inline-flex items-center rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-[9px] font-mono text-slate-300"
                        >
                          {f.name}
                        </span>
                      ))}
                    </div>
                  );
                })()}
              </div>
            </div>
          );
        })}
      </div>

      <Card className="bg-caBg">
        <div className="grid gap-4 md:grid-cols-4">
          <MiniStat
            label="Success steps"
            value={steps.filter((step) => step.status === "success").length}
            tone="success"
          />

          <MiniStat
            label="Warning steps"
            value={steps.filter((step) => step.status === "warning").length}
            tone="warning"
          />

          <MiniStat
            label="Failed steps"
            value={steps.filter((step) => step.status === "failed").length}
            tone="danger"
          />

          <MiniStat label="Average score" value={`${averageScore}%`} tone="info" />
        </div>
      </Card>
    </div>
  );
}

function IssueCard({
  issue,
  onApplyFix,
}: {
  issue: PipelineIssue;
  onApplyFix: (issueId: string) => void;
}) {
  return (
    <div
      className={cn(
        "rounded-2xl border p-4",
        issue.applied
          ? "border-caSuccess/30 bg-caSuccess/10"
          : "border-caBorder bg-caBg",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={cn(
                "rounded-full border px-2.5 py-1 text-[10px] font-black uppercase",
                severityClass(issue.severity),
              )}
            >
              {issue.severity}
            </span>

            <span className="text-xs text-slate-500">{issue.location}</span>
          </div>

          <h3 className="mt-3 text-sm font-black text-white">{issue.title}</h3>

          <p className="mt-2 text-xs leading-5 text-slate-400">
            {issue.description}
          </p>
        </div>

        {issue.applied ? (
          <span className="rounded-full border border-caSuccess/30 bg-caSuccess/10 px-3 py-1 text-xs font-bold text-caSuccess">
            Fixed
          </span>
        ) : null}
      </div>

      {issue.applied ? (
        <div className="mt-4 rounded-2xl border border-caSuccess/30 bg-caSuccess/10 p-3 text-xs leading-5 text-caSuccess">
          {issue.fixMessage}
        </div>
      ) : (
        <button
          onClick={() => onApplyFix(issue.id)}
          className="mt-4 flex items-center gap-2 rounded-xl bg-caPrimary px-3 py-2 text-xs font-black text-white hover:brightness-110"
        >
          <ClipboardCheck size={14} />
          Apply fix
        </button>
      )}
    </div>
  );
}

function VerdictCard({
  verdict,
  globalScore,
  openIssuesCount,
  fixedIssuesCount,
}: {
  verdict: string;
  globalScore: number;
  openIssuesCount: number;
  fixedIssuesCount: number;
}) {
  const verdictColor =
    verdict === "READY"
      ? "text-caSuccess"
      : verdict === "FAILED"
        ? "text-caDanger"
        : "text-caWarning";

  const verdictBorder =
    verdict === "READY"
      ? "border-caSuccess/30"
      : verdict === "FAILED"
        ? "border-caDanger/30"
        : "border-caWarning/30";

  return (
    <Card className={verdictBorder}>
      <SectionHeader label="Result" title="Pipeline verdict" />

      <div className="flex items-end gap-2">
        <span className={cn("text-6xl font-black", verdictColor)}>
          {globalScore}
        </span>

        <span className="pb-2 text-xl font-bold text-slate-500">/100</span>
      </div>

      <div className="mt-4 rounded-2xl border border-caBorder bg-caBg p-4">
        <div className="text-xs text-slate-500">Verdict</div>

        <div className="mt-1 text-lg font-black text-white">{verdict}</div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3">
        <div className="rounded-2xl border border-caBorder bg-caBg p-4">
          <div className="text-xs text-slate-500">Open</div>

          <div className="mt-1 text-2xl font-black text-caDanger">
            {openIssuesCount}
          </div>
        </div>

        <div className="rounded-2xl border border-caBorder bg-caBg p-4">
          <div className="text-xs text-slate-500">Fixed</div>

          <div className="mt-1 text-2xl font-black text-caSuccess">
            {fixedIssuesCount}
          </div>
        </div>
      </div>
    </Card>
  );
}

// ── Generated Files Card ──────────────────────────────────────────────────────

function FileBadge({ file }: { file: GeneratedFile }) {
  const icon =
    file.name === "Dockerfile" || file.name === "docker-compose.yml"
      ? "🐳"
      : "📄";
  return (
    <div className="flex items-center gap-1.5 rounded-full border border-caBorder bg-caBg px-3 py-1 text-xs">
      <span>{icon}</span>
      <span className="font-mono font-bold text-white">{file.name}</span>
      <span className="text-slate-500">·</span>
      <span className="text-slate-400">{file.label}</span>
    </div>
  );
}

function GeneratedFilesCard({
  files,
  projectDetection,
  prUrl,
  openingPR,
  generatingFiles,
  onOpenPR,
}: {
  files: GeneratedFile[];
  projectDetection: ProjectDetection | null;
  prUrl: string;
  openingPR: boolean;
  generatingFiles: boolean;
  onOpenPR: () => void;
}) {
  const [activeTab, setActiveTab] = useState<string>(files[0]?.name ?? "ci.yml");
  const [copied, setCopied] = useState(false);

  const activeFile = files.find((f) => f.name === activeTab) ?? files[0];

  if (!files.length && !generatingFiles) return null;

  const handleCopy = () => {
    if (!activeFile) return;
    void navigator.clipboard.writeText(activeFile.content).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  const handleDownload = () => {
    if (!activeFile) return;
    const blob = new Blob([activeFile.content], { type: "text/plain" });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement("a");
    a.href     = url;
    a.download = activeFile.name;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Card>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-caPrimary">
            Generated Artifacts
          </p>
          <h2 className="mt-1 text-xl font-black text-white">
            Pipeline files
          </h2>
          {projectDetection && projectDetection.language !== "unknown" && (
            <p className="mt-2 text-sm text-slate-400">
              Detected&nbsp;
              <span className="font-bold text-white">
                {projectDetection.language}
              </span>
              {" / "}
              <span className="font-bold text-white">
                {projectDetection.build_system}
              </span>
              {projectDetection.java_version && projectDetection.language === "java"
                ? ` · Java ${projectDetection.java_version}`
                : ""}
            </p>
          )}
        </div>

        {/* Open PR / PR link */}
        {prUrl ? (
          <a
            href={prUrl}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-2 rounded-2xl border border-caSuccess/40 bg-caSuccess/10 px-4 py-2.5 text-sm font-black text-caSuccess hover:brightness-110"
          >
            <ExternalLink size={15} />
            View PR on GitHub
          </a>
        ) : (
          <button
            onClick={onOpenPR}
            disabled={openingPR || generatingFiles || files.length < 3}
            className="flex items-center gap-2 rounded-2xl bg-caPrimary px-4 py-2.5 text-sm font-black text-white shadow-lg shadow-caPrimary/20 hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {openingPR ? (
              <Loader2 size={15} className="animate-spin" />
            ) : (
              <GitPullRequest size={15} />
            )}
            {openingPR
              ? "Opening PR…"
              : files.length < 3
                ? `Open PR (${files.length}/3 files ready)`
                : "Open PR on GitHub"}
          </button>
        )}
      </div>

      {generatingFiles && !files.length ? (
        <div className="flex items-center gap-3 rounded-2xl border border-caBorder bg-caBg p-4 text-sm text-slate-400">
          <Loader2 size={16} className="animate-spin text-caPrimary" />
          Generating files from project analysis…
        </div>
      ) : (
        <>
          {/* Tab bar */}
          <div className="mb-4 flex gap-2">
            {files.map((f) => (
              <button
                key={f.name}
                onClick={() => setActiveTab(f.name)}
                className={cn(
                  "flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-bold transition",
                  activeTab === f.name
                    ? "border-caPrimary/40 bg-caPrimary/10 text-caPrimary"
                    : "border-caBorder text-slate-400 hover:border-caPrimary/30 hover:text-white",
                )}
              >
                <FileCode size={13} />
                {f.name}
                <span className="rounded-full border border-caBorder px-1.5 py-0.5 text-[10px] text-slate-500">
                  {f.label}
                </span>
              </button>
            ))}
          </div>

          {/* Code viewer */}
          {activeFile && (
            <div className="rounded-2xl border border-caBorder bg-caBg">
              <div className="flex items-center justify-between border-b border-caBorder px-4 py-2">
                <span className="font-mono text-xs text-slate-500">
                  {activeFile.path}
                </span>
                <div className="flex gap-2">
                  <button
                    onClick={handleCopy}
                    className="flex items-center gap-1.5 rounded-lg border border-caBorder px-2.5 py-1.5 text-xs font-bold text-slate-300 hover:border-caPrimary/40 hover:text-white"
                  >
                    <Copy size={12} />
                    {copied ? "Copied!" : "Copy"}
                  </button>
                  <button
                    onClick={handleDownload}
                    className="flex items-center gap-1.5 rounded-lg border border-caBorder px-2.5 py-1.5 text-xs font-bold text-slate-300 hover:border-caPrimary/40 hover:text-white"
                  >
                    <Download size={12} />
                    Download
                  </button>
                </div>
              </div>
              <pre className="max-h-72 overflow-auto p-4 font-mono text-[11px] leading-5 text-slate-300 [scrollbar-width:thin]">
                {activeFile.content}
              </pre>
            </div>
          )}
        </>
      )}
    </Card>
  );
}

// ── Dashboard Page ────────────────────────────────────────────────────────────

export function CicdDashboardPage() {
  const {
    repoUrl,
    repoName,
    branch,
    pipelineDeclared,
    connecting,
    analyzing,
    generatingFiles,
    openingPR,
    apiError,
    globalScore,
    verdict,
    steps,
    issues,
    lastActionMessage,
    generatedFiles,
    projectDetection,
    prUrl,
    setRepoUrl,
    setBranch,
    declarePipeline,
    analyzePipeline,
    openPullRequest,
    applyFix,
    resetPipeline,
  } = useCicdStore();

  const busy = connecting || analyzing;

  const openIssues = issues.filter((issue) => !issue.applied);
  const fixedIssues = issues.filter((issue) => issue.applied);

  return (
    <div className="h-full overflow-auto bg-caBg p-6">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.2em] text-caPrimary">
            <Rocket size={16} />
            CI/CD Intelligence
          </p>

          <h1 className="mt-2 text-3xl font-black tracking-tight text-white">
            Pipeline Declaration & Analysis
          </h1>

          <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-400">
            Enter a GitHub repository URL, declare the CI/CD pipeline, analyze
            its steps visually, then apply fixes for each detected problem.
          </p>
        </div>

        <button
          onClick={resetPipeline}
          className="rounded-2xl border border-caBorder bg-caSurface px-4 py-3 text-sm font-bold text-slate-300 hover:border-caDanger/40 hover:text-caDanger"
        >
          Reset
        </button>
      </div>

      <div className="grid gap-5 xl:grid-cols-[1fr_360px]">
        <div className="space-y-5">
          <Card>
            <SectionHeader
              label="Repository"
              title="Connect GitHub repository"
              description="The developer provides a GitHub repository URL. After that, the dashboard can declare and analyze the pipeline."
            />

            <div className="flex flex-col gap-3 lg:flex-row">
              {/* Repository URL */}
              <div className="relative flex-1">
                <GitBranch
                  size={18}
                  className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-500"
                />
                <input
                  value={repoUrl}
                  onChange={(event) => setRepoUrl(event.target.value)}
                  placeholder="https://github.com/owner/my-service"
                  className="w-full rounded-2xl border border-caBorder bg-caBg py-3 pl-11 pr-4 text-sm text-white outline-none transition placeholder:text-slate-600 focus:border-caPrimary"
                />
              </div>

              {/* Branch selector */}
              <div className="relative w-36 shrink-0">
                <Sparkles
                  size={14}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500"
                />
                <input
                  value={branch}
                  onChange={(event) => setBranch(event.target.value)}
                  placeholder="main"
                  className="w-full rounded-2xl border border-caBorder bg-caBg py-3 pl-8 pr-3 text-sm text-white outline-none transition placeholder:text-slate-600 focus:border-caPrimary"
                />
              </div>

              {/* Declare Pipeline */}
              <button
                onClick={() => void declarePipeline()}
                disabled={busy}
                className="flex items-center justify-center gap-2 rounded-2xl bg-caPrimary px-5 py-3 text-sm font-black text-white shadow-lg shadow-caPrimary/20 hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {connecting ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : (
                  <Workflow size={16} />
                )}
                {connecting ? "Connecting…" : "Declare Pipeline"}
              </button>

              {/* Analyze */}
              <button
                onClick={() => void analyzePipeline()}
                disabled={busy}
                className="flex items-center justify-center gap-2 rounded-2xl border border-caBorder bg-caSurface2 px-5 py-3 text-sm font-black text-white hover:border-caInfo/40 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {analyzing ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : (
                  <PlayCircle size={16} />
                )}
                {analyzing ? "Analyzing…" : "Analyze"}
              </button>
            </div>

            {/* Detected repo badge */}
            {repoName ? (
              <div className="mt-4 flex flex-wrap items-center gap-2 rounded-2xl border border-caBorder bg-caBg p-3 text-xs">
                <GitBranch size={14} className="text-caInfo" />
                <span className="text-slate-500">Detected repository:</span>
                <span className="font-mono font-bold text-caInfo">{repoName}</span>
                <span className="text-slate-600">·</span>
                <span className="text-slate-500">branch:</span>
                <span className="font-mono font-bold text-caPrimary">{branch || "main"}</span>
              </div>
            ) : null}

            {/* API error box */}
            {apiError ? (
              <div className="mt-4 flex items-start gap-3 rounded-2xl border border-caDanger/30 bg-caDanger/10 p-4 text-sm leading-6 text-caDanger">
                <AlertCircle size={16} className="mt-0.5 shrink-0" />
                <span>{apiError}</span>
              </div>
            ) : null}

            {/* Action info box */}
            {lastActionMessage && !apiError ? (
              <div className="mt-4 rounded-2xl border border-caInfo/30 bg-caInfo/10 p-4 text-sm leading-6 text-caInfo">
                {lastActionMessage}
              </div>
            ) : null}
          </Card>

          <Card>
            <SectionHeader
              label="Pipeline chart"
              title="Visual step analysis"
              description="Each step has a score, status, duration and tool. Failed or warning steps generate problems below."
            />

            <PipelineStepChart steps={steps} generatedFiles={generatedFiles} />
          </Card>

          {/* Generated files — visible only when all 3 files are ready (or while generating) */}
          {(generatedFiles.length >= 3 || generatingFiles) && (
            <GeneratedFilesCard
              files={generatedFiles}
              projectDetection={projectDetection}
              prUrl={prUrl}
              openingPR={openingPR}
              generatingFiles={generatingFiles}
              onOpenPR={() => void openPullRequest()}
            />
          )}

          <Card>
            <SectionHeader
              label="Detected problems"
              title="Problems and step-by-step fixes"
              description="Each problem has its own Apply Fix button. After clicking, the generated fix message appears directly inside the card."
            />

            {issues.length ? (
              <div className="grid gap-4 xl:grid-cols-2">
                {issues.map((issue) => (
                  <IssueCard
                    key={issue.id}
                    issue={issue}
                    onApplyFix={applyFix}
                  />
                ))}
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed border-caBorder bg-caBg p-6 text-center">
                <ShieldAlert className="mx-auto text-slate-600" size={28} />

                <p className="mt-3 text-sm font-bold text-white">
                  No problem detected yet
                </p>

                <p className="mt-2 text-xs text-slate-500">
                  Declare and analyze the pipeline to display CI/CD problems.
                </p>
              </div>
            )}
          </Card>
        </div>

        <aside className="space-y-5">
          <VerdictCard
            verdict={verdict}
            globalScore={globalScore}
            openIssuesCount={openIssues.length}
            fixedIssuesCount={fixedIssues.length}
          />

          <Card>
            <SectionHeader label="Pipeline" title="Declaration state" />

            <div className="space-y-3">
              <div className="flex items-center justify-between rounded-2xl border border-caBorder bg-caBg p-3 text-xs">
                <span className="text-slate-500">Repository URL</span>

                <span
                  className={
                    repoUrl ? "font-bold text-caSuccess" : "text-slate-600"
                  }
                >
                  {repoUrl ? "Provided" : "Missing"}
                </span>
              </div>

              <div className="flex items-center justify-between rounded-2xl border border-caBorder bg-caBg p-3 text-xs">
                <span className="text-slate-500">Pipeline declared</span>

                <span
                  className={
                    pipelineDeclared
                      ? "font-bold text-caSuccess"
                      : "text-slate-600"
                  }
                >
                  {pipelineDeclared ? "Yes" : "No"}
                </span>
              </div>

              <div className="flex items-center justify-between rounded-2xl border border-caBorder bg-caBg p-3 text-xs">
                <span className="text-slate-500">Analysis</span>

                <span
                  className={
                    issues.length ? "font-bold text-caInfo" : "text-slate-600"
                  }
                >
                  {issues.length ? "Completed" : "Waiting"}
                </span>
              </div>
            </div>
          </Card>

          <Card className="border-caPrimary/30 bg-caPrimary/10">
            <div className="flex items-center gap-2 text-sm font-black text-white">
              <Sparkles size={17} className="text-caInfo" />
              AI explanation
            </div>

            <p className="mt-3 text-xs leading-6 text-slate-300">
              The dashboard does not only display JSON. It transforms the CI/CD
              state into a decision workflow: declare pipeline, analyze each
              step, show chart, detect problems, then apply a specific fix per
              issue.
            </p>
          </Card>
        </aside>
      </div>
    </div>
  );
}