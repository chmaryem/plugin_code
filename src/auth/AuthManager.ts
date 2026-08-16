import * as crypto from "crypto";
import * as os from "os";
import * as vscode from "vscode";

interface StoredUser {
  id: string;
  email: string;
  name: string;
  role: string;
}

interface TokenResponse {
  access_token: string;
  refresh_token: string;
  user: StoredUser;
}

/** Pending PKCE state kept in memory while waiting for the browser callback. */
interface PendingAuth {
  state: string;
  codeVerifier: string;
  expiresAt: number;
}

const SECRET_ACCESS    = "codeAuditor.accessToken";
const SECRET_REFRESH   = "codeAuditor.refreshToken";
const SECRET_USER      = "codeAuditor.user";
const SECRET_DEVICE_ID = "codeAuditor.deviceId";

export type AuthState =
  | "unauthenticated"
  | "signing-in"
  | "authenticated"
  | "expired"
  | "backend-unreachable";

/**
 * AuthManager — owns the extension's authenticated session.
 *
 * Supports two sign-in flows:
 *   1. Browser PKCE flow  — startBrowserSignIn() opens the backend login page,
 *      the user completes OTP in the browser, the backend redirects to
 *      vscode://code-auditor.code-auditor-ai/auth-callback, and
 *      handleVscodeCallback() exchanges the code for JWT tokens.
 *
 *   2. Pairing token flow — redeemPairing() redeems a short-lived token minted
 *      by the web dashboard (existing flow, unchanged).
 */
export class AuthManager {
  private accessToken?: string;
  private refreshToken?: string;
  private user?: StoredUser;
  private deviceId?: string;
  private serverUrl: string;
  private refreshing?: Promise<boolean>;

  /** In-flight PKCE state while waiting for the browser callback (max 5 min). */
  private pendingAuth?: PendingAuth;

  private _authState: AuthState = "unauthenticated";

  private readonly _onDidChangeAuth = new vscode.EventEmitter<boolean>();
  public readonly onDidChangeAuth = this._onDidChangeAuth.event;

  private readonly _onDidChangeState = new vscode.EventEmitter<AuthState>();
  public readonly onDidChangeState = this._onDidChangeState.event;

  /** Called after a successful sign-in; receives the optional project path. */
  public onPaired?: (projectPath: string | undefined) => Promise<void> | void;

  constructor(private readonly context: vscode.ExtensionContext, serverUrl: string) {
    this.serverUrl = serverUrl.replace(/\/+$/, "");
  }

  public getServerUrl(): string { return this.serverUrl; }

  public setServerUrl(url: string): void {
    if (url) this.serverUrl = url.replace(/\/+$/, "");
  }

  public isAuthenticated(): boolean { return Boolean(this.accessToken); }
  public getUser(): StoredUser | undefined { return this.user; }
  public getAuthState(): AuthState { return this._authState; }
  public getDeviceId(): string | undefined { return this.deviceId; }

  // ── Initialisation ──────────────────────────────────────────────────────────

  /** Load any persisted session from SecretStorage. Call once on activation. */
  public async load(): Promise<void> {
    this.accessToken = (await this.context.secrets.get(SECRET_ACCESS)) || undefined;
    this.refreshToken = (await this.context.secrets.get(SECRET_REFRESH)) || undefined;
    const rawUser = await this.context.secrets.get(SECRET_USER);
    this.user = rawUser ? (JSON.parse(rawUser) as StoredUser) : undefined;

    // Stable device ID — created once per machine, persisted in OS keychain.
    this.deviceId = (await this.context.secrets.get(SECRET_DEVICE_ID)) || undefined;
    if (!this.deviceId) {
      this.deviceId = crypto.randomUUID();
      await this.context.secrets.store(SECRET_DEVICE_ID, this.deviceId);
    }

    this._setAuthState(this.isAuthenticated() ? "authenticated" : "unauthenticated");
  }

