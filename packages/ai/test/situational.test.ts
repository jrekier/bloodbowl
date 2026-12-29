// The computer coach reading the board and the clock: which corner of the cage to fill first, when to hold the ball
// rather than score, and how the score and the turns left bend its playbook.
import { describe, expect, it } from 'vitest';
import { apply, awaiting, newMatch, type MatchState, type Sq } from '@bb/rules';
import { setup } from '../../rules/test/fixtures.js';
import { ballExposure } from '../src/exposure.js';
import { adjustStyle, Bot, PLAYBOOKS, situation } from '../src/index.js';

/** Home to move (attacking row 0), only the listed players on the pitch, the ball with `carrier`. */
function scene(at: Record<string, Sq>, carrier: string, patch?: (s: MatchState) => void): MatchState {
    const { state } = newMatch(setup(), [1], { quickStart: true });
    for (const p of Object.values(state.players)) { p.at = at[p.id] ?? null; if (!p.at) p.state = 'reserve'; }
    state.ball = { ...state.ball, at: at[carrier]!, carrier };
    patch?.(state);
    return state;
}

/** Let the bot play home's turn out. */
function playTurn(s: MatchState) {
    const bot = new Bot('home', 1);
    const why: Record<string, string> = {};
    let touchdown = false;
    for (let n = 0; n < 500; n++) {
        const w = awaiting(s);
        if (!w || w.coach !== 'home') break;
        const r = apply(s, 'home', bot.decide(s));
        for (const [id, g] of (bot as unknown as { plans: Map<string, { why?: string; kind: string }> }).plans) why[id] = g.why ?? g.kind;
        s = r.state;
        if (r.events.some(e => e.e === 'touchdown')) { touchdown = true; break; }
        if (r.events.some(e => e.e === 'turnEnd')) break;
    }
    return { s, touchdown, why };
}

const at = (s: MatchState, q: Sq) => Object.values(s.players).find(p => p.at && p.at.x === q.x && p.at.y === q.y);

// Where our free players stand is judged by what they take off their chance to hit the carrier, not by whether they stand on
// a corner: until 27 Dec these three asked for a man on (6,9), the corner facing them, which leaves that chance where it was
// (they come round him) while other squares cut it (the user's report: corners filled that change nothing).
describe('looking after the carrier', () => {
    // our thrower holds the ball at (5,10), done for the turn; three of theirs up and to his right
    const guarded = (at2: Record<string, Sq>, patch: (s: MatchState) => void) => scene({
        h5: { x: 5, y: 10 }, a3: { x: 8, y: 7 }, a4: { x: 9, y: 8 }, a6: { x: 8, y: 6 }, ...at2,
    }, 'h5', st => { st.players.h5!.acted = true; st.players.h1!.ma = 5; patch(st); });
    const risk = (s: MatchState) => ballExposure(s, 'h5').p;
    const withCorner = (s: MatchState) => risk({ ...s, players: { ...s.players, h1: { ...s.players.h1!, at: { x: 6, y: 9 } } } });

    it('one man goes where he makes the carrier safer, which the corner facing them would not', () => {
        const s = guarded({ h1: { x: 5, y: 12 } }, () => {});
        const { s: after } = playTurn(s);
        expect(withCorner(s)).toBeCloseTo(risk(s), 2);
        expect(risk(after)).toBeLessThan(risk(s) - 0.2);
    });

    it('two men between them do much better', () => {
        const s = guarded({ h1: { x: 7, y: 12 }, h3: { x: 6, y: 8 } }, st => { st.players.h3!.ma = 5; st.players.h1!.skills = ['Guard', 'Block']; });
        const { s: after } = playTurn(s);
        expect(risk(after)).toBeLessThanOrEqual(0.3);
    });

    it('the deathroller goes hitting while a lineman looks after the ball', () => {
        const { s: after, why } = playTurn(guarded({ h3: { x: 7, y: 11 }, h1: { x: 4, y: 12 } }, st => {
            Object.assign(st.players.h3!, { position: 'Deathroller', ma: 5, st: 7, av: 11, skills: ['Break Tackle', 'Dirty Player', 'Juggernaut', 'Loner', 'Mighty Blow', 'No Ball', 'Secret Weapon', 'Stand Firm'] });
        }));
        expect(why.h3).toBe('blitz');
        expect(risk(after)).toBeLessThan(0.6);
    });
});

