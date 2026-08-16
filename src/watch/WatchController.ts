import * as vscode from "vscode";
import WebSocket from "ws";

import { WatchDiagnostics } from "./WatchDiagnostics";
import { normalizeWatchEvent } from "./WatchEventNormalizer";
import { NormalizedWatchEvent, RawWatchEvent } from "./WatchEventTypes";
import { WatchState } from "./WatchState";
import { WatchInlineManager } from "./WatchInlineManager";

interface BackendClientLike {
  getServerUrl(): string;
  startWatch(projectPath: string): Promise<unknown>;
  stopWatch(projectPath: string): Promise<unknown>;
  getWatchStatus(): Promise<unknown>;
  getAccessToken?(): Promise<string | undefined>;
  getLatestWatchEvents?(projectPath?: string): Promise<{
    has_data: boolean;
    timestamp?: number;
    events: unknown[];
  }>;
  approveKbRule?(language: string, pattern: string): Promise<unknown>;
  rejectKbRule?(language: string, pattern: string): Promise<unknown>;
}

export class WatchController {
  /** Fired for every normalized watch event. Used by commands.ts for tree/status updates. */
  public onWatchEvent?: (event: NormalizedWatchEvent) => void;

  /** Fired for every raw WS message. Useful for DiagnosticsProvider bridge. */
  public onRawMessage?: (message: RawWatchEvent) => void;

  /**
   * Fired when the backend stages a learned KB rule for review. The host
   * surfaces it inline (status-bar item + QuickPick) instead of a popup.
   */
  public onKbSuggestion?: (raw: Record<string, unknown>) => void;

  /** Fired on WS connect/disconnect so the host can reflect it in the status bar. */
  public onConnectionChange?: (connected: boolean) => void;

  /**
   * Max age of a server watch snapshot the client will replay into the tree on
   * start(). Beyond this, the snapshot is treated as belonging to a prior
   * session and skipped (see loadLatestEvents). Generous enough that any
   * same-session window reload still restores results; short enough that a
   * snapshot leaked past a failed sign-out is not replayed.
   */
  private static readonly SNAPSHOT_MAX_AGE_MS = 6 * 60 * 60 * 1000; // 6 hours

  private socket: WebSocket | undefined;
  private reconnectTimer: NodeJS.Timeout | undefined;
  private heartbeatTimer: NodeJS.Timeout | undefined;

  private readonly state = new WatchState();
  private readonly diagnostics = new WatchDiagnostics();
  private readonly output = vscode.window.createOutputChannel("Code Auditor Watch");

  private projectPath = "";
  private isRunning = false;
  private reconnectAttempts = 0;
  private hasShownDisconnectWarning = false;

  /**
   * Signature-based toast de-duplication. Key = "type:filePath",
   * value = last shown content signature. A toast fires only when the state
   * is NEW or CHANGED — identical repeated saves stay silent, but a genuinely
   * different state (e.g. commit becomes ready) always notifies immediately.
   */
  private readonly lastNotifySignature = new Map<string, string>();

  constructor(
    private readonly backend: BackendClientLike,
    private readonly inlineManager?: WatchInlineManager
  ) {}

