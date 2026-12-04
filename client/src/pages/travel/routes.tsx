import { lazy, type ReactNode } from "react";
import { Archive, BarChart3, CircleHelp, HardHat, Home as HomeIcon, LineChart, Upload, Bot, FileDown, FolderKanban, Gauge, Globe2, IndianRupee, UserSearch, ClipboardCheck, FileSpreadsheet, FileText, History, LayoutDashboard, Plane, Receipt, ScanLine, Search, UsersRound } from "lucide-react";
import type { AuthUser, Role } from "../../lib/api";
import type { SupabaseAuthUser } from "../../lib/supabaseAuth";
import { projectKeyFromSlug } from "../../lib/projectLinks";

// Each screen is its own chunk, downloaded the first time it is opened.
const TravelSearch = lazy(() => import("./TravelSearch"));
const EmployeeDirectory = lazy(() => import("./EmployeeDirectory"));
const EmployeeHistory = lazy(() => import("./EmployeeHistory"));
const MyRequests = lazy(() => import("./MyRequests"));
const ApprovalQueue = lazy(() => import("./ApprovalQueue"));
const RequestsDesk = lazy(() => import("./RequestsDesk"));
const ImportTravel = lazy(() => import("./ImportTravel"));
const Documents = lazy(() => import("./Documents"));
const BulkBookings = lazy(() => import("./BulkBookings"));
const Reports = lazy(() => import("./Reports"));
const Overview = lazy(() => import("./Overview"));
const Assistant = lazy(() => import("./Assistant"));
const EmployeeHome = lazy(() => import("./EmployeeHome"));
const MyExpenses = lazy(() => import("./MyExpenses"));
const CeoDashboard = lazy(() => import("./CeoDashboard"));
const AllExpenses = lazy(() => import("./AllExpenses"));
const PeopleManager = lazy(() => import("./PeopleManager"));
const UploadReport = lazy(() => import("./UploadReport"));
const BiOverview = lazy(() => import("./BiOverview"));
const BiProjects = lazy(() => import("./BiProjects"));
const BiProjectDetail = lazy(() => import("./BiProjectDetail"));
const BiTravel = lazy(() => import("./BiTravel"));
const BiEmployees = lazy(() => import("./BiEmployees"));
const BiFinance = lazy(() => import("./BiFinance"));
const UploadHistory = lazy(() => import("./UploadHistory"));
const BiReports = lazy(() => import("./BiReports"));
const EmployeeDocuments = lazy(() => import("./EmployeeDocuments"));
const BiWorkforce = lazy(() => import("./BiWorkforce"));
const WorkforceDetail = lazy(() => import("./WorkforceDetail"));
const SiteManagers = lazy(() => import("./SiteManagers"));
const SiteTeam = lazy(() => import("./SiteTeam"));

/**
 * Supabase-backed travel screens (Phase 2). These routes only exist when
 * VITE_AUTH_PROVIDER=supabase. Role checks here decide what the UI offers;
 * the database still enforces every permission on its own.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// ADMIN is shown as the "Director" and COMPANY_ADMIN as the "Travel Desk".
// Both have the same permissions. The old Manager (APPROVER) and Booking
// assistant (TRAVEL_DESK) portals were removed; those people now sign in as
// employees.
const STAFF: Role[] = ["COMPANY_ADMIN", "ADMIN"];
const OVERSIGHT: Role[] = ["COMPANY_ADMIN", "ADMIN"];
const MANAGERS: Role[] = ["COMPANY_ADMIN", "ADMIN"];

type TravelRoute = { href: string; label: string; icon: ReactNode; roles: Role[]; group: string; hiddenFor?: Role[]; match?: string[] };

const CEO: Role[] = ["ADMIN"];
const SITE_HOME = "/travel/site-team";
const ADMIN: Role[] = ["COMPANY_ADMIN"];

/**
 * Separate portals:
 *  - Employees get "MY WORKSPACE": they send travel requests and see their own
 *    decisions and trips. Nothing else.
 *  - The Director (admin role) and the Travel Desk (company_admin role) share one short
 *    menu: each job appears once. Screens that repeat another one (the old
 *    Reports page, Management overview, Employee Intelligence) stay reachable
 *    from links but are not in their menu (`hiddenFor`).
 * Managers and the travel desk keep their existing screens.
 */
