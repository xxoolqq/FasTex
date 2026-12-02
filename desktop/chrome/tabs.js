// The window's own title bar: menus, page tabs and window buttons.
//
// The window runs without native decorations (src-tauri/src/main.rs), so
// everything the system would normally draw is HTML here: the menu bar talks
// to the Rust side through `/api/desktop/menu`, and the window buttons and
// dragging through `/api/desktop/window/*`.
//
// This file knows the editor page and the tab bar, not which other pages
// exist: each panel module (desktop/panels/*) builds its own container and
// registers it with `addTab`. The editor (`#app`) stays mounted the whole
// time; every registered page is an overlay panel, so switching costs neither
// a rebuild of the editor nor a re-measure of its PDF canvas.

const chrome = document.getElementById("fx-chrome");
const menuBar = document.getElementById("fx-menus");
const bar = document.getElementById("fxtabs");
const winBox = document.getElementById("fx-win");

const editor = {
  id: "editor",
  label: "编辑器",
  panel: document.getElementById("app"),
  closable: false,
};

const TABS = [editor];
const hooks = new Map();
const openTabs = new Set(["editor"]);
let at = "editor";
/** A page asked for before its panel registered (a menu click at startup). */
let pending = null;

/**
 * Adds a page to the bar: `{ id, label, panel, closable?, onShow? }`, where
 * `panel` is the element to show and `onShow` runs each time it is opened.
 */
function addTab({ id, label, panel, closable = true, onShow }) {
  const had = TABS.find((tab) => tab.id === id);
  if (had) return had;
  const tab = { id, label, panel, closable };
  TABS.push(tab);
  openTabs.add(id);
  if (onShow) hooks.set(id, onShow);
  renderTabs();
  if (pending === id) {
    pending = null;
    show(id);
  }
  return tab;
}

// The tab API exists before anything is awaited: the panel modules load next
// and call `add` as they run.
window.fastexTabs = {
  show,
  close: closeTab,
  add: addTab,
  onShow(id, callback) {
    hooks.set(id, callback);
  },
  get current() {
    return at;
  },
};

// ------------------------------------------------------------------- menus

// Every menu and item is defined once, in menus.json (copied beside this
// file): the Rust side's handlers are checked against it at compile time.
let MENUS = null;

async function menus() {
  MENUS ??= (await (await fetch("chrome/menus.json", { cache: "no-store" })).json()).menus;
  return MENUS;
}

let menuState = { lsp: false };
let activePop = null;
let activeButton = null;
let activeMenu = null;

function closeMenu() {
  activePop?.remove();
  activePop = null;
  activeButton?.setAttribute("aria-expanded", "false");
  activeButton = null;
  activeMenu = null;
}

function itemRow(item) {
  if (item === "-") {
    const sep = document.createElement("div");
    sep.className = "fx-pop-sep";
    return sep;
  }
  const row = document.createElement("button");
  row.type = "button";
  row.className = "fx-pop-item";
  row.setAttribute("role", "menuitem");
  const check = document.createElement("span");
  check.className = "fx-pop-check";
  check.textContent = item.check && menuState[item.check] ? "✓" : "";
  const label = document.createElement("span");
  label.className = "fx-pop-label";
  label.textContent = item.label;
  row.append(check, label);
  row.addEventListener("click", () => {
    closeMenu();
    void runMenu(item.id);
  });
  return row;
}

function openMenu(button, menu) {
  closeMenu();
  const pop = document.createElement("div");
  pop.className = "fx-pop";
  pop.setAttribute("role", "menu");
  for (const item of menu.items) pop.append(itemRow(item));
  document.body.append(pop);
  const rect = button.getBoundingClientRect();
  pop.style.left = `${Math.round(Math.min(rect.left, innerWidth - pop.offsetWidth - 6))}px`;
  pop.style.top = `${Math.round(rect.bottom + 2)}px`;
  activePop = pop;
  activeButton = button;
  activeMenu = menu;
  button.setAttribute("aria-expanded", "true");
}

async function runMenu(id) {
  try {
    await fetch("/api/desktop/menu", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id }),
    });
  } catch {
    /* the local server is gone: nothing useful to do */
  }
}

async function refreshMenuState() {
  try {
    const state = await (await fetch("/api/desktop/menu-state", { cache: "no-store" })).json();
    if (!state || typeof state.lsp !== "boolean") return;
    const changed = state.lsp !== menuState.lsp;
    menuState = state;
    // The menu is already open: redraw it so the checkmark is not a click
    // behind (the pop was shown from the previous state).
    if (changed && activePop && activeMenu && activeButton) {
      openMenu(activeButton, activeMenu);
    }
  } catch {
    /* keep the last known state */
  }
}

for (const menu of (await menus())) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "fx-menu-btn";
  button.setAttribute("role", "menuitem");
  button.setAttribute("aria-haspopup", "true");
  button.setAttribute("aria-expanded", "false");
  button.textContent = menu.label;
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    if (activePop && activeButton === button) {
      closeMenu();
      return;
    }
    // Open with the state already known (instant), then catch up in the
    // background: the menu must not wait for a round trip to appear.
    openMenu(button, menu);
    void refreshMenuState();
  });
  button.addEventListener("mouseenter", () => {
    if (!activePop || activeButton === button) return;
    openMenu(button, menu);
    void refreshMenuState();
  });
  menuBar.append(button);
}

