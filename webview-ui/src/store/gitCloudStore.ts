import { create } from "zustand";
import type { PrListItem, GitApiResponse, ReviewFinding, ConflictResolveMethod, ConflictResolveEvent, GithubRepoItem } from "../api/gitApi";
import {
  listOpenPrs,
  fetchPrDetail,
  fetchPrReadiness,
  fetchPrReview,
  fetchPrDescription,
  fetchCrossConflicts,
  applyPrSuggestion,
  streamResolveConflicts,
  fetchGitStatus,
  startGitHubOAuth,
  getGitHubStatus,
  listGitHubRepos,
  saveActiveRepo,
} from "../api/gitApi";

export type PrTab = "readiness" | "review" | "description" | "resolve";

// ── Conflict Resolution types ─────────────────────────────────────────────────

export type ConflictResolveStatus = "idle" | "running" | "done" | "error";

export type ConflictFileStatus = "resolving" | "resolved" | "failed";

export interface ConflictFileResult {
  file:    string;
  status:  ConflictFileStatus;
  method?: ConflictResolveMethod;
  details?: { type: string; choice: string; ours?: string; theirs?: string }[];
  lines?:   { base: number; head: number; resolved: number };
  reason?:  string;
}

export interface ConflictResolveSession {
  status:       ConflictResolveStatus;
  baseRef:      string;
  headRef:      string;
  fileCount:    number;
  files:        ConflictFileResult[];
  resolved:     string[];
  failed:       string[];
  branch:       string;
  prUrl:        string;
  errorMsg:     string;
  cancelFn?:    () => void;
}

export interface PrReport {
  readiness?: GitApiResponse;
  review?: GitApiResponse;
  description?: GitApiResponse;
}

export interface PrLoadingFlags {
  readiness: boolean;
  review: boolean;
  description: boolean;
}

// key: `${prNumber}:${file}:${line}`
export type ApplyStateDone  = { status: "done";  commit_url: string; branch: string };
export type ApplyStateError = { status: "error"; message: string };
export type ApplyState = "loading" | ApplyStateDone | ApplyStateError;

export interface GitCloudState {
  owner: string;
  repo: string;
  baseBranch: string;
  githubConnected: boolean;
  githubRepos: GithubRepoItem[];
  loadingRepos: boolean;
  prs: PrListItem[];
  loadingPrs: boolean;
  prsError: string | null;
  selectedPrNumber: number | null;
  activeTab: PrTab;
  reports: Record<number, PrReport>;
  loading: Record<number, PrLoadingFlags>;
  conflictReport: GitApiResponse | null;
  loadingConflicts: boolean;
  applyingSuggestions: Record<string, ApplyState | undefined>;
  resolveSession: Record<number, ConflictResolveSession>;
  // True once the authoritative single-PR detail has been fetched for a PR.
  // Tabs must wait for this before trusting mergeable / changed_files / commits.
  detailLoaded: Record<number, boolean>;

  initGitContext: () => Promise<void>;
  connectGithub: () => Promise<void>;
  checkGithubStatus: () => Promise<void>;
  fetchGithubRepos: (q?: string) => Promise<void>;
  pickRepo: (fullName: string) => Promise<void>;
  setRepo: (owner: string, repo: string) => void;
  setBaseBranch: (branch: string) => void;
  fetchPrs: () => Promise<void>;
  selectPr: (prNumber: number) => void;
  setTab: (tab: PrTab) => void;
  runReadiness: (prNumber: number) => Promise<void>;
  runReview: (prNumber: number) => Promise<void>;
  runDescription: (prNumber: number) => Promise<void>;
  runConflictRadar: () => Promise<void>;
  applyFinding: (prNumber: number, finding: ReviewFinding, headRef: string) => Promise<void>;
  startResolve: (prNumber: number) => void;
  cancelResolve: (prNumber: number) => void;
}

function parseOwnerRepo(url: string): [string, string] {
  const m = url.trim().replace(/\.git$/, "").match(/github\.com\/([^/]+)\/([^/]+)/);
  return m ? [m[1], m[2]] : ["", ""];
}

function emptyFlags(): PrLoadingFlags {
  return { readiness: false, review: false, description: false };
}

function mergeLoading(
  prev: Record<number, PrLoadingFlags>,
  prNumber: number,
  patch: Partial<PrLoadingFlags>,
): Record<number, PrLoadingFlags> {
  return {
    ...prev,
    [prNumber]: { ...(prev[prNumber] ?? emptyFlags()), ...patch },
  };
}

function mergeReport(
  prev: Record<number, PrReport>,
  prNumber: number,
  patch: Partial<PrReport>,
): Record<number, PrReport> {
  return { ...prev, [prNumber]: { ...(prev[prNumber] ?? {}), ...patch } };
}

