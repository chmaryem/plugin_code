import * as vscode from "vscode";

export interface HealthResponse {
  status: string;
  version: string;
  services: Record<string, boolean | number | string | string[]>;
}

export interface IssueDiagnostic {
  severity: string;
  message: string;
  line: number | null;
  column: number | null;
  source: string;
  code_snippet: string;
  suggestion: string | null;
  confidence?: number;    
  kg_matched?: boolean; 
  rag_docs?: number;    
}

export interface FixSuggestion {
  location: string;
  current_code: string;
  fixed_code: string;
  explanation: string;
  applicable?: boolean;
}

export interface AnalysisResult {
  file_path: string;
  language: string;
  score: number;
  strategy: string;
  issues: IssueDiagnostic[];
  fixes: FixSuggestion[];
  elapsed_seconds: number;
  rag_docs_used: number;
  raw_analysis: string;
  strategy_reason?: string;    
  impacted_files?: string[];     
  related_test_files?: string[]; 
}

export interface ServerStats {
  server: {
    uptime_seconds: number;
    version?: string;
    ws_clients: number;
    watch_projects?: number;
    watcher_running?: boolean;
  };
  watch?: {
    total_analyzed: number;
    total_skipped: number;
    projects: string[];
  };
  services?: Record<string, boolean>;
  engine?: Record<string, number>;
  results_cached?: number;
}

export interface WatchStatus {
  is_running: boolean;
  project_path: string;
  files_processed: number;
  stats: Record<string, unknown>;
}

export interface WatchStartResponse {
  status: "started" | "already_running" | "stopped" | "not_running" | string;
  project_path?: string;
  files_analyzed?: number;
}

export interface LatestWatchEventsResponse {
  has_data: boolean;
  project_path?: string;
  file_path?: string;
  timestamp?: number;
  events: unknown[];
}

export interface TestGapFileResult {
  file_path: string;
  language: string;
  has_test: boolean;
  test_file: string | null;
  coverage_ratio: number;
  untested_entities: string[];
  tested_entities: string[];
  framework: string | null;
  reason: string;
}

export interface ScanProjectTestsResponse {
  project_path: string;
  files: TestGapFileResult[];
}


export interface ChatResponse {
  response: string;
  session_id: string;
  intent: string;
  target_file: string;
  generated_code: string;
  code_blocks: Array<{ lang: string; code: string }>;
  suggested_files: string[];
  generation_valid: boolean;
  generation_errors: string[];
  elapsed_seconds: number;
}

export interface ChatHistoryResponse {
  session_id: string;
  turns: Array<{
    role: string;
    content: string;
    metadata?: Record<string, unknown>;
  }>;
  turn_count: number;
}

export interface ChatStreamEvent {
  type: "status" | "plan" | "token" | "code" | "done" | "error";
  content?: string;
  session_id?: string;
  intent?: string;
  target_file?: string;
  elapsed?: number;
  [key: string]: unknown;
}

export interface StreamChatHandlers {
  onStatus?: (content: string) => void;
  onToken?: (token: string) => void;
  onPlan?: (event: ChatStreamEvent) => void;
  onCode?: (code: string) => void;
  onDone?: (event: ChatStreamEvent) => void;
  onError?: (message: string) => void;
}

export interface EditorChatContext {
  cursorLine?: number;
  activeFunction?: string;
  selectedText?: string;
  visibleRange?: [number, number];
  language?: string;
}

export interface TestCaseResultDTO {
  name:   string;
  status: string;               // "pass" | "fail" | "skip"
  error?: string | null;
}

export interface GenerateTestsResponse {
  test_file: string;
  test_code: string;
  framework: string;
  rag_docs_used: number;
  validated: boolean;
  incremental: boolean;
  error: string;
  run_success: boolean | null;
  run_error_summary: string | null;
  cached: boolean;
  test_results?: TestCaseResultDTO[];
}

export interface RunTestsResponse {
  test_file: string;
  run_success: boolean;
  run_error_summary: string | null;
  duration_seconds: number;
  error: string;
  test_results?: TestCaseResultDTO[];
}

