import { describe, test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { EDIT_CONTENTS_NOTE, changeLabel, checkNewName, documentNameSchema, keepExtension, type DocumentChange } from "../lib/data/documentEdits.ts";

const root = path.resolve(process.cwd());
const read = (f: string) => fs.readFileSync(path.join(root, f), "utf8");
const MIGRATION = "supabase/migrations/20261204200000_document_edits.sql";

describe("Rename", () => {
  test("keeps the extension when the new name leaves it out", () => {
    assert.equal(keepExtension("Delhi ticket", "flight.pdf"), "Delhi ticket.pdf");
    assert.equal(keepExtension("Delhi ticket.PDF", "flight.pdf"), "Delhi ticket.PDF");
    assert.equal(keepExtension("  Boarding  ", "pass.jpeg"), "Boarding.jpeg");
    assert.equal(keepExtension("Ticket", "no-extension"), "Ticket");
  });

  test("refuses empty names, folders and control characters", () => {
    assert.equal(checkNewName("   ", "a.pdf").ok, false);
    assert.equal(checkNewName("../x.pdf", "a.pdf").ok, false);
    assert.equal(checkNewName("a\\b.pdf", "a.pdf").ok, false);
    assert.equal(checkNewName("bad\u0007name", "a.pdf").ok, false);
    assert.equal(documentNameSchema.safeParse("x".repeat(256)).success, false);
  });

  test("accepts a normal name and trims it", () => {
    assert.deepEqual(checkNewName("  Chennai flight (final) ", "flight.pdf"), { ok: true, name: "Chennai flight (final).pdf" });
  });

  test("a name that only fits without its extension is refused", () => {
    assert.equal(checkNewName("x".repeat(254), "a.pdf").ok, false);
  });
});

describe("Travel History labels", () => {
  const fmt = (iso: string) => iso.slice(0, 10);
  const base: DocumentChange = { id: "1", archived_at: null, archive_reason: null, archived_by_name: null, upload_filename: null };

  test("replaced and deleted files say when and by whom", () => {
    assert.equal(changeLabel({ ...base, archived_at: "2026-12-04T08:00:00Z", archive_reason: "replaced", archived_by_name: "Ravi" }, fmt),
      "Replaced on 2026-12-04 by Ravi");
    assert.equal(changeLabel({ ...base, archived_at: "2026-12-04T08:00:00Z", archive_reason: "removed" }, fmt), "Deleted on 2026-12-04");
  });

  test("a renamed file shows the name it was uploaded with", () => {
    assert.equal(changeLabel({ ...base, upload_filename: "flight.pdf" }, fmt), "Uploaded as flight.pdf");
    assert.equal(changeLabel({ ...base, archived_at: "2026-12-04T08:00:00Z", archive_reason: "removed", upload_filename: "f.pdf" }, fmt),
      "Deleted on 2026-12-04 · Uploaded as f.pdf");
    assert.equal(changeLabel(undefined, fmt), "");
  });

  test("explains that file contents are edited outside the app, then replaced", () => {
    assert.match(EDIT_CONTENTS_NOTE, /download it, edit it in another app/);
    assert.match(EDIT_CONTENTS_NOTE, /Replace/);
  });
});

describe("Permissions are in the database", () => {
  const sql = read(MIGRATION);

  test("Travel Desk / MD, or the site manager of that employee only", () => {
    assert.match(sql, /private\.is_manager\(\)[\s\S]*return 'staff'/);
    assert.match(sql, /a\.employee_id = v_doc\.employee_id\s+and a\.site_manager_id = v_me/);
    assert.match(sql, /You can only change documents on trips of your own team' using errcode = '42501'/);
  });

  test("every action checks who is asking first, and is security definer with an empty search path", () => {
    for (const fn of ["document_rename", "document_replace", "document_remove"]) {
      const body = sql.slice(sql.indexOf(`function public.${fn}(`));
      assert.match(body.slice(0, 400), /security definer\s+set search_path = ''/, fn);
      assert.match(body.slice(0, 500), /private\.document_edit_scope\(p_document\)/, fn);
    }
  });

  test("replace never approves anything: the trip must already be approved or booked", () => {
    assert.match(sql, /v_status not in \('approved', 'booked'\)/);
    assert.doesNotMatch(sql, /update public\.travel_requests/);
  });

  test("old files are kept, request documents cannot be hard-deleted, and site managers lose access to old files", () => {
    assert.match(sql, /archive_reason = 'replaced'/);
    assert.match(sql, /archive_reason = 'removed'/);
    assert.match(sql, /before update or delete on public\.documents/);
    assert.match(sql, /d\.archived_at is null\s+and a\.site_manager_id = private\.current_profile_id\(\)/);
    assert.match(sql, /not private\.document_path_in_use\(name\)/);
  });
});

describe("Screens", () => {
  test("Travel Desk sees the actions only where it can upload", () => {
    const src = read("client/src/pages/travel/RequestTickets.tsx");
    assert.match(src, /\{canUpload && <DocumentActions doc=\{d\}/);
  });

  test("site manager sees the actions on their team's tickets", () => {
    assert.match(read("client/src/pages/travel/SiteTickets.tsx"), /<DocumentActions doc=\{\{ id: d\.document_id/);
  });

  test("Rename, Replace and Delete are offered", () => {
    const src = read("client/src/pages/travel/DocumentActions.tsx");
    for (const label of ["Rename", "Replace", "Delete"]) assert.ok(src.includes(`/> ${label}`) || src.includes(`"${label}"`), label);
  });

  test("lists show current files only; Travel History shows what happened", () => {
    assert.match(read("client/src/lib/data/documents.ts"), /q = q\.is\("archived_at", null\)/);
    assert.match(read("client/src/pages/travel/TravelHistory.tsx"), /changeLabel\(changes\[d\.id\], when\)/);
  });

  test("a failed replace removes the new file again", () => {
    const src = read("client/src/lib/data/documentEdits.ts");
    assert.match(src, /if \(error\) \{\s+await supabase\.storage\.from\(DOCUMENT_BUCKET\)\.remove\(\[path\]\)/);
  });
});
