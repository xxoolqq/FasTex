// The LaTeX table designer tab: the menubar, the icon toolbar, the cell grid
// with its first-steps block, the generated code and the output options of
// TablesGenerator's "latex_tables" page, backed by the local generator in
// `latex_tables/table-model.js`.
//
// `desktop/app-tabs.js` owns the tab bar; this module owns `#fx-tables`.

import {
  addCol,
  addRow,
  borderStyle,
  createModel,
  emptyCell,
  inlineRuns,
  merge,
  moveCol,
  moveRow,
  ownerOf,
  packagesFor,
  removeCol,
  removeRow,
  sortRows,
  splitAt,
  toLatex,
} from "./table-model.js";
import { openWorkbook } from "./xlsx-import.js";
import { NUMBER_FORMATS, formatNumberText, parseNumberText } from "./number-format.js";
import { escapeHtml, highlight } from "./highlight.js";
import { parseCsv, parseDelimited, parseLatexTable, readCell } from "./parse.js";
import { createGuide } from "./guide.js";

const root = document.getElementById("fx-tables");

const model = createModel(3, 3);

const opts = {
  style: "standard",
  caption: "",
  captionPos: "none",
  captionLabel: "tab:my-table",
  center: true,
  landscape: false,
  spanBoth: false,
  fontSize: "normal",
  rowSpacing: "normal",
  colSpacing: "normal",
  width: "natural",
  splitPages: false,
  repeatHeader: false,
  continued: false,
  complete: false,
  escape: true,
  layout: "aligned",
};

let sel = { r0: 0, c0: 0, r1: 0, c1: 0 };
let anchor = { r: 0, c: 0 };
let editMode = false;
let dragging = false;
let borderMode = false;
// The line the border-editing mode draws: "single" or "double".
let borderLine = "single";
let noteTimer = 0;

// Menu icons the site draws as small SVG images rather than FontAwesome glyphs.
const CSS_ICONS = new Set([
  "menu-number-format",
  "menu-all-borders",
  "menu-vertical-borders",
  "menu-horizontal-borders",
  "menu-no-borders",
]);

const AUTOSAVE_KEY = "fastex.tables.autosave";let autoSaveOn = true;
try {
  autoSaveOn = localStorage.getItem(AUTOSAVE_KEY) !== "0";
} catch {
  /* storage blocked: autosave stays on */
}

// ------------------------------------------------------------------ helpers

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === "text") node.textContent = value;
    else if (key === "class") node.className = value;
    else if (key === "html") node.innerHTML = value;
    else node.setAttribute(key, value === true ? "" : value);
  }
  for (const child of children.flat()) {
    if (child !== null && child !== undefined && child !== false) node.append(child);
  }
  return node;
}

function icon(name, cls = "tg-icon") {
  return el("i", { class: `fa fa-${name} ${cls}`.trim(), "aria-hidden": "true" });
}

function sprite(name) {
  return el("span", { class: `tg-sprite tg-sprite-${name}`, "aria-hidden": "true" });
}

function area() {
  return {
    top: Math.min(sel.r0, sel.r1),
    bottom: Math.max(sel.r0, sel.r1),
    left: Math.min(sel.c0, sel.c1),
    right: Math.max(sel.c0, sel.c1),
  };
}

function single() {
  const a = area();
  return a.top === a.bottom && a.left === a.right;
}

function selectedCell() {
  const a = area();
  const owner = ownerOf(model, a.top, a.left);
  return owner ? model.cells[owner.r][owner.c] : null;
}

function columnLabel(index) {
  let n = index + 1;
  let label = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    label = String.fromCharCode(65 + rem) + label;
    n = Math.floor((n - 1) / 26);
  }
  return label;
}

function hasText() {
  return model.cells.some((row) => row.some((cell) => cell.text.trim() !== ""));
}

// ------------------------------------------------------------------ history

function snapshot() {
  return JSON.stringify({
    rows: model.rows,
    cols: model.cols,
    cells: model.cells,
    aligns: model.aligns,
  });
}

let history = [snapshot()];
let hIndex = 0;

function record() {
  const now = snapshot();
  if (now === history[hIndex]) return;
  history = history.slice(0, hIndex + 1);
  history.push(now);
  if (history.length > 80) history = history.slice(-80);
  hIndex = history.length - 1;
  syncToolbar();
  autoSave();
}

function restore(index) {
  const state = JSON.parse(history[index]);
  model.rows = state.rows;
  model.cols = state.cols;
  model.cells = state.cells;
  model.aligns = state.aligns;
  hIndex = index;
  clampSelection();
  render();
}

function undo() {
  if (hIndex > 0) restore(hIndex - 1);
}

function redo() {
  if (hIndex < history.length - 1) restore(hIndex + 1);
}

// --------------------------------------------------------------------- toast

const toast = el("div", { class: "tg-toast", role: "status", hidden: true });

function say(message, bad = false) {
  toast.textContent = message;
  toast.classList.toggle("bad", bad);
  toast.hidden = false;
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => {
    toast.hidden = true;
  }, 2200);
}

// -------------------------------------------------------------------- chrome

const menubar = el("div", { class: "tg-menubar", role: "menubar" });
const toolbar = el("div", { class: "tg-toolbar" });
const steps = el(
  "div",
  { class: "tg-steps" },
  el("p", { text: "Click a cell and type." }),
  el("p", { text: "Paste cells from a spreadsheet, or a LaTeX table's code: Ctrl+V." }),
  el(
    "p",
    {},
    el("a", { href: "#", "data-act": "import-csv", text: "Import a CSV or Excel file" }),
    el("span", { text: " (or drop it here), or " }),
    el("a", { href: "#", "data-act": "example", text: "load the example" }),
    el("span", { text: "." }),
  ),
);

const table = el("table", { class: "tg-table" });
const addColBtn = el("button", {
  type: "button",
  class: "tg-add tg-add-col",
  title: "Add a column",
  text: "+",
});
const addRowBtn = el("button", {
  type: "button",
  class: "tg-add tg-add-row",
  title: "Add a row",
  text: "+",
});
// The red line the site draws under the cursor while borders are edited.
const edgeHint = el("div", { class: "tg-edge-hint", hidden: true });
const gridArea = el("div", { class: "tg-grid-area" }, table, addColBtn, addRowBtn, edgeHint);

const note = el(
  "div",
  { class: "tg-note" },
  el("strong", { text: "Result" }),
  el("span", { class: "tg-muted", text: " (updated automatically as you edit the table)" }),
);

// The two buttons under the code, like the page this panel copies: the table
// opens in Overleaf, or goes to the clipboard as LaTeX.
const overleafBtn = el(
  "button",
  { type: "button", class: "tg-btn tg-btn-link", "data-act": "overleaf" },
  icon("external-link"),
  el("span", { text: "Open in Overleaf" }),
);
const copyButton = el(
  "button",
  { type: "button", class: "tg-btn tg-btn-success", "data-act": "copy" },
  icon("paste"),
  el("span", { text: "Copy to clipboard" }),
);

const result = el(
  "div",
  { class: "tg-result" },
  note,
  el("div", { class: "tg-actions" }, overleafBtn, copyButton),
);

const codeLines = el("span", { class: "tg-code-lines" });
const codeSrc = el("code", { class: "tg-code-src" });
const codeBox = el(
  "pre",
  { class: "tg-code", title: "Double click to select all" },
  codeLines,
  codeSrc,
);

// The "Output options" panel is built by buildOptions(): its header shows the
// collapsed summary, and its body is the groups of choices.
const optionsPanel = el("div", { class: "tg-output" });

// -------------------------------------------------------------------- menus

let menuPop = null;
let paletteFor = null;
const menuStack = [];

function closeMenus() {
  while (menuStack.length) menuStack.pop().node.remove();
  // The colour palettes are popovers too, but they are not part of the menu
  // stack: remove every popover so nothing can be left on screen.
  for (const pop of document.querySelectorAll(".tg-menu-pop")) pop.remove();
  paletteFor = null;
  menuPop = null;
  for (const menu of menubar.querySelectorAll(".tg-menu.open")) {
    menu.classList.remove("open");
    menu.querySelector(".tg-menu-toggle")?.setAttribute("aria-expanded", "false");
  }
}

function closeSubsOf(parent) {
  while (menuStack.length && menuStack[menuStack.length - 1].parent === parent) {
    menuStack.pop().node.remove();
  }
}