const ROUTES: TravelRoute[] = [
  // Employee portal: describe the trip, see the decision, see your own trips
  { group: "MY WORKSPACE", href: "/travel/home", label: "My dashboard", icon: <LayoutDashboard size={16} />, roles: ["EMPLOYEE"] },
  { group: "MY WORKSPACE", href: "/travel/requests", label: "My travel requests", icon: <FileText size={16} />, roles: ["EMPLOYEE"] },
  { group: "MY WORKSPACE", href: "/travel/my", label: "My travel history", icon: <History size={16} />, roles: ["EMPLOYEE"] },
  { group: "MY WORKSPACE", href: "/travel/documents", label: "Tickets & documents", icon: <ScanLine size={16} />, roles: ["EMPLOYEE"] },
  // Director and Travel Desk: daily work
  { group: "DIRECTOR", href: "/travel/ceo", label: "Dashboard", icon: <LayoutDashboard size={16} />, roles: CEO },
  { group: "TRAVEL DESK PORTAL", href: "/travel/admin", label: "Dashboard", icon: <LayoutDashboard size={16} />, roles: ADMIN },
  { group: "DIRECTOR", href: "/travel/approvals", label: "Travel requests", icon: <ClipboardCheck size={16} />, roles: CEO },
  { group: "TRAVEL DESK PORTAL", href: "/travel/approvals", label: "Travel requests", icon: <ClipboardCheck size={16} />, roles: ADMIN },
  { group: "DIRECTOR", href: "/travel/expenses/all", label: "Expenses", icon: <Receipt size={16} />, roles: CEO },
  { group: "TRAVEL DESK PORTAL", href: "/travel/expenses/all", label: "Expenses", icon: <Receipt size={16} />, roles: ADMIN },
  { group: "DIRECTOR", href: "/travel/people", label: "Employees", icon: <UsersRound size={16} />, roles: CEO, match: ["/travel/employees"] },
  { group: "TRAVEL DESK PORTAL", href: "/travel/people", label: "Employees", icon: <UsersRound size={16} />, roles: ADMIN, match: ["/travel/employees"] },
  { group: "DIRECTOR", href: "/travel/site-managers", label: "Site managers", icon: <HardHat size={16} />, roles: CEO },
  { group: "TRAVEL DESK PORTAL", href: "/travel/site-managers", label: "Site managers", icon: <HardHat size={16} />, roles: ADMIN },
  // Site managers are employees with a team; the rail adds this link only for them (travelRail).
  { group: "MY WORKSPACE", href: "/travel/site-team", label: "My site team", icon: <HardHat size={16} />, roles: ["EMPLOYEE"], hiddenFor: ["EMPLOYEE"] },
  // Site manager portal (the Site manager role signs in as an employee with a team; travelRail builds their menu).
  { group: "SITE MANAGER PORTAL", href: "/travel/site-requests", label: "Site requests", icon: <ClipboardCheck size={16} />, roles: ["EMPLOYEE"], hiddenFor: ["EMPLOYEE"] },
  { group: "SITE MANAGER PORTAL", href: "/travel/site-history", label: "Site history", icon: <History size={16} />, roles: ["EMPLOYEE"], hiddenFor: ["EMPLOYEE"] },
  { group: "SITE MANAGER PORTAL", href: "/travel/site-tickets", label: "Site tickets", icon: <ScanLine size={16} />, roles: ["EMPLOYEE"], hiddenFor: ["EMPLOYEE"] },
  // The AI assistant is not in any menu: the floating "Ask Trapple AI" button
  // opens it. The page stays reachable from the chat's full-screen link.
  { group: "DIRECTOR", href: "/travel/assistant", label: "AI assistant", icon: <Bot size={16} />, roles: MANAGERS, hiddenFor: MANAGERS },
  // Director and Travel Desk: getting data in
  { group: "UPLOADS & BOOKINGS", href: "/travel/import", label: "Upload anything", icon: <FileSpreadsheet size={16} />, roles: ["COMPANY_ADMIN", "ADMIN"] },
  { group: "UPLOADS & BOOKINGS", href: "/travel/uploads", label: "Upload history", icon: <Archive size={16} />, roles: ["COMPANY_ADMIN", "ADMIN"] },
  { group: "UPLOADS & BOOKINGS", href: "/travel/bulk", label: "Bulk bookings", icon: <Plane size={16} />, roles: ["COMPANY_ADMIN", "ADMIN"] },
  { group: "UPLOADS & BOOKINGS", href: "/travel/documents", label: "Tickets & documents", icon: <ScanLine size={16} />, roles: ["COMPANY_ADMIN", "ADMIN"] },
  // Business Intelligence: built only from recorded bookings; approvers see their team
  { group: "BUSINESS INTELLIGENCE", href: "/travel/bi", label: "Management overview", icon: <Gauge size={16} />, roles: OVERSIGHT, hiddenFor: MANAGERS },
  { group: "BUSINESS INTELLIGENCE", href: "/travel/bi/projects", label: "Project Intelligence", icon: <FolderKanban size={16} />, roles: OVERSIGHT },
  { group: "BUSINESS INTELLIGENCE", href: "/travel/bi/travel", label: "Travel Intelligence", icon: <Globe2 size={16} />, roles: OVERSIGHT },
  { group: "BUSINESS INTELLIGENCE", href: "/travel/bi/employees", label: "Employee Intelligence", icon: <UserSearch size={16} />, roles: OVERSIGHT, hiddenFor: MANAGERS },
  { group: "BUSINESS INTELLIGENCE", href: "/travel/bi/finance", label: "Financial Intelligence", icon: <IndianRupee size={16} />, roles: OVERSIGHT },
  // Temporary, contract and outsourced workers: the travel desk, Travel Desk and Director only.
  { group: "BUSINESS INTELLIGENCE", href: "/travel/bi/workforce", label: "Temporary Workforce", icon: <HardHat size={16} />, roles: STAFF },
  { group: "BUSINESS INTELLIGENCE", href: "/travel/search", label: "Search all trips", icon: <Search size={16} />, roles: MANAGERS },
  { group: "BUSINESS INTELLIGENCE", href: "/travel/bi/reports", label: "Download reports", icon: <FileDown size={16} />, roles: OVERSIGHT },
  // Director and Travel Desk: same job as another menu item, so reachable by link only
  { group: "DIRECTOR", href: "/travel/employees", label: "Employees: spend & history", icon: <UsersRound size={16} />, roles: MANAGERS, hiddenFor: MANAGERS },
  { group: "DIRECTOR", href: "/travel/reports", label: "Reports", icon: <BarChart3 size={16} />, roles: MANAGERS, hiddenFor: MANAGERS },
];

