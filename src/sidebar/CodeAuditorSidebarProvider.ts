import * as vscode from "vscode";
import * as cp from "child_process";
import * as path from "path";
import * as crypto from "crypto";
import { BackendClient } from "../backendClient";
import { WatchInlineManager } from "../watch/WatchInlineManager";
import { ConnectionStateManager } from "../chat/ConnectionStateManager";
import { PatchManager } from "../chat/PatchManager";
import { IssueApplyService } from "./IssueApplyService";
import type {
  TabId,
  AuthInfoData,
  IssuesSidebarData,
  HardeningSidebarData,
  TestsSidebarData,
  GitSidebarData,
  OverviewSidebarData,
  KbPendingRule,
  ImpactEntry,
} from "./SidebarState";

// ─── Chat persistence keys (shared with ChatSidebarProvider) ─────────────────
const CHAT_HISTORY_KEY  = "chat.history.v1";
const CHAT_SESSION_KEY  = "chat.sessionId.v1";
const LOCAL_SESSIONS    = "chat.sessions.v1";
const ACTIVE_TAB_KEY    = "sidebar.activeTab.v1";
const MAX_HISTORY       = 40;


const SVG = {
  home: `<svg viewBox="0 0 16 16" fill="currentColor" xmlns="http://www.w3.org/2000/svg"><path d="M8 1.5L0 7.5V9h1.5V15H6V11h4v4h4.5V9H16V7.5L8 1.5zm0 1.7 6 4.4V8.5h-1V14H11v-4H5v4H1.5V8.5h-1V7.6L8 3.2z"/></svg>`,
  shield: `<svg viewBox="0 0 16 16" fill="currentColor" xmlns="http://www.w3.org/2000/svg"><path d="M8 1L1.5 3.5V7.5c0 3.5 2.7 6.5 6.5 7.5 3.8-1 6.5-4 6.5-7.5V3.5L8 1zm0 1.7 5.5 2V7.5c0 2.8-2 5.3-5.5 6.2C4.5 12.8 2.5 10.3 2.5 7.5V4.7L8 2.7z"/></svg>`,
  warning: `<svg viewBox="0 0 16 16" fill="currentColor" xmlns="http://www.w3.org/2000/svg"><path d="M7.55 1.5a.5.5 0 0 1 .9 0l6.8 12A.5.5 0 0 1 14.8 14H1.2a.5.5 0 0 1-.45-.7L7.55 1.5zM7.5 5.2V10h1V5.2H7.5zM7.5 11.5v1.5H9V11.5H7.5z"/></svg>`,
  beaker: `<svg viewBox="0 0 16 16" fill="currentColor" xmlns="http://www.w3.org/2000/svg"><path d="M14 13.2L10 6.5V2h.5V1H5.5v1H6v4.5L2 13.2A1 1 0 003 15h10a1 1 0 001-1.8zM9.5 7V2h-3v5L4.2 11.5h7.6L9.5 7z"/></svg>`,
  git: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" xmlns="http://www.w3.org/2000/svg"><circle cx="8" cy="8" r="2.5" fill="none"/><line x1="0.5" y1="8" x2="5.5" y2="8" stroke-linecap="round"/><line x1="10.5" y1="8" x2="15.5" y2="8" stroke-linecap="round"/></svg>`,
  chat: `<svg viewBox="0 0 16 16" fill="currentColor" xmlns="http://www.w3.org/2000/svg"><path d="M1 1.5h9.5a.5.5 0 0 1 .5.5v5a.5.5 0 0 1-.5.5H7L4.5 10V7.5H1a.5.5 0 0 1-.5-.5V2a.5.5 0 0 1 .5-.5zm.5 1V7h3v1.6L6.4 7H10V2.5H1.5zm5 6h6.5a.5.5 0 0 1 .5.5v4.5L11 12H6.5a.5.5 0 0 1-.5-.5V9a.5.5 0 0 1 .5-.5z"/></svg>`,
  scan: `<svg viewBox="0 0 16 16" fill="currentColor" xmlns="http://www.w3.org/2000/svg"><path d="M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1zm0 1.5a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11zm.5 2.5H7.5v4.5l3 2 .7-1L8.5 9V5z"/></svg>`,
  check: `<svg viewBox="0 0 16 16" fill="currentColor" xmlns="http://www.w3.org/2000/svg"><path d="M13.5 3.5L6 11 2.5 7.5l-1 1L6 13l8.5-8.5-1-1z"/></svg>`,
  play: `<svg viewBox="0 0 16 16" fill="currentColor" xmlns="http://www.w3.org/2000/svg"><path d="M4 2v12l10-6L4 2z"/></svg>`,
  refresh: `<svg viewBox="0 0 16 16" fill="currentColor" xmlns="http://www.w3.org/2000/svg"><path d="M13.5 2.5A7 7 0 0 0 8 1 7 7 0 0 0 1 8h1.5a5.5 5.5 0 1 1 1.6 3.9L3.5 13H1v-2.5L2 11A7 7 0 0 0 8 15a7 7 0 0 0 7-7 7 7 0 0 0-1.5-4.5z"/></svg>`,
};


function svgIcon(name: keyof typeof SVG, cls = "t-icon"): string {
  return `<span class="${cls}" aria-hidden="true">${SVG[name]}</span>`;
}

// ─── Provider ─────────────────────────────────────────────────────────────────

