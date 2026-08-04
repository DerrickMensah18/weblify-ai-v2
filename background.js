// ── Weblify AI — background service worker ──
// The Groq API key is NEVER stored in this file. It lives in chrome.storage.local,
// set by the user on the Settings (options) page, so it's never shipped in the
// extension package or visible to anyone who inspects the source.

const GROQ_MODEL = "llama-3.1-8b-instant";
const REQUEST_TIMEOUT_MS = 20000;

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: "weblify-ask-selection",
    title: 'Ask Weblify AI about "%s"',
    contexts: ["selection"],
  });
});

// When the toolbar icon is clicked, open the side panel instead of just the popup
chrome.action.onClicked.addListener((tab) => {
  chrome.sidePanel.open({ tabId: tab.id });
});

// Right-click on selected text → open side panel with that selection loaded
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== "weblify-ask-selection" || !tab?.id) return;

  await chrome.storage.session.set({
    pendingSelection: { text: info.selectionText, tabId: tab.id, ts: Date.now() },
  });

  await chrome.sidePanel.open({ tabId: tab.id });

  // If the panel is already open, it won't reload — nudge it directly too.
  // (Ignore errors: this just means no listener was there yet, which is fine
  // since the panel also checks storage on load.)
  chrome.runtime.sendMessage({ action: "newSelection", selectionText: info.selectionText }).catch(() => {});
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
  if (message.action === "checkApiKey") {
    chrome.storage.local.get(["groqApiKey"]).then((r) => sendResponse({ hasKey: !!r.groqApiKey }));
    return true;
  }
});

async function getApiKey() {
  const { groqApiKey } = await chrome.storage.local.get(["groqApiKey"]);
  return groqApiKey || null;
}

async function callGroq(prompt) {
  const apiKey = await getApiKey();
  if (!apiKey) {
    return { error: "NO_API_KEY" };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: GROQ_MODEL,
        max_tokens: 400,
        messages: [{ role: "user", content: prompt }],
      }),
      signal: controller.signal,
    });

    const data = await response.json();

    if (!response.ok) {
      const msg = data?.error?.message || `Request failed (${response.status})`;
      return { error: msg };
    }
    if (!data.choices || !data.choices[0]) {
      return { error: "Unexpected response from AI service." };
    }
    return { text: data.choices[0].message.content };
  } catch (e) {
    if (e.name === "AbortError") return { error: "Request timed out. Try again." };
    return { error: "Network error — check your connection." };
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
    .map((l) => l.trim())
    .filter((l) => l.length > 20);
  return { highlights: lines.slice(0, 3) };
}
