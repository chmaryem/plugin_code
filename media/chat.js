(function () {
  "use strict";
  const vscode = acquireVsCodeApi();
  const messagesEl   = document.getElementById("messages");
  const emptyStateEl = document.getElementById("empty-state");
  const emptyHintEl  = document.getElementById("empty-file-hint");
  const emptyCardsEl = document.getElementById("empty-cards");
  const quickChipsEl = document.getElementById("quick-chips");
  const contextBarEl = document.getElementById("context-bar");
  const input        = document.getElementById("input");
  const sendBtn      = document.getElementById("send");
  const stopBtn      = document.getElementById("btn-stop");
  const statusEl     = document.getElementById("status");
  const connBadgeEl  = document.getElementById("conn-badge");
  const btnNewChat   = document.getElementById("btn-new-chat");
  const btnSuggest   = document.getElementById("btn-suggest");
  const btnSessions  = document.getElementById("btn-sessions");
  const composer     = document.querySelector(".composer");
  const root         = document.querySelector(".chat-root");
  const drawerEl      = document.getElementById("sessions-drawer");
  const backdropEl    = document.getElementById("drawer-backdrop");
  const drawerList    = document.getElementById("sessions-list");
  const drawerSearch  = document.getElementById("sessions-search");
  const btnCloseDrawer = document.getElementById("btn-close-drawer");
  const btnDrawerNew   = document.getElementById("btn-drawer-new");
  let currentAssistantEl      = null;
  let currentAssistantContent = null;
  let currentAssistantText    = "";
  let currentGeneratedCode    = "";
  // True once `done` fired for the current turn → ignore any late/duplicate
  // `code` events re-emitted by the backend after the turn ended (astream_events
  // quirk) which otherwise render a 2nd code block with the full toolbar.
  let _turnFinished           = false;
  // True once a code card was rendered this turn → generation yields ONE code
  // block, so any further `code` event in the same turn is a duplicate.
  let _codeShownThisTurn      = false;
  let thinkingDotsEl          = null;
  let conversationStarted     = false;
  let isGenerating            = false;
  let activeCtx = {
    fileName: null, filePath: null, language: null,
    selection: null, issues: null, branch: null, smartPrompts: [],
  };
  let chipEnabled = { file: true, selection: true, issues: true };
  let chatHistory = [];

  let _allSessions = [];

 
  let _lastSmartPrompts = [];
  let _suggestOpen      = false;

  // ── Current plan metadata (set by plan event, consumed by done) ────────────
  let _currentPlanData = null;

  // ── Scroll ─────────────────────────────────────────────────────────────────
  const scrollToBottom = () => { messagesEl.scrollTop = messagesEl.scrollHeight; };

  // ── Empty state ────────────────────────────────────────────────────────────
  function showEmptyState(visible) {
    if (emptyStateEl) { emptyStateEl.style.display = visible ? "flex" : "none"; }
  }

  // ── Connection badge ───────────────────────────────────────────────────────
  function setConnectionState(state) {
    if (!connBadgeEl) { return; }
    connBadgeEl.className = `conn-badge conn-${state}`;
    const labels = {
      checking:   "Checking…",
      connected:  "Connected",
      offline:    "Offline — start backend",
      generating: "Generating…",
    };
    connBadgeEl.title = labels[state] || state;
  }

  // ── Status text ────────────────────────────────────────────────────────────
  function setStatus(text) {
    if (statusEl) { statusEl.textContent = text || ""; }
  }

  // ── Input lock / unlock during generation ─────────────────────────────────
  function setGenerating(on) {
    isGenerating = on;
    if (input)   { input.disabled = on; }
    if (sendBtn) { sendBtn.style.display = on ? "none"         : "flex"; }
    if (stopBtn) { stopBtn.style.display = on ? "flex"         : "none"; }
    if (statusEl) {
      if (on) { statusEl.classList.add("loading"); }
      else    { statusEl.classList.remove("loading"); setStatus(""); }
    }
  }

  // Remove ```lang ... ``` fenced blocks (already shown as code cards), keep prose.
  function _stripFencedCode(text) {
    return String(text)
      .replace(/```[\w+.\-]*\n[\s\S]*?```/g, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  // ── Markdown renderer ──────────────────────────────────────────────────────
  function renderMarkdown(text) {
    if (!text) { return ""; }
    let h = text
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

    // Extract fenced code blocks before \n→<br> so newlines inside code are preserved.
    // After the substitution, \x00CB0\x00 etc. are restored with the original content.
    const _blocks = [];
    h = h.replace(/```(\w*)\n([\s\S]*?)```/g, (_, lang, code) => {
      const escaped   = code.trimEnd();
      const langClass = lang ? ` class="language-${lang}"` : "";
      const langLabel = lang ? `<div class="code-lang">${lang}</div>` : "";
      const idx = _blocks.length;
      _blocks.push(`<div class="code-wrap">${langLabel}<pre><code${langClass}>${escaped}</code></pre></div>`);
      return `\x00CB${idx}\x00`;
    });

    h = h.replace(/`([^`\n]+)`/g, "<code>$1</code>");
    h = h.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
    h = h.replace(/(?<!\*)\*(?!\*)([^*\n]+)(?<!\*)\*(?!\*)/g, "<em>$1</em>");
    h = h.replace(/^### (.+)$/gm, "<h4>$1</h4>");
    h = h.replace(/^## (.+)$/gm,  "<h3>$1</h3>");
    h = h.replace(/^# (.+)$/gm,   "<h3>$1</h3>");
    h = h.replace(/^\d+\.\s(.+)$/gm, "• $1");
    h = h.replace(/^[-*]\s(.+)$/gm,  "• $1");
    h = h.replace(/\n\n/g, "</p><p>").replace(/\n/g, "<br>");

    // Restore code blocks with original newlines intact
    _blocks.forEach((block, idx) => { h = h.replace(`\x00CB${idx}\x00`, block); });

    return `<p>${h}</p>`;
  }

  // ── Message creation ───────────────────────────────────────────────────────
  function addMessage(role, text, data) {
    showEmptyState(false);

    const el = document.createElement("article");
    el.className = `message ${role}`;

    const label = document.createElement("div");
    label.className   = "message-label";
    label.textContent = role === "user" ? "You" : "Code Auditor";

    const content = document.createElement("div");
    content.className = "message-content";
    if (role === "user") {
      content.textContent = text || "";
    } else {
      content.innerHTML = renderMarkdown(text || "");
      if (text) { _upgradeCodeBlocks(content, (data && data.target_file) || ""); }
    }

    el.appendChild(label);
    el.appendChild(content);
    if (data) { _appendMetadata(el, data); }

    messagesEl.appendChild(el);
    scrollToBottom();
    return { el, content };
  }

  function _appendMetadata(el, data) {
    if (!data) { return; }
    const plan = _currentPlanData || {};
    const hasAgents = Array.isArray(plan.selected_agents) && plan.selected_agents.length > 0;
    if (data.intent || data.context_level || data.target_file || hasAgents) {
      const meta  = document.createElement("div");
      meta.className = "chat-meta";
      const parts = [];
      if (data.intent)        { parts.push(`intent: ${data.intent}`); }
      if (data.context_level) { parts.push(`mode: ${data.context_level}`); }
      if (hasAgents)          { parts.push(`agents: ${plan.selected_agents.join(", ")}`); }
      if (data.target_file)   { parts.push(`file: ${_shortPath(data.target_file)}`); }
      if (data.elapsed || data.elapsed_seconds) {
        parts.push(`${data.elapsed || data.elapsed_seconds}s`);
      }
      meta.textContent = parts.join(" · ");
      el.appendChild(meta);
    }

    // The code is already shown once via the `code` event this turn — do NOT
    // render it a second time here. Only render from metadata when no code card
    // was shown this turn (e.g. restoring history, which has no `code` event).
    const genCode = data.generated_code || currentGeneratedCode || "";
    if (genCode && !_codeShownThisTurn) {
      const _isNew = !!(_currentPlanData &&
        ["new_class", "code_generation", "test_generation"].indexOf(_currentPlanData.intent) !== -1);
      _appendCodeBlock(el, genCode, data.language || "", data.target_file || "", _isNew);
    }

    if (data.generation_valid === false) {
      const err = document.createElement("div");
      err.className   = "generation-meta invalid";
      err.textContent = `Validation failed: ${(data.generation_errors || []).join(", ")}`;
      el.appendChild(err);
    } else if (genCode) {
      const ok = document.createElement("div");
      ok.className   = "generation-meta valid";
      ok.textContent = "✓ Validated";
      el.appendChild(ok);
    }

    if (data.suggested_files && data.suggested_files.length > 0) {
      const p = document.createElement("div");
      p.className   = "suggested-path";
      p.textContent = `Suggested: ${data.suggested_files[0]}`;
      el.appendChild(p);
    }
  }

  function _appendCodeBlock(parent, codeText, language, filePath, isNewCode) {
    if (!codeText || !codeText.trim()) { return; }

    const wrap = document.createElement("div");
    wrap.className = "code-wrap";

    if (language) {
      const langEl       = document.createElement("div");
      langEl.className   = "code-lang";
      langEl.textContent = language;
      wrap.appendChild(langEl);
    }

    const pre  = document.createElement("pre");
    const code = document.createElement("code");
    code.textContent = codeText;
    if (language) { code.className = `language-${language}`; }
    pre.appendChild(code);

    // ── Code actions bar ───────────────────────────────────────────────────
    const actions = document.createElement("div");
    actions.className = "code-actions";

    // Copy
    const copyBtn = document.createElement("button");
    copyBtn.textContent = "Copy";
    copyBtn.dataset.copyBtn = "1";
    copyBtn.dataset.copyCode = codeText;
    copyBtn.onclick = () => {
      vscode.postMessage({ command: "copyCode", code: codeText });
      copyBtn.dataset.waiting = "1";
    };

    // Insert — smart-applies (replaces function by name); falls back to cursor insert
    const insertBtn = document.createElement("button");
    insertBtn.textContent = "Insert";
    insertBtn.title       = "Insert at the location of the erroneous code";
    insertBtn.onclick     = () => vscode.postMessage({ command: "insertCode", code: codeText, filePath: filePath || activeCtx.filePath || "" });

    // Replace selection
    const replaceBtn = document.createElement("button");
    replaceBtn.textContent = "Replace";
    replaceBtn.title       = "Replace active selection";
    replaceBtn.onclick     = () => vscode.postMessage({ command: "replaceCode", code: codeText });

    // Open diff
    const diffBtn = document.createElement("button");
    diffBtn.textContent = "Diff";
    diffBtn.title       = "Preview changes in diff editor";
    diffBtn.onclick     = () => vscode.postMessage({
      command: "openDiff",
      code:     codeText,
      filePath: filePath || (activeCtx.filePath || ""),
    });

    // Apply patch
    const applyBtn = document.createElement("button");
    applyBtn.textContent = "Apply";
    applyBtn.title       = "Apply patch to file";
    applyBtn.className   = "apply-btn";
    applyBtn.onclick     = () => {
      applyBtn.textContent = "Applying…";
      applyBtn.disabled    = true;
      vscode.postMessage({
        command:  "applyPatch",
        code:     codeText,
        filePath: filePath || (activeCtx.filePath || ""),
      });
      setTimeout(() => { applyBtn.textContent = "Apply"; applyBtn.disabled = false; }, 3000);
    };

    // New file — save generated NEW code (tests / new class / new file) to a file
    const newFileBtn = document.createElement("button");
    newFileBtn.textContent = "New file";
    newFileBtn.title       = "Save as a new file in the project";
    newFileBtn.onclick     = () => vscode.postMessage({
      command:  "newFile",
      code:     codeText,
      language: language || "",
      filePath: filePath || (activeCtx.filePath || ""),
    });

    actions.appendChild(copyBtn);
    if (isNewCode) {
      // Code nouveau (nouveau fichier / tests / nouvelle classe) : rien à remplacer
      // dans un fichier existant → on ne propose que Copy + New file.
      actions.appendChild(newFileBtn);
    } else {
      // Code qui modifie du code existant → actions d'application in-place.
      // « New file » est réservé à la génération d'un NOUVEAU fichier/test
      // (branche isNewCode ci-dessus) — pas aux corrections → non affiché ici.
      actions.appendChild(insertBtn);
      actions.appendChild(replaceBtn);
      actions.appendChild(diffBtn);
      actions.appendChild(applyBtn);
    }
    pre.appendChild(actions);
    wrap.appendChild(pre);
    parent.appendChild(wrap);
  }

  function _shortPath(p) {
    if (!p) { return ""; }
    return String(p).split(/[\\/]/).slice(-2).join("/");
  }

  function _upgradeCodeBlocks(container, targetFile) {
    if (!container) { return; }
    const fp = targetFile || activeCtx.filePath || "";

    container.querySelectorAll(".code-wrap pre").forEach((pre) => {
      if (pre.querySelector(".code-actions")) { return; }
      const codeEl = pre.querySelector("code");
      if (!codeEl || !codeEl.textContent.trim()) { return; }
      const codeText = codeEl.textContent;

      const actions = document.createElement("div");
      actions.className = "code-actions";

      const copyBtn = document.createElement("button");
      copyBtn.textContent = "Copy";
      copyBtn.dataset.copyBtn = "1";
      copyBtn.dataset.copyCode = codeText;
      copyBtn.onclick = () => {
        vscode.postMessage({ command: "copyCode", code: codeText });
        copyBtn.dataset.waiting = "1";
      };

      const insertBtn = document.createElement("button");
      insertBtn.textContent = "Insert";
      insertBtn.title       = "Insert at the location of the erroneous code";
      insertBtn.onclick     = () => vscode.postMessage({ command: "insertCode", code: codeText, filePath: fp });

      const diffBtn = document.createElement("button");
      diffBtn.textContent = "Diff";
      diffBtn.title       = "Preview full-file diff at the changed lines";
      diffBtn.onclick     = () => vscode.postMessage({ command: "openDiff", code: codeText, filePath: fp });

      const applyBtn = document.createElement("button");
      applyBtn.textContent = "Apply";
      applyBtn.className   = "apply-btn";
      applyBtn.title       = "Apply patch directly to file";
      applyBtn.onclick = () => {
        applyBtn.textContent = "Applying…";
        applyBtn.disabled    = true;
        vscode.postMessage({ command: "applyPatch", code: codeText, filePath: fp });
        setTimeout(() => { applyBtn.textContent = "Apply"; applyBtn.disabled = false; }, 3000);
      };

      const lang = (codeEl.className.match(/language-(\w+)/) || [])[1] || "";
      const newFileBtn = document.createElement("button");
      newFileBtn.textContent = "New file";
      newFileBtn.title       = "Save as a new file in the project";
      newFileBtn.onclick     = () => vscode.postMessage({ command: "newFile", code: codeText, language: lang, filePath: fp });

      actions.appendChild(copyBtn);
      actions.appendChild(insertBtn);
      actions.appendChild(diffBtn);
      actions.appendChild(applyBtn);
      // « New file » uniquement pour une génération de NOUVEAU fichier/test.
      // Les blocs de code d'une correction/explication (ex. « Corrected Code »
      // d'un « Find bugs ») ne doivent pas proposer la création de fichier.
      const _isGenTurn = !!(_currentPlanData &&
        ["new_class", "code_generation", "test_generation"].indexOf(_currentPlanData.intent) !== -1);
      if (_isGenTurn) { actions.appendChild(newFileBtn); }
      pre.appendChild(actions);
    });
  }

  let _thinkingStartedAt = 0;
  let _thinkingTimer     = null;

  function showThinkingDots() {
    if (thinkingDotsEl) { return; }
    showEmptyState(false);
    _thinkingStartedAt = Date.now();

    const wrapper  = document.createElement("article");
    wrapper.className = "message assistant";
    wrapper.id        = "_thinking";

    const label    = document.createElement("div");
    label.className   = "message-label";
    label.textContent = "Code Auditor";

    const content  = document.createElement("div");
    content.className = "message-content";

    const dots     = document.createElement("div");
    dots.className    = "thinking-dots";
    dots.innerHTML    = "<span></span><span></span><span></span>";

    const statusLine = document.createElement("div");
    statusLine.className = "thinking-status";
    statusLine.id        = "_thinking-status";
    statusLine.textContent = "Starting...";

    const stageLine = document.createElement("div");
    stageLine.className = "thinking-stage";
    stageLine.id        = "_thinking-stage";

    content.appendChild(dots);
    content.appendChild(statusLine);
    content.appendChild(stageLine);
    wrapper.appendChild(label);
    wrapper.appendChild(content);
    messagesEl.appendChild(wrapper);
    thinkingDotsEl = wrapper;

    // Tick: update elapsed time every second
    _thinkingTimer = setInterval(() => {
      const stageEl = document.getElementById("_thinking-stage");
      if (stageEl) {
        const elapsed = ((Date.now() - _thinkingStartedAt) / 1000).toFixed(1);
        stageEl.textContent = elapsed + "s";
      }
    }, 1000);

    scrollToBottom();
  }

  function updateThinkingStatus(text) {
    const el = document.getElementById("_thinking-status");
    if (el && text) { el.textContent = text; }
  }

  function removeThinkingDots() {
    if (_thinkingTimer) { clearInterval(_thinkingTimer); _thinkingTimer = null; }
    if (thinkingDotsEl) { thinkingDotsEl.remove(); thinkingDotsEl = null; }
  }

  // ── Streaming ──────────────────────────────────────────────────────────────
  function startAssistantMessage() {
    removeThinkingDots();
    currentAssistantText    = "";
    currentGeneratedCode    = "";
    _currentPlanData        = null;
    const created           = addMessage("assistant", "");
    currentAssistantEl      = created.el;
    currentAssistantContent = created.content;
  }

  function appendAssistantToken(token) {
    if (!currentAssistantEl || !currentAssistantContent) { startAssistantMessage(); }
    currentAssistantText += token || "";
    currentAssistantContent.innerHTML = renderMarkdown(currentAssistantText);
    scrollToBottom();
  }

  function finishAssistantMessage(data) {
    removeThinkingDots();
    if (!currentAssistantEl) { startAssistantMessage(); }
    // When no token events arrived (sync LLM path: code_generation, validate, etc.),
    // render the full response from the done event directly.
    let _responseText = (data && data.response) || "";
    // De-dup: if the code was already shown via a `code` event (generation),
    // strip fenced code blocks from the final response so it isn't rendered twice.
    if (currentGeneratedCode && _responseText) {
      _responseText = _stripFencedCode(_responseText);
    }
    if (!currentAssistantText && _responseText) {
      currentAssistantText = _responseText;
      if (currentAssistantContent) {
        currentAssistantContent.innerHTML = renderMarkdown(currentAssistantText);
      }
    }
    if (data) {
      _appendMetadata(currentAssistantEl, {
        ...data,
        generated_code: currentGeneratedCode || data.generated_code || "",
        target_file:    data.target_file || activeCtx.filePath || "",
      });
    }
    // Upgrade any fenced code blocks that were streamed as raw markdown.
    // Use the target file from the done event so Diff/Apply/Insert all point
    // at the correct file even if the active editor changed during generation.
    const _msgTargetFile = (data && data.target_file) || activeCtx.filePath || "";
    _upgradeCodeBlocks(currentAssistantEl, _msgTargetFile);
    if (currentAssistantText.trim()) { _pushHistory("assistant", currentAssistantText); }
    currentAssistantEl      = null;
    currentAssistantContent = null;
    currentAssistantText    = "";
    currentGeneratedCode    = "";
    _currentPlanData        = null;
    _codeShownThisTurn      = false;
    scrollToBottom();
  }

  // ── History (local) ────────────────────────────────────────────────────────
  function _pushHistory(role, text) {
    chatHistory.push({ role, text, timestamp: Date.now(), contextFile: activeCtx.fileName || undefined });
    if (chatHistory.length > 40) { chatHistory = chatHistory.slice(-40); }
    vscode.postMessage({ command: "saveHistory", messages: chatHistory });
  }

  function _addHistorySeparator() {
    const sep   = document.createElement("div");
    sep.className = "history-sep";
    const inner = document.createElement("span");
    inner.textContent = "Previous session";
    sep.appendChild(inner);
    messagesEl.appendChild(sep);
  }

  // showSeparator defaults to true (startup restore); pass false when loading
  // a session from the drawer so no "Previous session" header appears.
  function restoreHistory(messages, showSeparator) {
    if (!messages || messages.length === 0) { return; }
    showEmptyState(false);
    if (showSeparator !== false) { _addHistorySeparator(); }
    messages.forEach((m) => { addMessage(m.role, m.text); });
    chatHistory = [...messages];
    _startConversation();
    scrollToBottom();
  }

  // ── Context management ─────────────────────────────────────────────────────
  function setEnrichedContext(ctx) {
    const fileChanged = ctx.fileName !== activeCtx.fileName;
    activeCtx = { ...ctx };
    if (fileChanged) { chipEnabled = { file: true, selection: true, issues: true }; }
    if (!ctx.selection) { chipEnabled.selection = true; }

    _updateContextPill();
    _renderContextBar();
    _updateEmptyHint();
    if (!conversationStarted) { _renderSmartPrompts(ctx.smartPrompts || []); }
  }

  function _updateEmptyHint() {
    if (!emptyHintEl) { return; }
    if (activeCtx.fileName) {
      emptyHintEl.textContent = activeCtx.fileName;
    } else {
      emptyHintEl.textContent = "Open a file to get started";
    }
  }

  function _updateContextPill() {
    const pill = document.getElementById("context-pill");
    if (!pill) { return; }
    if (!activeCtx.fileName) { pill.style.display = "none"; return; }
    pill.style.display = "inline-flex";
    pill.innerHTML = "";
    const dot  = document.createElement("span"); dot.className  = "context-dot";
    const name = document.createElement("span"); name.className = "context-name";
    name.textContent = activeCtx.fileName;
    pill.appendChild(dot);
    pill.appendChild(name);
    pill.title = activeCtx.filePath || activeCtx.fileName;
  }

  function _renderContextBar() {
    if (!contextBarEl) { return; }
    contextBarEl.innerHTML = "";
    let hasAny = false;

    // File chip
    if (chipEnabled.file && activeCtx.fileName) {
      contextBarEl.appendChild(_buildChip("file", activeCtx.fileName, "◈", "context-chip file-chip", activeCtx.filePath));
      hasAny = true;
    }

    // Language chip (always visible if file open)
    if (activeCtx.language && activeCtx.fileName) {
      const langChip = document.createElement("span");
      langChip.className   = "context-chip lang-chip";
      langChip.textContent = activeCtx.language;
      contextBarEl.appendChild(langChip);
      hasAny = true;
    }

    // Selection chip
    if (chipEnabled.selection && activeCtx.selection) {
      const { lineStart, lineEnd } = activeCtx.selection;
      const label = lineStart === lineEnd ? `line ${lineStart}` : `lines ${lineStart}–${lineEnd}`;
      contextBarEl.appendChild(_buildChip("selection", label, "⌗", "context-chip sel-chip"));
      hasAny = true;
    }

    // Issues chip
    if (chipEnabled.issues && activeCtx.issues && activeCtx.issues.count > 0) {
      const { count, critical } = activeCtx.issues;
      const label = critical > 0
        ? `${critical} critical issue${critical !== 1 ? "s" : ""}`
        : `${count} issue${count !== 1 ? "s" : ""}`;
      const cls = `context-chip issues-chip${critical > 0 ? " critical" : ""}`;
      contextBarEl.appendChild(_buildChip("issues", label, "⚑", cls));
      hasAny = true;
    }

    contextBarEl.style.display = hasAny ? "flex" : "none";
  }

  function _buildChip(type, label, icon, className, tooltip) {
    const chip    = document.createElement("span");
    chip.className = className;
    if (tooltip) { chip.title = tooltip; }

    const iconEl  = document.createElement("span"); iconEl.className  = "chip-icon"; iconEl.textContent = icon;
    const textEl  = document.createElement("span"); textEl.className  = "chip-text"; textEl.textContent = label;
    const closeEl = document.createElement("button");
    closeEl.className   = "chip-close";
    closeEl.textContent = "\xD7";
    closeEl.title       = "Dismiss";
    closeEl.onclick = (e) => {
      e.stopPropagation();
      chipEnabled[type] = false;
      _renderContextBar();
    };

    // lang-chip and branch-chip have no close button
    chip.appendChild(iconEl);
    chip.appendChild(textEl);
    if (type !== "lang" && type !== "branch") { chip.appendChild(closeEl); }
    return chip;
  }

  // ── Smart prompts ──────────────────────────────────────────────────────────
  function _renderSmartPrompts(prompts) {
    _lastSmartPrompts = prompts || [];
    if (!quickChipsEl || conversationStarted) { return; }
    if (!prompts || prompts.length === 0) {
      quickChipsEl.innerHTML = ""; quickChipsEl.style.display = "none"; return;
    }
    _fillChips(quickChipsEl, prompts);
    quickChipsEl.style.display = "flex";
  }

  function _fillChips(container, prompts) {
    container.innerHTML = "";
    prompts.forEach((p) => {
      const chip    = document.createElement("button");
      chip.className    = "quick-chip";
      chip.textContent  = p.label;
      chip.title        = p.text;
      chip.onclick = () => {
        addMessage("user", p.label);
        _pushHistory("user", p.label);
        _startConversation();
        showThinkingDots();
        if (_suggestOpen) { _closeSuggest(); }
        vscode.postMessage({
          command:    "ask",
          text:       p.text,
          targetFile: (chipEnabled.file && activeCtx.filePath) ? activeCtx.filePath : "",
        });
      };
      container.appendChild(chip);
    });
  }

  function _startConversation() {
    if (conversationStarted) { return; }
    conversationStarted = true;
    if (quickChipsEl) { quickChipsEl.style.display = "none"; }
    if (btnSuggest)   { btnSuggest.style.display = "inline-flex"; }
  }

  function _closeSuggest() {
    _suggestOpen = false;
    if (quickChipsEl) { quickChipsEl.style.display = "none"; }
    if (btnSuggest)   { btnSuggest.classList.remove("active"); }
  }

  if (btnSuggest) {
    btnSuggest.addEventListener("click", () => {
      _suggestOpen = !_suggestOpen;
      if (_suggestOpen && _lastSmartPrompts.length > 0) {
        _fillChips(quickChipsEl, _lastSmartPrompts);
        quickChipsEl.style.display = "flex";
        btnSuggest.classList.add("active");
      } else {
        _closeSuggest();
      }
    });
  }

  // ── Empty-state action cards ───────────────────────────────────────────────
  if (emptyCardsEl) {
    emptyCardsEl.addEventListener("click", (e) => {
      const card = e.target.closest(".empty-card");
      if (!card) { return; }
      vscode.postMessage({ command: "emptyCardAction", action: card.dataset.action });
    });
  }

  // ── Build enriched prompt ──────────────────────────────────────────────────
  function _buildEnrichedPrompt(userText) {
    const parts = [];

    if (chipEnabled.selection && activeCtx.selection) {
      const { text, lineStart, lineEnd } = activeCtx.selection;
      const lang = activeCtx.language || "";
      parts.push(`Selected code (lines ${lineStart}–${lineEnd}):\n\`\`\`${lang}\n${text}\n\`\`\``);
    }

    if (chipEnabled.issues && activeCtx.issues && activeCtx.issues.items && activeCtx.issues.items.length > 0) {
      const lines = activeCtx.issues.items.slice(0, 5)
        .map((i) => `• [${String(i.severity).toUpperCase()}] ${i.message}${i.line ? ` (line ${i.line})` : ""}`)
        .join("\n");
      parts.push(`Known issues in this file:\n${lines}`);
    }

    return parts.length === 0 ? userText : parts.join("\n\n") + "\n\n---\n\n" + userText;
  }

  // ── Attachments ────────────────────────────────────────────────────────────
  let attachments     = [];
  const MAX_ATTACH    = 5;
  const ATTACH_LIMIT  = 12000;

  const attachBar = document.createElement("div");
  attachBar.className    = "attachments";
  attachBar.style.display = "none";
  composer.parentNode.insertBefore(attachBar, composer);

  function _renderAttachments() {
    attachBar.innerHTML = "";
    if (!attachments.length) { attachBar.style.display = "none"; return; }
    attachBar.style.display = "flex";
    attachments.forEach((a, i) => {
      const chip = document.createElement("span");
      chip.className = "attach-chip";
      const name = document.createElement("span"); name.className = "attach-name"; name.textContent = "📎 " + a.name;
      const rm   = document.createElement("button");
      rm.className   = "attach-remove"; rm.textContent = "✕"; rm.title = "Remove";
      rm.onclick = () => { attachments.splice(i, 1); _renderAttachments(); };
      chip.appendChild(name); chip.appendChild(rm);
      attachBar.appendChild(chip);
    });
  }

  function _addAttachment(name, content) {
    if (attachments.length >= MAX_ATTACH) { return; }
    attachments.push({ name, content: content || "" });
    _renderAttachments();
  }

  async function _readLocalFiles(fileList) {
    for (const f of Array.from(fileList).slice(0, MAX_ATTACH)) {
      try { _addAttachment(f.name, await f.text()); } catch (_) { /* binary */ }
    }
  }

  const fileInput = document.createElement("input");
  fileInput.type     = "file"; fileInput.multiple = true; fileInput.style.display = "none";
  fileInput.addEventListener("change", async () => { await _readLocalFiles(fileInput.files); fileInput.value = ""; });

  const attachBtn = document.createElement("button");
  attachBtn.id    = "attach";
  attachBtn.title = "Attach a file as context";
  attachBtn.textContent = "📎";
  attachBtn.addEventListener("click", () => fileInput.click());

  composer.insertBefore(attachBtn, composer.firstChild);
  composer.appendChild(fileInput);

  // Drop overlay
  const dropOverlay = document.createElement("div");
  dropOverlay.className = "drop-overlay";
  dropOverlay.innerHTML = "<div class=\"drop-card\">Drop a file to analyze it · multiple files attach as context</div>";
  root.appendChild(dropOverlay);

  let _dragDepth = 0;
  root.addEventListener("dragenter", (e) => { e.preventDefault(); _dragDepth++; dropOverlay.classList.add("active"); });
  root.addEventListener("dragover",  (e) => { e.preventDefault(); });
  root.addEventListener("dragleave", (e) => {
    e.preventDefault();
    _dragDepth = Math.max(0, _dragDepth - 1);
    if (_dragDepth === 0) { dropOverlay.classList.remove("active"); }
  });
  root.addEventListener("drop", async (e) => {
    e.preventDefault(); _dragDepth = 0; dropOverlay.classList.remove("active");
    const dt = e.dataTransfer;
    if (!dt) { return; }
    if (dt.files && dt.files.length) { await _readLocalFiles(dt.files); return; }
    const uris = [];
    const resourceUrls = dt.getData("resourceurls");
    if (resourceUrls) { try { JSON.parse(resourceUrls).forEach((u) => uris.push(u)); } catch (_) {} }
    const uriList = dt.getData("text/uri-list");
    if (uriList) { uriList.split(/\r?\n/).forEach((line) => { const v = line.trim(); if (v && !v.startsWith("#")) { uris.push(v); } }); }
    if (uris.length) {
      vscode.postMessage({ command: "readDroppedFiles", uris: uris.slice(0, MAX_ATTACH), mode: uris.length === 1 ? "analyze" : "attach" });
    }
  });

  // ── Send ───────────────────────────────────────────────────────────────────
  function _addUserMessage(text, attachNames) {
    const created = addMessage("user", text);
    if (attachNames && attachNames.length) {
      const bar = document.createElement("div");
      bar.className = "msg-attachments";
      attachNames.forEach((n) => {
        const chip = document.createElement("span");
        chip.className   = "attach-chip small";
        chip.textContent = "📎 " + n;
        bar.appendChild(chip);
      });
      created.el.appendChild(bar);
      scrollToBottom();
    }
  }

  function ask() {
    if (isGenerating) { return; }
    const text = input.value.trim();
    if (!text && attachments.length === 0) { return; }

    const question = text || "Review the attached file(s).";
    let contextBlock = "";
    if (attachments.length) {
      contextBlock = attachments.map((a) => {
        const body    = a.content.slice(0, ATTACH_LIMIT);
        const clipped = a.content.length > ATTACH_LIMIT ? "\n… (truncated)" : "";
        return `File: ${a.name}\n\`\`\`\n${body}${clipped}\n\`\`\``;
      }).join("\n\n");
    }

    const enriched  = _buildEnrichedPrompt(question);
    const sendText  = contextBlock
      ? `Use the attached file context to answer.\n\n${contextBlock}\n\n---\n\n${enriched}`
      : enriched;

    const attachNames = attachments.map((a) => a.name);

    _addUserMessage(question, attachNames);
    _pushHistory("user", question);
    _startConversation();
    input.value = "";
    input.style.height = "auto";
    attachments = [];
    _renderAttachments();
    showThinkingDots();

    vscode.postMessage({
      command:    "ask",
      text:       sendText,
      targetFile: (chipEnabled.file && activeCtx.filePath) ? activeCtx.filePath : "",
    });
  }

  if (sendBtn) { sendBtn.addEventListener("click", ask); }
  if (stopBtn) { stopBtn.addEventListener("click", () => { vscode.postMessage({ command: "stopGeneration" }); }); }

  input.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { ask(); } });
  input.addEventListener("input",   () => {
    input.style.height = "auto";
    input.style.height = Math.min(input.scrollHeight, 130) + "px";
  });

  // ── New conversation (with confirmation if history exists) ─────────────────
  function newConversation(skipConfirm) {
    if (!skipConfirm && chatHistory.length > 0) {
      vscode.postMessage({ command: "confirmNewChat" });
      return;
    }
    _doNewConversation();
  }

  function _doNewConversation(fromServer) {
    messagesEl.innerHTML = "";
    const es = document.createElement("div");
    es.id = "empty-state"; es.className = "empty-state";
    es.innerHTML =
      "<div class=\"empty-header\">" +
        "<div class=\"empty-icon\">&#9889;</div>" +
        "<div class=\"empty-title\">What do you want to do?</div>" +
        "<div class=\"empty-sub\" id=\"empty-file-hint\">" + (activeCtx.fileName || "Open a file to get started") + "</div>" +
      "</div>" +
      "<div class=\"empty-cards\" id=\"empty-cards\">" +
        "<button class=\"empty-card\" data-action=\"bugs\"><span class=\"ec-label\">Find bugs</span></button>" +
        "<button class=\"empty-card\" data-action=\"security\"><span class=\"ec-label\">Security review</span></button>" +
        "<button class=\"empty-card\" data-action=\"explain\"><span class=\"ec-label\">Explain code</span></button>" +
        "<button class=\"empty-card\" data-action=\"tests\"><span class=\"ec-label\">Generate tests</span></button>" +
        "<button class=\"empty-card\" data-action=\"diagnostics\"><span class=\"ec-label\">Explain diagnostics</span></button>" +
      "</div>";
    messagesEl.appendChild(es);

    // Re-wire card clicks on the newly created DOM
    const newCards = document.getElementById("empty-cards");
    if (newCards) {
      newCards.addEventListener("click", (e) => {
        const card = e.target.closest(".empty-card");
        if (!card) { return; }
        vscode.postMessage({ command: "emptyCardAction", action: card.dataset.action });
      });
    }

    conversationStarted = false;
    chatHistory         = [];
    chipEnabled         = { file: true, selection: true, issues: true };
    _suggestOpen        = false;

    if (btnSuggest) { btnSuggest.style.display = "none"; btnSuggest.classList.remove("active"); }
    _renderContextBar();
    _renderSmartPrompts(_lastSmartPrompts);
    // Don't re-post when TS side already initiated the reset (avoids infinite loop)
    if (!fromServer) { vscode.postMessage({ command: "newConversation" }); }
  }

  if (btnNewChat) { btnNewChat.addEventListener("click", () => newConversation(false)); }

  // ── Sessions drawer ────────────────────────────────────────────────────────
  function openDrawer() {
    drawerEl.classList.add("open");
    backdropEl.classList.add("active");
    vscode.postMessage({ command: "openSessions" });
  }

  function closeDrawer() {
    drawerEl.classList.remove("open");
    backdropEl.classList.remove("active");
    if (drawerSearch) { drawerSearch.value = ""; }
    _renderSessionList(_allSessions);
  }

  if (btnSessions)     { btnSessions.addEventListener("click", openDrawer); }
  if (btnCloseDrawer)  { btnCloseDrawer.addEventListener("click", closeDrawer); }
  if (backdropEl)      { backdropEl.addEventListener("click", closeDrawer); }
  if (btnDrawerNew)    { btnDrawerNew.addEventListener("click", () => { closeDrawer(); newConversation(false); }); }

  if (drawerSearch) {
    drawerSearch.addEventListener("input", () => {
      const q = drawerSearch.value.toLowerCase();
      _renderSessionList(_allSessions.filter((s) => s.title.toLowerCase().includes(q)));
    });
  }

  function _renderSessionList(sessions) {
    if (!drawerList) { return; }
    drawerList.innerHTML = "";

    if (!sessions || sessions.length === 0) {
      const empty = document.createElement("div");
      empty.className   = "sessions-empty";
      empty.textContent = "No saved conversations";
      drawerList.appendChild(empty);
      return;
    }

    sessions.forEach((s) => {
      const item = document.createElement("div");
      item.className    = "session-item";
      item.dataset.id   = s.session_id;

      const body    = document.createElement("div");
      body.className = "session-body";
      body.addEventListener("click", () => {
        vscode.postMessage({ command: "loadSession", sessionId: s.session_id });
        closeDrawer();
      });

      const title   = document.createElement("div");
      title.className    = "session-title";
      title.textContent  = s.title || "Untitled";

      const meta    = document.createElement("div");
      meta.className    = "session-meta";
      const ago = _timeAgo(s.updated_at);
      meta.textContent  = `${s.message_count} msg${s.message_count !== 1 ? "s" : ""} · ${ago}`;
      if (s.workspace) { meta.textContent += ` · ${s.workspace}`; }

      body.appendChild(title);
      body.appendChild(meta);

      const actions = document.createElement("div");
      actions.className = "session-actions";

      // Rename
      const renameBtn = document.createElement("button");
      renameBtn.className   = "session-action-btn";
      renameBtn.title       = "Rename";
      renameBtn.textContent = "✎";
      renameBtn.onclick = async (e) => {
        e.stopPropagation();
        const newTitle = await _promptInline(item, s.title);
        if (newTitle && newTitle !== s.title) {
          s.title = newTitle;
          title.textContent = newTitle;
          vscode.postMessage({ command: "renameSession", sessionId: s.session_id, title: newTitle });
        }
      };

      // Delete
      const deleteBtn = document.createElement("button");
      deleteBtn.className   = "session-action-btn session-delete-btn";
      deleteBtn.title       = "Delete";
      deleteBtn.textContent = "\u{1F5D1}";
      deleteBtn.onclick = (e) => {
        e.stopPropagation();
        _confirmDelete(item, s, sessions);
      };

      actions.appendChild(renameBtn);
      actions.appendChild(deleteBtn);

      item.appendChild(body);
      item.appendChild(actions);
      drawerList.appendChild(item);
    });
  }

  function _confirmDelete(itemEl, session, sessions) {
    // Inline confirm row
    itemEl.classList.add("confirming");
    const conf = document.createElement("div");
    conf.className = "session-confirm";
    conf.innerHTML =
      "<span>Delete this conversation?</span>" +
      "<button class=\"conf-yes\">Delete</button>" +
      "<button class=\"conf-no\">Cancel</button>";
    itemEl.appendChild(conf);

    conf.querySelector(".conf-yes").onclick = () => {
      vscode.postMessage({ command: "deleteSession", sessionId: session.session_id });
      itemEl.remove();
      _allSessions = _allSessions.filter((s) => s.session_id !== session.session_id);
    };
    conf.querySelector(".conf-no").onclick = () => {
      conf.remove();
      itemEl.classList.remove("confirming");
    };
  }

  function _promptInline(itemEl, currentTitle) {
    return new Promise((resolve) => {
      const inp = document.createElement("input");
      inp.className   = "session-rename-input";
      inp.value       = currentTitle;
      itemEl.querySelector(".session-title").replaceWith(inp);
      inp.focus(); inp.select();

      const finish = () => {
        const val = inp.value.trim();
        const newTitle = document.createElement("div");
        newTitle.className    = "session-title";
        newTitle.textContent  = val || currentTitle;
        inp.replaceWith(newTitle);
        resolve(val || null);
      };
      inp.addEventListener("keydown", (e) => {
        if (e.key === "Enter")  { finish(); }
        if (e.key === "Escape") { inp.value = currentTitle; finish(); }
      });
      inp.addEventListener("blur", finish);
    });
  }

  function _timeAgo(isoString) {
    if (!isoString) { return ""; }
    const diff = Date.now() - new Date(isoString).getTime();
    const m = Math.floor(diff / 60000);
    if (m < 1)    { return "just now"; }
    if (m < 60)   { return `${m}m ago`; }
    const h = Math.floor(m / 60);
    if (h < 24)   { return `${h}h ago`; }
    return `${Math.floor(h / 24)}d ago`;
  }

  // ── Message handler (from extension) ──────────────────────────────────────
  window.addEventListener("message", (event) => {
    const msg = event.data;
    if (!msg || !msg.command) { return; }

    switch (msg.command) {

      case "setEnrichedContext":
        setEnrichedContext(msg);
        break;

      case "setContext":
        setEnrichedContext({ fileName: msg.fileName, filePath: msg.filePath, language: null, selection: null, issues: null, branch: null, smartPrompts: [] });
        break;

      case "restoreHistory":
        restoreHistory(msg.messages || []);
        break;

      case "conversationCleared":
        _doNewConversation(true);
        break;

      case "restoring":
        if (emptyStateEl) { emptyStateEl.classList.toggle("restoring", !!msg.value); }
        break;

      case "attachFiles":
        (msg.files || []).forEach((f) => _addAttachment(f.name, f.content || ""));
        break;

      case "loading":
        setGenerating(!!msg.value);
        break;

      case "status": {
        const elapsed = typeof msg.elapsed_ms === "number"
          ? ` (${(msg.elapsed_ms / 1000).toFixed(1)}s)`
          : "";
        const statusText = (msg.content || "") + elapsed;
        setStatus(statusText);
        updateThinkingStatus(msg.content || "");
        break;
      }

      case "connectionState":
        setConnectionState(msg.state);
        break;

      case "stopped": {
        removeThinkingDots();
        if (currentAssistantText.trim()) {
          finishAssistantMessage(null);
        } else {
          if (currentAssistantEl) { currentAssistantEl.remove(); }
          currentAssistantEl = null; currentAssistantContent = null;
          currentAssistantText = ""; currentGeneratedCode = "";
        }
        setStatus("■ Stopped");
        setTimeout(() => setStatus(""), 2000);
        setGenerating(false);
        break;
      }

      case "assistantStart":
        _turnFinished      = false;
        _codeShownThisTurn = false;
        startAssistantMessage();
        break;

      case "token":
        removeThinkingDots();
        appendAssistantToken(msg.content || "");
        break;

      case "plan": {
        if (!currentAssistantEl) { startAssistantMessage(); }
        const d = msg.data || {};
        // Store plan data so finishAssistantMessage can merge it into the single meta line
        _currentPlanData = d;
        // Update thinking bubble with human-readable intent label
        const intentLabels = {
          explain:         "Explaining code...",
          question:        "Searching context...",
          security_review: "Security analysis...",
          test_generation: "Generating tests...",
          git_question:    "Analyzing git...",
          ci_question:     "Analyzing CI/CD...",
          complete_fn:     "Completing function...",
          new_class:       "Generating class...",
          code_generation: "Generating code...",
        };
        updateThinkingStatus(intentLabels[d.intent] || "Processing...");
        scrollToBottom();
        break;
      }

      case "code": {
        // Ignore duplicate/late code events: after the turn finished, or once a
        // code card was already rendered this turn (generation yields ONE block).
        if (_turnFinished || _codeShownThisTurn) { break; }
        currentGeneratedCode = msg.content || currentGeneratedCode;
        if (!currentAssistantEl) { startAssistantMessage(); }
        // Le LLM de génération streame aussi le code (fencé) dans la prose : on le
        // retire pour ne pas l'afficher deux fois (prose streamée + cette carte).
        if (currentAssistantText && currentAssistantContent) {
          currentAssistantText = _stripFencedCode(currentAssistantText);
          currentAssistantContent.innerHTML = renderMarkdown(currentAssistantText);
        }
        // Code nouveau (nouvelle classe / génération / tests) → carte avec « New file » seul.
        const _isNewCode = !!(_currentPlanData &&
          ["new_class", "code_generation", "test_generation"].indexOf(_currentPlanData.intent) !== -1);
        _appendCodeBlock(
          currentAssistantEl,
          msg.content || "",
          msg.language || "",
          (_currentPlanData && _currentPlanData.target_file) || activeCtx.filePath || "",
          _isNewCode
        );
        _codeShownThisTurn = true;
        scrollToBottom();
        break;
      }

      case "done":
        finishAssistantMessage(msg.data || {});
        _turnFinished = true;   // toute réémission `code` tardive sera ignorée
        break;

      case "answer":
        removeThinkingDots();
        if (msg.data) { addMessage("assistant", msg.data.response, msg.data); }
        break;

      case "error":
        removeThinkingDots();
        if (currentAssistantEl) {
          currentAssistantEl.remove();
          currentAssistantEl = null; currentAssistantContent = null;
          currentAssistantText = ""; currentGeneratedCode = "";
        }
        addMessage("assistant error", msg.message || "An error occurred");
        break;

      case "copyDone": {
        // Confirm copy only once the extension has written to clipboard
        document.querySelectorAll("[data-copy-btn='1'][data-waiting='1']").forEach((btn) => {
          btn.textContent = "Copied ✓";
          delete btn.dataset.waiting;
          setTimeout(() => { btn.textContent = "Copy"; }, 1500);
        });
        break;
      }

      case "patchApplied": {
        const label = msg.message || "✓ Patch applied";
        setStatus(label);
        // Reset any apply/insert button that is still in "Applying…" state
        document.querySelectorAll(".apply-btn").forEach((btn) => {
          btn.textContent = "Applied ✓";
          btn.disabled    = false;
          setTimeout(() => { btn.textContent = "Apply"; }, 2000);
        });
        setTimeout(() => setStatus(""), 2500);
        break;
      }

      case "triggerAsk": {
        const sendText    = (msg.text    || "").trim();
        const displayText = (msg.displayText || msg.text || "").trim();
        if (!sendText) { break; }
        addMessage("user", displayText);
        _pushHistory("user", displayText);
        _startConversation();
        showThinkingDots();
        vscode.postMessage({ command: "ask", text: sendText, targetFile: msg.targetFile || "" });
        break;
      }

      case "sessions":
        _allSessions = msg.sessions || [];
        _renderSessionList(_allSessions);
        break;

      case "sessionLoaded": {
        // Pass fromServer=true to suppress the "newConversation" round-trip that
        // would wipe this.sessionId and then clear the restored messages.
        _doNewConversation(true);
        restoreHistory(msg.messages || [], false);   // false = no "Previous session" separator
        break;
      }
    }
  });

  // ── Initial render ─────────────────────────────────────────────────────────
  showEmptyState(true);
  _renderContextBar();

})();