export class CodeAuditorSidebarProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = "codeAuditorMain";
  /** Global singleton — set when resolveWebviewView is called. */
  public static instance: CodeAuditorSidebarProvider | undefined;

  private _view?: vscode.WebviewView;

  // Per-module state caches
  private _issues:    IssuesSidebarData    = { totalCount: 0, criticalCount: 0, highCount: 0, warningCount: 0, infoCount: 0, scanStatus: "idle", backendOnline: true, files: [] };
  private _hardening: HardeningSidebarData = { candidates: [], sessions: [], backendOnline: false, activeFile: null, activeFileLang: null, lastScanTime: null };
  private _tests:     TestsSidebarData     = { files: [] };
  private _git:       GitSidebarData       = { stagedCount: 0, verdict: "UNKNOWN", readinessScore: 0, blockers: [], warnings: [], checks: [] };
  private _overview:  OverviewSidebarData  = { criticalCount: 0, warningCount: 0, totalIssues: 0, testsStatus: "unknown", gitReadiness: "unknown", backendConnected: false, kbPending: [], impactedFiles: [] };
  private _authInfo:  AuthInfoData         = { isAuthenticated: false, authState: "unauthenticated" };

  private _activeTab: TabId;

  // Chat state (adapted from ChatSidebarProvider)
  private _sessionId:             string;
  private _currentAbort?:         AbortController;
  private _patchMgr?:             PatchManager;
  private _connMgr?:              ConnectionStateManager;
  private _currentAssistantMsg =  "";
  private _contextPushTimer?:     ReturnType<typeof setTimeout>;

  // Issues lifecycle state — persisted in workspaceState
  private _ignoredIssues:  Set<string>;
  private _fpIssues:       Set<string>;
  private _staleFiles:     Set<string> = new Set();
  private _applySvc:       IssueApplyService | undefined;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly client:       BackendClient,
    private readonly extContext:   vscode.ExtensionContext,
    _watchInline?: WatchInlineManager,
  ) {
    this._activeTab    = extContext.workspaceState.get<TabId>(ACTIVE_TAB_KEY, "overview");
    this._sessionId    = extContext.workspaceState.get<string>(CHAT_SESSION_KEY, "");
    this._ignoredIssues = new Set(extContext.workspaceState.get<string[]>("issues.ignored.v1", []));
    this._fpIssues      = new Set(extContext.workspaceState.get<string[]>("issues.fp.v1",      []));
    this._applySvc      = new IssueApplyService(extContext);
  }

  // ── WebviewViewProvider ──────────────────────────────────────────────────────

  resolveWebviewView(
    webviewView: vscode.WebviewView,
    _ctx:        vscode.WebviewViewResolveContext,
    _token:      vscode.CancellationToken,
  ): void {
    CodeAuditorSidebarProvider.instance = this;
    this._view = webviewView;

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, "media")],
    };

    webviewView.webview.html = this._getHtml(webviewView.webview);

    // Chat sub-managers
    if (!this._patchMgr) { this._patchMgr = new PatchManager(this.extContext); }
    this._connMgr?.stop();
    this._connMgr = new ConnectionStateManager(this.client, (state) => {
      this._post({ command: "connectionState", state });
      // Drive the Overview "Backend" card + Hardening tab from the same poll
      // (15s) instead of a separate timer. "generating"/"checking" leave the
      // last known status untouched — the backend is still up during chat gen.
      if (state === "connected") { this.setBackendStatus(true); }
      else if (state === "offline") { this.setBackendStatus(false); }
    });
    this._connMgr.start();

    // Inbound messages
    webviewView.webview.onDidReceiveMessage(async (msg) => {
      await this._handleMessage(msg);
    });

    // Push initial state once the webview signals it is ready.
    // The webview sends {type:'webviewReady'} from its first <script> block.
    // Fallback timeouts cover the case where the message never arrives.
    setTimeout(() => this._pushAll(), 600);
    setTimeout(() => this._pushAll(), 1800);
    setTimeout(() => void this._restoreHistory(), 300);

    // Push active file context
    const ed = vscode.window.activeTextEditor;
    if (ed) { this._scheduleContextPush(ed); }

    // Keep context chips in sync when selection changes
    const selSub = vscode.window.onDidChangeTextEditorSelection((e) => {
      if (e.textEditor === vscode.window.activeTextEditor) {
        this._scheduleContextPush(e.textEditor);
      }
    });

    // Stale detection: mark issues stale when the file is saved after scan
    const saveSub = vscode.workspace.onDidSaveTextDocument((doc) => {
      if (doc.uri.scheme !== "file") { return; }
      const fp = doc.uri.fsPath;
      if (this._issues.files.some((f) => f.filePath === fp)) {
        this._staleFiles.add(fp);
        this._post({ type: "fileStale", filePath: fp });
      }
    });

    // issuesRestored is sent in the webviewReady handler; fallback below covers slow machines
    setTimeout(() => {
      this._post({
        type:    "issuesRestored",
        ignored: [...this._ignoredIssues],
        fp:      [...this._fpIssues],
      });
    }, 700);

    webviewView.onDidDispose(() => { selSub.dispose(); saveSub.dispose(); });
  }

  // ── Public data update methods (called from extension.ts) ────────────────────

  updateIssues(data: IssuesSidebarData): void {
    this._issues = data;
    // Clear stale flag for files that just got a fresh scan result
    for (const file of data.files) {
      this._staleFiles.delete(file.filePath);
    }
    this._overview.criticalCount = data.criticalCount;
    this._overview.warningCount  = data.warningCount;
    this._overview.totalIssues   = data.totalCount;
    this._post({ type: "updateIssues",  data });
    this._post({ type: "updateOverview", data: this._overview });
  }

  setScanStatus(status: "idle" | "scanning" | "error"): void {
    this._issues = { ...this._issues, scanStatus: status };
    this._post({ type: "updateIssues", data: this._issues });
  }

  setBackendOnline(online: boolean): void {
    this._issues = { ...this._issues, backendOnline: online };
    this._post({ type: "updateIssues", data: this._issues });
  }

  updateHardening(data: HardeningSidebarData): void {
    this._hardening = {
      ...data,
      backendOnline: this._overview.backendConnected,
      activeFile:    this._overview.activeFile    ?? null,
      activeFileLang: this._overview.activeLang   ?? null,
    };
    this._post({ type: "updateHardening", data: this._hardening });
  }

  updateTests(data: TestsSidebarData): void {
    this._tests = data;
    this._recomputeTestsStatus();
    this._post({ type: "updateTests",    data });
    this._post({ type: "updateOverview", data: this._overview });
  }

  /**
   * Tests health card reflects the ACTIVE FILE only, not a project-wide
   * aggregate — mirrors "Active File" already shown right next to it, so
   * switching files (e.g. from an untested file to a fully tested one)
   * updates "Tests" without needing a fresh scan.
   */
  private _recomputeTestsStatus(): void {
    const activeFile = this._overview.activeFile;
    if (!activeFile) {
      this._overview.testsStatus = "unknown";
      return;
    }
    const norm  = (p: string) => p.replace(/\\/g, "/").toLowerCase();
    const entry = this._tests.files.find((f) => norm(f.filePath) === norm(activeFile));
    if (!entry) {
      this._overview.testsStatus = "unknown";
    } else if (entry.status === "run_fail") {
      this._overview.testsStatus = "failing";
    } else if (entry.status === "gap") {
      this._overview.testsStatus = "missing";
    } else if (entry.status === "run_pass" || entry.status === "generated") {
      this._overview.testsStatus = "ok";
    } else {
      this._overview.testsStatus = "unknown";
    }
  }

  updateGit(data: GitSidebarData): void {
    // Enrich each staged file's risk level using the current issues scan results.
    // CRITICAL issue on file → high, HIGH issue → medium, otherwise keep existing risk.
    if (data.stagedFiles && data.stagedFiles.length > 0 && this._issues.files.length > 0) {
      const norm = (p: string) => p.replace(/\\/g, "/").toLowerCase();
      data = {
        ...data,
        stagedFiles: data.stagedFiles.map((f) => {
          if (f.risk === "test") { return f; }
          const normPath = norm(f.path);
          const issueFile = this._issues.files.find(
            (iss) => norm(iss.filePath) === normPath ||
                     normPath.endsWith(norm(iss.fileName)),
          );
          if (!issueFile) { return f; }
          const enriched =
            issueFile.maxSeverity === "CRITICAL" ? "high" :
            issueFile.maxSeverity === "HIGH"     ? "medium" : "low";
          return { ...f, risk: enriched };
        }),
      };
    }
    this._git = data;
    this._overview.gitReadiness =
      data.verdict === "READY"   ? "ready"
      : data.verdict === "BLOCKED" ? "blocked"
      : data.verdict === "WARN"    ? "warning"
      : "unknown";
    this._post({ type: "updateGit",      data });
    this._post({ type: "updateOverview", data: this._overview });
  }

  setBackendStatus(connected: boolean): void {
    this._overview.backendConnected = connected;
    this._post({ type: "updateOverview", data: this._overview });
    // Refresh hardening with updated backend status
    const refreshed = { ...this._hardening, backendOnline: connected };
    this._hardening = refreshed;
    this._post({ type: "updateHardening", data: refreshed });
  }

  setActiveFile(filePath: string | undefined, lang: string | undefined): void {
    this._overview.activeFile  = filePath;
    this._overview.activeLang  = lang;
    this._recomputeTestsStatus();
    this._post({ type: "updateOverview", data: this._overview });
    // Refresh hardening with updated active file context
    const refreshed = { ...this._hardening, activeFile: filePath ?? null, activeFileLang: lang ?? null };
    this._hardening = refreshed;
    this._post({ type: "updateHardening", data: refreshed });
    // Nudge chat context
    const ed = vscode.window.activeTextEditor;
    if (ed) { this._scheduleContextPush(ed); }
  }

  addKbSuggestion(rule: { pattern: string; language: string; severity?: string; preview?: string }): void {
    const existing = this._overview.kbPending ?? [];
    if (existing.some((r: KbPendingRule) => r.pattern === rule.pattern && r.language === rule.language)) { return; }
    this._overview.kbPending = [...existing, {
      pattern:  rule.pattern,
      language: rule.language,
      severity: rule.severity ?? "MEDIUM",
      preview:  rule.preview  ?? "",
    }];
    this._post({ type: "updateOverview", data: this._overview });
  }

  async refreshKbPending(): Promise<void> {
    return this._loadKbPending();
  }

  setImpact(srcPath: string, files: string[], risk: string, explanation: string): void {
    const srcFile = srcPath.replace(/\\/g, "/").split("/").pop() || srcPath;
    const existing = this._overview.impactedFiles ?? [];
    const filtered = existing.filter((e: ImpactEntry) => e.srcPath !== srcPath);
    this._overview.impactedFiles = files.length > 0
      ? [...filtered, { srcFile, srcPath, files, risk, explanation }]
      : filtered;
    this._post({ type: "updateOverview", data: this._overview });
  }

  clearImpact(srcPath: string): void {
    const existing = this._overview.impactedFiles ?? [];
    const filtered = existing.filter((e: ImpactEntry) => e.srcPath !== srcPath);
    if (filtered.length !== existing.length) {
      this._overview.impactedFiles = filtered;
      this._post({ type: "updateOverview", data: this._overview });
    }
  }

  private async _loadKbPending(): Promise<void> {
    try {
      const result = await this.client.listKbPending();
      this._overview.kbPending = result.rules ?? [];
      this._post({ type: "updateOverview", data: this._overview });
    } catch { /* backend not ready */ }
  }

  focusTab(tab: TabId): void {
    this._activeTab = tab;
    this._post({ type: "setActiveTab", tab });
    void this.extContext.workspaceState.update(ACTIVE_TAB_KEY, tab);
  }

  postMessage(msg: Record<string, unknown>): void {
    this._post(msg);
  }

  // ── Internal helpers ────────────────────────────────────────────────────────

  /** Push the current auth profile to the webview. Called from extension.ts on auth state changes. */
  public setAuthInfo(data: AuthInfoData): void {
    this._authInfo = data;
    this._post({ type: "updateAuthProfile", data });
  }

  private _pushAll(): void {
    this._post({
      type:        "init",
      activeTab:   this._activeTab,
      issues:      this._issues,
      hardening:   this._hardening,
      tests:       this._tests,
      git:         this._git,
      overview:    this._overview,
      authProfile: this._authInfo,
    });
  }

  private _post(msg: Record<string, unknown>): void {
    this._view?.webview.postMessage(msg);
  }

  // ── Message dispatcher ───────────────────────────────────────────────────────

  private async _handleMessage(msg: any): Promise<void> {
    // Webview signals it has fully loaded and is ready to receive data
    if (msg.type === "webviewReady") {
      this._pushAll();
      void this._restoreHistory();
      void this._loadKbPending();
      this._post({
        type:    "issuesRestored",
        ignored: [...this._ignoredIssues],
        fp:      [...this._fpIssues],
      });
      return;
    }

    // Tab navigation
    if (msg.type === "switchTab") {
      this._activeTab = msg.tab as TabId;
      void this.extContext.workspaceState.update(ACTIVE_TAB_KEY, this._activeTab);
      return;
    }

    // Generic command execution (optional file arg for file-specific commands)
    if (msg.type === "cmd") {
      if (msg.file) {
        await vscode.commands.executeCommand(`codeAuditor.${msg.command}`, msg.file);
      } else {
        await vscode.commands.executeCommand(`codeAuditor.${msg.command}`);
      }
      return;
    }

    // Open a file in the editor (used by Hardening candidate/session buttons)
    if (msg.type === "openFile") {
      if (msg.filePath) {
        try {
          const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(String(msg.filePath)));
          await vscode.window.showTextDocument(doc);
        } catch { /* ignore invalid paths */ }
      }
      return;
    }

    // Navigate to issue location
    if (msg.type === "goToIssue") {
      const { filePath, line } = msg;
      if (filePath) {
        const uri = vscode.Uri.file(filePath);
        const doc = await vscode.workspace.openTextDocument(uri);
        const ed  = await vscode.window.showTextDocument(doc);
        if (line > 0) {
          const pos = new vscode.Position(line - 1, 0);
          ed.selection = new vscode.Selection(pos, pos);
          ed.revealRange(new vscode.Range(pos, pos));
        }
      }
      return;
    }

    // ── Issues lifecycle ────────────────────────────────────────────────────────
    if (msg.type === "ignoreIssue") {
      const id = String(msg.issueId || "");
      if (id) {
        this._ignoredIssues.add(id);
        void this.extContext.workspaceState.update("issues.ignored.v1", [...this._ignoredIssues]);
      }
      return;
    }

    if (msg.type === "unignoreIssue") {
      const id = String(msg.issueId || "");
      if (id) {
        this._ignoredIssues.delete(id);
        void this.extContext.workspaceState.update("issues.ignored.v1", [...this._ignoredIssues]);
      }
      return;
    }

    if (msg.type === "markFalsePositive") {
      const id = String(msg.issueId || "");
      if (id) {
        this._fpIssues.add(id);
        this._ignoredIssues.delete(id);
        void this.extContext.workspaceState.update("issues.fp.v1",      [...this._fpIssues]);
        void this.extContext.workspaceState.update("issues.ignored.v1", [...this._ignoredIssues]);
      }
      return;
    }

    if (msg.type === "applyIssueFix") {
      await this._handleApplyIssueFix(msg);
      return;
    }

    if (msg.type === "undoIssuePatch") {
      const issueId = String(msg.issueId || "");
      if (issueId && this._applySvc) {
        await this._applySvc.undo(issueId, this.client, this._getProjectPath(), (id, meta) => {
          this._post({ type: "issueStatusChange", issueId: id, ...meta });
        });
      }
      return;
    }

    if (msg.type === "loadIssueHistory") {
      const issueId = String(msg.issueId || "");
      if (issueId && this._applySvc) {
        await this._applySvc.loadHistory(issueId, this.client, (id, meta) => {
          this._post({ type: "issueStatusChange", issueId: id, ...meta });
        });
      }
      return;
    }

    if (msg.type === "rescanIssueFile") {
      const issueId = String(msg.issueId || "");
      if (!issueId || !this._applySvc) { return; }
      const meta = this._applySvc.getMeta(issueId);
      const patchId = meta.patchId;
      // Find filePath from stored issues data
      let filePath = "";
      for (const f of this._issues.files) {
        if (f.issues?.some((i: any) => i.id === issueId)) { filePath = f.filePath; break; }
      }
      if (!filePath || !patchId) {
        vscode.window.showWarningMessage("Cannot re-verify: issue or patch data missing.");
        return;
      }
      // Re-trigger verification
      try {
        const result = await this.client.verifyIssueFix({
          issue_id:     issueId,
          file_path:    filePath,
          patch_id:     patchId,
          project_path: this._getProjectPath(),
          workspace_id: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath,
        });
        const newStatus = result.status === "fixed" ? "fixed"
                        : result.status === "open"  ? "open"
                        : "failed";
        const message   = result.status === "fixed" ? "Issue verified as fixed ✓"
                        : result.status === "open"  ? "Issue still detected after re-scan."
                        : result.error ?? "Verification failed.";
        this._applySvc.setStatus(issueId, { status: newStatus as any, patchId, message }, (id, m) => {
          this._post({ type: "issueStatusChange", issueId: id, ...m });
        });
      } catch (e: any) {
        this._applySvc.setStatus(issueId, {
          status: "failed", patchId, error: e.message ?? String(e), errorKind: "verify",
        }, (id, m) => { this._post({ type: "issueStatusChange", issueId: id, ...m }); });
      }
      return;
    }

    if (msg.type === "undoInlineFix") {
      const filePath = String(msg.filePath || "");
      if (filePath) {
        await vscode.commands.executeCommand("codeAuditor.undoInlineFix", filePath);
      }
      return;
    }

    if (msg.type === "rescanFile") {
      const filePath = String(msg.filePath || "");
      if (filePath) {
        try {
          const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(filePath));
          await vscode.window.showTextDocument(doc, { preview: false, preserveFocus: true });
          await vscode.commands.executeCommand("codeAuditor.analyzeFile");
        } catch { /* ignore */ }
      }
      return;
    }

    if (msg.type === "authSignIn") {
      await vscode.commands.executeCommand("codeAuditor.signIn");
      return;
    }

    if (msg.type === "authSignOut") {
      await vscode.commands.executeCommand("codeAuditor.signOut");
      return;
    }

    if (msg.type === "authOpenDashboard") {
      await vscode.commands.executeCommand("codeAuditor.authQuickPick");
      return;
    }

    if (msg.type === "kbApprove") {
      const { language, pattern } = msg;
      try { await this.client.approveKbRule(String(language), String(pattern)); } catch { /* ignore */ }
      this._overview.kbPending = (this._overview.kbPending ?? []).filter(
        r => !(r.language === language && r.pattern === pattern)
      );
      this._post({ type: "updateOverview", data: this._overview });
      vscode.window.setStatusBarMessage("$(check) KB rule added to knowledge base.", 3000);
      return;
    }

    if (msg.type === "kbReject") {
      const { language, pattern } = msg;
      try { await this.client.rejectKbRule(String(language), String(pattern)); } catch { /* ignore */ }
      this._overview.kbPending = (this._overview.kbPending ?? []).filter(
        r => !(r.language === language && r.pattern === pattern)
      );
      this._post({ type: "updateOverview", data: this._overview });
      vscode.window.setStatusBarMessage("$(x) KB rule discarded.", 3000);
      return;
    }

    if (msg.type === "openImpactedFiles") {
      const files = (msg.files as string[]) ?? [];
      if (files.length > 0) {
        void vscode.commands.executeCommand("codeAuditor.navigateImpactedFiles", files);
      }
      return;
    }

    // ── Chat messages (delegated from chat.js) ──────────────────────────────
    switch (msg.command) {
      case "ask":                 await this._handleChatAsk(msg.text, msg.targetFile); break;
      case "stopGeneration":      this._currentAbort?.abort(); break;
      case "confirmNewChat":      await this._confirmNewChat(); break;
      case "completeFunction":    await this._handleCompleteFunction(msg.functionName); break;
      case "generateClass":       await this._handleGenerateClass(msg.className, msg.language, msg.description); break;
      case "insertCode":          await this._handleInsertCode(msg.code, msg.filePath); break;
      case "replaceCode":         await this._handleReplaceCode(msg.code); break;
      case "openDiff":            await this._handleOpenDiff(msg.code, msg.filePath); break;
      case "applyPatch":          await this._handleApplyPatch(msg.code, msg.filePath); break;
      case "newFile":             await this._handleNewFile(msg.code, msg.language, msg.filePath); break;
      case "copyCode":            await this._handleCopyCode(msg.code); break;
      case "readDroppedFiles":    await this._handleDroppedFiles(msg.uris || [], msg.mode || "attach"); break;
      case "analyzeDroppedFile":  await this._handleAnalyzeDroppedFile(msg.filePath, msg.fileName); break;
      case "saveHistory":         this._saveChatHistory(msg.messages || []); break;
      case "newConversation":     this._newConversation(); break;
      case "openSessions":        await this._openSessions(); break;
      case "loadSession":         await this._loadSession(msg.sessionId); break;
      case "renameSession":       await this._renameSession(msg.sessionId, msg.title); break;
      case "deleteSession":       await this._deleteSession(msg.sessionId); break;
      case "emptyCardAction":     this._handleEmptyCardAction(msg.action); break;
      case "previewFix":          await this._handlePreviewFix(msg); break;
    }
  }

  // ── Issues: preview & apply fix ──────────────────────────────────────────────

  private async _handlePreviewFix(msg: any): Promise<void> {
    const { filePath, issueTitle, line, fixCode, currentCode, fixExplanation, issueId } = msg;
    if (!filePath || !fixCode?.trim()) {
      this._post({ command: "error", message: "No fix data available for this issue." });
      return;
    }
    const fix = {
      fixed_code:   fixCode,
      current_code: currentCode ?? "",
      explanation:  fixExplanation ?? "",
      applicable:   true,
      location:     line ? `line ${line}` : "",
    };
    try {
      const accepted = await vscode.commands.executeCommand<boolean>(
        "codeAuditor.previewIssueFix",
        filePath,
        fix,
        issueTitle ?? "Issue",
        line ?? 1,
      );
      if (accepted && issueId) {
        this._post({
          type:    "issueStatusChange",
          issueId,
          status:  "applied_locally",
          message: "Fix applied — save the file to trigger re-scan.",
        });
      }
    } catch (e) {
      this._post({ command: "error", message: `Preview failed: ${e instanceof Error ? e.message : String(e)}` });
    }
  }

  // ── Issues: apply fix from sidebar ──────────────────────────────────────────

  private async _handleApplyIssueFix(msg: any): Promise<void> {
    const { filePath, fixCode, issueId, currentCode, fixExplanation, line, title, severity } = msg;

    if (!filePath || !fixCode?.trim()) {
      this._post({ command: "error", message: "No fix data available for this issue." });
      return;
    }
    if (!this._patchMgr || !this._applySvc) {
      this._post({ command: "error", message: "Patch manager not ready." });
      return;
    }

    const issue  = { id: issueId, filePath, title: title ?? "", line: line ?? null, severity };
    const fix    = { fixCode, currentCode, fixExplanation };
    const projPt = this._getProjectPath();

    await this._applySvc.apply(issue, fix, this._patchMgr, this.client, projPt, (id, meta) => {
      this._post({ type: "issueStatusChange", issueId: id, ...meta });

      // When verified fixed — remove from stale list and refresh all panels
      if (meta.status === "fixed") {
        this._staleFiles.delete(filePath);
        this._post({ type: "updateIssues",  data: this._issues });
        this._post({ type: "updateOverview", data: this._overview });
      }
      // When still pending or applying — mark file as stale in UI
      if (meta.status === "applying" || meta.status === "pending_verification") {
        this._staleFiles.add(filePath);
        this._post({ type: "fileStale", filePath });
      }
    });
  }

  // ── Chat: ask / stream ────────────────────────────────────────────────────────

  private async _handleChatAsk(text: string, targetFile?: string): Promise<void> {
    const file     = targetFile || this._getTargetFile();
    const language = this._getTargetLanguage();
    await this._streamChat(text, file, language);
  }

  private async _streamChat(text: string, targetFile: string, language?: string): Promise<void> {
    this._currentAssistantMsg = "";
    const sessionId = this._ensureSessionId();

    this._currentAbort = new AbortController();
    this._connMgr?.setGenerating(true);
    this._post({ command: "loading",        value: true });
    this._post({ command: "assistantStart"               });

    try {
      await this.client.streamChat(
        text,
        this._getProjectPath(),
        sessionId,
        targetFile,
        {
          onStatus: (c)   => this._post({ command: "status",  content: c }),
          onPlan:   (e)   => this._post({ command: "plan",    data: e }),
          onToken:  (t)   => {
            this._currentAssistantMsg += t;
            this._post({ command: "token", content: t });
          },
          onCode:   (c)   => {
            // Keep the generated code inside the assistant message so it is
            // persisted in history and restored (as a code block) when the
            // conversation is reloaded — otherwise old convos show empty replies.
            if (c && !this._currentAssistantMsg.includes(c)) {
              const fence = "```" + (language || "") + "\n" + c + "\n```";
              this._currentAssistantMsg += (this._currentAssistantMsg ? "\n\n" : "") + fence;
            }
            this._post({ command: "code", content: c, language: language || "" });
          },
          onDone:   (e)   => {
            const backendId = String(e.session_id || "");
            if (backendId && backendId !== this._sessionId) {
              this._sessionId = backendId;
              void this.extContext.workspaceState.update(CHAT_SESSION_KEY, backendId);
            }
            this._post({ command: "done", data: { ...e, response: this._currentAssistantMsg } });
            this._syncHistory(text, targetFile, language);
          },
          onError:  (m)   => this._post({ command: "error",   message: m }),
        },
        this._getEditorContext(targetFile, language),
        this._currentAbort.signal,
      );
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") {
        this._post({ command: "stopped" });
      } else {
        this._post({ command: "error", message: e instanceof Error ? e.message : String(e) });
      }
    } finally {
      this._currentAbort = undefined;
      this._connMgr?.setGenerating(false);
      this._post({ command: "loading", value: false });
    }
  }

  private _syncHistory(userText: string, targetFile?: string, _lang?: string): void {
    const history = this.extContext.workspaceState.get<any[]>(CHAT_HISTORY_KEY, []);
    history.push({ role: "user",      text: userText, timestamp: Date.now(), contextFile: targetFile });
    history.push({ role: "assistant", text: this._currentAssistantMsg, timestamp: Date.now() });
    if (history.length > MAX_HISTORY * 2) { history.splice(0, history.length - MAX_HISTORY * 2); }
    void this.extContext.workspaceState.update(CHAT_HISTORY_KEY, history);

    // Persist to backend (PostgreSQL) so the conversation appears in the
    // "Conversations" list. Best-effort: the local copy above already succeeded.
    const sessionId = this._ensureSessionId();
    const title     = this._sessionTitle(history);
    const workspace = this._getProjectPath();
    this.client
      .syncExtensionChat(sessionId, title, workspace, history)
      .catch(() => { /* backend down — local history preserved, retried next turn */ });
  }

  /** Session title = first user message, trimmed to a readable length. */
  private _sessionTitle(history: Array<{ role: string; text: string }>): string {
    const firstUser = history.find((m) => m.role === "user");
    const raw = (firstUser?.text || "Chat").replace(/\s+/g, " ").trim();
    return raw.length > 60 ? `${raw.slice(0, 57)}…` : (raw || "Chat");
  }

  // ── Chat: session management ─────────────────────────────────────────────────

  private _ensureSessionId(): string {
    if (!this._sessionId) {
      this._sessionId = crypto.randomBytes(6).toString("hex");
      void this.extContext.workspaceState.update(CHAT_SESSION_KEY, this._sessionId);
    }
    return this._sessionId;
  }

  private _newConversation(): void {
    this._sessionId = "";
    void this.extContext.workspaceState.update(CHAT_SESSION_KEY, "");
    void this.extContext.workspaceState.update(CHAT_HISTORY_KEY, []);
    this._post({ command: "conversationCleared" });
  }

  private async _confirmNewChat(): Promise<void> {
    const choice = await vscode.window.showWarningMessage(
      "Start a new conversation? The current session will be archived.",
      { modal: true },
      "New Chat",
    );
    if (choice === "New Chat") { this._newConversation(); }
  }

  private _saveChatHistory(messages: any[]): void {
    void this.extContext.workspaceState.update(CHAT_HISTORY_KEY, messages.slice(-MAX_HISTORY * 2));
  }

  private async _restoreHistory(): Promise<void> {
    this._post({ command: "restoring", value: true });
    if (this._sessionId) {
      try {
        const data = await this.client.getExtensionChatSession(this._sessionId);
        if (data.messages && data.messages.length > 0) {
          const msgs = (data.messages as any[]).map((m) => ({
            role:        m.role,
            text:        m.text,
            timestamp:   m.timestamp ?? Date.now(),
            contextFile: m.context_file ?? undefined,
          }));
          void this.extContext.workspaceState.update(CHAT_HISTORY_KEY, msgs);
          this._post({ command: "restoring",      value: false });
          this._post({ command: "restoreHistory", messages: msgs });
          return;
        }
      } catch { /* fall through to local */ }
    }
    const history = this.extContext.workspaceState.get<any[]>(CHAT_HISTORY_KEY, []);
    if (history.length > 0) {
      this._post({ command: "restoreHistory", messages: history });
    }
    this._post({ command: "restoring", value: false });
  }

  private async _openSessions(): Promise<void> {
    const local = this.extContext.workspaceState.get<any[]>(LOCAL_SESSIONS, []);
    try {
      const sessions = await this.client.getExtensionChatSessions();
      this._post({ command: "sessions", sessions: sessions.length > 0 ? sessions : local });
    } catch {
      this._post({ command: "sessions", sessions: local });
    }
  }

  private async _loadSession(sessionId: string): Promise<void> {
    try {
      const data = await this.client.getExtensionChatSession(sessionId);
      const msgs = (data.messages || []).map((m: any) => ({
        role:        m.role,
        text:        m.text,
        timestamp:   m.timestamp ?? Date.now(),
        contextFile: m.context_file ?? undefined,
      }));
      this._sessionId = sessionId;
      void this.extContext.workspaceState.update(CHAT_SESSION_KEY, sessionId);
      void this.extContext.workspaceState.update(CHAT_HISTORY_KEY, msgs);
      this._post({ command: "sessionLoaded", messages: msgs, title: data.title ?? "Chat" });
    } catch {
      this._post({ command: "error", message: "Session not found. Start a new chat to continue." });
    }
  }

  private async _renameSession(sessionId: string, title: string): Promise<void> {
    try { await this.client.renameExtensionChatSession(sessionId, title); } catch { /* silent */ }
  }

  private async _deleteSession(sessionId: string): Promise<void> {
    try { await this.client.deleteExtensionChatSession(sessionId); } catch { /* silent */ }
    const after = this.extContext.workspaceState
      .get<any[]>(LOCAL_SESSIONS, [])
      .filter((s) => s.session_id !== sessionId);
    void this.extContext.workspaceState.update(LOCAL_SESSIONS, after);
  }

  // ── Chat: code operations ────────────────────────────────────────────────────

  private async _handleCompleteFunction(functionName: string): Promise<void> {
    await this._streamChat(`Complete the implementation of the ${functionName} function.`, "", "");
  }

  private async _handleGenerateClass(className: string, language: string, description: string): Promise<void> {
    const msg = description
      ? `Create a ${className} class in ${language}: ${description}`
      : `Create a ${className} class in ${language}.`;
    await this._streamChat(msg, "", language);
  }

  private async _handleInsertCode(code: string, targetFilePath?: string): Promise<void> {
    if (!code?.trim()) { this._post({ command: "error", message: "No code to insert." }); return; }
    const absTarget = targetFilePath ? this._resolveFilePath(targetFilePath) : undefined;
    let editor = this._findEditorForFile(absTarget);
    if (!editor && absTarget) {
      try {
        const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(absTarget));
        editor = await vscode.window.showTextDocument(doc, { preview: false });
      } catch {
        this._post({ command: "error", message: `Cannot open ${path.basename(absTarget ?? "")}.` });
        return;
      }
    }
    if (!editor) { this._post({ command: "error", message: "Open a file and place the cursor first." }); return; }
    if (this._patchMgr && absTarget) {
      try {
        const strat = await this._patchMgr.smartApply(absTarget, code);
        this._post({ command: "patchApplied", message: strat === "full" ? "✓ File updated" : "✓ Code inserted" });
        return;
      } catch { /* fall through */ }
    }
    await vscode.window.showTextDocument(editor.document, { preview: false });
    await editor.edit((b) => {
      if (!editor!.selection.isEmpty) { b.replace(editor!.selection, code); }
      else                            { b.insert(editor!.selection.active, code); }
    });
  }

  private async _handleReplaceCode(code: string): Promise<void> {
    const replaced = await this._patchMgr?.replaceSelection(code ?? "");
    if (!replaced) {
      this._post({ command: "error", message: "Select code in the editor first, then click Replace." });
    }
  }

  private async _handleOpenDiff(code: string, filePath?: string): Promise<void> {
    const fp = filePath ? this._resolveFilePath(filePath) : this._getTargetFile();
    if (!fp) { this._post({ command: "error", message: "No file associated. Open target file first." }); return; }
    try { await this._patchMgr?.openSmartDiff(fp, code ?? "", "Fix Preview"); }
    catch (e) { this._post({ command: "error", message: `Diff failed: ${e instanceof Error ? e.message : String(e)}` }); }
  }

  private async _handleApplyPatch(code: string, filePath?: string): Promise<void> {
    const fp = filePath ? this._resolveFilePath(filePath) : this._getTargetFile();
    if (!fp || !code?.trim()) { this._post({ command: "error", message: "No code or file to apply." }); return; }
    if (!this._patchMgr) { this._post({ command: "error", message: "Patch manager not ready." }); return; }
    try {
      const strat = await this._patchMgr.smartApply(fp, code);
      this._post({ command: "patchApplied", message: strat === "full" ? "✓ File updated" : "✓ Patch applied" });
    } catch (e) {
      const msg  = e instanceof Error ? e.message : String(e);
      // Code nouveau (test, nouvelle fonction) : rien à remplacer → orienter vers « New file ».
      const hint = /locate the function/i.test(msg)
        ? " — s'il s'agit de code nouveau (test, nouvelle fonction), utilisez le bouton « New file » pour l'enregistrer."
        : "";
      this._post({ command: "error", message: `Apply failed: ${msg}${hint}` });
    }
  }

  /** Suggest a sensible filename for generated NEW code (tests / new class / new file). */
  private _suggestFileName(code: string, language?: string, sourceFile?: string): string {
    const extByLang: Record<string, string> = {
      python: "py", java: "java", javascript: "js", typescript: "ts",
      go: "go", ruby: "rb", php: "php", csharp: "cs", cpp: "cpp", c: "c",
      rust: "rs", sql: "sql",
    };
    const srcExt = sourceFile ? path.extname(sourceFile).replace(".", "") : "";
    const ext    = extByLang[(language || "").toLowerCase()] || srcExt || "txt";
    const base   = sourceFile ? path.basename(sourceFile, path.extname(sourceFile)) : "";

    const isTest = /(?:\bdef\s+test_|import\s+pytest|@pytest|\bdescribe\s*\(|\bit\s*\(|\btest\s*\()/.test(code);
    if (isTest && base) {
      return ext === "py" ? `test_${base}.py` : `${base}.test.${ext}`;
    }
    const m = code.match(/(?:class|def|function)\s+([A-Za-z_]\w*)/);
    const name = m ? m[1] : "nouveau_fichier";
    return `${name}.${ext}`;
  }

  private async _handleNewFile(code: string, language?: string, filePath?: string): Promise<void> {
    if (!code?.trim()) { this._post({ command: "error", message: "No code to save." }); return; }
    if (!this._patchMgr) { this._post({ command: "error", message: "Patch manager not ready." }); return; }

    const source    = filePath ? this._resolveFilePath(filePath) : this._getTargetFile();
    const baseDir   = source ? path.dirname(source) : this._getProjectPath();
    const suggested = this._suggestFileName(code, language || this._getTargetLanguage(), source);

    const input = await vscode.window.showInputBox({
      title:  "Enregistrer comme nouveau fichier",
      prompt: "Nom/chemin du fichier (relatif au dossier courant, ou absolu)",
      value:  suggested,
      // Pré-sélectionne le nom sans l'extension pour un renommage rapide.
      valueSelection: [0, Math.max(0, suggested.length - path.extname(suggested).length)],
    });
    if (!input) { return; } // annulé

    const abs = path.isAbsolute(input) ? input : path.join(baseDir, input);

    if (await this._patchMgr.fileExists(abs)) {
      const choice = await vscode.window.showWarningMessage(
        `${path.basename(abs)} existe déjà. Écraser son contenu ?`, { modal: true }, "Écraser",
      );
      if (choice !== "Écraser") { return; }
    }

    try {
      await this._patchMgr.writeNewFile(abs, code);
      vscode.window.setStatusBarMessage(`$(check) Fichier créé : ${path.basename(abs)}`, 4000);
      this._post({ command: "patchApplied", message: `✓ Fichier créé : ${path.basename(abs)}` });
    } catch (e) {
      this._post({ command: "error", message: `Création échouée : ${e instanceof Error ? e.message : String(e)}` });
    }
  }

  private async _handleCopyCode(code: string): Promise<void> {
    try {
      await vscode.env.clipboard.writeText(code ?? "");
      this._post({ command: "copyDone" });
    } catch (e) {
      this._post({ command: "error", message: `Copy failed: ${e instanceof Error ? e.message : String(e)}` });
    }
  }

  private async _handleDroppedFiles(uris: string[], mode: string): Promise<void> {
    const files: { name: string; content: string; fsPath: string }[] = [];
    for (const raw of uris.slice(0, 5)) {
      try {
        const uri  = vscode.Uri.parse(raw);
        const stat = await vscode.workspace.fs.stat(uri);
        if (stat.type === vscode.FileType.Directory) { continue; }
        const bytes   = await vscode.workspace.fs.readFile(uri);
        const content = Buffer.from(bytes.slice(0, 200 * 1024)).toString("utf8");
        files.push({ name: uri.path.split("/").pop() || raw, content, fsPath: uri.fsPath });
      } catch { /* skip unreadable */ }
    }
    if (!files.length) { return; }
    if (mode === "analyze" && files.length === 1) {
      await this._handleAnalyzeDroppedFile(files[0].fsPath, files[0].name);
    } else {
      this._post({ command: "attachFiles", files: files.map((f) => ({ name: f.name, content: f.content })) });
    }
  }

  private async _handleAnalyzeDroppedFile(filePath: string, fileName: string): Promise<void> {
    try {
      const bytes   = await vscode.workspace.fs.readFile(vscode.Uri.file(filePath));
      const content = Buffer.from(bytes.slice(0, 200 * 1024)).toString("utf8");
      this._post({
        command:     "triggerAsk",
        text:        `Analyze this file for code issues, security vulnerabilities, and improvements.\n\nFile: ${fileName}\n\`\`\`\n${content}\n\`\`\``,
        displayText: `Analyze ${fileName}`,
      });
    } catch (e) {
      this._post({ command: "error", message: `Cannot read ${fileName}: ${e instanceof Error ? e.message : String(e)}` });
    }
  }

  private _handleEmptyCardAction(action: string): void {
    const file = this._getTargetFile();
    const name = file ? path.basename(file) : "";

    const prompts: Record<string, { display: string; text: string }> = {
      bugs: {
        display: name ? `Find bugs in ${name}` : "Find bugs",
        text:    name
          ? `Review ${name} thoroughly for bugs, logic errors, null pointer risks, and edge cases. For each issue: cite the line number, explain why it's a bug, and provide the corrected code.`
          : "Review this codebase for bugs, logic errors, and edge cases. Provide concrete fixes with line references.",
      },
      security: {
        display: name ? `Security review of ${name}` : "Security review",
        text:    name
          ? `Perform a security review of ${name}. Check for OWASP Top 10 vulnerabilities, injection flaws, hardcoded secrets, and authentication weaknesses. Provide severity ratings and fixes.`
          : "Perform a security review of this codebase. Check for OWASP Top 10 vulnerabilities and provide severity-rated findings with fixes.",
      },
      explain: {
        display: name ? `Explain ${name}` : "Explain this code",
        text:    name
          ? `Explain ${name} in detail: its purpose, how each function works, the design decisions made, and any potential improvements.`
          : "Explain the purpose and structure of this code in detail.",
      },
      tests: {
        display: name ? `Generate tests for ${name}` : "Generate tests",
        text:    name
          ? `Generate comprehensive unit tests for ${name}. Cover happy paths, edge cases, error scenarios, and boundary conditions. Use the idiomatic test framework for this language.`
          : "Generate comprehensive unit tests for the current code.",
      },
      diagnostics: {
        display: "Explain diagnostics",
        text:    name
          ? `Explain the current diagnostics and linting issues in ${name}. For each issue: describe what causes it, why it matters, and provide a concrete fix.`
          : "Explain the current diagnostics and linting issues in the active file.",
      },
    };

    const chosen = prompts[action];
    if (!chosen) { return; }
    this._post({
      command:     "triggerAsk",
      text:        chosen.text,
      displayText: chosen.display,
      targetFile:  file,
    });
  }

  // ── Chat: context push ────────────────────────────────────────────────────────

  private _scheduleContextPush(editor: vscode.TextEditor): void {
    clearTimeout(this._contextPushTimer);
    this._contextPushTimer = setTimeout(() => void this._pushContext(editor), 280);
  }

  private async _pushContext(editor: vscode.TextEditor): Promise<void> {
    const doc       = editor.document;
    if (doc.uri.scheme !== "file") { return; }
    const filePath  = doc.uri.fsPath;
    const fileName  = path.basename(filePath);
    const language  = doc.languageId;
    const sel       = editor.selection;
    const selection = sel.isEmpty ? null : {
      text:      doc.getText(sel).slice(0, 2000),
      lineStart: sel.start.line + 1,
      lineEnd:   sel.end.line + 1,
    };

    const issues = this._issues.files.find((f) => f.filePath === filePath);
    const branch = await this._getGitBranch();

    const issuesMeta = issues
      ? { count: issues.issueCount, critical: issues.issues.filter((i) => i.severity.toUpperCase() === "CRITICAL").length }
      : null;
    const smartPrompts = this._buildSmartPrompts(fileName, language, issuesMeta);

    this._post({
      command:      "setEnrichedContext",
      fileName,
      filePath,
      language,
      selection,
      branch,
      issues:       issuesMeta,
      smartPrompts,
    });
  }

  private _buildSmartPrompts(
    fileName: string | null,
    language: string | null,
    issues:   { count: number; critical: number } | null,
  ): Array<{ label: string; text: string }> {
    if (!fileName) {
      return [
        { label: "Explain my codebase",  text: "Give me a high-level overview of this codebase: structure, main components, and architecture choices." },
        { label: "Find security issues",  text: "Scan this codebase for security vulnerabilities. Focus on OWASP Top 10 risks." },
        { label: "Review recent changes", text: "Review my recent git changes and flag anything risky or likely to introduce regressions." },
        { label: "Improve code quality",  text: "What are the top code quality problems in this project? Focus on maintainability and duplication." },
      ];
    }
    const prompts: Array<{ label: string; text: string }> = [];
    if (issues && issues.critical > 0) {
      const n = issues.critical;
      prompts.push({ label: `Fix ${n} critical issue${n > 1 ? "s" : ""}`, text: `Fix the ${n} critical security issue${n > 1 ? "s" : ""} in ${fileName}. Explain each one and provide corrected code.` });
    }
    prompts.push({ label: `Explain ${fileName}`, text: `Explain what ${fileName} does: its purpose, main functions, and design decisions.` });
    if (issues && issues.count > 0 && issues.critical === 0) {
      const n = issues.count;
      prompts.push({ label: `Fix ${n} issue${n > 1 ? "s" : ""}`, text: `Review and fix the ${n} code issue${n > 1 ? "s" : ""} found in ${fileName}. Provide corrected code with explanations.` });
    }
    if (["python", "javascript", "typescript", "java", "go"].includes(language ?? "")) {
      prompts.push({ label: "Generate tests", text: `Generate comprehensive unit tests for ${fileName}. Cover main paths, edge cases, and error scenarios. Use the idiomatic framework for ${language}.` });
    }
    if (prompts.length < 4) {
      prompts.push({ label: "Security review", text: `Review ${fileName} for security vulnerabilities, unsafe patterns, and OWASP Top 10 risks. Cite line numbers and provide concrete fixes.` });
    }
    return prompts.slice(0, 4);
  }

  // ── Chat: utility helpers ────────────────────────────────────────────────────

  private _getProjectPath(): string {
    return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || ".";
  }

  private _getTargetFile(override?: string): string {
    if (override) { return override; }
    const active = vscode.window.activeTextEditor;
    if (active?.document.uri.scheme === "file") { return active.document.uri.fsPath; }
    const codeEditor = vscode.window.visibleTextEditors.find(
      (e) => e.document.uri.scheme === "file" &&
        ["python", "java", "javascript", "typescript"].includes(e.document.languageId),
    );
    if (codeEditor) { return codeEditor.document.uri.fsPath; }
    return vscode.window.visibleTextEditors
      .find((e) => e.document.uri.scheme === "file")
      ?.document.uri.fsPath || "";
  }

  private _getTargetLanguage(): string {
    return vscode.window.activeTextEditor?.document.languageId
      || vscode.window.visibleTextEditors
        .find((e) => ["python", "java", "javascript", "typescript"].includes(e.document.languageId))
        ?.document.languageId || "";
  }

  /**
   * Contexte éditeur (curseur, sélection, plage visible) pour le Decision Agent
   * backend — Phase 5.1 de la migration SMA. Auparavant seul `language` était
   * transmis, laissant cursorLine/selectedText vides alors que le routage est
   * bâti dessus. On ne renseigne le contexte curseur QUE si l'éditeur actif
   * correspond au fichier ciblé (sinon curseur trompeur → on n'envoie que la langue).
   */
  private _getEditorContext(targetFile: string, language?: string): {
    cursorLine?: number; selectedText?: string;
    visibleRange?: [number, number]; language?: string;
  } {
    const ed = vscode.window.activeTextEditor;
    const base = { language: language || this._getTargetLanguage() || "" };
    if (!ed || ed.document.uri.scheme !== "file") { return base; }

    // Le curseur ne concerne le fichier ciblé que si c'est bien celui affiché.
    if (targetFile) {
      const norm = (p: string) => p.replace(/\\/g, "/").toLowerCase();
      if (norm(ed.document.uri.fsPath) !== norm(targetFile)) { return base; }
    }

    const sel     = ed.selection;
    const visible = ed.visibleRanges[0];
    return {
      cursorLine:   sel.active.line + 1,
      selectedText: sel.isEmpty ? "" : ed.document.getText(sel).slice(0, 2000),
      visibleRange: visible ? [visible.start.line + 1, visible.end.line + 1] : [0, 0],
      language:     language || ed.document.languageId || "",
    };
  }

  private _resolveFilePath(filePath: string): string {
    if (path.isAbsolute(filePath)) { return filePath; }
    const wsRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? "";
    return wsRoot ? path.join(wsRoot, filePath) : filePath;
  }

  private _findEditorForFile(absPath: string | undefined): vscode.TextEditor | undefined {
    if (!absPath) { return vscode.window.activeTextEditor; }
    const norm   = (p: string) => p.replace(/\\/g, "/").toLowerCase();
    const target = norm(absPath);
    const active = vscode.window.activeTextEditor;
    if (active && norm(active.document.uri.fsPath) === target) { return active; }
    return vscode.window.visibleTextEditors.find((e) => norm(e.document.uri.fsPath) === target);
  }

  private _getGitBranch(): Promise<string | null> {
    const cwd = this._getProjectPath();
    return new Promise((resolve) => {
      cp.exec("git rev-parse --abbrev-ref HEAD", { cwd, timeout: 2000 }, (err, stdout) => {
        resolve(err ? null : stdout.trim() || null);
      });
    });
  }

  // ── HTML generation ──────────────────────────────────────────────────────────

  private _getHtml(webview: vscode.Webview): string {
    const chatJsUri  = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "media", "chat.js"));
    const chatCssUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "media", "chat.css"));
    const nonce      = crypto.randomBytes(16).toString("hex");
    const activeTab  = this._activeTab;

    const tabs: Array<{ id: TabId; label: string; icon: keyof typeof SVG; badgeId: string }> = [
      { id: "overview",  label: "Overview",  icon: "home",    badgeId: "" },
      { id: "hardening", label: "AI Repair",  icon: "shield",  badgeId: "badge-hardening" },
      { id: "issues",    label: "Issues",    icon: "warning", badgeId: "badge-issues"    },
      { id: "tests",     label: "Tests",     icon: "beaker",  badgeId: "badge-tests"     },
      { id: "git",       label: "Git",       icon: "git",     badgeId: "badge-git"       },
      { id: "chat",      label: "Chat",      icon: "chat",    badgeId: ""                },
    ];

    const tabBarHtml = tabs.map((t) => `
      <button class="tab${activeTab === t.id ? " active" : ""}" data-tab="${t.id}"
        role="tab" aria-selected="${activeTab === t.id}" tabindex="${activeTab === t.id ? 0 : -1}"
        title="${t.label}">
        ${svgIcon(t.icon)}
        <span class="t-label">${t.label}</span>
        ${t.badgeId ? `<span class="t-badge hidden" id="${t.badgeId}">0</span>` : ""}
      </button>`).join("\n");

    const isActive = (id: TabId) => activeTab === id ? " active" : "";

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy"
    content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src ${webview.cspSource} 'nonce-${nonce}';" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link rel="stylesheet" href="${chatCssUri}" />
  <style>
    /* ── Reset ── */
    *, *::before, *::after { box-sizing: border-box; }
    html, body { height: 100%; margin: 0; padding: 0; overflow: hidden; }
    body {
      display: flex; flex-direction: column;
      /* Navy (matches chat.css --bg) instead of the VS Code grey sidebar colour */
      background: var(--bg, #0b1020);
      color: var(--vscode-foreground);
      font-family: var(--vscode-font-family, system-ui, sans-serif);
      font-size: var(--vscode-font-size, 13px);
      line-height: 1.4;
    }

    /* ── Tab bar ── */
    .tab-bar {
      display: flex; flex-shrink: 0;
      background: var(--surface, #0f1629);
      border-bottom: 1px solid var(--border, #1e2d4a);
      overflow-x: auto; scrollbar-width: none;
    }
    .tab-bar::-webkit-scrollbar { display: none; }
    .tab {
      display: flex; flex-direction: column; align-items: center; justify-content: center;
      gap: 2px; flex: 1; min-width: 44px; padding: 5px 3px 3px;
      cursor: pointer; border: none; border-bottom: 2px solid transparent;
      background: transparent;
      color: var(--vscode-foreground);
      font-size: 9.5px; opacity: .65; position: relative;
      user-select: none; white-space: nowrap; transition: opacity .1s;
    }
    .tab:hover { opacity: .9; background: var(--vscode-list-hoverBackground); }
    .tab.active { opacity: 1; border-bottom-color: var(--vscode-focusBorder); }
    .tab:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
    .t-icon { display: inline-flex; width: 14px; height: 14px; flex-shrink: 0; }
    .t-icon svg { width: 100%; height: 100%; }
    .t-label { line-height: 1; letter-spacing: .02em; }
    .t-badge {
      position: absolute; top: 2px; right: 2px;
      background: var(--vscode-badge-background);
      color: var(--vscode-badge-foreground);
      border-radius: 8px; font-size: 8px; font-weight: 700;
      min-width: 13px; height: 13px; padding: 0 3px;
      display: flex; align-items: center; justify-content: center; line-height: 1;
    }
    .t-badge.hidden { display: none; }

    /* ── Modules ── */
    .mod-container { flex: 1; overflow: hidden; position: relative; }
    .module { display: none; flex-direction: column; height: 100%; overflow: hidden; }
    .module.active { display: flex; }
    .mod-scroll { flex: 1; overflow-y: auto; overflow-x: hidden; padding: 8px; }
    .module.chat-module { overflow: hidden; }
    .module.chat-module .chat-root { height: 100%; min-height: 0; }

    /* ── Module header ── */
    .mod-hdr {
      display: flex; align-items: center; gap: 6px;
      padding: 5px 8px; border-bottom: 1px solid var(--vscode-panel-border); flex-shrink: 0;
    }
    .mod-title {
      font-size: 10.5px; font-weight: 700; text-transform: uppercase;
      letter-spacing: .07em; color: var(--vscode-sideBarTitle-foreground); flex: 1;
    }

    /* ── Buttons ── */
    .btn-p {
      display: inline-flex; align-items: center; gap: 4px;
      padding: 4px 10px; border: none; border-radius: 2px; cursor: pointer;
      background: var(--vscode-button-background); color: var(--vscode-button-foreground);
      font-size: 11px; font-family: inherit;
    }
    .btn-p:hover { background: var(--vscode-button-hoverBackground); }
    .btn-s {
      display: inline-flex; align-items: center; gap: 4px;
      padding: 3px 8px; border: 1px solid var(--vscode-panel-border); border-radius: 2px;
      cursor: pointer; background: transparent;
      color: var(--vscode-foreground); font-size: 11px; font-family: inherit;
    }
    .btn-s:hover { background: var(--vscode-list-hoverBackground); }
    .btn-ic {
      display: inline-flex; align-items: center; justify-content: center;
      width: 20px; height: 20px; border: none; border-radius: 2px;
      background: transparent; color: var(--vscode-foreground); cursor: pointer; opacity: .65;
    }
    .btn-ic:hover { opacity: 1; background: var(--vscode-list-hoverBackground); }
    .btn-row { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 12px; }

    /* ── Empty / loading ── */
    .empty {
      display: flex; flex-direction: column; align-items: center;
      justify-content: center; padding: 32px 16px; text-align: center; gap: 8px; flex: 1;
    }
    .empty-ico { opacity: .25; }
    .empty-ico svg { width: 36px; height: 36px; }
    .empty-ttl { font-size: 12px; font-weight: 600; opacity: .7; }
    .empty-sub { font-size: 11px; opacity: .45; max-width: 200px; line-height: 1.4; }
    .empty-acts { display: flex; gap: 6px; flex-wrap: wrap; justify-content: center; margin-top: 8px; }
    .load-state { display: flex; align-items: center; justify-content: center; padding: 24px; opacity: .4; font-size: 11px; }

    /* ── Section ── */
    .sec-lbl {
      font-size: 9.5px; font-weight: 700; text-transform: uppercase;
      letter-spacing: .07em; opacity: .45; margin: 10px 0 5px;
    }

    /* ── Overview cards ── */
    .health-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 5px; margin-bottom: 10px; }
    .hc {
      background: var(--vscode-editorWidget-background, var(--vscode-sideBar-background));
      border: 1px solid var(--vscode-panel-border); border-radius: 3px; padding: 7px 8px;
    }
    .hc.c-err  { border-color: var(--vscode-errorForeground); }
    .hc.c-warn { border-color: var(--vscode-warningForeground); }
    .hc.c-ok   { border-color: var(--vscode-testing-iconPassed, #4c4); }
    .hc-lbl { font-size: 9px; text-transform: uppercase; letter-spacing: .05em; opacity: .45; margin-bottom: 2px; }
    .hc-val { font-size: 15px; font-weight: 700; line-height: 1.2; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .hc-val.err  { color: var(--vscode-errorForeground); }
    .hc-val.warn { color: var(--vscode-warningForeground); }
    .hc-val.ok   { color: var(--vscode-testing-iconPassed, #4c4); }
    .hc-val.dim  { opacity: .45; font-size: 11px; font-weight: 400; }

    /* ── Auth profile card ── */
    .prof-card {
      background: var(--vscode-editorWidget-background, var(--vscode-sideBar-background));
      border: 1px solid var(--vscode-panel-border);
      border-radius: 5px; padding: 10px 12px; margin-bottom: 10px;
      position: relative;
    }
    .prof-card.unauth {
      border-color: var(--vscode-focusBorder);
      background: color-mix(in srgb, var(--vscode-focusBorder) 8%, transparent);
    }
    .prof-row { display: flex; align-items: center; gap: 10px; }
    .prof-avatar {
      width: 32px; height: 32px; border-radius: 50%; flex-shrink: 0;
      background: var(--vscode-focusBorder);
      color: var(--vscode-button-foreground, #fff);
      display: flex; align-items: center; justify-content: center;
      font-size: 14px; font-weight: 700; text-transform: uppercase;
    }
    .prof-avatar.guest { background: var(--vscode-panel-border); opacity: .6; font-size: 16px; }
    .prof-avatar.clickable {
      cursor: pointer; transition: opacity .12s;
    }
    .prof-avatar.clickable:hover, .prof-avatar.clickable:focus-visible {
      opacity: .8; outline: 2px solid var(--vscode-focusBorder); outline-offset: 2px;
    }
    .prof-info { flex: 1; min-width: 0; }
    .prof-email { font-size: 12px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .prof-meta  { display: flex; align-items: center; gap: 5px; margin-top: 2px; }
    .prof-role  { font-size: 10px; opacity: .5; }
    .prof-sep   { font-size: 10px; opacity: .3; }
    .prof-dot   { font-size: 9px; }
    .prof-dot-ok   { color: var(--vscode-testing-iconPassed, #3fb950); }
    .prof-dot-warn { color: var(--vscode-warningForeground); }
    .prof-dot-err  { color: var(--vscode-errorForeground); }
    .prof-status { font-size: 10px; opacity: .65; }
    .prof-actions { display: flex; gap: 6px; margin-top: 8px; }
    .prof-actions .btn-p { flex: 1; font-size: 11px; padding: 5px 8px; }
    .prof-actions .btn-s { flex: 1; font-size: 11px; padding: 5px 8px; }
    /* Avatar dropdown menu */
    .prof-menu {
      position: absolute; top: 46px; left: 10px; z-index: 200;
      background: var(--vscode-editorWidget-background, #1e1e1e);
      border: 1px solid var(--vscode-panel-border);
      border-radius: 4px; box-shadow: 0 4px 16px rgba(0,0,0,.4);
      min-width: 130px; overflow: hidden;
    }
    .prof-menu-btn {
      display: block; width: 100%; padding: 8px 14px;
      border: none; background: transparent;
      color: var(--vscode-foreground); font-size: 12px; font-family: inherit;
      cursor: pointer; text-align: left; white-space: nowrap;
    }
    .prof-menu-btn:hover { background: var(--vscode-list-hoverBackground); }
    .prof-menu-btn.danger { color: var(--vscode-errorForeground); }

    .nac {
      background: var(--vscode-editorWidget-background, var(--vscode-sideBar-background));
      border: 1px solid var(--vscode-panel-border);
      border-left: 3px solid var(--vscode-focusBorder);
      border-radius: 3px; padding: 9px 10px; margin-bottom: 10px;
    }
    .nac-lbl { font-size: 9px; text-transform: uppercase; letter-spacing: .05em; opacity: .45; margin-bottom: 3px; }
    .nac-txt { font-size: 12px; font-weight: 500; line-height: 1.4; }

    .qa-btn {
      display: flex; align-items: center; gap: 8px;
      padding: 6px 8px; background: transparent;
      border: 1px solid var(--vscode-panel-border); border-radius: 3px;
      font-size: 11px; cursor: pointer; color: var(--vscode-foreground);
      font-family: inherit; text-align: left; width: 100%;
    }
    .qa-btn:hover { background: var(--vscode-list-hoverBackground); }
    .qa-btn .t-icon { opacity: .6; }
    .qa-list { display: flex; flex-direction: column; gap: 4px; }

    /* ── Overview: full-width card variant ── */
    .hc.full { grid-column: 1 / -1; }

    /* ── KB Suggestion cards ── */
    .kb-card { background: var(--vscode-editorWidget-background, var(--vscode-sideBar-background)); border: 1px solid var(--vscode-panel-border); border-radius: 3px; padding: 8px 10px; margin-bottom: 5px; }
    .kb-card-hdr { display: flex; align-items: center; gap: 5px; margin-bottom: 4px; }
    .kb-lang { font-size: 9px; font-weight: 700; text-transform: uppercase; letter-spacing: .04em; padding: 1px 5px; border-radius: 2px; background: var(--vscode-badge-background, #444); color: var(--vscode-badge-foreground, #fff); flex-shrink: 0; }
    .kb-sev  { font-size: 9px; font-weight: 700; text-transform: uppercase; padding: 1px 5px; border-radius: 2px; flex-shrink: 0; }
    .kb-sev.sev-crit { background: var(--vscode-errorForeground); color: #fff; }
    .kb-sev.sev-high { background: var(--vscode-warningForeground); color: #000; }
    .kb-sev.sev-med  { background: var(--vscode-charts-yellow, #e5c07b); color: #000; }
    .kb-sev.sev-low  { background: var(--vscode-panel-border); color: var(--vscode-foreground); }
    .kb-pat { font-size: 11px; font-weight: 500; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .kb-preview { font-size: 10px; opacity: .65; margin: 3px 0 5px; max-height: 42px; overflow: hidden; line-height: 1.4; white-space: pre-wrap; word-break: break-word; }
    .kb-preview.kb-expanded { max-height: none; }
    .kb-toggle { font-size: 10px; color: var(--vscode-textLink-foreground); background: none; border: none; padding: 0 0 5px; cursor: pointer; display: block; }
    .kb-acts { display: flex; gap: 6px; justify-content: flex-end; }

    /* ── Dependency Impact cards (Overview) ── */
    .imp-card { background: var(--vscode-editorWidget-background, var(--vscode-sideBar-background)); border: 1px solid var(--vscode-panel-border); border-left: 3px solid var(--vscode-warningForeground); border-radius: 3px; padding: 8px 10px; margin-bottom: 5px; }
    .imp-card.risk-high { border-left-color: var(--vscode-errorForeground); }
    .imp-card.risk-low  { border-left-color: var(--vscode-panel-border); }
    .imp-hdr  { display: flex; align-items: center; gap: 5px; margin-bottom: 4px; }
    .imp-src  { font-size: 11px; font-weight: 600; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .imp-risk { font-size: 9px; font-weight: 700; text-transform: uppercase; padding: 1px 5px; border-radius: 2px; flex-shrink: 0; }
    .imp-risk.risk-high   { background: var(--vscode-errorForeground); color: #fff; }
    .imp-risk.risk-medium { background: var(--vscode-warningForeground); color: #000; }
    .imp-risk.risk-low    { background: var(--vscode-panel-border); color: var(--vscode-foreground); }
    .imp-files { margin: 0 0 4px; padding: 0; list-style: none; }
    .imp-file  { font-size: 10px; opacity: .7; padding: 1px 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .imp-file::before { content: "→ "; opacity: .5; }
    .imp-more  { font-size: 10px; opacity: .45; margin-bottom: 4px; }
    .imp-acts  { display: flex; justify-content: flex-end; }
    /* Issues tab banner */
    .imp-banner { background: var(--vscode-editorWidget-background, var(--vscode-sideBar-background)); border: 1px solid var(--vscode-panel-border); border-left: 3px solid var(--vscode-warningForeground); border-radius: 3px; padding: 7px 10px; margin-bottom: 6px; }
    .imp-banner.risk-high { border-left-color: var(--vscode-errorForeground); }
    .imp-banner.risk-low  { border-left-color: var(--vscode-panel-border); }
    .imp-banner-hdr   { display: flex; align-items: center; gap: 6px; margin-bottom: 3px; }
    .imp-banner-ttl   { font-size: 10.5px; font-weight: 600; flex: 1; }
    .imp-banner-files { font-size: 10px; opacity: .65; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

    /* ── Severity badges ── */
    .sev {
      display: inline-block; font-size: 8.5px; font-weight: 700;
      text-transform: uppercase; letter-spacing: .04em;
      padding: 1px 4px; border-radius: 2px; flex-shrink: 0;
    }
    .sev-C { background: var(--vscode-errorForeground); color: #fff; }
    .sev-H { background: #d06020; color: #fff; }
    .sev-W { background: var(--vscode-warningForeground); color: #000; }
    .sev-I { background: var(--vscode-descriptionForeground); color: var(--vscode-sideBar-background); opacity: .85; }

    /* ── Issues tab ── */
    .iss-stat-bar {
      display: flex; align-items: center; gap: 5px; flex-wrap: wrap;
      font-size: 10px; padding: 2px 0 5px;
    }
    .iss-scan-time { opacity: .4; margin-left: auto; font-size: 9.5px; white-space: nowrap; }
    .iss-search {
      width: 100%; box-sizing: border-box; padding: 4px 8px; margin: 0 0 5px;
      border: 1px solid var(--vscode-input-border, var(--vscode-panel-border));
      background: var(--vscode-input-background, var(--vscode-sideBar-background));
      color: var(--vscode-input-foreground, var(--vscode-foreground));
      font-size: 11px; border-radius: 3px; outline: none; font-family: inherit;
    }
    .iss-search:focus { border-color: var(--vscode-focusBorder); }
    .iss-search::placeholder { opacity: .45; }
    .iss-filters { display: flex; gap: 3px; flex-wrap: wrap; margin-bottom: 6px; }
    .iss-chip {
      padding: 2px 7px; border: 1px solid var(--vscode-panel-border);
      border-radius: 9px; background: transparent;
      color: var(--vscode-foreground); font-size: 10px;
      cursor: pointer; font-family: inherit; line-height: 1.5;
    }
    .iss-chip:hover { background: var(--vscode-list-hoverBackground); }
    .iss-chip.active { background: var(--vscode-button-background); color: var(--vscode-button-foreground); border-color: transparent; }
    .iss-chip[data-filter="critical"].active { background: var(--vscode-errorForeground); color: #fff; border-color: transparent; }
    .iss-chip[data-filter="high"].active     { background: #c06010; color: #fff; border-color: transparent; }
    .iss-chip[data-filter="warning"].active  { background: var(--vscode-warningForeground); color: #000; border-color: transparent; }

    /* File group */
    .iss-file-grp { margin-bottom: 3px; }
    .iss-file-hdr {
      display: flex; align-items: center; gap: 5px;
      padding: 3px 4px; cursor: default; border-radius: 2px;
      font-size: 11px; font-weight: 600;
    }
    .iss-file-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .iss-file-cnt  { font-size: 9px; opacity: .35; flex-shrink: 0; }
    .iss-stale-tag {
      font-size: 8.5px; font-weight: 700; text-transform: uppercase; letter-spacing: .04em;
      padding: 0 4px; border-radius: 2px; flex-shrink: 0;
      background: rgba(255,200,0,.15); color: var(--vscode-warningForeground);
      border: 1px solid rgba(255,200,0,.3);
    }

    /* Severity badge */
    .iss-sev {
      font-size: 8px; font-weight: 800; text-transform: uppercase;
      padding: 1px 4px; border-radius: 2px; flex-shrink: 0;
      line-height: 1.5; letter-spacing: .03em;
    }
    .sC { background: var(--vscode-errorForeground); color: #fff; }
    .sH { background: #c06010; color: #fff; }
    .sW { background: var(--vscode-warningForeground); color: #000; }
    .sI { background: var(--vscode-charts-blue, #75beff); color: #000; }

    /* Issue rows */
    .iss-row {
      display: flex; align-items: flex-start; gap: 5px;
      padding: 4px 4px 4px 10px;
      border-left: 2px solid transparent;
      cursor: pointer; border-radius: 0 3px 3px 0; min-width: 0;
    }
    .iss-row:hover { background: var(--vscode-list-hoverBackground); }
    .iss-row.iss-C  { border-left-color: var(--vscode-errorForeground); }
    .iss-row.iss-H  { border-left-color: #c06010; }
    .iss-row.iss-W  { border-left-color: var(--vscode-warningForeground); }
    .iss-row.iss-I  { border-left-color: var(--vscode-charts-blue, #75beff); }
    .iss-row.iss-expanded { background: var(--vscode-list-activeSelectionBackground, rgba(255,255,255,.05)); }
    .iss-row.iss-ignored  { opacity: .4; }
    .iss-row.iss-stale    { opacity: .7; }

    .iss-body { flex: 1; min-width: 0; }
    .iss-title-row { display: flex; align-items: center; gap: 3px; min-width: 0; }
    .iss-title {
      font-size: 11.5px; overflow: hidden; text-overflow: ellipsis;
      white-space: nowrap; flex: 1; min-width: 0;
    }
    .iss-loc { font-size: 9.5px; opacity: .45; margin-top: 1px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

    /* Quick fix icon button */
    .iss-fix-ic {
      display: inline-flex; align-items: center; gap: 3px;
      padding: 1px 6px; border-radius: 3px; flex-shrink: 0;
      border: 1px solid var(--vscode-button-background);
      background: transparent;
      color: var(--vscode-button-background); cursor: pointer;
      font-size: 9.5px; font-weight: 700; line-height: 1.6; letter-spacing: .02em;
    }
    .iss-fix-ic:hover { background: var(--vscode-button-background); color: var(--vscode-button-foreground); }

    /* Expanded detail panel */
    .iss-detail {
      padding: 6px 6px 6px 12px;
      border-left: 2px solid var(--vscode-focusBorder);
      background: var(--vscode-editorWidget-background, rgba(0,0,0,.12));
      border-radius: 0 3px 3px 0; margin: 0 0 2px;
    }
    .iss-detail-msg  { font-size: 11px; opacity: .75; line-height: 1.55; margin-bottom: 6px; word-break: break-word; }
    .iss-detail-meta { font-size: 9.5px; opacity: .4; margin-bottom: 5px; }
    .iss-stale-warn  {
      font-size: 10px; padding: 3px 6px; border-radius: 2px; margin-bottom: 6px;
      background: rgba(255,200,0,.08); border: 1px solid rgba(255,200,0,.3);
      color: var(--vscode-warningForeground);
    }
    .iss-acts { display: flex; gap: 3px; flex-wrap: wrap; margin-top: 4px; }
    .iss-act {
      display: inline-flex; align-items: center; gap: 3px;
      padding: 2px 8px; border-radius: 2px; font-size: 10.5px;
      cursor: pointer; font-family: inherit;
      border: 1px solid var(--vscode-panel-border);
      background: transparent; color: var(--vscode-foreground); line-height: 1.5;
    }
    .iss-act:hover     { background: var(--vscode-list-hoverBackground); }
    .iss-act.p            { background: var(--vscode-button-background); color: var(--vscode-button-foreground); border-color: transparent; }
    .iss-act.p:hover      { background: var(--vscode-button-hoverBackground); }
    .iss-act.fix-primary  { background: var(--vscode-button-background); color: var(--vscode-button-foreground); border-color: transparent; font-weight: 600; padding: 3px 12px; }
    .iss-act.fix-primary:hover { background: var(--vscode-button-hoverBackground); }
    .iss-act.danger       { color: var(--vscode-errorForeground); }
    .iss-act[disabled]    { opacity: .38; cursor: default; pointer-events: none; }

    /* ── Hardening tab ── */
    .hrd-status-bar {
      display: flex; align-items: center; gap: 5px;
      font-size: 10px; opacity: .6; padding: 2px 0 8px; flex-wrap: wrap;
    }
    .hrd-dot { width: 6px; height: 6px; border-radius: 50%; flex-shrink: 0; }
    .hrd-dot-ok  { background: var(--vscode-testing-iconPassed, #4c4); }
    .hrd-dot-err { background: var(--vscode-errorForeground); }
    .hrd-sep { opacity: .35; }

    /* File risk card */
    .hrd-file-card {
      background: var(--vscode-editorWidget-background, var(--vscode-sideBar-background));
      border: 1px solid var(--vscode-panel-border); border-radius: 4px;
      padding: 10px; margin-bottom: 8px;
    }
    .hrd-file-card.hrd-stale { border-color: var(--vscode-warningForeground); }
    .hrd-file-name {
      font-size: 12px; font-weight: 600;
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-bottom: 1px;
    }
    .hrd-file-lang { font-size: 10px; opacity: .45; margin-bottom: 7px; }
    .hrd-score-row { display: flex; align-items: center; gap: 8px; margin-bottom: 5px; }
    .hrd-score-val { font-size: 28px; font-weight: 700; line-height: 1; flex-shrink: 0; min-width: 44px; }
    .hrd-score-val.rhi { color: var(--vscode-errorForeground); }
    .hrd-score-val.rmd { color: var(--vscode-warningForeground); }
    .hrd-score-val.rlo { color: var(--vscode-testing-iconPassed, #4c4); }
    .hrd-score-val.rno { opacity: .3; font-size: 15px; }
    .hrd-score-right { flex: 1; min-width: 0; }
    .hrd-score-label { font-size: 9.5px; font-weight: 700; text-transform: uppercase; letter-spacing: .06em; margin-bottom: 4px; }
    .hrd-score-label.rhi { color: var(--vscode-errorForeground); }
    .hrd-score-label.rmd { color: var(--vscode-warningForeground); }
    .hrd-score-label.rlo { color: var(--vscode-testing-iconPassed, #4c4); }
    .hrd-bar-track { height: 3px; background: var(--vscode-panel-border); border-radius: 2px; overflow: hidden; }
    .hrd-bar-fill { height: 100%; border-radius: 2px; transition: width .4s ease; }
    .hrd-bar-fill.rhi { background: var(--vscode-errorForeground); }
    .hrd-bar-fill.rmd { background: var(--vscode-warningForeground); }
    .hrd-bar-fill.rlo { background: var(--vscode-testing-iconPassed, #4c4); }
    .hrd-sev-row { display: flex; gap: 4px; flex-wrap: wrap; margin: 6px 0 4px; }
    .hrd-chip {
      display: inline-flex; align-items: center; gap: 2px;
      font-size: 9.5px; padding: 1px 6px; border-radius: 9px; font-weight: 600;
      border: 1px solid currentColor;
    }
    .hrd-chip.chC { color: var(--vscode-errorForeground); background: rgba(255,60,60,.08); }
    .hrd-chip.chH { color: #c87020; background: rgba(200,112,32,.08); }
    .hrd-chip.chW { color: var(--vscode-warningForeground); background: rgba(255,200,0,.07); }
    .hrd-chip.ch0 { opacity: .3; border-color: var(--vscode-panel-border); color: var(--vscode-foreground); }
    .hrd-fresh {
      display: inline-flex; align-items: center; gap: 3px;
      font-size: 9.5px; padding: 1px 7px; border-radius: 9px; font-weight: 600;
    }
    .hrd-fresh.fresh   { color: var(--vscode-testing-iconPassed, #4c4); background: rgba(78,204,115,.1); border: 1px solid rgba(78,204,115,.3); }
    .hrd-fresh.stale   { color: var(--vscode-warningForeground); background: rgba(255,200,0,.08); border: 1px solid rgba(255,200,0,.3); }
    .hrd-fresh.noscan  { color: var(--vscode-descriptionForeground); background: transparent; border: 1px solid var(--vscode-panel-border); opacity: .6; }
    .hrd-file-acts { display: flex; gap: 4px; flex-wrap: wrap; margin-top: 8px; }
    .hrd-stale-banner {
      background: rgba(255,200,0,.07); border: 1px solid rgba(255,200,0,.3);
      border-radius: 3px; padding: 5px 8px; font-size: 10.5px;
      color: var(--vscode-warningForeground); margin: 4px 0 6px;
    }
    .hrd-err-banner {
      background: rgba(255,60,60,.07); border: 1px solid rgba(255,60,60,.25);
      border-radius: 3px; padding: 5px 8px; font-size: 10.5px;
      color: var(--vscode-errorForeground); margin: 4px 0 6px;
    }

    /* Session card */
    .hrd-sess-card {
      background: var(--vscode-editorWidget-background, var(--vscode-sideBar-background));
      border: 1px solid var(--vscode-focusBorder); border-radius: 4px;
      padding: 10px; margin-bottom: 8px;
    }
    .hrd-sess-card.s-await { border-color: var(--vscode-warningForeground); }
    .hrd-sess-card.s-done  { border-color: var(--vscode-testing-iconPassed, #4c4); opacity: .9; }
    .hrd-sess-card.s-error { border-color: var(--vscode-errorForeground); }
    .hrd-sess-hdr { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; }
    .hrd-sess-title { font-size: 11.5px; font-weight: 600; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .hrd-status-pill {
      font-size: 9px; font-weight: 700; text-transform: uppercase; letter-spacing: .06em;
      padding: 1px 5px; border-radius: 3px; flex-shrink: 0;
    }
    .hrd-status-pill.p-run  { background: rgba(30,120,255,.15); color: var(--vscode-progressBar-background, #05f); }
    .hrd-status-pill.p-wait { background: rgba(255,200,0,.14); color: var(--vscode-warningForeground); }
    .hrd-status-pill.p-done { background: rgba(78,204,115,.14); color: var(--vscode-testing-iconPassed, #4c4); }
    .hrd-status-pill.p-err  { background: rgba(255,60,60,.14); color: var(--vscode-errorForeground); }
    .hrd-step-lbl { font-size: 9.5px; opacity: .45; text-transform: uppercase; letter-spacing: .04em; margin-bottom: 1px; }
    .hrd-step-txt { font-size: 10.5px; opacity: .8; margin-bottom: 5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .hrd-prog-row { display: flex; align-items: center; gap: 6px; margin: 2px 0 6px; }
    .hrd-prog-track { flex: 1; height: 3px; background: var(--vscode-panel-border); border-radius: 2px; overflow: hidden; }
    .hrd-prog-fill { height: 100%; border-radius: 2px; background: var(--vscode-progressBar-background, #05f); transition: width .3s ease; }
    .hrd-prog-fill.pw { background: var(--vscode-warningForeground); }
    .hrd-prog-pct { font-size: 9.5px; opacity: .55; flex-shrink: 0; min-width: 28px; text-align: right; }
    .hrd-delta { font-size: 11px; opacity: .75; margin: 2px 0 6px; }
    .hrd-delta .dplus { color: var(--vscode-testing-iconPassed, #4c4); font-weight: 600; }
    .hrd-delta .dminus { color: var(--vscode-errorForeground); font-weight: 600; }
    .hrd-sess-acts { display: flex; gap: 4px; flex-wrap: wrap; }

    /* Candidates */
    .hrd-cand-filters { display: flex; gap: 4px; margin: 4px 0 6px; flex-wrap: wrap; }
    .hrd-cand-list { display: flex; flex-direction: column; gap: 4px; }
    .hrd-cand-item {
      background: var(--vscode-editorWidget-background, var(--vscode-sideBar-background));
      border: 1px solid var(--vscode-panel-border); border-radius: 3px; padding: 7px 8px;
    }
    .hrd-cand-item:hover { border-color: var(--vscode-focusBorder); }
    .hrd-cand-hdr { display: flex; align-items: center; gap: 5px; margin-bottom: 2px; }
    .hrd-cand-name { flex: 1; font-size: 11.5px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .hrd-cand-score { font-size: 10px; font-weight: 700; flex-shrink: 0; }
    .hrd-cand-score.rhi { color: var(--vscode-errorForeground); }
    .hrd-cand-score.rmd { color: var(--vscode-warningForeground); }
    .hrd-cand-score.rlo { color: var(--vscode-testing-iconPassed, #4c4); }
    .hrd-cand-meta { font-size: 10px; opacity: .5; margin-bottom: 5px; }
    .hrd-cand-acts { display: flex; gap: 4px; }
    .btn-xs {
      display: inline-flex; align-items: center; gap: 3px;
      padding: 2px 7px; border-radius: 2px; font-size: 10.5px; cursor: pointer; font-family: inherit;
    }
    .btn-xs.xp { border: none; background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
    .btn-xs.xp:hover { background: var(--vscode-button-hoverBackground); }
    .btn-xs.xs { border: 1px solid var(--vscode-panel-border); background: transparent; color: var(--vscode-foreground); }
    .btn-xs.xs:hover { background: var(--vscode-list-hoverBackground); }

    /* Offline */
    .hrd-offline {
      background: rgba(255,60,60,.06); border: 1px solid rgba(255,60,60,.2);
      border-radius: 3px; padding: 8px 10px; font-size: 11px; opacity: .85; margin-top: 4px;
    }

    /* ── Tests tab ── */
    .st-dot { width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0; }
    .st-pass { background: var(--vscode-testing-iconPassed, #4c4); }
    .st-fail { background: var(--vscode-errorForeground); }
    .st-gap  { background: var(--vscode-editorWarning-foreground, #fca); }
    .st-gen  { background: var(--vscode-progressBar-background, #05f); animation: pulse 1s infinite; }
    .st-idle { background: var(--vscode-panel-border); }
    @keyframes pulse { 0%,100%{opacity:1}50%{opacity:.3} }

    /* Toolbar */
    .tests-toolbar {
      display: flex; align-items: center; justify-content: space-between;
      padding: 0 2px 7px; margin-bottom: 3px;
      border-bottom: 1px solid var(--vscode-panel-border);
    }
    .tests-summary-text { font-size: 10px; opacity: .45; }
    .tests-clear-btn {
      background: none; border: none; cursor: pointer; font-size: 10px;
      opacity: .35; padding: 2px 5px; border-radius: 2px;
      color: var(--vscode-foreground);
    }
    .tests-clear-btn:hover { opacity: .9; background: var(--vscode-list-hoverBackground); }

    /* File accordion item */
    .tfi { border-radius: 3px; margin-bottom: 1px; }
    .tfi-hdr {
      display: flex; align-items: center; gap: 5px;
      padding: 5px 6px; border-radius: 3px; cursor: pointer;
      position: relative; user-select: none;
    }
    .tfi-hdr:hover { background: var(--vscode-list-hoverBackground); }
    .tfi-hdr:hover .tfi-actions { opacity: 1; pointer-events: all; }
    .tfi-chevron {
      font-size: 10px; opacity: .4; flex-shrink: 0; width: 10px;
      display: inline-block; transition: transform 120ms ease;
      line-height: 1; text-align: center;
    }
    .tfi[data-expanded="true"] .tfi-chevron { transform: rotate(90deg); opacity: .7; }
    .tfi-name {
      flex: 1; font-size: 12px; overflow: hidden; text-overflow: ellipsis;
      white-space: nowrap; font-weight: 500;
    }
    .tfi-count {
      font-size: 10px; padding: 1px 6px; border-radius: 10px; flex-shrink: 0;
      background: rgba(128,128,128,.12);
    }
    .tfi-count.cnt-pass { color: var(--vscode-testing-iconPassed,#4c4); background: rgba(68,204,68,.13); }
    .tfi-count.cnt-fail { color: var(--vscode-errorForeground); background: rgba(255,60,60,.13); }
    .tfi-count.cnt-gap  { color: var(--vscode-editorWarning-foreground,#fca); background: rgba(255,180,60,.12); }
    .fw-badge {
      font-size: 9px; padding: 1px 4px; border-radius: 3px; flex-shrink: 0;
      background: rgba(128,128,128,.1); opacity: .6;
    }

    /* Hover-reveal action buttons */
    .tfi-actions {
      display: flex; gap: 1px; align-items: center;
      opacity: 0; pointer-events: none; flex-shrink: 0;
      transition: opacity 100ms;
    }
    .tfi-act {
      background: none; border: none; cursor: pointer;
      padding: 2px 5px; border-radius: 2px; font-size: 11px;
      color: var(--vscode-foreground); opacity: .6;
    }
    .tfi-act:hover { opacity: 1; background: var(--vscode-button-secondaryBackground, rgba(128,128,128,.18)); }

    /* Expanded body */
    .tfi-body {
      padding: 2px 4px 5px 22px;
      border-left: 1px solid var(--vscode-panel-border);
      margin: 0 0 2px 9px;
    }

    /* Individual test case row */
    .tc-row {
      display: flex; align-items: baseline; gap: 5px;
      padding: 2px 4px; border-radius: 2px; cursor: pointer;
      font-size: 11px;
    }
    .tc-row:hover { background: var(--vscode-list-hoverBackground); }
    .tc-ico { flex-shrink: 0; font-size: 10.5px; line-height: 1.6; }
    .tc-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; opacity: .88; font-family: var(--vscode-editor-font-family, monospace); }
    .tc-err {
      font-size: 9.5px; opacity: .45; padding: 0 0 2px 19px;
      font-family: var(--vscode-editor-font-family, monospace);
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }

    /* Error summary block */
    .tfi-err-block {
      margin: 5px 0 2px;
      padding: 5px 8px;
      background: rgba(255,60,60,.06);
      border: 1px solid rgba(255,60,60,.2);
      border-radius: 3px;
      font-size: 10px;
      font-family: var(--vscode-editor-font-family, monospace);
      white-space: pre-wrap; opacity: .8;
      max-height: 70px; overflow: hidden;
    }

    /* Gap block */
    .tfi-gap-block {
      margin: 5px 0 2px;
      padding: 5px 8px;
      background: rgba(255,180,60,.06);
      border: 1px solid rgba(255,180,60,.2);
      border-radius: 3px;
      font-size: 10.5px; opacity: .8;
      display: flex; align-items: flex-start; gap: 5px; line-height: 1.4;
    }

    /* Per-file actions inside accordion */
    .tfi-file-acts { display: flex; gap: 4px; flex-wrap: wrap; padding: 5px 0 1px; }
    .tfi-file-acts .btn-s { font-size: 10px; padding: 3px 8px; }
    .tfi-file-acts .btn-p { font-size: 10px; padding: 3px 8px; }

    /* Per-test error line carries the full error as a tooltip */
    .tc-err[title] { cursor: help; }

    /* Collapsible raw execution output (declutters the panel) */
    .tfi-err-details { margin: 5px 0 2px; }
    .tfi-err-details > summary {
      cursor: pointer; font-size: 10px; opacity: .6;
      list-style: none; user-select: none; padding: 2px 0;
    }
    .tfi-err-details > summary::-webkit-details-marker { display: none; }
    .tfi-err-details > summary::before { content: '▸ '; }
    .tfi-err-details[open] > summary::before { content: '▾ '; }
    .tfi-err-details > summary:hover { opacity: .9; }
    .tfi-err-details .tfi-err-block { max-height: 140px; overflow: auto; }

    /* Guidance hint shown when a file's tests fail */
    .tfi-hint {
      font-size: 10px; opacity: .7; padding: 4px 0 2px;
      display: flex; align-items: center; gap: 5px; line-height: 1.4;
    }

    /* ── Git tab ── */
    .git-hdr-card {
      background: var(--vscode-editorWidget-background, var(--vscode-sideBar-background));
      border: 1px solid var(--vscode-panel-border); border-radius: 3px; padding: 8px 10px; margin-bottom: 6px;
    }
    .git-branch { font-size: 12.5px; font-weight: 600; margin-bottom: 1px; }
    .git-meta { font-size: 10px; opacity: .55; margin-bottom: 1px; }
    .git-scan-time { font-size: 9px; opacity: .35; }

    .git-stale-banner {
      background: var(--vscode-inputValidation-warningBackground, rgba(200,150,0,.12));
      border: 1px solid var(--vscode-inputValidation-warningBorder, var(--vscode-warningForeground));
      border-radius: 3px; padding: 5px 9px; margin-bottom: 6px;
      font-size: 10.5px; color: var(--vscode-warningForeground);
      cursor: pointer; display: flex; align-items: center; gap: 5px;
    }
    .git-stale-banner:hover { opacity: .8; }

    .hook-block-banner {
      background: var(--vscode-inputValidation-errorBackground, rgba(200,30,30,.12));
      border: 1px solid var(--vscode-inputValidation-errorBorder, var(--vscode-errorForeground));
      border-radius: 3px; padding: 7px 10px; margin-bottom: 6px;
      display: flex; flex-direction: column; gap: 3px;
    }
    .hb-title { font-size: 11px; font-weight: 600; color: var(--vscode-errorForeground); display: flex; align-items: center; gap: 5px; }
    .hb-reason { font-size: 10px; opacity: .75; }
    .hb-hint { font-size: 9.5px; opacity: .5; }

    .git-empty-state {
      display: flex; flex-direction: column; align-items: center;
      padding: 28px 16px; text-align: center; gap: 5px;
    }
    .git-empty-ico { font-size: 22px; opacity: .25; }
    .git-empty-ttl { font-size: 12px; font-weight: 600; opacity: .55; }
    .git-empty-sub { font-size: 10.5px; opacity: .4; max-width: 200px; line-height: 1.4; }

    .ready-card {
      border-radius: 3px; padding: 9px 10px; margin-bottom: 8px;
      display: flex; align-items: center; gap: 10px;
      background: var(--vscode-editorWidget-background, var(--vscode-sideBar-background));
      border: 1px solid var(--vscode-panel-border);
    }
    .ready-card.READY   { background: rgba(78,204,115,.08); border-color: rgba(78,204,115,.35); }
    .ready-card.WARN    { background: rgba(255,200,0,.08);  border-color: rgba(255,200,0,.35); }
    .ready-card.BLOCKED { background: rgba(255,60,60,.08);  border-color: rgba(255,60,60,.35); }
    .ready-card.UNKNOWN { opacity: .8; }
    .ready-score { font-size: 26px; font-weight: 700; flex-shrink: 0; min-width: 38px; text-align: center; line-height: 1; }
    .ready-card.READY   .ready-score { color: var(--vscode-testing-iconPassed, #4c4); }
    .ready-card.WARN    .ready-score { color: var(--vscode-warningForeground); }
    .ready-card.BLOCKED .ready-score { color: var(--vscode-errorForeground); }
    .ready-info { flex: 1; min-width: 0; }
    .ready-verdict { font-size: 11.5px; font-weight: 700; text-transform: uppercase; letter-spacing: .04em; }
    .ready-card.READY   .ready-verdict { color: var(--vscode-testing-iconPassed, #4c4); }
    .ready-card.WARN    .ready-verdict { color: var(--vscode-warningForeground); }
    .ready-card.BLOCKED .ready-verdict { color: var(--vscode-errorForeground); }
    .ready-counts { font-size: 9.5px; opacity: .55; margin: 1px 0 2px; }
    .ready-action { font-size: 10.5px; opacity: .65; line-height: 1.35; }

    .chk-row {
      display: flex; align-items: center; gap: 7px;
      padding: 3px 6px; border-radius: 2px; cursor: pointer;
    }
    .chk-row:hover { background: var(--vscode-list-hoverBackground); }
    .chk-ico { width: 14px; text-align: center; font-size: 12px; flex-shrink: 0; display: inline-block; }
    .chk-lbl { font-size: 11.5px; font-weight: 500; flex-shrink: 0; }
    .chk-desc { font-size: 9.5px; opacity: .5; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: right; }
    .c-ok   { color: var(--vscode-testing-iconPassed, #4c4); }
    .c-warn { color: var(--vscode-warningForeground); }
    .c-err  { color: var(--vscode-errorForeground); }
    .c-run  { color: var(--vscode-progressBar-background, #05f); animation: pulse 1s ease-in-out infinite; }
    .c-idle { opacity: .3; }

    .git-file-row {
      display: flex; align-items: center; gap: 7px;
      padding: 3px 6px; border-radius: 2px; cursor: pointer; font-size: 11.5px;
    }
    .git-file-row:hover { background: var(--vscode-list-hoverBackground); }
    .git-risk-dot {
      width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0;
      background: var(--vscode-panel-border);
    }
    .git-risk-dot.risk-h { background: var(--vscode-errorForeground); }
    .git-risk-dot.risk-m { background: var(--vscode-warningForeground); }
    .git-risk-dot.risk-l { background: var(--vscode-descriptionForeground); opacity: .55; }
    .git-risk-dot.risk-t { background: var(--vscode-testing-iconPassed, #4c4); }
    .git-risk-dot.risk-n { background: var(--vscode-panel-border); opacity: .5; }
    .git-file-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
    .git-file-meta { font-size: 9.5px; opacity: .45; white-space: nowrap; flex-shrink: 0; }
    .git-no-staged { font-size: 10.5px; opacity: .35; text-align: center; padding: 10px 0 4px; }

    /* ── Scrollbar ── */
    ::-webkit-scrollbar { width: 4px; height: 4px; }
    ::-webkit-scrollbar-track { background: transparent; }
    ::-webkit-scrollbar-thumb { background: var(--vscode-scrollbarSlider-background); border-radius: 2px; }
    ::-webkit-scrollbar-thumb:hover { background: var(--vscode-scrollbarSlider-hoverBackground); }
  </style>
</head>
<body>

<!-- ── Tab bar ──────────────────────────────────────────────────────────────── -->
<div class="tab-bar" role="tablist" aria-label="Code Auditor">
${tabBarHtml}
</div>

<!-- ── Modules container ───────────────────────────────────────────────────── -->
<div class="mod-container">

  <!-- OVERVIEW ─────────────────────────────────────────────────────────────── -->
  <div id="mod-overview" class="module${isActive("overview")}" role="tabpanel">
    <div class="mod-scroll">
      <div id="auth-profile-card" class="prof-card unauth">
        <div class="prof-row">
          <div class="prof-avatar guest">?</div>
          <div class="prof-info">
            <div class="prof-email">Not signed in</div>
            <div class="prof-meta"><span class="prof-status">Sign in to enable AI features</span></div>
          </div>
        </div>
        <div class="prof-actions">
          <button class="btn-p" id="prof-signin-btn">Sign in to Code Auditor AI</button>
        </div>
      </div>
      <div class="sec-lbl">Workspace Health</div>
      <div class="health-grid" id="health-cards">
        <div class="hc"><div class="hc-lbl">Critical Issues</div><div class="hc-val dim">—</div></div>
        <div class="hc"><div class="hc-lbl">Warnings</div><div class="hc-val dim">—</div></div>
        <div class="hc"><div class="hc-lbl">Tests</div><div class="hc-val dim">—</div></div>
        <div class="hc"><div class="hc-lbl">Git Readiness</div><div class="hc-val dim">—</div></div>
        <div class="hc full"><div class="hc-lbl">Active File</div><div class="hc-val dim">—</div></div>
      </div>

      <div class="sec-lbl">Next Best Action</div>
      <div class="nac">
        <div class="nac-lbl">Recommended</div>
        <div class="nac-txt" id="next-action-txt">Waiting for analysis…</div>
      </div>

      <div class="sec-lbl">Quick Actions</div>
      <div class="qa-list" id="qa-list">
        <button class="qa-btn" data-cmd="analyzeFile">${svgIcon("scan")} Scan current file</button>
        <button class="qa-btn" data-cmd="generateTests">${svgIcon("beaker")} Generate tests</button>
        <button class="qa-btn" data-cmd="scanAllGitChecks">${svgIcon("git")} Run Git checks</button>
        <button class="qa-btn" data-tab="chat">${svgIcon("chat")} Ask AI assistant</button>
        <button class="qa-btn" data-cmd="startWatch">${svgIcon("scan")} Start Watch mode</button>
      </div>

      <div class="sec-lbl" id="kb-sec-lbl" style="display:none">KB Suggestions</div>
      <div id="kb-suggestions"></div>

      <div class="sec-lbl" id="imp-sec-lbl" style="display:none">Dependency Impact</div>
      <div id="imp-entries"></div>
    </div>
  </div>

  <!-- HARDENING ────────────────────────────────────────────────────────────── -->
  <div id="mod-hardening" class="module${isActive("hardening")}" role="tabpanel">
    <div class="mod-hdr">
      <span class="mod-title">Hardening</span>
      <button class="btn-ic" data-cmd="analyzeFile" title="Scan current file">${svgIcon("scan")}</button>
      <button class="btn-ic" data-cmd="hardenFile"  title="Harden current file">${svgIcon("shield")}</button>
    </div>
    <div class="mod-scroll">
      <div id="hardening-content">
        <div class="empty">
          <div class="empty-ico">${svgIcon("shield")}</div>
          <div class="empty-ttl">No files to harden</div>
          <div class="empty-sub">Open a source file and run a scan first</div>
          <div class="empty-acts">
            <button class="btn-p" data-cmd="analyzeFile">Scan File</button>
            <button class="btn-s" data-cmd="startWatch">Watch Mode</button>
          </div>
        </div>
      </div>
    </div>
  </div>

  <!-- ISSUES ───────────────────────────────────────────────────────────────── -->
  <div id="mod-issues" class="module${isActive("issues")}" role="tabpanel">
    <div class="mod-hdr">
      <span class="mod-title">Issues</span>
      <button class="btn-ic" data-cmd="analyzeFile" title="Re-scan current file">${svgIcon("refresh")}</button>
    </div>
    <div class="mod-scroll">
      <!-- Stat bar -->
      <div class="iss-stat-bar" id="iss-hdr-stat">
        <span style="opacity:.45">Run a scan to detect findings</span>
      </div>
      <!-- Dependency impact banner (updated via updateOverview) -->
      <div id="dep-impact-banner"></div>
      <!-- Search -->
      <input class="iss-search" id="iss-search" type="search" placeholder="Search issues, rules, files…" autocomplete="off" spellcheck="false" />
      <!-- Severity filters -->
      <div class="iss-filters">
        <button class="iss-chip active" data-filter="all">All</button>
        <button class="iss-chip iss-chip-c" data-filter="critical">Critical</button>
        <button class="iss-chip" data-filter="high">High</button>
        <button class="iss-chip" data-filter="warning">Warning</button>
        <button class="iss-chip" data-filter="info">Info</button>
      </div>
      <!-- Issue list -->
      <div id="issues-list">
        <div class="empty">
          <div class="empty-ico">${svgIcon("warning")}</div>
          <div class="empty-ttl">No issues found</div>
          <div class="empty-sub">Run a scan or start Watch mode to detect findings.</div>
        </div>
      </div>
    </div>
  </div>

  <!-- TESTS ────────────────────────────────────────────────────────────────── -->
  <div id="mod-tests" class="module${isActive("tests")}" role="tabpanel">
    <div class="mod-hdr">
      <span class="mod-title">Tests</span>
      <button class="btn-ic" data-cmd="generateTests" title="Generate tests">${svgIcon("beaker")}</button>
      <button class="btn-ic" data-cmd="runTests"      title="Run tests">${svgIcon("play")}</button>
    </div>
    <div class="mod-scroll">
      <div id="tests-content">
        <div class="empty">
          <div class="empty-ico">${svgIcon("beaker")}</div>
          <div class="empty-ttl">No tests tracked</div>
          <div class="empty-sub">Generate tests for the active file</div>
          <div class="empty-acts">
            <button class="btn-p" data-cmd="generateTests">Generate Tests</button>
          </div>
        </div>
      </div>
    </div>
  </div>

  <!-- GIT ──────────────────────────────────────────────────────────────────── -->
  <div id="mod-git" class="module${isActive("git")}" role="tabpanel">
    <div class="mod-hdr">
      <span class="mod-title">Smart Git</span>
      <button class="btn-ic" data-cmd="scanAllGitChecks"     title="Scan all checks">${svgIcon("refresh")}</button>
      <button class="btn-ic" data-cmd="generateCommitMessage" title="Generate commit message">${svgIcon("git")}</button>
    </div>
    <div class="mod-scroll">
      <div id="git-content">
        <div class="load-state">Loading git status…</div>
      </div>
    </div>
  </div>

  <!-- CHAT ─────────────────────────────────────────────────────────────────── -->
  <div id="mod-chat" class="module chat-module${isActive("chat")}" role="tabpanel">
    <div class="chat-root">
      <!-- Sessions Drawer -->
      <div id="sessions-drawer" class="sessions-drawer">
        <div class="drawer-header">
          <span class="drawer-title">Conversations</span>
          <button id="btn-close-drawer" class="btn-icon" title="Close">×</button>
        </div>
        <div class="drawer-search-wrap">
          <input id="sessions-search" class="drawer-search" placeholder="Search conversations…" />
        </div>
        <div id="sessions-list" class="sessions-list">
          <div class="sessions-loading">Loading…</div>
        </div>
        <div class="drawer-footer">
          <button id="btn-drawer-new" class="btn-drawer-new">+ New conversation</button>
        </div>
      </div>
      <div id="drawer-backdrop" class="drawer-backdrop"></div>

      <!-- Header -->
      <header class="chat-header">
        <div class="chat-header-left">
          <div class="chat-icon">&#9889;</div>
          <div class="header-info">
            <h1>Code Auditor AI</h1>
            <div id="context-pill" class="context-pill"></div>
          </div>
        </div>
        <div class="header-right">
          <span id="conn-badge" class="conn-badge conn-checking" title="Checking connection…">&#9679;</span>
          <span id="status"></span>
          <button id="btn-suggest" class="btn-icon btn-suggest" title="Suggest actions" style="display:none">&#10022;</button>
          <button id="btn-sessions" class="btn-icon" title="Conversations">&#8862;</button>
          <button id="btn-new-chat" class="btn-icon" title="New conversation">&#8635;</button>
        </div>
      </header>

      <!-- Messages -->
      <main id="messages" class="messages">
        <div id="empty-state" class="empty-state">
          <div class="empty-header">
            <div class="empty-icon">&#9889;</div>
            <div class="empty-title">What do you want to do?</div>
            <div class="empty-sub" id="empty-file-hint">Open a file to get started</div>
          </div>
          <div class="empty-cards" id="empty-cards">
            <button class="empty-card" data-action="bugs"><span class="ec-label">Find bugs</span></button>
            <button class="empty-card" data-action="security"><span class="ec-label">Security review</span></button>
            <button class="empty-card" data-action="explain"><span class="ec-label">Explain code</span></button>
            <button class="empty-card" data-action="tests"><span class="ec-label">Generate tests</span></button>
            <button class="empty-card" data-action="diagnostics"><span class="ec-label">Explain diagnostics</span></button>
          </div>
        </div>
      </main>

      <div id="context-bar" class="context-bar"></div>
      <div id="quick-chips" class="quick-chips"></div>

      <!-- Composer -->
      <footer class="composer">
        <textarea id="input" placeholder="Ask about your code…" rows="1"></textarea>
        <button id="btn-stop" class="btn-stop" style="display:none" title="Stop">&#9632;</button>
        <button id="send" title="Send (Ctrl+Enter)">&#10148;</button>
      </footer>
    </div>
  </div>

</div><!-- .mod-container -->

<script nonce="${nonce}">
  // acquireVsCodeApi() can only be called once per webview.
  // Store it globally so chat.js (loaded after) gets the same instance.
  window.vscode = acquireVsCodeApi();
  window.acquireVsCodeApi = function() { return window.vscode; };
  // Signal the extension host that the webview is ready to receive data.
  window.vscode.postMessage({ type: 'webviewReady' });
</script>
<script nonce="${nonce}">
(function() {
  'use strict';
  const vscode = window.vscode;

  // ── Tab switching ────────────────────────────────────────────────────────────
  const tabEls = document.querySelectorAll('.tab');
  const modEls = document.querySelectorAll('.module');

  function switchTab(tabId) {
    tabEls.forEach(function(t) {
      const active = t.dataset.tab === tabId;
      t.classList.toggle('active', active);
      t.setAttribute('aria-selected', String(active));
      t.tabIndex = active ? 0 : -1;
    });
    modEls.forEach(function(m) {
      m.classList.toggle('active', m.id === 'mod-' + tabId);
    });
    vscode.postMessage({ type: 'switchTab', tab: tabId });
  }

  tabEls.forEach(function(tab) {
    tab.addEventListener('click', function() { switchTab(tab.dataset.tab); });
    tab.addEventListener('keydown', function(e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); switchTab(tab.dataset.tab); }
      if (e.key === 'ArrowRight') {
        const next = tab.nextElementSibling;
        if (next) { next.focus(); switchTab(next.dataset.tab); }
      }
      if (e.key === 'ArrowLeft') {
        const prev = tab.previousElementSibling;
        if (prev) { prev.focus(); switchTab(prev.dataset.tab); }
      }
    });
  });

  // ── Generic command + tab + hardening file buttons ───────────────────────────
  document.addEventListener('click', function(e) {
    const btn = e.target.closest('[data-cmd],[data-tab]:not(.tab),[data-open-file],[data-harden-file]');
    if (!btn) return;
    const tab        = btn.dataset.tab;
    const cmd        = btn.dataset.cmd;
    const openFile   = btn.dataset.openFile;
    const hardenFile = btn.dataset.hardenFile;
    if (tab)        { switchTab(tab); return; }
    if (cmd)        { vscode.postMessage({ type: 'cmd', command: cmd }); return; }
    if (openFile)   { vscode.postMessage({ type: 'openFile', filePath: openFile }); return; }
    if (hardenFile) { vscode.postMessage({ type: 'cmd', command: 'hardenFile', file: hardenFile }); return; }
  });

  // Auth profile buttons — delegation covers both static HTML and dynamically rendered buttons.
  document.addEventListener('click', function(e) {
    var t = e.target.closest('#prof-signin-btn, #prof-reconnect-btn, #prof-signout-btn');
    if (!t) return;
    if (t.id === 'prof-signin-btn' || t.id === 'prof-reconnect-btn') {
      vscode.postMessage({ type: 'authSignIn' }); return;
    }
    if (t.id === 'prof-signout-btn') { vscode.postMessage({ type: 'authSignOut' }); return; }
  });

  // Close avatar dropdown when clicking outside of it.
  document.addEventListener('click', function(e) {
    var menu = document.getElementById('prof-avatar-menu');
    if (!menu || menu.style.display === 'none') return;
    if (!e.target.closest('#prof-avatar-btn') && !e.target.closest('#prof-avatar-menu')) {
      menu.style.display = 'none';
    }
  });

  document.addEventListener('click', function(e) {
    var btn = e.target.closest('[data-kb-approve],[data-kb-reject],[data-kb-toggle]');
    if (!btn) return;
    var tog = btn.dataset.kbToggle;
    if (tog !== undefined) {
      var prev = document.getElementById(tog);
      if (prev) { prev.classList.toggle('kb-expanded'); btn.textContent = prev.classList.contains('kb-expanded') ? 'Hide preview' : 'Show rule preview'; }
      return;
    }
    var lang = btn.dataset.kbLang;
    var pat  = btn.dataset.kbPat;
    if (btn.dataset.kbApprove !== undefined) { window.vscode.postMessage({ type: 'kbApprove', language: lang, pattern: pat }); return; }
    if (btn.dataset.kbReject  !== undefined) { window.vscode.postMessage({ type: 'kbReject',  language: lang, pattern: pat }); return; }
  });

  // ── Impact: "Open all" / "Open" button ───────────────────────────────────────
  document.addEventListener('click', function(e) {
    var btn = e.target.closest('[data-imp-idx]');
    if (!btn) return;
    var idx = parseInt(btn.dataset.impIdx, 10);
    if (isNaN(idx) || !_impactData[idx]) return;
    window.vscode.postMessage({ type: 'openImpactedFiles', files: _impactData[idx].files });
  });

  // ── Tests tab: accordion toggle + per-file commands + navigation ──────────────
  document.addEventListener('click', function(e) {
    // 1. Per-file command buttons (data-test-cmd + data-test-file)
    var tcmd = e.target.closest('[data-test-cmd]');
    if (tcmd) {
      vscode.postMessage({ type: 'cmd', command: tcmd.dataset.testCmd, file: tcmd.dataset.testFile });
      return;
    }

    // 2. Navigate to test file at line (data-goto-file + data-goto-line)
    var gotoEl = e.target.closest('[data-goto-file]');
    if (gotoEl && gotoEl.dataset.gotoFile) {
      vscode.postMessage({
        type:     'goToIssue',
        filePath: gotoEl.dataset.gotoFile,
        line:     parseInt(gotoEl.dataset.gotoLine || '1', 10)
      });
      return;
    }

    // 3. Accordion toggle (data-test-toggle on tfi-hdr)
    var hdr = e.target.closest('[data-test-toggle]');
    if (hdr) {
      var tfi = hdr.closest('.tfi');
      if (tfi) {
        var path = tfi.dataset.testPath;
        if (_testExpanded.has(path)) { _testExpanded.delete(path); }
        else                          { _testExpanded.add(path); }
        renderTests(null);
      }
      return;
    }
  });

  // ── Impact: state for Overview cards + Issues banner ─────────────────────────
  var _impactData = [];

  // ── Issues: full state ────────────────────────────────────────────────────────
  var _issuesData     = null;
  var _fixMap         = {};      // issueId → { fixCode, currentCode, fixExplanation, filePath, line, title, safe }
  var _expandedId     = null;
  var _issFilterSev   = 'all';
  var _issSearchQ     = '';
  var _ignoredIds     = new Set();
  var _fpIds          = new Set();
  var _staleFiles     = new Set();
  // issueId → { status, patchId, error, message, history }
  var _issueStatuses  = {};

  function issStatus(id) {
    if (_fpIds.has(id))      return 'fp';
    if (_ignoredIds.has(id)) return 'ignored';
    return 'open';
  }

  function buildFixMap(data) {
    _fixMap = {};
    if (!data || !data.files) return;
    data.files.forEach(function(file) {
      (file.issues || []).forEach(function(issue) {
        if (issue.fixAvailable && issue.fixCode) {
          _fixMap[issue.id] = {
            fixCode:       issue.fixCode,
            currentCode:   issue.currentCode  || '',
            fixExplanation:issue.fixExplanation || '',
            filePath:      file.filePath,
            line:          issue.line || 0,
            title:         issue.title,
            severity:      issue.severity || 'warning',
            safe:          issue.safeFixAvailable !== false,
          };
        }
      });
    });
  }

  function relTime(ts) {
    if (!ts) return '';
    var d = Math.floor((Date.now() - ts) / 1000);
    if (d < 10)    return 'just now';
    if (d < 60)    return d + 's ago';
    if (d < 3600)  return Math.floor(d / 60) + ' min ago';
    if (d < 86400) return Math.floor(d / 3600) + 'h ago';
    return Math.floor(d / 86400) + 'd ago';
  }

  function sevClass(sev) {
    var s = (sev || '').toUpperCase();
    if (s === 'CRITICAL') return 'sC';
    if (s === 'HIGH')     return 'sH';
    if (s === 'WARNING')  return 'sW';
    return 'sI';
  }

  function rowSevClass(sev) {
    var s = (sev || '').toUpperCase();
    if (s === 'CRITICAL') return 'iss-C';
    if (s === 'HIGH')     return 'iss-H';
    if (s === 'WARNING')  return 'iss-W';
    return 'iss-I';
  }

  function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : ''; }

  function issMatchesFilter(issue) {
    var s = (issue.severity || '').toUpperCase();
    if (_issFilterSev === 'all')      return true;
    if (_issFilterSev === 'critical') return s === 'CRITICAL';
    if (_issFilterSev === 'high')     return s === 'HIGH';
    if (_issFilterSev === 'warning')  return s === 'WARNING';
    if (_issFilterSev === 'info')     return s === 'INFO';
    return true;
  }

  function issMatchesSearch(issue, fileName) {
    if (!_issSearchQ) return true;
    var q = _issSearchQ.toLowerCase();
    return (issue.title || '').toLowerCase().includes(q)   ||
           (issue.message || '').toLowerCase().includes(q)  ||
           (issue.ruleId || '').toLowerCase().includes(q)   ||
           (fileName || '').toLowerCase().includes(q);
  }

  function shouldShow(issue, fileName) {
    var st = issStatus(issue.id);
    if (st === 'fp') return false;
    // Ignored issues are hidden unless we're searching for them by name
    if (st === 'ignored' && !_issSearchQ) return false;
    return issMatchesFilter(issue) && issMatchesSearch(issue, fileName);
  }

  function renderIssues(d) {
    _issuesData = d;
    buildFixMap(d);
    // After re-scan: if an issue is still present while its status is pending_verification,
    // the fix didn't resolve it — reset to still_detected so the preview button reappears.
    if (d && d.files) {
      d.files.forEach(function(file) {
        (file.issues || []).forEach(function(issue) {
          var st = _issueStatuses[issue.id];
          if (st && st.status === 'pending_verification') {
            _issueStatuses[issue.id] = { status: 'still_detected', message: null };
          }
        });
      });
    }
    renderIssuesUI();
  }

  function renderIssuesUI() {
    var d = _issuesData;
    var container = document.getElementById('issues-list');
    var hdr = document.getElementById('iss-hdr-stat');
    if (!container) return;

    // Update badge
    setBadge('issues', d ? (d.criticalCount + d.highCount) : 0);

    // Header stat bar
    if (hdr && d) {
      var parts = [];
      if (d.criticalCount > 0) parts.push('<span style="color:var(--vscode-errorForeground);font-weight:700">' + d.criticalCount + ' critical</span>');
      if (d.highCount > 0)     parts.push('<span style="color:#c06010;font-weight:700">' + d.highCount + ' high</span>');
      if (d.warningCount > 0)  parts.push(d.warningCount + ' warning');
      if (d.infoCount > 0)     parts.push(d.infoCount + ' info');
      var scanStr = d.lastScanAt ? relTime(d.lastScanAt) : '';
      hdr.innerHTML = (parts.length ? parts.join(' · ') : '<span style="opacity:.45">No issues</span>') +
        (scanStr ? '<span class="iss-scan-time">Last scan: ' + esc(scanStr) + '</span>' : '');
    }

    // Scan in progress
    if (d && d.scanStatus === 'scanning') {
      container.innerHTML = '<div class="load-state">Scanning…</div>';
      return;
    }

    // Backend offline
    if (!d || d.backendOnline === false) {
      container.innerHTML =
        '<div class="empty">' +
        '<div class="empty-ico">' + SVG_OFFLINE + '</div>' +
        '<div class="empty-ttl">Backend offline</div>' +
        '<div class="empty-sub">The Code Auditor backend is not reachable.</div>' +
        '<div class="empty-acts">' +
        '<button class="btn-p" data-cmd="checkBackendStatus">Reconnect</button>' +
        '<button class="btn-s" data-cmd="openSettings">Settings</button>' +
        '</div></div>';
      return;
    }

    // No data yet
    if (!d.files || d.files.length === 0) {
      container.innerHTML =
        '<div class="empty">' +
        '<div class="empty-ico">' + SVG_WARNING_LARGE + '</div>' +
        '<div class="empty-ttl">No issues found</div>' +
        '<div class="empty-sub">Run a scan or start Watch mode to detect findings.</div>' +
        '</div>';
      return;
    }

    // Filter & search
    var filtered = d.files.map(function(file) {
      var issues = (file.issues || []).filter(function(i) { return shouldShow(i, file.fileName); });
      return { file: file, issues: issues };
    }).filter(function(x) { return x.issues.length > 0; });

    if (filtered.length === 0) {
      var noMatchMsg = _issSearchQ
        ? 'No issues match <em>"' + esc(_issSearchQ) + '"</em>'
        : 'No ' + _issFilterSev + ' issues';
      container.innerHTML = '<div style="padding:20px 8px;text-align:center;opacity:.45;font-size:11px;line-height:1.6">' + noMatchMsg + '</div>';
      return;
    }

    container.innerHTML = filtered.map(function(x) { return renderFileGroup(x.file, x.issues); }).join('');
  }

  var SVG_WARNING_LARGE = '<svg viewBox="0 0 16 16" fill="currentColor" width="36" height="36"><path d="M7.55 1.5a.5.5 0 0 1 .9 0l6.8 12A.5.5 0 0 1 14.8 14H1.2a.5.5 0 0 1-.45-.7L7.55 1.5zM7.5 5.5V10h1V5.5h-1zm0 5.5v1.5H9V11H7.5z"/></svg>';
  var SVG_OFFLINE = '<svg viewBox="0 0 16 16" fill="currentColor" width="36" height="36"><path d="M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1zm0 1.5a5.5 5.5 0 1 1 0 11A5.5 5.5 0 0 1 8 2.5zm-.5 3v4h1V5.5h-1zm0 5v1.5H9V10.5h-1z"/></svg>';

  function renderFileGroup(file, issues) {
    var isStale = _staleFiles.has(file.filePath);
    var sc = sevClass(file.maxSeverity);
    return '<div class="iss-file-grp">' +
      '<div class="iss-file-hdr">' +
      '<span class="iss-sev ' + sc + '">' + (file.maxSeverity || 'I').charAt(0) + '</span>' +
      '<span class="iss-file-name" title="' + esc(file.filePath) + '">' + esc(file.fileName) + '</span>' +
      '<span class="iss-file-cnt">' + issues.length + '</span>' +
      (isStale ? '<span class="iss-stale-tag">stale</span>' : '') +
      '</div>' +
      issues.map(function(issue) { return renderIssueRow(issue, file, isStale); }).join('') +
      '</div>';
  }

  function renderIssueRow(issue, file, isStale) {
    var status     = issStatus(issue.id);
    var isExpanded = _expandedId === issue.id;
    var hasFix     = !!_fixMap[issue.id];
    var lcStatus   = (_issueStatuses[issue.id] || {}).status || 'open';
    var sc         = sevClass(issue.severity);
    var rc         = rowSevClass(issue.severity);
    var cls        = ['iss-row', rc, isExpanded ? 'iss-expanded' : '', status === 'ignored' ? 'iss-ignored' : '', isStale ? 'iss-stale' : ''].filter(Boolean).join(' ');
    var confStr    = issue.confidence != null ? Math.round(issue.confidence * 100) + '%' : '';
    // Hide the Fix badge while fix is already applied/being verified
    var showFixBadge = hasFix && lcStatus !== 'applied_locally' && lcStatus !== 'pending_verification';

    var row = '<div class="' + cls + '" data-id="' + esc(issue.id) + '">' +
      '<span class="iss-sev ' + sc + '" style="margin-top:2px">' + (issue.severity || 'I').charAt(0) + '</span>' +
      '<div class="iss-body">' +
      '<div class="iss-title-row">' +
      '<span class="iss-title" title="' + esc(issue.title) + '">' + esc(issue.title) + '</span>' +
      (showFixBadge ? '<button class="iss-fix-ic" data-act="expand" data-id="' + esc(issue.id) + '">Fix</button>' : '') +
      '</div>' +
      '<div class="iss-loc">' +
      esc(file.fileName) + (issue.line ? ':' + issue.line : '') +
      (issue.ruleId ? ' · ' + esc(issue.ruleId.slice(0, 28)) : '') +
      (confStr ? ' · ' + confStr : '') +
      '</div>' +
      '</div>' +
      '</div>';

    if (isExpanded) {
      row += renderExpandedDetail(issue, file, isStale, hasFix, status);
    }
    return row;
  }

  function renderExpandedDetail(issue, file, isStale, hasFix, status) {
    var fixData     = _fixMap[issue.id];
    var lifecycle   = _issueStatuses[issue.id] || { status: 'open' };
    var lcStatus    = lifecycle.status || 'open';
    var out = '<div class="iss-detail">';

    // Full message (if different from title)
    if (issue.message && issue.message !== issue.title) {
      out += '<div class="iss-detail-msg">' + esc(issue.message) + '</div>';
    }

    // Meta: type · source · rule
    var metaParts = [];
    if (issue.type && issue.type !== 'unknown') metaParts.push(cap(issue.type));
    if (issue.source) metaParts.push(cap(issue.source));
    if (issue.ruleId && issue.ruleId !== 'code-auditor') metaParts.push('Rule: ' + esc(issue.ruleId));
    if (metaParts.length) out += '<div class="iss-detail-meta">' + metaParts.join(' · ') + '</div>';

    // Stale warning
    if (isStale) {
      out += '<div class="iss-stale-warn">⚠ File changed after last scan — results may be outdated. Re-scan for accuracy.</div>';
    }

    // Ignored note
    if (status === 'ignored') {
      out += '<div style="font-size:10px;opacity:.5;margin-bottom:5px">This issue is ignored.</div>';
    }

    // ── Lifecycle status banner ────────────────────────────────────────────────
    if (lcStatus === 'applying') {
      out += '<div style="font-size:10px;padding:5px 0;color:var(--vscode-charts-blue,#75beff)">' +
             '<span style="animation:spin 1s linear infinite;display:inline-block">⟳</span> Applying fix…</div>';
    } else if (lcStatus === 'applied_locally') {
      out += '<div style="font-size:10px;padding:5px 0;color:var(--vscode-charts-blue,#75beff)">✓ Fix applied — <b>save the file</b> (Ctrl+S) to verify.</div>';
      out += '<div style="font-size:9.5px;opacity:.55;padding-bottom:3px">Watch mode active → auto re-scan. Otherwise use ⟳ Re-scan file.</div>';
    } else if (lcStatus === 'pending_verification') {
      out += '<div style="font-size:10px;padding:5px 0;color:var(--vscode-charts-blue,#75beff)"><span style="animation:spin 1s linear infinite;display:inline-block">⟳</span> Re-scanning… or click Re-scan file if Watch is not active.</div>';
    } else if (lcStatus === 'still_detected') {
      out += '<div style="font-size:10px;padding:5px 0;color:var(--vscode-charts-yellow,#e5a000)">⚠ Fix applied but issue still detected after re-scan. Try a different fix.</div>';
    } else if (lcStatus === 'fixed') {
      out += '<div style="font-size:10px;padding:5px 0;color:var(--vscode-testing-iconPassed,#4c4)">✓ Issue verified as fixed.</div>';
    } else if (lcStatus === 'failed') {
      var failLabel = lifecycle.errorKind === 'apply'
        ? '✗ Apply failed: ' + esc(lifecycle.error || 'Could not locate the code to replace.')
        : '✗ Verify failed: ' + esc(lifecycle.error || 'Re-scan failed.');
      out += '<div style="font-size:10px;padding:5px 0;color:var(--vscode-errorForeground)">' + failLabel + '</div>';
    } else if (lifecycle.message) {
      out += '<div style="font-size:10px;padding:4px 0;opacity:.6">' + esc(lifecycle.message) + '</div>';
    }

    // ── History panel (if loaded) ─────────────────────────────────────────────
    if (lifecycle.history && lifecycle.history.length) {
      out += '<details style="margin-bottom:5px"><summary style="font-size:10px;opacity:.5;cursor:pointer">Issue activity (' + lifecycle.history.length + ')</summary>';
      out += '<div style="font-size:9.5px;opacity:.55;padding:4px 0;line-height:1.7">';
      lifecycle.history.forEach(function(ev) {
        var t = ev.created_at ? new Date(ev.created_at).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}) : '';
        out += '<div>' + esc(t) + ' · <b>' + esc(ev.action || '') + '</b>' +
               (ev.next_status ? ' → ' + esc(ev.next_status) : '') + '</div>';
      });
      out += '</div></details>';
    }

    // ── Actions — buttons change per lifecycle status ─────────────────────────
    out += '<div class="iss-acts">';

    if (lcStatus === 'applying') {
      // Actions fully disabled while patch is being written
      out += '<button class="iss-act" disabled>Applying fix…</button>';

    } else if (lcStatus === 'applied_locally') {
      out += '<button class="iss-act" data-act="goto" data-file="' + esc(file.filePath) + '" data-line="' + (issue.line || 0) + '">↗ Go to code</button>';
      out += '<button class="iss-act" data-act="undoFix" data-id="' + esc(issue.id) + '">↩ Undo fix</button>';

    } else if (lcStatus === 'pending_verification') {
      out += '<button class="iss-act" data-act="goto" data-file="' + esc(file.filePath) + '" data-line="' + (issue.line || 0) + '">↗ Go to code</button>';
      out += '<button class="iss-act fix-primary" data-act="rescanFile" data-file="' + esc(file.filePath) + '" data-id="' + esc(issue.id) + '">⟳ Re-scan file</button>';
      out += '<button class="iss-act" data-act="undoFix" data-id="' + esc(issue.id) + '">↩ Undo fix</button>';

    } else if (lcStatus === 'fixed') {
      // Verified fixed — offer history + undo
      out += '<button class="iss-act" data-act="goto" data-file="' + esc(file.filePath) + '" data-line="' + (issue.line || 0) + '">↗ Go to code</button>';
      out += '<button class="iss-act" data-act="history" data-id="' + esc(issue.id) + '">View history</button>';
      out += '<button class="iss-act" data-act="undo" data-id="' + esc(issue.id) + '">Undo</button>';

    } else if (lcStatus === 'failed') {
      // Apply or verify failed
      out += '<button class="iss-act" data-act="goto" data-file="' + esc(file.filePath) + '" data-line="' + (issue.line || 0) + '">↗ Go to code</button>';
      if (hasFix && fixData) {
        out += '<button class="iss-act fix-primary" data-act="preview" data-id="' + esc(issue.id) + '">⊞ Preview fix</button>';
      }
      if (lifecycle.patchId && lifecycle.errorKind !== 'apply') {
        // only offer undo when the file WAS modified (verify failed), not when apply itself threw
        out += '<button class="iss-act" data-act="undo" data-id="' + esc(issue.id) + '">Undo</button>';
      }
      out += '<button class="iss-act" data-act="history" data-id="' + esc(issue.id) + '">View history</button>';
      if (status !== 'ignored') {
        out += '<button class="iss-act" data-act="ignore" data-id="' + esc(issue.id) + '">Ignore</button>';
      }
      out += '<button class="iss-act danger" data-act="fp" data-id="' + esc(issue.id) + '">False Positive</button>';

    } else {
      // open / still_detected / stale / ignored — preview is the only fix entry-point
      out += '<button class="iss-act" data-act="goto" data-file="' + esc(file.filePath) + '" data-line="' + (issue.line || 0) + '">↗ Go to code</button>';
      if (hasFix && fixData && !isStale) {
        out += '<button class="iss-act fix-primary" data-act="preview" data-id="' + esc(issue.id) + '">⊞ Preview fix</button>';
      }
      if (status !== 'ignored') {
        out += '<button class="iss-act" data-act="ignore" data-id="' + esc(issue.id) + '">Ignore</button>';
      } else {
        out += '<button class="iss-act" data-act="unignore" data-id="' + esc(issue.id) + '">Restore</button>';
      }
      out += '<button class="iss-act danger" data-act="fp" data-id="' + esc(issue.id) + '">False Positive</button>';
    }

    out += '</div></div>';
    return out;
  }

  // ── Issues: interaction ──────────────────────────────────────────────────────

  // Row click → expand / collapse
  document.addEventListener('click', function(e) {
    var row = e.target.closest('.iss-row[data-id]');
    if (!row) return;
    if (e.target.closest('[data-act]')) return;
    var id = row.dataset.id;
    _expandedId = (_expandedId === id) ? null : id;
    renderIssuesUI();
  });

  // Action buttons inside expanded detail + quick fix icon
  document.addEventListener('click', function(e) {
    var btn = e.target.closest('[data-act]');
    if (!btn) return;
    e.stopPropagation();
    var act  = btn.dataset.act;
    var id   = btn.dataset.id;
    var file = btn.dataset.file;
    var line = parseInt(btn.dataset.line || '0', 10);

    if (act === 'expand') {
      // ⚡ icon: open expanded (don't toggle — always open)
      _expandedId = id;
      renderIssuesUI();
      return;
    }
    if (act === 'goto') {
      vscode.postMessage({ type: 'goToIssue', filePath: file, line: line });
      return;
    }
    if (act === 'preview') {
      var fx = _fixMap[id];
      if (fx) {
        vscode.postMessage({
          command:        'previewFix',
          issueId:        id,
          filePath:       fx.filePath,
          line:           fx.line,
          issueTitle:     fx.title,
          fixCode:        fx.fixCode,
          currentCode:    fx.currentCode,
          fixExplanation: fx.fixExplanation,
        });
      }
      return;
    }
    if (act === 'apply') {
      var fx2 = _fixMap[id];
      if (fx2) {
        // Optimistic: set local status immediately so UI responds instantly
        _issueStatuses[id] = { status: 'applying', patchId: null, error: null, message: null };
        renderIssuesUI();
        vscode.postMessage({
          type:           'applyIssueFix',
          issueId:        id,
          filePath:       fx2.filePath,
          line:           fx2.line,
          title:          fx2.title,
          severity:       fx2.severity,
          fixCode:        fx2.fixCode,
          currentCode:    fx2.currentCode,
          fixExplanation: fx2.fixExplanation,
        });
      }
      return;
    }
    if (act === 'undo') {
      vscode.postMessage({ type: 'undoIssuePatch', issueId: id });
      return;
    }
    if (act === 'undoFix') {
      var fxUndo = _fixMap[id];
      vscode.postMessage({ type: 'undoInlineFix', issueId: id, filePath: fxUndo ? fxUndo.filePath : '' });
      delete _issueStatuses[id];
      renderIssuesUI();
      return;
    }
    if (act === 'rescanFile') {
      // Manually trigger analyzeFile on the specific file (works without Watch mode)
      vscode.postMessage({ type: 'rescanFile', filePath: file, issueId: id });
      return;
    }
    if (act === 'rescan') {
      vscode.postMessage({ type: 'rescanIssueFile', issueId: id });
      return;
    }
    if (act === 'history') {
      vscode.postMessage({ type: 'loadIssueHistory', issueId: id });
      return;
    }
    if (act === 'ignore') {
      _ignoredIds.add(id);
      if (_expandedId === id) _expandedId = null;
      vscode.postMessage({ type: 'ignoreIssue', issueId: id });
      renderIssuesUI();
      return;
    }
    if (act === 'unignore') {
      _ignoredIds.delete(id);
      vscode.postMessage({ type: 'unignoreIssue', issueId: id });
      renderIssuesUI();
      return;
    }
    if (act === 'fp') {
      _fpIds.add(id);
      _expandedId = null;
      vscode.postMessage({ type: 'markFalsePositive', issueId: id });
      renderIssuesUI();
      return;
    }
  });

  // Search input
  (function() {
    var si = document.getElementById('iss-search');
    if (!si) return;
    si.addEventListener('input', function() {
      _issSearchQ = si.value.trim();
      renderIssuesUI();
    });
  })();

  // Severity filter chips
  document.addEventListener('click', function(e) {
    var chip = e.target.closest('.iss-chip[data-filter]');
    if (!chip) return;
    _issFilterSev = chip.dataset.filter;
    document.querySelectorAll('.iss-chip[data-filter]').forEach(function(c) {
      c.classList.toggle('active', c.dataset.filter === _issFilterSev);
    });
    renderIssuesUI();
  });

  // ── Badge ─────────────────────────────────────────────────────────────────────
  function setBadge(id, count) {
    const el = document.getElementById('badge-' + id);
    if (!el) return;
    el.textContent = count > 99 ? '99+' : String(count);
    el.classList.toggle('hidden', count === 0);
  }

  // ── Auth profile rendering ────────────────────────────────────────────────────
  function renderAuthProfile(d) {
    var card = document.getElementById('auth-profile-card');
    if (!card) return;

    if (!d || !d.isAuthenticated) {
      var signingIn = d && d.authState === 'signing-in';
      card.className = 'prof-card unauth';
      card.innerHTML =
        '<div class="prof-row">' +
          '<div class="prof-avatar guest">' + (signingIn ? '&#8987;' : '?') + '</div>' +
          '<div class="prof-info">' +
            '<div class="prof-email">' + (signingIn ? 'Signing in…' : 'Not signed in') + '</div>' +
            '<div class="prof-meta"><span class="prof-status">' +
              (signingIn ? 'Waiting for browser confirmation…' : 'Sign in to enable AI features') +
            '</span></div>' +
          '</div>' +
        '</div>' +
        (signingIn ? '' :
          '<div class="prof-actions">' +
            '<button class="btn-p" id="prof-signin-btn">Sign in to Code Auditor AI</button>' +
          '</div>'
        );
      var btn = document.getElementById('prof-signin-btn');
      if (btn) btn.addEventListener('click', function() { vscode.postMessage({ type: 'authSignIn' }); });
      return;
    }

    var initials = (d.email || 'U').charAt(0).toUpperCase();
    var role     = d.role || 'Developer';
    var expired  = d.authState === 'expired';
    var dotCls   = expired ? 'prof-dot-warn' : 'prof-dot-ok';
    var statusTxt = expired ? 'Session expired' : 'Connected';

    card.className = 'prof-card';
    card.innerHTML =
      '<div class="prof-row">' +
        '<div class="prof-avatar clickable" id="prof-avatar-btn" role="button" tabindex="0" title="Account options" aria-haspopup="true">' + initials + '</div>' +
        '<div class="prof-info">' +
          '<div class="prof-email" title="' + esc(d.email || '') + '">' + esc(d.email || '') + '</div>' +
          '<div class="prof-meta">' +
            '<span class="prof-role">' + esc(role) + '</span>' +
            '<span class="prof-sep">·</span>' +
            '<span class="prof-dot ' + dotCls + '">●</span>' +
            '<span class="prof-status">' + statusTxt + '</span>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div id="prof-avatar-menu" class="prof-menu" style="display:none" role="menu">' +
        (expired
          ? '<button class="prof-menu-btn" id="prof-reconnect-btn">Reconnect</button>'
          : '<button class="prof-menu-btn danger" id="prof-signout-btn">Sign out</button>'
        ) +
      '</div>';

    var avatarBtn = document.getElementById('prof-avatar-btn');
    var menu = document.getElementById('prof-avatar-menu');
    if (avatarBtn && menu) {
      avatarBtn.addEventListener('click', function(e) {
        e.stopPropagation();
        menu.style.display = menu.style.display === 'none' ? 'block' : 'none';
      });
      avatarBtn.addEventListener('keydown', function(e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); menu.style.display = menu.style.display === 'none' ? 'block' : 'none'; }
        if (e.key === 'Escape') { menu.style.display = 'none'; }
      });
    }
    var outBtn = document.getElementById('prof-signout-btn');
    if (outBtn) outBtn.addEventListener('click', function() { vscode.postMessage({ type: 'authSignOut' }); });
    var reconBtn = document.getElementById('prof-reconnect-btn');
    if (reconBtn) reconBtn.addEventListener('click', function() { vscode.postMessage({ type: 'authSignIn' }); });
  }

  // ── Dependency impact rendering (Overview cards + Issues banner) ─────────────
  function renderImpact(entries) {
    _impactData = entries || [];
    var lbl       = document.getElementById('imp-sec-lbl');
    var container = document.getElementById('imp-entries');
    var banner    = document.getElementById('dep-impact-banner');
    if (!_impactData.length) {
      if (lbl)       lbl.style.display = 'none';
      if (container) container.innerHTML = '';
      if (banner)    banner.innerHTML = '';
      return;
    }
    if (lbl) lbl.style.display = '';
    var hCards = '', hBanner = '';
    for (var i = 0; i < _impactData.length; i++) {
      var e       = _impactData[i];
      var risk    = (e.risk || 'low').toLowerCase();
      var rCls    = risk === 'high' ? 'risk-high' : risk === 'medium' ? 'risk-medium' : 'risk-low';
      var files   = e.files || [];
      var shown   = files.slice(0, 3);
      var extra   = files.length - shown.length;
      var cntTxt  = files.length + ' file' + (files.length !== 1 ? 's' : '');
      // Overview card
      hCards += '<div class="imp-card ' + rCls + '">';
      hCards += '<div class="imp-hdr"><span class="imp-src">' + esc(e.srcFile) + ' impacts ' + cntTxt + '</span>';
      hCards += '<span class="imp-risk ' + rCls + '">' + esc(risk) + '</span></div>';
      hCards += '<ul class="imp-files">';
      for (var j = 0; j < shown.length; j++) {
        var fn = (shown[j] || '').replace(/\\\\/g, '/').split('/').pop() || shown[j];
        hCards += '<li class="imp-file" title="' + esc(shown[j]) + '">' + esc(fn) + '</li>';
      }
      hCards += '</ul>';
      if (extra > 0) hCards += '<div class="imp-more">+' + extra + ' more…</div>';
      hCards += '<div class="imp-acts"><button class="btn-s" data-imp-idx="' + i + '">Open all</button></div></div>';
      // Issues tab banner
      var fnames = files.map(function(f){ return (f||'').replace(/\\\\/g,'/').split('/').pop()||f; }).join('  ·  ');
      hBanner += '<div class="imp-banner ' + rCls + '">';
      hBanner += '<div class="imp-banner-hdr"><span class="imp-banner-ttl">Impacts ' + cntTxt + ' (' + esc(risk) + ' risk)</span>';
      hBanner += '<button class="btn-s" style="font-size:10px;padding:2px 6px" data-imp-idx="' + i + '">Open</button></div>';
      hBanner += '<div class="imp-banner-files" title="' + esc(files.join(', ')) + '">' + esc(fnames) + '</div></div>';
    }
    if (container) container.innerHTML = hCards;
    if (banner)    banner.innerHTML    = hBanner;
  }

  // ── Overview rendering ────────────────────────────────────────────────────────
  function renderOverview(d) {
    if (!d) return;
    const cards = document.getElementById('health-cards');
    if (!cards) return;

    const gitColor = d.gitReadiness === 'ready' ? 'ok' : d.gitReadiness === 'blocked' ? 'err' : d.gitReadiness === 'warning' ? 'warn' : 'dim';
    const gitTxt   = d.gitReadiness === 'ready' ? 'Ready' : d.gitReadiness === 'blocked' ? 'Blocked' : d.gitReadiness === 'warning' ? 'Warning' : '—';
    const testsTxt = d.testsStatus  === 'ok'    ? 'OK'    : d.testsStatus  === 'failing' ? 'Failing' : d.testsStatus  === 'missing' ? 'Missing' : '—';
    const testsClr = d.testsStatus  === 'ok'    ? 'ok'    : d.testsStatus  === 'failing' ? 'err'     : d.testsStatus  === 'missing'  ? 'warn' : 'dim';
    const fileName = d.activeFile ? d.activeFile.replace(/\\\\/g, '/').split('/').pop() : '—';

    cards.innerHTML =
      hCard(d.criticalCount > 0 ? 'c-err' : '', 'Critical Issues', String(d.criticalCount || 0), d.criticalCount > 0 ? 'err' : 'ok') +
      hCard(d.warningCount  > 0 ? 'c-warn': '', 'Warnings',        String(d.warningCount  || 0), d.warningCount  > 0 ? 'warn': 'ok') +
      hCard(d.testsStatus !== 'ok' && d.testsStatus !== 'unknown' ? (d.testsStatus === 'failing' ? 'c-err' : 'c-warn') : '', 'Tests', testsTxt, testsClr) +
      hCard('', 'Git Readiness', gitTxt, gitColor) +
      hCard('full', 'Active File', esc(fileName), 'dim');

    const nat = document.getElementById('next-action-txt');
    if (nat) {
      let action = '';
      if (d.criticalCount > 0)              action = 'Fix ' + d.criticalCount + ' critical issue' + (d.criticalCount > 1 ? 's' : '') + ' before committing.';
      else if (d.gitReadiness === 'blocked') action = 'Resolve Git blockers before committing.';
      else if (d.testsStatus === 'failing')  action = 'Fix failing tests in ' + fileName + '.';
      else if (d.testsStatus === 'missing')  action = 'Generate tests for ' + fileName + ' — no coverage yet.';
      else if (d.warningCount > 0)           action = 'Review ' + d.warningCount + ' warning' + (d.warningCount > 1 ? 's' : '') + '.';
      else if (!d.activeFile)                action = 'Open a source file to start analysis.';
      else                                   action = 'No critical issues — ready to commit!';
      nat.textContent = action;
    }
    renderKbSuggestions(d.kbPending || []);
    renderImpact(d.impactedFiles || []);
  }

  function renderKbSuggestions(rules) {
    var lbl = document.getElementById('kb-sec-lbl');
    var container = document.getElementById('kb-suggestions');
    if (!lbl || !container) return;
    if (!rules || rules.length === 0) { lbl.style.display = 'none'; container.innerHTML = ''; return; }
    lbl.style.display = '';
    var h = '';
    for (var i = 0; i < rules.length; i++) {
      var r = rules[i];
      var sev = (r.severity || 'MEDIUM').toUpperCase();
      var sevCls = sev === 'CRITICAL' ? 'sev-crit' : sev === 'HIGH' ? 'sev-high' : sev === 'LOW' ? 'sev-low' : 'sev-med';
      var prevId = 'kb-prev-' + esc(r.language) + '-' + esc(r.pattern);
      h += '<div class="kb-card">';
      h += '<div class="kb-card-hdr">';
      h += '<span class="kb-lang">' + esc(r.language) + '</span>';
      h += '<span class="kb-pat">' + esc((r.pattern || '').replace(/_/g, ' ')) + '</span>';
      h += '<span class="kb-sev ' + sevCls + '">' + sev + '</span>';
      h += '</div>';
      if (r.preview) {
        h += '<div class="kb-preview" id="' + prevId + '">' + esc(r.preview) + '</div>';
        h += '<button class="kb-toggle" data-kb-toggle="' + prevId + '">Show rule preview</button>';
      }
      h += '<div class="kb-acts">';
      h += '<button class="btn-s" data-kb-reject="" data-kb-lang="' + esc(r.language) + '" data-kb-pat="' + esc(r.pattern) + '">Reject</button>';
      h += '<button class="btn-p" data-kb-approve="" data-kb-lang="' + esc(r.language) + '" data-kb-pat="' + esc(r.pattern) + '">Accept</button>';
      h += '</div></div>';
    }
    container.innerHTML = h;
  }

  function hCard(cls, lbl, val, valCls) {
    return '<div class="hc ' + cls + '"><div class="hc-lbl">' + lbl + '</div><div class="hc-val ' + valCls + '" title="' + val + '">' + val + '</div></div>';
  }

  // ── Hardening rendering ───────────────────────────────────────────────────────

  function hrdRiskCls(score) {
    return score >= 70 ? 'rhi' : score >= 40 ? 'rmd' : score > 0 ? 'rlo' : 'rno';
  }
  function hrdRiskLabel(score) {
    return score >= 70 ? 'High risk' : score >= 40 ? 'Medium risk' : score > 0 ? 'Low risk' : 'Unscanned';
  }

  function hrdSessionCard(s) {
    var isRun  = s.status === 'running';
    var isWait = s.status === 'awaiting';
    var isDone = s.status === 'done';
    var isErr  = s.status === 'error';
    var cardCls = 'hrd-sess-card' + (isWait ? ' s-await' : isDone ? ' s-done' : isErr ? ' s-error' : '');
    var pillCls = isRun ? 'p-run' : isWait ? 'p-wait' : isDone ? 'p-done' : 'p-err';
    var pillTxt = isRun ? 'Running' : isWait ? 'Review' : isDone ? 'Done' : 'Error';
    var maxIt   = s.maxIterations || 6;
    var pct     = maxIt > 0 ? Math.round(((s.iteration || 0) / maxIt) * 100) : 0;
    var delta   = (s.scoreAfter || 0) - (s.scoreBefore || 0);

    var h = '<div class="' + cardCls + '">';
    // Header row
    h += '<div class="hrd-sess-hdr">';
    h += '<div class="hrd-sess-title" title="' + esc(s.filePath) + '">' + esc(s.fileName) + '</div>';
    h += '<span class="hrd-status-pill ' + pillCls + '">' + pillTxt + '</span>';
    h += '</div>';

    // Stale / error banners
    if (s.isStale) {
      h += '<div class="hrd-stale-banner">Results stale — file changed. Re-scan before applying fixes.</div>';
    }
    if (isErr && s.errorMsg) {
      h += '<div class="hrd-err-banner">' + esc(s.errorMsg.slice(0, 120)) + '</div>';
    }

    // Current step
    if ((isRun || isWait) && s.currentIssue) {
      h += '<div class="hrd-step-lbl">' + (isWait ? 'Review fix for:' : 'Fixing:') + '</div>';
      h += '<div class="hrd-step-txt" title="' + esc(s.currentIssue) + '">' + esc(s.currentIssue.slice(0, 85)) + '</div>';
    }

    // Progress bar
    if (isRun || isWait) {
      h += '<div class="hrd-prog-row">';
      h += '<div class="hrd-prog-track"><div class="hrd-prog-fill' + (isWait ? ' pw' : '') + '" style="width:' + pct + '%"></div></div>';
      h += '<span class="hrd-prog-pct">Step ' + (s.iteration || 0) + '/' + maxIt + '</span>';
      h += '</div>';
    }

    // Score delta
    if (s.scoreBefore > 0 || s.scoreAfter > 0) {
      h += '<div class="hrd-delta">';
      if (s.scoreBefore > 0 && s.scoreAfter !== s.scoreBefore) {
        h += 'Score ' + s.scoreBefore + ' → ' + s.scoreAfter;
        if (delta > 0)      h += ' <span class="dplus">+' + delta + '</span>';
        else if (delta < 0) h += ' <span class="dminus">' + delta + '</span>';
      } else if (s.scoreAfter > 0) {
        h += 'Score ' + s.scoreAfter;
      }
      if (s.patchCount > 0) {
        h += ' · <strong>' + s.patchCount + '</strong> patch' + (s.patchCount !== 1 ? 'es' : '') + ' applied';
      }
      h += '</div>';
    }

    // Action buttons
    h += '<div class="hrd-sess-acts">';
    if (isRun) {
      h += '<button class="btn-xs xs" data-cmd="stopHardening">Cancel</button>';
      h += '<button class="btn-xs xs" data-open-file="' + esc(s.filePath) + '">Open file</button>';
    } else if (isWait) {
      h += '<button class="btn-xs xp" data-cmd="hardenKeep">Keep fix</button>';
      h += '<button class="btn-xs xs" data-cmd="hardenShowDiff">Show diff</button>';
      h += '<button class="btn-xs xs" data-cmd="hardenReject">Reject</button>';
      h += '<button class="btn-xs xs" data-cmd="hardenSkip">Skip</button>';
    } else {
      h += '<button class="btn-xs xp" data-harden-file="' + esc(s.filePath) + '">Re-scan</button>';
      h += '<button class="btn-xs xs" data-open-file="' + esc(s.filePath) + '">Open file</button>';
    }
    h += '</div></div>';
    return h;
  }

  function hrdCurrentFileCard(filePath, lang, session, candidate) {
    // Don't render a card if the file is actively being processed (session card shows it)
    if (session && (session.status === 'running' || session.status === 'awaiting')) return '';

    var _fp = String(filePath || '');
    var _p1 = _fp.lastIndexOf('/');
    var _p2 = _fp.lastIndexOf('\\\\');
    var _cut = _p1 > _p2 ? _p1 : _p2;
    var fileName = (_cut >= 0 ? _fp.substring(_cut + 1) : _fp) || filePath;
    var score = 0, critC = 0, highC = 0, warnC = 0, freshCls = 'noscan', freshTxt = 'Unscanned', isStale = false;

    if (candidate) {
      score  = candidate.riskScore   || 0;
      critC  = candidate.criticalCount || 0;
      highC  = candidate.highCount   || 0;
      warnC  = candidate.warningCount || 0;
      isStale = candidate.isStale;
      if (isStale)                  { freshCls = 'stale'; freshTxt = 'Stale'; }
      else if (candidate.lastScanned) { freshCls = 'fresh'; freshTxt = 'Fresh · ' + candidate.lastScanned; }
    }
    if (session) {
      if (session.scoreAfter > 0)  score = session.scoreAfter;
      if (session.isStale)         { isStale = true; freshCls = 'stale'; freshTxt = 'Stale'; }
      if (session.status === 'done' && !isStale) { freshCls = 'fresh'; freshTxt = 'Fresh'; }
    }

    var rc = hrdRiskCls(score);
    var h  = '<div class="sec-lbl">Current File</div>';
    h += '<div class="hrd-file-card' + (isStale ? ' hrd-stale' : '') + '">';
    h += '<div class="hrd-file-name" title="' + esc(filePath) + '">' + esc(fileName) + '</div>';
    if (lang) h += '<div class="hrd-file-lang">' + esc(lang) + '</div>';

    if (isStale) {
      h += '<div class="hrd-stale-banner">Results stale — file changed since last scan. Re-scan required before applying fixes.</div>';
    }

    if (score > 0) {
      h += '<div class="hrd-score-row">';
      h += '<div class="hrd-score-val ' + rc + '">' + score + '</div>';
      h += '<div class="hrd-score-right">';
      h += '<div class="hrd-score-label ' + rc + '">' + hrdRiskLabel(score) + ' · ' + score + '/100</div>';
      h += '<div class="hrd-bar-track"><div class="hrd-bar-fill ' + rc + '" style="width:' + score + '%"></div></div>';
      h += '</div></div>';
      h += '<div class="hrd-sev-row">';
      h += '<span class="hrd-chip ' + (critC > 0 ? 'chC' : 'ch0') + '">' + critC + ' Critical</span>';
      h += '<span class="hrd-chip ' + (highC > 0 ? 'chH' : 'ch0') + '">' + highC + ' High</span>';
      h += '<span class="hrd-chip ' + (warnC > 0 ? 'chW' : 'ch0') + '">' + warnC + ' Warning</span>';
      h += '</div>';
    } else {
      h += '<div style="font-size:11px;opacity:.45;margin:5px 0 4px;">No scan results — run a scan to assess risk.</div>';
    }
    h += '<span class="hrd-fresh ' + freshCls + '">' + freshTxt + '</span>';
    h += '<div class="hrd-file-acts">';
    if (isStale) {
      h += '<button class="btn-p" data-harden-file="' + esc(filePath) + '">Re-scan &amp; Harden</button>';
    } else if (score > 0) {
      h += '<button class="btn-p" data-harden-file="' + esc(filePath) + '">Harden file</button>';
      h += '<button class="btn-s" data-cmd="analyzeFile">Re-scan</button>';
    } else {
      h += '<button class="btn-p" data-cmd="hardenFile">Scan &amp; Harden</button>';
      h += '<button class="btn-s" data-cmd="analyzeFile">Quick scan</button>';
    }
    h += '<button class="btn-s" data-open-file="' + esc(filePath) + '">Open</button>';
    h += '</div></div>';
    return h;
  }

  function hrdCandidateItem(c) {
    var rc = hrdRiskCls(c.riskScore || 0);
    var sevCls = c.criticalCount > 0 ? 'sev-C' : c.highCount > 0 ? 'sev-H' : 'sev-W';
    var sevTxt = c.criticalCount > 0 ? 'C' : c.highCount > 0 ? 'H' : 'W';
    var parts = [];
    if (c.criticalCount > 0) parts.push(c.criticalCount + ' critical');
    if (c.highCount     > 0) parts.push(c.highCount     + ' high');
    if (c.warningCount  > 0) parts.push(c.warningCount  + ' warning');
    if (parts.length === 0)  parts.push(c.issueCount    + ' issues');
    var meta = parts.join(' · ');
    if (c.language)    meta += ' · ' + c.language;
    if (c.lastScanned) meta += ' · ' + c.lastScanned;
    if (c.isStale)     meta += ' · Stale';

    return '<div class="hrd-cand-item" data-c="' + (c.criticalCount > 0 ? '1' : '0') + '" data-h="' + (c.highCount > 0 ? '1' : '0') + '">' +
      '<div class="hrd-cand-hdr">' +
      '<span class="sev ' + sevCls + '">' + sevTxt + '</span>' +
      '<div class="hrd-cand-name" title="' + esc(c.filePath) + '">' + esc(c.fileName) + '</div>' +
      (c.riskScore > 0 ? '<span class="hrd-cand-score ' + rc + '">' + c.riskScore + '/100</span>' : '') +
      '</div>' +
      '<div class="hrd-cand-meta">' + esc(meta) + '</div>' +
      '<div class="hrd-cand-acts">' +
      '<button class="btn-xs xp" data-harden-file="' + esc(c.filePath) + '">Harden</button>' +
      '<button class="btn-xs xs" data-open-file="'   + esc(c.filePath) + '">Open</button>' +
      '</div></div>';
  }

  function renderHardening(d) {
    var container = document.getElementById('hardening-content');
    if (!container || !d) return;

    var sessions   = d.sessions   || [];
    var candidates = d.candidates || [];
    var online     = d.backendOnline !== false;
    var activeFile = d.activeFile || null;
    var activeLang = d.activeFileLang || null;

    // Badge = active (running/awaiting) session count
    setBadge('hardening', sessions.filter(function(s) { return s.status === 'running' || s.status === 'awaiting'; }).length);

    var h = '';

    // ── Status bar ──────────────────────────────────────────────────────────────
    h += '<div class="hrd-status-bar">';
    h += '<span class="hrd-dot ' + (online ? 'hrd-dot-ok' : 'hrd-dot-err') + '"></span>';
    h += online ? 'Backend connected' : 'Backend offline';
    if (d.lastScanTime) h += '<span class="hrd-sep"> · </span>Last scan: ' + esc(d.lastScanTime);
    h += '</div>';

    // ── Offline notice ──────────────────────────────────────────────────────────
    if (!online) {
      h += '<div class="hrd-offline">Hardening requires the Code Auditor backend. Start the server to enable security analysis.</div>';
      container.innerHTML = h;
      return;
    }

    // ── Empty: no file open and no data ────────────────────────────────────────
    if (!activeFile && sessions.length === 0 && candidates.length === 0) {
      h += '<div class="empty"><div class="empty-ico">' + svgShield + '</div>' +
        '<div class="empty-ttl">No source file selected</div>' +
        '<div class="empty-sub">Open a .py, .ts, .js, .java, or .go file to run a security scan.</div>' +
        '<div class="empty-acts"><button class="btn-p" data-cmd="hardenFile">Scan &amp; Harden</button>' +
        '<button class="btn-s" data-cmd="startWatch">Watch Mode</button></div></div>';
      container.innerHTML = h;
      return;
    }

    // ── Active sessions (running / awaiting) ────────────────────────────────────
    var activeSessions = sessions.filter(function(s) { return s.status === 'running' || s.status === 'awaiting'; });
    var doneSessions   = sessions.filter(function(s) { return s.status === 'done' || s.status === 'error'; });
    var activeFilePath = activeSessions.length > 0 ? activeSessions[0].filePath : null;

    if (activeSessions.length > 0) {
      h += '<div class="sec-lbl">Active Session</div>';
      activeSessions.forEach(function(s) { h += hrdSessionCard(s); });
    }

    // ── Done / error sessions ───────────────────────────────────────────────────
    if (doneSessions.length > 0) {
      h += '<div class="sec-lbl">Completed</div>';
      doneSessions.forEach(function(s) { h += hrdSessionCard(s); });
    }

    // ── Current file risk card ──────────────────────────────────────────────────
    if (activeFile) {
      var fSess = sessions.find(function(s) { return s.filePath === activeFile; }) || null;
      var fCand = candidates.find(function(c) { return c.filePath === activeFile; }) || null;
      h += hrdCurrentFileCard(activeFile, activeLang, fSess, fCand);
    }

    // ── Candidates ──────────────────────────────────────────────────────────────
    var otherCands = candidates.filter(function(c) { return c.filePath !== activeFilePath && c.filePath !== activeFile; });
    if (otherCands.length > 0) {
      h += '<div class="sec-lbl">Candidates (' + otherCands.length + ')</div>';
      h += '<div class="hrd-cand-filters">' +
        '<button class="fchip active" data-hf="all">All</button>' +
        '<button class="fchip" data-hf="critical">Critical</button>' +
        '<button class="fchip" data-hf="high">High+</button>' +
        '</div>';
      h += '<div class="hrd-cand-list" id="hrd-cands">';
      otherCands.forEach(function(c) { h += hrdCandidateItem(c); });
      h += '</div>';
    }

    // ── No results yet (file open, nothing scanned) ─────────────────────────────
    if (sessions.length === 0 && candidates.length === 0 && activeFile) {
      h += '<div class="empty" style="padding:18px 0;">' +
        '<div class="empty-ttl">No hardening results yet</div>' +
        '<div class="empty-sub">Scan the current file to detect security and reliability risks.</div>' +
        '<div class="empty-acts"><button class="btn-p" data-cmd="hardenFile">Scan &amp; Harden</button>' +
        '<button class="btn-s" data-cmd="analyzeFile">Quick Scan</button></div></div>';
    }

    container.innerHTML = h;

    // Wire candidate severity filters (event delegation on the list)
    var filterBtns = container.querySelectorAll('[data-hf]');
    filterBtns.forEach(function(btn) {
      btn.addEventListener('click', function() {
        filterBtns.forEach(function(b) { b.classList.remove('active'); });
        btn.classList.add('active');
        var f = btn.getAttribute('data-hf');
        container.querySelectorAll('.hrd-cand-item').forEach(function(item) {
          var showC = item.getAttribute('data-c') === '1';
          var showH = showC || item.getAttribute('data-h') === '1';
          item.style.display = (f === 'critical' && !showC) || (f === 'high' && !showH) ? 'none' : '';
        });
      });
    });
  }

  // Inline shield SVG for empty state (no emoji)
  var svgShield = '<svg viewBox="0 0 16 16" fill="currentColor" xmlns="http://www.w3.org/2000/svg"><path d="M8 1L1.5 3.5V7.5c0 3.5 2.7 6.5 6.5 7.5 3.8-1 6.5-4 6.5-7.5V3.5L8 1zm0 1.7 5.5 2V7.5c0 2.8-2 5.3-5.5 6.2C4.5 12.8 2.5 10.3 2.5 7.5V4.7L8 2.7z"/></svg>';

  // ── Tests rendering ───────────────────────────────────────────────────────────
  // ── Tests tab state ───────────────────────────────────────────────────────────
  var _testsData     = null;
  var _testExpanded  = new Set();

  function renderTests(d) {
    if (d) { _testsData = d; } else { d = _testsData; }
    var content = document.getElementById('tests-content');
    if (!content || !d) return;

    var failing = d.files ? d.files.filter(function(f) { return f.status === 'run_fail'; }).length : 0;
    var missing = d.files ? d.files.filter(function(f) { return f.status === 'gap'; }).length : 0;
    setBadge('tests', failing + missing);

    // Empty state
    if (!d.files || d.files.length === 0) {
      content.innerHTML =
        '<div class="empty">' +
          '<div class="empty-ico">🧪</div>' +
          '<div class="empty-ttl">No tests tracked</div>' +
          '<div class="empty-sub">Generate tests for the active file</div>' +
          '<div class="empty-acts"><button class="btn-p" data-cmd="generateTests">Generate Tests</button></div>' +
        '</div>';
      return;
    }

    // Toolbar summary — counts are per-TEST (not per-file) so the numbers add up.
    var totalTests   = d.files.reduce(function(s, f) { return s + (f.testCount || 0); }, 0);
    var totalPass    = d.files.reduce(function(s, f) { return s + (f.passCount || 0); }, 0);
    var failingTests = Math.max(0, totalTests - totalPass);
    var summaryParts = [d.files.length + ' file' + (d.files.length !== 1 ? 's' : '')];
    if (totalTests > 0)    { summaryParts.push(totalPass + '/' + totalTests + ' passing'); }
    if (failingTests > 0)  { summaryParts.push(failingTests + ' failing'); }

    var html =
      '<div class="tests-toolbar">' +
        '<span class="tests-summary-text">' + esc(summaryParts.join(' · ')) + '</span>' +
        '<button class="tests-clear-btn" data-cmd="clearTestResults" title="Clear all results">✕ clear</button>' +
      '</div>';

    // Accordion per file
    d.files.forEach(function(f, idx) {
      var isExpanded = _testExpanded.has(f.filePath);

      // Status dot
      var dotCls = f.status === 'run_pass'   ? 'st-pass'
                 : f.status === 'run_fail'   ? 'st-fail'
                 : f.status === 'gap'        ? 'st-gap'
                 : f.status === 'generating' ? 'st-gen'
                 : 'st-idle';

      // Count badge
      var countHtml = '';
      if (f.status === 'generating') {
        countHtml = '<span class="tfi-count">generating…</span>';
      } else if (f.status === 'error') {
        countHtml = '<span class="tfi-count cnt-fail">error</span>';
      } else if (f.status === 'gap') {
        countHtml = '<span class="tfi-count cnt-gap">gap</span>';
      } else if (f.testCount > 0) {
        var cCls = f.status === 'run_pass' ? 'tfi-count cnt-pass' : 'tfi-count cnt-fail';
        countHtml = '<span class="' + cCls + '">' + f.passCount + '/' + f.testCount + '</span>';
      }

      // Framework badge
      var fwHtml = (f.framework && f.framework !== 'unknown')
        ? '<span class="fw-badge">' + esc(f.framework) + '</span>'
        : '';

      // Rich tooltip: path + metadata
      var tipParts = [f.filePath];
      if (f.cached)     { tipParts.push('⚡ from cache'); }
      if (f.validated)  { tipParts.push('✓ validated'); }
      if (f.incremental){ tipParts.push('∂ incremental'); }
      if (f.ragDocsUsed){ tipParts.push('RAG: ' + f.ragDocsUsed + ' docs'); }
      var tipStr = esc(tipParts.join('  ·  '));

      html +=
        '<div class="tfi" data-expanded="' + (isExpanded ? 'true' : 'false') + '" data-test-path="' + esc(f.filePath) + '">' +
          '<div class="tfi-hdr" data-test-toggle="' + idx + '" title="' + tipStr + '">' +
            '<span class="tfi-chevron">›</span>' +
            '<span class="st-dot ' + dotCls + '"></span>' +
            '<span class="tfi-name">' + esc(f.fileName) + '</span>' +
            countHtml +
            fwHtml +
            '<div class="tfi-actions">' +
              '<button class="tfi-act" data-test-cmd="runTests" data-test-file="' + esc(f.filePath) + '" title="Run tests">▶</button>' +
              '<button class="tfi-act" data-test-cmd="generateTestsIncremental" data-test-file="' + esc(f.filePath) + '" title="Add missing tests">+</button>' +
              '<button class="tfi-act" data-test-cmd="removeTestResult" data-test-file="' + esc(f.filePath) + '" title="Remove">✕</button>' +
            '</div>' +
          '</div>';

      if (isExpanded) {
        html += '<div class="tfi-body">';

        // Per-test function rows
        if (f.functions && f.functions.length > 0) {
          f.functions.forEach(function(tc) {
            var ico = tc.status === 'pass' ? '✅'
                    : tc.status === 'fail' ? '❌'
                    : tc.status === 'gap'  ? '⚠️'
                    : '○';
            var gotoFile = f.testFilePath ? esc(f.testFilePath) : '';
            var gotoLine = tc.line || 1;
            var gotoAttrs = gotoFile
              ? ' data-goto-file="' + gotoFile + '" data-goto-line="' + gotoLine + '"'
              : '';
            html += '<div class="tc-row"' + gotoAttrs + '>' +
              '<span class="tc-ico">' + ico + '</span>' +
              '<span class="tc-name">' + esc(tc.name) + '</span>' +
            '</div>';
            if (tc.error) {
              var shortErr = esc(tc.error.split('\\n')[0].trim().slice(0, 90));
              var fullErr  = esc(tc.error.trim());
              html += '<div class="tc-err" title="' + fullErr + '">' + shortErr + '</div>';
            }
          });
        }

        // Run-fail raw execution output — collapsed by default (the per-test
        // rows above already convey pass/fail; this is for drill-down only).
        if (f.status === 'run_fail' && f.runErrorSummary) {
          html += '<details class="tfi-err-details">' +
                    '<summary>Execution details</summary>' +
                    '<div class="tfi-err-block">' + esc(f.runErrorSummary.slice(0, 320)) + '</div>' +
                  '</details>';
        }

        // Gap recommendation
        if (f.status === 'gap' && f.gapRecommendation) {
          html += '<div class="tfi-gap-block"><span>⚠</span><span>' + esc(f.gapRecommendation) + '</span></div>';
        }

        // Guidance when tests fail: the failures shown are POST auto-correction
        // (bounded runtime retry already ran). Regenerate re-triggers the loop.
        if (f.status === 'run_fail') {
          html += '<div class="tfi-hint">↻ Regenerate relance l\\'auto-correction (retry runtime + revue qualité).</div>';
        }

        // Per-file action buttons — Regenerate is primary when tests fail.
        html += '<div class="tfi-file-acts">';
        if (f.status !== 'run_pass' && f.status !== 'generating') {
          html += '<button class="btn-s" data-test-cmd="generateTestsIncremental" data-test-file="' + esc(f.filePath) + '" title="Générer uniquement les tests manquants (mode incrémentiel)">Add Missing</button>';
        }
        if (f.testFilePath) {
          html += '<button class="btn-s" data-goto-file="' + esc(f.testFilePath) + '" data-goto-line="1">Open Test File</button>';
        }
        var regenCls = f.status === 'run_fail' ? 'btn-p' : 'btn-s';
        html += '<button class="' + regenCls + '" data-test-cmd="generateTests" data-test-file="' + esc(f.filePath) + '" title="Régénérer tout le fichier de test et relancer l\\'auto-correction">Regenerate</button>';
        html += '</div>';

        html += '</div>'; // tfi-body
      }

      html += '</div>'; // tfi
    });

    // Footer — Generate creates/regenerates tests (triggers auto-correction);
    // Run only re-executes what already exists on disk (no LLM, no correction).
    html +=
      '<div class="btn-row">' +
        '<button class="btn-p" data-cmd="generateTests" title="Générer les tests du fichier actif (relance l\\'auto-correction)">Generate Tests</button>' +
        '<button class="btn-s" data-cmd="runTests" title="Ré-exécuter les tests existants sans les régénérer">Run Tests</button>' +
      '</div>';

    content.innerHTML = html;
  }

  // ── Git rendering ─────────────────────────────────────────────────────────────

  function relativeTime(iso) {
    if (!iso) { return 'never'; }
    var secs = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
    if (secs < 5)  { return 'just now'; }
    if (secs < 60) { return secs + 's ago'; }
    var mins = Math.floor(secs / 60);
    if (mins < 60) { return mins + ' min ago'; }
    return Math.floor(mins / 60) + 'h ago';
  }

  function renderGit(d) {
    var content = document.getElementById('git-content');
    if (!content || !d) { return; }

    var blockerCount = d.blockers ? d.blockers.length : 0;
    setBadge('git', blockerCount);

    // ── State: no Git repository ─────────────────────────────────────────────
    if (d.available === false) {
      content.innerHTML =
        '<div class="git-empty-state">' +
          '<div class="git-empty-ico">⎇</div>' +
          '<div class="git-empty-ttl">No Git repository</div>' +
          '<div class="git-empty-sub">Open a folder tracked by Git to use Smart Git.</div>' +
        '</div>';
      return;
    }

    // ── State: backend offline ───────────────────────────────────────────────
    if (d.backendDown) {
      content.innerHTML =
        '<div class="git-empty-state">' +
          '<div class="git-empty-ico" style="color:var(--vscode-errorForeground)">⚠</div>' +
          '<div class="git-empty-ttl">Backend unavailable</div>' +
          '<div class="git-empty-sub">Could not reach the analysis server.</div>' +
          '<div class="btn-row" style="justify-content:center;margin-top:10px">' +
            '<button class="btn-p" data-cmd="scanAllGitChecks">Retry</button>' +
          '</div>' +
        '</div>';
      return;
    }

    var verdict = d.verdict || 'UNKNOWN';
    var isScanning = (d.checks || []).some(function(c) { return c.state === 'running'; });

    // ── Header card ──────────────────────────────────────────────────────────
    var html =
      '<div class="git-hdr-card">' +
        '<div class="git-branch">⎇ ' + esc(d.branch || 'unknown') + '</div>' +
        '<div class="git-meta">' +
          (d.stagedCount || 0) + ' staged' +
          (d.changedLines ? ' · ' + esc(d.changedLines) : '') +
          (d.repo        ? ' · ' + esc(d.repo)          : '') +
        '</div>' +
        '<div class="git-scan-time">' +
          (d.lastScan ? 'scanned ' + relativeTime(d.lastScan) : 'not scanned yet') +
          (isScanning ? ' · scanning…' : '') +
        '</div>' +
      '</div>';

    // ── Stale banner (conditionally shown) ───────────────────────────────────
    if (d.stale) {
      html +=
        '<div class="git-stale-banner" data-cmd="scanAllGitChecks">' +
          '⚠ Results outdated — click to re-scan' +
        '</div>';
    }

    // ── Hook block banner (shown when last commit was blocked by pre-commit hook) ──
    if (d.hookBlock) {
      var isSecret  = d.hookBlock.reason.indexOf('secret') !== -1;
      var blockIcon = isSecret ? '🔒' : '✗';
      var blockDesc = isSecret
        ? 'Secret détecté dans les fichiers stagés'
        : 'Score ' + d.hookBlock.score + ' ≥ 35' + (d.hookBlock.critical > 0 ? ' · ' + d.hookBlock.critical + ' CRITICAL' : '');
      html +=
        '<div class="hook-block-banner">' +
          '<div class="hb-title">' + blockIcon + ' COMMIT BLOQUÉ</div>' +
          '<div class="hb-reason">' + esc(blockDesc) + '</div>' +
          '<div class="hb-hint">Corrigez les problèmes puis relancez git commit</div>' +
        '</div>';
    }

    // ── Readiness card ───────────────────────────────────────────────────────
    var scoreStr = d.readinessScore ? String(d.readinessScore) + '/100' : (verdict === 'UNKNOWN' ? '—' : '0/100');
    var verdictLabel =
      verdict === 'READY'   ? 'Ready' :
      verdict === 'WARN'    ? 'Warning' :
      verdict === 'BLOCKED' ? 'Blocked' : 'Not scanned';
    var actionText =
      (d.blockers && d.blockers[0]) ||
      (d.warnings && d.warnings[0]) ||
      (verdict === 'READY'   ? 'All checks passed — ready to commit.' :
       verdict === 'UNKNOWN' ? 'Click Scan All to check commit readiness.' : '');
    var warningCount = d.warnings ? d.warnings.length : 0;
    var countsHtml = (verdict === 'BLOCKED' || verdict === 'WARN')
      ? '<div class="ready-counts">' +
          (blockerCount > 0 ? blockerCount + ' blocker' + (blockerCount > 1 ? 's' : '') : '') +
          (blockerCount > 0 && warningCount > 0 ? ' · ' : '') +
          (warningCount > 0 ? warningCount + ' warning' + (warningCount > 1 ? 's' : '') : '') +
        '</div>'
      : '';

    html +=
      '<div class="ready-card ' + verdict + '">' +
        '<div class="ready-score">' + esc(scoreStr) + '</div>' +
        '<div class="ready-info">' +
          '<div class="ready-verdict">' + esc(verdictLabel) + '</div>' +
          countsHtml +
          '<div class="ready-action">' + esc(actionText) + '</div>' +
        '</div>' +
      '</div>';

    // ── Checks section ───────────────────────────────────────────────────────
    html += '<div class="sec-lbl">Checks</div>';
    html += (d.checks || []).map(function(c) {
      var sc = c.state === 'ok' ? 'ok' : c.state === 'warn' ? 'warn' : c.state === 'error' ? 'err' : c.state === 'running' ? 'run' : 'idle';
      return '<div class="chk-row" data-cmd="' + esc(c.command || '') + '" title="' + esc(c.description) + '">' +
        '<div class="chk-ico c-' + sc + '">' + chkIcon(c.state) + '</div>' +
        '<div class="chk-lbl">' + esc(c.label) + '</div>' +
        '<div class="chk-desc">' + esc(c.description) + '</div>' +
      '</div>';
    }).join('');

    // ── Git Hook row (6th check) — only when repo is available ───────────────
    if (d.available !== false) {
      var hookInstalled = d.hookInstalled === true;
      var hookUnknown   = d.hookInstalled === undefined || d.hookInstalled === null;
      var hookSc    = hookInstalled ? 'ok' : (hookUnknown ? 'idle' : 'idle');
      var hookIcon  = hookInstalled ? chkIcon('ok') : chkIcon('idle');
      var hookDesc  = hookInstalled
        ? 'Installed · Strict ON — click to uninstall'
        : (hookUnknown ? 'Checking…' : 'Not installed — click to install');
      var hookCmd   = hookInstalled ? 'uninstallGitHook' : 'installGitHook';
      var hookTitle = hookInstalled
        ? 'Pre-commit hook active: secrets + bug score enforced. Click to uninstall.'
        : 'Pre-commit hook not installed. Click to protect this project.';
      html +=
        '<div class="chk-row chk-hook" data-cmd="' + esc(hookCmd) + '" title="' + hookTitle + '">' +
          '<div class="chk-ico c-' + hookSc + '">' + hookIcon + '</div>' +
          '<div class="chk-lbl">Git Hook</div>' +
          '<div class="chk-desc">' + esc(hookDesc) + '</div>' +
        '</div>';
    }

    // ── Changed files section ────────────────────────────────────────────────
    var files = d.stagedFiles || [];
    if (files.length > 0) {
      html += '<div class="sec-lbl">Changed Files (' + files.length + ')</div>';
      html += files.map(function(f) {
        var riskCls =
          f.risk === 'high'   ? 'risk-h' :
          f.risk === 'medium' ? 'risk-m' :
          f.risk === 'low'    ? 'risk-l' :
          f.risk === 'test'   ? 'risk-t' : 'risk-n';
        var statusLabel =
          f.status === 'M' ? 'Modified' :
          f.status === 'A' ? 'Added'    :
          f.status === 'D' ? 'Deleted'  :
          f.status === 'R' ? 'Renamed'  : (f.status || 'Changed');
        var riskLabel =
          f.risk === 'high'   ? 'High · '   :
          f.risk === 'medium' ? 'Medium · ' :
          f.risk === 'test'   ? 'Test · '   :
          f.risk === 'low'    ? 'Low · '    : '';
        return '<div class="git-file-row" data-path="' + esc(f.path) + '" title="' + esc(f.path) + '">' +
          '<div class="git-risk-dot ' + riskCls + '"></div>' +
          '<div class="git-file-name">' + esc(f.fileName) + '</div>' +
          '<div class="git-file-meta">' + riskLabel + esc(statusLabel) + '</div>' +
        '</div>';
      }).join('');
    } else if (d.stagedCount === 0 && verdict === 'UNKNOWN') {
      html += '<div class="git-no-staged">Stage files to check commit readiness.</div>';
    }

    // ── Action buttons ───────────────────────────────────────────────────────
    html +=
      '<div class="btn-row">' +
        '<button class="btn-p" data-cmd="scanAllGitChecks">Scan All</button>' +
        '<button class="btn-s" data-cmd="runImpactedTests">Run Tests</button>' +
        '<button class="btn-s" data-cmd="generateCommitMessage">Commit Msg</button>' +
      '</div>';

    content.innerHTML = html;

    // Wire file-row click → open in editor
    content.querySelectorAll('.git-file-row[data-path]').forEach(function(row) {
      if (row.getAttribute('data-path')) {
        row.addEventListener('click', function() {
          vscode.postMessage({ type: 'openFile', filePath: row.getAttribute('data-path') });
        });
      }
    });
  }

  function chkIcon(state) {
    return state === 'ok' ? '✓' : state === 'warn' ? '!' : state === 'error' ? '✗' : state === 'running' ? '⟳' : '○';
  }

  // ── Utilities ─────────────────────────────────────────────────────────────────
  function esc(s) {
    return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  // ── Message handler ───────────────────────────────────────────────────────────
  function safeRender(fn, data, label) {
    try { fn(data); } catch(e) { console.error('[CodeAuditor] render error in ' + label + ':', e); }
  }

  window.addEventListener('message', function(event) {
    const msg = event.data;
    switch (msg.type) {
      case 'init':
        safeRender(renderAuthProfile, msg.authProfile, 'auth-profile');
        safeRender(renderOverview,    msg.overview,    'overview');
        safeRender(renderIssues,      msg.issues,      'issues');
        safeRender(renderHardening,   msg.hardening,   'hardening');
        safeRender(renderTests,       msg.tests,       'tests');
        safeRender(renderGit,         msg.git,         'git');
        if (msg.activeTab) { switchTab(msg.activeTab); }
        break;
      case 'updateAuthProfile': safeRender(renderAuthProfile, msg.data, 'auth-profile'); break;
      case 'updateIssues':      safeRender(renderIssues,    msg.data, 'issues');    break;
      case 'updateHardening': safeRender(renderHardening, msg.data, 'hardening'); break;
      case 'updateTests':     safeRender(renderTests,     msg.data, 'tests');     break;
      case 'updateGit':       safeRender(renderGit,       msg.data, 'git');       break;
      case 'updateOverview':  safeRender(renderOverview,  msg.data, 'overview');  break;
      case 'setActiveTab':    switchTab(msg.tab);        break;

      // Issues lifecycle
      case 'fileStale':
        if (msg.filePath) {
          _staleFiles.add(msg.filePath);
          // When the file is saved, transition applied_locally → pending_verification
          // for every issue in that file, so the banner changes from "save to verify" → spinner
          Object.keys(_issueStatuses).forEach(function(iid) {
            var st = _issueStatuses[iid];
            if (st && st.status === 'applied_locally') {
              var fx = _fixMap[iid];
              if (fx && fx.filePath === msg.filePath) {
                _issueStatuses[iid] = { status: 'pending_verification', message: 'Re-scanning…' };
              }
            }
          });
          renderIssuesUI();
        }
        break;
      case 'issuesRestored':
        if (msg.ignored) { _ignoredIds = new Set(msg.ignored); }
        if (msg.fp)      { _fpIds      = new Set(msg.fp);      }
        renderIssuesUI();
        break;
      case 'issueFixApplied':
        if (msg.message) {
          var hdrEl = document.getElementById('iss-hdr-stat');
          if (hdrEl) {
            var prev = hdrEl.innerHTML;
            hdrEl.innerHTML = '<span style="color:var(--vscode-testing-iconPassed,#4c4)">✓ ' + esc(msg.message) + '</span>';
            window.setTimeout(function() { hdrEl.innerHTML = prev; }, 3000);
          }
        }
        break;

      case 'issueStatusChange':
        if (msg.issueId) {
          _issueStatuses[msg.issueId] = {
            status:    msg.status    || 'open',
            patchId:   msg.patchId   || null,
            error:     msg.error     || null,
            message:   msg.message   || null,
            history:   msg.history   || null,
            errorKind: msg.errorKind || null,
          };
          // Re-render issues UI to reflect new button states
          renderIssuesUI();

          // Flash stat bar with status message
          var hdr2 = document.getElementById('iss-hdr-stat');
          if (hdr2 && msg.message) {
            var statusColor = msg.status === 'fixed'  ? 'var(--vscode-testing-iconPassed,#4c4)'
                            : msg.status === 'failed' ? 'var(--vscode-errorForeground)'
                            : 'var(--vscode-charts-blue,#75beff)';
            var savedHtml = hdr2.innerHTML;
            hdr2.innerHTML = '<span style="color:' + statusColor + '">' + esc(msg.message) + '</span>';
            window.setTimeout(function() { hdr2.innerHTML = savedHtml; }, 4000);
          }
        }
        break;
    }
    // Note: chat-specific messages (token, loading, context, etc.) are handled by chat.js below
  });

})(); // end main IIFE
</script>

<!-- Chat.js loaded after the main script so acquireVsCodeApi() is already called -->
<script src="${chatJsUri}"></script>

</body>
</html>`;
  }
}