document.addEventListener("click", (event) => {
  if (
    !event.target.closest(".tg-menu") &&
    !event.target.closest(".tg-menu-pop") &&
    !event.target.closest(".tg-palette")
  ) {
    closeMenus();
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (menuStack.length || document.querySelector(".tg-palette")) closeMenus();
});

function menuIcon(item) {
  if (item.icon && CSS_ICONS.has(item.icon)) {
    return el("span", {
      class: `tg-mi-icon tg-mi-${item.icon}`,
      "aria-hidden": "true",
    });
  }
  return item.icon ? icon(item.icon, "tg-mi-icon") : el("span", { class: "tg-mi-icon" });
}

function popoverFor(items) {
  const pop = el("div", { class: "tg-menu-pop", role: "menu" });
  for (const item of items) {
    if (item === "-") {
      pop.append(el("div", { class: "tg-menu-sep" }));
      continue;
    }
    const entry = el(
      "button",
      {
        type: "button",
        class:
          "tg-menu-item" +
          (item.disabled ? " disabled" : "") +
          (item.marked ? " marked" : "") +
          (item.items || item.menu ? " has-sub" : ""),
        role: "menuitem",
        disabled: Boolean(item.disabled),
        "aria-haspopup": item.items || item.menu ? "true" : null,
      },
      menuIcon(item),
      el("span", { class: "tg-mi-label", text: item.label }),
      item.key ? el("span", { class: "tg-mi-key", text: item.key }) : null,
      item.items || item.menu ? el("b", { class: "tg-sub-arrow" }) : null,
    );
    if (item.keepFocus) entry.dataset.keepFocus = "true";
    if (item.menu) {
      const open = () => openNodeMenu(pop, entry, item.menu);
      entry.addEventListener("mouseenter", open);
      entry.addEventListener("click", (event) => {
        event.stopPropagation();
        open();
      });
    } else if (item.items) {
      const open = () => openSubMenu(pop, entry, item.items);
      entry.addEventListener("mouseenter", open);
      entry.addEventListener("click", (event) => {
        event.stopPropagation();
        open();
      });
    } else {
      entry.addEventListener("mouseenter", () => closeSubsOf(pop));
      entry.addEventListener("click", () => {
        closeMenus();
        item.run?.();
      });
    }
    pop.append(entry);
  }
  return pop;
}

function place(pop, left, top) {
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
  const box = pop.getBoundingClientRect();
  if (box.bottom > innerHeight - 4) {
    pop.style.top = `${Math.max(4, Math.round(top - box.height - 4))}px`;
  }
  if (box.right > innerWidth - 4) {
    pop.style.left = `${Math.max(4, Math.round(left - box.width + 20))}px`;
  }
}

function openMenu(button, items, at) {
  closeMenus();
  const rect = at ?? button.getBoundingClientRect();
  const pop = popoverFor(items);
  document.body.append(pop);
  place(pop, rect.left, rect.bottom + 2);
  menuStack.push({ node: pop, parent: null });
  menuPop = pop;
  button?.closest(".tg-menu")?.classList.add("open");
  button?.setAttribute("aria-expanded", "true");
}

function openSubMenu(parent, entry, itemsOf) {
  closeSubsOf(parent);
  const items = itemsOf();
  if (!items.length) return;
  const pop = popoverFor(items);
  document.body.append(pop);
  const rect = entry.getBoundingClientRect();
  pop.style.left = `${Math.round(rect.right - 1)}px`;
  pop.style.top = `${Math.round(rect.top - 5)}px`;
  const box = pop.getBoundingClientRect();
  if (box.right > innerWidth - 4) pop.style.left = `${Math.round(rect.left - box.width + 6)}px`;
  if (box.bottom > innerHeight - 4) pop.style.top = `${Math.max(4, innerHeight - box.height - 4)}px`;
  menuStack.push({ node: pop, parent });
  menuPop = pop;
}

function openNodeMenu(parent, entry, build) {
  closeSubsOf(parent);
  const pop = build();
  document.body.append(pop);
  const rect = entry.getBoundingClientRect();
  pop.style.left = `${Math.round(rect.right - 1)}px`;
  pop.style.top = `${Math.round(rect.top - 5)}px`;
  const box = pop.getBoundingClientRect();
  if (box.right > innerWidth - 4) pop.style.left = `${Math.round(rect.left - box.width + 6)}px`;
  if (box.bottom > innerHeight - 4) pop.style.top = `${Math.max(4, innerHeight - box.height - 4)}px`;
  menuStack.push({ node: pop, parent });
  menuPop = pop;
}

function applyNumberFormat(format) {
  const a = area();
  const seen = new Set();
  let changed = 0;
  for (let r = a.top; r <= a.bottom; r++) {
    for (let c = a.left; c <= a.right; c++) {
      const owner = ownerOf(model, r, c);
      if (!owner) continue;
      const key = `${owner.r}:${owner.c}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const cell = model.cells[owner.r][owner.c];
      const next = formatNumberText(cell.text, format);
      if (next !== cell.text) {
        cell.text = next;
        cell.marks = null;
        changed += 1;
      }
    }
  }
  if (changed) {
    render();
    record();
  }
}

function numberFormatMenu() {
  const pop = el("div", { class: "tg-menu-pop tg-num-menu", role: "menu" });
  for (const format of NUMBER_FORMATS) {
    const row = el("div", {
      class: "tg-num-item",
      role: "menuitem",
      tabindex: "-1",
      title: format.description,
    });
    const sample = el("span", { class: "tg-num-sample" });
    const minus = el("button", {
      type: "button",
      class: "tg-num-btn",
      title: "Decrease decimal places",
      text: "-",
    });
    const digits = el("em", { text: String(format.digits) });
    const plus = el("button", {
      type: "button",
      class: "tg-num-btn",
      title: "Increase decimal places",
      text: "+",
    });
    const refresh = () => {
      sample.textContent = String(formatNumberText("10000.123456789", format));
      digits.textContent = String(format.digits);
    };
    refresh();
    minus.addEventListener("click", (event) => {
      event.stopPropagation();
      format.digits = Math.max(format.min, Math.min(format.digits - 1, format.max));
      refresh();
    });
    plus.addEventListener("click", (event) => {
      event.stopPropagation();
      format.digits = Math.max(format.min, Math.min(format.digits + 1, format.max));
      refresh();
    });
    row.addEventListener("click", () => {
      closeMenus();
      applyNumberFormat(format);
    });
    row.append(sample, minus, digits, plus);
    pop.append(row);
  }
  return pop;
}

// --------------------------------------------------------------- set size

const SIZE_GRID = 15;
const MAX_ROWS = 500;
const MAX_COLS = 20;

/** True when the cell already holds something: the chooser greys it out. */
function cellFilled(r, c) {
  const cell = model.cells[r]?.[c];
  if (!cell || cell.cover) return false;
  return cell.text.trim() !== "" || Boolean(cell.bg || cell.color);
}

function sizeChooserMenu() {
  const pop = el("div", { class: "tg-menu-pop tg-size-pop", role: "menu" });
  const grid = el("table", { class: "tg-size-grid" });
  const body = el("tbody");
  const rowInput = el("input", { type: "text", value: String(model.rows) });
  const colInput = el("input", { type: "text", value: String(model.cols) });
  const form = el("form", { class: "tg-size-form" }, rowInput, el("span", { text: " x " }), colInput);
  const chooser = el("div", { class: "tg-size-chooser" }, grid, form);
  pop.append(chooser);

  let hover = [-1, -1];
  const cells = [];

  const paint = () => {
    for (let r = 0; r < SIZE_GRID; r++) {
      for (let c = 0; c < SIZE_GRID; c++) {
        const td = cells[r][c];
        td.classList.toggle("hover", r <= hover[0] && c <= hover[1]);
        td.classList.toggle("selected", r < model.rows && c < model.cols);
        td.classList.toggle("filled", cellFilled(r, c));
      }
    }
  };

  for (let r = 0; r < SIZE_GRID; r++) {
    const tr = el("tr");
    cells.push([]);
    for (let c = 0; c < SIZE_GRID; c++) {
      const td = el("td");
      td.addEventListener("mousemove", () => {
        hover = [r, c];
        rowInput.value = String(r + 1);
        colInput.value = String(c + 1);
        paint();
      });
      tr.append(td);
      cells[r].push(td);
    }
    body.append(tr);
  }
  grid.append(body);

  const apply = (rows, cols) => {
    const nextRows = Math.max(1, Math.min(Math.round(rows) || model.rows, MAX_ROWS));
    const nextCols = Math.max(1, Math.min(Math.round(cols) || model.cols, MAX_COLS));
    closeMenus();
    resizeTable(nextRows, nextCols);
  };

  grid.addEventListener("mousedown", (event) => {
    const td = event.target.closest("td");
    if (!td) return;
    event.preventDefault();
    if (hover[0] >= 0) apply(hover[0] + 1, hover[1] + 1);
  });
  grid.addEventListener("mouseleave", () => {
    hover = [-1, -1];
    rowInput.value = String(model.rows);
    colInput.value = String(model.cols);
    paint();
  });
  form.addEventListener("submit", (event) => event.preventDefault());
  const applyTyped = (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    apply(Number(rowInput.value), Number(colInput.value));
  };
  rowInput.addEventListener("keydown", applyTyped);
  colInput.addEventListener("keydown", applyTyped);
  pop.addEventListener("mousedown", (event) => event.stopPropagation());

  paint();
  return pop;
}

/** Grows or shrinks the table, keeping the cells that stay inside it. */
function resizeTable(rows, cols) {
  while (model.rows > rows) removeRow(model, model.rows - 1);
  while (model.rows < rows) addRow(model, model.rows);
  while (model.cols > cols) removeCol(model, model.cols - 1);
  while (model.cols < cols) addCol(model, model.cols);
  setSelection(0, 0, 0, 0);
  commit();
}

// ---------------------------------------------------------------- autosave

function toggleAutosave() {
  autoSaveOn = !autoSaveOn;
  try {
    localStorage.setItem(AUTOSAVE_KEY, autoSaveOn ? "1" : "0");
  } catch {
    /* storage is blocked: the choice only lasts for this session */
  }
  say(autoSaveOn ? "Autosave is on" : "Autosave is off");
}

// -------------------------------------------------------- find and replace

let findPanel = null;

function openFindReplace() {
  if (!findPanel) findPanel = buildFindPanel();
  findPanel.root.hidden = false;
  findPanel.search.focus();
  findPanel.search.select();
}

function buildFindPanel() {
  const root = el("div", { class: "tg-fr", hidden: true });
  const wrap = el("div", { class: "tg-fr-wrap" });
  const search = el("input", { type: "text", spellcheck: "false" });
  const replace = el("input", { type: "text", spellcheck: "false" });
  const regex = el("input", { type: "checkbox" });
  const guide = el("a", {
    href: "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Regular_Expressions",
    target: "_blank",
    rel: "nofollow",
    text: " (guide)",
  });
  const head = el("div", { class: "tg-fr-head" }, el("h2", { text: "Find and replace" }));
  const body = el(
    "div",
    { class: "tg-fr-body" },
    head,
    el(
      "div",
      { class: "tg-fr-row" },
      el("label", {}, el("span", { text: "Search for" }), search),
    ),
    el(
      "div",
      { class: "tg-fr-row" },
      el("label", {}, el("span", { text: "Replace with" }), replace),
    ),
    el(
      "div",
      { class: "tg-fr-row" },
      el(
        "label",
        {},
        regex,
        el("span", { class: "tg-fr-inline-text" }, "Use regular expressions", guide),
      ),
    ),
  );
  const bottom = el("div", { class: "tg-fr-row tg-fr-end" });
  const findButton = el("button", { type: "button", class: "tg-btn", text: "Find" });
  const replaceButton = el("button", { type: "button", class: "tg-btn", text: "Replace" });
  const allButton = el("button", { type: "button", class: "tg-btn", text: "Replace all" });
  const closeButton = el("button", { type: "button", class: "tg-btn", text: "Close" });
  bottom.append(findButton, replaceButton, allButton, closeButton);
  body.append(bottom);
  wrap.append(body);
  root.append(wrap);
  document.body.append(root);

  const state = { match: null };

  const matcher = () => {
    const term = search.value;
    if (!term) return null;
    if (!regex.checked) return (text) => text.includes(term);
    try {
      const pattern = new RegExp(term);
      return (text) => pattern.test(text);
    } catch {
      say("Invalid regular expression", true);
      return null;
    }
  };

  const cellsInOrder = () => {
    const list = [];
    for (let r = 0; r < model.rows; r++) {
      for (let c = 0; c < model.cols; c++) {
        if (!model.cells[r][c].cover) list.push({ r, c });
      }
    }
    return list;
  };

  const select = (r, c) => {
    state.match = { r, c };
    setSelection(r, c, r, c);
    cellAt(r, c)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  };

  const findNext = () => {
    const test = matcher();
    if (!test) return false;
    const cells = cellsInOrder();
    let start = 0;
    if (state.match) {
      const index = cells.findIndex((cell) => cell.r === state.match.r && cell.c === state.match.c);
      if (index >= 0) start = index + 1;
    }
    for (let i = 0; i < cells.length; i++) {
      const { r, c } = cells[(start + i) % cells.length];
      if (test(model.cells[r][c].text)) {
        select(r, c);
        return true;
      }
    }
    state.match = null;
    say("No matches", true);
    return false;
  };

  const replaceCurrent = () => {
    if (!search.value) return;
    if (!state.match) {
      findNext();
      return;
    }
    const cell = model.cells[state.match.r][state.match.c];
    let next = cell.text;
    if (regex.checked) {
      try {
        next = cell.text.replace(new RegExp(search.value), replace.value);
      } catch {
        say("Invalid regular expression", true);
        return;
      }
    } else {
      next = cell.text.split(search.value).join(replace.value);
    }
    if (next !== cell.text) {
      cell.text = next;
      cell.marks = null;
      render();
      record();
    }
    state.match = null;
    findNext();
  };

  const replaceAll = () => {
    if (!search.value) return;
    let pattern = null;
    if (regex.checked) {
      try {
        pattern = new RegExp(search.value);
      } catch {
        say("Invalid regular expression", true);
        return;
      }
    }
    let changed = 0;
    for (let r = 0; r < model.rows; r++) {
      for (let c = 0; c < model.cols; c++) {
        const cell = model.cells[r][c];
        if (cell.cover) continue;
        const next = pattern
          ? cell.text.replace(pattern, replace.value)
          : cell.text.split(search.value).join(replace.value);
        if (next !== cell.text) {
          cell.text = next;
          cell.marks = null;
          changed += 1;
        }
      }
    }
    if (changed) {
      state.match = null;
      render();
      record();
      say(`Replaced ${changed} ${changed === 1 ? "cell" : "cells"}`);
    }
  };

  findButton.addEventListener("click", findNext);
  replaceButton.addEventListener("click", replaceCurrent);
  allButton.addEventListener("click", replaceAll);
  closeButton.addEventListener("click", () => {
    root.hidden = true;
  });
  search.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      findNext();
    }
  });

  wrap.style.left = `${Math.max(20, Math.min(500, innerWidth - 640))}px`;
  wrap.style.top = `${Math.max(20, Math.min(200, innerHeight - 300))}px`;
  head.addEventListener("mousedown", (event) => {
    if (event.button !== 0) return;
    const box = wrap.getBoundingClientRect();
    const startX = event.screenX;
    const startY = event.screenY;
    const move = (moveEvent) => {
      wrap.style.left = `${Math.round(box.left + moveEvent.screenX - startX)}px`;
      wrap.style.top = `${Math.round(box.top + moveEvent.screenY - startY)}px`;
    };
    const up = () => {
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseup", up);
    };
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", up);
  });

  return { root, wrap, search };
}

function menuDefs() {
  return [
    {
      label: "File",
      items: () => [
        { label: "New table...", icon: "file-alt", run: newTableDialog },
        { label: "Recent tables...", icon: "time", items: recentMenuItems },
        "-",
        { label: "Import CSV or Excel file...", icon: "signin", run: importFileDialog },
        { label: "Paste table data...", icon: "paste", run: pasteTableDialog },
        { label: "Import LaTeX code...", icon: "code", run: importLatexDialog },
        "-",
        { label: "Download as CSV", icon: "download-alt", run: downloadCsv },
        "-",
        { label: "Load example table", icon: "lightbulb", run: loadExample },
      ],
    },
    {
      label: "Edit",
      items: () => [
        { label: "Undo", icon: "rotate-left", key: "Ctrl+Z", disabled: hIndex === 0, run: undo },
        {
          label: "Redo",
          icon: "rotate-right",
          key: "Ctrl+Y",
          disabled: hIndex >= history.length - 1,
          run: redo,
        },
        "-",
        { label: "Find and replace...", icon: "search", run: openFindReplace },
        "-",
        { label: "Format numbers", icon: "menu-number-format", menu: numberFormatMenu },
        "-",
        {
          label: "Autosave table locally",
          icon: autoSaveOn ? "check" : "check-minus",
          run: toggleAutosave,
        },
      ],
    },
    {
      label: "Table",
      items: () => [
        { label: "Set size", icon: "resize-full", menu: sizeChooserMenu },
        "-",
        { label: "Clear table", icon: "circle-blank", run: clearAll },
        { label: "Clear formatting", icon: "check-minus", run: clearFormatting },
        "-",
        { label: "Transpose table", icon: "rotate-right", run: transpose },
        "-",
        { label: "Add all borders", icon: "menu-all-borders", run: () => setAllBorders(true) },
        { label: "Add vertical borders", icon: "menu-vertical-borders", run: () => setSidesBorders("lr") },
        { label: "Add horizontal borders", icon: "menu-horizontal-borders", run: () => setSidesBorders("tb") },
        { label: "Remove all borders", icon: "menu-no-borders", run: () => setAllBorders(false) },
      ],
    },
    {
      label: "Column",
      items: () => [
        { label: "Text align", icon: "align-left", items: textAlignMenuItems },
        "-",
        {
          label: "Insert to the left",
          icon: "arrow-left",
          run: () => {
            addCol(model, area().left);
            commit();
          },
        },
        {
          label: "Insert to the right",
          icon: "arrow-right",
          run: () => {
            addCol(model, area().right + 1);
            commit();
          },
        },
        "-",
        { label: "Remove", icon: "trash", run: removeSelectedCols },
        "-",
        { label: "Move column left", icon: "double-angle-left", run: () => moveSelectedColumns(-1) },
        { label: "Move column right", icon: "double-angle-right", run: () => moveSelectedColumns(1) },
        "-",
        {
          label: "Sort rows ascending",
          icon: "sort-by-attributes",
          run: () => {
            sortRows(model, area().left, false);
            commit();
          },
        },
        {
          label: "Sort rows descending",
          icon: "sort-by-attributes-alt",
          run: () => {
            sortRows(model, area().left, true);
            commit();
          },
        },
      ],
    },
    {
      label: "Row",
      items: () => [
        { label: "Insert above", icon: "arrow-up", run: () => { addRow(model, area().top); commit(); } },
        { label: "Insert below", icon: "arrow-down", run: () => { addRow(model, area().bottom + 1); commit(); } },
        { label: "Remove", icon: "trash", run: removeSelectedRows },
        "-",
        { label: "Move row up", icon: "arrow-up", run: () => { moveRow(model, area().top, area().top - 1); commit(); } },
        { label: "Move row down", icon: "arrow-down", run: () => { moveRow(model, area().bottom, area().bottom + 1); commit(); } },
      ],
    },
    {
      label: "Cell",
      items: () => [
        { label: "Merge cells", icon: "table", disabled: single(), run: mergeSel },
        {
          label: "Split cell",
          icon: "resize-full",
          disabled: !hasSpan(),
          run: splitSel,
        },
        "-",
        { label: "Bold", icon: "bold", key: "Ctrl+B", keepFocus: true, run: () => format("b") },
        { label: "Italic", icon: "italic", key: "Ctrl+I", keepFocus: true, run: () => format("i") },
        {
          label: "Underline",
          icon: "underline",
          key: "Ctrl+U",
          keepFocus: true,
          run: () => format("u"),
        },
      ],
    },
    {
      label: "Help",
      items: () => [
        { label: "Quick help", icon: "question-sign", run: showHelp },
        { label: "Documentation", icon: "book", run: () => openExternal("/help/") },
        { label: "Guides", icon: "file-text-alt", run: () => openExternal("/guides/") },
        {
          label: "LaTeX tables cheat sheet",
          icon: "list-alt",
          run: () => openExternal("/latex-tables-cheat-sheet"),
        },
        { label: "Changelog", icon: "bullhorn", run: () => openExternal("/changelog") },
        "-",
        { label: "Contact with us", icon: "envelope", run: () => openExternal("/contact") },
      ],
    },
  ];
}

for (const def of menuDefs()) {
  const wrap = el("div", { class: "tg-menu", role: "none" });
  const button = el(
    "button",
    {
      type: "button",
      class: "tg-menu-toggle",
      role: "menuitem",
      "aria-haspopup": "true",
      "aria-expanded": "false",
    },
    el("span", { text: def.label }),
    el("b", { class: "tg-caret" }),
  );
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    const isOpen = wrap.classList.contains("open");
    closeMenus();
    if (isOpen) return;
    button.setAttribute("aria-expanded", "true");
    openMenu(button, def.items());
  });
  // While one menu is open, hovering another switches to it, like a native bar.
  button.addEventListener("mouseenter", () => {
    if (!menuStack.length || wrap.classList.contains("open")) return;
    button.click();
  });
  wrap.append(button);
  menubar.append(wrap);
}

// ------------------------------------------------------------------ toolbar

function tbButton(act, content, title) {
  const button = el(
    "button",
    { type: "button", class: "tg-btn", title, "data-act": act, "aria-label": title },
    content,
  );
  // Clicking these must not blur the cell: the text selection is the target.
  if (act === "bold" || act === "italic" || act === "underline") {
    button.dataset.keepFocus = "true";
  }
  return button;
}

function borderLineButton(line, title) {
  return tbButton(
    `border-line-${line}`,
    el("span", { class: `tg-border-line tg-border-line-${line}` }),
    title,
  );
}

// Shown only while the Edit borders mode is on, like the site's hidden group.
const borderLines = el(
  "div",
  { class: "tg-group tg-border-lines", hidden: true },
  borderLineButton("single", "Draw single lines"),
  borderLineButton("double", "Draw double lines"),
);

const borderHint = el("span", {
  class: "tg-toolbar-hint",
  role: "status",
  hidden: true,
  text: "Click an edge to draw or erase a line. Shift+click: a whole row or column. Esc: done.",
});

const groups = [
  [
    tbButton("undo", icon("rotate-left"), "Undo (Ctrl+Z)"),
    tbButton("redo", icon("rotate-right"), "Redo (Ctrl+Y)"),
  ],
  [
    tbButton("align-left", icon("align-left"), "Align left (Ctrl+L)"),
    tbButton("align-center", icon("align-center"), "Center (Ctrl+E)"),
    tbButton("align-right", icon("align-right"), "Align right (Ctrl+R)"),
  ],
  [
    tbButton("bold", icon("bold"), "Bold (Ctrl+B)"),
    tbButton("italic", icon("italic"), "Italic (Ctrl+I)"),
    tbButton("underline", icon("underline"), "Underline (Ctrl+U)"),
  ],
  [
    tbButton("borders-all", sprite("all-borders"), "Add all borders (Ctrl+click: the whole table)"),
    tbButton("borders-none", sprite("no-borders"), "Remove all borders (Ctrl+click: the whole table)"),
    tbButton("borders-edit", sprite("edit-borders"), "Edit borders (Esc: done)"),
  ],
  [
    tbButton("merge", sprite("merge"), "Merge cells"),
    tbButton("split", sprite("split"), "Split cell"),
  ],
  [
    tbButton(
      "color-text",
      el(
        "span",
        { class: "tg-color" },
        icon("font"),
        el("b", { class: "tg-color-bar", "data-bar": "text" }),
      ),
      "Text Color",
    ),
    tbButton(
      "color-bg",
      el(
        "span",
        { class: "tg-color" },
        icon("tint"),
        el("b", { class: "tg-color-bar bg", "data-bar": "bg" }),
      ),
      "Background Color",
    ),
    tbButton("color-clear", el("span", { class: "tg-sprite tg-sprite-no-colors" }), "Clear Colors"),
  ],
];

for (const group of groups) {
  toolbar.append(el("div", { class: "tg-group" }, group));
}
// The line-style group sits right after the border buttons, as on the site.
toolbar.querySelector('[data-act="borders-edit"]')?.closest(".tg-group")?.after(borderLines);
toolbar.append(borderHint);

// --------------------------------------------------------------- code view

// escapeHtml and highlight (the code pane's colouring) live in highlight.js.

// The three column gaps of the spacing option, in \tabcolsep lengths.
const COLUMN_GAPS = { narrow: "3pt", normal: "", wide: "12pt" };

function latexOptions() {
  return {
    style: opts.style,
    caption: opts.caption,
    captionPos: opts.captionPos,
    label: opts.captionLabel,
    center: opts.center,
    landscape: opts.landscape,
    spanBoth: opts.spanBoth,
    width: opts.width,
    fontSize:
      opts.fontSize && opts.fontSize !== "normal"
        ? `\\${String(opts.fontSize).replace(/^\\+/, "")}`
        : "",
    rowSpacing: opts.rowSpacing === "normal" ? "" : opts.rowSpacing,
    tabcolsep: COLUMN_GAPS[opts.colSpacing] ?? "",
    split: opts.splitPages,
    repeatHeader: opts.repeatHeader,
    continued: opts.continued,
    complete: opts.complete,
    escape: opts.escape,
    format: opts.layout,
  };
}

function currentCode() {
  return toLatex(model, latexOptions());
}

function updateCode() {
  const lines = currentCode().replace(/\n$/, "").split("\n");
  codeLines.textContent = lines.map((_, index) => String(index + 1)).join("\n");
  codeSrc.innerHTML = lines.map(highlight).join("\n");
}

// -------------------------------------------------------------------- grid

function neighbours() {
  return { addColBtn, addRowBtn };
}

// The grid shows formatted text, not the LaTeX it will generate: bold, italic
// and underline runs become <b>, <i> and <u> around the matching characters.
function fillCell(td, cell) {
  td.replaceChildren();
  for (const run of inlineRuns(cell)) {
    const tags = ["b", "i", "u"].filter((tag) => run[tag]);
    if (!tags.length) {
      td.append(document.createTextNode(run.text));
      continue;
    }
    const outer = document.createElement(tags[0]);
    let node = outer;
    for (const tag of tags.slice(1)) {
      const inner = document.createElement(tag);
      node.append(inner);
      node = inner;
    }
    node.append(document.createTextNode(run.text));
    td.append(outer);
  }
}

/** Reads the <b>/<i>/<u> tags a cell was edited into back into marks. */
function marksFromDom(td) {
  const marks = [];
  let index = 0;
  const walk = (node, style) => {
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        const value = child.nodeValue ?? "";
        if (!value) continue;
        for (const tag of ["b", "i", "u"]) {
          if (style[tag]) marks.push({ start: index, end: index + value.length, s: tag });
        }
        index += value.length;
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const tag = child.tagName.toLowerCase();
      walk(child, {
        b: style.b || tag === "b" || tag === "strong",
        i: style.i || tag === "i" || tag === "em",
        u: style.u || tag === "u" || tag === "ins",
      });
    }
  };
  walk(td, { b: false, i: false, u: false });
  return marks.length ? normalizeMarks(marks) : null;
}

function cellNode(r, c) {
  const cell = model.cells[r][c];
  const td = el("td", {
    class: "tg-cell",
    "data-r": String(r),
    "data-c": String(c),
    contenteditable: "true",
    spellcheck: "false",
    tabindex: "-1",
  });
  fillCell(td, cell);
  if (cell.colspan > 1) td.colSpan = cell.colspan;
  if (cell.rowspan > 1) td.rowSpan = cell.rowspan;
  td.style.textAlign = { l: "left", c: "center", r: "right" }[cell.align ?? model.aligns[c] ?? "l"];
  if (cell.valign === "t") td.style.verticalAlign = "top";
  if (cell.valign === "b") td.style.verticalAlign = "bottom";
  if (cell.color) td.style.color = cell.color;
  if (cell.bg) td.style.backgroundColor = cell.bg;

  // A double line is drawn as two strokes with a gap, over the cell's own
  // background: box-shadow cannot leave a see-through gap, gradients can.
  const shadow = [];
  const layers = [];
  const sizes = [];
  const positions = [];
  const sideStyle = (side) => {
    const ownStyle = borderStyle(cell, side);
    if (ownStyle) return ownStyle;
    if (side === "t" && r > 0) return borderStyle(ownerCell(r - 1, c), "b");
    if (side === "l" && c > 0) return borderStyle(ownerCell(r, c - 1), "r");
    return "";
  };
  const draw = (side, style) => {
    if (!style) return;
    if (style !== "double") {
      shadow.push(
        side === "t"
          ? "inset 0 2px 0 #333"
          : side === "b"
            ? "inset 0 -2px 0 #333"
            : side === "l"
              ? "inset 2px 0 0 #333"
              : "inset -2px 0 0 #333",
      );
      return;
    }
    if (side === "t" || side === "b") {
      layers.push(
        "linear-gradient(to bottom, #333 0 1px, transparent 1px 3px, #333 3px 4px)",
      );
      sizes.push("100% 4px");
      positions.push(side === "t" ? "left top" : "left bottom");
    } else {
      layers.push(
        "linear-gradient(to right, #333 0 1px, transparent 1px 3px, #333 3px 4px)",
      );
      sizes.push("4px 100%");
      positions.push(side === "l" ? "left top" : "right top");
    }
  };
  draw("t", sideStyle("t"));
  draw("l", sideStyle("l"));
  if (r === model.rows - 1) draw("b", borderStyle(cell, "b"));
  if (c === model.cols - 1) draw("r", borderStyle(cell, "r"));
  if (shadow.length) td.style.boxShadow = shadow.join(",");
  if (layers.length) {
    td.style.backgroundImage = layers.join(", ");
    td.style.backgroundSize = sizes.join(", ");
    td.style.backgroundPosition = positions.join(", ");
    td.style.backgroundRepeat = layers.map(() => "no-repeat").join(", ");
  }
  return td;
}

function ownerCell(r, c) {
  const owner = ownerOf(model, r, c);
  return owner ? model.cells[owner.r][owner.c] : null;
}

function render() {
  table.replaceChildren();

  const thead = el("thead");
  const hrow = el("tr");
  const corner = el(
    "th",
    { class: "tg-corner", title: "Select the whole table" },
    icon("unchecked", ""),
  );
  hrow.append(corner);
  for (let c = 0; c < model.cols; c++) {
    hrow.append(
      el("th", {
        class: "tg-colhead",
        "data-c": String(c),
        title: `Column ${columnLabel(c)}`,
        text: columnLabel(c),
      }),
    );
  }
  thead.append(hrow);
  table.append(thead);

  const tbody = el("tbody");
  for (let r = 0; r < model.rows; r++) {
    const tr = el("tr");
    tr.append(
      el("th", {
        class: "tg-rowhead",
        "data-row": String(r),
        title: `Row ${r + 1}`,
        text: String(r + 1),
      }),
    );
    for (let c = 0; c < model.cols; c++) {
      if (model.cells[r][c].cover) continue;
      tr.append(cellNode(r, c));
    }
    tbody.append(tr);
  }
  table.append(tbody);

  paintSelection();
  updateCode();
  updateSteps();
  syncToolbar();
}

function cellAt(r, c) {
  return table.querySelector(`td.tg-cell[data-r="${r}"][data-c="${c}"]`);
}

function paintSelection() {
  const a = area();
  for (const td of table.querySelectorAll("td.tg-cell")) {
    const r = Number(td.dataset.r);
    const c = Number(td.dataset.c);
    const within = r >= a.top && r <= a.bottom && c >= a.left && c <= a.right;
    td.classList.toggle("in-sel", within && !single());
    td.classList.toggle("sel", within && r === a.top && c === a.left);
  }
  for (const th of table.querySelectorAll("th.tg-colhead")) {
    th.classList.toggle("sel", Number(th.dataset.c) >= a.left && Number(th.dataset.c) <= a.right);
  }
  for (const th of table.querySelectorAll("th.tg-rowhead")) {
    th.classList.toggle("sel", Number(th.dataset.row) >= a.top && Number(th.dataset.row) <= a.bottom);
  }
}

function updateSteps() {
  steps.hidden = hasText();
}

function syncToolbar() {
  const set = (act, disabled) => {
    const button = toolbar.querySelector(`[data-act="${act}"]`);
    if (button) button.toggleAttribute("disabled", disabled);
  };
  set("undo", hIndex === 0);
  set("redo", hIndex >= history.length - 1);
  set("merge", single());
  set("split", !hasSpan());

  const a = area();
  const align = selectedCell()?.align ?? model.aligns[a.left] ?? "l";
  for (const [act, value] of [["align-left", "l"], ["align-center", "c"], ["align-right", "r"]]) {
    toolbar.querySelector(`[data-act="${act}"]`)?.classList.toggle("active", align === value);
  }
  const buttons = {
    "borders-edit": borderMode,
  };
  for (const [act, on] of Object.entries(buttons)) {
    toolbar.querySelector(`[data-act="${act}"]`)?.classList.toggle("mode-active", on);
  }
  for (const line of ["single", "double"]) {
    toolbar
      .querySelector(`[data-act="border-line-${line}"]`)
      ?.classList.toggle("active", borderMode && borderLine === line);
  }

  const inline = selectionStyleState();
  for (const [act, style] of [
    ["bold", "b"],
    ["italic", "i"],
    ["underline", "u"],
  ]) {
    toolbar.querySelector(`[data-act="${act}"]`)?.classList.toggle("active", inline[style]);
  }

  const cell = selectedCell();
  const barText = toolbar.querySelector('[data-bar="text"]');
  const barBg = toolbar.querySelector('[data-bar="bg"]');
  if (barText) barText.style.background = cell?.color ?? "#000";
  if (barBg) barBg.style.background = cell?.bg ?? "#6b7280";
}

function clampSelection() {
  const clamp = (v, max) => Math.max(0, Math.min(v, max - 1));
  sel = {
    r0: clamp(sel.r0, model.rows),
    r1: clamp(sel.r1, model.rows),
    c0: clamp(sel.c0, model.cols),
    c1: clamp(sel.c1, model.cols),
  };
  anchor = { r: clamp(sel.r0, model.rows), c: clamp(sel.c0, model.cols) };
}

// --------------------------------------------------------------- selection

function focusCell(r, c, selectAll = true) {
  const td = cellAt(r, c);
  if (!td) return;
  td.focus({ preventScroll: true });
  if (selectAll) selectContents(td);
}

function selectContents(td) {
  const range = document.createRange();
  range.selectNodeContents(td);
  const selection = getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}

function setSelection(r0, c0, r1, c1, { keepAnchor = false } = {}) {
  sel = { r0, c0, r1, c1 };
  if (!keepAnchor) anchor = { r: r0, c: c0 };
  paintSelection();
  syncToolbar();
}

function moveSelection(dr, dc, extend = false) {
  const a = area();
  const r = Math.max(0, Math.min((extend ? sel.r1 : a.top) + dr, model.rows - 1));
  const c = Math.max(0, Math.min((extend ? sel.c1 : a.left) + dc, model.cols - 1));
  editMode = false;
  if (extend) {
    sel = { ...sel, r1: r, c1: c };
    paintSelection();
    syncToolbar();
    return;
  }
  setSelection(r, c, r, c);
  focusCell(r, c, true);
}

function step(delta) {
  const a = area();
  const total = model.rows * model.cols;
  const index = a.top * model.cols + a.left;
  let next = index + delta;
  if (next >= total) {
    addRow(model);
    commit();
    next = index + delta;
  }
  if (next < 0) return;
  const r = Math.floor(next / model.cols);
  const c = next % model.cols;
  editMode = false;
  setSelection(r, c, r, c);
  focusCell(r, c, true);
}

// ----------------------------------------------------------------- editing

function clearSelection() {
  const a = area();
  let changed = false;
  for (let r = a.top; r <= a.bottom; r++) {
    for (let c = a.left; c <= a.right; c++) {
      const cell = ownerCell(r, c);
      if (cell && cell.text !== "") {
        cell.text = "";
        cell.marks = null;
        changed = true;
      }
    }
  }
  if (!changed) return;
  render();
  record();
  focusCell(a.top, a.left, true);
}

/** Character offsets of the document selection inside `td`, or null. */
function offsetsInCell(td) {
  const selection = getSelection();
  if (!selection.rangeCount) return null;
  const range = selection.getRangeAt(0);
  if (!td.contains(range.commonAncestorContainer)) return null;
  const measure = (node, offset) => {
    const probe = document.createRange();
    probe.selectNodeContents(td);
    probe.setEnd(node, offset);
    return probe.toString().length;
  };
  const start = measure(range.startContainer, range.startOffset);
  const end = measure(range.endContainer, range.endOffset);
  return { start: Math.min(start, end), end: Math.max(start, end) };
}

/** Whether every character in [start, end) already carries `style`. */
function marksCover(marks, start, end, style) {
  if (end <= start) return false;
  for (let i = start; i < end; i++) {
    if (!marks.some((mark) => mark.s === style && mark.start <= i && mark.end > i)) return false;
  }
  return true;
}

/** Bold / italic / underline of the selected text, for the toolbar's state. */
function selectionStyleState() {
  const cell = selectedCell();
  const td = cell ? cellAt(area().top, area().left) : null;
  if (!cell || !td || !cell.text || !single()) return { b: false, i: false, u: false };
  const offsets = offsetsInCell(td);
  const picked = offsets && offsets.end > offsets.start;
  const start = picked ? Math.max(0, Math.min(offsets.start, cell.text.length)) : 0;
  const end = picked ? Math.max(0, Math.min(offsets.end, cell.text.length)) : cell.text.length;
  const marks = Array.isArray(cell.marks) ? cell.marks : [];
  return {
    b: marksCover(marks, start, end, "b"),
    i: marksCover(marks, start, end, "i"),
    u: marksCover(marks, start, end, "u"),
  };
}

/** Removes `style` from [start, end) and leaves the rest of the marks alone. */
function marksWithout(marks, start, end, style) {
  const next = [];
  for (const mark of marks) {
    if (mark.s !== style || mark.end <= start || mark.start >= end) {
      next.push(mark);
      continue;
    }
    if (mark.start < start) next.push({ ...mark, end: start });
    if (mark.end > end) next.push({ ...mark, start: end });
  }
  return next;
}

function normalizeMarks(marks) {
  const byStyle = new Map();
  for (const mark of marks) {
    if (!mark || mark.end <= mark.start) continue;
    if (!byStyle.has(mark.s)) byStyle.set(mark.s, []);
    byStyle.get(mark.s).push({ start: mark.start, end: mark.end });
  }
  const out = [];
  for (const [style, spans] of byStyle) {
    spans.sort((a, b) => a.start - b.start || a.end - b.end);
    let current = null;
    for (const span of spans) {
      if (current && span.start <= current.end) {
        current.end = Math.max(current.end, span.end);
      } else {
        current = { start: span.start, end: span.end, s: style };
        out.push(current);
      }
    }
  }
  return out.sort((a, b) => a.start - b.start || a.end - b.end);
}

/** A range covering [start, end) of a cell's text. */
function rangeFromOffsets(td, start, end) {
  const range = document.createRange();
  let index = 0;
  let started = false;
  let ended = false;
  const walker = document.createTreeWalker(td, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    const length = node.nodeValue.length;
    if (!started && index + length >= start) {
      range.setStart(node, Math.min(length, start - index));
      started = true;
    }
    if (index + length >= end) {
      range.setEnd(node, Math.min(length, end - index));
      ended = true;
      break;
    }
    index += length;
    node = walker.nextNode();
  }
  return started && ended ? range : null;
}

/** Bold / italic / underline of the cell's selection, as the site toggles it. */
function format(style) {
  const cell = selectedCell();
  if (!cell || !single()) return say("Select a single cell first", true);
  const td = cellAt(area().top, area().left);
  if (!td || !cell.text) return;
  const offsets = offsetsInCell(td);
  const picked = offsets && offsets.end > offsets.start;
  const start = picked ? Math.min(offsets.start, cell.text.length) : 0;
  const end = picked ? Math.min(offsets.end, cell.text.length) : cell.text.length;
  if (end <= start) return;

  const marks = Array.isArray(cell.marks) ? cell.marks : [];
  const styled = marksCover(marks, start, end, style);
  let next = marksWithout(marks, start, end, style);
  if (!styled) next.push({ start, end, s: style });
  cell.marks = normalizeMarks(next);
  if (!cell.marks.length) cell.marks = null;

  editMode = false;
  render();
  record();

  const fresh = cellAt(area().top, area().left);
  if (!fresh) return;
  fresh.focus({ preventScroll: true });
  const range = rangeFromOffsets(fresh, start, end);
  if (!range) return;
  const selection = getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  syncToolbar();
}

// ----------------------------------------------------------------- actions

function commit() {
  render();
  record();
}

function mergeSel() {
  const a = area();
  if (single()) return say("Select two or more cells first", true);
  merge(model, a.top, a.left, a.bottom, a.right);
  setSelection(a.top, a.left, a.top, a.left);
  commit();
}

function hasSpan() {
  const cell = selectedCell();
  return Boolean(cell && (cell.colspan > 1 || cell.rowspan > 1));
}

function splitSel() {
  const a = area();
  const owner = ownerOf(model, a.top, a.left);
  if (!owner) return;
  const cell = model.cells[owner.r][owner.c];
  if (cell.colspan === 1 && cell.rowspan === 1) return say("This cell is not merged", true);
  splitAt(model, owner.r, owner.c);
  commit();
}

function setAlign(value) {
  const a = area();
  for (let r = a.top; r <= a.bottom; r++) {
    for (let c = a.left; c <= a.right; c++) {
      const cell = ownerCell(r, c);
      if (cell) cell.align = value;
    }
  }
  render();
  record();
}

function textAlignMenuItems() {
  const current = model.aligns[area().left] ?? "l";
  return [
    { label: "Left", icon: "align-left", marked: current === "l", run: () => setColumnAlign("l") },
    { label: "Center", icon: "align-center", marked: current === "c", run: () => setColumnAlign("c") },
    { label: "Right", icon: "align-right", marked: current === "r", run: () => setColumnAlign("r") },
  ];
}

/** Sets the alignment of the selected columns in the tabular's column spec. */
function setColumnAlign(value) {
  const a = area();
  for (let c = a.left; c <= a.right; c++) model.aligns[c] = value;
  // Cells that span only aligned columns fall back to the column's alignment,
  // so the generated code stays free of redundant \multicolumn{1}{...}.
  for (let r = 0; r < model.rows; r++) {
    for (let c = a.left; c <= a.right; c++) {
      const cell = model.cells[r][c];
      if (cell.cover || c + cell.colspan - 1 > a.right) continue;
      cell.align = null;
    }
  }
  render();
  record();
}

/** Shifts the selected columns by one step, keeping their order. */
function moveSelectedColumns(delta) {
  const a = area();
  if (delta < 0) {
    if (a.left === 0) return;
    moveCol(model, a.left - 1, a.right);
    setSelection(sel.r0, a.left - 1, sel.r1, a.right - 1);
  } else {
    if (a.right >= model.cols - 1) return;
    moveCol(model, a.right + 1, a.left);
    setSelection(sel.r0, a.left + 1, sel.r1, a.right + 1);
  }
  commit();
}

function setValign(value) {
  const a = area();
  for (let r = a.top; r <= a.bottom; r++) {
    for (let c = a.left; c <= a.right; c++) {
      const cell = ownerCell(r, c);
      if (cell) cell.valign = value;
    }
  }
  render();
  record();
}

function removeSelectedRows() {
  const a = area();
  if (model.rows - (a.bottom - a.top + 1) < 1) return say("Keep at least one row", true);
  for (let r = a.bottom; r >= a.top; r--) removeRow(model, r);
  setSelection(0, 0, 0, 0);
  commit();
}

function removeSelectedCols() {
  const a = area();
  if (model.cols - (a.right - a.left + 1) < 1) return say("Keep at least one column", true);
  for (let c = a.right; c >= a.left; c--) removeCol(model, c);
  setSelection(0, 0, 0, 0);
  commit();
}

function clearAll() {
  for (const row of model.cells) {
    for (const cell of row) {
      cell.text = "";
      cell.marks = null;
      cell.bd = null;
      cell.color = null;
      cell.bg = null;
    }
  }
  render();
  record();
}

function clearFormatting() {
  for (const row of model.cells) {
    for (const cell of row) {
      if (cell.cover) continue;
      cell.align = null;
      cell.valign = null;
      cell.color = null;
      cell.bg = null;
      cell.bd = null;
      cell.marks = null;
    }
  }
  model.aligns = Array.from({ length: model.cols }, () => "l");
  render();
  record();
}

function setBordersOnSelection(on) {
  const a = area();
  for (let r = a.top; r <= a.bottom; r++) {
    for (let c = a.left; c <= a.right; c++) {
      const cell = ownerCell(r, c);
      if (!cell) continue;
      cell.bd = on ? { t: "single", r: "single", b: "single", l: "single" } : null;
    }
  }
  render();
  record();
}

function setAllBorders(on) {
  for (const row of model.cells) {
    for (const cell of row) {
      if (cell.cover) continue;
      cell.bd = on ? { t: "single", r: "single", b: "single", l: "single" } : null;
    }
  }
  render();
  record();
}

function setSidesBorders(sides) {
  for (const row of model.cells) {
    for (const cell of row) {
      if (cell.cover) continue;
      cell.bd = {
        t: sides.includes("t") ? "single" : false,
        r: sides.includes("r") ? "single" : false,
        b: sides.includes("b") ? "single" : false,
        l: sides.includes("l") ? "single" : false,
      };
    }
  }
  render();
  record();
}

function transpose() {
  const rows = model.cols;
  const cols = model.rows;
  const cells = Array.from({ length: rows }, (_, r) =>
    Array.from({ length: cols }, (_, c) => {
      const source = model.cells[c][r];
      return {
        ...source,
        colspan: source.rowspan,
        rowspan: source.colspan,
        cover: source.cover === "col" ? "row" : source.cover === "row" ? "col" : source.cover,
      };
    }),
  );
  model.rows = rows;
  model.cols = cols;
  model.cells = cells;
  model.aligns = Array.from({ length: cols }, () => "l");
  setSelection(0, 0, 0, 0);
  commit();
}

function resetTable(rows, cols) {
  model.rows = rows;
  model.cols = cols;
  model.cells = createModel(rows, cols).cells;
  model.aligns = Array.from({ length: cols }, () => "l");
  setSelection(0, 0, 0, 0);
  render();
  record();
}

function loadExample() {
  // The table the original generator loads as its example.
  const data = [
    ["Item", "", ""],
    ["Animal", "Description", "Price ($)"],
    ["Gnat", "per gram", "13.65"],
    ["", "each", "0.01"],
    ["Gnu", "stuffed", "92.50"],
    ["Emu", "stuffed", "33.33"],
    ["Armadillo", "frozen", "8.99"],
  ];
  model.rows = data.length;
  model.cols = 3;
  model.cells = createModel(data.length, 3).cells;
  model.aligns = ["l", "l", "r"];
  data.forEach((line, r) => line.forEach((text, c) => (model.cells[r][c].text = text)));

  // "Item" is centred over the first two columns.
  const item = model.cells[0][0];
  item.colspan = 2;
  item.align = "c";
  model.cells[0][1].cover = "col";

  // Rules of the example: top, \cline under "Item", header rule, bottom.
  for (let c = 0; c < model.cols; c++) markBorder(0, c, "t");
  markBorder(0, 0, "b");
  for (let c = 0; c < model.cols; c++) markBorder(1, c, "b");
  for (let c = 0; c < model.cols; c++) markBorder(model.rows - 1, c, "b");

  setSelection(0, 0, 0, 0);
  render();
  record();
  say("Example table loaded");
}

/** The edge within 5px of the pointer, as the site's border mode picks it. */
function edgeAt(box, x, y) {
  const reach = 5;
  if (x - box.left < reach) return "l";
  if (box.right - x < reach) return "r";
  if (y - box.top < reach) return "t";
  if (box.bottom - y < reach) return "b";
  return null;
}

/** Shows the red preview line over the edge the pointer is on. */
function showEdgeHint(td, side) {
  const host = gridArea.getBoundingClientRect();
  const box = td.getBoundingClientRect();
  const x = box.left - host.left;
  const y = box.top - host.top;
  const style = edgeHint.style;
  edgeHint.hidden = false;
  style.border = "0";
  style.borderTop = side === "t" || side === "b" ? "2px solid red" : "0";
  style.borderLeft = side === "l" || side === "r" ? "2px solid red" : "0";
  style.width = side === "t" || side === "b" ? `${box.width}px` : "0px";
  style.height = side === "l" || side === "r" ? `${box.height}px` : "0px";
  style.left = `${side === "r" ? x + box.width - 2 : x}px`;
  style.top = `${side === "b" ? y + box.height - 2 : y}px`;
  gridArea.classList.add("edge-hover");
}

function hideEdgeHint() {
  edgeHint.hidden = true;
  gridArea.classList.remove("edge-hover");
}

function toggleEdge(r, c, side, whole) {
  // Clicking an edge of the same style erases it; another style replaces it.
  const apply = (cell) => {
    const bd = cell.bd ?? { t: false, r: false, b: false, l: false };
    const current = bd[side] === "double" ? "double" : bd[side] ? "single" : "";
    bd[side] = current === borderLine ? false : borderLine;
    cell.bd = bd;
  };
  if (whole) {
    if (side === "t" || side === "b") {
      for (let cc = 0; cc < model.cols; cc++) {
        const cell = ownerCell(r, cc);
        if (cell) apply(cell);
      }
    } else {
      for (let rr = 0; rr < model.rows; rr++) {
        const cell = ownerCell(rr, c);
        if (cell) apply(cell);
      }
    }
  } else {
    const cell = ownerCell(r, c);
    if (cell) apply(cell);
  }
  render();
  record();
}

function setBorderMode(on) {
  borderMode = on;
  gridArea.classList.toggle("border-mode", on);
  borderLines.hidden = !on;
  borderHint.hidden = !on;
  if (!on) {
    editMode = false;
    hideEdgeHint();
  }
  syncToolbar();
}

/** Picks the line the border mode draws; already drawn edges keep their style. */
function setBorderLine(line) {
  borderLine = line;
  if (!borderMode) setBorderMode(true);
  syncToolbar();
}

// ------------------------------------------------------------- code actions

let copyFlash = 0;

function flashCopied() {
  const label = copyButton.querySelector("span");
  if (!label) return;
  label.textContent = "Copied!";
  clearTimeout(copyFlash);
  copyFlash = setTimeout(() => {
    label.textContent = "Copy to clipboard";
  }, 1600);
}

async function openOverleaf() {
  try {
    const response = await fetch("/api/desktop/overleaf", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ snip: currentCode() }),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    say("Opening this table in Overleaf");
  } catch {
    say("Overleaf needs the desktop app", true);
  }
}

async function copyCode() {
  const text = currentCode();
  try {
    await navigator.clipboard.writeText(text);
    flashCopied();
    say("LaTeX copied");
  } catch {
    const range = document.createRange();
    range.selectNodeContents(codeSrc);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    say("Selected: press Ctrl+C");
  }
}

function insertCode() {
  const text = currentCode().trim();
  if (!text) return say("The table is empty", true);
  const insert = window.phitexDesktop?.insert;
  if (typeof insert !== "function") return say("The editor is not ready yet", true);
  insert(`\n${text}\n`, 0);
  window.fastexTabs?.show("editor");
  const pkgs = packagesFor(model, latexOptions());
  say(pkgs.length ? `Inserted; preamble needs ${pkgs.map((p) => `\\usepackage{${p}}`).join(" ")}` : "Inserted");
}

function download(name, text, type) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = el("a", { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadTex() {
  download("table.tex", currentCode(), "application/x-tex");
  say("Saved table.tex");
}

// -------------------------------------------------------------- file I/O

const RECENT_KEY = "fastex.tables.recent";
let autoTimer = 0;

function readRecent() {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function autoSave() {
  if (!autoSaveOn) return;
  clearTimeout(autoTimer);
  autoTimer = setTimeout(() => {
    try {
      const list = readRecent();
      const entry = {
        t: Date.now(),
        rows: model.rows,
        cols: model.cols,
        cells: model.cells,
        aligns: model.aligns,
        opts: { ...opts },
      };
      if (list[0] && Date.now() - list[0].t < 120000) list[0] = entry;
      else list.unshift(entry);
      localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 8)));
    } catch {
      /* storage is full or blocked: recent tables are a convenience only */
    }
  }, 1500);
}

function timeLabel(stamp) {
  const date = new Date(stamp);
  const sameDay = date.toDateString() === new Date().toDateString();
  return sameDay
    ? date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : date.toLocaleDateString();
}

function recentMenuItems() {
  const list = readRecent();
  const current = JSON.stringify({ rows: model.rows, cols: model.cols, cells: model.cells });
  const items = list
    .filter(
      (entry) =>
        JSON.stringify({ rows: entry.rows, cols: entry.cols, cells: entry.cells }) !== current,
    )
    .slice(0, 6)
    .map((entry) => ({
      label: `${entry.cols} × ${entry.rows} · ${timeLabel(entry.t)}`,
      icon: "table",
      run: () => {
        loadTableFile(entry);
        say("Table restored");
      },
    }));
  return items.length ? items : [{ label: "No recent tables", disabled: true }];
}

function currentTableFile() {
  return {
    v: 1,
    app: "FasTex",
    rows: model.rows,
    cols: model.cols,
    cells: model.cells,
    aligns: model.aligns,
    opts: { ...opts },
  };
}

function saveTgn() {
  download("table.tgn", JSON.stringify(currentTableFile(), null, 2), "application/json");
  say("Saved table.tgn");
}

function openTgn() {
  const input = el("input", {
    type: "file",
    accept: ".tgn,.json,application/json",
    hidden: true,
  });
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    input.remove();
    if (!file) return;
    try {
      loadTableFile(JSON.parse(await file.text()));
      say(`Opened ${file.name}`);
    } catch (error) {
      say(`Could not open the file: ${error.message}`, true);
    }
  });
  document.body.append(input);
  input.click();
}

/** Tables saved by earlier builds stored a few options in other shapes. */
function normalizeStoredOptions(saved) {
  const out = { ...saved };
  const font = String(out.fontSize ?? "");
  out.fontSize = font.startsWith("\\") ? font.slice(1) : font || "normal";
  const gap = String(out.colSpacing ?? "");
  out.colSpacing =
    gap === "2pt" ? "narrow" : gap === "12pt" ? "wide" : gap === "" ? "normal" : out.colSpacing;
  out.rowSpacing = String(out.rowSpacing ?? "") || "normal";
  out.captionLabel = out.captionLabel ?? out.label ?? "tab:my-table";
  delete out.label;
  return out;
}

function loadTableFile(data) {
  if (!data || !Array.isArray(data.cells) || data.cells.length === 0) {
    throw new Error("this is not a table file");
  }
  const rows = Math.max(1, Math.min(Number(data.rows) || data.cells.length, 500));
  const cols = Math.max(1, Math.min(Number(data.cols) || data.cells[0]?.length || 1, 60));
  model.rows = rows;
  model.cols = cols;
  model.cells = Array.from({ length: rows }, (_, r) =>
    Array.from({ length: cols }, (_, c) => ({ ...emptyCell(), ...(data.cells[r]?.[c] ?? {}) })),
  );
  model.aligns = Array.from({ length: cols }, (_, c) => data.aligns?.[c] ?? "l");
  if (data.opts && typeof data.opts === "object") {
    Object.assign(opts, normalizeStoredOptions(data.opts));
    buildOptions();
  }
  setSelection(0, 0, 0, 0);
  render();
  record();
}

function csvText() {
  const quote = (value) => (/[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
  const lines = [];
  for (let r = 0; r < model.rows; r++) {
    const line = [];
    for (let c = 0; c < model.cols; c++) {
      const cell = model.cells[r][c];
      line.push(cell.cover ? "" : quote(cell.text));
    }
    lines.push(line.join(","));
  }
  return lines.join("\n");
}

function downloadCsv() {
  download("table.csv", csvText(), "text/csv");
  say("Saved table.csv");
}

// ---------------------------------------------------------------- parsing
// parseCsv / parseDelimited / readCell / parseLatexTable live in parse.js.

function markBorder(r, c, side) {
  const cell = model.cells[r]?.[c];
  if (!cell || cell.cover) return;
  cell.bd = cell.bd ?? { t: false, r: false, b: false, l: false };
  cell.bd[side] = "single";
}

function applyParsed(rows, decor = null) {
  const height = Math.max(1, rows.length);
  const width = Math.max(
    1,
    ...rows.map((line) => line.reduce((sum, item) => sum + (item.colspan || 1), 0)),
  );
  model.rows = Math.min(height, 500);
  model.cols = Math.min(width, 60);
  model.cells = createModel(model.rows, model.cols).cells;
  model.aligns = Array.from({ length: model.cols }, () => "l");
  rows.forEach((line, r) => {
    if (r >= model.rows) return;
    let c = 0;
    for (const item of line) {
      if (c >= model.cols) break;
      const cell = model.cells[r][c];
      if (!cell) break;
      const span = Math.max(1, Math.min(item.colspan || 1, model.cols - c));
      cell.text = item.text;
      if (item.align) cell.align = item.align;
      if (span > 1) {
        cell.colspan = span;
        for (let k = 1; k < span; k++) model.cells[r][c + k].cover = "col";
      }
      c += span;
    }
  });
  if (decor?.aligns?.length) {
    model.aligns = Array.from({ length: model.cols }, (_, c) => decor.aligns[c] ?? "l");
  }
  if (decor) {
    for (const boundary of decor.edges) {
      if (boundary <= 0) {
        for (let c = 0; c < model.cols; c++) markBorder(0, c, "t");
      } else if (boundary >= model.rows) {
        for (let c = 0; c < model.cols; c++) markBorder(model.rows - 1, c, "b");
      } else {
        for (let c = 0; c < model.cols; c++) markBorder(boundary - 1, c, "b");
      }
    }
    for (const boundary of decor.bars) {
      for (let r = 0; r < model.rows; r++) {
        if (boundary <= 0) markBorder(r, 0, "l");
        else if (boundary >= model.cols) markBorder(r, model.cols - 1, "r");
        else markBorder(r, boundary, "l");
      }
    }
  }
  setSelection(0, 0, 0, 0);
  render();
  record();
}

// --------------------------------------------------------------- dialogs

function applyGrid(grid) {
  model.rows = Math.max(1, Math.min(grid.rows, 500));
  model.cols = Math.max(1, Math.min(grid.cols, 60));
  model.cells = createModel(model.rows, model.cols).cells;
  model.aligns = Array.from({ length: model.cols }, () => "l");
  for (let r = 0; r < model.rows; r++) {
    for (let c = 0; c < model.cols; c++) {
      const source = grid.cells[r]?.[c];
      if (!source) continue;
      const cell = model.cells[r][c];
      if (source.cover) {
        cell.cover = source.cover;
        continue;
      }
      cell.text = source.text ?? "";
      cell.colspan = Math.max(1, Math.min(source.colspan || 1, model.cols - c));
      cell.rowspan = Math.max(1, Math.min(source.rowspan || 1, model.rows - r));
      if (source.align) cell.align = source.align;
      if (source.valign && cell.rowspan > 1) cell.valign = source.valign;
      if (source.color) cell.color = source.color;
      if (source.bg) cell.bg = source.bg;
    }
  }
  setSelection(0, 0, 0, 0);
  render();
  record();
}

function decodeCsvFile(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  return new TextDecoder("utf-8").decode(bytes);
}

function csvGrid(text) {
  const source = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").replace(/\n+$/, "");
  if (!source.trim()) return null;
  const firstLine = source.split("\n")[0];
  const tabs = (firstLine.match(/\t/g) || []).length;
  const commas = (firstLine.match(/,/g) || []).length;
  const semicolons = (firstLine.match(/;/g) || []).length;
  const delimiter = tabs && tabs >= commas && tabs >= semicolons ? "\t" : semicolons > commas ? ";" : ",";
  const rows = parseCsv(source, delimiter);
  let cols = 0;
  for (const line of rows) cols = Math.max(cols, line.length);
  const cells = rows.map((line) =>
    Array.from({ length: cols }, (_, c) => ({
      text: line[c] ?? "",
      colspan: 1,
      rowspan: 1,
      cover: null,
      align: null,
      valign: null,
      color: null,
      bg: null,
    })),
  );
  while (cells.length > 1 && cells[cells.length - 1].every((cell) => !cell.text)) cells.pop();
  let width = cols;
  while (width > 1 && cells.every((line) => !line[width - 1].text)) width -= 1;
  return {
    rows: cells.length,
    cols: Math.max(1, width),
    cells: cells.map((line) => line.slice(0, Math.max(1, width))),
  };
}

function cannotImport(kind) {
  say(
    kind === "excel"
      ? "The file cannot be imported. Please make sure it is an Excel workbook (.xlsx)."
      : "The file cannot be imported. Please make sure it is a CSV file.",
    true,
  );
}

async function importFile(file) {
  let buffer;
  try {
    buffer = await file.arrayBuffer();
  } catch {
    cannotImport("excel");
    return;
  }
  const bytes = new Uint8Array(buffer);
  const looksLikeZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  const name = (file.name || "").toLowerCase();
  if (looksLikeZip || /\.xlsx?$|\.xlsm$/.test(name)) {
    let workbook;
    try {
      workbook = await openWorkbook(buffer);
    } catch {
      cannotImport("excel");
      return;
    }
    if (!workbook.sheets.length) {
      cannotImport("excel");
      return;
    }
    let index = 0;
    if (workbook.sheets.length > 1) {
      index = await chooseSheet(workbook.sheets.map((sheet) => sheet.name));
      if (index === null) return;
    }
    let grid;
    try {
      grid = await workbook.sheets[index].read();
    } catch {
      cannotImport("excel");
      return;
    }
    applyGrid(grid);
    say(`Imported ${grid.rows} rows`);
    return;
  }
  const grid = csvGrid(decodeCsvFile(buffer));
  if (!grid) {
    cannotImport("csv");
    return;
  }
  applyGrid(grid);
  say(`Imported ${grid.rows} rows`);
}

function chooseSheet(names) {
  return new Promise((resolve) => {
    const list = el("div", { class: "tg-sheet-list" });
    names.forEach((name, index) => {
      const radio = el("input", { type: "radio", name: "tg-sheet", value: String(index) });
      if (index === 0) radio.checked = true;
      list.append(el("label", {}, radio, el("span", { text: name })));
    });
    const body = el(
      "div",
      { class: "tg-dialog-stack" },
      el("p", { text: "The workbook has more than one sheet. Which one do you want to import?" }),
      list,
    );
    const { dialog, close } = openDialog({
      title: "Choose a sheet",
      body,
      onClose: () => resolve(null),
    });
    const importBtn = dialogButton("Import", true, () => {
      const checked = list.querySelector('input[name="tg-sheet"]:checked');
      resolve(Number(checked?.value ?? 0));
      close();
    });
    dialog.append(dialogFoot(dialogButton("Cancel", false, close), importBtn));
    list.querySelector("input")?.focus();
  });
}

function importFileDialog() {
  const fileInput = el("input", {
    type: "file",
    id: "tg-import-file",
    accept:
      ".csv,.xlsx,.xlsm,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv",
  });
  const intro = el("p");
  intro.append(
    "Choose an Excel workbook (.xlsx) or a CSV (comma-separated values) file. Of a workbook, you choose the sheet; its cells come with their merged cells, formatting and number formats as Excel shows them. Most other spreadsheet software can save a sheet in one of these formats with ",
    el("em", { text: "File / Save As..." }),
    " or ",
    el("em", { text: "Export" }),
    ".",
  );
  const body = el(
    "div",
    { class: "tg-dialog-stack tg-import" },
    intro,
    el(
      "div",
      { class: "tg-import-file" },
      el("label", { for: "tg-import-file", text: "Select a file" }),
      fileInput,
    ),
    el("p", {
      class: "tg-import-note",
      text: "Save a CSV file with the UTF-8 character encoding, otherwise some of its characters may be shown wrong.",
    }),
  );
  const { dialog, close } = openDialog({ title: "Import a CSV or Excel file", body });
  const importBtn = dialogButton("Import", true, async () => {
    const file = fileInput.files?.[0];
    if (!file) return say("Select a file to import", true);
    close();
    await importFile(file);
  });
  dialog.append(dialogFoot(dialogButton("Cancel", false, close), importBtn));
  fileInput.focus();
}

root.addEventListener("dragover", (event) => {
  if (Array.from(event.dataTransfer?.types || []).includes("Files")) {
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  }
});
root.addEventListener("drop", (event) => {
  const file = event.dataTransfer?.files?.[0];
  if (!file) return;
  event.preventDefault();
  importFile(file);
});

function openDialog({ title, body, onClose, bodyClass, wide }) {
  const back = el("div", { class: "tg-modal-back" });
  const closeButton = el("button", {
    type: "button",
    class: "tg-modal-close",
    "aria-label": "Close",
    text: "×",
  });
  const dialog = el(
    "div",
    {
      class: "tg-modal" + (wide ? " tg-modal-wide" : ""),
      role: "dialog",
      "aria-modal": "true",
      "aria-label": title,
    },
    el("div", { class: "tg-modal-head" }, el("h2", { text: title }), closeButton),
    el(
      "div",
      { class: "tg-modal-body" + (bodyClass ? ` ${bodyClass}` : "") },
      body,
    ),
  );
  const close = () => {
    if (!back.isConnected) return;
    back.remove();
    document.removeEventListener("keydown", onKey);
    onClose?.();
  };
  const onKey = (event) => {
    if (event.key === "Escape") close();
  };
  closeButton.addEventListener("click", close);
  back.addEventListener("mousedown", (event) => {
    if (event.target === back) close();
  });
  document.addEventListener("keydown", onKey);
  back.append(dialog);
  root.append(back);
  return { back, dialog, close };
}

function dialogButton(label, primary, onClick) {
  const button = el("button", {
    type: "button",
    class: "tg-btn" + (primary ? " tg-btn-primary" : ""),
    text: label,
  });
  button.addEventListener("click", onClick);
  return button;
}

function dialogFoot(...buttons) {
  return el("div", { class: "tg-modal-foot" }, buttons);
}

function newTableDialog() {
  const rowsInput = el("input", {
    class: "tg-opt-text",
    type: "number",
    min: "1",
    max: "100",
    value: String(model.rows),
  });
  const colsInput = el("input", {
    class: "tg-opt-text",
    type: "number",
    min: "1",
    max: "30",
    value: String(model.cols),
  });
  const body = el(
    "div",
    { class: "tg-dialog-stack" },
    el(
      "div",
      { class: "tg-dialog-grid" },
      el("label", { class: "tg-field" }, el("span", { text: "Rows" }), rowsInput),
      el("label", { class: "tg-field" }, el("span", { text: "Columns" }), colsInput),
    ),
    el("p", { class: "tg-muted", text: "The current table is replaced. Ctrl+Z brings it back." }),
  );
  const { dialog, close } = openDialog({ title: "New table", body });
  const create = dialogButton("Create table", true, () => {
    const rows = Math.max(1, Math.min(Number(rowsInput.value) || 3, 100));
    const cols = Math.max(1, Math.min(Number(colsInput.value) || 3, 30));
    close();
    resetTable(rows, cols);
  });
  dialog.append(dialogFoot(dialogButton("Cancel", false, close), create));
  rowsInput.focus();
  rowsInput.select();
}

function pasteTableDialog() {
  const box = el("div", {
    class: "tg-paste-target",
    contenteditable: "true",
    role: "textbox",
    "aria-multiline": "true",
    spellcheck: "false",
  });
  const intro = el("p");
  intro.append(
    "Paste (Ctrl + V) below an existing table copied (Ctrl + C) from a ",
    el("em", { text: "spreadsheet" }),
    " (e.g. Microsoft Excel), a ",
    el("em", { text: "text document" }),
    ", a ",
    el("em", { text: "Markdown / HTML" }),
    " code, or even a ",
    el("em", { text: "website" }),
    ".",
  );
  const body = el("div", { class: "tg-paste-inner" }, intro, box);
  const { dialog, close } = openDialog({
    title: "Paste table data",
    body,
    bodyClass: "tg-paste-body",
  });
  const importBtn = dialogButton("Import", true, () => {
    const rows = parseDelimited(box.innerText);
    if (!rows.length) return say("There is nothing to import", true);
    close();
    applyParsed(rows);
    say(`Imported ${rows.length} rows`);
  });
  dialog.append(dialogFoot(dialogButton("Cancel", false, close), importBtn));
  box.focus();
}

function importLatexDialog() {
  const box = el("textarea", {
    class: "tg-dialog-text",
    cols: "80",
    rows: "10",
    spellcheck: "false",
  });
  const intro = el("p");
  intro.append(
    "Paste (Ctrl + V) the code of a LaTeX table below: a ",
    el("code", { text: "tabular" }),
    ", ",
    el("code", { text: "tabularx" }),
    " or ",
    el("code", { text: "longtable" }),
    ", alone or in a whole document.",
  );
  const body = el(
    "div",
    {},
    intro,
    el("p", {
      text: "The table's text, merged cells, rules, colours, column widths and caption are read. Other LaTeX commands in cells are kept as code.",
    }),
    el("p", {
      class: "tg-muted",
      text: "Tip: you can also paste the code straight into the table, without this dialog.",
    }),
    box,
  );
  const { dialog, close } = openDialog({ title: "Import LaTeX code", body });
  const importBtn = dialogButton("Import", true, () => {
    if (!box.value.trim()) return say("Paste some LaTeX first", true);
    close();
    const parsed = parseLatexTable(box.value);
    applyParsed(parsed.rows, parsed);
    say(`Imported ${parsed.rows.length} rows`);
  });
  dialog.append(dialogFoot(dialogButton("Cancel", false, close), importBtn));
}

function showHelp() {
  const rows = [
    [
      [key("Enter"), " or double-click"],
      "Edit the cell (typing replaces its text)",
    ],
    [[key("Esc")], "End the edit"],
    [
      [key("Tab"), ", arrow keys"],
      `Move to another cell (${key("Tab").textContent} in the last cell adds a row)`,
    ],
    [[key("Shift"), "+arrow keys, or drag"], "Select cells"],
    [[key("Ctrl"), "+click"], "Add a cell to the selection"],
    [[key("Ctrl"), "+", key("A")], "Select all cells"],
    [[key("Ctrl"), "+", key("C"), ", ", key("X"), ", ", key("V")], "Copy, cut, paste (also to and from spreadsheets)"],
    [[key("Ctrl"), "+", key("Shift"), "+", key("V")], "Paste text and choose how it splits into cells"],
    [[key("Delete")], "Clear the cells"],
    [[key("Ctrl"), "+", key("Z"), ", ", key("Y")], "Undo, redo"],
    [[key("Ctrl"), "+", key("B"), ", ", key("I"), ", ", key("U")], "Bold, italic, underline"],
    [[key("Ctrl"), "+", key("L"), ", ", key("E"), ", ", key("R")], "Align left, center, right"],
    [[key("Esc"), " in border editing"], "End border editing"],
  ];

  const table_ = el("table", { class: "tg-shortcuts" });
  for (const [keys, text] of rows) {
    table_.append(
      el(
        "tr",
        {},
        el("th", { scope: "row" }, ...keys),
        el("td", { text }),
      ),
    );
  }

  const body = el(
    "div",
    {},
    table_,
    el(
      "p",
      { class: "tg-muted" },
      "On a Mac, the key shortcuts work with ",
      key("Cmd"),
      " as well as ",
      key("Ctrl"),
      ".",
    ),
  );
  const { dialog, close } = openDialog({ title: "Quick help", body });
  dialog.append(dialogFoot(dialogButton("Close", false, close)));
}

function key(label) {
  return el("kbd", { text: label });
}

function openExternal(path) {
  const url = path.startsWith("http") ? path : `https://www.tablesgenerator.com${path}`;
  fetch("/api/desktop/open-url", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url }),
  })
    .then((response) => response.json())
    .then((result) => {
      if (!result?.ok) say("The page could not be opened", true);
    })
    .catch(() => say("The page could not be opened", true));
}

