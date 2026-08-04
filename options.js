"use strict";

const keyInput = document.getElementById("api-key");
const saveBtn = document.getElementById("save-btn");
const clearBtn = document.getElementById("clear-btn");
const statusEl = document.getElementById("status");
const toggleVisibility = document.getElementById("toggle-visibility");

function showStatus(text, isError) {
  statusEl.textContent = text;
  statusEl.className = isError ? "err" : "ok";
  setTimeout(() => {
    statusEl.textContent = "";
    statusEl.className = "";
  }, 2500);
}

chrome.storage.local.get(["groqApiKey"], (result) => {
  if (result.groqApiKey) keyInput.value = result.groqApiKey;
});

saveBtn.addEventListener("click", () => {
  const value = keyInput.value.trim();
  if (!value) {
    showStatus("Enter a key first.", true);
    return;
  }
  if (!value.startsWith("gsk_")) {
    showStatus("That doesn't look like a Groq key (should start with gsk_).", true);
    return;
  }
  chrome.storage.local.set({ groqApiKey: value }, () => {
    showStatus("Saved.", false);
  });
});

clearBtn.addEventListener("click", () => {
  keyInput.value = "";
  chrome.storage.local.remove(["groqApiKey"], () => {
    showStatus("Key removed.", false);
  });
});

toggleVisibility.addEventListener("click", () => {
  const showing = keyInput.type === "text";
  keyInput.type = showing ? "password" : "text";
  toggleVisibility.textContent = showing ? "Show key" : "Hide key";
});