document.addEventListener("click", (event) => {
  if (!event.target.closest(".fx-pop") && !event.target.closest(".fx-menu-btn")) closeMenu();
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && activePop) closeMenu();
});

// -------------------------------------------------------------------- tabs

function renderTabs() {
  bar.replaceChildren();
  for (const tab of TABS) {
    if (!openTabs.has(tab.id)) continue;
    const node = document.createElement("div");
    node.className = "fx-tab";
    node.dataset.tab = tab.id;
    node.setAttribute("role", "tab");
    node.setAttribute("aria-selected", String(tab.id === at));
    node.tabIndex = tab.id === at ? 0 : -1;
    const label = document.createElement("span");
    label.className = "fx-tab-label";
    label.textContent = tab.label;
    node.append(label);
    if (tab.closable) {
      const close = document.createElement("button");
      close.type = "button";
      close.className = "fx-tab-close";
      close.setAttribute("aria-label", `关闭 ${tab.label}`);
      close.title = `关闭 ${tab.label}`;
      close.textContent = "✕";
      close.addEventListener("click", (event) => {
        event.stopPropagation();
        closeTab(tab.id);
      });
      node.append(close);
    }
    node.addEventListener("click", () => show(tab.id));
    node.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        show(tab.id);
      }
    });
    bar.append(node);
  }
}

function show(id) {
  const tab = TABS.find((entry) => entry.id === id);
  if (!tab) {
    // A page whose module has not registered yet.
    pending = id;
    return;
  }

  // Asking for a closed page opens it again (the menus use this).
  openTabs.add(id);
  at = id;

  for (const entry of TABS) {
    if (entry.panel !== editor.panel) entry.panel.hidden = true;
  }
  if (tab.panel !== editor.panel) tab.panel.hidden = false;

  renderTabs();
  hooks.get(id)?.();
}

function closeTab(id) {
  const tab = TABS.find((entry) => entry.id === id);
  if (!tab?.closable || !openTabs.has(id)) return;
  if (tab.panel !== editor.panel) tab.panel.hidden = true;
  openTabs.delete(id);
  if (at === id) show("editor");
  else renderTabs();
}

bar.addEventListener("keydown", (event) => {
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
  event.preventDefault();
  const ids = TABS.filter((tab) => openTabs.has(tab.id)).map((tab) => tab.id);
  const step = event.key === "ArrowRight" ? 1 : ids.length - 1;
  const next = ids[(ids.indexOf(at) + step + ids.length) % ids.length];
  show(next);
  bar.querySelector(`[data-tab="${next}"]`)?.focus();
});

// -------------------------------------------------------- window buttons

const ICON_MIN =
  '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M0 5.5h10" stroke="currentColor" stroke-width="1"/></svg>';
const ICON_MAX =
  '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><rect x="0.5" y="0.5" width="9" height="9" fill="none" stroke="currentColor"/></svg>';
const ICON_RESTORE =
  '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><rect x="0.5" y="2.5" width="7" height="7" fill="none" stroke="currentColor"/><path d="M2.5 2.5V0.5h7v7h-2" fill="none" stroke="currentColor"/></svg>';
const ICON_CLOSE =
  '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M0.5 0.5l9 9M9.5 0.5l-9 9" stroke="currentColor"/></svg>';

async function windowAction(action) {
  try {
    const response = await fetch(`/api/desktop/window/${action}`, { method: "POST" });
    return await response.json();
  } catch {
    return null;
  }
}

let maxButton = null;

function setMaximized(on) {
  if (!maxButton) return;
  maxButton.innerHTML = on ? ICON_RESTORE : ICON_MAX;
  maxButton.title = on ? "向下还原" : "最大化";
  maxButton.setAttribute("aria-label", on ? "向下还原" : "最大化");
}

function addWindowButton(action, label, icon) {
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.win = action;
  button.title = label;
  button.setAttribute("aria-label", label);
  button.innerHTML = icon;
  button.addEventListener("click", async (event) => {
    event.stopPropagation();
    if (action === "toggle-maximize") {
      const state = await windowAction("toggle-maximize");
      if (state) setMaximized(Boolean(state.maximized));
    } else {
      await windowAction(action);
    }
  });
  winBox.append(button);
  return button;
}

addWindowButton("minimize", "最小化", ICON_MIN);
maxButton = addWindowButton("toggle-maximize", "最大化", ICON_MAX);
addWindowButton("close", "关闭", ICON_CLOSE);

async function refreshWindowState() {
  try {
    const state = await (await fetch("/api/desktop/window/state", { cache: "no-store" })).json();
    setMaximized(Boolean(state?.maximized));
  } catch {
    /* not ready yet */
  }
}

let resizeTimer = 0;
addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(refreshWindowState, 150);
});

// The whole bar drags the window, except its controls.
chrome.addEventListener("mousedown", (event) => {
  if (event.button !== 0) return;
  if (event.target.closest("button, .fx-tab, .fx-menus, .fx-win")) return;
  void fetch("/api/desktop/window/drag", { method: "POST" }).catch(() => {});
});

chrome.addEventListener("dblclick", (event) => {
  if (event.target.closest("button, .fx-tab, .fx-menus, .fx-win")) return;
  void windowAction("toggle-maximize").then((state) => {
    if (state) setMaximized(Boolean(state.maximized));
  });
});

renderTabs();
show("editor");
void refreshWindowState();
