/**
 * extension.ts — Point d'entrée de l'extension VS Code.
 */

import * as vscode from "vscode";
import * as cp from "child_process";
import * as path from "path";

import { BackendClient } from "./backendClient";
import { AuthManager } from "./auth/AuthManager";
import { setAuthTokenProvider } from "./auth/authBridge";
import { DiagnosticsManager } from "./diagnostics";
import { CodeAuditorActionProvider } from "./codeActions";
import { StatusBarManager } from "./statusBar";
import { IssuesTreeProvider } from "./treeView";
import { TestsTreeProvider } from "./testView";
import { SmartGitTreeProvider } from "./smartGitView";
import { GitStateVersionTracker } from "./watch/GitStateVersionTracker";
import { registerCommands } from "./commands";
import { WatchInlineManager } from "./watch/WatchInlineManager";
import { WatchCodeLensProvider } from "./watch/WatchCodeLensProvider";
import { WatchHoverProvider } from "./watch/WatchHoverProvider";
import { ChatSidebarProvider } from "./webview/ChatSidebarProvider";
import { HardeningManager } from "./hardening/HardeningManager";
import { HardeningTreeProvider } from "./hardening/HardeningView";
import { HardeningCodeLensProvider } from "./hardening/HardeningCodeLensProvider";
import { NotificationsProvider } from "./notifications/NotificationsProvider";

