import { X, Bot, ExternalLink, GitPullRequest, Loader2 } from "lucide-react";
import type { HistoryEvent } from "../../../api/historyApi";
import { useUiStore } from "../../../store/uiStore";
import { useChatStore } from "../../../store/chatStore";

interface Props {
  event: HistoryEvent;
  loading: boolean;
  onClose: () => void;
}

function DetailRow({ label, value }: { label: string; value: React.ReactNode }) {
  if (!value && value !== 0) return null;
  return (
    <div className="flex items-start gap-3 py-2.5 border-b border-caBorder/40 last:border-0">
      <span className="w-28 shrink-0 text-[11px] font-medium text-slate-500">{label}</span>
      <span className="min-w-0 flex-1 text-xs text-slate-200 break-words">{value}</span>
    </div>
  );
}

const MODULE_LABELS: Record<string, string> = {
  chat:      "ChatAgent",
  cicd:      "CI/CD",
  smart_git: "Smart Git",
  fixes:     "Fixes",
};

export function HistoryDetailPanel({ event, loading, onClose }: Props) {
  const setPage = useUiStore((s) => s.setActivePage);
  const loadHistory = useChatStore((s) => s.loadHistory);

  const handleOpenChat = () => {
    if (event.source_data && "session_id" in event.source_data) {
      void loadHistory(event.source_data.session_id as string);
    }
    setPage("assistant");
  };

  const handleOpenModule = () => {
    if (event.source_module === "cicd") setPage("cicd");
    else if (event.source_module === "smart_git") setPage("git");
    else if (event.source_module === "chat") handleOpenChat();
  };

  return (
    <div className="flex h-full flex-col">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-caBorder px-4 py-3.5">
        <p className="text-sm font-bold text-white truncate">{event.title}</p>
        <button
          onClick={onClose}
          className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-slate-400 hover:bg-caSurface2 hover:text-white"
        >
          <X size={14} />
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto px-4 py-4">
        {loading ? (
          <div className="flex h-full items-center justify-center">
            <Loader2 size={20} className="animate-spin text-caPrimary" />
          </div>
        ) : (
          <>
            {/* Base fields */}
            <div className="mb-4 rounded-xl border border-caBorder bg-caBg px-3 py-1">
              <DetailRow label="Module"   value={MODULE_LABELS[event.source_module] ?? event.source_module} />
              <DetailRow label="Type"     value={event.event_type.replace(/_/g, " ")} />
              <DetailRow label="Status"   value={event.status} />
              <DetailRow label="Severity" value={event.severity} />
              <DetailRow label="Date"     value={new Date(event.created_at).toLocaleString()} />
            </div>

            {/* Summary */}
            {event.summary && (
              <div className="mb-4 rounded-xl border border-caBorder bg-caBg px-3 py-3">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-2">
                  Summary
                </p>
                <p className="text-xs leading-5 text-slate-300">{event.summary}</p>
              </div>
            )}

            {/* Source data */}
            {event.source_data && Object.keys(event.source_data).length > 0 && (
              <div className="rounded-xl border border-caBorder bg-caBg px-3 py-1">
                <p className="pt-2 pb-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Details
                </p>
                {Object.entries(event.source_data)
                  .filter(([, v]) => v !== null && v !== undefined && v !== "")
                  .map(([k, v]) => (
                    <DetailRow
                      key={k}
                      label={k.replace(/_/g, " ")}
                      value={typeof v === "object" ? JSON.stringify(v) : String(v)}
                    />
                  ))}
              </div>
            )}
          </>
        )}
      </div>

      {/* Actions */}
      {!loading && (
        <div className="border-t border-caBorder px-4 py-3 flex gap-2">
          <button
            onClick={handleOpenModule}
            className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-caPrimary/40 bg-caPrimary/10 px-3 py-2 text-xs font-bold text-caPrimary transition hover:bg-caPrimary/20"
          >
            <ExternalLink size={13} />
            Open {MODULE_LABELS[event.source_module] ?? "Module"}
          </button>
          {event.source_module !== "chat" && (
            <button
              onClick={() => { setPage("assistant"); }}
              className="flex items-center gap-2 rounded-xl border border-caBorder bg-caSurface px-3 py-2 text-xs font-semibold text-slate-300 transition hover:border-caPrimary/30 hover:text-caPrimary"
            >
              <Bot size={13} />
              Ask Chat
            </button>
          )}
        </div>
      )}
    </div>
  );
}
