import * as vscode from "vscode";
import { BackendClient } from "../backendClient";
import { NotificationCardPanel, NotifCardItem, NotifAction } from "./NotificationCardPanel";

export type NotifKind = "kb" | "test_gap" | "impact" | "secret";

interface NotifItem extends NotifCardItem {
  readonly id:       string;
  readonly kind:     NotifKind;
  // Charge utile selon le type (utilisée par les actions).
  readonly language?: string;
  readonly pattern?:  string;
  readonly count?:    number;
  readonly filePath?: string;   // test_gap, impact, secret
  readonly command?:  string;   // commande VS Code à exécuter sur l'action primaire
}

export class NotificationsProvider implements vscode.Disposable {
  private _pending: NotifItem[] = [];

  /**
   * @param _client       BackendClient — used to call approveKbRule()/rejectKbRule()
   * @param _flash        Delegate to StatusBarManager.flashMessage()
   * @param _setBadge     Sets the TreeView panel badge (0 = hide)
   * @param _extensionUri Used by NotificationCardPanel for CSP resource roots
   */
  constructor(
    private readonly _client:       BackendClient,
    private readonly _flash:        (msg: string, ms?: number) => void,
    private readonly _setBadge:     (n: number) => void,
    private readonly _extensionUri: vscode.Uri,
  ) {
    this._updateBadge();
  }

  // ── Push API par type ────────────────────────────────────────────────────────

  /** Pattern KB appris — Accept/Reject/Later. */
  pushKb(language: string, pattern: string, count: number): void {
    const id = `kb:${language}:${pattern}`;
    this._upsert({
      id, kind: "kb", language, pattern, count,
      title:    pattern.replace(/_/g, " "),
      subtitle: language,
      meta:     `Detected ${count} time${count !== 1 ? "s" : ""} in this project`,
      actions:  ["accept", "reject", "later"],
    });
  }

  /** Fichier sans test — Generate / Dismiss. */
  pushTestGap(filePath: string, recommendation: string): void {
    const name = filePath.split(/[\\/]/).pop() ?? filePath;
    const id = `test_gap:${filePath}`;
    this._upsert({
      id, kind: "test_gap", filePath,
      command:  "codeAuditor.generateTests",
      title:    `Missing tests · ${name}`,
      subtitle: "test gap",
      meta:     recommendation,
      actions:  ["primary", "dismiss"],
      primaryLabel: "Generate tests",
    });
  }

  /** Fichier impacté en aval — Open / Dismiss. */
  pushImpact(sourceFile: string, impactedFile: string, risk: string): void {
    const srcName = sourceFile.split(/[\\/]/).pop() ?? sourceFile;
    const impName = impactedFile.split(/[\\/]/).pop() ?? impactedFile;
    const id = `impact:${impactedFile}`;
    this._upsert({
      id, kind: "impact", filePath: impactedFile,
      command:  "",  // ouverture gérée directement (vscode.open)
      title:    `Impacted · ${impName}`,
      subtitle: `risk ${risk}`,
      meta:     `Changed by ${srcName} — review the downstream impact`,
      actions:  ["primary", "dismiss"],
      primaryLabel: "Open file",
    });
  }

  /** Secret détecté / commit bloqué — Resolve / Dismiss. */
  pushSecret(label: string, count: number): void {
    const id = `secret:${label}`;
    this._upsert({
      id, kind: "secret",
      command:  "codeAuditor.scanSecrets",
      title:    label,
      subtitle: "commit blocked",
      meta:     `${count} item${count !== 1 ? "s" : ""} must be resolved before commit`,
      actions:  ["primary", "dismiss"],
      primaryLabel: "Resolve",
    });
  }

  private _upsert(item: NotifItem): void {
    this._pending = this._pending.filter((i) => i.id !== item.id);
    this._pending.push(item);
    this._updateBadge();
    NotificationCardPanel.instance?.setItems(this._pending);
  }

  // ── Panel opener (déclenché par l'icône 🔔 — ne s'ouvre jamais seul) ──────────

  showPanel(): void {
    if (this._pending.length === 0) {
      this._flash("$(bell) No pending notifications.");
      return;
    }

    const panel = NotificationCardPanel.open(this._extensionUri);
    panel.setItems(this._pending);

    panel.onAction = async (id, action) => {
      const item = this._pending.find((i) => i.id === id);
      if (!item) return;
      await this._handleAction(item, action, panel);
    };

    panel.onClose = () => this._updateBadge();
  }

  private async _handleAction(
    item: NotifItem,
    action: NotifAction,
    panel: NotificationCardPanel,
  ): Promise<void> {
    // "Later" : re-file en fin de liste sans rien faire.
    if (action === "later") {
      this._pending = this._pending.filter((i) => i.id !== item.id);
      this._pending.push(item);
      panel.setItems(this._pending);
      this._updateBadge();
      return;
    }

    // KB Accept/Reject → backend.
    if (item.kind === "kb") {
      const label = (item.pattern ?? "").replace(/_/g, " ");
      if (action === "accept") {
        try {
          await this._client.approveKbRule(item.language!, item.pattern!);
          this._flash(`$(check) KB rule accepted: ${label}`);
        } catch (e) {
          this._flash(`$(error) KB accept failed: ${e instanceof Error ? e.message : String(e)}`, 6000);
          return;
        }
      } else if (action === "reject") {
        this._flash(`$(trash) KB pattern rejected: ${label}`);
      }
    }

    // Action primaire (Generate / Open / Resolve) → commande ou ouverture fichier.
    if (action === "primary") {
      if (item.kind === "impact" && item.filePath) {
        try {
          const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(item.filePath));
          await vscode.window.showTextDocument(doc);
        } catch {
          this._flash(`$(warning) Cannot open: ${item.filePath.split(/[\\/]/).pop()}`, 5000);
        }
      } else if (item.command) {
        await vscode.commands.executeCommand(item.command);
      }
    }

    // Tout sauf "later" retire la notification.
    this._pending = this._pending.filter((i) => i.id !== item.id);
    this._updateBadge();
    panel.setItems(this._pending);
  }

  get pendingCount(): number { return this._pending.length; }

  /** Alias legacy. */
  showKbQuickPick(): void { this.showPanel(); }

  // ── Internals ────────────────────────────────────────────────────────────────

  private _updateBadge(): void {
    this._setBadge(this._pending.length);
  }

  dispose(): void {
    NotificationCardPanel.instance?.dispose();
  }
}
