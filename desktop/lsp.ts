// The desktop language service (texlab). The page talks JSON-RPC to the
// Rust shell over a loopback WebSocket; the shell owns the texlab process.
//
// Everything here is optional: when texlab is missing or disabled, the
// editor behaves exactly as before.

import { autocompletion, completionKeymap, startCompletion } from "@codemirror/autocomplete";
import type { Extension } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import {
  LSPClient,
  languageServerExtensions,
  type Transport,
} from "@codemirror/lsp-client";

interface EditorLike {
  file: string;
  setLsp(ext: Extension | null): void;
}

interface LspInfo {
  enabled?: boolean;
  available?: boolean;
  ws?: string;
  rootUri?: string;
  version?: string;
}

export interface LspHandle {
  /** The project the page just opened. */
  project(id: string): void;
  /** The file the editor now shows. */
  file(name: string): void;
  dispose(): void;
}

/** `file:///C:/.../<encoded segments>` from the server's root URI. */
function fileUri(root: string, name: string): string {
  const base = root.endsWith("/") ? root : `${root}/`;
  return base + name.split("/").map(encodeURIComponent).join("/");
}

/** A small sanitizer for hover Markdown; texlab is local, but documents are not. */
function sanitizeHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/\son[a-z]+\s*=\s*"[^"]*"/gi, "")
    .replace(/\son[a-z]+\s*=\s*'[^']*'/gi, "")
    .replace(/javascript:/gi, "");
}

function transport(
  url: string,
  opened: (socket: WebSocket) => void,
): Promise<Transport> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const handlers: ((value: string) => void)[] = [];
    socket.onmessage = (event) => {
      const text = typeof event.data === "string" ? event.data : "";
      if (text) for (const handler of handlers) handler(text);
    };
    socket.onerror = () => reject(new Error("texlab WebSocket failed"));
    socket.onopen = () => {
      opened(socket);
      resolve({
        send(text) {
          socket.send(text);
        },
        subscribe(handler) {
          handlers.push(handler);
        },
        unsubscribe(handler) {
          const at = handlers.indexOf(handler);
          if (at >= 0) handlers.splice(at, 1);
        },
      });
    };
  });
}

export function attachLsp(editor: EditorLike): LspHandle {
  let client: LSPClient | null = null;
  let socket: WebSocket | null = null;
  let root = "";
  let project = "";
  let currentFile = "";
  let generation = 0;
  let status = "off";
  let attached = false;

  function teardown(): void {
    try {
      client?.disconnect();
    } catch {
      /* already gone */
    }
    client = null;
    if (socket) {
      try {
        socket.close();
      } catch {
        /* already closed */
      }
      socket = null;
    }
    root = "";
    attached = false;
    status = "off";
    editor.setLsp(null);
  }

  function apply(): void {
    if (!client || !root || !currentFile) return;
    const language = currentFile.toLowerCase().endsWith(".bib") ? "bibtex" : "latex";
    editor.setLsp([
      client.plugin(fileUri(root, currentFile), language),
      autocompletion(),
      keymap.of(completionKeymap),
    ]);
    attached = true;
    console.info(`texlab plugin attached for ${currentFile}`);
  }

  async function open(id: string): Promise<void> {
    if (!id) return;
    if (id === project && client) return;
    const mine = ++generation;
    teardown();
    project = id;
    status = "connecting";
    let info: LspInfo;
    try {
      const response = await fetch(
        `/api/desktop/lsp?project=${encodeURIComponent(id)}`,
        { cache: "no-store" },
      );
      info = (await response.json()) as LspInfo;
    } catch (error) {
      console.warn("language service unavailable", error);
      status = "off";
      return;
    }
    if (mine !== generation) return;
    if (!info.enabled || !info.ws || !info.rootUri) {
      status = "off";
      return;
    }

    try {
      const link = await transport(info.ws, (ws) => {
        socket = ws;
      });
      if (mine !== generation) {
        socket?.close();
        socket = null;
        return;
      }
      const next = new LSPClient({
        rootUri: info.rootUri,
        initializationOptions: { skipDistro: true },
        timeout: 8000,
        sanitizeHTML: sanitizeHtml,
        extensions: languageServerExtensions(),
      }).connect(link);
      await next.initializing;
      if (mine !== generation) {
        next.disconnect();
        socket?.close();
        socket = null;
        return;
      }
      client = next;
      root = info.rootUri;
      next.notification("workspace/didChangeConfiguration", {
        settings: {
          texlab: {
            build: { onSave: false, forwardSearchAfter: false },
            chktex: { onOpenAndSave: false, onEdit: false },
            diagnosticsDelay: 300,
            latexFormatter: "texlab",
            hover: { symbols: "glyph" },
          },
        },
      });
      apply();
      status = "connected";
      console.info(`texlab ${info.version ?? ""} connected`);
    } catch (error) {
      console.warn("texlab connection failed", error);
      teardown();
      status = "failed";
    }
  }

  const handle: LspHandle = {
    project(id) {
      void open(id);
    },
    file(name) {
      if (name === currentFile) return;
      currentFile = name;
      apply();
    },
    dispose() {
      generation += 1;
      teardown();
      project = "";
    },
  };

  // A small read-only handle for the shell's verification script and for
  // status UI added later. It is not an API surface.
  (globalThis as typeof globalThis & { __fastexLsp?: unknown }).__fastexLsp = {
    get status() {
      return status;
    },
    get attached() {
      return attached;
    },
    get project() {
      return project;
    },
    get file() {
      return currentFile;
    },
    get client() {
      return client;
    },
    get view() {
      return (editor as unknown as { view?: unknown }).view;
    },
    complete() {
      const view = (editor as unknown as { view?: Parameters<typeof startCompletion>[0] }).view;
      return view ? startCompletion(view) : false;
    },
  };

  return handle;
}
