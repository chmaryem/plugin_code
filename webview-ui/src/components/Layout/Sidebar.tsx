import type { ComponentType } from "react";
import {
  Bot,
  Eye,
  GitBranch,
  History,
  Lightbulb,
  LogOut,
  Rocket,
  Settings,
  TestTube2,
  Zap,
} from "lucide-react";
import { useUiStore, type AppPage } from "../../store/uiStore";
import { useAuthStore } from "../../store/authStore";
import { useCicdStore } from "../../store/cicdStore";

const navItems: Array<{
  page: AppPage;
  label: string;
  description: string;
  icon: ComponentType<{ size?: number; className?: string }>;
}> = [
  {
    page: "assistant",
    label: "ChatAgent",
    description: "Main interface",
    icon: Bot,
  },
  {
    page: "cicd",
    label: "CI/CD",
    description: "Pipeline intelligence",
    icon: Rocket,
  },
  {
    page: "git",
    label: "Smart Git",
    description: "Commit risk",
    icon: GitBranch,
  },
  {
    page: "watch",
    label: "Watch",
    description: "Local module",
    icon: Eye,
  },
  {
    page: "tests",
    label: "Tests",
    description: "Generation",
    icon: TestTube2,
  },
  {
    page: "proactive",
    label: "Proactive",
    description: "Suggestions",
    icon: Lightbulb,
  },
  {
    page: "history",
    label: "History",
    description: "Memory",
    icon: History,
  },
  {
    page: "settings",
    label: "Settings",
    description: "Config",
    icon: Settings,
  },
];

export function Sidebar() {
  const activePage = useUiStore((state) => state.activePage);
  const setActivePage = useUiStore((state) => state.setActivePage);
  const logout = useAuthStore((state) => state.logout);
  const user = useAuthStore((state) => state.user);
  const userName = user?.name || "—";
  const role = user?.role || "Developer";
  const { globalScore, verdict, pipelineDeclared } = useCicdStore();

  return (
    <aside className="flex w-72 shrink-0 flex-col border-r border-caBorder bg-caSurface">
      <div className="border-b border-caBorder p-4">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-caPrimary to-cyan-400 text-white shadow-lg shadow-caPrimary/20">
            <Zap size={22} />
          </div>

          <div>
            <div className="text-sm font-black text-white">
              Code Auditor AI
            </div>
            <div className="text-xs text-slate-400">
              Intelligent Dev Dashboard
            </div>
          </div>
        </div>

        <div className="mt-4 rounded-2xl border border-caBorder bg-caBg p-3">
          <div className="text-[10px] font-bold uppercase tracking-widest text-slate-500">
            CI/CD State
          </div>

          <div className="mt-2 flex items-center justify-between">
            <span className="text-sm font-black text-white">
              {pipelineDeclared ? verdict : "NO PIPELINE"}
            </span>

            <span className="text-sm font-black text-caWarning">
              {globalScore}/100
            </span>
          </div>
        </div>
      </div>

      <nav className="flex-1 space-y-1 overflow-auto p-3">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activePage === item.page;

          return (
            <button
              key={item.page}
              onClick={() => {
  if (item.page === "watch") {
    window.open("/watch-plugin", "_blank", "noopener,noreferrer");
    return;
  }

  setActivePage(item.page);
}}
              className={[
                "flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left text-sm transition",
                active
                  ? "bg-caPrimary text-white shadow-lg shadow-caPrimary/15"
                  : "text-slate-300 hover:bg-caSurface2 hover:text-white",
              ].join(" ")}
            >
              <Icon size={18} />

              <span className="min-w-0 flex-1">
                <span className="block font-bold">{item.label}</span>
                <span
                  className={
                    active
                      ? "block text-[11px] text-white/70"
                      : "block text-[11px] text-slate-500"
                  }
                >
                  {item.description}
                </span>
              </span>
            </button>
          );
        })}
      </nav>

      <div className="border-t border-caBorder p-3">
        <div className="rounded-2xl bg-caBg p-3">
          <div className="text-xs font-bold text-white">{userName}</div>
          <div className="mt-1 text-xs text-slate-500">
            {role} · logged in
          </div>

          <button
            onClick={logout}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-caBorder bg-caSurface px-3 py-2 text-xs font-bold text-slate-300 hover:border-caDanger/40 hover:text-caDanger"
          >
            <LogOut size={14} />
            Logout
          </button>
        </div>
      </div>
    </aside>
  );
}