// ------------------------------------------------------------- grid events

table.addEventListener("mousedown", (event) => {
  const td = event.target.closest("td.tg-cell");
  const colhead = event.target.closest("th.tg-colhead");
  const rowhead = event.target.closest("th.tg-rowhead");
  const corner = event.target.closest("th.tg-corner");

  if (corner) {
    setSelection(0, 0, model.rows - 1, model.cols - 1);
    return;
  }
  if (colhead) {
    const c = Number(colhead.dataset.c);
    setSelection(0, c, model.rows - 1, c);
    dragging = true;
    return;
  }
  if (rowhead) {
    const r = Number(rowhead.dataset.row);
    setSelection(r, 0, r, model.cols - 1);
    dragging = true;
    return;
  }
  if (!td) return;

  const r = Number(td.dataset.r);
  const c = Number(td.dataset.c);

  if (borderMode) {
    event.preventDefault();
    const box = td.getBoundingClientRect();
    const side = edgeAt(box, event.clientX, event.clientY);
    if (side) toggleEdge(r, c, side, event.shiftKey);
    return;
  }

  const keepEditing = editMode && single() && r === sel.r0 && c === sel.c0;

  if (event.shiftKey) {
    sel = { ...sel, r1: r, c1: c };
  } else if (event.ctrlKey || event.metaKey) {
    sel = {
      r0: Math.min(sel.r0, r),
      c0: Math.min(sel.c0, c),
      r1: Math.max(sel.r1, r),
      c1: Math.max(sel.c1, c),
    };
  } else {
    sel = { r0: r, c0: c, r1: r, c1: c };
    anchor = { r, c };
  }
  dragging = true;
  paintSelection();
  syncToolbar();

  if (!keepEditing) {
    event.preventDefault();
    editMode = false;
    td.classList.remove("editing");
    focusCell(r, c, true);
  }
});

