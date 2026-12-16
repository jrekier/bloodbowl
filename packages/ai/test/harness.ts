// Plays whole games for tests and measurements.
import { apply, awaiting, legalActions, newMatch, other, rulesOf, viewFor, type Action, type Coach, type MatchSetup, type MatchState, type RulesetId, type TeamDef } from '@bb/rules';
import dwarfs from '../../shared/src/teams/team-dwarfs.json';
import humans from '../../shared/src/teams/team-humans.json';
import nobility from '../../shared/src/teams/team-imperialnobility.json';
import orcs from '../../shared/src/teams/team-orcs.json';
import skaven from '../../shared/src/teams/team-skaven.json';
import { Bot } from '../src/index.js';

type Raw = { name: string; rerolls: number; apothecary?: boolean; players: { name: string; pos: string; ma: number; st: number; ag: number; pa: number | null; av: number; skills: string[] }[] };
export const def = (t: Raw): TeamDef => ({
    name: t.name, rerolls: t.rerolls, apothecary: !!t.apothecary,
    players: t.players.map(p => ({ name: p.name, position: p.pos, ma: p.ma, st: p.st, ag: p.ag, pa: p.pa ?? null, av: p.av, skills: p.skills })),
});
export const TEAMS = [humans, orcs, dwarfs, skaven, nobility] as unknown as Raw[];
import cDwarfs from '../../shared/src/teams/classic/team-dwarfs.json';
import cHumans from '../../shared/src/teams/classic/team-humans.json';
import cNobility from '../../shared/src/teams/classic/team-imperialnobility.json';
import cOrcs from '../../shared/src/teams/classic/team-orcs.json';
import cSkaven from '../../shared/src/teams/classic/team-skaven.json';
/** The Classic (11-a-side) practice teams. */
export const CLASSIC_TEAMS = [cHumans, cOrcs, cDwarfs, cSkaven, cNobility] as unknown as Raw[];

export type Brain = { decide(s: MatchState): Action };
export const randomBrain = (me: Coach, seed: number): Brain => {
    let r = seed >>> 0 || 1;
    const rnd = () => (r = (Math.imul(r, 1664525) + 1013904223) >>> 0) / 2 ** 32;
    // random at every decision, except the set-up: the default formation (or it shuffles players forever)
    return { decide: s => {
        const a = legalActions(s, me);
        const setup = a.find(x => x.t === 'setupDone') ?? a.find(x => x.t === 'setupAuto');
        return setup ?? a[Math.floor(rnd() * a.length)]!;
    } };
};

export interface Stats {
    passes: number; completions: number; handoffs: number; turnsWithBall: number; escorted: number; caged: number; blocks: number; cas: number; fouls: number; sentOff: number;
    /** Own players pushed into the crowd; own standing players on a sideline at the end of own turns; turns counted. */
    crowdSurfed: number; onSideline: number; turns: number;
    /** Round our carrier at the end of our turns: team-mates on his corners, and straight beside him. */
    corners: number; sides: number;
    /** Open corners round our carrier at the end of our turns that one of theirs could reach and blitz from. */
    openThreat: number;
    /** Turns the most threatened corner was left open while a safer one was filled (the cage faced the wrong way). */
    badCorner: number;
    /** Turns we ended holding the ball and no longer had it when our next turn came (same half). */
    lostBall: number;
}
const zero = (): Stats => ({ passes: 0, completions: 0, handoffs: 0, turnsWithBall: 0, escorted: 0, caged: 0, blocks: 0, cas: 0, fouls: 0, sentOff: 0, crowdSurfed: 0, onSideline: 0, turns: 0, corners: 0, sides: 0, openThreat: 0, badCorner: 0, lostBall: 0 });
export interface Result { score: Record<Coach, number>; actions: number; finished: boolean; ms: number; stats: Record<Coach, Stats> }