export interface ApplyPatchRequest {
  project_path: string;
  file_path: string;
  patch?: string;
  fixed_code?: string;
  dry_run?: boolean;
}


export interface GitResponse {
  response: string;
  intent: string;
  confidence: number;
  safe_mode: boolean;
  elapsed_seconds: number;
  session_snapshot: Record<string, unknown>;
  branch_report: Record<string, unknown>;
  commit_message: string;
  changes: Record<string, unknown>;
  conflict_report: Record<string, unknown>;
  pr_report: Record<string, unknown>;
  readiness_report: Record<string, unknown>;
  secret_scan_report: Record<string, unknown>;
  commit_lint_report: Record<string, unknown>;
  test_impact_report: Record<string, unknown>;
  cross_pr_report: Record<string, unknown>;
  pr_description: Record<string, unknown>;
  errors: string[];
}

export interface CommitReadinessCheck {
  id:       string; 
  state:    "ok" | "warn" | "error" | "skipped";
  summary:  string;
  blocking: boolean;
  detail:   Record<string, unknown>;
}

export interface CommitReadinessReport {
  score:         number;
  verdict:       "READY" | "WARN" | "BLOCKED";
  blockers:      string[];
  warnings:      string[];
  branch:        string;
  staged_files:  Array<{ path: string; status: string }>;
  staged_count:  number;
  lines_added:   number;
  lines_removed: number;
  checks:        Record<string, CommitReadinessCheck>;
  success:       boolean;
  error:         string | null;
}

export class BackendClient {
  private baseUrl: string;
  private outputChannel: vscode.OutputChannel;

  constructor(serverUrl: string) {
    this.baseUrl = serverUrl.replace(/\/$/, "");
    this.outputChannel = vscode.window.createOutputChannel("Code Auditor Backend");
  }

  public getServerUrl(): string {
    return this.baseUrl;
  }

  public setServerUrl(serverUrl: string): void {
    this.baseUrl = serverUrl.replace(/\/$/, "");
  }

  private getToken?: () => Promise<string | undefined>;
  private onRefresh?: () => Promise<boolean>;

  /** Wire the extension's AuthManager so every request carries a Bearer token. */
  public setAuthProvider(
    getToken: () => Promise<string | undefined>,
    onRefresh?: () => Promise<boolean>
  ): void {
    this.getToken = getToken;
    this.onRefresh = onRefresh;
  }

  /** Current access token (used by the WebSocket handshake). */
  public async getAccessToken(): Promise<string | undefined> {
    return this.getToken ? this.getToken() : undefined;
  }

  async checkHealth(): Promise<HealthResponse | null> {
    try {
      return await this.get<HealthResponse>("/health");
    } catch {
      return null;
    }
  }

  async waitForReady(maxWaitMs: number = 60000): Promise<boolean> {
    const start = Date.now();
    const interval = 2000;

    while (Date.now() - start < maxWaitMs) {
      const health = await this.checkHealth();

      if (health?.status === "ready") {
        this.log(`Serveur prêt (v${health.version})`);
        return true;
      }

      if (health) {
        this.log("Serveur en initialisation...");
      }

      await this.sleep(interval);
    }

    this.log("Timeout — le serveur n'a pas atteint le statut 'ready'");
    return false;
  }

  async analyzeFile(filePath: string, projectPath: string = "."): Promise<AnalysisResult> {
    return this.post<AnalysisResult>("/analyze/file", {
      file_path: filePath,
      project_path: projectPath,
    });
  }

  async analyzeProject(projectPath: string, maxFiles: number = 10): Promise<unknown> {
    return this.post("/analyze/project", {
      project_path: projectPath,
      max_files: maxFiles,
    });
  }

  async scanProjectTests(projectPath: string, maxFiles: number = 500): Promise<ScanProjectTestsResponse> {
    return this.post<ScanProjectTestsResponse>("/tests/scan-project", {
      project_path: projectPath,
      max_files: maxFiles,
    });
  }

