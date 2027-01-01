// The companion for a game on the table: it sits beside the pitch on both coaches' phones and keeps the record,
// the counters and the tables, without telling anyone what to do next. Anyone logs anything, in any order (unless
// the league is strict); every entry can be undone from the toast or struck from the chronicle.
//
// - the turn marker: one big button, as sliding the marker on the dugout; a drive starts with it too
// - the tokens beside the pitch: re-rolls (back at half time; a drive's extra one is spent first), Bribes, apothecary
// - both rosters as tiles: tap a player, then what he did (or what happened to him)
// - cards to glance at: the pre-game, the kick-off (a 2–12 keypad, then what the result asks), the weather, half time

import { rulesOf, type Casualty, type KickoffEvent } from '@bb/rules';
import { gp, kickoffFor, mayLog, penaltyWinner, SIDES, standing, struckBy, teamRoster, teamValue, weatherFor, type CasHow, type GameView, type Side, type TableEvent, type TeamCounters } from '@bb/shared';
import { Fragment, useState, type ReactNode } from 'react';
import { Icon } from './GameFeed';
import { css, light } from './kits';
import { Sprite } from './Shell';
import { WEATHER_EFFECT } from './text';

const other = (s: Side): Side => (s === 'home' ? 'away' : 'home');

/** What the page sends: an event (the server fills in what it decides, such as the dice when it rolls them). */
export type Ev = { k: TableEvent['k'] } & Record<string, unknown>;
/** Log an event; with `roll`, the server rolls its dice. */
export type Add = (b: Ev | TableEvent, roll?: boolean) => void;

/**
 * Whose this event is now (each roll belongs to one coach): `mine` when this viewer may log it, else the coach to wait
 * for; `ok` false when it isn't due at all. The server checks the same rules (`mayLog`).
 */
export function owner(g: GameView, b: Ev): { ok: boolean; mine: boolean; coach: string } {
    const probe = { ...b, ...(b.k === 'weather' || b.k === 'kickoff' ? { dice: [1, 1] } : {}) } as TableEvent;
    const r = mayLog(probe, g.state, g.mode === 'table' ? g.log : g.log.filter(e => e.id > 0), g.matchOver, g.strict);
    if ('error' in r) return { ok: false, mine: false, coach: '' };
    return { ok: true, mine: r.by === 'either' || r.by === g.me.side || g.me.commissioner, coach: r.by === 'either' ? '' : g.coaches[r.by] };
}
export function Wait({ coach, what }: { coach: string; what: string }) {
    return <div className="waiting">Waiting for <b>{coach}</b> to {what}…</div>;
}

/** What each kick-off result asks of the coaches (a reminder: the rulebook has the detail). */
export function kickoffText(ev: KickoffEvent, ruleset: GameView['ruleset']): string {
    const K = rulesOf({ ruleset }).kickoff;
    if (ruleset === 'bb7') return SEVENS_KICKOFF[ev] ?? '';
    switch (ev) {
        case 'Get the Ref': return 'Each team gets a free Bribe for this game.';
        case 'Time-Out': return `If the kicking team’s turn marker is on turn ${K.timeOutFrom} or later, both markers go back one; otherwise both go forward one.`;
        case 'Solid Defence': case 'Alert Defence': return `The kicking team may set up D3+${K.fourPlus} of its open players again.`;
        case 'High Kick': return 'One open player of the receiving team may move to the square the ball will land on.';
        case 'Cheering Fans': return 'Each coach rolls a D6 and adds their cheerleaders: the higher rolls on the Prayers to Nuffle table.';
        case 'Brilliant Coaching': return 'Each coach rolls a D6 and adds their assistant coaches: the higher gets a free re-roll for this drive.';
        case 'Changing Weather': return 'Roll again for the weather (below). Perfect Conditions: the ball scatters before it lands.';
        case 'Quick Snap': return `The receiving team may move D3+${K.snapPlus} open players one square each.`;
        case 'Charge!': return `The kicking team may activate D3+${K.chargePlus} open players to move (one may Blitz).`;
        case 'Dodgy Snack': return 'Each coach rolls a D6: the lower picks a random player who is off his food (see the rulebook).';
        case 'Pitch Invasion': return 'Each coach rolls a D6 and adds their fan factor: the lower has players Stunned by the crowd.';
    }
}

/** The Sevens kick-off table (Spike! Journal 22), in short. */
const SEVENS_KICKOFF: Partial<Record<KickoffEvent, string>> = {
    'Get the Ref': 'Each team gets a free Bribe; use it this game or lose it.',
    'Time-Out': 'Kicking team’s marker on turn 5 or 6: both markers go back one. Otherwise both go forward one.',
    'Alert Defence': 'The kicking team may move up to D3+1 open players one square each (No Man’s Land allowed).',
    'High Kick': 'If the ball will land in the receiving half (not No Man’s Land), one open receiving player may be placed under it.',
    'Cheering Fans': 'Each coach rolls D6 + cheerleaders: the first Block of the higher roller’s next turn gets an extra assist (both on a tie).',
    'Brilliant Coaching': 'Each coach rolls D6 + assistant coaches: the higher (both on a tie) gets a free re-roll for this drive.',
    'Changing Weather': 'Roll again for the weather (below). Perfect Conditions: the ball scatters three times before it lands.',
    'Quick Snap': 'The receiving team may move up to D3+1 open players one square each (No Man’s Land allowed).',
    'Charge!': 'The kicking team activates up to D3+1 open players for a free Move (one may Blitz, one Throw Team-mate, one Kick Team-mate). A fall ends the Charge.',
    'Dodgy Snack': 'Each coach rolls a D6: the lower (both on a tie) picks a random player on the pitch and rolls: 2+ −1 MA and AV this drive; 1 he spends the drive in the Reserves.',
    'Pitch Invasion': 'Each coach rolls D6 + fan factor: the lower (both on a tie) has one random player on the pitch Placed Prone and Stunned.',
};


