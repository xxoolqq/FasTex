// The reference links page (参考资源): a bundled static page in a frame of the
// same origin, so its links can be caught and handed to the default browser
// instead of navigating the frame away.
//
// Self-contained: it builds its own frame, stylesheet and tab.

import { openExternal } from "../../shared/bridge.js";

const panel = document.createElement("div");
panel.id = "fx-refs";
panel.className = "fx-panel";
panel.setAttribute("role", "tabpanel");
panel.setAttribute("aria-label", "参考资源");
panel.hidden = true;

const frame = document.createElement("iframe");
frame.title = "参考资源";
frame.addEventListener("load", () => {
  frame.contentDocument?.addEventListener("click", (event) => {
    const link = event.target.closest?.("a[href]");
    if (!link) return;
    event.preventDefault();
    openExternal(link.href);
  });
});
panel.append(frame);
document.body.append(panel);

window.fastexTabs?.add({
  id: "refs",
  label: "参考资源",
  panel,
  onShow() {
    // Loaded on first open, then kept: the page is static.
    if (!frame.getAttribute("src")) frame.src = "panels/refs/useful.html";
  },
});
