import * as vscode from "vscode";

const SCHEME = "code-auditor-patch";

// ── Virtual document provider (read-only, used for diff right-side) ───────────

class PatchProvider implements vscode.TextDocumentContentProvider {
  private readonly _store = new Map<string, string>();

  provideTextDocumentContent(uri: vscode.Uri): string {
    return this._store.get(uri.path) ?? "";
  }

  store(content: string): vscode.Uri {
    const key = `/patch-${Date.now()}`;
    this._store.set(key, content);
    return vscode.Uri.parse(`${SCHEME}:${key}`);
  }
}

export type ApplyStrategy = "full" | "snippet";

// Matches any function/class/method definition line
const FUNC_SIG_RE =
  /^\s*((?:export\s+)?(?:default\s+)?(?:async\s+)?(?:def|class|function\*?)\s+\w+|(?:(?:public|private|protected|static|override|abstract|readonly)\s+)+(?:async\s+)?(?:get\s+|set\s+)?\w+\s*[(<])/;

// ── PatchManager ──────────────────────────────────────────────────────────────

export class PatchManager {
  private readonly _provider = new PatchProvider();

  constructor(context: vscode.ExtensionContext) {
    context.subscriptions.push(
      vscode.workspace.registerTextDocumentContentProvider(SCHEME, this._provider),
    );
  }

  // ── Public API ──────────────────────────────────────────────────────────────

  /**
   * Open a VS Code side-by-side diff.
   * Left  = original file on disk.
   * Right = full file with the patch applied — VS Code auto-scrolls to the
   *         first changed hunk, landing exactly on the modified lines.
   *
   * If patching fails, the right side shows the raw snippet with a status-bar
   * warning so the developer is never left with a confusing "all deleted" view.
   */
  async openSmartDiff(
    filePath:  string,
    codeBlock: string,
    label      = "Fix Preview",
  ): Promise<void> {
    if (!filePath || !codeBlock.trim()) { return; }

    const uri = vscode.Uri.file(filePath);
    const doc = await vscode.workspace.openTextDocument(uri);

    let patched:  string;
    let fallback: boolean = false;
    try {
      patched = this._computePatched(doc.getText(), codeBlock);
    } catch {
      patched  = codeBlock.replace(/\r\n/g, "\n").trim();
      fallback = true;
    }

    if (fallback) {
      vscode.window.setStatusBarMessage(
        "$(warning) Diff: function not located — showing snippet only. Select the code, then click Replace.",
        8000,
      );
    }

    const virtUri  = this._provider.store(patched);
    const fileName = filePath.split(/[\\/]/).pop() ?? "file";
    await vscode.commands.executeCommand("vscode.diff", uri, virtUri, `${fileName} ↔ ${label}`);
  }

  /**
   * Locate the function/block in the file by name, replace it with the snippet,
   * then reveal the file so the developer sees the change immediately.
   * Throws a user-readable Error when the block cannot be placed.
   */
  async smartApply(filePath: string, codeBlock: string): Promise<ApplyStrategy> {
    const uri    = vscode.Uri.file(filePath);
    const doc    = await vscode.workspace.openTextDocument(uri);
    const result = this._computePatchedWithStrategy(doc.getText(), codeBlock);

    const edit = new vscode.WorkspaceEdit();
    edit.replace(uri, new vscode.Range(0, 0, doc.lineCount, 0), result.content);

    const ok = await vscode.workspace.applyEdit(edit);
    if (!ok) {
      throw new Error("VS Code rejected the edit — the file may be read-only.");
    }

    // Show the patched file so the developer can see (and undo if needed)
    await vscode.window.showTextDocument(uri, { preview: false });
    return result.strategy;
  }

  /** Replace the active editor's current selection with `code`. */
  async replaceSelection(code: string): Promise<boolean> {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.selection.isEmpty) { return false; }
    await editor.edit((b) => b.replace(editor.selection, code));
    return true;
  }

  /** True if a file already exists at `absPath`. */
  async fileExists(absPath: string): Promise<boolean> {
    try {
      await vscode.workspace.fs.stat(vscode.Uri.file(absPath));
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Create (or overwrite) a file with `content` and open it.
   * Used for generated code that is NEW (tests, new class/function, new file) —
   * where smartApply has nothing to replace. Local file op: the extension owns it.
   */
  async writeNewFile(absPath: string, content: string): Promise<void> {
    const uri  = vscode.Uri.file(absPath);
    const body = content.replace(/\r\n/g, "\n").replace(/\s+$/, "") + "\n";
    await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(body));
    await vscode.window.showTextDocument(uri, { preview: false });
  }

  // ── Patch computation pipeline ──────────────────────────────────────────────

  private _computePatched(original: string, snippet: string): string {
    return this._computePatchedWithStrategy(original, snippet).content;
  }

  private _computePatchedWithStrategy(
    original: string,
    snippet:  string,
  ): { content: string; strategy: ApplyStrategy } {
    const normOrig = original.replace(/\r\n/g, "\n");
    const normSnip = snippet.replace(/\r\n/g, "\n").trim();

    // S0: snippet is a full-file rewrite
    if (this._isFullFile(normOrig, normSnip)) {
      return { content: normSnip, strategy: "full" };
    }

    // S1: function / class name-based match (primary — tolerates signature diffs)
    const bySignature = this._matchBySignature(normOrig, normSnip);
    if (bySignature !== null) {
      return { content: bySignature, strategy: "snippet" };
    }

    // S2: scored line-alignment (handles inner-body snippets with unchanged context)
    const byScore = this._matchByScore(normOrig, normSnip);
    if (byScore !== null) {
      return { content: byScore, strategy: "snippet" };
    }

    throw new Error(
      "Could not locate the function to replace.\n" +
      "• Select the erroneous code in the editor and click Replace.\n" +
      "• Or use Diff to review and apply the change manually.",
    );
  }

  // ── Strategy helpers ────────────────────────────────────────────────────────

  private _isFullFile(original: string, snippet: string): boolean {
    const origNE = original.split("\n").filter(l => l.trim());
    const snipNE = snippet.split("\n").filter(l => l.trim());
    // Require same leading 3 non-empty lines AND snippet covers ≥ 80 % of file
    const n = Math.min(3, origNE.length, snipNE.length);
    if (n < 2) { return false; }
    for (let i = 0; i < n; i++) {
      if (origNE[i].trim() !== snipNE[i].trim()) { return false; }
    }
    return snipNE.length >= origNE.length * 0.80;
  }

  /**
   * Extract the bare function/class name from a definition line.
   * Handles Python, JS/TS functions/classes, and TypeScript methods with
   * access modifiers.  Returns null when the line is not a definition.
   */
  private _extractFuncName(line: string): string | null {
    // Python: def foo / class Foo
    const py = line.match(/^\s*(?:async\s+)?(?:def|class)\s+(\w+)/);
    if (py) { return py[1]; }
    // JS/TS: [export] [default] [async] function/class Name
    const js = line.match(
      /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?\s+|class\s+)(\w+)/,
    );
    if (js) { return js[1]; }
    // TypeScript method: one or more access modifiers then [async] [get|set] name(
    const ts = line.match(
      /^\s*(?:(?:public|private|protected|static|override|abstract|readonly)\s+)+(?:async\s+)?(?:get\s+|set\s+)?(\w+)\s*[(<]/,
    );
    if (ts) { return ts[1]; }
    return null;
  }

  /**
   * Strategy 1 — Name-based replacement.
   *
   * Finds the first definition line in the snippet, extracts its name, then
   * locates the SAME name in the original (must appear exactly once).  The
   * entire original block (from signature to indent decrease) is replaced with
   * the snippet, with indentation delta applied.
   *
   * This is robust to LLM-introduced type-hint changes, async modifiers, default
   * parameter tweaks — anything that changes the signature but keeps the name.
   */
  private _matchBySignature(original: string, snippet: string): string | null {
    const origLines = original.split("\n");
    const snipLines = snippet.split("\n");

    // Find the first definition line in the snippet
    let snipSigIdx = -1;
    for (let i = 0; i < snipLines.length; i++) {
      if (FUNC_SIG_RE.test(snipLines[i])) { snipSigIdx = i; break; }
    }
    if (snipSigIdx === -1) { return null; }

    const snipName = this._extractFuncName(snipLines[snipSigIdx]);
    if (!snipName) { return null; }

    // Find all definition lines in the original with the same name
    const hits: number[] = [];
    for (let i = 0; i < origLines.length; i++) {
      if (FUNC_SIG_RE.test(origLines[i]) && this._extractFuncName(origLines[i]) === snipName) {
        hits.push(i);
      }
    }
    if (hits.length !== 1) { return null; }  // 0 = not found; >1 = ambiguous

    const origSigLine = hits[0];
    const origIndent  = origLines[origSigLine].match(/^(\s*)/)?.[1] ?? "";
    const snipIndent  = snipLines[snipSigIdx].match(/^(\s*)/)?.[1] ?? "";
    const delta       = origIndent.length - snipIndent.length;
    const blockEnd    = this._findBlockEnd(origLines, origSigLine, origIndent.length);

    const reindented = snipLines.slice(snipSigIdx).map(line => {
      if (!line.trim()) { return ""; }
      const currLen = (line.match(/^(\s*)/)?.[1] ?? "").length;
      return " ".repeat(Math.max(0, currLen + delta)) + line.trimStart();
    });

    return [
      ...origLines.slice(0, origSigLine),
      ...reindented,
      ...origLines.slice(blockEnd),
    ].join("\n");
  }

  /**
   * Strategy 2 — Scored alignment.
   *
   * Builds a reverse-index of trimmed lines in the original, then for each
   * snippet line that exists verbatim in the original derives a candidate
   * fileStart (= origLine − snippetLine) and increments its score.  The
   * alignment with the highest score (≥ 2 matching context lines) wins.
   */
  private _matchByScore(original: string, snippet: string): string | null {
    const origLines = original.split("\n");
    const snipLines = snippet.split("\n");
    if (snipLines.length < 2) { return null; }

    const origIdx = new Map<string, number[]>();
    for (let i = 0; i < origLines.length; i++) {
      const t = origLines[i].trim();
      if (t.length >= 6) {
        if (!origIdx.has(t)) { origIdx.set(t, []); }
        origIdx.get(t)!.push(i);
      }
    }

    const scores = new Map<number, number>();
    for (let si = 0; si < snipLines.length; si++) {
      const t = snipLines[si].trim();
      if (t.length < 6) { continue; }
      for (const oi of (origIdx.get(t) ?? [])) {
        const fs = oi - si;
        if (fs < 0) { continue; }
        scores.set(fs, (scores.get(fs) ?? 0) + 1);
      }
    }

    if (scores.size === 0) { return null; }

    let bestFs = -1, bestScore = 1;
    for (const [fs, score] of scores) {
      if (score > bestScore) { bestScore = score; bestFs = fs; }
    }
    if (bestFs === -1) { return null; }

    let fileIndent = "", snipIndent = "";
    for (let k = 0; k < snipLines.length; k++) {
      const oi = bestFs + k;
      if (
        oi < origLines.length &&
        snipLines[k].trim().length >= 6 &&
        snipLines[k].trim() === origLines[oi].trim()
      ) {
        fileIndent = origLines[oi].match(/^(\s*)/)?.[1] ?? "";
        snipIndent = snipLines[k].match(/^(\s*)/)?.[1] ?? "";
        break;
      }
    }

    const segEnd     = this._findSegmentEnd(origLines, snipLines, bestFs);
    const delta      = fileIndent.length - snipIndent.length;
    const reindented = snipLines.map(line => {
      if (!line.trim()) { return ""; }
      const currLen = (line.match(/^(\s*)/)?.[1] ?? "").length;
      return " ".repeat(Math.max(0, currLen + delta)) + line.trimStart();
    });

    return [
      ...origLines.slice(0, bestFs),
      ...reindented,
      ...origLines.slice(segEnd),
    ].join("\n");
  }

  // ── Block-end helpers ───────────────────────────────────────────────────────

  /**
   * Find the exclusive end of a function block by indentation decrease.
   * Scans forward from sigLine + 1; stops at the first non-blank line whose
   * indentation is ≤ funcIndentLen (i.e. back at the same or outer level).
   */
  private _findBlockEnd(
    origLines:     string[],
    sigLine:       number,
    funcIndentLen: number,
  ): number {
    for (let i = sigLine + 1; i < origLines.length; i++) {
      const t = origLines[i].trim();
      if (!t) { continue; }
      const ind = (origLines[i].match(/^(\s*)/)?.[1] ?? "").length;
      if (ind <= funcIndentLen) { return i; }
    }
    return origLines.length;
  }

  private _findSegmentEnd(
    origLines: string[],
    snipLines: string[],
    fileStart: number,
  ): number {
    const estimated = fileStart + snipLines.length;
    const lastSnip  = [...snipLines].reverse().find(l => l.trim())?.trim() ?? "";
    if (!lastSnip) { return Math.min(estimated, origLines.length); }

    const lo = Math.max(fileStart + 1, estimated - 5);
    const hi = Math.min(estimated + 5, origLines.length - 1);
    for (let i = lo; i <= hi; i++) {
      if (origLines[i].trim() === lastSnip) { return i + 1; }
    }
    return Math.min(estimated, origLines.length);
  }
}