// ── the turn marker ─────────────────────────────────────────────────────

function TurnMarker({ g, add }: { g: GameView; add: Add }) {
    const s = g.state!;
    const tph = rulesOf({ ruleset: g.ruleset }).turnsPerHalf;
    const struck = struckBy(g.log);
    const lastTurn = [...g.log].reverse().find(e => e.body.k === 'endTurn' && !struck.has(e.id));
    const mayTurn = owner(g, { k: 'endTurn' });
    if (s.step === 'penalties') return <Shootout g={g} add={add} />;
    if (s.step === 'play' && s.acting) {
        const t = g.teams[s.acting], n = s.extra ? s.turns[s.acting] : (s.half - 1) * tph + s.turns[s.acting];
        return (
            <section className="turn-marker" style={{ '--tc': css(t.colour) } as React.CSSProperties}>
                <div className="tm-now">
                    <span className="tm-half">{s.extra ? 'Extra time' : `Half ${s.half}`}</span>
                    <span className={`tm-team ${light(t.colour) ? 'light' : ''}`}>{t.name}</span>
                    <span className="tm-turn">Turn <b>{n}</b> <small>of {s.extra ? tph : s.half * tph}</small></span>
                </div>
                <TurnTrack g={g} add={add} />
                {mayTurn.mine
                    ? <button className="btn pri wide tm-next" onClick={() => add({ k: 'endTurn' })}>Next turn ▸</button>
                    : <Wait coach={mayTurn.coach} what="move the turn marker" />}
                <div className="tm-foot">
                    {lastTurn && mayTurn.mine ? <button className="link" onClick={() => add({ k: 'void', ref: lastTurn.id })}>◂ Back one turn</button> : <span />}
                    <button className="link" onClick={() => add({ k: 'fullTime' })}>Full time</button>
                </div>
            </section>
        );
    }
    // between drives: whoever receives plays first
    const kicker = s.kicking;
    return (
        <section className="turn-marker idle">
            <div className="tm-now">
                <span className="tm-half">{s.extra ? 'Extra time' : s.step === 'halfTime' ? 'Half time' : s.half === 2 ? 'Half 2' : s.turns.home + s.turns.away ? 'Half 1' : 'Before kick-off'}</span>
                <span className="tm-team">{kicker ? `${g.teams[other(kicker)].name} receive` : 'Who receives?'}</span>
            </div>
            <TurnTrack g={g} add={add} />
            {kicker
                ? <button className="btn pri wide tm-next" onClick={() => add({ k: 'endTurn' })}>{g.teams[other(kicker)].name} play ▸</button>
                : <div className="btns two">{SIDES.map(x => <button key={x} className="btn sec" onClick={() => { add({ k: 'toss', kicking: other(x) }); }}>{g.teams[x].name}</button>)}</div>}
            <div className="tm-foot"><span className="sub">{s.step === 'extraTime' && !kicker ? 'The roll-off winner picks: tap who receives.' : 'The receiving team plays first.'}</span><button className="link" onClick={() => add({ k: 'fullTime' })}>Full time</button></div>
        </section>
    );
}

/**
 * The turn track, as on the dugout: one ruler for the whole game (each half's turns, a notch at half time, extra time
 * after another when a play-off needs it), the home team's marker above it, the away team's below, each on the turn
 * it is on. Tap a turn above the ruler to put the home marker there, below it for the away marker; the other team
 * follows the order of play (whoever received the half plays first). It is logged like anything else, so it can be
 * undone or corrected.
 */
