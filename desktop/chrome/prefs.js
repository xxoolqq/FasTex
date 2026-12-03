// The preferences sheet (帮助 → 偏好设置…): a modal with a category column on
// the left and the settings of the selected category on the right. Values are
// read and written through /api/desktop/prefs, so they live in the app's
// config beside the project root, not in the page's storage.
//
// The sheet also publishes `window.fastexPrefs.defaultEngine`, which the page's
// new-project bridge reads: a new document starts with the chosen engine.

const state = {
  built: false,
  loaded: null,
  current: "general",
};

const el = (tag, attrs = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === false || value === null || value === undefined) continue;
    if (key === "text") node.textContent = value;
    else if (key === "class") node.className = value;
    else if (key.startsWith("data-") || key.startsWith("aria-")) node.setAttribute(key, value);
    else node[key] = value;
  }
  for (const child of children.flat()) {
    if (child !== null && child !== undefined) node.append(child);
  }
  return node;
};

async function api(path, options) {
  const response = await fetch(path, options);
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.error) throw new Error(body.error || `HTTP ${response.status}`);
  return body;
}

const PENDING = "重启 FasTex 后生效；现有项目保留在原位置。";

const loadPrefs = () =>
  api("/api/desktop/prefs").catch(() => ({ root: "", defaultEngine: "auto", engines: [] }));

// ------------------------------------------------------------------ the sheet

function build() {
  const back = el("div", { class: "fx-modal-back", hidden: true });

  const engine = el("select", { class: "fx-prefs-select", id: "fx-pref-engine" });
  engine.addEventListener("change", async () => {
    const wanted = engine.value;
    try {
      const saved = await api("/api/desktop/prefs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ defaultEngine: wanted }),
      });
      state.loaded.defaultEngine = saved.defaultEngine;
      engine.value = saved.defaultEngine;
      publish();
      say("已保存默认引擎");
    } catch (error) {
      engine.value = state.loaded.defaultEngine;
      say(`无法保存：${error.message}`, true);
    }
  });

  const rootText = el("code", { class: "fx-prefs-path", text: "" });
  const relocateHint = el("p", { class: "fx-prefs-hint", text: "" });
  const relocate = el("button", { type: "button", class: "fx-btn", text: "更改…" });
  relocate.addEventListener("click", async () => {
    relocate.disabled = true;
    // The system dialog is modal to the window; say so, so a slow first paint
    // of it does not read as "the button does nothing".
    relocateHint.textContent = "已打开系统的文件夹选择框…";
    try {
      const response = await fetch("/api/desktop/prefs/relocate", { method: "POST" });
      const result = await response.json().catch(() => ({}));
      if (result.canceled) {
        relocateHint.textContent = "";
        return;
      }
      if (!response.ok || result.error) {
        relocateHint.textContent = `无法更改项目位置：${result.error || `HTTP ${response.status}`}`;
        return;
      }
      // The server only records the preference: the projects already on disk
      // stay where they are, and this launch keeps the root it opened with.
      state.loaded.nextRoot = result.root;
      rootText.textContent = result.root;
      relocateHint.textContent = PENDING;
      say(`保存位置已改为 ${result.root}，重启后生效`);
    } catch (error) {
      relocateHint.textContent = `无法更改项目位置：${error.message}`;
    } finally {
      relocate.disabled = false;
    }
  });

  const general = el(
    "div",
    { class: "fx-prefs-pane", role: "tabpanel", "aria-label": "通用" },
    el("h3", { class: "fx-prefs-heading", text: "LaTeX 引擎" }),
    el(
      "label",
      { class: "fx-prefs-field" },
      el("span", { text: "新建文档的默认引擎" }),
      engine,
    ),
    el("p", {
      class: "fx-prefs-hint",
      text: "只影响之后新建的文档；当前文档的引擎在编辑器工具栏里切换。",
    }),
    el("h3", { class: "fx-prefs-heading", text: "项目" }),
    el(
      "div",
      { class: "fx-prefs-row" },
      el("span", { class: "fx-prefs-label", text: "保存位置" }),
      rootText,
      relocate,
    ),
    relocateHint,
    el("p", {
      class: "fx-prefs-hint",
      text: "已有内容的文件夹会用其中的 projects 子目录；更改只写入偏好，不移动现有项目，下次启动生效。",
    }),
  );

  const nav = el(
    "nav",
    { class: "fx-prefs-nav", role: "tablist", "aria-label": "设置分类" },
    el("button", {
      type: "button",
      class: "fx-prefs-tab",
      role: "tab",
      "aria-selected": "true",
      text: "通用",
      onclick: () => select("general"),
    }),
  );

  const close = el("button", {
    type: "button",
    class: "fx-prefs-close",
    "aria-label": "关闭",
    text: "×",
  });

  const sheet = el(
    "div",
    {
      class: "fx-modal fx-prefs",
      role: "dialog",
      "aria-modal": "true",
      "aria-label": "偏好设置",
    },
    el(
      "header",
      { class: "fx-prefs-head" },
      el("h2", { class: "fx-prefs-title", text: "偏好设置" }),
      close,
    ),
    el("div", { class: "fx-prefs-body" }, nav, general),
    el(
      "footer",
      { class: "fx-prefs-foot" },
      el("button", { type: "button", class: "fx-btn", text: "关闭", onclick: closeSheet }),
    ),
  );

  back.append(sheet);
  document.body.append(back);

  state.built = true;
  state.back = back;
  state.sheet = sheet;
  state.engine = engine;
  state.root = rootText;
  state.pending = relocateHint;
  state.closeButton = close;

  close.addEventListener("click", closeSheet);
  back.addEventListener("mousedown", (event) => {
    if (event.target === back) closeSheet();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !back.hidden) {
      event.stopPropagation();
      closeSheet();
    }
  });
}

