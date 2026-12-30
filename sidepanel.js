
"use strict";

// ==========================================
// WEBLIFY AI - SIDE PANEL
// ==========================================

const MAX_PAGE_CHARS = 6000;
const MAX_QUESTION_CHARS = 1000;
const MAX_SELECTION_CHARS = 2000;
const SELECTION_TTL_MS = 15000;

let pageContent = null;
let pageTabId = null;
let currentSelectedText = null;
let lastSelectionTs = 0;

let requestEpoch = 0;
let analysisEpoch = 0;
let selectionEpoch = 0;

let analysisBusy = false;
let questionBusy = false;
let selectionBusy = false;
let readerBusy = false;

const readerStates = new Map();

const $ = id => document.getElementById(id);

const analyzeBtn = $("analyze-btn");
const summaryCard = $("summary-card");
const summaryText = $("summary-text");
const highlightsContainer = $("highlights-container");
const readerToggle = $("reader-toggle");

const qaInput = $("qa-input");
const qaSend = $("qa-send");
const qaHistory = $("qa-history");

const selSection = $("sel-section");
const selQuote = $("sel-quote");
const selChat = $("sel-chat");
const selInput = $("sel-input");
const selSend = $("sel-send");
const selClose = $("sel-close");

qaInput.maxLength = MAX_QUESTION_CHARS;
selInput.maxLength = MAX_QUESTION_CHARS;

// ==========================================
// GENERAL HELPERS
// ==========================================

function sanitizeText(value, limit) {
  return typeof value === "string"
    ? value.trim().slice(0, limit)
    : "";
}

function friendlyError(error) {
  return typeof error === "string" && error.trim()
    ? error
    : "Something went wrong. Please try again.";
}

function showPlaceholder(container, text, isError = false) {
  container.replaceChildren();

  const paragraph = document.createElement("p");

  paragraph.style.fontSize = "13px";
  paragraph.style.color = "#555";
  paragraph.textContent = text;

  if (isError) {
    paragraph.classList.add("error-text");
  }

  container.appendChild(paragraph);

  return paragraph;
}

function addBubble(container, text, type) {
  const placeholder = container.querySelector("p");

  if (placeholder) {
    placeholder.remove();
  }

  const bubble = document.createElement("div");

  bubble.className = `bubble ${type}`;
  bubble.textContent = text;

  container.appendChild(bubble);
  container.scrollTop = container.scrollHeight;

  return bubble;
}

function finishBubble(container, bubble, text) {
  bubble.classList.remove("loading");
  bubble.textContent = text;
  container.scrollTop = container.scrollHeight;
}

async function getActiveTab() {
  try {
    const tabs = await chrome.tabs.query({
      active: true,
      lastFocusedWindow: true
    });

    return tabs[0] || null;
  } catch {
    return null;
  }
}

async function isCurrentPage(tabId, epoch) {
  if (epoch !== requestEpoch) {
    return false;
  }

  const tab = await getActiveTab();

  return (
    epoch === requestEpoch &&
    tab?.id === tabId
  );
}

async function sendBackgroundMessage(message) {
  try {
    const response = await chrome.runtime.sendMessage(message);

    return response || {
      error: "Weblify AI did not receive a response."
    };
  } catch {
    return {
      error: "Could not connect to Weblify AI. Try again."
    };
  }
}

// ==========================================
// CONTENT SCRIPT COMMUNICATION
// ==========================================

async function sendPageMessage(tabId, message) {
  if (!Number.isInteger(tabId)) {
    return null;
  }

  try {
    const response = await chrome.tabs.sendMessage(
      tabId,
      message
    );

    if (response) {
      return response;
    }
  } catch {
    // The content script may not be loaded yet.
  }

  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["content.js"]
    });

    await chrome.scripting.insertCSS({
      target: { tabId },
      files: ["styles.css"]
    });

    return await chrome.tabs.sendMessage(
      tabId,
      message
    );
  } catch {
    // Chrome internal pages and restricted websites
    // may not allow content script injection.
    return null;
  }
}

async function fetchContentFromTab(tabId) {
  const response = await sendPageMessage(
    tabId,
    { action: "getPageContent" }
  );

  if (!response || response.error) {
    return null;
  }

  const text = sanitizeText(
    response.text,
    MAX_PAGE_CHARS
  );

  if (!text) {
    return null;
  }

  return {
    title: sanitizeText(response.title, 300),
    text
  };
}

