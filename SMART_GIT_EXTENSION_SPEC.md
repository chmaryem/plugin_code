# Smart Git — Extension Integration Spec

> Document de référence pour l'agent responsable du design de l'extension VS Code.
> Il décrit toutes les features Smart Git disponibles dans le backend, les endpoints,
> les types TypeScript à ajouter, les commandes VS Code, les notifications et le comportement UX attendu.

---

## 1. Vue d'ensemble du système backend

Le module **Smart Git** est un système multi-agent LangGraph/LangChain exposé via FastAPI.
Toutes les features passent par le même graph LangGraph (`SmartGitGraph`) avec :
- un nœud de décision (`node_decide`) qui route selon l'intent détecté
- des nœuds spécialisés (un par feature)
- un nœud de synthèse (`node_synthesize`) qui formate la réponse en markdown

Point d'entrée unique : `POST /git/*` (préfixe `/git` sur tous les endpoints).

---

## 2. Endpoints disponibles

### Endpoints existants (avant cette session)

| Endpoint | Méthode | Description |
|---|---|---|
| `/git/status` | POST | Snapshot de session git (fichiers non commités, score de risque) |
| `/git/branch` | POST | Analyse branche feature vs base (merge readiness) |
| `/git/commit-msg` | POST | Génère un message de commit Conventional Commits depuis le diff stagé |
| `/git/conflicts` | POST | Résolution de conflits en dry-run (sans écriture disque) |
| `/git/pr/review` | POST | Revue de PR via GitHub API |
| `/git/pr/readiness` | POST | Vérifie si une PR est prête à merger |

### Nouveaux endpoints (F1, F3, F4, F6, F7)

| Endpoint | Méthode | Feature | Description |
|---|---|---|---|
| `/git/secret-scan` | POST | F1 | Scan les fichiers stagés pour détecter secrets/credentials |
| `/git/commit-lint` | POST | F3 | Valide un message de commit selon Conventional Commits |
| `/git/test-impact` | POST | F4 | Trouve les fichiers de test couverts par les changements |
| `/git/pr/cross-conflicts` | POST | F6 | Détecte les fichiers modifiés dans plusieurs PRs ouvertes |
| `/git/pr/description` | POST | F7 | Génère une description structurée de PR (LLM + cache Redis 6h) |

---

## 3. Payloads des requêtes et réponses

### Réponse commune `GitResponse`

Tous les endpoints retournent le même type `GitResponse` :

```typescript
interface GitResponse {
  response:           string;          // Texte markdown formaté (synthèse agent)
  intent:             string;          // Intent détecté par le decision agent
  confidence:         number;          // Score de confiance du routing (0-1)
  safe_mode:          boolean;         // true = pas d'écriture automatique
  elapsed_seconds:    number;          // Durée d'exécution
  session_snapshot:   Record<string, any>;
  branch_report:      Record<string, any>;
  commit_message:     string;
  changes:            Record<string, any>;
  conflict_report:    Record<string, any>;
  pr_report:          Record<string, any>;
  readiness_report:   Record<string, any>;
  // ── Nouveaux champs F1-F7 ──────────────────────────────────────────────
  secret_scan_report: SecretScanReport | Record<string, any>;
  commit_lint_report: CommitLintReport | Record<string, any>;
  test_impact_report: TestImpactReport | Record<string, any>;
  cross_pr_report:    CrossPRReport    | Record<string, any>;
  pr_description:     PRDescriptionReport | Record<string, any>;
  errors:             string[];
}
```

---

### F1 — Secret Scan

**Request :**
```typescript
interface GitSecretScanRequest {
  project_path: string;   // Chemin absolu du projet git
  session_id?:  string;
}
```

**Response champ `secret_scan_report` :**
```typescript
interface SecretScanReport {
  has_secrets:    boolean;           // true = commit BLOQUÉ
  total_findings: number;
  files_scanned:  number;
  findings: Array<{
    file:        string;             // Chemin relatif du fichier
    line:        number;
    pattern:     string;             // Nom du pattern (ex: "aws_access_key")
    masked:      string;             // Valeur masquée (ex: "AKIA****EXAMPLE")
    severity:    "critical" | "high" | "medium";
    remediation: string;             // Action recommandée
  }>;
  scan_duration_ms: number;
}
```

