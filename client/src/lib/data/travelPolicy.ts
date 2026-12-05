import { getSupabase } from "../supabase";
import { friendlyError } from "./travel";

/**
 * Travel policy (20261205140000_travel_policy.sql), from Mahathi's HR Travel
 * Policy Manual (Rev 02, 13.02.2024).
 *
 * The database checks every travel request and stores its flags; these
 * helpers only read what the policy allows and word the flags for screens.
 */

export type PolicyFlag = "short_notice" | "flight_not_allowed";

export type PolicyPreview = {
  designation: string | null;
  band: string | null;
  band_label: string | null;
  can_fly: boolean | null;
  travel_mode: string | null;
  city_class: "A" | "B" | "C";
  hotel_cap: number | null;
  hotel_abroad_usd: number | null;
  food_hotel: number | null;
  food_own: number | null;
  destination_cab: string | null;
  local_travel: string | null;
  notice_days: number;
  days_ahead: number | null;
  flags: PolicyFlag[];
};

export type PolicyTrip = {
  employeeId: string;
  travelType: string;
  departureDate: string;
  hotelRequired: boolean;
  city: string;
};

/** What the policy allows for this person and this trip. Null if the database change is not there yet. */
export async function getPolicyPreview(trip: PolicyTrip): Promise<PolicyPreview | null> {
  const { data, error } = await getSupabase().rpc("travel_policy_preview", {
    p_employee: trip.employeeId,
    p_travel_type: trip.travelType,
    p_departure: /^\d{4}-\d{2}-\d{2}$/.test(trip.departureDate) ? trip.departureDate : null,
    p_hotel: trip.hotelRequired,
    p_city: trip.city.trim() || null,
  });
  if (error) {
    if (missingPolicy(error)) return null;
    throw friendlyError(error, "Could not check the travel policy.");
  }
  return (data ?? null) as PolicyPreview | null;
}

export function missingPolicy(error: { code?: string; message?: string }): boolean {
  return error.code === "PGRST202" || /travel_policy_preview/.test(error.message ?? "");
}

/** Plain-English line for one flag. */
export function policyFlagText(flag: string, noticeDays?: number): string {
  if (flag === "short_notice") {
    return noticeDays
      ? `Sent with less than ${noticeDays} days' notice (travel policy: 5 days for train or bus, 7 days for a flight or hotel)`
      : "Sent with less notice than the travel policy asks (5 days for train or bus, 7 days for a flight or hotel)";
  }
  if (flag === "flight_not_allowed") return "A flight is not part of this traveller's entitlement";
  return flag;
}

/** True when the stored check found the trip outside the policy. */
export function isOutOfPolicy(r: { policy_flags?: string[] | null }): boolean {
  return Array.isArray(r.policy_flags) && r.policy_flags.length > 0;
}

/** The form may only be sent with a reason when the trip is outside the policy. */
export function policyReasonMissing(flags: readonly string[] | null | undefined, reason: string | null | undefined): boolean {
  return (flags?.length ?? 0) > 0 && !(reason ?? "").trim();
}

export function formatInr(n: number | null | undefined): string {
  if (n == null) return "";
  return `₹${Number(n).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
}