let serverProcess: cp.ChildProcess | null = null;
let client: BackendClient | null = null;
let statusBar: StatusBarManager | null = null;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  console.log("Code Auditor AI extension activating...");

  const config = vscode.workspace.getConfiguration("codeAuditor");
  const serverUrl = config.get<string>("serverUrl", "http://127.0.0.1:8765");
  const pythonPath = config.get<string>("pythonPath", "python");
  const backendPath = config.get<string>("backendPath", "");
  const autoStart = config.get<boolean>("autoStart", true);
  const analyzeOnSave = config.get<boolean>("analyzeOnSave", true);
  const enableInlineCompletion = config.get<boolean>("enableInlineCompletion", true);

  const projectPath = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || ".";

  client = new BackendClient(serverUrl);

  // ── Authentication (work-email session + local-mode pairing handoff) ──────
  const authManager = new AuthManager(context, serverUrl);
  await authManager.load();
  // Let the standalone providers (diagnostics/code-actions/inline) attach the token too.
  setAuthTokenProvider(() => authManager.getAccessToken());
  client.setAuthProvider(
    () => authManager.getAccessToken(),
    () => authManager.refresh()
  );
  authManager.onDidChangeAuth(() => client!.setServerUrl(authManager.getServerUrl()));

  // After the dashboard pairing handoff: open the project folder, then start Watch.
  // openFolder reloads the window, so we persist the intent and resume after reload.
  const PENDING_AUTO_WATCH = "codeAuditor.pendingAutoWatch";
  authManager.onPaired = async (project?: string) => {
    const fs = require("fs");
    const current = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;

    // Resolve the target folder. The dashboard no longer sends a path (a browser
    // can't read absolute folder paths) — so we let the developer pick one with a
    // native dialog. We still honour a valid `project` if one was ever supplied.
    let target = project && fs.existsSync(project) ? project : undefined;

    if (!target) {
      const picked = await vscode.window.showOpenDialog({
        canSelectFolders: true,
        canSelectFiles: false,
        canSelectMany: false,
        openLabel: "Open & start Watch",
        title: "Select your project folder for Code Auditor Watch",
        defaultUri: current ? vscode.Uri.file(current) : undefined,
      });
      target = picked?.[0]?.fsPath;
    }

    if (!target) {
      // Nothing chosen → start Watch on the open folder if there is one.
      if (current) {
        await vscode.commands.executeCommand("codeAuditor.startWatch");
      } else {
        statusBar?.flashMessage("$(warning) No folder selected — open a project folder, then run Start Watch.", 6000);
      }
      return;
    }

    statusBar?.flashMessage(`$(loading~spin) Opening ${target} and starting Watch…`, 5000);

    const same =
      !!current &&
      path.normalize(current).toLowerCase() === path.normalize(target).toLowerCase();
    if (!same) {
      await context.globalState.update(PENDING_AUTO_WATCH, true);
      await vscode.commands.executeCommand(
        "vscode.openFolder",
        vscode.Uri.file(target),
        { forceReuseWindow: true }
      );
      return; // window reloads — Watch resumes on reactivation
    }
    await vscode.commands.executeCommand("codeAuditor.startWatch");
  };

  context.subscriptions.push(
    authManager,
    authManager.registerUriHandler(),
    vscode.commands.registerCommand("codeAuditor.signIn", async () => {
      const token = await vscode.window.showInputBox({
        title: "Code Auditor sign-in",
        prompt:
          "On the dashboard Watch page, click 'Open & connect VS Code'. If asked, paste the pairing token here.",
        password: true,
        ignoreFocusOut: true,
        placeHolder: "Pairing token",
      });
      if (token) {
        await authManager.redeemPairing(token.trim());
      }
    }),
    vscode.commands.registerCommand("codeAuditor.signOut", () => authManager.signOut()),
    vscode.commands.registerCommand("codeAuditor.authStatus", () => {
      const user = authManager.getUser();
      statusBar?.flashMessage(
        authManager.isAuthenticated()
          ? `$(account) Signed in as ${user?.email ?? "unknown"} (${user?.role ?? "Developer"}).`
          : "$(account) Not signed in — run Sign In.",
        5000
      );
    })
  );

  statusBar = new StatusBarManager();

  const diagnostics = new DiagnosticsManager();
  const legacyCodeActions = new CodeAuditorActionProvider();
  const treeProvider = new IssuesTreeProvider();

  const treeView = vscode.window.createTreeView("codeAuditorIssues", {
    treeDataProvider: treeProvider,
    showCollapseAll: true,
  });

  // ── Tests panel ───────────────────────────────────────────────────────────
  const testTreeProvider = new TestsTreeProvider();
  const testTreeView = vscode.window.createTreeView("codeAuditorTests", {
    treeDataProvider: testTreeProvider,
    showCollapseAll:  true,
  });

  // Keep the sidebar badge (number bubble on the Tests icon) in sync with
  // the number of files that have generated tests.
  testTreeProvider.onDidChangeTreeData(() => {
    const failures = testTreeProvider.filesWithFailures;
    const gaps     = testTreeProvider.filesWithGaps;
    const total    = testTreeProvider.filesWithTests;

    if (failures > 0) {
      testTreeView.badge = {
        value:   failures,
        tooltip: `${failures} file${failures !== 1 ? "s" : ""} with failing tests`,
      };
    } else if (gaps > 0) {
      testTreeView.badge = {
        value:   gaps,
        tooltip: `${gaps} file${gaps !== 1 ? "s" : ""} missing tests`,
      };
    } else if (total > 0) {
      testTreeView.badge = {
        value:   total,
        tooltip: `${total} file${total !== 1 ? "s" : ""} with generated tests`,
      };
    } else {
      testTreeView.badge = undefined;
    }
  });

  // Feed the active editor context into the Tests panel empty state.
  const TESTABLE_LANGS = new Set([
    "python", "java", "javascript", "typescript",
    "javascriptreact", "typescriptreact",
  ]);
  const updateTestActiveFile = (editor: vscode.TextEditor | undefined) => {
    const lang = editor?.document.languageId;
    const path = editor?.document.uri.fsPath;
    if (lang && TESTABLE_LANGS.has(lang) && path) {
      testTreeProvider.setActiveFile(path, lang);
    } else {
      testTreeProvider.setActiveFile(undefined, undefined);
    }
  };
  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor(updateTestActiveFile),
  );
  updateTestActiveFile(vscode.window.activeTextEditor);

  // ── Startup scan: detect test files already on disk from prior sessions ───
  const _testableExts: Record<string, string> = {
    ".py": "python", ".java": "java",
    ".js": "javascript", ".ts": "typescript",
    ".jsx": "javascriptreact", ".tsx": "typescriptreact",
  };
  const _inferTestPath = (src: string, lang: string): string => {
    const sep   = src.includes("/") ? "/" : "\\";
    const parts = src.split(/[/\\]/);
    const base  = parts.pop() ?? "";
    const dot   = base.lastIndexOf(".");
    const ext   = dot > 0 ? base.slice(dot) : "";
    const stem  = ext ? base.slice(0, -ext.length) : base;
    const dir   = parts.join(sep);
    if (lang === "python")     return `${dir}${sep}test_${stem}${ext}`;
    if (lang === "java")       return `${dir}${sep}${stem}Test${ext}`;
    if (lang === "typescript" || lang === "typescriptreact") return `${dir}${sep}${stem}.spec${ext}`;
    return `${dir}${sep}${stem}.test${ext}`;
  };
  const scanExistingTestFiles = async (): Promise<void> => {
    for (const doc of vscode.workspace.textDocuments) {
      const src  = doc.uri.fsPath;
      const lang = _testableExts[src.slice(src.lastIndexOf(".")).toLowerCase()];
      if (!lang) continue;
      const testPath = _inferTestPath(src, lang);
      try {
        await vscode.workspace.fs.stat(vscode.Uri.file(testPath));
        const raw = await vscode.workspace.fs.readFile(vscode.Uri.file(testPath));
        testTreeProvider.markExistingTestFile(src, lang, testPath, Buffer.from(raw).toString("utf-8"));
      } catch { /* test file doesn't exist — skip */ }
    }
  };
  // Run after a short delay so the workspace is fully loaded.
  setTimeout(() => { void scanExistingTestFiles(); }, 2000);

  // Re-expose so clearTestResults can re-scan after clearing.
  context.subscriptions.push(
    vscode.commands.registerCommand("codeAuditor.rescanTestFiles", () => {
      void scanExistingTestFiles();
    }),
  );

  // ── Watch test file deletions → downgrade panel state to gap ─────────────
  // Patterns covering all supported test conventions across languages.
  const testFileWatcher = vscode.workspace.createFileSystemWatcher(
    "**/{test_*,*_test,*.test,*.spec,*Test}.{py,java,js,ts,jsx,tsx}",
  );
  testFileWatcher.onDidDelete((uri) => {
    // Find which source file was tracking this test file, then downgrade it.
    testTreeProvider.onTestFileDeleted(uri.fsPath);
  });
  context.subscriptions.push(testFileWatcher);

  // ── Smart Git cockpit panel ────────────────────────────────────────────────────
  const smartGitProvider = new SmartGitTreeProvider();
  const smartGitView = vscode.window.createTreeView("codeAuditorSmartGit", {
    treeDataProvider: smartGitProvider,
    showCollapseAll:  false,
  });
  context.subscriptions.push(smartGitView);

  // Badge = number of blocking checks (secrets, conflicts, blocked readiness).
  // The badge updates automatically on every tree change; clicking the panel
  // title reveals the cockpit, where the Readiness row drives the next action.
  smartGitProvider.onDidChangeTreeData(() => {
    const blockers = smartGitProvider.blockerCount;
    smartGitView.badge = blockers > 0
      ? { value: blockers, tooltip: `${blockers} Git blocker${blockers !== 1 ? "s" : ""} to resolve — open Smart Git` }
      : undefined;
  });

  // ── Git state tracker (native VS Code Git API) → staleness + auto-scan ─────
  // Drives real-time freshness: stage/unstage/commit/branch changes mark the
  // cockpit stale and schedule a debounced re-scan. Initialized async; command
  // wiring (registerGitCommands) consumes it via RegisterCommandsOptions.
  const gitTracker = new GitStateVersionTracker();
  context.subscriptions.push(gitTracker);
  void gitTracker.initialize(projectPath).then((ok) => {
    smartGitProvider.setGitAvailable(ok);
  });

  let advancedDiagnosticsProvider: any | undefined;

  // ── Watch Inline Engine (decorations + CodeLens + hover) ──────────────────
  const watchInlineManager = new WatchInlineManager();

  const watchCodeLensProvider = new WatchCodeLensProvider(watchInlineManager);
  const watchHoverProvider    = new WatchHoverProvider(watchInlineManager);

  // Keep the Issues panel in sync with Watch mode events — no separate one-shot
  // scan needed when Watch is active.
  context.subscriptions.push(
    watchInlineManager.onDidReceiveAnalysisResult((event) => {
      treeProvider.updateFromWatchEvent(event);
    }),
  );

  const SUPPORTED_LANGS = [
    { language: "python" },
    { language: "java" },
    { language: "javascript" },
    { language: "typescript" },
    { language: "typescriptreact" },
    { language: "javascriptreact" },
    { language: "go" },
    { language: "rust" },
    { language: "csharp" },
  ];

  const chatSidebarProvider = new ChatSidebarProvider(
    context.extensionUri,
    client,
    context,            // workspaceState for local chat history
    watchInlineManager, // live Watch issues for smart prompts + issue chip
  );

  // ── Hardening: manager + sidebar cockpit + CodeLens ───────────────────────
  const hardeningManager      = new HardeningManager();
  const hardeningTreeProvider = new HardeningTreeProvider(hardeningManager, watchInlineManager);
  const hardeningCodeLens     = new HardeningCodeLensProvider(hardeningManager);

  // ── Hardening → Issues Panel bridge ──────────────────────────────────────
  // iter-0 scan: seed the Issues Panel with the full issue list immediately,
  // so the developer sees issues while the agent is still running fixes.
  context.subscriptions.push(
    hardeningManager.onDidProduceResult((ev) => {
      treeProvider.updateFromHardeningAnalysis(ev);
    }),
  );

  // fix accepted: inject before/after inline into the matching issue row —
  // dev sees "fix ✓" and can Preview & Apply directly from the Issues Panel.
  context.subscriptions.push(
    hardeningManager.onDidAcceptFix((ev) => {
      treeProvider.injectHardeningFix(ev);
    }),
  );

  const hardeningView = vscode.window.createTreeView("codeAuditorHardening", {
    treeDataProvider: hardeningTreeProvider,
    showCollapseAll:  false,
  });

  context.subscriptions.push(hardeningView, hardeningManager, hardeningTreeProvider, hardeningCodeLens);

  // Let the Watch CodeLens know about the Hardening Manager so it can step
  // back when the file is in "running" or "awaiting" state (avoid competing
  // "Apply fix" vs "Keep & apply fix" buttons in the same file).
  watchCodeLensProvider.setHardeningManager(hardeningManager);

  // ── Notifications — KB approval badge in the Code Auditor panel title ────
  // Signal: numeric badge on the "Code Auditor Issues" panel title (and the
  // activity bar icon) when KB pattern suggestions are pending.
  // Developer clicks codeAuditor.showNotifications at their own pace — no
  // auto-opening panel of any kind.
  const notifProvider = new NotificationsProvider(
    client!,
    (msg, ms) => statusBar!.flashMessage(msg, ms),
    (n) => {
      treeView.badge = n > 0
        ? { value: n, tooltip: `${n} KB suggestion${n !== 1 ? "s" : ""} pending — click to review` }
        : undefined;
    },
    context.extensionUri,
  );
  context.subscriptions.push(notifProvider);

  context.subscriptions.push(
    vscode.languages.registerCodeLensProvider(SUPPORTED_LANGS, watchCodeLensProvider),
    vscode.languages.registerCodeLensProvider(SUPPORTED_LANGS, hardeningCodeLens),
    vscode.languages.registerHoverProvider(SUPPORTED_LANGS, watchHoverProvider),
    vscode.window.registerWebviewViewProvider(ChatSidebarProvider.viewType, chatSidebarProvider),
    watchInlineManager,
    watchCodeLensProvider
  );

  // ── Advanced Providers: providers/* ───────────────────────────────────────
  // Ces providers sont chargés dynamiquement pour éviter de casser la compilation
  // si un fichier provider n'est pas encore présent.
  try {
    const { InlineCompletionProvider } = require("./providers/InlineCompletionProvider");

    const inlineProvider = new InlineCompletionProvider(serverUrl, projectPath);

    if (enableInlineCompletion) {
      context.subscriptions.push(
        vscode.languages.registerInlineCompletionItemProvider(
          { scheme: "file" },
          inlineProvider
        )
      );
    } else {
      console.log("Code Auditor: inline completion disabled via settings");
    }

    // ── Debug command: test inline completion endpoint ────────────────────────
    // Run via Command Palette: "Code Auditor: Test Inline Completion"
    context.subscriptions.push(
      vscode.commands.registerCommand("codeAuditor.testInlineCompletion", async () => {
        const editor = vscode.window.activeTextEditor;
        if (!editor) { statusBar?.flashMessage("$(info) Open a code file first."); return; }

        const pos    = editor.selection.active;
        const prefix = editor.document.getText(
          new vscode.Range(new vscode.Position(0, 0), pos)
        ).slice(-1500);

        const out = vscode.window.createOutputChannel("Code Auditor — Inline Debug");
        out.show();
        out.appendLine(`Testing inline completion endpoint: ${serverUrl}/api/chat/complete/inline`);
        out.appendLine(`File: ${editor.document.uri.fsPath}`);
        out.appendLine(`Language: ${editor.document.languageId}  |  Line: ${pos.line + 1}`);
        out.appendLine("─".repeat(60));

        try {
          const res  = await (global as any).fetch(`${serverUrl}/api/chat/complete/inline`, {
            method:  "POST",
            headers: { "Content-Type": "application/json" },
            body:    JSON.stringify({
              prefix_code:  prefix,
              suffix_code:  "",
              language:     editor.document.languageId,
              file_path:    editor.document.uri.fsPath,
              project_path: projectPath,
              cursor_line:  pos.line + 1,
              use_rag:      false,
            }),
          });
          out.appendLine(`HTTP Status: ${res.status} ${res.statusText}`);
          const text = await res.text();
          try {
            out.appendLine(JSON.stringify(JSON.parse(text), null, 2));
          } catch {
            out.appendLine(text);
          }
        } catch (err) {
          out.appendLine(`Request failed: ${err}`);
          out.appendLine("Tip: check that the backend server is running and the /api/chat/complete/inline endpoint exists.");
        }
      })
    );

    console.log("Code Auditor InlineCompletionProvider registered");
  } catch (error) {
    console.warn("InlineCompletionProvider not registered:", error);
  }

  try {
    const { DiagnosticsProvider } = require("./providers/DiagnosticsProvider");

    advancedDiagnosticsProvider = new DiagnosticsProvider(serverUrl);

    if (typeof advancedDiagnosticsProvider.activate === "function") {
      advancedDiagnosticsProvider.activate();
    }

    context.subscriptions.push(advancedDiagnosticsProvider);

    console.log("Code Auditor DiagnosticsProvider registered");
  } catch (error) {
    console.warn("DiagnosticsProvider not registered:", error);
  }

  try {
    const { CodeActionsProvider } = require("./providers/CodeActionsProvider");

    const provider = new CodeActionsProvider(serverUrl, projectPath);

    const providedCodeActionKinds =
      CodeActionsProvider.PROVIDED_KINDS ||
      CodeActionsProvider.providedCodeActionKinds ||
      [
        vscode.CodeActionKind.QuickFix,
        vscode.CodeActionKind.Refactor,
        vscode.CodeActionKind.Source,
      ];

    context.subscriptions.push(
      vscode.languages.registerCodeActionsProvider(
        { scheme: "file" },
        provider,
        { providedCodeActionKinds }
      )
    );

    console.log("Code Auditor advanced CodeActionsProvider registered");
  } catch (error) {
    // Fallback vers l'ancien provider local.
    console.warn("Advanced CodeActionsProvider not registered, using legacy provider:", error);

    context.subscriptions.push(
      vscode.languages.registerCodeActionsProvider(
        [
          { language: "python" },
          { language: "java" },
          { language: "javascript" },
          { language: "typescript" },
        ],
        legacyCodeActions,
        { providedCodeActionKinds: CodeAuditorActionProvider.providedCodeActionKinds }
      )
    );
  }

  // Bridge appelé par WatchController/commands quand un WS diagnostics_update arrive.
  context.subscriptions.push(
    vscode.commands.registerCommand("codeAuditor.handleDiagnosticsUpdate", async (msg: any) => {
      try {
        if (advancedDiagnosticsProvider?.handleWsEvent) {
          advancedDiagnosticsProvider.handleWsEvent(msg);
          return;
        }

        console.warn("DiagnosticsProvider.handleWsEvent is not available");
      } catch (error) {
        console.error("handleDiagnosticsUpdate failed:", error);
      }
    })
  );

  registerCommands(
    context,
    client,
    diagnostics,
    legacyCodeActions,
    statusBar,
    treeProvider,
    watchInlineManager,
    testTreeProvider,
    smartGitProvider,
    {
      authManager,
      hardeningManager,
      hardeningView: hardeningTreeProvider,
      notifProvider,
      gitTracker,
      onWatchEvent: (event) => {
        if (event.type === "diagnostics_update") {
          void vscode.commands.executeCommand(
            "codeAuditor.handleDiagnosticsUpdate",
            event.raw
          );
        }
      },
    }
  );

  if (analyzeOnSave) {
    const onSaveDisposable = vscode.workspace.onDidSaveTextDocument(async (doc) => {
      const supported = ["python", "java", "javascript", "typescript"];

      if (!supported.includes(doc.languageId)) {
        return;
      }

      // Skip REST analysis when watch mode is active — the file watcher handles it
      // via WebSocket events (WatchInlineManager). Double-analysis causes conflicting diagnostics.
      const watchStatus = await client!.getWatchStatus().catch(() => null);
      if (watchStatus?.is_running) {
        return;
      }

      const health = await client!.checkHealth();

      if (!health || health.status !== "ready") {
        return;
      }

      const fileName = doc.uri.fsPath.split(/[/\\]/).pop() || "";
      statusBar!.setAnalyzing(fileName);

      try {
        const result = await client!.analyzeFile(doc.uri.fsPath, projectPath);

        diagnostics.updateFromResult(result);
        legacyCodeActions.updateFixes(result);
        statusBar!.setResult(result);
        treeProvider.updateResult(result);

        if (advancedDiagnosticsProvider?.refreshDocument) {
          await advancedDiagnosticsProvider.refreshDocument(doc);
        }
      } catch {
        statusBar!.setIdle();
      }
    });

    context.subscriptions.push(onSaveDisposable);
  }

  if (autoStart) {
    statusBar.setStarting();
    await startBackendServer(pythonPath, backendPath, serverUrl, projectPath);
  }

  context.subscriptions.push(
    client,
    diagnostics,
    legacyCodeActions,
    statusBar,
    treeView,
    treeProvider,
    testTreeView,
    testTreeProvider,
    smartGitView,
    smartGitProvider
  );

  // Resume auto-Watch after a folder-open reload triggered by the sign-in handoff.
  if (context.globalState.get(PENDING_AUTO_WATCH)) {
    void context.globalState.update(PENDING_AUTO_WATCH, false);
    setTimeout(() => void vscode.commands.executeCommand("codeAuditor.startWatch"), 1500);
  }

  console.log("Code Auditor AI extension activated ✓");
}