describe('a broken cage', () => {
    it('blitzes the man marking our carrier with a cage player, rather than everyone standing still', () => {
        // our carrier (not moved yet) with two corners on his left; one of theirs marks him from the open right side,
        // next to none of our corners, so only a blitz can reach him
        const s0 = scene({ h5: { x: 5, y: 10 }, h1: { x: 4, y: 9 }, h3: { x: 4, y: 11 }, a1: { x: 6, y: 10 } }, 'h5', st => {
            st.players.h1!.skills = ['Block']; st.players.h1!.ma = 5; st.players.h3!.ma = 5;
        });
        expect(new Bot('home', 1).decide(s0)).toMatchObject({ t: 'activate', player: 'h1', as: 'blitz' });
    });
});

describe('the ball before the blitz', () => {
    it('moves the carrier and sets the cage first, and blitzes after, so a fallen blitzer does not strand the ball', () => {
        // a lineman with the ball, free to walk up (theirs wait up the pitch, so no breakaway); our blitzer (Block) within
        // reach of one of theirs
        const s0 = scene({ h7: { x: 5, y: 14 }, h2: { x: 2, y: 11 }, a1: { x: 2, y: 8 }, a2: { x: 5, y: 4 }, a4: { x: 8, y: 5 } }, 'h7', st => { st.turn.home = 1; st.players.h2!.st = 4; });
        const bot = new Bot('home', 1);
        expect(bot.decide(s0)).not.toMatchObject({ as: 'blitz' });
        const { why } = playTurn(s0);
        expect(['blitz', 'cage']).toContain(why.h2);                        // blitzed (then stepped into the cage)
        expect(why.h7).toBe('advance');
    });
});

describe('the clock and the score', () => {
    // the carrier three rows out, unmarked, three team-mates round him, theirs far away
    const stall = (patch: (s: MatchState) => void) => scene({
        h5: { x: 5, y: 3 }, h1: { x: 4, y: 5 }, h3: { x: 5, y: 5 }, h6: { x: 6, y: 5 },
        a1: { x: 3, y: 15 }, a2: { x: 5, y: 15 }, a3: { x: 7, y: 15 },
    }, 'h5', st => { for (const id of ['h1', 'h3', 'h6']) st.players[id]!.ma = 5; patch(st); });

    it('holds the ball when it can walk in next turn and they are nowhere near', () => {
        const { s, touchdown } = playTurn(stall(st => { st.turn.home = 5; }));          // turn 5 of 6
        expect(touchdown).toBe(false);
        expect(s.ball.carrier).toBe('h5');
        expect(s.players.h5!.at!.y).toBeGreaterThan(0);
        expect(s.players.h5!.at!.y).toBeLessThan(3);                       // creeping up to the line, not sitting still
    });

    it('scores on the last turn of the half', () => {
        expect(playTurn(stall(st => { st.turn.home = 6; })).touchdown).toBe(true);
    });

    it('scores at once when two touchdowns down in the second half', () => {
        expect(playTurn(stall(st => { st.turn.home = 5; st.half = 2; st.score.away = 2; })).touchdown).toBe(true);
    });

    it('scores early in the half rather than sit on the ball for turns on end', () => {
        expect(playTurn(stall(st => { st.turn.home = 2; })).touchdown).toBe(true);
    });

    it('counts the turns left from the ruleset, not a fixed six', () => {
        const s = scene({ h5: { x: 5, y: 10 } }, 'h5', st => { st.turn.home = 3; });
        expect(situation(s, 'home')).toMatchObject({ turnsLeft: 4, gameTurnsLeft: 10, lastTurn: false, lead: 0 });
        s.turn.home = 6; s.half = 2; s.score.away = 1;
        expect(situation(s, 'home')).toMatchObject({ turnsLeft: 1, gameTurnsLeft: 1, lastTurn: true, lead: -1 });
        // on their turn, our next one is still to come
        s.active = 'away'; s.turn.home = 5;
        expect(situation(s, 'home').turnsLeft).toBe(1);
    });

    it('gambles when behind late, sits on a lead, and takes any block on the last turn', () => {
        const base = PLAYBOOKS.Balanced.style;
        const sit = { half: 2 as const, turnsLeft: 3, gameTurnsLeft: 3, lead: -1, lastTurn: false };
        const behind = adjustStyle(base, sit, true);
        expect(behind.scoreMin).toBeLessThan(base.scoreMin);
        expect(behind.blitzMin).toBeLessThan(base.blitzMin);
        const ahead = adjustStyle(base, { ...sit, lead: 1 }, true);
        expect(ahead.riskyMargin).toBeGreaterThan(base.riskyMargin);
        expect(ahead.passForwardMin).toBeGreaterThan(base.passForwardMin);
        const early = adjustStyle(base, { ...sit, half: 1, turnsLeft: 5, gameTurnsLeft: 11 }, true);
        expect(early).toEqual(base);
        const last = adjustStyle(base, { ...sit, turnsLeft: 1, gameTurnsLeft: 1, lastTurn: true, lead: 0 }, false);
        expect(last.riskyMargin).toBeLessThan(0);
        expect(last.foulAppetite).toBe(1);
    });
});