/** Where each role lands after signing in. Site managers land on their portal. */
export function travelHomeFor(role: Role, isSiteManager = false): string {
  if (role === "EMPLOYEE" && isSiteManager) return SITE_HOME;
  if (role === "EMPLOYEE") return "/travel/home";
  if (role === "COMPANY_ADMIN") return "/travel/admin";
  if (role === "ADMIN" || role === "PLATFORM_ADMIN") return "/travel/ceo";
  return "/travel/home";
}

export const travelPageMeta: Record<string, { eyebrow: string; title: string; description?: string }> = {
  "/travel/overview": { eyebrow: "Travel", title: "Overview" },
  "/travel/home": { eyebrow: "Employee", title: "My dashboard" },
  "/travel/expenses": { eyebrow: "Employee", title: "My expenses" },
  "/travel/ceo": { eyebrow: "Director", title: "Director Dashboard" },
  "/travel/admin": { eyebrow: "Travel Desk", title: "Travel Desk dashboard" },
  "/travel/people": { eyebrow: "Management", title: "Employees" },
  "/travel/expenses/all": { eyebrow: "Management", title: "Expenses" },
  "/travel/uploads": { eyebrow: "Uploads", title: "Upload history" },
  "/travel/reports": { eyebrow: "Travel", title: "Reports" },
  "/travel/assistant": { eyebrow: "Travel", title: "Ask the assistant" },
  "/travel/my": { eyebrow: "Travel", title: "My travel history" },
  "/travel/requests": { eyebrow: "Travel", title: "My requests" },
  "/travel/approvals": { eyebrow: "Travel", title: "Travel requests" },
  "/travel/search": { eyebrow: "Travel", title: "Travel search" },
  "/travel/employees": { eyebrow: "Travel", title: "Employees" },
  "/travel/import": { eyebrow: "Uploads", title: "Upload anything" },
  "/travel/documents": { eyebrow: "Travel", title: "Tickets & documents" },
  "/travel/bulk": { eyebrow: "Travel", title: "Bulk & group bookings" },
  "/travel/bi": { eyebrow: "Business Intelligence", title: "Management overview" },
  "/travel/bi/projects": { eyebrow: "Business Intelligence", title: "Project Intelligence" },
  "/travel/bi/travel": { eyebrow: "Business Intelligence", title: "Travel Intelligence" },
  "/travel/bi/employees": { eyebrow: "Business Intelligence", title: "Employee Intelligence" },
  "/travel/bi/finance": { eyebrow: "Business Intelligence", title: "Financial Intelligence" },
  "/travel/bi/reports": { eyebrow: "Business Intelligence", title: "Download reports" },
  "/travel/bi/workforce": { eyebrow: "Business Intelligence", title: "Temporary Workforce" },
  "/travel/site-managers": { eyebrow: "Management", title: "Site managers" },
  "/travel/site-team": { eyebrow: "Site manager", title: "My site team" },
  "/travel/site-requests": { eyebrow: "Site manager", title: "Site requests" },
  "/travel/site-history": { eyebrow: "Site manager", title: "Site history" },
  "/travel/site-tickets": { eyebrow: "Site manager", title: "Site tickets" },
};

