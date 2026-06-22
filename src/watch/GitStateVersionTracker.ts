/**
 * GitStateVersionTracker.ts — Suivi de version de l'état Git pour la fraîcheur (staleness).
 *
 * Un résultat Smart Git (secrets, conflicts, lint, test impact, readiness) n'est
 * fiable que tant que l'état Git n'a pas changé. Ce tracker capture une signature
 * de l'état Git au moment d'un scan, puis détecte toute divergence ultérieure :
 *
 *   - stage / unstage d'un fichier      → indexChanges change
 *   - modification du contenu staged     → indexChanges change
 *   - changement de branche active       → HEAD change
 *   - commit créé                        → HEAD + indexChanges changent
 *   - rebase / merge en cours            → mergeChanges change
 *
 * Source : API Git native de VS Code (vscode.git) — aucun spawn de process,
 * événements temps-réel via repo.state.onDidChange. C'est l'approche utilisée
 * par GitLens et GitHub Pull Requests.
 *
 * Le tracker n'affiche rien lui-même : il expose `isStale()` + un événement
 * `onDidChangeGitState` que le cockpit Smart Git écoute pour marquer ses
 * résultats périmés et déclencher un re-scan (debounced).
 */

import * as vscode from "vscode";

// ─── Types minimaux de l'API Git de VS Code (évite une dépendance de typage) ──

interface GitChange {
  readonly uri: vscode.Uri;
  readonly status: number;
}

interface GitRepositoryState {
  readonly HEAD?: { readonly name?: string; readonly commit?: string };
  readonly indexChanges: ReadonlyArray<GitChange>;
  readonly workingTreeChanges: ReadonlyArray<GitChange>;
  readonly mergeChanges: ReadonlyArray<GitChange>;
  readonly onDidChange: vscode.Event<void>;
}

interface GitInputBox {
  value: string;
}

interface GitRepository {
  readonly rootUri: vscode.Uri;
  readonly state: GitRepositoryState;
  readonly inputBox: GitInputBox;
}

interface GitAPI {
  readonly repositories: ReadonlyArray<GitRepository>;
  readonly onDidOpenRepository: vscode.Event<GitRepository>;
  getRepository(uri: vscode.Uri): GitRepository | null;
}

interface GitExtension {
  getAPI(version: 1): GitAPI;
}

// ─── Signature d'un état Git ──────────────────────────────────────────────────

/** Empreinte compacte de l'état Git à un instant donné. */
export interface GitStateSignature {
  branch:      string;
  headCommit:  string;
  stagedHash:  string;   // hash trié des chemins stagés + statuts
  mergeActive: boolean;
}

function hashChanges(changes: ReadonlyArray<GitChange>): string {
  // Signature stable : chemins + statuts triés, condensés.
  const parts = changes
    .map((c) => `${c.uri.fsPath}:${c.status}`)
    .sort();
  // djb2 — suffisant pour une comparaison d'égalité (pas cryptographique).
  let h = 5381;
  const s = parts.join("|");
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  }
  return (h >>> 0).toString(16);
}

// ─── Tracker ──────────────────────────────────────────────────────────────────

export class GitStateVersionTracker implements vscode.Disposable {
  private api?: GitAPI;
  private repo?: GitRepository;
  private repoListener?: vscode.Disposable;
  private openListener?: vscode.Disposable;

  /** Signature capturée au dernier scan réussi (référence de fraîcheur). */
  private scannedSignature?: GitStateSignature;

  private readonly _onDidChangeGitState = new vscode.EventEmitter<void>();
  /** Émis chaque fois que l'état Git diverge (stage/unstage/commit/branch). */
  readonly onDidChangeGitState = this._onDidChangeGitState.event;

  private readonly _onGitAvailable = new vscode.EventEmitter<boolean>();
  /** Émis quand un dépôt Git devient disponible ou indisponible. */
  readonly onGitAvailable = this._onGitAvailable.event;

