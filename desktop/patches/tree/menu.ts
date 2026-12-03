// The files tree's right-click menu: one fixed-position popup, placed where it
// fits, closed by the next click, wheel, Escape, or the window losing focus.
// It knows nothing about files — callers hand it rows to draw.

export interface MenuItem {
  label: string;
  run?: () => void;
  disabled?: boolean;
}

/** A row that is only a divider. */
export const SEPARATOR = "-";

export class PopupMenu {
  private el: HTMLElement | null = null;
  private stop: (() => void) | null = null;

  /** Show `items` with its top-left at (x, y), clamped to the viewport. */
  open(x: number, y: number, items: MenuItem[]): void {
    this.close();
    const menu = document.createElement("div");
    menu.className = "fx-ctx";
    menu.setAttribute("role", "menu");
    for (const item of items) {
      if (item.label === SEPARATOR) {
        menu.append(Object.assign(document.createElement("div"), { className: "fx-ctx-sep" }));
        continue;
      }
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("role", "menuitem");
      button.textContent = item.label;
      if (item.disabled) button.disabled = true;
      button.onclick = () => {
        this.close();
        item.run?.();
      };
      menu.append(button);
    }
    // (off-screen first, then placed where it fits)
    menu.style.visibility = "hidden";
    document.body.append(menu);
    const box = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(4, Math.min(x, innerWidth - box.width - 4))}px`;
    menu.style.top = `${Math.max(4, Math.min(y, innerHeight - box.height - 4))}px`;
    menu.style.visibility = "";
    this.el = menu;
    this.watch();
  }

  close(): void {
    this.el?.remove();
    this.el = null;
    // (a clicked item hands Escape back to the inline name field)
    this.stop?.();
    this.stop = null;
  }

  private watch(): void {
    const dismiss = (e: Event) => {
      if (e instanceof MouseEvent && this.el?.contains(e.target as Node)) return;
      this.close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      this.close();
    };
    const onBlur = () => this.close();
    document.addEventListener("mousedown", dismiss, true);
    document.addEventListener("wheel", dismiss, true);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", onBlur);
    this.stop = () => {
      document.removeEventListener("mousedown", dismiss, true);
      document.removeEventListener("wheel", dismiss, true);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", onBlur);
    };
  }
}
