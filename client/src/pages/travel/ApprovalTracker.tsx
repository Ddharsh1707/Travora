import type { ReactNode } from "react";
import { Check, Clock3, Minus, X } from "lucide-react";
import type { TravelRequest } from "../../lib/data/travel";
import { approvalSteps, approvalSummary, type StepState } from "../../lib/approvalSteps";

const ICON: Record<StepState, ReactNode> = {
  done: <Check size={12} strokeWidth={3} />,
  current: <Clock3 size={12} strokeWidth={2.5} />,
  rejected: <X size={12} strokeWidth={3} />,
  upcoming: null,
  skipped: <Minus size={12} strokeWidth={3} />,
};

/**
 * Where a travel request is now: Sent → MD approval (urgent: MD and Director)
 * → Ticket booked. Read-only; built from the request's own fields.
 */
export function ApprovalTracker({ r }: { r: TravelRequest }) {
  const steps = approvalSteps(r);
  if (!steps) return null;
  return (
    <ol className="approval-tracker" aria-label={`Progress. ${approvalSummary(steps)}`}>
      {steps.map((s) => (
        <li key={s.key} className={`approval-step is-${s.state}`} title={s.who ? `${s.label}: ${s.who}` : s.label}>
          <span className="approval-step-dot" aria-hidden="true">{ICON[s.state]}</span>
          <span className="approval-step-label">{s.label}</span>
        </li>
      ))}
    </ol>
  );
}
