// A replay must show the match as it was played: the same states, whichever way one jumps to them.
import { describe, expect, it } from 'vitest';
import { apply, awaiting, newMatch, RULES_VERSION, viewFor, type Action, type Coach, type MatchSetup, type MatchState } from '@bb/rules';
import { Bot } from '@bb/ai';
import { rosterByKey, toTeamDef, type MatchSummary } from '@bb/shared';
import { develop } from '../src/Replay';

const rosters = { home: rosterByKey('orcs')!, away: rosterByKey('humans')! };
const setup: MatchSetup = { seed: 'replay-1', home: toTeamDef(rosters.home), away: toTeamDef(rosters.away), ruleset: 'bb7', rules: RULES_VERSION };
const log: { coach: Coach; action: Action }[] = [];
const states: MatchState[] = [newMatch(setup).state];
const bots = { home: new Bot('home', 3), away: new Bot('away', 4) };
for (let s = states[0]!; s.status !== 'over';) {
    const coach = awaiting(s)!.coach, action = bots[coach].decide(viewFor(s, coach) as MatchState);
    log.push({ coach, action });
    s = apply(s, coach, action).state;
    states.push(s);
}
const end = states[states.length - 1]!;
const rec = { setup, rosters, log, gameId: null, summary: { score: [end.score.home, end.score.away], status: 'over' } as unknown as MatchSummary };

describe('a replay', () => {
    const f = develop(rec);
    it('gives every position as it was', () => {
        expect(f.trouble).toBeNull();
        expect(f.length).toBe(log.length);
        for (const at of [0, 1, 15, 16, 17, 100, 33, f.length - 1, f.length]) expect(f.state(at)).toEqual(states[at]);
    });
    it('marks each touchdown where it was scored, and leads in to it from before', () => {
        const tds = f.marks.filter(m => m.kind === 'td');
        expect(tds).toHaveLength(end.score.home + end.score.away);
        for (const m of tds) {
            const sum = (s: MatchState) => s.score.home + s.score.away;
            expect(sum(states[m.at]!)).toBe(sum(states[m.at - 1]!) + 1);
        }
        const evs = f.events.flat();
        evs.forEach((e, i) => { if (e.e !== 'touchdown') return; const at = f.playOf(i); const m = tds.find(t => t.from === at)!; expect(at).toBeLessThan(m.at); expect(f.turns).toContain(at); });
        expect(f.marks.some(m => m.kind === 'half')).toBe(true);
    });
    it('says so when it no longer follows the match that was played', () => {
        expect(develop({ ...rec, summary: { ...rec.summary, score: [end.score.home + 1, end.score.away] } }).trouble).toMatch(/rules have changed/);
        const cut = develop({ ...rec, log: [...log.slice(0, 50), { coach: 'home', action: { t: 'bite', target: 'zz' } as Action }, ...log.slice(50)] });
        expect(cut.trouble).toMatch(/up to here/);
        expect(cut.length).toBe(50);
    });
});