  // ── URI Handler ─────────────────────────────────────────────────────────────

  /**
   * Register the vscode:// URI handler.
   * Handles two paths:
   *   /auth           → pairing token from dashboard (existing flow)
   *   /auth-callback  → PKCE callback from browser login (new flow)
   */
  public registerUriHandler(): vscode.Disposable {
    return vscode.window.registerUriHandler({
      handleUri: async (uri: vscode.Uri) => {
        if (uri.path === "/auth") {
          await this._handlePairingUri(uri);
        } else if (uri.path === "/auth-callback") {
          await this.handleVscodeCallback(uri);
        }
      },
    });
  }

  // ── Browser PKCE Flow ───────────────────────────────────────────────────────

  /**
   * Open the backend login page in the browser.
   * Generates a PKCE code_verifier + code_challenge and a random state value,
   * then opens the browser at /api/auth/vscode-login with those parameters.
   */
  public async startBrowserSignIn(): Promise<void> {
    // Guard against duplicate invocations. startBrowserSignIn has several entry
    // points (startup prompt, command, sidebar, status bar). If a sign-in is
    // already in flight, minting a *second* state would open a second browser
    // tab and orphan the first poll loop — the user could then complete OTP on
    // a tab whose state the extension is no longer watching, leaving the poll
    // stuck on {"status":"pending"} forever. Instead, re-open the SAME login URL
    // for the existing state so there is only ever one live PKCE state.
    if (this.pendingAuth && Date.now() < this.pendingAuth.expiresAt) {
      await vscode.env.openExternal(this._buildLoginUrl(this.pendingAuth));
      return;
    }

    this._setAuthState("signing-in");

    const state = crypto.randomUUID();
    const codeVerifier = this._generateCodeVerifier();

    // Store pending state in memory (no need for SecretStorage — short-lived).
    this.pendingAuth = {
      state,
      codeVerifier,
      expiresAt: Date.now() + 5 * 60 * 1000, // 5 minutes
    };

    await vscode.env.openExternal(this._buildLoginUrl(this.pendingAuth));

    // Polling fallback: in Extension Development Host the vscode:// deep link often
    // opens a regular VS Code window and misses the URI handler. Poll the backend
    // every 3 s so sign-in completes automatically regardless.
    void this._pollForAuthCode(state, codeVerifier);
  }

  /** Build the /api/auth/vscode-login URL for a pending PKCE state. */
  private _buildLoginUrl(pending: PendingAuth): vscode.Uri {
    const codeChallenge = this._generateCodeChallenge(pending.codeVerifier);
    return vscode.Uri.parse(
      `${this.serverUrl}/api/auth/vscode-login` +
      `?state=${encodeURIComponent(pending.state)}` +
      `&code_challenge=${encodeURIComponent(codeChallenge)}` +
      `&code_challenge_method=S256`
    );
  }

  /**
   * Receive the vscode://code-auditor.code-auditor-ai/auth-callback URI.
   * Extracts code + state, validates against pending PKCE state,
   * and exchanges the code for JWT tokens.
   */
  public async handleVscodeCallback(uri: vscode.Uri): Promise<void> {
    const params = new URLSearchParams(uri.query);
    const code  = params.get("code")  || "";
    const state = params.get("state") || "";

    if (!code || !state) {
      vscode.window.showErrorMessage("Code Auditor: sign-in callback is missing parameters.");
      this._setAuthState("unauthenticated");
      return;
    }

    // Validate pending state.
    if (!this.pendingAuth || this.pendingAuth.state !== state) {
      // Polling may have already handled this (pendingAuth consumed). Ignore silently.
      return;
    }
    if (Date.now() > this.pendingAuth.expiresAt) {
      this.pendingAuth = undefined;
      vscode.window.showErrorMessage("Code Auditor: sign-in timed out. Please try again.");
      this._setAuthState("unauthenticated");
      return;
    }

    const { codeVerifier } = this.pendingAuth;
    this.pendingAuth = undefined; // single-use — consume so polling loop exits
    await this._exchangeCode(code, state, codeVerifier);
  }

