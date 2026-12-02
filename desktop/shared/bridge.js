// What a panel may ask of the desktop: open a link in the default browser,
// put a snippet into the editor. Both go through the local server (the native
// side does the work), so no panel talks to Tauri directly.

import { toast } from "./toast.js";

/** The app's own API, with the run's token cookie sent along. */
export async function api(path, body) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.ok === false) {
    throw new Error(result.error || `HTTP ${response.status}`);
  }
  return result;
}

/** A page in the default browser; a failure is reported, not thrown. */
export async function openExternal(url) {
  try {
    await api("/api/desktop/open-url", { url });
  } catch (error) {
    console.warn("FasTex: could not open", url, error);
    toast("The page could not be opened", true);
  }
}

/** Insert `text` at the editor's cursor, leaving the caret `back` from its end. */
export function insertAtCursor(text, back = 0) {
  const api = window.phitexDesktop;
  if (typeof api?.insert !== "function") {
    toast("编辑器还没准备好", true);
    return false;
  }
  api.insert(text, back);
  return true;
}

/** Switch to a page; the tab bar decides whether it exists. */
export function showPage(id) {
  window.fastexTabs?.show(id);
}