async function ensurePageContent(tabId, epoch) {
  if (!(await isCurrentPage(tabId, epoch))) {
    return null;
  }

  if (pageContent && pageTabId === tabId) {
    return pageContent;
  }

  const content = await fetchContentFromTab(tabId);

  if (!(await isCurrentPage(tabId, epoch))) {
    return null;
  }

  if (content) {
    pageContent = content;
    pageTabId = tabId;
  }

  return content;
}

// ==========================================
// SIDE PANEL NAVIGATION
// ==========================================

function switchToTab(name) {
  document.querySelectorAll(".tab").forEach(tab => {
    tab.classList.toggle(
      "active",
      tab.dataset.tab === name
    );
  });

  document.querySelectorAll(".panel").forEach(panel => {
    panel.classList.toggle(
      "active",
      panel.id === `panel-${name}`
    );
  });
}

document.querySelectorAll(".tab").forEach(tab => {
  tab.addEventListener("click", () => {
    switchToTab(tab.dataset.tab);
  });
});

// ==========================================
// PAGE STATE MANAGEMENT
// ==========================================

function resetForNewPage() {
  requestEpoch++;
  analysisEpoch++;
  selectionEpoch++;

  pageContent = null;
  pageTabId = null;
  currentSelectedText = null;

  analysisBusy = false;
  questionBusy = false;
  selectionBusy = false;
  readerBusy = false;

  analyzeBtn.disabled = false;
  analyzeBtn.textContent = "Analyze this page";

  qaSend.disabled = false;
  selSend.disabled = false;
  readerToggle.disabled = false;

  qaInput.value = "";
  selInput.value = "";

  summaryCard.style.display = "none";
  summaryText.textContent = "";
  summaryText.classList.remove("error-text");

  showPlaceholder(
    highlightsContainer,
    "Run an analysis first to see highlights."
  );

  showPlaceholder(
    qaHistory,
    "Ask anything about this page."
  );

  selSection.classList.remove("show");
  selChat.replaceChildren();

  readerToggle.classList.remove("active");
}

async function syncReaderState() {
  const epoch = requestEpoch;
  const tab = await getActiveTab();

  if (epoch !== requestEpoch || !tab) {
    return;
  }

  readerToggle.classList.toggle(
    "active",
    readerStates.get(tab.id) === true
  );
}

chrome.tabs.onActivated.addListener(async () => {
  resetForNewPage();
  await syncReaderState();
});

chrome.tabs.onUpdated.addListener(
  async (tabId, changeInfo) => {
    if (
      changeInfo.status !== "loading" &&
      !changeInfo.url
    ) {
      return;
    }

    readerStates.delete(tabId);

    const tab = await getActiveTab();

    if (tab?.id === tabId) {
      resetForNewPage();
    }
  }
);

chrome.tabs.onRemoved.addListener(tabId => {
  readerStates.delete(tabId);
});

chrome.windows.onFocusChanged.addListener(async () => {
  resetForNewPage();
  await syncReaderState();
});

// ==========================================
// WEBPAGE ANALYSIS
// ==========================================

function showAnalysisError(message) {
  summaryCard.style.display = "block";
  summaryText.classList.add("error-text");
  summaryText.textContent = friendlyError(message);
}

analyzeBtn.addEventListener("click", analyzePage);

