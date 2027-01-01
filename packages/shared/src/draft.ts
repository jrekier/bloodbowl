// A new team drafted by the computer, for a computer coach: linemen first, then as many dearer players as the money
// allows, a re-roll, a Veteran, a captain, a god. Written as ledger entries, like a team a person raises. Pure: the
// caller brings the randomness.

import type { RulesetId } from '@bb/rules';
import { COLOURS, FAVOUR_RULE, FAVOURS, PLAYER_NAMES, position, RACES, prices, type PositionDef } from './races.js';
import { foldTeam, teamWarnings, type EntryBody, type Team } from './ledger.js';
import type { RGB } from './rosters.js';
import { DRAFT, SEVENS_POSITIONALS, teamRecord } from './enrol.js';

const NAMES = ['Gutter Grinders', 'Iron Mockery', 'Ruinous Racket', 'Cogwork Crushers', 'Bolt and Chain', 'Unlucky Thirteens', 'Ditch Diggers', 'Sour Ale Stompers', 'Mudville Maulers', 'Broken Teeth',
    'Grim Tidings', 'Clockwork Calamity', 'Rusty Halberds', 'Wailing Cogs', 'Tin Tyrants', 'Brass Monkeys', 'Crooked Crossbars', 'Last Orders', 'Midden Marauders', 'Pudding Lane Punishers'];

/** A name for a new player of this position that nobody on the team bears yet. */
export function newPlayerName(race: string, pos: string, taken: Iterable<string>, rnd: () => number): string {
    const used = new Set(taken), pool = PLAYER_NAMES[pos.toLowerCase().split(' ')[0]!] ?? PLAYER_NAMES[race] ?? ['Rookie'];
    const free = pool.filter(n => !used.has(n));
    if (free.length) return free[Math.floor(rnd() * free.length)]!;
    for (let i = 2; ; i++) { const n = `${pool[Math.floor(rnd() * pool.length)]!} ${i}`; if (!used.has(n)) return n; }
}

/** The position a team fills its numbers with. */
export const mainLineman = (race: string): PositionDef => RACES[race]!.positions.find(p => p.lineman && p.limit >= 12) ?? RACES[race]!.positions.find(p => p.lineman) ?? RACES[race]!.positions[0]!;

/** The white every computer team once wore away. */
export const PLAIN_AWAY: RGB = [235, 235, 235];
/** An away kit for a team in this colour: far enough from it that a team too like the one is never too like the other (see `kitColours`). */
export function secondKit(home: RGB, rnd: () => number): RGB {
    const far = COLOURS.map(c => c.rgb).filter(c => c.reduce((s, v, i) => s + Math.abs(v - home[i]!), 0) >= 240);
    return far.length ? far[Math.floor(rnd() * far.length)]! : PLAIN_AWAY;
}

export function draftTeam(race: string, ruleset: RulesetId, rnd: () => number, taken: string[] = []): EntryBody[] {
    const R = RACES[race]!, sevens = ruleset !== 'bb11', line = mainLineman(race);
    const format = sevens ? 'bb7' : 'bb11', { budget: gold, min: fewest } = DRAFT[format], cost = prices(race, format), rerolls = sevens ? 1 : 2;
    const pick = <T>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)]!;
    const free = NAMES.filter(n => !taken.includes(n));
    const create: EntryBody = { kind: 'create', race, name: free.length ? pick(free) : `${pick(NAMES)} ${Math.floor(rnd() * 900 + 100)}`, colour: R.colour, awayColour: secondKit(R.colour, rnd) };

    const attempt = (): { bodies: EntryBody[]; notes: number; spent: number } => {
        let n = (sevens ? 8 : 12) + (line.cost <= 30_000 ? 2 : 0);
        // the lesser folk may not outnumber the rest, and only so many of the rest may come
        if (sevens && line.skills.includes('Insignificant')) n = Math.min(n, 2 * SEVENS_POSITIONALS);
        while (n > fewest && n * line.cost + rerolls * cost.reroll > gold) n -= 1;
        const squad = Array<PositionDef>(n).fill(line);
        let left = gold - rerolls * cost.reroll - n * line.cost;
        for (let dear = 0; dear < (sevens ? Math.min(SEVENS_POSITIONALS, n - 3) : n - 4); dear++) {
            const big = squad.filter(p => p.bigGuy).length;
            const can = R.positions.filter(p => !p.lineman && p.cost - line.cost <= left && squad.filter(q => q.pos === p.pos).length < p.limit && !(p.bigGuy && R.bigGuys !== undefined && big >= R.bigGuys));
            if (!can.length) break;
            const p = pick(can);
            squad[dear] = p;
            left -= p.cost - line.cost;
        }
        const bodies: EntryBody[] = [create], names: string[] = [], seen: Record<string, number> = {};
        squad.forEach((p, i) => {
            const name = newPlayerName(race, p.pos, names, rnd);
            names.push(name);
            bodies.push({ kind: 'hire', pid: `p${i + 1}`, position: p.pos, name, sprite: (seen[p.pos] = (seen[p.pos] ?? -1) + 1) });
        });
        const more = Math.min(Math.floor(Math.max(0, left) / cost.reroll), sevens ? 5 : 2);
        left -= more * cost.reroll;
        bodies.push({ kind: 'staff', rerolls: rerolls + more, ...(!R.noApothecary && left >= cost.apothecary ? { apothecary: true } : {}) });
        const vet = squad.findIndex(p => p.lineman);
        if (sevens && vet >= 0) bodies.push({ kind: 'veteran', pid: `p${vet + 1}` });
        if (R.specialRules.includes('Team Captain')) {
            const c = squad.findIndex(p => !p.skills.some(k => k.startsWith('Loner')));
            if (c >= 0) bodies.push({ kind: 'captain', pid: `p${c + 1}` });
        }
        if (R.specialRules.includes(FAVOUR_RULE)) bodies.push({ kind: 'favour', god: pick(FAVOURS) });
        const r = teamRecord('draft', '', draftEntries(bodies));
        return { bodies, notes: teamWarnings(draftFold(bodies), format).length + r.faults[format].length, spent: r.spent };
    };
    return Array.from({ length: 30 }, attempt).sort((a, b) => a.notes - b.notes || b.spent - a.spent)[0]!.bodies;
}
/** The team these entries make (not stored yet). */
export const draftFold = (bodies: EntryBody[]): Team => foldTeam('draft', '', draftEntries(bodies));
const draftEntries = (bodies: EntryBody[]) => bodies.map((body, i) => ({ id: i + 1, teamId: 'draft', body, author: '', source: 'manual', at: 0 }));
/** What a player of this position costs to hire. */
export const hireCost = (race: string, pos: string) => position(race, pos)?.cost ?? 0;
