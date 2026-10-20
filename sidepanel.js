"use strict";

let pageContent = null; // { title, text } for the page currently analyzed
let pageTabId = null; // which tab pageContent came from
let readerModeOn = false;
let currentSelectedText = null;
let lastSelectionTs = 0;
let requestEpoch = 0; // bumps whenever the active page changes, so stale replies are ignored

// ── Helpers ──
function getActiveTab(cb) {
  chrome.tabs.query({ active: true, lastFocusedWindow: true }, (tabs) => {
    if (chrome.runtime.lastError || !tabs || !tabs[0]) {
      cb(null);
      return;
    }
    cb(tabs[0]);
  });
}

function friendlyError(err) {
  return err || "Something went wrong. Try again.";
}

function fetchContentFromTab(tabId, callback) {
  chrome.tabs.sendMessage(tabId, { action: "getPageContent" }, (response) => {
    if (chrome.runtime.lastError || !response) {
      // Content script may not be loaded on this tab yet: inject it and retry once
      chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] }, () => {
        if (chrome.runtime.lastError) {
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

// Returns the current page's text, reusing it if we already have it for this tab
function ensurePageContent(callback) {
  getActiveTab((tab) => {
    if (!tab || !tab.id) {
      callback(null);
      return;
    }
    if (pageContent && pageTabId === tab.id) {
      callback(pageContent);
      return;
    }
    fetchContentFromTab(tab.id, (content) => {
      if (content && content.text) {
        pageContent = content;
        pageTabId = tab.id;
        callback(content);
      } else {
        callback(null);
      }
    });
  });
}

// ── Tab switching (UI tabs) ──
function switchToTab(name) {
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.tab === name));
  document.querySelectorAll(".panel").forEach((p) => p.classList.toggle("active", p.id === "panel-" + name));
}
document.querySelectorAll(".tab").forEach((tab) => {
  tab.addEventListener("click", () => switchToTab(tab.dataset.tab));
});

// ── Reset everything when the user switches tabs or navigates ──
function resetForNewPage() {
  requestEpoch++;
  pageContent = null;
  pageTabId = null;
  readerModeOn = false;
  currentSelectedText = null;

  document.getElementById("reader-toggle").classList.remove("active");

  const btn = document.getElementById("analyze-btn");
  btn.disabled = false;
  btn.textContent = "Analyze this page";

  document.getElementById("summary-card").style.display = "none";
  const summaryText = document.getElementById("summary-text");
  summaryText.textContent = "";
  summaryText.classList.remove("error-text");

  document.getElementById("highlights-container").innerHTML =
    '<p style="font-size: 13px; color: #555">Run an analysis first to see highlights.</p>';
  document.getElementById("qa-history").innerHTML =
    '<p style="font-size: 13px; color: #555">Ask anything about this page.</p>';
  document.getElementById("sel-section").classList.remove("show");
}

chrome.tabs.onActivated.addListener(resetForNewPage);
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status !== "loading") return;
  getActiveTab((tab) => {
    if (tab && tab.id === tabId) resetForNewPage();
  });
});

// ── Analyze ──
function flashButton(btn, message) {
  btn.textContent = message;
  btn.disabled = false;
  setTimeout(() => {
    if (btn.textContent === message) btn.textContent = "Analyze this page";
  }, 2500);
}

document.getElementById("analyze-btn").addEventListener("click", () => {
  const btn = document.getElementById("analyze-btn");
  const epoch = requestEpoch;
  btn.disabled = true;
  btn.textContent = "Fetching content...";

  getActiveTab((tab) => {
    if (!tab || !tab.id) {
      flashButton(btn, "No active tab");
      return;
    }
    fetchContentFromTab(tab.id, (content) => {
      if (epoch !== requestEpoch) return;
      if (!content) {
        flashButton(btn, "Can't read this page");
        return;
      }
      if (!content.text || content.text.length < 50) {
        flashButton(btn, "Not enough text on this page");
        return;
      }
      pageContent = content;
      pageTabId = tab.id;
      runAnalysis(epoch);
    });
  });
});

function runAnalysis(epoch) {
  const btn = document.getElementById("analyze-btn");
  const summaryText = document.getElementById("summary-text");
  btn.disabled = true;
  btn.textContent = "Analyzing...";

  chrome.runtime.sendMessage(
    { action: "analyzePage", text: pageContent.text, title: pageContent.title },
    (response) => {
      if (epoch !== requestEpoch) return;
      document.getElementById("summary-card").style.display = "block";

      if (chrome.runtime.lastError || !response || !response.summary) {
        btn.textContent = "Analyze this page";
        btn.disabled = false;
        summaryText.classList.add("error-text");
        summaryText.textContent = friendlyError(response && response.error);
        return;
      }
      summaryText.classList.remove("error-text");
      summaryText.textContent = response.summary;
      btn.textContent = "Re-analyze";
      btn.disabled = false;
      fetchAndApplyHighlights(epoch);
    },
  );
}

