// Number formatting for the "Number format" menu
//
// Patterns are recognised in English (1,234.5) and German (1.234,5) form,
// then printed with the chosen separators and digit count.
//
// Split out of latex-tables.js: no DOM and no model state, so it is testable
// on its own (the table designer imports it).

// The number formats offered under Edit / Format numbers: the sample text in
// the submenu and the one-shot formatting applied to the selected cells.
const NUMBER_FORMATS = [
  {
    id: 1,
    type: 1,
    digits: 2,
    min: 0,
    max: 20,
    thousands: "",
    description: "Default - dot as decimal separator",
  },
  {
    id: 2,
    type: 1,
    digits: 2,
    min: 0,
    max: 20,
    thousands: ",",
    description: "With comma as thousands separator",
  },
  {
    id: 3,
    type: 1,
    digits: 2,
    min: 0,
    max: 20,
    thousands: " ",
    description: "With space as thousands separator",
  },
  {
    id: 4,
    type: 1,
    digits: 2,
    min: 0,
    max: 20,
    thousands: ".",
    description: "With dot as thousands and comma as decimal separators",
  },
  {
    id: 5,
    type: 2,
    digits: 6,
    min: -1,
    max: 20,
    description: "Exponential notation",
  },
];

// ---------------------------------------------------------- number formats

const EN_NUMBER =
  /^[+-]?((\d+|\d{1,3}?(,\d\d\d)*|\d{1,3}?(\s\d\d\d)*)([.]\d*)?([eE][+-]?\d+)?|[.]\d+([eE][+-]?\d+)?)$/;
const DE_NUMBER =
  /^[+-]?((\d+|\d{1,3}?([.]\d\d\d)*|\d{1,3}?(\s\d\d\d)*)(,\d*)?([eE][+-]?\d+)?|,\d+([eE][+-]?\d+)?)$/;

function parseNumberText(text) {
  const value = String(text ?? "").trim();
  if (!value) return null;
  if (EN_NUMBER.test(value)) return Number.parseFloat(value.replace(/[\s,]/g, ""));
  if (DE_NUMBER.test(value)) {
    return Number.parseFloat(value.replace(/[\s.]/g, "").replace(",", "."));
  }
  return null;
}

function formatNumberText(text, format) {
  const value = parseNumberText(text);
  if (value === null || Number.isNaN(value)) return text;
  if (format.type === 2) {
    return value.toExponential(format.digits < 0 ? undefined : format.digits);
  }
  const locale = format.thousands === "." ? "de-DE" : "en-US";
  let out = new Intl.NumberFormat(locale, {
    useGrouping: format.thousands !== "",
    minimumFractionDigits: format.digits,
    maximumFractionDigits: format.digits,
  }).format(value);
  if (format.thousands === " ") out = out.split(",").join(" ");
  return out;
}

export { NUMBER_FORMATS, parseNumberText, formatNumberText };