  async startWatch(projectPath: string): Promise<WatchStartResponse> {
    return this.post<WatchStartResponse>("/watch/start", {
      project_path: projectPath,
    });
  }

  async stopWatch(projectPath: string): Promise<WatchStartResponse> {
    return this.post<WatchStartResponse>("/watch/stop", {
      project_path: projectPath,
    });
  }

  async getWatchStatus(): Promise<WatchStatus> {
    return this.get<WatchStatus>("/watch/status");
  }

  async getLatestWatchEvents(projectPath = ""): Promise<LatestWatchEventsResponse> {
    const query = projectPath ? `?project_path=${encodeURIComponent(projectPath)}` : "";
    return this.get<LatestWatchEventsResponse>(`/watch/events/latest${query}`);
  }

  async gitStatus(projectPath: string): Promise<unknown> {
    return this.post("/api/git/status", {
      project_path: projectPath,
    });
  }

  async gitBranch(projectPath: string, branch: string, base: string = "main"): Promise<unknown> {
    return this.post("/api/git/branch", {
      project_path: projectPath,
      branch,
      base,
    });
  }

  async generateCommitMessage(projectPath: string): Promise<unknown> {
    return this.post("/api/git/commit-msg", {
      project_path: projectPath,
    });
  }

  // ── Smart Git — extended surface (mirrors api/git_router.py) ─────────────────
  // SmartGitGraph is safe by default: never merges, pushes, or writes conflicts.

  /** Dry-run merge-conflict resolution (no disk write). */
  async gitConflicts(projectPath: string): Promise<GitResponse> {
    return this.post("/api/git/conflicts", { project_path: projectPath });
  }

  /** F1 — scan staged files for secrets/credentials (local, 0 LLM, blocking). */
  async scanSecrets(projectPath: string): Promise<GitResponse> {
    return this.post("/api/git/secret-scan", { project_path: projectPath });
  }

  /** F3 — validate a commit message against Conventional Commits (local, 0 LLM). */
  async lintCommit(projectPath: string, commitMessage = ""): Promise<GitResponse> {
    return this.post("/api/git/commit-lint", {
      project_path: projectPath,
      commit_message: commitMessage,
    });
  }

  /** F4 — find test files impacted by changes + coverage gaps (local, 0 LLM). */
  async testImpact(projectPath: string, changedFiles: string[] = []): Promise<GitResponse> {
    return this.post("/api/git/test-impact", {
      project_path: projectPath,
      changed_files: changedFiles,
    });
  }


  async commitReadiness(
    projectPath: string,
    commitMessage = "",
  ): Promise<GitResponse> {
    return this.post("/api/git/commit-readiness", {
      project_path:   projectPath,
      commit_message: commitMessage,
    });
  }

  async generateTests(
    filePath: string,
    projectPath: string = "",
    write: boolean = false,
    incremental: boolean = false
  ): Promise<GenerateTestsResponse> {
    return this.post<GenerateTestsResponse>("/generate-tests", {
      file_path: filePath,
      project_path: projectPath,
      write,
      incremental,
    });
  }


  async runTests(
    testFile: string,
    projectPath: string = "",
    language: string = "python",
  ): Promise<RunTestsResponse> {
    return this.post<RunTestsResponse>("/run-tests", {
      test_file: testFile,
      project_path: projectPath,
      language,
    });
  }

  async gitHookStatus(projectPath: string): Promise<{ installed: boolean }> {
    const params = new URLSearchParams({ project_path: projectPath });
    return this.get<{ installed: boolean }>(`/api/git/hook/status?${params}`);
  }

  async installGitHook(projectPath: string): Promise<{ success: boolean; message: string }> {
    return this.post("/api/git/hook/install", { project_path: projectPath });
  }

  async uninstallGitHook(projectPath: string): Promise<{ success: boolean; message: string }> {
    return this.post("/api/git/hook/uninstall", { project_path: projectPath });
  }

  /** Approve a learned KB rule suggested by the watch (pending → active KB). */
  async approveKbRule(language: string, pattern: string): Promise<unknown> {
    return this.post("/api/kb/approve", { language, pattern });
  }

