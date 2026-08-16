/**
 * watchEventHandler.ts — WatchController creation, event routing, and conversion helpers.
 *
 * Responsibilities:
 *   - Create and configure the WatchController (WebSocket + reconnect logic)
 *   - Receive normalized watch events and route them to:
 *       status bar, issues tree, diagnostics, KB badge
 *   - Export handleAnalysisResult() and watchEventToAnalysisResult() for reuse
 *
 * Notification routing (push signal → developer pulls detail):
 *   kb               →  NotificationsProvider badge  $(bell-dot) N
 *   commit_lint      →  Smart Git tree  setReadiness(false, n)  +  showGitRecommendation
 *   git_ready        →  flash "$(check) Changes look stable"
 *   test_gap         →  CodeLens  $(beaker) Generate tests  (no notification)
 *   dependency_impact→  CodeLens  $(warning) N impacted files  (no notification)
 */

import * as vscode from "vscode";

import { BackendClient, AnalysisResult } from "../backendClient";
import { DiagnosticsManager } from "../diagnostics";
import { CodeAuditorActionProvider } from "../codeActions";
import { StatusBarManager } from "../statusBar";
import { IssuesTreeProvider } from "../treeView";
import { WatchController } from "../watch/WatchController";
import { WatchInlineManager } from "../watch/WatchInlineManager";
import { NormalizedWatchEvent } from "../watch/WatchEventTypes";
import { _smartGit, _testTree, flash } from "./shared";
import type { RegisterCommandsOptions } from "./index";
import { CodeAuditorSidebarProvider } from "../sidebar/CodeAuditorSidebarProvider";

// ─── Conversion d'événement → AnalysisResult (legacy) ────────────────────────

export function watchEventToAnalysisResult(event: NormalizedWatchEvent): AnalysisResult {
  const raw = event.raw as Record<string, unknown>;
  return {
    file_path: event.filePath || "",
    language:  typeof raw.language === "string" ? raw.language : "unknown",
    score:     0,
    strategy:  typeof raw.strategy === "string" ? raw.strategy : "watch",
    issues:    event.issues.map((issue) => ({
      severity:     issue.severity.toUpperCase(),
      message:      issue.message || issue.title,
      line:         issue.line    ?? null,
      column:       issue.column  ?? null,
      source:       issue.rule    || "code-auditor",
      code_snippet: "",
      suggestion:   issue.suggestion || null,
    })),
    fixes: event.issues.map((issue, i) => {
      const byId    = issue.id
        ? event.fixes.find((f) => f.issue_id === issue.id)
        : undefined;
      const matched = byId ?? event.fixes[i];

      const current_code = matched?.current_code || issue.current_code || "";
      const fixed_code   = matched?.fixed_code   || issue.fixed_code   || "";

      return {
        location:    `${event.filePath || ""}:${issue.line ?? matched?.line ?? 1}`,
        current_code,
        fixed_code,
        explanation: matched?.explanation || issue.fix_explanation || matched?.title || "Suggested fix",
        applicable:  matched?.applicable  ?? (current_code ? true : false),
      };
    }),
    elapsed_seconds: 0,
    rag_docs_used:   0,
    raw_analysis:    "",
  };
}

export function handleAnalysisResult(
  result: AnalysisResult,
  diagnostics: DiagnosticsManager,
  codeActions: CodeAuditorActionProvider,
  statusBar: StatusBarManager,
  treeProvider: IssuesTreeProvider,
): void {
  diagnostics.updateFromResult(result);
  codeActions.updateFixes(result);
  statusBar.setResult(result);
  treeProvider.updateResult(result);
}

// ─── Routage des événements Watch vers l'UI ───────────────────────────────────

