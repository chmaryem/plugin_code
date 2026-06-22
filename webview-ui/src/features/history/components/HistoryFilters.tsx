import { useHistoryStore, type HistoryFilters } from "../../../store/historyStore";

const MODULE_OPTS = [
  { value: "all",       label: "All Modules" },
  { value: "chat",      label: "ChatAgent" },
  { value: "cicd",      label: "CI/CD" },
  { value: "smart_git", label: "Smart Git" },
  { value: "fixes",     label: "Fixes" },
];

const STATUS_OPTS = [
  { value: "all",       label: "Any Status" },
  { value: "completed", label: "Completed" },
  { value: "failed",    label: "Failed" },
  { value: "pending",   label: "Pending" },
];

const DATE_OPTS = [
  { value: "all",  label: "All Time" },
  { value: "today", label: "Today" },
  { value: "7d",   label: "Last 7 days" },
  { value: "30d",  label: "Last 30 days" },
];

interface ChipGroupProps {
  options: { value: string; label: string }[];
  selected: string;
  onChange: (v: string) => void;
}

function ChipGroup({ options, selected, onChange }: ChipGroupProps) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((opt) => (
        <button
          key={opt.value}
          onClick={() => onChange(opt.value)}
          className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
            selected === opt.value
              ? "border-caPrimary/60 bg-caPrimary/15 text-caPrimary"
              : "border-caBorder bg-caSurface text-slate-400 hover:border-caBorder/80 hover:text-slate-200"
          }`}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

export function HistoryFilters() {
  const filters = useHistoryStore((s) => s.filters);
  const setFilters = useHistoryStore((s) => s.setFilters);

  return (
    <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-caBorder bg-caSurface px-4 py-3">
      <ChipGroup
        options={MODULE_OPTS}
        selected={filters.module}
        onChange={(v) => setFilters({ module: v })}
      />
      <div className="h-4 w-px bg-caBorder/60" />
      <ChipGroup
        options={STATUS_OPTS}
        selected={filters.status}
        onChange={(v) => setFilters({ status: v })}
      />
      <div className="h-4 w-px bg-caBorder/60" />
      <ChipGroup
        options={DATE_OPTS}
        selected={filters.dateRange}
        onChange={(v) => setFilters({ dateRange: v })}
      />
    </div>
  );
}
