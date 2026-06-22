import { create } from "zustand";
import {
  historyApi,
  type ConversationItem,
  type CICDItem,
  type FixItem,
  type GitReviewItem,
  type HistoryEvent,
  type HistorySummary,
  type MemoryFact,
} from "../api/historyApi";
import { wsClient } from "../api/wsClient";
import { useAuthStore } from "./authStore";
import { useSettingsStore } from "./settingsStore";

// ── Types ─────────────────────────────────────────────────────────────────────

export type HistoryTab =
  | "timeline"
  | "conversations"
  | "cicd"
  | "git"
  | "fixes"
  | "memory";

export interface HistoryFilters {
  module: string;    // "all" | "chat" | "cicd" | "smart_git" | "fixes"
  status: string;    // "all" | "completed" | "failed" | "pending"
  dateRange: string; // "all" | "today" | "7d" | "30d"
}

function dateRangeBounds(range: string): { date_from?: string; date_to?: string } {
  if (range === "all") return {};
  const now = new Date();
  const to = now.toISOString();
  if (range === "today") {
    const from = new Date(now);
    from.setHours(0, 0, 0, 0);
    return { date_from: from.toISOString(), date_to: to };
  }
  const days = range === "7d" ? 7 : 30;
  const from = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  return { date_from: from.toISOString(), date_to: to };
}

interface HistoryState {
  // ── Data ───────────────────────────────────────────────────────────────────
  summary: HistorySummary | null;
  timeline: HistoryEvent[];
  conversations: ConversationItem[];
  cicdList: CICDItem[];
  gitList: GitReviewItem[];
  fixesList: FixItem[];
  memoryFacts: MemoryFact[];
  selectedEvent: HistoryEvent | null;

  // ── UI ─────────────────────────────────────────────────────────────────────
  activeTab: HistoryTab;
  filters: HistoryFilters;
  searchQuery: string;

  // ── Pagination ─────────────────────────────────────────────────────────────
  timelineCursor: string | null;
  timelineHasMore: boolean;
  tabCursor: string | null;
  tabHasMore: boolean;

  // ── Loading / error ────────────────────────────────────────────────────────
  loadingSummary: boolean;
  loadingTimeline: boolean;
  loadingTab: boolean;
  loadingDetail: boolean;
  error: string | null;

  // ── Actions ────────────────────────────────────────────────────────────────
  fetchSummary: () => Promise<void>;
  fetchTimeline: (reset?: boolean) => Promise<void>;
  fetchMoreTimeline: () => Promise<void>;
  fetchActiveTab: (reset?: boolean) => Promise<void>;
  fetchMoreTab: () => Promise<void>;
  selectEvent: (id: string) => Promise<void>;
  clearSelectedEvent: () => void;
  setTab: (tab: HistoryTab) => void;
  setFilters: (patch: Partial<HistoryFilters>) => void;
  setSearch: (q: string) => void;
  refresh: () => Promise<void>;
  reset: () => void;
  /** Connect to WS and subscribe to history_update events. Returns unsubscribe fn. */
  subscribeToWsUpdates: () => () => void;
}

// ── Store ─────────────────────────────────────────────────────────────────────

