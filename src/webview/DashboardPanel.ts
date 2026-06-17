import * as vscode from "vscode";
import * as path from "path";
import { BackendClient, AnalysisResult, ServerStats } from "../backendClient";

export class DashboardPanel {
  public static currentPanel: DashboardPanel | undefined;
  private static readonly viewType = "codeAuditorDashboard";

  private readonly panel: vscode.WebviewPanel;
  private readonly extensionUri: vscode.Uri;
  private readonly client: BackendClient;
  private disposables: vscode.Disposable[] = [];
  private refreshInterval: ReturnType<typeof setInterval> | null = null;

  /**
   * Crée un nouveau panel ou réactive celui qui existe déjà.
   * Singleton : un seul dashboard à la fois.
   */
  public static createOrShow(extensionUri: vscode.Uri, client: BackendClient): void {
    const column = vscode.window.activeTextEditor
      ? vscode.window.activeTextEditor.viewColumn
      : undefined;

    // Si le panel existe déjà, le remettre au premier plan
    if (DashboardPanel.currentPanel) {
      DashboardPanel.currentPanel.panel.reveal(column);
      DashboardPanel.currentPanel.refresh();
      return;
    }

    // Créer un nouveau panel
    const panel = vscode.window.createWebviewPanel(
      DashboardPanel.viewType,
      "Code Auditor Dashboard",
      column || vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [
          vscode.Uri.joinPath(extensionUri, "media"),
        ],
      }
    );

    DashboardPanel.currentPanel = new DashboardPanel(panel, extensionUri, client);
  }

  private constructor(
    panel: vscode.WebviewPanel,
    extensionUri: vscode.Uri,
    client: BackendClient
  ) {
    this.panel = panel;
    this.extensionUri = extensionUri;
    this.client = client;

    // Charger le HTML
    this.panel.webview.html = this.getHtmlContent();

    // Écouter les messages du webview (dashboard.js → extension)
    this.panel.webview.onDidReceiveMessage(
      async (message) => {
        switch (message.command) {
          case "refresh":
            await this.refresh();
            break;
          case "analyzeFile":
            await vscode.commands.executeCommand("codeAuditor.analyzeFile");
            break;
          case "startWatch":
            await vscode.commands.executeCommand("codeAuditor.startWatch");
            break;
          case "stopWatch":
            await vscode.commands.executeCommand("codeAuditor.stopWatch");
            break;
          case "ready":
            // Le webview est chargé, envoyer les données initiales
            await this.refresh();
            break;
        }
      },
      null,
      this.disposables
    );

    // Nettoyer quand le panel est fermé
    this.panel.onDidDispose(() => this.dispose(), null, this.disposables);

    // Auto-refresh toutes les 10 secondes
    this.refreshInterval = setInterval(() => this.refresh(), 10000);
  }

  /** Envoie les données fraîches au webview. */
  public async refresh(): Promise<void> {
    try {
      const [stats, results, health, watchStatus] = await Promise.all([
        this.client.getStats().catch(() => null),
        this.client.getAllResults().catch(() => ({})),
        this.client.checkHealth(),
        this.client.getWatchStatus().catch(() => null),
      ]);

      this.panel.webview.postMessage({
        command: "updateData",
        data: {
          stats,
          results,
          health,
          watchStatus,
        },
      });
    } catch {
      // Silencieux si le serveur n'est pas disponible
    }
  }

  /** Envoie un résultat d'analyse au dashboard (appelé depuis l'extérieur). */
  public pushResult(result: AnalysisResult): void {
    this.panel.webview.postMessage({
      command: "newResult",
      data: result,
    });
  }

  private dispose(): void {
    DashboardPanel.currentPanel = undefined;
    if (this.refreshInterval) {
      clearInterval(this.refreshInterval);
    }
    this.panel.dispose();
    while (this.disposables.length) {
      const d = this.disposables.pop();
      if (d) { d.dispose(); }
    }
  }

  // ── HTML Generation ────────────────────────────────────────────────────────

  private getHtmlContent(): string {
    const webview = this.panel.webview;

    // URIs pour les ressources locales
    const cssUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, "media", "dashboard.css")
    );
    const jsUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, "media", "dashboard.js")
    );

    // Nonce pour Content Security Policy
    const nonce = getNonce();

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy"
        content="default-src 'none';
                 style-src ${webview.cspSource} 'unsafe-inline';
                 script-src 'nonce-${nonce}';
                 font-src ${webview.cspSource};
                 img-src ${webview.cspSource} data:;">
  <link href="${cssUri}" rel="stylesheet">
  <title>Code Auditor Dashboard</title>
