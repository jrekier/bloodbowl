// Before the ball is in play: the coin toss, setting up, the kick and the
// kick-off table, touchbacks, and the start of each drive (KO recovery,
// Secret Weapons sent off). Behaviour follows the v1 engine.

import {
    setupDepth, rulesOf, wideSide, DIRS, adjacent, has, hasRule, inSetupZone, inWideZone, isStanding, kickTargetOk, losRow, onPitch, playerAt, sqEq, onTheBallPlayers, kickSpecialist, learnt,
} from './board.js';
import { roll, type Ctx } from './rng.js';
import { popFrame, pushFrame, secretWeaponOff, startTurn, takeRet, type Legal, type Proc } from './procedures.js';
import { endOfDrive, needsPreKick, startHalf } from './inducements.js';
import {
    other, type Action, type Coach, type DriveFrame, type KickFrame, type KickoffEvent, type MatchState, type Player,
    type FormationSpot, type RulesetId, type SetupFrame, type Sq, type TossFrame, type Weather,
} from './types.js';

// ── helpers ──────────────────────────────────────────────────────────────

const available = (p: Player) => p.state !== 'ko' && p.state !== 'cas' && p.state !== 'sentOff' && !p.heat && !p.hangover;
const teamPlayers = (s: MatchState, c: Coach) => Object.values(s.players).filter(p => p.team === c);

export function rollWeather(s: MatchState, ctx: Ctx): Weather {
    const t = roll(s, ctx) + roll(s, ctx);
    return t === 2 ? 'Sweltering Heat' : t === 3 ? 'Very Sunny' : t === 11 ? 'Pouring Rain' : t === 12 ? 'Blizzard' : 'Perfect Conditions';
}

/** Why a set-up is not legal yet (empty when it is). */
export function setupErrors(s: MatchState, team: Coach): string[] {
    const avail = teamPlayers(s, team).filter(available);
    const on = avail.filter(p => p.at);
    const must = Math.min(avail.length, rulesOf(s).onPitch);
    const errors: string[] = [];
    if (on.length < must) errors.push(`Field ${must} players (${on.length} so far).`);
    if (on.length > rulesOf(s).onPitch) errors.push(`No more than ${rulesOf(s).onPitch} players on the pitch.`);
    const r = rulesOf(s);
    const los = Math.min(3, must);
    const onLos = on.filter(p => p.at!.y === losRow(s, team) && !(r.losCentreOnly && inWideZone(s, p.at!)));
    if (onLos.length < los) errors.push(`At least ${los} on the line of scrimmage${r.losCentreOnly ? ', between the wide zones' : ''}.`);
    for (const side of ['left', 'right'] as const)
        if (on.filter(p => wideSide(s, p.at!) === side).length > r.wideMax) errors.push(`No more than ${r.wideMax} in the ${side} wide zone.`);
    return errors;
}

// Default formations, written for home (`d` rows behind the line of scrimmage).
// Slots are filled in order, so a short-handed team keeps its line and the key roles.
type Role = 'line' | 'handler' | 'runner' | 'safety' | 'wide' | 'mid' | 'screen';
interface Slot { x: number; d: number; role: Role }
const L = (x: number): Slot => ({ x, d: 0, role: 'line' });
/** Receiving: a three-man line, the ball handler deep, two runners ready to go wide, one more to escort. */
const RECEIVING: Slot[] = [L(5), L(4), L(6), { x: 5, d: 5, role: 'handler' }, { x: 2, d: 3, role: 'runner' }, { x: 8, d: 3, role: 'runner' }, { x: 5, d: 2, role: 'mid' }];
/**
 * Kicking, a 3-3-1: a spread line; behind it a row of three (a blitzer in the middle, two linebackers at the edges of
 * the centre field, all able to reach the receivers next turn); one safety deep.
 *       L . L . L
 *     W . . M . . W
 *           S
 */
const KICKING: Slot[] = [L(5), L(3), L(7), { x: 5, d: 2, role: 'mid' }, { x: 2, d: 2, role: 'wide' }, { x: 8, d: 2, role: 'wide' }, { x: 5, d: 5, role: 'safety' }];
// Classic (15 wide, wide zones x 0–3 and 11–14, centre x 7).
/** Receiving: three on the line, a second wall behind it, runners in each wide zone, the ball handler deep. */
const RECEIVING_11: Slot[] = [L(7), L(6), L(8), { x: 7, d: 7, role: 'handler' }, { x: 2, d: 4, role: 'runner' }, { x: 12, d: 4, role: 'runner' },
    { x: 7, d: 2, role: 'mid' }, { x: 5, d: 1, role: 'mid' }, { x: 9, d: 1, role: 'mid' }, { x: 4, d: 4, role: 'mid' }, { x: 10, d: 4, role: 'mid' }];