function TurnTrack({ g, add }: { g: GameView; add: Add }) {
    const s = g.state!;
    const tph = s.turnsPerHalf;
    const cur: 1 | 2 | 3 | null = s.step === 'postgame' || s.step === 'done' ? null : s.extra ? 3 : (s.half as 1 | 2);
    // who received the half (plays first): the first half's kicker receives the second; extra time goes by the roll-off
    const receiver = (h: 1 | 2 | 3): Side | null => h === 1 ? (s.firstKicker ? other(s.firstKicker) : null) : h === 2 ? s.firstKicker : null;
    const set = (h: 1 | 2 | 3, x: Side, n: number) => {
        const r = receiver(h), o = other(x);
        const theirs = r ? (x === r ? n - 1 : n) : Math.min(n, Math.max(n - 1, h === cur ? s.turns[o] : n - 1));
        add({ k: 'clock', half: h === 3 ? 2 : h, turns: { [x]: n, [o]: Math.max(0, theirs) } as Record<Side, number>, acting: x });
    };
    const halves: (1 | 2 | 3)[] = s.extra ? [1, 2, 3] : [1, 2];
    const played = (h: 1 | 2 | 3, n: number) => cur === null || h < cur || (h === cur && n < Math.max(s.turns.home, s.turns.away));
    const marker = (h: 1 | 2 | 3, x: Side, n: number) => h === cur && s.turns[x] === n;
    const pen = (x: Side) => {
        const t = g.teams[x];
        return <span className={`tt-pen ${x} ${s.acting === x ? 'acting' : ''}`} style={{ '--c': css(t.colour) } as React.CSSProperties} title={`${t.name}: turn ${s.turns[x]}`}><i /></span>;
    };
    return (
        <div className={`tt ${halves.length > 2 ? 'three' : ''}`}>
            {halves.map(h => (
                <Fragment key={h}>
                    {h > 1 && <span className="tt-notch">{h === 2 ? 'HT' : 'ET'}</span>}
                    {Array.from({ length: tph }, (_, i) => i + 1).map(n => (
                        <div key={n} className={`tt-t ${played(h, n) ? 'played' : ''}`}>
                            <button className="tt-lane top" aria-label={`${g.teams.home.name}: turn ${n}`} onClick={() => set(h, 'home', n)}>{marker(h, 'home', n) && pen('home')}</button>
                            <span className="tt-tick">{n}</span>
                            <button className="tt-lane bot" aria-label={`${g.teams.away.name}: turn ${n}`} onClick={() => set(h, 'away', n)}>{marker(h, 'away', n) && pen('away')}</button>
                        </div>
                    ))}
                </Fragment>
            ))}
        </div>
    );
}

/** The kick-off's Time-Out, done in one tap: both markers back one late in the half, forward one otherwise. */
function TimeOut({ g, add }: { g: GameView; add: Add }) {
    const s = g.state!;
    const K = rulesOf({ ruleset: g.ruleset }).kickoff;
    const marker = K.timeOutBy === 'kicker' && s.kicking ? s.turns[s.kicking] : Math.max(s.turns.home, s.turns.away);
    const late = marker >= K.timeOutFrom;
    const move = (d: number) => add({ k: 'clock', half: s.half, turns: { home: Math.max(0, s.turns.home + d), away: Math.max(0, s.turns.away + d) }, acting: s.acting });
    return (
        <div className="btns two">
            <button className="btn sec small" onClick={() => move(late ? 1 : -1)}>The other way</button>
            <button className="btn pri small" onClick={() => move(late ? -1 : 1)}>Both markers {late ? 'back' : 'forward'} one</button>
        </div>
    );
}

/**
 * Still level after extra time: a penalty shoot-out (BB2025 p.83). Five roll-offs, each a D6 apiece (ties rolled
 * again, no re-rolls of any kind); whoever wins the most wins the game. Typed in from real dice, or rolled here.
 */
function Shootout({ g, add }: { g: GameView; add: Add }) {
    const [rolls, setRolls] = useState<[number, number][]>([]);
    const [cur, setCur] = useState<number | null>(null);
    const won = (x: Side) => rolls.filter(([h, a]) => (x === 'home' ? h > a : a > h)).length;
    const tap = (d: number) => {
        if (cur === null) { setCur(d); return; }
        if (d === cur) { setCur(null); return; }          // a tie: roll that one again
        const next = [...rolls, [cur, d] as [number, number]];
        setCur(null);
        if (next.length === 5) { add({ k: 'penalties', rolls: next, winner: penaltyWinner(next) }); setRolls([]); }
        else setRolls(next);
    };
    return (
        <section className="turn-marker idle shootout">
            <div className="tm-now">
                <span className="tm-half">Penalties</span>
                <span className="so-score"><small>{g.teams.home.name}</small><b>{won('home')}</b><b>–</b><b>{won('away')}</b><small>{g.teams.away.name}</small></span>
            </div>
            <div className="sub">Still level after extra time. Five roll-offs, a D6 each, ties rolled again, no re-rolls of any kind: whoever wins the most wins the game.</div>
            <div className="so-rolls">{[0, 1, 2, 3, 4].map(i => <span key={i} title={rolls[i] ? `${g.teams[rolls[i]![0] > rolls[i]![1] ? 'home' : 'away'].name} win it` : undefined} className={`so-roll ${rolls[i] ? (rolls[i]![0] > rolls[i]![1] ? 'h' : 'a') : ''}`}>{rolls[i] ? `${rolls[i]![0]}–${rolls[i]![1]}` : i === rolls.length && cur !== null ? `${cur}–?` : '·'}</span>)}</div>
            <div className="tp-label">{cur === null ? `Roll-off ${rolls.length + 1}: ${g.teams.home.name}’s die` : `${g.teams.away.name}’s die`}</div>
            <div className="btns six">{[1, 2, 3, 4, 5, 6].map(d => <button key={d} className="btn sec small" onClick={() => tap(d)}>{d}</button>)}</div>
            <div className="tm-foot">
                {rolls.length || cur !== null ? <button className="link" onClick={() => { setRolls([]); setCur(null); }}>Start again</button> : <span />}
                <button className="btn pri small" onClick={() => add({ k: 'penalties' }, true)}><Icon name="die" size={15} /> Roll them all for us</button>
            </div>
        </section>
    );
}

