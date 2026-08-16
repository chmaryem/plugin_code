/**
 * testCommands.ts — Commandes de génération et d'exécution des tests.
 *
 * Commandes enregistrées :
 *   codeAuditor.generateTests
 *   codeAuditor.generateTestsForFile
 *   codeAuditor.generateTestsForWatchIssue
 *   codeAuditor.generateTestsIncremental
 *   codeAuditor.runTests
 *   codeAuditor.removeTestResult
 *   codeAuditor.clearTestResults
 */

import * as vscode from "vscode";

import { BackendClient, RunTestsResponse } from "../backendClient";
import { WatchInlineManager } from "../watch/WatchInlineManager";
import { NormalizedWatchEvent } from "../watch/WatchEventTypes";
import {
  _testTree, _testStatusBar,
  flash, getFileName, getWorkspacePath, getErrorMessage,
  isTestFile, resolveLanguage,
} from "./shared";

// ─── Helper : résoudre le vrai fichier source actif ──────────────────────────

/**
 * Retourne le fichier source pour lequel générer des tests.
 *
 * Si un chemin explicite est fourni (bouton par-fichier du panneau), on le
 * garde tel quel. Sinon on inspecte l'éditeur actif — mais on IGNORE les diffs,
 * previews et documents `untitled:` (ex: la fenêtre « Tests generated — … »),
 * car leur URI n'est pas un vrai fichier sur disque. Dans ce cas on retombe sur
 * le premier fichier source réel visible. Cela évite que le popup
 * « Add missing / Regenerate » soit sauté quand un diff est au premier plan.
 */
function resolveActiveSourceFile(explicit?: string): string | undefined {
  if (explicit) return explicit;
  const ed = vscode.window.activeTextEditor;
  if (ed && ed.document.uri.scheme === "file" && !isTestFile(ed.document.uri.fsPath)) {
    return ed.document.uri.fsPath;
  }
  const visible = vscode.window.visibleTextEditors.find(
    (e) => e.document.uri.scheme === "file" && !isTestFile(e.document.uri.fsPath),
  );
  return visible?.document.uri.fsPath;
}

// ─── Helper : inférer le chemin du fichier de tests ──────────────────────────

export function inferTestFilePath(filePath: string, language: string): string {
  const sep   = filePath.includes("/") ? "/" : "\\";
  const parts = filePath.split(/[/\\]/);
  const base  = parts.pop() ?? "";
  const ext   = base.lastIndexOf(".") > 0 ? base.slice(base.lastIndexOf(".")) : "";
  const stem  = ext ? base.slice(0, -ext.length) : base;
  const dir   = parts.join(sep);

  if (language === "python")                                        return `${dir}${sep}test_${stem}${ext}`;
  if (language === "java")                                          return `${dir}${sep}${stem}Test${ext}`;
  if (language === "javascript" || language === "javascriptreact") return `${dir}${sep}${stem}.test${ext}`;
  if (language === "typescript" || language === "typescriptreact") return `${dir}${sep}${stem}.spec${ext}`;
  return `${dir}${sep}${stem}.test${ext}`;
}

// ─── Helper principal de génération ──────────────────────────────────────────