  /** Reject a learned KB rule suggested by the watch (discard the pending rule). */
  async rejectKbRule(language: string, pattern: string): Promise<unknown> {
    return this.post("/api/kb/reject", { language, pattern });
  }

  // ── Issue Actions — apply lifecycle + history ──────────────────────────────

  /** Capture file content BEFORE apply. Must be called before WorkspaceEdit. */
  async createPatchSnapshot(payload: {
    issue_id:       string;
    patch_id:       string;
    file_path:      string;
    content_before: string;
    workspace_id?:  string;
  }): Promise<{ id: string; patch_id: string }> {
    return this.post("/api/issue-actions/snapshot", payload);
  }

  /** Fill content_after once WorkspaceEdit has succeeded. */
  async fillSnapshotAfter(patchId: string, contentAfter: string): Promise<void> {
    await this.post(`/api/issue-actions/snapshot/${patchId}/after`, { content_after: contentAfter });
  }

  /** Append an action event to the issue timeline in PostgreSQL. */
  async recordIssueAction(payload: {
    issue_id:                 string;
    file_path:                string;
    action:                   string;
    patch_id?:                string;
    previous_status?:         string;
    next_status?:             string;
    file_version_before_hash?: string;
    patch_summary?:           string;
    workspace_id?:            string;
    metadata?:                Record<string, unknown>;
  }): Promise<void> {
    await this.post("/api/issue-actions/event", payload);
  }

  /** Re-scan the file and verify whether the issue still exists. */
  async verifyIssueFix(payload: {
    issue_id:     string;
    file_path:    string;
    patch_id:     string;
    project_path: string;
    workspace_id?: string;
  }): Promise<{ status: "fixed" | "open" | "failed"; issues: unknown[]; error: string | null }> {
    return this.post("/api/issue-actions/verify", payload);
  }

  /** Restore the file to its pre-patch state using the stored snapshot. */
  async undoIssuePatch(patchId: string): Promise<{ status: string; message: string }> {
    return this.post(`/api/issue-actions/undo/${patchId}`, {});
  }

  /** Return the chronological action timeline for a single issue. */
  async getIssueHistory(issueId: string): Promise<{ events: Array<Record<string, unknown>> }> {
    return this.get(`/api/issue-actions/history/${encodeURIComponent(issueId)}`);
  }

  /** List all KB rules staged for human approval (pending/ directories). */
  async listKbPending(): Promise<{ rules: Array<{ pattern: string; language: string; severity: string; preview: string }> }> {
    return this.get<{ rules: Array<{ pattern: string; language: string; severity: string; preview: string }> }>("/api/kb/pending");
  }

  async getStats(): Promise<ServerStats> {
    return this.get<ServerStats>("/stats");
  }

  // ── Extension chat history (PostgreSQL — separate from dashboard) ─────────

  /** Upsert a chat session and replace all its messages in one call. */
  async syncExtensionChat(
    sessionId: string,
    title: string,
    workspace: string,
    messages: Array<{ role: string; text: string; timestamp?: number; contextFile?: string }>
  ): Promise<void> {
    await this.post("/api/extension/chat/sync", {
      session_id: sessionId,
      title,
      workspace,
      messages,
    });
  }

  /** List extension chat sessions for the authenticated user. */
  async getExtensionChatSessions(): Promise<Array<{
    session_id: string;
    title: string;
    workspace: string | null;
    message_count: number;
    created_at: string;
    updated_at: string;
  }>> {
    return this.get("/api/extension/chat/sessions");
  }

  /** Load messages for a specific extension chat session. */
  async getExtensionChatSession(sessionId: string): Promise<{
    session_id: string;
    title: string;
    messages: Array<{ role: string; text: string; timestamp: number | null; context_file: string | null }>;
  }> {
    return this.get(`/api/extension/chat/sessions/${encodeURIComponent(sessionId)}`);
  }