/**
 * Kicking, a 3-4-2-2: a spread line; a row of four behind it (two blitzers in the middle, a flanker in each wide zone);
 * a screen of two; two safeties deep.
 *             L . L . L
 *       W . . M . M . . W
 *             C . . . C
 *           S . . . . . S
 */
const KICKING_11: Slot[] = [L(7), L(5), L(9), { x: 6, d: 2, role: 'mid' }, { x: 8, d: 2, role: 'mid' },
    { x: 3, d: 2, role: 'wide' }, { x: 11, d: 2, role: 'wide' }, { x: 5, d: 4, role: 'screen' }, { x: 9, d: 4, role: 'screen' },
    { x: 4, d: 7, role: 'safety' }, { x: 10, d: 7, role: 'safety' }];

const SPECIALIST = ['Catch', 'Dodge', 'Sure Hands', 'Pass', 'Tackle', 'Strip Ball', 'Stab', 'Break Tackle', 'Sprint', 'No Ball'];
/** How well a player suits a role. Ball handlers, runners and blitzers stay off the line; strength goes on it. */
function roleScore(p: Player, role: Role): number {
    const sk = (k: string) => (has(p, k) ? 1 : 0);
    const ag = 7 - p.ag, pa = p.pa ? 7 - p.pa : 0, big = p.st >= 5 ? 1 : 0;
    // throwers, catchers, runners (a blitzer who happens to have Catch, like a Noble Blitzer, is still a hitter)
    const ballMan = sk('Block') ? 0 : Math.min(1, sk('Pass') + sk('Catch') + sk('Sure Hands'));
    switch (role) {
        case 'line': return p.st * 3 + sk('Block') * 1.5 + sk('Stand Firm') + sk('Thick Skull') * 0.5 + p.av * 0.3 - p.ma * 0.5
            - SPECIALIST.reduce((n, k) => n + sk(k) * 2, 0);
        case 'handler': return sk('Sure Hands') * 4 + sk('Pass') * 2 + ag * 1.5 + pa - big * 6 - sk('No Ball') * 20 - sk('Stunty') * 2;
        case 'runner': return p.ma * 1.5 + sk('Catch') * 3 + sk('Dodge') + ag - big * 4 - sk('No Ball') * 20;
        // kicking: a flanker tackles whoever runs down his wing — no ball specialists or Stunty players out there
        case 'wide': return p.ma * 1.5 + sk('Tackle') * 2 + sk('Block') + sk('Dodge') + sk('Diving Tackle') - big * 4 - ballMan * 6 - sk('Stunty') * 3;
        // deep: quick, and good with a loose ball
        case 'safety': return p.ma + ag + sk('Tackle') * 2 + sk('Block') + sk('Diving Tackle') + sk('Sure Hands') + sk('Catch') - big * 4 - sk('Stunty') * 2;
        // just behind the line: the hitters who blitz next turn
        case 'mid': return p.st * 2 + p.ma * 0.5 + sk('Block') * 2 + sk('Tackle') + sk('Strip Ball') + sk('Stab') + sk('Mighty Blow') + sk('Frenzy') - ballMan * 2 - sk('Stunty') * 3;
        // kicking: the second wall, solid more than quick
        case 'screen': return p.st * 2 + sk('Block') * 2 + sk('Tackle') + p.av * 0.3 - ballMan * 2 - sk('Stunty') * 3;
    }
}

/**
 * The formation button: the team's own Kicking or Receiving set-up if its coach saved one (any gap filled from the
 * default shape), else the default. A saved set-up that can't be made legal today falls back to the default.
 */
export function autoSetup(s: MatchState, team: Coach) {
    const own = s.teams[team].formations?.[s.kicker === team ? 'kick' : 'receive'];
    if (own?.length) {
        ownSetup(s, team, own);
        if (!setupErrors(s, team).length) return;
    }
    defaultSetup(s, team);
}

const shapeFor = (s: MatchState, team: Coach) => {
    const kicking = s.kicker === team, classic = rulesOf(s).id === 'bb11';
    return classic ? (kicking ? KICKING_11 : RECEIVING_11) : (kicking ? KICKING : RECEIVING);
};
const rowFor = (s: MatchState, team: Coach, d: number) => (team === 'home' ? losRow(s, team) + d : losRow(s, team) - d);
/** Whoever of `free` suits the role best (taken out of `free`). */
function pick(free: Player[], role: Role): Player {
    let best = 0;
    for (let i = 1; i < free.length; i++) if (roleScore(free[i]!, role) > roleScore(free[best]!, role)) best = i;
    return free.splice(best, 1)[0]!;
}