export function playGame(seed: string, home: TeamDef, away: TeamDef, brains: Record<Coach, Brain>, cap = 30000, ruleset: RulesetId = 'bb7', rules?: number): Result {
    const t0 = performance.now();
    const setup: MatchSetup = { seed, home, away, ruleset, ...(rules ? { rules } : {}) };
    let { state } = newMatch(setup);
    let n = 0;
    const stats: Record<Coach, Stats> = { home: zero(), away: zero() };
    const held: Record<Coach, number> = { home: 0, away: 0 };          // the half in which we ended a turn holding the ball, 0 = not
    for (; n < cap && state.status === 'play'; n++) {
        const w = awaiting(state);
        if (!w) throw new Error('stuck: nobody to act');
        const a = brains[w.coach].decide(viewFor(state, w.coach) as MatchState);
        const r = apply(state, w.coach, a);
        let lastPasser: Coach | null = null;
        for (const e of r.events) {
            const team = (id: string) => r.state.players[id]?.team ?? state.players[id]!.team;
            if (e.e === 'pass') { lastPasser = team(e.player); stats[lastPasser].passes++; }
            if (e.e === 'catch' && lastPasser && team(e.player) === lastPasser) { stats[lastPasser].completions++; lastPasser = null; }
            if (e.e === 'handoff') stats[team(e.player)].handoffs++;
            if (e.e === 'blockDice') stats[team(e.att)].blocks++;
            if (e.e === 'foul') stats[team(e.player)].fouls++;
            if (e.e === 'sentOff') stats[team(e.player)].sentOff++;
            if (e.e === 'injury' && e.result === 'cas') stats[other(team(e.player))].cas++;
            if (e.e === 'injury' && e.crowd) stats[team(e.player)].crowdSurfed++;
            if (e.e === 'turnStart') {
                const c = r.state.ball.carrier ? r.state.players[r.state.ball.carrier] : null;
                if (held[e.coach] === e.half && c?.team !== e.coach) stats[e.coach].lostBall++;
                held[e.coach] = 0;
            }
            if (e.e === 'turnEnd') {
                const cols = rulesOf(state).cols;
                stats[e.coach].turns++;
                stats[e.coach].onSideline += Object.values(state.players).filter(q => q.team === e.coach && q.at && q.state === 'standing' && (q.at.x === 0 || q.at.x === cols - 1)).length;
                // how well the ball carrier is looked after at the end of his team's turn
                const c = state.ball.carrier ? state.players[state.ball.carrier] : null;
                if (c && c.team === e.coach && c.at) {
                    const friends = Object.values(state.players).filter(q => q.team === c.team && q.id !== c.id && q.at && q.state === 'standing'
                        && Math.max(Math.abs(q.at.x - c.at!.x), Math.abs(q.at.y - c.at!.y)) === 1).length;
                    stats[e.coach].turnsWithBall++;
                    held[e.coach] = state.half;
                    const ring: { threat: number; mine: boolean; open: boolean }[] = [];
                    for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
                        const q = { x: c.at.x + dx, y: c.at.y + dy };
                        if (q.x < 0 || q.y < 0 || q.x >= cols || q.y >= rulesOf(state).rows) continue;
                        const there = Object.values(state.players).find(o => o.at && o.at.x === q.x && o.at.y === q.y);
                        // closeness of their standing players: the nearer and the more of them, the more dangerous
                        const threat = Object.values(state.players).filter(o => o.team !== c.team && o.at && o.state === 'standing')
                            .reduce((a, o) => a + Math.max(0, o.ma + 2 - Math.max(Math.abs(o.at!.x - q.x), Math.abs(o.at!.y - q.y))), 0);
                        ring.push({ threat, mine: !!there && there.team === c.team && there.state === 'standing', open: !there });
                        if (!there && threat > 0) stats[e.coach].openThreat++;
                    }
                    const worst = ring.reduce<typeof ring[number] | null>((b, r) => (!b || r.threat > b.threat ? r : b), null);
                    if (worst?.open && ring.some(r => r.mine && r.threat < worst.threat)) stats[e.coach].badCorner++;
                    for (const q of Object.values(state.players)) {
                        if (q.team !== c.team || q.id === c.id || !q.at || q.state !== 'standing') continue;
                        const dx = Math.abs(q.at.x - c.at!.x), dy = Math.abs(q.at.y - c.at!.y);
                        if (dx === 1 && dy === 1) stats[e.coach].corners++;
                        else if (dx + dy === 1) stats[e.coach].sides++;
                    }
                    if (friends >= 2) stats[e.coach].escorted++;
                    if (friends >= 3) stats[e.coach].caged++;
                }
            }
        }
        state = r.state;
    }
    return { score: state.score, actions: n, finished: state.status === 'over', ms: performance.now() - t0, stats };
}

export const botBrain = (me: Coach, seed: number): Brain => new Bot(me, seed);
