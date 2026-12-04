import { z } from "zod";
import { getSupabase } from "../supabase";
import { projectKey } from "../projectLinks";
import { friendlyError } from "./travel";

/**
 * "Expense saved": money saved, typed by the Travel Desk or the Director next
 * to an employee (Employees list) or a project (Project Intelligence), with the
 * reason. Each save is a new entry (who typed it and when are kept), and the
 * row shows the total. Stored in public.expense_savings
 * (20261205120000_expense_savings.sql); only the Travel Desk and the Director
 * can see or change it, which the database enforces.
 */

export type ExpenseSaving = {
  id: string;
  employee_id: string | null;
  project_key: string | null;
  project_name: string | null;
  amount: number;
  reason: string;
  entered_by_name: string | null;
  created_at: string;
};
export type SavingTarget = { employeeId: string } | { project: string };
export type SavingTotal = { saved: number; entries: number };

const MAX_AMOUNT = 10_000_000;

/** What the amount box keeps while typing: digits and one decimal point (2 places), nothing else. */
export function numbersOnly(typed: string): string {
  const cleaned = typed.replace(/[^0-9.]/g, "");
  const dot = cleaned.indexOf(".");
  if (dot === -1) return cleaned.slice(0, 9);
  return `${cleaned.slice(0, dot).slice(0, 9)}.${cleaned.slice(dot + 1).replace(/\./g, "").slice(0, 2)}`;
}

const savingInput = z.object({
  amount: z.string().trim()
    .refine((v) => v !== "", "Enter how much was saved")
    .refine((v) => /^\d+(\.\d{1,2})?$/.test(v), "Use numbers only for the amount")
    .transform(Number)
    .refine((n) => n > 0, "The saved amount must be more than 0")
    .refine((n) => n <= MAX_AMOUNT, "The saved amount looks too large"),
  reason: z.string().trim().min(1, "Say what was saved").max(500, "Keep the reason under 500 characters"),
});

/** Checks the two boxes. Throws a friendly message when something is wrong. */
export function prepareExpenseSaving(amount: string, reason: string): { amount: number; reason: string } {
  const parsed = savingInput.safeParse({ amount, reason });
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Please check the saving.");
  return { amount: Math.round(parsed.data.amount * 100) / 100, reason: parsed.data.reason };
}

/** Totals per employee id and per project key. */
export function sumExpenseSavings(rows: Pick<ExpenseSaving, "employee_id" | "project_key" | "amount">[]): {
  byEmployee: Map<string, SavingTotal>; byProject: Map<string, SavingTotal>; total: number;
} {
  const byEmployee = new Map<string, SavingTotal>();
  const byProject = new Map<string, SavingTotal>();
  let total = 0;
  const add = (m: Map<string, SavingTotal>, k: string, n: number) => {
    const t = m.get(k) ?? { saved: 0, entries: 0 };
    t.saved = Math.round((t.saved + n) * 100) / 100;
    t.entries += 1;
    m.set(k, t);
  };
  for (const r of rows) {
    const n = Number(r.amount);
    if (!(n > 0)) continue;
    total = Math.round((total + n) * 100) / 100;
    if (r.employee_id) add(byEmployee, r.employee_id, n);
    else if (r.project_key) add(byProject, r.project_key, n);
  }
  return { byEmployee, byProject, total };
}

/** True when the database does not have the expense_savings table yet. */
function notInDatabaseYet(error: { code?: string; message?: string } | null): boolean {
  return !!error && (error.code === "42P01" || error.code === "PGRST205" || (/expense_savings/.test(error.message ?? "") && /does not exist|schema cache/.test(error.message ?? "")));
}

/** Every saving entry, newest first. Null when the database update has not been applied yet. */
export async function listExpenseSavings(): Promise<ExpenseSaving[] | null> {
  const { data, error } = await getSupabase().from("expense_savings")
    .select("id, employee_id, project_key, project_name, amount, reason, entered_by_name, created_at")
    .order("created_at", { ascending: false }).limit(5000);
  if (notInDatabaseYet(error)) return null;
  if (error) throw friendlyError(error, "Could not load the savings.");
  return ((data ?? []) as (Omit<ExpenseSaving, "amount"> & { amount: number | string })[]).map((r) => ({ ...r, amount: Number(r.amount) }));
}

export async function addExpenseSaving(target: SavingTarget, amount: string, reason: string): Promise<void> {
  const row = prepareExpenseSaving(amount, reason);
  const project = "project" in target ? target.project.replace(/\s+/g, " ").trim() : null;
  if (project !== null && !projectKey(project)) throw new Error("Choose a project for the saving.");
  const { error } = await getSupabase().rpc("expense_saving_add", {
    p_employee: "employeeId" in target ? target.employeeId : null,
    p_project: project,
    p_amount: row.amount,
    p_reason: row.reason,
  });
  if (error) throw friendlyError(error, "Could not save. Has the latest database update been run?");
}

export async function removeExpenseSaving(id: string): Promise<void> {
  const { error } = await getSupabase().rpc("expense_saving_remove", { p_id: id });
  if (error) throw friendlyError(error, "Could not remove the saving.");
}
