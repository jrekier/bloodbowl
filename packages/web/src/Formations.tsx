// The team's own set-ups: a Kicking and a Receiving formation for Sevens and for Classic, drawn on the team's half of
// the pitch (line of scrimmage at the top, end zone at the bottom). In a match, the formation button sets up from
// them; a player who can't play is replaced from the default, and one that can't be made legal falls back to it.
// Every change is one draft entry per formation, saved with the page's other changes.

import { apply, formationErrors, newMatch, rulesOf, setupDepth, type Sq } from '@bb/rules';
import { FORMAT_NAME, ROLE_NAME, teamDef, teamRoster, type FormatId, type FormationRole, type Spot, type Team } from '@bb/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import { LIFT, registerPitch, startDrag, swallowClick, useDrag } from './drag';
import { spriteHeight } from './Pitch';
import { spriteUrl, useSpritesReady } from './sprites';

const same = (a: Spot[], b: Spot[]) => a.length === b.length && a.every(q => b.some(r => r.pid === q.pid && r.x === q.x && r.d === q.d));
export { same as sameSpots };

/** The kernel's default set-up for this team (what the formation button gives with nothing saved), as spots. */
function defaultSpots(t: Team, format: FormatId, role: FormationRole): Spot[] {
    try {
        const def = { ...teamDef(t), formations: undefined };
        let { state: s } = newMatch({ seed: 'formation', home: def, away: def, ruleset: format }, [1]);     // coin 1: home calls it
        s = apply(s, 'home', { t: 'tossChoice', kick: role === 'kick' }, [3, 4]).state;               // fair weather
        if (role === 'receive') { s = apply(s, 'away', { t: 'setupAuto' }).state; s = apply(s, 'away', { t: 'setupDone' }).state; }
        s = apply(s, 'home', { t: 'setupAuto' }).state;
        const los = rulesOf(s).los.home;
        return t.players.flatMap((p, i) => { const at = s.players[`h${i + 1}`]?.at; return at ? [{ pid: p.pid, x: at.x, d: at.y - los }] : []; });
    } catch { return []; }
}

