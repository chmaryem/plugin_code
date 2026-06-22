import * as vscode from "vscode";
import * as cp from "child_process";
import * as path from "path";
import { BackendClient, ChatStreamEvent } from "../backendClient";
import { WatchInlineManager } from "../watch/WatchInlineManager";
import { ConnectionStateManager } from "../chat/ConnectionStateManager";
import { PatchManager } from "../chat/PatchManager";
import * as crypto from "crypto";

const HISTORY_KEY     = "chat.history.v1";
const SESSION_ID_KEY  = "chat.sessionId.v1";
const LOCAL_SESSIONS  = "chat.sessions.v1";   // local index for offline fallback
const MAX_HISTORY     = 40;
const DEBOUNCE_MS     = 280;

interface LocalSession {
  session_id:    string;
  title:         string;
  workspace:     string;
  message_count: number;
  created_at:    string;
  updated_at:    string;
}

interface HistoryMessage {
  role:         "user" | "assistant";
  text:         string;
  timestamp:    number;
  contextFile?: string;
}

export class ChatSidebarProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = "codeAuditorChatSidebar";
  public static instance: ChatSidebarProvider | undefined;

  private _view?: vscode.WebviewView;
  private sessionId: string;
  private currentAssistantMessage = "";
  private _contextPushTimer?: NodeJS.Timeout;

  // Abort controller for the current streaming request
  private _currentAbort?: AbortController;

  // Append-only PostgreSQL sync tracking
  private _initialSyncDone = false;
  private _lastSyncedCount = 0;

  // Sub-managers
  private _connMgr?: ConnectionStateManager;
  private _patchMgr?: PatchManager;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly client:       BackendClient,
    private readonly extContext:   vscode.ExtensionContext,
    private readonly watchInline?: WatchInlineManager,
  ) {
    this.sessionId = extContext.workspaceState.get<string>(SESSION_ID_KEY, "");
    ChatSidebarProvider.instance = this;
  }

  // ── WebviewViewProvider ────────────────────────────────────────────────────

  resolveWebviewView(
    webviewView: vscode.WebviewView,
    _ctx:        vscode.WebviewViewResolveContext,
    _token:      vscode.CancellationToken
  ): void {
    this._view = webviewView;

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, "media")],
    };

    webviewView.webview.html = this._getHtmlContent(webviewView.webview);

    // ── Patch manager (registers virtual FS provider once) ───────────────────
    if (!this._patchMgr) {
      this._patchMgr = new PatchManager(this.extContext);
    }

    // ── Connection state manager ─────────────────────────────────────────────
    this._connMgr?.stop();
    this._connMgr = new ConnectionStateManager(this.client, (state) => {
      this._post({ command: "connectionState", state });
    });
    this._connMgr.start();

    // ── Inbound messages from webview ────────────────────────────────────────
    webviewView.webview.onDidReceiveMessage(async (msg) => {
      switch (msg.command) {
        case "ask":
          await this._handleAsk(msg.text, msg.targetFile);
          break;
        case "stopGeneration":
          this._currentAbort?.abort();
          break;
        case "confirmNewChat": {
          const choice = await vscode.window.showWarningMessage(
            "Start a new conversation? The current session will be archived.",
            { modal: true },
            "New Chat"
          );
          if (choice === "New Chat") { this._newConversation(); }
          break;
        }
        case "completeFunction":
          await this._handleCompleteFunction(msg.functionName);
          break;
        case "generateClass":
          await this._handleGenerateClass(msg.className, msg.language, msg.description);
          break;
        case "insertCode": {
          const raw  = (msg.filePath as string | undefined) ?? this._getTargetFile();
          const fp   = raw ? this._resolveFilePath(raw) : undefined;
          const code = (msg.code as string | undefined) ?? "";
          if (!code.trim()) {
            this._post({ command: "error", message: "No code to insert." });
            break;
          }
          // Try smart apply first (locates function by name and replaces it).
          // Fall through to cursor insertion only when the function cannot be found.
          if (fp) {
            try {
              if (!this._patchMgr) { throw new Error("Patch manager not ready."); }
              const strategy = await this._patchMgr.smartApply(fp, code);
              const label    = strategy === "full" ? "✓ File updated" : "✓ Code inserted";
              this._post({ command: "patchApplied", message: label });
              break;
            } catch {
              // Smart apply failed — fall through to cursor insertion
            }
          }
          await this._insertCode(code, msg.filePath as string | undefined);
          break;
        }
        case "replaceCode": {
          const replaced = await this._patchMgr?.replaceSelection(msg.code ?? "");
          if (!replaced) {
            this._post({ command: "error", message: "Select code in the editor first, then click Replace." });
          }
          break;
        }
        case "openDiff": {
          const raw = (msg.filePath as string | undefined) ?? this._getTargetFile();
          const fp  = raw ? this._resolveFilePath(raw) : undefined;
          if (!fp) {
            this._post({ command: "error", message: "No file associated with this code. Open the target file in the editor first." });
            break;
          }
          try {
            await this._patchMgr?.openSmartDiff(fp, (msg.code as string) ?? "", "Fix Preview");
          } catch (e) {
            this._post({ command: "error", message: `Diff failed: ${e instanceof Error ? e.message : String(e)}` });
          }
          break;
        }
        case "applyPatch": {
          const raw  = (msg.filePath as string | undefined) ?? this._getTargetFile();
          const fp   = raw ? this._resolveFilePath(raw) : undefined;
          const code = (msg.code as string | undefined) ?? "";
          if (!fp) {
            this._post({ command: "error", message: "No file associated with this code block. Open the target file in the editor first." });
            break;
          }
          if (!code.trim()) {
            this._post({ command: "error", message: "No code to apply." });
            break;
          }
          try {
            if (!this._patchMgr) { throw new Error("Patch manager not ready."); }
            const strategy = await this._patchMgr.smartApply(fp, code);
            const label    = strategy === "full" ? "✓ File updated" : "✓ Patch applied";
            this._post({ command: "patchApplied", message: label });
          } catch (e) {
            this._post({ command: "error", message: `Apply failed: ${e instanceof Error ? e.message : String(e)}` });
          }
          break;
        }
        case "copyCode": {
          const text = (msg.code as string | undefined) ?? "";
          if (!text.trim()) {
            this._post({ command: "error", message: "Nothing to copy." });
            break;
          }
          try {
            await vscode.env.clipboard.writeText(text);
            this._post({ command: "copyDone" });
          } catch (e) {
            this._post({ command: "error", message: `Copy failed: ${e instanceof Error ? e.message : String(e)}` });
          }
          break;
        }
        case "readDroppedFiles":
          await this._handleDroppedFiles(msg.uris || [], msg.mode || "attach");
          break;
        case "analyzeDroppedFile":
          await this._handleAnalyzeDroppedFile(msg.filePath, msg.fileName);
          break;
        case "saveHistory":
          this._saveHistory(msg.messages || []);
          break;
        case "newConversation":
          this._newConversation();
          break;
        case "openSessions": {
          const local = this.extContext.workspaceState.get<LocalSession[]>(LOCAL_SESSIONS, []);
          try {
            const sessions = await this.client.getExtensionChatSessions();
            // DB returned results — merge any local-only sessions not yet synced
            this._post({ command: "sessions", sessions: sessions.length > 0 ? sessions : local });
          } catch {
            // DB unavailable — fall back to local session index
            this._post({ command: "sessions", sessions: local });
          }
          break;
        }
        case "loadSession": {
          let msgs: HistoryMessage[] = [];
          let title = "Chat";
          try {
            const data = await this.client.getExtensionChatSession(msg.sessionId);
            msgs  = (data.messages || []).map((m) => ({
              role:        m.role as "user" | "assistant",
              text:        m.text,
              timestamp:   m.timestamp ?? Date.now(),
              contextFile: m.context_file ?? undefined,
            }));
            title = data.title ?? title;
          } catch {
            // Session not found in DB — fall back to local workspaceState cache for current session
            if (msg.sessionId === this.sessionId) {
              msgs  = this.extContext.workspaceState.get<HistoryMessage[]>(HISTORY_KEY, []);
              const local = this.extContext.workspaceState.get<LocalSession[]>(LOCAL_SESSIONS, []);
              title = local.find((s) => s.session_id === msg.sessionId)?.title ?? title;
            }
          }
          if (!msgs.length) {
            this._post({ command: "error", message: "Session not found — it was not synced to the server yet. Start a new chat to continue." });
            break;
          }
          this.sessionId        = msg.sessionId;
          this._initialSyncDone = true;
          this._lastSyncedCount = msgs.length;
          this.extContext.workspaceState.update(SESSION_ID_KEY, msg.sessionId);
          this.extContext.workspaceState.update(HISTORY_KEY, msgs);
          this._post({ command: "sessionLoaded", messages: msgs, title });
          break;
        }
        case "renameSession": {
          try {
            await this.client.renameExtensionChatSession(msg.sessionId, msg.title);
          } catch { /* silent */ }
          break;
        }
        case "deleteSession": {
          try {
            await this.client.deleteExtensionChatSession(msg.sessionId);
          } catch { /* silent */ }
          // Also purge from local index
          const afterDelete = this.extContext.workspaceState
            .get<LocalSession[]>(LOCAL_SESSIONS, [])
            .filter((s) => s.session_id !== msg.sessionId);
          this.extContext.workspaceState.update(LOCAL_SESSIONS, afterDelete);
          break;
        }
        case "emptyCardAction":
          this._handleEmptyCardAction(msg.action);
          break;
      }
    });

    // ── Editor context listeners ─────────────────────────────────────────────
    const editorSub = vscode.window.onDidChangeActiveTextEditor((editor) => {
      this._schedulePush(editor);
    });
    const selSub = vscode.window.onDidChangeTextEditorSelection((e) => {
      if (e.textEditor === vscode.window.activeTextEditor) {
        this._schedulePush(e.textEditor);
      }
    });

    webviewView.onDidDispose(() => {
      editorSub.dispose();
      selSub.dispose();
      if (this._contextPushTimer) { clearTimeout(this._contextPushTimer); }
      this._connMgr?.stop();
    });

    // Initial push + history restore
    this._pushEnrichedContext(vscode.window.activeTextEditor);
    setTimeout(() => { this._restoreHistory().catch(() => {}); }, 200);
  }

  // ── Public API ─────────────────────────────────────────────────────────────

  public static show(
    _extensionUri: vscode.Uri,
    _client:       BackendClient,
    text?:         string,
    displayText?:  string
  ): void {
    vscode.commands.executeCommand("workbench.view.extension.codeAuditorPanel");
    if (text) {
      setTimeout(() => {
        ChatSidebarProvider.instance?._view?.show(true);
        ChatSidebarProvider.instance?.postMessage({
          command: "triggerAsk",
          text,
          displayText: displayText || text,
        });
      }, 300);
    } else {
      setTimeout(() => ChatSidebarProvider.instance?._view?.show(true), 100);
    }
  }

  public postMessage(msg: Record<string, unknown>): void {
    this._view?.webview.postMessage(msg);
  }

  // ── Context push ───────────────────────────────────────────────────────────

  private _schedulePush(editor?: vscode.TextEditor): void {
    if (this._contextPushTimer) { clearTimeout(this._contextPushTimer); }
    this._contextPushTimer = setTimeout(() => this._pushEnrichedContext(editor), DEBOUNCE_MS);
  }

  private _pushEnrichedContext(editor?: vscode.TextEditor): void {
    if (!editor?.document || editor.document.uri.scheme !== "file") {
      // Don't wipe file context just because the diff virtual document became active.
      // Only send null context when no real file is visible at all.
      const anyFile = vscode.window.visibleTextEditors.find(
        (e) => e.document.uri.scheme === "file",
      );
      if (!anyFile) {
        this._post({
          command:      "setEnrichedContext",
          fileName:     null,
          filePath:     null,
          language:     null,
          selection:    null,
          issues:       null,
          branch:       null,
          smartPrompts: this._buildSmartPrompts(null, null, null),
        });
      }
      return;
    }

    const filePath = editor.document.uri.fsPath;
    const fileName = filePath.split(/[\\/]/).pop() ?? "";
    const language = editor.document.languageId;

    const sel          = editor.selection;
    const selectedText = !sel.isEmpty ? editor.document.getText(sel) : null;
    const selection    = selectedText && selectedText.trim().length > 5
      ? { text: selectedText, lineStart: sel.start.line + 1, lineEnd: sel.end.line + 1 }
      : null;

    let issues: {
      count: number; critical: number;
      items: Array<{ severity: string; message: string; line: number | null }>;
    } | null = null;

    if (this.watchInline) {
      const data = this.watchInline.getDataForFile(filePath);
      if (data && data.issues.length > 0) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const anyIssues = data.issues as any[];
        issues = {
          count:    anyIssues.length,
          critical: anyIssues.filter((i) => i.severity === "error" || i.severity === "critical").length,
          items:    anyIssues.slice(0, 6).map((i) => ({
            severity: String(i.severity ?? "info"),
            message:  String(i.title || i.message || i.rule || "Issue detected"),
            line:     typeof i.line === "number" ? i.line : null,
          })),
        };
      }
    }

    // Read git branch async — post once available
    this._getGitBranch().then((branch) => {
      this._post({
        command:      "setEnrichedContext",
        fileName,
        filePath,
        language,
        selection,
        issues,
        branch,
        smartPrompts: this._buildSmartPrompts(fileName, language, issues),
      });
    });
  }

  private _buildSmartPrompts(
    fileName: string | null,
    language: string | null,
    issues:   { count: number; critical: number } | null
  ): Array<{ label: string; text: string }> {

    if (!fileName) {
      return [
        { label: "Explain my codebase",  text: "Give me a high-level overview of this codebase: structure, main components, architecture choices, and key patterns used." },
        { label: "Find security issues",  text: "Scan this codebase for security vulnerabilities. Focus on OWASP Top 10, injection risks, authentication flaws, and hardcoded secrets." },
        { label: "Review recent changes", text: "Review my recent git changes and flag anything risky, incomplete, or likely to introduce regressions." },
        { label: "Improve code quality",  text: "What are the top code quality problems in this project? Focus on maintainability, duplication, and structural issues." },
      ];
    }

    const prompts: Array<{ label: string; text: string }> = [];

    if (issues && issues.critical > 0) {
      const n = issues.critical;
      prompts.push({
        label: `Fix ${n} critical issue${n > 1 ? "s" : ""}`,
        text:  `Fix the ${n} critical security issue${n > 1 ? "s" : ""} in ${fileName}. For each one: explain the vulnerability, why it is dangerous, and provide the complete corrected code.`,
      });
    }

    prompts.push({
      label: `Explain ${fileName}`,
      text:  `Explain what ${fileName} does: its purpose, main functions, design decisions, and any parts that look risky or could be improved.`,
    });

    if (issues && issues.count > 0 && issues.critical === 0) {
      const n = issues.count;
      prompts.push({
        label: `Fix ${n} issue${n > 1 ? "s" : ""}`,
        text:  `Review and fix the ${n} code issue${n > 1 ? "s" : ""} found in ${fileName}. Provide corrected code with clear explanations.`,
      });
    }

    if (["python", "javascript", "typescript", "java", "go"].includes(language ?? "")) {
      prompts.push({
        label: "Generate tests",
        text:  `Generate comprehensive unit tests for ${fileName}. Cover main paths, edge cases, and error scenarios. Use the idiomatic test framework for ${language}.`,
      });
    }

    if (prompts.length < 4) {
      prompts.push({
        label: "Review security",
        text:  `Review ${fileName} for security vulnerabilities, unsafe patterns, and OWASP Top 10 risks. Cite line numbers and provide concrete fixes.`,
      });
    }

    return prompts.slice(0, 4);
  }

  // ── Git branch (async, best-effort) ───────────────────────────────────────

  private _getGitBranch(): Promise<string | null> {
    const cwd = this._getProjectPath();
    return new Promise((resolve) => {
      cp.exec("git rev-parse --abbrev-ref HEAD", { cwd, timeout: 2000 }, (err, stdout) => {
        resolve(err ? null : stdout.trim() || null);
      });
    });
  }

  // ── Session ID ─────────────────────────────────────────────────────────────

  private _ensureSessionId(): string {
    if (!this.sessionId) {
      this.sessionId = crypto.randomBytes(6).toString("hex");
      this.extContext.workspaceState.update(SESSION_ID_KEY, this.sessionId);
      this._initialSyncDone = false;
      this._lastSyncedCount = 0;
    }
    return this.sessionId;
  }

  // ── History ────────────────────────────────────────────────────────────────

  private async _restoreHistory(): Promise<void> {
    this._post({ command: "restoring", value: true });

    if (this.sessionId) {
      try {
        const data = await this.client.getExtensionChatSession(this.sessionId);
        if (data.messages && data.messages.length > 0) {
          const msgs: HistoryMessage[] = data.messages.map((m) => ({
            role:        m.role as "user" | "assistant",
            text:        m.text,
            timestamp:   m.timestamp ?? Date.now(),
            contextFile: m.context_file ?? undefined,
          }));
          this._lastSyncedCount = msgs.length;
          this._initialSyncDone = true;
          this.extContext.workspaceState.update(HISTORY_KEY, msgs);
          this._post({ command: "restoring",       value: false });
          this._post({ command: "restoreHistory",  messages: msgs });
          return;
        }
      } catch {
        // Session not in PG yet — re-sync local history immediately so it's available next time
        const localHistory = this.extContext.workspaceState.get<HistoryMessage[]>(HISTORY_KEY, []);
        if (localHistory.length > 0) {
          const workspace = vscode.workspace.workspaceFolders?.[0]?.name ?? "";
          const title     = localHistory.find((m) => m.role === "user")?.text?.slice(0, 80) ?? "Chat";
          this.client.syncExtensionChat(this.sessionId, title, workspace, localHistory)
            .then(() => { this._initialSyncDone = true; this._lastSyncedCount = localHistory.length; })
            .catch(() => {});
        }
      }
    }

    const history = this.extContext.workspaceState.get<HistoryMessage[]>(HISTORY_KEY, []);
    if (history.length > 0) {
      this._lastSyncedCount = history.length;
      this._post({ command: "restoreHistory", messages: history });
    }
    this._post({ command: "restoring", value: false });
  }

  private _saveHistory(messages: HistoryMessage[]): void {
    const trimmed = messages.slice(-MAX_HISTORY);
    this.extContext.workspaceState.update(HISTORY_KEY, trimmed);

    if (!this.sessionId || trimmed.length === 0) { return; }

    const workspace = vscode.workspace.workspaceFolders?.[0]?.name ?? "";
    const title     = trimmed.find((m) => m.role === "user")?.text?.slice(0, 80) ?? "Chat";

    // Always update local session index (survives DB outages)
    this._updateLocalSession(this.sessionId, title, workspace, trimmed.length);

    if (!this._initialSyncDone) {
      this.client.syncExtensionChat(this.sessionId, title, workspace, trimmed)
        .then(() => { this._initialSyncDone = true; this._lastSyncedCount = trimmed.length; })
        .catch(() => {});
    } else {
      const newMessages = trimmed.slice(this._lastSyncedCount);
      if (newMessages.length === 0) { return; }
      Promise.all(
        newMessages.map((m) => this.client.appendExtensionChatMessage(this.sessionId, title, workspace, m))
      )
        .then(() => { this._lastSyncedCount = trimmed.length; })
        .catch(() => {});
    }
  }

  private _updateLocalSession(
    sessionId:    string,
    title:        string,
    workspace:    string,
    messageCount: number,
  ): void {
    const sessions = this.extContext.workspaceState.get<LocalSession[]>(LOCAL_SESSIONS, []);
    const now      = new Date().toISOString();
    const idx      = sessions.findIndex((s) => s.session_id === sessionId);
    if (idx >= 0) {
      sessions[idx] = { ...sessions[idx], title, message_count: messageCount, updated_at: now };
    } else {
      sessions.unshift({ session_id: sessionId, title, workspace, message_count: messageCount, created_at: now, updated_at: now });
    }
    this.extContext.workspaceState.update(LOCAL_SESSIONS, sessions.slice(0, 50));
  }

  private _newConversation(): void {
    this.sessionId        = "";
    this._initialSyncDone = false;
    this._lastSyncedCount = 0;
    this.extContext.workspaceState.update(SESSION_ID_KEY, "");
    this.extContext.workspaceState.update(HISTORY_KEY, []);
    this._post({ command: "conversationCleared" });
    // Old session is kept in DB and local cache — accessible via Conversations drawer
  }

  // ── Empty card actions ─────────────────────────────────────────────────────

  private _handleEmptyCardAction(action: string): void {
    const file = this._getTargetFile();
    const name = file ? (file.split(/[\\/]/).pop() ?? "") : "";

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
          ? `Perform a security review of ${name}. Check for OWASP Top 10 vulnerabilities, injection flaws, hardcoded secrets, insecure configurations, and authentication weaknesses. Provide severity ratings and fixes.`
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
      harden: {
        display: name ? `Harden ${name}` : "Harden this file",
        text:    name
          ? `Harden ${name} for production: fix security vulnerabilities, add input validation, handle error cases defensively, remove debug code, and ensure proper resource cleanup. Provide the improved code.`
          : "Harden the current code for production quality and security.",
      },
      diagnostics: {
        display: "Explain diagnostics",
        text: name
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

  // ── Helpers ────────────────────────────────────────────────────────────────

  private _getProjectPath(): string {
    return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || ".";
  }

  private _getTargetFile(override?: string): string {
    if (override) { return override; }
    const active = vscode.window.activeTextEditor;
    if (active?.document.uri.scheme === "file") { return active.document.uri.fsPath; }
    // When a diff or virtual doc is active, scan all visible editors for any real file.
    // Prefer code files, fall back to any file scheme.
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
    const active = vscode.window.activeTextEditor;
    if (active?.document) { return active.document.languageId; }
    return vscode.window.visibleTextEditors
      .find((e) => ["python", "java", "javascript", "typescript"].includes(e.document.languageId))
      ?.document.languageId || "";
  }

  private _post(msg: Record<string, unknown>): void {
    this._view?.webview.postMessage(msg);
  }

  // ── Streaming ──────────────────────────────────────────────────────────────

  private async _streamChat(text: string, targetFile: string, language?: string): Promise<void> {
    this.currentAssistantMessage = "";
    const sessionId = this._ensureSessionId();

    this._currentAbort = new AbortController();
    this._connMgr?.setGenerating(true);
    this._post({ command: "loading",        value: true });
    this._post({ command: "assistantStart"              });

    try {
      await this.client.streamChat(
        text,
        this._getProjectPath(),
        sessionId,
        targetFile,
        {
          onStatus: (c) => this._post({ command: "status",  content: c }),
          onPlan:   (e) => this._post({ command: "plan",    data: e }),
          onToken:  (t) => {
            this.currentAssistantMessage += t;
            this._post({ command: "token", content: t });
          },
          onCode:   (c) => this._post({ command: "code",    content: c, language: language || "" }),
          onDone:   (e: ChatStreamEvent) => {
            const backendId = String(e.session_id || "");
            if (backendId && backendId !== this.sessionId) {
              this.sessionId = backendId;
              this.extContext.workspaceState.update(SESSION_ID_KEY, backendId);
            }
            this._post({ command: "done", data: { ...e, response: this.currentAssistantMessage } });
          },
          onError: (m) => this._post({ command: "error", message: m }),
        },
        {},
        this._currentAbort.signal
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

  // ── Message handlers ───────────────────────────────────────────────────────

  private async _handleAsk(text: string, targetFile?: string): Promise<void> {
    await this._streamChat(text, this._getTargetFile(targetFile));
  }

  private async _handleCompleteFunction(functionName: string): Promise<void> {
    const targetFile = this._getTargetFile();
    if (!targetFile) {
      this._post({ command: "error", message: "Open a supported code file first." });
      return;
    }
    await this._streamChat(`complete ${functionName} in ${targetFile}`, targetFile, this._getTargetLanguage());
  }

  private async _handleGenerateClass(className: string, language: string, description: string): Promise<void> {
    const msg = description
      ? `create a ${className} class in ${language}: ${description}`
      : `create a ${className} class in ${language}`;
    await this._streamChat(msg, "", language);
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
      } catch { /* binary / unreadable */ }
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
        text:        `Analyze this file for code issues, security vulnerabilities, and improvement opportunities.\n\nFile: ${fileName}\n\`\`\`\n${content}\n\`\`\``,
        displayText: `Analyze ${fileName}`,
      });
    } catch (e) {
      this._post({ command: "error", message: `Cannot read ${fileName}: ${e instanceof Error ? e.message : String(e)}` });
    }
  }

  private async _insertCode(code: string, targetFilePath?: string): Promise<void> {
    if (!code?.trim()) {
      this._post({ command: "error", message: "No code to insert." });
      return;
    }

    // Resolve to an absolute path (backend may send relative paths)
    const absTarget = targetFilePath ? this._resolveFilePath(targetFilePath) : undefined;

    // Find the best editor: prefer one already showing the target file
    let editor = this._findEditorForFile(absTarget);

    if (!editor && absTarget) {
      // Target file exists but isn't open — open it, then insert
      try {
        const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(absTarget));
        editor = await vscode.window.showTextDocument(doc, { preview: false });
      } catch {
        this._post({ command: "error", message: `Cannot open ${path.basename(absTarget)}.` });
        return;
      }
    }

    if (!editor) {
      this._post({ command: "error", message: "Open a file and place the cursor where you want the code inserted." });
      return;
    }

    // Bring the editor into focus so the insertion is visible
    await vscode.window.showTextDocument(editor.document, { preview: false });

    // Replace active selection if present; otherwise insert at cursor
    await editor.edit((b) => {
      if (!editor!.selection.isEmpty) {
        b.replace(editor!.selection, code);
      } else {
        b.insert(editor!.selection.active, code);
      }
    });
  }

  /** Resolve a potentially-relative file path to an absolute one. */
  private _resolveFilePath(filePath: string): string {
    if (path.isAbsolute(filePath)) { return filePath; }
    const wsRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? "";
    return wsRoot ? path.join(wsRoot, filePath) : filePath;
  }

  /** Return an open TextEditor whose document matches `absPath`, or undefined. */
  private _findEditorForFile(absPath: string | undefined): vscode.TextEditor | undefined {
    if (!absPath) { return vscode.window.activeTextEditor; }
    const norm = (p: string) => p.replace(/\\/g, "/").toLowerCase();
    const target = norm(absPath);
    // Check active editor first
    const active = vscode.window.activeTextEditor;
    if (active && norm(active.document.uri.fsPath) === target) { return active; }
    // Then visible editors
    return vscode.window.visibleTextEditors.find(
      (e) => norm(e.document.uri.fsPath) === target,
    );
  }

  // ── HTML ───────────────────────────────────────────────────────────────────

  private _getHtmlContent(webview: vscode.Webview): string {
    const jsUri  = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "media", "chat.js"));
    const cssUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "media", "chat.css"));

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy"
    content="default-src 'none'; style-src ${webview.cspSource}; script-src ${webview.cspSource};" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link rel="stylesheet" href="${cssUri}" />
  <title>Code Auditor Chat</title>
