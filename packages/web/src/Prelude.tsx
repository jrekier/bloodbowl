// Everything that isn't a normal turn: coin toss, set-up (and Solid Defence /
// Quick Snap), aiming the kick, touchback, High Kick, the apothecary, Diving
// Tackle, Animal Savagery and the kick-off "Charge!". Given the current top
// frame, returns what to draw, what a tap means, and what the panel says.

import {
    kickSpecialist,
    rulesOf, inSetupZone, kickTargetOk, losRow, playerAt, setupErrors, sqEq, sqKey, thralls, weatherFor, MEASURE_TEXT,
    type Action, type ActivationFrame, type BlockFrame, type Coach, type KickFrame, type MatchState, type Player,
    type Casualty, type RollFrame, type SetupFrame, type Sq, type TtmFrame,
} from '@bb/rules';
import type { ReactNode } from 'react';
import type { Badge, Overlay } from './Pitch';
import { startDrag, swallowClick, useDrag } from './drag';
import { spriteUrl } from './sprites';
import { css, rosterPlayer, type RGB, type Roster } from './kits';
import { arrowTo, facing, pct } from './text';

export interface PreludeArgs {
    s: MatchState;
    legal: Action[];
    coach: Coach | null;                 // who is being asked
    mine: (c: Coach) => boolean;         // may this browser answer for that coach?
    desktop: boolean;
    rosters: Record<Coach, Roster>;
    colours: Record<Coach, RGB>;
    setupSel: string | null;
    setSetupSel: (id: string | null) => void;
    kickTo: string | null;
    setKickTo: (k: string | null) => void;
    hover: string | null;
    act: (a: Action) => void;
    kickoffNews: string | null;
    /** The player card (stats, skills, what has changed), for whoever is picked during set-up. */
    card: (p: Player) => ReactNode;
}

export interface PreludeLayer {
    overlays: Overlay[];
    badges: Badge[];
    onTap: (q: Sq) => void;
    panel: ReactNode;
    drag?: { can: (id: string) => boolean; ok: (id: string, q: Sq) => boolean; start: (e: React.PointerEvent, id: string) => void };
}

const has = (legal: Action[], a: Action) => legal.some(x => JSON.stringify(x) === JSON.stringify(a));
const teamName = (s: MatchState, c: Coach) => s.teams[c].name;

/** The bench doubles as a drop zone: drag a player here to take him off the pitch. */
function Bench({ children, empty }: { children: ReactNode; empty: boolean }) {
    const d = useDrag();
    return (
        <div className={`bench ${d?.active && d.overBench ? 'over' : ''}`}>
            {children}
            {empty && <div className="bench-empty">Drag a player here to send him to the bench.</div>}
        </div>
    );
}

function Waiting({ s, coach, what }: { s: MatchState; coach: Coach; what: string }) {
    return <div className="card"><div className="h">{teamName(s, coach)}</div><div className="sub">Waiting for {teamName(s, coach)} to {what}. Patience, noble coach.</div></div>;
}

function Chip({ p, roster, colour, on, onClick, onDragStart }: { p: Player; roster: Roster; colour: RGB; on: boolean; onClick: () => void; onDragStart?: (e: React.PointerEvent) => void }) {
    const r = rosterPlayer(roster, p);
    const url = r ? spriteUrl(r.sprite, colour) : undefined;
    return (
        <button className={`bench-chip ${on ? 'on' : ''}`} onClick={() => { if (!swallowClick()) onClick(); }} onPointerDown={onDragStart}>
            <span className="bench-sprite" style={{ background: css(colour, 0.9) }}>{url && <img className="px" src={url} alt="" />}</span>
            <span className="bench-name">{p.name}<small>{p.position} · ST {p.st}</small></span>
        </button>
    );
}

const CAS: Record<Casualty, string> = { bh: 'Badly Hurt', sh: 'Seriously Hurt', si: 'Serious Injury', li: 'Lasting Injury', dead: 'Dead' };

