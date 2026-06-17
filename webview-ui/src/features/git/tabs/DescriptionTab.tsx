import { useState } from "react";
import { Loader2, Play, RefreshCw, Copy, Check, ExternalLink, FileText } from "lucide-react";
import { MarkdownMessage } from "../../chat/MarkdownMessage";
import { useGitCloudStore } from "../../../store/gitCloudStore";
import type { PrListItem, GitApiResponse } from "../../../api/gitApi";

function extractDescription(data: GitApiResponse | undefined): string {
  if (!data) return "";
  const desc = data.pr_description;
  if (desc) {
    const body = desc.body ?? desc.description ?? desc.text;
    if (typeof body === "string" && body.trim()) return body;
  }
  return data.response ?? "";
}

export function DescriptionTab({ prNumber, pr }: { prNumber: number; pr: PrListItem }) {
  const { reports, loading, runDescription } = useGitCloudStore();
  const [copied, setCopied] = useState(false);
  const data = reports[prNumber]?.description;
  const isLoading = loading[prNumber]?.description ?? false;
  const text = extractDescription(data);

  const copy = async () => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard blocked in some environments */
    }
  };

  return (
    <div className="flex flex-col gap-5 p-5">
      {/* Description content */}
      {text && (
        <>
          <div className="rounded-2xl border border-caBorder bg-caSurface">
            {/* Toolbar */}
            <div className="flex items-center justify-between border-b border-caBorder px-4 py-3">
              <div className="flex items-center gap-2">
                <FileText size={13} className="text-caPrimary" />
                <span className="text-[10px] font-black uppercase tracking-[0.2em] text-slate-400">
                  Generated Description
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={copy}
                  className="flex items-center gap-1.5 rounded-lg border border-caBorder bg-caSurface2 px-2.5 py-1 text-[10px] font-bold text-slate-300 hover:border-caPrimary/40"
                >
                  {copied ? (
                    <Check size={10} className="text-caSuccess" />
                  ) : (
                    <Copy size={10} />
                  )}
                  {copied ? "Copied!" : "Copy"}
                </button>
                <a
                  href={pr.html_url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-1.5 rounded-lg border border-caInfo/30 bg-caInfo/10 px-2.5 py-1 text-[10px] font-bold text-caInfo hover:bg-caInfo/20"
                >
                  <ExternalLink size={10} />
                  Apply on GitHub
                </a>
              </div>
            </div>

            {/* Content */}
            <div className="p-4">
              <MarkdownMessage content={text} />
            </div>
          </div>

          {/* Meta */}
          {data?.elapsed_seconds !== undefined && (
            <p className="text-[10px] text-slate-600">
              Generated in {data.elapsed_seconds.toFixed(1)}s
              {data.confidence !== undefined && (
                <> · {Math.round(data.confidence * 100)}% confidence</>
              )}
            </p>
          )}

          {/* Re-generate */}
          <button
            onClick={() => void runDescription(prNumber)}
            disabled={isLoading}
            className="flex items-center gap-1.5 self-start rounded-xl border border-caBorder bg-caSurface2 px-4 py-2 text-xs font-bold text-slate-300 hover:border-caPrimary/40 disabled:opacity-50"
          >
            {isLoading ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
            Regenerate
          </button>
        </>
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

      {/* Loading */}
      {isLoading && (
        <div className="flex items-center gap-3 rounded-2xl border border-caBorder bg-caSurface p-5">
          <Loader2 size={16} className="animate-spin text-caPrimary" />
          <span className="text-sm text-slate-400">Generating PR description…</span>
        </div>
      )}

      {/* Empty / CTA */}
      {!text && !isLoading && (
        <div className="flex flex-col items-center gap-4 rounded-2xl border border-caBorder bg-caSurface py-12 text-center">
          <FileText size={36} className="text-slate-700" />
          <div>
            <p className="text-sm font-bold text-slate-300">AI PR Description</p>
            <p className="mt-1 max-w-xs text-xs text-slate-500">
              Generate a professional, structured PR description from the diff and commit history.
              Copy it or apply it directly on GitHub.
            </p>
          </div>
          <button
            onClick={() => void runDescription(prNumber)}
            className="flex items-center gap-2 rounded-xl bg-caPrimary px-6 py-2.5 text-sm font-black text-white hover:brightness-110"
          >
            <Play size={14} />
            Generate Description
          </button>
        </div>
      )}
    </div>
  );
}
