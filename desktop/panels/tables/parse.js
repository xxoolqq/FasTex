// Parsing a pasted or imported table
//
// CSV / tab-separated text, and the subset of LaTeX the designer reads back:
// each cell keeps its text, colspan and alignment, and the table its row
// rules and column letters.
//
// Split out of latex-tables.js: no DOM and no model state, so it is testable
// on its own (the table designer imports it).

// ---------------------------------------------------------------- parsing

function parseCsv(text, delimiter = ",") {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (ch !== "\r") {
      field += ch;
    }
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function parseDelimited(text) {
  const source = text.replace(/\r\n?/g, "\n").replace(/\n+$/, "");
  if (!source.trim()) return [];
  const lines = source.includes("\t")
    ? source.split("\n").map((line) => line.split("\t"))
    : parseCsv(source);
  return lines.map((line) => line.map((value) => ({ text: value, colspan: 1, align: null })));
}

function readCell(raw) {
  let text = String(raw ?? "").trim();
  let colspan = 1;
  let align = null;
  const multicolumn = /^\\multicolumn\{(\d+)\}\{([^}]*)\}\{([\s\S]*)\}$/.exec(text);
  if (multicolumn) {
    colspan = Number(multicolumn[1]) || 1;
    align = /[lcr]/.exec(multicolumn[2])?.[0] ?? null;
    text = multicolumn[3].trim();
  }
  const multirow = /^\\multirow\{[^}]*\}\{[^}]*\}\{[^}]*\}\{([\s\S]*)\}$/.exec(text);
  if (multirow) text = multirow[1].trim();
  text = text
    .replace(/\\(?:textbf|textit|underline|emph|texttt)\{([^{}]*)\}/g, "$1")
    .replace(/\\textcolor(?:\[[^\]]*\])?\{[^}]*\}\{([^{}]*)\}/g, "$1")
    .replace(/\\cellcolor(?:\[[^\]]*\])?\{[^}]*\}/g, "")
    .replace(/\\textbackslash\{\}/g, "\\")
    .replace(/\\([&%$#_{}])/g, "$1")
    .replace(/\\[a-zA-Z]+\*?(\[[^\]]*\])?/g, "")
    .replace(/[{}]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return { text, colspan, align };
}

function parseLatexTable(source) {
  let text = source.replace(/(^|[^\\])%.*$/gm, "$1");
  const spec = /\\begin\{tabular\*?\}(?:\[[^\]]*\])?\{([^}]*)\}/.exec(text);
  const bars = [];
  const aligns = [];
  if (spec) {
    let column = 0;
    for (const ch of spec[1]) {
      if (ch === "|") bars.push(column);
      else if ("lcr".includes(ch)) {
        aligns[column] = ch;
        column += 1;
      } else if ("pmb".includes(ch)) column += 1;
    }
  }
  const edges = new Set();
  const env = /\\begin\{tabular\*?\}(?:\[[^\]]*\])?(?:\{[^}]*\})?([\s\S]*?)\\end\{tabular\*?\}/.exec(text);
  if (env) text = env[1];

  const rows = [];
  let row = [];
  let cell = "";
  let depth = 0;
  const pushCell = () => {
    row.push(cell);
    cell = "";
  };
  const pushRow = () => {
    pushCell();
    rows.push(row);
    row = [];
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\\") {
      const next = text[i + 1] ?? "";
      if (next === "\\" && depth === 0) {
        pushRow();
        i += 1;
        continue;
      }
      if (/[a-zA-Z]/.test(next)) {
        const command = /^\\([a-zA-Z]+)\s*/.exec(text.slice(i));
        if (command) {
          const name = command[1];
          if (["hline", "toprule", "midrule", "bottomrule"].includes(name)) {
            edges.add(rows.length);
            i += command[0].length - 1;
            continue;
          }
          if (["addlinespace", "vspace", "smallskip", "medskip", "bigskip"].includes(name)) {
            i += command[0].length - 1;
            continue;
          }
          if (["cline", "cmidrule", "noalign"].includes(name)) {
            const argument = /^\s*(\([^)]*\))?\s*(\{[^}]*\})?/.exec(
              text.slice(i + command[0].length),
            );
            i += command[0].length - 1 + (argument ? argument[0].length : 0);
            continue;
          }
          cell += command[0].trimEnd();
          i += command[0].length - 1;
          continue;
        }
      }
      cell += ch;
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}") depth = Math.max(0, depth - 1);
    else if (ch === "&" && depth === 0) {
      pushCell();
      continue;
    }
    cell += ch;
  }
  if (cell.trim() !== "" || row.length) pushRow();

  const parsed = rows
    .map((cells) => cells.map(readCell))
    .filter((cells) => cells.some((item) => item.text !== ""));
  return {
    rows: parsed.length ? parsed : [[{ text: "", colspan: 1, align: null }]],
    edges: [...edges],
    bars,
    aligns,
  };
}

export { parseCsv, parseDelimited, readCell, parseLatexTable };
