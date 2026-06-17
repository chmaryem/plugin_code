import { useGitCloudStore } from "../../../store/gitCloudStore";
import type { ConflictFileResult, ConflictResolveSession } from "../../../store/gitCloudStore";
import type { PrListItem, ResolveDiffFile } from "../../../api/gitApi";
import { fetchResolveDiff } from "../../../api/gitApi";
import {
  Loader2, GitMerge, ShieldCheck, XCircle, AlertTriangle,
  GitBranch, ExternalLink, RefreshCw, Copy, CheckCircle2,
  Zap, Bot, Cpu, Layers, CircleDot, ChevronRight, FileCode,
} from "lucide-react";
import { useState } from "react";

// ── Method metadata ──────────────────────────────────────────────────────────

const METHOD_META: Record<string, { label: string; color: string; icon: React.ReactNode; desc: string }> = {
  "3way": {
    label: "3-Way",
    color: "text-caSuccess border-caSuccess/30 bg-caSuccess/10",
    icon:  <Layers size={9} />,
    desc:  "Deterministic merge — 0 LLM tokens",
  },
  conservative: {
    label: "Conservative",
    color: "text-caInfo border-caInfo/30 bg-caInfo/10",
    icon:  <Cpu size={9} />,
    desc:  "Heuristic merge — 0 LLM tokens",
  },
  interactive_llm: {
    label: "AI-Merged",
    color: "text-caPrimary border-caPrimary/30 bg-caPrimary/10",
    icon:  <Bot size={9} />,
    desc:  "LLM-assisted block resolution",
  },
  identical: {
    label: "Identical",
    color: "text-slate-500 border-slate-600/30 bg-slate-800/30",
    icon:  <CircleDot size={9} />,
    desc:  "No diff detected",
  },
  fallback: {
    label: "Fallback",
    color: "text-caWarning border-caWarning/30 bg-caWarning/10",
    icon:  <AlertTriangle size={9} />,
    desc:  "Kept OURS — validation failed",
  },
};

// ── MethodBadge ──────────────────────────────────────────────────────────────

function MethodBadge({ method }: { method: string | undefined }) {
  if (!method) return null;
  const meta = METHOD_META[method] ?? {
    label: method,
    color: "text-slate-400 border-slate-600/30 bg-slate-800/30",
    icon:  <Zap size={9} />,
    desc:  "",
  };
  return (
    <span
      title={meta.desc}
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[9px] font-bold uppercase tracking-wider ${meta.color}`}
    >
      {meta.icon}
      {meta.label}
    </span>
  );
}

// ── Block-level resolution detail ──────────────────────────────────────────────

const BLOCK_TYPE_LABEL: Record<string, string> = {
  import: "imports",
  method: "méthode",
  simple: "modif. simple",
  other:  "logique",
};

const CHOICE_META: Record<string, { label: string; color: string; icon: React.ReactNode }> = {
  auto:   { label: "Auto-fusionné",  color: "text-caSuccess border-caSuccess/30 bg-caSuccess/10", icon: <CheckCircle2 size={9} /> },
  llm:    { label: "Résolu par IA",  color: "text-caPrimary border-caPrimary/30 bg-caPrimary/10", icon: <Bot size={9} /> },
  ours:   { label: "Gardé OURS",     color: "text-caInfo border-caInfo/30 bg-caInfo/10",          icon: <CircleDot size={9} /> },
  theirs: { label: "Gardé THEIRS",   color: "text-caWarning border-caWarning/30 bg-caWarning/10", icon: <CircleDot size={9} /> },
};

function ChoiceBadge({ choice }: { choice: string }) {
  const meta = CHOICE_META[choice] ?? {
    label: choice, color: "text-slate-400 border-slate-600/30 bg-slate-800/30", icon: <Zap size={9} />,
  };
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[8px] font-bold uppercase tracking-wider ${meta.color}`}>
      {meta.icon}
      {meta.label}
    </span>
  );
}

