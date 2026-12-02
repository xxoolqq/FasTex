// Links this panel offers: the LaTeX Tables Generator pages it mirrors, plus
// the templates' own documentation. A path is completed with the site's
// domain; opening goes through the desktop bridge, so the panel never
// navigates away from the editor.

import { openExternal } from "../../shared/bridge.js";

const SITE = "https://www.tablesgenerator.com";

/** Opens a path on the site this panel mirrors (or an absolute URL). */
export function openSitePage(path) {
  return openExternal(path.startsWith("http") ? path : `${SITE}${path}`);
}
