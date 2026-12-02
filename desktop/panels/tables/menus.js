// The table designer's menu bar: what the menus are called, what each item
// says, which icon and shortcut it shows, and in what order. No grid logic and
// no closures over panel state: an item names its command, and the panel
// resolves that name (see MENU_ACTIONS in latex-tables.js).
//
// An item is one of
//   "-"                                        a separator
//   { label, icon?, key?, keepFocus?,          a command: `run` names an action
//     run, disabled? }                         `disabled` names a flag
//   { label, icon?, list }                     a submenu: `list` names a builder
//   { label, icon?, panel }                    a popover built by `panel`
//
// `icon` is a name, or { flag, on, off } for an icon that follows a flag.

/** The menus, in bar order. */
export const MENUS = [
  {
    label: "File",
    items: [
      { label: "New table...", icon: "file-alt", run: "file.newTable" },
      { label: "Recent tables...", icon: "time", list: "recent" },
      "-",
      { label: "Import CSV or Excel file...", icon: "signin", run: "file.importFile" },
      { label: "Paste table data...", icon: "paste", run: "file.paste" },
      { label: "Import LaTeX code...", icon: "code", run: "file.importLatex" },
      "-",
      { label: "Download as CSV", icon: "download-alt", run: "file.exportCsv" },
      "-",
      { label: "Load example table", icon: "lightbulb", run: "file.example" },
    ],
  },
  {
    label: "Edit",
    items: [
      { label: "Undo", icon: "rotate-left", key: "Ctrl+Z", disabled: "canUndo", run: "edit.undo" },
      { label: "Redo", icon: "rotate-right", key: "Ctrl+Y", disabled: "canRedo", run: "edit.redo" },
      "-",
      { label: "Find and replace...", icon: "search", run: "edit.find" },
      "-",
      { label: "Format numbers", icon: "menu-number-format", panel: "numberFormat" },
      "-",
      {
        label: "Autosave table locally",
        icon: { flag: "autosave", on: "check", off: "check-minus" },
        run: "edit.autosave",
      },
    ],
  },
  {
    label: "Table",
    items: [
      { label: "Set size", icon: "resize-full", panel: "sizeChooser" },
      "-",
      { label: "Clear table", icon: "circle-blank", run: "table.clear" },
      { label: "Clear formatting", icon: "check-minus", run: "table.clearFormatting" },
      "-",
      { label: "Transpose table", icon: "rotate-right", run: "table.transpose" },
      "-",
      { label: "Add all borders", icon: "menu-all-borders", run: "table.bordersAll" },
      { label: "Add vertical borders", icon: "menu-vertical-borders", run: "table.bordersVertical" },
      { label: "Add horizontal borders", icon: "menu-horizontal-borders", run: "table.bordersHorizontal" },
      { label: "Remove all borders", icon: "menu-no-borders", run: "table.bordersNone" },
    ],
  },
  {
    label: "Column",
    items: [
      { label: "Text align", icon: "align-left", list: "textAlign" },
      "-",
      { label: "Insert to the left", icon: "arrow-left", run: "col.insertLeft" },
      { label: "Insert to the right", icon: "arrow-right", run: "col.insertRight" },
      "-",
      { label: "Remove", icon: "trash", run: "col.remove" },
      "-",
      { label: "Move column left", icon: "double-angle-left", run: "col.moveLeft" },
      { label: "Move column right", icon: "double-angle-right", run: "col.moveRight" },
      "-",
      { label: "Sort rows ascending", icon: "sort-by-attributes", run: "col.sortAsc" },
      { label: "Sort rows descending", icon: "sort-by-attributes-alt", run: "col.sortDesc" },
    ],
  },
  {
    label: "Row",
    items: [
      { label: "Insert above", icon: "arrow-up", run: "row.insertAbove" },
      { label: "Insert below", icon: "arrow-down", run: "row.insertBelow" },
      { label: "Remove", icon: "trash", run: "row.remove" },
      "-",
      { label: "Move row up", icon: "arrow-up", run: "row.moveUp" },
      { label: "Move row down", icon: "arrow-down", run: "row.moveDown" },
    ],
  },
  {
    label: "Cell",
    items: [
      { label: "Merge cells", icon: "table", disabled: "singleCell", run: "cell.merge" },
      { label: "Split cell", icon: "resize-full", disabled: "noSpan", run: "cell.split" },
      "-",
      { label: "Bold", icon: "bold", key: "Ctrl+B", keepFocus: true, run: "cell.bold" },
      { label: "Italic", icon: "italic", key: "Ctrl+I", keepFocus: true, run: "cell.italic" },
      { label: "Underline", icon: "underline", key: "Ctrl+U", keepFocus: true, run: "cell.underline" },
    ],
  },
  {
    label: "Help",
    items: [
      { label: "Quick help", icon: "question-sign", run: "help.quick" },
      { label: "Documentation", icon: "book", run: "help.docs" },
      { label: "Guides", icon: "file-text-alt", run: "help.guides" },
      { label: "LaTeX tables cheat sheet", icon: "list-alt", run: "help.cheatsheet" },
      { label: "Changelog", icon: "bullhorn", run: "help.changelog" },
      "-",
      { label: "Contact with us", icon: "envelope", run: "help.contact" },
    ],
  },
];

