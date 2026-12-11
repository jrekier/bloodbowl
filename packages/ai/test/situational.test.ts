// The computer coach reading the board and the clock: which corner of the cage to fill first, when to hold the ball
// rather than score, and how the score and the turns left bend its playbook.
import { describe, expect, it } from 'vitest';
import { apply, awaiting, endZoneRow, moveOptions, newMatch, type MatchState, type Sq } from '@bb/rules';
import { setup } from '../../rules/test/fixtures.js';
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

describe('the cage', () => {
    it('fills the corner their players can get at most easily, not the nearest one', () => {
        // our thrower holds the ball at (5,10), done for the turn; one team-mate behind him; three of theirs up and to his right
        const s = scene({ h5: { x: 5, y: 10 }, h1: { x: 5, y: 12 }, a3: { x: 8, y: 7 }, a4: { x: 9, y: 8 }, a6: { x: 8, y: 6 } }, 'h5', st => {
            st.players.h5!.acted = true;
            st.players.h1!.ma = 5;                    // not quick enough to be sent long as a receiver
        });
        const { s: after } = playTurn(s);
        expect(at(after, { x: 6, y: 9 })?.id).toBe('h1');   // the corner facing them, though two others were a step away
    });
});

describe('who makes the cage', () => {
    // our thrower holds the ball at (5,10), done for the turn; three of theirs up and to his right, so (6,9) is the corner
    // that matters
    const cage = (at2: Record<string, Sq>, patch: (s: MatchState) => void) => scene({
        h5: { x: 5, y: 10 }, a3: { x: 8, y: 7 }, a4: { x: 9, y: 8 }, a6: { x: 8, y: 6 }, ...at2,
    }, 'h5', st => { st.players.h5!.acted = true; patch(st); });
    const deathroller = (st: MatchState, id: string) => {
        Object.assign(st.players[id]!, { position: 'Deathroller', ma: 5, st: 7, av: 11, skills: ['Break Tackle', 'Dirty Player', 'Juggernaut', 'Loner', 'Mighty Blow', 'No Ball', 'Secret Weapon', 'Stand Firm'] });
    };

    it('keeps the deathroller off the corner when a lineman can take it', () => {
        // the deathroller is a step from the corner, the lineman three
        const { s } = playTurn(cage({ h3: { x: 7, y: 11 }, h1: { x: 4, y: 12 } }, st => { deathroller(st, 'h3'); st.players.h1!.ma = 5; }));
        expect(at(s, { x: 6, y: 9 })?.id).toBe('h1');
    });

    it('puts the man who holds a corner best on the most dangerous one', () => {
        // two linemen (MA 5, not sent long): the plain one a step from the corner that matters, the one with Guard and
        // Block a step from the quiet corner behind it
        const { s } = playTurn(cage({ h1: { x: 7, y: 12 }, h3: { x: 6, y: 8 } }, st => {
            st.players.h1!.ma = 5; st.players.h3!.ma = 5; st.players.h1!.skills = ['Guard', 'Block'];
        }));
        expect(at(s, { x: 6, y: 9 })?.id).toBe('h1');
    });
});

describe('a broken cage', () => {
    it('blitzes the man marking our carrier with a cage player, rather than everyone standing still', () => {
        // our carrier (not moved yet) with two corners on his left; one of theirs marks him from the open right side,
        // next to none of our corners, so only a blitz can reach him
        const s0 = scene({ h5: { x: 5, y: 10 }, h1: { x: 4, y: 9 }, h3: { x: 4, y: 11 }, a1: { x: 6, y: 10 } }, 'h5', st => {
            st.players.h1!.skills = ['Block']; st.players.h1!.ma = 5; st.players.h3!.ma = 5;
        });
        const { why } = playTurn(s0);
        expect(Object.values(why)).toContain('blitz');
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

describe('moves before blocks', () => {
    it('walks a team-mate in to assist, turning a one-die block into a safe two-dice one, then blocks', () => {
        // our blitzer (Block) faces one of theirs alone: one die. A free lineman can walk next to him without a roll.
        const s0 = scene({ h5: { x: 5, y: 15 }, h2: { x: 5, y: 6 }, a1: { x: 5, y: 5 }, h1: { x: 2, y: 7 } }, 'h5', st => {
            st.players.h5!.acted = true; st.players.h1!.ma = 5;
        });
        const bot = new Bot('home', 1);
        const first = bot.decide(s0);
        expect(first).toMatchObject({ t: 'activate', player: 'h1', as: 'move' });
        const { why } = playTurn(s0);
        expect(why.h1).toBe('assist');
        expect(why.h2).toBe('block');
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

describe('stopping their breakaways', () => {
    /** Their carrier's best chance of running it in at the start of his next turn. */
    const threat = (s: MatchState) => {
        const fresh: MatchState = { ...s, active: 'away', rerollUsed: { ...s.rerollUsed, away: false }, players: { ...s.players, a2: { ...s.players.a2!, moveUsed: 0, usedThisTurn: [] } } };
        return Math.max(0, ...Object.values(moveOptions(fresh, 'a2')).filter(o => o.to.y === endZoneRow(s, 'away')).map(o => o.pReroll));
    };

    it('closes the gap in a line across the way of a carrier who could run it in next turn', () => {
        // their blitzer with the ball five rows from our line; two of ours already across his way (done for the turn) with a
        // gap by the sideline; our only free player is slow and too far to mark him
        const s0 = scene({ a2: { x: 2, y: 13 }, h6: { x: 3, y: 16 }, h7: { x: 6, y: 16 }, h1: { x: 0, y: 19 } }, 'a2', st => {
            st.players.h1!.ma = 3; st.players.h6!.acted = true; st.players.h7!.acted = true;
        });
        expect(threat(s0)).toBeGreaterThan(0.9);
        const { s, why } = playTurn(s0);
        expect(why.h1).toBe('safety');
        expect(threat(s)).toBeLessThan(0.7);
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

    it('a Bribe in hand makes a foul worth the referee', () => {
        expect(option(foulScene())).toBeNull();
        expect(option(foulScene(s => { s.bribes = { home: 1, away: 0 }; }))).not.toBeNull();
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
            for (const e of r.events) if (e.e === 'move') moves.push({ player: e.player, to: e.to });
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
