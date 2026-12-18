// Inducements in play (BB2025 Core Rules pp. 142-149; Sevens: Spike! Journal 22).
//
// A team's purchases come in TeamDef.inducements (and TeamDef.bribes, and Mercenaries as players). What they leave the
// team with during the match lives in state.extras: Prayers to Nuffle in force, Desperate Measures still to play, the
// Mascot's re-roll, the Wizard's spell, wandering apothecaries… The once-per-game choices are their own frames:
//   pregame  before the toss: Prayers and Desperate Measures that need a player or a skill picked
//   preKick  after both set-ups: Josef Bugman's Dwarven Wisdom, You Dope!
//   offer    Sports Espionage after a turnover, Discarded Banana Skin when an opponent steps up
//   mage     the Weather Mage's roll, waiting for its modifier
// and the start of a team's turn carries the rest (Weather Mage, Throw a Rock, the Sports-Wizard).
// Nothing here rolls a die unless a team bought something, so matches without inducements replay as before.

import { rulesOf, has, isStanding } from './board.js';
import { roll, type Ctx } from './rng.js';
import { popFrame, pushFrame, type Legal, type Proc } from './procedures.js';
import { startToss } from './kickoff.js';
import type { MatchSetup, PlayerDef } from './match.js';
import {
    other, type Action, type Coach, type MageFrame, type MatchState, type Measure, type NuffleRoll, type OfferFrame, type Player, type Prayer,
    type PregameChoice, type PregameFrame, type PreKickFrame, type Sq, type TeamExtras, type TurnFrame, type Weather,
} from './types.js';

/** BB2025 Prayers to Nuffle, D16. */
export const PRAYERS_D16: Prayer[] = [
    'Treacherous Trapdoor', 'Friends with the Ref', 'Stiletto', 'Iron Man', 'Knuckle Dusters', 'Bad Habits', 'Greasy Cleats',
    'Blessing of Nuffle', 'Moles Under the Pitch', 'Perfect Passing', 'Dazzling Catching', 'Fan Interaction', 'Fouling Frenzy',
    'Throw a Rock', 'Under Scrutiny', 'Intensive Training',
];
/** Sevens Prayers to Nuffle, D8. */
export const PRAYERS_D8: Prayer[] = [
    'Treacherous Trapdoor', 'Stiletto', 'Iron Man', 'Knuckle Dusters', 'Blessing of Nuffle', 'Moles Under the Pitch', 'Under Scrutiny', 'Intensive Training',
];
/** Sevens Desperate Measures, D8. */
export const MEASURES: Measure[] = [
    'You Dope!', 'Razzle-dazzle', 'Hangover', 'Grudge Match', 'Set Piece', 'Sports Espionage', 'Discarded Banana Skin', 'Magic Scroll',
];
/** What each Prayer does, in a line (for the screen). */
export const PRAYER_TEXT: Record<Prayer, string> = {
    'Treacherous Trapdoor': 'The trapdoors creak open: whoever steps on one falls through on a 1.',
    'Friends with the Ref': 'Arguing the call works on a 5 or a 6.',
    'Stiletto': 'A random player of thine gains Stab.',
    'Iron Man': 'One player of thy choice gets +1 AV.',
    'Knuckle Dusters': 'One player of thy choice gains Mighty Blow.',
    'Bad Habits': 'D3 random opponents gain Loner (2+).',
    'Greasy Cleats': 'A random opponent loses 1 MA.',
    'Blessing of Nuffle': 'A random player of thine gains Pro.',
    'Moles Under the Pitch': 'Their players are −1 to Rush.',
    'Perfect Passing': 'Completions are worth 2 SPP (no SPP in the app yet).',
    'Dazzling Catching': 'Catches from a pass earn 1 SPP (no SPP in the app yet).',
    'Fan Interaction': 'A casualty in the crowd earns the pusher 2 SPP (no SPP in the app yet).',
    'Fouling Frenzy': 'A casualty from a foul earns 2 SPP (no SPP in the app yet).',
    'Throw a Rock': 'Once, at the start of a turn: a rock at a random opponent, down on a 4+.',
    'Under Scrutiny': 'Their fouls that break armour get the fouler sent off.',
    'Intensive Training': 'A random player of thine learns a skill of thy choice.',
};

