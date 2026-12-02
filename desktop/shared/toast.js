// The one toast: a short line at the bottom of the window. Shared by the
// shell and every panel, so they all look and time the same.

const node = () => document.getElementById("fx-toast");

let timer = 0;

export function toast(text, bad = false) {
  const box = node();
  if (!box) return;
  box.textContent = text;
  box.classList.toggle("bad", Boolean(bad));
  box.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => {
    box.hidden = true;
  }, 2600);
}
