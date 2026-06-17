import * as vscode from "vscode";
import { authHeaders } from "../auth/authBridge";

interface TextRange {
  start_line: number;
  start_char: number;
  end_line: number;
  end_char: number;
}

interface BackendCodeActionItem {
  title: string;
  kind: string;
  is_preferred: boolean;
  edit_type: string;
  edit_range?: TextRange | null;
  new_text?: string;
  workspace_edit?: Record<string, unknown>;
  fixes_diagnostic?: string;
  command?: string;
  command_args?: unknown[];
}

interface CodeActionsResponse {
  actions: BackendCodeActionItem[];
  total: number;
  elapsed_ms: number;
  from_cache?: boolean;
}

export class CodeActionsProvider implements vscode.CodeActionProvider {
  public static readonly PROVIDED_KINDS = [
    vscode.CodeActionKind.QuickFix,
    vscode.CodeActionKind.Refactor,
    vscode.CodeActionKind.RefactorExtract,
    vscode.CodeActionKind.RefactorRewrite,
    vscode.CodeActionKind.Source,
  ];

  constructor(
    private readonly backendUrl: string,
    private readonly projectPath: string
  ) {}

  async provideCodeActions(
    document: vscode.TextDocument,
    range: vscode.Range,
    context: vscode.CodeActionContext
  ): Promise<vscode.CodeAction[]> {
    if (!this.shouldHandle(document)) {
      return [];
    }

    const actions: vscode.CodeAction[] = [];

    try {
      const diagnostics = context.diagnostics.filter(
        (diag) => diag.source === "Code Auditor"
      );

      if (diagnostics.length > 0) {
        const quickFixes = await this.fetchQuickFixes(document, diagnostics);
        actions.push(...quickFixes);
      }

      if (
        context.triggerKind === vscode.CodeActionTriggerKind.Invoke ||
        !range.isEmpty
      ) {
        const richActions = await this.fetchCodeActions(document, range, context);
        actions.push(...richActions);
      }

      actions.push(...this.localFallbackActions(document, range, diagnostics));

      return this.dedupeActions(actions);
    } catch (error) {
      console.warn("[Code Auditor CodeActions] failed:", error);
      return this.localFallbackActions(document, range, context.diagnostics);
    }
  }

  private async fetchQuickFixes(
    document: vscode.TextDocument,
    diagnostics: readonly vscode.Diagnostic[]
  ): Promise<vscode.CodeAction[]> {
    const actions: vscode.CodeAction[] = [];

    for (const diagnostic of diagnostics.slice(0, 3)) {
      const line = diagnostic.range.start.line + 1;
      const surroundingCode = this.getSurroundingCode(document, diagnostic.range.start.line);

      const payload = {
        file_path: document.uri.fsPath,
        project_path: this.projectPath,
        language: document.languageId,
        diagnostic_message: diagnostic.message,
        diagnostic_code: String(diagnostic.code || "code-auditor"),
        line,
        surrounding_code: surroundingCode,
      };

      const response = await fetch(`${this.backendUrl}/api/code-actions/quick-fix`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(await authHeaders()),
        },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        continue;
      }

      const data = (await response.json()) as CodeActionsResponse;

      for (const item of data.actions || []) {
        const action = this.toVsCodeAction(document, item, diagnostic.range, diagnostic);

        if (action) {
          actions.push(action);
        }
      }
    }