/** A legal default formation: the receiving or kicking shape, each slot taken by whoever suits it best. */
function defaultSetup(s: MatchState, team: Coach) {
    const avail = teamPlayers(s, team).filter(available);
    for (const p of avail) { p.at = null; p.state = 'reserve'; }
    const slots = shapeFor(s, team).slice(0, Math.min(avail.length, rulesOf(s).onPitch));
    const free = [...avail];
    for (const slot of slots) {
        const p = pick(free, slot.role);
        p.at = { x: slot.x, y: rowFor(s, team, slot.d) }; p.state = 'standing';
    }
    // a player with Kick takes the kick-off only from behind the line, between the wide zones: he changes places with the man deepest there
    const kicker = s.kicker === team && !kickSpecialist(s, team) ? avail.find(p => p.at && learnt(s, p, 'Kick')) : undefined;
    if (kicker) {
        const deep = (p: Player) => Math.abs(p.at!.y - losRow(s, team));
        const other = avail.filter(p => p.at && p !== kicker && deep(p) > 0 && !inWideZone(s, p.at!)).sort((a, b) => deep(b) - deep(a))[0];
        if (other) [kicker.at, other.at] = [other.at, kicker.at];
    }
}

/** The coach's saved set-up: each player who can play on his square; then the default shape fills what is missing. */
function ownSetup(s: MatchState, team: Coach, own: (FormationSpot & { player: string })[]) {
    const avail = teamPlayers(s, team).filter(available);
    for (const p of avail) { p.at = null; p.state = 'reserve'; }
    const must = Math.min(avail.length, rulesOf(s).onPitch);
    let placed = 0;
    for (const q of own) {
        const p = s.players[q.player];
        const at = { x: q.x, y: rowFor(s, team, q.d) };
        if (placed >= must || !p || p.team !== team || !available(p) || p.at || !inSetupZone(s, team, at) || playerAt(s, at)) continue;
        p.at = at; p.state = 'standing'; placed++;
    }
    const free = avail.filter(p => !p.at);
    for (const slot of shapeFor(s, team)) {
        if (placed >= must || !free.length) break;
        const at = { x: slot.x, y: rowFor(s, team, slot.d) };
        if (playerAt(s, at)) continue;
        const p = pick(free, slot.role);
        p.at = at; p.state = 'standing'; placed++;
    }
}

/**
 * What is wrong with a saved formation, for the editor (empty when nothing). A formation with fewer players than take
 * the pitch is fine: the formation button fills the rest from the default, so the line rule is checked only when full.
 */
export function formationErrors(ruleset: RulesetId, spots: FormationSpot[]): string[] {
    const r = rulesOf({ ruleset }), depth = setupDepth(ruleset);
    const errors: string[] = [];
    if (spots.length > r.onPitch) errors.push(`No more than ${r.onPitch} players on the pitch.`);
    if (spots.some(q => q.x < 0 || q.x >= r.cols || q.d < 0 || q.d >= depth)) errors.push('A player is off thy half of the pitch.');
    if (new Set(spots.map(q => `${q.x},${q.d}`)).size < spots.length) errors.push('Two players on one square.');
    const side = (x: number) => (x < r.wide ? 'left' : x >= r.cols - r.wide ? 'right' : null);
    const onLos = spots.filter(q => q.d === 0 && !(r.losCentreOnly && side(q.x)));
    if (spots.length >= r.onPitch && onLos.length < 3) errors.push(`At least 3 on the line of scrimmage${r.losCentreOnly ? ', between the wide zones' : ''}.`);
    for (const w of ['left', 'right'] as const)
        if (spots.filter(q => side(q.x) === w).length > r.wideMax) errors.push(`No more than ${r.wideMax} in the ${w} wide zone.`);
    return errors;
}

/**
 * Start a drive: clear the pitch, Secret Weapons off (a team with a Bribe may try to keep each one), KO recovery,
 * then set-ups and the kick. The Bribes come before KO recovery: they belong to the drive that just ended.
 */
export function startDrive(s: MatchState, ctx: Ctx, kicker: Coach) {
    const first = s.kicker === null;
    s.kicker = kicker;
    if (s.extras) endOfDrive(s, ctx, first);
    s.ball = { at: null, carrier: null };
    s.fansBonus = null;
    // Brilliant Coaching re-rolls last one drive (they are spent before the team's own).
    if (s.driveRerolls) {
        for (const c of ['home', 'away'] as Coach[]) s.rerolls[c] -= Math.min(s.driveRerolls[c], s.rerolls[c]);
        delete s.driveRerolls;
    }
    s.turnover = false;
    s.scoredBy = null;
    swelteringHeat(s, ctx);
    const bribeFor: string[] = [];
    for (const p of Object.values(s.players)) {
        if (p.restore) { p.ma = p.restore.ma; p.av = p.restore.av; delete p.restore; }
        if (p.playedThisDrive && has(p, 'Secret Weapon') && p.state !== 'cas' && p.state !== 'ko' && p.state !== 'sentOff') {
            if (s.bribes?.[p.team]) bribeFor.push(p.id);      // to the reserves while his coach decides
            else secretWeaponOff(ctx, p);
        }
        p.playedThisDrive = false;
        p.acted = false; p.moveUsed = 0; p.usedThisTurn = []; p.distracted = false; p.stunnedThisTurn = false; p.usedPro = false; delete p.gouged; delete p.rooted;
        if (available(p)) { p.at = null; p.state = 'reserve'; }
    }
    if (bribeFor.length) {
        pushFrame(s, { kind: 'drive', kicker });
        for (const id of bribeFor.reverse()) pushFrame(s, { kind: 'sentOff', playerId: id, phase: 'bribe', secretWeapon: true });
        return;
    }
    beginDrive(s, ctx, kicker);
}