table.addEventListener("mousemove", (event) => {
  if (!borderMode) return;
  const td = event.target.closest("td.tg-cell");
  if (!td) return hideEdgeHint();
  const side = edgeAt(td.getBoundingClientRect(), event.clientX, event.clientY);
  if (!side) return hideEdgeHint();
  showEdgeHint(td, side);
});

table.addEventListener("mouseleave", () => {
  if (borderMode) hideEdgeHint();
});

table.addEventListener("mouseover", (event) => {
  if (!dragging) return;
  const td = event.target.closest("td.tg-cell");
  if (!td) return;
  const r = Number(td.dataset.r);
  const c = Number(td.dataset.c);
  if (r === sel.r1 && c === sel.c1) return;
  sel = { ...sel, r1: r, c1: c };
  paintSelection();
  syncToolbar();
});

window.addEventListener("mouseup", () => {
  dragging = false;
});

table.addEventListener("dblclick", (event) => {
  const td = event.target.closest("td.tg-cell");
  if (!td) return;
  editMode = true;
  td.classList.add("editing");
  td.focus({ preventScroll: true });
  const caret = document.caretRangeFromPoint?.(event.clientX, event.clientY);
  if (caret) {
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(caret);
  } else {
    selectContents(td);
  }
});

table.addEventListener("input", (event) => {
  const td = event.target.closest("td.tg-cell");
  if (!td) return;
  const cell = model.cells[Number(td.dataset.r)]?.[Number(td.dataset.c)];
  if (!cell) return;
  cell.text = td.textContent ?? "";
  cell.marks = marksFromDom(td);
  editMode = true;
  td.classList.add("editing");
  updateCode();
  updateSteps();
  record();
});

