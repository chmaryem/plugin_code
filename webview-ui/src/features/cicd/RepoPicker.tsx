import { useEffect, useRef, useState } from "react";
import { ChevronDown, GitBranch, Loader2, Lock, Search, X } from "lucide-react";
import type { GithubRepoItem } from "../../api/ciApi";
import { useCicdStore } from "../../store/cicdStore";

// ── RepoPicker ─────────────────────────────────────────────────────────────────
// Phase 1: "Connect GitHub" — starts OAuth flow, polls until token is stored.
// Phase 2: Searchable combobox — lists user's repos and persists selection to PG.

export function RepoPicker() {
  const {
    repoName,
    githubRepos,
    loadingRepos,
    githubConnected,
    fetchGithubRepos,
    pickRepo,
    checkGithubStatus,
    connectGithub,
  } = useCicdStore();

  const [open, setOpen]           = useState(false);
  const [query, setQuery]         = useState("");
  const [saving, setSaving]       = useState(false);
  const [oauthPending, setOAuthPending] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const pollRef      = useRef<ReturnType<typeof setInterval> | null>(null);
  const pollTimeout  = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Stop polling when GitHub becomes connected.
  useEffect(() => {
    if (githubConnected && pollRef.current) {
      clearInterval(pollRef.current);
      clearTimeout(pollTimeout.current!);
      pollRef.current   = null;
      pollTimeout.current = null;
      setOAuthPending(false);
    }
  }, [githubConnected]);

  // Cleanup on unmount.
  useEffect(() => {
    return () => {
      if (pollRef.current)   clearInterval(pollRef.current);
      if (pollTimeout.current) clearTimeout(pollTimeout.current);
    };
  }, []);

  // Close on outside click — must be declared before any early return.
  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    if (open) document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, [open]);

  // ── Phase 1: GitHub Connect ────────────────────────────────────────────────

  function handleConnectGithub() {
    setOAuthPending(true);
    void connectGithub(); // opens browser tab

    // Poll every 2 s for up to 2 minutes.
    pollRef.current = setInterval(() => {
      void checkGithubStatus();
    }, 2000);

    pollTimeout.current = setTimeout(() => {
      if (pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
      setOAuthPending(false);
    }, 120_000);
  }

  if (!githubConnected) {
    return (
      <div className="flex flex-1 flex-col gap-3 rounded-2xl border border-caBorder bg-caSurface px-4 py-4">
        <div className="flex items-center gap-2">
          <GitBranch size={15} className="shrink-0 text-slate-400" />
          <span className="text-sm text-slate-400">
            Connect your GitHub account to select a repository.
          </span>
        </div>
        <button
          type="button"
          onClick={handleConnectGithub}
          disabled={oauthPending}
          className="flex items-center justify-center gap-2 rounded-xl bg-caPrimary px-4 py-2.5 text-sm font-semibold text-white hover:bg-caPrimary/80 disabled:opacity-50 transition-colors"
        >
          {oauthPending ? (
            <Loader2 size={14} className="animate-spin" />
          ) : (
            <GitBranch size={14} />
          )}
          {oauthPending ? "Waiting for authorization…" : "Connect GitHub"}
        </button>
        {oauthPending && (
          <p className="text-center text-xs text-slate-500">
            Authorize in the browser window that just opened, then return here.
          </p>
        )}
      </div>
    );
  }

  // ── Phase 2: Repo picker ────────────────────────────────────────────────────

  function handleOpen() {
    setOpen(true);
    if (githubRepos.length === 0) {
      void fetchGithubRepos();
    }
  }

  const visible = query
    ? githubRepos.filter((r) =>
        r.full_name.toLowerCase().includes(query.toLowerCase()),
      )
    : githubRepos;

  async function handleSelect(item: GithubRepoItem) {
    setSaving(true);
    await pickRepo(item.full_name);
    setSaving(false);
    setOpen(false);
    setQuery("");
  }

  
  if (repoName && !open) {
    return (
      <div className="flex flex-1 items-center gap-3 rounded-2xl border border-caInfo/30 bg-caInfo/5 px-4 py-3">
        <GitBranch size={16} className="shrink-0 text-caInfo" />
        <span className="flex-1 font-mono text-sm font-bold text-caInfo">
          {repoName}
        </span>
        <button
          onClick={handleOpen}
          className="rounded-xl border border-caBorder px-3 py-1 text-xs text-slate-400 hover:border-caInfo/40 hover:text-white transition-colors"
        >
          Change
        </button>
      </div>
    );
  }

  // Dropdown trigger.
  return (
    <div ref={containerRef} className="relative flex-1">
      <button
        type="button"
        onClick={handleOpen}
        className="flex w-full items-center gap-3 rounded-2xl border border-caBorder bg-caBg px-4 py-3 text-sm text-slate-400 hover:border-caPrimary/40 transition-colors"
      >
        <GitBranch size={16} className="shrink-0 text-slate-500" />
        <span className="flex-1 text-left">
          {repoName || "Select a GitHub repository…"}
        </span>
        {saving ? (
          <Loader2 size={14} className="animate-spin text-caInfo" />
        ) : (
          <ChevronDown size={14} className="text-slate-500" />
        )}
      </button>

      {open && (
        <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-50 rounded-2xl border border-caBorder bg-caSurface shadow-xl">
          <div className="flex items-center gap-2 border-b border-caBorder px-3 py-2">
            <Search size={14} className="shrink-0 text-slate-500" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search repositories…"
              className="flex-1 bg-transparent text-sm text-white outline-none placeholder:text-slate-600"
            />
            {query && (
              <button onClick={() => setQuery("")}>
                <X size={14} className="text-slate-500 hover:text-white" />
              </button>
            )}
          </div>

          <div className="max-h-72 overflow-y-auto">
            {loadingRepos ? (
              <div className="flex items-center justify-center gap-2 py-8 text-sm text-slate-500">
                <Loader2 size={16} className="animate-spin" />
                Loading repositories…
              </div>
            ) : visible.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-500">
                {query ? "No repository matches your search." : "No repositories found."}
              </p>
            ) : (
              visible.map((repo) => (
                <RepoRow
                  key={repo.full_name}
                  repo={repo}
                  selected={repo.full_name === repoName}
                  onSelect={handleSelect}
                />
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ── RepoRow ────────────────────────────────────────────────────────────────────

interface RepoRowProps {
  repo:     GithubRepoItem;
  selected: boolean;
  onSelect: (repo: GithubRepoItem) => void;
}

function RepoRow({ repo, selected, onSelect }: RepoRowProps) {
  return (
    <button
      type="button"
      onClick={() => onSelect(repo)}
      className={`flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-caSurface2 ${
        selected ? "bg-caPrimary/10" : ""
      }`}
    >
      <div className="mt-0.5 shrink-0">
        {repo.private ? (
          <Lock size={14} className="text-caWarning" />
        ) : (
          <GitBranch size={14} className="text-slate-500" />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className={`truncate text-sm font-semibold ${selected ? "text-caPrimary" : "text-white"}`}>
          {repo.full_name}
        </p>
        {repo.description && (
          <p className="truncate text-xs text-slate-500">{repo.description}</p>
        )}
      </div>
      {repo.language && (
        <span className="shrink-0 rounded-md border border-caBorder px-2 py-0.5 text-xs text-slate-400">
          {repo.language}
        </span>
      )}
    </button>
  );
}
