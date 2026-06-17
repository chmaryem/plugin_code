import { GitBranch, Radio, Settings, UserRound } from "lucide-react";
import { useUiStore } from "../../store/uiStore";
import { useAuthStore } from "../../store/authStore";
import { useCicdStore } from "../../store/cicdStore";

export function TopBar() {
  const setActivePage = useUiStore((state) => state.setActivePage);
  const userName = useAuthStore((state) => state.user?.name || "—");
  const { repoName, branch, pipelineDeclared, verdict } = useCicdStore();

  return (
    <header className="flex h-16 items-center justify-between border-b border-caBorder bg-caSurface px-4">
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-caPrimary/15 text-caPrimary">
          <Radio size={20} />
        </div>

        <div className="min-w-0">
          <h1 className="truncate text-sm font-black text-white">
            {repoName || "Code Auditor AI"}
          </h1>

          <p className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <GitBranch size={13} />
            {branch}
            <span>·</span>
            <span>{pipelineDeclared ? verdict : "No pipeline declared"}</span>
          </p>
        </div>
      </div>

      <div className="flex items-center gap-3">
        <button
          onClick={() => setActivePage("assistant")}
          className="hidden rounded-full border border-caPrimary/40 bg-caPrimary/10 px-3 py-1.5 text-xs font-bold text-caInfo hover:bg-caPrimary/20 md:block"
        >
          Chat main interface
        </button>

        <div className="hidden items-center gap-2 rounded-full border border-caBorder bg-caBg px-3 py-1.5 text-xs text-slate-300 lg:flex">
          <UserRound size={14} />
          {userName}
        </div>

        <button
          className="rounded-xl p-2 text-slate-300 hover:bg-caSurface2 hover:text-white"
          onClick={() => setActivePage("settings")}
          title="Settings"
        >
          <Settings size={18} />
        </button>
      </div>
    </header>
  );
}