const COMPOSER_SELECTOR = [
  ":is(textarea, [contenteditable='true']):is(#prompt-textarea, #mobile-composer-prompt)",
  "[data-composer-input] [data-composer-markdown][contenteditable='true'][role='textbox']",
].join(", ");
const PREVIEW_LIMIT = 100;

async function loadDraft() {
  const response = await chrome.runtime.sendMessage({ type: "get-draft" });
  if (typeof response?.result === "string") showDraftPreview(response.result);
}

loadDraft().catch((error) => console.error("无法加载问问 GPT 草稿", error));

function findComposer() {
  if (location.pathname !== "/") return null;
  return Array.from(document.querySelectorAll(COMPOSER_SELECTOR)).find((editor) =>
    editor.getClientRects().length && getComputedStyle(editor).visibility === "visible" &&
    !editor.matches(":disabled, [readonly]") &&
    !editor.closest("[inert], [aria-hidden='true'], [aria-disabled='true']"),
  );
}

function readEditorText(editor) {
  if (editor instanceof HTMLTextAreaElement) return editor.value;
  // Chromium can render each paragraph boundary as more than one visual newline.
  const blocks = Array.from(editor.children);
  if (
    blocks.length && blocks.length === editor.childNodes.length &&
    blocks.every((block) => block.matches("p, div"))
  ) {
    return blocks.map((block) => block.textContent).join("\n");
  }
  return editor.innerText;
}

function containsDraft(editor, draft) {
  const normalize = (text) => editor instanceof HTMLTextAreaElement
    ? text
    : text.replaceAll("\u00a0", " ");
  const value = normalize(readEditorText(editor));
  const expected = normalize(draft);
  return value === expected || value.endsWith("\n\n" + expected);
}

function insertDraft(editor, draft) {
  editor.focus({ preventScroll: true });
  if (!editor.isConnected || document.activeElement !== editor) return;
  if (containsDraft(editor, draft)) return;

  const isTextarea = editor instanceof HTMLTextAreaElement;
  const original = isTextarea ? editor.value : readEditorText(editor);
  const text = original ? "\n\n" + draft : draft;
  if (isTextarea) {
    editor.setSelectionRange(original.length, original.length);
  } else {
    const range = document.createRange();
    range.selectNodeContents(editor);
    range.collapse(false);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }
  document.execCommand("insertText", false, text);
  if (isTextarea && editor.isConnected && editor.value === original) {
    editor.value = original + text;
    editor.setSelectionRange(editor.value.length, editor.value.length);
    editor.dispatchEvent(new InputEvent("input", { bubbles: true, data: text, inputType: "insertText" }));
  }
}

function previewText(draft) {
  const compact = draft.trim().replace(/\s+/g, " ");
  const segments = new Intl.Segmenter().segment(compact);
  let preview = "";
  let length = 0;
  for (const { segment } of segments) {
    if (length === PREVIEW_LIMIT) return preview + "…";
    preview += segment;
    length += 1;
  }
  return preview;
}

function showDraftPreview(draft) {
  const container = document.createElement("div");
  const shadow = container.attachShadow({ mode: "closed" });
  const styles = new CSSStyleSheet();
  styles.replaceSync(`
    :host { all: initial; position: fixed; z-index: 2147483647; width: min(420px, calc(100% - 24px)); }
    :host([hidden]) { display: none; }
    section { box-sizing: border-box; padding: 10px 12px; border: 1px solid #d6d9df;
      border-radius: 12px; background: #fff; color: #20242a; box-shadow: 0 4px 18px #0002;
      font: 13px/1.4 system-ui, sans-serif; }
    p { margin: 0; }
    .row { display: flex; align-items: center; gap: 8px; }
    .preview { flex: 1; min-width: 0; overflow: hidden; overflow-wrap: anywhere;
      display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
    button { flex: none; border: 0; border-radius: 7px; cursor: pointer; font: inherit; }
    .insert { padding: 6px 10px; background: #20242a; color: #fff; }
    .insert:disabled { opacity: .55; cursor: default; }
    .close { background: transparent; color: inherit; font-size: 18px; padding: 0 5px; }
    .status { margin-top: 5px; }
    .status:empty { display: none; }
    @media (prefers-color-scheme: dark) {
      section { background: #25272b; border-color: #50535a; color: #f1f3f5; }
      .insert { background: #f1f3f5; color: #20242a; }
    }
  `);
  shadow.adoptedStyleSheets = [styles];

  const panel = document.createElement("section");
  panel.setAttribute("aria-label", "问问 GPT 草稿预览");
  const row = document.createElement("div");
  row.className = "row";
  const preview = document.createElement("p");
  preview.className = "preview";
  preview.textContent = previewText(draft);
  const fill = document.createElement("button");
  fill.type = "button";
  fill.className = "insert";
  fill.textContent = "填入输入框";
  const close = document.createElement("button");
  close.type = "button";
  close.className = "close";
  close.setAttribute("aria-label", "关闭草稿预览");
  close.textContent = "×";
  const status = document.createElement("p");
  status.className = "status";
  status.setAttribute("role", "status");

  const expected = draft.replace(/\r\n?/g, "\n");
  const refresh = () => {
    const editor = findComposer();
    container.hidden = !editor;
    if (!editor) return;

    const rect = (editor.closest("[data-composer-body]") || editor).getBoundingClientRect();
    const width = container.offsetWidth;
    const height = container.offsetHeight;
    const below = rect.bottom + 8;
    const above = rect.top - height - 8;
    const top = below + height <= innerHeight - 8 ? below : above;
    container.style.top = Math.max(8, Math.min(top, innerHeight - height - 8)) + "px";
    container.style.left = Math.max(12, Math.min(
      rect.left + (rect.width - width) / 2,
      innerWidth - width - 12,
    )) + "px";
  };

  const dismiss = () => {
    clearInterval(reposition);
    container.remove();
    chrome.runtime.sendMessage({ type: "draft-filled" }).catch(console.error);
  };

  close.addEventListener("click", dismiss);
  fill.addEventListener("click", async () => {
    const editor = findComposer();
    if (!editor) return;
    fill.disabled = true;
    status.textContent = "";

    try {
      insertDraft(editor, expected);
      await new Promise((resolve) => setTimeout(resolve, 400));
      if (!container.isConnected) return;
      const current = findComposer();
      if (current && containsDraft(current, expected)) {
        dismiss();
        return;
      }
      status.textContent = "填入未生效，可以再试一次。";
    } catch (error) {
      console.error("无法填入问问 GPT 草稿", error);
      status.textContent = "填入未生效，可以再试一次。";
    } finally {
      fill.disabled = false;
      if (container.isConnected) refresh();
    }
  });

  row.append(preview, fill, close);
  panel.append(row, status);
  shadow.append(panel);
  document.body.append(container);
  const reposition = setInterval(refresh, 250);
  refresh();
}
