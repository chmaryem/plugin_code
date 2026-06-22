import * as vscode from "vscode";
import { authHeaders } from "../auth/authBridge";

interface BackendDiagnostic {
  message: string;
  severity: number;
  code?: string;
  source?: string;
  line?: number | null;
  suggestion?: string;
  rule?: string;
  range?: {
    start_line: number;
    start_char: number;
    end_line: number;
    end_char: number;
  } | null;
}

interface DiagnosticsResponse {
  file_path: string;
  language: string;
  diagnostics: BackendDiagnostic[];
  from_cache: boolean;
  analyzed_at?: number;
  elapsed_ms?: number;
}

interface DiagnosticsUpdateMessage {
  type: "diagnostics_update";
  file_path: string;
  file?: string;
  language?: string;
  diagnostics: BackendDiagnostic[];
  timestamp?: number;
}

export class DiagnosticsProvider implements vscode.Disposable {
  private readonly collection = vscode.languages.createDiagnosticCollection("Code Auditor");
  private readonly disposables: vscode.Disposable[] = [];
  private readonly output = vscode.window.createOutputChannel("Code Auditor Diagnostics");

  constructor(private readonly backendUrl: string) {}

  activate(): void {
    this.disposables.push(
      vscode.workspace.onDidOpenTextDocument((doc) => {
        void this.refreshDocument(doc);
      })
    );

    this.disposables.push(
      vscode.workspace.onDidSaveTextDocument((doc) => {
        void this.refreshDocument(doc);
      })
    );

    this.disposables.push(
      vscode.window.onDidChangeActiveTextEditor((editor) => {
        if (editor) {
          void this.refreshDocument(editor.document);
        }
      })
    );

    if (vscode.window.activeTextEditor) {
      void this.refreshDocument(vscode.window.activeTextEditor.document);
    }

    this.log("DiagnosticsProvider activated");
  }

  async refreshDocument(document: vscode.TextDocument): Promise<void> {
    if (!this.shouldHandle(document)) {
      return;
    }

    // Skip if not authenticated — avoids flooding the backend console with 401s.
    const headers = await authHeaders();
    if (!headers.Authorization) {
      return;
    }

    try {
      const url =
        `${this.backendUrl}/api/diagnostics` +
        `?file=${encodeURIComponent(document.uri.fsPath)}` +
        `&project=${encodeURIComponent(this.getProjectPath())}` +
        `&analyze_if_missing=false`;

      const response = await fetch(url, { headers });

      if (!response.ok) {
        this.log(`GET /api/diagnostics failed: ${response.status}`);
        return;
      }

      const data = (await response.json()) as DiagnosticsResponse;

      this.setDiagnostics(document.uri, data.diagnostics || []);
      this.log(
        `Diagnostics refreshed: ${document.fileName} (${data.diagnostics?.length || 0})`
      );
    } catch (error) {
      this.log(`refreshDocument failed: ${this.errorMessage(error)}`);
    }
  }

  handleWsEvent(message: DiagnosticsUpdateMessage): void {
    if (!message || message.type !== "diagnostics_update") {
      return;
    }

    if (!message.file_path) {
      return;
    }

    const uri = vscode.Uri.file(message.file_path);
    this.setDiagnostics(uri, message.diagnostics || []);

    this.log(
      `WS diagnostics_update: ${message.file_path} (${message.diagnostics?.length || 0})`
    );
  }

  clearFile(filePath: string): void {
    this.collection.delete(vscode.Uri.file(filePath));
  }

  clearAll(): void {
    this.collection.clear();
  }

  dispose(): void {
    this.collection.dispose();
    this.output.dispose();

    while (this.disposables.length) {
      this.disposables.pop()?.dispose();
    }
  }

  private setDiagnostics(uri: vscode.Uri, items: BackendDiagnostic[]): void {
    const diagnostics = items.map((item) => this.toVsCodeDiagnostic(item));
    this.collection.set(uri, diagnostics);
  }

  private toVsCodeDiagnostic(item: BackendDiagnostic): vscode.Diagnostic {
    const range = this.toRange(item);

    const diagnostic = new vscode.Diagnostic(
      range,
      item.message || "Code Auditor diagnostic",
      this.toSeverity(item.severity)
    );

    diagnostic.source = item.source || "Code Auditor";
    diagnostic.code = item.code || item.rule || "code-auditor";

    if (item.suggestion) {
      diagnostic.message = `${diagnostic.message}\nSuggestion: ${item.suggestion}`;
    }

    return diagnostic;
  }

  private toRange(item: BackendDiagnostic): vscode.Range {
    if (item.range) {
      return new vscode.Range(
        Math.max(0, item.range.start_line),
        Math.max(0, item.range.start_char),
        Math.max(0, item.range.end_line),
        Math.max(0, item.range.end_char)
      );
    }

    const line = Math.max(0, (item.line || 1) - 1);

    return new vscode.Range(line, 0, line, 999);
  }

  private toSeverity(value: number): vscode.DiagnosticSeverity {
    if (value === 0) {
      return vscode.DiagnosticSeverity.Error;
    }

    if (value === 1) {
      return vscode.DiagnosticSeverity.Warning;
    }

    if (value === 2) {
      return vscode.DiagnosticSeverity.Information;
    }

    return vscode.DiagnosticSeverity.Hint;
  }

  private shouldHandle(document: vscode.TextDocument): boolean {
    if (document.uri.scheme !== "file") {
      return false;
    }

    const supported = new Set([
      "python",
      "java",
      "javascript",
      "typescript",
      "typescriptreact",
      "javascriptreact",
      "go",
      "rust",
      "csharp",
    ]);

    return supported.has(document.languageId);
  }

  private getProjectPath(): string {
    return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || ".";
  }

  private log(message: string): void {
    const ts = new Date().toLocaleTimeString();
    this.output.appendLine(`[${ts}] ${message}`);
    console.log(`[CodeAuditor Diagnostics] ${message}`);
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}