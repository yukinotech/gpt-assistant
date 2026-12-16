const COMPOSER_SELECTOR = [
  ":is(textarea, [contenteditable='true']):is(#prompt-textarea, #mobile-composer-prompt)",
  "[data-composer-input] [data-composer-markdown][contenteditable='true'][role='textbox']",
].join(", ");
const RETRY_INTERVAL = 250;
const RETRY_WINDOW = 60_000;
const STABLE_WINDOW = 1_000;

fillDraft().catch((error) => console.error("无法填入 ChatGPT 草稿", error));

async function fillDraft() {
  const response = await chrome.runtime.sendMessage({ type: "get-draft" });
  const draft = response?.result;
  if (typeof draft !== "string") return;

  const expected = draft.replace(/\r\n?/g, "\n");
  const deadline = performance.now() + RETRY_WINDOW;
  const listener = new AbortController();
  let userEdited = false;
  let userEditedDraft = false;
  let writing = false;
  let confirmedEditor;
  let confirmedSince = 0;

  document.addEventListener("beforeinput", (event) => {
    if (writing || !event.isTrusted || location.pathname !== "/") return;
    const editor = event.target.closest?.(COMPOSER_SELECTOR);
    if (!editor) return;
    userEdited = true;
    userEditedDraft = matchesDraft(editor, expected);
  }, { capture: true, signal: listener.signal });

  try {
    while (!userEdited && performance.now() < deadline) {
      const editor = location.pathname === "/" ? findComposer() : null;
      if (editor && matchesDraft(editor, expected)) {
        if (editor !== confirmedEditor) {
          confirmedEditor = editor;
          confirmedSince = performance.now();
        } else if (performance.now() - confirmedSince >= STABLE_WINDOW) {
          await chrome.runtime.sendMessage({ type: "draft-filled" });
          return;
        }
      } else {
        confirmedEditor = null;
        if (editor && !hasContent(editor) && canFocus(editor)) {
          writing = true;
          try {
            insertDraft(editor, expected);
          } finally {
            writing = false;
          }
        }
      }
      await new Promise((resolve) => setTimeout(resolve, RETRY_INTERVAL));
    }
  } finally {
    listener.abort();
  }

  if (userEditedDraft) {
    await chrome.runtime.sendMessage({ type: "draft-filled" });
  } else if (location.pathname === "/") {
    showDraft(draft);
  }
}

function findComposer() {
  return Array.from(document.querySelectorAll(COMPOSER_SELECTOR)).find((editor) =>
    editor.getClientRects().length && getComputedStyle(editor).visibility === "visible" &&
    !editor.matches(":disabled, [readonly]") &&
    !editor.closest("[inert], [aria-hidden='true'], [aria-disabled='true']"),
  );
}

function canFocus(editor) {
  const active = document.activeElement;
  return editor.contains(active) || !active?.matches("input, textarea, select, [contenteditable='true']");
}

function hasContent(editor) {
  return Boolean(editor instanceof HTMLTextAreaElement ? editor.value : editor.textContent);
}

function matchesDraft(editor, expected) {
  if (editor instanceof HTMLTextAreaElement) return editor.value === expected;
  return readEditorText(editor).replaceAll("\u00a0", " ") === expected.replaceAll("\u00a0", " ");
}

function insertDraft(editor, expected) {
  const isTextarea = editor instanceof HTMLTextAreaElement;
  editor.focus({ preventScroll: true });
  if (document.activeElement !== editor || hasContent(editor)) return;

  if (isTextarea) {
    editor.select();
  } else {
    // Confine the selection to the editor, including an empty paragraph.
    const range = document.createRange();
    range.selectNodeContents(editor);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }
  // Let Chromium perform a real edit and notify the site's editor.
  document.execCommand("insertText", false, expected);
  if (isTextarea && editor.isConnected && !editor.value) {
    editor.value = expected;
    editor.setSelectionRange(expected.length, expected.length);
    editor.dispatchEvent(new InputEvent("input", { bubbles: true, data: expected, inputType: "insertText" }));
  }
}

function readEditorText(editor) {
  // Chromium may use one paragraph per line. innerText can add extra
  // newlines at paragraph boundaries, depending on the site's CSS.
  const blocks = Array.from(editor.children);
  if (
    blocks.length && blocks.length === editor.childNodes.length &&
    blocks.every((block) => block.matches("p, div"))
  ) {
    return blocks.map((block) => block.textContent).join("\n");
  }
  return editor.innerText;
}

function showDraft(draft) {
  const container = document.createElement("div");
  const shadow = container.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = `
    :host { all: initial; position: fixed; right: 20px; bottom: 20px; z-index: 2147483647; }
    section { box-sizing: border-box; width: min(360px, calc(100vw - 40px));
      padding: 16px; border: 1px solid #cbd5e1; border-radius: 12px;
      background: #fff; color: #172033; box-shadow: 0 8px 32px #0003; font: 14px system-ui; }
    p { margin: 0 0 10px; }
    textarea { box-sizing: border-box; width: 100%; min-height: 96px; margin-bottom: 10px; }
    button { padding: 5px 10px; margin-right: 8px; cursor: pointer; }
    span { display: block; margin-top: 8px; }
    span:empty { display: none; }
  `;

  const panel = document.createElement("section");
  panel.setAttribute("aria-label", "问问 GPT 草稿");
  const heading = document.createElement("p");
  heading.textContent = "自动填入未完成，可复制文字后手动粘贴。";
  const field = document.createElement("textarea");
  field.setAttribute("aria-label", "选中的文字");
  field.readOnly = true;
  field.value = draft;
  const copy = document.createElement("button");
  copy.textContent = "复制文字";
  const close = document.createElement("button");
  close.textContent = "关闭";
  const status = document.createElement("span");
  status.setAttribute("role", "status");

  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(draft);
      status.textContent = "已复制";
    } catch {
      field.focus();
      field.select();
      status.textContent = "按 Ctrl+C 或 ⌘C 复制";
    }
  });
  close.addEventListener("click", () => {
    container.remove();
    chrome.runtime.sendMessage({ type: "draft-filled" }).catch(console.error);
  });

  panel.append(heading, field, copy, close, status);
  shadow.append(style, panel);
  document.body.append(container);
}
