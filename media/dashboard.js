/**
 * dashboard.js — Logique client du dashboard webview.
 *
 * Communication bidirectionnelle avec DashboardPanel.ts via postMessage :
 *   Extension → Webview : { command: "updateData", data: {...} }
 *   Webview → Extension : { command: "refresh" | "analyzeFile" | ... }
 */

(function () {
  // @ts-ignore — vscode API injecté par le webview
  const vscode = acquireVsCodeApi();

  // ── State ──────────────────────────────────────────────────────────────────

  let currentResults = {};
  let isWatching = false;

  // ── DOM Elements ───────────────────────────────────────────────────────────

  const els = {
    serverStatus: document.getElementById("serverStatus"),
    totalIssues: document.getElementById("totalIssues"),
    criticalCount: document.getElementById("criticalCount"),
    filesAnalyzed: document.getElementById("filesAnalyzed"),
    uptime: document.getElementById("uptime"),
    severityBar: document.getElementById("severityBar"),
    issuesList: document.getElementById("issuesList"),
    filesList: document.getElementById("filesList"),
    watchStatus: document.getElementById("watchStatus"),
    watchFiles: document.getElementById("watchFiles"),
    wsClients: document.getElementById("wsClients"),
    activityLog: document.getElementById("activityLog"),
    btnRefresh: document.getElementById("btnRefresh"),
    btnAnalyze: document.getElementById("btnAnalyze"),
    btnStartWatch: document.getElementById("btnStartWatch"),
    btnStopWatch: document.getElementById("btnStopWatch"),
  };

  // ── Button Handlers ────────────────────────────────────────────────────────

  els.btnRefresh?.addEventListener("click", () => {
    vscode.postMessage({ command: "refresh" });
    addLog("Refreshing...", "info");
  });

  els.btnAnalyze?.addEventListener("click", () => {
    vscode.postMessage({ command: "analyzeFile" });
    addLog("Analysis requested", "info");
  });

  els.btnStartWatch?.addEventListener("click", () => {
    vscode.postMessage({ command: "startWatch" });
    addLog("Starting watch mode...", "info");
  });

  els.btnStopWatch?.addEventListener("click", () => {
    vscode.postMessage({ command: "stopWatch" });
    addLog("Stopping watch mode...", "info");
  });

  // ── Message Handler (from extension) ───────────────────────────────────────

  window.addEventListener("message", (event) => {
    const msg = event.data;

    switch (msg.command) {
      case "updateData":
        updateDashboard(msg.data);
        break;
      case "newResult":
        handleNewResult(msg.data);
        break;
    }
  });

  // ── Update Dashboard ───────────────────────────────────────────────────────

  function updateDashboard(data) {
    const { stats, results, health, watchStatus } = data;

    // Server status
    if (health) {
      updateServerStatus(health.status);
    }

    // Stats cards
    if (stats) {
      els.filesAnalyzed.textContent = stats.engine?.analyzed || 0;
      els.wsClients.textContent = stats.server?.ws_clients || 0;

      const uptime = stats.server?.uptime_seconds || 0;
      els.uptime.textContent = formatUptime(uptime);
    }

    // Results
    if (results && Object.keys(results).length > 0) {
      currentResults = results;
      renderResults(results);
    }

    // Watch status
    if (watchStatus) {
      updateWatchStatus(watchStatus);
    }
  }

  function handleNewResult(result) {
    currentResults[result.file_path] = result;
    renderResults(currentResults);
    addLog(
      `Analysis complete: ${getFileName(result.file_path)} — ${result.issues.length} issue(s)`,
      result.issues.length > 0 ? "warning" : "success"
    );
  }

  // ── Renderers ──────────────────────────────────────────────────────────────

  function renderResults(results) {
    const allIssues = [];
    const files = [];
    let totalCritical = 0;
    let totalHigh = 0;
    let totalMedium = 0;
    let totalLow = 0;

    for (const [filePath, result] of Object.entries(results)) {
      files.push(result);
      for (const issue of result.issues || []) {
        allIssues.push({ ...issue, file_path: filePath });
        switch (issue.severity) {
          case "CRITICAL": totalCritical++; break;
          case "HIGH": totalHigh++; break;
          case "MEDIUM": totalMedium++; break;
          case "LOW": totalLow++; break;
        }
      }
    }

    // Update stat cards
    els.totalIssues.textContent = allIssues.length;
    els.criticalCount.textContent = totalCritical;
    els.filesAnalyzed.textContent = files.length;

    // Severity bar
    const total = allIssues.length || 1;
    els.severityBar.innerHTML = `
      <div class="sev-segment sev-critical" style="width:${(totalCritical / total) * 100}%"></div>
      <div class="sev-segment sev-high" style="width:${(totalHigh / total) * 100}%"></div>
      <div class="sev-segment sev-medium" style="width:${(totalMedium / total) * 100}%"></div>
      <div class="sev-segment sev-low" style="width:${(totalLow / total) * 100}%"></div>
    `;

    // Issues list
    if (allIssues.length > 0) {
      // Sort: CRITICAL first, then HIGH, MEDIUM, LOW
      const sevOrder = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
      allIssues.sort((a, b) => (sevOrder[a.severity] || 4) - (sevOrder[b.severity] || 4));

      els.issuesList.innerHTML = allIssues
        .slice(0, 50) // Limit to 50 for performance
        .map((issue) => `
          <div class="issue-item issue-${issue.severity.toLowerCase()}">
            <div class="issue-severity">${getSevEmoji(issue.severity)} ${issue.severity}</div>
            <div class="issue-message">${escapeHtml(issue.message)}</div>
            <div class="issue-location">${getFileName(issue.file_path)}${issue.line ? `:${issue.line}` : ""}</div>
          </div>
        `)
        .join("");
    } else {
      els.issuesList.innerHTML = `
        <div class="empty-state">
          <span class="empty-icon">✅</span>
          <p>No issues found. Your code is clean!</p>
        </div>
      `;
    }

    // Files list
    if (files.length > 0) {
      els.filesList.innerHTML = files
        .map((f) => {
          const name = getFileName(f.file_path);
          const issueCount = (f.issues || []).length;
          const hasCritical = (f.issues || []).some((i) => i.severity === "CRITICAL");
          const hasHigh = (f.issues || []).some((i) => i.severity === "HIGH");
          const badgeClass = hasCritical ? "badge-critical" : hasHigh ? "badge-high" : "badge-clean";
          const badgeText = issueCount > 0 ? `${issueCount} issue${issueCount > 1 ? "s" : ""}` : "Clean";

          return `
            <div class="file-item">
              <div>
                <div class="file-name">${escapeHtml(name)}</div>
                <div class="file-lang">${f.language || ""} · ${f.elapsed_seconds?.toFixed(1) || 0}s</div>
              </div>
              <div class="file-badges">
                <span class="badge ${badgeClass}">${badgeText}</span>
              </div>
            </div>
          `;
        })
        .join("");
    }
  }

  function updateServerStatus(status) {
    const statusMap = {
      ready: { text: "Online", class: "status-online" },
      initializing: { text: "Starting...", class: "status-initializing" },
    };
    const s = statusMap[status] || { text: "Offline", class: "status-offline" };
    els.serverStatus.textContent = s.text;
    els.serverStatus.className = `status-pill ${s.class}`;
  }

  function updateWatchStatus(ws) {
    const dot = els.watchStatus.querySelector(".watch-dot");
    const label = els.watchStatus.querySelector("span:last-child");

    if (ws.is_running) {
      dot.className = "watch-dot watch-dot-on";
      label.textContent = "Active";
      isWatching = true;
    } else {
      dot.className = "watch-dot watch-dot-off";
      label.textContent = "Inactive";
      isWatching = false;
    }

    els.watchFiles.textContent = ws.files_processed || 0;
  }

  // ── Activity Log ───────────────────────────────────────────────────────────

  function addLog(message, type) {
    const ts = new Date().toLocaleTimeString();
    const entry = document.createElement("div");
    entry.className = `log-entry log-${type || "info"}`;
    entry.textContent = `[${ts}] ${message}`;

    els.activityLog.insertBefore(entry, els.activityLog.firstChild);

    // Keep only last 50 entries
    while (els.activityLog.children.length > 50) {
      els.activityLog.removeChild(els.activityLog.lastChild);
    }
  }

  // ── Helpers ────────────────────────────────────────────────────────────────

  function getFileName(filePath) {
    return (filePath || "").split(/[/\\]/).pop() || filePath;
  }

  function getSevEmoji(severity) {
    return { CRITICAL: "🔴", HIGH: "🟠", MEDIUM: "🟡", LOW: "🔵" }[severity] || "⚪";
  }

  function formatUptime(seconds) {
    if (seconds < 60) { return `${Math.round(seconds)}s`; }
    if (seconds < 3600) { return `${Math.floor(seconds / 60)}m`; }
    return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
  }

  function escapeHtml(str) {
    const div = document.createElement("div");
    div.textContent = str || "";
    return div.innerHTML;
  }

  // ── Init ───────────────────────────────────────────────────────────────────

  vscode.postMessage({ command: "ready" });
  addLog("Dashboard initialized", "success");
})();
