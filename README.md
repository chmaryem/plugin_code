# Code Auditor AI — VS Code Extension

Real-time, project-aware AI code analysis: Watch mode (WebSocket), inline fixes,
chat, Smart Git, and CI/CD intelligence, backed by a local FastAPI + LangGraph server.

## Sign-in (local mode)

The extension authenticates against the Code Auditor backend via a one-click
`vscode://` pairing handoff from the web dashboard's **Watch** page
("Open & connect VS Code"), or manually via **Code Auditor: Sign In**.

## Requirements

- The Code Auditor backend running locally (default `http://127.0.0.1:8765`).