describe('breaking away', () => {
    // our catcher (MA 8) has the ball fourteen rows out; a team-mate by him; theirs are behind the play
    const breakaway = (patch: (s: MatchState) => void) => scene({
        h4: { x: 5, y: 14 }, h1: { x: 4, y: 15 }, h2: { x: 6, y: 15 },
        a1: { x: 1, y: 19 }, a3: { x: 9, y: 19 },
    }, 'h4', st => { st.turn.home = 3; patch(st); });

    it('runs for it when nobody can catch him, to walk in next turn', () => {
        const { s, touchdown, why } = playTurn(breakaway(() => {}));
        expect(touchdown).toBe(false);
        expect(why.h4).toBe('run');
        expect(s.ball.carrier).toBe('h4');
        expect(s.players.h4!.at!.y).toBeLessThanOrEqual(8);             // within his move of the line
    });

    it('takes a team-mate along as cover when one of theirs could still get at him', () => {
        // a blitzer of theirs up the pitch: alone, the catcher (ST 2) would face two dice; with a team-mate beside him, one
        const { s, why } = playTurn(breakaway(st => { st.players.a2!.at = { x: 5, y: 3 }; st.players.a2!.state = 'standing'; }));
        expect(why.h4).toBe('run');
        const cover = Object.keys(why).find(id => why[id] === 'escort')!;
        expect(cover).toBeDefined();
        expect(Math.max(Math.abs(s.players[cover]!.at!.x - s.players.h4!.at!.x), Math.abs(s.players[cover]!.at!.y - s.players.h4!.at!.y))).toBe(1);
    });

    // a plain lineman (no Dodge) with the ball fourteen rows out, team-mates well behind; two of theirs wait up the pitch
    const lurkers = (patch: (s: MatchState) => void) => scene({
        h7: { x: 5, y: 14 }, h1: { x: 5, y: 18 }, h2: { x: 6, y: 18 },
        a1: { x: 1, y: 19 }, a3: { x: 9, y: 19 }, a2: { x: 5, y: 3 }, a4: { x: 2, y: 4 },
    }, 'h7', st => { st.turn.home = 1; patch(st); });

    it('stays with the team when their free players wait up the pitch', () => {
        expect(playTurn(lurkers(() => {})).why.h7).not.toBe('run');
    });

    it('runs anyway when those players are tied up by ours and the clock is against us', () => {
        const { why } = playTurn(lurkers(st => {
            for (const [id, q] of [['h3', { x: 5, y: 2 }], ['h5', { x: 2, y: 3 }]] as const) {
                st.players[id]!.at = q; st.players[id]!.state = 'standing'; st.players[id]!.acted = true;   // marking them, done
            }
            st.half = 2; st.turn.home = 5; st.score.away = 1;
        }));
        expect(why.h7).toBe('run');
    });
});

