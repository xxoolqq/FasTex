// Reading .xlsx/.xlsm workbooks in the table designer, without third-party
// libraries: the ZIP container is inflated with DecompressionStream and the
// handful of XML parts that carry a sheet are scanned with small expressions.
// No DOM is touched, so `node` can exercise it on a real workbook.

const decoder = new TextDecoder("utf-8");

// ------------------------------------------------------------------- unzip

async function unzip(buffer) {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  let end = -1;
  const stop = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= stop; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error("Not a ZIP archive");
  const count = view.getUint16(end + 10, true);
  let offset = view.getUint32(end + 16, true);
  const entries = new Map();
  for (let i = 0; i < count; i++) {
    if (offset + 46 > bytes.length || view.getUint32(offset, true) !== 0x02014b50) break;
    const method = view.getUint16(offset + 10, true);
    const compressed = view.getUint32(offset + 20, true);
    const size = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const local = view.getUint32(offset + 42, true);
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    entries.set(name, { method, compressed, size, local });
    offset += 46 + nameLength + extraLength + commentLength;
  }

  async function read(name) {
    const entry = entries.get(name);
    if (!entry) return null;
    if (view.getUint32(entry.local, true) !== 0x04034b50) throw new Error("Damaged entry");
    const nameLength = view.getUint16(entry.local + 26, true);
    const extraLength = view.getUint16(entry.local + 28, true);
    const start = entry.local + 30 + nameLength + extraLength;
    const raw = bytes.subarray(start, start + entry.compressed);
    if (entry.method === 0) return decoder.decode(raw);
    if (entry.method !== 8) throw new Error("Unsupported compression");
    const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return await new Response(stream).text();
  }

  return { read };
}

// ------------------------------------------------------------------- xml

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

export function unescapeXml(text) {
  return String(text).replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (whole, body) => {
    if (body[0] === "#") {
      const code =
        body[1] === "x" || body[1] === "X"
          ? Number.parseInt(body.slice(2), 16)
          : Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[body] ?? whole;
  });
}

// Prefix-insensitive tag matching: Excel writes plain names, WPS Office
// writes them behind an `x:` namespace prefix.
const TAG = "(?:[\\w.-]+:)?";

function tags(xml, name) {
  const found = [];
  const pattern = new RegExp(`<${TAG}${name}\\b[^>]*>`, "g");
  let match;
  while ((match = pattern.exec(xml))) found.push(match[0]);
  return found;
}

function attr(tag, name) {
  const match = new RegExp(`\\b${name}="([^"]*)"`).exec(tag);
  return match ? unescapeXml(match[1]) : null;
}

function innerOf(xml, name) {
  const match = new RegExp(`<${TAG}${name}\\b[^>]*>([\\s\\S]*?)</${TAG}${name}>`).exec(xml);
  return match ? match[1] : "";
}

function blocks(xml, name) {
  const found = [];
  const open = `<${TAG}${name}\\b`;
  const pattern = new RegExp(`(?:${open}[^>]*\\/>|${open}[^>]*>[\\s\\S]*?</${TAG}${name}>)`, "g");
  let match;
  while ((match = pattern.exec(xml))) found.push(match[0]);
  return found;
}

function textOf(xml, name) {
  const match = new RegExp(`<${TAG}${name}\\b[^>]*>([\\s\\S]*?)</${TAG}${name}>`).exec(xml);
  return match ? unescapeXml(match[1]) : null;
}

function richText(xml) {
  const body = xml.replace(new RegExp(`<${TAG}rPh\\b[^>]*>[\\s\\S]*?</${TAG}rPh>`, "g"), "");
  let text = "";
  for (const match of body.matchAll(new RegExp(`<${TAG}t\\b[^>]*>([\\s\\S]*?)</${TAG}t>`, "g"))) {
    text += unescapeXml(match[1]);
  }
  return text;
}