  /** Upsert session + append a single message (efficient, no full-replace). */
  async appendExtensionChatMessage(
    sessionId:   string,
    title:       string,
    workspace:   string,
    message:     { role: string; text: string; timestamp?: number; contextFile?: string }
  ): Promise<void> {
    await this.post("/api/extension/chat/messages", {
      session_id: sessionId,
      title,
      workspace,
      message,
    });
  }

  /** Rename an extension chat session title. */
  async renameExtensionChatSession(sessionId: string, title: string): Promise<void> {
    await this.patch(`/api/extension/chat/sessions/${encodeURIComponent(sessionId)}`, { title });
  }

  /** Delete an extension chat session and its messages (with JWT retry). */
  async deleteExtensionChatSession(sessionId: string): Promise<void> {
    await this.delete(`/api/extension/chat/sessions/${encodeURIComponent(sessionId)}`);
  }

  async getAllResults(): Promise<Record<string, AnalysisResult>> {
    return this.get("/results");
  }

  async chat(
    message: string,
    projectPath: string,
    sessionId = "",
    targetFile = "",
    context: EditorChatContext = {}
  ): Promise<ChatResponse> {
    return this.post("/api/chat", {
      message,
      project_path: projectPath,
      session_id: sessionId,
      target_file: targetFile,
      cursor_line: context.cursorLine || 0,
      active_function: context.activeFunction || "",
      selected_text: context.selectedText || "",
      visible_range: context.visibleRange || [0, 0],
      language: context.language || "",
    });
  }

  async completeFunction(
    functionName: string,
    filePath: string,
    projectPath: string,
    sessionId = "",
    language = ""
  ): Promise<ChatResponse> {
    return this.post("/api/chat/complete", {
      function_name: functionName,
      file_path: filePath,
      project_path: projectPath,
      session_id: sessionId,
      language,
    });
  }

  async generateClass(
    className: string,
    language: string,
    projectPath: string,
    sessionId = "",
    description = ""
  ): Promise<ChatResponse> {
    return this.post("/api/chat/generate", {
      class_name: className,
      language,
      project_path: projectPath,
      session_id: sessionId,
      description,
      write_to_disk: false,
    });
  }

  async applyPatch(request: ApplyPatchRequest): Promise<unknown> {
    return this.post("/api/chat/apply", request);
  }

  async getChatHistory(sessionId: string): Promise<ChatHistoryResponse> {
    return this.get(`/api/chat/history/${sessionId}`);
  }

