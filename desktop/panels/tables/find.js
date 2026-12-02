// Find and replace over the grid's cells: a panel at the bottom of the
// window, matching each cell's text (optionally as a regular expression) and
// selecting what it lands on.
//
// Split out of latex-tables.js: the row/column walk is passed in (cellAt,
// setSelection), as are the undo record, the redraw and the toast.

import { model } from "./state.js";

export function createFindReplace({ el, cellAt, setSelection, record, render, say }) {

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

  return { open: openFindReplace };
}
