// The "LaTeX Tables Generator" help block under the output options: the
// site's own sections in Chinese, laid out like its bottom block (a grey band
// with a 46em column of running text) and folded by clicking its heading, as
// "Output options" is.
//
// Split out of latex-tables.js: the element helper is handed in, and its links
// open through links.js, so it owns no other state.

import { openSitePage } from "./links.js";

export function createGuide({ el }) {
  // ------------------------------------------------------------------- guide
  // The page's "LaTeX Tables Generator" help block, in Chinese: the site's own
  // sections, laid out like its bottom block (a grey band with a 46em column of
  // running text) and folded by clicking its heading, as "Output options" is.

  const GUIDE_COLLAPSED_KEY = "fastex.tables.guide.collapsed";

  let guideCollapsed = false;
  try {
    guideCollapsed = localStorage.getItem(GUIDE_COLLAPSED_KEY) === "1";
  } catch {
    /* storage blocked: the block starts open */
  }

  function gCode(text) {
    return el("code", { text });
  }

  function gLink(path, text) {
    const link = el("a", { href: "#", text });
    link.addEventListener("click", (event) => {
      event.preventDefault();
      // A "#..." target is a section of this block, not a page of the site.
      if (path.startsWith("#")) {
        const target = document.getElementById(path.slice(1));
        target?.scrollIntoView({ block: "start", behavior: "smooth" });
        return;
      }
      openSitePage(path);
    });
    return link;
  }

  function gP(...children) {
    return el("p", {}, ...children);
  }

  function gList(tag, items) {
    return el(tag, {}, items.map((item) => el("li", {}, ...item)));
  }

  function gDl(pairs) {
    const list = el("dl");
    for (const [term, answer] of pairs) {
      list.append(el("dt", {}, ...term), el("dd", {}, ...answer));
    }
    return list;
  }

  function guideBody() {
    return [
      el("h2", { text: "如何使用 LaTeX 表格生成器？" }),
      gList("ol", [
        [
          el("strong", { text: "输入数据。" }),
          "从电子表格（Excel、Google Sheets、LibreOffice Calc）或网页上的表格复制单元格，点击一个单元格并按 Ctrl+V：表格会自动扩展以容纳它们。也可以点击单元格直接输入：输入会替换原有文字，双击或按 Enter 则编辑已有文字（按 Esc 或点击别处结束编辑）。Tab 和方向键移动到下一个单元格；在最后一个单元格按 Tab 会新增一行。用表格下方或右侧的 ",
          el("strong", { text: "+" }),
          " 在末尾添加行或列，用 ",
          el("em", { text: "行" }),
          " 和 ",
          el("em", { text: "列" }),
          " 菜单（或右键点击单元格）可在任意位置增删行列。也可以通过 ",
          el("strong", { text: "文件 / 导入 CSV 或 Excel 文件" }),
          " 导入 Excel 工作簿或 CSV 文件，或把它拖到表格上。",
        ],
        [
          el("strong", { text: "设置格式。" }),
          "单击、拖动或用 Shift 加方向键选择单元格（Ctrl+单击可加选一个单元格），然后合并单元格、对齐文字、加粗或倾斜，并用工具栏以及 ",
          el("em", { text: "表格" }),
          " 和 ",
          el("em", { text: "单元格" }),
          " 菜单添加或删除边框。",
        ],
        [
          el("strong", { text: "复制代码。" }),
          "编辑时表格的 LaTeX 代码会显示在编辑器下方：点击 ",
          el("strong", { text: "复制到剪贴板" }),
          " 并粘贴到文档中。代码下方的选项可设置表格的样式、标题、位置和宽度；表格所需的宏包列在代码顶部的注释里。",
        ],
      ]),
      gP(
        "要编辑已有的 LaTeX 表格，复制它的代码，点击一个单元格并按 Ctrl+V：表格会从代码中读出，包括合并的单元格、规则线、颜色和标题。",
        el("strong", { text: "文件 / 导入 LaTeX 代码" }),
        " 也有同样的效果。",
      ),
      gP(
        "想自己写代码，请看我们的 ",
        gLink("/latex-tables-cheat-sheet", "LaTeX 表格速查表"),
        "：其中有线条、合并单元格、列宽、颜色、标题和长表格的示例，以及 LaTeX 由这些示例生成的表格。初次使用 LaTeX 表格？指南 ",
        gLink("/guides/latex-tables", "如何在 LaTeX 中创建表格"),
        " 会一步步带您完成，",
        gLink("/guides/excel-to-latex", "Excel 转 LaTeX"),
        " 则演示如何把电子表格中的表格转换为 LaTeX 格式。",
      ),

      el("h2", { text: "标准样式还是 booktabs 样式？" }),
      gP(
        "想要更专业的表格外观，可以试试 ",
        gLink("https://ctan.org/pkg/booktabs", "booktabs"),
        " 样式（代码下方选项中的 ",
        el("strong", { text: "样式：Booktabs" }),
        "）。它的表格看起来就像书籍和科学论文中的表格：",
      ),
      gList("ul", [
        ["没有竖线，"],
        ["横线上方和下方留有更多空间，"],
        ["表格顶部和底部的线比行之间的线更粗，并且没有双线。"],
      ]),
      gP(
        "表格的水平边框会变成这些规则线：上边框 ",
        gCode("\\toprule"),
        "、下边框 ",
        gCode("\\bottomrule"),
        "，其余为 ",
        gCode("\\midrule"),
        "（只在部分列下方时是 ",
        gCode("\\cmidrule"),
        "）。所以请给表格加上边框和下边框，例如使用 ",
        el("strong", { text: "表格 / 添加水平边框" }),
        "。",
      ),

      el("h2", { id: "tg-guide-long-text", text: "一列中的长文本" }),
      gP(
        "列的宽度等于其最长文字的宽度。要让文字自动换行，请给列指定宽度：把表头右边缘拖动到表格上方，或右键点击表头并选择 ",
        el("strong", { text: "设置列宽" }),
        "（双击边缘可让列宽重新等于文字宽度）。此列会变成该宽度的 ",
        gCode("p{}"),
        " 列。若想让表格与页面上的文字同宽，请在选项中选择 ",
        el("strong", { text: "宽度：换行至文本宽度" }),
        "：设置了宽度的列会共享其他列剩余的空间（",
        gCode("tabularx"),
        " 表格）。把表格缩放到文本宽度会同时缩小其中的文字，大多数排版规范并不建议这样做。",
      ),

      el("h2", { text: "特殊字符与 LaTeX 命令" }),
      gP(
        "在 LaTeX 中具有特殊含义的字符，例如 ",
        gCode("%"),
        "、",
        gCode("&"),
        "、",
        gCode("_"),
        "、",
        gCode("#"),
        " 或 ",
        gCode("$"),
        "，会被转义，因此单元格会按输入的样子打印。要在单元格中写 LaTeX，例如数学公式（",
        gCode("$x^2$"),
        "）或 ",
        gCode("\\cite{key}"),
        "，请在选项中取消勾选 ",
        el("strong", { text: "转义特殊字符" }),
        "。",
      ),

      el("h2", { text: "将 Excel、Word 或 CSV 转换为 LaTeX" }),
      gP(
        "在 Excel、Google Sheets 或 LibreOffice Calc 中选中单元格并复制，点击编辑器左上角的单元格，然后按 Ctrl+V。合并单元格、粗体文字、对齐方式、颜色和边框都会一并粘贴过来。从 Word、Google Docs 或网页复制的表格也可以用同样的方式粘贴。要导入整个文件，请选择 ",
        el("strong", { text: "文件 / 导入 CSV 或 Excel 文件" }),
        "：它可以读取 ",
        gCode(".csv"),
        " 文件和 Excel 工作簿（",
        gCode(".xlsx"),
        "），如果有多个工作表会询问导入哪一个。",
      ),
      gP(
        "反过来也可以。要把 LaTeX 表格复制到 Excel，复制它的代码，点击编辑器中的一个单元格并按 Ctrl+V；然后按 Ctrl+A 全选、按 Ctrl+C 复制，再粘贴到电子表格中。或者选择 ",
        el("strong", { text: "文件 / 下载为 CSV" }),
        "。",
      ),

      el("h2", { text: "在 Overleaf 中使用表格" }),
      gP(
        "想看到表格排版后的样子，点击 ",
        el("strong", { text: "复制到剪贴板" }),
        " 旁边的 ",
        el("strong", { text: "在 Overleaf 中打开" }),
        "。它会在新浏览器标签页中以新项目的形式在 ",
        gLink("https://www.overleaf.com/", "Overleaf"),
        " 中打开表格：一个包含表格所需全部宏包的完整文档，Overleaf 会自动编译。只有在您点击该按钮时，表格代码才会发送到 Overleaf。",
      ),
      gP("要把表格放进已有的文档："),
      gList("ol", [
        [
          "点击 ",
          el("strong", { text: "复制到剪贴板" }),
          "，把代码粘贴到 ",
          gCode(".tex"),
          " 文件中表格所在的位置，即 ",
          gCode("\\begin{document}"),
          " 与 ",
          gCode("\\end{document}"),
          " 之间。",
        ],
        [
          "如果代码以 ",
          el("em", { text: "请将以下必需的宏包添加到文档导言区" }),
          " 开头，请把它下面的每一行 ",
          gCode("\\usepackage"),
          " 复制到导言区（即 ",
          gCode("\\begin{document}"),
          " 之前的部分），并删除行首的 ",
          gCode("%"),
          "。",
        ],
      ]),
      gP(
        "想在别的 LaTeX 编辑器（例如 TeXstudio）中单独试用表格，请在选项中勾选 ",
        el("strong", { text: "完整文档" }),
        "。这样代码就是一个包含所需宏包的完整文档。",
      ),

      el("h2", { text: "常见问题" }),
      gDl([
        [
          ["未定义的控制序列：", gCode("\\toprule"), "、", gCode("\\multirow"), " 或 ", gCode("\\cellcolor")],
          [
            "缺少宏包。把代码顶部注释中的 ",
            gCode("\\usepackage"),
            " 行添加到导言区。",
          ],
        ],
        [
          ["表格出现在页面顶部，或者跑到了下一页"],
          [
            gCode("table"),
            " 环境是浮动体：LaTeX 会把它放在最合适的位置。",
            gCode("\\begin{table}"),
            " 后的空 ",
            gCode("[]"),
            " 使用 LaTeX 的默认位置。在其中写 ",
            gCode("[h]"),
            " 可以让表格在合适时留在文字所在处，写 ",
            gCode("[!htbp]"),
            " 则让 LaTeX 尝试更多位置。",
          ],
        ],
        [
          ["表格比页面还宽"],
          [
            "选择 ",
            el("strong", { text: "宽度：换行至文本宽度" }),
            " 让较长的列自动换行，或给某一列指定宽度（参见 ",
            gLink("#tg-guide-long-text", "一列中的长文本"),
            "）。把 ",
            el("strong", { text: "文字大小" }),
            " 设为 ",
            el("strong", { text: "小" }),
            "、",
            el("strong", { text: "列间距" }),
            " 设为 ",
            el("strong", { text: "窄" }),
            "，由许多短列组成的表格会变窄。",
            el("strong", { text: "旋转到横向页面" }),
            " 可以让宽表格独占一页。",
          ],
        ],
        [
          ["表格比双栏文档的一列还宽"],
          [
            "在 ",
            el("em", { text: "位置" }),
            " 下勾选 ",
            el("strong", { text: "跨越双栏文档的两栏" }),
            "：此时表格与两栏同宽，位于页面顶部（",
            gCode("table*"),
            "）。",
          ],
        ],
        [
          ["行与行之间太挤"],
          [
            "在 ",
            el("em", { text: "间距" }),
            " 下把 ",
            el("strong", { text: "行高" }),
            " 设为 1.2× 或 1.5×。",
          ],
        ],
        [
          ["表格无法在一页内放下"],
          [
            "勾选 ",
            el("em", { text: "长表格" }),
            " 下的 ",
            el("strong", { text: "跨页显示" }),
            "。表格会延续到下一页，并可以在那里重复显示表头行。",
          ],
        ],
      ]),

      el("h2", { text: "其他表格格式" }),
      gP(
        "同一个编辑器还能生成用于 ",
        gLink("/html_tables", "HTML"),
        "、",
        gLink("/markdown_tables", "Markdown"),
        "、",
        gLink("/text_tables", "纯文本"),
        "、",
        gLink("/typst_tables", "Typst"),
        "、",
        gLink("/mediawiki_tables", "MediaWiki"),
        " 和 ",
        gLink("/asciidoc_tables", "AsciiDoc"),
        " 的表格。在同一浏览器标签页中打开另一种格式的页面，表格就在那里；文件 / 最近表格会列出您以前做过的表格。我们的 ",
        gLink("/guides/", "指南"),
        " 演示如何手工制作各种格式的表格。",
      ),
    ];
  }

  const guideContent = el("div", { class: "tg-guide-body" }, guideBody());
  const guideTitle = el(
    "h1",
    { class: "tg-guide-title", role: "button", tabindex: "0", "aria-expanded": "true" },
    el("b", { class: "tg-guide-caret" }),
    el("em", { text: "LaTeX" }),
    " 表格生成器",
  );
  const guide = el("section", { class: "tg-guide" }, guideTitle, guideContent);

  function renderGuide() {
    guide.classList.toggle("collapsed", guideCollapsed);
    guideTitle.setAttribute("aria-expanded", String(!guideCollapsed));
    guideContent.hidden = guideCollapsed;
  }

  function toggleGuide() {
    guideCollapsed = !guideCollapsed;
    try {
      localStorage.setItem(GUIDE_COLLAPSED_KEY, guideCollapsed ? "1" : "0");
    } catch {
      /* storage blocked: folding still works for this session */
    }
    renderGuide();
  }

  guideTitle.addEventListener("click", toggleGuide);
  guideTitle.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    toggleGuide();
  });
  renderGuide();
  return { guide, toggleGuide };
}
