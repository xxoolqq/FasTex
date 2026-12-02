// The MathLive formula page: a WYSIWYG math field whose LaTeX is inserted at
// the editor's cursor. Self-contained: it builds its own markup, stylesheet
// and tab, and talks to the editor only through desktop/shared/bridge.js.

import { MathfieldElement } from "/vendor/mathlive/mathlive.min.mjs";
import { insertAtCursor, showPage } from "../../shared/bridge.js";
import { toast } from "../../shared/toast.js";

// The bundle looks for `./fonts/` and `./sounds` next to the document by
// default, which collides with the app's own `fonts/`. Set both before the
// first math-field exists so nothing is fetched from the wrong place.
MathfieldElement.fontsDirectory = "/vendor/mathlive/fonts";
MathfieldElement.soundsDirectory = "/vendor/mathlive/sounds";

const panel = document.createElement("div");
panel.id = "fx-mathlive";
panel.className = "fx-panel";
panel.setAttribute("role", "tabpanel");
panel.setAttribute("aria-label", "MathLive 公式编辑器");
panel.hidden = true;
panel.innerHTML = `
  <div class="fx-wrap">
    <h1 class="fx-title">MathLive 公式编辑器</h1>
    <p class="fx-sub">WYSIWYG 数学输入，输出 LaTeX、MathML、MathJSON。<br>由 <a href="https://mathlive.io/" target="_blank" rel="noreferrer">MathLive</a>（MIT）离线提供，断网也能用。</p>
    <div class="fx-card">
      <div data-role="host"></div>
    </div>
    <div class="fx-row">
      <button type="button" class="fx-btn go" data-role="insert"><span>插入到光标处</span></button>
      <button type="button" class="fx-btn" data-role="copy">复制 LaTeX</button>
      <span class="fx-note">Ctrl+Enter 也可以插入</span>
    </div>
    <div class="fx-card">
      <p class="fx-note" style="margin:0 0 8px">LaTeX</p>
      <pre class="fx-out" data-role="latex"></pre>
    </div>
  </div>`;
document.body.append(panel);

const part = (role) => panel.querySelector(`[data-role="${role}"]`);
const out = part("latex");

const field = document.createElement("math-field");
field.className = "fx-field";
field.setAttribute("virtual-keyboard-mode", "auto");
field.setAttribute("smart-fence", "");
field.setAttribute("letter-shape-style", "tex");
part("host").append(field);

function insert() {
  const text = field.value.trim();
  if (!text) return toast("先输入一个公式", true);
  if (!insertAtCursor(text, 0)) return;
  // Show the result: the PDF and the source sit behind this panel, and the
  // tab bar is one click away if another formula is needed.
  showPage("editor");
  toast("已插入到光标处");
}

field.addEventListener("input", () => {
  out.textContent = field.value;
});

// Ctrl/Cmd+Enter inserts, matching the app's habit of Enter to submit.
field.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    insert();
  }
});

part("insert").addEventListener("click", insert);

part("copy").addEventListener("click", async () => {
  const text = field.value;
  if (!text) return toast("还没有公式", true);
  try {
    await navigator.clipboard.writeText(text);
    toast("已复制 LaTeX");
  } catch {
    // Writing the clipboard needs a secure context; selecting the text is a
    // usable fallback when the platform refuses.
    const range = document.createRange();
    range.selectNodeContents(out);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    toast("已选中，按 Ctrl+C 复制");
  }
});

window.fastexTabs?.add({
  id: "mathlive",
  label: "MathLive 公式",
  panel,
  onShow() {
    requestAnimationFrame(() => field.focus());
  },
});
