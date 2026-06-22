import type { ComponentType } from "react";
import {
  Bot,
  ExternalLink,
  Eye,
  GitBranch,
  History,
  Lightbulb,
  Rocket,
  TestTube2,
  Zap,
} from "lucide-react";
import { useUiStore, type AppPage } from "../../store/uiStore";
import { UserMenu } from "./UserMenu";

// ── Nav items ─────────────────────────────────────────────────────────────────

interface NavItemDef {
  page: AppPage;
  label: string;
  description: string;
  icon: ComponentType<{ size?: number; className?: string }>;
  external?: boolean;
  soon?: boolean;
}

const NAV_ITEMS: NavItemDef[] = [
  { page: "assistant",  label: "ChatAgent",  description: "Main interface",        icon: Bot },
  { page: "cicd",       label: "CI/CD",      description: "Pipeline intelligence", icon: Rocket },
  { page: "git",        label: "Smart Git",  description: "Commit risk",           icon: GitBranch },
  { page: "watch",      label: "Watch",      description: "Real-time analysis",    icon: Eye,       external: true },
  { page: "tests",      label: "Tests",      description: "Generation",            icon: TestTube2, soon: true },
  { page: "proactive",  label: "Proactive",  description: "Suggestions",           icon: Lightbulb, soon: true },
  { page: "history",    label: "History",    description: "Memory",                icon: History },
];

// ── NavItem ───────────────────────────────────────────────────────────────────

function NavItem({
  item,
  active,
  onClick,
}: {
  item: NavItemDef;
  active: boolean;
  onClick: () => void;
}) {
  const Icon = item.icon;

  return (
    <button
      onClick={onClick}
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
        <span className={active ? "block text-[11px] text-white/70" : "block text-[11px] text-slate-500"}>
          {item.description}
        </span>
      </span>

      {item.external && (
        <ExternalLink
          size={12}
          className={active ? "shrink-0 opacity-60" : "shrink-0 text-slate-600"}
        />
      )}

      {item.soon && !active && (
        <span className="shrink-0 rounded-md bg-slate-700/80 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-slate-400">
          Soon
        </span>
      )}
    </button>
  );
}

// ── Sidebar ───────────────────────────────────────────────────────────────────

export function Sidebar() {
  const activePage = useUiStore((s) => s.activePage);
  const setActivePage = useUiStore((s) => s.setActivePage);

  function handleNav(item: NavItemDef) {
    if (item.external) {
      window.open("/watch-plugin", "_blank", "noopener,noreferrer");
      return;
    }
    setActivePage(item.page);
  }

  return (
    <aside className="flex w-64 shrink-0 flex-col border-r border-caBorder bg-caSurface">
      {/* ── Logo ─────────────────────────────────────────────────────────── */}
      <div className="border-b border-caBorder p-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-caPrimary to-cyan-400 text-white shadow-lg shadow-caPrimary/20">
            <Zap size={20} />
          </div>
          <div>
            <div className="text-sm font-black text-white">Code Auditor AI</div>
            <div className="text-xs text-slate-400">Intelligent Dev Dashboard</div>
          </div>
        </div>
      </div>

      {/* ── Nav ──────────────────────────────────────────────────────────── */}
      <nav className="flex-1 space-y-0.5 overflow-auto p-3">
        {NAV_ITEMS.map((item) => (
          <NavItem
            key={item.page}
            item={item}
            active={activePage === item.page}
            onClick={() => handleNav(item)}
          />
        ))}
      </nav>

      {/* ── User menu ────────────────────────────────────────────────────── */}
      <UserMenu />
    </aside>
  );
}