export function handleWatchEvent(
  event: NormalizedWatchEvent,
  diagnostics: DiagnosticsManager,
  codeActions: CodeAuditorActionProvider,
  statusBar: StatusBarManager,
  treeProvider: IssuesTreeProvider,
  watchController: WatchController,
): void {
  if (event.type === "analysis_started") {
    statusBar.setAnalyzing(
      event.fileName || event.filePath?.split(/[/\\]/).pop() || "file",
    );
    return;
  }

  if ((event.type === "analysis_result" || event.type === "diagnostics_update") && event.filePath) {
    const result = watchEventToAnalysisResult(event);
    handleAnalysisResult(result, diagnostics, codeActions, statusBar, treeProvider);

    const state       = watchController.getState();
    const total       = state.getTotalIssueCount();
    const hasCritical = state.getIssuesByFile().size > 0 &&
      [...state.getIssuesByFile().values()].flat().some(
        (i) => i.severity === "critical" || i.severity === "error",
      );
    statusBar.setWatchingWithCount(total, hasCritical);
    return;
  }

  if (event.type === "git_recommendation") return;

  if (event.type === "test_gap") {
    statusBar.setWarning("Tests missing");
    return;
  }

  if (event.type === "dependency_impact") {
    if (event.risk === "high" || event.risk === "medium") {
      statusBar.setWarning("Impact detected");
    }
    return;
  }

  if (event.type === "connected") {
    statusBar.setWatching();
  }
}

// ─── Création et câblage du WatchController ───────────────────────────────────

export interface WireWatchControllerParams {
  context:           vscode.ExtensionContext;
  client:            BackendClient;
  watchInlineManager?: WatchInlineManager;
  diagnostics:       DiagnosticsManager;
  codeActions:       CodeAuditorActionProvider;
  statusBar:         StatusBarManager;
  treeProvider:      IssuesTreeProvider;
  options:           RegisterCommandsOptions;
}

/**
 * Crée le WatchController, câble tous les handlers d'événements WS
 * et enregistre les commandes liées aux notifications.
 * Retourne le WatchController prêt à l'emploi.
 */