/** Prayers that only change Star Player Points, which the app doesn't keep yet. */
export const SPP_PRAYERS = new Set<Prayer>(['Perfect Passing', 'Dazzling Catching', 'Fan Interaction', 'Fouling Frenzy']);

/** Intensive Training: skills a player may be given (the ones the engine plays). The app doesn't know Primary categories yet. */
export const TRAINING_SKILLS = [
    'Block', 'Dodge', 'Sure Hands', 'Catch', 'Pass', 'Tackle', 'Strip Ball', 'Frenzy', 'Mighty Blow', 'Wrestle', 'Sure Feet', 'Sprint',
    'Stand Firm', 'Fend', 'Guard', 'Dirty Player', 'Diving Tackle', 'Diving Catch', 'Jump Up', 'Side Step', 'Shadowing', 'Pro',
    'Break Tackle', 'Juggernaut', 'Multiple Block', 'Arm Bar', 'Sneaky Git', 'Defensive', 'Dauntless', 'Give and Go', 'Thick Skull',
    'Tackle', 'Horns', 'Claws', 'Eye Gouge', 'Lone Fouler',
].filter((k, i, a) => a.indexOf(k) === i);

/** The trapdoors on this app's pitches: one in each half, near a sideline (Treacherous Trapdoor). */
export function trapdoors(s: { ruleset?: MatchState['ruleset'] }): Sq[] {
    return rulesOf(s).id === 'bb11' ? [{ x: 2, y: 7 }, { x: 12, y: 18 }] : [{ x: 1, y: 5 }, { x: 9, y: 14 }];
}

// ── queries ──────────────────────────────────────────────────────────────

export const extrasOf = (s: MatchState, c: Coach): TeamExtras | undefined => s.extras?.[c];
export const prayer = (s: MatchState, c: Coach, p: Prayer) => !!s.extras?.[c]?.prayers.includes(p);
export const hasMeasure = (s: MatchState, c: Coach, m: Measure) => !!s.extras?.[c]?.measures.includes(m);
const say = (ctx: Ctx, coach: Coach, what: string, detail: string, extra: { player?: string; good?: boolean } = {}) =>
    ctx.events.push({ e: 'inducement', coach, what, detail, ...extra });

/** Play a Desperate Measure (it's gone for the rest of the game). */
export function spendMeasure(s: MatchState, ctx: Ctx, c: Coach, m: Measure, detail: string, player?: string) {
    const X = s.extras![c];
    X.measures.splice(X.measures.indexOf(m), 1);
    say(ctx, c, m, detail, { ...(player ? { player } : {}), good: true });
}

/** Apothecaries left: the team's own (once a game), wandering apothecaries, a Plague Doctor. */
export function apothecariesLeft(s: MatchState, c: Coach): number {
    const X = s.extras?.[c];
    return (s.teams[c].apothecary && !s.apothecaryUsed[c] ? 1 : 0) + (X?.wandering ?? 0) + (X?.plagueDoctor ? 1 : 0);
}
/** Use one, the team's own first. Returns who it was, for the log ('' for the team's own). */
export function spendApothecary(s: MatchState, c: Coach): string {
    const X = s.extras?.[c];
    if (s.teams[c].apothecary && !s.apothecaryUsed[c]) { s.apothecaryUsed[c] = true; return ''; }
    if (X?.wandering) { X.wandering -= 1; return 'a Wandering Apothecary'; }
    if (X?.plagueDoctor) { X.plagueDoctor = false; return 'the Plague Doctor'; }
    s.apothecaryUsed[c] = true;
    return '';
}

// ── the start of the match ───────────────────────────────────────────────

const pick = <T>(s: MatchState, ctx: Ctx, xs: T[]): T | undefined => (xs.length ? xs[roll(s, ctx, xs.length) - 1] : undefined);
const d3 = (s: MatchState, ctx: Ctx) => Math.ceil(roll(s, ctx) / 2);
const teamOf = (s: MatchState, c: Coach) => Object.values(s.players).filter(p => p.team === c);

