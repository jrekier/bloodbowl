// Quick rules look-up: one panel for the whole app. Tap a skill, trait, team rule or the weather anywhere and the
// panel opens on it; the "Rules" button (or "?" on a keyboard) opens it to search. A side panel on a wide screen, a
// sheet from the bottom on a phone, so the pitch or the team stays in view behind it.

import { MEASURE_TEXT, PRAYER_TEXT, type Weather } from '@bb/rules';
import { findRule, GLOSSARY, RACE_NAMES, RACES, searchRules, type RuleEntry, type RuleKind } from '@bb/shared';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { WEATHER_EFFECT } from './text';

// ── the entries: the shared glossary, plus the texts that live with the rules engine and the match log ──

const EXTRA: RuleEntry[] = [
    ...(Object.entries(WEATHER_EFFECT) as [Weather, string][]).map(([name, s]): RuleEntry => ({ name, kind: 'weather', summary: s || 'No effect on play.' })),
    ...Object.entries(PRAYER_TEXT).map(([name, s]): RuleEntry => ({ name, kind: 'prayer', summary: s })),
    ...Object.entries(MEASURE_TEXT).map(([name, s]): RuleEntry => ({ name, kind: 'desperate measure', summary: s })),
];
const ALL: RuleEntry[] = [...GLOSSARY, ...EXTRA];

const KIND_LABEL: Record<RuleKind, string> = {
    skill: 'Skill', trait: 'Trait', 'team rule': 'Team rule', basics: 'Basics', 'block die': 'Block die', weather: 'Weather',
    prayer: 'Prayer to Nuffle', 'desperate measure': 'Desperate Measure', sevens: 'Sevens',
};
const FILTERS: { label: string; kinds: RuleKind[] | null }[] = [
    { label: 'All', kinds: null },
    { label: 'Skills', kinds: ['skill'] },
    { label: 'Traits', kinds: ['trait'] },
    { label: 'Team rules', kinds: ['team rule', 'sevens'] },
    { label: 'Basics', kinds: ['basics', 'block die'] },
    { label: 'Weather & Nuffle', kinds: ['weather', 'prayer', 'desperate measure'] },
];

/** Positions that start with a skill, by race: [["Dwarfs", ["Blocker", "Troll Slayer"]], …]. */
function startsOn(skill: string): [string, string[]][] {
    const out: [string, string[]][] = [];
    for (const [race, d] of Object.entries(RACES)) {
        const pos = d.positions.filter(p => p.skills.includes(skill)).map(p => p.pos);
        if (pos.length) out.push([RACE_NAMES[race] ?? race, pos]);
    }
    return out;
}

// ── a tiny store, so any chip anywhere can open the panel ──

interface BookState { open: boolean; name: string | null; seq: number }
let state: BookState = { open: false, name: null, seq: 0 };
const listeners = new Set<() => void>();
const set = (s: Partial<BookState>) => { state = { ...state, ...s, seq: state.seq + 1 }; listeners.forEach(l => l()); };
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** Open the rules panel: on one rule (by the name the app shows, e.g. "Loner (4+)"), or on the search. */
export const openRules = (name?: string) => set({ open: true, name: name ?? null });
export const closeRules = () => set({ open: false });

/** Is there an entry for this name (as findRule reads it)? */
export const knownRule = (name: string) => !!findRule(name, ALL);

/** A rule's name that opens its explanation when tapped. Keeps the look it is given (`className`). */
export function RuleChip({ name, className = '', children }: { name: string; className?: string; children?: ReactNode }) {
    const go = (e: MouseEvent | KeyboardEvent) => {
        if ((e.target as HTMLElement).closest('button')) return;      // a button inside the chip (remove ×) does its own thing
        e.stopPropagation();
        openRules(name);
    };
    return (
        <span className={`${className} rule-link`} role="button" tabIndex={0} title={findRule(name, ALL)?.summary}
              onClick={go} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(e); } }}>
            {children ?? name}
        </span>
    );
}

