import * as vscode from "vscode";
import type { AuthManager, AuthState } from "./AuthManager";

/**
 * AuthStatusBarItem — shows the current auth state in the VS Code status bar.
 *
 * States:
 *   unauthenticated  → "$(lock) Sign in to Code Auditor"  (warning colour)
 *   signing-in       → "$(loading~spin) Signing in…"
 *   authenticated    → "$(check) user@domain.tn"          (default colour)
 *   expired          → "$(warning) Session expired"        (warning colour)
 *   backend-unreachable → "$(plug) Local mode"            (muted colour)
 *
 * Clicking the item opens a QuickPick with contextual actions.
 */
export class AuthStatusBarItem implements vscode.Disposable {
  private readonly _item: vscode.StatusBarItem;
  private readonly _disposables: vscode.Disposable[] = [];

  constructor(private readonly authManager: AuthManager) {
    this._item = vscode.window.createStatusBarItem(
      vscode.StatusBarAlignment.Right,
      // Priority: just below the standard language mode selector.
      99
    );
    this._item.command = "codeAuditor.authQuickPick";
    this._item.show();

    // Reflect initial state.
    this._render(authManager.getAuthState(), authManager.getUser()?.email);

    // Keep in sync as auth state changes.
    this._disposables.push(
      authManager.onDidChangeState((state) => {
        this._render(state, authManager.getUser()?.email);
      })
    );
  }

  private _render(state: AuthState, email?: string): void {
    switch (state) {
      case "unauthenticated":
        this._item.text    = "$(lock) Sign in to Code Auditor";
        this._item.tooltip = "Click to sign in to Code Auditor AI";
        this._item.color   = new vscode.ThemeColor("statusBarItem.warningForeground");
        this._item.backgroundColor = new vscode.ThemeColor("statusBarItem.warningBackground");
        break;

      case "signing-in":
        this._item.text    = "$(loading~spin) Signing in…";
        this._item.tooltip = "Waiting for browser sign-in to complete";
        this._item.color   = undefined;
        this._item.backgroundColor = undefined;
        break;

      case "authenticated":
        this._item.text    = `$(check) ${email ?? "Code Auditor"}`;
        this._item.tooltip = `Signed in as ${email ?? "unknown"}\nClick for options`;
        this._item.color   = undefined;
        this._item.backgroundColor = undefined;
        break;

      case "expired":
        this._item.text    = "$(warning) Session expired";
        this._item.tooltip = "Your session has expired — click to sign in again";
        this._item.color   = new vscode.ThemeColor("statusBarItem.warningForeground");
        this._item.backgroundColor = new vscode.ThemeColor("statusBarItem.warningBackground");
        break;

      case "backend-unreachable":
        this._item.text    = "$(plug) Local mode";
        this._item.tooltip = "Backend unreachable — AI features disabled. Click to retry.";
        this._item.color   = new vscode.ThemeColor("statusBarItem.prominentForeground");
        this._item.backgroundColor = undefined;
        break;
    }
  }

  dispose(): void {
    this._item.dispose();
    this._disposables.forEach(d => d.dispose());
  }
}

/**
 * Register the QuickPick command wired to the status bar item click.
 * Returns a Disposable to add to context.subscriptions.
 */
export function registerAuthQuickPick(
  authManager: AuthManager,
  context: vscode.ExtensionContext
): vscode.Disposable {
  return vscode.commands.registerCommand("codeAuditor.authQuickPick", async () => {
    const state    = authManager.getAuthState();
    const user     = authManager.getUser();
    const isAuthed = authManager.isAuthenticated();

    type Item = vscode.QuickPickItem & { action: string };

    const items: Item[] = [];

    if (!isAuthed || state === "expired") {
      items.push({
        label:       "$(browser) Sign in via browser",
        description: "Opens the login page in your default browser",
        action:      "browser-signin",
      });
      items.push({
        label:       "$(key) Paste pairing token",
        description: "Use a token generated on the Code Auditor dashboard",
        action:      "paste-token",
      });
    }

    if (isAuthed) {
      items.push({
        label:       "$(account) Signed in",
        description: user?.email ?? "",
        action:      "status",
      });
      items.push({
        label:       "$(sign-out) Sign out",
        description: "",
        action:      "sign-out",
      });
    }

    if (state === "backend-unreachable") {
      items.push({
        label:       "$(refresh) Retry connection",
        description: `Reconnect to ${authManager.getServerUrl()}`,
        action:      "retry",
      });
    }

    items.push({
      label:       "$(link-external) Open dashboard",
      description: "",
      action:      "open-dashboard",
    });

    const picked = await vscode.window.showQuickPick(items, {
      placeHolder: isAuthed
        ? `Signed in as ${user?.email ?? "unknown"}`
        : "Code Auditor AI — sign in to enable AI features",
    });

    if (!picked) return;

    switch (picked.action) {
      case "browser-signin":
        await authManager.startBrowserSignIn();
        break;

      case "paste-token": {
        const token = await vscode.window.showInputBox({
          title:         "Code Auditor — paste pairing token",
          prompt:        "Paste the pairing token from the dashboard Watch page",
          password:      true,
          ignoreFocusOut: true,
          placeHolder:   "Pairing token",
        });
        if (token) await authManager.redeemPairing(token.trim());
        break;
      }

      case "status":
        vscode.window.showInformationMessage(
          `Code Auditor: signed in as ${user?.email ?? "unknown"} (${user?.role ?? "Developer"}).`
        );
        break;

      case "sign-out":
        await authManager.signOut();
        break;

      case "retry":
        if (authManager.isAuthenticated()) {
          await authManager.refresh();
        } else {
          await authManager.startBrowserSignIn();
        }
        break;

      case "open-dashboard":
        await vscode.env.openExternal(vscode.Uri.parse(authManager.getServerUrl()));
        break;
    }
  });
}
