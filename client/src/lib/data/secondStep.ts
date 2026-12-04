import { z } from "zod";
import { getSupabase } from "../supabase";
import { friendlyError } from "./travel";

/**
 * Second sign-in step (20261204100000_second_sign_in_step.sql).
 *
 * The Director and Travel Desk confirm a 6-digit code from an authenticator
 * app (Google Authenticator, Microsoft Authenticator …) after their password.
 * Until they do, the database gives them employee access only, so this file
 * only decides which screen to show; the rule itself lives in the database.
 */

export type SecondStepState =
  /** Nothing more to do: open the app. */
  | { kind: "none" }
  /** Has an authenticator app: ask for the code. */
  | { kind: "verify"; factorId: string }
  /** No authenticator app yet: show the QR code to set one up. */
  | { kind: "enroll" };

export type Enrollment = { factorId: string; qrCode: string; secret: string };

const FRIENDLY_NAME = "Trapple";

export const codeSchema = z
  .string()
  .transform((s) => s.replace(/\s+/g, ""))
  .pipe(z.string().regex(/^\d{6}$/, "Enter the 6-digit code from your authenticator app."));

/** Cleans what was typed, or returns the reason it can't be used. */
export function cleanCode(input: string): { code: string } | { error: string } {
  const parsed = codeSchema.safeParse(input);
  return parsed.success ? { code: parsed.data } : { error: parsed.error.issues[0]?.message ?? "Enter the 6-digit code." };
}

type StepRow = { required?: boolean; done?: boolean } | null;

/**
 * Pure decision, kept separate so it can be tested: what the person must do
 * next, given the database's answer and their verified authenticator apps.
 */
export function decideSecondStep(step: StepRow, verifiedFactorIds: string[]): SecondStepState {
  if (!step?.required || step.done) return { kind: "none" };
  if (verifiedFactorIds.length) return { kind: "verify", factorId: verifiedFactorIds[0] };
  return { kind: "enroll" };
}

/** What the signed-in person still needs to do. Call it after the password. */
export async function getSecondStep(): Promise<SecondStepState> {
  const client = getSupabase();
  const { data, error } = await client.rpc("get_my_sign_in_step");
  if (error) {
    // The database change is not there yet (site deployed first): nothing to ask.
    if (error.code === "PGRST202" || /get_my_sign_in_step/.test(error.message ?? "")) return { kind: "none" };
    throw friendlyError(error, "Could not check your sign-in. Please try again.");
  }
  const step = data as StepRow;
  if (!step?.required || step.done) return { kind: "none" };
  const { data: factors, error: listError } = await client.auth.mfa.listFactors();
  if (listError) throw new Error("Could not check your authenticator app. Please try again.");
  const verified = (factors?.totp ?? []).filter((f) => f.status === "verified").map((f) => f.id);
  return decideSecondStep(step, verified);
}

/** True when someone is signed in with a password but still owes the second step. */
export async function secondStepPending(): Promise<Exclude<SecondStepState, { kind: "none" }> | null> {
  const { data } = await getSupabase().auth.getSession();
  if (!data.session) return null;
  try {
    const state = await getSecondStep();
    return state.kind === "none" ? null : state;
  } catch {
    return null;
  }
}

/** Starts setting up an authenticator app: returns the QR code to scan. */
export async function startEnrollment(): Promise<Enrollment> {
  const mfa = getSupabase().auth.mfa;
  // A set-up that was started but never finished would block a new one.
  const { data: existing } = await mfa.listFactors();
  for (const f of existing?.all ?? []) {
    if (f.factor_type === "totp" && f.status !== "verified") await mfa.unenroll({ factorId: f.id }).catch(() => undefined);
  }
  const { data, error } = await mfa.enroll({ factorType: "totp", friendlyName: FRIENDLY_NAME, issuer: "Trapple" });
  if (error || !data) {
    if (/mfa.*(disabled|not enabled)|enroll.*disabled/i.test(error?.message ?? "")) {
      throw new Error("Authenticator apps are switched off for this site (Supabase > Authentication > Multi-Factor). Ask the site owner to switch them on.");
    }
    throw new Error("Could not start setting up the authenticator app. Please try again.");
  }
  return { factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret };
}

/** Checks a code from the authenticator app. On success the session has full access. */
export async function confirmCode(factorId: string, input: string): Promise<void> {
  const cleaned = cleanCode(input);
  if ("error" in cleaned) throw new Error(cleaned.error);
  const { error } = await getSupabase().auth.mfa.challengeAndVerify({ factorId, code: cleaned.code });
  if (error) {
    if (/invalid|expired|incorrect/i.test(error.message) || error.status === 422) {
      throw new Error("That code didn't work. Codes change every 30 seconds: enter the one on screen now.");
    }
    if (error.status === 429) throw new Error("Too many tries. Please wait a minute, then try again.");
    throw new Error("Could not check the code. Please try again.");
  }
}

/** Groups the set-up key in fours so it is easier to type. */
export function formatSecret(secret: string): string {
  return secret.replace(/\s+/g, "").replace(/(.{4})/g, "$1 ").trim();
}

/**
 * Director / Travel Desk: removes someone's authenticator app (lost or new
 * phone) and signs them out. They set it up again at their next sign-in.
 * Returns how many authenticator apps were removed.
 */
export async function resetSecondStep(profileId: string): Promise<number> {
  const id = z.string().uuid().parse(profileId);
  const { data, error } = await getSupabase().rpc("admin_reset_second_step", { p_profile_id: id });
  if (error) throw friendlyError(error, "Could not reset the authenticator app.");
  return Number(data ?? 0);
}

/** Thrown by sign-in when the authenticator code (or its set-up) comes next. */
export class SecondStepNeeded extends Error {
  constructor(public readonly state: Exclude<SecondStepState, { kind: "none" }>) {
    super("Enter the code from your authenticator app to finish signing in.");
    this.name = "SecondStepNeeded";
  }
}

/** The QR code as an image address (Supabase sends an SVG, sometimes already as a data: address). */
export function qrImageSrc(qrCode: string): string {
  const value = qrCode.trim();
  if (value.startsWith("data:image/")) return value;
  if (value.startsWith("<svg")) return `data:image/svg+xml;utf8,${encodeURIComponent(value)}`;
  return "";
}
