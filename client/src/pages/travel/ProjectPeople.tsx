import { Link } from "wouter";
import type { ProjectMember } from "../../lib/data/personProjects";
import { Panel } from "./BiParts";

/**
 * The people whose project is this one (set on Employees → Manage & logins),
 * whether or not they have travelled on it yet.
 */
export function ProjectPeople({ members }: { members: ProjectMember[] }) {
  if (!members.length) return null;
  return (
    <Panel title={`People on this project (${members.length})`} note="Set on Employees → Manage & logins. Open a name for that person's travel history.">
      <table className="bi-table">
        <thead><tr><th>Employee</th><th>Employee ID</th><th>Department</th></tr></thead>
        <tbody>
          {members.map((m) => (
            <tr key={m.id} className={m.active ? "" : "opacity-60"}>
              <td><Link href={`/travel/employees/${m.id}`} className="font-semibold hover:underline">{m.full_name}</Link>{!m.active && <span className="text-xs opacity-70"> (deactivated)</span>}{m.designation && <div className="table-subline">{m.designation}</div>}</td>
              <td>{m.employee_id}</td>
              <td>{m.department ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
}
