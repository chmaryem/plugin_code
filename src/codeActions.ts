import * as vscode from "vscode";
import { AnalysisResult, FixSuggestion } from "./backendClient";

interface StoredFix {
  filePath: string;
  fix: FixSuggestion;
}

export class CodeAuditorActionProvider implements vscode.CodeActionProvider {
  public static readonly providedCodeActionKinds = [
    vscode.CodeActionKind.QuickFix,
  ];

  private fixesByFile = new Map<string, StoredFix[]>();

  public updateFixes(result: AnalysisResult): void {
    const fixes = result.fixes || [];

    this.fixesByFile.set(
      result.file_path,
      fixes.map((fix) => ({
        filePath: result.file_path,
        fix,
      }))
    );
  }

  public clear(): void {
    this.fixesByFile.clear();
  }

  public dispose(): void {
    this.clear();
  }

  public provideCodeActions(
    document: vscode.TextDocument,
    range: vscode.Range,
    context: vscode.CodeActionContext
  ): vscode.ProviderResult<vscode.CodeAction[]> {
    const codeAuditorDiagnostics = context.diagnostics.filter(
      (diagnostic) => diagnostic.source === "Code Auditor"
    );

    if (codeAuditorDiagnostics.length === 0) {
      return [];
    }

    const actions: vscode.CodeAction[] = [];

    for (const diagnostic of codeAuditorDiagnostics) {
      actions.push(this.createExplainAction(document, diagnostic));
      actions.push(this.createPrepareFixAction(document, diagnostic));

      const storedFixes = this.fixesByFile.get(document.uri.fsPath) || [];

      for (const storedFix of storedFixes) {
        const action = this.createApplyFixAction(document, diagnostic, storedFix.fix);

        if (action) {
          actions.unshift(action);
        }
      }
    }

    // "Generate tests" is a FILE-level operation — add it once, not once per
    // diagnostic (which previously produced N identical entries in the lightbulb).
    actions.push(this.createGenerateTestsAction(document, codeAuditorDiagnostics[0]));

    return actions;
  }

  private createExplainAction(
    document: vscode.TextDocument,
    diagnostic: vscode.Diagnostic
  ): vscode.CodeAction {
    const action = new vscode.CodeAction(
      "Code Auditor: Explain this issue",
      vscode.CodeActionKind.QuickFix
    );

    action.diagnostics = [diagnostic];
    action.command = {
      command: "codeAuditor.explainDiagnostic",
      title: "Explain this issue",
      arguments: [document.uri.fsPath, diagnostic],
    };

    return action;
  }

  private createPrepareFixAction(
    document: vscode.TextDocument,
    diagnostic: vscode.Diagnostic
  ): vscode.CodeAction {
    const action = new vscode.CodeAction(
      "Code Auditor: Prepare fix with assistant",
      vscode.CodeActionKind.QuickFix
    );

    action.diagnostics = [diagnostic];
    action.isPreferred = true;
    action.command = {
      command: "codeAuditor.fixDiagnostic",
      title: "Prepare fix with assistant",
      arguments: [document.uri.fsPath, diagnostic],
    };

    return action;
  }

  private createGenerateTestsAction(
    document: vscode.TextDocument,
    diagnostic: vscode.Diagnostic
  ): vscode.CodeAction {
    const action = new vscode.CodeAction(
      "Code Auditor: Generate tests for this file",
      vscode.CodeActionKind.QuickFix
    );

    action.diagnostics = [diagnostic];
    action.command = {
      command: "codeAuditor.generateTestsForFile",
      title: "Generate tests",
      arguments: [document.uri.fsPath],
    };

    return action;
  }

  private createApplyFixAction(
    document: vscode.TextDocument,
    diagnostic: vscode.Diagnostic,
    fix: FixSuggestion
  ): vscode.CodeAction | null {
    if (!fix.current_code || !fix.fixed_code) {
      return null;
    }

    const fullText = document.getText();
    const startOffset = fullText.indexOf(fix.current_code);

    if (startOffset < 0) {
      return null;
    }

    const start = document.positionAt(startOffset);
    const end = document.positionAt(startOffset + fix.current_code.length);
    const edit = new vscode.WorkspaceEdit();

    edit.replace(document.uri, new vscode.Range(start, end), fix.fixed_code);

    const title = fix.explanation
      ? `Code Auditor: Apply suggested fix — ${fix.explanation.slice(0, 80)}`
      : "Code Auditor: Apply suggested fix";

    const action = new vscode.CodeAction(title, vscode.CodeActionKind.QuickFix);
    action.diagnostics = [diagnostic];
    action.edit = edit;
    action.isPreferred = true;

    return action;
  }
}