async function analyzePage() {
  if (analysisBusy) {
    return;
  }

  const epoch = requestEpoch;
  const operation = ++analysisEpoch;

  analysisBusy = true;

  analyzeBtn.disabled = true;
  analyzeBtn.textContent = "Fetching content...";

  try {
    const tab = await getActiveTab();

    if (
      epoch !== requestEpoch ||
      operation !== analysisEpoch
    ) {
      return;
    }

    if (!Number.isInteger(tab?.id)) {
      showAnalysisError("No active webpage was found.");
      return;
    }

    const tabId = tab.id;

    const content = await fetchContentFromTab(tabId);

    if (
      !(await isCurrentPage(tabId, epoch)) ||
      operation !== analysisEpoch
    ) {
      return;
    }

    if (!content) {
      showAnalysisError(
        "Weblify cannot read this page. Try a regular webpage."
      );

      return;
    }

    if (content.text.length < 50) {
      showAnalysisError(
        "There is not enough readable text on this page."
      );

      return;
    }

    pageContent = content;
    pageTabId = tabId;

    analyzeBtn.textContent = "Analyzing...";

    const response = await sendBackgroundMessage({
      action: "analyzePage",
      text: content.text,
      title: content.title
    });

    if (
      !(await isCurrentPage(tabId, epoch)) ||
      operation !== analysisEpoch
    ) {
      return;
    }

    if (
      typeof response.summary !== "string" ||
      !response.summary.trim()
    ) {
      showAnalysisError(response.error);
      return;
    }

    summaryCard.style.display = "block";
    summaryText.classList.remove("error-text");
    summaryText.textContent = response.summary;

    analyzeBtn.textContent = "Finding highlights...";

    await fetchAndApplyHighlights(
      content,
      tabId,
      epoch,
      operation
    );

  } catch {
    if (
      epoch === requestEpoch &&
      operation === analysisEpoch
    ) {
      showAnalysisError(
        "Analysis failed. Please try again."
      );
    }

  } finally {
    if (
      epoch === requestEpoch &&
      operation === analysisEpoch
    ) {
      analysisBusy = false;
      analyzeBtn.disabled = false;

      analyzeBtn.textContent =
        summaryText.textContent &&
        !summaryText.classList.contains("error-text")
          ? "Re-analyze"
          : "Analyze this page";
    }
  }
}

// ==========================================
// IMPORTANT SENTENCE HIGHLIGHTING
// ==========================================

async function fetchAndApplyHighlights(
  content,
  tabId,
  epoch,
  operation
) {
  const loading = showPlaceholder(
    highlightsContainer,
    "Finding key sentences"
  );

  loading.classList.add("loading");

  const response = await sendBackgroundMessage({
    action: "highlightPage",
    text: content.text
  });

  if (
    !(await isCurrentPage(tabId, epoch)) ||
    operation !== analysisEpoch
  ) {
    return;
  }

  const sentences = Array.isArray(response.highlights)
    ? response.highlights
        .filter(sentence =>
          typeof sentence === "string" &&
          sentence.trim()
        )
        .slice(0, 3)
    : [];

  if (!sentences.length) {
    showPlaceholder(
      highlightsContainer,
      response.error ||
        "No matching key sentences were found.",
      Boolean(response.error)
    );

    await sendPageMessage(tabId, {
      action: "clearHighlights"
    });

    return;
  }

  highlightsContainer.replaceChildren();

  sentences.forEach(sentence => {
    const chip = document.createElement("div");

    chip.className = "highlight-chip";
    chip.textContent = sentence;

    highlightsContainer.appendChild(chip);
  });

  const result = await sendPageMessage(tabId, {
    action: "highlightSentences",
    sentences
  });

  if (
    !(await isCurrentPage(tabId, epoch)) ||
    operation !== analysisEpoch
  ) {
    return;
  }

  if (!result?.done || result.matched < sentences.length) {
    const note = document.createElement("p");

    note.style.fontSize = "12px";
    note.style.color = "#777";

    note.textContent =
      "Some sentences could not be highlighted directly on this page.";

    highlightsContainer.appendChild(note);
  }
}

// ==========================================
// READER / FOCUS MODE
// ==========================================

readerToggle.addEventListener("click", async () => {
  if (readerBusy) {
    return;
  }

  const epoch = requestEpoch;

  readerBusy = true;
  readerToggle.disabled = true;

  try {
    const tab = await getActiveTab();

    if (
      epoch !== requestEpoch ||
      !Number.isInteger(tab?.id)
    ) {
      return;
    }

    const enabled = readerStates.get(tab.id) === true;
    const nextState = !enabled;

    const response = await sendPageMessage(
      tab.id,
      {
        action: nextState
          ? "enableReaderMode"
          : "disableReaderMode"
      }
    );

    if (response?.done) {
      readerStates.set(tab.id, nextState);
    }

    if (!(await isCurrentPage(tab.id, epoch))) {
      return;
    }

    if (!response?.done) {
      readerToggle.title =
        "Reader mode is unavailable on this page.";

      return;
    }

    readerToggle.classList.toggle(
      "active",
      nextState
    );

    readerToggle.title = nextState
      ? "Disable reader mode"
      : "Enable reader mode";

  } finally {
    if (epoch === requestEpoch) {
      readerBusy = false;
      readerToggle.disabled = false;
    }
  }
});

