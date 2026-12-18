// The match log as read on parchment: ink for the story, colour only where the eye should land —
// the team's colour on turn and action headings, a tag for the action, small dice for the rolls,
// green or red for "made it" / "failed", and bands for touchdowns and turnovers.

import type { Coach } from '@bb/rules';
import type { ReactNode } from 'react';
import { css, type RGB } from './kits';
import { MiniBlockDie } from './BlockDie';
import type { Casualty } from '@bb/rules';
import { ACT_LABEL, casualtyName, faceLabel, type LogLine } from './text';
import { knownRule, RuleChip } from './Rules';

const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// pip positions on a 16 × 16 face: corners, middles of the sides, centre
const L = 4.4, M = 8, R = 11.6;
const PIPS: Record<number, [number, number][]> = {
    1: [[M, M]],
    2: [[R, L], [L, R]],
    3: [[R, L], [M, M], [L, R]],
    4: [[L, L], [R, L], [L, R], [R, R]],
    5: [[L, L], [R, L], [M, M], [L, R], [R, R]],
    6: [[L, L], [R, L], [L, M], [R, M], [L, R], [R, R]],
};

/** A d6 showing this number, drawn small for the log (a plain number if it isn't 1–6). */
export function D6({ n, dim }: { n: number; dim?: boolean }) {
    const pips = PIPS[n];
    if (!pips) return <span className={`log-die${dim ? ' dim' : ''}`}>{n}</span>;
    return (
        <svg className={`log-d6${dim ? ' dim' : ''}`} viewBox="0 0 16 16" role="img" aria-label={`${n}`}>
            <title>{n}</title>
            <rect x="0.9" y="0.9" width="14.2" height="14.2" rx="3.2" className="log-d6-body" />
            {pips.map(([x, y], i) => <circle key={i} cx={x} cy={y} r={n === 1 ? 2 : 1.45} className="log-d6-pip" />)}
        </svg>
    );
}

/** A D8 result, drawn for the log as a triangular face with the number on it. */
export function DTri({ n }: { n: number }) {
    return (
        <svg className="log-dtri" viewBox="0 0 24 20" role="img" aria-label={`D8: ${n}`}>
            <title>{`D8: ${n}`}</title>
            <path d="M12 1.2 L23 18.8 H1 Z" className="log-d6-body" strokeLinejoin="round" />
            <text x="12" y="16.4" textAnchor="middle" className="log-dtri-n">{n}</text>
        </svg>
    );
}

const CAS_SHORT: Record<Casualty, string> = { bh: 'BH', sh: 'SH', si: 'SI', li: 'LI', dead: '' };
/** A casualty as the log shows it: BH, SH, SI, LI on a small tab, a skull for Dead; the full name on hover. */
export function CasBadge({ c, dim }: { c: Casualty; dim?: boolean }) {
    const name = casualtyName(c);
    if (c === 'dead') return (
        <svg className={`log-skull${dim ? ' dim' : ''}`} viewBox="0 0 16 16" role="img" aria-label={name}>
            <title>{name}</title>
            <path d="M8 1.2C4.2 1.2 1.8 3.8 1.8 7.1c0 2 .9 3.4 2.3 4.2V14c0 .5.4.8.8.8h6.2c.4 0 .8-.3.8-.8v-2.7c1.4-.8 2.3-2.2 2.3-4.2 0-3.3-2.4-5.9-6.2-5.9Z" className="log-skull-bone" />
            <circle cx="5.4" cy="7.4" r="1.7" className="log-skull-hole" />
            <circle cx="10.6" cy="7.4" r="1.7" className="log-skull-hole" />
            <path d="M8 9.4 L9 11.2 H7 Z" className="log-skull-hole" />
            <path d="M6.3 12.6v2M8 12.6v2M9.7 12.6v2" className="log-skull-teeth" />
        </svg>
    );
    return <abbr className={`log-cas ${c}${dim ? ' dim' : ''}`} title={name}>{CAS_SHORT[c]}</abbr>;
}

/** The line's words with names in bold, dice drawn as dice (block dice too) and the outcome of a roll in colour. */
export function inline(l: LogLine): ReactNode[] {
    if (l.faces && l.lead !== undefined) return [
        ...words({ ...l, text: l.lead }), ' ',
        ...l.faces.map((f, i) => <RuleChip key={`bd${i}`} name={faceLabel(f)} className="log-rule-die"><MiniBlockDie face={f} label={faceLabel(f)} /></RuleChip>),
        l.after ?? '',
    ];
    return words(l);
}