---

### F3 — Commit Message Linter

**Request :**
```typescript
interface GitCommitLintRequest {
  project_path:    string;
  commit_message?: string;   // Vide = lit COMMIT_EDITMSG automatiquement
  session_id?:     string;
}
```

**Response champ `commit_lint_report` :**
```typescript
interface CommitLintReport {
  is_valid:    boolean;
  score:       number;       // 0-100
  message:     string;       // Message analysé
  violations: Array<{
    rule:      string;
    severity:  "error" | "warning" | "info";
    message:   string;
  }>;
  suggestion:  string;       // Message corrigé proposé (ex: "feat(scope): description")
  type:        string;       // Type extrait (feat, fix, docs, …)
  scope:       string | null;
  description: string;
}
```

**Types Conventional Commits valides :**
`feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`, `wip`

---

### F4 — Test Impact Analysis

**Request :**
```typescript
interface GitTestImpactRequest {
  project_path:   string;
  changed_files?: string[];  // Vide = utilise les fichiers stagés automatiquement
  session_id?:    string;
}
```

**Response champ `test_impact_report` :**
```typescript
interface TestImpactReport {
  total_source_files: number;
  total_test_files:   number;
  coverage_ratio:     number;   // ex: 0.75 = 75% des fichiers source ont un test
  impacts: Array<{
    source_file:   string;
    test_files:    string[];    // Fichiers de test trouvés
    strategy:      "naming" | "import" | "both" | "none";
    covered:       boolean;
  }>;
  uncovered_files: string[];    // Fichiers source sans test
  suggested_actions: string[];  // Ex: "Generate tests for auth.py"
}
```

---

### F6 — Cross-PR Conflict Detection

**Request :**
```typescript
interface GitCrossPRRequest {
  owner:      string;
  repo:       string;
  base?:      string;   // Défaut: "main"
  pr_number?: number;   // PR courante à exclure de l'analyse
  session_id?: string;
}
```

**Response champ `cross_pr_report` :**
```typescript
interface CrossPRReport {
  total_conflicts: number;
  open_prs_analyzed: number;
  conflicts: Array<{
    file:       string;
    risk:       "high" | "medium" | "low";
    prs: Array<{
      number: number;
      title:  string;
      author: string;
      age_days: number;
    }>;
  }>;
  high_risk_count:   number;
  medium_risk_count: number;
}
```

**Niveaux de risque :**
- `high` : fichier modifié dans 3+ PRs ouvertes simultanément
- `medium` : fichier modifié dans 2 PRs
- `low` : 1 seule PR mais ancienne (> 7 jours)

---

### F7 — PR Auto-Description

**Request :**
```typescript
interface GitPRDescriptionRequest {
  project_path?: string;  // Mode local (git log)
  owner?:        string;  // Mode GitHub (si owner+repo+pr_number fournis)
  repo?:         string;
  pr_number?:    number;
  branch?:       string;  // Défaut: "HEAD"
  base?:         string;  // Défaut: "main"
  session_id?:   string;
}
```

**Response champ `pr_description` :**
```typescript
interface PRDescriptionReport {
  title:        string;
  body:         string;      // Markdown complet (## What, ## Why, ## How to test)
  from_cache:   boolean;     // true = résultat depuis Redis (LLM non appelé)
  branch:       string;
  base:         string;
  commit_count: number;
  files_changed: number;
  stats: {
    insertions: number;
    deletions:  number;
  };
}
```

---

## 4. Méthodes à ajouter dans `BackendClient.ts`

