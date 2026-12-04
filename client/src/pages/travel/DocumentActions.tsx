import { useRef, useState, type FormEvent } from "react";
import { Pencil, RefreshCw, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import ModalPortal from "../../components/ModalPortal";
import { EDIT_CONTENTS_NOTE, checkNewName, removeDocument, renameDocument, replaceDocument } from "../../lib/data/documentEdits";

type EditableDoc = { id: string; employee_id: string; original_filename: string };

/**
 * Rename, Replace and Delete for one ticket on a travel request. Shown to the
 * Travel Desk and MD/Director on the request, and to the employee's own site
 * manager on their Site team page. The database decides who may do what.
 */
export function DocumentActions({ doc, onChanged }: { doc: EditableDoc; onChanged?: () => void }) {
  const [dialog, setDialog] = useState<"rename" | "delete" | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  async function onFile(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    try {
      await replaceDocument(doc, file);
      toast.success(`${doc.original_filename} replaced with ${file.name}.`);
      onChanged?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not replace the document.");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <div className="table-inline-actions mt-1">
      <button type="button" className="table-action" disabled={busy} onClick={() => setDialog("rename")} aria-label={`Rename ${doc.original_filename}`}>
        <Pencil size={13} /> Rename
      </button>
      <button type="button" className="table-action" disabled={busy} onClick={() => input.current?.click()} aria-label={`Replace ${doc.original_filename}`} title={EDIT_CONTENTS_NOTE}>
        <RefreshCw size={13} /> {busy ? "Replacing…" : "Replace"}
      </button>
      <input ref={input} type="file" hidden accept=".pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/*" onChange={(e) => void onFile(e.target.files?.[0])} />
      <button type="button" className="table-action table-action-danger" disabled={busy} onClick={() => setDialog("delete")} aria-label={`Delete ${doc.original_filename}`}>
        <Trash2 size={13} /> Delete
      </button>
      {dialog === "rename" && <RenameDialog doc={doc} onClose={() => setDialog(null)} onDone={() => { setDialog(null); onChanged?.(); }} />}
      {dialog === "delete" && <DeleteDialog doc={doc} onClose={() => setDialog(null)} onDone={() => { setDialog(null); onChanged?.(); }} />}
    </div>
  );
}

function RenameDialog({ doc, onClose, onDone }: { doc: EditableDoc; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState(doc.original_filename);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const check = checkNewName(name, doc.original_filename);
    if (!check.ok) { setError(check.error); return; }
    setSaving(true);
    setError("");
    try {
      const saved = await renameDocument(doc, name);
      toast.success(`Renamed to ${saved}.`);
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not rename the document.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalPortal><div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby={`rename-doc-${doc.id}`}>
      <form className="confirm-dialog max-w-lg w-full text-left" onSubmit={submit}>
        <button type="button" className="icon-button dialog-close" onClick={onClose} aria-label="Close"><X size={18} /></button>
        <span className="card-kicker">RENAME DOCUMENT</span>
        <h2 id={`rename-doc-${doc.id}`}>{doc.original_filename}</h2>
        <p className="text-sm opacity-70 mt-1">The new name shows for the employee, the site manager and the Travel Desk. The file itself does not change.</p>
        <label className="field mt-4">
          <span>New name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={255} required autoFocus />
        </label>
        <p className="text-xs opacity-70 mt-2">{EDIT_CONTENTS_NOTE}</p>
        {error && <p className="text-sm text-red-600 mt-3" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="button button-ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="button button-primary" disabled={saving}><Pencil size={15} /> {saving ? "Saving…" : "Save name"}</button>
        </div>
      </form>
    </div></ModalPortal>
  );
}

function DeleteDialog({ doc, onClose, onDone }: { doc: EditableDoc; onClose: () => void; onDone: () => void }) {
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function confirm() {
    setSaving(true);
    setError("");
    try {
      await removeDocument(doc.id);
      toast.success(`${doc.original_filename} deleted.`);
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete the document.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalPortal><div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby={`delete-doc-${doc.id}`}>
      <div className="confirm-dialog max-w-lg w-full text-left">
        <button type="button" className="icon-button dialog-close" onClick={onClose} aria-label="Close"><X size={18} /></button>
        <span className="card-kicker">DELETE DOCUMENT</span>
        <h2 id={`delete-doc-${doc.id}`}>{doc.original_filename}</h2>
        <p className="text-sm opacity-80 mt-2">It is taken off this trip for the employee, the site manager and the Travel Desk. A record stays in the employee's Travel History, where only the Travel Desk and the MD/Director can see it.</p>
        <p className="text-xs opacity-70 mt-2">The trip's approval does not change.</p>
        {error && <p className="text-sm text-red-600 mt-3" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="button button-ghost" onClick={onClose}>Cancel</button>
          <button type="button" className="button button-primary" disabled={saving} onClick={() => void confirm()}><Trash2 size={15} /> {saving ? "Deleting…" : "Delete"}</button>
        </div>
      </div>
    </div></ModalPortal>
  );
}
