import * as vscode from "vscode";
import { BackendClient, ChatStreamEvent } from "../backendClient";

export class ChatPanel {
  public static currentPanel: ChatPanel | undefined;
  private static readonly viewType = "codeAuditorChat";

  private readonly panel: vscode.WebviewPanel;
  private readonly extensionUri: vscode.Uri;
  private readonly client: BackendClient;
  private disposables: vscode.Disposable[] = [];

  private sessionId = "";
  private currentAssistantMessage = "";

  public static createOrShow(
    extensionUri: vscode.Uri,
    client: BackendClient
  ): void {
    const column = vscode.window.activeTextEditor
      ? vscode.ViewColumn.Beside
      : vscode.ViewColumn.One;

    if (ChatPanel.currentPanel) {
      ChatPanel.currentPanel.panel.reveal(column);
      return;
    }

    const panel = vscode.window.createWebviewPanel(
      ChatPanel.viewType,
      "Code Auditor Chat",
      column,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(extensionUri, "media")],
      }
    );

    ChatPanel.currentPanel = new ChatPanel(panel, extensionUri, client);
  }

  /**
   * Open (or reveal) the chat panel and automatically send a message.
   * The message appears as a user bubble and triggers the AI response.
   *
   * @param text        Full AI prompt sent to the backend.
   * @param displayText Short human-readable label shown in the user bubble.
   *                    Defaults to `text` when omitted.
   */
  public static sendMessage(
    extensionUri: vscode.Uri,
    client: BackendClient,
    text: string,
    displayText?: string
  ): void {
    const column = vscode.window.activeTextEditor
      ? vscode.ViewColumn.Beside
      : vscode.ViewColumn.One;

    const post = () => {
      ChatPanel.currentPanel?.panel.webview.postMessage({
        command: "triggerAsk",
        text,
        displayText: displayText || text,  // what the chat UI shows in the user bubble
      });
    };

    if (ChatPanel.currentPanel) {
      ChatPanel.currentPanel.panel.reveal(column);
      post();
    } else {
      const panel = vscode.window.createWebviewPanel(
        ChatPanel.viewType,
        "Code Auditor Chat",
        column,
        {
          enableScripts: true,
          retainContextWhenHidden: true,
          localResourceRoots: [vscode.Uri.joinPath(extensionUri, "media")],
        }
      );
      ChatPanel.currentPanel = new ChatPanel(panel, extensionUri, client);
      // Delay so the webview HTML + JS has time to load before we post the message
      setTimeout(post, 500);
    }
  }


  private constructor(
    panel: vscode.WebviewPanel,
    extensionUri: vscode.Uri,
    client: BackendClient
  ) {
    this.panel = panel;
    this.extensionUri = extensionUri;
    this.client = client;

    this.panel.webview.html = this.getHtmlContent();

    this.panel.webview.onDidReceiveMessage(
      async (message) => {
        switch (message.command) {
          case "ask":
            await this.handleAsk(message.text);
            break;

          case "completeFunction":
            await this.handleCompleteFunction(message.functionName);
            break;

          case "generateClass":
            await this.handleGenerateClass(
              message.className,
              message.language,
              message.description
            );
            break;

          case "insertCode":
            await this.insertCode(message.code);
            break;

          case "copyCode":
            await vscode.env.clipboard.writeText(message.code || "");
            // The webview's Copy button already shows an inline "Copied!" label —
            // no popup needed.
            break;

          case "readDroppedFiles":
            await this.handleDroppedFiles(message.uris || []);
            break;
        }
      },
      null,
      this.disposables
    );

    this.panel.onDidDispose(() => this.dispose(), null, this.disposables);
  }

  private getProjectPath(): string {
    return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || ".";
  }

  private getTargetFile(): string {
    const active = vscode.window.activeTextEditor;

    if (active && active.document && active.document.uri.scheme === "file") {
      return active.document.uri.fsPath;
    }

    const visible = vscode.window.visibleTextEditors.find(
      (editor) =>
        editor.document &&
        editor.document.uri.scheme === "file" &&
        ["python", "java", "javascript", "typescript"].includes(
          editor.document.languageId
        )
    );

    return visible?.document.uri.fsPath || "";
  }

  private getTargetLanguage(): string {
    const active = vscode.window.activeTextEditor;

    if (active && active.document) {
      return active.document.languageId;
    }

    const visible = vscode.window.visibleTextEditors.find(
      (editor) =>
        editor.document &&
        editor.document.uri.scheme === "file" &&
        ["python", "java", "javascript", "typescript"].includes(
          editor.document.languageId
        )
    );

    return visible?.document.languageId || "";
  }

  private async handleAsk(text: string): Promise<void> {
    const projectPath = this.getProjectPath();
    const targetFile = this.getTargetFile();

    this.currentAssistantMessage = "";

    this.panel.webview.postMessage({
      command: "loading",
      value: true,
    });

    this.panel.webview.postMessage({
      command: "assistantStart",
    });

    try {
      await this.client.streamChat(
        text,
        projectPath,
        this.sessionId,
        targetFile,
        {
          onStatus: (content: string) => {
            this.panel.webview.postMessage({
              command: "status",
              content,
            });
          },

          onPlan: (event: ChatStreamEvent) => {
            this.panel.webview.postMessage({
              command: "plan",
              data: event,
            });
          },

          onToken: (token: string) => {
            this.currentAssistantMessage += token;

            this.panel.webview.postMessage({
              command: "token",
              content: token,
            });
          },

          onCode: (code: string) => {
            this.panel.webview.postMessage({
              command: "code",
              content: code,
            });
          },

          onDone: (event: ChatStreamEvent) => {
            this.sessionId = String(event.session_id || this.sessionId);

            this.panel.webview.postMessage({
              command: "done",
              data: {
                ...event,
                response: this.currentAssistantMessage,
              },
            });
          },

          onError: (message: string) => {
            this.panel.webview.postMessage({
              command: "error",
              message,
            });
          },
        }
      );
    } catch (e) {
      this.panel.webview.postMessage({
        command: "error",
        message: e instanceof Error ? e.message : String(e),
      });
    } finally {
      this.panel.webview.postMessage({
        command: "loading",
        value: false,
      });
    }
  }

  private async handleCompleteFunction(functionName: string): Promise<void> {
    const targetFile = this.getTargetFile();
    const language = this.getTargetLanguage();

    if (!targetFile) {
      this.panel.webview.postMessage({ command: "error", message: "Open a supported code file first." });
      return;
    }

    const projectPath = this.getProjectPath();
    const message = `complete ${functionName} in ${targetFile}`;

    this.currentAssistantMessage = "";

    this.panel.webview.postMessage({
      command: "loading",
      value: true,
    });

    this.panel.webview.postMessage({
      command: "assistantStart",
    });

    try {
      await this.client.streamChat(
        message,
        projectPath,
        this.sessionId,
        targetFile,
        {
          onStatus: (content: string) => {
            this.panel.webview.postMessage({
              command: "status",
              content,
            });
          },

          onPlan: (event: ChatStreamEvent) => {
            this.panel.webview.postMessage({
              command: "plan",
              data: event,
            });
          },

          onToken: (token: string) => {
            this.currentAssistantMessage += token;

            this.panel.webview.postMessage({
              command: "token",
              content: token,
            });
          },

          onCode: (code: string) => {
            this.panel.webview.postMessage({
              command: "code",
              content: code,
              language,
            });
          },

          onDone: (event: ChatStreamEvent) => {
            this.sessionId = String(event.session_id || this.sessionId);

            this.panel.webview.postMessage({
              command: "done",
              data: {
                ...event,
                response: this.currentAssistantMessage,
              },
            });
          },

          onError: (message: string) => {
            this.panel.webview.postMessage({
              command: "error",
              message,
            });
          },
        }
      );
    } catch (e) {
      this.panel.webview.postMessage({
        command: "error",
        message: e instanceof Error ? e.message : String(e),
      });
    } finally {
      this.panel.webview.postMessage({
        command: "loading",
        value: false,
      });
    }
  }

  private async handleGenerateClass(
    className: string,
    language: string,
    description: string
  ): Promise<void> {
    const projectPath = this.getProjectPath();

    const message = description
      ? `create a ${className} class in ${language}: ${description}`
      : `create a ${className} class in ${language}`;

    this.currentAssistantMessage = "";

    this.panel.webview.postMessage({
      command: "loading",
      value: true,
    });

    this.panel.webview.postMessage({
      command: "assistantStart",
    });

    try {
      await this.client.streamChat(
        message,
        projectPath,
        this.sessionId,
        "",
        {
          onStatus: (content: string) => {
            this.panel.webview.postMessage({
              command: "status",
              content,
            });
          },

          onPlan: (event: ChatStreamEvent) => {
            this.panel.webview.postMessage({
              command: "plan",
              data: event,
            });
          },

          onToken: (token: string) => {
            this.currentAssistantMessage += token;

            this.panel.webview.postMessage({
              command: "token",
              content: token,
            });
          },

          onCode: (code: string) => {
            this.panel.webview.postMessage({
              command: "code",
              content: code,
              language,
            });
          },

          onDone: (event: ChatStreamEvent) => {
            this.sessionId = String(event.session_id || this.sessionId);

            this.panel.webview.postMessage({
              command: "done",
              data: {
                ...event,
                response: this.currentAssistantMessage,
              },
            });
          },

          onError: (message: string) => {
            this.panel.webview.postMessage({
              command: "error",
              message,
            });
          },
        }
      );
    } catch (e) {
      this.panel.webview.postMessage({
        command: "error",
        message: e instanceof Error ? e.message : String(e),
      });
    } finally {
      this.panel.webview.postMessage({
        command: "loading",
        value: false,
      });
    }
  }

  /**
   * Read files dragged from the VS Code Explorer into the chat. The webview is
   * sandboxed and cannot touch the filesystem, so it forwards the dropped URIs
   * here; we read each one and post the text back as an attachment.
   */
  private async handleDroppedFiles(uris: string[]): Promise<void> {
    const MAX_FILES = 5;
    const MAX_BYTES = 200 * 1024; // cap per file to keep the webview responsive

    const files: { name: string; content: string }[] = [];

    for (const raw of uris.slice(0, MAX_FILES)) {
      try {
        const uri = vscode.Uri.parse(raw);

        // Skip directories — only attach readable files.
        const stat = await vscode.workspace.fs.stat(uri);
        if (stat.type === vscode.FileType.Directory) continue;

        const bytes = await vscode.workspace.fs.readFile(uri);
        const content = Buffer.from(bytes.slice(0, MAX_BYTES)).toString("utf8");
        const name = uri.path.split("/").pop() || raw;
        files.push({ name, content });
      } catch {
        // Unreadable / binary / out-of-workspace drop — skip silently.
      }
    }

    if (files.length) {
      this.panel.webview.postMessage({ command: "attachFiles", files });
    }
  }

  private async insertCode(code: string): Promise<void> {
    const editor = vscode.window.activeTextEditor;

    if (!editor) {
      this.panel.webview.postMessage({ command: "error", message: "Open a file to insert code." });
      return;
    }

    if (!code || !code.trim()) {
      this.panel.webview.postMessage({ command: "error", message: "No generated code to insert." });
      return;
    }

    await editor.edit((editBuilder) => {
      editBuilder.insert(editor.selection.active, code);
    });
  }

  private getHtmlContent(): string {
    const jsUri = this.panel.webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, "media", "chat.js")
    );

    const cssUri = this.panel.webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, "media", "chat.css")
    );

    return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta
    http-equiv="Content-Security-Policy"
    content="default-src 'none'; style-src ${this.panel.webview.cspSource}; script-src ${this.panel.webview.cspSource};"
  />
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
          <h1>Code Auditor Chat</h1>
          <p>Project-aware AI assistant</p>
        </div>
      </div>
      <span id="status">Ready</span>
    </header>

    <main id="messages" class="messages"></main>

    <section class="quick-actions"></section>

    <footer class="composer">
      <textarea
        id="input"
        placeholder="Ask about your code, tests, Git or CI/CD…"
        rows="1"
      ></textarea>
      <button id="send" title="Send (Enter)">&#10148;</button>
    </footer>
  </div>

  <script src="${jsUri}"></script>
</body>
</html>`;
  }

  public dispose(): void {
    ChatPanel.currentPanel = undefined;

    while (this.disposables.length) {
      this.disposables.pop()?.dispose();
    }
  }
}