  /**
   * Poll /api/auth/vscode/pending/{state} every 3 s until OTP is verified in the browser.
   * Fallback for Extension Development Host where the vscode:// deep link fires in a
   * different VS Code window and the URI handler is never called.
   */
  private async _pollForAuthCode(state: string, codeVerifier: string): Promise<void> {
    const deadline = Date.now() + 5 * 60 * 1000; // 5 min
    while (this.pendingAuth?.state === state && Date.now() < deadline) {
      await new Promise<void>((r) => setTimeout(r, 3000));
      if (this.pendingAuth?.state !== state) break; // deep link already handled it

      try {
        const resp = await fetch(
          `${this.serverUrl}/api/auth/vscode/pending/${encodeURIComponent(state)}`
        );
        if (!resp.ok) continue;
        const data = (await resp.json()) as { status: string; code?: string };
        if (data.status === "ready" && data.code) {
          this.pendingAuth = undefined; // consume so deep link handler ignores
          await this._exchangeCode(data.code, state, codeVerifier);
          return;
        }
      } catch {
        // network hiccup — retry on next tick
      }
    }
  }

  /** Exchange a single-use auth_code + PKCE verifier for a JWT pair. */
  private async _exchangeCode(code: string, state: string, codeVerifier: string): Promise<void> {
    try {
      const resp = await fetch(`${this.serverUrl}/api/auth/vscode/token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code,
          state,
          pkce_verifier: codeVerifier,
          device_id:   this.deviceId,
          device_name: os.hostname(),
        }),
      });

      if (!resp.ok) {
        const detail = await this._errorDetail(resp);
        vscode.window.showErrorMessage(`Code Auditor sign-in failed: ${detail}`);
        this._setAuthState("unauthenticated");
        return;
      }

      const data = (await resp.json()) as TokenResponse;
      await this._persist(data);
      vscode.window.showInformationMessage(`Code Auditor: signed in as ${data.user?.email}.`);
      await this.onPaired?.(undefined);
    } catch {
      vscode.window.showErrorMessage(
        `Code Auditor: could not reach the backend at ${this.serverUrl}.`
      );
      this._setAuthState("backend-unreachable");
    }
  }

 
  private async _handlePairingUri(uri: vscode.Uri): Promise<void> {
    const params  = new URLSearchParams(uri.query);
    const token   = params.get("token")   || "";
    const backend = params.get("backend") || "";

    if (!token) {
      vscode.window.showErrorMessage("Code Auditor: sign-in link is missing its token.");
      return;
    }
    if (backend) this.setServerUrl(backend);

    const ok = await this.redeemPairing(token);
    if (ok) await this.onPaired?.(params.get("project") || undefined);
  }

 
  public async redeemPairing(pairingToken: string): Promise<boolean> {
    this._setAuthState("signing-in");
    try {
      const resp = await fetch(`${this.serverUrl}/api/auth/pairing/redeem`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pairing_token: pairingToken }),
      });

      if (!resp.ok) {
        const detail = await this._errorDetail(resp);
        vscode.window.showErrorMessage(`Code Auditor sign-in failed: ${detail}`);
        this._setAuthState("unauthenticated");
        return false;
      }

      const data = (await resp.json()) as TokenResponse;
      await this._persist(data);
      vscode.window.showInformationMessage(`Code Auditor: signed in as ${data.user?.email}.`);
      return true;
    } catch {
      vscode.window.showErrorMessage(
        `Code Auditor: could not reach the backend at ${this.serverUrl}.`
      );
      this._setAuthState("backend-unreachable");
      return false;
    }
  }

 
  public async getAccessToken(): Promise<string | undefined> {
    if (!this.accessToken) return undefined;
    if (this._isExpired(this.accessToken)) {
      const ok = await this.refresh();
      if (!ok) return undefined;
    }
    return this.accessToken;
  }

  
  public async refresh(): Promise<boolean> {
    if (!this.refreshToken) return false;
    if (this.refreshing) return this.refreshing;

    this.refreshing = (async () => {
      try {
        const resp = await fetch(`${this.serverUrl}/api/auth/refresh`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ refresh_token: this.refreshToken }),
        });
        if (!resp.ok) {
          await this._clear();
          this._setAuthState("expired");
          return false;
        }
        const data = (await resp.json()) as TokenResponse;
        await this._persist(data);
        return true;
      } catch {
        this._setAuthState("backend-unreachable");
        return false;
      } finally {
        this.refreshing = undefined;
      }
    })();

    return this.refreshing;
  }

  // Hook wired in extension.ts to stop the Watch (client state + backend watcher +
  // cached events snapshot) BEFORE tokens are cleared. Without this, the backend
  // FileWatcher and its _watch_last_events snapshot survived the logout, so the
  // next sign-in + reload replayed the previous session's stale analysis results
  // into the tree even though the developer made no new edit.
  public onSignOut?: () => Promise<void> | void;

  public async signOut(): Promise<void> {
    // Tear down Watch first — while we still hold a valid token to reach /watch/stop.
    try {
      await this.onSignOut?.();
    } catch {
      // Best-effort — never block sign-out on a watch-teardown error.
    }

    if (this.refreshToken) {
      try {
        await fetch(`${this.serverUrl}/api/auth/logout`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(this.accessToken ? { Authorization: `Bearer ${this.accessToken}` } : {}),
          },
          body: JSON.stringify({ refresh_token: this.refreshToken }),
        });
      } catch {
       
      }
    }
    await this._clear();
    vscode.window.showInformationMessage("Code Auditor: signed out.");
  }

 

  private _generateCodeVerifier(): string {

    return crypto.randomBytes(32).toString("base64url");
  }

  private _generateCodeChallenge(verifier: string): string {
   
    return crypto.createHash("sha256").update(verifier).digest("base64url");
  }

 
  private async _persist(data: TokenResponse): Promise<void> {
    this.accessToken  = data.access_token;
    this.refreshToken = data.refresh_token;
    this.user         = data.user;
    await this.context.secrets.store(SECRET_ACCESS,  data.access_token);
    await this.context.secrets.store(SECRET_REFRESH, data.refresh_token);
    await this.context.secrets.store(SECRET_USER,    JSON.stringify(data.user));
    this._setAuthState("authenticated");
    this._onDidChangeAuth.fire(true);
  }

  private async _clear(): Promise<void> {
    this.accessToken  = undefined;
    this.refreshToken = undefined;
    this.user         = undefined;
    this.pendingAuth  = undefined; // drop any in-flight sign-in so Sign Out gives a clean restart
    await this.context.secrets.delete(SECRET_ACCESS);
    await this.context.secrets.delete(SECRET_REFRESH);
    await this.context.secrets.delete(SECRET_USER);
    this._setAuthState("unauthenticated");
    this._onDidChangeAuth.fire(false);
  }

  private _setAuthState(state: AuthState): void {
    if (this._authState === state) return;
    this._authState = state;
    this._onDidChangeState.fire(state);
  }

  private _isExpired(token: string): boolean {
    try {
      const payload = JSON.parse(Buffer.from(token.split(".")[1], "base64").toString("utf-8"));
      if (!payload.exp) return false;
      return Date.now() >= payload.exp * 1000 - 30_000; // 30s clock-skew margin
    } catch {
      return true;
    }
  }

  private async _errorDetail(resp: Response): Promise<string> {
    try {
      const data = (await resp.json()) as { detail?: string };
      return data?.detail ? String(data.detail) : `HTTP ${resp.status}`;
    } catch {
      return `HTTP ${resp.status}`;
    }
  }

  public dispose(): void {
    this._onDidChangeAuth.dispose();
    this._onDidChangeState.dispose();
  }
}
