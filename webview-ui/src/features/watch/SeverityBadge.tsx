import type { WatchSeverity } from "../../store/watchStore";

const styles: Record<WatchSeverity, string> = {
  critical: "border-red-400/40 bg-red-500/15 text-red-200",
  error: "border-red-400/30 bg-red-500/10 text-red-200",
  warning: "border-amber-400/30 bg-amber-500/10 text-amber-200",
  info: "border-sky-400/30 bg-sky-500/10 text-sky-200",
};

const labels: Record<WatchSeverity, string> = {
  critical: "CRITICAL",
  error: "ERROR",
  warning: "WARNING",
  info: "INFO",
};

export function SeverityBadge({ severity }: { severity: WatchSeverity }) {
  return (
    <span
      className={[
        "inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold tracking-wide",
        styles[severity] || styles.info,
      ].join(" ")}
    >
      {labels[severity] || "INFO"}
    </span>
  );
}