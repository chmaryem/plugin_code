import * as vscode from "vscode";
import { AnalysisResult, IssueDiagnostic } from "./backendClient";

export interface CodeAuditorDiagnosticData {
  filePath: string;
  issue: IssueDiagnostic;
}

export class DiagnosticsManager {
  private readonly collection: vscode.DiagnosticCollection;
  private readonly issueDataByDiagnosticKey = new Map<string, CodeAuditorDiagnosticData>();

  constructor() {
    this.collection = vscode.languages.createDiagnosticCollection("code-auditor");
  }

  public updateFromResult(result: AnalysisResult): void {
    if (!result.file_path) {
      return;
    }

    const uri = vscode.Uri.file(result.file_path);
    const diagnostics = result.issues.map((issue, index) =>
      this.toDiagnostic(result.file_path, issue, index)
    );

    this.collection.set(uri, diagnostics);
  }

  public clearFile(filePath: string): void {
    this.collection.delete(vscode.Uri.file(filePath));
  }

  public clearAll(): void {
    this.collection.clear();
    this.issueDataByDiagnosticKey.clear();
  }

  public getIssueData(diagnostic: vscode.Diagnostic): CodeAuditorDiagnosticData | undefined {
    const key = this.getDiagnosticKey(diagnostic);
    return this.issueDataByDiagnosticKey.get(key);
  }

  public dispose(): void {
    this.collection.dispose();
    this.issueDataByDiagnosticKey.clear();
  }

  private toDiagnostic(
    filePath: string,
    issue: IssueDiagnostic,
    index: number
  ): vscode.Diagnostic {
    const line = Math.max((issue.line ?? 1) - 1, 0);
    const column = Math.max((issue.column ?? 1) - 1, 0);

    const range = new vscode.Range(
      new vscode.Position(line, column),
      new vscode.Position(line, Math.max(column + 1, 1))
    );

    const diagnostic = new vscode.Diagnostic(
      range,
      this.buildMessage(issue),
      this.toSeverity(issue.severity)
    );

    diagnostic.source = "Code Auditor";
    diagnostic.code = issue.source || `code-auditor-${index + 1}`;

    const key = this.getDiagnosticKey(diagnostic);
    this.issueDataByDiagnosticKey.set(key, {
      filePath,
      issue,
    });

    return diagnostic;
  }

  private buildMessage(issue: IssueDiagnostic): string {
    const parts = [issue.message || "Code Auditor issue"];

    if (issue.suggestion) {
      parts.push(`Suggestion: ${issue.suggestion}`);
    }

    if (issue.source) {
      parts.push(`Source: ${issue.source}`);
    }

    return parts.join("\n\n");
  }

  private toSeverity(severity: string): vscode.DiagnosticSeverity {
    const normalized = severity.toLowerCase();

    if (normalized === "critical" || normalized === "error" || normalized === "high") {
      return vscode.DiagnosticSeverity.Error;
    }

    if (normalized === "warning" || normalized === "warn" || normalized === "medium") {
      return vscode.DiagnosticSeverity.Warning;
    }

    if (normalized === "hint") {
      return vscode.DiagnosticSeverity.Hint;
    }

    return vscode.DiagnosticSeverity.Information;
  }

  private getDiagnosticKey(diagnostic: vscode.Diagnostic): string {
    return [
      diagnostic.source || "",
      String(diagnostic.code || ""),
      diagnostic.message,
      diagnostic.range.start.line,
      diagnostic.range.start.character,
    ].join("::");
  }
}