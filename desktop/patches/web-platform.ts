// The desktop build's platform: keep the browser's IndexedDB for the caches
// (Shelf packs, core state, release), but put the user's projects and their
// versions on disk through the Tauri shell's local /api/store endpoints.
//
// The shared store.ts only sees the KeyValue interface, so it needs no
// change: the project files become real files under
// %USERPROFILE%\Documents\FasTex\projects\<id>\.

import "../../overleaf/src/platform.ts";
import { platform, setPlatform, type KeyValue } from "../../../common/src/platform.ts";

const base = platform();
const DISK = new Set(["web.projects", "web.versions"]);

/** Uint8Array -> base64, in chunks: an image may be several MB. */
function b64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

function unb64(text: string): Uint8Array {
  const bin = atob(text);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Projects carry binaries (figures); JSON carries them as base64. */
function encode(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  const o = value as Record<string, unknown>;
  if (o.binaries && typeof o.binaries === "object") {
    const bins = o.binaries as Record<string, unknown>;
    const encoded: Record<string, unknown> = {};
    for (const [name, data] of Object.entries(bins)) {
      if (data instanceof Uint8Array) encoded[name] = b64(data);
      else if (data instanceof ArrayBuffer) encoded[name] = b64(new Uint8Array(data));
      else encoded[name] = data;
    }
    return { ...o, binaries: encoded };
  }
  return value;
}

function decode(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  const o = value as Record<string, unknown>;
  if (o.binaries && typeof o.binaries === "object") {
    const bins = o.binaries as Record<string, unknown>;
    const decoded: Record<string, unknown> = {};
    for (const [name, data] of Object.entries(bins)) {
      decoded[name] = typeof data === "string" ? unb64(data) : data;
    }
    return { ...o, binaries: decoded };
  }
  return value;
}

async function json(url: string, init?: RequestInit): Promise<unknown> {
  const r = await fetch(url, init);
  if (!r.ok) {
    let detail = "";
    try {
      detail = await r.text();
    } catch {}
    throw new Error(`${url}: ${r.status} ${detail}`);
  }
  return await r.json();
}

const disk: KeyValue = {
  async get<T>(store: string, key: string): Promise<T | undefined> {
    const r = await fetch(
      `/api/store/${encodeURIComponent(store)}/${encodeURIComponent(key)}`,
      { cache: "no-store" },
    );
    if (r.status === 404) return undefined;
    if (!r.ok) throw new Error(`${store}/${key}: ${r.status} ${await r.text()}`);
    return decode(await r.json()) as T;
  },
  async all<T>(store: string): Promise<Map<string, T>> {
    const obj = (await json(`/api/store/${encodeURIComponent(store)}`)) as Record<string, unknown>;
    return new Map(Object.entries(obj).map(([k, v]) => [k, decode(v) as T]));
  },
  async write(ops): Promise<void> {
    const body = {
      ops: ops.map(([store, key, value]) => [
        store,
        key,
        value === undefined ? null : encode(value),
      ]),
    };
    await json("/api/store", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  },
  async clear(stores: string[]): Promise<void> {
    await json("/api/store/clear", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ stores }),
    });
  },
};

const kv: KeyValue = {
  get: (store, key) => (DISK.has(store) ? disk.get(store, key) : base.kv.get(store, key)),
  all: (store) => (DISK.has(store) ? disk.all(store) : base.kv.all(store)),
  async write(ops) {
    const onDisk = ops.filter(([store]) => DISK.has(store));
    const inBrowser = ops.filter(([store]) => !DISK.has(store));
    await Promise.all([
      onDisk.length ? disk.write(onDisk) : Promise.resolve(),
      inBrowser.length ? base.kv.write(inBrowser) : Promise.resolve(),
    ]);
  },
  async clear(stores) {
    const onDisk = stores.filter((store) => DISK.has(store));
    const inBrowser = stores.filter((store) => !DISK.has(store));
    await Promise.all([
      onDisk.length ? disk.clear(onDisk) : Promise.resolve(),
      inBrowser.length ? base.kv.clear(inBrowser) : Promise.resolve(),
    ]);
  },
};

setPlatform({ ...base, kv });