/** Riotous Rookies: 2D3+1 more journeymen, after the team has been made up to the number on the pitch. */
function riotousRookies(s: MatchState, ctx: Ctx, c: Coach, j: PlayerDef) {
    const n = d3(s, ctx) + d3(s, ctx) + 1;
    const start = teamOf(s, c).length;
    const loner = rulesOf(s).journeymanLoner ?? 4;
    for (let k = 0; k < n; k++) {
        const id = `${c[0]}${start + k + 1}`;
        s.players[id] = {
            id, team: c, name: `Rookie ${k + 1}`, position: j.position, ma: j.ma, st: j.st, ag: j.ag, pa: j.pa, av: j.av,
            skills: [...(j.skills ?? []).filter(x => x !== 'Loner'), 'Loner'], loner, journeyman: true, mercenary: true,
            at: null, state: 'reserve', slot: null, acted: false, moveUsed: 0, stunnedThisTurn: false, usedThisTurn: [],
            distracted: false, usedPro: false, playedThisDrive: false,
        };
    }
    say(ctx, c, 'Riotous Rookies', `${n} rookies sign on for the game.`, { good: true });
}

function applyPrayer(s: MatchState, ctx: Ctx, c: Coach, pr: Prayer, queue: PregameChoice[]): string {
    const mine = teamOf(s, c), theirs = teamOf(s, other(c));
    let detail = '';
    switch (pr) {
        case 'Stiletto': {
            const p = pick(s, ctx, mine);
            if (p && !has(p, 'Stab')) p.skills.push('Stab');
            detail = p ? `${p.name} gains Stab for the game.` : '';
            break;
        }
        case 'Blessing of Nuffle': {
            const p = pick(s, ctx, mine);
            if (p && !has(p, 'Pro')) p.skills.push('Pro');
            detail = p ? `${p.name} gains Pro for the game.` : '';
            break;
        }
        case 'Bad Habits': {
            const n = d3(s, ctx), pool = [...theirs], hit: string[] = [];
            for (let i = 0; i < n && pool.length; i++) {
                const p = pool.splice(roll(s, ctx, pool.length) - 1, 1)[0]!;
                if (!has(p, 'Loner')) { p.skills.push('Loner'); p.loner = 2; }
                hit.push(p.name);
            }
            detail = `${hit.join(', ')} gain${hit.length === 1 ? 's' : ''} Loner (2+).`;
            break;
        }
        case 'Greasy Cleats': {
            const p = pick(s, ctx, theirs);
            if (p) p.ma = Math.max(1, p.ma - 1);
            detail = p ? `${p.name} loses 1 MA for the game.` : '';
            break;
        }
        case 'Iron Man': case 'Knuckle Dusters':
            queue.push({ coach: c, what: pr });
            detail = pr === 'Iron Man' ? 'One player of thy choice gets +1 AV.' : 'One player of thy choice gets Mighty Blow.';
            break;
        case 'Intensive Training': {
            const p = pick(s, ctx, mine);
            if (p) queue.push({ coach: c, what: pr, player: p.id });
            detail = p ? `${p.name} learns a skill of thy choice.` : '';
            break;
        }
        case 'Throw a Rock': s.extras![c].rock = true; detail = 'Once, at the start of a turn: a rock at a random opponent (4+ he goes down).'; break;
        case 'Treacherous Trapdoor': detail = 'The trapdoors creak open: a player who steps on one falls through on a 1.'; break;
        case 'Friends with the Ref': detail = 'Arguing the call works on a 5 or 6.'; break;
        case 'Moles Under the Pitch': detail = 'Their players are −1 to Rush.'; break;
        case 'Under Scrutiny': detail = 'Their fouls that break armour get the fouler sent off.'; break;
        default: detail = 'Star Player Points only: the app does not keep them yet.';
    }
    say(ctx, c, `Prayer: ${pr}`, detail, { good: true });
    return detail;
}

/**
 * Set up each team's inducements and roll what is rolled before the toss (Riotous Rookies, Prayers to Nuffle, Desperate
 * Measures). Returns the choices the coaches have to make before the toss.
 */