// ── the tokens beside the pitch ─────────────────────────────────────────

function Tokens({ g, add }: { g: GameView; add: Add }) {
    const s = g.state!;
    return (
        <section className="tokens">
            {SIDES.map(x => <TeamTokens key={x} g={g} side={x} c={s.counters[x]} add={add} />)}
        </section>
    );
}

/**
 * One slim line per team: its name, then buttons with what's left: re-rolls (a drive's extra one is used first, and
 * turns the button green), Bribes and the apothecary (only when the team has them); tap one to use it. A + adds what
 * a kick-off or an inducement brings mid-game. The Veteran's re-roll isn't shown: the coaches keep that one in their heads.
 */
function TeamTokens({ g, side, c, add }: { g: GameView; side: Side; c: TeamCounters; add: Add }) {
    const t = g.teams[side];
    const [more, setMore] = useState(false);
    const mine = owner(g, { k: 'use', side, what: 'reroll' }).mine;
    const use = (what: string) => mine && add({ k: 'use', side, what });
    const gain = (what: string) => { if (mine) add({ k: 'gain', side, what }); setMore(false); };
    const hadApo = !!t.apothecary || c.apo > 0;
    const rr = c.rerolls + c.driveRerolls;
    return (
        <div className="tk-team" style={{ '--tc': css(t.colour) } as React.CSSProperties}>
            <span className="tk-name">{t.name}</span>
            <button className={`tk-chip ${c.driveRerolls ? 'drive' : ''}`} disabled={!rr} onClick={() => use('reroll')}
                    title={rr ? `Use a re-roll (${c.rerolls} left of ${c.rerollMax}${c.driveRerolls ? `, and ${c.driveRerolls} for this drive, used first` : ''})` : 'No re-roll left'}>
                <Icon name="dice" size={18} /><b>{rr}</b>
            </button>
            {c.bribes > 0 && <button className="tk-chip" onClick={() => use('bribe')} title={`Use a Bribe (${c.bribes} left)`}><Icon name="sack" size={18} /><b>{c.bribes}</b></button>}
            {hadApo && <button className="tk-chip" disabled={!c.apo} onClick={() => use('apo')} title={c.apo ? 'Use the apothecary' : 'The apothecary is used'}><Icon name="cross" size={15} /><b>{c.apo}</b></button>}
            {mine && (
                <span className="tk-more">
                    <button className={`tk-plus ${more ? 'on' : ''}`} onClick={() => setMore(!more)} aria-label="Add a token" title="Add a token">+</button>
                    {more && (
                        <span className="tk-menu">
                            <button onClick={() => gain('reroll')}>A re-roll for this drive</button>
                            <button onClick={() => gain('bribe')}>A Bribe</button>
                            <button onClick={() => gain('apo')}>A Wandering Apothecary</button>
                        </span>
                    )}
                </span>
            )}
        </div>
    );
}

// ── the rosters: tap a player, then what happened ──────────────────────

type Pick = { side: Side; pid?: string; name: string } | null;

function Rosters({ g, add }: { g: GameView; add: Add }) {
    const [pick, setPick] = useState<Pick>(null);
    return (
        <section className="rosters">
            <div className="ro-cols">
                {SIDES.map(x => <RosterCol key={x} g={g} side={x} pick={pick} onPick={setPick} />)}
            </div>
            {pick && <Deeds g={g} pick={pick} add={(b, r) => { add(b, r); setPick(null); }} close={() => setPick(null)} />}
        </section>
    );
}

function RosterCol({ g, side, pick, onPick }: { g: GameView; side: Side; pick: Pick; onPick: (p: Pick) => void }) {
    const t = g.teams[side], roster = teamRoster(t);
    const out = new Set(g.report.injuries.filter(i => i.side === side && i.player).map(i => i.player!));
    return (
        <div className="ro-col" style={{ '--tc': css(t.colour) } as React.CSSProperties}>
            <div className="ro-name">{t.name}</div>
            <div className="ro-tiles">
                {t.players.map((p, i) => (
                    <button key={p.pid} className={`ro-tile ${pick?.side === side && pick.pid === p.pid ? 'on' : ''} ${out.has(p.pid) ? 'out' : ''}`} onClick={() => onPick({ side, pid: p.pid, name: p.name })}>
                        <span className="ro-num">{i + 1}</span>
                        {roster.players[i] && <Sprite sprite={roster.players[i]!.sprite} colour={t.colour} height={28} />}
                        <span className="ro-pn">{p.name}</span>
                    </button>
                ))}
                <button className="ro-tile other" onClick={() => { const n = prompt(`A player of ${t.name} who isn't on the roster (a journeyman, a star):`); if (n?.trim()) onPick({ side, name: n.trim().slice(0, 60) }); }}>+ someone else</button>
            </div>
        </div>
    );
}

