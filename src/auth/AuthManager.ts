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

const SECRET_ACCESS = "codeAuditor.accessToken";
const SECRET_REFRESH = "codeAuditor.refreshToken";
const SECRET_USER = "codeAuditor.user";

/**
 * AuthManager — owns the extension's authenticated session.
 *
 * Tokens arrive via a `vscode://<ext-id>/auth?token=<pairing>&backend=<url>` deep
 * link minted by the web dashboard. We redeem the single-use pairing token for a
 * JWT pair, store it in SecretStorage, and transparently refresh on expiry.
 */
export class AuthManager {
  private accessToken?: string;
  private refreshToken?: string;
  private user?: StoredUser;
  private serverUrl: string;
  private refreshing?: Promise<boolean>;

  private readonly _onDidChangeAuth = new vscode.EventEmitter<boolean>();
  public readonly onDidChangeAuth = this._onDidChangeAuth.event;

  /** Called after a successful pairing handoff; receives the optional project path. */
  public onPaired?: (projectPath: string | undefined) => Promise<void> | void;

  constructor(private readonly context: vscode.ExtensionContext, serverUrl: string) {
    this.serverUrl = serverUrl.replace(/\/+$/, "");
  }

  public getServerUrl(): string {
    return this.serverUrl;
  }

  public setServerUrl(url: string): void {
    if (url) {
      this.serverUrl = url.replace(/\/+$/, "");
    }
  }

  public isAuthenticated(): boolean {
    return Boolean(this.accessToken);
  }

  public getUser(): StoredUser | undefined {
    return this.user;
  }

  /** Load any persisted session from SecretStorage. Call once on activation. */
  public async load(): Promise<void> {
    this.accessToken = (await this.context.secrets.get(SECRET_ACCESS)) || undefined;
    this.refreshToken = (await this.context.secrets.get(SECRET_REFRESH)) || undefined;
    const rawUser = await this.context.secrets.get(SECRET_USER);
    this.user = rawUser ? (JSON.parse(rawUser) as StoredUser) : undefined;
    this._onDidChangeAuth.fire(this.isAuthenticated());
  }

  /** Register the vscode:// URI handler that catches the dashboard handoff. */
  public registerUriHandler(): vscode.Disposable {
    return vscode.window.registerUriHandler({
      handleUri: async (uri: vscode.Uri) => {
        if (uri.path !== "/auth") {
          return;
        }
        const params = new URLSearchParams(uri.query);
        const token = params.get("token") || "";
        const backend = params.get("backend") || "";

        if (!token) {
          vscode.window.showErrorMessage("Code Auditor: sign-in link is missing its token.");
          return;
        }
        if (backend) {
          this.setServerUrl(backend);
        }
        const ok = await this.redeemPairing(token);
        if (ok) {
          await this.onPaired?.(params.get("project") || undefined);
        }
      },
    });
  }

  /** Exchange a single-use pairing token for a JWT session. */
  public async redeemPairing(pairingToken: string): Promise<boolean> {
    try {
      const resp = await fetch(`${this.serverUrl}/api/auth/pairing/redeem`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pairing_token: pairingToken }),
      });

      if (!resp.ok) {
        const detail = await this.errorDetail(resp);
        vscode.window.showErrorMessage(`Code Auditor sign-in failed: ${detail}`);
        return false;
      }

      const data = (await resp.json()) as TokenResponse;
      await this.persist(data);
      vscode.window.showInformationMessage(`Code Auditor: signed in as ${data.user?.email}.`);
      return true;
    } catch (error) {
      vscode.window.showErrorMessage(
        `Code Auditor: could not reach the backend at ${this.serverUrl}.`
      );
      return false;
    }
  }

  /** Returns a valid access token, refreshing first if it is expired. */
  public async getAccessToken(): Promise<string | undefined> {
    if (!this.accessToken) {
      return undefined;
    }
    if (this.isExpired(this.accessToken)) {
      const ok = await this.refresh();
      if (!ok) {
        return undefined;
      }
    }
    return this.accessToken;
  }

  /** Rotate the access token using the refresh token. De-duplicates concurrent calls. */
  public async refresh(): Promise<boolean> {
    if (!this.refreshToken) {
      return false;
    }
    if (this.refreshing) {
      return this.refreshing;
    }

    this.refreshing = (async () => {
      try {
        const resp = await fetch(`${this.serverUrl}/api/auth/refresh`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ refresh_token: this.refreshToken }),
        });
        if (!resp.ok) {
          await this.clear();
          return false;
        }
        const data = (await resp.json()) as TokenResponse;
        await this.persist(data);
        return true;
      } catch {
        return false;
      } finally {
        this.refreshing = undefined;
      }
    })();

    return this.refreshing;
  }

  public async signOut(): Promise<void> {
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
        // Best-effort server-side revoke.
      }
    }
    await this.clear();
    vscode.window.showInformationMessage("Code Auditor: signed out.");
  }

  private async persist(data: TokenResponse): Promise<void> {
    this.accessToken = data.access_token;
    this.refreshToken = data.refresh_token;
    this.user = data.user;
    await this.context.secrets.store(SECRET_ACCESS, data.access_token);
    await this.context.secrets.store(SECRET_REFRESH, data.refresh_token);
    await this.context.secrets.store(SECRET_USER, JSON.stringify(data.user));
    this._onDidChangeAuth.fire(true);
  }

  private async clear(): Promise<void> {
    this.accessToken = undefined;
    this.refreshToken = undefined;
    this.user = undefined;
    await this.context.secrets.delete(SECRET_ACCESS);
    await this.context.secrets.delete(SECRET_REFRESH);
    await this.context.secrets.delete(SECRET_USER);
    this._onDidChangeAuth.fire(false);
  }

  private isExpired(token: string): boolean {
    try {
      const payload = JSON.parse(Buffer.from(token.split(".")[1], "base64").toString("utf-8"));
      if (!payload.exp) {
        return false;
      }
      // 30s clock-skew margin.
      return Date.now() >= payload.exp * 1000 - 30_000;
    } catch {
      return true;
    }
  }

  private async errorDetail(resp: Response): Promise<string> {
    try {
      const data = (await resp.json()) as { detail?: string };
      return data?.detail ? String(data.detail) : `HTTP ${resp.status}`;
    } catch {
      return `HTTP ${resp.status}`;
    }
  }

  public dispose(): void {
    this._onDidChangeAuth.dispose();
  }
}