export function startInducements(s: MatchState, ctx: Ctx, setup: MatchSetup): PregameChoice[] {
    const sides: Coach[] = ['home', 'away'];
    const any = sides.some(c => Object.values(setup[c].inducements ?? {}).some(n => (Array.isArray(n) ? n.length : n ?? 0) > 0));
    if (!any) return [];
    const queue: PregameChoice[] = [];
    s.extras = { home: blank(), away: blank() };
    for (const c of sides) {
        const I = setup[c].inducements ?? {}, X = s.extras[c];
        X.kegs = (I.kegs ?? 0) + (I.bugman ? 1 : 0);
        X.bugman = !!I.bugman;
        X.mascot = !!I.mascot; X.mascotLeft = !!I.mascot;
        X.weatherMage = !!I.weatherMage;
        X.wizard = I.wizard ?? 0;
        X.wandering = I.wanderingApothecaries ?? 0;
        X.mortuary = !!I.mortuaryAssistant; X.plagueDoctor = !!I.plagueDoctor;
        X.chef = !!I.chef; X.biasedRef = !!I.biasedReferee;
        if (I.riotousRookies && setup[c].journeyman) riotousRookies(s, ctx, c, setup[c].journeyman!);
    }
    for (const c of sides) {
        const I = setup[c].inducements ?? {}, X = s.extras[c];
        const table = rulesOf(s).id === 'bb11' ? PRAYERS_D16 : PRAYERS_D8;
        const rolls: NuffleRoll[] = [];
        // debug: the Prayers asked for (those on this format's table, once each), no dice
        const pickedP = I.debugPrayers?.filter((p, k, a) => table.includes(p) && a.indexOf(p) === k);
        for (let i = 0; i < (pickedP ? pickedP.length : Math.min(I.prayers ?? 0, table.length)); i++) {
            const results: string[] = [];
            let pr: Prayer;
            if (pickedP) results.push(pr = pickedP[i]!);
            else do { pr = table[roll(s, ctx, table.length) - 1]!; results.push(pr); } while (X.prayers.includes(pr));   // duplicates are re-rolled
            X.prayers.push(pr);
            rolls.push({ table: 'prayer', results, detail: applyPrayer(s, ctx, c, pr, queue) });
        }
        const scrolled = () => X.wizard > (I.wizard ?? 0);
        const pickedM = I.debugMeasures?.filter((m, k, a) => MEASURES.includes(m) && a.indexOf(m) === k);
        for (let i = 0; i < (pickedM ? pickedM.length : Math.min(I.desperateMeasures ?? 0, MEASURES.length)); i++) {
            const results: string[] = [];
            let m: Measure;
            if (pickedM) results.push(m = pickedM[i]!);
            else do { m = MEASURES[roll(s, ctx, 8) - 1]!; results.push(m); } while (X.measures.includes(m) || (m === 'Magic Scroll' && scrolled()));
            if (m === 'Magic Scroll') {
                X.wizard += 1;
                say(ctx, c, `Desperate Measure: ${m}`, 'A free Sports-Wizard for the game.', { good: true });
                rolls.push({ table: 'measure', results, detail: 'A free Sports-Wizard for the game.' });
                continue;
            }
            X.measures.push(m);
            if (m === 'Hangover') queue.push({ coach: c, what: 'Hangover' });
            say(ctx, c, `Desperate Measure: ${m}`, MEASURE_TEXT[m], { good: true });
            rolls.push({ table: 'measure', results, detail: MEASURE_TEXT[m] });
        }
        if (rolls.length) X.rolls = rolls;
    }
    return queue;
}

export const MEASURE_TEXT: Record<Measure, string> = {
    'You Dope!': 'Once, after set-up: +1 ST or AG for one player for the game (a 1–2 at the end of each drive they play and they pass out).',
    'Razzle-dazzle': 'Once: a player who has just Blocked may take a Move action too, or one who has just moved may Block.',
    'Hangover': 'One of their players misses the first drive.',
    'Grudge Match': 'Once: a Foul, even if the team has fouled already this turn, that cannot get the fouler sent off.',
    'Set Piece': 'Once: a Pass that is accurate on a 2+ and caught on a 2+.',
    'Sports Espionage': 'Once, after a turnover: two more team re-rolls.',
    'Discarded Banana Skin': 'Once: an opponent who steps next to one of thy players slips over (Placed Prone, their action ends).',
    'Magic Scroll': 'A free Sports-Wizard.',
};

export const blank = (): TeamExtras => ({
    prayers: [], measures: [], kegs: 0, mascot: false, mascotLeft: false, weatherMage: false, wizard: 0, wandering: 0,
    mortuary: false, plagueDoctor: false, chef: false, biasedRef: false, bugman: false, rock: false,
});

