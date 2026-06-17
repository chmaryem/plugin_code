import * as vscode from "vscode";
import * as fs from "fs";
import * as path from "path";
import { getActiveEditorContext } from "../utils/activeEditorContext";

export class WebviewHost {
  public static currentPanel: WebviewHost | undefined;
  private static readonly viewType = "codeAuditorConsole";

  private readonly panel: vscode.WebviewPanel;
  private readonly extensionUri: vscode.Uri;
  private readonly disposables: vscode.Disposable[] = [];

  public static createOrShow(extensionUri: vscode.Uri): void {
    const column = vscode.window.activeTextEditor
      ? vscode.ViewColumn.Beside
      : vscode.ViewColumn.One;

    if (WebviewHost.currentPanel) {
      WebviewHost.currentPanel.panel.reveal(column);
      WebviewHost.currentPanel.postEditorContext();
      return;
    }

    const panel = vscode.window.createWebviewPanel(
      WebviewHost.viewType,
      "Code Auditor Console",
      column,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(extensionUri, "media")],
      }
    );

    WebviewHost.currentPanel = new WebviewHost(panel, extensionUri);
  }

  private constructor(panel: vscode.WebviewPanel, extensionUri: vscode.Uri) {
    this.panel = panel;
    this.extensionUri = extensionUri;

    this.panel.webview.html = this.getHtmlForWebview();

    this.panel.webview.onDidReceiveMessage(
      async (message) => {
        await this.handleMessage(message);
      },
      undefined,
      this.disposables
    );

    this.panel.onDidDispose(
      () => this.dispose(),
      undefined,
      this.disposables
    );

    vscode.window.onDidChangeActiveTextEditor(
      () => this.postEditorContext(),
      undefined,
      this.disposables
    );

    vscode.window.onDidChangeTextEditorSelection(
      () => this.postEditorContext(),
      undefined,
      this.disposables
    );

    vscode.window.onDidChangeTextEditorVisibleRanges(
      () => this.postEditorContext(),
      undefined,
      this.disposables
    );

    setTimeout(() => this.postEditorContext(), 300);
  }

  private async handleMessage(message: any): Promise<void> {
    switch (message?.type) {
      case "editor.getContext":
        this.postEditorContext();
        break;

      case "notification":
        // Dashboard handles its own inline feedback — no popup relay.
        break;

      case "openFile":
        await this.openFile(message.payload?.path, message.payload?.line);
        break;

      default:
        console.log("Unknown webview message:", message);
    }
  }

  private postEditorContext(): void {
    this.panel.webview.postMessage({
      type: "editor.context",
      payload: getActiveEditorContext(),
    });
  }

  private async openFile(filePath?: string, line?: number): Promise<void> {
    if (!filePath) {
      return;
    }

    const uri = vscode.Uri.file(filePath);
    const doc = await vscode.workspace.openTextDocument(uri);
    const editor = await vscode.window.showTextDocument(doc);

    if (typeof line === "number" && line > 0) {
      const pos = new vscode.Position(line - 1, 0);
      editor.selection = new vscode.Selection(pos, pos);
      editor.revealRange(new vscode.Range(pos, pos));
      this.postEditorContext();
    }
  }

  private getHtmlForWebview(): string {
    const distPath = vscode.Uri.joinPath(this.extensionUri, "media", "react");
    const indexPath = path.join(distPath.fsPath, "index.html");

    if (!fs.existsSync(indexPath)) {
      return this.getMissingBuildHtml();
    }

    let html = fs.readFileSync(indexPath, "utf8");

    html = html.replace(
      /(src|href)="\.\/([^"]+)"/g,
      (_match, attr, assetPath) => {
        const assetUri = this.panel.webview.asWebviewUri(
          vscode.Uri.joinPath(distPath, assetPath)
        );
        return `${attr}="${assetUri}"`;
      }
    );

    const nonce = this.getNonce();

    html = html.replace(/<script /g, `<script nonce="${nonce}" `);
    html = html.replace(/<link /g, `<link nonce="${nonce}" `);

    const csp = `
      default-src 'none';
      img-src ${this.panel.webview.cspSource} https: data:;
      style-src ${this.panel.webview.cspSource} 'unsafe-inline';
      script-src 'nonce-${nonce}';
      font-src ${this.panel.webview.cspSource};
      connect-src
        http://127.0.0.1:8765
        http://localhost:8765
        ws://127.0.0.1:8765
        ws://localhost:8765;
    `.replace(/\s+/g, " ");

    html = html.replace(
      /<head>/,
      `<head><meta http-equiv="Content-Security-Policy" content="${csp}">`
    );

    return html;
  }

  private getMissingBuildHtml(): string {
    return `
      <!DOCTYPE html>
      <html>
        <body style="font-family: sans-serif; padding: 24px;">
          <h2>Code Auditor React UI not built</h2>
          <p>Please run:</p>
          <pre>cd webview-ui && npm run build</pre>
        </body>
      </html>
    `;
  }

  private getNonce(): string {
    let text = "";
    const possible =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

    for (let i = 0; i < 32; i++) {
      text += possible.charAt(Math.floor(Math.random() * possible.length));
    }

    return text;
  }

  public dispose(): void {
    WebviewHost.currentPanel = undefined;

    while (this.disposables.length) {
      const disposable = this.disposables.pop();
      disposable?.dispose();
    }

    this.panel.dispose();
  }
}