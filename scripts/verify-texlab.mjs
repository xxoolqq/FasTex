#!/usr/bin/env node
// P0 check for the bundled LaTeX language server. It speaks LSP with texlab
// over stdio and prints the pieces FasTex needs: diagnostics, completion and
// hover for a real project on disk.
//
//   node scripts/verify-texlab.mjs
//   node scripts/verify-texlab.mjs --texlab path/to/texlab.exe --project path/to/project

import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const project = path.resolve(
  arg("--project", path.join(os.homedir(), "Documents", "FasTex", "projects", "sample-Article")),
);
const texlab = path.resolve(
  arg(
    "--texlab",
    process.env.FASTEX_TEXLAB ??
      path.join("src-tauri", "binaries", "texlab-x86_64-pc-windows-msvc.exe"),
  ),
);

const main = path.join(project, "main.tex");
const rootUri = pathToFileURL(project).href.replace(/\/?$/, "/");
const uri = pathToFileURL(main).href;
const text = await fs.readFile(main, "utf8");

const child = spawn(texlab, [], {
  cwd: project,
  stdio: ["pipe", "pipe", "pipe"],
  windowsHide: true,
  env: { ...process.env, RUST_LOG: "warn" },
});

let nextID = 0;
const waiting = new Map();
let pending = Buffer.alloc(0);
let diagnostics = [];
const started = Date.now();

function send(message) {
  const json = JSON.stringify(message);
  child.stdin.write(`Content-Length: ${Buffer.byteLength(json)}\r\n\r\n${json}`);
}

function request(method, params) {
  const id = ++nextID;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    send({ jsonrpc: "2.0", id, method, params });
    setTimeout(() => {
      if (waiting.delete(id)) reject(new Error(`${method} timed out`));
    }, 8000);
  });
}

function notify(method, params) {
  send({ jsonrpc: "2.0", method, params });
}

child.stderr.on("data", (data) => {
  const line = data.toString().trim();
  if (line) console.error(`[texlab] ${line}`);
});

child.on("error", (error) => {
  console.error(error);
  process.exit(1);
});

child.stdout.on("data", (chunk) => {
  pending = Buffer.concat([pending, chunk]);
  for (;;) {
    const end = pending.indexOf("\r\n\r\n");
    if (end < 0) return;
    const header = pending.subarray(0, end).toString("ascii");
    const match = /Content-Length:\s*(\d+)/i.exec(header);
    if (!match) {
      pending = pending.subarray(end + 4);
      continue;
    }
    const length = Number(match[1]);
    const start = end + 4;
    if (pending.length < start + length) return;
    const body = pending.subarray(start, start + length).toString("utf8");
    pending = pending.subarray(start + length);
    const message = JSON.parse(body);
    if (message.id && waiting.has(message.id)) {
      const waiter = waiting.get(message.id);
      waiting.delete(message.id);
      if (message.error) waiter.reject(new Error(message.error.message));
      else waiter.resolve(message.result);
    } else if (message.method === "textDocument/publishDiagnostics") {
      diagnostics = message.params.diagnostics ?? [];
    } else if (message.method === "window/showMessage") {
      console.error(`[texlab message] ${message.params.message}`);
    }
    // Requests from the server are not needed for this check; answer with null.
    if (message.method && message.id != null) {
      send({ jsonrpc: "2.0", id: message.id, result: null });
    }
  }
});

function finish(code) {
  try {
    child.kill();
  } catch {}
  console.log(`checked in ${Date.now() - started} ms`);
  process.exit(code);
}

setTimeout(() => {
  console.error("texlab check timed out");
  finish(1);
}, 15000);

const init = await request("initialize", {
  processId: process.pid,
  clientInfo: { name: "FasTex verify" },
  rootUri,
  capabilities: {
    textDocument: {
      completion: { completionItem: { snippetSupport: true } },
      hover: { contentFormat: ["markdown", "plaintext"] },
      publishDiagnostics: {},
    },
  },
  initializationOptions: process.env.NO_SKIP_DISTRO ? {} : { skipDistro: true },
});
console.log(`server: ${init.serverInfo?.name} ${init.serverInfo?.version}`);
notify("initialized", {});

notify("textDocument/didOpen", {
  textDocument: { uri, languageId: "latex", version: 1, text },
});

await new Promise((resolve) => setTimeout(resolve, 1200));
console.log(`diagnostics: ${diagnostics.length}`);
for (const diagnostic of diagnostics.slice(0, 5)) {
  console.log(`  line ${diagnostic.range.start.line + 1}: ${diagnostic.message}`);
}

const completion = await request("textDocument/completion", {
  textDocument: { uri },
  position: { line: 1, character: 1 },
  context: { triggerKind: 1 },
});
const items = Array.isArray(completion) ? completion : completion?.items ?? [];
console.log(`completion: ${items.length} items; first: ${items.slice(0, 5).map((i) => i.label).join(", ")}`);

const hover = await request("textDocument/hover", {
  textDocument: { uri },
  position: { line: 5, character: 2 },
});
const contents = hover?.contents;
const hoverText = typeof contents === "string" ? contents : contents?.value ?? "";
console.log(`hover: ${hoverText.replace(/\s+/g, " ").slice(0, 160)}`);

const definition = await request("textDocument/definition", {
  textDocument: { uri },
  position: { line: 3, character: 12 },
});
const defs = Array.isArray(definition) ? definition : definition ? [definition] : [];
console.log(`definition: ${defs.length} target(s)${defs[0]?.range ? ` at line ${defs[0].range.start.line + 1}` : ""}`);

try {
  await request("shutdown", null);
  notify("exit", null);
} catch {}
setTimeout(() => finish(0), 300);