// ── Highlights ──
function fetchAndApplyHighlights(epoch) {
  const container = document.getElementById("highlights-container");
  container.innerHTML = '<p class="loading" style="font-size:13px;color:#555">Finding key sentences</p>';

  chrome.runtime.sendMessage({ action: "highlightPage", text: pageContent.text }, (response) => {
    if (epoch !== requestEpoch) return;
    container.innerHTML = "";

    if (chrome.runtime.lastError || !response) {
      const p = document.createElement("p");
      p.className = "error-text";
      p.textContent = "Could not extract highlights.";
      container.appendChild(p);
      return;
    }
    if (response.highlights && response.highlights.length > 0) {
      response.highlights.forEach((sentence) => {
        const chip = document.createElement("div");
        chip.className = "highlight-chip";
        chip.textContent = sentence;
        container.appendChild(chip);
      });
      if (pageTabId) {
        chrome.tabs.sendMessage(
          pageTabId,
          { action: "highlightSentences", sentences: response.highlights },
          () => void chrome.runtime.lastError,
        );
      }
    } else {
      const p = document.createElement("p");
      p.className = "error-text";
      p.textContent = response.error ? friendlyError(response.error) : "Could not extract highlights.";
      container.appendChild(p);
    }
  });
}

// ── Reader / Focus mode ──
document.getElementById("reader-toggle").addEventListener("click", () => {
  getActiveTab((tab) => {
    if (!tab || !tab.id) return;
    readerModeOn = !readerModeOn;
    document.getElementById("reader-toggle").classList.toggle("active", readerModeOn);
    chrome.tabs.sendMessage(
      tab.id,
      { action: readerModeOn ? "enableReaderMode" : "disableReaderMode" },
      () => void chrome.runtime.lastError,
    );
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
  if (!question) return;
  qaInput.value = "";
  qaSend.disabled = true;
  const epoch = requestEpoch;
  addBubble(qaHistory, question, "user");
  const loading = addBubble(qaHistory, "Thinking", "ai");
  loading.classList.add("loading");

  ensurePageContent((content) => {
    if (epoch !== requestEpoch) {
      qaSend.disabled = false;
      return;
    }
    if (!content) {
      qaSend.disabled = false;
      loading.classList.remove("loading");
      loading.textContent = "Can't read this page. Try a regular webpage.";
      return;
    }
    chrome.runtime.sendMessage({ action: "askQuestion", text: content.text, question }, (response) => {
      qaSend.disabled = false;
      if (epoch !== requestEpoch) return;
      loading.classList.remove("loading");
      if (chrome.runtime.lastError || !response || !response.answer) {
        loading.textContent = friendlyError(response && response.error);
        return;
      }
      loading.textContent = response.answer;
      qaHistory.scrollTop = qaHistory.scrollHeight;
    });
  });
}

// ── Selection chat (right-click "Ask Weblify AI about...") ──
const selSection = document.getElementById("sel-section");
const selQuote = document.getElementById("sel-quote");
const selChat = document.getElementById("sel-chat");
const selInput = document.getElementById("sel-input");
const selSend = document.getElementById("sel-send");
const selClose = document.getElementById("sel-close");

function handleNewSelection(selectedText, ts) {
  // The same selection can arrive twice (storage + message); ignore the duplicate
  const stamp = ts || Date.now();
  if (stamp <= lastSelectionTs) return;
  lastSelectionTs = stamp;

  currentSelectedText = selectedText;
  switchToTab("highlights");

  selSection.classList.add("show");
  selQuote.textContent = selectedText.length > 200 ? selectedText.slice(0, 200) + "…" : selectedText;
  selChat.innerHTML = "";

  const epoch = requestEpoch;
  const loading = addBubble(selChat, "Thinking", "ai");
  loading.classList.add("loading");

  ensurePageContent((content) => {
    if (epoch !== requestEpoch) return;
    const pageText = content ? content.text : "";
    chrome.runtime.sendMessage(
      {
        action: "askQuestion",
        text: `Context: the user selected this text on the page: "${selectedText}"\n\nFull page content: ${pageText}`,
        question: "Explain this selection and why it might matter in context.",
      },
      (response) => {
        if (epoch !== requestEpoch) return;
        loading.classList.remove("loading");
        if (chrome.runtime.lastError || !response || !response.answer) {
          loading.textContent = friendlyError(response && response.error);
          return;
        }
        loading.textContent = response.answer;
      },
    );
  });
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
  const epoch = requestEpoch;
  const selectedText = currentSelectedText;
  addBubble(selChat, q, "user");
  const loading = addBubble(selChat, "Thinking", "ai");
  loading.classList.add("loading");

  ensurePageContent((content) => {
    if (epoch !== requestEpoch) {
      selSend.disabled = false;
      return;
    }
    const pageText = content ? content.text : "";
    chrome.runtime.sendMessage(
      {
        action: "askQuestion",
        text: `Context: the user is asking about this highlighted text: "${selectedText}"\n\nPage content: ${pageText}`,
        question: q,
      },
      (response) => {
        selSend.disabled = false;
        if (epoch !== requestEpoch) return;
        loading.classList.remove("loading");
        if (chrome.runtime.lastError || !response || !response.answer) {
          loading.textContent = friendlyError(response && response.error);
          return;
        }
        loading.textContent = response.answer;
      },
    );
  });
}

// ── Messages pushed from background (panel already open when user right-clicks) ──
chrome.runtime.onMessage.addListener((message) => {
  if (message.action === "newSelection") {
    chrome.storage.session.remove(["pendingSelection"]);
    handleNewSelection(message.selectionText, message.ts);
  }
});

// ── Init: check for a right-click request that opened this panel ──
getActiveTab((tab) => {
  if (!tab) return;
  chrome.storage.session.get(["pendingSelection"], (result) => {
    const pending = result && result.pendingSelection;
    if (pending && pending.tabId === tab.id && Date.now() - pending.ts < 15000) {
      chrome.storage.session.remove(["pendingSelection"]);
      handleNewSelection(pending.text, pending.ts);
    }
  });
});