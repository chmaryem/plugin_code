import { Bot, GitPullRequest, Zap } from "lucide-react";
import { useUiStore } from "../../../store/uiStore";

export function EmptyHistoryState() {
  const setPage = useUiStore((s) => s.setActivePage);

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-6 p-12 text-center">
      <div className="grid h-16 w-16 place-items-center rounded-2xl border border-caBorder bg-caSurface2 text-slate-500">
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
          <path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2" />
          <rect x="9" y="3" width="6" height="4" rx="1" />
          <line x1="9" y1="12" x2="15" y2="12" />
          <line x1="9" y1="16" x2="13" y2="16" />
        </svg>
      </div>

      <div className="max-w-sm">
        <p className="text-base font-bold text-white">No dashboard history yet</p>
        <p className="mt-2 text-sm leading-6 text-slate-400">
          Your conversations, CI/CD analyses, Git/PR reviews and applied fixes will
          appear here as you use the dashboard.
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-3">
        <button
          onClick={() => setPage("assistant")}
          className="flex items-center gap-2 rounded-xl border border-caBorder bg-caSurface px-4 py-2.5 text-sm font-semibold text-slate-200 transition hover:border-caPrimary/50 hover:text-caPrimary"
        >
          <Bot size={15} />
          Open ChatAgent
        </button>
        <button
          onClick={() => setPage("cicd")}
          className="flex items-center gap-2 rounded-xl border border-caBorder bg-caSurface px-4 py-2.5 text-sm font-semibold text-slate-200 transition hover:border-caPrimary/50 hover:text-caPrimary"
        >
          <Zap size={15} />
          Analyze CI/CD
        </button>
        <button
          onClick={() => setPage("git")}
          className="flex items-center gap-2 rounded-xl border border-caBorder bg-caSurface px-4 py-2.5 text-sm font-semibold text-slate-200 transition hover:border-caPrimary/50 hover:text-caPrimary"
        >
          <GitPullRequest size={15} />
          Open Smart Git
        </button>
      </div>
    </div>
  );
}
