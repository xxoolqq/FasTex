// The MathLive formula tab: a WYSIWYG math field whose LaTeX is inserted at
// the editor's cursor.
//
// `desktop/app-tabs.js` owns the tab bar; this file only builds and wires the
// panel. `scripts/brand-web.mjs` copies it to `web/mathlive-tab.js`.

import { MathfieldElement } from "/vendor/mathlive/mathlive.min.mjs";

// The bundle looks for `./fonts/` and `./sounds` next to the document by
// default, which collides with the app's own `fonts/`. Set both before the
// first math-field exists so nothing is fetched from the wrong place.
MathfieldElement.fontsDirectory = "/vendor/mathlive/fonts";
MathfieldElement.soundsDirectory = "/vendor/mathlive/sounds";

const out = document.getElementById("fx-latex");
const toast = document.getElementById("fx-toast");

const field = document.createElement("math-field");
field.id = "fx-mf";
field.className = "fx-field";
field.setAttribute("virtual-keyboard-mode", "auto");
field.setAttribute("smart-fence", "");
field.setAttribute("letter-shape-style", "tex");
document.getElementById("fx-mf-host").append(field);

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

function insertAtCursor() {
  const text = field.value.trim();
  if (!text) return say("先输入一个公式", true);
  const insert = window.phitexDesktop?.insert;
  if (typeof insert !== "function") return say("编辑器还没准备好", true);
  insert(text, 0);
  // Show the result: the PDF and the source sit behind this panel, and the
  // tab bar is one click away if another formula is needed.
  window.fastexTabs?.show("editor");
  say("已插入到光标处");
}

field.addEventListener("input", () => {
  out.textContent = field.value;
});

// Ctrl/Cmd+Enter inserts, matching the app's habit of Enter to submit.
field.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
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
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    say("已选中，按 Ctrl+C 复制");
  }
});

window.fastexTabs?.onShow("mathlive", () => {
  requestAnimationFrame(() => field.focus());
});
