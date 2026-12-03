import { z } from "zod";
import { getSupabase } from "../supabase";
import { projectKey } from "../projectLinks";
import { friendlyError } from "./travel";

/**
 * The project each person works on, set on Employees → Manage & logins
 * (20261203240000_person_project.sql). Shown under the project in Project
 * Intelligence and on the project page. Row Level Security decides what comes
 * back: the Travel Desk and the Director see everyone.
 */

export type ProjectMember = {
  id: string;
  full_name: string;
  employee_id: string;
  department: string | null;
  designation: string | null;
  active: boolean;
  project_id: string;
  project_name: string;
};

type Row = {
  id: string; full_name: string; employee_id: string; department: string | null; designation: string | null; active: boolean;
  primary_project_id: string | null; project: { name: string } | { name: string }[] | null;
};

/** Everyone who has a project, with its name. */
export async function listProjectMembers(): Promise<ProjectMember[]> {
  const { data, error } = await getSupabase()
    .from("profiles")
    .select("id, full_name, employee_id, department, designation, active, primary_project_id, project:projects!profiles_primary_project_id_fkey(name)")
    .not("primary_project_id", "is", null)
    .is("merged_into", null)
    .order("full_name")
    .limit(5000);
  if (error) throw friendlyError(error, "Could not load who works on which project.");
  return ((data ?? []) as unknown as Row[]).flatMap((r) => {
    const project = Array.isArray(r.project) ? r.project[0] : r.project;
    if (!r.primary_project_id || !project?.name) return [];
    return [{ id: r.id, full_name: r.full_name, employee_id: r.employee_id, department: r.department, designation: r.designation,
      active: r.active, project_id: r.primary_project_id, project_name: project.name }];
  });
}

/** The people on one project, matched the same way the project pages group names. */
export function membersOf(members: ProjectMember[], project: { id?: string | null; name?: string | null; key?: string | null }): ProjectMember[] {
  const key = project.key ?? projectKey(project.name);
  return members.filter((m) => (project.id && m.project_id === project.id) || (key !== null && projectKey(m.project_name) === key));
}

/** Project names to suggest while typing. */
export async function listProjectNames(): Promise<string[]> {
  const { data, error } = await getSupabase().from("projects").select("name").order("name").limit(2000);
  if (error) return [];
  return Array.from(new Set(((data ?? []) as Array<{ name: string }>).map((p) => p.name.trim()).filter(Boolean)));
}

const projectName = z.string().max(200, "Keep the project name under 200 characters").transform((v) => v.replace(/\s+/g, " ").trim());

/** Sets (or, with an empty name, clears) a person's project. Creates the project if it is new. */
export async function setPersonProject(profileId: string, name: string): Promise<{ id: string; name: string } | null> {
  const parsed = projectName.safeParse(name ?? "");
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Check the project name.");
  const { data, error } = await getSupabase().rpc("person_set_project", { p_profile: profileId, p_project_name: parsed.data });
  if (error) throw friendlyError(error, "Could not save the project. Has the latest SQL been run in Supabase?");
  return (data as { id: string; name: string } | null) ?? null;
}