function resolvePath(base, target) {
  const clean = String(target).replace(/\\/g, "/");
  if (clean.startsWith("/")) return clean.slice(1);
  const parts = `${base}/${clean}`.split("/");
  const out = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") out.pop();
    else out.push(part);
  }
  return out.join("/");
}

// ---------------------------------------------------------------- numbers

const BUILTIN_FORMATS = {
  0: "General",
  1: "0",
  2: "0.00",
  3: "#,##0",
  4: "#,##0.00",
  9: "0%",
  10: "0.00%",
  11: "0.00E+00",
  12: "# ?/?",
  13: "# ??/??",
  14: "m/d/yyyy",
  15: "d-mmm-yy",
  16: "d-mmm",
  17: "mmm-yy",
  18: "h:mm AM/PM",
  19: "h:mm:ss AM/PM",
  20: "h:mm",
  21: "h:mm:ss",
  22: "m/d/yyyy h:mm",
  37: "#,##0 ;(#,##0)",
  38: "#,##0 ;[Red](#,##0)",
  39: "#,##0.00;(#,##0.00)",
  40: "#,##0.00;[Red](#,##0.00)",
  45: "mm:ss",
  46: "[h]:mm:ss",
  47: "mmss.0",
  48: "##0.0E+0",
  49: "@",
};

const DATE_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function bareFormat(code) {
  return String(code || "General")
    .split(";")[0]
    .replace(/"[^"]*"/g, "")
    .replace(/\\./g, "")
    .replace(/\[[^\]]*\]/g, "");
}