describe('runs, hand-offs and passes on one scale', () => {
    // a slow thrower with the ball fourteen rows out, our catcher (MA 8, Catch) clear of everyone; theirs behind the play
    const giveIt = (patch: (s: MatchState) => void) => scene({
        h5: { x: 5, y: 14 }, h4: { x: 5, y: 12 }, a1: { x: 1, y: 19 }, a3: { x: 9, y: 19 },
    }, 'h5', st => { st.turn.home = 3; st.players.h5!.ma = 4; patch(st); });

    it('hands off to the quick man, who then breaks away', () => {
        const { s, why } = playTurn(giveIt(() => {}));
        expect(why.h5).toBe('handoff');
        if (s.ball.carrier === 'h4') {
            expect(why.h4).toBe('run');
            expect(s.players.h4!.at!.y).toBeLessThanOrEqual(8);
        }
    });

    it('throws it to him when the hand-off is spent', () => {
        expect(playTurn(giveIt(st => { st.used.handoff = true; st.players.h4!.at = { x: 3, y: 9 }; })).why.h5).toBe('pass');
    });
});

describe('fouling', () => {
    // our Dirty Player (h1) beside their Ugroth (a2, AV 10) lying down, nobody else near; our carrier done, far back
    const foulScene = (patch?: (s: MatchState) => void) => scene({ h1: { x: 5, y: 10 }, a2: { x: 5, y: 9 }, h5: { x: 5, y: 14 } }, 'h5', st => {
        st.players.h1!.skills = ['Dirty Player'];
        st.players.a2!.state = 'prone';
        st.players.h5!.acted = true;
        patch?.(st);
    });
    const option = (s: MatchState) => {
        const bot = new Bot('home', 1);
        bot.decide(s);                                   // reads the situation and the playbook
        return (bot as unknown as { foulOption(s: MatchState, f: unknown[]): { ev: number } | null }).foulOption(s, [s.players.h1]);
    };

    // their man on the ground made a plain lineman (a2 is their Blitzer)
    const plain = (s: MatchState) => { Object.assign(s.players.a2!, { position: 'Lineman', skills: [] }); };

    it('a Bribe in hand makes a foul worth the referee', () => {
        expect(option(foulScene(plain))).toBeNull();
        expect(option(foulScene(s => { plain(s); s.bribes = { home: 1, away: 0 }; }))).not.toBeNull();
    });

    it('their star on the ground is worth a lineman\'s boot where one of their linemen is not', () => {
        expect(option(foulScene())).not.toBeNull();
        const bribe = (s: MatchState) => { s.bribes = { home: 1, away: 0 }; };
        expect(option(foulScene(bribe))!.ev).toBeGreaterThan(option(foulScene(s => { plain(s); bribe(s); }))!.ev);
    });

    it('Sneaky Git and Lone Fouler make the same foul better value', () => {
        const ev = (skills: string[]) => {
            const s = foulScene(st => { st.players.h1!.skills = skills; st.bribes = { home: 1, away: 0 }; });
            return option(s)?.ev ?? -1;
        };
        expect(ev(['Dirty Player', 'Sneaky Git'])).toBeGreaterThan(ev(['Dirty Player']));
        expect(ev(['Dirty Player', 'Lone Fouler'])).toBeGreaterThan(ev(['Dirty Player']));
    });
});