</head>
<body>
  <!-- Header -->
  <header class="dashboard-header">
    <div class="header-left">
      <svg class="logo-icon" viewBox="0 0 24 24" width="28" height="28">
        <path fill="currentColor" d="M12 2L2 7v10l10 5 10-5V7L12 2zm0 2.18l7 3.5v7.64l-7 3.5-7-3.5V7.68l7-3.5z"/>
        <path fill="currentColor" d="M12 8a4 4 0 100 8 4 4 0 000-8zm0 2a2 2 0 110 4 2 2 0 010-4z" opacity="0.7"/>
      </svg>
      <h1>Code Auditor <span class="version-badge">AI</span></h1>
    </div>
    <div class="header-right">
      <span id="serverStatus" class="status-pill status-offline">Offline</span>
      <button class="btn btn-ghost" id="btnRefresh" title="Refresh">⟳</button>
    </div>
  </header>

  <!-- Stats Cards Row -->
  <section class="stats-row">
    <div class="stat-card" id="cardIssues">
      <div class="stat-icon stat-icon-issues">⚡</div>
      <div class="stat-body">
        <div class="stat-value" id="totalIssues">0</div>
        <div class="stat-label">Total Issues</div>
      </div>
    </div>
    <div class="stat-card" id="cardCritical">
      <div class="stat-icon stat-icon-critical">🔴</div>
      <div class="stat-body">
        <div class="stat-value" id="criticalCount">0</div>
        <div class="stat-label">Critical</div>
      </div>
    </div>
    <div class="stat-card" id="cardFiles">
      <div class="stat-icon stat-icon-files">📁</div>
      <div class="stat-body">
        <div class="stat-value" id="filesAnalyzed">0</div>
        <div class="stat-label">Files Analyzed</div>
      </div>
    </div>
    <div class="stat-card" id="cardUptime">
      <div class="stat-icon stat-icon-uptime">⏱️</div>
      <div class="stat-body">
        <div class="stat-value" id="uptime">0s</div>
        <div class="stat-label">Uptime</div>
      </div>
    </div>
  </section>

  <!-- Main Content Grid -->
  <main class="main-grid">
    <!-- Issues Panel -->
    <section class="panel panel-issues">
      <div class="panel-header">
        <h2>Issues by Severity</h2>
        <div class="severity-bar" id="severityBar"></div>
      </div>
      <div class="panel-body" id="issuesList">
        <div class="empty-state">
          <span class="empty-icon">🔍</span>
          <p>No issues yet. Run an analysis to get started.</p>
          <button class="btn btn-primary" id="btnAnalyze">Analyze Current File</button>
        </div>
      </div>
    </section>

    <!-- Files Panel -->
    <section class="panel panel-files">
      <div class="panel-header">
        <h2>Analyzed Files</h2>
      </div>
      <div class="panel-body" id="filesList">
        <div class="empty-state">
          <span class="empty-icon">📂</span>
          <p>No files analyzed yet.</p>
        </div>
      </div>
    </section>

    <!-- Watch Mode Panel -->
    <section class="panel panel-watch">
      <div class="panel-header">
        <h2>Watch Mode</h2>
      </div>
      <div class="panel-body watch-controls">
        <div class="watch-status" id="watchStatus">
          <span class="watch-dot watch-dot-off"></span>
          <span>Inactive</span>
        </div>
        <div class="watch-actions">
          <button class="btn btn-success" id="btnStartWatch">▶ Start</button>
          <button class="btn btn-danger" id="btnStopWatch">■ Stop</button>
        </div>
        <div class="watch-stats">
          <div class="watch-stat">
            <span class="watch-stat-value" id="watchFiles">0</span>
            <span class="watch-stat-label">Files Processed</span>
          </div>
          <div class="watch-stat">
            <span class="watch-stat-value" id="wsClients">0</span>
            <span class="watch-stat-label">WS Clients</span>
          </div>
        </div>
      </div>
    </section>

    <!-- Activity Log -->
    <section class="panel panel-log">
      <div class="panel-header">
        <h2>Activity Log</h2>
      </div>
      <div class="panel-body log-body" id="activityLog">
        <div class="log-entry log-info">Dashboard loaded</div>
      </div>
    </section>
  </main>

  <script nonce="${nonce}" src="${jsUri}"></script>
</body>
</html>`;
  }
}

function getNonce(): string {
  let text = "";
  const possible = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  for (let i = 0; i < 32; i++) {
    text += possible.charAt(Math.floor(Math.random() * possible.length));
  }
  return text;
}