    return actions;
  }

  private async fetchCodeActions(
    document: vscode.TextDocument,
    range: vscode.Range,
    context: vscode.CodeActionContext
  ): Promise<vscode.CodeAction[]> {
    const selectedCode = document.getText(range);
    const surroundingCode = this.getSurroundingCode(document, range.start.line);

    const payload = {
      file_path: document.uri.fsPath,
      project_path: this.projectPath,
      language: document.languageId,
      selected_code: selectedCode,
      range: this.toTextRange(range),
      diagnostics: context.diagnostics.map((diag) => ({
        message: diag.message,
        severity: diag.severity,
        code: String(diag.code || ""),
        line: diag.range.start.line + 1,
      })),
      trigger_kind: context.triggerKind,
      surrounding_code: surroundingCode,
    };

    const response = await fetch(`${this.backendUrl}/api/code-actions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(await authHeaders()),
      },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      return [];
    }

    const data = (await response.json()) as CodeActionsResponse;

    return (data.actions || [])
      .map((item) => this.toVsCodeAction(document, item, range))
      .filter((item): item is vscode.CodeAction => Boolean(item));
  }

  private toVsCodeAction(
    document: vscode.TextDocument,
    item: BackendCodeActionItem,
    fallbackRange: vscode.Range,
    diagnostic?: vscode.Diagnostic
  ): vscode.CodeAction | null {
    if (!item.title) {
      return null;
    }

    const action = new vscode.CodeAction(
      `Code Auditor: ${item.title}`,
      this.toActionKind(item.kind)
    );

    action.isPreferred = Boolean(item.is_preferred);

    if (diagnostic) {
      action.diagnostics = [diagnostic];
    }

    if (item.edit_type === "replace" && item.new_text !== undefined) {
      const edit = new vscode.WorkspaceEdit();
      const editRange = item.edit_range
        ? this.fromTextRange(item.edit_range)
        : fallbackRange;

      edit.replace(document.uri, editRange, item.new_text);
      action.edit = edit;
    }

    if (!action.edit && item.command) {
      action.command = {
        command: item.command,
        title: item.title,
        arguments: item.command_args || [],
      };
    }

    return action;
  }

  private localFallbackActions(
    document: vscode.TextDocument,
    range: vscode.Range,
    diagnostics: readonly vscode.Diagnostic[]
  ): vscode.CodeAction[] {
    const actions: vscode.CodeAction[] = [];

    for (const diagnostic of diagnostics.filter((d) => d.source === "Code Auditor")) {
      const explain = new vscode.CodeAction(
        "Code Auditor: Explain this issue",
        vscode.CodeActionKind.QuickFix
      );

      explain.command = {
        command: "codeAuditor.explainDiagnostic",
        title: "Explain this issue",
        arguments: [document.uri.fsPath, diagnostic],
      };

      explain.diagnostics = [diagnostic];
      actions.push(explain);

      const prepareFix = new vscode.CodeAction(
        "Code Auditor: Prepare fix with assistant",
        vscode.CodeActionKind.QuickFix
      );

      prepareFix.command = {
        command: "codeAuditor.fixDiagnostic",
        title: "Prepare fix with assistant",
        arguments: [document.uri.fsPath, diagnostic],
      };

      prepareFix.diagnostics = [diagnostic];
      actions.push(prepareFix);
    }

    if (!range.isEmpty) {
      const refactor = new vscode.CodeAction(
        "Code Auditor: Refactor selected code",
        vscode.CodeActionKind.RefactorRewrite
      );

      refactor.command = {
        command: "codeAuditor.openChat",
        title: "Open Code Auditor Chat",
      };

      actions.push(refactor);
    }

    return actions;
  }

  private toActionKind(kind: string): vscode.CodeActionKind {
    const normalized = String(kind || "").toLowerCase();

    if (normalized === "quickfix" || normalized === "quick-fix") {
      return vscode.CodeActionKind.QuickFix;
    }

    if (normalized === "refactor.extract") {
      return vscode.CodeActionKind.RefactorExtract;
    }

    if (normalized === "refactor.rewrite") {
      return vscode.CodeActionKind.RefactorRewrite;
    }

    if (normalized === "refactor") {
      return vscode.CodeActionKind.Refactor;
    }

    if (normalized === "source") {
      return vscode.CodeActionKind.Source;
    }

    return vscode.CodeActionKind.QuickFix;
  }

  private toTextRange(range: vscode.Range): TextRange {
    return {
      start_line: range.start.line,
      start_char: range.start.character,
      end_line: range.end.line,
      end_char: range.end.character,
    };
  }

  private fromTextRange(range: TextRange): vscode.Range {
    return new vscode.Range(
      Math.max(0, range.start_line),
      Math.max(0, range.start_char),
      Math.max(0, range.end_line),
      Math.max(0, range.end_char)
    );
  }

  private getSurroundingCode(document: vscode.TextDocument, line: number): string {
    const start = Math.max(0, line - 8);
    const end = Math.min(document.lineCount - 1, line + 8);

    const lines: string[] = [];

    for (let i = start; i <= end; i++) {
      lines.push(`${i + 1}: ${document.lineAt(i).text}`);
    }

    return lines.join("\n");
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

  private dedupeActions(actions: vscode.CodeAction[]): vscode.CodeAction[] {
    const seen = new Set<string>();
    const result: vscode.CodeAction[] = [];

    for (const action of actions) {
      if (seen.has(action.title)) {
        continue;
      }

      seen.add(action.title);
      result.push(action);
    }

    return result;
  }
}