describe('No Ball', () => {
    // a loose ball at (5,9); our Deathroller-like big guy (No Ball) right beside it, a lineman three squares back
    const looseBall = () => {
        const { state } = newMatch(setup(), [1], { quickStart: true });
        for (const p of Object.values(state.players)) { p.at = null; p.state = 'reserve'; }
        Object.assign(state.players.h1!, { at: { x: 5, y: 10 }, state: 'standing', ma: 5, st: 7, skills: ['No Ball', 'Juggernaut', 'Dirty Player'] });
        Object.assign(state.players.h3!, { at: { x: 5, y: 12 }, state: 'standing' });
        Object.assign(state.players.a1!, { at: { x: 1, y: 2 }, state: 'standing' });
        state.ball = { at: { x: 5, y: 9 }, carrier: null };
        return state;
    };

    it('never sends a No Ball player onto a loose ball (it would only bounce off him); a lineman picks it up', () => {
        const before = looseBall();
        const bot = new Bot('home', 1);
        let s = before;
        const moves: { player: string; to: Sq }[] = [];
        for (let n = 0; n < 200; n++) {
            const w = awaiting(s);
            if (!w || w.coach !== 'home') break;
            const r = apply(s, 'home', bot.decide(s), [6, 6, 6, 6, 6, 6]);
            // (once a team-mate has the ball, its old square is a square like any other)
            for (const e of r.events) if (e.e === 'move' && !s.ball.carrier) moves.push({ player: e.player, to: e.to });
            s = r.state;
            if (r.events.some(e => e.e === 'turnEnd')) break;
        }
        expect(moves.filter(m => m.player === 'h1' && m.to.x === 5 && m.to.y === 9)).toEqual([]);
        expect(s.ball.carrier).toBe('h3');
    });
});

describe('Secure the Ball', () => {
    /** Sevens; home's lineman h1 two squares from a loose ball, their only player far away. */
    const loose = (ag: number) => {
        const { state } = newMatch(setup('secure', m => { m.ruleset = 'bb7'; }), [1], { quickStart: true });
        for (const p of Object.values(state.players)) { p.at = null; p.state = 'reserve'; }
        Object.assign(state.players.h1!, { at: { x: 5, y: 12 }, state: 'standing', ag, skills: [] });
        Object.assign(state.players.a1!, { at: { x: 1, y: 3 }, state: 'standing' });
        state.ball = { at: { x: 5, y: 10 }, carrier: null };
        return state;
    };
    const first = (s: MatchState) => new Bot('home', 1).decide(s);

    it('a clumsy player with nobody near the ball secures it rather than scrabbling for it', () => {
        expect(first(loose(5))).toEqual({ t: 'activate', player: 'h1', as: 'secure' });
    });

    it('a sure-handed one just picks it up and keeps going', () => {
        expect(first(loose(2))).toMatchObject({ t: 'activate', player: 'h1', as: 'move' });
    });
});

describe('defending against their carrier', () => {
    // a5 (their carrier) was pushed from (5,17) to (5,18), two rows from scoring; our blitzer h2 stands at (5,16).
    // The square he left is in three more of their tackle zones than ours, but leaving it empty lets him walk off.
    it('follows up on their ball carrier even into their tackle zones', () => {
        const s = scene({ h2: { x: 5, y: 16 }, a5: { x: 5, y: 18 }, a1: { x: 4, y: 17 }, a3: { x: 6, y: 17 }, a2: { x: 4, y: 18 }, a4: { x: 6, y: 18 } }, 'a5');
        s.stack.push({ kind: 'block', attId: 'h2', defId: 'a5', blitz: true, phase: 'pushed', dice: ['PUSH'], chooser: 'home', chosen: 'PUSH', rerolled: false, defFrom: { x: 5, y: 17 }, knockDef: false } as never);
        s.stack.push({ kind: 'followUp', attId: 'h2', to: { x: 5, y: 17 } } as never);
        const bot = new Bot('home', 1);
        const choice = (bot as unknown as { followUp(s: MatchState, o: { t: 'followUp'; yes: boolean }[]): { yes: boolean } })
            .followUp(s, [{ t: 'followUp', yes: true }, { t: 'followUp', yes: false }]);
        expect(choice.yes).toBe(true);
    });
});