export function prelude(a: PreludeArgs): PreludeLayer | null {
    const { s, legal } = a;
    const top = s.stack[s.stack.length - 1];
    if (!top || s.status === 'over') return null;
    const overlays: Overlay[] = [];
    const badges: Badge[] = [];
    const news = a.kickoffNews ? <div className="news">{a.kickoffNews}</div> : null;

    // ── coin toss ─────────────────────────────────────────────────────────
    if (top.kind === 'toss') {
        const c = top.winner;
        return {
            overlays, badges, onTap: () => {},
            panel: !a.mine(c) ? <Waiting s={s} coach={c} what="choose" /> : (
                <div className="card prompt">
                    <div className="h">{teamName(s, c)} win the toss!</div>
                    <div className="sub">Kick off first, or receive the ball?</div>
                    <div className="btns two">
                        <button className="btn sec" onClick={() => a.act({ t: 'tossChoice', kick: true })}>Kick</button>
                        <button className="btn pri" onClick={() => a.act({ t: 'tossChoice', kick: false })}>Receive</button>
                    </div>
                </div>
            ),
        };
    }

    // ── set-up, Solid Defence, Quick Snap ─────────────────────────────────
    if (top.kind === 'setup') {
        const f = top as SetupFrame;
        const c = f.coach;
        if (!a.mine(c)) return { overlays, badges, onTap: () => {}, panel: <>{news}<Waiting s={s} coach={c} what="set up" /></> };
        const moves = legal.filter((x): x is Extract<Action, { t: 'setupMove' }> => x.t === 'setupMove');
        const sel = a.setupSel ? s.players[a.setupSel] : undefined;
        const oneStep = f.mode === 'quickSnap' || f.mode === 'alertDefence';
        const swarm = f.mode === 'swarming';
        if (!oneStep)
            for (let x = 0; x < rulesOf(s).cols; x++) for (let y = 0; y < rulesOf(s).rows; y++)
                if (inSetupZone(s, c, { x, y })) overlays.push({ at: { x, y }, kind: y === losRow(s, c) ? 'band1' : 'band3' });
        if (sel?.at) overlays.push({ at: sel.at, kind: 'sel' });
        const targets = sel ? moves.filter(m => m.player === sel.id && m.to).map(m => m.to!) : [];
        for (const q of targets) overlays.push({ at: q, kind: oneStep ? 'push' : 'reach' });
        if (oneStep)
            for (const id of new Set(moves.map(m => m.player))) { const p = s.players[id]!; if (p.at) badges.push({ at: p.at, text: f.moved.includes(id) ? 'Moved' : f.mode === 'alertDefence' ? 'Alert' : 'Snap', tone: 'gold' }); }

        const bench = Object.values(s.players).filter(p => p.team === c && !p.at && (p.state === 'reserve'));
        const errors = setupErrors(s, c);
        const left = f.limit !== undefined ? Math.max(0, f.limit - f.moved.length) : null;
        const onTap = (q: Sq) => {
            const occ = playerAt(s, q);
            if (sel) {
                const m = moves.find(x => x.player === sel.id && x.to && sqEq(x.to, q));
                if (m) {
                    a.act(m);
                    // Placing from the bench: pick the next bench player straight away.
                    const next = !sel.at ? bench.find(b => b.id !== sel.id) : undefined;
                    a.setSetupSel(next && f.mode === 'setup' ? next.id : null);
                    return;
                }
            }
            if (occ && occ.team === c && moves.some(x => x.player === occ.id)) { a.setSetupSel(a.setupSel === occ.id ? null : occ.id); return; }
            a.setSetupSel(null);
        };
        const dropTo = (id: string, to: Sq | 'bench') => {
            const m = to === 'bench' ? moves.find(x => x.player === id && x.to === null) : moves.find(x => x.player === id && x.to && sqEq(x.to, to));
            if (m) a.act(m);
            a.setSetupSel(null);
        };
        const drag = {
            can: (id: string) => moves.some(x => x.player === id && x.to),
            ok: (id: string, q: Sq) => moves.some(x => x.player === id && x.to && sqEq(x.to, q)),
            start: (e: React.PointerEvent, id: string) => {
                const at = s.players[id]?.at;
                startDrag(e, id, { onDrop: dropTo, onActive: () => a.setSetupSel(id), onTap: at ? () => onTap(at) : undefined });
            },
        };
        const title = swarm ? 'Swarming' : f.mode === 'setup' ? 'Set up' : f.mode === 'solidDefence' ? 'Solid Defence' : f.mode === 'alertDefence' ? 'Alert Defence' : 'Quick Snap!';
        const hint = swarm
            ? `Swarming: put up to ${left} more Lineman${left === 1 ? '' : 's'} from the reserves on the pitch, over the usual limit. Same set-up rules; the others stay where they are.`
            : oneStep
            ? `Move up to ${left} more player${left === 1 ? '' : 's'} one square each: drag a player, or tap him then a gold square.`
            : f.mode === 'solidDefence'
                ? `Set up to ${left} more player${left === 1 ? '' : 's'} again — same rules as set-up.`
                : `Drag players from the bench onto your half (or tap one, then a square). Drop one on a team-mate to swap them. Three must stand on the line (brighter row), between the wide zones; at most ${rulesOf(s).wideMax} in each wide zone.`;
        return {
            overlays, badges, onTap, drag,
            panel: (
                <>
                    {news}
                    <div className="card prompt">
                        <div className="row spread"><div className="h">{teamName(s, c)} · {title}</div>
                            {f.mode === 'setup' && <button className="btn sec small" onClick={() => { a.act({ t: 'setupAuto' }); a.setSetupSel(null); }}>{s.teams[f.coach].formations?.[s.kicker === f.coach ? 'kick' : 'receive'] ? 'Thy ' : ''}{s.kicker === f.coach ? (s.teams[f.coach].formations?.kick ? 'kicking formation' : 'Kicking formation') : (s.teams[f.coach].formations?.receive ? 'receiving formation' : 'Receiving formation')}</button>}</div>
                        <div className="sub">{hint}</div>
                        {sel && <div className="setup-card">{a.card(sel)}</div>}
                        {!oneStep && (
                            <Bench empty={bench.length === 0}>{bench.map(p => (
                                <Chip key={p.id} p={p} roster={a.rosters[c]} colour={a.colours[c]} on={a.setupSel === p.id}
                                      onClick={() => a.setSetupSel(a.setupSel === p.id ? null : p.id)}
                                      onDragStart={drag.can(p.id) ? e => drag.start(e, p.id) : undefined} />
                            ))}</Bench>
                        )}
                        {sel?.at && !oneStep && has(legal, { t: 'setupMove', player: sel.id, to: null }) && (
                            <button className="btn sec small" onClick={() => { a.act({ t: 'setupMove', player: sel.id, to: null }); a.setSetupSel(null); }}>Back to the bench: {sel.name}</button>
                        )}
                        {!oneStep && !swarm && errors.length > 0 && <div className="warn">{errors.join(' ')}</div>}
                        <button className="btn pri" disabled={!has(legal, { t: 'setupDone' })} onClick={() => { a.act({ t: 'setupDone' }); a.setSetupSel(null); }}>Done</button>
                    </div>
                </>
            ),
        };
    }

    // ── the kick, touchback, High Kick ────────────────────────────────────
    if (top.kind === 'kick') {
        const f = top as KickFrame;
        if (f.phase === 'aim') {
            if (!a.mine(f.kicker)) return { overlays, badges, onTap: () => {}, panel: <Waiting s={s} coach={f.kicker} what="kick off" /> };
            for (let x = 0; x < rulesOf(s).cols; x++) for (let y = 0; y < rulesOf(s).rows; y++) if (kickTargetOk(s, f.kicker, { x, y })) overlays.push({ at: { x, y }, kind: 'band3' });
            const key = a.kickTo ?? (a.desktop ? a.hover : null);
            const aim = key ? key.split(',').map(Number) as [number, number] : null;
            const ok = aim && kickTargetOk(s, f.kicker, { x: aim[0], y: aim[1] });
            if (ok && aim) {
                overlays.push({ at: { x: aim[0], y: aim[1] }, kind: 'dest' });
                for (let dx = -3; dx <= 3; dx++) for (let dy = -3; dy <= 3; dy++) {
                    const q = { x: aim[0] + dx, y: aim[1] + dy };
                    if ((dx || dy) && q.x >= 0 && q.x < rulesOf(s).cols && q.y >= 0 && q.y < rulesOf(s).rows) overlays.push({ at: q, kind: 'band2' });
                }
            }
            const kick = () => { if (ok && aim) { a.act({ t: 'kick', to: { x: aim[0], y: aim[1] } }); a.setKickTo(null); } };
            return {
                overlays, badges,
                onTap: q => {
                    if (!kickTargetOk(s, f.kicker, q)) return;
                    if (a.desktop || a.kickTo === sqKey(q)) { a.act({ t: 'kick', to: q }); a.setKickTo(null); } else a.setKickTo(sqKey(q));
                },
                panel: (
                    <div className="card prompt">
                        <div className="h">{teamName(s, f.kicker)} · Kick off</div>
                        <div className="sub">Aim anywhere outside your half. {kickSpecialist(s, f.kicker) ? `${kickSpecialist(s, f.kicker)!.name} takes it, with Kick: the ball scatters 1–3 squares,` : `The ball scatters 1–6 squares${rulesOf(s).kickDistance === 'd6' ? '' : ' (usually 1–3)'},`} then the kick-off table is rolled.</div>
                        <button className="btn pri" disabled={!ok} onClick={kick}>Kick{a.desktop && <kbd>Enter</kbd>}</button>
                    </div>
                ),
            };
        }
        const receiver: Coach = f.kicker === 'home' ? 'away' : 'home';
        if (f.phase === 'touchback' || f.phase === 'highKick') {
            if (!a.mine(receiver)) return { overlays, badges, onTap: () => {}, panel: <>{news}<Waiting s={s} coach={receiver} what={f.phase === 'touchback' ? 'pick who gets the ball' : 'decide on the High Kick'} /></> };
            const t = f.phase === 'touchback' ? 'touchback' : 'highKick';
            const candidates = legal.filter((x): x is Extract<Action, { t: 'touchback' | 'highKick' }> => x.t === t && !!(x as { player: string | null }).player);
            for (const c of candidates) { const p = s.players[c.player!]!; overlays.push({ at: p.at!, kind: 'push' }); badges.push({ at: p.at!, text: t === 'touchback' ? 'Give ball' : 'Go', tone: 'gold' }); }
            if (f.phase === 'highKick' && f.spot) overlays.push({ at: f.spot, kind: 'dest' });
            return {
                overlays, badges,
                onTap: q => { const occ = playerAt(s, q); const c = occ && candidates.find(x => x.player === occ.id); if (c) a.act(c); },
                panel: (
                    <>
                        {news}
                        <div className="card prompt">
                            <div className="h">{f.phase === 'touchback' ? 'TOUCHBACK' : 'HIGH KICK'}</div>
                            <div className="sub">{f.phase === 'touchback'
                                ? `The kick went out or stayed in ${teamName(s, f.kicker)}'s half. ${teamName(s, receiver)}: tap a player to give him the ball.`
                                : `${teamName(s, receiver)}: tap a player to run under the ball (dashed square), or leave it.`}</div>
                            {f.phase === 'highKick' && <button className="btn sec" onClick={() => a.act({ t: 'highKick', player: null })}>Leave it</button>}
                        </div>
                    </>
                ),
            };
        }
        return null;
    }

    // ── apothecary ───────────────────────────────────────────────────────
    if (top.kind === 'apothecary') {
        const p = s.players[top.playerId]!;
        if (!a.mine(p.team)) return { overlays, badges, onTap: () => {}, panel: <Waiting s={s} coach={p.team} what="decide on the apothecary" /> };
        return {
            overlays, badges, onTap: () => {},
            panel: (
                <div className="card prompt">
                    <div className="h">Summon the apothecary?</div>
                    <div className="sub">{p.name} is {top.result === 'ko' ? "knocked out" : `a casualty${p.casualty ? ` (${CAS[p.casualty]})` : ''}`}. The apothecary can patch him up once per game: {rulesOf(s).apothecary === 'reserves' ? 'he goes to the reserves instead.' : top.result === 'ko' ? 'he stays on the pitch, stunned.' : 'a second casualty roll, the better one kept; if only Badly Hurt, back to the reserves.'}</div>
                    <div className="btns two">
                        <button className="btn sec" onClick={() => a.act({ t: 'apothecary', use: false })}>Save it</button>
                        <button className="btn pri" onClick={() => a.act({ t: 'apothecary', use: true })}>Use apothecary</button>
                    </div>
                </div>
            ),
        };
    }

    // ── the referee: Argue the Call, then a Bribe ─────────────────────────
    if (top.kind === 'sentOff') {
        const p = s.players[top.playerId]!;
        if (p.at) { overlays.push({ at: p.at, kind: 'target' }); badges.push({ at: p.at, text: 'Ref!', tone: 'red' }); }
        if (!a.mine(p.team)) return { overlays, badges, onTap: () => {}, panel: <Waiting s={s} coach={p.team} what="deal with the referee" /> };
        const A = rulesOf(s).argue;
        const bribes = s.bribes?.[p.team] ?? 0;
        return {
            overlays, badges, onTap: () => {},
            panel: top.secretWeapon ? (
                <div className="card prompt">
                    <div className="h">The drive is over: the referee wants {p.name} off</div>
                    <div className="sub">A Secret Weapon is sent off at the end of every drive he plays. A bribe works on a 2+: he stays for the next drive. On a 1 the ref keeps it. Thou hast {bribes}.</div>
                    <div className="btns two">
                        <button className="btn sec" onClick={() => a.act({ t: 'bribe', use: false })}>Let him go</button>
                        <button className="btn pri" onClick={() => a.act({ t: 'bribe', use: true })}>Bribe him</button>
                    </div>
                </div>
            ) : top.phase === 'argue' ? (
                <div className="card prompt">
                    <div className="h">The referee saw the foul</div>
                    <div className="sub">{p.name} is being sent off. Argue the call? On a {A && A.from === 6 ? '6' : `${A?.from ?? 5}+`} he stays (the turn still ends){A?.banOnOne ? '; on a 1 thy team may not argue again this game' : ''}.{bribes ? ` Thou hast ${bribes} bribe${bribes === 1 ? '' : 's'} to try after.` : ''}</div>
                    <div className="btns two">
                        <button className="btn sec" onClick={() => a.act({ t: 'argue', use: false })}>Accept it</button>
                        <button className="btn pri" onClick={() => a.act({ t: 'argue', use: true })}>Argue the call</button>
                    </div>
                </div>
            ) : (
                <div className="card prompt">
                    <div className="h">Bribe the referee?</div>
                    <div className="sub">{p.name} is still off. A bribe works on a 2+: he stays and the turn goes on. On a 1 the ref keeps it. Thou hast {bribes}.</div>
                    <div className="btns two">
                        <button className="btn sec" onClick={() => a.act({ t: 'bribe', use: false })}>Keep the gold</button>
                        <button className="btn pri" onClick={() => a.act({ t: 'bribe', use: true })}>Bribe him</button>
                    </div>
                </div>
            ),
        };
    }

    // ── Diving Tackle ────────────────────────────────────────────────────
    if (top.kind === 'roll' && (top.phase as string) === 'diving') {
        const rf = top as RollFrame;
        const dodger = s.players[rf.playerId]!;
        const c: Coach = dodger.team === 'home' ? 'away' : 'home';
        if (!a.mine(c)) return { overlays, badges, onTap: () => {}, panel: <Waiting s={s} coach={c} what="decide on Diving Tackle" /> };
        for (const id of rf.divers ?? []) { const p = s.players[id]!; overlays.push({ at: p.at!, kind: 'push' }); badges.push({ at: p.at!, text: 'Dive', tone: 'gold' }); }
        const die = rf.rolls[rf.rolls.length - 1];
        return {
            overlays, badges,
            onTap: q => { const occ = playerAt(s, q); if (occ && rf.divers?.includes(occ.id)) a.act({ t: 'divingTackle', player: occ.id }); },
            panel: (
                <div className="card prompt">
                    <div className="h">Diving Tackle?</div>
                    <div className="sub">{dodger.name} dodged with a {die}. Diving makes it −2 — he'd fail — but your player ends up on the ground.</div>
                    <div className="btns">
                        {(rf.divers ?? []).map(id => <button key={id} className="btn pri" onClick={() => a.act({ t: 'divingTackle', player: id })}>Dive: {s.players[id]!.name}</button>)}
                        <button className="btn sec" onClick={() => a.act({ t: 'divingTackle', player: null })}>Let him go</button>
                    </div>
                </div>
            ),
        };
    }

    // ── before the toss: a Prayer or Desperate Measure to place ──────────
    if (top.kind === 'pregame') {
        const q = top.queue[0]!;
        if (!a.mine(q.coach)) return { overlays, badges, onTap: () => {}, panel: <Waiting s={s} coach={q.coach} what="answer Nuffle" /> };
        const who = q.player ? s.players[q.player] : undefined;
        const head = q.what === 'Hangover' ? 'Desperate Measure: Hangover' : `Prayer to Nuffle: ${q.what}`;
        const sub = q.what === 'Iron Man' ? 'Pick one of thy players: +1 AV for the game.'
            : q.what === 'Knuckle Dusters' ? 'Pick one of thy players: he gains Mighty Blow for the game.'
            : q.what === 'Hangover' ? 'Pick one of their players: he is in no state to play the first drive.'
            : `Nuffle picked ${who?.name ?? 'a player'} (${who?.position ?? ''}): choose the skill he learns for the game (one of his Primary skills, by the book).`;
        return {
            overlays, badges, onTap: () => {},
            panel: (
                <div className="card prompt">
                    <div className="h">{head}</div>
                    <div className="sub">{sub}</div>
                    <div className="btns wrap">
                        {legal.map((x, i) => x.t === 'choosePlayer'
                            ? <button key={i} className="btn sec small" onClick={() => a.act(x)}>{s.players[x.player]!.name} <small>{s.players[x.player]!.position}{q.what === 'Iron Man' ? ` · AV ${s.players[x.player]!.av}+` : ''}</small></button>
                            : x.t === 'chooseSkill' ? <button key={i} className="btn sec small" onClick={() => a.act(x)}>{x.skill}</button> : null)}
                    </div>
                </div>
            ),
        };
    }

    // ── after the set-ups: Josef Bugman, You Dope! ───────────────────────
    if (top.kind === 'preKick') {
        const c = top.order[0]!;
        if (!a.mine(c)) return { overlays, badges, onTap: () => {}, panel: <>{news}<Waiting s={s} coach={c} what="make ready" /></> };
        const dope = legal.filter((x): x is Extract<Action, { t: 'youDope' }> => x.t === 'youDope');
        const sel = a.setupSel && dope.some(x => x.player === a.setupSel) ? s.players[a.setupSel] : undefined;
        for (const x of dope) if (x.stat === 'st') { const p = s.players[x.player]!; overlays.push({ at: p.at!, kind: sel?.id === p.id ? 'target' : 'reach' }); }
        return {
            overlays, badges,
            onTap: q => { const occ = playerAt(s, q); if (occ && dope.some(x => x.player === occ.id)) a.setSetupSel(occ.id); },
            panel: (
                <div className="card prompt">
                    <div className="h">Before the kick</div>
                    {has(legal, { t: 'bugman' }) && <div className="sub"><b>Josef Bugman</b>, once a game: set D3 of thy players up again.</div>}
                    {dope.length > 0 && <div className="sub"><b>You Dope!</b> {sel ? <>{sel.name}: +1 ST or +1 AG for the game. At the end of each drive he plays, a 1–2 and he passes out.</> : 'Tap one of thy players on the pitch: +1 ST or AG for the game (a 1–2 at the end of each drive he plays and he passes out).'}</div>}
                    <div className="btns wrap">
                        {has(legal, { t: 'bugman' }) && <button className="btn sec" onClick={() => a.act({ t: 'bugman' })}>Bugman: set up again</button>}
                        {sel && <button className="btn sec" onClick={() => { a.setSetupSel(null); a.act({ t: 'youDope', player: sel.id, stat: 'st' }); }}>{sel.name}: +1 ST</button>}
                        {sel && dope.some(x => x.player === sel.id && x.stat === 'ag') && <button className="btn sec" onClick={() => { a.setSetupSel(null); a.act({ t: 'youDope', player: sel.id, stat: 'ag' }); }}>{sel.name}: +1 AG</button>}
                        <button className="btn pri" onClick={() => { a.setSetupSel(null); a.act({ t: 'preKickDone' }); }}>Ready</button>
                    </div>
                </div>
            ),
        };
    }

    // ── a Desperate Measure on offer ─────────────────────────────────────
    if (top.kind === 'offer') {
        const c = top.coach;
        const p = top.playerId ? s.players[top.playerId] : undefined;
        if (p?.at) { overlays.push({ at: p.at, kind: 'target' }); badges.push({ at: p.at, text: 'Banana?', tone: 'gold' }); }
        if (!a.mine(c)) return { overlays, badges, onTap: () => {}, panel: <Waiting s={s} coach={c} what="think it over" /> };
        const espionage = top.what === 'Sports Espionage';
        return {
            overlays, badges, onTap: () => {},
            panel: (
                <div className="card prompt">
                    <div className="h">{top.what}?</div>
                    <div className="sub">{espionage ? 'The turn is over. Play Sports Espionage now: two more team re-rolls for the half. Once a game.' : `${p?.name} has just stepped up to one of thy players. Throw the banana skin: he is Placed Prone and his action ends (a turnover only if he has the ball). Once a game.`}</div>
                    <div className="btns two">
                        <button className="btn sec" onClick={() => a.act({ t: 'measure', use: false })}>Not now</button>
                        <button className="btn pri" onClick={() => a.act({ t: 'measure', use: true })}>{espionage ? 'Spy' : 'Throw it'}</button>
                    </div>
                </div>
            ),
        };
    }

    // ── the Weather Mage's modifier ──────────────────────────────────────
    if (top.kind === 'mage') {
        const c = top.coach, t = top.dice[0] + top.dice[1];
        if (!a.mine(c)) return { overlays, badges, onTap: () => {}, panel: <Waiting s={s} coach={c} what="consult the Weather Mage" /> };
        return {
            overlays, badges, onTap: () => {},
            panel: (
                <div className="card prompt">
                    <div className="h">Weather Mage: {top.dice[0]}+{top.dice[1]} = {t}</div>
                    <div className="sub">Bend it by up to 2 either way. Now: {s.weather}. It lasts until the next Changing Weather.</div>
                    <div className="btns wrap">
                        {[-2, -1, 0, 1, 2].map(mod => <button key={mod} className={`btn ${mod === 0 ? 'sec' : 'sec'} small`} onClick={() => a.act({ t: 'weatherMod', mod })}>{mod > 0 ? `+${mod}` : mod}: {weatherFor(t + mod)}</button>)}
                    </div>
                </div>
            ),
        };
    }

    // ── Animal Savagery ──────────────────────────────────────────────────
    if (top.kind === 'activation' && (top as ActivationFrame).phase === 'savage') {
        const f = top as ActivationFrame;
        const p = s.players[f.playerId]!;
        if (!a.mine(p.team)) return { overlays, badges, onTap: () => {}, panel: <Waiting s={s} coach={p.team} what="pick a victim" /> };
        for (const id of f.savageTargets ?? []) { const m = s.players[id]!; overlays.push({ at: m.at!, kind: 'target' }); badges.push({ at: m.at!, text: f.raging ? 'Squig food' : 'Lash out', tone: 'red' }); }
        return {
            overlays, badges,
            onTap: q => { const occ = playerAt(s, q); if (occ && f.savageTargets?.includes(occ.id)) a.act({ t: 'lashOut', target: occ.id }); },
            panel: (
                <div className="card prompt">
                    <div className="h">{f.raging ? 'Squig Rage!' : 'Animal Savagery!'}</div>
                    <div className="sub">{f.raging ? `${p.name} has no opponent to go for. Let him knock down a team-mate next to him (a turnover only if that one has the ball) and carry on — or he stands Distracted and his action is over.` : `${p.name} loses it and lashes out at a team-mate next to him, then carries on. Pick the victim.`}</div>
                    <div className="btns">{(f.savageTargets ?? []).map(id => <button key={id} className="btn sec" onClick={() => a.act({ t: 'lashOut', target: id })}>{s.players[id]!.name}</button>)}{f.raging && <button className="btn pri" onClick={() => a.act({ t: 'lashOut', target: null })}>Nobody</button>}</div>
                </div>
            ),
        };
    }
    // ── Bloodlust: the bite as his activation ends ───────────────────────
    if (top.kind === 'activation' && (top as ActivationFrame).phase === 'bite') {
        const p = s.players[(top as ActivationFrame).playerId]!;
        if (!a.mine(p.team)) return { overlays, badges, onTap: () => {}, panel: <Waiting s={s} coach={p.team} what="choose a neck" /> };
        const prey = thralls(s, p);
        for (const m of prey) { overlays.push({ at: m.at!, kind: 'target' }); badges.push({ at: m.at!, text: 'Bite', tone: 'red' }); }
        return {
            overlays, badges,
            onTap: q => { const occ = playerAt(s, q); if (occ && prey.some(m => m.id === occ.id)) a.act({ t: 'bite', target: occ.id }); },
            panel: (
                <div className="card prompt">
                    <div className="h">Bloodlust!</div>
                    <div className="sub">{p.name} must feed before he's done. Pick a Thrall next to him: an Injury Roll (a casualty is only Badly Hurt), a turnover only if the Thrall has the ball. Bite nobody and it's a turnover: {p.name} is Distracted{s.ball.carrier === p.id ? ' and drops the ball' : ''}.</div>
                    <div className="btns">
                        {prey.map(m => <button key={m.id} className="btn pri" onClick={() => a.act({ t: 'bite', target: m.id })}>{m.name}{m.state !== 'standing' ? ' (down)' : ''}{s.ball.carrier === m.id ? ' (has the ball)' : ''}</button>)}
                        <button className="btn sec" onClick={() => a.act({ t: 'bite', target: null })}>Nobody</button>
                    </div>
                </div>
            ),
        };
    }

    // ── Trickster: where he reappears ────────────────────────────────────
    if (top.kind === 'block' && (top as BlockFrame).phase === 'trick') {
        const f = top as BlockFrame, d = s.players[f.defId]!, att = s.players[f.attId]!;
        if (!a.mine(d.team)) return { overlays, badges, onTap: () => {}, panel: <Waiting s={s} coach={d.team} what="think of a trick" /> };
        const to = a.legal.flatMap(x => (x.t === 'trickster' && x.to ? [x.to] : []));
        for (const q of to) overlays.push({ at: q, kind: 'push' });
        overlays.push({ at: d.at!, kind: 'sel' });
        return {
            overlays, badges,
            onTap: q => { if (to.some(t => t.x === q.x && t.y === q.y)) a.act({ t: 'trickster', to: q }); },
            panel: (
                <div className="card prompt">
                    <div className="h">Trickster</div>
                    <div className="sub">{att.name} is about to go for {d.name}. Before anything is rolled, {d.name} may vanish and reappear on a gold square next to {att.name}; then it goes on from there. On the ball, he tries to pick it up first.</div>
                    <div className="btns"><button className="btn sec" onClick={() => a.act({ t: 'trickster', to: null })}>Stay put</button></div>
                </div>
            ),
        };
    }

    // ── Swoop: which way he glides ───────────────────────────────────────
    if (top.kind === 'ttm' && (top as TtmFrame).phase === 'swoop') {
        const f = top as TtmFrame, m = s.players[f.missileId]!;
        if (!a.mine(m.team)) return { overlays, badges, onTap: () => {}, panel: <Waiting s={s} coach={m.team} what="watch him fly" /> };
        overlays.push({ at: f.to, kind: 'dest' });
        return {
            overlays, badges, onTap: () => {},
            panel: (
                <div className="card prompt">
                    <div className="h">{m.name} spreads his wings</div>
                    <div className="sub">Swoop: instead of scattering, pick the way he faces. A D6 for the way he goes (3–4 straight on, 1–2 and 5–6 the diagonals), a D6 for how many squares; and he may re-roll his landing.</div>
                    <div className="btns">
                        {a.legal.flatMap(x => (x.t === 'swoop' && x.dir ? [x.dir] : [])).map(dir => <button key={`${dir.x},${dir.y}`} className={`btn ${facing(dir, m.team) === 'downfield' ? 'pri' : 'sec'}`} onClick={() => a.act({ t: 'swoop', dir })}>{arrowTo(dir, a.desktop)} {facing(dir, m.team)}</button>)}
                        <button className="btn sec" onClick={() => a.act({ t: 'swoop', dir: null })}>Just scatter</button>
                    </div>
                </div>
            ),
        };
    }
    void pct; void MEASURE_TEXT;
    return null;
}
