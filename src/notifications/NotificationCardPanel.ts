/**
 * NotificationCardPanel.ts — Panneau de cartes de notifications urgentes.
 *
 * S'ouvre uniquement sur action explicite du développeur (icône 🔔 ou commande).
 * Ne s'ouvre jamais tout seul. Rend toutes les notifications en attente sous
 * forme de cartes, chacune avec ses propres boutons d'action selon son type.
 *
 * Cycle de vie :
 *   - Singleton : un second open() révèle le panneau existant.
 *   - Appelle onAction(id, action) au clic sur un bouton.
 *   - Appelle onClose() à la fermeture.
 */

import * as vscode from "vscode";

/** Actions possibles sur une carte. */
export type NotifAction = "accept" | "reject" | "later" | "primary" | "dismiss";

/** Données d'affichage génériques d'une carte (indépendantes du type). */
export interface NotifCardItem {
  readonly id:           string;
  readonly title:        string;            // texte principal
  readonly subtitle?:    string;            // badge (langage, type, risque)
  readonly meta?:        string;            // ligne descriptive
  readonly actions:      NotifAction[];     // boutons à afficher, dans l'ordre
  readonly primaryLabel?: string;           // libellé du bouton "primary"
}

/** Alias rétro-compatible. */
export type KbCardItem = NotifCardItem;
export type KbAction   = NotifAction;

const ACTION_META: Record<NotifAction, { icon: string; label: string; cls: string }> = {
  accept:  { icon: "check",  label: "Accept",  cls: "btn-accept"  },
  reject:  { icon: "trash",  label: "Reject",  cls: "btn-reject"  },
  later:   { icon: "clock",  label: "Later",   cls: "btn-later"   },
  primary: { icon: "play",   label: "Open",    cls: "btn-accept"  },
  dismiss: { icon: "close",  label: "Dismiss", cls: "btn-later"   },
};

export class NotificationCardPanel implements vscode.Disposable {
  private static _instance: NotificationCardPanel | undefined;

  private readonly _panel: vscode.WebviewPanel;
  private _items: NotifCardItem[] = [];

  onAction?: (id: string, action: NotifAction) => void;
  onClose?:  () => void;

  private constructor(extensionUri: vscode.Uri) {
    this._panel = vscode.window.createWebviewPanel(
      "codeAuditor.notifications",
      "Notifications",
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
      {
        enableScripts:           true,
        retainContextWhenHidden: true,
        localResourceRoots:      [extensionUri],
      },
    );

    this._panel.onDidDispose(() => {
      NotificationCardPanel._instance = undefined;
      this.onClose?.();
    });

    this._panel.webview.onDidReceiveMessage((msg: { command: string; id: string }) => {
      const valid: NotifAction[] = ["accept", "reject", "later", "primary", "dismiss"];
      if (valid.includes(msg.command as NotifAction)) {
        this.onAction?.(msg.id, msg.command as NotifAction);
      }
    });
  }

  // ── Static opener (singleton) ──────────────────────────────────────────────

  static open(extensionUri: vscode.Uri): NotificationCardPanel {
    if (NotificationCardPanel._instance) {
      NotificationCardPanel._instance._panel.reveal(vscode.ViewColumn.Beside, true);
      return NotificationCardPanel._instance;
    }
    const panel = new NotificationCardPanel(extensionUri);
    NotificationCardPanel._instance = panel;
    return panel;
  }

  static get instance(): NotificationCardPanel | undefined {
    return NotificationCardPanel._instance;
  }

  // ── Data update ────────────────────────────────────────────────────────────

  setItems(items: NotifCardItem[]): void {
    this._items = items;
    this._render();
  }

  // ── Internals ──────────────────────────────────────────────────────────────

  private _render(): void {
    this._panel.webview.html = this._buildHtml();
  }