/**
 * Every name the structure refers to, by kind: what the panel must supply.
 * Used by the resolver below (a missing name throws) and by
 * scripts/check/verify-app.mjs (nothing may be defined and unused).
 */
export function menuNames() {
  const names = { actions: new Set(), flags: new Set(), lists: new Set(), panels: new Set() };
  const walk = (items) => {
    for (const entry of items) {
      if (entry === "-") continue;
      if (entry.run) names.actions.add(entry.run);
      if (entry.disabled) names.flags.add(entry.disabled);
      if (entry.list) names.lists.add(entry.list);
      if (entry.panel) names.panels.add(entry.panel);
      if (entry.icon && typeof entry.icon === "object") names.flags.add(entry.icon.flag);
    }
  };
  for (const menu of MENUS) walk(menu.items);
  return Object.fromEntries(Object.entries(names).map(([kind, set]) => [kind, [...set]]));
}

/**
 * Turns the structure above into the shape `openMenu`/`popoverFor` expect,
 * using `ctx`:
 *   action(id) -> () => void      flag(id) -> () => boolean
 *   list(id)   -> () => item[]    panel(id) -> () => Node
 *
 * A dynamic list may return items that already carry functions (the recent
 * tables do), so an id that is already a function passes through unchanged.
 */
export function menuDefs(ctx) {
  const missing = [];
  const take = (kind, id) => {
    const value = ctx[kind](id);
    if (!value) missing.push(`${kind}:${id}`);
    return value;
  };

  const resolve = (items) =>
    items
      .map((entry) => {
        if (entry === "-") return "-";
        const item = { label: entry.label };
        const icon = entry.icon;
        if (typeof icon === "string") item.icon = icon;
        else if (icon) {
          const on = take("flag", icon.flag);
          item.icon = on && on() ? icon.on : icon.off;
        }
        if (entry.key) item.key = entry.key;
        if (entry.keepFocus) item.keepFocus = true;
        if (entry.run) item.run = take("action", entry.run);
        if (typeof entry.disabled === "boolean") item.disabled = entry.disabled;
        else if (entry.disabled) item.disabled = take("flag", entry.disabled)?.() ?? true;
        if (entry.list) {
          const build = take("list", entry.list);
          item.items = () => resolve(build());
        }
        if (entry.panel) item.menu = take("panel", entry.panel);
        return item;
      })
      .filter(Boolean);

  if (missing.length) {
    throw new Error(`table menus: no handler for ${[...new Set(missing)].join(", ")}`);
  }
  return MENUS.map((menu) => ({ label: menu.label, items: () => resolve(menu.items) }));
}