describe('what ground is worth', () => {
    // the carrier alone, nobody of theirs on the pitch: holdEV is then only the chance of scoring before half-time
    const alone = (row: number, turn: number, patch?: (s: MatchState) => void) => {
        const s = scene({ h5: { x: 5, y: row }, a1: { x: 0, y: 0 } }, 'h5', st => { st.turn.home = turn; st.players.a1!.state = 'stunned'; patch?.(st); });
        const bot = new Bot('home', 1) as unknown as { decide(s: MatchState): unknown; holdEV(s: MatchState, c: unknown, q: Sq): number };
        bot.decide(s);
        return (q: number) => bot.holdEV(s, s.players.h5, { x: 5, y: q });
    };

    it('a row back always costs something, early in the half or late', () => {
        const early = alone(9, 1), late = alone(9, 4);
        for (const v of [early, late]) expect(v(9) - v(10)).toBeGreaterThan(0.01);
    });

    it('getting there sooner is never worse', () => {
        const v = alone(12, 2);
        for (let r = 3; r < 16; r++) expect(v(r)).toBeGreaterThanOrEqual(v(r + 1) - 1e-9);
    });

    it('the score bends it: a touchdown is worth more level late on than two up', () => {
        const level = alone(12, 4, st => { st.half = 2; }), ahead = alone(12, 4, st => { st.half = 2; st.score.home = 2; });
        expect(level(8)).toBeGreaterThan(ahead(8));
    });
});

describe('rebuilding the cage', () => {
    // a carrier nobody can get at has no reason to give ground: his cage forms where he is
    it('never takes the ball back when nobody threatens him', () => {
        const s = scene({ h5: { x: 5, y: 10 }, h1: { x: 4, y: 13 }, h3: { x: 5, y: 13 }, h6: { x: 6, y: 13 }, h2: { x: 7, y: 13 }, a1: { x: 1, y: 1 } },
            'h5', st => { st.turn.home = 2; });
        const bot = new Bot('home', 1);
        bot.decide(s);
        const to = (bot as unknown as { carrierAdvance(s: MatchState, c: unknown): Sq | null }).carrierAdvance(s, s.players.h5);
        expect(to === null || to.y <= 10).toBe(true);
    });
});

describe('defending against their carrier (paths)', () => {
    // their carrier a5 five rows from our end zone with a clear walk in; our free lineman h3 can get next to him or
    // across his path
    it('cuts the free walk-in: bases him or stands across his path', () => {
        const s0 = scene({ a5: { x: 5, y: 14 }, h3: { x: 2, y: 13 }, h1: { x: 9, y: 9 } }, 'a5');
        const bot = new Bot('home', 1) as unknown as { decide(s: MatchState): unknown; carrierThreat(b: MatchState, id: string): { gain: number; td: number } };
        const before = bot.carrierThreat(s0, 'a5');
        const { s } = playTurn(s0);
        const after = bot.carrierThreat(s, 'a5');
        expect(before.td).toBeGreaterThan(0.9);
        expect(after.td).toBeLessThan(before.td);
    });
});