const HURT: Record<string, [Casualty | 'ko', string][]> = {
    bb7: [['ko', 'KO'], ['bh', 'Badly hurt'], ['sh', 'Seriously hurt'], ['dead', 'Dead']],
    bb11: [['ko', 'KO'], ['bh', 'Badly hurt'], ['sh', 'Seriously hurt'], ['si', 'Seriously injured'], ['li', 'Lasting injury'], ['dead', 'Dead']],
};

/**
 * What the picked player did. A casualty is logged from the player who caused it: how (a block, a foul, a push into
 * the crowd), whom (always), then the result; nothing goes in the log until all three are chosen. A player who went
 * injured with nobody to blame (a failed dodge or rush) is an explicit choice of its own: Got injured.
 */
function Deeds({ g, pick, add, close }: { g: GameView; pick: NonNullable<Pick>; add: Add; close: () => void }) {
    const [mode, setMode] = useState<'hurt' | 'self' | null>(null);
    const [how, setHow] = useState<CasHow>('block');
    const [victim, setVictim] = useState<Pick>(null);
    const me = { ...(pick.pid ? { player: pick.pid } : {}), name: pick.name };
    const opp = g.teams[other(pick.side)], oppRoster = teamRoster(opp);
    const out = new Set(g.report.injuries.filter(i => i.side === other(pick.side) && i.player).map(i => i.player!));
    const did = (k: TableEvent['k'], extra: Record<string, unknown> = {}) => add({ k, side: pick.side, ...me, ...extra });
    const results = HURT[g.ruleset === 'bb11' ? 'bb11' : 'bb7']!;
    const hurt = (r: Casualty | 'ko') => {
        if (mode === 'self') {
            const v = { ...(pick.pid ? { victim: pick.pid } : {}), victimName: pick.name };
            if (r === 'ko') add({ k: 'ko', side: other(pick.side), ...v });
            else add({ k: 'cas', side: other(pick.side), ...v, result: r, how: 'other' });
            return;
        }
        if (!victim) return;
        const v = { ...(victim.pid ? { victim: victim.pid } : {}), victimName: victim.name };
        if (r === 'ko') add({ k: 'ko', side: pick.side, ...v });
        else add({ k: 'cas', side: pick.side, ...me, ...v, result: r, how });
    };
    const t = g.teams[pick.side];
    return (
        <div className="deeds card parchment" style={{ '--tc': css(t.colour) } as React.CSSProperties}>
            <div className="dd-head"><b>{pick.name}</b> <span className="sub">{t.name}</span><button className="dd-x" onClick={close} aria-label="Close">×</button></div>
            <div className="dd-row">
                <button className="tchip big glory" onClick={() => did('td')}><Icon name="ball" size={18} /> Touchdown!</button>
                <button className="tchip" title="His accurate pass, caught by a team-mate (the SPP go to the passer)" onClick={() => did('completion')}><Icon name="catch" size={16} /> Completion</button>
                <button className="tchip" onClick={() => did('interception')}><Icon name="intercept" size={16} /> Interception</button>
                {g.advancement === 'spp' && <button className="tchip" title="A Superb Throw of a team-mate who lands on his feet (the SPP go to the thrower)" onClick={() => did('ttm')}><Icon name="rocket" size={16} /> Superb throw</button>}
                <button className="tchip" onClick={() => did('sentOff')}><Icon name="whistle" size={16} /> Sent off</button>
                <button className="tchip" onClick={() => { const n = prompt(`What did ${pick.name} do? (a roll to remember)`); if (n?.trim()) add({ k: 'note', side: pick.side, text: `${pick.name}: ${n.trim()}`.slice(0, 200) }); }}><Icon name="quill" size={16} /> Note…</button>
            </div>
            <div className="dd-row">
                <button className={`tchip ${mode === 'hurt' ? 'on' : ''}`} onClick={() => { setMode(mode === 'hurt' ? null : 'hurt'); setVictim(null); }}><Icon name="helmet" size={16} /> Hurt someone…</button>
                <button className={`tchip ${mode === 'self' ? 'on' : ''}`} onClick={() => setMode(mode === 'self' ? null : 'self')}><Icon name="cross" size={16} /> Got injured…</button>
            </div>
            {mode === 'hurt' && (
                <>
                    <div className="dd-label">1. How</div>
                    <div className="dd-row small">
                        {(['block', 'foul', 'crowd'] as CasHow[]).map(h => <button key={h} className={`tchip mini ${how === h ? 'on' : ''}`} onClick={() => setHow(h)}>{h === 'foul' && <Icon name="cleats" size={14} />}{h === 'block' ? 'A block' : h === 'foul' ? 'A foul' : 'Pushed into the crowd'}</button>)}
                    </div>
                    <div className="dd-label">2. Whom</div>
                    <div className="dd-row small">
                        {opp.players.map((p, i) => (
                            <button key={p.pid} className={`tchip mini ${victim?.pid === p.pid ? 'on' : ''} ${out.has(p.pid) ? 'gone' : ''}`} onClick={() => setVictim({ side: other(pick.side), pid: p.pid, name: p.name })}>
                                {oppRoster.players[i] && <Sprite sprite={oppRoster.players[i]!.sprite} colour={opp.colour} height={20} />}{p.name}
                            </button>
                        ))}
                        <button className="tchip mini" onClick={() => { const n = prompt(`A player of ${opp.name} who isn't on the roster (a journeyman, a star):`); if (n?.trim()) setVictim({ side: other(pick.side), name: n.trim().slice(0, 60) }); }}>+ someone else</button>
                    </div>
                    <div className="dd-label">3. Result{victim ? <> for <b>{victim.name}</b></> : <span className="sub"> (pick whom first)</span>}</div>
                    <div className="dd-row">
                        {results.map(([r, l]) => <button key={r} disabled={!victim} className={`tchip ${r === 'dead' ? 'gore' : ''}`} onClick={() => hurt(r)}>{l}</button>)}
                    </div>
                    {how === 'crowd' && <div className="sub">A push into the crowd earns no SPP.</div>}
                </>
            )}
            {mode === 'self' && (
                <>
                    <div className="dd-label">{pick.name} got injured, nobody to blame (a failed dodge, a rush…): the result</div>
                    <div className="dd-row">
                        {results.map(([r, l]) => <button key={r} className={`tchip ${r === 'dead' ? 'gore' : ''}`} onClick={() => hurt(r)}>{l}</button>)}
                    </div>
                </>
            )}
        </div>
    );
}

