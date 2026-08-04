function extractPageText() {
  const title = document.title;
  const bodyText = document.body.innerText;
  const cleaned = bodyText.replace(/\n{3,}/g, "\n\n").trim();
  return {
    title: title,
    text: cleaned.slice(0, 5000),
  };
}

// Highlights sentences on the page by wrapping them in a styled span
function highlightSentences(sentences) {
  // Remove any existing highlights first
  document.querySelectorAll(".weblify-highlight").forEach((el) => {
    el.replaceWith(document.createTextNode(el.textContent));
  });

  sentences.forEach((sentence) => {
    if (!sentence || sentence.length < 10) return;

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);

    let node;
    while ((node = walker.nextNode())) {
      const idx = node.textContent.indexOf(sentence);
      if (idx !== -1) {
        const before = node.textContent.slice(0, idx);
        const after = node.textContent.slice(idx + sentence.length);

        const span = document.createElement("span");
        span.className = "weblify-highlight";
        span.textContent = sentence;

        const parent = node.parentNode;
        parent.insertBefore(document.createTextNode(before), node);
        parent.insertBefore(span, node);
        parent.insertBefore(document.createTextNode(after), node);
        parent.removeChild(node);
        break; // highlight first occurrence only
      }
    }
  });
}

function clearHighlights() {
  document.querySelectorAll(".weblify-highlight").forEach((el) => {
    el.replaceWith(document.createTextNode(el.textContent));
  });
}

// Reader mode: hide everything except the main content
function enableReaderMode() {
  if (document.getElementById("weblify-reader-style")) return;
  const style = document.createElement("style");
  style.id = "weblify-reader-style";
  style.textContent = `
    header, footer, nav, aside, iframe,
    [class*="ad"], [class*="banner"], [class*="sidebar"],
    [class*="popup"], [class*="cookie"], [id*="ad"],
    [id*="banner"], [id*="sidebar"] {
      display: none !important;
    }
    body {
      background: #0f0f0f !important;
      color: #e0e0e0 !important;
    }
    p, li, h1, h2, h3, h4 {
      font-family: Georgia, serif !important;
      max-width: 680px !important;
      margin-left: auto !important;
      margin-right: auto !important;
      line-height: 1.8 !important;
      color: #e0e0e0 !important;
    }
  `;
  document.head.appendChild(style);
}

function disableReaderMode() {
  const style = document.getElementById("weblify-reader-style");
  if (style) style.remove();
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === "getPageContent") {
    sendResponse(extractPageText());
  }
  if (message.action === "highlightSentences") {
    highlightSentences(message.sentences);
    sendResponse({ done: true });
  }
  if (message.action === "clearHighlights") {
    clearHighlights();
    sendResponse({ done: true });
  }
  if (message.action === "enableReaderMode") {
    enableReaderMode();
    sendResponse({ done: true });
  }
  if (message.action === "disableReaderMode") {
    disableReaderMode();
    sendResponse({ done: true });
  }
  return true;
});