function isDateFormat(code) {
  const bare = bareFormat(code);
  return /[ymdhs]/i.test(bare) && !/[#0?]/.test(bare);
}

function general(value) {
  if (!Number.isFinite(value)) return String(value);
  const abs = Math.abs(value);
  if (abs !== 0 && (abs >= 1e11 || abs < 1e-9)) {
    return value
      .toExponential(5)
      .replace(/\.?0+e/, "e")
      .replace(/e([+-])(\d)$/, "e$10$2");
  }
  return String(Number(value.toPrecision(15)));
}

function grouped(value, decimals) {
  return value.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function formatDate(value, code) {
  const bare = bareFormat(code);
  const ms = Math.round((value - 25569) * 86400000);
  const date = new Date(ms);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const day = date.getUTCDate();
  const hours = date.getUTCHours();
  const minutes = date.getUTCMinutes();
  const seconds = date.getUTCSeconds();
  const pad = (n) => String(n).padStart(2, "0");

  const hasDate = /[ymd]/i.test(bare);
  const hasTime = /[hs]/i.test(bare);
  let dateText = "";
  if (hasDate) {
    const dayFirst = bare.search(/d/i) >= 0 && bare.search(/d/i) < bare.search(/m/i);
    const shortYear = !/yyyy/i.test(bare);
    const yearText = shortYear ? String(year).slice(-2) : String(year);
    if (/mmm/i.test(bare)) {
      dateText = `${day} ${MONTHS[month]} ${yearText}`;
    } else if (/yyyy/i.test(bare) && bare.search(/y/i) < bare.search(/[md]/i)) {
      dateText = `${yearText}-${pad(month + 1)}-${pad(day)}`;
    } else if (!/y/i.test(bare)) {
      dateText = `${month + 1}/${day}`;
    } else if (dayFirst) {
      dateText = `${day}/${pad(month + 1)}/${yearText}`;
    } else {
      dateText = `${month + 1}/${day}/${yearText}`;
    }
  }
  let timeText = "";
  if (hasTime) {
    const twelve = /am\/pm/i.test(bare);
    const hour = twelve ? hours % 12 || 12 : hours;
    timeText = `${hour}:${pad(minutes)}`;
    if (/s/i.test(bare)) timeText += `:${pad(seconds)}`;
    if (twelve) timeText += hours < 12 ? " AM" : " PM";
  }
  return [dateText, timeText].filter(Boolean).join(" ");
}

export function displayNumber(value, code) {
  if (!Number.isFinite(value)) return String(value);
  const format = String(code || "General");
  if (isDateFormat(format)) return formatDate(value, format);
  const bare = bareFormat(format);
  if (!bare || bare === "General" || bare === "@") return general(value);

  const percent = bare.includes("%");
  const decimals = bare.match(/\.(0+)/)?.[1].length ?? (bare.includes(".?") ? 0 : 0);
  const thousands = /#,##|#,#/.test(bare);
  let scaled = percent ? value * 100 : value;
  if (/E[+-]/i.test(bare)) {
    return scaled.toExponential(decimals).replace(/e([+-])(\d)$/, "e$10$2");
  }
  let body;
  if (decimals > 0) body = thousands ? grouped(scaled, decimals) : scaled.toFixed(decimals);
  else if (thousands) body = grouped(scaled, 0);
  else body = String(Math.round(scaled));

  const symbol = /\$/.test(format)
    ? "$"
    : /€/.test(format)
      ? "€"
      : /£/.test(format)
        ? "£"
        : /¥/.test(format)
          ? "¥"
          : "";
  if (value < 0 && /\(/.test(format)) body = `(${body.replace("-", "")})`;
  const section = format.split(";")[0];
  const lastPlaceholder = Math.max(
    section.lastIndexOf("0"),
    section.lastIndexOf("#"),
    section.lastIndexOf("?"),
  );
  let tail = section
    .slice(lastPlaceholder + 1)
    .replace(/"([^"]*)"/g, "$1")
    .replace(/_./g, "")
    .replace(/\*./g, "")
    .replace(/\[[^\]]*\]/g, "")
    .replace(/\\/g, "");
  if (percent) tail = tail.replace(/%/g, "");
  const suffix = tail.trim() ? tail : "";
  return `${symbol}${body}${percent ? "%" : ""}${suffix}`;
}

// ----------------------------------------------------------------- styles

function colorOf(tag) {
  if (!tag) return null;
  const rgb = attr(tag, "rgb");
  if (rgb && /^[0-9a-fA-F]{6,8}$/.test(rgb)) return `#${rgb.slice(-6).toUpperCase()}`;
  return null;
}

async function loadStyles(zip) {
  const xml = (await zip.read("xl/styles.xml")) || "";
  const custom = new Map();
  for (const tag of tags(xml, "numFmt")) {
    const id = Number(attr(tag, "numFmtId"));
    if (Number.isFinite(id)) custom.set(id, attr(tag, "formatCode") || "General");
  }

  const fontsBlock = innerOf(xml, "fonts");
  const fonts = blocks(fontsBlock, "font").map((block) => ({
    color: colorOf(/<color\b[^>]*>/.exec(block)?.[0]),
    bold: /<b\b(?![^>]*\bval="(?:0|false)")/.test(block),
    italic: /<i\b(?![^>]*\bval="(?:0|false)")/.test(block),
  }));

  const fillsBlock = innerOf(xml, "fills");
  const fills = blocks(fillsBlock, "fill").map((block) => {
    const pattern = /<patternFill\b[^>]*>/.exec(block)?.[0] || "";
    if (!/patternType="solid"/.test(pattern)) return null;
    return colorOf(/<fgColor\b[^>]*>/.exec(block)?.[0]);
  });

  const xfsBlock = innerOf(xml, "cellXfs");
  const xfs = blocks(xfsBlock, "xf").map((block) => {
    const open = /^<xf\b[^>]*>/.exec(block)?.[0] || block;
    const numFmtId = Number(attr(open, "numFmtId") ?? 0);
    const fontId = Number(attr(open, "fontId") ?? 0);
    const fillId = Number(attr(open, "fillId") ?? 0);
    const alignment = /<alignment\b[^>]*>/.exec(block)?.[0] || "";
    const horizontal = attr(alignment, "horizontal");
    const vertical = attr(alignment, "vertical");
    return {
      format: custom.get(numFmtId) ?? BUILTIN_FORMATS[numFmtId] ?? "General",
      date: DATE_IDS.has(numFmtId) || isDateFormat(custom.get(numFmtId) ?? ""),
      color: fonts[fontId]?.color ?? null,
      bg: fills[fillId] ?? null,
      align:
        horizontal === "center" || horizontal === "centerContinuous"
          ? "c"
          : horizontal === "right"
            ? "r"
            : horizontal === "left"
              ? "l"
              : null,
      valign: vertical === "top" ? "t" : vertical === "bottom" ? "b" : null,
    };
  });

  return xfs;
}

// ------------------------------------------------------------------ sheets

function refToPos(ref) {
  const match = /^\$?([A-Za-z]+)\$?(\d+)$/.exec(String(ref || ""));
  if (!match) return null;
  let col = 0;
  for (const ch of match[1].toUpperCase()) col = col * 26 + ch.charCodeAt(0) - 64;
  return { row: Number(match[2]) - 1, col: col - 1 };
}

function parseSheet(xml, strings, styles) {
  const raw = new Map();
  const merges = [];

  const sheetData = innerOf(xml, "sheetData");
  let row = 0;
  let col = -1;
  const cellPattern = new RegExp(
    `<${TAG}c\\b[^>]*\\/>|<${TAG}c\\b[^>]*>[\\s\\S]*?</${TAG}c>`,
    "g",
  );
  for (const tagMatch of sheetData.matchAll(cellPattern)) {
    const block = tagMatch[0];
    const open = tags(block, "c")[0] || block;
    const pos = refToPos(attr(open, "r"));
    if (pos) {
      row = pos.row;
      col = pos.col;
    } else {
      col += 1;
    }
    const type = attr(open, "t") || "n";
    const style = styles[Number(attr(open, "s") ?? 0)] || null;
    const inner = block.startsWith("<c") && block.endsWith("/>") ? "" : innerOf(block, "c");

    let text = "";
    let numeric = null;
    if (type === "s") {
      text = strings[Number(textOf(inner, "v"))] ?? "";
    } else if (type === "inlineStr") {
      text = richText(inner);
    } else if (type === "str") {
      text = textOf(inner, "v") ?? "";
    } else if (type === "b") {
      text = textOf(inner, "v") === "1" ? "TRUE" : "FALSE";
    } else if (type === "e") {
      text = textOf(inner, "v") ?? "";
    } else if (type === "d") {
      text = (textOf(inner, "v") ?? "").replace("T", " ").replace(/\.\d+Z?$/, "").replace(/Z$/, "");
    } else {
      const value = textOf(inner, "v");
      if (value !== null && value !== "") {
        const number = Number(value);
        if (Number.isFinite(number)) {
          numeric = number;
          text = displayNumber(number, style?.format ?? "General");
        } else {
          text = value;
        }
      }
    }

    const cell = {
      text,
      colspan: 1,
      rowspan: 1,
      cover: null,
      align: style?.align ?? (numeric !== null ? "r" : type === "b" ? "c" : null),
      valign: style?.valign ?? null,
      color: style?.color ?? null,
      bg: style?.bg ?? null,
    };
    if (text !== "" || cell.bg || cell.color) raw.set(`${row}:${col}`, cell);
  }

  for (const tag of tags(xml, "mergeCell")) {
    const ref = attr(tag, "ref");
    const [a, b] = String(ref || "").split(":");
    const from = refToPos(a);
    const to = refToPos(b);
    if (from && to && to.row > from.row - 1 && to.col > from.col - 1) {
      merges.push({ r0: from.row, c0: from.col, r1: to.row, c1: to.col });
    }
  }

  let rows = 1;
  let cols = 1;
  for (const key of raw.keys()) {
    const [r, c] = key.split(":").map(Number);
    rows = Math.max(rows, r + 1);
    cols = Math.max(cols, c + 1);
  }
  for (const merge of merges) {
    rows = Math.max(rows, merge.r1 + 1);
    cols = Math.max(cols, merge.c1 + 1);
  }

  const blank = (r, c) => {
    const cell = raw.get(`${r}:${c}`);
    return !cell || (!cell.text && !cell.bg && !cell.color);
  };
  const rowEmpty = (r) => {
    for (let c = 0; c < cols; c++) if (!blank(r, c)) return false;
    return !merges.some((m) => r >= m.r0 && r <= m.r1);
  };
  const colEmpty = (c) => {
    for (let r = 0; r < rows; r++) if (!blank(r, c)) return false;
    return !merges.some((m) => c >= m.c0 && c <= m.c1);
  };
  while (rows > 1 && rowEmpty(rows - 1)) rows -= 1;
  while (cols > 1 && colEmpty(cols - 1)) cols -= 1;

  const cells = Array.from({ length: rows }, () =>
    Array.from({ length: cols }, () => ({
      text: "",
      colspan: 1,
      rowspan: 1,
      cover: null,
      align: null,
      valign: null,
      color: null,
      bg: null,
    })),
  );
  for (const [key, cell] of raw) {
    const [r, c] = key.split(":").map(Number);
    if (r < rows && c < cols) cells[r][c] = { ...cell };
  }
  for (const merge of merges) {
    const { r0, c0, r1, c1 } = merge;
    if (r0 >= rows || c0 >= cols) continue;
    const spanRows = Math.min(r1, rows - 1) - r0 + 1;
    const spanCols = Math.min(c1, cols - 1) - c0 + 1;
    if (spanRows < 2 && spanCols < 2) continue;
    const owner = cells[r0][c0];
    owner.rowspan = Math.max(1, spanRows);
    owner.colspan = Math.max(1, spanCols);
    for (let r = r0; r <= r0 + spanRows - 1; r++) {
      for (let c = c0; c <= c0 + spanCols - 1; c++) {
        if (r === r0 && c === c0) continue;
        cells[r][c] = {
          text: "",
          colspan: 1,
          rowspan: 1,
          cover: c > c0 && r > r0 ? "both" : c > c0 ? "col" : "row",
          align: null,
          valign: null,
          color: null,
          bg: null,
        };
      }
    }
  }

  return { rows, cols, cells };
}

export async function openWorkbook(buffer) {
  const zip = await unzip(buffer);
  const workbook = await zip.read("xl/workbook.xml");
  if (!workbook) throw new Error("No workbook part");

  const rels = (await zip.read("xl/_rels/workbook.xml.rels")) || "";
  const targets = new Map();
  for (const tag of tags(rels, "Relationship")) {
    const id = attr(tag, "Id");
    const target = attr(tag, "Target");
    if (id && target) targets.set(id, resolvePath("xl", target));
  }

  const listed = [];
  for (const tag of tags(workbook, "sheet")) {
    const path = targets.get(attr(tag, "r:id"));
    if (path) listed.push({ name: attr(tag, "name") || "Sheet", path });
  }
  if (!listed.length) throw new Error("No sheets");

  let strings = null;
  let styles = null;
  const loadShared = async () => {
    if (strings) return strings;
    const xml = (await zip.read("xl/sharedStrings.xml")) || "";
    strings = blocks(innerOf(xml, "sst"), "si").map(richText);
    return strings;
  };
  const loadStyleTable = async () => {
    if (styles) return styles;
    styles = await loadStyles(zip);
    return styles;
  };

  return {
    sheets: listed.map((sheet) => ({
      name: sheet.name,
      async read() {
        const xml = await zip.read(sheet.path);
        if (!xml) throw new Error("No worksheet part");
        return parseSheet(xml, await loadShared(), await loadStyleTable());
      },
    })),
  };
}