describe('team re-rolls', () => {
    // turn 2 of 6, one re-roll left, our lineman's dodge fails; their carrier a5 has a free walk into our end zone
    const failedDodge = (patch?: (s: MatchState) => void) => {
        const s = scene({ a5: { x: 5, y: 14 }, h3: { x: 2, y: 13 }, a2: { x: 2, y: 12 }, h1: { x: 9, y: 9 } }, 'a5', st => {
            st.turn.home = 2; st.rerolls.home = 1; patch?.(st);
        });
        s.stack.push({ kind: 'roll', test: 'dodge', playerId: 'h3', phase: 'offer', offer: 'team' } as never);
        return s;
    };
    const decide = (s: MatchState) => {
        const bot = new Bot('home', 1);
        bot.decide(s);                                       // reads the situation
        return (bot as unknown as { reroll(s: MatchState, top: unknown): { use: boolean } }).reroll(s, s.stack[s.stack.length - 1]);
    };

    it('re-rolls a turnover that would hand them a touchdown, even with only one left early on', () => {
        expect(decide(failedDodge()).use).toBe(true);
    });

    it('keeps it when nothing hangs on the turnover', () => {
        // their carrier far from our end zone, and nobody of ours left to act
        const s = failedDodge(st => {
            st.players.a5!.at = { x: 5, y: 2 }; st.ball = { ...st.ball, at: { x: 5, y: 2 } };
            st.players.h1!.acted = true;
        });
        expect(decide(s).use).toBe(false);
    });
});

describe('passing', () => {
    it('never throws to the man standing next to the thrower (a hand-off does that without a throw)', () => {
        // our thrower h5 with the ball, a team-mate right in front of him, theirs far off: play the turn out
        const s0 = scene({ h5: { x: 5, y: 12 }, h4: { x: 5, y: 11 }, h1: { x: 3, y: 13 }, a1: { x: 1, y: 3 }, a2: { x: 9, y: 4 } }, 'h5', st => { st.turn.home = 2; });
        const bot = new Bot('home', 1);
        let s = s0;
        for (let n = 0; n < 300; n++) {
            const w = awaiting(s);
            if (!w || w.coach !== 'home') break;
            const a = bot.decide(s);
            if (a.t === 'throw') expect(Math.max(Math.abs(a.to.x - s.players.h5!.at!.x), Math.abs(a.to.y - s.players.h5!.at!.y))).toBeGreaterThan(1);
            const r = apply(s, 'home', a);
            s = r.state;
            if (r.events.some(e => e.e === 'turnEnd' || e.e === 'touchdown')) break;
        }
    });
});

describe('a loose ball', () => {
    it('goes to who can pick it up and run it in, before a surer pair of hands with no legs', () => {
        const s = scene({ h1: { x: 5, y: 5 }, h2: { x: 5, y: 6 }, a3: { x: 0, y: 15 } }, 'h1', st => {
            st.ball = { ...st.ball, at: { x: 5, y: 4 }, carrier: null };
            Object.assign(st.players.h1!, { ma: 2, ag: 2, skills: [] }); Object.assign(st.players.h2!, { ma: 8, ag: 3, skills: [] });
        });
        expect(new Bot('home', 1).decide(s)).toMatchObject({ t: 'activate', player: 'h2' });
    });
});

describe('getting at their carrier', () => {
    // their carrier (5,8) stands by a guard; one of ours can blitz him at even strength, another can walk in to help first
    const s = () => scene({ h1: { x: 5, y: 13 }, h2: { x: 3, y: 12 }, h3: { x: 7, y: 12 }, a3: { x: 5, y: 8 }, a4: { x: 4, y: 7 } }, 'a3', st => {
        for (const id of ['h1', 'h2', 'h3']) Object.assign(st.players[id]!, { ma: 6, st: 3, skills: [] });
        for (const id of ['a3', 'a4']) Object.assign(st.players[id]!, { ma: 6, st: 3, skills: [] });
    });

    it('helpers close in before the hit, not after it', () => {
        let st = s(); const bot = new Bot('home', 1); let helpers = 0;
        for (let n = 0; n < 100; n++) {
            const a = bot.decide(st);
            if (a.t === 'activate' && a.as === 'blitz') break;
            if (a.t === 'activate' && bot.explain().some(x => x.startsWith('closing in'))) helpers++;
            st = apply(st, 'home', a).state;
        }
        expect(helpers).toBeGreaterThan(0);
        expect(st.used.blitz).toBeFalsy();
    });
});