table.addEventListener("focusout", (event) => {
  const td = event.target.closest("td.tg-cell");
  if (!td) return;
  td.classList.remove("editing");
});

table.addEventListener("keydown", (event) => {
  const td = event.target.closest("td.tg-cell");
  if (!td) return;
  const r = Number(td.dataset.r);
  const c = Number(td.dataset.c);
  const key = event.key;

  if (key === "Escape") {
    event.preventDefault();
    if (borderMode) setBorderMode(false);
    editMode = false;
    td.classList.remove("editing");
    selectContents(td);
    return;
  }
  if (key === "Tab") {
    event.preventDefault();
    step(event.shiftKey ? -1 : 1);
    return;
  }
  if (key === "Enter") {
    event.preventDefault();
    if (!editMode) {
      editMode = true;
      td.classList.add("editing");
      const range = document.createRange();
      range.selectNodeContents(td);
      range.collapse(false);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    } else {
      editMode = false;
      td.classList.remove("editing");
      moveSelection(1, 0);
    }
    return;
  }
  if (editMode) return;

  if (key.startsWith("Arrow")) {
    event.preventDefault();
    const dr = key === "ArrowDown" ? 1 : key === "ArrowUp" ? -1 : 0;
    const dc = key === "ArrowRight" ? 1 : key === "ArrowLeft" ? -1 : 0;
    moveSelection(dr, dc, event.shiftKey);
    return;
  }
  if (key === "Delete" || key === "Backspace") {
    event.preventDefault();
    clearSelection();
    return;
  }
  if (key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
    editMode = true;
    td.classList.add("editing");
    td.textContent = "";
    cell_setText(r, c, "");
  }
});