```typescript
// F1
async scanSecrets(projectPath: string): Promise<GitResponse> {
  return this.post("/git/secret-scan", { project_path: projectPath });
}

// F3
async lintCommitMessage(projectPath: string, commitMessage = ""): Promise<GitResponse> {
  return this.post("/git/commit-lint", {
    project_path: projectPath,
    commit_message: commitMessage,
  });
}

// F4
async analyzeTestImpact(projectPath: string, changedFiles: string[] = []): Promise<GitResponse> {
  return this.post("/git/test-impact", {
    project_path: projectPath,
    changed_files: changedFiles,
  });
}

// F6
async detectCrossPRConflicts(
  owner: string,
  repo: string,
  base = "main",
  prNumber = 0
): Promise<GitResponse> {
  return this.post("/git/pr/cross-conflicts", {
    owner,
    repo,
    base,
    pr_number: prNumber,
  });
}

// F7
async generatePRDescription(
  projectPath: string,
  branch = "HEAD",
  base = "main"
): Promise<GitResponse> {
  return this.post("/git/pr/description", {
    project_path: projectPath,
    branch,
    base,
  });
}
```

---

## 5. Commandes VS Code à enregistrer dans `package.json`

```json
[
  {
    "command": "codeAuditor.scanSecrets",
    "title": "Scan Staged Files for Secrets",
    "category": "Code Auditor",
    "icon": "$(shield)"
  },
  {
    "command": "codeAuditor.lintCommitMessage",
    "title": "Lint Commit Message",
    "category": "Code Auditor",
    "icon": "$(pass)"
  },
  {
    "command": "codeAuditor.analyzeTestImpact",
    "title": "Test Impact Analysis",
    "category": "Code Auditor",
    "icon": "$(beaker)"
  },
  {
    "command": "codeAuditor.detectCrossPR",
    "title": "Detect Cross-PR Conflicts",
    "category": "Code Auditor",
    "icon": "$(git-pull-request-draft)"
  },
  {
    "command": "codeAuditor.generatePRDescription",
    "title": "Generate PR Description",
    "category": "Code Auditor",
    "icon": "$(note)"
  }
]
```

---

## 6. Comportement UX par feature

### F1 — Secret Scanner

| Surface | Comportement |
|---|---|
| **Status Bar** | `$(shield) Scanning…` pendant l'appel |
| **Status Bar résultat** | `$(shield-x) Secrets found` rouge si findings, `$(shield-check) Clean` vert 30s |
| **Notification BLOQUANTE** | Modal si `has_secrets: true` — liste les fichiers + patterns masqués |
| **Boutons** | `[View Details]` ouvre QuickPick · `[Open File]` navigue au fichier |
| **Déclenchement** | Command Palette + automatique avant commit (via Watch ou hook) |

**QuickPick détail secrets :**
```
── config/db.py — line 12 ──────────────────────────
$(error) CRITICAL · database_password
  Valeur: db_pass****
  Action: Utiliser une variable d'environnement

── .env.local — line 3 ─────────────────────────────
$(warning) HIGH · aws_access_key
  Valeur: AKIA****EXAMPLE
  Action: Ajouter au .gitignore et révoquer la clé
```

---

### F3 — Commit Message Linter

| Surface | Comportement |
|---|---|
| **InputBox** | Pré-rempli avec le dernier message ou `COMMIT_EDITMSG` |
| **Validation inline** | Score et violations affichés en `detail` de l'InputBox |
| **Notification WARNING** | Non bloquante — `⚠️ Commit message: 3 violations` |
| **Bouton "Fix Message"** | Ré-ouvre l'InputBox avec `suggestion` pré-rempli |
| **Déclenchement** | Command Palette + automatiquement après `git commit --amend` |

**Format de la suggestion affiché :**
```
Suggestion: feat(auth): add OTP email login flow
Score: 92/100
```

---

### F4 — Test Impact Analysis

| Surface | Comportement |
|---|---|
| **Status Bar** | `$(beaker) 3 tests to run` si fichiers stagés sans couverture complète |
| **QuickPick** | Liste les tests groupés par fichier source avec stratégie (naming/import) |
| **Notification Watch** | `⚠️ No test found for auth.py` → bouton `[Generate Tests]` |
| **Bouton "Generate Tests"** | Appelle la commande existante `codeAuditor.generateTests` |
| **Déclenchement** | Command Palette + status bar click + automatique au save (Watch) |

