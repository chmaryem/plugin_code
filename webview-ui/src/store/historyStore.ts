import { create } from "zustand";
import {
  historyApi,
  type HistoryEvent,
  type HistorySummary,
} from "../api/historyApi";
import { wsClient } from "../api/wsClient";
import { useAuthStore } from "./authStore";
import { useSettingsStore } from "./settingsStore";

// ── Types ─────────────────────────────────────────────────────────────────────

export interface HistoryFilters {
  module: string;    // "all" | "chat" | "cicd" | "smart_git"
  status: string;    // "all" | "completed" | "failed" | "pending"
  dateRange: string; // "all" | "today" | "7d" | "30d"
}

/** Stat-card → filter shortcut. Clicking a card scopes the unified timeline. */
export type CardFilter = "chat" | "cicd" | "smart_git" | "open_issues";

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
  selectedEvent: HistoryEvent | null;

  // ── UI ─────────────────────────────────────────────────────────────────────
  filters: HistoryFilters;
  searchQuery: string;

  // ── Pagination ─────────────────────────────────────────────────────────────
  timelineCursor: string | null;
  timelineHasMore: boolean;

  // ── Loading / error ────────────────────────────────────────────────────────
  loadingSummary: boolean;
  loadingTimeline: boolean;
  loadingDetail: boolean;
  error: string | null;

  // ── Actions ────────────────────────────────────────────────────────────────
  fetchSummary: () => Promise<void>;
  fetchTimeline: (reset?: boolean) => Promise<void>;
  fetchMoreTimeline: () => Promise<void>;
  selectEvent: (id: string) => Promise<void>;
  clearSelectedEvent: () => void;
  setFilters: (patch: Partial<HistoryFilters>) => void;
  applyCardFilter: (card: CardFilter) => void;
  setSearch: (q: string) => void;
  refresh: () => Promise<void>;
  reset: () => void;
  /** Connect to WS and subscribe to history_update events. Returns unsubscribe fn. */
  subscribeToWsUpdates: () => () => void;
}

const DEFAULT_FILTERS: HistoryFilters = { module: "all", status: "all", dateRange: "all" };

// ── Store ─────────────────────────────────────────────────────────────────────

export const useHistoryStore = create<HistoryState>((set, get) => ({
  summary: null,
  timeline: [],
  selectedEvent: null,

  filters: { ...DEFAULT_FILTERS },
  searchQuery: "",

  timelineCursor: null,
  timelineHasMore: false,

  loadingSummary: false,
  loadingTimeline: false,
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

  setFilters: (patch) => {
    set((s) => ({ filters: { ...s.filters, ...patch } }));
    void get().fetchTimeline(true);
  },

  applyCardFilter: (card) => {
    // Toggle: clicking the same scope again clears it back to "all".
    const { filters } = get();
    if (card === "open_issues") {
      const next = filters.status === "failed" ? "all" : "failed";
      set((s) => ({ filters: { ...s.filters, module: "all", status: next } }));
    } else {
      const next = filters.module === card ? "all" : card;
      set((s) => ({ filters: { ...s.filters, module: next, status: "all" } }));
    }
    void get().fetchTimeline(true);
  },

  setSearch: (q) => {
    set({ searchQuery: q });
  },

  refresh: async () => {
    await Promise.all([get().fetchSummary(), get().fetchTimeline(true)]);
  },

  reset: () =>
    set({
      summary: null,
      timeline: [],
      selectedEvent: null,
      filters: { ...DEFAULT_FILTERS },
      searchQuery: "",
      timelineCursor: null,
      timelineHasMore: false,
      error: null,
    } as Partial<HistoryState>),

  subscribeToWsUpdates: () => {
    const token = useAuthStore.getState().accessToken ?? "";
    const backendUrl = useSettingsStore.getState().backendUrl;
    wsClient.connect(backendUrl, token);

    return wsClient.on("history_update", () => {
      const s = get();
      // Backend already invalidated its caches — refresh summary + the unified feed.
      if (!s.loadingSummary) void s.fetchSummary();
      if (!s.loadingTimeline) void s.fetchTimeline(true);
    });
  },
}));