// ── cards to glance at ──────────────────────────────────────────────────

/** 2D6 by its total, or the app rolls. */
function TotalPad({ label, onTotal, onRoll }: { label?: ReactNode; onTotal: (n: number) => void; onRoll?: () => void }) {
    return (
        <div className="total-pad">
            {label && <div className="tp-label">{label}</div>}
            <div className="tp-keys">
                {Array.from({ length: 11 }, (_, i) => i + 2).map(n => <button key={n} onClick={() => onTotal(n)}>{n}</button>)}
                {onRoll && <button className="tp-roll" title="Roll for me" onClick={onRoll}><Icon name="die" size={18} /></button>}
            </div>
        </div>
    );
}
const split = (n: number): [number, number] => { const a = Math.min(6, n - 1); return [a, n - a]; };

function Card({ title, children, onClose }: { title: ReactNode; children: ReactNode; onClose?: () => void }) {
    return (
        <section className="tcard card parchment">
            <div className="tc-head"><h3>{title}</h3>{onClose && <button className="dd-x" onClick={onClose} aria-label="Put away">×</button>}</div>
            {children}
        </section>
    );
}

function TableCards({ g, add }: { g: GameView; add: Add }) {
    const s = g.state!;
    const [hidden, setHidden] = useState<Record<string, boolean>>({});
    const hide = (k: string) => () => setHidden({ ...hidden, [k]: true });
    const [wx, setWx] = useState(false);
    const R = rulesOf({ ruleset: g.ruleset });
    const started = s.turns.home + s.turns.away > 0 || s.half > 1;
    const cards: ReactNode[] = [];
    if (!started && !hidden.pre) {
        const tv = { home: teamValue(g.teams.home, g.ruleset), away: teamValue(g.teams.away, g.ruleset) };
        const under = tv.home === tv.away ? null : tv.home < tv.away ? 'home' : 'away';
        const short = SIDES.filter(x => g.teams[x].players.length < R.onPitch);
        cards.push(
            <Card key="pre" title="Before kick-off" onClose={hide('pre')}>
                <div className="pre-row"><span>Fan factor</span>
                    {SIDES.map(x => s.fanFactor[x] !== undefined
                        ? <span key={x} className="done">{g.teams[x].name} <b>{s.fanFactor[x]}</b> ✓</span>
                        : <span key={x} className="d3s">{g.teams[x].name}: D3 {[1, 2, 3].map(n => <button key={n} onClick={() => add({ k: 'fans', side: x, d3: n })}>{n}</button>)} + {g.teams[x].fans}</span>)}
                </div>
                {s.weather ? <div className="pre-row"><span>Weather</span><span className="done"><b>{s.weather}</b> ✓</span></div>
                    : <TotalPad label="Weather (2D6)" onTotal={n => add({ k: 'weather', dice: split(n) })} onRoll={() => add({ k: 'weather' }, true)} />}
                <ul className="checklist small">
                    {short.length > 0 && <li>Journeymen: {short.map(x => `${g.teams[x].name} take on ${R.onPitch - g.teams[x].players.length} (Loner ${g.ruleset === 'bb7' ? '5+' : '4+'})`).join('; ')}.</li>}
                    <li>Inducements: {under ? `${g.teams[under].name} have ${gp(Math.abs(tv.home - tv.away))} of petty cash.` : 'the teams are level.'}</li>
                    <li>The toss: the winner kicks or receives (tap above who receives).</li>
                </ul>
            </Card>,
        );
    }
    if (s.step === 'extraTime' && !s.kicking && !hidden.et) {
        cards.push(
            <Card key="et" title="All square: extra time" onClose={hide('et')}>
                <ul className="checklist small">
                    <li>A play-off game must have a winner: one more period of {R.turnsPerHalf} turns each.</li>
                    <li>The coaches roll off: the winner kicks or receives (tap who receives above).</li>
                    <li>Team re-rolls are not replenished: what is left carries over.</li>
                    <li>Still level at the end: penalties.</li>
                </ul>
            </Card>,
        );
    }
    const between = s.step !== 'play' && s.step !== 'postgame' && s.step !== 'done' && s.step !== 'penalties' && !(s.step === 'extraTime' && !s.kicking);
    const kickedThisDrive = s.kickoff !== null;
    if (between && !kickedThisDrive && !hidden[`ko${s.half}-${s.turns.home + s.turns.away}`]) {
        cards.push(
            <Card key="ko" title={s.step === 'halfTime' ? 'Half time' : 'The kick-off'} onClose={hide(`ko${s.half}-${s.turns.home + s.turns.away}`)}>
                {(s.step === 'halfTime' || started) && <ul className="checklist small"><li>Knocked-out players: a D6 each, back on 4+.</li><li>Secret weapons are sent off.</li>{s.step === 'halfTime' && <li>Re-rolls are back (done).</li>}</ul>}
                <TotalPad label="Kick-off table (2D6)" onTotal={n => add({ k: 'kickoff', dice: split(n) })} onRoll={() => add({ k: 'kickoff' }, true)} />
            </Card>,
        );
    }
    if (s.kickoff && !hidden[`ev${g.log.length}`] && (s.step !== 'play' || (s.acting && s.turns[s.acting] <= 1))) {
        const ev: KickoffEvent = s.kickoff;
        cards.push(
            <Card key="ev" title={<>Kick-off: {ev}</>} onClose={hide(`ev${g.log.length}`)}>
                <div className="sub">{kickoffText(ev, g.ruleset)}</div>
                {ev === 'Brilliant Coaching' && <div className="btns two">{SIDES.map(x => <button key={x} className="btn sec small" onClick={() => add({ k: 'gain', side: x, what: 'reroll' })}>+1 re-roll: {g.teams[x].name}</button>)}</div>}
                {ev === 'Get the Ref' && <div className="sub">A Bribe has been added to each team.</div>}
                {ev === 'Time-Out' && <TimeOut g={g} add={add} />}
                {s.weatherDue && <TotalPad label="The new weather (2D6)" onTotal={n => add({ k: 'weather', dice: split(n) })} onRoll={() => add({ k: 'weather' }, true)} />}
            </Card>,
        );
    }
    return (
        <>
            {cards}
            <div className="weather-chip">
                <button className="link" onClick={() => setWx(!wx)}><Icon name="sun" size={15} /> {s.weather ? <>{s.weather}{WEATHER_EFFECT[s.weather] ? ` — ${WEATHER_EFFECT[s.weather]}` : ''}</> : 'No weather yet'} ✎</button>
                {wx && <TotalPad onTotal={n => { add({ k: 'weather', dice: split(n) }); setWx(false); }} onRoll={() => { add({ k: 'weather' }, true); setWx(false); }} />}
            </div>
        </>
    );
}

