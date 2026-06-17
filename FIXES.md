# Extension — Points restants à résoudre

## État courant (déjà appliqué)
- Buffer silencieux : une card à la fois, drain après action utilisateur
- Priority preemption : commit_lint → impact → test_gap → kb → git_ready
- Detail-list dans la card : raisons de blocage / fichiers impactés inline
- "+N en attente" (non invasif)
- WebviewPanel card à la place du QuickPick pour les notifications

---

## Fixes à appliquer

### 1. Bug solo-cycle dans `laterCurrent()`
**Fichier :** `src/notifications/NotificationsProvider.ts`
**Problème :** Quand 1 seul item est dans la queue ET que le buffer a des items,
`later()` appelle `_promoteLater()` en interne → le même item revient au top.
Le buffer ne se vide jamais : le dev ne voit jamais la notification suivante.
**Fix :** Détecter le cycle (`next.id === prev.id`) et drainer le buffer avant `_render()`.

### 2. KB Reject non câblé
**Fichier :** `src/commands.ts` — bloc `else` de l'action handler
**Problème :** Cliquer Rejeter sur une card KB appelle `dismissCurrent()` mais
n'appelle pas `client.rejectKbRule()` → le pattern revient à chaque analyse.
**Fix :** Séparer le cas `action === 'reject' && notif.kind === 'kb'` →
appeler `client.rejectKbRule(language, pattern)` avant le dismiss.

### 3. "Voir les blockers" redondant (commit_lint)
**Fichiers :** `src/commands.ts` + `src/notifications/NotificationCardPanel.ts`
**Problème :** Le detail-list de la card affiche déjà les raisons.
Le bouton primaire ouvre un QuickPick avec les mêmes infos → double affichage inutile.
**Fix :** Renommer en "Ouvrir Git" → exécuter `workbench.view.scm`.
Card reste ouverte ; dev règle ses problèmes puis clique Ignorer.

### 4. test_gap "Générer les tests" ouvre le fichier sans générer
**Fichier :** `src/commands.ts` — case `test_gap`
**Problème :** L'action fait `vscode.open(filePath) + dismissCurrent()`.
Le label promet une génération de tests ; rien n'est généré.
**Fix :** Appeler `codeAuditor.generateTests` avec `filePath` en paramètre
(la commande accepte déjà un chemin optionnel depuis la session précédente).

### 5. Impact "Voir les fichiers" n'ouvre que le premier fichier
**Fichier :** `src/commands.ts` — case `impact`
**Problème :** Seul `files[0]` s'ouvre, puis la card est dismissée.
Si l'impact touche 5 fichiers, le dev ne peut pas naviguer vers les autres.
**Fix :** QuickPick avec tous les fichiers impactés (basename + path relatif).
Dev choisit → fichier s'ouvre. Card reste ouverte pour navigation multiple.

---

## Fichiers modifiés
| Fix | Fichier |
|-----|---------|
| 1   | `src/notifications/NotificationsProvider.ts` |
| 2   | `src/commands.ts` |
| 3   | `src/commands.ts` + `src/notifications/NotificationCardPanel.ts` |
| 4   | `src/commands.ts` |
| 5   | `src/commands.ts` |
