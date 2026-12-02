// Turns kernel events into play-by-play lines.

import type { BlockFace, GameEvent, MatchState, Sq } from '@bb/rules';

export interface LogLine { text: string; kind?: 'turn' | 'bad' | 'good' | 'td' }

const FACE: Record<BlockFace, string> = {
    ATT_DOWN: 'Attacker Down', BOTH_DOWN: 'Both Down', PUSH: 'Push', STUMBLE: 'Stumble', POW: 'POW',
};
export const faceLabel = (f: BlockFace) => FACE[f];
const needed = (target: number, mod: number) => `${Math.min(6, Math.max(2, target - mod))}+`;
const TEST: Record<string, string> = { rush: 'Rush', dodge: 'Dodge', pickup: 'Pick-up', catch: 'Catch', standUp: 'Stand up' };

export function describe(ev: GameEvent, s: MatchState): LogLine | null {
    const n = (id: string) => s.players[id]?.name ?? id;
    const team = (c: 'home' | 'away') => s.teams[c].name;
    switch (ev.e) {
        case 'turnStart': return { text: `Turn ${ev.turn} · ${team(ev.coach)}${ev.turn === 1 ? ` · half ${ev.half}` : ''}`, kind: 'turn' };
        case 'turnEnd': return null;
        case 'activate': return { text: `${n(ev.player)} — ${ev.as === 'move' ? 'Move' : ev.as === 'block' ? 'Block' : 'Blitz'}` };
        case 'standUp': return { text: `${n(ev.player)} stands up.` };
        case 'move': return null;
        case 'roll': return {
            text: `${TEST[ev.test]} ${needed(ev.target, ev.mod)}: rolled ${ev.die}${ev.reroll ? ` (${ev.reroll === 'team' ? 'team reroll' : ev.reroll})` : ''} — ${ev.ok ? 'made it' : 'failed'}.`,
            kind: ev.ok ? undefined : 'bad',
        };
        case 'blockDice': return { text: `${n(ev.att)} blocks ${n(ev.def)}: ${ev.dice.map(faceLabel).join(' · ')}${ev.chooser !== s.players[ev.att]?.team ? ' (defender picks)' : ''}` };
        case 'blockChoice': return { text: `→ ${faceLabel(ev.face)}` };
        case 'push': return ev.to ? null : { text: `${n(ev.player)} is pushed into the crowd!`, kind: 'bad' };
        case 'followUp': return { text: `${n(ev.player)} follows up.` };
        case 'knockedDown': return { text: `${n(ev.player)} goes down.`, kind: 'bad' };
        case 'armour': return { text: `Armour ${ev.dice[0]}+${ev.dice[1]}${ev.mod ? '+MB' : ''}: ${ev.broken ? 'broken!' : 'holds.'}` };
        case 'injury': return { text: `Injury ${ev.dice[0]}+${ev.dice[1]}${ev.mod ? '+MB' : ''}: ${ev.result === 'stunned' ? (ev.crowd ? 'stunned — to the reserves' : 'stunned') : ev.result === 'ko' ? "KO'd" : 'casualty!'}`, kind: 'bad' };
        case 'ballBounce': return { text: `Ball bounces (${ev.die}).` };
        case 'throwIn': return { text: 'The crowd throws the ball back in.' };
        case 'ballLands': return null;
        case 'pickUp': return { text: `${n(ev.player)} picks up the ball.`, kind: 'good' };
        case 'catch': return { text: `${n(ev.player)} catches the ball.`, kind: 'good' };
        case 'teamReroll': return { text: `${team(ev.coach)} use a team reroll.` };
        case 'turnover': return { text: `TURNOVER — ${ev.reason}.`, kind: 'bad' };
        case 'touchdown': return { text: `TOUCHDOWN ${team(ev.coach)}! ${n(ev.player)} scores.`, kind: 'td' };
        case 'halfTime': return { text: 'Half time.', kind: 'turn' };
        case 'gameOver': return { text: `Full time: ${ev.score.home}–${ev.score.away}.`, kind: 'turn' };
    }
}

export const sqName = (q: Sq) => `${String.fromCharCode(65 + q.x)}${q.y + 1}`;
export const pct = (p: number) => `${Math.round(p * 100)}%`;
export const neededLabel = needed;