// ── correcting an entry ─────────────────────────────────────────────────

/**
 * Correct a logged entry: another player, another result, other dice. The correction keeps the entry's place in the
 * game (its turn, its time); striking it out is one tap away, and both can be undone.
 */
export function EditSheet({ g, id, add, close }: { g: GameView; id: number; add: Add; close: () => void }) {
    const e = standing(g.log).find(x => x.id === id);
    const [draft, setDraft] = useState<Record<string, unknown> | null>(e ? { ...e.body } : null);
    if (!e || !draft) return null;
    const b = draft as Record<string, unknown> & { k: TableEvent['k'] };
    const set = (x: Record<string, unknown>) => setDraft({ ...b, ...x });
    const save = () => {
        const { cid: _c, app: _a, ...clean } = b as Record<string, unknown>;
        add({ k: 'fix', ref: id, body: clean });
        close();
    };
    const side = (b.side as Side | undefined) ?? 'home';
    const tiles = (s: Side, value: string | undefined, pick: (pid: string, name: string) => void) => {
        const t = g.teams[s], r = teamRoster(t);
        return (
            <div className="dd-row small">
                {t.players.map((p, i) => (
                    <button key={p.pid} className={`tchip mini ${value === p.pid ? 'on' : ''}`} onClick={() => pick(p.pid, p.name)}>
                        {r.players[i] && <Sprite sprite={r.players[i]!.sprite} colour={t.colour} height={20} />}{p.name}
                    </button>
                ))}
            </div>
        );
    };
    const sideSeg = (value: Side, onPick: (s: Side) => void) => (
        <div className="seg">{SIDES.map(x => <button key={x} className={value === x ? 'on' : ''} onClick={() => onPick(x)}>{g.teams[x].name}</button>)}</div>
    );
    let body: ReactNode = null;
    switch (b.k) {
        case 'td': case 'completion': case 'interception': case 'deflection': case 'ttm': case 'sentOff': case 'mvp':
            body = <>{sideSeg(side, x => set({ side: x, player: undefined, name: undefined }))}{tiles(side, b.player as string, (pid, name) => set({ player: pid, name }))}</>;
            break;
        case 'cas': case 'ko': {
            const vs = other(side);   // the victim's team (side is the team that caused it)
            const result = b.k === 'ko' ? 'ko' : (b.result as string);
            body = (
                <>
                    {b.k === 'cas' && (
                        <>
                            <div className="dd-label">Who did it</div>
                            {tiles(side, b.player as string, (pid, name) => set(b.player === pid ? { player: undefined, name: undefined, how: 'other' } : { player: pid, name, how: b.how === 'other' ? 'block' : b.how }))}
                            <div className="dd-row small">{(['block', 'foul', 'crowd', 'other'] as CasHow[]).map(h => <button key={h} className={`tchip mini ${b.how === h ? 'on' : ''}`} onClick={() => set({ how: h })}>{h === 'other' ? 'nobody' : h === 'crowd' ? 'the crowd' : `a ${h}`}</button>)}</div>
                        </>
                    )}
                    <div className="dd-label">Who went down</div>
                    {sideSeg(vs, x => set({ side: other(x), victim: undefined, victimName: undefined, player: undefined, name: undefined }))}
                    {tiles(vs, b.victim as string, (pid, name) => set({ victim: pid, victimName: name }))}
                    <div className="dd-label">Result</div>
                    <div className="dd-row">{HURT[g.ruleset === 'bb11' ? 'bb11' : 'bb7']!.map(([r, l]) => (
                        <button key={r} className={`tchip ${result === r ? 'on' : ''}`} onClick={() => setDraft(r === 'ko'
                            ? { k: 'ko', side: b.side, victim: b.victim, victimName: b.victimName }
                            : { k: 'cas', side: b.side, victim: b.victim, victimName: b.victimName, player: b.player, name: b.name, how: b.how ?? 'other', result: r })}>{l}</button>
                    ))}</div>
                    {b.k === 'cas' && <div className="dd-row"><button className={`tchip ${b.saved ? 'on' : ''}`} aria-pressed={!!b.saved} onClick={() => set({ saved: b.saved ? undefined : true })}>The apothecary saved him</button></div>}
                </>
            );
            break;
        }
        case 'note': body = <label className="field"><span>The note</span><input value={String(b.text ?? '')} maxLength={200} onChange={x => set({ text: x.target.value })} /></label>; break;
        case 'fans': body = <div className="dd-row">D3: {[1, 2, 3].map(n => <button key={n} className={`tchip ${b.d3 === n ? 'on' : ''}`} onClick={() => set({ d3: n })}>{n}</button>)}</div>; break;
        case 'postFans': body = <div className="dd-row">D6: {[1, 2, 3, 4, 5, 6].map(n => <button key={n} className={`tchip ${b.die === n ? 'on' : ''}`} onClick={() => set({ die: n })}>{n}</button>)}</div>; break;
        case 'weather': case 'kickoff': body = <TotalPad label={`Now ${((b.dice as number[])[0] ?? 0) + ((b.dice as number[])[1] ?? 0)}: the right total`} onTotal={n => set({ dice: split(n) })} />; break;
        case 'toss': body = <><div className="dd-label">Who kicked first</div>{sideSeg(b.kicking as Side, x => set({ kicking: x }))}</>; break;
        default: body = <div className="sub">This one can only be struck out and logged again.</div>;
    }
    return (
        <div className="sheet-back" onClick={close}>
            <div className="deeds card parchment edit-sheet" onClick={x => x.stopPropagation()}>
                <div className="dd-head"><b>Correct the entry</b><button className="dd-x" onClick={close} aria-label="Close">×</button></div>
                {body}
                <div className="btns two">
                    <button className="btn sec" onClick={() => { add({ k: 'void', ref: id }); close(); }}>Strike it out</button>
                    <button className="btn pri" onClick={save}>Correct it</button>
                </div>
            </div>
        </div>
    );
}

