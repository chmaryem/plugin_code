import type React from "react";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, GitBranch, Loader2, Lock, Search, X } from "lucide-react";
import type { GithubRepoItem } from "../../api/ciApi";
import { useCicdStore } from "../../store/cicdStore";

// ── RepoPicker ─────────────────────────────────────────────────────────────────
// Searchable combobox that lists repos from the server's GITHUB_TOKEN and
// persists the selection to PostgreSQL so it survives logout / browser refresh.

export function RepoPicker() {
  const { repoName, githubRepos, loadingRepos, fetchGithubRepos, pickRepo } =
    useCicdStore();

  const [open, setOpen]     = useState(false);
  const [query, setQuery]   = useState("");
  const [saving, setSaving] = useState(false);
  const containerRef        = useRef<HTMLDivElement>(null);

  // Open the dropdown on first click; fetch repos if not loaded yet.
  function handleOpen() {
    setOpen(true);
    if (githubRepos.length === 0) {
      void fetchGithubRepos();
    }
  }

  // Filter locally by the search query (server already returns ≤100 repos).
  const visible = query
    ? githubRepos.filter((r) =>
        r.full_name.toLowerCase().includes(query.toLowerCase()),
      )
    : githubRepos;

  // Select a repo → persist to PG via store action.
  async function handleSelect(item: GithubRepoItem) {
    setSaving(true);
    await pickRepo(item.full_name);
    setSaving(false);
    setOpen(false);
    setQuery("");
  }

  // Close on outside click.
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    if (open) document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [open]);

  // ── Connected state ──────────────────────────────────────────────────────────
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

  // ── Trigger button ──────────────────────────────────────────────────────────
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

      {/* Dropdown */}
      {open && (
        <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-50 rounded-2xl border border-caBorder bg-caSurface shadow-xl">
          {/* Search */}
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

          {/* List */}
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
