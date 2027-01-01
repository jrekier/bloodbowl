// Frame kind → procedure, and the loop that advances the stack until a coach is needed.

import { Drive, Kick, Setup, Toss } from './kickoff.js';
import { Mage, Offer, Pregame, PreKick } from './inducements.js';
import {
    Activation, Apothecary, Chain, SentOff, Block, Bomb, Bounce, FollowUp, KnockDown, OnTheBall, Pass, Pile, Possession, Push, Roll, Step, Ttm, Turn,
    type Proc,
} from './procedures.js';
import { settleChomps } from './board.js';
import type { Ctx } from './rng.js';
import type { Frame, MatchState } from './types.js';

export const PROCS: { [K in Frame['kind']]: Proc<Extract<Frame, { kind: K }>> } = {
    turn: Turn, activation: Activation, step: Step, roll: Roll, block: Block,
    push: Push, followUp: FollowUp, knockDown: KnockDown, bounce: Bounce,
    pass: Pass, bomb: Bomb, possession: Possession, ttm: Ttm,
    toss: Toss, setup: Setup, kick: Kick, apothecary: Apothecary, sentOff: SentOff, drive: Drive,
    pregame: Pregame, preKick: PreKick, offer: Offer, mage: Mage, onTheBall: OnTheBall, chain: Chain, pile: Pile,
};

export function procFor(f: Frame): Proc<Frame> {
    return PROCS[f.kind] as unknown as Proc<Frame>;
}

export function run(s: MatchState, ctx: Ctx) {
    for (let guard = 0; guard < 10_000; guard++) {
        if (s.status === 'over') return;
        settleChomps(s);
        const top = s.stack[s.stack.length - 1];
        if (!top) return;
        if (procFor(top).step(s, top, ctx) === 'await') return;
    }
    throw new Error('procedure stack did not settle');
}
