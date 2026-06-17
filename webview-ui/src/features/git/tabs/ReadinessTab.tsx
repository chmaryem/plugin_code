import { Loader2, Play, RefreshCw, ShieldCheck } from "lucide-react";
import { MarkdownMessage } from "../../chat/MarkdownMessage";
import { useGitCloudStore } from "../../../store/gitCloudStore";

function ScoreRing({ score }: { score: number }) {
  const color =
    score >= 80 ? "#10B981" :
    score >= 50 ? "#FBBF24" :
    "#F43F5E";
  const label =
    score >= 80 ? "READY" :
    score >= 50 ? "CAUTION" :
    "BLOCKED";
  const labelColor =
    score >= 80 ? "text-caSuccess" :
    score >= 50 ? "text-caWarning" :
    "text-caDanger";
  const borderColor =
    score >= 80 ? "border-caSuccess/30 bg-caSuccess/5" :
    score >= 50 ? "border-caWarning/30 bg-caWarning/5" :
    "border-caDanger/30 bg-caDanger/5";

  const r = 36;
  const circ = 2 * Math.PI * r;
  const dash = circ * (score / 100);

  return (
    <div className={`flex items-center gap-6 rounded-2xl border p-5 ${borderColor}`}>
      <div className="relative flex h-24 w-24 shrink-0 items-center justify-center">
        <svg className="absolute inset-0 -rotate-90" viewBox="0 0 96 96">
          <circle cx="48" cy="48" r={r} strokeWidth="6" stroke="#2B3454" fill="none" />
          <circle
            cx="48" cy="48" r={r} strokeWidth="6" fill="none"
            stroke={color}
            strokeDasharray={`${dash} ${circ}`}
            strokeLinecap="round"
          />
        </svg>
        <span className="text-2xl font-black text-white">{score}</span>
      </div>
      <div>
        <p className={`text-lg font-black ${labelColor}`}>{label}</p>
        <p className="mt-1 text-xs text-slate-500">Merge readiness score</p>
        <div className="mt-3 h-1 w-32 overflow-hidden rounded-full bg-caBorder">
          <div className="h-full rounded-full" style={{ width: `${score}%`, backgroundColor: color }} />
        </div>
      </div>
    </div>
  );
}

function deriveScore(report: Record<string, unknown>): number | undefined {
  if (!report.success) return undefined;
  if (typeof report.score === "number") return report.score;
  // Derive from individual checks (mergeable 40 + ci_pass 35 + reviews_approved 25)
  let s = 0;
  if (report.mergeable === true) s += 40;
  if (report.ci_pass === true) s += 35;
  if (report.reviews_approved === true) s += 25;
  return s;
}

export function ReadinessTab({ prNumber }: { prNumber: number }) {
  const { reports, loading, runReadiness } = useGitCloudStore();
  const data = reports[prNumber]?.readiness;
  const isLoading = loading[prNumber]?.readiness ?? false;

  const readinessReport = (data?.readiness_report ?? {}) as Record<string, unknown>;
  const score = data ? deriveScore(readinessReport) : undefined;
  const confidence = typeof data?.confidence === "number" ? Math.round(data.confidence * 100) : undefined;

  const ready = readinessReport.ready;

  return (
    <div className="flex flex-col gap-5 p-5">
      {/* Merge status chips */}
      {readinessReport.success === true && (
        <div className="flex flex-wrap items-center gap-2">
          <span className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-black ${
            ready ? "border-caSuccess/40 bg-caSuccess/10 text-caSuccess" : "border-caDanger/40 bg-caDanger/10 text-caDanger"
          }`}>
            {ready ? "✓ READY TO MERGE" : "✗ NOT READY"}
          </span>
          {readinessReport.mergeable === false && (
            <span className="rounded-full border border-caDanger/30 bg-caDanger/10 px-2.5 py-0.5 text-[10px] text-caDanger">Conflicts</span>
          )}
          {readinessReport.ci_pass === false && (
            <span className="rounded-full border border-caWarning/30 bg-caWarning/10 px-2.5 py-0.5 text-[10px] text-caWarning">CI failing</span>
          )}
          {readinessReport.reviews_approved === false && (
            <span className="rounded-full border border-slate-600/30 bg-slate-700/20 px-2.5 py-0.5 text-[10px] text-slate-400">No approval</span>
          )}
        </div>
      )}

      {/* Score */}
      {score !== undefined && <ScoreRing score={score} />}

      {/* Confidence bar */}
      {confidence !== undefined && (
        <div className="flex items-center gap-3">
          <span className="w-20 shrink-0 text-[10px] text-slate-500">AI confidence</span>
          <div className="flex-1 h-1.5 overflow-hidden rounded-full bg-caBorder">
            <div className="h-full rounded-full bg-caPrimary" style={{ width: `${confidence}%` }} />
          </div>
          <span className="text-[10px] font-bold text-slate-400">{confidence}%</span>
        </div>
      )}

      {/* AI Analysis */}
      {data?.response && (
        <div className="rounded-2xl border border-caBorder bg-caSurface">
          <div className="flex items-center gap-2 border-b border-caBorder px-4 py-3">
            <ShieldCheck size={13} className="text-caPrimary" />
            <span className="text-[10px] font-black uppercase tracking-[0.2em] text-slate-400">
              AI Readiness Analysis
            </span>
            {data.elapsed_seconds !== undefined && (
              <span className="ml-auto text-[10px] text-slate-600">
                {data.elapsed_seconds.toFixed(1)}s
              </span>
            )}
          </div>
          <div className="p-4">
            <MarkdownMessage content={data.response} />
          </div>
        </div>
      )}

      {/* Errors */}
      {data?.errors && data.errors.length > 0 && (
        <div className="rounded-2xl border border-caDanger/30 bg-caDanger/10 p-4">
          <p className="mb-2 text-[10px] font-black uppercase tracking-widest text-caDanger">
            Errors
          </p>
          {data.errors.map((e, i) => (
            <p key={i} className="text-xs text-slate-300">{e}</p>
          ))}
        </div>
      )}

      {/* Empty / CTA */}
      {!data && !isLoading && (
        <div className="flex flex-col items-center gap-4 rounded-2xl border border-caBorder bg-caSurface py-12 text-center">
          <ShieldCheck size={36} className="text-slate-700" />
          <div>
            <p className="text-sm font-bold text-slate-300">Readiness Check</p>
            <p className="mt-1 max-w-xs text-xs text-slate-500">
              Analyze CI checks, merge conflicts, open reviews, and code quality to determine if
              this PR is ready to merge.
            </p>
          </div>
          <button
            onClick={() => void runReadiness(prNumber)}
            className="flex items-center gap-2 rounded-xl bg-caPrimary px-6 py-2.5 text-sm font-black text-white hover:brightness-110"
          >
            <Play size={14} />
            Run Readiness Check
          </button>
        </div>
      )}

      {isLoading && (
        <div className="flex items-center gap-3 rounded-2xl border border-caBorder bg-caSurface p-5">
          <Loader2 size={16} className="animate-spin text-caPrimary" />
          <span className="text-sm text-slate-400">Analyzing merge readiness…</span>
        </div>
      )}

      {/* Re-run */}
      {data && (
        <button
          onClick={() => void runReadiness(prNumber)}
          disabled={isLoading}
          className="flex items-center gap-1.5 self-start rounded-xl border border-caBorder bg-caSurface2 px-4 py-2 text-xs font-bold text-slate-300 hover:border-caPrimary/40 disabled:opacity-50"
        >
          {isLoading ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
          Re-run
        </button>
      )}
    </div>
  );
}
