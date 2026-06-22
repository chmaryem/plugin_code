import { useEffect, useRef, useState } from "react";
import {
  GitPullRequestArrow,
  CheckCircle2,
  XCircle,
  RefreshCw,
  GitBranch,
  ChevronDown,
  Loader2,
  Lock,
  Search,
  X,
} from "lucide-react";
import type { GithubRepoItem } from "../../../api/gitApi";
import { useGitCloudStore } from "../../../store/gitCloudStore";

export function RepoBar() {
  const store = useGitCloudStore();

  const [dropdownOpen, setDropdownOpen]   = useState(false);
  const [query, setQuery]                 = useState("");
  const [saving, setSaving]               = useState(false);
  const [oauthPending, setOAuthPending]   = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const pollRef      = useRef<ReturnType<typeof setInterval> | null>(null);
  const pollTimeout  = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Stop polling when GitHub becomes connected.
  useEffect(() => {
    if (store.githubConnected && pollRef.current) {
      clearInterval(pollRef.current);
      clearTimeout(pollTimeout.current!);
      pollRef.current    = null;
      pollTimeout.current = null;
      setOAuthPending(false);
    }
  }, [store.githubConnected]);

  // Cleanup on unmount.
  useEffect(() => {
    return () => {
      if (pollRef.current)    clearInterval(pollRef.current);
      if (pollTimeout.current) clearTimeout(pollTimeout.current);
    };
  }, []);

  // Close dropdown on outside click.
  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    }
    if (dropdownOpen) document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, [dropdownOpen]);

  // ── OAuth ─────────────────────────────────────────────────────────────────

  function handleConnectGithub() {
    setOAuthPending(true);
    void store.connectGithub();

    pollRef.current = setInterval(() => {
      void store.checkGithubStatus();
    }, 2000);

    pollTimeout.current = setTimeout(() => {
      if (pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
      setOAuthPending(false);
    }, 120_000);
  }

  // ── Repo picker ───────────────────────────────────────────────────────────

  function handleOpenDropdown() {
    setDropdownOpen(true);
    if (store.githubRepos.length === 0) {
      void store.fetchGithubRepos();
    }
  }

  async function handleSelect(item: GithubRepoItem) {
    setSaving(true);
    await store.pickRepo(item.full_name);
    setSaving(false);
    setDropdownOpen(false);
    setQuery("");
  }

  const visibleRepos = query
    ? store.githubRepos.filter((r) =>
        r.full_name.toLowerCase().includes(query.toLowerCase()),
      )
    : store.githubRepos;

  const repoKnown = Boolean(store.owner && store.repo);

  // ─────────────────────────────────────────────────────────────────────────

  return (
    <div className="flex h-14 shrink-0 items-center justify-between border-b border-caBorder bg-caSurface px-5">

      {/* ── Left ── */}
      <div className="flex items-center gap-4">

        {/* Title */}
        <div className="flex items-center gap-2">
          <GitPullRequestArrow size={17} className="text-caPrimary" />
          <span className="text-[11px] font-black uppercase tracking-[0.2em] text-slate-400">
            PR Cockpit
          </span>
        </div>

        <span className="text-caBorder select-none">│</span>

        {/* ── Phase 1: Not connected ── */}
        {!store.githubConnected ? (
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1.5">
              <GitBranch size={14} className="text-slate-500" />
              <span className="text-xs text-slate-400">
                {oauthPending
                  ? "Authorize in the browser window, then return here…"
                  : "Connect your GitHub account to use Smart Git."}
              </span>
            </div>
            <button
              type="button"
              onClick={handleConnectGithub}
              disabled={oauthPending}
              className="flex items-center gap-1.5 rounded-xl bg-caPrimary px-3 py-1.5 text-xs font-semibold text-white hover:bg-caPrimary/80 disabled:opacity-50 transition-colors"
            >
              {oauthPending ? (
                <Loader2 size={12} className="animate-spin" />
              ) : (
                <GitBranch size={12} />
              )}
              {oauthPending ? "Waiting…" : "Connect GitHub"}
            </button>
          </div>

        ) : (
          /* ── Phase 2 & 3: Connected ── */
          <div ref={containerRef} className="relative flex items-center">

            {/* Phase 3: repo selected, dropdown closed */}
            {repoKnown && !dropdownOpen ? (
              <div className="flex items-center gap-1.5">
                <span className="font-semibold text-slate-400">{store.owner}</span>
                <span className="text-slate-600">/</span>
                <span className="font-black text-caInfo">{store.repo}</span>
                <button
                  onClick={handleOpenDropdown}
                  className="ml-2 rounded-xl border border-caBorder px-2.5 py-0.5 text-[10px] text-slate-400 hover:border-caInfo/40 hover:text-white transition-colors"
                >
                  Change
                </button>
              </div>

            ) : (
              /* Phase 2: no repo or dropdown open */
              <>
                <button
                  type="button"
                  onClick={handleOpenDropdown}
                  className="flex items-center gap-2 rounded-xl border border-caBorder bg-caBg px-3 py-1.5 text-xs text-slate-400 hover:border-caPrimary/40 transition-colors min-w-[200px]"
                >
                  <GitBranch size={13} className="shrink-0 text-slate-500" />
                  <span className="flex-1 text-left">
                    {store.owner && store.repo
                      ? `${store.owner}/${store.repo}`
                      : "Select a GitHub repository…"}
                  </span>
                  {saving ? (
                    <Loader2 size={12} className="animate-spin text-caInfo" />
                  ) : (
                    <ChevronDown size={12} className="text-slate-500" />
                  )}
                </button>

                {dropdownOpen && (
                  <div className="absolute left-0 top-[calc(100%+6px)] z-50 w-80 rounded-2xl border border-caBorder bg-caSurface shadow-xl">
                    <div className="flex items-center gap-2 border-b border-caBorder px-3 py-2">
                      <Search size={13} className="shrink-0 text-slate-500" />
                      <input
                        autoFocus
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="Search repositories…"
                        className="flex-1 bg-transparent text-xs text-white outline-none placeholder:text-slate-600"
                      />
                      {query && (
                        <button onClick={() => setQuery("")}>
                          <X size={13} className="text-slate-500 hover:text-white" />
                        </button>
                      )}
                    </div>

                    <div className="max-h-72 overflow-y-auto">
                      {store.loadingRepos ? (
                        <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-500">
                          <Loader2 size={14} className="animate-spin" />
                          Loading repositories…
                        </div>
                      ) : visibleRepos.length === 0 ? (
                        <p className="py-6 text-center text-xs text-slate-500">
                          {query ? "No repository matches your search." : "No repositories found."}
                        </p>
                      ) : (
                        visibleRepos.map((repo) => (
                          <RepoRow
                            key={repo.full_name}
                            repo={repo}
                            selected={repo.full_name === `${store.owner}/${store.repo}`}
                            onSelect={handleSelect}
                          />
                        ))
                      )}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* base branch selector — visible only when connected */}
        {store.githubConnected && (
          <>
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
          </>
        )}
      </div>

      {/* ── Right ── */}
      <div className="flex items-center gap-4">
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

        {store.githubConnected && (
          <button
            onClick={() => void store.fetchPrs()}
            disabled={!store.owner || !store.repo || store.loadingPrs}
            className="flex items-center gap-1.5 rounded-lg border border-caBorder bg-caSurface2 px-3 py-1.5 text-xs font-bold text-slate-200 hover:border-caPrimary/40 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <RefreshCw size={12} className={store.loadingPrs ? "animate-spin" : ""} />
            Refresh
          </button>
        )}
      </div>
    </div>
  );
}

// ── RepoRow ────────────────────────────────────────────────────────────────────

interface RepoRowProps {
  repo:     GithubRepoItem;
  selected: boolean;
  onSelect: (repo: GithubRepoItem) => Promise<void>;
}

function RepoRow({ repo, selected, onSelect }: RepoRowProps) {
  return (
    <button
      type="button"
      onClick={() => void onSelect(repo)}
      className={`flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-caSurface2 ${
        selected ? "bg-caPrimary/10" : ""
      }`}
    >
      <div className="mt-0.5 shrink-0">
        {repo.private ? (
          <Lock size={13} className="text-caWarning" />
        ) : (
          <GitBranch size={13} className="text-slate-500" />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className={`truncate text-xs font-semibold ${selected ? "text-caPrimary" : "text-white"}`}>
          {repo.full_name}
        </p>
        {repo.description && (
          <p className="truncate text-[10px] text-slate-500">{repo.description}</p>
        )}
      </div>
      {repo.language && (
        <span className="shrink-0 rounded-md border border-caBorder px-1.5 py-0.5 text-[10px] text-slate-400">
          {repo.language}
        </span>
      )}
    </button>
  );
}