function cell_setText(r, c, text) {
  const cell = model.cells[r]?.[c];
  if (!cell) return;
  cell.text = text;
  cell.marks = null;
  updateCode();
  updateSteps();
  record();
}

// Excel-style paste: tab and newline separated blocks fill and grow the grid.
table.addEventListener("paste", (event) => {
  const td = event.target.closest("td.tg-cell");
  if (!td) return;
  const text = event.clipboardData?.getData("text/plain") ?? "";

  // Ctrl+Shift+V: the site asks how the text splits into cells first.
  if ((event.ctrlKey || event.metaKey) && event.shiftKey) {
    event.preventDefault();
    if (!text) return;
    pasteSpecialDialog(text);
    return;
  }

  if (!text.includes("\t") && !text.includes("\n")) return;
  event.preventDefault();

  const rows = text
    .replace(/\r\n?/g, "\n")
    .replace(/\n+$/, "")
    .split("\n")
    .map((line) => line.split("\t"));
  pasteBlock(rows);
});

/** Writes a block of rows into the grid at the selection, growing it as needed. */
function pasteBlock(rows) {
  const a = area();
  const startR = a.top;
  const startC = a.left;

  for (let i = 0; i < rows.length; i++) if (startR + i >= model.rows) addRow(model);
  for (const line of rows) {
    const need = startC + line.length - model.cols;
    for (let i = 0; i < need; i++) addCol(model);
  }
  rows.forEach((line, dr) =>
    line.forEach((value, dc) => {
      const cell = ownerCell(startR + dr, startC + dc);
      if (cell) {
        cell.text = value;
        cell.marks = null;
      }
    }),
  );
  render();
  record();
  say(`Pasted ${rows.length} rows`);
}

// --------------------------------------------------------- paste special

const SEPARATORS = [
  { id: 1, label: "Space", pattern: "[ \\v\\u00A0\\u2028\\u2029]", regex: /[ \v\u00A0\u2028\u2029]/ },
  { id: 4, label: "Tab", pattern: "\\t", regex: /\t/ },
  { id: 2, label: "Comma", pattern: ",", regex: /,/ },
  { id: 3, label: "Semicolon", pattern: ";", regex: /;/ },
  { id: 5, label: "Custom", pattern: "", regex: null },
];

function pasteSpecialDialog(raw) {
  const state = {
    separator: 1,
    custom: "",
    merge: true,
    picks: new Map(),
  };

  const charBox = el("div", { class: "tg-pick" });
  const preview = el("div", { class: "tg-preview" });
  let currentGrid = [];
  const customInput = el("input", {
    type: "text",
    placeholder: "Enter separators...",
    maxlength: "24",
  });
  const mergeBox = el("input", { type: "checkbox", id: "tg-merge-sep" });
  mergeBox.checked = true;

  const separator = () => {
    const found = SEPARATORS.find((entry) => entry.id === state.separator);
    if (!found) return null;
    if (found.id !== 5) return found;
    if (!state.custom) return null;
    const chars = state.custom.replace(/[-\/\\^$*+?.()|[\]{}]/g, "\\$&");
    return { id: 5, label: "Custom", regex: new RegExp(`[${chars}]`) };
  };

  const lines = () => {
    const list = [];
    raw.split(/\n+/).forEach((line) => {
      const text = line.trim();
      if (text) list.push(text);
    });
    return list;
  };

  // The characters that split by default: one pick per run of separators, or
  // every separator when runs are not merged.
  const defaultPicks = (text) => {
    const sep = separator();
    const set = new Set();
    if (!sep) return set;
    for (let i = 0; i < text.length; i++) {
      if (!sep.regex.test(text[i])) continue;
      if (state.merge && i + 1 < text.length && sep.regex.test(text[i + 1])) continue;
      set.add(i);
    }
    return set;
  };

  const cellsOf = (text) => {
    const picks = state.picks.get(text) ?? defaultPicks(text);
    const cells = [];
    let field = "";
    for (let i = 0; i < text.length; i++) {
      if (picks.has(i)) {
        cells.push(field.trim());
        field = "";
        continue;
      }
      field += text[i];
    }
    if (field.trim() || cells.length) cells.push(field.trim());
    return cells.length ? cells : [""];
  };

  const resetPicks = () => {
    state.picks.clear();
    lines().forEach((text) => state.picks.set(text, defaultPicks(text)));
  };

  const rebuild = () => {
    if (state.picks.size === 0) resetPicks();
    const rows = lines();
    charBox.replaceChildren();
    rows.forEach((text, index) => {
      const row = el("div", { class: "tg-pick-line" });
      [...text].forEach((ch, position) => {
        const span = el("span", { text: ch });
        const picks = state.picks.get(text);
        span.classList.toggle("pick", picks?.has(position) ?? false);
        span.addEventListener("mousedown", (event) => {
          event.preventDefault();
          const set = state.picks.get(text);
          if (!set) return;
          if (set.has(position)) set.delete(position);
          else set.add(position);
          rebuild();
        });
        row.append(span);
      });
      charBox.append(row);
      void index;
    });

    const grid = rows.map((text) => cellsOf(text));
    currentGrid = grid;
    const width = Math.max(1, ...grid.map((line) => line.length));
    const previewTable = el("table", { class: "tg-preview-table" });
    for (const line of grid) {
      const tr = el("tr");
      for (let c = 0; c < width; c++) tr.append(el("td", { text: line[c] ?? "" }));
      previewTable.append(tr);
    }
    preview.replaceChildren(previewTable);
    return grid;
  };

  const buttons = SEPARATORS.map((entry) => {
    const button = el("button", {
      type: "button",
      class: "tg-sep-btn" + (entry.id === state.separator ? " checked" : ""),
      text: entry.label,
    });
    button.addEventListener("click", () => {
      state.separator = entry.id;
      for (const other of buttons) other.classList.toggle("checked", other === button);
      customInput.disabled = entry.id !== 5;
      resetPicks();
      rebuild();
    });
    return button;
  });
  customInput.disabled = true;
  customInput.addEventListener("input", () => {
    state.custom = customInput.value;
    resetPicks();
    rebuild();
  });
  mergeBox.addEventListener("change", () => {
    state.merge = mergeBox.checked;
    resetPicks();
    rebuild();
  });

  const body = el(
    "div",
    { class: "tg-paste-special" },
    el(
      "div",
      { class: "tg-sep-panel" },
      el("span", { text: "Separate cells by " }),
      el("div", { class: "tg-sep-group" }, buttons),
      customInput,
      mergeBox,
      el("label", { for: "tg-merge-sep", text: "Merge consecutive separators" }),
    ),
    el("p", { text: "Click on the characters below to split or merge cells:" }),
    charBox,
    el("p", { text: "Table preview:" }),
    preview,
  );

  resetPicks();
  rebuild();

  const { dialog, close } = openDialog({ title: "Paste Special", body, wide: true });
  const ok = dialogButton("OK", true, () => {
    close();
    pasteBlock(currentGrid);
  });
  dialog.append(dialogFoot(dialogButton("Cancel", false, close), ok));
}

