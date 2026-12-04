import { z } from "zod";
import { getSupabase } from "../supabase";
import { friendlyError } from "./travel";
import { DOCUMENT_BUCKET, checkDocumentFile, documentPath } from "./documents";

/**
 * Rename, Replace and Delete for a ticket or other document on a travel
 * request (20261204200000_document_edits.sql).
 *
 * The Travel Desk and the MD/Director can change any request document; a site
 * manager only those on trips of their own team. The database checks all of
 * it; the checks here only give clear messages first.
 *
 * Nothing is lost: Replace and Delete keep the earlier file in the employee's
 * Travel History (Travel Desk and MD/Director only). Everyone else sees the
 * current file only.
 */

/** Shown next to the actions: an uploaded file cannot be edited in the browser. */
export const EDIT_CONTENTS_NOTE =
  "To change what is inside a file, download it, edit it in another app (for example a PDF editor), then use Replace to upload the new version.";

export const documentNameSchema = z
  .string()
  .trim()
  .min(1, "Type a name for the document.")
  .max(255, "Please keep the name under 255 characters.")
  // eslint-disable-next-line no-control-regex
  .refine((v) => !/[/\\\u0000-\u001f\u007f]/.test(v), { message: "The name cannot contain / or \\." });

/** Keeps the file's extension when a new name leaves it out ("Delhi ticket" -> "Delhi ticket.pdf"). */
export function keepExtension(newName: string, oldName: string): string {
  const name = newName.trim();
  const ext = /\.([A-Za-z0-9]{1,5})$/.exec(oldName)?.[0] ?? "";
  if (!ext || !name || name.toLowerCase().endsWith(ext.toLowerCase())) return name;
  return `${name}${ext}`;
}

/** The name to save, or an error message to show. */
export function checkNewName(newName: string, oldName: string): { ok: true; name: string } | { ok: false; error: string } {
  const parsed = documentNameSchema.safeParse(newName);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Please check the name." };
  const name = keepExtension(parsed.data, oldName);
  if (name.length > 255) return { ok: false, error: "Please keep the name under 255 characters." };
  return { ok: true, name };
}

export async function renameDocument(doc: { id: string; original_filename: string }, newName: string): Promise<string> {
  const check = checkNewName(newName, doc.original_filename);
  if (!check.ok) throw new Error(check.error);
  const { error } = await getSupabase().rpc("document_rename", { p_document: doc.id, p_name: check.name });
  if (error) throw friendlyError(error, "Could not rename the document. Has the latest SQL been run in Supabase?");
  return check.name;
}

/**
 * Uploads the new file, then swaps it in. If the swap is refused, the new file
 * is removed again so no stray file is left behind.
 */
export async function replaceDocument(doc: { id: string; employee_id: string }, file: File): Promise<string> {
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const check = checkDocumentFile(file.name, file.size, head);
  if (!check.ok) throw new Error(check.error);

  const supabase = getSupabase();
  const path = documentPath(doc.employee_id, check.ext);
  const { error: uploadError } = await supabase.storage.from(DOCUMENT_BUCKET).upload(path, file, { contentType: check.mime, upsert: false });
  if (uploadError) throw new Error("The new file could not be uploaded. The old one is unchanged. Please try again.");

  const { data, error } = await supabase.rpc("document_replace", {
    p_document: doc.id,
    p_storage_path: path,
    p_filename: file.name.slice(0, 255),
    p_mime: check.mime,
    p_size: file.size,
  });
  if (error) {
    await supabase.storage.from(DOCUMENT_BUCKET).remove([path]).catch(() => undefined);
    throw friendlyError(error, "Could not replace the document. The old one is unchanged.");
  }
  return String(data);
}

export async function removeDocument(id: string): Promise<void> {
  const { error } = await getSupabase().rpc("document_remove", { p_document: id });
  if (error) throw friendlyError(error, "Could not delete the document. Has the latest SQL been run in Supabase?");
}

// ---------------------------------------------------------------------------
// Travel History: what happened to each file
// ---------------------------------------------------------------------------

export type DocumentChange = {
  id: string;
  archived_at: string | null;
  archive_reason: "replaced" | "removed" | null;
  archived_by_name: string | null;
  upload_filename: string | null;
};

/** Replaced, deleted and renamed files of one employee (Travel Desk and MD/Director). */
export async function listDocumentChanges(employeeId: string): Promise<Record<string, DocumentChange>> {
  const { data, error } = await getSupabase()
    .from("documents")
    .select("id, archived_at, archive_reason, archived_by_name, upload_filename")
    .eq("employee_id", employeeId)
    .or("archived_at.not.is.null,upload_filename.not.is.null")
    .limit(1000);
  if (error) return {};
  const out: Record<string, DocumentChange> = {};
  for (const row of (data ?? []) as DocumentChange[]) out[row.id] = row;
  return out;
}

/** One line for the Travel History, e.g. "Replaced on 4 Dec 2026, 2:30 pm by Ravi" or "Uploaded as flight.pdf". */
export function changeLabel(change: DocumentChange | undefined, formatWhen: (iso: string) => string): string {
  if (!change) return "";
  const parts: string[] = [];
  if (change.archived_at && change.archive_reason) {
    const what = change.archive_reason === "replaced" ? "Replaced" : "Deleted";
    parts.push(`${what} on ${formatWhen(change.archived_at)}${change.archived_by_name ? ` by ${change.archived_by_name}` : ""}`);
  }
  if (change.upload_filename) parts.push(`Uploaded as ${change.upload_filename}`);
  return parts.join(" · ");
}
