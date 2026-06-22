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
  GitPullRequest,
  Loader2,
  PlayCircle,
  Rocket,
  ShieldAlert,
  Sparkles,
  Workflow,
  X,
  XCircle,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  useCicdStore,
  type GeneratedFile,
  type PipelineIssue,
  type PipelineStep,
  type PipelineStepStatus,
  type ProjectDetection,
  type StepDetails,
} from "../../store/cicdStore";
import { RepoPicker } from "./RepoPicker";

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

// ── Step Detail Panel ─────────────────────────────────────────────────────────

function subScoreStatus(pct: number): PipelineStepStatus {
  if (pct >= 80) return "success";
  if (pct >= 40) return "warning";
  return "failed";
}

function StepDetailPanel({
  step,
  issues,
  onClose,
}: {
  step: PipelineStep;
  issues: PipelineIssue[];
  onClose: () => void;
}) {
  const tone       = statusColor(step.status);
  const stepIssues = issues.filter((i) => i.stepId === step.id && !i.applied);
  const details: StepDetails = step.details ?? { subScores: [], blockers: [], warnings: [] };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="relative flex h-full w-full max-w-md flex-col overflow-auto border-l border-caBorder bg-caSurface shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-caBorder bg-caSurface px-6 py-4">
          <div className="flex items-center gap-3">
            <div className={cn("flex h-9 w-9 items-center justify-center rounded-xl border", tone.border, tone.bg, tone.text)}>
              {step.status === "success" ? <CheckCircle2 size={16} /> :
               step.status === "failed"  ? <XCircle size={16} /> :
               step.status === "warning" ? <AlertTriangle size={16} /> :
               step.status === "running" ? <Loader2 size={16} className="animate-spin" /> :
               <Workflow size={16} />}
            </div>
            <div>
              <h2 className="text-sm font-black text-white">{step.label}</h2>
              <p className="text-xs text-slate-500">{step.tool} · {step.duration}</p>
            </div>
          </div>
          <button onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-caSurface2 hover:text-white">
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 space-y-5 p-6">
          {/* Overall score */}
          <div className={cn("rounded-2xl border p-4", tone.border, tone.bg)}>
            <div className="mb-3 flex items-center justify-between">
              <span className="text-xs font-bold text-slate-400 uppercase tracking-widest">Overall Score</span>
              <span className={cn("text-3xl font-black", tone.text)}>{step.score}%</span>
            </div>
            <div className="h-2.5 overflow-hidden rounded-full bg-black/30">
              <div className={cn("h-full rounded-full transition-all", tone.bar)} style={{ width: `${step.score}%` }} />
            </div>
            <div className={cn("mt-3 inline-block rounded-full border px-2.5 py-0.5 text-[10px] font-black uppercase", tone.border, tone.text)}>
              {step.status}
            </div>
          </div>

          {/* Sub-scores breakdown */}
          {details.subScores.length > 0 && (
            <div>
              <p className="mb-3 text-[10px] font-black uppercase tracking-[0.2em] text-caPrimary">Score breakdown</p>
              <div className="space-y-2.5">
                {details.subScores.map((sub) => {
                  const st = subScoreStatus(sub.pct);
                  const c  = statusColor(st);
                  return (
                    <div key={sub.label} className="rounded-xl border border-caBorder bg-caBg p-3">
                      <div className="mb-2 flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-300">{sub.label}</span>
                        <span className={cn("font-black", c.text)}>
                          {sub.score}/{sub.max} pts &nbsp;·&nbsp; {sub.pct}%
                        </span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-slate-700">
                        <div className={cn("h-full rounded-full", c.bar)} style={{ width: `${sub.pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Blockers */}
          {details.blockers.length > 0 && (
            <div>
              <p className="mb-3 text-[10px] font-black uppercase tracking-[0.2em] text-caDanger">Blockers ({details.blockers.length})</p>
              <div className="space-y-2">
                {details.blockers.map((b, i) => (
                  <div key={i} className="flex items-start gap-2 rounded-xl border border-caDanger/30 bg-caDanger/10 p-3">
                    <XCircle size={13} className="mt-0.5 shrink-0 text-caDanger" />
                    <p className="text-xs leading-5 text-rose-200">{b}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Warnings */}
          {details.warnings.length > 0 && (
            <div>
              <p className="mb-3 text-[10px] font-black uppercase tracking-[0.2em] text-caWarning">Warnings ({details.warnings.length})</p>
              <div className="space-y-2">
                {details.warnings.map((w, i) => (
                  <div key={i} className="flex items-start gap-2 rounded-xl border border-caWarning/30 bg-caWarning/10 p-3">
                    <AlertTriangle size={13} className="mt-0.5 shrink-0 text-caWarning" />
                    <p className="text-xs leading-5 text-yellow-200">{w}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Status description */}
          <div>
            <p className="mb-2 text-[10px] font-black uppercase tracking-[0.2em] text-slate-500">Status detail</p>
            <p className="text-sm leading-6 text-slate-300">{step.description}</p>
          </div>

          {/* Related open issues */}
          {stepIssues.length > 0 ? (
            <div>
              <p className="mb-3 text-[10px] font-black uppercase tracking-[0.2em] text-caPrimary">
                Open issues ({stepIssues.length})
              </p>
              <div className="space-y-2">
                {stepIssues.map((issue) => (
                  <div key={issue.id} className={cn("rounded-xl border p-3", severityClass(issue.severity))}>
                    <span className="text-[10px] font-black uppercase">{issue.severity}</span>
                    <p className="mt-1 text-xs font-bold leading-5">{issue.title}</p>
                  </div>
                ))}
              </div>
            </div>
          ) : step.status === "success" ? (
            <div className="flex flex-col items-center gap-2 rounded-xl border border-caSuccess/30 bg-caSuccess/10 p-4 text-caSuccess">
              <CheckCircle2 size={20} />
              <p className="text-xs font-bold">No issues for this step</p>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

// ── Pipeline Step Chart ───────────────────────────────────────────────────────

function PipelineStepChart({
  steps,
  generatedFiles,
  selectedStepId,
  onStepClick,
}: {
  steps: PipelineStep[];
  generatedFiles: GeneratedFile[];
  selectedStepId: string | null;
  onStepClick: (step: PipelineStep) => void;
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
          const tone     = statusColor(step.status);
          const selected = selectedStepId === step.id;

          return (
            <div key={step.id} className="relative">
              {index < steps.length - 1 ? (
                <div className="absolute left-1/2 top-6 hidden h-0.5 w-full bg-caBorder xl:block" />
              ) : null}

              <div
                onClick={() => onStepClick(step)}
                className={cn(
                  "relative min-h-[235px] cursor-pointer rounded-2xl border p-4 transition-all hover:ring-2 hover:ring-caPrimary/40",
                  tone.border,
                  tone.bg,
                  selected && "ring-2 ring-caPrimary",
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

// ── PR Picker ─────────────────────────────────────────────────────────────────

function PrPicker() {
  const { repoName, openPrs, loadingPrs, selectedPr, fetchOpenPrs, pickPr } =
    useCicdStore();
  const [open, setOpen] = useState(false);
  const containerRef    = useRef<HTMLDivElement>(null);

  // Close on outside click
  useEffect(() => {
    function onOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node))
        setOpen(false);
    }
    if (open) document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, [open]);

  function handleOpen() {
    setOpen(true);
    if (openPrs.length === 0 && repoName) void fetchOpenPrs();
  }

  const label = selectedPr
    ? `#${selectedPr.number} ${selectedPr.title.slice(0, 28)}${selectedPr.title.length > 28 ? "…" : ""}`
    : "Select a PR…";

  return (
    <div ref={containerRef} className="relative min-w-[200px]">
      <button
        type="button"
        onClick={handleOpen}
        disabled={!repoName}
        className={cn(
          "flex w-full items-center gap-2 rounded-2xl border px-4 py-3 text-sm transition-colors",
          selectedPr
            ? "border-caInfo/40 bg-caInfo/5 text-caInfo"
            : "border-caBorder bg-caBg text-slate-400 hover:border-caPrimary/40",
          !repoName && "cursor-not-allowed opacity-40",
        )}
      >
        <GitPullRequest size={14} className="shrink-0" />
        <span className="flex-1 truncate text-left">{label}</span>
        {loadingPrs ? (
          <Loader2 size={13} className="animate-spin" />
        ) : (
          <X
            size={13}
            className={cn("shrink-0", !selectedPr && "hidden")}
            onClick={(e) => { e.stopPropagation(); pickPr(null); }}
          />
        )}
      </button>

      {open && (
        <div className="absolute left-0 top-[calc(100%+6px)] z-50 min-w-[280px] rounded-2xl border border-caBorder bg-caSurface shadow-xl">
          <p className="border-b border-caBorder px-4 py-2 text-xs font-semibold uppercase tracking-widest text-slate-500">
            Open Pull Requests
          </p>

          <div className="max-h-72 overflow-y-auto">
            {loadingPrs ? (
              <div className="flex items-center justify-center gap-2 py-8 text-sm text-slate-500">
                <Loader2 size={16} className="animate-spin" />
                Loading…
              </div>
            ) : openPrs.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-500">
                No open pull requests found.
              </p>
            ) : (
              openPrs.map((pr) => (
                <button
                  key={pr.number}
                  type="button"
                  onClick={() => { pickPr(pr); setOpen(false); }}
                  className={cn(
                    "flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-caSurface2",
                    selectedPr?.number === pr.number && "bg-caInfo/10",
                  )}
                >
                  <span className="mt-0.5 shrink-0 rounded-md border border-caInfo/30 px-1.5 py-0.5 font-mono text-xs text-caInfo">
                    #{pr.number}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className={cn(
                      "truncate text-sm font-semibold",
                      selectedPr?.number === pr.number ? "text-caInfo" : "text-white",
                    )}>
                      {pr.title}
                    </p>
                    <p className="truncate text-xs text-slate-500">
                      {pr.branch} · {pr.author}
                    </p>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ── Dashboard Page ────────────────────────────────────────────────────────────

export function CicdDashboardPage() {
  const {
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
    selectedPr,
    activeRunId,
    activeRunUrl,
    pollingRun,
    setBranch,
    declarePipeline,
    analyzePipeline,
    openPullRequest,
    applyFix,
    resetPipeline,
    initActiveRepo,
    pollRunStatus,
  } = useCicdStore();

  const [selectedStep, setSelectedStep] = useState<PipelineStep | null>(null);

  // Restore the last selected repo from PostgreSQL on page load.
  useEffect(() => { void initActiveRepo(); }, [initActiveRepo]);

  // Poll GitHub Actions run every 5s while a run is active
  useEffect(() => {
    if (!activeRunId) return;
    const id = setInterval(() => { void pollRunStatus(); }, 5000);
    return () => clearInterval(id);
  }, [activeRunId, pollRunStatus]);

  const busy = connecting || analyzing;

  const openIssues = issues.filter((issue) => !issue.applied);
  const fixedIssues = issues.filter((issue) => issue.applied);

  return (
    <div className="h-full overflow-auto bg-caBg p-6">
      {selectedStep && (
        <StepDetailPanel
          step={selectedStep}
          issues={issues}
          onClose={() => setSelectedStep(null)}
        />
      )}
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
              description="Select a GitHub repository from your account. The selection is saved and restored automatically on each login."
            />

            <div className="flex flex-col gap-3 lg:flex-row">
              {/* Repository picker — searchable combobox, persists to PostgreSQL */}
              <RepoPicker />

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

              {/* PR picker — must select a PR before analyzing */}
              <PrPicker />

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

              {/* Analyze — disabled until a PR is selected */}
              <button
                onClick={() => void analyzePipeline()}
                disabled={busy || !selectedPr}
                title={!selectedPr ? "Select a pull request first" : undefined}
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

            {/* API error box */}
            {apiError ? (
              <div className="mt-4 flex items-start gap-3 rounded-2xl border border-caDanger/30 bg-caDanger/10 p-4 text-sm leading-6 text-caDanger">
                <AlertCircle size={16} className="mt-0.5 shrink-0" />
                <span>{apiError}</span>
              </div>
            ) : null}

            {/* Active run banner — shown while GitHub Actions is running */}
            {activeRunId && (
              <div className="mt-4 flex items-center gap-3 rounded-2xl border border-caPrimary/30 bg-caPrimary/10 p-4 text-sm text-caPrimary">
                <Loader2 size={14} className="animate-spin shrink-0" />
                <span className="flex-1">
                  Pipeline running on GitHub Actions{pollingRun ? " — polling…" : ""}
                </span>
                {activeRunUrl && (
                  <a
                    href={activeRunUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="shrink-0 rounded-xl border border-caPrimary/40 px-3 py-1 text-xs font-bold hover:bg-caPrimary/20"
                  >
                    View on GitHub ↗
                  </a>
                )}
              </div>
            )}

            {/* Action info box */}
            {lastActionMessage && !apiError && !activeRunId ? (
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

            <PipelineStepChart
              steps={steps}
              generatedFiles={generatedFiles}
              selectedStepId={selectedStep?.id ?? null}
              onStepClick={(step) =>
                setSelectedStep((prev) => (prev?.id === step.id ? null : step))
              }
            />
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
                <span className="text-slate-500">Repository</span>

                <span
                  className={
                    repoName ? "font-bold text-caSuccess" : "text-slate-600"
                  }
                >
                  {repoName || "Not selected"}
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