type NavItem = { label: string; href: string; icon: ReactNode; match?: string[] };

export function travelNavCategories(role: Role): { category: string; items: NavItem[] }[] {
  const groups: { category: string; items: NavItem[] }[] = [];
  const seen = new Set<string>();
  for (const r of ROUTES) {
    if (!r.roles.includes(role) || r.hiddenFor?.includes(role) || seen.has(r.href)) continue;
    seen.add(r.href);
    let g = groups.find((x) => x.category === r.group);
    if (!g) { g = { category: r.group, items: [] }; groups.push(g); }
    g.items.push({ href: r.href, label: r.label, icon: r.icon, match: r.match });
  }
  return groups;
}

// ---------------------------------------------------------------------------
// Icon rail (the slim sidebar). Each section is one icon with its name under
// it; a section with several pages opens a fly-out menu, and an entry with
// children opens a second fly-out (marked with an arrow).
// ---------------------------------------------------------------------------
export type RailLink = { label: string; href: string; match?: string[] };
export type RailEntry = RailLink | { label: string; children: RailLink[] };
export type RailSection = { key: string; label: string; icon: ReactNode; entries: RailEntry[] };

const SUPPORT: RailLink = { label: "Support", href: "/employee/support" };
const HELP: RailSection = { key: "help", label: "Help", icon: <CircleHelp size={19} />, entries: [SUPPORT] };

export function railLinks(e: RailEntry): RailLink[] {
  return "children" in e ? e.children : [e];
}

export function isRailLinkActive(l: RailLink, path: string): boolean {
  if (path === l.href || l.match?.includes(path)) return true;
  // Detail pages (one employee, one upload, one project) light up their list.
  const rest = path.startsWith(`${l.href}/`) ? path.slice(l.href.length + 1) : "";
  return rest !== "" && (UUID.test(rest) || rest === "unassigned");
}

const CATEGORY_RAIL: Record<string, { label: string; icon: ReactNode }> = {
  "MY WORKSPACE": { label: "My work", icon: <HomeIcon size={19} /> },
  BOOKINGS: { label: "Bookings", icon: <FileSpreadsheet size={19} /> },
  "BUSINESS INTELLIGENCE": { label: "Insights", icon: <LineChart size={19} /> },
  TRAVEL: { label: "Travel", icon: <Plane size={19} /> },
};

