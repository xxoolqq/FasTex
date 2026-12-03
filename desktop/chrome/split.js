// A draggable divider between the source editor and the rendered PDF.
//
// The page's own layout (upstream apps/web/src/style.ts) is one flex row:
//
//   .phx-body > .phx-tree   the files, 200px
//             > .phx-ed     the source editor, flex 1 1 45%
//             > .phx-pages  the PDF, flex 1 1 55%
//
// This module inserts a handle between the last two and drives both widths
// from one ratio, remembered in localStorage. Below the page's 760px break
// the layout turns into a column (editor above pages), so the handle hides and
// the page's own widths come back.

const KEY = "fastex.split";
const DEFAULT = 0.45;
/** Neither side goes below this while there is room (the ratio alone would let one collapse). */
const MIN_EDITOR = 220;
const MIN_PREVIEW = 260;
/** The page's own breakpoint: `.phx-body` becomes a column there. */
const NARROW = matchMedia("(max-width: 760px)");

const clamp = (value, lo, hi) => Math.min(Math.max(value, lo), hi);

function savedRatio() {
  try {
    const value = Number(localStorage.getItem(KEY));
    return Number.isFinite(value) && value > 0 && value < 1 ? value : null;
  } catch {
    return null;
  }
}

function keepRatio(ratio) {
  try {
    localStorage.setItem(KEY, String(ratio));
  } catch {
    /* the page keeps nothing; the drag still holds for this session */
  }
}

function forgetRatio() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* nothing kept, nothing to forget */
  }
}

/** Adds the handle once the app has mounted its `.phx-body`; true when it is in. */
function mount() {
  const body = document.querySelector(".phx-body");
  const editor = body?.querySelector(":scope > .phx-ed");
  const pages = body?.querySelector(":scope > .phx-pages");
  if (!body || !editor || !pages) return false;
  if (body.querySelector(":scope > .fx-split")) return true;

  const handle = document.createElement("div");
  handle.className = "fx-split";
  handle.tabIndex = 0;
  handle.title = "拖动改变宽度，双击恢复默认";
  handle.setAttribute("role", "separator");
  handle.setAttribute("aria-orientation", "vertical");
  handle.setAttribute("aria-label", "源码与 PDF 的分界：拖动改变宽度，双击恢复默认");
  pages.before(handle);
  body.classList.add("fx-split-on");

  /** Where the two columns start and how much room they share (the files tree and the handle aside). */
  function metrics() {
    const tree = body.querySelector(":scope > .phx-tree");
    const treeWidth =
      tree && getComputedStyle(tree).display !== "none"
        ? tree.getBoundingClientRect().width
        : 0;
    return {
      room: body.clientWidth - treeWidth - handle.getBoundingClientRect().width,
      left: body.getBoundingClientRect().left + treeWidth,
    };
  }

  /** The ratio's range: both columns keep a workable width on a small window. */
  function limits(room) {
    return [
      Math.min(MIN_EDITOR / room, DEFAULT),
      Math.max(1 - MIN_PREVIEW / room, 0.55),
    ];
  }

  let ratio = savedRatio() ?? DEFAULT;

  function layout() {
    const { room } = metrics();
    // A column, or no room for two readable widths: the page's own layout.
    if (NARROW.matches || room < 320) {
      editor.style.flex = "";
      pages.style.flex = "";
      return;
    }
    const [lo, hi] = limits(room);
    ratio = clamp(ratio, lo, hi);
    editor.style.flex = `0 0 ${Math.round(room * ratio)}px`;
    pages.style.flex = "1 1 0";
    handle.setAttribute("aria-valuenow", String(Math.round(ratio * 100)));
    handle.setAttribute("aria-valuemin", String(Math.round(lo * 100)));
    handle.setAttribute("aria-valuemax", String(Math.round(hi * 100)));
  }

  function show(next) {
    ratio = next;
    layout();
  }

  handle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || NARROW.matches) return;
    event.preventDefault();
    try {
      handle.setPointerCapture(event.pointerId);
    } catch {
      /* no capture: the moves still arrive while the pointer is over the handle */
    }
    handle.classList.add("dragging");
    document.body.classList.add("fx-splitting");
  });

  handle.addEventListener("pointermove", (event) => {
    if (!handle.classList.contains("dragging") || NARROW.matches) return;
    const { room, left } = metrics();
    if (room < 320) return;
    const [lo, hi] = limits(room);
    show(clamp((event.clientX - left) / room, lo, hi));
  });

  function endDrag(event) {
    if (!handle.classList.contains("dragging")) return;
    handle.classList.remove("dragging");
    document.body.classList.remove("fx-splitting");
    if (event?.pointerId !== undefined) {
      try {
        handle.releasePointerCapture(event.pointerId);
      } catch {
        /* it was never captured, or is already released */
      }
    }
    keepRatio(ratio);
  }

  handle.addEventListener("pointerup", endDrag);
  handle.addEventListener("pointercancel", endDrag);
  handle.addEventListener("lostpointercapture", endDrag);

  handle.addEventListener("dblclick", () => {
    show(DEFAULT);
    forgetRatio();
  });

  handle.addEventListener("keydown", (event) => {
    const step = event.shiftKey ? 0.05 : 0.02;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      show(ratio + (event.key === "ArrowLeft" ? -step : step));
      keepRatio(ratio);
    } else if (event.key === "Home") {
      event.preventDefault();
      show(DEFAULT);
      forgetRatio();
    }
  });

  // The column breakpoint swaps in and out: the inline widths are dropped on
  // the way in and restored from the ratio on the way out.
  NARROW.addEventListener("change", layout);
  addEventListener("resize", () => {
    if (!NARROW.matches) requestAnimationFrame(layout);
  });

  layout();
  return true;
}

if (!mount()) {
  const app = document.getElementById("app") ?? document.body;
  const observer = new MutationObserver(() => {
    if (mount()) observer.disconnect();
  });
  observer.observe(app, { childList: true, subtree: true });
}
