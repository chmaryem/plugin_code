/**
 * NotificationsProvider.ts — KB approval badge + card panel manager.
 *
 * Design principle: push the signal, let the developer pull the detail.
 *
 *   Signal  (passive)  →  Code Auditor panel title badge  N
 *   Detail  (active)   →  developer clicks badge → card panel opens (Beside, preserveFocus)
 *                         Cards: Accept / Reject / Later per KB suggestion
 *
 * The card panel NEVER auto-opens. It opens only when the developer
 * explicitly triggers codeAuditor.showNotifications.
 *
 * All other signals use their natural VS Code surface:
 *   commit_lint / git_ready  →  Smart Git tree  +  showGitRecommendation
 *   test_gap                 →  CodeLens  $(beaker) Generate tests
 *   dependency_impact        →  CodeLens  $(warning) N impacted files
 */

import * as vscode from "vscode";
import { BackendClient } from "../backendClient";
import { NotificationCardPanel, KbCardItem } from "./NotificationCardPanel";

interface KbItem extends KbCardItem {
  readonly id:       string;
  readonly language: string;
  readonly pattern:  string;
  readonly count:    number;
}

export class NotificationsProvider implements vscode.Disposable {
  private _pending: KbItem[] = [];

  /**
   * @param _client       BackendClient — used to call approveKbRule()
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

  // ── Push API ───────────────────────────────────────────────────────────────

  /**
   * Register a new KB pattern suggestion.
   * Deduplicates by (language, pattern) — a later push with a higher count
   * replaces the earlier entry.
   */
  pushKb(language: string, pattern: string, count: number): void {
    const id = `kb:${language}:${pattern}`;
    this._pending = this._pending.filter(i => i.id !== id);
    this._pending.push({ id, language, pattern, count });
    this._updateBadge();
    // If the card panel is already open, refresh it immediately.
    NotificationCardPanel.instance?.setItems(this._pending);
  }

  // ── Panel opener (triggered by badge click — never auto-opens) ────────────

  showPanel(): void {
    if (this._pending.length === 0) {
      this._flash("$(bell) No KB suggestions pending.");
      return;
    }

    const panel = NotificationCardPanel.open(this._extensionUri);
    panel.setItems(this._pending);

    panel.onAction = async (id, action) => {
      const item = this._pending.find(i => i.id === id);
      if (!item) { return; }

      const label = item.pattern.replace(/_/g, " ");

      if (action === "later") {
        this._pending = this._pending.filter(i => i.id !== id);
        this._pending.push(item);
        panel.setItems(this._pending);
        this._updateBadge();
        return;
      }

      if (action === "accept") {
        try {
          await this._client.approveKbRule(item.language, item.pattern);
          this._flash(`$(check) KB rule accepted: ${label}`);
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          this._flash(`$(error) KB accept failed: ${msg}`, 6000);
          return;
        }
      } else {
        this._flash(`$(trash) KB pattern rejected: ${label}`);
      }

      this._pending = this._pending.filter(i => i.id !== id);
      this._updateBadge();
      panel.setItems(this._pending);
    };

    panel.onClose = () => {
      this._updateBadge();
    };
  }

  get pendingCount(): number { return this._pending.length; }

  // ── Keep legacy command alias working ─────────────────────────────────────
  showKbQuickPick(): void { this.showPanel(); }

  // ── Internals ──────────────────────────────────────────────────────────────

  private _updateBadge(): void {
    this._setBadge(this._pending.length);
  }

  dispose(): void {
    NotificationCardPanel.instance?.dispose();
  }
}
