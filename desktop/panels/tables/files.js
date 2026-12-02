// The panel's files: autosave to localStorage, the recent-tables list it fills,
// and CSV export.
//
// Split out of latex-tables.js: the grid it reads and writes comes from
// state.js, and everything that changes the table is handed in (applyParsed,
// setSelection, render, record, rebuildOptions), along with the toast and the
// downloader.
//
// `scheduleAutosave` is exported on its own: the undo history calls it after
// every change, which keeps that direction of the dependency one-way.

import { emptyCell } from "./table-model.js";
import { model, opts } from "./state.js";

let pending = null;

/** Called by the undo history after every change (see record()). */
export function scheduleAutosave() {
  pending?.();
}

export function createFiles({ say, download, setSelection, render, record, rebuildOptions, applyBooktabs }) {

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
      rebuildOptions();
      // Booktabs draws the rules with top/mid/bottomrule; the panel does this
      // when the style is picked, so a restored table needs it too.
      if (opts.style === "booktabs") applyBooktabs?.();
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

  pending = autoSave;
  return { readRecent, recentMenuItems, loadTableFile, csvText, downloadCsv };
}
