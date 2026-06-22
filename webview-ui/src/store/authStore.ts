import { create } from "zustand";
import { authApi, type TokenOut, type UserOut } from "../api/authApi";
import { ApiError } from "../api/client";

const STORAGE_KEY      = "ca:auth";
const CHAT_SESSION_PREFIX = "ca.chat.lastSession:";

export type AuthStatus = "loading" | "idle" | "codeSent" | "authenticated" | "error";

interface Persisted {
  accessToken: string;
  refreshToken: string;
  user: UserOut;
}

function loadPersisted(): Persisted | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Persisted) : null;
  } catch {
    return null;
  }
}

function savePersisted(p: Persisted) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(p));
  } catch {
    // Ignore storage errors in restricted environments.
  }
}

function clearPersisted() {
  try {
    localStorage.removeItem(STORAGE_KEY);
    // Supprime les pointeurs de session chat pour éviter la fuite cross-user.
    // Les données durables restent dans PostgreSQL — seul le pointeur local est effacé.
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(CHAT_SESSION_PREFIX)) keysToRemove.push(key);
    }
    keysToRemove.forEach((k) => localStorage.removeItem(k));
  } catch {
    // Ignore storage errors.
  }
}

interface AuthState {
  user?: UserOut;
  accessToken?: string;
  refreshToken?: string;
  status: AuthStatus;
  email: string;
  error: string;
  info: string;
  devCode?: string;
  resendIn: number;
  busy: boolean;

  setEmail: (email: string) => void;
  requestCode: (email: string) => Promise<void>;
  verifyCode: (code: string) => Promise<void>;
  refresh: () => Promise<boolean>;
  logout: () => Promise<void>;
  bootstrap: () => Promise<void>;
  resetToEmail: () => void;
  clearSession: () => void;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: undefined,
  accessToken: undefined,
  refreshToken: undefined,
  status: "idle",
  email: "",
  error: "",
  info: "",
  devCode: undefined,
  resendIn: 0,
  busy: false,

  setEmail: (email) => set({ email, error: "" }),

  requestCode: async (email) => {
    set({ busy: true, error: "", info: "", devCode: undefined });
    try {
      const res = await authApi.requestCode(email);
      set({
        status: "codeSent",
        email,
        info: res.detail,
        devCode: res.dev_code || undefined,
        resendIn: res.resend_in || 60,
        busy: false,
      });
    } catch (e) {
      const msg =
        e instanceof ApiError ? e.message : "Could not reach the backend. Check that it is running.";
      set({ busy: false, error: msg });
    }
  },

  verifyCode: async (code) => {
    set({ busy: true, error: "" });
    try {
      const t: TokenOut = await authApi.verifyCode(get().email, code);
      savePersisted({ accessToken: t.access_token, refreshToken: t.refresh_token, user: t.user });
      set({
        user: t.user,
        accessToken: t.access_token,
        refreshToken: t.refresh_token,
        status: "authenticated",
        error: "",
        info: "",
        devCode: undefined,
        busy: false,
      });
      // Recharge la liste des conversations depuis PostgreSQL après authentification.
      void import("./chatStore").then(({ useChatStore }) => {
        void useChatStore.getState().listSessions();
      });
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : "Verification failed. Please try again.";
      set({ busy: false, error: msg });
    }
  },

  refresh: async () => {
    const rt = get().refreshToken;
    if (!rt) return false;
    try {
      const t = await authApi.refreshToken(rt);
      savePersisted({ accessToken: t.access_token, refreshToken: t.refresh_token, user: t.user });
      set({
        user: t.user,
        accessToken: t.access_token,
        refreshToken: t.refresh_token,
        status: "authenticated",
      });
      return true;
    } catch {
      get().clearSession();
      return false;
    }
  },

  logout: async () => {
    const rt = get().refreshToken;
    if (rt) {
      try {
        await authApi.logout(rt);
      } catch {
        // Best-effort server-side revoke.
      }
    }
    // Reset de l'état chat en mémoire AVANT clearSession pour éviter
    // qu'un re-render intermédiaire affiche les conversations du précédent user.
    void import("./chatStore").then(({ useChatStore }) => {
      useChatStore.getState().reset();
    });
    get().clearSession();
  },

  bootstrap: async () => {
    const p = loadPersisted();
    if (!p?.accessToken) {
      set({ status: "idle" });
      return;
    }

    set({
      accessToken: p.accessToken,
      refreshToken: p.refreshToken,
      user: p.user,
      status: "loading",
    });

    try {
      const me = await authApi.me(); // validates token; apiFetch auto-refreshes on 401
      set({ user: me, status: "authenticated" });
      // Recharge les conversations de l'utilisateur depuis PostgreSQL au démarrage
      // (page reload, ouverture du dashboard après un logout/login).
      void import("./chatStore").then(({ useChatStore }) => {
        void useChatStore.getState().listSessions();
      });
    } catch {
      get().clearSession();
    }
  },

  resetToEmail: () => set({ status: "idle", error: "", info: "", devCode: undefined }),

  clearSession: () => {
    clearPersisted();
    set({
      user: undefined,
      accessToken: undefined,
      refreshToken: undefined,
      status: "idle",
      error: "",
      info: "",
      devCode: undefined,
    });
  },
}));