/**
 * Sweltering Heat, at the end of each drive: one D3; each coach picks that many of his players who were on the pitch
 * at random, and they sit the next drive out in the reserves. Those who sat out the last one are back.
 */
function swelteringHeat(s: MatchState, ctx: Ctx) {
    for (const p of Object.values(s.players)) delete p.heat;
    if (!rulesOf(s).weatherEffects || s.weather !== 'Sweltering Heat') return;
    const onPitch = (c: Coach) => teamPlayers(s, c).filter(p => p.at && p.state !== 'ko' && p.state !== 'cas' && p.state !== 'sentOff');
    if (!onPitch('home').length && !onPitch('away').length) return;          // the opening drive: nobody has played yet
    const n = roll(s, ctx, 3);
    const out: string[] = [];
    for (const c of ['home', 'away'] as Coach[]) {
        const pool = onPitch(c);
        for (let i = 0; i < n && pool.length; i++) {
            const p = pool.splice(roll(s, ctx, pool.length) - 1, 1)[0]!;
            p.at = null; p.state = 'reserve'; p.heat = true;
            out.push(p.id);
        }
    }
    ctx.events.push({ e: 'heat', die: n, players: out });
}

/** KO recovery, then set-ups and the kick. */
function beginDrive(s: MatchState, ctx: Ctx, kicker: Coach) {
    for (const p of Object.values(s.players)) {
        if (p.state !== 'ko') continue;
        if (p.passedOut) { delete p.passedOut; continue; }          // You Dope!: no recovery roll this time
        // Blitzer's Best Kegs and Bugman's XXXX: +1 each
        const mod = s.extras?.[p.team]?.kegs ?? 0;
        const d = roll(s, ctx);
        ctx.events.push({ e: 'koRecovery', player: p.id, die: d, ok: d + mod >= 4, ...(mod ? { mod } : {}) });
        if (d + mod >= 4) p.state = 'reserve';
    }
    ctx.events.push({ e: 'driveStart', kicker, half: s.half });
    s.active = kicker;
    pushFrame(s, { kind: 'kick', kicker, phase: 'aim', aim: null, spot: null, event: null, highKick: false });
    // Josef Bugman's Dwarven Wisdom, You Dope!: after both set-ups, before the kick
    if (needsPreKick(s)) pushFrame(s, { kind: 'preKick', order: [kicker, other(kicker)] });
    // Swarming: once both teams have set up, the kicker's then the receiver's extra Linemen
    // (only in matches started under rules 2 or later: a stored match replays from its log)
    for (const c of [other(kicker), kicker]) if (hasRule(s, c, 'Swarming') && (s.rules ?? 1) >= 2) pushFrame(s, { kind: 'setup', coach: c, mode: 'swarming', moved: [] });
    pushFrame(s, { kind: 'setup', coach: other(kicker), mode: 'setup', moved: [] });
    pushFrame(s, { kind: 'setup', coach: kicker, mode: 'setup', moved: [] });
}

/** Waits under the Secret Weapon Bribe decisions, then starts the drive proper. */
export const Drive: Proc<DriveFrame> = {
    step(s, f, ctx) { popFrame(s, f); beginDrive(s, ctx, f.kicker); return 'go'; },
    legal: () => null,
    handle: () => {},
};

// ── Toss ─────────────────────────────────────────────────────────────────

export const Toss: Proc<TossFrame> = {
    step: () => 'await',
    legal: (_s, f) => ({ coach: f.winner, actions: [{ t: 'tossChoice', kick: true }, { t: 'tossChoice', kick: false }] }),
    handle(s, f, a, ctx) {
        if (a.t !== 'tossChoice') return;
        const kicker = a.kick ? f.winner : other(f.winner);
        ctx.events.push({ e: 'toss', winner: f.winner, kick: a.kick, ...(f.extra ? { extra: true as const } : {}) });
        popFrame(s, f);
        if (f.extra) { startDrive(s, ctx, kicker); return; }
        s.receivingFirst = other(kicker);
        if (!s.weather) { s.weather = rollWeather(s, ctx); ctx.events.push({ e: 'weather', weather: s.weather }); }
        startHalf(s, ctx);
        startDrive(s, ctx, kicker);
    },
};

// ── Set-up (also Solid Defence and Quick Snap) ──────────────────────────

