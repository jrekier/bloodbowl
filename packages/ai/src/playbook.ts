// Playbooks: how a team likes to play. A playbook is a handful of numbers (how
// much risk to take, how keen to blitz, cage or spread, how many receivers, how
// dirty) plus formations for attack and defence. The bot reads a team's make-up
// (strength, speed, Block, Dodge, big guys) to pick one, then adjusts it for the
// opponent. The numbers are meant to be tuned by self-play (test/tune.ts).

import { has, type Coach, type MatchState, type Player } from '@bb/rules';

export interface Style {
    /** Go for the line when the route succeeds this often (with a re-roll). */
    scoreMin: number;
    handoffMin: number;
    passScoreMin: number;
    /** Pass up the pitch to an open man when it's caught this often. */
    passForwardMin: number;
    /** A "safe" block: the attacker goes down at most this often… */
    safeAttDown: number;
    /** …and the defender at least this often. */
    safeDefDown: number;
    pickupMin: number;
    /** Blitz when the blitz scores this much (stay up + knock down + fumble). */
    blitzMin: number;
    /** Risky blocks: only when the defender falls this much more often than the attacker. */
    riskyMargin: number;
    /** Routes: the carrier walks only routes this safe; everyone else only these. */
    carrierSafe: number;
    supportSafe: number;
    /** Free players keep out of tackle zones when we have the ball (agile teams), 0 = don't care. */
    contactAvoid: number;
    /** Players sent long when we have the ball. */
    receivers: number;
    /** How much the cage matters next to screening ahead. */
    cageWeight: number;
    /** 0 = never foul, 1 = eager. */
    foulAppetite: number;
}

export type Role = 'line' | 'wide' | 'mid' | 'handler' | 'safety' | 'receiver';
/** x across the pitch, d rows back from our line of scrimmage (0 = on the line). */
export interface Slot { x: number; d: number; role: Role }
export interface Playbook { name: 'Bash' | 'Agile' | 'Balanced'; style: Style; attack: Slot[]; defence: Slot[] }

const BALANCED: Style = {
    scoreMin: 0.7, handoffMin: 0.5, passScoreMin: 0.45, passForwardMin: 0.55, safeAttDown: 0.06, safeDefDown: 0.3,
    pickupMin: 0.33, blitzMin: 1.25, riskyMargin: 0.05, carrierSafe: 0.92, supportSafe: 0.97, contactAvoid: 0,
    receivers: 2, cageWeight: 1, foulAppetite: 0.2,
};

const L = (x: number): Slot => ({ x, d: 0, role: 'line' });

export const PLAYBOOKS: Record<Playbook['name'], Playbook> = {
    Bash: {
        name: 'Bash',
        style: { ...BALANCED, blitzMin: 1.1, riskyMargin: 0, safeAttDown: 0.08, receivers: 1, cageWeight: 1.5, foulAppetite: 0.3, passForwardMin: 0.7 },
        // a wall in the middle, a tight pocket behind it
        attack: [L(4), L(5), L(6), { x: 3, d: 1, role: 'mid' }, { x: 7, d: 1, role: 'mid' }, { x: 5, d: 2, role: 'mid' }, { x: 5, d: 5, role: 'handler' }],
        defence: [L(4), L(5), L(6), { x: 2, d: 1, role: 'mid' }, { x: 8, d: 1, role: 'mid' }, { x: 5, d: 2, role: 'mid' }, { x: 5, d: 5, role: 'safety' }],
    },
    Agile: {
        name: 'Agile',
        style: { ...BALANCED, blitzMin: 1.4, riskyMargin: 0.15, safeAttDown: 0.04, contactAvoid: 1, receivers: 2, cageWeight: 0.6, foulAppetite: 0.1, passForwardMin: 0.5, handoffMin: 0.45 },
        // spread wide, receivers in the wide zones, the ball handler deep
        attack: [L(4), L(5), L(6), { x: 1, d: 3, role: 'receiver' }, { x: 9, d: 3, role: 'receiver' }, { x: 5, d: 2, role: 'mid' }, { x: 5, d: 5, role: 'handler' }],
        defence: [L(3), L(5), L(7), { x: 1, d: 2, role: 'wide' }, { x: 9, d: 2, role: 'wide' }, { x: 5, d: 2, role: 'mid' }, { x: 5, d: 5, role: 'safety' }],
    },
    Balanced: {
        name: 'Balanced',
        // self-play tuned (test/tune.ts, confirmed on fresh seeds): support players take no risky routes, go for the line only on 80%+, no fouls
        style: { ...BALANCED, supportSafe: 1, scoreMin: 0.8, foulAppetite: 0 },
        attack: [L(3), L(5), L(7), { x: 2, d: 2, role: 'wide' }, { x: 8, d: 2, role: 'wide' }, { x: 5, d: 2, role: 'mid' }, { x: 5, d: 5, role: 'handler' }],
        defence: [L(3), L(5), L(7), { x: 1, d: 2, role: 'wide' }, { x: 9, d: 2, role: 'wide' }, { x: 5, d: 2, role: 'mid' }, { x: 5, d: 4, role: 'safety' }],
    },
};

