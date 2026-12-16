const MENU_ID = "ask-gpt";
const CHATGPT_URL = "https://chatgpt.com/";
const drafts = chrome.storage.session;

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    if (chrome.runtime.lastError) {
      console.error(chrome.runtime.lastError.message);
      return;
    }
    chrome.contextMenus.create({
      id: MENU_ID,
      title: "问问 GPT",
      contexts: ["selection"],
      documentUrlPatterns: ["http://*/*", "https://*/*"],
    }, () => {
      if (chrome.runtime.lastError) console.error(chrome.runtime.lastError.message);
    });
  });
});

chrome.contextMenus.onClicked.addListener((info) => {
  if (info.menuItemId !== MENU_ID || !info.selectionText?.trim()) return;
  openDraft(info.selectionText).catch((error) => console.error("无法打开 ChatGPT 草稿", error));
});

async function openDraft(text) {
  // Prepare storage before ChatGPT can request the draft.
  const tab = await chrome.tabs.create({ url: "about:blank" });
  const key = String(tab.id);
  try {
    await drafts.set({ [key]: text });
    await chrome.tabs.update(tab.id, { url: CHATGPT_URL });
  } catch (error) {
    await Promise.allSettled([drafts.remove(key), chrome.tabs.remove(tab.id)]);
    throw error;
  }
}

chrome.tabs.onRemoved.addListener((tabId) => {
  drafts.remove(String(tabId)).catch(console.error);
});

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (
    sender.id !== chrome.runtime.id || sender.frameId !== 0 ||
    sender.tab?.id == null || !sender.url
  ) return;
  const url = new URL(sender.url);
  if (url.origin !== new URL(CHATGPT_URL).origin || url.pathname !== "/") return;
  if (message?.type !== "get-draft" && message?.type !== "draft-filled") return;

  const key = String(sender.tab.id);
  const operation = message.type === "get-draft"
    ? drafts.get(key).then((items) => items[key] ?? null)
    : drafts.remove(key);
  operation.then((result) => reply({ result }), (error) => {
    console.error("无法读取或清理 ChatGPT 草稿", error);
    reply({ error: true });
  });
  return true;
});
