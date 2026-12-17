// Picking a team for a game: the team picked shows as one compact line; "Change" opens a searchable list,
// with tabs for where the teams come from (thine, practice, league). Used by practice and by the lobby,
// so it stays quick however many teams there are.

import { useEffect, useMemo, useRef, useState } from 'react';
import type { RGB } from '@bb/shared';
import { css, light, LOGOS } from './kits';

export interface Choice {
    id: string; name: string; race: string;
    /** "Skaven", "Dwarfs"… */
    raceLabel: string;
    /** A short extra line: "TV 870k", "thine"… */
    meta?: string;
    group: string; colour: RGB;
    /** Why it can't be picked ("no players"), if it can't. */
    disabled?: string;
}

export function TeamChooser({ choices, groups, value, onChange, kit, label }: {
    choices: Choice[];
    /** Tabs, in order; groups with no team are left out. */
    groups?: { key: string; label: string }[];
    value: string; onChange: (id: string) => void;
    /** The kit the picked team wears (the away side may switch to its away kit). */
    kit?: RGB; label?: string;
}) {
    const [open, setOpen] = useState(false);
    const [q, setQ] = useState('');
    const picked = choices.find(c => c.id === value);
    const tabs = (groups ?? []).filter(g => choices.some(c => c.group === g.key));
    const [tab, setTab] = useState<string | null>(null);
    const shownTab = tab && tabs.some(t => t.key === tab) ? tab : picked?.group ?? tabs[0]?.key;
    const box = useRef<HTMLDivElement>(null);
    const search = useRef<HTMLInputElement>(null);

    useEffect(() => {
        if (!open) return;
        search.current?.focus();
        const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
        const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
        document.addEventListener('mousedown', away);
        document.addEventListener('keydown', esc);
        return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
    }, [open]);

    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const list = useMemo(() => choices.filter(c => {
        if (words.length) {
            const hay = `${c.name} ${c.raceLabel} ${c.meta ?? ''}`.toLowerCase();
            return words.every(w => hay.includes(w));
        }
        return tabs.length < 2 || c.group === shownTab;
    }), [choices, words.join(' '), shownTab, tabs.length]);
    const groupLabel = (k: string) => tabs.find(t => t.key === k)?.label;
    const pick = (c: Choice) => { if (c.disabled) return; onChange(c.id); setOpen(false); setQ(''); };

    return (
        <div className={`chooser ${open ? 'open' : ''}`} ref={box}>
            <button type="button" className="chooser-now" aria-expanded={open} aria-label={label} onClick={() => setOpen(!open)}>
                {picked ? <Crest race={picked.race} colour={kit ?? picked.colour} /> : <span className="crest" />}
                <span className="grow">
                    <span className="ch-name">{picked?.name ?? 'Choose a team'}</span>
                    {picked && <span className="ch-sub">{picked.raceLabel}{picked.meta ? ` · ${picked.meta}` : ''}{tabs.length > 1 && groupLabel(picked.group) ? ` · ${groupLabel(picked.group)}` : ''}</span>}
                </span>
                <span className="ch-change">{open ? 'Close' : 'Change'} <i>{open ? '▴' : '▾'}</i></span>
            </button>
            {open && (
                <div className="chooser-pop card parchment" role="dialog" aria-label={label ?? 'Choose a team'}>
                    <input ref={search} type="search" className="chooser-search" value={q} onChange={e => setQ(e.target.value)}
                           placeholder={`Search ${choices.length} teams by name or race…`}
                           onKeyDown={e => { if (e.key === 'Enter') { const first = list.find(c => !c.disabled); if (first) pick(first); } }} />
                    {tabs.length > 1 && !words.length && (
                        <div className="chooser-tabs" role="tablist">
                            {tabs.map(t => (
                                <button key={t.key} type="button" role="tab" aria-selected={shownTab === t.key} className={shownTab === t.key ? 'on' : ''} onClick={() => setTab(t.key)}>
                                    {t.label} <small>{choices.filter(c => c.group === t.key).length}</small>
                                </button>
                            ))}
                        </div>
                    )}
                    <div className="chooser-list" role="listbox">
                        {list.length === 0 && <div className="empty">No team answers to “{q}”.</div>}
                        {list.map(c => (
                            <button key={c.id} type="button" role="option" aria-selected={c.id === value} disabled={!!c.disabled}
                                    className={`chooser-row ${c.id === value ? 'on' : ''}`} onClick={() => pick(c)}>
                                <Crest race={c.race} colour={c.colour} small />
                                <span className="grow">
                                    <span className="ch-name">{c.name}</span>
                                    <span className="ch-sub">{c.raceLabel}{c.meta ? ` · ${c.meta}` : ''}{words.length && tabs.length > 1 ? ` · ${groupLabel(c.group)}` : ''}{c.disabled ? ` · ${c.disabled}` : ''}</span>
                                </span>
                                {c.id === value && <span className="ch-tick">✠</span>}
                            </button>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
}

/** A small shield in the team's colour with its race's emblem. */
export function Crest({ race, colour, small }: { race: string; colour: RGB; small?: boolean }) {
    return (
        <span className={`crest ${small ? 'small' : ''} ${light(colour) ? 'light' : ''}`} style={{ background: css(colour) }}>
            {LOGOS[race] && <img src={LOGOS[race]} alt="" />}
        </span>
    );
}
