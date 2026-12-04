import { useCallback, useEffect, useState } from "react";
import { Building2, HardHat } from "lucide-react";
import { useLiveRefresh } from "../../lib/data/reports";
import { getSiteManagerProjects, projectDetail, type SiteManagerProjects } from "../../lib/data/siteManagerProjects";

/**
 * On the site manager's home page, next to "My site team": the site manager's
 * name and every project they have worked on (their own project, projects on
 * their trips and claims, and their site team's projects).
 */
export function SiteManagerProjectsCard({ name }: { name: string }) {
  const [data, setData] = useState<SiteManagerProjects | null>(null);
  const load = useCallback(async () => {
    try { setData(await getSiteManagerProjects(name)); } catch { setData(null); }
  }, [name]);
  useEffect(() => { void load(); }, [load]);
  useLiveRefresh(["site_manager_assignments"], load);

  if (!data) return null; // still loading, or not available yet
  const { projects } = data;
  return (
    <section className="panel p-4 flex flex-wrap items-start gap-3" aria-label="Site manager and projects">
      <HardHat size={18} className="shrink-0 mt-1" style={{ color: "var(--saffron)" }} />
      <div className="flex-1 min-w-0 text-sm">
        <div><span className="card-kicker">Site manager</span></div>
        <span><strong>{data.name || "You"}</strong><span className="opacity-70"> · {projects.length ? `${projects.length} project${projects.length === 1 ? "" : "s"}` : "no projects yet"}</span></span>
        {projects.length ? (
          <ul className="flex flex-wrap gap-2 mt-2" aria-label="Projects worked on">
            {projects.map((p) => {
              const detail = projectDetail(p);
              return (
                <li key={p.name} className="preview-chip" title={detail || undefined}>
                  <Building2 size={13} /> {p.name}{detail && <span className="opacity-70 font-normal">· {detail}</span>}
                </li>
              );
            })}
          </ul>
        ) : (
          <span className="block text-xs opacity-70 mt-1">Your projects show here once the Travel Desk sets a project for you or your team on Manage &amp; logins.</span>
        )}
      </div>
    </section>
  );
}
