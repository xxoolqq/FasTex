// The table designer's dialogs: new table, paste data, import LaTeX, import a
// CSV/Excel file, and the quick-help sheet. One shell (openDialog) with a
// footer of buttons, the site's own wording.
//
// Split out of latex-tables.js: the grid operations it ends with are handed in
// (applyParsed, resetTable, setSelection) along with the undo record, the
// redraw, the toast, and the two elements it inserts around (root, result).

import { model } from "./state.js";
import { openWorkbook } from "./xlsx-import.js";
import { parseCsv, parseDelimited, parseLatexTable } from "./parse.js";

export function createDialogs({ el, applyParsed, resetTable, setSelection, record, render, say, root, result }) {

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

  return { newTable: newTableDialog, pasteTable: pasteTableDialog, importLatex: importLatexDialog, importFile: importFileDialog, help: showHelp, open: openDialog };
}
