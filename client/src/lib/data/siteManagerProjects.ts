import { z } from "zod";
import { getSupabase } from "../supabase";
import { friendlyError } from "./travel";

/**
 * The signed-in site manager's name and every project they have worked on
 * (20261204140000_site_manager_projects.sql): their own project, projects on
 * their own trips and expense claims, and the projects of their site team.
 * Shown on the site manager's home page next to "My site team".
 */

const projectSchema = z.object({
  name: z.string(),
  is_mine: z.boolean().catch(false),
  records: z.coerce.number().int().nonnegative().catch(0),
  team: z.coerce.number().int().nonnegative().catch(0),
});
const resultSchema = z.object({
  name: z.string().nullable().catch(null),
  projects: z.array(z.unknown()).catch([]),
});

export type SiteManagerProject = z.infer<typeof projectSchema>;
export type SiteManagerProjects = { name: string; projects: SiteManagerProject[] };

/** Reads what the database returns; drops anything that is not a project with a name. */
export function parseSiteManagerProjects(data: unknown, fallbackName = ""): SiteManagerProjects {
  const parsed = resultSchema.safeParse(data ?? {});
  const raw = parsed.success ? parsed.data : { name: null, projects: [] };
  const seen = new Set<string>();
  const projects = raw.projects.flatMap((p) => {
    const r = projectSchema.safeParse(p);
    if (!r.success) return [];
    const name = r.data.name.replace(/\s+/g, " ").trim();
    const key = name.toLowerCase();
    if (!name || seen.has(key)) return [];
    seen.add(key);
    return [{ ...r.data, name }];
  });
  return { name: (raw.name ?? "").trim() || fallbackName, projects };
}

/** "Your project · 3 on your team · 2 trips or claims", in plain words. */
export function projectDetail(p: SiteManagerProject): string {
  const parts: string[] = [];
  if (p.is_mine) parts.push("Your project");
  if (p.team) parts.push(`${p.team} on your team`);
  if (p.records) parts.push(`${p.records} trip${p.records === 1 ? "" : "s"} or claim${p.records === 1 ? "" : "s"}`);
  return parts.join(" · ");
}

export async function getSiteManagerProjects(fallbackName = ""): Promise<SiteManagerProjects> {
  const { data, error } = await getSupabase().rpc("site_manager_projects");
  if (error) throw friendlyError(error, "Could not load your projects.");
  return parseSiteManagerProjects(data, fallbackName);
}