  /**
   * Initialise la connexion à l'API Git native. Sûr à appeler même si
   * l'extension Git n'est pas encore active — réessaie sur openRepository.
   */
  async initialize(projectPath: string): Promise<boolean> {
    try {
      const ext = vscode.extensions.getExtension<GitExtension>("vscode.git");
      if (!ext) return false;
      if (!ext.isActive) await ext.activate();

      this.api = ext.exports.getAPI(1);
      this.bindRepository(projectPath);

      // Si le dépôt n'est pas encore chargé, attendre son ouverture.
      this.openListener = this.api.onDidOpenRepository(() => {
        if (!this.repo) this.bindRepository(projectPath);
      });

      return !!this.repo;
    } catch {
      return false;
    }
  }

  /** Vrai si un dépôt Git est actuellement disponible. */
  get available(): boolean {
    return !!this.repo;
  }

  /** Branche active courante (vide si indisponible). */
  get currentBranch(): string {
    return this.repo?.state.HEAD?.name ?? "";
  }

  /** Nom du dépôt (dernier segment de rootUri), ex. "tst_project". */
  get repoName(): string {
    if (!this.repo) return "";
    return this.repo.rootUri.fsPath.split(/[\\/]/).filter(Boolean).pop() ?? "";
  }

  /**
   * Écrit un message dans le champ de commit du Source Control de VS Code.
   * Retourne false si l'API Git n'est pas disponible.
   */
  setCommitMessage(message: string): boolean {
    if (!this.repo) return false;
    try {
      this.repo.inputBox.value = message;
      return true;
    } catch {
      return false;
    }
  }

  /** Nombre de fichiers actuellement stagés. */
  get stagedCount(): number {
    return this.repo?.state.indexChanges.length ?? 0;
  }

  /** Vrai si un merge/rebase est en cours (présence de conflits non résolus). */
  get mergeInProgress(): boolean {
    return (this.repo?.state.mergeChanges.length ?? 0) > 0;
  }

  /** Capture la signature courante comme référence (à appeler après un scan). */
  markScanned(): void {
    this.scannedSignature = this.captureSignature();
  }

  /** Invalide la référence — force l'état "jamais scanné". */
  reset(): void {
    this.scannedSignature = undefined;
  }

  /** Vrai si l'état Git a changé depuis le dernier markScanned(). */
  isStale(): boolean {
    if (!this.scannedSignature) return false; // jamais scanné → pas "périmé"
    const now = this.captureSignature();
    const prev = this.scannedSignature;
    return (
      now.branch !== prev.branch ||
      now.headCommit !== prev.headCommit ||
      now.stagedHash !== prev.stagedHash ||
      now.mergeActive !== prev.mergeActive
    );
  }

  // ── Interne ────────────────────────────────────────────────────────────────

  private captureSignature(): GitStateSignature {
    const st = this.repo?.state;
    return {
      branch:      st?.HEAD?.name ?? "",
      headCommit:  st?.HEAD?.commit ?? "",
      stagedHash:  st ? hashChanges(st.indexChanges) : "",
      mergeActive: (st?.mergeChanges.length ?? 0) > 0,
    };
  }

  private bindRepository(projectPath: string): void {
    if (!this.api) return;

    const target = vscode.Uri.file(projectPath);
    let repo =
      this.api.getRepository(target) ??
      this.api.repositories.find((r) =>
        projectPath
          .toLowerCase()
          .startsWith(r.rootUri.fsPath.toLowerCase()),
      ) ??
      this.api.repositories[0];

    if (!repo) return;

    this.repo = repo;
    this.repoListener?.dispose();
    this.repoListener = repo.state.onDidChange(() => {
      this._onDidChangeGitState.fire();
    });
    this._onGitAvailable.fire(true);
  }

  dispose(): void {
    this.repoListener?.dispose();
    this.openListener?.dispose();
    this._onDidChangeGitState.dispose();
    this._onGitAvailable.dispose();
  }
}