/** The panel itself; mounted once, next to the app. */
export function RulesBook() {
    const s = useSyncExternalStore(subscribe, () => state);
    const [q, setQ] = useState('');
    const [filter, setFilter] = useState(0);
    const [picked, setPicked] = useState<RuleEntry | null>(null);
    const input = useRef<HTMLInputElement>(null);
    const body = useRef<HTMLDivElement>(null);

    // opened on a name: show that rule; opened bare: the search, ready to type
    useEffect(() => {
        if (!s.open) return;
        const r = s.name ? findRule(s.name, ALL) : undefined;
        setPicked(r ?? null);
        setQ(s.name && !r ? s.name : '');
        body.current?.scrollTo(0, 0);
        if (!s.name && window.matchMedia('(hover: hover)').matches) setTimeout(() => input.current?.focus(), 0);
    }, [s.seq]);   // eslint-disable-line react-hooks/exhaustive-deps

    // Esc closes it (before the match's own Esc handling); "?" opens it, when not typing somewhere
    useEffect(() => {
        const onKey = (e: globalThis.KeyboardEvent) => {
            const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
            if (e.key === 'Escape' && state.open) {
                e.stopPropagation(); e.preventDefault();
                if (picked && q) setPicked(null); else closeRules();
            } else if (e.key === '?' && !typing && !e.metaKey && !e.ctrlKey) {
                e.preventDefault();
                if (state.open) closeRules(); else openRules();
            }
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, [picked, q]);

    const results = useMemo(() => {
        const kinds = FILTERS[filter]!.kinds;
        const list = kinds ? ALL.filter(r => kinds.includes(r.kind)) : ALL;
        return q.trim() ? searchRules(q, list) : [...list].sort((a, b) => a.name.localeCompare(b.name));
    }, [q, filter]);

    if (!s.open) return null;
    return (
        <aside className="rules-book parchment" role="dialog" aria-label="Rules look-up">
            <div className="rbk-head">
                <h2>Rules</h2>
                <input ref={input} type="text" placeholder="Look up a skill, a rule…" value={q} aria-label="Search the rules"
                       onChange={e => { setQ(e.target.value); setPicked(null); }} />
                <button className="rbk-x" aria-label="Close the rules" onClick={closeRules}>×</button>
            </div>
            <div className="rbk-body" ref={body}>
                {picked ? (
                    <>
                        <RuleView r={picked} />
                        <button className="link-btn" onClick={() => { setPicked(null); setTimeout(() => input.current?.focus(), 0); }}>← All rules</button>
                    </>
                ) : (
                    <>
                        <div className="rbk-filters">
                            {FILTERS.map((f, i) => <button key={f.label} className={i === filter ? 'on' : ''} onClick={() => setFilter(i)}>{f.label}</button>)}
                        </div>
                        {results.length === 0 && <div className="rbk-none">Nothing by that name in the book.</div>}
                        <ul className="rbk-list">
                            {results.map(r => (
                                <li key={`${r.kind}:${r.name}`}>
                                    <button onClick={() => { setPicked(r); body.current?.scrollTo(0, 0); }}>
                                        <span className="rbk-name">{r.name}{r.status && r.status !== 'in play' && <small className="rbk-idle"> · {r.status === 'not yet' ? 'not in play yet' : 'off the pitch'}</small>}</span>
                                        <Tag r={r} />
                                        <span className="rbk-sum">{r.summary}</span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    </>
                )}
            </div>
        </aside>
    );
}

function Tag({ r }: { r: RuleEntry }) {
    const label = r.category && r.category !== 'trait' ? `${r.category} skill` : KIND_LABEL[r.kind];
    return <span className={`rbk-tag ${r.category ?? r.kind.replace(/ /g, '-')}`}>{label}</span>;
}

function RuleView({ r }: { r: RuleEntry }) {
    const on = r.kind === 'skill' || r.kind === 'trait' ? startsOn(r.name) : [];
    return (
        <article className="rbk-rule">
            <h3>{r.name}</h3>
            <div className="rbk-meta">
                <Tag r={r} />
                {r.status === 'not yet' && <span className="rbk-status">Not in play in this app yet: it can be given, but does nothing in a match.</span>}
                {r.status === 'off the pitch' && <span className="rbk-status">Nothing to do on the pitch.</span>}
            </div>
            <p>{r.summary}</p>
            {r.app && <p className="rbk-app"><b>In this app:</b> {r.app}</p>}
            {r.draft && <p className="rbk-draft">A rough summary, still to be checked against the rulebook.</p>}
            {on.length > 0 && (
                <div className="rbk-on">
                    <b>Starts on</b>
                    <ul>{on.map(([race, pos]) => <li key={race}><span>{race}</span> {pos.join(', ')}</li>)}</ul>
                </div>
            )}
        </article>
    );
}
