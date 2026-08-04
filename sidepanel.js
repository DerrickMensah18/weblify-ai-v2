"use strict";

let pageContent = null;
let readerModeOn = false;
let currentSelectedText = null;

// ── Safe tab helper — avoids the sidepanel context crash ──
function getActiveTab(cb) {
  chrome.tabs.query({ active: true, lastFocusedWindow: true }, (tabs) => {
    if (chrome.runtime.lastError || !tabs || !tabs[0]) return;
    cb(tabs[0]);
  });
}

function friendlyError(err) {
  if (err === "NO_API_KEY") return "Add your Groq API key in Settings to use AI features.";
  return err || "Something went wrong. Try again.";
}

// ── API key banner ──
function refreshKeyBanner() {
  chrome.runtime.sendMessage({ action: "checkApiKey" }, (response) => {
    if (chrome.runtime.lastError) return;
    const banner = document.getElementById("key-banner");
    banner.classList.toggle("show", !(response && response.hasKey));
  });
}

document.getElementById("settings-btn").addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
});
document.getElementById("key-banner-btn").addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
});

// ── Tab switching ──
document.querySelectorAll(".tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((t) => t.classList.remove("active"));
    document.querySelectorAll(".panel").forEach((p) => p.classList.remove("active"));
    tab.classList.add("active");
    document.getElementById("panel-" + tab.dataset.tab).classList.add("active");
  });
});

function switchToTab(name) {
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.tab === name));
  document.querySelectorAll(".panel").forEach((p) => p.classList.toggle("active", p.id === "panel-" + name));
}

// ── Analyze button ──
function fetchContentFromTab(tabId, callback) {
  chrome.tabs.sendMessage(tabId, { action: "getPageContent" }, (response) => {
    if (chrome.runtime.lastError || !response) {
      // Content script may not be loaded yet on this page — inject and retry
      chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] }, () => {
        if (chrome.runtime.lastError) {
          console.error("Cannot run extension on this page:", chrome.runtime.lastError.message);
          callback(null);
          return;
        }
        chrome.tabs.sendMessage(tabId, { action: "getPageContent" }, (res) => {
          if (chrome.runtime.lastError) callback(null);
          else callback(res);
        });
      });
    } else {
      callback(response);
    }
  });
}

document.getElementById("analyze-btn").addEventListener("click", () => {
  const btn = document.getElementById("analyze-btn");
  btn.disabled = true;
  btn.textContent = "Fetching content...";

  getActiveTab((tab) => {
    if (!tab || !tab.id) {
      btn.textContent = "Error: No Active Tab";
      btn.disabled = false;
      return;
    }

    fetchContentFromTab(tab.id, (content) => {
      if (!content) {
        btn.textContent = "Can't read this page";
        btn.disabled = false;
        return;
      }
      pageContent = content;
      runAnalysis();
    });
  });
});

function runAnalysis() {
  const btn = document.getElementById("analyze-btn");
  btn.disabled = true;
  btn.textContent = "Analyzing...";

  chrome.runtime.sendMessage(
    { action: "analyzePage", text: pageContent.text, title: pageContent.title },
    (response) => {
      if (chrome.runtime.lastError || !response || !response.summary) {
        btn.textContent = "Analyze this page";
        btn.disabled = false;
        const card = document.getElementById("summary-card");
        card.style.display = "block";
        document.getElementById("summary-text").innerHTML = "";
        document.getElementById("summary-text").classList.add("error-text");
        document.getElementById("summary-text").textContent = friendlyError(response && response.error);
        if (response && response.error === "NO_API_KEY") refreshKeyBanner();
        return;
      }
      document.getElementById("summary-text").classList.remove("error-text");
      document.getElementById("summary-text").textContent = response.summary;
      document.getElementById("summary-card").style.display = "block";
      btn.textContent = "Re-analyze";
      btn.disabled = false;
      fetchAndApplyHighlights();
    },
  );
}

// ── Highlights ──
function fetchAndApplyHighlights() {
  const container = document.getElementById("highlights-container");
  container.innerHTML = '<p class="loading" style="font-size:13px;color:#555">Finding key sentences</p>';

  chrome.runtime.sendMessage({ action: "highlightPage", text: pageContent.text }, (response) => {
    if (chrome.runtime.lastError) {
      container.innerHTML = '<p class="error-text">Could not extract highlights.</p>';
      return;
    }
    if (response && response.highlights && response.highlights.length > 0) {
      container.innerHTML = "";
      response.highlights.forEach((sentence) => {
        const chip = document.createElement("div");
        chip.className = "highlight-chip";
        chip.textContent = sentence;
        container.appendChild(chip);
      });
      getActiveTab((tab) => {
        chrome.tabs.sendMessage(tab.id, { action: "highlightSentences", sentences: response.highlights });
      });
    } else {
      container.innerHTML = `<p class="error-text">${friendlyError(response && response.error) || "Could not extract highlights."}</p>`;
    }
  });
}

