
/**
 * Weblify AI - Content Script
 *
 * Responsibilities:
 * - Extract readable webpage content
 * - Highlight important sentences
 * - Manage reader mode
 * - Handle extension messages
 */

(() => {
  "use strict";

  // Prevent duplicate script injection.
  if (window.__weblifyLoaded) return;
  window.__weblifyLoaded = true;

  const MAX_CHARS = 6000;
  const MAX_HIGHLIGHTS = 30;
  const MAX_SENTENCE_LENGTH = 1000;

  const HIGHLIGHT_CLASS = "weblify-highlight";
  const READER_STYLE_ID = "weblify-reader-style";

  const SKIP_SELECTOR = [
    "script",
    "style",
    "noscript",
    "textarea",
    "input",
    "select",
    "option",
    "button",
    "[contenteditable]:not([contenteditable='false'])",
    "[role='textbox']",
    "[hidden]",
    "[aria-hidden='true']"
  ].join(", ");

  // ==========================================
  // TEXT EXTRACTION
  // ==========================================

  function getMainElement() {
    const selectors = [
      "article",
      "main",
      '[role="main"]'
    ];

    for (const selector of selectors) {
      const elements = document.querySelectorAll(selector);

      for (const element of elements) {
        if (
          typeof element.innerText === "string" &&
          element.innerText.trim().length > 500
        ) {
          return element;
        }
      }
    }

    return document.body || null;
  }

  function extractPageText() {
    const root = getMainElement();

    if (!root) {
      return {
        title: document.title || "",
        text: ""
      };
    }

    const raw =
      typeof root.innerText === "string"
        ? root.innerText
        : "";

    const cleaned = raw
      .replace(/\r\n/g, "\n")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();

    return {
      title: document.title || "",
      text: cleaned.slice(0, MAX_CHARS)
    };
  }

  // ==========================================
  // HIGHLIGHTING
  // ==========================================

  function buildPattern(sentence) {
    const cleaned = sentence
      .trim()
      .replace(/^["“”'‘’\s]+|["“”'‘’\s]+$/g, "");

    let pattern = "";

    for (const character of cleaned) {
      if (/\s/.test(character)) {
        if (!pattern.endsWith("\\s+")) {
          pattern += "\\s+";
        }
      } else if (/['‘’]/.test(character)) {
        pattern += "['‘’]";
      } else if (/["“”]/.test(character)) {
        pattern += '["“”]';
      } else {
        pattern += character.replace(
          /[.*+?^${}()|[\]\\]/g,
          "\\$&"
        );
      }
    }

    return pattern;
  }

  function isValidTextNode(node) {
    const parent = node.parentElement;

    if (!parent) return false;

    if (!node.nodeValue || !node.nodeValue.trim()) {
      return false;
    }

    if (parent.closest(SKIP_SELECTOR)) {
      return false;
    }

    if (parent.closest(`.${HIGHLIGHT_CLASS}`)) {
      return false;
    }

    if (parent.getClientRects().length === 0) {
      return false;
    }

    const computedStyle = window.getComputedStyle(parent);

    if (
      computedStyle.display === "none" ||
      computedStyle.visibility === "hidden" ||
      computedStyle.visibility === "collapse"
    ) {
      return false;
    }

    return true;
  }

  function highlightOne(sentence) {
    if (typeof sentence !== "string") {
      return false;
    }

    const cleaned = sentence.trim();

    if (
      cleaned.length < 10 ||
      cleaned.length > MAX_SENTENCE_LENGTH
    ) {
      return false;
    }

    let regex;

    try {
      const pattern = buildPattern(cleaned);

      if (!pattern) return false;

      regex = new RegExp(pattern);
    } catch {
      return false;
    }

    const root = getMainElement();

    if (!root) return false;

    const walker = document.createTreeWalker(
      root,
      NodeFilter.SHOW_TEXT,
      {
        acceptNode(node) {
          return isValidTextNode(node)
            ? NodeFilter.FILTER_ACCEPT
            : NodeFilter.FILTER_REJECT;
        }
      }
    );

    let node;

    while ((node = walker.nextNode())) {
      const match = regex.exec(node.nodeValue);

      if (!match || !match[0].length) continue;

      const matchNode = node.splitText(match.index);

      matchNode.splitText(match[0].length);

      const span = document.createElement("span");

      span.className = HIGHLIGHT_CLASS;
      span.dataset.weblifyOwned = "true";

      matchNode.parentNode.insertBefore(span, matchNode);
      span.appendChild(matchNode);

      return true;
    }

    return false;
  }

  function highlightSentences(sentences) {
    if (!Array.isArray(sentences)) {
      return 0;
    }

    clearHighlights();

    let matched = 0;

    const validSentences = [
      ...new Set(
        sentences
          .slice(0, MAX_HIGHLIGHTS)
          .filter(sentence => typeof sentence === "string")
          .map(sentence => sentence.trim())
      )
    ];

    for (const sentence of validSentences) {
      if (highlightOne(sentence)) {
        matched++;
      }
    }

    return matched;
  }

  function clearHighlights() {
    const highlights = document.querySelectorAll(
      `.${HIGHLIGHT_CLASS}[data-weblify-owned="true"]`
    );

    highlights.forEach(span => {
      const parent = span.parentNode;

      if (!parent) return;

      while (span.firstChild) {
        parent.insertBefore(span.firstChild, span);
      }

      parent.removeChild(span);
      parent.normalize();
    });
  }

  // ==========================================
  // READER MODE
  // ==========================================

  function enableReaderMode() {
    if (document.getElementById(READER_STYLE_ID)) {
      return;
    }

    if (!document.head) {
      throw new Error("Reader mode is unavailable on this page.");
    }

    const style = document.createElement("style");

    style.id = READER_STYLE_ID;

    style.textContent = `
      nav,
      aside,
      footer,
      body > header,
      [role="banner"],
      [role="navigation"],
      [role="complementary"],
      [role="contentinfo"],
      [class~="ad"],
      [class~="ads"],
      [class~="advert"],
      [class~="adsbygoogle"],
      [class^="ad-"],
      [class*=" ad-"],
      [class*="advert"],
      [id^="ad-"],
      [id^="ad_"],
      [id*="advert"],
      ins.adsbygoogle,
      [class*="sidebar"],
      [id*="sidebar"] {
        display: none !important;
      }

      html,
      body {
        background-color: #0f0f0f !important;
        color: #e0e0e0 !important;
      }

      article,
      main,
      [role="main"],
      section {
        background-color: transparent !important;
        color: #e0e0e0 !important;
      }

      p,
      li,
      h1,
      h2,
      h3,
      h4,
      h5,
      h6,
      blockquote {
        color: #e0e0e0 !important;
        background-color: transparent !important;
        font-family: Georgia, serif !important;
        max-width: 680px !important;
        margin-left: auto !important;
        margin-right: auto !important;
        line-height: 1.8 !important;
      }

      a {
        color: #a78bfa !important;
      }

      img,
      video {
        max-width: 100%;
        height: auto;
      }
    `;

    document.head.appendChild(style);
  }

  function disableReaderMode() {
    const style = document.getElementById(READER_STYLE_ID);

    if (style) {
      style.remove();
    }
  }

  // ==========================================
  // EXTENSION MESSAGE HANDLER
  // ==========================================

  chrome.runtime.onMessage.addListener(
    (message, sender, sendResponse) => {
      // Accept messages only from this extension.
      if (sender.id !== chrome.runtime.id) {
        return;
      }

      if (!message || typeof message.action !== "string") {
        return;
      }

      try {
        switch (message.action) {
          case "getPageContent":
            sendResponse(extractPageText());
            break;

          case "highlightSentences":
            sendResponse({
              done: true,
              matched: highlightSentences(message.sentences)
            });
            break;

          case "clearHighlights":
            clearHighlights();

            sendResponse({
              done: true
            });
            break;

          case "enableReaderMode":
            enableReaderMode();

            sendResponse({
              done: true
            });
            break;

          case "disableReaderMode":
            disableReaderMode();

            sendResponse({
              done: true
            });
            break;

          default:
            return;
        }
      } catch (error) {
        console.error("[Weblify AI] Content script error:", error);

        sendResponse({
          done: false,
          error: "Weblify AI could not complete this action."
        });
      }
    }
  );
})();