  private _buildHtml(): string {
    const items = this._items;

    const cards = items.length === 0
      ? `<div class="empty">
           <span class="codicon codicon-bell-slash"></span>
           <p>No pending notifications.</p>
         </div>`
      : items.map((item) => {
          const buttons = item.actions.map((a) => {
            const m = ACTION_META[a];
            const label = a === "primary" && item.primaryLabel ? item.primaryLabel : m.label;
            return `<button class="btn ${m.cls}" onclick="act('${esc(item.id)}','${a}')">
                      <span class="codicon codicon-${m.icon}"></span> ${esc(label)}
                    </button>`;
          }).join("\n");

          return `
            <div class="card" data-id="${esc(item.id)}">
              <div class="card-header">
                ${item.subtitle ? `<span class="lang-badge">${esc(item.subtitle)}</span>` : ""}
                <span class="pattern">${esc(item.title)}</span>
              </div>
              ${item.meta ? `<div class="card-meta">${esc(item.meta)}</div>` : ""}
              <div class="card-actions">${buttons}</div>
            </div>`;
        }).join("\n");

    const webview = this._panel.webview;

    return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy"
        content="default-src 'none';
                 font-src ${webview.cspSource} https:;
                 style-src ${webview.cspSource} 'unsafe-inline';
                 script-src 'unsafe-inline';">
  <title>Notifications</title>
  <style>
    :root { --radius: 6px; --gap: 12px; }
    body {
      font-family: var(--vscode-font-family);
      font-size:   var(--vscode-font-size);
      color:       var(--vscode-foreground);
      background:  var(--vscode-editor-background);
      margin: 0; padding: var(--gap); box-sizing: border-box;
    }
    h2 {
      font-size: 13px; font-weight: 600; margin: 0 0 var(--gap) 0;
      display: flex; align-items: center; gap: 6px;
    }
    h2 .count {
      background: var(--vscode-badge-background);
      color:      var(--vscode-badge-foreground);
      border-radius: 10px; padding: 1px 7px; font-size: 11px;
    }
    .card {
      background:    var(--vscode-editorWidget-background, var(--vscode-editor-background));
      border:        1px solid var(--vscode-widget-border, var(--vscode-panel-border));
      border-radius: var(--radius); padding: 14px 16px; margin-bottom: var(--gap);
    }
    .card-header { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
    .lang-badge {
      background: var(--vscode-badge-background); color: var(--vscode-badge-foreground);
      border-radius: 4px; font-size: 11px; padding: 2px 7px;
      text-transform: uppercase; letter-spacing: 0.04em; flex-shrink: 0;
    }
    .pattern { font-weight: 600; font-size: 13px; word-break: break-word; }
    .card-meta { font-size: 12px; color: var(--vscode-descriptionForeground); margin-bottom: 12px; }
    .card-actions { display: flex; gap: 8px; flex-wrap: wrap; }
    .btn {
      display: inline-flex; align-items: center; gap: 5px; padding: 5px 14px;
      border-radius: var(--radius); border: 1px solid transparent;
      font-family: inherit; font-size: 12px; cursor: pointer; transition: opacity 0.1s;
    }
    .btn:hover { opacity: 0.85; } .btn:active { opacity: 0.7; }
    .btn-accept {
      background: var(--vscode-button-background); color: var(--vscode-button-foreground);
      border-color: var(--vscode-button-background);
    }
    .btn-reject {
      background: var(--vscode-button-secondaryBackground, transparent);
      color: var(--vscode-button-secondaryForeground, var(--vscode-foreground));
      border-color: var(--vscode-widget-border, var(--vscode-panel-border));
    }
    .btn-later {
      background: transparent; color: var(--vscode-descriptionForeground);
      border-color: var(--vscode-widget-border, var(--vscode-panel-border));
    }
    .empty { text-align: center; padding: 40px 0; color: var(--vscode-descriptionForeground); }
    .codicon { font-family: codicon; font-size: 14px; line-height: 1; }
  </style>
</head>
<body>
  <h2>
    Notifications
    ${items.length > 0 ? `<span class="count">${items.length}</span>` : ""}
  </h2>

  ${cards}

  <script>
    const vscode = acquireVsCodeApi();
    function act(id, command) { vscode.postMessage({ command, id }); }
  </script>
</body>
</html>`;
  }

  dispose(): void {
    this._panel.dispose();
  }
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