  public async start(projectPath: string): Promise<void> {
    if (this.isRunning && this.projectPath === projectPath) {
      this.log(`Watch already running for ${projectPath}`);
      return;
    }

    this.projectPath = projectPath;
    this.isRunning = true;
    this.reconnectAttempts = 0;
    this.hasShownDisconnectWarning = false;

    const MAX_ATTEMPTS = 5;
    const RETRY_DELAY_MS = 3000;
    let lastError: Error | undefined;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        const result = await this.backend.startWatch(projectPath);
        this.log(`Watch start response (attempt ${attempt}): ${JSON.stringify(result)}`);
        lastError = undefined;
        break;
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));
        this.log(`startWatch attempt ${attempt}/${MAX_ATTEMPTS} failed: ${lastError.message}`);

        if (attempt < MAX_ATTEMPTS) {
          this.log(`Retrying in ${RETRY_DELAY_MS / 1000}s...`);
          await new Promise<void>((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
        }
      }
    }

    if (lastError) {
      this.isRunning = false;
      throw lastError;
    }

    await this.loadLatestEvents(projectPath);
    void this.connectSocket();

    // No popup — the status bar shows "Watching" and results render inline.
    this.log("Watch started — monitoring project with AI analysis.");
  }

  public async stop(): Promise<void> {
    this.isRunning = false;

    if (this.projectPath) {
      const result = await this.backend.stopWatch(this.projectPath);
      this.log(`Watch stop response: ${JSON.stringify(result)}`);
    }

    const totalIssues  = this.state.getTotalIssueCount();
    const filesWatched = this.state.getIssuesByFile().size;

    this.disconnectSocket();
    this.diagnostics.clearAll();
    this.inlineManager?.clearAll();
    this.state.clear();
    this.lastNotifySignature.clear();

    // No popup — the status bar reverts to idle (handled by the stopWatch command).
    this.log(
      filesWatched > 0
        ? `Watch stopped — ${filesWatched} file(s) analyzed, ${totalIssues} issue(s) detected.`
        : "Watch stopped."
    );
  }

  public getState(): WatchState {
    return this.state;
  }

  public dispose(): void {
    this.isRunning = false;
    this.disconnectSocket();
    this.inlineManager?.clearAll();
    this.diagnostics.dispose();
    this.output.dispose();
  }

  private async loadLatestEvents(projectPath: string): Promise<void> {
    if (!this.backend.getLatestWatchEvents) {
      return;
    }

    try {
      const snapshot = await this.backend.getLatestWatchEvents(projectPath);

      if (!snapshot?.has_data || !Array.isArray(snapshot.events)) {
        this.log("No latest watch events to load.");
        return;
      }

      // Freshness gate (defense-in-depth). The nominal path clears the server
      // snapshot on sign-out (onSignOut → stopWatch → watch_stop). But if that
      // call never reaches the server (offline logout, an expired token → 401 on
      // /watch/stop), the snapshot survives and would be replayed here, showing
      // the previous session's results with no new edit. A watch snapshot always
      // reflects recent activity, so anything older than the threshold is from a
      // prior session and must not silently repopulate the tree.
      const ts = typeof snapshot.timestamp === "number" ? snapshot.timestamp * 1000 : 0;
      const ageMs = ts > 0 ? Date.now() - ts : 0;
      if (ts > 0 && ageMs > WatchController.SNAPSHOT_MAX_AGE_MS) {
        this.log(
          `Skipping stale watch snapshot (age ${(ageMs / 3600000).toFixed(1)}h > ` +
          `${(WatchController.SNAPSHOT_MAX_AGE_MS / 3600000).toFixed(0)}h threshold).`
        );
        return;
      }

      this.log(`Loading latest watch events: ${snapshot.events.length}`);

      for (const raw of snapshot.events) {
        this.handleRawEvent(raw as RawWatchEvent, false);
      }
    } catch (error) {
      this.log(`Failed to load latest watch events: ${this.errorMessage(error)}`);
    }
  }

  private async connectSocket(): Promise<void> {
    this.disconnectSocket(false);

    const serverUrl = this.backend.getServerUrl().replace(/\/$/, "");
    const baseWsUrl = serverUrl.replace(/^http/, "ws") + "/ws";

    // Authenticate the handshake with the current access token (?token=...).
    const token = this.backend.getAccessToken ? await this.backend.getAccessToken() : undefined;
    const wsUrl = token ? `${baseWsUrl}?token=${encodeURIComponent(token)}` : baseWsUrl;

    this.log(`Connecting WebSocket: ${baseWsUrl}`);

    this.socket = new WebSocket(wsUrl);

    this.socket.on("open", () => {
      this.reconnectAttempts = 0;
      this.hasShownDisconnectWarning = false;
      this.log(`WebSocket connected: ${wsUrl}`);
      this.onConnectionChange?.(true);
      this.startHeartbeat();
    });

    this.socket.on("message", (data) => {
      try {
        const text = data.toString();

        const raw = JSON.parse(text) as RawWatchEvent;

        // Heartbeat pong: swallow silently (kept the log out of the channel —
        // it used to flood the Output with ping/pong noise).
        if ((raw as any).type === "pong") {
          return;
        }

        this.log(`WS raw message: ${text.slice(0, 500)}`);
        this.onRawMessage?.(raw);
        this.handleRawEvent(raw, true);
      } catch (error) {
        this.log(`Invalid WS message: ${this.errorMessage(error)}`);
      }
    });

    this.socket.on("close", (code, reason) => {
      this.log(`WebSocket closed: code=${code}, reason=${reason.toString()}`);
      this.stopHeartbeat();

      if (this.isRunning) {
        this.scheduleReconnect();
      }
    });

    this.socket.on("error", (error) => {
      this.log(`WebSocket error: ${error.message}`);
    });
  }

  private disconnectSocket(clearReconnect = true): void {
    this.stopHeartbeat();

    if (clearReconnect && this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = undefined;
    }

    if (this.socket) {
      try {
        this.socket.removeAllListeners();
        this.socket.close();
      } catch {
        // ignore
      }

      this.socket = undefined;
    }
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();

    this.heartbeatTimer = setInterval(() => {
      if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
        return;
      }

      try {
        this.socket.send(JSON.stringify({ type: "ping" }));
        // Heartbeat ping is intentionally not logged (keeps the Output clean).
      } catch (error) {
        this.log(`WS heartbeat failed: ${this.errorMessage(error)}`);
      }
    }, 20000);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = undefined;
    }
  }

  private scheduleReconnect(): void {
    if (!this.isRunning) {
      return;
    }

    this.reconnectAttempts += 1;

    const delay = Math.min(1000 * this.reconnectAttempts, 10000);
    this.log(`Scheduling reconnect attempt ${this.reconnectAttempts} in ${delay}ms`);

    if (!this.hasShownDisconnectWarning && this.reconnectAttempts >= 3) {
      this.hasShownDisconnectWarning = true;
      // No popup — surfaced in the status bar instead.
      this.onConnectionChange?.(false);
    }

    this.reconnectTimer = setTimeout(() => {
      if (this.isRunning) {
        void this.connectSocket();
      }
    }, delay);
  }

  private handleRawEvent(raw: RawWatchEvent, notify = true): void {
    // kb_suggestion is an approval prompt, not a diagnostic event — handle it on
    // the raw payload before normalization (which only models analysis events).
    // Surfaced inline by the host (status-bar item + QuickPick), never a popup.
    if ((raw as { type?: string }).type === "kb_suggestion") {
      if (notify) {
        const payload = raw as Record<string, unknown>;
        const key = `kb_suggestion:${payload.language ?? ""}:${payload.pattern ?? ""}`;
        if (this.shouldNotify(key, String(payload.count ?? 0))) {
          this.onKbSuggestion?.(payload);
        }
      }
      return;
    }

    const event = normalizeWatchEvent(raw);

    if (event.type === "analysis_result") {
      const kind = event.isDependent
        ? `impact-check (triggered by ${event.triggeredBy?.split(/[/\\]/).pop() ?? "edit"})`
        : "analysis";
      this.log(
        `${kind}: issues=${event.issues.length}, fixes=${event.fixes.length}, file=${event.fileName || ""}, filePath=${event.filePath || "(none)"}`
      );
    }

    if (event.type === "diagnostics_update") {
      this.log(
        `Diagnostics update: issues=${event.issues.length}, filePath=${event.filePath || "(none)"}`
      );
    }

    this.state.addEvent(event);
    this.applyDiagnostics(event);

    if (event.type === "analysis_started" && event.filePath) {
      this.inlineManager?.setAnalyzing(event.filePath);
    }

    if (event.type === "analysis_result" || event.type === "diagnostics_update") {
      this.inlineManager?.handleEvent(event);
    }

    // ── Inline signals (replace the old test-gap / dependency-impact popups) ──
    // These arrive right after the analysis_result for the same file, so the
    // inline manager has already cleared the previous ones.
    if (event.type === "test_gap" && event.filePath) {
      this.inlineManager?.setTestGap(event.filePath, event.message);
    }

    if (
      event.type === "dependency_impact" &&
      event.filePath &&
      event.impactedFiles.length > 0
    ) {
      this.inlineManager?.setImpact(event.filePath, event.impactedFiles, event.risk ?? "low");
    }

    if (event.type === "file_deleted" && event.filePath) {
      this.inlineManager?.clearFile(event.filePath);
    }

    // Forward to the host (status bar, tree, Problems-panel impact diagnostics).
    // All user-facing surfaces are inline now — no toast/popup is raised.
    this.onWatchEvent?.(event);

    this.log(`Watch event: ${event.type} — ${event.message}`);
  }

  /**
   * Returns true only when the toast content for `key` differs from the last
   * one shown. Identical repeated state stays silent; a new/changed state
   * always notifies. This replaces wall-clock throttling, which made
   * notifications feel "missing" during active editing.
   */
  private shouldNotify(key: string, signature: string): boolean {
    if (this.lastNotifySignature.get(key) === signature) return false;
    this.lastNotifySignature.set(key, signature);
    return true;
  }

  private applyDiagnostics(event: NormalizedWatchEvent): void {
    if (
      (event.type === "analysis_result" || event.type === "diagnostics_update") &&
      event.filePath
    ) {
      this.diagnostics.setFileIssues(event.filePath, event.issues);
    }

    if (event.type === "file_deleted" && event.filePath) {
      this.diagnostics.clearFile(event.filePath);
    }
  }



  private async openFileAtIssue(event: NormalizedWatchEvent): Promise<void> {
    if (!event.filePath) {
      return;
    }

    const uri = vscode.Uri.file(event.filePath);
    const doc = await vscode.workspace.openTextDocument(uri);
    const editor = await vscode.window.showTextDocument(doc);

    const firstIssue = event.issues[0];
    const line = Math.max((firstIssue?.line || 1) - 1, 0);
    const column = Math.max((firstIssue?.column || 1) - 1, 0);
    const pos = new vscode.Position(line, column);

    editor.selection = new vscode.Selection(pos, pos);
    editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
  }

  private log(message: string): void {
    const ts = new Date().toLocaleTimeString();
    this.output.appendLine(`[${ts}] ${message}`);
    console.log(`[CodeAuditor Watch] ${message}`);
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}