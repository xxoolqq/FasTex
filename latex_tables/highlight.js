// LaTeX syntax highlighting for the code pane
//
// Escapes HTML and wraps commands, {...} and [...] in the classes the
// stylesheet colours.
//
// Split out of latex-tables.js: no DOM and no model state, so it is testable
// on its own (the table designer imports it).

function escapeHtml(text) {
  return text.replace(/[&<>]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[ch]);
}

function highlight(line) {
  let out = "";
  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    if (ch === "\\") {
      const match = /^\\([a-zA-Z]+|.)/.exec(line.slice(i));
      const token = match ? match[0] : ch;
      out += token === "\\\\" ? token : `<span class="tk-cmd">${escapeHtml(token)}</span>`;
      i += token.length;
    } else if (ch === "{") {
      const end = line.indexOf("}", i);
      if (end < 0) {
        out += escapeHtml(line.slice(i));
        break;
      }
      out += `<span class="tk-arg">${escapeHtml(line.slice(i, end + 1))}</span>`;
      i = end + 1;
    } else if (ch === "[") {
      const end = line.indexOf("]", i);
      if (end < 0) {
        out += escapeHtml(line.slice(i));
        break;
      }
      out += `<span class="tk-opt">${escapeHtml(line.slice(i, end + 1))}</span>`;
      i = end + 1;
    } else {
      out += escapeHtml(ch);
      i += 1;
    }
  }
  return out;
}

export { escapeHtml, highlight };