export const useHistoryStore = create<HistoryState>((set, get) => ({
  summary: null,
  timeline: [],
  conversations: [],
  cicdList: [],
  gitList: [],
  fixesList: [],
  memoryFacts: [],
  selectedEvent: null,

  activeTab: "timeline",
  filters: { module: "all", status: "all", dateRange: "all" },
  searchQuery: "",

  timelineCursor: null,
  timelineHasMore: false,
  tabCursor: null,
  tabHasMore: false,

  loadingSummary: false,
  loadingTimeline: false,
  loadingTab: false,
  loadingDetail: false,
  error: null,

  fetchSummary: async () => {
    set({ loadingSummary: true, error: null });
    try {
      const data = await historyApi.getSummary();
      set({ summary: data });
    } catch (e) {
      set({ error: e instanceof Error ? e.message : "Failed to load summary" });
    } finally {
      set({ loadingSummary: false });
    }
  },

  fetchTimeline: async (reset = true) => {
    const { filters, searchQuery, timelineCursor } = get();
    if (get().loadingTimeline) return;

    set({ loadingTimeline: true, error: null });
    if (reset) set({ timeline: [], timelineCursor: null });

    try {
      const bounds = dateRangeBounds(filters.dateRange);
      const data = await historyApi.getTimeline({
        module:    filters.module !== "all" ? filters.module : undefined,
        status:    filters.status !== "all" ? filters.status : undefined,
        q:         searchQuery || undefined,
        cursor:    reset ? undefined : (timelineCursor ?? undefined),
        ...bounds,
      });

      set((s) => ({
        timeline:        reset ? data.events : [...s.timeline, ...data.events],
        timelineCursor:  data.next_cursor,
        timelineHasMore: data.has_more,
      }));
    } catch (e) {
      set({ error: e instanceof Error ? e.message : "Failed to load timeline" });
    } finally {
      set({ loadingTimeline: false });
    }
  },

  fetchMoreTimeline: async () => {
    if (!get().timelineHasMore || get().loadingTimeline) return;
    await get().fetchTimeline(false);
  },

  fetchActiveTab: async (reset = true) => {
    const { activeTab } = get();
    if (activeTab === "timeline") {
      await get().fetchTimeline(reset);
      return;
    }
    if (get().loadingTab) return;

    set({ loadingTab: true, error: null });
    if (reset) set({ tabCursor: null });

    try {
      const cursor = reset ? undefined : (get().tabCursor ?? undefined);

      if (activeTab === "conversations") {
        const data = await historyApi.getConversations(cursor);
        set((s) => ({
          conversations: reset ? data.conversations : [...s.conversations, ...data.conversations],
          tabCursor: data.next_cursor,
          tabHasMore: data.has_more,
        }));
      } else if (activeTab === "cicd") {
        const data = await historyApi.getCICD(cursor);
        set((s) => ({
          cicdList: reset ? data.analyses : [...s.cicdList, ...data.analyses],
          tabCursor: data.next_cursor,
          tabHasMore: data.has_more,
        }));
      } else if (activeTab === "git") {
        const data = await historyApi.getGit(cursor);
        set((s) => ({
          gitList: reset ? data.reviews : [...s.gitList, ...data.reviews],
          tabCursor: data.next_cursor,
          tabHasMore: data.has_more,
        }));
      } else if (activeTab === "fixes") {
        const data = await historyApi.getFixes(cursor);
        set((s) => ({
          fixesList: reset ? data.fixes : [...s.fixesList, ...data.fixes],
          tabCursor: data.next_cursor,
          tabHasMore: data.has_more,
        }));
      } else if (activeTab === "memory") {
        const data = await historyApi.getMemory();
        set({ memoryFacts: data.facts, tabHasMore: false });
      }
    } catch (e) {
      set({ error: e instanceof Error ? e.message : "Failed to load data" });
    } finally {
      set({ loadingTab: false });
    }
  },

  fetchMoreTab: async () => {
    if (!get().tabHasMore || get().loadingTab) return;
    await get().fetchActiveTab(false);
  },

  selectEvent: async (id: string) => {
    set({ loadingDetail: true });
    try {
      const event = await historyApi.getEventDetail(id);
      set({ selectedEvent: event });
    } catch {
      // Keep previous selection on failure
    } finally {
      set({ loadingDetail: false });
    }
  },

  clearSelectedEvent: () => set({ selectedEvent: null }),

  setTab: (tab) => {
    set({ activeTab: tab, selectedEvent: null, tabCursor: null, tabHasMore: false });
    void get().fetchActiveTab(true);
  },

  setFilters: (patch) => {
    set((s) => ({ filters: { ...s.filters, ...patch } }));
    void get().fetchTimeline(true);
  },

  setSearch: (q) => {
    set({ searchQuery: q });
  },

  refresh: async () => {
    await Promise.all([get().fetchSummary(), get().fetchActiveTab(true)]);
  },

  reset: () =>
    set({
      summary: null,
      timeline: [],
      conversations: [],
      cicdList: [],
      gitList: [],
      fixesList: [],
      memoryFacts: [],
      selectedEvent: null,
      activeTab: "timeline",
      filters: { module: "all", status: "all", dateRange: "all" },
      searchQuery: "",
      timelineCursor: null,
      timelineHasMore: false,
      tabCursor: null,
      tabHasMore: false,
      error: null,
    } as Partial<HistoryState>),

  subscribeToWsUpdates: () => {
    const token = useAuthStore.getState().accessToken ?? "";
    const backendUrl = useSettingsStore.getState().backendUrl;
    wsClient.connect(backendUrl, token);

    const MODULE_TO_TAB: Record<string, HistoryTab> = {
      cicd:      "cicd",
      smart_git: "git",
      chat:      "conversations",
      fixes:     "fixes",
    };

    return wsClient.on("history_update", (data) => {
      const s = get();
      // Refresh summary cards — cache was already invalidated by backend
      if (!s.loadingSummary) void s.fetchSummary();
      // If the active tab matches the updated module, refresh its list too
      const targetTab = MODULE_TO_TAB[data.module as string];
      if (targetTab && s.activeTab === targetTab && !s.loadingTab) {
        void s.fetchActiveTab(true);
      }
    });
  },
}));