table.addEventListener("contextmenu", (event) => {
  const td = event.target.closest("td.tg-cell");
  const colhead = event.target.closest("th.tg-colhead");
  const rowhead = event.target.closest("th.tg-rowhead");
  let items = null;
  if (colhead) {
    const c = Number(colhead.dataset.c);
    setSelection(0, c, model.rows - 1, c);
    items = menuDefs().find((m) => m.label === "Column").items();
  } else if (rowhead) {
    const r = Number(rowhead.dataset.row);
    setSelection(r, 0, r, model.cols - 1);
    items = menuDefs().find((m) => m.label === "Row").items();
  } else if (td) {
    const r = Number(td.dataset.r);
    const c = Number(td.dataset.c);
    if (!(r >= area().top && r <= area().bottom && c >= area().left && c <= area().right)) {
      setSelection(r, c, r, c);
    }
    items = menuDefs().find((m) => m.label === "Cell").items();
  }
  if (!items) return;
  event.preventDefault();
  openMenu(
    null,
    items,
    { left: event.clientX, bottom: event.clientY, top: event.clientY, right: event.clientX },
  );
});

// -------------------------------------------------------- toolbar actions

const ACTIONS = {
  undo,
  redo,
  "align-left": () => setAlign("l"),
  "align-center": () => setAlign("c"),
  "align-right": () => setAlign("r"),
  bold: () => format("b"),
  italic: () => format("i"),
  underline: () => format("u"),
  "borders-all": (event) => {
    if (event.ctrlKey || event.metaKey) setAllBorders(true);
    else setBordersOnSelection(true);
  },
  "borders-none": (event) => {
    if (event.ctrlKey || event.metaKey) setAllBorders(false);
    else setBordersOnSelection(false);
  },
  "borders-edit": () => setBorderMode(!borderMode),
  "border-line-single": () => setBorderLine("single"),
  "border-line-double": () => setBorderLine("double"),
  merge: mergeSel,
  split: splitSel,
  "color-text": (event, target) => {
    event.stopPropagation();
    openPalette(target, "text");
  },
  "color-bg": (event, target) => {
    event.stopPropagation();
    openPalette(target, "bg");
  },
  "color-clear": () => applyColor(null, null),
  copy: copyCode,
  overleaf: openOverleaf,
  insert: insertCode,
  example: loadExample,
  "import-csv": importFileDialog,
};

function openPalette(button, kind) {
  // A second click on the same button closes the palette again.
  const same = paletteFor === button && document.querySelector(".tg-palette");
  closeMenus();
  if (same) return;
  const colors = [
    "#000000",
    "#5d6778",
    "#b3261e",
    "#e8710a",
    "#f9ab00",
    "#188038",
    "#1976d2",
    "#7b1fa2",
    "#ffffff",
    "#fde7e9",
    "#fef7e0",
    "#e6f4ea",
  ];
  const pop = el("div", { class: "tg-menu-pop tg-palette", role: "dialog" });
  pop.style.left = `${Math.round(button.getBoundingClientRect().left)}px`;
  pop.style.top = `${Math.round(button.getBoundingClientRect().bottom + 2)}px`;
  const grid = el("div", { class: "tg-palette-grid" });
  for (const color of colors) {
    const swatch = el("button", {
      type: "button",
      class: "tg-swatch",
      title: color,
      "data-color": color,
    });
    swatch.style.background = color;
    grid.append(swatch);
  }
  pop.append(grid);
  const none = el("button", { type: "button", class: "tg-menu-item", text: "Default" });
  pop.append(none);
  pop.addEventListener("click", (event) => {
    const swatch = event.target.closest("[data-color]");
    if (swatch) {
      // Only the channel that was picked changes; the other one is kept.
      applyColor(
        kind === "text" ? swatch.dataset.color : undefined,
        kind === "bg" ? swatch.dataset.color : undefined,
      );
      closeMenus();
    } else if (event.target === none) {
      applyColor(kind === "text" ? null : undefined, kind === "bg" ? null : undefined);
      closeMenus();
    }
  });
  document.body.append(pop);
  menuPop = pop;
  paletteFor = button;
}

function applyColor(textColor, bgColor) {
  const a = area();
  for (let r = a.top; r <= a.bottom; r++) {
    for (let c = a.left; c <= a.right; c++) {
      const cell = ownerCell(r, c);
      if (!cell) continue;
      if (textColor !== undefined) cell.color = textColor;
      if (bgColor !== undefined) cell.bg = bgColor;
    }
  }
  render();
  record();
}

// Bold / italic / underline act on the text selected inside a cell, so their
// buttons must not take the focus (and the selection) away from the cell.
document.addEventListener(
  "mousedown",
  (event) => {
    if (event.target.closest?.("[data-keep-focus]")) event.preventDefault();
  },
  true,
);

root.addEventListener("click", (event) => {
  const action = event.target.closest("[data-act]");
  if (!action) return;
  if (action.tagName === "A") event.preventDefault();
  ACTIONS[action.dataset.act]?.(event, action);
});

root.addEventListener("keydown", (event) => {
  const mod = event.ctrlKey || event.metaKey;
  if (mod && !event.shiftKey) {
    const key = event.key.toLowerCase();
    if (key === "z") { event.preventDefault(); undo(); return; }
    if (key === "y") { event.preventDefault(); redo(); return; }
    if (key === "b" || key === "i" || key === "u") {
      event.preventDefault();
      format(key);
      return;
    }
    if (key === "a") {
      if (editMode) return;
      const inside = event.target.closest?.("td.tg-cell, th.tg-colhead, th.tg-rowhead, th.tg-corner");
      if (!inside) return;
      event.preventDefault();
      setSelection(0, 0, model.rows - 1, model.cols - 1);
      return;
    }
    if (key === "l" || key === "e" || key === "r") {
      if (editMode) return;
      event.preventDefault();
      alignFromKeyboard(key === "l" ? "l" : key === "e" ? "c" : "r");
      return;
    }
  }
  if (event.key === "Escape" && borderMode) {
    event.preventDefault();
    setBorderMode(false);
    return;
  }
  if (event.key === "Escape" && menuPop) {
    closeMenus();
    return;
  }
  if (menuPop) closeMenus();
});

/** Ctrl+L / Ctrl+E / Ctrl+R: the selection's cells, or its whole columns. */
function alignFromKeyboard(value) {
  if (single()) setAlign(value);
  else setColumnAlign(value);
}

/** The selected block as tab separated text, as a spreadsheet would copy it. */
function selectionText() {
  const a = area();
  const lines = [];
  for (let r = a.top; r <= a.bottom; r++) {
    const fields = [];
    for (let c = a.left; c <= a.right; c++) {
      const cell = model.cells[r][c];
      if (cell.cover === "col" || cell.cover === "both") continue;
      if (cell.cover === "row") {
        fields.push("");
        continue;
      }
      fields.push(cell.text.replace(/\r?\n/g, " "));
      c += Math.max(1, cell.colspan) - 1;
    }
    lines.push(fields.join("\t"));
  }
  return lines.join("\n");
}

// The browser raises copy/cut for Ctrl+C and Ctrl+X, which lets the block be
// written without asking for clipboard permission.
function gridCopy(event, cut) {
  if (editMode) return;
  if (!event.target.closest?.("td.tg-cell, th.tg-colhead, th.tg-rowhead, th.tg-corner")) return;
  const text = selectionText();
  if (!text) return;
  if (event.clipboardData) {
    event.clipboardData.setData("text/plain", text);
    event.preventDefault();
  }
  if (cut) clearSelection();
  say(cut ? "Cut the selected cells" : "Copied the selected cells");
}

root.addEventListener("copy", (event) => gridCopy(event, false));
root.addEventListener("cut", (event) => gridCopy(event, true));

// ----------------------------------------------------------------- options
// The site's "Output options" panel: a header that collapses it (listing what
// is not at its default while collapsed) and groups of choices, each with its
// own hint. The option keys match the site's, and map onto `opts`.

const OPTION_FIELDS = {
  style: "style",
  caption: "captionPos",
  caption_text: "caption",
  label: "captionLabel",
  center: "center",
  landscape: "landscape",
  two_column: "spanBoth",
  scale: "width",
  text_size: "fontSize",
  row_height: "rowSpacing",
  column_gap: "colSpacing",
  split: "splitPages",
  repeat_header: "repeatHeader",
  continued: "continued",
  document: "complete",
  escape: "escape",
  formatting: "layout",
};

const OPTION_INITIAL = {
  style: "standard",
  caption: "none",
  caption_text: "",
  label: "tab:my-table",
  center: true,
  landscape: false,
  two_column: false,
  scale: "natural",
  text_size: "normal",
  row_height: "normal",
  column_gap: "normal",
  split: false,
  repeat_header: false,
  continued: false,
  document: false,
  escape: true,
  formatting: "aligned",
};

// Table labels keep the characters the site allows in a \label.
const LABEL_CHARS = /[a-zA-Z0-9_: -]/;

const OPTIONS_COLLAPSED_KEY = "fastex.tables.options.collapsed";
const OPTION_STORE_PREFIX = "fastex.tables.opt.";

// The site remembers every choice but the style; so does this panel.
function storeOption(key, value) {
  if (key === "style") return;
  try {
    localStorage.setItem(`${OPTION_STORE_PREFIX}${key}`, JSON.stringify(value));
  } catch {
    /* storage blocked: the option stays for this session */
  }
}

function applyStoredOptions() {
  for (const [key, initial] of Object.entries(OPTION_INITIAL)) {
    if (key === "style") continue;
    let stored;
    try {
      const raw = localStorage.getItem(`${OPTION_STORE_PREFIX}${key}`);
      if (raw === null) continue;
      stored = JSON.parse(raw);
    } catch {
      continue;
    }
    if (typeof stored !== typeof initial) continue;
    if (key === "caption_text" || key === "label") {
      if (typeof stored === "string") opts[OPTION_FIELDS[key]] = stored;
      continue;
    }
    opts[OPTION_FIELDS[key]] = stored;
  }
}

let optionsCollapsed = false;
try {
  optionsCollapsed = localStorage.getItem(OPTIONS_COLLAPSED_KEY) === "1";
} catch {
  /* storage blocked: the panel starts open */
}

function optionValues() {
  const values = {};
  for (const [key, field] of Object.entries(OPTION_FIELDS)) values[key] = opts[field];
  return values;
}

