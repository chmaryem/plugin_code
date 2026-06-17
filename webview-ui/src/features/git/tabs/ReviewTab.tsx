import { useState } from "react";
import {
  Loader2, Play, RefreshCw, ChevronDown, ChevronRight,
  ExternalLink, CheckCircle2, XCircle, GitCommit, Bot, Send,
  AlertTriangle, Info, RotateCcw,
} from "lucide-react";
import { MarkdownMessage } from "../../chat/MarkdownMessage";
import { useGitCloudStore } from "../../../store/gitCloudStore";
import type { ApplyStateDone, ApplyStateError } from "../../../store/gitCloudStore";
import type { PrListItem, ReviewFinding } from "../../../api/gitApi";

// ── Severity config ───────────────────────────────────────────────────────────

const SEV: Record<string, { label: string; dot: string; chip: string }> = {
  critical: { label: "CRITICAL", dot: "bg-caDanger",   chip: "border-caDanger/30 bg-caDanger/10 text-caDanger"      },
  error:    { label: "HIGH",     dot: "bg-orange-400", chip: "border-orange-400/30 bg-orange-400/10 text-orange-400" },
  warning:  { label: "MEDIUM",   dot: "bg-caWarning",  chip: "border-caWarning/30 bg-caWarning/10 text-caWarning"    },
  info:     { label: "INFO",     dot: "bg-caInfo",     chip: "border-caInfo/30 bg-caInfo/10 text-caInfo"             },
};

const VERDICT: Record<string, { label: string; classes: string }> = {
  REQUEST_CHANGES: { label: "Merge bloqué",         classes: "border-caDanger/30  bg-caDanger/10  text-caDanger"  },
  COMMENT:         { label: "Merge avec précaution", classes: "border-caWarning/30 bg-caWarning/10 text-caWarning" },
  APPROVE:         { label: "Merge autorisé",        classes: "border-caSuccess/30 bg-caSuccess/10 text-caSuccess" },
};

const SEV_ORDER: Record<string, number> = { critical: 0, error: 1, warning: 2, info: 3 };

// ── Confirmation modal ────────────────────────────────────────────────────────

