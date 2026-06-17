(function () {
  const vscode = acquireVsCodeApi();

  const messagesEl = document.getElementById("messages");
  const input      = document.getElementById("input");
  const send       = document.getElementById("send");
  const status     = document.getElementById("status");
  const composer   = document.querySelector(".composer");
  const root       = document.querySelector(".chat-root");

  let currentAssistantEl      = null;
  let currentAssistantContent = null;
  let currentAssistantText    = "";
  let currentGeneratedCode    = "";
  let thinkingDotsEl          = null;

  // ── Scroll ────────────────────────────────────────────────────────────────

  function scrollToBottom() {
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  // ── Simple markdown renderer ──────────────────────────────────────────────
  // Handles: **bold**, `inline code`, ``` code blocks ```, # headings, - lists

  function renderMarkdown(text) {
    if (!text) return "";

    // Escape HTML first
    let html = text
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");

    // Fenced code blocks (``` lang\ncode\n```)
    html = html.replace(
      /```(\w*)\n([\s\S]*?)```/g,
      (_, lang, code) => {
        const escaped = code.trimEnd();
        const langAttr = lang ? ` class="language-${lang}"` : "";
        return `<pre><code${langAttr}>${escaped}</code></pre>`;
      }
    );

    // Inline code `code`
    html = html.replace(/`([^`\n]+)`/g, "<code>$1</code>");

    // Bold **text**
    html = html.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");

    // Italic *text* (single star, not preceded by another star)
    html = html.replace(/(?<!\*)\*(?!\*)([^*\n]+)(?<!\*)\*(?!\*)/g, "<em>$1</em>");

    // Headings # ## ###
    html = html.replace(/^#{1,3} (.+)$/gm, (_, t) => `<strong>${t}</strong>`);

    // Numbered lists
    html = html.replace(/^\d+\. (.+)$/gm, "• $1");

    // Bullet lists
    html = html.replace(/^[-*] (.+)$/gm, "• $1");

    // Line breaks (preserve blank lines as paragraph breaks)
    html = html.replace(/\n\n/g, "</p><p>").replace(/\n/g, "<br>");

    return `<p>${html}</p>`;
  }

  // ── Message creation ──────────────────────────────────────────────────────

  function addMessage(role, text, data) {
    const el = document.createElement("article");
    el.className = `message ${role}`;

    const label = document.createElement("div");
    label.className = "message-label";
    label.textContent = role === "user" ? "You" : "Assistant";

    const content = document.createElement("div");
    content.className = "message-content";

    // For user messages: plain text. For assistant: render markdown.
    if (role === "user") {
      content.textContent = text || "";
    } else {
      content.innerHTML = renderMarkdown(text || "");
    }

    el.appendChild(label);
    el.appendChild(content);

    if (data) appendMetadata(el, data);

    messagesEl.appendChild(el);
    scrollToBottom();

    return { el, content };
  }

  function appendMetadata(el, data) {
    if (!data) return;

    if (data.intent || data.context_level || data.target_file) {
      const meta = document.createElement("div");
      meta.className = "chat-meta";
      const parts = [];
      if (data.intent) parts.push(`intent: ${data.intent}`);
      if (data.context_level) parts.push(`mode: ${data.context_level}`);
      if (data.target_file) parts.push(`file: ${shortPath(data.target_file)}`);
      if (data.elapsed || data.elapsed_seconds) parts.push(`time: ${data.elapsed || data.elapsed_seconds}s`);
      meta.textContent = parts.join(" · ");
      el.appendChild(meta);
    }

    if (data.generated_code) {
      appendCodeBlock(el, data.generated_code, data.language || "");
    }

    if (data.generation_valid === false) {
      const err = document.createElement("div");
      err.className = "generation-meta invalid";
      err.textContent = `Validation failed: ${(data.generation_errors || []).join(", ")}`;
      el.appendChild(err);
    } else if (data.generated_code) {
      const ok = document.createElement("div");
      ok.className = "generation-meta valid";
      ok.textContent = "✓ Validated";
      el.appendChild(ok);
    }

    if (data.suggested_files && data.suggested_files.length > 0) {
      const path = document.createElement("div");
      path.className = "suggested-path";
      path.textContent = `Suggested file: ${data.suggested_files[0]}`;
      el.appendChild(path);
    }
  }

  function appendCodeBlock(parent, codeText, language) {
    if (!codeText || !codeText.trim()) return;

    const pre  = document.createElement("pre");
    const code = document.createElement("code");
    code.textContent = codeText;
    if (language) code.className = `language-${language}`;
    pre.appendChild(code);

    const actions = document.createElement("div");
    actions.className = "code-actions";

    const copyBtn   = document.createElement("button");
    copyBtn.textContent = "Copy";
    copyBtn.onclick = () => {
      vscode.postMessage({ command: "copyCode", code: codeText });
      copyBtn.textContent = "Copied!";
      setTimeout(() => { copyBtn.textContent = "Copy"; }, 1500);
    };

    const insertBtn = document.createElement("button");
    insertBtn.textContent = "Insert at cursor";
    insertBtn.onclick = () => vscode.postMessage({ command: "insertCode", code: codeText });

    actions.appendChild(copyBtn);
    actions.appendChild(insertBtn);
    pre.appendChild(actions);
    parent.appendChild(pre);
  }

  function shortPath(path) {
    if (!path) return "";
    const parts = String(path).split(/[\\/]/);
    return parts.slice(-2).join("/");
  }

  // ── Thinking dots (shown while streaming) ─────────────────────────────────

  function showThinkingDots() {
    if (thinkingDotsEl) return;
    const wrapper = document.createElement("article");
    wrapper.className = "message assistant";
    wrapper.id = "_thinking";

    const label = document.createElement("div");
    label.className = "message-label";
    label.textContent = "Assistant";

    const content = document.createElement("div");
    content.className = "message-content";

    const dots = document.createElement("div");
    dots.className = "thinking-dots";
    dots.innerHTML = "<span></span><span></span><span></span>";
    content.appendChild(dots);

    wrapper.appendChild(label);
    wrapper.appendChild(content);
    messagesEl.appendChild(wrapper);
    thinkingDotsEl = wrapper;
    scrollToBottom();
  }

  function removeThinkingDots() {
    if (thinkingDotsEl) {
      thinkingDotsEl.remove();
      thinkingDotsEl = null;
    }
  }

  // ── Assistant streaming ───────────────────────────────────────────────────

  function startAssistantMessage() {
    removeThinkingDots();
    currentAssistantText    = "";
    currentGeneratedCode    = "";

    const created = addMessage("assistant", "");
    currentAssistantEl      = created.el;
    currentAssistantContent = created.content;
  }

  function appendAssistantToken(token) {
    if (!currentAssistantEl || !currentAssistantContent) startAssistantMessage();

    currentAssistantText += token || "";
    // Re-render markdown incrementally (slightly expensive but gives live preview)
    currentAssistantContent.innerHTML = renderMarkdown(currentAssistantText);
    scrollToBottom();
  }

  function finishAssistantMessage(data) {
    removeThinkingDots();
    if (!currentAssistantEl) startAssistantMessage();

    if (data) {
      appendMetadata(currentAssistantEl, {
        ...data,
        generated_code: currentGeneratedCode || data.generated_code || "",
      });
    }

    currentAssistantEl      = null;
    currentAssistantContent = null;
    currentAssistantText    = "";
    currentGeneratedCode    = "";
    scrollToBottom();
  }

  function setStatus(text) {
    status.textContent = text || "Ready";
  }

  // ── Active-file context pill ──────────────────────────────────────────────
  // The extension pushes the active editor file via {command:"setContext"}.
  // Shown as a small pill under the title so the user knows what "this file"
  // refers to in their questions.

  const contextPillEl = document.getElementById("context-pill");
  let activeContext = null; // { fileName, filePath }

  function setActiveContext(fileName, filePath) {
    activeContext = fileName ? { fileName, filePath } : null;
    if (!contextPillEl) return;
    if (!activeContext) { contextPillEl.style.display = "none"; contextPillEl.textContent = ""; return; }
    contextPillEl.style.display = "inline-flex";
    contextPillEl.textContent = "";
    const dot = document.createElement("span");
    dot.className = "context-dot";
    const name = document.createElement("span");
    name.className = "context-name";
    name.textContent = fileName;
    contextPillEl.appendChild(dot);
    contextPillEl.appendChild(name);
    contextPillEl.title = filePath || fileName;
  }

  // ── Quick action chips (shown while the conversation is empty) ─────────────

  const quickChipsEl = document.getElementById("quick-chips");
  let conversationStarted = false;

  const QUICK_ACTIONS = [
    { label: "🔍 Explain this file", text: "Explain what the current file does, its responsibilities and any risky parts." },
    { label: "🐞 Find bugs",         text: "Review the current file and list concrete bugs, security issues and edge cases, with line references." },
    { label: "🧪 Generate tests",    text: "Generate unit tests for the current file. Cover the main paths and the tricky edge cases." },
    { label: "📝 What changed?",     text: "Summarize what recently changed in this file and whether anything looks risky." },
  ];

  function renderQuickChips() {
    if (!quickChipsEl || conversationStarted) return;
    quickChipsEl.innerHTML = "";
    QUICK_ACTIONS.forEach((a) => {
      const chip = document.createElement("button");
      chip.className = "quick-chip";
      chip.textContent = a.label;
      chip.onclick = () => {
        addMessage("user", a.label);
        startConversation();
        showThinkingDots();
        vscode.postMessage({ command: "ask", text: a.text });
      };
      quickChipsEl.appendChild(chip);
    });
    quickChipsEl.style.display = "flex";
  }

  function startConversation() {
    if (conversationStarted) return;
    conversationStarted = true;
    if (quickChipsEl) quickChipsEl.style.display = "none";
  }

  // ── Attachments (drag & drop + browse) ────────────────────────────────────

  let attachments = [];
  const MAX_ATTACHMENTS = 5;
  const ATTACH_CHAR_LIMIT = 12000;

  // Bar of attachment chips, shown just above the composer.
  const attachmentsBar = document.createElement("div");
  attachmentsBar.className = "attachments";
  attachmentsBar.style.display = "none";
  composer.parentNode.insertBefore(attachmentsBar, composer);

  function renderAttachments() {
    attachmentsBar.innerHTML = "";
    if (!attachments.length) {
      attachmentsBar.style.display = "none";
      return;
    }
    attachmentsBar.style.display = "flex";
    attachments.forEach((a, i) => {
      const chip = document.createElement("span");
      chip.className = "attach-chip";
      chip.appendChild(document.createTextNode("📎 "));

      const name = document.createElement("span");
      name.className = "attach-name";
      name.textContent = a.name;
      chip.appendChild(name);

      const rm = document.createElement("button");
      rm.className = "attach-remove";
      rm.textContent = "✕";
      rm.title = "Remove";
      rm.onclick = () => { attachments.splice(i, 1); renderAttachments(); };
      chip.appendChild(rm);

      attachmentsBar.appendChild(chip);
    });
  }

  function addAttachment(name, content) {
    if (attachments.length >= MAX_ATTACHMENTS) return;
    attachments.push({ name, content: content || "" });
    renderAttachments();
  }

  async function readLocalFiles(fileList) {
    const files = Array.from(fileList).slice(0, MAX_ATTACHMENTS);
    for (const f of files) {
      try { addAttachment(f.name, await f.text()); } catch (_) { /* binary/unreadable */ }
    }
  }

  // Browse button (📎) inside the composer.
  const fileInput = document.createElement("input");
  fileInput.type = "file";
  fileInput.multiple = true;
  fileInput.style.display = "none";
  fileInput.addEventListener("change", async () => {
    await readLocalFiles(fileInput.files);
    fileInput.value = "";
  });

  const attachBtn = document.createElement("button");
  attachBtn.id = "attach";
  attachBtn.title = "Attach a file as context";
  attachBtn.textContent = "📎";
  attachBtn.addEventListener("click", () => fileInput.click());

  composer.insertBefore(attachBtn, composer.firstChild);
  composer.appendChild(fileInput);

  // Full-panel drop overlay.
  const dropOverlay = document.createElement("div");
  dropOverlay.className = "drop-overlay";
  dropOverlay.innerHTML = "<div class=\"drop-card\">🔍 Drop a file to analyze · several files attach as context</div>";
  root.appendChild(dropOverlay);

  let dragDepth = 0;

  root.addEventListener("dragenter", (e) => {
    e.preventDefault();
    dragDepth++;
    dropOverlay.classList.add("active");
  });

  root.addEventListener("dragover", (e) => { e.preventDefault(); });

  root.addEventListener("dragleave", (e) => {
    e.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) dropOverlay.classList.remove("active");
  });

  root.addEventListener("drop", async (e) => {
    e.preventDefault();
    dragDepth = 0;
    dropOverlay.classList.remove("active");

    const dt = e.dataTransfer;
    if (!dt) return;

    // 1) Files dropped from the OS (file explorer / desktop).
    if (dt.files && dt.files.length) {
      await readLocalFiles(dt.files);
      return;
    }

    // 2) Files dragged from the VS Code Explorer — the webview only gets URIs,
    //    so the extension host reads their content for us.
    const uris = [];

    const resourceUrls = dt.getData("resourceurls");
    if (resourceUrls) {
      try { JSON.parse(resourceUrls).forEach((u) => uris.push(u)); } catch (_) { /* ignore */ }
    }

    const uriList = dt.getData("text/uri-list");
    if (uriList) {
      uriList.split(/\r?\n/).forEach((line) => {
        const v = line.trim();
        if (v && !v.startsWith("#")) uris.push(v);
      });
    }

    if (uris.length) {
      // A single file dragged from the Explorer → analyze it directly (the
      // headline use case). Multiple files → attach them as context instead.
      const mode = uris.length === 1 ? "analyze" : "attach";
      vscode.postMessage({ command: "readDroppedFiles", uris: uris.slice(0, MAX_ATTACHMENTS), mode });
    }
  });

  // ── Send ──────────────────────────────────────────────────────────────────

  function addUserMessage(text, attachNames) {
    const created = addMessage("user", text);
    if (attachNames && attachNames.length) {
      const bar = document.createElement("div");
      bar.className = "msg-attachments";
      attachNames.forEach((n) => {
        const chip = document.createElement("span");
        chip.className = "attach-chip small";
        chip.textContent = "📎 " + n;
        bar.appendChild(chip);
      });
      created.el.appendChild(bar);
      scrollToBottom();
    }
  }

  function ask() {
    const text = input.value.trim();
    if (!text && attachments.length === 0) return;

    const question = text || "Review the attached file(s).";

    // Inline attached files as fenced context blocks; the bubble shows only the
    // question plus chips, so the transcript stays readable.
    let contextBlock = "";
    if (attachments.length) {
      contextBlock = attachments.map((a) => {
        const body = a.content.slice(0, ATTACH_CHAR_LIMIT);
        const clipped = a.content.length > ATTACH_CHAR_LIMIT ? "\n… (truncated)" : "";
        return "File: " + a.name + "\n```\n" + body + clipped + "\n```";
      }).join("\n\n");
    }

    const sendText = contextBlock
      ? "Use the attached file context to answer.\n\n" + contextBlock + "\n\n---\n\n" + question
      : question;

    const attachNames = attachments.map((a) => a.name);

    addUserMessage(question, attachNames);
    startConversation();
    input.value = "";
    input.style.height = "auto";
    attachments = [];
    renderAttachments();
    showThinkingDots();

    vscode.postMessage({ command: "ask", text: sendText });
  }

  send.addEventListener("click", ask);

  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) ask();
  });

  // Auto-resize textarea
  input.addEventListener("input", () => {
    input.style.height = "auto";
    input.style.height = Math.min(input.scrollHeight, 130) + "px";
  });

  // ── Quick actions (kept in DOM but hidden via CSS) ────────────────────────
  // These remain registered to avoid JS errors, but the section is hidden.

  const btnExplain = document.getElementById("btnExplain");
  const btnComplete = document.getElementById("btnComplete");
  const btnClass = document.getElementById("btnClass");

  if (btnExplain) {
    btnExplain.addEventListener("click", () => {
      const text = "Explain the current file";
      addMessage("user", text);
      showThinkingDots();
      vscode.postMessage({ command: "ask", text });
    });
  }

  if (btnComplete) {
    btnComplete.addEventListener("click", () => {
      const fn = prompt("Function name to complete:");
      if (!fn) return;
      addMessage("user", `Complete function: ${fn}`);
      showThinkingDots();
      vscode.postMessage({ command: "completeFunction", functionName: fn });
    });
  }

  if (btnClass) {
    btnClass.addEventListener("click", () => {
      const className = prompt("Class name:");
      if (!className) return;
      const language = prompt("Language: python | java | javascript | typescript", "python") || "python";
      const description = prompt("Description:", "") || "";
      addMessage("user", `Generate class: ${className} (${language})`);
      showThinkingDots();
      vscode.postMessage({ command: "generateClass", className, language, description });
    });
  }

  // ── Message handler from extension ───────────────────────────────────────

  window.addEventListener("message", (event) => {
    const msg = event.data;

    if (msg.command === "setContext") {
      setActiveContext(msg.fileName, msg.filePath);
      return;
    }

    if (msg.command === "attachFiles") {
      (msg.files || []).forEach((f) => addAttachment(f.name, f.content || ""));
      return;
    }

    if (msg.command === "loading") {
      setStatus(msg.value ? "Thinking…" : "Ready");
      return;
    }

    if (msg.command === "status") {
      setStatus(msg.content || "Working…");
      return;
    }

    if (msg.command === "assistantStart") {
      startAssistantMessage();
      return;
    }

    if (msg.command === "token") {
      removeThinkingDots();
      appendAssistantToken(msg.content || "");
      return;
    }

    if (msg.command === "plan") {
      if (!currentAssistantEl) startAssistantMessage();
      const meta = document.createElement("div");
      meta.className = "chat-meta";
      const data = msg.data || {};
      const parts = [];
      if (data.intent) parts.push(`intent: ${data.intent}`);
      if (data.context_level) parts.push(`mode: ${data.context_level}`);
      if (data.selected_agents && Array.isArray(data.selected_agents)) {
        parts.push(`agents: ${data.selected_agents.join(", ")}`);
      }
      meta.textContent = parts.join(" · ");
      currentAssistantEl.appendChild(meta);
      scrollToBottom();
      return;
    }

    if (msg.command === "code") {
      currentGeneratedCode = msg.content || currentGeneratedCode;
      if (!currentAssistantEl) startAssistantMessage();
      appendCodeBlock(currentAssistantEl, msg.content || "", msg.language || "");
      scrollToBottom();
      return;
    }

    if (msg.command === "done") {
      setStatus("Ready");
      finishAssistantMessage(msg.data || {});
      return;
    }

    if (msg.command === "answer") {
      removeThinkingDots();
      addMessage("assistant", msg.data.response, msg.data);
      return;
    }

    if (msg.command === "error") {
      setStatus("Error");
      removeThinkingDots();
      addMessage("assistant error", msg.message || "Unknown error");
      currentAssistantEl = null; currentAssistantContent = null;
      currentAssistantText = ""; currentGeneratedCode = "";
      return;
    }

    // Auto-send a message triggered from the extension (e.g. "Ask AI" CodeLens action).
    // displayText = short human-readable label shown in the user bubble
    // text        = full AI prompt sent silently to the backend
    if (msg.command === "triggerAsk") {
      const sendText    = (msg.text || "").trim();
      const displayText = (msg.displayText || msg.text || "").trim();
      if (!sendText) return;
      addMessage("user", displayText);   // show short clean label in bubble
      startConversation();
      showThinkingDots();
      vscode.postMessage({ command: "ask", text: sendText });  // send full prompt
      return;
    }
  });

  // ── Welcome message ───────────────────────────────────────────────────────

  addMessage(
    "assistant",
    "Hi! Ask me anything about your code — I can explain issues, generate fixes, write tests, or complete functions.\n\n💡 **Tip:** drag a file here to analyze it, or pick a quick action below."
  );

  renderQuickChips();
})();