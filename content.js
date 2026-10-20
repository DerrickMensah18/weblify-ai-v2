// ── Weblify AI: content script (runs inside the webpage) ──
// Guard: if this file gets injected twice (e.g. fallback injection), do nothing the second time
(() => {
  if (window.__weblifyLoaded) return;
  window.__weblifyLoaded = true;

  const MAX_CHARS = 6000;
  const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEXTAREA", "INPUT", "SELECT", "OPTION"]);

  // ── Text extraction ──
  // Prefer the article / main region so menus and footers don't eat the text budget
  function getMainElement() {
    const selectors = ["article", "main", '[role="main"]'];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el && el.innerText && el.innerText.trim().length > 500) return el;
    }
    return document.body;
  }

  function extractPageText() {
    const root = getMainElement();
    const raw = root ? root.innerText : "";
    const cleaned = raw.replace(/\n{3,}/g, "\n\n").trim();
    return {
      title: document.title,
      text: cleaned.slice(0, MAX_CHARS),
    };
  }

  // ── Highlighting ──
  // Build a regex from a sentence that tolerates whitespace differences and
  // curly-vs-straight quotes (the AI often changes those when copying text).
  function buildPattern(sentence) {
    const s = sentence.trim().replace(/^["“”'‘’\s]+|["“”'‘’\s]+$/g, "");
    let out = "";
    for (const ch of s) {
      if (/\s/.test(ch)) {
        if (!out.endsWith("\\s+")) out += "\\s+";
      } else if (/['‘’]/.test(ch)) {
        out += "['‘’]";
      } else if (/["“”]/.test(ch)) {
        out += '["“”]';
      } else {
        out += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      }
    }
    return out;
  }

  function highlightOne(sentence) {
    if (!sentence || sentence.trim().length < 10) return false;
    let regex;
    try {
      regex = new RegExp(buildPattern(sentence));
    } catch (e) {
      return false;
    }

    const root = getMainElement() || document.body;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        if (SKIP_TAGS.has(parent.tagName)) return NodeFilter.FILTER_REJECT;
        if (parent.closest(".weblify-highlight")) return NodeFilter.FILTER_REJECT;
        if (!node.nodeValue.trim()) return NodeFilter.FILTER_SKIP;
        return NodeFilter.FILTER_ACCEPT;
      },
    });

    let node;
    while ((node = walker.nextNode())) {
      const match = regex.exec(node.nodeValue);
      if (!match) continue;

      // Split the text node around the match and wrap only the matched part
      const matchNode = node.splitText(match.index);
      matchNode.splitText(match[0].length);
      const span = document.createElement("span");
      span.className = "weblify-highlight";
      matchNode.parentNode.insertBefore(span, matchNode);
      span.appendChild(matchNode);
      return true; // first occurrence only
    }
    return false;
  }

  function highlightSentences(sentences) {
    clearHighlights();
    let matched = 0;
    sentences.forEach((s) => {
      if (highlightOne(s)) matched++;
    });
    return matched;
  }

  function clearHighlights() {
    document.querySelectorAll(".weblify-highlight").forEach((span) => {
      const parent = span.parentNode;
      if (!parent) return;
      while (span.firstChild) parent.insertBefore(span.firstChild, span);
      parent.removeChild(span);
      parent.normalize();
    });
  }

  // ── Focus (reader) mode ──
  // Selectors are deliberately precise: matching on class*="ad" would also hit
  // "header", "loaded", "download", "heading", etc., and blank out real content.
  function enableReaderMode() {
    if (document.getElementById("weblify-reader-style")) return;
    const style = document.createElement("style");
    style.id = "weblify-reader-style";
    style.textContent = `
      nav, aside, footer, iframe,
      body > header,
      [role="banner"], [role="navigation"], [role="complementary"], [role="contentinfo"],
      [class~="ad"], [class~="ads"], [class~="advert"], [class~="adsbygoogle"],
      [class^="ad-"], [class*=" ad-"], [class*="advert"],
      [id^="ad-"], [id^="ad_"], [id*="advert"],
      ins.adsbygoogle,
      [class*="sidebar"], [id*="sidebar"],
      [class*="cookie"], [id*="cookie"] {
        display: none !important;
      }
      html, body {
        background: #0f0f0f !important;
        color: #e0e0e0 !important;
      }
      body *:not(.weblify-highlight):not(a) {
        background-color: transparent !important;
        color: #e0e0e0 !important;
      }
      a {
        color: #a78bfa !important;
      }
      p, li, h1, h2, h3, h4, blockquote {
        font-family: Georgia, serif !important;
        max-width: 680px !important;
        margin-left: auto !important;
        margin-right: auto !important;
        line-height: 1.8 !important;
      }
    `;
    document.head.appendChild(style);
  }

  function disableReaderMode() {
    const style = document.getElementById("weblify-reader-style");
    if (style) style.remove();
  }

  // ── Messages from the side panel ──
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    switch (message.action) {
      case "getPageContent":
        sendResponse(extractPageText());
        break;
      case "highlightSentences":
        sendResponse({ done: true, matched: highlightSentences(message.sentences || []) });
        break;
      case "clearHighlights":
        clearHighlights();
        sendResponse({ done: true });
        break;
      case "enableReaderMode":
        enableReaderMode();
        sendResponse({ done: true });
        break;
      case "disableReaderMode":
        disableReaderMode();
        sendResponse({ done: true });
        break;
    }
  });
})();