</head>
<body>
<div class="chat-root">

  <!-- ── Sessions Drawer ──────────────────────────────────────────────────── -->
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

  <!-- ── Header ───────────────────────────────────────────────────────────── -->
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

  <!-- ── Messages ─────────────────────────────────────────────────────────── -->
  <main id="messages" class="messages">
    <div id="empty-state" class="empty-state">
      <div class="empty-header">
        <div class="empty-icon">&#9889;</div>
        <div class="empty-title">What do you want to do?</div>
        <div class="empty-sub" id="empty-file-hint">Open a file to get started</div>
      </div>
      <div class="empty-cards" id="empty-cards">
        <button class="empty-card" data-action="bugs">
          <span class="ec-label">Find bugs</span>
        </button>
        <button class="empty-card" data-action="security">
          <span class="ec-label">Security review</span>
        </button>
        <button class="empty-card" data-action="explain">
          <span class="ec-label">Explain code</span>
        </button>
        <button class="empty-card" data-action="tests">
          <span class="ec-label">Generate tests</span>
        </button>
        <button class="empty-card" data-action="diagnostics">
          <span class="ec-label">Explain diagnostics</span>
        </button>
      </div>
    </div>
  </main>

  <!-- ── Context bar + Quick chips ─────────────────────────────────────────── -->
  <div id="context-bar" class="context-bar"></div>
  <div id="quick-chips" class="quick-chips"></div>

  <!-- ── Composer ─────────────────────────────────────────────────────────── -->
  <footer class="composer">
    <textarea id="input" placeholder="Ask about your code…" rows="1"></textarea>
    <button id="btn-stop" class="btn-stop" style="display:none" title="Stop generation">&#9632;</button>
    <button id="send" title="Send (Ctrl+Enter)">&#10148;</button>
  </footer>

</div>
<script src="${jsUri}"></script>
</body>
</html>`;
  }
}
