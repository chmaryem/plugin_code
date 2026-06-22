import { useState } from "react";
import { Loader2, Wifi, WifiOff } from "lucide-react";
import type { TestResult } from "../../../api/settingsApi";

interface Props {
  label: string;
  onTest: () => Promise<TestResult>;
}

export function TestConnectionButton({ label, onTest }: Props) {
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<TestResult | null>(null);

  async function run() {
    setLoading(true);
    setResult(null);
    const r = await onTest();
    setResult(r);
    setLoading(false);
  }

  return (
    <div className="flex items-center gap-3">
      <button
        onClick={run}
        disabled={loading}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-caSurface2 text-slate-300 hover:text-white hover:bg-slate-600 transition disabled:opacity-50"
      >
        {loading ? <Loader2 size={12} className="animate-spin" /> : <Wifi size={12} />}
        {loading ? "Testing…" : label}
      </button>

      {result && !loading && (
        <span
          className={[
            "flex items-center gap-1 text-xs font-medium",
            result.ok ? "text-caSuccess" : "text-caDanger",
          ].join(" ")}
        >
          {result.ok ? <Wifi size={12} /> : <WifiOff size={12} />}
          {result.ok
            ? `OK${result.latency_ms != null ? ` · ${result.latency_ms}ms` : ""}`
            : result.detail ?? "Failed"}
        </span>
      )}
    </div>
  );
}
