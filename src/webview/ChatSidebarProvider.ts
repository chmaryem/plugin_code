import * as vscode from "vscode";
import { BackendClient, ChatStreamEvent } from "../backendClient";

/**
 * ChatSidebarProvider — Implements vscode.WebviewViewProvider so the chat
 * lives permanently in the Code Auditor sidebar panel instead of an editor tab.
 *
 * The view is registered under id "codeAuditorChatSidebar" (package.json).
 * VS Code calls resolveWebviewView() the first time the panel is revealed.
 */
export class ChatSidebarProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = "codeAuditorChatSidebar";
  public static instance: ChatSidebarProvider | undefined;

  private _view?: vscode.WebviewView;
  private sessionId = "";
  private currentAssistantMessage = "";

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly client: BackendClient
  ) {
    ChatSidebarProvider.instance = this;
  }

  // ── WebviewViewProvider ────────────────────────────────────────────────────

  resolveWebviewView(
    webviewView: vscode.WebviewView,
    _context: vscode.WebviewViewResolveContext,
    _token: vscode.CancellationToken
  ): void {
    this._view = webviewView;

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, "media")],
    };

    webviewView.webview.html = this._getHtmlContent(webviewView.webview);

    webviewView.webview.onDidReceiveMessage(async (message) => {
      switch (message.command) {
        case "ask":
          await this._handleAsk(message.text, message.targetFile);
          break;
        case "completeFunction":
          await this._handleCompleteFunction(message.functionName);
          break;
        case "generateClass":
          await this._handleGenerateClass(message.className, message.language, message.description);
          break;
        case "insertCode":
          await this._insertCode(message.code);
          break;
        case "copyCode":
          await vscode.env.clipboard.writeText(message.code || "");
          break;
        case "readDroppedFiles":
          await this._handleDroppedFiles(message.uris || [], message.mode || "attach");
          break;
        case "analyzeDroppedFile":
          await this._handleAnalyzeDroppedFile(message.filePath, message.fileName);
          break;
      }
    });

    // Push active-file context to the webview when the editor changes
    const disposeEditorListener = vscode.window.onDidChangeActiveTextEditor((editor) => {
      this._pushContext(editor);
    });
    webviewView.onDidDispose(() => disposeEditorListener.dispose());

    // Send initial context
    this._pushContext(vscode.window.activeTextEditor);
  }

  // ── Public API (used by commands.ts) ──────────────────────────────────────

  /** Reveal the sidebar chat and optionally auto-send a message. */
  public static show(
    extensionUri: vscode.Uri,
    client: BackendClient,
    text?: string,
    displayText?: string
  ): void {
    if (!ChatSidebarProvider.instance) {
      new ChatSidebarProvider(extensionUri, client);
    }
    vscode.commands.executeCommand("workbench.view.extension.codeAuditorPanel");
    if (text) {
      // Small delay so the webview has time to load if not yet resolved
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

  // ── Context push ──────────────────────────────────────────────────────────

  private _pushContext(editor?: vscode.TextEditor): void {
    if (!editor?.document || editor.document.uri.scheme !== "file") return;
    const filePath = editor.document.uri.fsPath;
    const fileName = filePath.split(/[\\/]/).pop() ?? "";
    this._view?.webview.postMessage({ command: "setContext", fileName, filePath });
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  private _getProjectPath(): string {
    return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || ".";
  }

  private _getTargetFile(override?: string): string {
    if (override) return override;
    const active = vscode.window.activeTextEditor;
    if (active?.document.uri.scheme === "file") return active.document.uri.fsPath;
    const visible = vscode.window.visibleTextEditors.find(
      (e) => e.document.uri.scheme === "file" &&
        ["python", "java", "javascript", "typescript"].includes(e.document.languageId)
    );
    return visible?.document.uri.fsPath || "";
  }

  private _getTargetLanguage(): string {
    const active = vscode.window.activeTextEditor;
    if (active?.document) return active.document.languageId;
    const visible = vscode.window.visibleTextEditors.find(
      (e) => ["python", "java", "javascript", "typescript"].includes(e.document.languageId)
    );
    return visible?.document.languageId || "";
  }

  private _post(msg: Record<string, unknown>): void {
    this._view?.webview.postMessage(msg);
  }

  // ── Streaming helper — avoids duplicating try/finally everywhere ──────────

  private async _streamChat(
    text: string,
    targetFile: string,
    language?: string
  ): Promise<void> {
    this.currentAssistantMessage = "";
    this._post({ command: "loading", value: true });
    this._post({ command: "assistantStart" });

    try {
      await this.client.streamChat(text, this._getProjectPath(), this.sessionId, targetFile, {
        onStatus:  (c) => this._post({ command: "status", content: c }),
        onPlan:    (e) => this._post({ command: "plan", data: e }),
        onToken:   (t) => { this.currentAssistantMessage += t; this._post({ command: "token", content: t }); },
        onCode:    (c) => this._post({ command: "code", content: c, language: language || "" }),
        onDone:    (e: ChatStreamEvent) => {
          this.sessionId = String(e.session_id || this.sessionId);
          this._post({ command: "done", data: { ...e, response: this.currentAssistantMessage } });
        },
        onError:   (m) => this._post({ command: "error", message: m }),
      });
    } catch (e) {
      this._post({ command: "error", message: e instanceof Error ? e.message : String(e) });
    } finally {
      this._post({ command: "loading", value: false });
    }
  }

  // ── Message handlers ──────────────────────────────────────────────────────

  private async _handleAsk(text: string, targetFile?: string): Promise<void> {
    await this._streamChat(text, this._getTargetFile(targetFile));
  }

  private async _handleCompleteFunction(functionName: string): Promise<void> {
    const targetFile = this._getTargetFile();
    if (!targetFile) {
      this._post({ command: "error", message: "Open a supported code file first." });
      return;
    }
    await this._streamChat(
      `complete ${functionName} in ${targetFile}`,
      targetFile,
      this._getTargetLanguage()
    );
  }

  private async _handleGenerateClass(
    className: string,
    language: string,
    description: string
  ): Promise<void> {
    const msg = description
      ? `create a ${className} class in ${language}: ${description}`
      : `create a ${className} class in ${language}`;
    await this._streamChat(msg, "", language);
  }

  private async _handleDroppedFiles(uris: string[], mode: string): Promise<void> {
    const MAX = 5;
    const MAX_BYTES = 200 * 1024;
    const files: { name: string; content: string; fsPath: string }[] = [];

    for (const raw of uris.slice(0, MAX)) {
      try {
        const uri  = vscode.Uri.parse(raw);
        const stat = await vscode.workspace.fs.stat(uri);
        if (stat.type === vscode.FileType.Directory) continue;
        const bytes   = await vscode.workspace.fs.readFile(uri);
        const content = Buffer.from(bytes.slice(0, MAX_BYTES)).toString("utf8");
        const name    = uri.path.split("/").pop() || raw;
        files.push({ name, content, fsPath: uri.fsPath });
      } catch { /* binary/unreadable */ }
    }

    if (!files.length) return;

    if (mode === "analyze" && files.length === 1) {
      // Auto-analyze the single dropped file
      await this._handleAnalyzeDroppedFile(files[0].fsPath, files[0].name);
    } else {
      this._post({ command: "attachFiles", files: files.map((f) => ({ name: f.name, content: f.content })) });
    }
  }

  private async _handleAnalyzeDroppedFile(filePath: string, fileName: string): Promise<void> {
    // Read the file and send as an analysis request
    try {
      const uri     = vscode.Uri.file(filePath);
      const bytes   = await vscode.workspace.fs.readFile(uri);
      const content = Buffer.from(bytes.slice(0, 200 * 1024)).toString("utf8");
      const prompt  = `Analyze this file for code issues, security vulnerabilities, and improvement opportunities.\n\nFile: ${fileName}\n\`\`\`\n${content}\n\`\`\``;
      const display = `Analyze ${fileName}`;
      this._post({ command: "triggerAsk", text: prompt, displayText: display });
    } catch (e) {
      this._post({ command: "error", message: `Cannot read ${fileName}: ${e instanceof Error ? e.message : String(e)}` });
    }
  }

  private async _insertCode(code: string): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) { this._post({ command: "error", message: "Open a file to insert code." }); return; }
    if (!code?.trim()) { this._post({ command: "error", message: "No generated code to insert." }); return; }
    await editor.edit((b) => b.insert(editor.selection.active, code));
  }

  // ── HTML ──────────────────────────────────────────────────────────────────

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
    <header class="chat-header">
      <div class="chat-header-left">
        <div class="chat-icon">⚡</div>
        <div>
          <h1>Code Auditor</h1>
          <div id="context-pill" class="context-pill"></div>
        </div>
      </div>
      <span id="status">Ready</span>
    </header>

    <main id="messages" class="messages"></main>

    <div id="quick-chips" class="quick-chips"></div>

    <footer class="composer">
      <textarea id="input" placeholder="Ask about your code…" rows="1"></textarea>
      <button id="send" title="Send (Ctrl+Enter)">&#10148;</button>
    </footer>
  </div>
  <script src="${jsUri}"></script>
</body>
</html>`;
  }
}