  async streamChat(
    message: string,
    projectPath: string,
    sessionId = "",
    targetFile = "",
    handlers: StreamChatHandlers = {},
    context: EditorChatContext = {},
    signal?: AbortSignal
  ): Promise<void> {
    const url = `${this.baseUrl}/api/chat/stream`;

    const token = this.getToken ? await this.getToken() : undefined;
    const resp = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      signal,
      body: JSON.stringify({
        message,
        project_path: projectPath,
        session_id: sessionId,
        target_file: targetFile,
        cursor_line: context.cursorLine || 0,
        active_function: context.activeFunction || "",
        selected_text: context.selectedText || "",
        visible_range: context.visibleRange || [0, 0],
        language: context.language || "",
      }),
    });

    if (!resp.ok) {
      const text = await resp.text();
      throw new Error(`POST /api/chat/stream → ${resp.status}: ${text}`);
    }

    if (!resp.body) {
      throw new Error("Streaming response body is empty.");
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder("utf-8");

    let buffer = "";

    while (true) {
      const { value, done } = await reader.read();

      if (done) {
        break;
      }

      buffer += decoder.decode(value, { stream: true });

      const events = buffer.split("\n\n");
      buffer = events.pop() || "";

      for (const rawEvent of events) {
        const line = rawEvent
          .split("\n")
          .find((l) => l.startsWith("data:"));

        if (!line) {
          continue;
        }

        const jsonText = line.replace(/^data:\s*/, "").trim();

        if (!jsonText) {
          continue;
        }

        let event: ChatStreamEvent;

        try {
          event = JSON.parse(jsonText);
        } catch {
          this.log(`Erreur parsing SSE: ${jsonText}`);
          continue;
        }

        switch (event.type) {
          case "status":
            handlers.onStatus?.(String(event.content || ""));
            break;
          case "plan":
            handlers.onPlan?.(event);
            break;
          case "token":
            handlers.onToken?.(String(event.content || ""));
            break;
          case "code":
            handlers.onCode?.(String(event.content || ""));
            break;
          case "done":
            handlers.onDone?.(event);
            break;
          case "error":
            handlers.onError?.(String(event.content || "Unknown streaming error"));
            break;
          default:
            this.log(`SSE event inconnu: ${JSON.stringify(event)}`);
        }
      }
    }
  }
  async hardenStart(
    req: {
      file_path:      string;
      project_path:   string;
      language:       string;
      goal_score?:    number;
      max_iterations?: number;
      mode?:          string;
      session_id?:    string;
    },
    onEvent: (event: Record<string, unknown>) => void
  ): Promise<() => void> {
    return this.streamHarden("/api/harden/start", req, onEvent);
  }
  async hardenContinue(
    req: { session_id: string; decision: "keep" | "reject" | "skip" },
    onEvent: (event: Record<string, unknown>) => void
  ): Promise<() => void> {
    return this.streamHarden("/api/harden/continue", req, onEvent);
  }
  private async streamHarden(
    path:    string,
    body:    Record<string, unknown>,
    onEvent: (event: Record<string, unknown>) => void
  ): Promise<() => void> {
    const controller = new AbortController();

    const run = async () => {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "Accept": "text/event-stream",
      };
      const token = this.getToken ? await this.getToken() : undefined;
      if (token) { headers.Authorization = `Bearer ${token}`; }

      const resp = await fetch(`${this.baseUrl}${path}`, {
        method:  "POST",
        headers,
        body:    JSON.stringify(body),
        signal:  controller.signal,
      });

      if (!resp.ok) {
        const text = await resp.text().catch(() => "");
        onEvent({ type: "error", content: `HTTP ${resp.status}: ${text}` });
        return;
      }

      if (!resp.body) {
        onEvent({ type: "error", content: "Empty response body" });
        return;
      }

      const reader  = resp.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let   buffer  = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const chunks = buffer.split("\n\n");
        buffer = chunks.pop() ?? "";

        for (const chunk of chunks) {
          const dataLine = chunk.split("\n").find((l) => l.startsWith("data:"));
          if (!dataLine) continue;
          const json = dataLine.replace(/^data:\s*/, "").trim();
          if (!json) continue;
          try {
            onEvent(JSON.parse(json) as Record<string, unknown>);
          } catch {
            this.log(`[harden] SSE parse error: ${json.slice(0, 80)}`);
          }
        }
      }
    };

    run().catch((e) => {
      if ((e as { name?: string }).name !== "AbortError") {
        this.log(`[harden] Stream error: ${e}`);
        onEvent({ type: "error", content: String(e) });
      }
    });

    return () => controller.abort();
  }

  private async get<T>(path: string): Promise<T> {
    return this.request<T>("GET", path);
  }

  private async post<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>("POST", path, body);
  }

  private async patch<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>("PATCH", path, body);
  }

  private async delete<T>(path: string): Promise<T> {
    return this.request<T>("DELETE", path);
  }

  private async request<T>(method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<T> {
    const url = `${this.baseUrl}${path}`;

    const send = async (): Promise<Response> => {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      const token = this.getToken ? await this.getToken() : undefined;
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      return fetch(url, {
        method,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    };

    let resp = await send();

    // One transparent refresh + retry on 401 (expired/rotated access token).
    if (resp.status === 401 && this.onRefresh) {
      const refreshed = await this.onRefresh();
      if (refreshed) {
        resp = await send();
      }
    }

    if (!resp.ok) {
      const text = await resp.text();
      throw new Error(`${method} ${path} → ${resp.status}: ${text}`);
    }

    return resp.json() as Promise<T>;
  }

  private log(message: string): void {
    const ts = new Date().toLocaleTimeString();
    this.outputChannel.appendLine(`[${ts}] ${message}`);
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  dispose(): void {
    this.outputChannel.dispose();
  }
}
