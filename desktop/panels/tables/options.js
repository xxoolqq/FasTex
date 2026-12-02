// The "Output options" panel under the generated code: a header that folds
// the panel (and, folded, lists what is not at its default) and the groups of
// choices, each with its hint. The option keys are the site's; they map onto
// the designer's `opts`.
//
// Split out of latex-tables.js with its dependencies handed in: the element
// helper, `opts` (mutated in place), the model and its cell lookup (Booktabs
// rewrites the outer borders), `record` (undo), `render` (redraw the grid) and
// `updateCode` (refresh the code pane).

export function createOptions({ el, opts, model, ownerCell, record, render, updateCode }) {
  // The panel's element; buildOptions() fills it.
  const optionsPanel = el("div", { class: "tg-output" });

  // ----------------------------------------------------------------- options
  // The site's "Output options" panel: a header that collapses it (listing what
  // is not at its default while collapsed) and groups of choices, each with its
  // own hint. The option keys match the site's, and map onto `opts`.

  const OPTION_FIELDS = {
    style: "style",
    caption: "captionPos",
    caption_text: "caption",
    label: "captionLabel",
    center: "center",
    landscape: "landscape",
    two_column: "spanBoth",
    scale: "width",
    text_size: "fontSize",
    row_height: "rowSpacing",
    column_gap: "colSpacing",
    split: "splitPages",
    repeat_header: "repeatHeader",
    continued: "continued",
    document: "complete",
    escape: "escape",
    formatting: "layout",
  };

  const OPTION_INITIAL = {
    style: "standard",
    caption: "none",
    caption_text: "",
    label: "tab:my-table",
    center: true,
    landscape: false,
    two_column: false,
    scale: "natural",
    text_size: "normal",
    row_height: "normal",
    column_gap: "normal",
    split: false,
    repeat_header: false,
    continued: false,
    document: false,
    escape: true,
    formatting: "aligned",
  };

  // Table labels keep the characters the site allows in a \label.
  const LABEL_CHARS = /[a-zA-Z0-9_: -]/;

  const OPTIONS_COLLAPSED_KEY = "fastex.tables.options.collapsed";
  const OPTION_STORE_PREFIX = "fastex.tables.opt.";

  // The site remembers every choice but the style; so does this panel.
  function storeOption(key, value) {
    if (key === "style") return;
    try {
      localStorage.setItem(`${OPTION_STORE_PREFIX}${key}`, JSON.stringify(value));
    } catch {
      /* storage blocked: the option stays for this session */
    }
  }

  function applyStoredOptions() {
    for (const [key, initial] of Object.entries(OPTION_INITIAL)) {
      if (key === "style") continue;
      let stored;
      try {
        const raw = localStorage.getItem(`${OPTION_STORE_PREFIX}${key}`);
        if (raw === null) continue;
        stored = JSON.parse(raw);
      } catch {
        continue;
      }
      if (typeof stored !== typeof initial) continue;
      if (key === "caption_text" || key === "label") {
        if (typeof stored === "string") opts[OPTION_FIELDS[key]] = stored;
        continue;
      }
      opts[OPTION_FIELDS[key]] = stored;
    }
  }

  let optionsCollapsed = false;
  try {
    optionsCollapsed = localStorage.getItem(OPTIONS_COLLAPSED_KEY) === "1";
  } catch {
    /* storage blocked: the panel starts open */
  }

  function optionValues() {
    const values = {};
    for (const [key, field] of Object.entries(OPTION_FIELDS)) values[key] = opts[field];
    return values;
  }

  function sameOption(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
  }

  /** The hint text of a control for the current values, if it has one. */
  function hintText(hint, values, key) {
    if (typeof hint === "function") return hint(values);
    if (hint && typeof hint === "object") return hint[String(Boolean(values[key]))];
    return hint;
  }

  /** The hints a control contributes: its own, then those of disabled choices. */
  function controlHints(control, values) {
    const out = [];
    if (control.type === "choice") {
      const chosen = control.choices.find((choice) => sameOption(choice.value, values[control.key]));
      const own = chosen && chosen.hint !== undefined ? chosen.hint : control.hint;
      const text = hintText(own, values, control.key);
      if (text) out.push(text);
      for (const choice of control.choices) {
        if (choice === chosen || !choice.disabled) continue;
        const denied = choice.disabled(values);
        if (typeof denied === "string") out.push(denied);
      }
    } else if (control.type === "checkbox") {
      const text = hintText(control.hint, values, control.key);
      if (text) out.push(text);
    } else if (control.hint) {
      out.push(control.hint(values));
    }
    return out;
  }

  /** Text split on backticks: the odd parts are shown as inline code. */
  function hintNode(text) {
    const box = el("div", { class: "tg-output-hint" });
    String(text)
      .split("`")
      .forEach((part, index) => {
        if (!part) return;
        box.append(index % 2 ? el("code", { text: part }) : document.createTextNode(part));
      });
    return box;
  }

  function setOption(key, value) {
    opts[OPTION_FIELDS[key]] = value;
    storeOption(key, value);
    if (key === "style" && value === "booktabs") booktabsBorders();
    updateCode();
    renderOptions();
  }

  /** Choosing Booktabs gives the table the rules the style expects, as the site does. */
  function booktabsBorders() {
    const last = model.rows - 1;
    for (let c = 0; c < model.cols; c++) {
      const head = ownerCell(0, c);
      if (head) head.bd = { t: "single", r: false, b: "single", l: false };
      const foot = ownerCell(last, c);
      if (foot) foot.bd = { t: false, r: false, b: "single", l: false };
    }
    render();
    record();
  }

  function controlNode(control, values) {
    if (control.type === "checkbox") {
      const denied = Boolean(control.disabled?.(values));
      const input = el("input", { type: "checkbox", id: `tg-opt-${control.key}` });
      input.checked = Boolean(values[control.key]);
      input.disabled = denied;
      input.addEventListener("change", () => setOption(control.key, input.checked));
      return el("label", { class: "tg-output-option" }, input, el("span", { text: control.label }));
    }
    if (control.type === "text") {
      const label = el("label", { class: "tg-output-option tg-output-text" });
      if (control.grow) label.style.flexGrow = String(control.grow);
      const input = el("input", {
        type: "text",
        id: `tg-opt-${control.key}`,
        placeholder: control.placeholder,
        spellcheck: "false",
      });
      input.value = String(values[control.key] ?? "");
      input.addEventListener("input", () => {
        // While typing the value is kept as is; the label is cleaned on blur.
        opts[OPTION_FIELDS[control.key]] = input.value;
        storeOption(control.key, input.value);
        updateCode();
        updateControlHint(control.key);
      });
      input.addEventListener("change", () => {
        const clean = control.clean ? control.clean(input.value) : input.value;
        if (clean !== input.value) input.value = clean;
        opts[OPTION_FIELDS[control.key]] = clean;
        storeOption(control.key, clean);
        updateCode();
        updateControlHint(control.key);
      });
      label.append(el("span", { class: "tg-output-option-label", text: control.label }), input);
      return label;
    }

    const box = el("div", { class: "tg-output-option", role: "radiogroup" });
    if (control.label) {
      const id = `tg-opt-${control.key}-label`;
      box.setAttribute("aria-labelledby", id);
      box.append(el("span", { class: "tg-output-option-label", id, text: control.label }));
    }
    const choices = el("span", { class: "tg-output-choices" });
    const groupOff = Boolean(control.disabled?.(values));
    control.choices.forEach((choice, index) => {
      const denied = groupOff || Boolean(choice.disabled?.(values));
      const input = el("input", {
        type: "radio",
        name: `tg-opt-${control.key}`,
        id: `tg-opt-${control.key}-${index}`,
        value: choice.value,
      });
      input.checked = sameOption(choice.value, values[control.key]);
      input.disabled = denied;
      input.addEventListener("change", () => {
        if (input.checked) setOption(control.key, choice.value);
      });
      choices.append(
        el(
          "label",
          { class: `tg-output-choice${denied ? " disabled" : ""}` },
          input,
          el("span", { text: choice.label }),
        ),
      );
    });
    box.append(choices);
    return box;
  }

  const OPTION_GROUPS = [
    {
      label: "Style",
      controls: [
        {
          key: "style",
          type: "choice",
          choices: [
            { value: "standard", label: "Standard" },
            {
              value: "booktabs",
              label: "Booktabs (publication style)",
              summary: "booktabs",
              hint:
                "Horizontal rules of varying thickness with space around them, as in journals and books, " +
                "which usually have no vertical lines: any you draw have gaps where they cross the rules. " +
                "Needs `\\usepackage{booktabs}`.",
            },
          ],
        },
      ],
    },
    {
      label: "Caption",
      controls: [
        {
          key: "caption",
          type: "choice",
          choices: [
            {
              value: "none",
              label: "None",
              hint: "A caption numbers the table, and its label lets you refer to it in your text.",
            },
            { value: "above", label: "Above", summary: "caption above" },
            { value: "below", label: "Below", summary: "caption below" },
          ],
        },
        {
          key: "caption_text",
          type: "text",
          label: "Text",
          placeholder: "What the table shows",
          grow: 1,
          newline: true,
          shown: (values) => values.caption !== "none",
        },
        {
          key: "label",
          type: "text",
          label: "Label",
          shown: (values) => values.caption !== "none",
          clean: (text) => Array.from(text).filter((ch) => LABEL_CHARS.test(ch)).join("") || "tab:my-table",
          hint: (values) => `Refer to the table in your text with \`\\ref{${values.label}}\`.`,
        },
      ],
    },
    {
      label: "Placement",
      controls: [
        {
          key: "center",
          type: "checkbox",
          label: "Center horizontally",
          summary: { false: "not centered" },
        },
        {
          key: "landscape",
          type: "checkbox",
          label: "Rotate to a landscape page",
          summary: { true: "landscape" },
          hint: { true: "Puts the table on a page of its own, turned sideways. Needs `\\usepackage{lscape}`." },
        },
        {
          key: "two_column",
          type: "checkbox",
          label: "Span both columns of a two-column document",
          newline: true,
          summary: { true: "spans both columns" },
          disabled: (values) => values.split && "A table split across pages cannot span both columns.",
          hint: {
            true:
              "For a document set in two columns, such as a conference paper: the table is as wide as both (a `table*`), " +
              "and LaTeX puts it at the top of a page.",
          },
        },
      ],
    },
    {
      label: "Width",
      controls: [
        {
          key: "scale",
          type: "choice",
          choices: [
            {
              value: "natural",
              label: "Natural size",
              hint:
                "Columns are as wide as their text. To wrap a column's text, drag the right edge of its header above " +
                "the table (double-click the edge to undo) or right-click the header and choose Set column width.",
            },
            {
              value: "wrap",
              label: "Wrap to text width",
              summary: "wrapped to text width",
              hint:
                "As wide as the text on the page: the columns given a width (or else the one with the longest text) " +
                "wrap their text and share the width that the others leave, in proportion to their widths. Needs " +
                "`\\usepackage{tabularx}`, or `\\usepackage{xltabular}` for a table split across pages.",
            },
            {
              value: "text",
              label: "Scale to text width",
              summary: "scaled to text width",
              disabled: (values) => values.split && "A table split across pages cannot be scaled.",
              hint:
                "Scales the whole table, its text too, to the width of the text on the page. " +
                "Needs `\\usepackage{graphicx}`.",
            },
            {
              value: "column",
              label: "Scale to column width",
              summary: "scaled to column width",
              disabled: (values) =>
                (values.split && "A table split across pages cannot be scaled.") ||
                (values.two_column && !values.split &&
                  "A table that spans both columns cannot be scaled to one column."),
              hint:
                "Scales the whole table, its text too, to the width of a column of a two-column document. " +
                "Needs `\\usepackage{graphicx}`.",
            },
          ],
        },
      ],
    },
    {
      label: "Text size",
      controls: [
        {
          key: "text_size",
          type: "choice",
          choices: [
            { value: "normal", label: "Normal" },
            {
              value: "small",
              label: "Small",
              summary: "small text",
              hint: (values) =>
                "A size smaller than the document's text (`\\small`): often enough to make a wide table fit, " +
                "and it keeps the same size in every table, unlike scaling." +
                (values.split && values.caption !== "none"
                  ? " The caption of a table split across pages has this size too."
                  : ""),
            },
            {
              value: "footnotesize",
              label: "Smaller",
              summary: "smaller text",
              hint: "The size of footnotes (`\\footnotesize`).",
            },
            {
              value: "scriptsize",
              label: "Smallest",
              summary: "smallest text",
              hint:
                "The size of subscripts (`\\scriptsize`): hard to read in print, so better for a table that does " +
                "not fit otherwise.",
            },
          ],
        },
      ],
    },
    {
      label: "Spacing",
      controls: [
        {
          key: "row_height",
          type: "choice",
          label: "Row height",
          choices: [
            { value: "normal", label: "Normal" },
            {
              value: "1.2",
              label: "1.2×",
              summary: "rows 1.2× high",
              hint:
                "Rows 1.2 times as high as usual, which gives their text more room " +
                "(`\\renewcommand{\\arraystretch}{1.2}`).",
            },
            {
              value: "1.5",
              label: "1.5×",
              summary: "rows 1.5× high",
              hint:
                "Rows 1.5 times as high as usual, which gives their text more room " +
                "(`\\renewcommand{\\arraystretch}{1.5}`).",
            },
          ],
        },
        {
          key: "column_gap",
          type: "choice",
          label: "Column gap",
          choices: [
            {
              value: "narrow",
              label: "Narrow",
              summary: "narrow column gaps",
              hint:
                "Half the usual space between columns, which makes a wide table narrower " +
                "(`\\setlength{\\tabcolsep}{3pt}`).",
            },
            { value: "normal", label: "Normal" },
            {
              value: "wide",
              label: "Wide",
              summary: "wide column gaps",
              hint: "Twice the usual space between columns (`\\setlength{\\tabcolsep}{12pt}`).",
            },
          ],
        },
      ],
    },
    {
      label: "Long table",
      controls: [
        {
          key: "split",
          type: "checkbox",
          label: "Split across pages",
          summary: { true: "split across pages" },
          hint: {
            true:
              "The table continues on the next page where it does not fit, and stays where it is in the text. " +
              "Needs `\\usepackage{longtable}`.",
          },
        },
        {
          key: "repeat_header",
          type: "checkbox",
          label: "Repeat the header rows on every page",
          summary: { true: "header repeated" },
          shown: (values) => values.split,
        },
        {
          key: "continued",
          type: "checkbox",
          label: 'Add a "continued from previous page" line',
          summary: { true: "continuation line" },
          shown: (values) => values.split,
        },
      ],
    },
    {
      label: "Code",
      controls: [
        {
          key: "document",
          type: "checkbox",
          label: "Complete document",
          summary: { true: "complete document" },
          hint: {
            true:
              "A whole document with the packages the table needs, ready to compile or to open in an online " +
              "editor such as Overleaf.",
          },
        },
        {
          key: "escape",
          type: "checkbox",
          label: "Escape special characters",
          summary: { false: "LaTeX in cells" },
          hint: {
            true:
              "Characters that LaTeX treats specially, such as `%` `&` `_` `#` `$`, are escaped so that they " +
              "print as typed.",
            false:
              "Cell text goes into the code as it is, so cells can hold LaTeX such as `$x^2$`.",
          },
        },
        {
          key: "formatting",
          type: "choice",
          label: "Layout",
          choices: [
            { value: "aligned", label: "Aligned" },
            {
              value: "compact",
              label: "Compact",
              summary: "compact code",
              hint: "No spaces to line up the columns.",
            },
            {
              value: "smart",
              label: "Smart",
              summary: "smart layout",
              hint: "Aligned, with long rows aligned apart and wrapped.",
            },
          ],
        },
      ],
    },
  ];

  /** The collapsed header's summary: what is no longer at its default. */
  function optionsSummary(values) {
    const parts = [];
    for (const group of OPTION_GROUPS) {
      for (const control of group.controls) {
        if (control.type === "text") continue;
        if (control.shown && !control.shown(values)) continue;
        if (control.disabled && control.disabled(values)) continue;
        if (control.type === "checkbox") {
          const on = Boolean(values[control.key]);
          if (on === Boolean(OPTION_INITIAL[control.key])) continue;
          const summary = control.summary?.[String(on)];
          if (summary) parts.push(summary);
          continue;
        }
        const chosen = control.choices.find((choice) => sameOption(choice.value, values[control.key]));
        if (!chosen || sameOption(chosen.value, OPTION_INITIAL[control.key])) continue;
        if (chosen.disabled && chosen.disabled(values)) continue;
        const summary = chosen.summary !== undefined ? chosen.summary : chosen.label;
        if (summary) parts.push(summary);
      }
    }
    return parts.join(" · ");
  }

  /** Whether every option is at its default (the reset button hides then). */
  function optionsAtDefaults(values) {
    return Object.entries(OPTION_INITIAL).every(([key, value]) =>
      sameOption(values[key], value),
    );
  }

  /** Rebuilds the hint of a control in place, without touching its input. */
  function updateControlHint(key) {
    const node = optionHintNodes.get(key);
    if (!node) return;
    const control = OPTION_GROUPS.flatMap((group) => group.controls).find((c) => c.key === key);
    if (!control) return;
    const values = optionValues();
    const text = hintText(control.hint, values, key);
    const parent = node.parentNode;
    if (!parent) return;
    if (!text) {
      node.remove();
      return;
    }
    const fresh = hintNode(text);
    parent.replaceChild(fresh, node);
    optionHintNodes.set(key, fresh);
  }

  const optionHintNodes = new Map();

  function renderOptions() {
    const values = optionValues();
    optionHintNodes.clear();
    optionsPanel.classList.toggle("collapsed", optionsCollapsed);

    const head = el("div", { class: "tg-output-head" });
    const summary = optionsSummary(values);
    const toggle = el(
      "button",
      {
        type: "button",
        class: "tg-output-toggle",
        "aria-expanded": String(!optionsCollapsed),
      },
      el("b", { class: "tg-caret" }),
      el("span", { text: "Output options" }),
      optionsCollapsed && summary
        ? el("span", { class: "tg-output-summary", text: summary })
        : null,
    );
    toggle.addEventListener("click", () => {
      optionsCollapsed = !optionsCollapsed;
      try {
        localStorage.setItem(OPTIONS_COLLAPSED_KEY, optionsCollapsed ? "1" : "0");
      } catch {
        /* storage blocked: collapsing still works for this session */
      }
      renderOptions();
    });
    head.append(toggle);
    if (!optionsCollapsed && !optionsAtDefaults(values)) {
      const reset = el("button", {
        type: "button",
        class: "tg-output-reset",
        text: "Reset to defaults",
      });
      reset.addEventListener("click", () => {
        for (const [key, value] of Object.entries(OPTION_INITIAL)) {
          opts[OPTION_FIELDS[key]] = value;
          storeOption(key, value);
        }
        updateCode();
        renderOptions();
      });
      head.append(reset);
    }
    optionsPanel.replaceChildren(head);
    if (optionsCollapsed) return;

    const groups = el("div", { class: "tg-output-groups" });
    for (const group of OPTION_GROUPS) {
      const controls = group.controls.filter((control) => !control.shown || control.shown(values));
      if (!controls.length) continue;
      const box = el("div", { class: "tg-output-controls" });
      const hints = [];
      for (const control of controls) {
        if (control.newline) box.append(el("span", { class: "tg-output-break" }));
        box.append(controlNode(control, values));
        // A control's own hint is the first one it contributes; it is the one
        // that has to follow the text typed into its field.
        controlHints(control, values).forEach((text, index) => {
          hints.push({ text, key: index === 0 ? control.key : null });
        });
      }
      const seen = new Set();
      for (const hint of hints) {
        if (!hint.text || seen.has(hint.text)) continue;
        seen.add(hint.text);
        const node = hintNode(hint.text);
        if (hint.key) optionHintNodes.set(hint.key, node);
        box.append(node);
      }
      groups.append(
        el(
          "div",
          { class: "tg-output-group", role: "group" },
          el("div", { class: "tg-output-group-label", text: group.label }),
          box,
        ),
      );
    }
    optionsPanel.append(groups);
  }

  function buildOptions() {
    renderOptions();
  }

  // Exposed for a restored table: picking Booktabs in the panel rewrites the
  // borders, so restoring the option alone must do the same.
  return { panel: optionsPanel, applyStoredOptions, buildOptions, applyBooktabs: booktabsBorders };
}