const isLineman = (p: Player) => /Lineman$/.test(p.position);

function setupTargets(s: MatchState, f: SetupFrame, p: Player): (Sq | null)[] {
    const out: (Sq | null)[] = [];
    if (f.mode === 'quickSnap' || f.mode === 'alertDefence') {
        const o = f.origins?.[p.id];
        if (!o) return out;
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
            const q = { x: o.x + dx, y: o.y + dy };
            if (!onPitch(s, q) || sqEq(q, p.at)) continue;
            if (!playerAt(s, q)) out.push(q);
        }
        return out;
    }
    for (let x = 0; x < rulesOf(s).cols; x++) for (let y = 0; y < rulesOf(s).rows; y++) {
        const q = { x, y };
        if (!inSetupZone(s, f.coach, q) || sqEq(q, p.at)) continue;
        const occ = playerAt(s, q);
        if (f.mode === 'swarming') {
            // an extra Lineman goes to an empty square, and the wide zones still hold at most `wideMax` of the team
            const side = wideSide(s, q);
            if (occ || (side && teamPlayers(s, f.coach).filter(m => m.at && wideSide(s, m.at) === side).length >= rulesOf(s).wideMax)) continue;
            out.push(q);
        } else if (!occ || (occ.team === f.coach && occ.id !== p.id && f.mode === 'setup')) out.push(q);
    }
    if (p.at) out.push(null);
    return out;
}

function movable(s: MatchState, f: SetupFrame, p: Player): boolean {
    if (p.team !== f.coach || !available(p)) return false;
    if (f.mode === 'swarming') {      // only the extra Linemen put up now, and they can be taken back
        if (f.moved.includes(p.id)) return !!p.at;
        return p.state === 'reserve' && isLineman(p) && f.moved.length < (f.limit ?? 0);
    }
    if (f.mode === 'setup') return p.state === 'reserve' || p.state === 'standing';
    const fresh = !f.moved.includes(p.id);
    if (fresh && f.moved.length >= (f.limit ?? 0)) return false;
    if (f.mode === 'quickSnap' || f.mode === 'alertDefence') return !!p.at && p.state === 'standing';
    return p.state === 'reserve' || p.state === 'standing';
}

export const Setup: Proc<SetupFrame> = {
    step(s, f, ctx) {
        // Swarming: D3 extra Linemen, rolled as the team's turn to add them comes (none to add: nothing to ask)
        if (f.mode === 'swarming' && f.limit === undefined) {
            f.limit = d3(s, ctx);
            const ready = teamPlayers(s, f.coach).filter(p => available(p) && p.state === 'reserve' && isLineman(p)).length;
            ctx.events.push({
                e: 'inducement', coach: f.coach, what: 'Swarming', good: true,
                detail: ready ? `${f.limit} more Lineman${f.limit === 1 ? '' : 's'} may take the pitch.` : `${f.limit}, but no Linemen are left in the reserves.`,
            });
            if (!ready) { popFrame(s, f); return 'go'; }
        }
        return 'await';
    },
    legal(s, f): Legal {
        const actions: Action[] = [];
        for (const p of teamPlayers(s, f.coach)) {
            if (!movable(s, f, p)) continue;
            for (const to of setupTargets(s, f, p)) actions.push({ t: 'setupMove', player: p.id, to });
        }
        if (f.mode === 'setup') actions.push({ t: 'setupAuto' });
        if (f.mode === 'quickSnap' || f.mode === 'alertDefence' || f.mode === 'swarming' || setupErrors(s, f.coach).length === 0) actions.push({ t: 'setupDone' });
        return { coach: f.coach, actions };
    },
    handle(s, f, a, ctx) {
        if (a.t === 'setupAuto') { autoSetup(s, f.coach); return; }
        if (a.t === 'setupDone') {
            for (const p of teamPlayers(s, f.coach)) if (p.at) p.playedThisDrive = true;
            popFrame(s, f);
            return;
        }
        if (a.t !== 'setupMove') return;
        const p = s.players[a.player]!;
        if (f.mode === 'swarming') {
            if (a.to === null) { p.at = null; p.state = 'reserve'; f.moved = f.moved.filter(id => id !== p.id); return; }
            if (!f.moved.includes(p.id)) f.moved.push(p.id);
            p.at = { ...a.to }; p.state = 'standing';
            return;
        }
        if (!f.moved.includes(p.id)) f.moved.push(p.id);
        const from = p.at ? { ...p.at } : null;
        if (a.to === null) { p.at = null; p.state = 'reserve'; return; }
        const occ = playerAt(s, a.to);
        if (occ && occ.id !== p.id) {           // swap with a team-mate
            occ.at = from; occ.state = from ? 'standing' : 'reserve';
            if (!f.moved.includes(occ.id)) f.moved.push(occ.id);
        }
        p.at = { ...a.to }; p.state = 'standing';
        void ctx;
    },
};