**QuickPick :**
```
── services/auth.py ─────────────────────────────────
$(beaker) tests/test_auth.py        (naming convention)
$(beaker) tests/test_otp.py         (import grep)

── api/router.py ────────────────────────────────────
$(warning) No test found            [Generate Tests →]
```

---

### F6 — Cross-PR Conflict Detection

| Surface | Comportement |
|---|---|
| **Output Channel** | `Code Auditor — Smart Git` avec rapport complet |
| **Notification** | `🔴 2 cross-PR conflicts (HIGH risk)` si `high_risk_count > 0` |
| **Bouton** | `[View Details]` ouvre l'Output Channel |
| **Pré-requis** | Demande `owner/repo` via InputBox si non configuré dans les settings |
| **Déclenchement** | Command Palette uniquement (opération GitHub API) |

**Output Channel :**
```
Cross-PR Conflict Report — owner/repo
Analyzed 7 open PRs  ·  3 conflicts found

🔴 HIGH   api/auth.py
          PR #12 feat/oauth (alice, 3 days ago)
          PR #15 fix/session (bob, 1 day ago)

🟡 MEDIUM utils/cache.py
          PR #11 refactor/cache (alice, 8 days ago)
          PR #14 feat/redis (carol, 2 days ago)
```

---

### F7 — PR Auto-Description

| Surface | Comportement |
|---|---|
| **Progress** | `withProgress` notification `Generating PR description…` |
| **Résultat** | Document temporaire markdown ouvert en colonne de droite |
| **Bouton Copy** | `[Copy to Clipboard]` copie le `body` markdown |
| **Badge cache** | Message `(from cache)` si `from_cache: true` (Redis 6h) |
| **Déclenchement** | Command Palette uniquement |

**Document généré :**
```markdown
## What
- Add OTP email authentication flow
- Integrate JWT token refresh mechanism

## Why
Security requirement: passwordless login reduces credential exposure.

## How to test
1. POST /auth/send-otp with a valid email
2. Check email for 6-digit code
3. POST /auth/verify-otp → receives JWT
```

---

## 7. Récapitulatif des surfaces d'affichage

| Feature | Command Palette | Status Bar | Context Menu | Auto (Watch/save) | Output Channel |
|---|:---:|:---:|:---:|:---:|:---:|
| F1 Secret Scan | ✅ | ✅ rouge/vert | ✅ | ✅ pré-commit | — |
| F3 Commit Lint | ✅ | — | — | ✅ post-commit | — |
| F4 Test Impact | ✅ | ✅ beaker | ✅ | ✅ on save | — |
| F6 Cross-PR | ✅ | — | — | — | ✅ |
| F7 PR Description | ✅ | — | — | — | — |

---

## 8. Fichiers à modifier dans l'extension

| Fichier | Modifications |
|---|---|
| `src/backendClient.ts` | Ajouter 5 méthodes async + 5 interfaces TypeScript (section 3 + 4) |
| `src/commands.ts` | Enregistrer 5 nouvelles commandes avec leur UX (section 6) |
| `package.json` | Déclarer 5 commandes dans `contributes.commands` (section 5) |
| `src/statusBar.ts` | Ajouter méthodes `setSecretScan*` et `setTestImpact*` |

---

## 9. Settings VS Code à exposer (optionnel)

```json
"codeAuditor.smartGit.githubOwner": {
  "type": "string",
  "description": "GitHub owner for cross-PR and PR description features"
},
"codeAuditor.smartGit.githubRepo": {
  "type": "string",
  "description": "GitHub repository name"
},
"codeAuditor.smartGit.secretScanOnStage": {
  "type": "boolean",
  "default": true,
  "description": "Automatically scan secrets when staging files"
},
"codeAuditor.smartGit.lintCommitOnCommit": {
  "type": "boolean",
  "default": true,
  "description": "Automatically lint commit message before commit"
}
```
