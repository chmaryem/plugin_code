        # Code Auditor — VS Code Extension & Visual Plugin

## What Is This Project?

This is the **frontend** of Code Auditor AI — a VS Code extension that provides intelligent, AI-powered code analysis directly inside the editor. It communicates with a **separate Python backend** (`code_auditor`) via HTTP REST and WebSocket.

> **This project is the UI layer only.** All analysis logic (LLM, RAG, Knowledge Graph, multi-agent pipeline) lives in the backend.

---

## Architecture Overview

```
┌─────────────────────────────────────────────────────┐
│  THIS PROJECT: plugin_code_auditor (TypeScript)      │
│  VS Code Extension + Dashboard Webview               │
│                                                      │
│  extension.ts ─── activate / deactivate              │
│  │  ├── Spawns Python backend as subprocess          │
│  │  ├── Registers commands, diagnostics, UI          │
│  │  └── Listens for onSave → auto-analyze            │
│  │                                                   │
│  ├── backendClient.ts ──── HTTP + WebSocket ──┐      │
│  ├── diagnostics.ts ──── squiggly lines       │      │
│  ├── codeActions.ts ──── Quick Fix 💡         │      │
│  ├── statusBar.ts ──── live score 🔴🟡🟢     │      │
│  ├── treeView.ts ──── sidebar issues panel    │      │
│  ├── commands.ts ──── 8 command handlers      │      │
│  └── webview/DashboardPanel.ts ───────────────┤      │
│      └── media/dashboard.{html,css,js}        │      │
└───────────────────────────────────────────────┼──────┘
                                                │
                                     HTTP REST + WebSocket
                                         port 8765
                                                │
┌───────────────────────────────────────────────┼──────┐
│  BACKEND: code_auditor (Python)               │      │
│  Location: C:\Users\Asus\Desktop\code_auditor │      │
│                                               ▼      │
│  api/server.py (FastAPI)                             │
│  ├── POST /analyze/file     ← full RAG+LLM pipeline │
│  ├── POST /analyze/project  ← architecture analysis │
│  ├── POST /watch/start|stop ← real-time watcher     │
│  ├── POST /git/status       ← git session tracking  │
│  ├── POST /git/branch       ← merge readiness       │
│  ├── POST /generate-tests   ← AI test generation    │
│  ├── GET  /health           ← server status          │
│  ├── GET  /stats            ← engine statistics      │
│  ├── GET  /results          ← cached analysis results│
│  └── WS   /ws               ← streaming events      │
│                                                      │
│  core/orchestrator.py                                │
│  ├── analyze_single(file) → AnalysisResult (JSON)    │
│  └── on_result callback → WebSocket broadcast        │
│                                                      │
│  Engine: LLM multi-model cascade (OpenAI→Gemini→Groq)│
│          RAG (ChromaDB vector store)                  │
│          Knowledge Graph (NetworkX)                   │
│          Redis MCP (caching + state)                  │
│          Multi-agent pipeline (analysis, conflict,    │
│            test generation, CI/CD)                    │
└──────────────────────────────────────────────────────┘
```

---

## Project Structure