// ── Kick ─────────────────────────────────────────────────────────────────

const d3 = (s: MatchState, ctx: Ctx) => Math.ceil(roll(s, ctx) / 2);

function randomOnPitch(s: MatchState, ctx: Ctx, c: Coach): Player | undefined {
    const on = teamPlayers(s, c).filter(p => p.at && p.state === 'standing');
    return on.length ? on[roll(s, ctx, on.length) - 1] : undefined;
}

function applyEvent(s: MatchState, ctx: Ctx, f: KickFrame, ev: KickoffEvent, dice: [number, number]) {
    const kicker = f.kicker, receiver = other(kicker);
    const K = rulesOf(s).kickoff;
    const staff = (c: Coach, k: 'cheerleaders' | 'assistantCoaches' | 'fanFactor') => (K.staff ? s.teams[c][k] ?? (k === 'fanFactor' ? 1 : 0) : 0);
    let detail = '';
    let drift: number[] | undefined;
    // Both coaches roll a D6 (plus staff, current rules): high and low sides, both on a tie.
    // Team Mascot: a natural 1 on the Cheering Fans roll may be re-rolled
    const die = (c: Coach, k?: string) => {
        const d = roll(s, ctx);
        if (d === 1 && k === 'cheerleaders' && s.extras?.[c]?.mascot) {
            const again = roll(s, ctx);
            ctx.events.push({ e: 'inducement', coach: c, what: 'Team Mascot', detail: `The mascot whips up the crowd: the 1 is re-rolled — rolled ${again}.`, good: true });
            return again;
        }
        return d;
    };
    const contest = (k?: 'cheerleaders' | 'assistantCoaches' | 'fanFactor') => {
        const h = die('home', k) + (k ? staff('home', k) : 0), a = die('away', k) + (k ? staff('away', k) : 0);
        return { h, a, low: h === a ? (['home', 'away'] as Coach[]) : [h < a ? 'home' : 'away'] as Coach[], high: h === a ? (['home', 'away'] as Coach[]) : [h > a ? 'home' : 'away'] as Coach[] };
    };
    const both = (cs: Coach[]) => (cs.length === 2 ? 'both teams' : s.teams[cs[0]!].name);
    const oneStep = (coach: Coach, n: number, mode: 'quickSnap' | 'alertDefence') => {
        const origins: Record<string, Sq | null> = {};
        for (const p of teamPlayers(s, coach)) origins[p.id] = p.at ? { ...p.at } : null;
        pushFrame(s, { kind: 'setup', coach, mode, limit: n, moved: [], origins });
    };
    switch (ev) {
        case 'Get the Ref':
            if (K.getTheRef === 'bribe') {
                s.bribes = { home: (s.bribes?.home ?? 0) + 1, away: (s.bribes?.away ?? 0) + 1 };
                detail = 'Each team gets a free Bribe for the rest of the game.';
            } else {
                s.rerolls.home += 1; s.rerolls.away += 1;
                detail = 'Each team gains a reroll.';
            }
            break;
        case 'Time-Out': {
            const marker = K.timeOutBy === 'kicker' ? s.turn[kicker] : Math.max(s.turn.home, s.turn.away);
            const late = marker >= K.timeOutFrom;
            const d = late ? -1 : 1;
            s.turn.home = Math.max(0, s.turn.home + d); s.turn.away = Math.max(0, s.turn.away + d);
            detail = late ? 'Late in the half: both teams gain a turn.' : 'Early squabble: both teams lose a turn.';
            break;
        }
        case 'Solid Defence': {
            const n = d3(s, ctx) + K.fourPlus;
            pushFrame(s, { kind: 'setup', coach: kicker, mode: 'solidDefence', limit: n, moved: [] });
            detail = `${s.teams[kicker].name} may set up ${n} players again.`;
            break;
        }
        case 'Alert Defence': {
            const n = d3(s, ctx) + K.fourPlus;
            oneStep(kicker, n, 'alertDefence');
            detail = `${s.teams[kicker].name} may move ${n} players one square.`;
            break;
        }
        case 'High Kick':
            f.highKick = true;
            detail = `${s.teams[receiver].name} may move a player under the ball.`;
            break;
        case 'Cheering Fans': {
            const c = contest('cheerleaders');
            s.fansBonus = c.high.length === 2 ? 'both' : c.high[0]!;
            detail = `Home ${c.h}, away ${c.a}: +1 assist on the next block for ${both(c.high)}.`;
            break;
        }
        case 'Brilliant Coaching': {
            const c = contest('assistantCoaches');
            for (const t of c.high) {
                s.rerolls[t] += 1;
                if (K.staff) s.driveRerolls = { home: s.driveRerolls?.home ?? 0, away: s.driveRerolls?.away ?? 0, [t]: (s.driveRerolls?.[t] ?? 0) + 1 };
            }
            detail = `Home ${c.h}, away ${c.a}: an extra reroll ${K.staff ? 'for this drive ' : ''}for ${both(c.high)}.`;
            break;
        }
        case 'Changing Weather': {
            const prev = s.weather;
            s.weather = rollWeather(s, ctx);
            ctx.events.push({ e: 'weather', weather: s.weather });
            detail = prev === s.weather ? `It stays ${s.weather}.` : `${prev ?? 'The weather'} turns to ${s.weather}.`;
            if (s.weather === 'Perfect Conditions' && f.spot) {
                drift = [];
                for (let i = 0; i < 3; i++) { const d = roll(s, ctx, 8), dir = DIRS[d - 1]!; drift.push(d); f.spot = { x: f.spot.x + dir.x, y: f.spot.y + dir.y }; }
                detail += ' The ball drifts further in the air.';
            }
            break;
        }
        case 'Quick Snap': {
            const n = d3(s, ctx) + K.snapPlus;
            oneStep(receiver, n, 'quickSnap');
            detail = `${s.teams[receiver].name} may move ${n} players one square.`;
            break;
        }
        case 'Charge!': {
            const n = d3(s, ctx) + K.chargePlus;
            s.active = kicker;
            pushFrame(s, { kind: 'turn', coach: kicker, ended: false, charge: n });
            detail = `${s.teams[kicker].name} get a free Move or Blitz with ${n} players.`;
            break;
        }
        case 'Dodgy Snack': {
            const c = contest();
            const parts: string[] = [];
            for (const t of c.low) {
                const p = randomOnPitch(s, ctx, t);
                if (!p) continue;
                const d = roll(s, ctx);
                if (d === 1) { p.at = null; p.state = 'reserve'; parts.push(`${p.name} is violently ill — off for the drive.`); }
                else { p.restore = { ma: p.ma, av: p.av }; p.ma = Math.max(1, p.ma - 1); p.av = Math.max(2, p.av - 1); parts.push(`${p.name} feels off: −1 MA and AV this drive.`); }
            }
            detail = `Home ${c.h}, away ${c.a}. ${parts.join(' ')}`;
            break;
        }
        case 'Pitch Invasion': {
            const c = contest('fanFactor');
            const parts: string[] = [];
            for (const t of c.low) {
                const n = K.invasion === 'd3' ? d3(s, ctx) : 1;
                for (let i = 0; i < n; i++) {
                    const p = randomOnPitch(s, ctx, t);
                    if (!p) break;
                    p.state = 'stunned'; p.stunnedThisTurn = true;
                    if (s.ball.carrier === p.id) s.ball.carrier = null;
                    parts.push(`${p.name} is trampled by fans — stunned.`);
                }
            }
            detail = `Home ${c.h}, away ${c.a}. ${parts.join(' ')}`;
            break;
        }
    }
    ctx.events.push({ e: 'kickoffEvent', event: ev, dice, detail, ...(drift ? { drift } : {}) });
}

