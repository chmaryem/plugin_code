/**
 * NotificationCardPanel.ts — KB suggestion card panel.
 *
 * Opens only on explicit developer action (badge click or command).
 * Never auto-opens. Renders all pending KB items as cards with
 * Accept / Reject / Later actions.
 *
 * Lifecycle:
 *   - Singleton: a second call to open() reveals the existing panel.
 *   - Calls onAction(id, action) when the developer clicks a button.
 *   - Calls onClose() when the panel is disposed.
 */

import * as vscode from "vscode";

export type KbAction = "accept" | "reject" | "later";

export interface KbCardItem {
  readonly id:       string;
  readonly language: string;
  readonly pattern:  string;
  readonly count:    number;
}

export class NotificationCardPanel implements vscode.Disposable {
  private static _instance: NotificationCardPanel | undefined;

  private readonly _panel: vscode.WebviewPanel;
  private _items: KbCardItem[] = [];

  onAction?: (id: string, action: KbAction) => void;
  onClose?:  () => void;

  private constructor(extensionUri: vscode.Uri) {
    this._panel = vscode.window.createWebviewPanel(
      "codeAuditor.kbSuggestions",
      "KB Suggestions",
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
      {
        enableScripts:         true,
        retainContextWhenHidden: true,
        localResourceRoots:    [extensionUri],
      },
    );

    this._panel.onDidDispose(() => {
      NotificationCardPanel._instance = undefined;
      this.onClose?.();
    });

    this._panel.webview.onDidReceiveMessage((msg: { command: string; id: string }) => {
      if (msg.command === "action" && this.onAction) {
        this.onAction(msg.id, msg.command as KbAction);
      } else if (msg.command === "accept" || msg.command === "reject" || msg.command === "later") {
        this.onAction?.(msg.id, msg.command);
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

  setItems(items: KbCardItem[]): void {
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
           <p>No pending KB suggestions.</p>
         </div>`
      : items.map(item => {
          const label = item.pattern.replace(/_/g, " ");
          return `
            <div class="card" data-id="${esc(item.id)}">
              <div class="card-header">
                <span class="lang-badge">${esc(item.language)}</span>
                <span class="pattern">${esc(label)}</span>
              </div>
              <div class="card-meta">
                Detected <strong>${item.count}</strong> time${item.count !== 1 ? "s" : ""} in this project
              </div>
              <div class="card-actions">
                <button class="btn btn-accept" onclick="act('${esc(item.id)}','accept')">
                  <span class="codicon codicon-check"></span> Accept
                </button>
                <button class="btn btn-reject" onclick="act('${esc(item.id)}','reject')">
                  <span class="codicon codicon-trash"></span> Reject
                </button>
                <button class="btn btn-later" onclick="act('${esc(item.id)}','later')">
                  <span class="codicon codicon-clock"></span> Later
                </button>
              </div>
            </div>`;
        }).join("\n");

    const webview = this._panel.webview;
    const codiconsUri = webview.asWebviewUri(
      vscode.Uri.joinPath(
        vscode.Uri.parse("vscode-resource:/"),
        "node_modules",
        "@vscode/codicons",
        "dist",
        "codicon.css",
      ),
    );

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
  <title>KB Suggestions</title>
  <style>
    :root {
      --radius: 6px;
      --gap:    12px;
    }

    body {
      font-family: var(--vscode-font-family);
      font-size:   var(--vscode-font-size);
      color:       var(--vscode-foreground);
      background:  var(--vscode-editor-background);
      margin: 0;
      padding: var(--gap);
      box-sizing: border-box;
    }

    h2 {
      font-size: 13px;
      font-weight: 600;
      margin: 0 0 var(--gap) 0;
      color: var(--vscode-foreground);
      display: flex;
      align-items: center;
      gap: 6px;
    }

    h2 .count {
      background: var(--vscode-badge-background);
      color:      var(--vscode-badge-foreground);
      border-radius: 10px;
      padding: 1px 7px;
      font-size: 11px;
    }

    .card {
      background:    var(--vscode-editorWidget-background, var(--vscode-editor-background));
      border:        1px solid var(--vscode-widget-border, var(--vscode-panel-border));
      border-radius: var(--radius);
      padding:       14px 16px;
      margin-bottom: var(--gap);
    }

    .card-header {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-bottom: 6px;
    }

    .lang-badge {
      background:    var(--vscode-badge-background);
      color:         var(--vscode-badge-foreground);
      border-radius: 4px;
      font-size:     11px;
      padding:       2px 7px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      flex-shrink: 0;
    }

    .pattern {
      font-weight: 600;
      font-size:   13px;
      color: var(--vscode-foreground);
      word-break: break-word;
    }

    .card-meta {
      font-size: 12px;
      color:     var(--vscode-descriptionForeground);
      margin-bottom: 12px;
    }

    .card-actions {
      display: flex;
      gap: 8px;
      flex-wrap: wrap;
    }

    .btn {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 5px 14px;
      border-radius: var(--radius);
      border: 1px solid transparent;
      font-family: inherit;
      font-size:   12px;
      cursor: pointer;
      transition: opacity 0.1s;
    }
    .btn:hover { opacity: 0.85; }
    .btn:active { opacity: 0.7; }

    .btn-accept {
      background: var(--vscode-button-background);
      color:      var(--vscode-button-foreground);
      border-color: var(--vscode-button-background);
    }

    .btn-reject {
      background:  var(--vscode-button-secondaryBackground, transparent);
      color:       var(--vscode-button-secondaryForeground, var(--vscode-foreground));
      border-color: var(--vscode-widget-border, var(--vscode-panel-border));
    }

    .btn-later {
      background:  transparent;
      color:       var(--vscode-descriptionForeground);
      border-color: var(--vscode-widget-border, var(--vscode-panel-border));
    }

    .empty {
      text-align: center;
      padding: 40px 0;
      color: var(--vscode-descriptionForeground);
    }

    .codicon {
      font-family: codicon;
      font-size: 14px;
      line-height: 1;
    }
  </style>
</head>
<body>
  <h2>
    KB Suggestions
    ${items.length > 0 ? `<span class="count">${items.length}</span>` : ""}
  </h2>

  ${cards}

  <script>
    const vscode = acquireVsCodeApi();
    function act(id, command) {
      vscode.postMessage({ command, id });
    }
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
