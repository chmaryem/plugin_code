import { useState } from "react";
import { GitPullRequestArrow, CheckCircle2, XCircle, RefreshCw } from "lucide-react";
import { useGitCloudStore } from "../../../store/gitCloudStore";

export function RepoBar() {
  const store = useGitCloudStore();
  const [editing, setEditing] = useState(false);
  const [draftOwner, setDraftOwner] = useState("");
  const [draftRepo, setDraftRepo] = useState("");

  const startEdit = () => {
    setDraftOwner(store.owner);
    setDraftRepo(store.repo);
    setEditing(true);
  };

  const applyEdit = () => {
    const o = draftOwner.trim();
    const r = draftRepo.trim();
    if (o && r) store.setRepo(o, r);
    setEditing(false);
  };

  const syncAndFetch = () => {
    store.syncFromCicd();
    void store.fetchPrs();
  };

  return (
    <div className="flex h-14 shrink-0 items-center justify-between border-b border-caBorder bg-caSurface px-5">
      {/* ── Left ── */}
      <div className="flex items-center gap-4">
        <div className="flex items-center gap-2">
          <GitPullRequestArrow size={17} className="text-caPrimary" />
          <span className="text-[11px] font-black uppercase tracking-[0.2em] text-slate-400">
            PR Cockpit
          </span>
        </div>

        <span className="text-caBorder select-none">│</span>

        {editing ? (
          <form
            className="flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              applyEdit();
            }}
          >
            <input
              autoFocus
              placeholder="owner"
              value={draftOwner}
              onChange={(e) => setDraftOwner(e.target.value)}
              className="w-28 rounded-lg border border-caBorder bg-caBg px-2.5 py-1 text-xs text-white outline-none focus:border-caPrimary"
            />
            <span className="text-slate-600">/</span>
            <input
              placeholder="repo"
              value={draftRepo}
              onChange={(e) => setDraftRepo(e.target.value)}
              className="w-36 rounded-lg border border-caBorder bg-caBg px-2.5 py-1 text-xs text-white outline-none focus:border-caPrimary"
            />
            <button
              type="submit"
              className="rounded-lg bg-caPrimary px-3 py-1 text-xs font-bold text-white hover:brightness-110"
            >
              Set
            </button>
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="text-xs text-slate-500 hover:text-slate-300"
            >
              Cancel
            </button>
          </form>
        ) : (
          <button
            onClick={startEdit}
            className="flex items-center gap-1.5 rounded-lg px-2 py-1 text-sm hover:bg-caSurface2"
          >
            {store.owner && store.repo ? (
              <>
                <span className="font-semibold text-slate-400">{store.owner}</span>
                <span className="text-slate-600">/</span>
                <span className="font-black text-caInfo">{store.repo}</span>
              </>
            ) : (
              <span className="text-slate-500 italic text-xs">click to set owner/repo</span>
            )}
          </button>
        )}

        <span className="text-caBorder select-none">│</span>

        <div className="flex items-center gap-1.5">
          <span className="text-[10px] text-slate-500">base:</span>
          <select
            className="rounded-lg border border-caBorder bg-caSurface2 px-2 py-1 text-xs text-slate-200 outline-none"
            value={store.baseBranch}
            onChange={(e) => store.setBaseBranch(e.target.value)}
          >
            {["main", "master", "develop", "dev"].map((b) => (
              <option key={b} value={b}>{b}</option>
            ))}
          </select>
        </div>
      </div>

      {/* ── Right ── */}
      <div className="flex items-center gap-4">
        {store.owner && store.repo && !store.githubConnected && !store.loadingPrs && (
          <button
            onClick={syncAndFetch}
            className="text-xs text-caPrimary underline underline-offset-2 hover:brightness-125"
          >
            Sync from CI/CD
          </button>
        )}

        <div className="flex items-center gap-1.5">
          {store.githubConnected ? (
            <>
              <CheckCircle2 size={13} className="text-caSuccess" />
              <span className="text-xs text-caSuccess">Connected</span>
            </>
          ) : (
            <>
              <XCircle size={13} className="text-slate-600" />
              <span className="text-xs text-slate-500">Not connected</span>
            </>
          )}
        </div>

        <button
          onClick={() => void store.fetchPrs()}
          disabled={!store.owner || !store.repo || store.loadingPrs}
          className="flex items-center gap-1.5 rounded-lg border border-caBorder bg-caSurface2 px-3 py-1.5 text-xs font-bold text-slate-200 hover:border-caPrimary/40 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <RefreshCw size={12} className={store.loadingPrs ? "animate-spin" : ""} />
          Refresh
        </button>
      </div>
    </div>
  );
}
