// The LaTeX table being designed: a rows x cols grid of cells that may span,
// plus the options that shape the generated code.
//
// Free of DOM so the generator can be exercised on its own:
//   node -e "import('./desktop/panels/tables/table-model.js').then(m => console.log(m.toLatex(m.createModel(2,2), {})))"

/** A cell hidden behind a neighbour's span. */
const COL = "col";
const ROW = "row";
const BOTH = "both";

export function emptyCell(text = "") {
  return {
    text,
    // Bold/italic/underline ranges over `text`, as { start, end, s } where s
    // is "b", "i" or "u". Null when the cell is not formatted.
    marks: null,
    colspan: 1,
    rowspan: 1,
    cover: null,
    align: null, // null = the column's alignment
    valign: null, // null = middle, else "t" | "b"
    color: null, // text colour, #rrggbb
    bg: null, // cell background, #rrggbb
    bd: null, // { t, r, b, l } drawn rules, absent means no rules
  };
}

export function createModel(rows = 3, cols = 3) {
  return {
    rows,
    cols,
    cells: Array.from({ length: rows }, () =>
      Array.from({ length: cols }, () => emptyCell()),
    ),
    aligns: Array.from({ length: cols }, () => "l"),
  };
}

/** The span owner for (r, c), or null when nothing lives there. */
export function ownerOf(model, r, c) {
  if (!model.cells[r]?.[c]) return null;
  if (!model.cells[r][c].cover) return { r, c };
  for (let rr = r; rr >= 0; rr--) {
    for (let cc = c; cc >= 0; cc--) {
      const cell = model.cells[rr][cc];
      if (cell.cover) continue;
      if (rr + cell.rowspan > r && cc + cell.colspan > c) return { r: rr, c: cc };
    }
  }
  return null;
}

/** Splits the span owned by (r, c); the cells it covered become empty. */
export function splitAt(model, r, c) {
  const cell = model.cells[r]?.[c];
  if (!cell || cell.cover) return model;
  const { colspan, rowspan } = cell;
  if (colspan === 1 && rowspan === 1) return model;
  cell.colspan = 1;
  cell.rowspan = 1;
  for (let rr = r; rr < r + rowspan; rr++) {
    for (let cc = c; cc < c + colspan; cc++) {
      if (rr === r && cc === c) continue;
      model.cells[rr][cc] = emptyCell();
    }
  }
  return model;
}

/**
 * Merges the rectangle into one cell.
 *
 * Spans overlapping the rectangle are split first: LaTeX cannot express a
 * span nested inside another one. Text elsewhere in the rectangle is dropped.
 */
export function merge(model, r0, c0, r1, c1) {
  const top = Math.min(r0, r1);
  const bottom = Math.max(r0, r1);
  const left = Math.min(c0, c1);
  const right = Math.max(c0, c1);
  if (top === bottom && left === right) return model;
  if (bottom >= model.rows || right >= model.cols) return model;

  const seen = new Set();
  for (let r = top; r <= bottom; r++) {
    for (let c = left; c <= right; c++) {
      const owner = ownerOf(model, r, c);
      if (!owner) continue;
      const key = `${owner.r}:${owner.c}`;
      if (seen.has(key)) continue;
      seen.add(key);
      splitAt(model, owner.r, owner.c);
    }
  }

  const owner = model.cells[top][left];
  owner.colspan = right - left + 1;
  owner.rowspan = bottom - top + 1;
  for (let r = top; r <= bottom; r++) {
    for (let c = left; c <= right; c++) {
      if (r === top && c === left) continue;
      const col = c > left;
      const row = r > top;
      model.cells[r][c] = {
        ...emptyCell(),
        cover: col && row ? BOTH : col ? COL : ROW,
      };
    }
  }
  return model;
}

/** Grows spans that cross `index`, so an inserted line does not bisect them. */
function stretchRows(model, index) {
  for (let r = 0; r < index; r++) {
    for (let c = 0; c < model.cols; c++) {
      const cell = model.cells[r][c];
      if (cell.cover || cell.rowspan === 1) continue;
      if (r + cell.rowspan > index) cell.rowspan += 1;
    }
  }
}

