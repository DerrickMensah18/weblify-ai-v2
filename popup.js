
"use strict";

// ==========================================
// WEBLIFY AI - POPUP
// ==========================================

const openBtn = document.getElementById("open-btn");
const settingsLink = document.getElementById("settings-link");

let opening = false;

// ==========================================
// OPEN SIDE PANEL
// ==========================================

if (openBtn) {
  openBtn.addEventListener("click", () => {
    if (opening) return;

    opening = true;

    const originalText = openBtn.textContent;

    openBtn.disabled = true;
    openBtn.textContent = "Opening...";

    chrome.tabs.query(
      { active: true, currentWindow: true },
      (tabs) => {
        if (
          chrome.runtime.lastError ||
          !Number.isInteger(tabs?.[0]?.id)
        ) {
          showError("No active tab found.");
          return;
        }

        chrome.sidePanel.open({
          tabId: tabs[0].id
        })
          .then(() => {
            window.close();
          })
          .catch(() => {
            showError("Could not open Weblify AI.");
          });
      }
    );

    function showError(message) {
      opening = false;

      openBtn.disabled = false;
      openBtn.textContent = message;

      setTimeout(() => {
        if (!opening) {
          openBtn.textContent = originalText;
        }
      }, 2500);
    }
  });
}

// ==========================================
// SETTINGS
// ==========================================

if (settingsLink) {
  const manifest = chrome.runtime.getManifest();

  const hasOptionsPage = Boolean(
    manifest.options_page ||
    manifest.options_ui?.page
  );

  if (!hasOptionsPage) {
    settingsLink.hidden = true;
    settingsLink.style.display = "none";
  } else {
    settingsLink.addEventListener("click", event => {
      event.preventDefault();

      chrome.runtime.openOptionsPage()
        .then(() => {
          window.close();
        })
        .catch(() => {
          console.warn(
            "[Weblify AI] Could not open settings."
          );
        });
    });
  }
}