export function createAndWireWatchController(
  p: WireWatchControllerParams,
): WatchController {
  const watchController = new WatchController(p.client, p.watchInlineManager);

  // ── Bridge raw messages → DiagnosticsProvider ────────────────────────────
  watchController.onRawMessage = (message) => {
    p.options.onRawWatchMessage?.(message);
    if (message?.type === "diagnostics_update") {
      void vscode.commands.executeCommand(
        "codeAuditor.handleDiagnosticsUpdate",
        message,
      );
    }
  };

  // ── KB suggestion → badge notification (developer pulls via badge click) ──
  watchController.onKbSuggestion = (raw) => {
    const language = String(raw.language ?? "").trim();
    const pattern  = String(raw.pattern  ?? "").trim();
    if (!language || !pattern) return;
    p.options.notifProvider?.pushKb(language, pattern, Number(raw.count ?? 0));
    CodeAuditorSidebarProvider.instance?.addKbSuggestion({
      language,
      pattern,
      severity: String(raw.severity ?? "MEDIUM"),
      preview:  String(raw.rule_md   ?? ""),
    });
  };

  // ── Connect/disconnect → barre d'état inline ─────────────────────────────
  watchController.onConnectionChange = (connected) => {
    if (connected) {
      p.statusBar.setWatching();
    } else {
      p.statusBar.setWarning("Watch reconnecting...");
    }
  };

  // ── Diagnostic d'impact (persistant dans le panneau Problèmes) ───────────
  const impactDiagnostics = vscode.languages.createDiagnosticCollection(
    "codeAuditor-impact",
  );
  p.context.subscriptions.push(impactDiagnostics);

  // ── Dernier état git_recommendation (pour showGitRecommendation) ──────────
  // Partagé via un callback setter fourni par gitCommands lors du câblage.
  let _setLastGitRec: ((rec: Record<string, unknown>) => void) | undefined;

  /** Permet à gitCommands.ts d'injecter son setter après l'initialisation. */
  watchController._setGitRecSetter = (setter) => { _setLastGitRec = setter; };

  // ── Handler principal d'événements watch ─────────────────────────────────
  watchController.onWatchEvent = (event) => {
    p.options.onWatchEvent?.(event);
    handleWatchEvent(
      event,
      p.diagnostics,
      p.codeActions,
      p.statusBar,
      p.treeProvider,
      watchController,
    );

    // test_gap → Tests panel + CodeLens inline + carte de notification urgente
    if (event.type === "test_gap") {
      const raw = event.raw as Record<string, unknown>;
      const recommendation = String(
        raw.recommendation ?? event.message ?? "No test file found for this module.",
      );
      if (event.filePath) {
        _testTree?.updateFromTestGap(event.filePath, {
          recommendation,
          relatedTestFiles: event.relatedTestFiles ??
            (raw.related_test_files as string[] | undefined) ?? [],
          language: String(raw.language ?? "python"),
        });
        p.watchInlineManager?.setTestGap(event.filePath, recommendation);
        p.options.notifProvider?.pushTestGap(event.filePath, recommendation);
      }
    }

    // git_recommendation → Smart Git tree setReadiness() + flash when stable
    if (event.type === "git_recommendation") {
      const raw          = event.raw as Record<string, unknown>;
      _setLastGitRec?.(raw);
      const shouldCommit = Boolean(raw?.should_commit ?? raw?.shouldCommit);
      const reasons      = ((raw?.blocking_reasons ?? raw?.blockingReasons) as string[] | undefined) ?? [];
      _smartGit?.setReadiness(shouldCommit, reasons.length);
      if (shouldCommit) {
        flash("$(check) Changes look stable — ready to commit");
      }
    }

    // dependency_impact → Problems panel diagnostics (CodeLens shows inline)
    if (event.type === "dependency_impact") {
      const raw      = event.raw as Record<string, unknown>;
      const impacted = ((raw?.impacted_files ?? raw?.impactedFiles) as string[] | undefined) ?? [];
      const srcFile  = event.fileName ||
        (event.filePath || "unknown").split(/[/\\]/).pop() || "unknown";
      const risk     = event.risk ?? (raw?.risk as string) ?? "unknown";
      const explain  = ((raw?.risk_explanation ?? raw?.riskExplanation) as string | undefined) ?? "";

      for (const file of impacted) {
        try {
          const uri  = vscode.Uri.file(file);
          const msg  =
            `Dependency impact from ${srcFile} (risk: ${risk})` +
            (explain ? ` — ${explain}` : "");
          const diag = new vscode.Diagnostic(
            new vscode.Range(0, 0, 0, 0),
            msg,
            vscode.DiagnosticSeverity.Information,
          );
          diag.source = "Code Auditor — Impact";
          diag.code   = "dependency-impact";
          impactDiagnostics.set(uri, [diag]);
        } catch { /* invalid path */ }
      }

      // Sidebar dashboard (Overview cards + Issues banner)
      if (impacted.length > 0) {
        const srcAbs = event.filePath || srcFile;
        CodeAuditorSidebarProvider.instance?.setImpact(srcAbs, impacted, String(risk), explain);
      }

      // Carte de notification urgente : seulement pour les impacts à risque.
      if ((risk === "high" || risk === "medium") && impacted.length > 0) {
        const srcAbs = event.filePath || srcFile;
        p.options.notifProvider?.pushImpact(srcAbs, impacted[0], String(risk));
      }
    }

    // Clear the impact entry when a fresh analysis arrives for the same file.
    if (
      (event.type === "analysis_result" || event.type === "diagnostics_update") &&
      event.filePath
    ) {
      try { impactDiagnostics.delete(vscode.Uri.file(event.filePath)); } catch { /**/ }
      CodeAuditorSidebarProvider.instance?.clearImpact(event.filePath);
      // If source changed and tests were generated, mark them as potentially stale.
      _testTree?.markSourceChanged(event.filePath);
    }
  };

  // ── Notification commands (command palette + badge click) ─────────────────
  p.context.subscriptions.push(
    vscode.commands.registerCommand("codeAuditor.showNotifications",   () => { void p.options.notifProvider?.showKbQuickPick(); }),
    vscode.commands.registerCommand("codeAuditor.reviewKbSuggestions", () => { void p.options.notifProvider?.showKbQuickPick(); }),
  );

  p.context.subscriptions.push({
    dispose: () => watchController.dispose(),
  });

  return watchController;
}

// Augment WatchController with the setter injection point (duck-typed extension).
declare module "../watch/WatchController" {
  interface WatchController {
    _setGitRecSetter?: (setter: (rec: Record<string, unknown>) => void) => void;
  }
}
