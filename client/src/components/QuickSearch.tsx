import { useEffect, useMemo, useRef, useState } from "react";
import { CornerDownLeft, Search, X } from "lucide-react";
import { useLocation } from "wouter";
import ModalPortal from "./ModalPortal";
import { railLinks, type RailSection } from "../pages/travel/routes";

type Item = { label: string; href: string; group: string };

/** Every page in this person's menu, once each, with its menu group. */
export function quickSearchItems(sections: RailSection[]): Item[] {
  const seen = new Set<string>();
  const items: Item[] = [];
  for (const s of sections) {
    for (const e of s.entries) {
      for (const l of railLinks(e)) {
        if (seen.has(l.href)) continue;
        seen.add(l.href);
        items.push({ label: l.label, href: l.href, group: "children" in e ? `${s.label} · ${e.label}` : s.label });
      }
    }
  }
  return items;
}

/** Items whose name or group contains every typed word (any order, any case). */
export function filterQuickSearch(items: Item[], query: string): Item[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return items;
  return items.filter((i) => {
    const text = `${i.label} ${i.group}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/**
 * "Go to a page": a small search box over the menu. Opens from the top bar
 * button or with Ctrl+K / ⌘K. Only lists pages this person's menu already
 * offers, so it adds no access.
 */
export function QuickSearch({ sections }: { sections: RailSection[] }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const [, navigate] = useLocation();
  const listRef = useRef<HTMLUListElement>(null);
  const items = useMemo(() => quickSearchItems(sections), [sections]);
  const results = useMemo(() => filterQuickSearch(items, query), [items, query]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => { if (!open) { setQuery(""); setIndex(0); } }, [open]);
  useEffect(() => setIndex(0), [query]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${index}"]`)?.scrollIntoView({ block: "nearest" });
  }, [index]);

  const go = (href: string) => { setOpen(false); navigate(href); };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); setOpen(false); }
    else if (e.key === "ArrowDown") { e.preventDefault(); setIndex((i) => Math.min(i + 1, results.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setIndex((i) => Math.max(i - 1, 0)); }
    else if (e.key === "Enter" && results[index]) { e.preventDefault(); go(results[index].href); }
  };

  return (
    <>
      <button type="button" className="quick-search-trigger" onClick={() => setOpen(true)} aria-label="Go to a page (Ctrl+K)" title="Go to a page (Ctrl+K)">
        <Search size={16} aria-hidden="true" />
        <span className="quick-search-trigger-text">Go to a page</span>
        <kbd className="quick-search-kbd">Ctrl K</kbd>
      </button>
      {open && (
        <ModalPortal>
          <div className="modal-overlay quick-search-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) setOpen(false); }}>
            <div className="quick-search" role="dialog" aria-modal="true" aria-label="Go to a page" onKeyDown={onKeyDown}>
              <div className="quick-search-input">
                <Search size={17} aria-hidden="true" />
                <input
                  autoFocus
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Type a page name, e.g. requests"
                  aria-label="Page name"
                  role="combobox"
                  aria-expanded="true"
                  aria-controls="quick-search-list"
                  aria-activedescendant={results[index] ? `quick-search-${index}` : undefined}
                />
                <button type="button" className="dialog-close" onClick={() => setOpen(false)} aria-label="Close"><X size={16} /></button>
              </div>
              {results.length === 0 ? (
                <p className="quick-search-empty">No page matches “{query}”.</p>
              ) : (
                <ul id="quick-search-list" ref={listRef} className="quick-search-list" role="listbox" aria-label="Pages">
                  {results.map((r, i) => (
                    <li
                      key={r.href}
                      id={`quick-search-${i}`}
                      data-index={i}
                      role="option"
                      aria-selected={i === index}
                      className={`quick-search-item ${i === index ? "active" : ""}`}
                      onMouseEnter={() => setIndex(i)}
                      onClick={() => go(r.href)}
                    >
                      <span className="quick-search-item-text">
                        <strong>{r.label}</strong>
                        <span>{r.group}</span>
                      </span>
                      {i === index && <CornerDownLeft size={14} aria-hidden="true" />}
                    </li>
                  ))}
                </ul>
              )}
              <div className="quick-search-foot">↑ ↓ to move · Enter to open · Esc to close</div>
            </div>
          </div>
        </ModalPortal>
      )}
    </>
  );
}