```
plugin_code_auditor/
├── package.json                # Extension manifest
│                               #   8 commands, 5 settings
│                               #   Activity bar + tree view
│                               #   Context menus
├── tsconfig.json               # TypeScript → ES2021 CommonJS
├── webpack.config.js           # Bundle src/ → dist/extension.js
├── .vscode/
│   ├── launch.json             # F5 debug → Extension Dev Host
│   └── tasks.json              # Default build: webpack watch
│
├── src/
│   ├── extension.ts            # ENTRY POINT — lifecycle manager
│   │                           #   • Auto-starts Python backend
│   │                           #   • Registers all components
│   │                           #   • analyze-on-save listener
│   │
│   ├── backendClient.ts        # API CLIENT — talks to FastAPI
│   │                           #   • Typed methods for every endpoint
│   │                           #   • WebSocket connect/disconnect
│   │                           #   • Health check polling (waitForReady)
│   │
│   ├── commands.ts             # COMMAND HANDLERS — 8 commands
│   │                           #   • analyzeFile, analyzeProject
│   │                           #   • startWatch, stopWatch
│   │                           #   • generateTests, gitStatus
│   │                           #   • openDashboard, restartServer
│   │
│   ├── diagnostics.ts          # SQUIGGLY LINES in editor
│   │                           #   CRITICAL → Error (red underline)
│   │                           #   HIGH     → Warning (orange)
│   │                           #   MEDIUM   → Information (blue)
│   │                           #   LOW      → Hint (gray dots)
│   │
│   ├── codeActions.ts          # QUICK FIX provider
│   │                           #   💡 "Apply Code Auditor Fix"
│   │                           #   Replaces code with LLM fix
│   │
│   ├── statusBar.ts            # BOTTOM BAR indicator
│   │                           #   🔴 3 issues (critical)
│   │                           #   🟡 2 issues (high)
│   │                           #   🟢 Clean
│   │                           #   Click → opens dashboard
│   │
│   ├── treeView.ts             # SIDEBAR PANEL (Activity Bar)
│   │                           #   📁 file.py (3 issues)
│   │                           #     🔴 CRITICAL: SQL injection
│   │                           #     🟠 HIGH: Resource leak
│   │                           #   Click → navigates to line
│   │
│   └── webview/
│       └── DashboardPanel.ts   # WEBVIEW MANAGER
│                               #   Singleton panel
│                               #   postMessage ↔ dashboard.js
│                               #   Auto-refresh every 10s
│
└── media/
    ├── dashboard.css           # PREMIUM DARK THEME
    │                           #   Catppuccin Mocha palette
    │                           #   Glassmorphism cards
    │                           #   Micro-animations
    │                           #   Responsive grid
    │
    ├── dashboard.js            # DASHBOARD CLIENT LOGIC
    │                           #   Renders: stats cards, issues,
    │                           #   files, watch status, activity log
    │                           #   Receives data via postMessage
    │
    └── icon.svg                # Extension icon (shield + eye)
```

---

## Data Flow

### 1. Analyze File (manual or on-save)

```
User saves file.py
    │
    ▼
extension.ts (onDidSaveTextDocument)
    │
    ▼
backendClient.ts → POST /analyze/file {file_path, project_path}
    │
    ▼
Backend: orchestrator.analyze_single()
    │  Parse AST → RAG retrieval → LLM analysis → JSON
    │
    ▼
AnalysisResult JSON response
    │
    ├──→ diagnostics.ts    → squiggly lines in editor
    ├──→ codeActions.ts    → quick fix lightbulbs
    ├──→ statusBar.ts      → update issue count + color
    ├──→ treeView.ts       → update sidebar panel
    └──→ DashboardPanel.ts → push to webview
```

### 2. Watch Mode (real-time streaming)

```
User: "Code Auditor: Start Watch Mode"
    │
    ├──→ POST /watch/start {project_path}
    └──→ WebSocket connect ws://127.0.0.1:8765/ws
              │
              │  (file changes detected by backend watcher)
              │
              ▼
         WS message: {type: "analysis_result", data: AnalysisResult}
              │
              ├──→ diagnostics.ts (live squiggly updates)
              ├──→ treeView.ts (live sidebar updates)
              └──→ DashboardPanel.ts (live dashboard updates)
```

---

## Backend API Contract

### AnalysisResult (JSON response from POST /analyze/file)

