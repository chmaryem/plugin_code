import { useState } from "react";
import { AlertTriangle, Loader2 } from "lucide-react";

interface DangerAction {
  label: string;
  description: string;
  confirmText: string;
  onConfirm: () => Promise<void>;
}

interface Props {
  actions: DangerAction[];
}

export function DangerZone({ actions }: Props) {
  const [pending, setPending] = useState<DangerAction | null>(null);
  const [input, setInput] = useState("");
  const [running, setRunning] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  async function confirm() {
    if (!pending || input !== pending.confirmText) return;
    setRunning(true);
    try {
      await pending.onConfirm();
      setDone(`Done: "${pending.label}" completed.`);
    } catch (err: unknown) {
      setDone(`Error: ${err instanceof Error ? err.message : "Action failed."}`);
    } finally {
      setRunning(false);
      setPending(null);
      setInput("");
    }
  }

  return (
    <>
      <div className="mt-6 rounded-xl border border-caDanger/30 bg-caDanger/5 p-5">
        <div className="flex items-center gap-2 mb-4">
          <AlertTriangle size={16} className="text-caDanger" />
          <h3 className="text-sm font-semibold text-caDanger">Danger Zone</h3>
        </div>

        <div className="space-y-1">
          {actions.map((action) => (
            <div
              key={action.label}
              className="flex items-center justify-between py-3 border-b border-caDanger/10 last:border-0"
            >
              <div>
                <p className="text-sm font-medium text-white">{action.label}</p>
                <p className="text-xs text-slate-400 mt-0.5">{action.description}</p>
              </div>
              <button
                onClick={() => { setPending(action); setInput(""); setDone(null); }}
                className="px-3 py-1.5 rounded-lg text-xs font-medium border border-caDanger/40 text-caDanger hover:bg-caDanger/10 transition"
              >
                {action.label}
              </button>
            </div>
          ))}
        </div>

        {done && (
          <p className="mt-3 text-xs text-slate-400">{done}</p>
        )}
      </div>

      {pending && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl bg-caSurface border border-caBorder p-6 shadow-2xl">
            <div className="flex items-center gap-2 mb-3">
              <AlertTriangle size={18} className="text-caDanger" />
              <h2 className="text-base font-semibold text-white">{pending.label}</h2>
            </div>
            <p className="text-sm text-slate-400 mb-4">{pending.description}</p>
            <p className="text-xs text-slate-300 mb-2">
              Type{" "}
              <code className="rounded bg-caBg px-1.5 py-0.5 text-caDanger font-mono">
                {pending.confirmText}
              </code>{" "}
              to confirm.
            </p>
            <input
              autoFocus
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={pending.confirmText}
              className="w-full rounded-lg bg-caBg border border-caBorder px-3 py-2 text-sm text-white mb-4 focus:outline-none focus:ring-1 focus:ring-caDanger placeholder:text-slate-600"
            />
            <div className="flex gap-2 justify-end">
              <button
                onClick={() => { setPending(null); setInput(""); }}
                className="px-4 py-2 rounded-lg text-sm text-slate-400 hover:text-white hover:bg-caSurface2 transition"
              >
                Cancel
              </button>
              <button
                onClick={confirm}
                disabled={input !== pending.confirmText || running}
                className="flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold bg-caDanger text-white hover:bg-caDanger/90 transition disabled:opacity-40"
              >
                {running && <Loader2 size={14} className="animate-spin" />}
                {running ? "Running…" : "Confirm"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
