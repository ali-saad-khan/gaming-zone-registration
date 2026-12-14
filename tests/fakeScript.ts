import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import vm from "node:vm";

const code = readFileSync(join(__dirname, "..", "apps-script", "Code.gs"), "utf8");

/** Runs the real Code.gs against an in-memory sheet, cache and lock. */
export function createFakeScript(secret = "s3cret") {
  const rows: string[][] = [];
  let now = Date.parse("2026-12-14T12:00:00Z");
  // The cache honours expiry against the fake clock, like the real one.
  const store = new Map<string, { v: string; exp: number }>();
  const cache = {
    get: (k: string) => {
      const e = store.get(k);
      if (!e || e.exp <= now) return null;
      return e.v;
    },
    put: (k: string, v: string, ttlSeconds = 600) => void store.set(k, { v, exp: now + ttlSeconds * 1000 }),
    remove: (k: string) => void store.delete(k),
  };
  let uuid = 0;
  class FakeDate extends Date {
    constructor(...args: unknown[]) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      if (args.length) super(...(args as [any])); else super(now);
    }
    static now() {
      return now;
    }
  }

  const sheet = {
    getLastRow: () => rows.length,
    getMaxRows: () => 1000,
    setFrozenRows: () => undefined,
    getRange: (r: number, c: number, nr: number, nc: number) => {
      const range = {
        getValues: () => rows.slice(r - 1, r - 1 + nr).map((row) => row.slice(c - 1, c - 1 + nc)),
        setValues: (v: string[][]) => {
          v.forEach((vals, i) => {
            const row = (rows[r - 1 + i] ??= []);
            vals.forEach((val, j) => (row[c - 1 + j] = String(val)));
          });
          return range;
        },
        setNumberFormat: () => range,
        setFontWeight: () => range,
      };
      return range;
    },
  };

  const ctx = vm.createContext({
    ContentService: {
      MimeType: { JSON: "json" },
      createTextOutput: (s: string) => ({ s, setMimeType() { return this; } }),
    },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k: string) => (k === "SHARED_SECRET" ? secret : null) }) },
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: () => sheet, insertSheet: () => sheet }), flush: () => undefined },
    CacheService: { getScriptCache: () => cache },
    Date: FakeDate,
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => undefined }) },
    Utilities: {
      getUuid: () => `00000000-0000-4000-8000-${String(++uuid).padStart(12, "0")}`,
      DigestAlgorithm: { SHA_256: "sha256" },
      // Apps Script returns signed bytes (-128..127)
      computeDigest: (alg: string, text: string) => Array.from(createHash(alg).update(text).digest()).map((b) => (b > 127 ? b - 256 : b)),
    },
  });
  vm.runInContext(code, ctx);
  const doPost = (ctx as unknown as { doPost: (e: unknown) => { s: string } }).doPost;

  return {
    /** Registrations only (row 1 is the header the script creates). */
    get data() {
      return rows.slice(1);
    },
    /** Move the fake clock forward (cache entries and code expiry follow it). */
    advance: (ms: number) => void (now += ms),
    /** Forget everything cached (simulates eviction). */
    clearCache: () => store.clear(),
    cache,
    call: (body: Record<string, unknown>): Record<string, unknown> =>
      JSON.parse(doPost({ postData: { contents: JSON.stringify({ secret, ...body }) } }).s) as Record<string, unknown>,
  };
}

export const TOKEN_A = "11111111-1111-4111-8111-111111111111";
export const uuidN = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const TOKEN_B = "22222222-2222-4222-8222-222222222222";