function ConfirmModal({
  finding, headRef, onConfirm, onCancel,
}: {
  finding:   ReviewFinding;
  headRef:   string;
  onConfirm: () => void;
  onCancel:  () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div className="mx-4 w-full max-w-sm rounded-2xl border border-caBorder bg-caSurface p-5 shadow-2xl">
        <div className="mb-3 flex items-center gap-2">
          <AlertTriangle size={15} className="text-caWarning" />
          <span className="text-[11px] font-black uppercase tracking-widest text-slate-300">
            Confirmer le commit
          </span>
        </div>

        <p className="mb-1 text-[11px] text-slate-400">
          Ce fix sera commité directement sur la branche :
        </p>
        <p className="mb-3 rounded-lg bg-caBg px-3 py-1.5 font-mono text-[11px] text-caPrimary">
          {headRef}
        </p>

        <p className="mb-1 text-[10px] text-slate-500">Fichier :</p>
        <p className="mb-4 truncate font-mono text-[10px] text-slate-400">{finding.file}</p>

        <div className="flex gap-2">
          <button
            onClick={onCancel}
            className="flex-1 rounded-xl border border-caBorder bg-caSurface2 py-2 text-[11px] font-bold text-slate-400 hover:text-slate-200"
          >
            Annuler
          </button>
          <button
            onClick={onConfirm}
            className="flex-1 rounded-xl bg-caPrimary py-2 text-[11px] font-black text-white hover:brightness-110"
          >
            Committer
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Diff view ─────────────────────────────────────────────────────────────────

function DiffView({ currentCode, fixedCode }: { currentCode: string; fixedCode: string }) {
  const removed = currentCode.split("\n");
  const added   = fixedCode.split("\n");

  return (
    <div className="overflow-x-auto rounded-lg border border-caBorder bg-caBg font-mono text-[10px] leading-relaxed">
      {removed.map((line, i) => (
        <div key={`r${i}`} className="flex bg-caDanger/10 px-3 py-px">
          <span className="mr-3 w-3 flex-shrink-0 select-none text-caDanger/50">−</span>
          <span className="text-caDanger/80">{line}</span>
        </div>
      ))}
      {added.map((line, i) => (
        <div key={`a${i}`} className="flex bg-caSuccess/10 px-3 py-px">
          <span className="mr-3 w-3 flex-shrink-0 select-none text-caSuccess/50">+</span>
          <span className="text-caSuccess/90">{line}</span>
        </div>
      ))}
    </div>
  );
}

// ── Severity chip ─────────────────────────────────────────────────────────────

function SeverityChip({ sev }: { sev: string }) {
  const cfg = SEV[sev] ?? SEV.info;
  return (
    <span className={`flex items-center gap-1 rounded-full border px-2 py-0.5 text-[9px] font-black uppercase tracking-wider ${cfg.chip}`}>
      <span className={`inline-block h-1.5 w-1.5 rounded-full ${cfg.dot}`} />
      {cfg.label}
    </span>
  );
}

// ── Score breakdown popover ───────────────────────────────────────────────────

function ScoreBreakdown({ breakdown }: { breakdown: Record<string, number> }) {
  const [open, setOpen] = useState(false);
  const axes = [
    { key: "security",        label: "Sécurité",      color: "bg-caDanger"  },
    { key: "quality",         label: "Qualité",        color: "bg-caInfo"    },
    { key: "performance",     label: "Performance",    color: "bg-caWarning" },
    { key: "maintainability", label: "Maintenabilité", color: "bg-caPrimary" },
  ];

  return (
    <div className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-1 text-[10px] text-slate-500 hover:text-slate-300"
        title="Voir le détail du score"
      >
        <Info size={11} />
        détail
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute bottom-7 right-0 z-50 w-52 rounded-2xl border border-caBorder bg-caSurface p-3 shadow-2xl">
            <p className="mb-2 text-[9px] font-black uppercase tracking-widest text-slate-500">
              Score par axe (0–10)
            </p>
            <div className="flex flex-col gap-2">
              {axes.map(({ key, label, color }) => {
                const val = breakdown[key] ?? 10;
                return (
                  <div key={key}>
                    <div className="mb-0.5 flex justify-between text-[9px]">
                      <span className="text-slate-400">{label}</span>
                      <span className="font-mono text-slate-300">{val}/10</span>
                    </div>
                    <div className="h-1 w-full overflow-hidden rounded-full bg-caSurface2">
                      <div className={`h-full rounded-full ${color} opacity-80`} style={{ width: `${val * 10}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="mt-2 text-[8px] text-slate-600">10 = parfait · 0 = critique</p>
          </div>
        </>
      )}
    </div>
  );
}

// ── Finding card ──────────────────────────────────────────────────────────────

function FindingCard({
  finding, prNumber, headRef, prUrl,
}: {
  finding:  ReviewFinding;
  prNumber: number;
  headRef:  string;
  prUrl:    string;
}) {
  const { applyFinding, applyingSuggestions } = useGitCloudStore();
  const [expanded, setExpanded]     = useState(false);
  const [confirming, setConfirming] = useState(false);

  const key   = `${prNumber}:${finding.file}:${finding.line}`;
  const state = applyingSuggestions[key];

  const isLoading = state === "loading";
  const isDone    = typeof state === "object" && "commit_url" in state;
  const isError   = typeof state === "object" && "message" in state;
  const canApply  = finding.in_diff && !!finding.fixed_code;

  function handleApply() {
    setConfirming(false);
    void applyFinding(prNumber, finding, headRef);
  }

  return (
    <>
      {confirming && (
        <ConfirmModal
          finding={finding}
          headRef={headRef}
          onConfirm={handleApply}
          onCancel={() => setConfirming(false)}
        />
      )}

      <div className="rounded-xl border border-caBorder bg-caSurface2">
        {/* Header */}
        <div className="flex items-start gap-3 px-3 py-2.5">
          <div className="mt-0.5 flex-shrink-0">
            <SeverityChip sev={finding.severity} />
          </div>

          <div className="min-w-0 flex-1">
            <p className="truncate text-[11px] font-bold text-slate-200">{finding.title}</p>
            <p className="mt-0.5 text-[10px] leading-relaxed text-slate-400">{finding.message}</p>
            {finding.rule && (
              <span className="mt-1 inline-block rounded bg-caSurface px-1.5 py-0.5 text-[9px] font-mono text-slate-500">
                {finding.rule}
              </span>
            )}
          </div>

          <div className="flex flex-shrink-0 items-center gap-2">
            {finding.line && (
              <span className="text-[9px] font-mono text-slate-600">L{finding.line}</span>
            )}
            {canApply && (
              <button
                onClick={() => setExpanded((e) => !e)}
                className="text-slate-500 hover:text-slate-300"
                title="Voir la suggestion"
              >
                {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              </button>
            )}
          </div>
        </div>

        {/* Diff + actions */}
        {canApply && expanded && (
          <div className="border-t border-caBorder px-3 pb-3 pt-2">
            <p className="mb-1.5 text-[9px] font-black uppercase tracking-widest text-slate-500">
              Diff suggéré
            </p>

            <DiffView currentCode={finding.current_code} fixedCode={finding.fixed_code} />

            <div className="mt-2.5 flex flex-wrap items-start gap-2">
              {/* Idle */}
              {!state && (
                <button
                  onClick={() => setConfirming(true)}
                  className="flex items-center gap-1.5 rounded-lg border border-caPrimary/40 bg-caPrimary/10 px-3 py-1.5 text-[10px] font-black text-caPrimary hover:bg-caPrimary/20"
                >
                  <GitCommit size={11} />
                  Appliquer
                </button>
              )}

              {/* Loading */}
              {isLoading && (
                <span className="flex items-center gap-1.5 text-[10px] text-slate-400">
                  <Loader2 size={11} className="animate-spin" />
                  Commit en cours…
                </span>
              )}

              {/* Done */}
              {isDone && (
                <div className="flex flex-col gap-0.5">
                  <span className="flex items-center gap-1.5 text-[10px] text-caSuccess">
                    <CheckCircle2 size={11} />
                    Appliqué sur&nbsp;
                    <span className="font-mono">{(state as ApplyStateDone).branch}</span>
                  </span>
                  {(state as ApplyStateDone).commit_url && (
                    <a
                      href={(state as ApplyStateDone).commit_url}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center gap-1 text-[9px] text-caInfo hover:underline"
                    >
                      <ExternalLink size={9} />
                      Voir le commit · Annuler : git revert &lt;sha&gt;
                    </a>
                  )}
                </div>
              )}

              {/* Error */}
              {isError && (
                <div className="flex flex-col gap-1">
                  <span className="flex items-center gap-1.5 text-[10px] text-caDanger">
                    <XCircle size={11} />
                    Échec du commit
                  </span>
                  <span className="text-[9px] leading-relaxed text-slate-500">
                    {(state as ApplyStateError).message}
                  </span>
                  <button
                    onClick={() => setConfirming(true)}
                    className="flex items-center gap-1 text-[9px] text-slate-400 hover:text-slate-200"
                  >
                    <RotateCcw size={9} />
                    Réessayer
                  </button>
                </div>
              )}

              <a
                href={`${prUrl}/files`}
                target="_blank"
                rel="noreferrer"
                className="ml-auto flex items-center gap-1 text-[10px] text-caInfo hover:underline"
              >
                <ExternalLink size={10} />
                Voir sur GitHub
              </a>
            </div>
          </div>
        )}

        {/* Hint (no fix) */}
        {!canApply && finding.hint && (
          <div className="border-t border-caBorder px-3 py-2">
            <p className="text-[10px] text-slate-500">
              <span className="text-caInfo">💡</span> {finding.hint}
            </p>
          </div>
        )}
      </div>
    </>
  );
}

// ── File section ──────────────────────────────────────────────────────────────

function FileSection({
  file, findings, prNumber, headRef, prUrl,
}: {
  file:     string;
  findings: ReviewFinding[];
  prNumber: number;
  headRef:  string;
  prUrl:    string;
}) {
  const [open, setOpen] = useState(true);
  const maxSev =
    findings.some((f) => f.severity === "critical") ? "critical" :
    findings.some((f) => f.severity === "error")    ? "error"    :
    findings.some((f) => f.severity === "warning")  ? "warning"  : "info";
  const dot = SEV[maxSev]?.dot ?? "bg-caInfo";

  return (
    <div className="rounded-2xl border border-caBorder bg-caSurface">
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-2 px-4 py-3 text-left hover:bg-caSurface2/40"
      >
        <span className={`h-2 w-2 flex-shrink-0 rounded-full ${dot}`} />
        <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-slate-300">{file}</span>
        <span className="text-[10px] text-slate-600">{findings.length} issue{findings.length > 1 ? "s" : ""}</span>
        {open ? <ChevronDown size={12} className="text-slate-500" /> : <ChevronRight size={12} className="text-slate-500" />}
      </button>

      {open && (
        <div className="flex flex-col gap-2 border-t border-caBorder px-3 pb-3 pt-2">
          {findings.map((f, i) => (
            <FindingCard key={i} finding={f} prNumber={prNumber} headRef={headRef} prUrl={prUrl} />
          ))}
        </div>
      )}
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

export function ReviewTab({ prNumber, pr }: { prNumber: number; pr: PrListItem }) {
  const { reports, loading, runReview, detailLoaded } = useGitCloudStore();
  const data      = reports[prNumber]?.review;
  const isLoading = loading[prNumber]?.review ?? false;

  const prReport       = data?.pr_report as Record<string, unknown> | undefined;
  const findings       = (prReport?.findings        ?? []) as ReviewFinding[];
  const verdict        = (prReport?.verdict         ?? "") as string;
  const score          = (prReport?.score           ?? 0)  as number;
  const scoreBreakdown = (prReport?.score_breakdown ?? {}) as Record<string, number>;
  const critical       = (prReport?.critical        ?? 0)  as number;
  const high           = (prReport?.high            ?? 0)  as number;
  const medium         = (prReport?.medium          ?? 0)  as number;
  const headRef        = (prReport?.head_ref        ?? pr.head) as string;
  const inlineCount    = (prReport?.inline_count    ?? 0)  as number;

  const byFile = findings.reduce<Record<string, ReviewFinding[]>>((acc, f) => {
    const k = f.file || "unknown";
    (acc[k] = acc[k] ?? []).push(f);
    return acc;
  }, {});

  const sortedFiles = Object.keys(byFile).sort((a, b) => {
    const rankA = Math.min(...byFile[a].map((f) => SEV_ORDER[f.severity] ?? 9));
    const rankB = Math.min(...byFile[b].map((f) => SEV_ORDER[f.severity] ?? 9));
    return rankA - rankB;
  });

  const verdictCfg = VERDICT[verdict];

  // Empty PR — no commits / no files changed. The backend still returns an
  // APPROVE verdict ("nothing wrong with nothing"), which is misleading next
  // to a BLOCKED readiness. Suppress the green verdict and show a neutral note.
  // Only trust changed_files once the authoritative PR detail has loaded — the
  // list endpoint reports 0 for every PR, which would falsely flag real PRs.
  const isEmptyPr =
    (detailLoaded[prNumber] ?? false) &&
    pr.changed_files === 0 &&
    findings.length === 0;

  return (
    <div className="flex flex-col gap-5 p-5">

      {/* Empty PR — nothing to review */}
      {data && isEmptyPr && (
        <div className="flex items-start gap-3 rounded-2xl border border-caBorder bg-caSurface px-4 py-3.5">
          <Info size={16} className="mt-0.5 flex-shrink-0 text-slate-500" />
          <div>
            <p className="text-[11px] font-black text-slate-300">Aucun fichier à analyser</p>
            <p className="mt-0.5 text-[10px] leading-relaxed text-slate-500">
              PR #{prNumber} ne contient aucun changement ({pr.commits} commit{pr.commits !== 1 ? "s" : ""},
              {" "}{pr.changed_files} fichier modifié). Le verdict de review ne s'applique pas tant
              qu'aucun code n'est poussé — consultez l'onglet <span className="font-bold text-slate-400">Readiness</span> pour
              l'état réel de la PR.
            </p>
          </div>
        </div>
      )}

      {/* Stats bar */}
      {data && verdictCfg && !isEmptyPr && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-caBorder bg-caSurface px-4 py-3">
          <span className={`rounded-full border px-2.5 py-1 text-[10px] font-black uppercase tracking-wider ${verdictCfg.classes}`}>
            {verdictCfg.label}
          </span>
          {critical > 0 && (
            <span className="rounded-full border border-caDanger/30 bg-caDanger/10 px-2 py-0.5 text-[10px] font-bold text-caDanger">
              {critical} critical
            </span>
          )}
          {high > 0 && (
            <span className="rounded-full border border-orange-400/30 bg-orange-400/10 px-2 py-0.5 text-[10px] font-bold text-orange-400">
              {high} high
            </span>
          )}
          {medium > 0 && (
            <span className="rounded-full border border-caWarning/30 bg-caWarning/10 px-2 py-0.5 text-[10px] font-bold text-caWarning">
              {medium} medium
            </span>
          )}
          <div className="ml-auto flex items-center gap-2">
            <span className="text-[10px] text-slate-500">
              score {score.toFixed(0)}
              {inlineCount > 0 && ` · ${inlineCount} inline comment${inlineCount > 1 ? "s" : ""} sur GitHub`}
            </span>
            {Object.keys(scoreBreakdown).length > 0 && (
              <ScoreBreakdown breakdown={scoreBreakdown} />
            )}
          </div>
        </div>
      )}

      {/* Findings per file */}
      {findings.length > 0 && sortedFiles.map((file) => (
        <FileSection
          key={file}
          file={file}
          findings={byFile[file]}
          prNumber={prNumber}
          headRef={headRef}
          prUrl={pr.html_url}
        />
      ))}

      {/* Markdown fallback */}
      {data && findings.length === 0 && !isEmptyPr && data.response && (
        <div className="rounded-2xl border border-caBorder bg-caSurface">
          <div className="flex items-center gap-2 border-b border-caBorder px-4 py-3">
            <Bot size={13} className="text-caPrimary" />
            <span className="text-[10px] font-black uppercase tracking-[0.2em] text-slate-400">
              AI Code Review
            </span>
          </div>
          <div className="p-4">
            <MarkdownMessage content={data.response} />
          </div>
        </div>
      )}

      {/* Errors */}
      {data?.errors && data.errors.length > 0 && (
        <div className="rounded-2xl border border-caDanger/30 bg-caDanger/10 p-4">
          <p className="mb-2 text-[10px] font-black uppercase tracking-widest text-caDanger">Errors</p>
          {data.errors.map((e, i) => (
            <p key={i} className="text-xs text-slate-300">{e}</p>
          ))}
        </div>
      )}

      {/* Loading */}
      {isLoading && (
        <div className="flex items-center gap-3 rounded-2xl border border-caBorder bg-caSurface p-5">
          <Loader2 size={16} className="animate-spin text-caPrimary" />
          <span className="text-sm text-slate-400">Running AI code review…</span>
        </div>
      )}

      {/* Empty CTA */}
      {!data && !isLoading && (
        <div className="flex flex-col items-center gap-4 rounded-2xl border border-caBorder bg-caSurface py-12 text-center">
          <Bot size={36} className="text-slate-700" />
          <div>
            <p className="text-sm font-bold text-slate-300">AI Code Review</p>
            <p className="mt-1 max-w-xs text-xs text-slate-500">
              Analyse ligne par ligne — sécurité, logique, performance —
              avec fixes committables directement depuis le dashboard.
            </p>
          </div>
          <button
            onClick={() => void runReview(prNumber)}
            className="flex items-center gap-2 rounded-xl bg-caPrimary px-6 py-2.5 text-sm font-black text-white hover:brightness-110"
          >
            <Play size={14} />
            Run AI Review
          </button>
        </div>
      )}

      {/* Action bar */}
      {data && (
        <div className="flex items-center gap-3">
          <button
            onClick={() => void runReview(prNumber)}
            disabled={isLoading}
            className="flex items-center gap-1.5 rounded-xl border border-caBorder bg-caSurface2 px-4 py-2 text-xs font-bold text-slate-300 hover:border-caPrimary/40 disabled:opacity-50"
          >
            {isLoading ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
            Re-run
          </button>
          <a
            href={`${pr.html_url}/files`}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-1.5 rounded-xl border border-caInfo/30 bg-caInfo/10 px-4 py-2 text-xs font-bold text-caInfo hover:bg-caInfo/20"
          >
            <Send size={12} />
            Voir sur GitHub
          </a>
        </div>
      )}
    </div>
  );
}