export function travelRail(role: Role, isSiteManager = false): RailSection[] {
  const keep = (sections: RailSection[]) => sections
    .map((s) => ({
      ...s,
      entries: s.entries
        .map((e): RailEntry | null => {
          if ("children" in e) {
            const children = e.children.filter((c) => isTravelPathAllowed(role, c.href));
            return children.length ? { label: e.label, children } : null;
          }
          return e.href === SUPPORT.href || isTravelPathAllowed(role, e.href) ? e : null;
        })
        .filter((e): e is RailEntry => e !== null),
    }))
    .filter((s) => s.entries.length > 0);

  if (MANAGERS.includes(role)) {
    return keep([
      { key: "home", label: "Home", icon: <HomeIcon size={19} />, entries: [{ label: "Dashboard", href: travelHomeFor(role) }] },
      { key: "requests", label: "Requests", icon: <ClipboardCheck size={19} />, entries: [{ label: "Travel requests", href: "/travel/approvals" }] },
      { key: "expenses", label: "Expenses", icon: <Receipt size={19} />, entries: [{ label: "Expenses", href: "/travel/expenses/all" }] },
      { key: "people", label: "People", icon: <UsersRound size={19} />, entries: [
        { label: "Manage & logins", href: "/travel/people" },
        { label: "Spend & history", href: "/travel/employees" },
        { label: "Site managers", href: "/travel/site-managers" },
      ] },
      { key: "uploads", label: "Uploads", icon: <Upload size={19} />, entries: [
        { label: "Upload anything", href: "/travel/import" },
        { label: "Upload history", href: "/travel/uploads" },
        { label: "Bulk bookings", href: "/travel/bulk" },
        { label: "Tickets & documents", href: "/travel/documents" },
      ] },
      { key: "insights", label: "Insights", icon: <LineChart size={19} />, entries: [
        { label: "Intelligence", children: [
          { label: "Projects", href: "/travel/bi/projects" },
          { label: "Travel", href: "/travel/bi/travel" },
          { label: "Finance", href: "/travel/bi/finance" },
          { label: "Temporary workforce", href: "/travel/bi/workforce" },
        ] },
        { label: "Search all trips", href: "/travel/search" },
        { label: "Download reports", href: "/travel/bi/reports" },
      ] },
      HELP,
    ]);
  }
  if (role === "EMPLOYEE" && isSiteManager) {
    // Site manager portal: their team and requests first, their own travel after.
    return keep([
      { key: "home", label: "Home", icon: <HomeIcon size={19} />, entries: [{ label: "Site dashboard", href: SITE_HOME }] },
      { key: "site", label: "Site team", icon: <HardHat size={19} />, entries: [
        { label: "My team", href: SITE_HOME },
        { label: "Tickets", href: "/travel/site-tickets" },
        { label: "Requests", href: "/travel/site-requests" },
        { label: "History", href: "/travel/site-history" },
      ] },
      { key: "travel", label: "My travel", icon: <Plane size={19} />, entries: [
        { label: "My dashboard", href: "/travel/home" },
        { label: "My travel requests", href: "/travel/requests" },
        { label: "My travel history", href: "/travel/my" },
        { label: "Tickets & documents", href: "/travel/documents" },
      ] },
      HELP,
    ]);
  }
  if (role === "EMPLOYEE") {
    return keep([
      { key: "home", label: "Home", icon: <HomeIcon size={19} />, entries: [{ label: "My dashboard", href: "/travel/home" }] },
      { key: "requests", label: "Requests", icon: <FileText size={19} />, entries: [{ label: "My travel requests", href: "/travel/requests" }] },
      { key: "history", label: "History", icon: <History size={19} />, entries: [{ label: "My travel history", href: "/travel/my" }] },
      { key: "documents", label: "Tickets", icon: <ScanLine size={19} />, entries: [{ label: "Tickets & documents", href: "/travel/documents" }] },
      ...(isSiteManager ? [{ key: "site", label: "Site team", icon: <HardHat size={19} />, entries: [{ label: "My site team", href: "/travel/site-team" }] }] : []),
      HELP,
    ]);
  }
  // Approvers and the travel desk: one rail section per menu group.
  const sections: RailSection[] = travelNavCategories(role).map((g) => ({
    key: g.category,
    label: CATEGORY_RAIL[g.category]?.label ?? g.category.charAt(0) + g.category.slice(1).toLowerCase(),
    icon: CATEGORY_RAIL[g.category]?.icon ?? <LayoutDashboard size={19} />,
    entries: g.items.map((i) => ({ label: i.label, href: i.href, match: i.match })),
  }));
  return [...sections, HELP];
}

