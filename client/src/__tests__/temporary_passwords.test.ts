import { describe, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ownPasswordProblem } from "../lib/supabaseAuth.ts";
import { CHANGE_PASSWORD_EVENT, missingFunction } from "../lib/data/password.ts";

const root = path.resolve(process.cwd());
const read = (f: string) => fs.readFileSync(path.join(root, f), "utf8");

describe("changing your own password", () => {
  test("a password found in a data breach gets the breach message", () => {
    assert.match(ownPasswordProblem({ message: "weak", weak_password: { reasons: ["pwned"] } } as never), /data breach/);
  });
  test("the same password again is refused with a plain message", () => {
    assert.equal(ownPasswordProblem({ message: "New password should be different from the old password." }), "Choose a password you have not used before.");
  });
  test("an expired session asks to sign in again", () => {
    assert.match(ownPasswordProblem({ message: "Auth session missing!" }), /Sign in again/);
  });
  test("anything else keeps Supabase's message, or a fallback", () => {
    assert.equal(ownPasswordProblem({ message: "Something odd" }), "Something odd");
    assert.match(ownPasswordProblem({}), /Could not change the password/);
  });
});

describe("temporary passwords", () => {
  test("a site deployed before the database change asks nothing", () => {
    assert.equal(missingFunction({ code: "PGRST202" }), true);
    assert.equal(missingFunction({ message: "Could not find the function public.my_password_is_temporary" }), true);
    assert.equal(missingFunction({ code: "42501", message: "permission denied" }), false);
  });
  test("the app asks on sign-in and the side menu offers Change password", () => {
    assert.match(read("client/src/App.tsx"), /<ChangeOwnPassword \/>/);
    const rail = read("client/src/components/NavRail.tsx");
    assert.equal((rail.match(/aria-label="Change password"/g) ?? []).length, 2, "rail and mobile drawer");
    const dialog = read("client/src/components/ChangeOwnPassword.tsx");
    assert.match(dialog, new RegExp(`CHANGE_PASSWORD_EVENT`));
    assert.equal(CHANGE_PASSWORD_EVENT, "trapple-change-password");
    assert.match(dialog, /my|isPasswordTemporary/);
  });
  test("the database records passwords set by someone else, and nobody reads them through the API", () => {
    const sql = read("supabase/migrations/20261204210000_temporary_passwords.sql");
    assert.match(sql, /after insert or update of encrypted_password on auth\.users/);
    assert.match(sql, /revoke all on private\.temporary_passwords from public, anon, authenticated/);
    assert.match(sql, /grant execute on function public\.my_password_is_temporary\(\) to authenticated/);
  });
});

describe("forgot password on the sign-in page", () => {
  test("the link opens a form that emails a reset link (live site), not a 'contact IT' message", () => {
    const page = read("client/src/pages/LoginPage.tsx");
    assert.match(page, /isSupabaseEnabled \? switchMode\("forgot"\)/);
    assert.match(page, /await supabaseSendPasswordReset\(email, captchaToken\)/);
    assert.match(page, /action="reset"/);
    assert.match(page, /mode === "reset-sent"/);
  });
  test("the reset email brings people back to the new-password screen", () => {
    const auth = read("client/src/lib/supabaseAuth.ts");
    assert.match(auth, /\/login\?reset=1/);
    // Unknown emails are not revealed: only a failed check or too many requests are reported.
    assert.match(auth, /if \(isCaptchaError\(error\)\) throw new Error\(CAPTCHA_FAILED\)/);
  });
});