/** Before the toss: whoever has a Prayer or Desperate Measure to place picks the player (or the skill). */
export const Pregame: Proc<PregameFrame> = {
    step(s, f, ctx) {
        while (f.queue.length && !pregameOptions(s, f.queue[0]!).length) f.queue.shift();
        if (f.queue.length) return 'await';
        popFrame(s, f);
        startToss(s, ctx);
        return 'go';
    },
    legal(s, f): Legal | null {
        const q = f.queue[0];
        return q ? { coach: q.coach, actions: pregameOptions(s, q) } : null;
    },
    handle(s, f, a, ctx) {
        const q = f.queue.shift()!;
        if (a.t === 'chooseSkill') {
            const p = s.players[q.player!]!;
            p.skills.push(a.skill);
            say(ctx, q.coach, 'Prayer: Intensive Training', `${p.name} learns ${a.skill}.`, { player: p.id, good: true });
            return;
        }
        if (a.t !== 'choosePlayer') return;
        const p = s.players[a.player]!;
        if (q.what === 'Iron Man') { p.av = Math.min(11, p.av + 1); say(ctx, q.coach, 'Prayer: Iron Man', `${p.name}: AV ${p.av}+ for the game.`, { player: p.id, good: true }); }
        if (q.what === 'Knuckle Dusters') { p.skills.push('Mighty Blow'); say(ctx, q.coach, 'Prayer: Knuckle Dusters', `${p.name} gains Mighty Blow.`, { player: p.id, good: true }); }
        if (q.what === 'Hangover') {
            p.hangover = true;
            spendMeasure(s, ctx, q.coach, 'Hangover', `${p.name} is in no state to play the first drive.`, p.id);
        }
    },
};

function pregameOptions(s: MatchState, q: PregameChoice): Action[] {
    if (q.what === 'Intensive Training') {
        const p = s.players[q.player!];
        return p ? TRAINING_SKILLS.filter(k => !has(p, k)).map(skill => ({ t: 'chooseSkill', skill }) as Action) : [];
    }
    const team = teamOf(s, q.what === 'Hangover' ? other(q.coach) : q.coach)
        .filter(p => (q.what === 'Iron Man' ? p.av < 11 : q.what === 'Knuckle Dusters' ? !has(p, 'Mighty Blow') : true));
    return team.map(p => ({ t: 'choosePlayer', player: p.id }) as Action);
}

// ── halves and drives ────────────────────────────────────────────────────

/** The start of each half (the team re-rolls have just been reset): the Mascot's re-roll is back, the Chef cooks. */
export function startHalf(s: MatchState, ctx: Ctx) {
    if (!s.extras) return;
    for (const c of ['home', 'away'] as Coach[]) {
        const X = s.extras[c];
        X.mascotLeft = X.mascot;
        if (!X.chef) continue;
        const dice = [roll(s, ctx), roll(s, ctx), roll(s, ctx)];
        const n = dice.filter(d => d >= 4).length;
        const taken = Math.min(n, s.rerolls[other(c)]);
        s.rerolls[c] += n;
        s.rerolls[other(c)] -= taken;
        say(ctx, c, 'Halfling Master Chef', `${dice.join(', ')}: ${n ? `${n} re-roll${n === 1 ? '' : 's'} for the half${taken ? `, ${taken} taken from ${s.teams[other(c)].name}` : ''}` : 'nothing comes of it'}.`, { good: n > 0 });
    }
}