function stretchCols(model, index) {
  for (let r = 0; r < model.rows; r++) {
    for (let c = 0; c < index; c++) {
      const cell = model.cells[r][c];
      if (cell.cover || cell.colspan === 1) continue;
      if (c + cell.colspan > index) cell.colspan += 1;
    }
  }
}

export function addRow(model, at = model.rows) {
  const index = Math.max(0, Math.min(at, model.rows));
  stretchRows(model, index);
  model.cells.splice(
    index,
    0,
    Array.from({ length: model.cols }, () => emptyCell()),
  );
  model.rows += 1;
  return model;
}

export function addCol(model, at = model.cols) {
  const index = Math.max(0, Math.min(at, model.cols));
  stretchCols(model, index);
  for (let r = 0; r < model.rows; r++) model.cells[r].splice(index, 0, emptyCell());
  model.cols += 1;
  model.aligns.splice(index, 0, "l");
  return model;
}

export function removeRow(model, at) {
  if (model.rows <= 1) return model;
  for (let c = 0; c < model.cols; c++) {
    const owner = ownerOf(model, at, c);
    if (owner) splitAt(model, owner.r, owner.c);
  }
  model.cells.splice(at, 1);
  model.rows -= 1;
  return model;
}

export function removeCol(model, at) {
  if (model.cols <= 1) return model;
  for (let r = 0; r < model.rows; r++) {
    const owner = ownerOf(model, r, at);
    if (owner) splitAt(model, owner.r, owner.c);
  }
  for (let r = 0; r < model.rows; r++) model.cells[r].splice(at, 1);
  model.cols -= 1;
  model.aligns.splice(at, 1);
  return model;
}

/** Swaps two rows; spans move with their owner row. */
export function moveRow(model, from, to) {
  if (to < 0 || to >= model.rows || from === to) return model;
  for (let c = 0; c < model.cols; c++) {
    const a = ownerOf(model, from, c);
    if (a) splitAt(model, a.r, a.c);
  }
  const [row] = model.cells.splice(from, 1);
  model.cells.splice(to, 0, row);
  return model;
}

export function moveCol(model, from, to) {
  if (to < 0 || to >= model.cols || from === to) return model;
  for (let r = 0; r < model.rows; r++) {
    const a = ownerOf(model, r, from);
    if (a) splitAt(model, a.r, a.c);
  }
  for (let r = 0; r < model.rows; r++) {
    const [cell] = model.cells[r].splice(from, 1);
    model.cells[r].splice(to, 0, cell);
  }
  const [align] = model.aligns.splice(from, 1);
  model.aligns.splice(to, 0, align);
  return model;
}

/** Sorts every row but the first by the text of column `col`. */
export function sortRows(model, col, descending = false) {
  for (let r = 0; r < model.rows; r++) {
    for (let c = 0; c < model.cols; c++) {
      const owner = ownerOf(model, r, c);
      if (owner) splitAt(model, owner.r, owner.c);
    }
  }
  const head = model.cells[0];
  const rest = model.cells.slice(1);
  rest.sort((a, b) => {
    const x = a[col]?.text ?? "";
    const y = b[col]?.text ?? "";
    const nx = Number.parseFloat(x);
    const ny = Number.parseFloat(y);
    const cmp =
      Number.isFinite(nx) && Number.isFinite(ny)
        ? nx - ny
        : x.localeCompare(y, undefined, { numeric: true });
    return descending ? -cmp : cmp;
  });
  model.cells = [head, ...rest];
  return model;
}

const SPECIAL = {
  "\\": "\\textbackslash{}",
  "&": "\\&",
  "%": "\\%",
  $: "\\$",
  "#": "\\#",
  _: "\\_",
  "{": "\\{",
  "}": "\\}",
  "~": "\\textasciitilde{}",
  "^": "\\textasciicircum{}",
};

