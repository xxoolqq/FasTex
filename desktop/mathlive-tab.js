// The tabs above the app: the PhiTeX editor stays mounted, the MathLive
// formula editor is an overlay panel that the native "MathLive" menu opens.
//
// Injected into web/index.html by scripts/brand-web.mjs, which also copies
// this file to web/mathlive-tab.js.

import { MathfieldElement } from "/vendor/mathlive/mathlive.min.mjs";

// The bundle looks for `./fonts/` and `./sounds` next to the document by
// default, which collides with the app's own `fonts/`. Set both before the
// first math-field exists so nothing is fetched from the wrong place.
MathfieldElement.fontsDirectory = "/vendor/mathlive/fonts";
MathfieldElement.soundsDirectory = "/vendor/mathlive/sounds";

const TABS = ["editor", "mathlive"];
const KEY = "fastex.tab";

const bar = document.getElementById("fxtabs");
const panel = document.getElementById("fx-mathlive");
const out = document.getElementById("fx-latex");
const toast = document.getElementById("fx-toast");

const field = document.createElement("math-field");
field.id = "fx-mf";
field.className = "fx-field";
field.setAttribute("virtual-keyboard-mode", "auto");
field.setAttribute("smart-fence", "");
field.setAttribute("letter-shape-style", "tex");
document.getElementById("fx-mf-host").append(field);

let at = "editor";
let noteTimer = 0;

function say(text, error = false) {
  toast.textContent = text;
  toast.classList.toggle("bad", error);
  toast.hidden = false;
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => {
    toast.hidden = true;
  }, 2400);
}

function show(name) {
  at = TABS.includes(name) ? name : "editor";
  panel.hidden = at !== "mathlive";
  for (const tab of bar.querySelectorAll("[data-tab]")) {
    const on = tab.dataset.tab === at;
    tab.setAttribute("aria-selected", String(on));
    tab.tabIndex = on ? 0 : -1;
  }
  if (at === "mathlive") requestAnimationFrame(() => field.focus());
  try {
    localStorage.setItem(KEY, at);
  } catch {}
}

function insertAtCursor() {
  const text = field.value.trim();
  if (!text) return say("先输入一个公式", true);
  const insert = window.phitexDesktop?.insert;
  if (typeof insert !== "function") return say("编辑器还没准备好", true);
  insert(text, 0);
  // Show the result: the PDF and the source sit behind this panel, and the
  // tab bar is one click away if another formula is needed.
  show("editor");
  say("已插入到光标处");
}

bar.addEventListener("click", (e) => {
  const tab = e.target.closest("[data-tab]");
  if (tab) show(tab.dataset.tab);
});

bar.addEventListener("keydown", (e) => {
  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
  e.preventDefault();
  const next = at === "editor" ? "mathlive" : "editor";
  show(next);
  bar.querySelector(`[data-tab="${next}"]`)?.focus();
});

field.addEventListener("input", () => {
  out.textContent = field.value;
});

// Ctrl/Cmd+Enter inserts, matching the app's habit of Enter to submit.
field.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    insertAtCursor();
  }
});

document.getElementById("fx-insert").addEventListener("click", insertAtCursor);

document.getElementById("fx-copy").addEventListener("click", async () => {
  const text = field.value;
  if (!text) return say("还没有公式", true);
  try {
    await navigator.clipboard.writeText(text);
    say("已复制 LaTeX");
  } catch {
    // Writing the clipboard needs a secure context; selecting the text is a
    // usable fallback when the platform refuses.
    const range = document.createRange();
    range.selectNodeContents(out);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    say("已选中，按 Ctrl+C 复制");
  }
});

// The native menu is the intended way in, so every launch starts on the
// editor; the formula tab keeps whatever was typed during the session.
show("editor");

window.fastexTabs = {
  show,
  get current() {
    return at;
  },
};
