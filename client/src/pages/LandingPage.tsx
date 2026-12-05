import { useEffect, useState, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ArrowRight, Bot, Check, ClipboardCheck, FileSpreadsheet, FolderKanban, HardHat, KeyRound, Lock, Menu, Plane, Receipt, ScrollText, ShieldCheck, X } from "lucide-react";
import { Logo } from "@/components/Logo";
import { SiteFooter } from "@/components/SiteFooter";

/*
 * Public first page, in the Trapple "Clarity" design (see design.css): a calm
 * light page, one typeface, large headings, white cards with hairline borders
 * and Trapple amber used only as a highlight. The first screen is still (no
 * load-in effects); sections further down fade in gently as they arrive,
 * unless the visitor asks for reduced motion. Company facts come from public
 * company records only. Styles: the "lp-" block at the end of design.css.
 */

interface LandingPageProps {
  onSignIn: () => void;
}

const ease = [0.2, 0.8, 0.2, 1] as const;
const container = "mx-auto w-full max-w-[72rem] px-5 sm:px-8";

const NAV = [
  { id: "platform", label: "Platform" },
  { id: "workflow", label: "Workflow" },
  { id: "portals", label: "Portals" },
  { id: "security", label: "Security" },
];

const FEATURES = [
  { icon: Plane, title: "Travel requests", text: "Engineers describe the trip once: route, dates, project and hotel. The Director and the Travel Desk get it at the same moment." },
  { icon: ClipboardCheck, title: "One decision, seen by all", text: "Approve or reject with a note. The employee sees who decided and why, right on their dashboard." },
  { icon: FileSpreadsheet, title: "Excel & PDF uploads", text: "Drop in the travel desk workbook or booking PDFs. Every row is checked and previewed before it is saved." },
  { icon: Receipt, title: "Expense claims", text: "Cabs, site lodges and meals with receipts attached, reviewed and marked as paid in one queue." },
  { icon: FolderKanban, title: "Project intelligence", text: "Spend and travel grouped by project straight from the sheet, with a team report for every site." },
  { icon: Bot, title: "AI assistant", text: "Ask in plain words: who travelled to Paradip last quarter, or what a project has spent on travel." },
];

const STEPS = [
  { code: "1", title: "Request", text: "An employee raises the trip with route, dates, purpose and project." },
  { code: "2", title: "Decide", text: "The Director and Travel Desk see it together. One decision, with a reason." },
  { code: "3", title: "Book", text: "The Travel Desk books, uploads tickets and keeps bulk site moves on one sheet." },
  { code: "4", title: "Report", text: "Spend lands in project, travel and finance reports, ready to download." },
];

const PORTALS = [
  { tag: "Employee", title: "Employee portal", points: ["Send a travel request in a minute", "See the decision and the reason", "Your upcoming trips and history", "Tickets and documents in one place"] },
  { tag: "Site manager", title: "Site manager portal", points: ["Your site team at a glance", "Send requests for your team", "Tickets for your team's trips", "History of every request"] },
  { tag: "Travel Desk", title: "Travel Desk portal", points: ["Travel requests and tickets", "Upload Excel and PDF bookings", "Bulk bookings for site teams", "Employees, logins and claims"] },
  { tag: "Director", title: "Director Dashboard", points: ["Company spend on one screen", "Approve requests and claims", "Project, travel and finance reports", "Ask the AI assistant"] },
];

const SECURITY = [
  { icon: ShieldCheck, title: "Role-based access", text: "Every read and write is checked again by the database, not only by the screen." },
  { icon: Lock, title: "Private file storage", text: "Tickets, invoices and uploads stay in private storage, opened through short-lived links." },
  { icon: ScrollText, title: "Full audit trail", text: "Approvals, uploads, downloads and changes are logged with who did them and when." },
  { icon: KeyRound, title: "Company sign-in", text: "Work email logins created by the Director or Travel Desk. No public sign-ups." },
];

function scrollToId(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

/** Fades a block in once it scrolls into view (still for reduced motion). */
function Reveal({ children, delay = 0, className = "" }: { children: ReactNode; delay?: number; className?: string }) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      className={className}
      initial={reduce ? false : { opacity: 0, y: 14 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.2 }}
      transition={{ duration: 0.55, ease, delay }}
    >
      {children}
    </motion.div>
  );
}