function BlockDetail({ index, block }: {
  index: number;
  block: { type: string; choice: string; ours?: string; theirs?: string };
}) {
  const hasPreview = !!(block.ours || block.theirs);
  return (
    <div className="rounded-lg border border-caBorder bg-caBg p-2.5">
      <div className="flex items-center gap-2">
        <span className="font-mono text-[9px] font-bold text-slate-500">Bloc {index}</span>
        <span className="rounded bg-caSurface2 px-1.5 py-px text-[8px] font-bold uppercase tracking-wider text-slate-400">
          {BLOCK_TYPE_LABEL[block.type] ?? block.type}
        </span>
        <span className="ml-auto">
          <ChoiceBadge choice={block.choice} />
        </span>
      </div>
      {hasPreview && (
        <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          {block.ours && (
            <div>
              <p className="mb-0.5 text-[8px] font-bold uppercase tracking-wider text-caInfo/70">OURS (feature)</p>
              <pre className="max-h-24 overflow-auto whitespace-pre-wrap break-all rounded bg-caInfo/5 p-1.5 font-mono text-[9px] leading-snug text-slate-400">{block.ours}</pre>
            </div>
          )}
          {block.theirs && (
            <div>
              <p className="mb-0.5 text-[8px] font-bold uppercase tracking-wider text-caWarning/70">THEIRS (base)</p>
              <pre className="max-h-24 overflow-auto whitespace-pre-wrap break-all rounded bg-caWarning/5 p-1.5 font-mono text-[9px] leading-snug text-slate-400">{block.theirs}</pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── FileRow ───────────────────────────────────────────────────────────────────

function FileRow({ file }: { file: ConflictFileResult }) {
  const name = file.file.replace(/\\/g, "/").split("/").pop() ?? file.file;
  const path = file.file.replace(/\\/g, "/").split("/").slice(0, -1).join("/");

  const details = file.details ?? [];
  const autoCount  = details.filter((d) => d.choice === "auto").length;
  const llmCount   = details.filter((d) => d.choice === "llm").length;
  const manualCount = details.filter((d) => ["ours", "theirs"].includes(d.choice)).length;
  const canExpand = file.status === "resolved" && details.length > 0;

  const [open, setOpen] = useState(false);

  return (
    <div className={`rounded-xl border transition-colors ${
      file.status === "resolved" ? "border-caSuccess/20 bg-caSuccess/5"  :
      file.status === "failed"   ? "border-caDanger/20  bg-caDanger/5"   :
                                   "border-caBorder     bg-caSurface2"
    }`}>
      <div
        className={`flex items-center gap-3 px-4 py-3 ${canExpand ? "cursor-pointer" : ""}`}
        onClick={() => canExpand && setOpen((o) => !o)}
      >
        {/* Expand chevron */}
        {canExpand ? (
          <ChevronRight
            size={12}
            className={`flex-shrink-0 text-slate-600 transition-transform duration-150 ${open ? "rotate-90" : ""}`}
          />
        ) : (
          <span className="w-3 flex-shrink-0" />
        )}

        {/* Status icon */}
        <div className="flex-shrink-0">
          {file.status === "resolving" && <Loader2 size={14} className="animate-spin text-caPrimary" />}
          {file.status === "resolved"  && <CheckCircle2 size={14} className="text-caSuccess" />}
          {file.status === "failed"    && <XCircle size={14} className="text-caDanger" />}
        </div>

        {/* File name */}
        <div className="min-w-0 flex-1">
          <p className="truncate font-mono text-[11px] font-bold text-slate-200">{name}</p>
          {path && <p className="truncate text-[9px] text-slate-600">{path}/</p>}
        </div>

        {/* Right side */}
        <div className="flex flex-shrink-0 items-center gap-2">
          {file.status === "resolved" && (
            <>
              <MethodBadge method={file.method} />
              {details.length > 0 && (
                <span className="text-[9px] text-slate-600">
                  {details.length} bloc{details.length !== 1 ? "s" : ""}
                  {autoCount > 0   && ` · ${autoCount} auto`}
                  {llmCount > 0    && ` · ${llmCount} IA`}
                  {manualCount > 0 && ` · ${manualCount} manuel`}
                </span>
              )}
              {file.lines && (
                <span className="text-[9px] font-mono text-slate-700">{file.lines.resolved}L</span>
              )}
            </>
          )}
          {file.status === "failed"    && <span className="text-[9px] text-caDanger/70">manual required</span>}
          {file.status === "resolving" && <span className="text-[9px] text-slate-500">resolving…</span>}
        </div>
      </div>

      {/* Expanded block-by-block detail */}
      {canExpand && open && (
        <div className="flex flex-col gap-1.5 border-t border-caBorder px-4 py-3">
          <p className="text-[8px] font-black uppercase tracking-widest text-slate-600">
            Conflits détectés &amp; résolus — {details.length} bloc{details.length !== 1 ? "s" : ""}
          </p>
          {details.map((b, i) => (
            <BlockDetail key={i} index={i + 1} block={b} />
          ))}
        </div>
      )}
    </div>
  );
}

// ── RunningHeader ─────────────────────────────────────────────────────────────

function RunningHeader({
  session, onCancel,
}: {
  session:  ConflictResolveSession;
  onCancel: () => void;
}) {
  const done  = session.files.filter((f) => f.status === "resolved").length;
  const total = session.fileCount || session.files.length;
  const pct   = total > 0 ? Math.round((done / total) * 100) : 0;

  return (
    <div className="rounded-2xl border border-caPrimary/20 bg-caPrimary/5 p-4">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <Loader2 size={14} className="animate-spin text-caPrimary" />
          <span className="text-[11px] font-black uppercase tracking-widest text-caPrimary">
            Resolving conflicts
          </span>
        </div>
        <button
          onClick={onCancel}
          className="text-[10px] text-slate-500 hover:text-slate-300"
        >
          Cancel
        </button>
      </div>

      {/* Progress bar */}
      <div className="mb-1.5 h-1 w-full overflow-hidden rounded-full bg-caSurface2">
        <div
          className="h-full rounded-full bg-caPrimary transition-all duration-500"
          style={{ width: `${pct}%` }}
        />
      </div>
      <div className="flex justify-between text-[9px] text-slate-600">
        <span>{done} / {total} files</span>
        {session.baseRef && (
          <span>
            <code className="text-slate-500">{session.headRef}</code>
            <span className="mx-1 text-slate-700">→</span>
            <code className="text-slate-500">{session.baseRef}</code>
          </span>
        )}
      </div>
    </div>
  );
}

// ── DoneCard ──────────────────────────────────────────────────────────────────

function DoneCard({
  session, prNumber, owner, repo, onRestart,
}: {
  session:   ConflictResolveSession;
  prNumber:  number;
  owner:     string;
  repo:      string;
  onRestart: () => void;
}) {
  const [copied, setCopied]           = useState(false);
  const [diff, setDiff]               = useState<ResolveDiffFile[] | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [diffError, setDiffError]     = useState("");
  const [expandedFile, setExpandedFile] = useState<string | null>(null);

  async function loadDiff() {
    if (!session.branch || !owner || !repo) return;
    setDiffLoading(true);
    setDiffError("");
    try {
      const files = await fetchResolveDiff(owner, repo, session.branch);
      setDiff(files);
      if (files.length > 0) setExpandedFile(files[0].filename);
    } catch (e) {
      setDiffError(e instanceof Error ? e.message : "Failed to load diff");
    } finally {
      setDiffLoading(false);
    }
  }
  const hasResolved = session.resolved.length > 0;
  const hasFailed   = session.failed.length   > 0;
  const isClean     = !hasResolved && !hasFailed;

  function copyBranch() {
    void navigator.clipboard.writeText(session.branch);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="flex flex-col gap-3">
      {/* Summary header */}
      <div className={`flex items-center gap-3 rounded-2xl border px-4 py-3.5 ${
        isClean
          ? "border-caSuccess/30 bg-caSuccess/8"
          : hasResolved
            ? "border-caSuccess/20 bg-caSuccess/5"
            : "border-caWarning/20 bg-caWarning/5"
      }`}>
        {isClean ? (
          <>
            <ShieldCheck size={16} className="flex-shrink-0 text-caSuccess" />
            <div>
              <p className="text-[11px] font-black text-caSuccess">No conflicts detected</p>
              <p className="text-[10px] text-slate-500">PR #{prNumber} is already mergeable.</p>
            </div>
          </>
        ) : (
          <>
            <GitMerge size={16} className={`flex-shrink-0 ${hasResolved ? "text-caSuccess" : "text-caWarning"}`} />
            <div className="flex-1">
              <p className="text-[11px] font-black text-slate-200">Resolution complete</p>
              <div className="mt-0.5 flex items-center gap-3 text-[10px]">
                {hasResolved && (
                  <span className="text-caSuccess">
                    {session.resolved.length} file{session.resolved.length !== 1 ? "s" : ""} resolved
                  </span>
                )}
                {hasFailed && (
                  <span className="text-caDanger">
                    {session.failed.length} require manual fix
                  </span>
                )}
              </div>
            </div>
          </>
        )}
      </div>

      {/* Branch + PR links */}
      {session.branch && (
        <div className="rounded-xl border border-caBorder bg-caSurface p-3">
          <p className="mb-2 text-[9px] font-black uppercase tracking-widest text-slate-500">
            Resolution branch
          </p>
          <div className="flex items-center gap-2">
            <GitBranch size={11} className="flex-shrink-0 text-slate-500" />
            <code className="flex-1 truncate text-[11px] text-slate-300">{session.branch}</code>
            <button
              onClick={copyBranch}
              title="Copy branch name"
              className="flex-shrink-0 text-slate-500 hover:text-slate-200"
            >
              {copied ? <CheckCircle2 size={12} className="text-caSuccess" /> : <Copy size={12} />}
            </button>
          </div>
          <div className="mt-2 rounded-lg bg-caBg px-3 py-2 font-mono text-[10px] text-slate-500">
            git fetch origin &amp;&amp; git checkout {session.branch}
          </div>
        </div>
      )}

      {/* View new PR */}
      {session.prUrl && (
        <a
          href={session.prUrl}
          target="_blank"
          rel="noreferrer"
          className="flex items-center justify-center gap-2 rounded-xl border border-caPrimary/30 bg-caPrimary/10 py-2.5 text-[11px] font-black text-caPrimary hover:bg-caPrimary/20"
        >
          <ExternalLink size={12} />
          View auto-resolve PR on GitHub
        </a>
      )}

      {/* Failed files list */}
      {hasFailed && (
        <div className="rounded-xl border border-caDanger/20 bg-caDanger/5 p-3">
          <p className="mb-2 text-[9px] font-black uppercase tracking-widest text-caDanger">
            Manual resolution required
          </p>
          <div className="flex flex-col gap-1">
            {session.failed.map((f) => (
              <div key={f} className="flex items-center gap-2 text-[10px] text-slate-400">
                <XCircle size={10} className="flex-shrink-0 text-caDanger/60" />
                <code className="truncate">{f}</code>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* View changes — lazy diff load */}
      {session.branch && (
        <div className="flex flex-col gap-2">
          {diff === null && !diffLoading && !diffError && (
            <button
              onClick={() => void loadDiff()}
              className="flex items-center gap-1.5 self-start rounded-xl border border-caBorder bg-caSurface px-4 py-2 text-[11px] font-bold text-slate-400 transition-colors hover:border-slate-500 hover:text-slate-200"
            >
              <FileCode size={11} />
              View changes
            </button>
          )}

          {diffLoading && (
            <div className="flex items-center gap-2 text-[10px] text-slate-500">
              <Loader2 size={11} className="animate-spin" />
              Loading diff…
            </div>
          )}

          {diffError && (
            <div className="flex items-center justify-between rounded-lg border border-caDanger/20 bg-caDanger/5 px-3 py-2">
              <p className="text-[10px] text-caDanger">{diffError}</p>
              <button
                onClick={() => void loadDiff()}
                className="text-[9px] text-caDanger/70 hover:text-caDanger"
              >
                Retry
              </button>
            </div>
          )}

          {diff && diff.length > 0 && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <p className="text-[9px] font-black uppercase tracking-widest text-slate-600">
                  Changes — {diff.length} file{diff.length !== 1 ? "s" : ""}
                  <span className="ml-2 font-mono font-normal text-slate-700">
                    +{diff.reduce((s, f) => s + f.additions, 0)}{" "}
                    -{diff.reduce((s, f) => s + f.deletions, 0)}
                  </span>
                </p>
                <button
                  onClick={() => setDiff(null)}
                  className="text-[9px] text-slate-600 hover:text-slate-400"
                >
                  Hide
                </button>
              </div>
              {diff.map((f) => (
                <FileDiffCard
                  key={f.filename}
                  file={f}
                  expanded={expandedFile === f.filename}
                  onToggle={() =>
                    setExpandedFile((prev) => prev === f.filename ? null : f.filename)
                  }
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* Restart */}
      <button
        onClick={onRestart}
        className="flex items-center gap-1.5 self-start rounded-xl border border-caBorder bg-caSurface2 px-4 py-2 text-[11px] font-bold text-slate-400 hover:border-caBorder hover:text-slate-200"
      >
        <RefreshCw size={11} />
        Run again
      </button>
    </div>
  );
}

// ── DiffViewer ────────────────────────────────────────────────────────────────

function DiffViewer({ patch }: { patch: string }) {
  if (!patch) {
    return <p className="px-4 py-3 text-[10px] text-slate-600">No patch data.</p>;
  }
  const lines = patch.split("\n");
  return (
    <div className="overflow-x-auto font-mono text-[10px] leading-[1.7]">
      {lines.map((line, i) => {
        const isAdd  = line.startsWith("+") && !line.startsWith("+++");
        const isDel  = line.startsWith("-") && !line.startsWith("---");
        const isHunk = line.startsWith("@@");
        const isMeta = line.startsWith("+++") || line.startsWith("---");
        if (isMeta) return null;
        return (
          <div
            key={i}
            className={`flex gap-2 px-3 ${
              isAdd  ? "bg-caSuccess/8 text-caSuccess"          :
              isDel  ? "bg-caDanger/8  text-caDanger"           :
              isHunk ? "bg-caSurface2  text-caPrimary py-0.5"  :
                       "text-slate-500"
            }`}
          >
            <span className="w-3 flex-shrink-0 select-none text-right opacity-40">
              {isAdd ? "+" : isDel ? "-" : ""}
            </span>
            <span className="min-w-0 whitespace-pre-wrap break-all">
              {isHunk ? line : line.slice(1)}
            </span>
          </div>
        );
      })}
    </div>
  );
}

// ── FileDiffCard ──────────────────────────────────────────────────────────────

function FileDiffCard({
  file, expanded, onToggle,
}: {
  file:     ResolveDiffFile;
  expanded: boolean;
  onToggle: () => void;
}) {
  const name = file.filename.replace(/\\/g, "/").split("/").pop() ?? file.filename;
  const dir  = file.filename.replace(/\\/g, "/").split("/").slice(0, -1).join("/");
  return (
    <div className="overflow-hidden rounded-xl border border-caBorder">
      <button
        onClick={onToggle}
        className="flex w-full items-center gap-2.5 bg-caSurface px-4 py-2.5 transition-colors hover:bg-caSurface2"
      >
        <ChevronRight
          size={11}
          className={`flex-shrink-0 text-slate-600 transition-transform duration-150 ${expanded ? "rotate-90" : ""}`}
        />
        <div className="min-w-0 flex-1 text-left">
          <span className="font-mono text-[11px] font-bold text-slate-200">{name}</span>
          {dir && (
            <span className="ml-1.5 text-[9px] text-slate-600">{dir}/</span>
          )}
        </div>
        <div className="flex flex-shrink-0 items-center gap-2 text-[9px] font-mono">
          {file.additions > 0 && <span className="text-caSuccess">+{file.additions}</span>}
          {file.deletions > 0 && <span className="text-caDanger">-{file.deletions}</span>}
        </div>
      </button>
      {expanded && (
        <div className="border-t border-caBorder bg-caBg">
          {file.patch
            ? <DiffViewer patch={file.patch} />
            : <p className="px-4 py-3 text-[10px] text-slate-600">Binary file — no patch available.</p>
          }
        </div>
      )}
    </div>
  );
}

// ── ErrorCard ─────────────────────────────────────────────────────────────────

function ErrorCard({ msg, onRetry }: { msg: string; onRetry: () => void }) {
  return (
    <div className="rounded-2xl border border-caDanger/30 bg-caDanger/5 p-4">
      <div className="mb-2 flex items-center gap-2">
        <XCircle size={14} className="text-caDanger" />
        <span className="text-[11px] font-black uppercase tracking-widest text-caDanger">
          Resolution failed
        </span>
      </div>
      <p className="mb-3 text-[11px] leading-relaxed text-slate-400">{msg}</p>
      <button
        onClick={onRetry}
        className="flex items-center gap-1.5 rounded-xl border border-caDanger/30 bg-caDanger/10 px-4 py-2 text-[11px] font-black text-caDanger hover:bg-caDanger/20"
      >
        <RefreshCw size={11} />
        Retry
      </button>
    </div>
  );
}

// ── Idle / CTA ────────────────────────────────────────────────────────────────

function IdleState({
  pr, onStart,
}: {
  pr:      PrListItem;
  onStart: () => void;
}) {
  const isConflicted = pr.mergeable === false || pr.mergeable_state === "dirty";

  return (
    <div className="flex flex-col items-center gap-5 py-10 text-center">
      <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-caBorder bg-caSurface">
        <GitMerge size={28} className={isConflicted ? "text-caWarning" : "text-slate-600"} />
      </div>

      <div>
        <p className="text-sm font-black text-slate-200">
          {isConflicted ? "Conflicts detected" : "AI Conflict Resolver"}
        </p>
        <p className="mt-1.5 max-w-xs text-[11px] leading-relaxed text-slate-500">
          {isConflicted
            ? `PR #${pr.number} has merge conflicts. The AI agent will resolve them automatically using 3-way diff, conservative heuristics, and LLM as a last resort — then open a resolution PR.`
            : `Run the conflict resolver to detect and automatically fix merge conflicts in PR #${pr.number}.`}
        </p>
      </div>

      {/* Pipeline steps */}
      <div className="flex w-full max-w-xs flex-col gap-2 rounded-xl border border-caBorder bg-caSurface p-3 text-left">
        {[
          { icon: <Layers size={10} />,  label: "3-Way diff",          sub: "deterministic · 0 tokens" },
          { icon: <Cpu size={10} />,     label: "Conservative merge",   sub: "heuristic · 0 tokens"     },
          { icon: <Bot size={10} />,     label: "LLM resolution",       sub: "only if needed · RAG-enhanced" },
          { icon: <GitBranch size={10}/>, label: "Auto-resolve PR",     sub: "new branch + GitHub PR"   },
        ].map(({ icon, label, sub }) => (
          <div key={label} className="flex items-center gap-2.5">
            <span className="flex-shrink-0 text-caPrimary">{icon}</span>
            <div>
              <p className="text-[10px] font-bold text-slate-300">{label}</p>
              <p className="text-[9px] text-slate-600">{sub}</p>
            </div>
          </div>
        ))}
      </div>

      <button
        onClick={onStart}
        className={`flex items-center gap-2 rounded-xl px-6 py-2.5 text-[11px] font-black text-white ${
          isConflicted
            ? "bg-caWarning hover:brightness-110"
            : "bg-caPrimary hover:brightness-110"
        }`}
      >
        <Zap size={13} />
        {isConflicted ? "Resolve conflicts" : "Detect & resolve"}
      </button>
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

export function ConflictResolutionTab({ prNumber, pr }: { prNumber: number; pr: PrListItem }) {
  const { resolveSession, startResolve, cancelResolve, owner, repo } = useGitCloudStore();
  const session = resolveSession[prNumber];

  function handleStart()  { startResolve(prNumber); }
  function handleCancel() { cancelResolve(prNumber); }

  // ── Idle / no session yet
  if (!session || session.status === "idle") {
    return (
      <div className="p-5">
        <IdleState pr={pr} onStart={handleStart} />
      </div>
    );
  }

  // ── Running
  if (session.status === "running") {
    return (
      <div className="flex flex-col gap-3 p-5">
        <RunningHeader session={session} onCancel={handleCancel} />
        <div className="flex flex-col gap-2">
          {session.files.map((f) => (
            <FileRow key={f.file} file={f} />
          ))}
        </div>
      </div>
    );
  }

  // ── Error
  if (session.status === "error") {
    return (
      <div className="p-5">
        <ErrorCard msg={session.errorMsg} onRetry={handleStart} />
      </div>
    );
  }

  // ── Done (includes no_conflicts case via errorMsg)
  return (
    <div className="flex flex-col gap-4 p-5">
      {/* File results */}
      {session.files.length > 0 && (
        <div className="flex flex-col gap-2">
          <p className="text-[9px] font-black uppercase tracking-widest text-slate-600">
            Files processed
          </p>
          {session.files.map((f) => (
            <FileRow key={f.file} file={f} />
          ))}
        </div>
      )}

      <DoneCard session={session} prNumber={prNumber} owner={owner} repo={repo} onRestart={handleStart} />
    </div>
  );
}
