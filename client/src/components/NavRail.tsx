import { type ReactNode } from "react";
import { KeyRound, LogOut, X } from "lucide-react";
import { Link } from "wouter";
import { openChangePassword } from "../lib/data/password";
import { isRailLinkActive, railLinks, type RailEntry, type RailLink, type RailSection } from "../pages/travel/routes";

type Props = {
  sections: RailSection[];
  path: string;
  userName: string;
  userCode: string;
  roleLabel: string;
  onLogout: () => void;
  logo: ReactNode;
  /** "rail": the sidebar beside the page on wide screens. "drawer": the same menu sliding in on phones and tablets. */
  variant: "rail" | "drawer";
  onClose?: () => void;
};

const railLinksOf = (s: RailSection) => s.entries.flatMap(railLinks);
const directLink = (s: RailSection): RailLink | null => (s.entries.length === 1 && !("children" in s.entries[0]) ? s.entries[0] : null);
const initialsOf = (name: string) => (name || "Trapple").replace(/@.*/, "").split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "TR";

/**
 * The app menu: a clear sidebar with every page's name visible, grouped by
 * job (Home, Requests, People, Uploads, Insights …). Wide screens show it
 * beside the page; phones and tablets open the same list as a drawer.
 */
export function NavRail(props: Props) {
  return props.variant === "drawer" ? <DrawerMenu {...props} /> : <SideMenu {...props} />;
}

function MenuSections({ sections, path, onNavigate }: { sections: RailSection[]; path: string; onNavigate?: () => void }) {
  // When two menu entries open the same page, only the first one is marked as "you are here".
  const current = sections.flatMap((s) => s.entries.flatMap(railLinks)).find((l) => isRailLinkActive(l, path));
  const link = (l: RailLink, depth: number, icon?: ReactNode) => {
    const active = current === l;
    return (
      <Link key={`${depth}:${l.href}:${l.label}`} href={l.href} onClick={onNavigate} className={`side-nav-link depth-${depth} ${active ? "active" : ""}`} aria-current={active ? "page" : undefined}>
        {icon && <span className="side-nav-icon" aria-hidden="true">{icon}</span>}
        <span className="side-nav-text">{l.label}</span>
      </Link>
    );
  };
  return (
    <>
      {sections.map((s) => {
        const direct = directLink(s);
        if (direct) return <div key={s.key} className="side-nav-group single">{link(direct, 0, s.icon)}</div>;
        return (
          <div key={s.key} className={`side-nav-group ${current && railLinksOf(s).includes(current) ? "has-active" : ""}`} role="group" aria-label={s.label}>
            <div className="side-nav-heading"><span className="side-nav-icon" aria-hidden="true">{s.icon}</span><span>{s.label}</span></div>
            {s.entries.map((e: RailEntry) => ("children" in e ? (
              <div key={e.label} className="side-nav-sub" role="group" aria-label={e.label}>
                <div className="side-nav-subheading">{e.label}</div>
                {e.children.map((c) => link(c, 2))}
              </div>
            ) : link(e, 1)))}
          </div>
        );
      })}
    </>
  );
}

function SideMenu({ sections, path, userName, userCode, roleLabel, onLogout, logo }: Props) {
  return (
    <aside className="side-nav" aria-label="Main menu">
      <div className="side-nav-top">{logo}</div>
      <div className="side-nav-portal"><span className="side-nav-portal-dot" aria-hidden="true" />{roleLabel} portal</div>
      <nav className="side-nav-items"><MenuSections sections={sections} path={path} /></nav>
      <div className="side-nav-foot">
        <span className="side-nav-avatar" aria-hidden="true">{initialsOf(userName)}</span>
        <span className="side-nav-who">
          <strong title={userName}>{userName}</strong>
          <span>{roleLabel}{userCode ? ` · ${userCode}` : ""}</span>
        </span>
        <button type="button" className="side-nav-action" onClick={openChangePassword} aria-label="Change password" title="Change password"><KeyRound size={15} /></button>
        <button type="button" className="side-nav-action" onClick={onLogout} aria-label="Sign out" title="Sign out"><LogOut size={15} /></button>
      </div>
    </aside>
  );
}

function DrawerMenu({ sections, path, userName, userCode, roleLabel, onLogout, logo, onClose }: Props) {
  return (
    <aside className="side-nav side-nav-drawer" aria-label="Main menu">
      <div className="side-nav-top">
        {logo}
        <button type="button" className="side-nav-close" aria-label="Close navigation" onClick={onClose}><X size={18} /></button>
      </div>
      <div className="side-nav-portal"><span className="side-nav-portal-dot" aria-hidden="true" />{roleLabel} portal</div>
      <nav className="side-nav-items"><MenuSections sections={sections} path={path} onNavigate={onClose} /></nav>
      <div className="side-nav-foot">
        <span className="side-nav-avatar" aria-hidden="true">{initialsOf(userName)}</span>
        <span className="side-nav-who">
          <strong title={userName}>{userName}</strong>
          <span>{roleLabel}{userCode ? ` · ${userCode}` : ""}</span>
        </span>
        <button type="button" className="side-nav-action" onClick={openChangePassword} aria-label="Change password" title="Change password"><KeyRound size={15} /></button>
        <button type="button" className="side-nav-action" onClick={onLogout} aria-label="Sign out" title="Sign out"><LogOut size={15} /></button>
      </div>
    </aside>
  );
}
