import type { TravelRequest } from "./data/travel";

/**
 * The steps of a travel request, worked out only from fields the request
 * already has (no new data). Used by the approval tracker on request cards.
 *
 * Normal trip:  Sent -> MD approval -> Ticket booked
 * Urgent trip:  Sent -> MD -> Director -> Ticket booked
 *               (20261204230000_urgent_trip_approvals.sql: both must approve)
 */
export type StepState = "done" | "current" | "rejected" | "upcoming" | "skipped";
export type ApprovalStep = { key: string; label: string; state: StepState; who?: string | null; at?: string | null };

type Fields = Pick<
  TravelRequest,
  | "status" | "created_at" | "decided_by_name" | "decided_at" | "md_approved_by_name" | "md_approved_at" | "md_approval_skipped"
  | "is_urgent" | "urgent_md_decision" | "urgent_md_name" | "urgent_md_at" | "urgent_dir_decision" | "urgent_dir_name" | "urgent_dir_at"
  | "assignment_status"
>;

const decided = (d: "approved" | "rejected" | null | undefined): StepState => (d === "approved" ? "done" : d === "rejected" ? "rejected" : "current");

export function approvalSteps(r: Fields): ApprovalStep[] | null {
  // Trips the Travel Desk or Director assigned follow a different path (accept / decline).
  if (r.assignment_status) return null;
  const steps: ApprovalStep[] = [{ key: "sent", label: "Sent", state: "done", at: r.created_at }];
  const booked = r.status === "booked" || r.status === "completed";
  const approved = r.status === "approved" || booked;

  if (r.is_urgent) {
    let md = decided(r.urgent_md_decision);
    let dir = decided(r.urgent_dir_decision);
    if (approved) { md = "done"; dir = "done"; }
    if (r.status === "rejected" && md !== "rejected" && dir !== "rejected") md = "rejected";
    if (md === "rejected" && dir === "current") dir = "upcoming";
    if (dir === "rejected" && md === "current") md = "upcoming";
    steps.push({ key: "md", label: "MD", state: md, who: r.urgent_md_name, at: r.urgent_md_at });
    steps.push({ key: "director", label: "Director", state: dir, who: r.urgent_dir_name, at: r.urgent_dir_at });
  } else {
    const state: StepState = approved ? (r.md_approval_skipped && !r.md_approved_at ? "skipped" : "done") : r.status === "rejected" ? "rejected" : "current";
    steps.push({ key: "md", label: "MD approval", state, who: r.md_approved_by_name ?? r.decided_by_name, at: r.md_approved_at ?? r.decided_at });
  }

  const ticket: StepState = booked ? "done" : approved ? "current" : "upcoming";
  steps.push({ key: "ticket", label: "Ticket booked", state: ticket });

  if (r.status === "cancelled") {
    return steps.map((s) => (s.state === "current" || s.state === "upcoming" ? { ...s, state: "skipped" as const } : s));
  }
  if (r.status === "rejected") {
    return steps.map((s) => (s.state === "current" ? { ...s, state: "upcoming" as const } : s));
  }
  return steps;
}

/** One plain sentence for screen readers and the tracker's title. */
export function approvalSummary(steps: ApprovalStep[]): string {
  const words: Record<StepState, string> = { done: "done", current: "waiting", rejected: "rejected", upcoming: "not yet", skipped: "not needed" };
  return steps.map((s) => `${s.label}: ${words[s.state]}`).join(", ");
}
