import { useCallback, useEffect, useState, type FormEvent } from "react";
import { X } from "lucide-react";
import { toast } from "sonner";
import ModalPortal from "./ModalPortal";
import { getSupabase } from "@/lib/supabase";
import { OPENED_FROM_PASSWORD_LINK, passwordProblems, supabaseChangeOwnPassword, supabaseSignOut } from "@/lib/supabaseAuth";
import { CHANGE_PASSWORD_EVENT, isPasswordTemporary } from "@/lib/data/password";
import { secondStepPending } from "@/lib/data/secondStep";

type Mode = "required" | "optional";

/**
 * Choose your own password.
 *  * "required": shown after signing in with a temporary password that the
 *    Director or Travel Desk set (new login or reset). Cannot be skipped;
 *    the person can sign out instead.
 *  * "optional": opened from "Change password" in the side menu.
 * The person stays signed in after saving.
 */
export function ChangeOwnPassword() {
  const [mode, setMode] = useState<Mode | null>(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const reset = () => { setPassword(""); setConfirm(""); setError(null); };

  const check = useCallback(async () => {
    // A reset-password email link has its own screen (SetNewPassword).
    if (OPENED_FROM_PASSWORD_LINK) return;
    try {
      // Finish the authenticator step first, where it applies.
      if (await secondStepPending()) return;
      if (await isPasswordTemporary()) { reset(); setMode("required"); }
    } catch {
      /* checked again on the next sign-in */
    }
  }, []);

  useEffect(() => {
    void check();
    const { data } = getSupabase().auth.onAuthStateChange((event) => {
      if (event === "SIGNED_IN" || event === "MFA_CHALLENGE_VERIFIED") window.setTimeout(() => void check(), 0);
      if (event === "SIGNED_OUT") setMode(null);
    });
    const open = () => { reset(); setMode((m) => m ?? "optional"); };
    window.addEventListener(CHANGE_PASSWORD_EVENT, open);
    return () => {
      data.subscription.unsubscribe();
      window.removeEventListener(CHANGE_PASSWORD_EVENT, open);
    };
  }, [check]);

  if (!mode) return null;

  const required = mode === "required";
  const close = () => { if (!required) { setMode(null); reset(); } };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password !== confirm) { setError("The two passwords do not match."); return; }
    setSaving(true);
    const problem = await supabaseChangeOwnPassword(password);
    setSaving(false);
    if (problem) { setError(problem); return; }
    setMode(null);
    reset();
    toast.success("Your new password is saved. Use it the next time you sign in.");
  };

  const signOut = async () => {
    setMode(null);
    await supabaseSignOut();
  };

  const missing = password ? passwordProblems(password) : [];

  return (
    <ModalPortal><div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="own-password-title">
      <form className="confirm-dialog w-full text-left" onSubmit={submit}>
        {!required && <button type="button" className="icon-button dialog-close" onClick={close} aria-label="Close"><X size={18} /></button>}
        <span className="card-kicker">ACCOUNT</span>
        <h2 id="own-password-title">{required ? "Choose your own password" : "Change password"}</h2>
        {required && <p className="text-sm mt-2">You signed in with a temporary password. Choose your own password to continue. Only you will know it.</p>}
        <div className="grid gap-3 mt-4">
          <label className="field"><span>New password</span>
            <input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required maxLength={128} autoFocus />
          </label>
          <label className="field"><span>Type it again</span>
            <input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required maxLength={128} />
          </label>
          <p className="text-xs opacity-80">{missing.length ? `Still needs ${missing.join(", ")}.` : "12 or more characters with upper case, lower case and a number."}</p>
          {error && <p role="alert" style={{ color: "var(--red)" }}>{error}</p>}
        </div>
        <div className="dialog-actions">
          {required
            ? <button type="button" className="button button-ghost" onClick={signOut}>Sign out</button>
            : <button type="button" className="button button-ghost" onClick={close}>Cancel</button>}
          <button type="submit" className="button button-primary" disabled={saving}>{saving ? "Saving…" : "Save new password"}</button>
        </div>
      </form>
    </div></ModalPortal>
  );
}