function SectionHeader({ kicker, title, intro, center = false }: { kicker: string; title: string; intro?: string; center?: boolean }) {
  return (
    <Reveal className={center ? "mx-auto max-w-2xl text-center" : "max-w-2xl"}>
      <p className="lp-kicker">{kicker}</p>
      <h2 className="lp-h2 mt-3">{title}</h2>
      {intro && <p className="lp-lead mt-4">{intro}</p>}
    </Reveal>
  );
}

function PrimaryButton({ children, onClick, small = false }: { children: ReactNode; onClick?: () => void; small?: boolean }) {
  return (
    <button type="button" onClick={onClick} className={`lp-btn-primary ${small ? "lp-btn-small" : ""}`}>
      {children}
      <ArrowRight className="h-4 w-4" aria-hidden="true" />
    </button>
  );
}

function Navbar({ onSignIn }: { onSignIn: () => void }) {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.documentElement.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.documentElement.style.overflow = "";
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const go = (id: string) => {
    setOpen(false);
    setTimeout(() => scrollToId(id), open ? 200 : 0);
  };

  return (
    <>
      <header className={`lp-nav ${scrolled ? "scrolled" : ""}`}>
        <div className={`${container} flex h-16 items-center justify-between gap-4`}>
          <button type="button" onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })} aria-label="Back to top" className="rounded-lg">
            <Logo light={false} />
          </button>
          <nav className="hidden items-center gap-1 md:flex" aria-label="Sections">
            {NAV.map((n) => (
              <button key={n.id} type="button" onClick={() => go(n.id)} className="lp-nav-link">{n.label}</button>
            ))}
          </nav>
          <div className="flex items-center gap-2">
            <PrimaryButton onClick={onSignIn} small>Sign in</PrimaryButton>
            <button type="button" className="lp-icon-button md:hidden" onClick={() => setOpen(true)} aria-label="Open menu">
              <Menu className="h-5 w-5" />
            </button>
          </div>
        </div>
      </header>

      <AnimatePresence>
        {open && (
          <motion.div
            className="lp-menu md:hidden"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2, ease }}
          >
            <div className={`${container} flex h-16 items-center justify-between`}>
              <Logo light={false} />
              <button type="button" className="lp-icon-button" onClick={() => setOpen(false)} aria-label="Close menu">
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className={`${container} mt-4 flex flex-col`} aria-label="Sections">
              {NAV.map((n) => (
                <button key={n.id} type="button" onClick={() => go(n.id)} className="lp-menu-link">{n.label}</button>
              ))}
              <div className="mt-8">
                <PrimaryButton onClick={onSignIn}>Sign in to Trapple</PrimaryButton>
              </div>
            </nav>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