// ==========================================
// QUESTION AND ANSWER
// ==========================================

qaSend.addEventListener("click", sendQuestion);

qaInput.addEventListener("keydown", event => {
  if (
    event.key === "Enter" &&
    !event.isComposing
  ) {
    event.preventDefault();
    sendQuestion();
  }
});

async function sendQuestion() {
  if (questionBusy) {
    return;
  }

  const question = sanitizeText(
    qaInput.value,
    MAX_QUESTION_CHARS
  );

  if (!question) {
    return;
  }

  const epoch = requestEpoch;

  questionBusy = true;
  qaSend.disabled = true;
  qaInput.value = "";

  addBubble(qaHistory, question, "user");

  const loading = addBubble(
    qaHistory,
    "Thinking",
    "ai"
  );

  loading.classList.add("loading");

  try {
    const tab = await getActiveTab();

    if (epoch !== requestEpoch) {
      return;
    }

    if (!Number.isInteger(tab?.id)) {
      finishBubble(
        qaHistory,
        loading,
        "No active webpage was found."
      );

      return;
    }

    const content = await ensurePageContent(
      tab.id,
      epoch
    );

    if (!(await isCurrentPage(tab.id, epoch))) {
      return;
    }

    if (!content) {
      finishBubble(
        qaHistory,
        loading,
        "Weblify cannot read this page."
      );

      return;
    }

    const response = await sendBackgroundMessage({
      action: "askQuestion",
      text: content.text,
      question
    });

    if (!(await isCurrentPage(tab.id, epoch))) {
      return;
    }

    finishBubble(
      qaHistory,
      loading,
      typeof response.answer === "string" &&
      response.answer.trim()
        ? response.answer
        : friendlyError(response.error)
    );

  } catch {
    if (epoch === requestEpoch) {
      finishBubble(
        qaHistory,
        loading,
        "Could not answer your question. Try again."
      );
    }

  } finally {
    if (epoch === requestEpoch) {
      questionBusy = false;
      qaSend.disabled = false;
    }
  }
}

// ==========================================
// SELECTED TEXT CHAT
// ==========================================

function buildSelectionContext(selectedText, content) {
  const selection = sanitizeText(
    selectedText,
    MAX_SELECTION_CHARS
  );

  const prefix = `Selected text:\n${selection}\n\nPage content:\n`;

  const remaining = Math.max(
    0,
    MAX_PAGE_CHARS - prefix.length
  );

  const pageText = sanitizeText(
    content?.text,
    remaining
  );

  return prefix + pageText;
}

async function handleNewSelection(
  selectedText,
  ts,
  expectedTabId
) {
  const text = sanitizeText(
    selectedText,
    MAX_SELECTION_CHARS
  );

  const stamp = Number(ts);

  if (
    !text ||
    !Number.isFinite(stamp) ||
    stamp <= lastSelectionTs ||
    Date.now() - stamp > SELECTION_TTL_MS
  ) {
    return;
  }

  const epoch = requestEpoch;
  const tab = await getActiveTab();

  if (
    epoch !== requestEpoch ||
    !Number.isInteger(tab?.id)
  ) {
    return;
  }

  if (
    Number.isInteger(expectedTabId) &&
    tab.id !== expectedTabId
  ) {
    return;
  }

  if (stamp <= lastSelectionTs) {
    return;
  }

  lastSelectionTs = stamp;

  const operation = ++selectionEpoch;

  currentSelectedText = text;
  selectionBusy = true;

  selSend.disabled = true;
  selInput.value = "";

  switchToTab("highlights");

  selSection.classList.add("show");

  selQuote.textContent =
    text.length > 200
      ? text.slice(0, 200) + "…"
      : text;

  selChat.replaceChildren();

  const loading = addBubble(
    selChat,
    "Thinking",
    "ai"
  );

  loading.classList.add("loading");

  try {
    const content = await ensurePageContent(
      tab.id,
      epoch
    );

    if (
      !(await isCurrentPage(tab.id, epoch)) ||
      operation !== selectionEpoch
    ) {
      return;
    }

    const response = await sendBackgroundMessage({
      action: "askQuestion",

      text: buildSelectionContext(
        text,
        content
      ),

      question:
        "Explain this selection and why it might matter in context."
    });

    if (
      !(await isCurrentPage(tab.id, epoch)) ||
      operation !== selectionEpoch
    ) {
      return;
    }

    finishBubble(
      selChat,
      loading,
      typeof response.answer === "string" &&
      response.answer.trim()
        ? response.answer
        : friendlyError(response.error)
    );

  } catch {
    if (
      epoch === requestEpoch &&
      operation === selectionEpoch
    ) {
      finishBubble(
        selChat,
        loading,
        "Could not explain this selection."
      );
    }

  } finally {
    if (
      epoch === requestEpoch &&
      operation === selectionEpoch
    ) {
      selectionBusy = false;
      selSend.disabled = false;
    }
  }
}

