type Variant = "success" | "error" | "warning" | "neutral" | "loading";

interface Props {
  variant: Variant;
  label: string;
  detail?: string | null;
  latency?: number | null;
  compact?: boolean;
}

const STYLES: Record<Variant, string> = {
  success: "bg-caSuccess/10 text-caSuccess border border-caSuccess/20",
  error:   "bg-caDanger/10  text-caDanger  border border-caDanger/20",
  warning: "bg-caWarning/10 text-caWarning border border-caWarning/20",
  neutral: "bg-slate-700/50 text-slate-400  border border-slate-600/30",
  loading: "bg-slate-700/50 text-slate-400  border border-slate-600/30 animate-pulse",
};

const DOT: Record<Variant, string> = {
  success: "bg-caSuccess",
  error:   "bg-caDanger",
  warning: "bg-caWarning",
  neutral: "bg-slate-500",
  loading: "bg-slate-500",
};

export function StatusBadge({ variant, label, detail, latency, compact }: Props) {
  return (
    <span
      className={[
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium",
        STYLES[variant],
      ].join(" ")}
    >
      <span className={["h-1.5 w-1.5 rounded-full shrink-0", DOT[variant]].join(" ")} />
      {label}
      {!compact && latency != null && (
        <span className="opacity-60">{latency}ms</span>
      )}
      {!compact && detail && !latency && (
        <span className="opacity-60 truncate max-w-[120px]">{detail}</span>
      )}
    </span>
  );
}

export function statusVariant(ok: boolean | null): Variant {
  if (ok === null) return "loading";
  return ok ? "success" : "error";
}