function words(l: LogLine): ReactNode[] {
    const band = l.kind === 'td' || l.kind === 'turnover';   // a band is already coloured: no green or red inside it
    const names = [...(l.names ?? [])].sort((a, b) => b.length - a.length).map(esc);
    // rules named in the line open the rules panel; each [words, rule] is used once, in reading order
    const rules = (l.rules ?? []).filter(([, r]) => knownRule(r));
    const shown = [...new Set(rules.map(r => r[0]))].sort((a, b) => b.length - a.length).map(esc);
    const used = new Set<number>();
    const re = new RegExp([
        names.length ? `(${names.join('|')})` : '((?!))',   // keep the group numbering when there are no names
        '[Rr]olled (\\d+)',                       // a single d6 (D8, D16 and D3 rolls are written "D8: n")
        '\\b([1-6])\\+([1-6])\\b',                // two dice: armour, injury, kick-off
        '(made it|INTERCEPTED!)',                 // outcomes
        '(failed|misses)',
        '\\{(d8|d6|cas):(\\w+?)(~?)\\}',        // drawn tokens (text.ts): a D8, a d6, a casualty; ~ = faded
        shown.length ? `(?<![\\w-])(${shown.join('|')})(?![\\w-])` : '((?!))',   // rules (Rules.tsx)
    ].join('|'), 'g');
    const out: ReactNode[] = [];
    let at = 0, k = 0, m: RegExpExecArray | null;
    while ((m = re.exec(l.text))) {
        if (m.index > at) out.push(l.text.slice(at, m.index));
        if (m[1]) out.push(<b key={k++}>{m[1]}</b>);
        else if (m[2]) out.push(m[0].slice(0, 7), <D6 key={k++} n={+m[2]} />);
        else if (m[3]) out.push(<D6 key={k++} n={+m[3]} />, <D6 key={k++} n={+m[4]!} />);
        else if (m[5]) out.push(band ? m[5] : <span key={k++} className="log-ok">{m[5]}</span>);
        else if (m[6]) out.push(band ? m[6] : <span key={k++} className="log-fail">{m[6]}</span>);
        else if (m[7] === 'd8') out.push(<DTri key={k++} n={+m[8]!} />);
        else if (m[7] === 'd6') out.push(<D6 key={k++} n={+m[8]!} dim={!!m[9]} />);
        else if (m[7] === 'cas') out.push(<CasBadge key={k++} c={m[8] as Casualty} dim={!!m[9]} />);
        else if (m[10]) {
            const i = rules.findIndex(([w], j) => w === m![10] && !used.has(j));
            if (i < 0) out.push(m[10]);
            else { used.add(i); out.push(<RuleChip key={k++} name={rules[i]![1]} className="log-rule">{m[10]}</RuleChip>); }
        }
        at = m.index + m[0].length;
    }
    if (at < l.text.length) out.push(l.text.slice(at));
    return out;
}

/** One line of the chronicle. `nested`: it belongs to the action heading above it. */
export function LogEntry({ l, colours, nested }: { l: LogLine; colours: Record<Coach, RGB>; nested?: boolean }) {
    const tint = l.team ? css(colours[l.team]) : undefined;
    if (l.kind === 'turn') return (
        <div className="log-line turn">{tint && <span className="log-shield" style={{ background: tint }} />}<span>{inline(l)}</span></div>
    );
    if (l.kind === 'act' && l.act) return (
        <div className="log-line act">
            {tint && <span className="log-pip" style={{ background: tint }} />}
            <b>{l.names?.[0] ?? l.text}</b>
            <span className={`log-tag ${l.act}`}>{ACT_LABEL[l.act]}</span>
        </div>
    );
    return <div className={`log-line ${l.kind ?? ''}${nested && l.kind !== 'td' && l.kind !== 'turnover' ? ' sub' : ''}`}>{inline(l)}</div>;
}

/** Which lines sit under an action heading: from a player's activation to the next turn or drive. */
export function nesting(lines: LogLine[]): boolean[] {
    let inAct = false;
    return lines.map(l => {
        if (l.kind === 'turn') { inAct = false; return false; }
        if (l.kind === 'act') { inAct = true; return false; }
        return inAct;
    });
}
