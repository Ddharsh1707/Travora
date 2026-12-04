import { getSupabase } from "../supabase";
import { friendlyError } from "./travel";

/**
 * Temporary passwords (20261204210000_temporary_passwords.sql).
 *
 * When the Director or Travel Desk creates a login or resets a password, the
 * database records that password as temporary. The app asks the employee to
 * choose their own the first time they sign in with it. Changing it (here or
 * through a "Forgot password" email) clears it in the database by itself.
 */

/** Event that opens the "Change password" window from anywhere in the app. */
export const CHANGE_PASSWORD_EVENT = "trapple-change-password";

export function openChangePassword(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(CHANGE_PASSWORD_EVENT));
}

/** True while the signed-in person still uses a password someone else set. */
export async function isPasswordTemporary(): Promise<boolean> {
  const { data: session } = await getSupabase().auth.getSession();
  if (!session.session) return false;
  const { data, error } = await getSupabase().rpc("my_password_is_temporary");
  if (error) {
    // The database change is not there yet (site deployed first): nothing to ask.
    if (missingFunction(error)) return false;
    throw friendlyError(error, "Could not check your password. Please try again.");
  }
  return data === true;
}

export function missingFunction(error: { code?: string; message?: string }): boolean {
  return error.code === "PGRST202" || /my_password_is_temporary/.test(error.message ?? "");
}