export function escapeLatex(text) {
  return text.replace(/[\\&%$#_{}~^]/g, (ch) => SPECIAL[ch]);
}

export const STYLES = ["standard", "booktabs", "none"];

function rulesFor(style, rows) {
  if (style === "booktabs") {
    return { open: "\\toprule", head: "\\midrule", close: "\\bottomrule", after: null };
  }
  if (style === "none") return { open: null, head: null, close: null, after: null };
  // Standard: a rule above the table and after every row.
  return { open: "\\hline", head: null, close: null, after: "\\hline" };
}

function columnSpec(model, options) {
  const aligns = Array.from({ length: model.cols }, (_, c) => model.aligns[c] ?? "l");
  const wrapCol = options.width === "wrap" ? wrapColumn(model) : -1;
  // Booktabs tables are drawn without bars of their own; the site trims the
  // outer padding of the columns instead (\begin{tabular}{@{}...@{}}).
  let spec = "";
  if (options.style === "booktabs" && !verticalStyle(model, 0)) spec += "@{}";
  for (let c = 0; c < model.cols; c++) {
    spec += VERTICAL_CODE[verticalStyle(model, c)];
    if (c === wrapCol) {
      const prefix =
        aligns[c] === "c"
          ? "\\centering"
          : aligns[c] === "r"
            ? "\\raggedleft"
            : "\\raggedright";
      spec += `>{${prefix}\\arraybackslash}X`;
    } else {
      spec += aligns[c];
    }
  }
  spec += VERTICAL_CODE[verticalStyle(model, model.cols)];
  if (options.style === "booktabs" && !verticalStyle(model, model.cols)) spec += "@{}";
  return spec;
}

/** The column whose text wraps under "Wrap to text width": the widest one. */
function wrapColumn(model) {
  let best = -1;
  let longest = 0;
  for (let c = 0; c < model.cols; c++) {
    let length = 0;
    for (let r = 0; r < model.rows; r++) {
      const cell = model.cells[r][c];
      if (cell.cover) continue;
      length += String(cell.text ?? "").length;
    }
    if (length > longest) {
      longest = length;
      best = c;
    }
  }
  return best;
}

function hex(value) {
  return value.replace("#", "").toUpperCase();
}

// Inline styling a cell can carry: bold, italic, underline.
const INLINE_COMMAND = { b: "\\textbf{", i: "\\textit{", u: "\\underline{" };

/**
 * Splits a cell's text into runs that share the same inline styling, so both
 * the grid and the generated code can be built from one description.
 */
export function inlineRuns(cell) {
  const text = String(cell?.text ?? "");
  const marks = Array.isArray(cell?.marks) ? cell.marks : [];
  const bounds = new Set([0, text.length]);
  for (const mark of marks) {
    if (!mark || !INLINE_COMMAND[mark.s]) continue;
    const start = Math.max(0, Math.min(text.length, mark.start));
    const end = Math.max(0, Math.min(text.length, mark.end));
    if (start >= end) continue;
    bounds.add(start);
    bounds.add(end);
  }
  const edges = [...bounds].sort((a, b) => a - b);
  const runs = [];
  for (let i = 0; i < edges.length - 1; i++) {
    const start = edges[i];
    const end = edges[i + 1];
    if (start === end) continue;
    const style = { b: false, i: false, u: false };
    for (const mark of marks) {
      if (!mark || !INLINE_COMMAND[mark.s]) continue;
      if (mark.start <= start && mark.end >= end) style[mark.s] = true;
    }
    runs.push({ text: text.slice(start, end), ...style });
  }
  return runs;
}

/** The LaTeX for one styled cell, with inline commands nesting outwards. */
function inlineLatex(runs, escape) {
  return runs
    .map((run) => {
      let part = escape
        ? escapeLatex(run.text.replace(/\r?\n/g, " "))
        : run.text.replace(/\r?\n/g, " ");
      // Wrapping from the innermost style out gives \textbf{\textit{...}}.
      for (const style of ["u", "i", "b"]) {
        if (run[style]) part = `${INLINE_COMMAND[style]}${part}}`;
      }
      return part;
    })
    .join("");
}

function cellBody(cell, options) {
  const raw = String(cell.text ?? "").replace(/\r?\n/g, " ");
  const runs = inlineRuns(cell);
  const styled = runs.some((run) => run.b || run.i || run.u);
  let text = styled
    ? inlineLatex(runs, options.escape)
    : options.escape
      ? escapeLatex(raw.trim())
      : raw.trim();
  if (cell.valign === "t") text = `\\begin{tabular}[t]{@{}l@{}}${text}\\end{tabular}`;
  if (cell.valign === "b") text = `\\begin{tabular}[b]{@{}l@{}}${text}\\end{tabular}`;
  if (cell.bg) text = `\\cellcolor[HTML]{${hex(cell.bg)}}${text}`;
  if (cell.color) text = `\\textcolor[HTML]{${hex(cell.color)}}{${text}}`;
  return text;
}

function cellLatex(model, r, c, options) {
  const cell = model.cells[r][c];
  let text = cellBody(cell, options);

  if (cell.rowspan > 1) {
    // multirow takes an optional vertical position: [t], [b] or centred.
    const vpos = cell.valign === "t" ? "[t]" : cell.valign === "b" ? "[b]" : "";
    text = `\\multirow${vpos}{${cell.rowspan}}{*}{${cellBody(cell, options)}}`;
  }

  const align = cell.align ?? model.aligns[c] ?? "l";
  if (cell.colspan > 1) {
    text = `\\multicolumn{${cell.colspan}}{${align}}{${text}}`;
  } else if (cell.align) {
    // A single cell that overrides its column still needs multicolumn.
    text = `\\multicolumn{1}{${align}}{${text}}`;
  }
  return text;
}

/** The separator between two emitted fields (" & "). */
const COLUMN_GAP = 3;

/**
 * Column widths for the aligned layout: the widest plain cell of each column,
 * widened when a \multicolumn is longer than the columns it covers. This is
 * what makes the generated code line up like the original generator's.
 */
function columnWidths(model, options) {
  const widths = Array.from({ length: model.cols }, () => 0);
  for (let r = 0; r < model.rows; r++) {
    for (let c = 0; c < model.cols; c++) {
      const cell = model.cells[r][c];
      if (cell.cover || cell.colspan > 1 || cell.rowspan > 1) continue;
      widths[c] = Math.max(widths[c], cellLatex(model, r, c, options).length);
    }
  }
  for (let r = 0; r < model.rows; r++) {
    for (let c = 0; c < model.cols; c++) {
      const cell = model.cells[r][c];
      if (cell.cover || cell.colspan < 2) continue;
      const span = Math.min(cell.colspan, model.cols - c);
      let room = (span - 1) * COLUMN_GAP;
      for (let k = 0; k < span; k++) room += widths[c + k];
      let deficit = cellLatex(model, r, c, options).length - room;
      if (deficit <= 0) continue;
      const share = Math.floor(deficit / span);
      for (let k = 0; k < span; k++) widths[c + k] += share;
      deficit -= share * span;
      for (let k = 0; k < span && deficit > 0; k++, deficit--) widths[c + k] += 1;
    }
  }
  return widths;
}

function rowLatex(model, r, options, widths) {
  const fields = [];
  for (let c = 0; c < model.cols; c++) {
    const cell = model.cells[r][c];
    // Hidden by a neighbour's \multicolumn: the span already covers it.
    if (cell.cover === COL || cell.cover === BOTH) continue;
    // Hidden by \multirow: the row still needs its (empty) field.
    if (cell.cover === ROW) {
      fields.push({ text: "", width: widths ? widths[c] : 0 });
      continue;
    }
    const span = Math.min(cell.colspan, model.cols - c);
    let width = (span - 1) * COLUMN_GAP;
    for (let k = 0; k < span; k++) width += widths ? widths[c + k] : 0;
    fields.push({ text: cellLatex(model, r, c, options), width });
    c += span - 1;
  }
  const aligned = widths && options.format !== "compact";
  const joined = fields
    .map((field) => (aligned ? field.text.padEnd(field.width, " ") : field.text))
    .join(" & ");
  // Smart layout is the aligned one, with a long row spread over several
  // lines: the site wraps the row when it is wider than 170 characters.
  if (options.format === "smart" && joined.length > 170) {
    return fields
      .map((field, index) => (index === 0 ? field.text.trim() : `  ${field.text.trim()}`))
      .join(" &\n");
  }
  return joined;
}

function needsMultirow(model) {
  return model.cells.some((row) =>
    row.some((cell) => !cell.cover && cell.rowspan > 1),
  );
}

/** True when any cell carries a drawn rule. */
export function hasBorders(model) {
  return model.cells.some((row) =>
    row.some(
      (cell) =>
        !cell.cover &&
        cell.bd &&
        (cell.bd.t || cell.bd.r || cell.bd.b || cell.bd.l),
    ),
  );
}

export function needsColors(model) {
  return model.cells.some(
    (row) => row.some((cell) => !cell.cover && (cell.color || cell.bg)),
  );
}

function edge(model, r, c, side) {
  const owner = ownerOf(model, r, c);
  if (!owner) return false;
  const cell = model.cells[owner.r][owner.c];
  return Boolean(cell?.bd?.[side]);
}

/** The drawn rule on one side of a cell: "" (none), "single" or "double". */
export function borderStyle(cell, side) {
  const value = cell?.bd?.[side];
  if (!value) return "";
  // Tables saved before line styles existed stored `true` for a plain line.
  return value === "double" ? "double" : "single";
}

function edgeStyle(model, r, c, side) {
  const owner = ownerOf(model, r, c);
  if (!owner) return "";
  return borderStyle(model.cells[owner.r][owner.c], side);
}

/** A vertical rule between column k-1 and column k (0 and cols are the edges). */
function verticalStyle(model, k) {
  let any = false;
  let allDouble = true;
  for (let r = 0; r < model.rows; r++) {
    const left = k > 0 ? ownerOf(model, r, k - 1) : null;
    const right = k < model.cols ? ownerOf(model, r, k) : null;
    if (left && right && left.r === right.r && left.c === right.c) continue;
    const style =
      (left ? edgeStyle(model, r, k - 1, "r") : "") ||
      (right ? edgeStyle(model, r, k, "l") : "");
    if (!style) continue;
    any = true;
    if (style !== "double") allDouble = false;
  }
  if (!any) return "";
  return allDouble ? "double" : "single";
}

const VERTICAL_CODE = { "": "", single: "|", double: "||" };

/** The border drawn over each column at the boundary above row `boundary + 1`. */
function horizontalStyles(model, boundary) {
  return Array.from({ length: model.cols }, (_, c) => {
    if (boundary < 0) return edgeStyle(model, 0, c, "t");
    if (boundary >= model.rows - 1) return edgeStyle(model, boundary, c, "b");
    const above = ownerOf(model, boundary, c);
    const below = ownerOf(model, boundary + 1, c);
    const same = above && below && above.r === below.r && above.c === below.c;
    if (same) return "";
    return edgeStyle(model, boundary, c, "b") || edgeStyle(model, boundary + 1, c, "t");
  });
}

/** The horizontal rule segments above row `boundary + 1` (-1: above row 0). */
function horizontalRuns(model, boundary) {
  const runs = [];
  let start = -1;
  for (let c = 0; c < model.cols; c++) {
    let ruled;
    if (boundary < 0) {
      ruled = edge(model, 0, c, "t");
    } else if (boundary >= model.rows - 1) {
      ruled = edge(model, boundary, c, "b");
    } else {
      const above = ownerOf(model, boundary, c);
      const below = ownerOf(model, boundary + 1, c);
      const same = above && below && above.r === below.r && above.c === below.c;
      ruled =
        !same && (edge(model, boundary, c, "b") || edge(model, boundary + 1, c, "t"));
    }
    if (ruled && start < 0) start = c;
    if (!ruled && start >= 0) {
      runs.push([start, c - 1]);
      start = -1;
    }
  }
  if (start >= 0) runs.push([start, model.cols - 1]);
  return runs;
}

function horizontalRule(model, run) {
  const [a, b] = run;
  if (a === 0 && b === model.cols - 1) return "\\hline";
  return `\\cline{${a + 1}-${b + 1}}`;
}

function borderRule(model, boundary, run, style) {
  const [a, b] = run;
  const full = a === 0 && b === model.cols - 1;
  if (style === "booktabs") {
    if (!full) return `\\cline{${a + 1}-${b + 1}}`;
    if (boundary < 0) return "\\toprule";
    if (boundary >= model.rows - 1) return "\\bottomrule";
    return "\\midrule";
  }
  return horizontalRule(model, run);
}

/** Whether a multicolumn of `row` crosses the boundary between k-1 and k. */
function spanAt(model, row, k) {
  if (row < 0 || row >= model.rows || k <= 0) return false;
  const left = ownerOf(model, row, k - 1);
  const right = ownerOf(model, row, k);
  if (!left || !right) return false;
  if (left.r === right.r && left.c === right.c) return false;
  // Different cells side by side are one rule; a spanning cell breaks it.
  return model.cells[left.r][left.c].colspan > 1 || model.cells[right.r][right.c].colspan > 1;
}

/** Booktabs rules: full-width ones, or \cmidrule(lr) over the ruled columns. */
function booktabsRules(model, boundary, ruled) {
  if (ruled.every(Boolean)) {
    if (boundary < 0) return ["\\toprule"];
    if (boundary >= model.rows - 1) return ["\\bottomrule"];
    return ["\\midrule"];
  }
  const runs = [];
  for (let c = 0; c < model.cols; c++) {
    if (!ruled[c]) continue;
    const last = runs[runs.length - 1];
    // Adjacent ruled columns share one rule unless a multicolumn splits them.
    const merge =
      last && last.last === c - 1 && !spanAt(model, boundary, c) && !spanAt(model, boundary + 1, c);
    if (merge) last.last = c;
    else runs.push({ first: c, last: c });
  }
  return runs.map(({ first, last }) => {
    const trim = `${first > 0 ? "l" : ""}${last < model.cols - 1 ? "r" : ""}`;
    return `\\cmidrule${trim ? `(${trim})` : ""}{${first + 1}-${last + 1}}`;
  });
}

/**
 * The rule over a boundary drawn with `\hhline`, the only way to mix single and
 * double lines on one boundary: `-` single, `=` double, `~` no line, with the
 * vertical rules kept as junctions (`|`, `||`).
 */
function hhlineFor(model, styles) {
  let code = VERTICAL_CODE[verticalStyle(model, 0)];
  for (let c = 0; c < model.cols; c++) {
    code += styles[c] === "double" ? "=" : styles[c] === "single" ? "-" : "~";
    code += VERTICAL_CODE[verticalStyle(model, c + 1)];
  }
  return `\\hhline{${code}}`;
}

/** Whether a boundary mixes double rules with single or missing ones. */
function boundaryUsesHhline(model, styles) {
  if (!styles.some((s) => s === "double")) return false;
  if (!styles.every((s) => s === "double")) return true;
  for (let k = 0; k <= model.cols; k++) if (verticalStyle(model, k)) return true;
  return false;
}

/** The rules drawn over a boundary, as the site writes them. */
function rulesForBoundary(model, boundary, style) {
  const styles = horizontalStyles(model, boundary);
  if (!styles.some(Boolean)) return [];
  if (style === "booktabs") return booktabsRules(model, boundary, styles.map(Boolean));
  if (styles.some((s) => s === "double")) {
    if (!boundaryUsesHhline(model, styles)) return ["\\hline\\hline"];
    return [hhlineFor(model, styles)];
  }
  return horizontalRuns(model, boundary).map((run) =>
    borderRule(model, boundary, run, style),
  );
}

export function usesHhline(model) {
  for (let boundary = -1; boundary < model.rows; boundary++) {
    const styles = horizontalStyles(model, boundary);
    if (boundaryUsesHhline(model, styles)) return true;
  }
  return false;
}

/** Preamble lines the generated code relies on, as the site lists them. */
export function packagesFor(model, options) {
  const list = [];
  if (options.style === "booktabs") list.push("booktabs");
  if (needsMultirow(model)) list.push("multirow");
  if (options.width === "wrap") list.push(options.split ? "xltabular" : "tabularx");
  if (!options.split && (options.width === "text" || options.width === "column")) {
    list.push("graphicx");
  }
  if (needsColors(model)) list.push("xcolor");
  if (usesHhline(model)) list.push("hhline");
  if (options.landscape) list.push("lscape");
  if (options.split && options.width !== "wrap") list.push("longtable");
  return list;
}

/** The preamble, with the site's comments and its longtable note. */
function preambleLines(model, opts) {
  const names = packagesFor(model, opts);
  const lines = names.map((name) =>
    name === "xcolor" ? "% \\usepackage[table,xcdraw]{xcolor}" : `% \\usepackage{${name}}`,
  );
  if (names.includes("xcolor")) {
    lines.push(
      "% Beamer presentation requires \\usepackage{colortbl} instead of \\usepackage[table,xcdraw]{xcolor}",
    );
  }
  if (opts.split) {
    lines.push(
      "% Note: It may be necessary to compile the document several times to get a multi-page table to line up properly",
    );
  }
  return lines;
}

/** Rows that stay on every page of a split table: the first row's span, max 3. */
function headRowCount(model) {
  let span = 1;
  for (let c = 0; c < model.cols; c++) {
    span = Math.max(span, model.cells[0][c].rowspan || 1);
  }
  return Math.min(3, span);
}

export function toLatex(model, options = {}) {
  const style = STYLES.includes(options.style) ? options.style : "standard";
  const opts = {
    style,
    escape: options.escape ?? true,
    caption: String(options.caption ?? "").trim(),
    captionPos: options.captionPos ?? "none", // none | above | below
    label: String(options.label ?? "").trim() || "tab:my-table",
    center: options.center ?? true,
    fontSize: options.fontSize ?? "",
    rowSpacing: options.rowSpacing ?? "",
    tabcolsep: options.tabcolsep ?? "",
    spanBoth: options.spanBoth ?? false,
    landscape: options.landscape ?? false,
    width: options.width ?? "natural", // natural | wrap | text | column
    split: options.split ?? false,
    repeatHeader: options.repeatHeader ?? false,
    continued: options.continued ?? false,
    complete: options.complete ?? false,
    format: options.format ?? "aligned", // aligned | compact | smart
  };

  // Rules come from the borders the user drew (the Style option picks how they
  // are drawn): a table without borders has no \hline at all.
  const bordered = hasBorders(model) && opts.style !== "none";
  const rules = Array.from({ length: model.rows + 1 }, (_, boundary) =>
    bordered ? rulesForBoundary(model, boundary - 1, opts.style).join(" ") : "",
  );
  const widths = opts.format === "compact" ? null : columnWidths(model, opts);
  const rowLine = (r) =>
    `${rowLatex(model, r, opts, widths)} \\\\${rules[r + 1] ? ` ${rules[r + 1]}` : ""}`;

  const spec = columnSpec(model, opts);
  const wrapping = opts.width === "wrap";
  const scaled = opts.width === "text" || opts.width === "column";
  const open = opts.split
    ? wrapping
      ? `\\begin{xltabular}{\\linewidth}{${spec}}`
      : `\\begin{longtable}${opts.center ? "[c]" : ""}{${spec}}`
    : wrapping
      ? `\\begin{tabularx}{\\linewidth}{${spec}}`
      : `\\begin{tabular}{${spec}}`;
  const close = opts.split
    ? wrapping
      ? "\\end{xltabular}"
      : "\\end{longtable}"
    : wrapping
      ? "\\end{tabularx}"
      : "\\end{tabular}";

  const captionLines = (withBreak) => {
    const lines = [`\\caption{${opts.caption}}`, `\\label{${opts.label}}`];
    if (withBreak) lines[lines.length - 1] += "\\\\";
    return lines;
  };
  const spacing = [
    opts.fontSize,
    opts.rowSpacing ? `\\renewcommand{\\arraystretch}{${opts.rowSpacing}}` : "",
    opts.tabcolsep ? `\\setlength{\\tabcolsep}{${opts.tabcolsep}}` : "",
  ].filter(Boolean);

  const body = [];
  if (opts.split) {
    // A split table is not a float: longtable carries the caption itself and
    // repeats the head rows on every page.
    const head = headRowCount(model);
    body.push(open);
    if (opts.caption && opts.captionPos === "above") body.push(...captionLines(true));
    if (rules[0]) body.push(rules[0]);
    for (let r = 0; r < head; r++) body.push(rowLine(r));
    if (opts.continued) {
      body.push("\\endfirsthead", "%", `\\multicolumn{${model.cols}}{c}%`);
      body.push("{{\\bfseries Table \\thetable\\ continued from previous page}} \\\\");
      if (rules[0]) body.push(rules[0]);
      if (opts.repeatHeader) for (let r = 0; r < head; r++) body.push(rowLine(r));
    } else {
      body.push("\\endfirsthead", "%");
      if (opts.repeatHeader) {
        if (rules[0]) body.push(rules[0]);
        for (let r = 0; r < head; r++) body.push(rowLine(r));
      }
    }
    body.push("\\endhead", "%");

    const ruledBefore = rules.slice(0, model.rows).filter(Boolean).length;
    if (rules[model.rows] && 2 * ruledBefore <= model.rows) {
      body.push(rules[model.rows], "\\endfoot", "%", "\\endlastfoot", "%");
    }
    for (let r = head; r < model.rows; r++) body.push(rowLine(r));
    if (opts.caption && opts.captionPos === "below") body.push(...captionLines(true));
    body.push(close);
    if (spacing.length) {
      body.unshift("{", ...spacing);
      body.push("}");
    }
  } else {
    body.push(open);
    if (rules[0]) body.push(rules[0]);
    for (let r = 0; r < model.rows; r++) body.push(rowLine(r));
    body.push(close);
  }

  const table = [];
  if (opts.landscape) table.push("\\begin{landscape}");
  if (opts.split) {
    table.push(...body);
  } else {
    table.push(`\\begin{${opts.spanBoth ? "table*" : "table"}}[]`);
    if (opts.center) table.push("\\centering");
    if (opts.caption && opts.captionPos === "above") table.push(...captionLines(false));
    table.push(...spacing);
    if (scaled) {
      table.push(`\\resizebox{\\${opts.width === "text" ? "textwidth" : "columnwidth"}}{!}{%`);
      table.push(...body);
      table[table.length - 1] = `${table[table.length - 1]}%`;
      table.push("}");
    } else {
      table.push(...body);
    }
    if (opts.caption && opts.captionPos === "below") table.push(...captionLines(false));
    table.push(`\\end{${opts.spanBoth ? "table*" : "table"}}`);
  }
  if (opts.landscape) table.push("\\end{landscape}");

  const out = [];
  const preamble = preambleLines(model, opts);
  if (opts.complete) {
    out.push("\\documentclass{article}");
    for (const line of preamble) {
      // The package comments become real \usepackage lines; the notes and the
      // Beamer remark are dropped, as the site does.
      if (line.startsWith("% Beamer")) continue;
      out.push(/^% \\usepackage/.test(line) ? line.slice(2) : line);
    }
    out.push("");
    out.push("\\begin{document}");
    out.push("");
    out.push(...table);
    out.push("");
    out.push("\\end{document}");
  } else {
    if (preamble.length) {
      out.push("% Please add the following required packages to your document preamble:");
      out.push(...preamble);
    }
    out.push(...table);
  }
  return `${out.join("\n")}\n`;
}