function Hero({ onSignIn }: { onSignIn: () => void }) {
  // The first screen is still: no scene, no drawing, no load-in effects.
  return (
    <section id="top" className="lp-hero">
      <div className={`${container} text-center`}>
        <p className="lp-kicker">Mahathi Infra Services · Travel desk</p>
        <h1 className="lp-h1 mx-auto mt-5 max-w-4xl">
          Site teams move. Projects keep <span className="lp-accent">flowing.</span>
        </h1>
        <p className="lp-lead mx-auto mt-6 max-w-2xl">
          Trapple is the travel desk for the engineers, site crews and managers who build Mahathi's terminals, tank farms and
          pipelines. Request a trip, get one clear decision from the Director and Travel Desk, book it, and see every rupee by project.
        </p>
        <div className="mt-9 flex flex-wrap justify-center gap-3">
          <PrimaryButton onClick={onSignIn}>Sign in to Trapple</PrimaryButton>
          <button type="button" className="lp-btn-ghost" onClick={() => scrollToId("workflow")}>See how it works</button>
        </div>
        <dl className="lp-facts mx-auto mt-14">
          {[
            ["Since", "2010"],
            ["Head office", "Hyderabad"],
            ["Group presence", "IN · GA · LR"],
          ].map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

function Platform() {
  return (
    <section id="platform" className="lp-section">
      <div className={container}>
        <SectionHeader kicker="Platform" title="Everything a site trip needs, in one place." intro="From the first request to the final report, every step is on one screen for the people who need it." />
        <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f, i) => (
            <Reveal key={f.title} delay={(i % 3) * 0.06}>
              <article className="lp-card h-full">
                <span className="lp-card-icon"><f.icon className="h-5 w-5" aria-hidden="true" /></span>
                <h3 className="lp-h3 mt-5">{f.title}</h3>
                <p className="lp-body mt-2">{f.text}</p>
              </article>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

function Workflow() {
  return (
    <section id="workflow" className="lp-section lp-section-alt">
      <div className={container}>
        <SectionHeader kicker="Workflow" title="Four steps. No chasing." intro="Everyone sees the same request, the same decision and the same booking." center />
        <ol className="lp-steps mt-14">
          {STEPS.map((s, i) => (
            <Reveal key={s.code} delay={i * 0.06}>
              <li className="lp-step">
                <span className="lp-step-num" aria-hidden="true">{s.code}</span>
                <h3 className="lp-h3 mt-4">{s.title}</h3>
                <p className="lp-body mt-2">{s.text}</p>
              </li>
            </Reveal>
          ))}
        </ol>
      </div>
    </section>
  );
}

function Portals({ onSignIn }: { onSignIn: () => void }) {
  return (
    <section id="portals" className="lp-section">
      <div className={container}>
        <SectionHeader kicker="Portals" title="A clear home for every role." intro="Each person signs in to the screens their job needs, and nothing else." />
        <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {PORTALS.map((p, i) => (
            <Reveal key={p.tag} delay={i * 0.06}>
              <article className="lp-card flex h-full flex-col">
                <span className="lp-tag">{p.tag === "Site manager" ? <HardHat className="h-3.5 w-3.5" aria-hidden="true" /> : null}{p.tag}</span>
                <h3 className="lp-h3 mt-4">{p.title}</h3>
                <ul className="mt-4 grid gap-2.5">
                  {p.points.map((pt) => (
                    <li key={pt} className="lp-body flex items-start gap-2.5"><Check className="lp-check mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{pt}</li>
                  ))}
                </ul>
                <button type="button" onClick={onSignIn} className="lp-text-link mt-auto pt-6">Sign in <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" /></button>
              </article>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

function Security() {
  return (
    <section id="security" className="lp-section lp-section-alt">
      <div className={`${container} grid gap-12 lg:grid-cols-12 lg:items-start`}>
        <div className="lg:col-span-5">
          <SectionHeader kicker="Security" title="Private by design." intro="Company travel holds personal details, tickets and money. Trapple keeps each of them to the people who should see it." />
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:col-span-7">
          {SECURITY.map((s, i) => (
            <Reveal key={s.title} delay={(i % 2) * 0.06}>
              <div className="lp-card h-full">
                <s.icon className="lp-security-icon h-5 w-5" aria-hidden="true" />
                <h3 className="lp-h3 mt-4">{s.title}</h3>
                <p className="lp-body mt-2">{s.text}</p>
              </div>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

function CallToAction({ onSignIn }: { onSignIn: () => void }) {
  return (
    <section className="lp-section">
      <div className={container}>
        <Reveal>
          <div className="lp-cta">
            <div>
              <p className="lp-kicker lp-kicker-on-dark">Next site visit</p>
              <h2 className="lp-h2 mt-3">Ready when the crew is.</h2>
            </div>
            <button type="button" onClick={onSignIn} className="lp-btn-light">
              Sign in to Trapple <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

export function LandingPage({ onSignIn }: LandingPageProps) {
  return (
    <div className="lp min-h-screen overflow-x-hidden">
      <Navbar onSignIn={onSignIn} />
      <main>
        <Hero onSignIn={onSignIn} />
        <Platform />
        <Workflow />
        <Portals onSignIn={onSignIn} />
        <Security />
        <CallToAction onSignIn={onSignIn} />
      </main>
      <SiteFooter />
    </div>
  );
}

export default LandingPage;