/** The end of a drive: frogs turn back, the doped may pass out, last drive's hangovers clear. */
export function endOfDrive(s: MatchState, ctx: Ctx, first: boolean) {
    for (const p of Object.values(s.players)) {
        if (p.frog) { Object.assign(p, p.frog); delete p.frog; }
        if (!first) delete p.hangover;
        if (p.doped && p.playedThisDrive && p.state !== 'ko' && p.state !== 'cas' && p.state !== 'sentOff') {
            const d = roll(s, ctx);
            if (d <= 2) { p.at = null; p.state = 'ko'; p.passedOut = true; }
            say(ctx, p.team, 'You Dope!', `${p.name} ${d <= 2 ? `passes out (${d}): KO'd` : `holds it together (${d})`}.`, { player: p.id, good: d > 2 });
        }
    }
}

/** Before the kick: does this coach have Dwarven Wisdom or You Dope! to use? */
const preKickOptions = (s: MatchState, c: Coach) => !!s.extras?.[c] && (s.extras[c].bugman || hasMeasure(s, c, 'You Dope!'));
export const needsPreKick = (s: MatchState) => preKickOptions(s, 'home') || preKickOptions(s, 'away');

export const PreKick: Proc<PreKickFrame> = {
    step(s, f) {
        while (f.order.length && !preKickOptions(s, f.order[0]!)) f.order.shift();
        if (f.order.length) return 'await';
        popFrame(s, f);
        return 'go';
    },
    legal(s, f) {
        const c = f.order[0]!;
        const actions: Action[] = [];
        if (s.extras![c].bugman) actions.push({ t: 'bugman' });
        if (hasMeasure(s, c, 'You Dope!'))
            for (const p of teamOf(s, c)) if (p.at && isStanding(p)) {
                actions.push({ t: 'youDope', player: p.id, stat: 'st' });
                if (p.ag > 1) actions.push({ t: 'youDope', player: p.id, stat: 'ag' });
            }
        actions.push({ t: 'preKickDone' });
        return { coach: c, actions };
    },
    handle(s, f, a, ctx) {
        const c = f.order[0]!;
        if (a.t === 'preKickDone') { f.order.shift(); return; }
        if (a.t === 'bugman') {
            s.extras![c].bugman = false;
            const n = d3(s, ctx);
            say(ctx, c, "Josef Bugman's Dwarven Wisdom", `${s.teams[c].name} may set up ${n} player${n === 1 ? '' : 's'} again.`, { good: true });
            pushFrame(s, { kind: 'setup', coach: c, mode: 'solidDefence', limit: n, moved: [] });
            return;
        }
        if (a.t === 'youDope') {
            const p = s.players[a.player]!;
            p.doped = true;
            if (a.stat === 'st') p.st += 1; else p.ag = Math.max(1, p.ag - 1);
            spendMeasure(s, ctx, c, 'You Dope!', `${p.name}: +1 ${a.stat.toUpperCase()} for the game.`, p.id);
        }
    },
};

// ── offers: Sports Espionage, Discarded Banana Skin ──────────────────────

export const Offer: Proc<OfferFrame> = {
    step: () => 'await',
    legal: (_s, f) => ({ coach: f.coach, actions: [{ t: 'measure', use: true }, { t: 'measure', use: false }] }),
    handle(s, f, a, ctx) {
        if (a.t !== 'measure') return;
        popFrame(s, f);
        if (!a.use) return;
        if (f.what === 'Sports Espionage') {
            s.rerolls[f.coach] += 2;
            spendMeasure(s, ctx, f.coach, f.what, 'Two more team re-rolls for the half.');
            return;
        }
        const p = s.players[f.playerId!]!;
        p.state = 'prone';
        spendMeasure(s, ctx, f.coach, f.what, `${p.name} slips on a banana skin and goes down.`, p.id);
    },
};

/** Discarded Banana Skin: this mover has just stepped into the tackle zone of an opposing player (one that didn't mark him before). */
export function bananaFor(s: MatchState, mover: Player, from: Sq): Coach | null {
    const c = other(mover.team);
    if (!hasMeasure(s, c, 'Discarded Banana Skin') || !mover.at) return null;
    const near = (q: Sq, e: Player) => Math.max(Math.abs(e.at!.x - q.x), Math.abs(e.at!.y - q.y)) === 1;
    const fresh = teamOf(s, c).some(e => isStanding(e) && !e.distracted && near(mover.at!, e) && !near(from, e));
    return fresh ? c : null;
}

// ── the start of a turn: Weather Mage, Throw a Rock, the Sports-Wizard ───

/** At the start of his turn, before anyone acts (not a Charge!). */
export function turnStartActions(s: MatchState, f: TurnFrame): Action[] {
    const X = s.extras?.[f.coach];
    if (!X || f.charge !== undefined || s.turnover || teamOf(s, f.coach).some(p => p.acted)) return [];
    const out: Action[] = [];
    if (X.weatherMage) out.push({ t: 'weatherMage' });
    if (X.rock && teamOf(s, other(f.coach)).some(p => p.at)) out.push({ t: 'throwRock' });
    if (X.wizard > 0) {
        const R = rulesOf(s);
        for (let x = 0; x < R.cols; x++) for (let y = 0; y < R.rows; y++) out.push({ t: 'fireball', at: { x, y } });
        for (const p of Object.values(s.players)) if (p.at && !p.frog) out.push({ t: 'zap', target: p.id });
    }
    return out;
}

const WEATHER: Record<number, Weather> = { 2: 'Sweltering Heat', 3: 'Very Sunny', 11: 'Pouring Rain', 12: 'Blizzard' };
export const weatherFor = (total: number): Weather => WEATHER[Math.max(2, Math.min(12, total))] ?? 'Perfect Conditions';

/** Turn-level inducement actions. Returns false if the action isn't one of them. */
export function handleTurnStart(s: MatchState, f: TurnFrame, a: Action, ctx: Ctx): boolean {
    const c = f.coach, X = s.extras?.[c];
    if (!X) return false;
    if (a.t === 'weatherMage') {
        X.weatherMage = false;
        pushFrame(s, { kind: 'mage', coach: c, dice: [roll(s, ctx), roll(s, ctx)] });
        return true;
    }
    if (a.t === 'throwRock') {
        X.rock = false;
        const p = pick(s, ctx, teamOf(s, other(c)).filter(q => q.at));
        if (!p) return true;
        const d = roll(s, ctx);
        const down = d >= 4 && isStanding(p);
        say(ctx, c, 'Prayer: Throw a Rock', `A rock flies at ${p.name} (${d}): ${down ? 'down he goes!' : d >= 4 ? 'he is already down.' : 'it misses.'}`, { player: p.id, good: down });
        if (down) pushFrame(s, { kind: 'knockDown', playerId: p.id, byId: null, phase: 'start', quiet: true });
        return true;
    }
    if (a.t === 'fireball') {
        X.wizard -= 1;
        const hit: Player[] = [], parts: string[] = [];
        for (const p of Object.values(s.players)) {
            if (!p.at || Math.max(Math.abs(p.at.x - a.at.x), Math.abs(p.at.y - a.at.y)) > 1) continue;
            const d = roll(s, ctx);
            parts.push(`${p.name} ${d}`);
            if (d >= 4) hit.push(p);
        }
        say(ctx, c, 'Sports-Wizard: Fireball!', parts.length ? `${parts.join(', ')}: ${hit.length ? `${hit.map(p => p.name).join(', ')} hit` : 'all dodge it'}.` : 'It scorches empty turf.', { good: hit.length > 0 });
        for (const p of [...hit].reverse()) {
            // standing: Knocked Down, +1 to the armour roll; already down: an armour roll at +1 (as a foul, with no fouler)
            if (p.state === 'standing') pushFrame(s, { kind: 'knockDown', playerId: p.id, byId: null, phase: 'start', quiet: true, armourMod: 1 });
            else pushFrame(s, { kind: 'knockDown', playerId: p.id, byId: null, phase: 'start', quiet: true, foul: true, armourMod: 1 });
        }
        return true;
    }
    if (a.t === 'zap') {
        X.wizard -= 1;
        const p = s.players[a.target]!;
        const d = roll(s, ctx);
        const frog = d === 6 || (d !== 1 && d >= p.st);
        say(ctx, c, 'Sports-Wizard: Zap!', `${p.name} (ST ${p.st}) rolls ${d}: ${frog ? 'RIBBIT — a frog until the end of the drive!' : 'the spell fizzles.'}`, { player: p.id, good: frog });
        if (!frog) return true;
        p.frog = { ma: p.ma, st: p.st, ag: p.ag, pa: p.pa, av: p.av, skills: [...p.skills] };
        Object.assign(p, { ma: 5, st: 1, ag: 2, pa: null, av: 5, skills: ['Dodge', 'Leap', 'No Ball', 'Stunty', 'Titchy', 'Very Long Legs'] });
        if (s.ball.carrier === p.id) {
            s.ball.carrier = null;
            pushFrame(s, { kind: 'bounce', from: { ...p.at! }, phase: 'start', catcherId: null, throwIn: false });
        }
        return true;
    }
    return false;
}

export const Mage: Proc<MageFrame> = {
    step: () => 'await',
    legal: (_s, f) => ({ coach: f.coach, actions: [-2, -1, 0, 1, 2].map(mod => ({ t: 'weatherMod', mod }) as Action) }),
    handle(s, f, a, ctx) {
        if (a.t !== 'weatherMod') return;
        popFrame(s, f);
        const total = f.dice[0] + f.dice[1] + a.mod;
        const prev = s.weather;
        s.weather = weatherFor(total);
        say(ctx, f.coach, 'Weather Mage', `${f.dice[0]}+${f.dice[1]}${a.mod ? (a.mod > 0 ? `+${a.mod}` : `${a.mod}`) : ''}: ${prev ?? 'the weather'} turns to ${s.weather}.`, { good: true });
        ctx.events.push({ e: 'weather', weather: s.weather });
    },
};