const EVENTS: Record<number, KickoffEvent> = {
    2: 'Get the Ref', 3: 'Time-Out', 4: 'Solid Defence', 5: 'High Kick', 6: 'Cheering Fans', 7: 'Brilliant Coaching',
    8: 'Changing Weather', 9: 'Quick Snap', 10: 'Charge!', 11: 'Dodgy Snack', 12: 'Pitch Invasion',
};

function finishKick(s: MatchState, ctx: Ctx, f: KickFrame) {
    popFrame(s, f);
    startTurn(s, ctx, other(f.kicker));
}

/** The kick-off event: 2D6 on the table, then it happens. */
function kickoffEvent(s: MatchState, ctx: Ctx, f: KickFrame) {
    const d1 = roll(s, ctx), d2 = roll(s, ctx);
    f.event = EVENTS[d1 + d2]!;
    if (f.event === 'Solid Defence') f.event = rulesOf(s).kickoff.four;
    f.phase = 'event';
    applyEvent(s, ctx, f, f.event, [d1, d2]);
}

export const Kick: Proc<KickFrame> = {
    step(s, f, ctx) {
        const receiver = other(f.kicker);
        switch (f.phase) {
            case 'aim':
                // Leader: on the pitch as the half starts, he brings a re-roll for it
                if ((s.rules ?? 1) >= 5 && s.half < 3 && s.leaderHalf !== s.half) {
                    s.leaderHalf = s.half;
                    s.leader = { home: false, away: false };
                    for (const c of ['home', 'away'] as Coach[]) {
                        const p = teamPlayers(s, c).find(x => x.at && has(x, 'Leader'));
                        if (!p) continue;
                        s.leader[c] = true;
                        ctx.events.push({ e: 'skill', player: p.id, skill: 'Leader', detail: 'one more team re-roll this half, while a Leader is on the pitch' });
                    }
                }
                return 'await';
            case 'highKick': case 'touchback': return 'await';
            case 'otb': kickoffEvent(s, ctx, f); return 'go';
            case 'event': f.phase = 'land'; return 'go';
            case 'land': {
                const spot = f.spot!;
                if (!onPitch(s, spot) || !kickTargetOk(s, f.kicker, spot)) {
                    ctx.events.push({ e: 'touchback' });
                    f.phase = 'touchback';
                    if (!teamPlayers(s, receiver).some(p => p.at && p.state === 'standing')) { finishKick(s, ctx, f); return 'go'; }
                    return 'await';
                }
                s.ball = { at: { ...spot }, carrier: null };
                const highKickHere = !rulesOf(s).kickoff.highKickInZone || inSetupZone(s, receiver, spot);
                if (f.highKick && highKickHere && !playerAt(s, spot) && teamPlayers(s, receiver).some(p => p.at && p.state === 'standing')) {
                    f.phase = 'highKick';
                    return 'await';
                }
                f.phase = 'caught';
                pushFrame(s, { kind: 'bounce', from: { ...spot }, phase: 'land', catcherId: null, throwIn: false, catchMod: 0, kickoff: f.kicker, dc: true });
                return 'go';
            }
            case 'caught':
                if (takeRet(s) === 'touchback') {
                    ctx.events.push({ e: 'touchback' });
                    f.phase = 'touchback';
                    return 'await';
                }
                finishKick(s, ctx, f);
                return 'go';
        }
    },
    legal(s, f) {
        const receiver = other(f.kicker);
        if (f.phase === 'aim') {
            const actions: Action[] = [];
            for (let x = 0; x < rulesOf(s).cols; x++) for (let y = 0; y < rulesOf(s).rows; y++) if (kickTargetOk(s, f.kicker, { x, y })) actions.push({ t: 'kick', to: { x, y } });
            return { coach: f.kicker, actions };
        }
        if (f.phase === 'touchback')
            return { coach: receiver, actions: teamPlayers(s, receiver).filter(p => p.at && p.state === 'standing').map(p => ({ t: 'touchback', player: p.id }) as Action) };
        if (f.phase === 'highKick')
            return { coach: receiver, actions: [...teamPlayers(s, receiver).filter(p => p.at && p.state === 'standing').map(p => ({ t: 'highKick', player: p.id }) as Action), { t: 'highKick', player: null }] };
        return null;
    },
    handle(s, f, a, ctx) {
        if (a.t === 'kick') {
            f.aim = a.to;
            const dir = roll(s, ctx, 8);
            const taker = kickSpecialist(s, f.kicker), sides = taker ? 3 : 6;         // Kick: D3s in place of the D6s
            if (taker) ctx.events.push({ e: 'skill', player: taker.id, skill: 'Kick', detail: 'takes the kick: it deviates on a D3' });
            const d6s = rulesOf(s).kickDistance === 'd6' ? [roll(s, ctx, sides)] : [roll(s, ctx, sides), roll(s, ctx, sides)];
            const dist = Math.min(...d6s);
            const v = DIRS[dir - 1]!;
            f.spot = { x: a.to.x + v.x * dist, y: a.to.y + v.y * dist };
            ctx.events.push({ e: 'kick', kicker: f.kicker, aim: a.to, spot: { ...f.spot }, dir, dist, d6s, ...(taker ? { kicker3: taker.id } : {}) });
            // On the Ball: one Open receiver may move first (not when it's a touchback)
            const receiver = other(f.kicker);
            if (onPitch(s, f.spot) && kickTargetOk(s, f.kicker, f.spot) && onTheBallPlayers(s, receiver, 'kick').length) {
                f.phase = 'otb';
                pushFrame(s, { kind: 'onTheBall', team: receiver, context: 'kick', playerId: null, left: 0, used: [], kicker: f.kicker, ball: { ...f.spot } });
                return;
            }
            kickoffEvent(s, ctx, f);
            return;
        }
        if (a.t === 'touchback') {
            const p = s.players[a.player]!;
            s.ball = { at: { ...p.at! }, carrier: p.id };
            ctx.events.push({ e: 'touchback', player: p.id });
            finishKick(s, ctx, f);
            return;
        }
        if (a.t === 'highKick') {
            if (a.player) { const p = s.players[a.player]!; p.at = { ...f.spot! }; }
            f.phase = 'caught';
            pushFrame(s, { kind: 'bounce', from: { ...f.spot! }, phase: 'land', catcherId: null, throwIn: false, catchMod: 0, kickoff: f.kicker, dc: true });
        }
    },
};

/** Coin toss: winner chooses to kick or receive. */
export function startToss(s: MatchState, ctx: Ctx) {
    const winner: Coach = roll(s, ctx) <= 3 ? 'home' : 'away';
    ctx.events.push({ e: 'toss', winner });
    pushFrame(s, { kind: 'toss', winner });
}