export const useGitCloudStore = create<GitCloudState>((set, get) => ({
  owner: "",
  repo: "",
  baseBranch: "main",
  githubConnected: false,
  githubRepos: [],
  loadingRepos: false,
  prs: [],
  loadingPrs: false,
  prsError: null,
  selectedPrNumber: null,
  activeTab: "readiness",
  reports: {},
  loading: {},
  conflictReport: null,
  loadingConflicts: false,
  applyingSuggestions: {},
  resolveSession: {},
  detailLoaded: {},

  async initGitContext() {
    try {
      const [statusRes, repoRes] = await Promise.all([
        getGitHubStatus(),
        fetchGitStatus(),
      ]);
      set({ githubConnected: statusRes.connected });
      if (repoRes.owner && repoRes.repo) {
        set({ owner: repoRes.owner, repo: repoRes.repo });
        await get().fetchPrs();
      }
    } catch { /* backend not available or unauthenticated */ }
  },

  async connectGithub() {
    try {
      const { url } = await startGitHubOAuth();
      window.open(url, "_blank", "noopener,noreferrer");
    } catch { /* no-op */ }
  },

  async checkGithubStatus() {
    try {
      const { connected } = await getGitHubStatus();
      set({ githubConnected: connected });
    } catch { /* no-op */ }
  },

  async fetchGithubRepos(q = "") {
    set({ loadingRepos: true });
    try {
      const repos = await listGitHubRepos(q);
      set({ githubRepos: repos, loadingRepos: false });
    } catch {
      set({ loadingRepos: false });
    }
  },

  async pickRepo(fullName: string) {
    await saveActiveRepo(fullName);
    const [owner, repo] = fullName.split("/", 2);
    set({ owner, repo, prs: [], reports: {}, prsError: null });
    await get().fetchPrs();
  },

  setRepo(owner, repo) {
    set({ owner, repo, prs: [], reports: {}, prsError: null, githubConnected: false });
  },

  setBaseBranch(branch) {
    set({ baseBranch: branch, prs: [] });
  },

  async fetchPrs() {
    const { owner, repo, baseBranch } = get();
    if (!owner || !repo) {
      set({ prsError: "Configure owner/repo first." });
      return;
    }
    set({ loadingPrs: true, prsError: null });
    try {
      const prs = await listOpenPrs(owner, repo, baseBranch);
      // Fresh list data replaces enriched detail → reset so it re-enriches.
      set({ prs, loadingPrs: false, githubConnected: true, detailLoaded: {} });
    } catch (err: unknown) {
      set({
        loadingPrs: false,
        githubConnected: false,
        prsError: err instanceof Error ? err.message : "Failed to fetch PRs",
      });
    }
  },

  selectPr(prNumber) {
    set({ selectedPrNumber: prNumber, activeTab: "readiness" });

    // Enrich with the authoritative single-PR detail. The list endpoint omits
    // mergeable / commits / changed_files — without this every tab reads zeros.
    const { owner, repo, detailLoaded } = get();
    if (!owner || !repo || detailLoaded[prNumber]) return;

    void (async () => {
      try {
        const detail = await fetchPrDetail(owner, repo, prNumber);
        set((s) => ({
          prs: s.prs.map((p) =>
            p.number === prNumber ? { ...p, ...detail } : p
          ),
          detailLoaded: { ...s.detailLoaded, [prNumber]: true },
        }));
      } catch {
        // Network/API failure → leave list data as-is; detailLoaded stays false
        // so tabs won't trust the (incomplete) mergeable/changed_files values.
      }
    })();
  },

  setTab(tab) {
    set({ activeTab: tab });
  },

  async runReadiness(prNumber) {
    const { owner, repo } = get();
    set((s) => ({ loading: mergeLoading(s.loading, prNumber, { readiness: true }) }));
    try {
      const result = await fetchPrReadiness(owner, repo, prNumber);
      set((s) => ({
        reports: mergeReport(s.reports, prNumber, { readiness: result }),
        loading: mergeLoading(s.loading, prNumber, { readiness: false }),
      }));
    } catch {
      set((s) => ({ loading: mergeLoading(s.loading, prNumber, { readiness: false }) }));
    }
  },

  async runReview(prNumber) {
    const { owner, repo } = get();
    set((s) => ({ loading: mergeLoading(s.loading, prNumber, { review: true }) }));
    try {
      const result = await fetchPrReview(owner, repo, prNumber);
      set((s) => ({
        reports: mergeReport(s.reports, prNumber, { review: result }),
        loading: mergeLoading(s.loading, prNumber, { review: false }),
      }));
    } catch {
      set((s) => ({ loading: mergeLoading(s.loading, prNumber, { review: false }) }));
    }
  },

  async runDescription(prNumber) {
    const { owner, repo } = get();
    const pr = get().prs.find((p) => p.number === prNumber);
    set((s) => ({ loading: mergeLoading(s.loading, prNumber, { description: true }) }));
    try {
      const result = await fetchPrDescription(
        owner,
        repo,
        prNumber,
        pr?.head || "HEAD",
        pr?.base || "main",
      );
      set((s) => ({
        reports: mergeReport(s.reports, prNumber, { description: result }),
        loading: mergeLoading(s.loading, prNumber, { description: false }),
      }));
    } catch {
      set((s) => ({ loading: mergeLoading(s.loading, prNumber, { description: false }) }));
    }
  },

  async runConflictRadar() {
    const { owner, repo, baseBranch } = get();
    set({ loadingConflicts: true });
    try {
      const result = await fetchCrossConflicts(owner, repo, baseBranch);
      set({ conflictReport: result, loadingConflicts: false });
    } catch {
      set({ loadingConflicts: false });
    }
  },

  async applyFinding(prNumber, finding, headRef) {
    const { owner, repo } = get();
    const key = `${prNumber}:${finding.file}:${finding.line}`;
    set((s) => ({ applyingSuggestions: { ...s.applyingSuggestions, [key]: "loading" } }));
    try {
      const result = await applyPrSuggestion(
        owner, repo, prNumber, headRef,
        finding.file, finding.current_code, finding.fixed_code, finding.line ?? 0,
      );
      const doneState: ApplyState = { status: "done", commit_url: result.commit_url, branch: result.branch };
      set((s) => ({
        applyingSuggestions: { ...s.applyingSuggestions, [key]: doneState },
      }));
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Erreur inconnue";
      const errState: ApplyState = { status: "error", message };
      set((s) => ({
        applyingSuggestions: { ...s.applyingSuggestions, [key]: errState },
      }));
    }
  },

  startResolve(prNumber) {
    const { owner, repo, resolveSession } = get();

    // Cancel any active session for this PR first
    resolveSession[prNumber]?.cancelFn?.();

    const blank: ConflictResolveSession = {
      status:    "running",
      baseRef:   "",
      headRef:   "",
      fileCount: 0,
      files:     [],
      resolved:  [],
      failed:    [],
      branch:    "",
      prUrl:     "",
      errorMsg:  "",
    };

    set((s) => ({ resolveSession: { ...s.resolveSession, [prNumber]: blank } }));

    const cancel = streamResolveConflicts(
      owner, repo, prNumber,
      (evt: ConflictResolveEvent) => {
        set((s) => {
          const prev = s.resolveSession[prNumber] ?? blank;

          if (evt.event === "detected") {
            return {
              resolveSession: {
                ...s.resolveSession,
                [prNumber]: {
                  ...prev,
                  baseRef:   evt.base_ref  ?? prev.baseRef,
                  headRef:   evt.head_ref  ?? prev.headRef,
                  fileCount: evt.file_count ?? 0,
                  files:     (evt.files ?? []).map((f) => ({ file: f, status: "resolving" as const })),
                },
              },
            };
          }

          if (evt.event === "no_conflicts") {
            return {
              resolveSession: {
                ...s.resolveSession,
                [prNumber]: { ...prev, status: "done", errorMsg: evt.message ?? "No conflicts" },
              },
            };
          }

          if (evt.event === "resolving_file") {
            const files = prev.files.map((f) =>
              f.file === evt.file ? { ...f, status: "resolving" as const } : f
            );
            // File might not be in list yet (edge case)
            const exists = prev.files.some((f) => f.file === evt.file);
            return {
              resolveSession: {
                ...s.resolveSession,
                [prNumber]: {
                  ...prev,
                  files: exists ? files : [...prev.files, { file: evt.file!, status: "resolving" }],
                },
              },
            };
          }

          if (evt.event === "file_resolved") {
            const files = prev.files.map((f) =>
              f.file === evt.file
                ? { ...f, status: "resolved" as const, method: evt.method, details: evt.details, lines: evt.lines }
                : f
            );
            return { resolveSession: { ...s.resolveSession, [prNumber]: { ...prev, files } } };
          }

          if (evt.event === "file_failed") {
            const files = prev.files.map((f) =>
              f.file === evt.file ? { ...f, status: "failed" as const, reason: evt.reason } : f
            );
            return { resolveSession: { ...s.resolveSession, [prNumber]: { ...prev, files } } };
          }

          if (evt.event === "done") {
            return {
              resolveSession: {
                ...s.resolveSession,
                [prNumber]: {
                  ...prev,
                  status:   "done",
                  resolved: evt.resolved ?? [],
                  failed:   evt.failed   ?? [],
                  branch:   evt.branch   ?? "",
                  prUrl:    evt.pr_url   ?? "",
                },
              },
            };
          }

          if (evt.event === "error") {
            return {
              resolveSession: {
                ...s.resolveSession,
                [prNumber]: { ...prev, status: "error", errorMsg: evt.message ?? "Unknown error" },
              },
            };
          }

          return {};
        });
      },
    );

    // Store the cancel function
    set((s) => ({
      resolveSession: {
        ...s.resolveSession,
        [prNumber]: { ...(s.resolveSession[prNumber] ?? blank), cancelFn: cancel },
      },
    }));
  },

  cancelResolve(prNumber) {
    get().resolveSession[prNumber]?.cancelFn?.();
    set((s) => {
      const prev = s.resolveSession[prNumber];
      if (!prev) return {};
      return {
        resolveSession: {
          ...s.resolveSession,
          [prNumber]: { ...prev, status: "idle", cancelFn: undefined },
        },
      };
    });
  },
}));