export interface Makeup { st: number; ma: number; ag: number; block: number; dodge: number; tackle: number; bigGuys: number; bash: number }

/** What a team is made of (from its whole roster, on the pitch or not). */
export function makeup(s: MatchState, team: Coach): Makeup {
    const ps = Object.values(s.players).filter(p => p.team === team);
    const avg = (f: (p: Player) => number) => (ps.length ? ps.reduce((a, p) => a + f(p), 0) / ps.length : 0);
    const share = (k: string) => avg(p => (has(p, k) ? 1 : 0));
    const st = avg(p => p.st), ma = avg(p => p.ma), ag = avg(p => 7 - p.ag);
    const block = share('Block'), dodge = share('Dodge'), bigGuys = avg(p => (p.st >= 5 ? 1 : 0));
    const bash = st * 2 + block * 2 + share('Mighty Blow') + bigGuys * 2 - dodge * 2 - (ma - 6) - (ag - 3);
    return { st, ma, ag, block, dodge, tackle: share('Tackle'), bigGuys, bash };
}

/** The playbook for this team, adjusted for this opponent. */
export function playbookFor(s: MatchState, me: Coach, overrides: Partial<Record<Playbook['name'], Partial<Style>>> = {}): Playbook {
    const mine = makeup(s, me), theirs = makeup(s, me === 'home' ? 'away' : 'home');
    const name: Playbook['name'] = mine.bash > 6.3 ? 'Bash' : mine.bash < 4.6 ? 'Agile' : 'Balanced';
    const base = PLAYBOOKS[name];
    const style: Style = { ...base.style, ...overrides[name] };
    // matchups
    if (theirs.bash - mine.bash > 1.5) {
        // they hit harder: fewer coin-flip blocks, keep out of reach, move the ball rather than grind
        style.riskyMargin += 0.1; style.contactAvoid = Math.max(style.contactAvoid, 0.5); style.passForwardMin -= 0.05;
    }
    if (mine.bash - theirs.bash > 1.5) {
        // we hit harder: get stuck in
        style.blitzMin -= 0.1; style.riskyMargin = Math.max(0, style.riskyMargin - 0.05); style.foulAppetite = Math.min(1, style.foulAppetite + 0.1);
    }
    if (theirs.ma - mine.ma > 1) {
        // they're quicker: a deeper safety, mark their runners (fewer receivers of our own)
        style.receivers = Math.max(1, style.receivers - 1);
    }
    return { ...base, style };
}

/** How well a player suits a role in a formation. */
export function roleScore(p: Player, role: Role): number {
    const sk = (k: string) => (has(p, k) ? 1 : 0);
    const ag = 7 - p.ag, pa = p.pa ? 7 - p.pa : 0;
    switch (role) {
        case 'line': return p.st * 3 + sk('Block') * 2 + sk('Stand Firm') + sk('Guard') + (12 - p.av) * -0.3 - sk('Catch') * 3 - p.ma * 0.2 - sk('Sure Hands') * 2;
        case 'wide': case 'receiver': return p.ma * 1.5 + sk('Catch') * 3 + sk('Dodge') + ag - p.st * 0.3;
        case 'handler': return sk('Sure Hands') * 3 + ag * 1.5 + pa + sk('Pass') * 2 - (p.st >= 5 ? 5 : 0) - sk('No Ball') * 20;
        case 'safety': return p.ma + ag + sk('Tackle') + sk('Block') - (p.st >= 5 ? 3 : 0);
        case 'mid': return p.st + p.ma * 0.5 + sk('Block') + sk('Tackle') * 0.5;
    }
}
