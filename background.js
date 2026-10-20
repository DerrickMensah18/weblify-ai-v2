// ── Weblify AI — background service worker ──
// No API key lives in the extension. AI requests go to our proxy,
// which holds the key server-side.

const PROXY_URL = "https://weblify-proxy.weblify-derrick-mensah.workers.dev";
const REQUEST_TIMEOUT_MS = 30000;
const MAX_SELECTION_CHARS = 2000;

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: "weblify-ask-selection",
      title: 'Ask Weblify AI about "%s"',
      contexts: ["selection"],
    });
  });
});

// Right-click on selected text → open side panel with that selection.
// sidePanel.open() must run immediately (no await before it), or Chrome
// rejects it for missing a user gesture.
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== "weblify-ask-selection" || !tab?.id) return;

  const text = (info.selectionText || "").slice(0, MAX_SELECTION_CHARS);
  const ts = Date.now();

  chrome.sidePanel.open({ tabId: tab.id }).catch(() => {});

  chrome.storage.session
    .set({ pendingSelection: { text, tabId: tab.id, ts } })
    .then(() => {
      // If the panel is already open it won't reload, so nudge it directly.
      chrome.runtime.sendMessage({ action: "newSelection", selectionText: text, ts }).catch(() => {});
    });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === "analyzePage") {
    analyzePage(message.text, message.title).then(sendResponse);
    return true;
  }
  if (message.action === "askQuestion") {
    askQuestion(message.text, message.question).then(sendResponse);
    return true;
  }
  if (message.action === "highlightPage") {
    getHighlights(message.text).then(sendResponse);
    return true;
  }
});

async function callGroq(prompt) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(PROXY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt }),
      signal: controller.signal,
    });
    let data = null;
    try {
      data = await response.json();
    } catch (e) {
      /* non-JSON error body */
    }
    if (!response.ok) return { error: data?.error || `Request failed (${response.status})` };
    if (!data?.text) return { error: "The AI returned an empty answer. Try again." };
    return { text: data.text };
  } catch (e) {
    if (e.name === "AbortError") return { error: "Request timed out. Try again." };
    return { error: "Network error. Check your connection." };
  } finally {
    clearTimeout(timeout);
  }
}

async function analyzePage(text, title) {
  const result = await callGroq(`You are a reading assistant. Analyze this webpage and respond in EXACTLY this format, nothing else:

SUMMARY: (2 sentences max)
KEY POINTS:
- (point 1)
- (point 2)
- (point 3)

Page title: ${title}
Page content: ${text}`);
  if (result.error) return { summary: null, error: result.error };
  return { summary: result.text };
}

async function askQuestion(text, question) {
  const result = await callGroq(`You are a helpful reading assistant. Answer this question based ONLY on the webpage content below. Be concise.

Question: ${question}
Page content: ${text}`);
  if (result.error) return { answer: null, error: result.error };
  return { answer: result.text };
}

async function getHighlights(text) {
  const result = await callGroq(`Extract exactly 3 of the most important sentences from this text. Return ONLY the sentences, one per line, no numbering, no explanation, no quotes. They must be copied EXACTLY as they appear in the text.

Text: ${text}`);
  if (result.error) return { highlights: [], error: result.error };

  const lines = result.text
    .split("\n")
    .map((l) => l.replace(/^[-•*\d.\s"]+/, "").replace(/"$/, "").trim())
    .filter((l) => l.length > 20);
  return { highlights: lines.slice(0, 3) };
}