export function isTravelPathAllowed(role: Role, path: string): boolean {
  const employeeMatch = path.match(/^\/travel\/employees\/([^/]+)$/);
  if (employeeMatch) return OVERSIGHT.includes(role) && UUID.test(employeeMatch[1]);
  const uploadMatch = path.match(/^\/travel\/uploads\/([^/]+)$/);
  if (uploadMatch) return STAFF.includes(role) && UUID.test(uploadMatch[1]);
  const workerMatch = path.match(/^\/travel\/workforce\/([^/]+)$/);
  if (workerMatch) return STAFF.includes(role) && UUID.test(workerMatch[1]);
  const sheetProjectMatch = path.match(/^\/travel\/bi\/projects\/p\/([^/]+)$/);
  if (sheetProjectMatch) return OVERSIGHT.includes(role) && projectKeyFromSlug(sheetProjectMatch[1]) !== null;
  const projectMatch = path.match(/^\/travel\/bi\/projects\/([^/]+)$/);
  if (projectMatch) return OVERSIGHT.includes(role) && (projectMatch[1] === "unassigned" || UUID.test(projectMatch[1]));
  return ROUTES.some((r) => r.href === path && r.roles.includes(role));
}

export function TravelPage({ path, user }: { path: string; user: AuthUser }) {
  const profileId = (user as SupabaseAuthUser).profileId;
  const canManage = STAFF.includes(user.role);
  if (!profileId) return null;

  const employeeMatch = path.match(/^\/travel\/employees\/([^/]+)$/);
  if (employeeMatch && UUID.test(employeeMatch[1])) {
    return <EmployeeHistory key={employeeMatch[1]} employeeId={employeeMatch[1]} canManage={canManage} canGiveLogin={MANAGERS.includes(user.role)} showBack />;
  }
  const uploadMatch = path.match(/^\/travel\/uploads\/([^/]+)$/);
  if (uploadMatch && UUID.test(uploadMatch[1])) {
    return canManage ? <UploadReport key={uploadMatch[1]} batchId={uploadMatch[1]} /> : null;
  }
  const workerMatch = path.match(/^\/travel\/workforce\/([^/]+)$/);
  if (workerMatch && UUID.test(workerMatch[1])) {
    return canManage ? <WorkforceDetail key={workerMatch[1]} workerId={workerMatch[1]} /> : null;
  }
  // The Travel Desk (COMPANY_ADMIN) has every permission the Director (ADMIN) has.
  const isManager = MANAGERS.includes(user.role);
  const isCeo = isManager;
  const sheetProjectMatch = path.match(/^\/travel\/bi\/projects\/p\/([^/]+)$/);
  if (sheetProjectMatch) {
    const key = projectKeyFromSlug(sheetProjectMatch[1]);
    return key && OVERSIGHT.includes(user.role) ? <BiProjectDetail key={`p:${key}`} projectId={null} sheetKey={key} isCeo={isCeo} /> : null;
  }
  const projectMatch = path.match(/^\/travel\/bi\/projects\/([^/]+)$/);
  if (projectMatch && (projectMatch[1] === "unassigned" || UUID.test(projectMatch[1]))) {
    const id = projectMatch[1] === "unassigned" ? null : projectMatch[1];
    return OVERSIGHT.includes(user.role) ? <BiProjectDetail key={projectMatch[1]} projectId={id} isCeo={isCeo} /> : null;
  }
  const name = (user as SupabaseAuthUser).fullName ?? "";
  const biScope = canManage ? "the whole company" : "you and your team";
  switch (path) {
    case "/travel/bi":
      return OVERSIGHT.includes(user.role) ? <BiOverview scopeLabel={biScope} /> : null;
    case "/travel/bi/projects":
      return OVERSIGHT.includes(user.role) ? <BiProjects isCeo={isCeo} /> : null;
    case "/travel/bi/travel":
      return OVERSIGHT.includes(user.role) ? <BiTravel canLink={canManage} /> : null;
    case "/travel/bi/employees":
      return OVERSIGHT.includes(user.role) ? <BiEmployees scopeLabel={biScope} /> : null;
    case "/travel/bi/finance":
      return OVERSIGHT.includes(user.role) ? <BiFinance /> : null;
    case "/travel/bi/workforce":
      return canManage ? <BiWorkforce canManage={MANAGERS.includes(user.role)} /> : null;
    case "/travel/bi/reports":
      return OVERSIGHT.includes(user.role) ? <BiReports scopeLabel={biScope} /> : null;
    case "/travel/site-managers":
      return isManager ? <SiteManagers isCeo={user.role === "ADMIN"} /> : null;
    case "/travel/site-team":
      return user.role === "EMPLOYEE" ? <SiteTeam key="team" name={name} profileId={profileId} /> : null;
    case "/travel/site-requests":
      return user.role === "EMPLOYEE" ? <SiteTeam key="requests" name={name} profileId={profileId} initialTab="requests" /> : null;
    case "/travel/site-history":
      return user.role === "EMPLOYEE" ? <SiteTeam key="activity" name={name} profileId={profileId} initialTab="activity" /> : null;
    case "/travel/site-tickets":
      return user.role === "EMPLOYEE" ? <SiteTeam key="tickets" name={name} profileId={profileId} initialTab="tickets" /> : null;
    case "/travel/home":
      return <EmployeeHome name={name} profileId={profileId} />;
    case "/travel/expenses":
      return <MyExpenses profileId={profileId} />;
    case "/travel/ceo":
      return <CeoDashboard name={name} profileId={profileId} isCeo={user.role === "ADMIN"} />;
    case "/travel/admin":
      return <CeoDashboard name={name} profileId={profileId} isCeo={false} />;
    case "/travel/people":
      return isManager ? <PeopleManager profileId={profileId} isCeo={isCeo} /> : null;
    case "/travel/expenses/all":
      return isManager ? <AllExpenses profileId={profileId} isCeo={isCeo} /> : null;
    case "/travel/uploads":
      return canManage ? <UploadHistory /> : null;
    case "/travel/overview":
      return <Overview role={user.role} name={(user as SupabaseAuthUser).fullName ?? ""} />;
    case "/travel/reports":
      return <Reports scopeLabel={canManage ? "everyone" : user.role === "APPROVER" ? "you and your team" : "your own trips"} />;
    case "/travel/assistant":
      return <Assistant canSeeOthers={user.role !== "EMPLOYEE"} isManager={isManager} />;
    case "/travel/my":
      return <EmployeeHistory employeeId={profileId} canManage={false} showBack={false} />;
    case "/travel/requests":
      return <MyRequests profileId={profileId} />;
    case "/travel/approvals":
      return isManager ? <RequestsDesk profileId={profileId} isCeo={isCeo} isMd={user.role === "ADMIN"} /> : <ApprovalQueue profileId={profileId} />;
    case "/travel/search":
      return <TravelSearch canManage={canManage} canSeeOthers />;
    case "/travel/employees":
      return <EmployeeDirectory withExpenses={isManager} />;
    case "/travel/import":
      return canManage ? <ImportTravel isManager={user.role === "ADMIN" || user.role === "COMPANY_ADMIN"} /> : null;
    case "/travel/bulk":
      return <BulkBookings canManage={canManage} canReview={user.role === "APPROVER" || isManager} />;
    case "/travel/documents":
      return user.role === "EMPLOYEE" ? <EmployeeDocuments profileId={profileId} /> : <Documents profileId={profileId} canManage={canManage} />;
    default:
      return null;
  }
}
