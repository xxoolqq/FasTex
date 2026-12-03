// The inline name field: one row of the files tree that turns into an input,
// either under a folder (a new file or folder goes there) or over the row
// being renamed. It owns its markup, placement, validation and key handling.

import { validPath } from "./path.ts";

export interface NameRequest {
  /** The name the field starts with. */
  start: string;
  /** The row it belongs to; "" puts it at the end of the list. */
  anchor: string;
  /** The anchor itself is renamed, so the field takes that row's place. */
  replace: boolean;
}

export class NameField {
  readonly row: HTMLLIElement;
  private form: HTMLFormElement;
  private input: HTMLInputElement;
  private list: HTMLElement | null = null;
  private request: NameRequest | null = null;
  private settle: ((name: string | null) => void) | null = null;

  constructor() {
    const row = document.createElement("li");
    row.className = "phx-tree-name-row";
    row.hidden = true;
    row.setAttribute("role", "treeitem");
    row.innerHTML =
      `<form class="phx-tree-name" hidden>` +
      `<input type="text" name="name" required spellcheck="false" autocorrect="off" autocapitalize="none" aria-label="File name">` +
      `</form>`;
    this.row = row;
    this.form = row.querySelector<HTMLFormElement>("form")!;
    this.input = this.form.querySelector<HTMLInputElement>("input")!;
  }

  /** Put the field where it belongs; the list is rebuilt on every repaint. */
  place(list: HTMLElement): void {
    this.list = list;
    const request = this.request;
    if (!request) {
      this.row.remove();
      return;
    }
    this.row.hidden = false;
    const target = request.anchor ? findRow(list, request.anchor) : undefined;
    // (a rename replaces that row, so it keeps the row's own depth)
    const level = target ? Number(target.getAttribute("aria-level") ?? "1") : 1;
    const depth = target ? Math.max(0, level - (request.replace ? 1 : 0)) : 0;
    this.row.style.setProperty("--fx-tree-depth", String(depth));
    this.row.setAttribute("aria-level", String(depth + 1));
    if (target && request.replace) target.hidden = true;
    if (target) target.after(this.row);
    else list.append(this.row);
  }

  /** Show the field, repainting the list first so `place` can find its row. */
  ask(request: NameRequest, repaint: () => void): Promise<string | null> {
    this.close();
    this.request = request;
    repaint();
    this.form.hidden = false;
    this.row.hidden = false;
    this.input.value = request.start;
    this.input.setCustomValidity("");
    // (a rename names the item: no path separators. An empty pattern attribute
    // is not "no pattern" — Chromium requires the value to match "", so drop it)
    if (request.replace) this.input.setAttribute("pattern", "[^/\\\\]+");
    else this.input.removeAttribute("pattern");
    this.input.placeholder = "chapter.tex";
    this.input.focus();
    this.input.select();
    this.form.onsubmit = (e) => (e.preventDefault(), this.finish(true));
    this.input.oninput = () => this.input.setCustomValidity("");
    this.input.onkeydown = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        // (an IME uses Enter to confirm the composition, not to submit)
        if (e.isComposing || e.keyCode === 229) return;
        this.finish(true);
      }
      if (e.key === "Escape") this.finish(false);
    };
    // (leaving the field keeps the name; after the click that left it is done, not in it)
    this.input.onblur = () => void setTimeout(() => this.finish(true));
    return new Promise((resolve) => (this.settle = resolve));
  }

  /** Drop a pending request without an answer (the project changed). */
  close(): void {
    if (!this.settle) return;
    this.settle(null);
    this.release();
  }

  private finish(ok: boolean): void {
    if (!this.settle) return;
    const value = this.input.value.trim().replace(/^\/+|\/+$/g, "");
    if (ok) {
      // (a rename names the item, it does not move it into another folder)
      if (this.request?.replace && (value.includes("/") || value.includes("\\"))) {
        this.input.setCustomValidity("名称不能包含 / 或 \\");
        this.input.focus();
        this.input.reportValidity();
        return;
      }
      if (!this.form.reportValidity()) {
        this.input.focus();
        return;
      }
    }
    const settle = this.settle;
    const request = this.request;
    this.release();
    // (a cancelled rename gives the original row back)
    if (request?.replace && request.anchor && this.list) {
      const row = findRow(this.list, request.anchor);
      if (row) row.hidden = false;
    }
    settle(ok && validPath(value) ? value : null);
  }

  private release(): void {
    this.settle = null;
    this.request = null;
    this.form.onsubmit = null;
    this.input.onblur = null;
    this.input.oninput = null;
    this.input.onkeydown = null;
    this.form.hidden = true;
    this.row.hidden = true;
    this.row.remove();
  }
}

function findRow(list: HTMLElement, path: string): HTMLElement | undefined {
  return [...list.querySelectorAll<HTMLElement>("li[data-path]")].find((row) => row.dataset.path === path);
}
