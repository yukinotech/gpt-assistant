if (location.pathname === "/") {
  fillDraft().catch((error) => console.error("无法填入 ChatGPT 草稿", error));
}

async function fillDraft() {
  const response = await chrome.runtime.sendMessage({ type: "get-draft" });
  const draft = response?.result;
  if (typeof draft !== "string") return;

  const deadline = performance.now() + 15_000;
  while (location.pathname === "/" && performance.now() < deadline) {
    const editor = document.querySelector(
      '#prompt-textarea[contenteditable="true"], textarea#prompt-textarea',
    );
    if (editor?.getClientRects().length && !editor.disabled && !editor.readOnly) {
      if (insertDraft(editor, draft)) {
        await chrome.runtime.sendMessage({ type: "draft-filled" });
        return;
      }
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  showDraft(draft);
}

function insertDraft(editor, draft) {
  const isTextarea = editor instanceof HTMLTextAreaElement;
  const readText = () => isTextarea ? editor.value : readEditorText(editor);
  const hasContent = () => Boolean(isTextarea ? editor.value : editor.textContent);
  const expected = draft.replace(/\r\n?/g, "\n");
  const matchesDraft = () => isTextarea
    ? readText() === expected
    : readText().replaceAll("\u00a0", " ") === expected.replaceAll("\u00a0", " ");
  if (matchesDraft()) return true;
  if (hasContent()) return false;

  editor.focus();
  if (document.activeElement !== editor || hasContent()) return false;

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
  return matchesDraft();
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
