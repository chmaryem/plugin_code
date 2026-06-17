import * as vscode from "vscode";
import { WatchIssue, WatchSeverity } from "./WatchEventTypes";

function toDiagnosticSeverity(severity: WatchSeverity): vscode.DiagnosticSeverity {
  switch (severity) {
    case "critical":
    case "error":
      return vscode.DiagnosticSeverity.Error;
    case "warning":
      return vscode.DiagnosticSeverity.Warning;
    default:
      return vscode.DiagnosticSeverity.Information;
  }
}

function buildMessage(issue: WatchIssue): string {
  const parts = [issue.message || issue.title];

  if (issue.suggestion) {
    parts.push(`Suggestion: ${issue.suggestion}`);
  }

  if (issue.rule) {
    parts.push(`Rule: ${issue.rule}`);
  }

  return parts.join("\n\n");
}

export class WatchDiagnostics {
  private readonly collection: vscode.DiagnosticCollection;

  constructor() {
    this.collection = vscode.languages.createDiagnosticCollection("code-auditor");
  }

  public setFileIssues(filePath: string, issues: WatchIssue[]): void {
    const uri = vscode.Uri.file(filePath);

    const diagnostics = issues.map((issue) => {
      const line = Math.max((issue.line || 1) - 1, 0);
      const column = Math.max((issue.column || 1) - 1, 0);

      const range = new vscode.Range(
        new vscode.Position(line, column),
        new vscode.Position(line, Math.max(column + 1, 1))
      );

      const diagnostic = new vscode.Diagnostic(
        range,
        buildMessage(issue),
        toDiagnosticSeverity(issue.severity)
      );

      diagnostic.source = "Code Auditor";
      diagnostic.code = issue.rule || "code-auditor";

      return diagnostic;
    });

    this.collection.set(uri, diagnostics);
  }

  public clearFile(filePath: string): void {
    this.collection.delete(vscode.Uri.file(filePath));
  }

  public clearAll(): void {
    this.collection.clear();
  }

  public dispose(): void {
    this.collection.dispose();
  }
}