function sameOption(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** The hint text of a control for the current values, if it has one. */
function hintText(hint, values, key) {
  if (typeof hint === "function") return hint(values);
  if (hint && typeof hint === "object") return hint[String(Boolean(values[key]))];
  return hint;
}

/** The hints a control contributes: its own, then those of disabled choices. */
function controlHints(control, values) {
  const out = [];
  if (control.type === "choice") {
    const chosen = control.choices.find((choice) => sameOption(choice.value, values[control.key]));
    const own = chosen && chosen.hint !== undefined ? chosen.hint : control.hint;
    const text = hintText(own, values, control.key);
    if (text) out.push(text);
    for (const choice of control.choices) {
      if (choice === chosen || !choice.disabled) continue;
      const denied = choice.disabled(values);
      if (typeof denied === "string") out.push(denied);
    }
  } else if (control.type === "checkbox") {
    const text = hintText(control.hint, values, control.key);
    if (text) out.push(text);
  } else if (control.hint) {
    out.push(control.hint(values));
  }
  return out;
}

/** Text split on backticks: the odd parts are shown as inline code. */
function hintNode(text) {
  const box = el("div", { class: "tg-output-hint" });
  String(text)
    .split("`")
    .forEach((part, index) => {
      if (!part) return;
      box.append(index % 2 ? el("code", { text: part }) : document.createTextNode(part));
    });
  return box;
}

function setOption(key, value) {
  opts[OPTION_FIELDS[key]] = value;
  storeOption(key, value);
  if (key === "style" && value === "booktabs") booktabsBorders();
  updateCode();
  renderOptions();
}

/** Choosing Booktabs gives the table the rules the style expects, as the site does. */
function booktabsBorders() {
  const last = model.rows - 1;
  for (let c = 0; c < model.cols; c++) {
    const head = ownerCell(0, c);
    if (head) head.bd = { t: "single", r: false, b: "single", l: false };
    const foot = ownerCell(last, c);
    if (foot) foot.bd = { t: false, r: false, b: "single", l: false };
  }
  render();
  record();
}

function controlNode(control, values) {
  if (control.type === "checkbox") {
    const denied = Boolean(control.disabled?.(values));
    const input = el("input", { type: "checkbox", id: `tg-opt-${control.key}` });
    input.checked = Boolean(values[control.key]);
    input.disabled = denied;
    input.addEventListener("change", () => setOption(control.key, input.checked));
    return el("label", { class: "tg-output-option" }, input, el("span", { text: control.label }));
  }
  if (control.type === "text") {
    const label = el("label", { class: "tg-output-option tg-output-text" });
    if (control.grow) label.style.flexGrow = String(control.grow);
    const input = el("input", {
      type: "text",
      id: `tg-opt-${control.key}`,
      placeholder: control.placeholder,
      spellcheck: "false",
    });
    input.value = String(values[control.key] ?? "");
    input.addEventListener("input", () => {
      // While typing the value is kept as is; the label is cleaned on blur.
      opts[OPTION_FIELDS[control.key]] = input.value;
      storeOption(control.key, input.value);
      updateCode();
      updateControlHint(control.key);
    });
    input.addEventListener("change", () => {
      const clean = control.clean ? control.clean(input.value) : input.value;
      if (clean !== input.value) input.value = clean;
      opts[OPTION_FIELDS[control.key]] = clean;
      storeOption(control.key, clean);
      updateCode();
      updateControlHint(control.key);
    });
    label.append(el("span", { class: "tg-output-option-label", text: control.label }), input);
    return label;
  }

  const box = el("div", { class: "tg-output-option", role: "radiogroup" });
  if (control.label) {
    const id = `tg-opt-${control.key}-label`;
    box.setAttribute("aria-labelledby", id);
    box.append(el("span", { class: "tg-output-option-label", id, text: control.label }));
  }
  const choices = el("span", { class: "tg-output-choices" });
  const groupOff = Boolean(control.disabled?.(values));
  control.choices.forEach((choice, index) => {
    const denied = groupOff || Boolean(choice.disabled?.(values));
    const input = el("input", {
      type: "radio",
      name: `tg-opt-${control.key}`,
      id: `tg-opt-${control.key}-${index}`,
      value: choice.value,
    });
    input.checked = sameOption(choice.value, values[control.key]);
    input.disabled = denied;
    input.addEventListener("change", () => {
      if (input.checked) setOption(control.key, choice.value);
    });
    choices.append(
      el(
        "label",
        { class: `tg-output-choice${denied ? " disabled" : ""}` },
        input,
        el("span", { text: choice.label }),
      ),
    );
  });
  box.append(choices);
  return box;
}

const OPTION_GROUPS = [
  {
    label: "Style",
    controls: [
      {
        key: "style",
        type: "choice",
        choices: [
          { value: "standard", label: "Standard" },
          {
            value: "booktabs",
            label: "Booktabs (publication style)",
            summary: "booktabs",
            hint:
              "Horizontal rules of varying thickness with space around them, as in journals and books, " +
              "which usually have no vertical lines: any you draw have gaps where they cross the rules. " +
              "Needs `\\usepackage{booktabs}`.",
          },
        ],
      },
    ],
  },
  {
    label: "Caption",
    controls: [
      {
        key: "caption",
        type: "choice",
        choices: [
          {
            value: "none",
            label: "None",
            hint: "A caption numbers the table, and its label lets you refer to it in your text.",
          },
          { value: "above", label: "Above", summary: "caption above" },
          { value: "below", label: "Below", summary: "caption below" },
        ],
      },
      {
        key: "caption_text",
        type: "text",
        label: "Text",
        placeholder: "What the table shows",
        grow: 1,
        newline: true,
        shown: (values) => values.caption !== "none",
      },
      {
        key: "label",
        type: "text",
        label: "Label",
        shown: (values) => values.caption !== "none",
        clean: (text) => Array.from(text).filter((ch) => LABEL_CHARS.test(ch)).join("") || "tab:my-table",
        hint: (values) => `Refer to the table in your text with \`\\ref{${values.label}}\`.`,
      },
    ],
  },
  {
    label: "Placement",
    controls: [
      {
        key: "center",
        type: "checkbox",
        label: "Center horizontally",
        summary: { false: "not centered" },
      },
      {
        key: "landscape",
        type: "checkbox",
        label: "Rotate to a landscape page",
        summary: { true: "landscape" },
        hint: { true: "Puts the table on a page of its own, turned sideways. Needs `\\usepackage{lscape}`." },
      },
      {
        key: "two_column",
        type: "checkbox",
        label: "Span both columns of a two-column document",
        newline: true,
        summary: { true: "spans both columns" },
        disabled: (values) => values.split && "A table split across pages cannot span both columns.",
        hint: {
          true:
            "For a document set in two columns, such as a conference paper: the table is as wide as both (a `table*`), " +
            "and LaTeX puts it at the top of a page.",
        },
      },
    ],
  },
  {
    label: "Width",
    controls: [
      {
        key: "scale",
        type: "choice",
        choices: [
          {
            value: "natural",
            label: "Natural size",
            hint:
              "Columns are as wide as their text. To wrap a column's text, drag the right edge of its header above " +
              "the table (double-click the edge to undo) or right-click the header and choose Set column width.",
          },
          {
            value: "wrap",
            label: "Wrap to text width",
            summary: "wrapped to text width",
            hint:
              "As wide as the text on the page: the columns given a width (or else the one with the longest text) " +
              "wrap their text and share the width that the others leave, in proportion to their widths. Needs " +
              "`\\usepackage{tabularx}`, or `\\usepackage{xltabular}` for a table split across pages.",
          },
          {
            value: "text",
            label: "Scale to text width",
            summary: "scaled to text width",
            disabled: (values) => values.split && "A table split across pages cannot be scaled.",
            hint:
              "Scales the whole table, its text too, to the width of the text on the page. " +
              "Needs `\\usepackage{graphicx}`.",
          },
          {
            value: "column",
            label: "Scale to column width",
            summary: "scaled to column width",
            disabled: (values) =>
              (values.split && "A table split across pages cannot be scaled.") ||
              (values.two_column && !values.split &&
                "A table that spans both columns cannot be scaled to one column."),
            hint:
              "Scales the whole table, its text too, to the width of a column of a two-column document. " +
              "Needs `\\usepackage{graphicx}`.",
          },
        ],
      },
    ],
  },
  {
    label: "Text size",
    controls: [
      {
        key: "text_size",
        type: "choice",
        choices: [
          { value: "normal", label: "Normal" },
          {
            value: "small",
            label: "Small",
            summary: "small text",
            hint: (values) =>
              "A size smaller than the document's text (`\\small`): often enough to make a wide table fit, " +
              "and it keeps the same size in every table, unlike scaling." +
              (values.split && values.caption !== "none"
                ? " The caption of a table split across pages has this size too."
                : ""),
          },
          {
            value: "footnotesize",
            label: "Smaller",
            summary: "smaller text",
            hint: "The size of footnotes (`\\footnotesize`).",
          },
          {
            value: "scriptsize",
            label: "Smallest",
            summary: "smallest text",
            hint:
              "The size of subscripts (`\\scriptsize`): hard to read in print, so better for a table that does " +
              "not fit otherwise.",
          },
        ],
      },
    ],
  },
  {
    label: "Spacing",
    controls: [
      {
        key: "row_height",
        type: "choice",
        label: "Row height",
        choices: [
          { value: "normal", label: "Normal" },
          {
            value: "1.2",
            label: "1.2×",
            summary: "rows 1.2× high",
            hint:
              "Rows 1.2 times as high as usual, which gives their text more room " +
              "(`\\renewcommand{\\arraystretch}{1.2}`).",
          },
          {
            value: "1.5",
            label: "1.5×",
            summary: "rows 1.5× high",
            hint:
              "Rows 1.5 times as high as usual, which gives their text more room " +
              "(`\\renewcommand{\\arraystretch}{1.5}`).",
          },
        ],
      },
      {
        key: "column_gap",
        type: "choice",
        label: "Column gap",
        choices: [
          {
            value: "narrow",
            label: "Narrow",
            summary: "narrow column gaps",
            hint:
              "Half the usual space between columns, which makes a wide table narrower " +
              "(`\\setlength{\\tabcolsep}{3pt}`).",
          },
          { value: "normal", label: "Normal" },
          {
            value: "wide",
            label: "Wide",
            summary: "wide column gaps",
            hint: "Twice the usual space between columns (`\\setlength{\\tabcolsep}{12pt}`).",
          },
        ],
      },
    ],
  },
  {
    label: "Long table",
    controls: [
      {
        key: "split",
        type: "checkbox",
        label: "Split across pages",
        summary: { true: "split across pages" },
        hint: {
          true:
            "The table continues on the next page where it does not fit, and stays where it is in the text. " +
            "Needs `\\usepackage{longtable}`.",
        },
      },
      {
        key: "repeat_header",
        type: "checkbox",
        label: "Repeat the header rows on every page",
        summary: { true: "header repeated" },
        shown: (values) => values.split,
      },
      {
        key: "continued",
        type: "checkbox",
        label: 'Add a "continued from previous page" line',
        summary: { true: "continuation line" },
        shown: (values) => values.split,
      },
    ],
  },
  {
    label: "Code",
    controls: [
      {
        key: "document",
        type: "checkbox",
        label: "Complete document",
        summary: { true: "complete document" },
        hint: {
          true:
            "A whole document with the packages the table needs, ready to compile or to open in an online " +
            "editor such as Overleaf.",
        },
      },
      {
        key: "escape",
        type: "checkbox",
        label: "Escape special characters",
        summary: { false: "LaTeX in cells" },
        hint: {
          true:
            "Characters that LaTeX treats specially, such as `%` `&` `_` `#` `$`, are escaped so that they " +
            "print as typed.",
          false:
            "Cell text goes into the code as it is, so cells can hold LaTeX such as `$x^2$`.",
        },
      },
      {
        key: "formatting",
        type: "choice",
        label: "Layout",
        choices: [
          { value: "aligned", label: "Aligned" },
          {
            value: "compact",
            label: "Compact",
            summary: "compact code",
            hint: "No spaces to line up the columns.",
          },
          {
            value: "smart",
            label: "Smart",
            summary: "smart layout",
            hint: "Aligned, with long rows aligned apart and wrapped.",
          },
        ],
      },
    ],
  },
];

/** The collapsed header's summary: what is no longer at its default. */
function optionsSummary(values) {
  const parts = [];
  for (const group of OPTION_GROUPS) {
    for (const control of group.controls) {
      if (control.type === "text") continue;
      if (control.shown && !control.shown(values)) continue;
      if (control.disabled && control.disabled(values)) continue;
      if (control.type === "checkbox") {
        const on = Boolean(values[control.key]);
        if (on === Boolean(OPTION_INITIAL[control.key])) continue;
        const summary = control.summary?.[String(on)];
        if (summary) parts.push(summary);
        continue;
      }
      const chosen = control.choices.find((choice) => sameOption(choice.value, values[control.key]));
      if (!chosen || sameOption(chosen.value, OPTION_INITIAL[control.key])) continue;
      if (chosen.disabled && chosen.disabled(values)) continue;
      const summary = chosen.summary !== undefined ? chosen.summary : chosen.label;
      if (summary) parts.push(summary);
    }
  }
  return parts.join(" · ");
}

/** Whether every option is at its default (the reset button hides then). */
function optionsAtDefaults(values) {
  return Object.entries(OPTION_INITIAL).every(([key, value]) =>
    sameOption(values[key], value),
  );
}

/** Rebuilds the hint of a control in place, without touching its input. */
function updateControlHint(key) {
  const node = optionHintNodes.get(key);
  if (!node) return;
  const control = OPTION_GROUPS.flatMap((group) => group.controls).find((c) => c.key === key);
  if (!control) return;
  const values = optionValues();
  const text = hintText(control.hint, values, key);
  const parent = node.parentNode;
  if (!parent) return;
  if (!text) {
    node.remove();
    return;
  }
  const fresh = hintNode(text);
  parent.replaceChild(fresh, node);
  optionHintNodes.set(key, fresh);
}

const optionHintNodes = new Map();

function renderOptions() {
  const values = optionValues();
  optionHintNodes.clear();
  optionsPanel.classList.toggle("collapsed", optionsCollapsed);

  const head = el("div", { class: "tg-output-head" });
  const summary = optionsSummary(values);
  const toggle = el(
    "button",
    {
      type: "button",
      class: "tg-output-toggle",
      "aria-expanded": String(!optionsCollapsed),
    },
    el("b", { class: "tg-caret" }),
    el("span", { text: "Output options" }),
    optionsCollapsed && summary
      ? el("span", { class: "tg-output-summary", text: summary })
      : null,
  );
  toggle.addEventListener("click", () => {
    optionsCollapsed = !optionsCollapsed;
    try {
      localStorage.setItem(OPTIONS_COLLAPSED_KEY, optionsCollapsed ? "1" : "0");
    } catch {
      /* storage blocked: collapsing still works for this session */
    }
    renderOptions();
  });
  head.append(toggle);
  if (!optionsCollapsed && !optionsAtDefaults(values)) {
    const reset = el("button", {
      type: "button",
      class: "tg-output-reset",
      text: "Reset to defaults",
    });
    reset.addEventListener("click", () => {
      for (const [key, value] of Object.entries(OPTION_INITIAL)) {
        opts[OPTION_FIELDS[key]] = value;
        storeOption(key, value);
      }
      updateCode();
      renderOptions();
    });
    head.append(reset);
  }
  optionsPanel.replaceChildren(head);
  if (optionsCollapsed) return;

  const groups = el("div", { class: "tg-output-groups" });
  for (const group of OPTION_GROUPS) {
    const controls = group.controls.filter((control) => !control.shown || control.shown(values));
    if (!controls.length) continue;
    const box = el("div", { class: "tg-output-controls" });
    const hints = [];
    for (const control of controls) {
      if (control.newline) box.append(el("span", { class: "tg-output-break" }));
      box.append(controlNode(control, values));
      // A control's own hint is the first one it contributes; it is the one
      // that has to follow the text typed into its field.
      controlHints(control, values).forEach((text, index) => {
        hints.push({ text, key: index === 0 ? control.key : null });
      });
    }
    const seen = new Set();
    for (const hint of hints) {
      if (!hint.text || seen.has(hint.text)) continue;
      seen.add(hint.text);
      const node = hintNode(hint.text);
      if (hint.key) optionHintNodes.set(hint.key, node);
      box.append(node);
    }
    groups.append(
      el(
        "div",
        { class: "tg-output-group", role: "group" },
        el("div", { class: "tg-output-group-label", text: group.label }),
        box,
      ),
    );
  }
  optionsPanel.append(groups);
}

function buildOptions() {
  renderOptions();
}

// ------------------------------------------------------------------ shell

const { guide } = createGuide({ el, openExternal });

const page = el(
  "div",
  { class: "tg-page" },
  menubar,
  toolbar,
  el("div", { class: "tg-surface" }, gridArea, steps),
  result,
  codeBox,
  optionsPanel,
  guide,
);

root.replaceChildren(page, toast);
root.addEventListener("click", (event) => {
  const add = event.target.closest(".tg-add");
  if (!add) return;
  if (add === addColBtn) {
    addCol(model);
    commit();
  } else {
    addRow(model);
    commit();
  }
});

codeBox.addEventListener("dblclick", () => {
  const range = document.createRange();
  range.selectNodeContents(codeSrc);
  const selection = getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
});

applyStoredOptions();
buildOptions();
render();

window.fastexTabs?.onShow("tables", () => {
  if (!single()) return;
  // Selecting a cell scrolls its range into view, which would push the page
  // menu and toolbar off the top when the panel was just made visible.
  const top = root.scrollTop;
  focusCell(area().top, area().left, true);
  root.scrollTop = top;
});
