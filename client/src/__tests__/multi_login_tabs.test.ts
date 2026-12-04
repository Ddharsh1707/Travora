import { describe, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { authStorageKey } from "../lib/supabase.ts";

/** A tab's sessionStorage, in memory. */
function fakeStorage(seed: Record<string, string> = {}): Storage {
  const m = new Map(Object.entries(seed));
  return {
    get length() { return m.size; },
    clear: () => m.clear(),
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    key: (i: number) => Array.from(m.keys())[i] ?? null,
    removeItem: (k: string) => { m.delete(k); },
    setItem: (k: string, v: string) => { m.set(k, String(v)); },
  } as Storage;
}

describe("Several logins open at once: one sign-in per tab", () => {
  test("two tabs get different keys, so signing in or out in one never reaches the other", () => {
    const a = authStorageKey(fakeStorage(), false);
    const b = authStorageKey(fakeStorage(), false);
    assert.match(a, /^trapple-auth-.+/);
    assert.notEqual(a, b);
  });
  test("a tab keeps its key across reloads", () => {
    const tab = fakeStorage();
    assert.equal(authStorageKey(tab, false), authStorageKey(tab, false));
  });
  test("a tab signed in before the update stays signed in", () => {
    const tab = fakeStorage({ "trapple-auth": "{session}", "trapple-auth-code-verifier": "v" });
    const key = authStorageKey(tab, false);
    assert.equal(tab.getItem(key), "{session}");
    assert.equal(tab.getItem(`${key}-code-verifier`), "v");
    assert.equal(tab.getItem("trapple-auth"), null);
  });
  test("the installed app keeps its one shared sign-in", () => {
    assert.equal(authStorageKey(fakeStorage(), true), "trapple-auth");
  });
  test("signing out ends only this tab's session", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "client/src/lib/supabaseAuth.ts"), "utf8");
    const signOut = src.slice(src.indexOf("export async function supabaseSignOut"), src.indexOf("export function onSupabaseSignedOut"));
    assert.match(signOut, /auth\.signOut\(\{ scope: "local" \}\)/);
  });
});