export function Formations({ t, mine, onChange }: {
    t: Team; mine: boolean;
    /** The formation as it now stands (a draft entry: the page saves it with its other changes). */
    onChange: (format: FormatId, role: FormationRole, spots: Spot[]) => void;
}) {
    useSpritesReady();
    const [format, setFormat] = useState<FormatId>('bb7');
    const [role, setRole] = useState<FormationRole>('kick');
    const [sel, setSel] = useState<string | null>(null);
    const R = rulesOf({ ruleset: format }), depth = setupDepth(format);
    const spots = t.formations[format]?.[role] ?? [];
    const roster = useMemo(() => teamRoster(t), [t]);
    const errors = formationErrors(format, spots);
    const kickers = t.players.filter(p => p.skills.includes('Kick'));
    const set = (next: Spot[]) => { if (mine) onChange(format, role, next); };
    useEffect(() => setSel(null), [format, role]);

    const spotOf = (pid: string) => spots.find(q => q.pid === pid);
    const whoAt = (q: { x: number; d: number }) => spots.find(s => s.x === q.x && s.d === q.d);
    /** Put a player on a square (a team-mate there swaps to where he came from, or to the bench). */
    const place = (pid: string, to: { x: number; d: number } | 'bench') => {
        const from = spotOf(pid);
        let next = spots.filter(q => q.pid !== pid);
        if (to !== 'bench') {
            const there = whoAt(to);
            if (there && there.pid !== pid) next = next.filter(q => q.pid !== there.pid).concat(from ? [{ ...there, x: from.x, d: from.d }] : []);
            if (!from && !there && next.length >= R.onPitch) return;            // the pitch is full: drop someone on him instead
            next = [...next, { pid, x: to.x, d: to.d }];
        }
        set(next);
        setSel(null);
    };
    const tapSquare = (q: { x: number; d: number }) => {
        if (!mine || swallowClick()) return;
        const there = whoAt(q);
        if (sel) { if (there?.pid === sel) setSel(null); else place(sel, q); }
        else if (there) setSel(there.pid);
    };

    // drag: from the pitch or the bench, onto a square or back onto the bench
    const grid = useRef<HTMLDivElement>(null);
    const drag = useDrag();
    const dragOn = drag?.active ? drag : null;
    useEffect(() => {
        registerPitch((x, y) => {
            const r = grid.current?.getBoundingClientRect();
            if (!r || x < r.left || x >= r.right || y < r.top || y >= r.bottom) return null;
            return { x: Math.floor((x - r.left) / (r.width / R.cols)), y: Math.floor((y - r.top) / (r.height / depth)) };
        });
        return () => registerPitch(null);
    }, [R.cols, depth]);
    const grab = (e: React.PointerEvent, pid: string, onTap: () => void) => {
        if (!mine) return;
        startDrag(e, pid, { onDrop: (id, to) => place(id, to === 'bench' ? 'bench' : { x: (to as Sq).x, d: (to as Sq).y }), onActive: () => setSel(pid), onTap });
    };

    const wide = (x: number) => x < R.wide || x >= R.cols - R.wide;
    const cell = 'var(--fcell)';
    const benched = t.players.filter(p => !spotOf(p.pid));
    const saved = (f: FormatId, r: FormationRole) => !!t.formations[f]?.[r]?.length;
    const sprite = (pid: string) => roster.players[t.players.findIndex(p => p.pid === pid)]?.sprite;
    const ghost = dragOn && sprite(dragOn.id);

    return (
        <div className="formations">
            <div className="f-bar">
                <div className="seg" role="tablist" aria-label="Format">
                    {(['bb7', 'bb11'] as FormatId[]).map(f => (
                        <button key={f} role="tab" aria-selected={format === f} className={format === f ? 'on' : ''} onClick={() => setFormat(f)}>{FORMAT_NAME[f]}</button>
                    ))}
                </div>
                <div className="seg" role="tablist" aria-label="Kicking or receiving">
                    {(['kick', 'receive'] as FormationRole[]).map(r => (
                        <button key={r} role="tab" aria-selected={role === r} className={role === r ? 'on' : ''} onClick={() => setRole(r)}>
                            {r === 'kick' ? 'Kicking' : 'Receiving'}{saved(format, r) ? ' ✓' : ''}
                        </button>
                    ))}
                </div>
            </div>

            <div className="f-fit"><div className="f-body">
                <div className="f-pitch-wrap" style={{ ['--cols' as string]: R.cols }}>
                    <div className="f-edge">Line of scrimmage<span className="more"> · the opponents set up beyond it</span></div>
                    <div className={`f-pitch ${format}`} ref={grid} style={{ gridTemplateColumns: `repeat(${R.cols}, ${cell})`, gridTemplateRows: `repeat(${depth}, ${cell})` }}
                         role="grid" aria-label={`${FORMAT_NAME[format]} ${ROLE_NAME[role]} formation`}>
                        {Array.from({ length: depth }, (_, d) => Array.from({ length: R.cols }, (_, x) => {
                            const who = whoAt({ x, d });
                            const p = who && t.players.find(pl => pl.pid === who.pid);
                            const sp = who && sprite(who.pid);
                            const url = sp && spriteUrl(sp, t.colour);
                            const over = dragOn?.over && dragOn.over.x === x && dragOn.over.y === d;
                            return (
                                <div key={`${x},${d}`} role="gridcell"
                                     className={`f-sq ${d === 0 ? 'los' : ''} ${wide(x) ? 'wide' : ''} ${x === R.wide - 1 ? 'wide-l' : ''} ${x === R.cols - R.wide ? 'wide-r' : ''} ${(x + d) % 2 ? 'alt' : ''} ${over ? 'over' : ''} ${who && who.pid === sel ? 'sel' : ''} ${sel && !who ? 'can' : ''}`}
                                     onClick={() => tapSquare({ x, d })}>
                                    {p && (
                                        <span className="f-token" title={`${p.name}, ${p.position}`} style={{ opacity: dragOn?.id === p.pid ? 0.3 : 1 }}
                                              onPointerDown={e => grab(e, p.pid, () => {})}>
                                            {url ? <img className="px" src={url} alt={p.name} style={{ height: `calc(var(--fcell) * ${spriteHeight(sp, 1).toFixed(3)})` }} /> : <i>{p.name[0]}</i>}
                                            <small>{p.name}</small>
                                        </span>
                                    )}
                                </div>
                            );
                        }))}
                    </div>
                    <div className="f-edge end">Thy end zone</div>
                </div>

                <aside className="f-side">
                    <div className="card parchment f-status">
                        <div className="f-count"><b>{spots.length}</b> of {R.onPitch} placed{R.onPitch > t.players.length ? ` · ${t.players.length} on the roster` : ''}</div>
                        {errors.length > 0
                            ? <ul className="f-errors">{errors.map(e => <li key={e}>{e}</li>)}</ul>
                            : <div className="sub">{spots.length === 0
                                ? `Not set: the formation button uses the default ${ROLE_NAME[role]} formation.`
                                : spots.length < R.onPitch ? 'The formation button places these, and fills the rest from the default.' : 'Ready: the formation button sets up exactly this.'}</div>}
                        {role === 'kick' && kickers.length > 0 && <div className="sub">{kickers.some(p => spots.some(q => q.pid === p.pid && q.d > 0 && q.x >= R.wide && q.x < R.cols - R.wide))
                            ? `${kickers.map(p => p.name).join(' or ')} takes the kick-off, with Kick.`
                            : spots.length === 0 ? `Kick: the default formation puts ${kickers[0]!.name} where he can take the kick-off.`
                            : `Kick: to take the kick-off, ${kickers.map(p => p.name).join(' or ')} must stand behind the line of scrimmage and outside the wide zones.`}</div>}
                        {errors.length > 0 && <div className="sub">Until this is legal, a match falls back to the default formation.</div>}
                        {mine && (
                            <div className="f-actions">
                                <button className="btn sec small" onClick={() => set(defaultSpots(t, format, role))}>Start from the default</button>
                                <button className="btn sec small" disabled={!spots.length} onClick={() => set([])}>Clear</button>
                            </div>
                        )}
                    </div>
                    <div className={`bench f-bench card parchment ${dragOn?.overBench ? 'over' : ''}`} onClick={() => { if (sel && spotOf(sel) && !swallowClick()) place(sel, 'bench'); }}>
                        {benched.length === 0 && <div className="empty">Everyone is on the pitch.</div>}
                        {benched.map(p => {
                            const sp = sprite(p.pid), url = sp && spriteUrl(sp, t.colour);
                            return (
                                <button key={p.pid} type="button" className={`bench-chip ${sel === p.pid ? 'on' : ''}`} disabled={!mine}
                                        onPointerDown={e => grab(e, p.pid, () => setSel(sel === p.pid ? null : p.pid))}
                                        onClick={e => e.stopPropagation()}>
                                    <span className="bench-sprite" style={{ background: `rgb(${t.colour.join(',')})` }}>{url && <img className="px" src={url} alt="" />}</span>
                                    <span className="bench-name">{p.name}<small>{p.position} · MA {p.ma} ST {p.st}</small></span>
                                </button>
                            );
                        })}
                    </div>
                    {mine && <p className="fine left">Tap a player, then a square; or drag him. Drop him on a team-mate to swap, or back here to take him off.</p>}
                </aside>
            </div></div>
            {ghost && (() => { const url = spriteUrl(ghost, t.colour); return url ? <img className="px drag-ghost" src={url} alt="" style={{ left: dragOn!.x, top: (dragOn!.touch ? dragOn!.y - LIFT * 0.45 : dragOn!.y + 20) - 56, height: 56 }} /> : null; })()}
        </div>
    );
}
