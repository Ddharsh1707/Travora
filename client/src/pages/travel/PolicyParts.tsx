import { useEffect, useState } from "react";
import { AlertTriangle, ShieldCheck } from "lucide-react";
import type { TravelRequest } from "../../lib/data/travel";
import { formatInr, getPolicyPreview, isOutOfPolicy, policyFlagText, type PolicyPreview, type PolicyTrip } from "../../lib/data/travelPolicy";

/**
 * Travel policy (20261205140000_travel_policy.sql) on the request form and
 * on request cards. The database checks each request and stores the flags;
 * these pieces only show them.
 */

/** Live preview of what the policy allows, while the person fills the form. */
export function usePolicyPreview(trip: PolicyTrip): PolicyPreview | null {
  const [preview, setPreview] = useState<PolicyPreview | null>(null);
  const { employeeId, travelType, departureDate, hotelRequired, city } = trip;
  useEffect(() => {
    let alive = true;
    const t = window.setTimeout(() => {
      getPolicyPreview({ employeeId, travelType, departureDate, hotelRequired, city })
        .then((p) => { if (alive) setPreview(p); })
        .catch(() => { if (alive) setPreview(null); });
    }, 300);
    return () => { alive = false; window.clearTimeout(t); };
  }, [employeeId, travelType, departureDate, hotelRequired, city]);
  return preview;
}

/** "Your travel policy" box on the request form. */
export function PolicyBox({ preview, hotelRequired }: { preview: PolicyPreview | null; hotelRequired: boolean }) {
  if (!preview) return null;
  const out = preview.flags.length > 0;
  return (
    <div className="panel p-3 mt-4 grid gap-1.5 text-sm" style={{ borderColor: out ? "var(--amber)" : "var(--line)" }}>
      <div className="flex items-center gap-2">
        {out ? <AlertTriangle size={15} className="shrink-0 text-amber-600" /> : <ShieldCheck size={15} className="shrink-0" style={{ color: "var(--green)" }} />}
        <strong>Your travel policy{preview.band_label ? `: ${preview.band_label}` : ""}</strong>
      </div>
      {preview.band ? (
        <ul className="m-0 pl-5 grid gap-0.5">
          <li>Travel: {preview.travel_mode}</li>
          {hotelRequired && (
            <li>
              Hotel: {preview.hotel_cap != null ? `up to ${formatInr(preview.hotel_cap)} a night` : "ask the Travel Desk"} (Class {preview.city_class} city, before taxes)
            </li>
          )}
          {preview.food_hotel != null && <li>Food: up to {formatInr(preview.food_hotel)} a day in a hotel, {formatInr(preview.food_own)} a day with your own stay</li>}
          {preview.destination_cab && <li>At the destination: {preview.destination_cab}</li>}
        </ul>
      ) : (
        <p className="m-0 text-xs opacity-80">Your designation is not set, so only the notice period is checked. Ask the Travel Desk to add it.</p>
      )}
      <p className="m-0 text-xs opacity-80">Send requests {preview.notice_days} days before travel{preview.days_ahead != null ? ` (this trip: ${preview.days_ahead} day${preview.days_ahead === 1 ? "" : "s"} ahead)` : ""}.</p>
      {out && (
        <ul className="m-0 pl-5 grid gap-0.5" style={{ color: "var(--amber-ink)" }}>
          {preview.flags.map((f) => <li key={f}>{policyFlagText(f, preview.notice_days)}</li>)}
        </ul>
      )}
    </div>
  );
}

/** "Out of policy" label on a request card. */
export function PolicyBadge({ r }: { r: Pick<TravelRequest, "policy_flags"> }) {
  if (!isOutOfPolicy(r)) return null;
  return <span className="status-badge status-pending" title="Outside the travel policy"><AlertTriangle size={12} /> Out of policy</span>;
}

/** Why a request is outside the policy, and the traveller's reason. */
export function PolicyNotice({ r }: { r: Pick<TravelRequest, "policy_flags" | "policy_reason"> }) {
  if (!isOutOfPolicy(r)) return null;
  return (
    <div className="grid gap-1 text-sm">
      <div className="flex items-start gap-2">
        <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-600" />
        <span>
          <strong>Outside the travel policy:</strong> {(r.policy_flags ?? []).map((f) => policyFlagText(f)).join("; ")}.
        </span>
      </div>
      <div className="pl-6 whitespace-pre-wrap break-words">
        {r.policy_reason ? <>Reason given: “{r.policy_reason}”</> : <span className="opacity-70">No reason given.</span>}
      </div>
    </div>
  );
}