// ── Reader / Focus mode ──
document.getElementById("reader-toggle").addEventListener("click", () => {
  readerModeOn = !readerModeOn;
  document.getElementById("reader-toggle").classList.toggle("active", readerModeOn);
  getActiveTab((tab) => {
    chrome.tabs.sendMessage(tab.id, { action: readerModeOn ? "enableReaderMode" : "disableReaderMode" });
  });
});

// ── Q&A ──
const qaInput = document.getElementById("qa-input");
const qaSend = document.getElementById("qa-send");
const qaHistory = document.getElementById("qa-history");

function addBubble(container, text, type) {
  const placeholder = container.querySelector("p");
  if (placeholder) placeholder.remove();
  const bubble = document.createElement("div");
  bubble.className = "bubble " + type;
  bubble.textContent = text;
  container.appendChild(bubble);
  container.scrollTop = container.scrollHeight;
  return bubble;
}

qaSend.addEventListener("click", sendQuestion);
qaInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") sendQuestion();
});

function sendQuestion() {
  const question = qaInput.value.trim();
  if (!question || !pageContent) return;
  qaInput.value = "";
  qaSend.disabled = true;
  addBubble(qaHistory, question, "user");
  const loading = addBubble(qaHistory, "Thinking", "ai");
  loading.classList.add("loading");

  chrome.runtime.sendMessage({ action: "askQuestion", text: pageContent.text, question }, (response) => {
    qaSend.disabled = false;
    loading.classList.remove("loading");
    if (chrome.runtime.lastError || !response || !response.answer) {
      loading.textContent = friendlyError(response && response.error);
      if (response && response.error === "NO_API_KEY") refreshKeyBanner();
      return;
    }
    loading.textContent = response.answer;
    qaHistory.scrollTop = qaHistory.scrollHeight;
  });
}

// ── Selection chat (right-click "Ask Weblify AI about...") ──
const selSection = document.getElementById("sel-section");
const selQuote = document.getElementById("sel-quote");
const selChat = document.getElementById("sel-chat");
const selInput = document.getElementById("sel-input");
const selSend = document.getElementById("sel-send");
const selClose = document.getElementById("sel-close");

function handleNewSelection(selectedText) {
  currentSelectedText = selectedText;
  switchToTab("highlights");

  selSection.classList.add("show");
  selQuote.textContent = selectedText.length > 200 ? selectedText.slice(0, 200) + "…" : selectedText;
  selChat.innerHTML = "";

  const loading = addBubble(selChat, "Thinking", "ai");
  loading.classList.add("loading");

  const pageText = pageContent ? pageContent.text : "";
  chrome.runtime.sendMessage(
    {
      action: "askQuestion",
      text: `Context — the user selected this text on the page: "${selectedText}"\n\nFull page content: ${pageText}`,
      question: "Explain this selection and why it might matter in context.",
    },
    (response) => {
      loading.classList.remove("loading");
      if (chrome.runtime.lastError || !response || !response.answer) {
        loading.textContent = friendlyError(response && response.error);
        if (response && response.error === "NO_API_KEY") refreshKeyBanner();
        return;
      }
      loading.textContent = response.answer;
    },
  );
}

selClose.addEventListener("click", () => {
  selSection.classList.remove("show");
  currentSelectedText = null;
});

selSend.addEventListener("click", sendSelFollowUp);
selInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") sendSelFollowUp();
});

function sendSelFollowUp() {
  const q = selInput.value.trim();
  if (!q || !currentSelectedText) return;
  selInput.value = "";
  selSend.disabled = true;
  addBubble(selChat, q, "user");
  const loading = addBubble(selChat, "Thinking", "ai");
  loading.classList.add("loading");

  const pageText = pageContent ? pageContent.text : "";
  chrome.runtime.sendMessage(
    {
      action: "askQuestion",
      text: `Context — the user is asking about this highlighted text: "${currentSelectedText}"\n\nPage content: ${pageText}`,
      question: q,
    },
    (response) => {
      selSend.disabled = false;
      loading.classList.remove("loading");
      if (chrome.runtime.lastError || !response || !response.answer) {
        loading.textContent = friendlyError(response && response.error);
        if (response && response.error === "NO_API_KEY") refreshKeyBanner();
        return;
      }
      loading.textContent = response.answer;
    },
  );
}

// ── Messages pushed from background (e.g. panel already open when user right-clicks) ──
chrome.runtime.onMessage.addListener((message) => {
  if (message.action === "newSelection") {
    handleNewSelection(message.selectionText);
  }
});

// ── Init: runs last, after every function/element above is defined ──
refreshKeyBanner();
// Re-check whenever the panel regains focus (e.g. user just saved a key in Settings)
window.addEventListener("focus", refreshKeyBanner);

getActiveTab((tab) => {
  chrome.tabs.sendMessage(tab.id, { action: "getPageContent" }, (response) => {
    if (chrome.runtime.lastError) return;
    if (response) pageContent = response;
  });

  // Check for a pending "ask about selection" request from the right-click menu
  chrome.storage.session.get(["pendingSelection"], (result) => {
    const pending = result.pendingSelection;
    if (pending && pending.tabId === tab.id) {
      chrome.storage.session.remove(["pendingSelection"]);
      handleNewSelection(pending.text);
    }
  });
});