/** The whole companion for a game on the table. */
/**
 * Back from the post-game to the game, at any time while the result isn't in: the entry that ended it (full time, a
 * concession, the last move of the turn marker, the penalties, markers set to full time) is struck out, and can be
 * put back like any other.
 */
function BackToGame({ g, add }: { g: GameView; add: Add }) {
    const struck = struckBy(g.log);
    const ENDS = new Set<TableEvent['k']>(['fullTime', 'concede', 'endTurn', 'penalties', 'clock']);
    const last = [...g.log].reverse().find(e => e.id > 0 && !struck.has(e.id) && ENDS.has(e.body.k));
    if (!last || g.status !== 'live') return null;
    const what = last.body.k === 'concede' ? 'the concession' : last.body.k === 'penalties' ? 'the penalties' : last.body.k === 'endTurn' ? 'the last turn' : 'full time';
    return (
        <div className="back-to-game">
            <span className="sub">The game is over.</span>
            <button className="link" onClick={() => { if (confirm(`Back to the game? This takes back ${what}; the post-game entries stay.`)) add({ k: 'void', ref: last.id }); }}>◂ Back to the game</button>
        </div>
    );
}

export function TableCompanion({ g, add, post }: { g: GameView; add: Add; post: ReactNode }) {
    const s = g.state!;
    if (s.step === 'postgame' || s.step === 'done') return <><BackToGame g={g} add={add} />{post}</>;
    return (
        <div className="companion">
            <TurnMarker g={g} add={add} />
            <TableCards g={g} add={add} />
            <Rosters g={g} add={add} />
            <Tokens g={g} add={add} />
        </div>
    );
}

export { weatherFor, kickoffFor };
