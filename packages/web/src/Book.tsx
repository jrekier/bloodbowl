// The open book that records are read from: a coach's page, a team's.

import type { Deeds } from '@bb/shared';
import { useEffect, useState, type ReactNode } from 'react';

/** An open book on the table: two pages side by side (one long page on a phone), or a single sheet across both. */
export function Book(x: { left: ReactNode; right: ReactNode } | { sheet: ReactNode }) {
    const one = 'sheet' in x;
    return (
        <div className={`book ${one ? 'one' : ''}`}>
            <div className="book-pages">
                <i className="book-leaf" /><i className="book-leaf" /><i className="book-leaf" /><i className="book-leaf" /><i className="book-leaf top" />
                {one ? <div className="book-page">{x.sheet}</div> : <><div className="book-page">{x.left}</div><div className="book-page">{x.right}</div></>}
                <i className="book-ribbon" />
            </div>
        </div>
    );
}
export const Line = ({ k, n }: { k: string; n: ReactNode }) => <div className="book-line"><span>{k}</span><b>{n}</b></div>;

/** Whether the book shows its two pages side by side (the same width as in styles.css). */
export function useSpread() {
    const [wide, setWide] = useState(() => matchMedia('(min-width: 801px)').matches);
    useEffect(() => {
        const m = matchMedia('(min-width: 801px)'), on = () => setWide(m.matches);
        m.addEventListener('change', on);
        return () => m.removeEventListener('change', on);
    }, []);
    return wide;
}

export const deeds = (d: Deeds) => [[d.td, 'TD'], [d.cas, 'CAS'], [d.kills, d.kills === 1 ? 'kill' : 'kills'], [d.comp, 'CP'], [d.int, 'INT']].filter(([n]) => n).map(([n, k]) => `${n} ${k}`).join(' · ');
