import * as vscode from "vscode";
import { authHeaders } from "../auth/authBridge";

interface InlineCompletionApiResponse {
  completion?: string;
  confidence?: number;
  source?: string;
  elapsed_ms?: number;
  error?: string;
}

export class InlineCompletionProvider implements vscode.InlineCompletionItemProvider {
  private readonly minDelayMs = 350;
  private readonly maxLatencyMs = 4500;   // cold-start Groq/OpenRouter can take 2-3s
  private readonly maxPrefixChars = 2500;
  private readonly maxSuffixChars = 800;

  constructor(
    private readonly backendUrl: string,
    private readonly projectPath: string
  ) {}

  async provideInlineCompletionItems(
    document: vscode.TextDocument,
    position: vscode.Position,
    context: vscode.InlineCompletionContext,
    token: vscode.CancellationToken
  ): Promise<vscode.InlineCompletionItem[] | vscode.InlineCompletionList | undefined> {
    if (!this.shouldProvide(document, position, context)) {
      return undefined;
    }

    await this.sleep(this.minDelayMs);

    if (token.isCancellationRequested) {
      return undefined;
    }

    const prefixRange = new vscode.Range(new vscode.Position(0, 0), position);
    const suffixRange = new vscode.Range(position, document.lineAt(document.lineCount - 1).range.end);

    const prefixCode = document.getText(prefixRange).slice(-this.maxPrefixChars);
    const suffixCode = document.getText(suffixRange).slice(0, this.maxSuffixChars);

    console.log("[Code Auditor Inline] triggered", {
      file: document.uri.fsPath,
      language: document.languageId,
      line: position.line + 1,
    });

    try {
      // Single fast JSON round-trip (backend is cache-first + Groq-fast).
      // No sequential streaming fallback — that doubled worst-case latency.
      const completion = await this.fetchJsonCompletion(
        document, position, prefixCode, suffixCode, token
      );

      if (!completion || token.isCancellationRequested) {
        return undefined;
      }

      const cleaned = this.cleanCompletion(completion);

      if (!cleaned) {
        return undefined;
      }

      console.log("[Code Auditor Inline] completion received:", cleaned);

      return [
        new vscode.InlineCompletionItem(
          cleaned,
          new vscode.Range(position, position)
        ),
      ];
    } catch (error) {
      console.warn("[Code Auditor Inline] failed:", error);
      return undefined;
    }
  }

  private shouldProvide(
    document: vscode.TextDocument,
    position: vscode.Position,
    context: vscode.InlineCompletionContext
  ): boolean {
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

    if (!supported.has(document.languageId)) {
      return false;
    }

    const lineText     = document.lineAt(position.line).text;
    const beforeCursor = lineText.slice(0, position.character);

    // Skip when cursor is at the very start of a blank line (no context)
    if (beforeCursor.trim().length === 0 && position.character === 0) {
      return false;
    }

    // Skip comment-only lines (they rarely need AI completion)
    if (beforeCursor.trim().startsWith("//") || beforeCursor.trim().startsWith("#")) {
      return false;
    }

    console.log(
      `[Code Auditor Inline] shouldProvide=true | lang=${document.languageId}` +
      ` line=${position.line + 1} triggerKind=${context.triggerKind}`
    );

    return true;
  }

  private async fetchJsonCompletion(
    document: vscode.TextDocument,
    position: vscode.Position,
    prefixCode: string,
    suffixCode: string,
    token: vscode.CancellationToken
  ): Promise<string> {
    console.log("[Code Auditor Inline] calling backend JSON");

    const controller = new AbortController();

    // Hard timeout: if the model can't answer within maxLatencyMs the cursor has
    // likely moved — abort so VS Code never shows a stale completion.
    const timeout = setTimeout(() => controller.abort(), this.maxLatencyMs);
    token.onCancellationRequested(() => controller.abort());

    try {
      const response = await fetch(`${this.backendUrl}/api/chat/complete/inline`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(await authHeaders()),
        },
        signal: controller.signal,
        body: JSON.stringify({
          prefix_code: prefixCode,
          suffix_code: suffixCode,
          language: document.languageId,
          file_path: document.uri.fsPath,
          project_path: this.projectPath,
          cursor_line: position.line + 1,
          use_rag: false,
        }),
      });

      if (!response.ok) {
        console.warn("[Code Auditor Inline] JSON backend error:", response.status);
        return "";
      }

      const data = (await response.json()) as InlineCompletionApiResponse;

      if (data.error) {
        console.warn("[Code Auditor Inline] API error:", data.error);
        return "";
      }

      return data.completion || "";
    } catch (error) {
      // AbortError (timeout/cancel) is expected — return empty quietly.
      return "";
    } finally {
      clearTimeout(timeout);
    }
  }

  private cleanCompletion(value: string): string {
    let text = String(value || "");

    text = text.replace(/^```[a-zA-Z0-9_-]*\s*/g, "");
    text = text.replace(/```$/g, "");
    text = text.replace(/\r\n/g, "\n");

    const lines = text.split("\n");

    while (lines.length > 0 && lines[0].trim() === "") {
      lines.shift();
    }

    while (lines.length > 0 && lines[lines.length - 1].trim() === "") {
      lines.pop();
    }

    text = lines.join("\n");

    if (text.length > 1200) {
      text = text.slice(0, 1200);
    }

    return text;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}