```json
{
  "file_path": "/path/to/file.py",
  "language": "python",
  "score": 75,
  "strategy": "block_fix",
  "issues": [
    {
      "severity": "CRITICAL",
      "message": "SQL injection vulnerability in findUser()",
      "line": 42,
      "column": null,
      "source": "code-auditor",
      "code_snippet": "cursor.execute(f\"SELECT * FROM users WHERE id={user_id}\")",
      "suggestion": "Use parameterized queries instead of f-strings"
    }
  ],
  "fixes": [
    {
      "location": "findUser, line 42",
      "current_code": "cursor.execute(f\"SELECT * FROM users WHERE id={user_id}\")",
      "fixed_code": "cursor.execute(\"SELECT * FROM users WHERE id=?\", (user_id,))",
      "explanation": "Parameterized query prevents SQL injection"
    }
  ],
  "elapsed_seconds": 3.2,
  "rag_docs_used": 5,
  "raw_analysis": "..."
}
```

### Severity Mapping

| Backend Severity | VS Code DiagnosticSeverity | Editor Display |
|------------------|---------------------------|----------------|
| `CRITICAL` | `Error` (1) | Red underline |
| `HIGH` | `Warning` (2) | Orange underline |
| `MEDIUM` | `Information` (3) | Blue underline |
| `LOW` | `Hint` (4) | Gray dots |

---

## Extension Settings

| Setting | Type | Default | Description |
|---------|------|---------|-------------|
| `codeAuditor.serverUrl` | string | `http://127.0.0.1:8765` | Backend server URL |
| `codeAuditor.pythonPath` | string | `python` | Python executable path |
| `codeAuditor.backendPath` | string | `""` | Path to code_auditor/ (auto-detected if empty) |
| `codeAuditor.autoStart` | boolean | `true` | Auto-launch backend on activation |
| `codeAuditor.analyzeOnSave` | boolean | `true` | Analyze file on every Ctrl+S |

---

## Commands

| Command ID | Title | Trigger |
|-----------|-------|---------|
| `codeAuditor.analyzeFile` | Analyze Current File | Cmd+Shift+P or right-click |
| `codeAuditor.analyzeProject` | Analyze Entire Project | Cmd+Shift+P |
| `codeAuditor.startWatch` | Start Watch Mode | Cmd+Shift+P |
| `codeAuditor.stopWatch` | Stop Watch Mode | Cmd+Shift+P |
| `codeAuditor.generateTests` | Generate Tests | Cmd+Shift+P or right-click |
| `codeAuditor.openDashboard` | Open Dashboard | Cmd+Shift+P or click status bar |
| `codeAuditor.gitStatus` | Git Session Status | Cmd+Shift+P |
| `codeAuditor.restartServer` | Restart Backend | Cmd+Shift+P |

---

## Build & Run

```bash
# Install dependencies
npm install

# Compile (one-shot)
npm run compile

# Watch mode (continuous rebuild)
npm run watch

# Test in VS Code
# Press F5 → Extension Development Host opens
# Open a Python/Java/JS/TS project
# Cmd+Shift+P → "Code Auditor: Analyze Current File"

# Package as .vsix
npx vsce package
```

### Prerequisites

- Node.js >= 18
- The backend must be running: `cd code_auditor && python -m api.server --port 8765`
- Or set `codeAuditor.autoStart: true` (default) to auto-launch it

---

## Design System (Dashboard)

**Palette: Catppuccin Mocha**

| Token | Hex | Usage |
|-------|-----|-------|
| Base | `#1e1e2e` | Background |
| Surface | `#313244` | Cards, panels |
| Overlay | `#45475a` | Borders, hover |
| Text | `#cdd6f4` | Primary text |
| Subtext | `#a6adc8` | Labels, secondary |
| Muted | `#6c7086` | Disabled, hints |
| Critical | `#f38ba8` | Red — errors |
| High | `#fab387` | Orange — warnings |
| Medium | `#f9e2af` | Yellow — info |
| OK | `#a6e3a1` | Green — success |
| Accent | `#89b4fa` | Blue — primary |
| Lavender | `#b4befe` | Purple — accent |

---

## Key Dependencies

| Package | Purpose |
|---------|---------|
| `ws` | WebSocket client for Node.js (connects to backend /ws) |
| `@types/vscode` | VS Code extension API types |
| `webpack` + `ts-loader` | Bundle TypeScript → single JS file |
| `typescript` | TypeScript compiler |
