// The table designer's shared state: the grid being edited and the output
// options that shape the generated code.
//
// Both are single objects mutated in place (cells, spans, borders; option
// keys), so a module that imports one always sees the current value. Selection
// and edit mode are not here: they belong to the grid's own events, in
// latex-tables.js.

import { createModel } from "./table-model.js";

/** The table: `rows × cols` cells that may span, each with text, marks, borders. */
export const model = createModel(3, 3);

/** What the generated LaTeX looks like (see options.js for the panel). */
export const opts = {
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