/** The category tabs; only "通用" exists today, the column is ready for more. */
function select(id) {
  state.current = id;
  for (const tab of state.sheet.querySelectorAll(".fx-prefs-tab")) {
    tab.setAttribute("aria-selected", String(tab.textContent === "通用" && id === "general"));
  }
}

function say(text, bad = false) {
  window.phitexDesktop?.toast?.(text, Boolean(bad));
}

function fill(data) {
  state.engine.replaceChildren(
    ...data.engines.map((entry) =>
      el("option", { value: entry.id, text: entry.label, selected: entry.id === data.defaultEngine }),
    ),
  );
  state.engine.value = data.defaultEngine;
  // A saved location that this launch has not opened yet is shown instead of
  // the running root, with the note that it applies after a restart.
  state.root.textContent = data.nextRoot || data.root;
  state.pending.textContent = data.nextRoot ? PENDING : "";
}

function closeSheet() {
  if (!state.built) return;
  state.back.hidden = true;
}

async function open() {
  if (!state.built) build();
  state.back.hidden = false;
  await refresh();
  state.engine.focus();
}

async function refresh() {
  const data = await loadPrefs();
  // Keep a working shape even when the API failed: the sheet then shows the
  // current defaults and saving reports the error.
  state.loaded = {
    ...data,
    engines: data.engines?.length ? data.engines : [{ id: "auto", label: "Auto (XeLaTeX)" }],
  };
  state.loaded.defaultEngine = data.defaultEngine ?? "auto";
  // The sheet is built on first open; until then only the published value
  // matters (a new document can be created before the sheet is ever shown).
  if (state.built) fill(state.loaded);
  publish();
}

/** The page's new-project bridge reads this (desktop/patches/main-bridge.txt). */
function publish() {
  window.fastexPrefs.defaultEngine = state.loaded?.defaultEngine ?? "auto";
}

window.fastexPrefs = { open, defaultEngine: "auto" };

// Loaded once at startup so a new document created before the sheet is ever
// opened already uses the saved engine.
void refresh();