export async function generateTestsForFile(
  client:           BackendClient,
  filePath:         string,
  projectPath:      string,
  fileName:         string,
  language:         string,
  forceIncremental  = false,
): Promise<void> {
  if (isTestFile(filePath)) {
    flash("$(info) This is already a test file — open the source file.");
    return;
  }

  const suggestedTestPath = inferTestFilePath(filePath, language);

  let testFileExists = false;
  try {
    await vscode.workspace.fs.stat(vscode.Uri.file(suggestedTestPath));
    testFileExists = true;
  } catch {
    testFileExists = false;
  }

  let incremental = forceIncremental;
  if (!forceIncremental && testFileExists) {
    const modeChoice = await vscode.window.showQuickPick(
      [
        { label: "$(diff-added) Add missing tests",      value: true,  description: "incremental — keeps existing tests" },
        { label: "$(refresh)   Regenerate from scratch", value: false, description: "full new test suite" },
      ],
      { title: `Tests already exist for ${fileName}`, placeHolder: "How should Code Auditor generate?" },
    );
    if (!modeChoice) return;
    incremental = modeChoice.value;
  }

  _testTree?.markGenerating(filePath, language);

  await vscode.window.withProgress(
    {
      location:    vscode.ProgressLocation.Window,
      title:       incremental
        ? `$(loading~spin) Adding tests for ${fileName}…`
        : `$(loading~spin) Generating tests for ${fileName}…`,
      cancellable: false,
    },
    async () => {
      try {
        const result = await client.generateTests(filePath, projectPath, false, incremental);

        if (result.error) {
          flash(`$(error) Test generation failed: ${result.error}`, 6000);
          _testTree?.removeFile(filePath);
          return;
        }
        if (!result.test_code) {
          _testTree?.removeFile(filePath);
          return;
        }

        const finalTestPath = result.test_file || suggestedTestPath;
        _testTree?.updateFromGeneration(filePath, language, finalTestPath, result);

        // ── Barre d'état test ────────────────────────────────────────────
        const fnCount = (result.test_code.match(/def test_/g) ?? []).length;
        if (result.run_success === true) {
          if (_testStatusBar) {
            _testStatusBar.text            = `$(pass-filled) ${fnCount}/${fnCount} passing · ${fileName}`;
            _testStatusBar.backgroundColor = undefined;
            _testStatusBar.tooltip         = `All ${fnCount} tests pass — click to regenerate`;
            _testStatusBar.show();
            setTimeout(() => _testStatusBar?.hide(), 120_000);
          }
        } else if (result.run_success === false) {
          if (_testStatusBar) {
            _testStatusBar.text            = `$(testing-error-icon) Tests failing · ${fileName}`;
            _testStatusBar.backgroundColor = new vscode.ThemeColor("statusBarItem.errorBackground");
            _testStatusBar.tooltip         = result.run_error_summary ?? "Tests failed — open Tests panel for details";
            _testStatusBar.show();
          }
        } else {
          if (_testStatusBar) {
            _testStatusBar.text            = `$(beaker) ${fnCount} test${fnCount !== 1 ? "s" : ""} ready · ${fileName}`;
            _testStatusBar.backgroundColor = undefined;
            _testStatusBar.tooltip         = "Tests generated (not yet run) — click to open Tests panel";
            _testStatusBar.show();
            setTimeout(() => _testStatusBar?.hide(), 60_000);
          }
        }

        // ── Flash résultat ───────────────────────────────────────────────
        const runLabel =
          result.run_success === true  ? "$(pass-filled) tests pass"
          : result.run_success === false
            ? `$(testing-error-icon) tests failing${result.run_error_summary ? ` · ${result.run_error_summary.split("\n")[0]}` : ""}`
          : result.validated ? "$(check) validated" : "$(warning) not validated";
        const extras = [
          result.incremental ? "incremental" : "",
          result.cached      ? "from cache"  : "",
          result.rag_docs_used ? `${result.rag_docs_used} KB patterns` : "",
        ].filter(Boolean).join(" · ");
        flash(`${runLabel} — ${fileName}${extras ? `  (${extras})` : ""}`, 6000);

        // ── Preview diff (source vide vs code généré) ────────────────────
        const originalUri = vscode.Uri.parse(
          `untitled:${finalTestPath.split(/[/\\]/).pop()}.original`,
        );
        const generatedUri = vscode.Uri.parse(
          `untitled:${finalTestPath.split(/[/\\]/).pop()}`,
        );
        // Open a temp doc with the generated code as the "right" side of the diff
        const generatedDoc = await vscode.workspace.openTextDocument({
          content:  result.test_code,
          language,
        });
        const originalDoc = await vscode.workspace.openTextDocument({
          content:  "",
          language,
        });
        await vscode.commands.executeCommand(
          "vscode.diff",
          originalDoc.uri,
          generatedDoc.uri,
          `Tests generated — ${fileName}`,
          { preview: true, viewColumn: vscode.ViewColumn.Beside },
        );

        // ── Un seul QuickPick — pas de dialog OS ─────────────────────────
        const testFileName = finalTestPath.split(/[/\\]/).pop() ?? "test file";
        const save = await vscode.window.showQuickPick(
          [
            {
              label:       "$(save) Save to disk",
              value:       "save",
              description: testFileName,
              detail:      finalTestPath,
            },
            {
              label:       "$(discard) Keep as scratch",
              value:       "scratch",
              description: "unsaved — Tests panel still tracks it",
            },
          ],
          {
            title:       `Tests generated for ${fileName}`,
            placeHolder: "Write the test file to disk?",
          },
        );
        if (save?.value === "save") {
          const saveUri = vscode.Uri.file(finalTestPath);
          await vscode.workspace.fs.writeFile(
            saveUri,
            Buffer.from(result.test_code, "utf-8"),
          );
          const saved = await vscode.workspace.openTextDocument(saveUri);
          await vscode.window.showTextDocument(saved, vscode.ViewColumn.Beside);
          flash(`$(check) Saved — ${testFileName}`, 4000);
        }
      } catch (error: unknown) {
        _testTree?.removeFile(filePath);
        flash(`$(error) Test generation: ${getErrorMessage(error)}`, 6000);
      }
    },
  );
}

