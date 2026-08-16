import { apiFetch } from "./client";

export interface UserOut {
  id: string;
  email: string;
  name: string;
  role: string;
}

export interface TokenOut {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
  user: UserOut;
}

export interface RequestCodeOut {
  detail: string;
  resend_in: number;
  dev_code?: string | null;
}

export interface PairingTokenOut {
  pairing_token: string;
  expires_in: number;
}

export type PairingStatus = "pending" | "redeemed" | "expired";

export interface PairingStatusOut {
  status: PairingStatus;
}

export const authApi = {
  requestCode: (email: string) =>
    apiFetch<RequestCodeOut>(
      "/api/auth/request-code",
      { method: "POST", body: JSON.stringify({ email }) },
      false,
    ),

  verifyCode: (email: string, code: string) =>
    apiFetch<TokenOut>(
      "/api/auth/verify-code",
      { method: "POST", body: JSON.stringify({ email, code }) },
      false,
    ),

  refreshToken: (refresh_token: string) =>
    apiFetch<TokenOut>(
      "/api/auth/refresh",
      { method: "POST", body: JSON.stringify({ refresh_token }) },
      false,
    ),

  me: () => apiFetch<UserOut>("/api/auth/me", { method: "GET" }, true),

  logout: (refresh_token: string) =>
    apiFetch<{ detail: string }>(
      "/api/auth/logout",
      { method: "POST", body: JSON.stringify({ refresh_token }) },
      true,
    ),

  createPairingToken: () =>
    apiFetch<PairingTokenOut>("/api/auth/pairing-token", { method: "POST" }, true),

  pairingStatus: (token: string) =>
    apiFetch<PairingStatusOut>(
      `/api/auth/pairing/${encodeURIComponent(token)}/status`,
      { method: "GET" },
      true,
    ),
};