import { Loader2, Save, X } from "lucide-react";

interface Props {
  dirty: boolean;
  saving: boolean;
  error?: string;
  success?: string;
  onSave: () => void;
  onDiscard?: () => void;
  label?: string;
}

export function SaveBar({ dirty, saving, error, success, onSave, onDiscard, label }: Props) {
  if (!dirty && !error && !success) return null;

  if (success && !dirty) {
    return (
      <div className="flex items-center justify-between rounded-xl bg-caSuccess/10 border border-caSuccess/20 px-4 py-2.5 mt-4">
        <span className="text-sm text-caSuccess font-medium">{success}</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex items-center justify-between rounded-xl bg-caDanger/10 border border-caDanger/20 px-4 py-2.5 mt-4">
        <span className="text-sm text-caDanger font-medium">{error}</span>
      </div>
    );
  }

  return (
    <div className="flex items-center justify-between rounded-xl bg-caPrimary/10 border border-caPrimary/20 px-4 py-2.5 mt-4">
      <span className="text-sm text-slate-300">
        {label ?? "You have unsaved changes."}
      </span>
      <div className="flex items-center gap-2">
        {onDiscard && (
          <button
            onClick={onDiscard}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-slate-400 hover:text-white hover:bg-caSurface2 transition"
          >
            <X size={12} />
            Discard
          </button>
        )}
        <button
          onClick={onSave}
          disabled={saving}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-caPrimary text-white hover:bg-caPrimary/90 transition disabled:opacity-50"
        >
          {saving ? (
            <Loader2 size={12} className="animate-spin" />
          ) : (
            <Save size={12} />
          )}
          {saving ? "Saving…" : "Save changes"}
        </button>
      </div>
    </div>
  );
}
