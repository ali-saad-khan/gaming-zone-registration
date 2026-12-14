import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";

const code = readFileSync(join(__dirname, "..", "apps-script", "Code.gs"), "utf8");

/** Runs the real Code.gs against an in-memory sheet, cache and lock. */
export function createFakeScript(secret = "s3cret") {
  const rows: string[][] = [];
  const cache = new Map<string, string>();
  let uuid = 0;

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
    CacheService: { getScriptCache: () => ({ get: (k: string) => cache.get(k) ?? null, put: (k: string, v: string) => void cache.set(k, v), remove: (k: string) => void cache.delete(k) }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => undefined }) },
    Utilities: { getUuid: () => `00000000-0000-4000-8000-${String(++uuid).padStart(12, "0")}` },
  });
  vm.runInContext(code, ctx);
  const doPost = (ctx as unknown as { doPost: (e: unknown) => { s: string } }).doPost;

  return {
    /** Registrations only (row 1 is the header the script creates). */
    get data() {
      return rows.slice(1);
    },
    cache,
    call: (body: Record<string, unknown>): Record<string, unknown> =>
      JSON.parse(doPost({ postData: { contents: JSON.stringify({ secret, ...body }) } }).s) as Record<string, unknown>,
  };
}

export const TOKEN_A = "11111111-1111-4111-8111-111111111111";
export const TOKEN_B = "22222222-2222-4222-8222-222222222222";
