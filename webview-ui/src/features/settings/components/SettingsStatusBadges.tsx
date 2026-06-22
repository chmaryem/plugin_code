import { Loader2, RefreshCw } from "lucide-react";
import { useSettingsStore } from "../../../store/settingsStore";
import { StatusBadge, statusVariant } from "./StatusBadge";

export function SettingsStatusBadges() {
  const { status, statusLoading, loadStatus } = useSettingsStore();

  if (statusLoading && !status) {
    return (
      <div className="flex items-center gap-2 text-xs text-slate-500">
        <Loader2 size={12} className="animate-spin" />
        Checking status…
      </div>
    );
  }

  if (!status) return null;

  const badges = [
    { label: "Backend",    comp: status.backend  },
    { label: "PostgreSQL", comp: status.postgres },
    { label: "Redis",      comp: status.redis    },
    { label: "GitHub",     comp: status.github   },
    { label: "AI",         comp: status.ai       },
    { label: "CI/CD",      comp: status.cicd     },
  ];

  return (
    <div className="flex flex-wrap items-center gap-2">
      {badges.map(({ label, comp }) => (
        <StatusBadge
          key={label}
          variant={statusVariant(comp.ok)}
          label={label}
          detail={comp.label}
          compact
        />
      ))}

      <button
        onClick={() => loadStatus()}
        className="p-1 rounded-lg text-slate-600 hover:text-slate-400 transition"
        title="Refresh status"
      >
        <RefreshCw size={11} />
      </button>
    </div>
  );
}