// ─── Enregistrement des commandes ────────────────────────────────────────────

export function registerTestCommands(
  context:             vscode.ExtensionContext,
  client:              BackendClient,
  watchInlineManager?: WatchInlineManager,
): void {

  // ── generateTests ─────────────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "codeAuditor.generateTests",
      async (filePath?: string) => {
        const targetFile = resolveActiveSourceFile(filePath);
        if (!targetFile) { flash("$(info) Open a source file to generate tests."); return; }
        if (isTestFile(targetFile)) {
          flash("$(info) This is already a test file — open the source file to generate tests.");
          return;
        }
        const lang = resolveLanguage(targetFile);
        await generateTestsForFile(
          client, targetFile, getWorkspacePath(),
          getFileName(targetFile), lang,
        );
      },
    ),
  );

  // ── generateTestsForFile ───────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "codeAuditor.generateTestsForFile",
      async (filePath?: string) => {
        const targetFile = resolveActiveSourceFile(filePath);
        if (!targetFile) { flash("$(info) No target source file for test generation."); return; }
        if (isTestFile(targetFile)) {
          flash("$(info) This is already a test file — open the source file to generate tests.");
          return;
        }
        const lang = resolveLanguage(targetFile);
        await generateTestsForFile(
          client, targetFile, getWorkspacePath(),
          getFileName(targetFile), lang,
        );
      },
    ),
  );

  // ── generateTestsForWatchIssue ─────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "codeAuditor.generateTestsForWatchIssue",
      async (event?: NormalizedWatchEvent) => {
        const filePath = event?.filePath ??
          vscode.window.activeTextEditor?.document.uri.fsPath;
        if (!filePath) { flash("$(info) No target file."); return; }
        if (isTestFile(filePath)) return;
        const lang = resolveLanguage(filePath);
        await generateTestsForFile(
          client, filePath, getWorkspacePath(),
          getFileName(filePath), lang,
        );
      },
    ),
  );

  // ── generateTestsIncremental ───────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "codeAuditor.generateTestsIncremental",
      async (filePath?: string) => {
        const targetFile = filePath ??
          vscode.window.activeTextEditor?.document.uri.fsPath;
        if (!targetFile) {
          flash("$(info) No target file for incremental test generation.");
          return;
        }
        const lang = vscode.window.activeTextEditor?.document.languageId ?? "python";
        await generateTestsForFile(
          client, targetFile, getWorkspacePath(),
          getFileName(targetFile), lang, true,
        );
      },
    ),
  );

  // ── runTests ───────────────────────────────────────────────────────────────
  // Runs an EXISTING test file without regenerating. If no test file exists yet,
  // offers to generate first. This separates "run" from "generate+write+run".
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "codeAuditor.runTests",
      async (filePath?: string) => {
        const targetFile = filePath ??
          vscode.window.activeTextEditor?.document.uri.fsPath;
        if (!targetFile) { flash("$(info) Open a source file to run its tests."); return; }

        const lang         = resolveLanguage(targetFile);
        const fileName     = getFileName(targetFile);
        const projectPath  = getWorkspacePath();
        const testFilePath = inferTestFilePath(targetFile, lang);

        // Check whether the test file already exists on disk
        let testFileExists = false;
        try {
          await vscode.workspace.fs.stat(vscode.Uri.file(testFilePath));
          testFileExists = true;
        } catch { /* does not exist */ }

        // Also check the panel state — it may have the path from a prior generation
        const panelState   = _testTree?.getStateForFile(targetFile);
        const resolvedTest = panelState?.testFilePath ?? (testFileExists ? testFilePath : null);

        if (!resolvedTest) {
          // No test file — offer to generate first
          const choice = await vscode.window.showQuickPick(
            [
              { label: "$(beaker) Generate tests first", value: "generate" },
              { label: "$(close) Cancel",                value: "cancel"   },
            ],
            { title: `No test file found for ${fileName}`, placeHolder: "What would you like to do?" },
          );
          if (choice?.value === "generate") {
            await generateTestsForFile(client, targetFile, projectPath, fileName, lang);
          }
          return;
        }

        // If the test file exists only in panel memory (not yet saved to disk),
        // write it now so the backend can execute it.
        const diskPath = resolvedTest;
        const panelCode = panelState?.rawCode ?? "";
        try {
          await vscode.workspace.fs.stat(vscode.Uri.file(resolvedTest));
        } catch {
          if (!panelCode) {
            flash("$(warning) No test code to save — generate tests first.", 5000);
            return;
          }
          await vscode.workspace.fs.writeFile(
            vscode.Uri.file(resolvedTest),
            Buffer.from(panelCode, "utf-8"),
          );
          flash(`$(save) Auto-saved ${resolvedTest.split(/[/\\]/).pop()} before run`, 2500);
        }

        _testTree?.markGenerating(targetFile, lang);

        await vscode.window.withProgress(
          {
            location:    vscode.ProgressLocation.Window,
            title:       `$(loading~spin) Running tests for ${fileName}…`,
            cancellable: false,
          },
          async () => {
            try {
              const result: RunTestsResponse = await client.runTests(
                diskPath, projectPath, lang,
              );

              if (result.error) {
                flash(`$(error) Test run failed: ${result.error}`, 6000);
                _testTree?.removeFile(targetFile);
                return;
              }

              // Reconstruct a minimal GenerateTestsResponse shape so updateFromGeneration
              // can reuse the existing panel update logic (avoids a second API type).
              _testTree?.updateFromGeneration(targetFile, lang, diskPath, {
                test_file:         diskPath,
                test_code:         panelCode,
                framework:         panelState?.framework ?? "",
                rag_docs_used:     panelState?.ragDocsUsed ?? 0,
                validated:         true,
                incremental:       false,
                error:             "",
                run_success:       result.run_success,
                run_error_summary: result.run_error_summary ?? null,
                cached:            false,
                test_results:      result.test_results,
              });

              if (result.run_success) {
                if (_testStatusBar) {
                  _testStatusBar.text            = `$(pass-filled) Tests passing · ${fileName}`;
                  _testStatusBar.backgroundColor = undefined;
                  _testStatusBar.tooltip         = `All tests pass (${result.duration_seconds}s)`;
                  _testStatusBar.show();
                  setTimeout(() => _testStatusBar?.hide(), 120_000);
                }
                flash(`$(pass-filled) All tests passing — ${fileName}  (${result.duration_seconds}s)`, 5000);
              } else {
                if (_testStatusBar) {
                  _testStatusBar.text            = `$(testing-error-icon) Tests failing · ${fileName}`;
                  _testStatusBar.backgroundColor = new vscode.ThemeColor("statusBarItem.errorBackground");
                  _testStatusBar.tooltip         = result.run_error_summary ?? "Tests failed — see Tests panel";
                  _testStatusBar.show();
                }
                const summary = result.run_error_summary?.split("\n")[0] ?? "see Tests panel";
                flash(`$(testing-error-icon) Tests failing · ${summary}`, 7000);
              }
            } catch (error: unknown) {
              _testTree?.removeFile(targetFile);
              flash(`$(error) Test run failed: ${getErrorMessage(error)}`, 6000);
            }
          },
        );
      },
    ),
  );

  // ── removeTestResult ───────────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand(
      "codeAuditor.removeTestResult",
      (filePath?: string) => {
        if (!filePath) return;
        _testTree?.removeFile(filePath);
      },
    ),
  );

  // ── clearTestResults ───────────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.commands.registerCommand("codeAuditor.clearTestResults", async () => {
      _testTree?.clearAll();
      _testStatusBar?.hide();
      // Re-scan disk so test files that still exist on disk reappear immediately.
      await vscode.commands.executeCommand("codeAuditor.rescanTestFiles");
    }),
  );
}