selClose.addEventListener("click", () => {
  selectionEpoch++;

  currentSelectedText = null;
  selectionBusy = false;

  selSend.disabled = false;
  selInput.value = "";

  selSection.classList.remove("show");
  selChat.replaceChildren();
});

selSend.addEventListener("click", sendSelFollowUp);

selInput.addEventListener("keydown", event => {
  if (
    event.key === "Enter" &&
    !event.isComposing
  ) {
    event.preventDefault();
    sendSelFollowUp();
  }
});

async function sendSelFollowUp() {
  if (
    selectionBusy ||
    !currentSelectedText
  ) {
    return;
  }

  const question = sanitizeText(
    selInput.value,
    MAX_QUESTION_CHARS
  );

  if (!question) {
    return;
  }

  const epoch = requestEpoch;
  const operation = selectionEpoch;
  const selectedText = currentSelectedText;

  selectionBusy = true;

  selSend.disabled = true;
  selInput.value = "";

  addBubble(selChat, question, "user");

  const loading = addBubble(
    selChat,
    "Thinking",
    "ai"
  );

  loading.classList.add("loading");

  try {
    const tab = await getActiveTab();

    if (
      epoch !== requestEpoch ||
      operation !== selectionEpoch
    ) {
      return;
    }

    if (!Number.isInteger(tab?.id)) {
      finishBubble(
        selChat,
        loading,
        "No active webpage was found."
      );

      return;
    }

    const content = await ensurePageContent(
      tab.id,
      epoch
    );

    if (
      !(await isCurrentPage(tab.id, epoch)) ||
      operation !== selectionEpoch
    ) {
      return;
    }

    const response = await sendBackgroundMessage({
      action: "askQuestion",

      text: buildSelectionContext(
        selectedText,
        content
      ),

      question
    });

    if (
      !(await isCurrentPage(tab.id, epoch)) ||
      operation !== selectionEpoch
    ) {
      return;
    }

    finishBubble(
      selChat,
      loading,
      typeof response.answer === "string" &&
      response.answer.trim()
        ? response.answer
        : friendlyError(response.error)
    );

  } catch {
    if (
      epoch === requestEpoch &&
      operation === selectionEpoch
    ) {
      finishBubble(
        selChat,
        loading,
        "Could not answer your question."
      );
    }

  } finally {
    if (
      epoch === requestEpoch &&
      operation === selectionEpoch
    ) {
      selectionBusy = false;
      selSend.disabled = false;
    }
  }
}

// ==========================================
// BACKGROUND MESSAGES
// ==========================================

chrome.runtime.onMessage.addListener(
  (message, sender) => {
    if (
      sender.id !== chrome.runtime.id ||
      !message ||
      message.action !== "newSelection"
    ) {
      return;
    }

    consumePendingSelection().catch(() => {
      console.warn(
        "[Weblify AI] Could not process selection."
      );
    });
  }
);

// ==========================================
// INITIALIZATION
// ==========================================

async function consumePendingSelection() {
  const epoch = requestEpoch;
  const tab = await getActiveTab();

  if (
    epoch !== requestEpoch ||
    !Number.isInteger(tab?.id)
  ) {
    return;
  }

  try {
    const result = await chrome.storage.session.get(
      ["pendingSelection"]
    );

    const pending = result.pendingSelection;

    if (
      epoch !== requestEpoch ||
      !pending ||
      pending.tabId !== tab.id
    ) {
      return;
    }

    if (
      !Number.isFinite(pending.ts) ||
      Date.now() - pending.ts > SELECTION_TTL_MS
    ) {
      return;
    }

    await handleNewSelection(
      pending.text,
      pending.ts,
      pending.tabId
    );

  } catch {
    console.warn(
      "[Weblify AI] Could not read pending selection."
    );
  }
}

syncReaderState();
consumePendingSelection();