export function deactivate(): void {
  console.log("Code Auditor AI extension deactivating...");

  if (serverProcess) {
    serverProcess.kill();
    serverProcess = null;
  }

  console.log("Code Auditor AI extension deactivated ✓");
}

async function startBackendServer(
  pythonPath: string,
  backendPath: string,
  serverUrl: string,
  projectPath: string
): Promise<void> {
  let cwd = backendPath;

  if (!cwd) {
    const candidates = [
      vscode.workspace.workspaceFolders?.[0]?.uri.fsPath,
      path.join(
        process.env.USERPROFILE || process.env.HOME || "",
        "Desktop",
        "code_auditor"
      ),
    ];

    for (const candidate of candidates) {
      if (!candidate) {
        continue;
      }

      try {
        const fs = require("fs");

        if (fs.existsSync(path.join(candidate, "api", "server.py"))) {
          cwd = candidate;
          break;
        }
      } catch {
        // ignore
      }
    }
  }

  if (!cwd) {
    statusBar?.setError("Backend not found — set codeAuditor.backendPath in settings");
    return;
  }

  const portMatch = serverUrl.match(/:(\d+)/);
  const port = portMatch ? portMatch[1] : "8765";

  const output = vscode.window.createOutputChannel("Code Auditor Server");
  output.appendLine(`Starting backend: ${pythonPath} -m api.server --port ${port} --project ${projectPath}`);
  output.appendLine(`Working directory: ${cwd}`);
  output.appendLine(`Analyzed project: ${projectPath}`);

  serverProcess = cp.spawn(pythonPath, ["-m", "api.server", "--port", port, "--project", projectPath], {
    cwd,
    stdio: ["ignore", "pipe", "pipe"],
  });

  serverProcess.stdout?.on("data", (data: Buffer) => {
    output.appendLine(data.toString().trim());
  });

  serverProcess.stderr?.on("data", (data: Buffer) => {
    output.appendLine(`[stderr] ${data.toString().trim()}`);
  });

  serverProcess.on("exit", (code) => {
    output.appendLine(`Server exited with code ${code}`);
    statusBar?.setError("Server stopped");
    serverProcess = null;
  });

  output.appendLine("Waiting for server to become ready...");

  const ready = await client!.waitForReady(90000);

  if (ready) {
    statusBar?.setIdle();
    output.appendLine("Server is ready ✓");
  } else {
    statusBar?.setIdle();
    output.appendLine("Server started but some services may still be initializing");
  }
}