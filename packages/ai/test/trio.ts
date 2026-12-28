// npx tsx test/trio.ts [seeds] [--from n] [--procs n] [--only new|frozen] [--team humans,orcs|others] [--json file]
//
// The benchmark for the new coach: three teams that stand for three ways of playing (Humans: a bit of everything, Orcs:
// grind, Elven Union: run and pass). Each plays each of the three, home and away, once coached by the coach in src and
// once by the coach as it was on 27 Dec 2026 (test/frozen), always against that frozen coach, on the same seeds. So a team
// is compared with itself, and what the rosters are worth cancels out.
//
// Winning is half of it. The other half is whether the team plays like itself, so every game is also measured for style:
// how the ball is looked after, how fast it moves, whether it's passed, how much hitting and how much contact.
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { apply, awaiting, endZoneRow, markers, newMatch, other, RULES_VERSION, viewFor, type Coach, type MatchState, type TeamDef } from '@bb/rules';
import { RACES } from '../../shared/src/races.js';
import { ballExposure } from '../src/exposure.js';
import { Bot } from '../src/index.js';
import { Bot as Frozen } from './frozen/index.js';

/** Starting teams within the 600k of a Sevens league (Humans 585k, Orcs 595k, Elven Union 600k), a re-roll each. */
const LINEUPS: Record<string, { players: string[]; rerolls: number }> = {
    humans: { players: ['Blitzer', 'Thrower', 'Catcher', 'Lineman', 'Lineman', 'Lineman', 'Lineman', 'Lineman'], rerolls: 1 },
    orcs: { players: ['Big Un Blocker', 'Orc Blitzer', 'Orc Blitzer', 'Orc Lineman', 'Orc Lineman', 'Orc Lineman', 'Goblin Lineman', 'Goblin Lineman'], rerolls: 1 },
    elvenunion: { players: ['Elf Thrower', 'Elf Catcher', 'Elf Lineman', 'Elf Lineman', 'Elf Lineman', 'Elf Lineman', 'Elf Lineman'], rerolls: 1 },
};
export const TRIO = Object.keys(LINEUPS);
/** Trying another line-up: BB_LINEUP='elvenunion=Elf Blitzer*2,Elf Lineman*5;0' (players; re-rolls), for the team measured, not its opponents. */
const OWN = (process.env.BB_LINEUP ?? '').match(/^(\w+)=(.*);(\d)$/);
/** The other teams (--team skaven,dwarfs or --team others), against the same three: plain line-ups, not made equal in value. */
const OTHERS: Record<string, string[]> = {
    amazon: ['Jaguar Warrior', 'Piranha Warrior', 'Python Warrior', 'Eagle Warrior', 'Eagle Warrior', 'Eagle Warrior', 'Eagle Warrior'],
    blackorc: ['Trained Troll', 'Black Orc', 'Black Orc', 'Goblin Bruiser', 'Goblin Bruiser', 'Goblin Bruiser', 'Goblin Bruiser'],
    bretonnian: ['Grail Knight', 'Grail Knight', 'Bretonnian Knight Catcher', 'Bretonnian Knight Thrower', 'Bretonnian Squire', 'Bretonnian Squire', 'Bretonnian Squire'],
    chaoschosen: ['Minotaur', 'Chaos Chosen', 'Chaos Chosen', 'Beastman Lineman', 'Beastman Lineman', 'Beastman Lineman', 'Beastman Lineman'],
    chaosdwarf: ['Bull Centaur', 'Chaos Dwarf Blocker', 'Chaos Dwarf Blocker', 'Chaos Dwarf Blocker', 'Hobgoblin Lineman', 'Hobgoblin Lineman', 'Hobgoblin Lineman', 'Hobgoblin Lineman'],
    chaosrenegade: ['Renegade Ogre', 'Renegade Human Thrower', 'Renegade Skaven', 'Renegade Goblin', 'Renegade Lineman', 'Renegade Lineman', 'Renegade Lineman'],
    darkelf: ['Dark Elf Runner', 'Dark Elf Assassin', 'Witch Elf', 'Dark Elf Blitzer', 'Dark Elf Lineman', 'Dark Elf Lineman', 'Dark Elf Lineman'],
    dwarfs: ['Dwarf Blitzer', 'Dwarf Blitzer', 'Dwarf Runner', 'Dwarf Lineman', 'Dwarf Lineman', 'Dwarf Lineman', 'Dwarf Lineman'],
    gnome: ['Altern Forest Treeman', 'Gnome Beastmaster', 'Gnome Illusionist', 'Gnome Illusionist', 'Woodland Fox', 'Gnome Lineman', 'Gnome Lineman', 'Gnome Lineman'],
    goblin: ['Trained Troll', 'Fanatic', 'Looney', 'Doom Diver', '\'Ooligan', 'Pogoer', 'Bomma', 'Goblin Lineman', 'Goblin Lineman'],
    halflings: ['Altern Forest Treeman', 'Halfling Hefty', 'Halfling Catcher', 'Halfling Hopeful', 'Halfling Hopeful', 'Halfling Hopeful', 'Halfling Hopeful'],
    highelf: ['Dragon Prince', 'Dragon Prince', 'White Lion', 'Phoenix Warrior', 'High Elf Lineman', 'High Elf Lineman', 'High Elf Lineman'],
    imperialnobility: ['Bodyguard', 'Bodyguard', 'Noble Blitzer', 'Noble Blitzer', 'Imperial Retainer', 'Imperial Retainer', 'Imperial Retainer'],
    khorne: ['Bloodseeker', 'Bloodseeker', 'Khorngor', 'Khorngor', 'Bloodborn Marauder', 'Bloodborn Marauder', 'Bloodborn Marauder'],
    lizardmen: ['Kroxigor', 'Saurus Blocker', 'Chameleon Skink', 'Chameleon Skink', 'Skink Lineman', 'Skink Lineman', 'Skink Lineman'],
    necromantic: ['Werewolf', 'Flesh Golem', 'Flesh Golem', 'Ghoul Runner', 'Zombie Lineman', 'Zombie Lineman', 'Zombie Lineman'],
    nightgoblin: ['Trained Troll', 'Cave Squig', 'Squig Wrangler', 'Squig Hopper', 'Squig Herder', 'Night Goblin Lineman', 'Night Goblin Lineman', 'Night Goblin Lineman'],
    norse: ['Yhetee', 'Ulfwerener', 'Norse Berserker', 'Valkyrie', 'Norse Raider', 'Norse Raider', 'Beer Boar'],
    nurgle: ['Rotspawn', 'Bloater', 'Bloater', 'Pestigor', 'Rotter', 'Rotter', 'Rotter'],
    ogre: ['Ogre Runt Punter', 'Ogre Blocker', 'Ogre Blocker', 'Gnoblar Lineman', 'Gnoblar Lineman', 'Gnoblar Lineman', 'Gnoblar Lineman'],
    oldworldalliance: ['Ogre', 'Troll Slayer', 'Dwarf Blitzer', 'Human Catcher', 'Halfling Hopeful', 'Human Lineman', 'Human Lineman'],
    skaven: ['Gutter Runner', 'Gutter Runner', 'Skaven Blitzer', 'Skaven Blitzer', 'Skaven Clanrat', 'Skaven Clanrat', 'Skaven Clanrat'],
    slann: ['Kroxigor', 'Slann Blitzer', 'Slann Catcher', 'Slann Catcher', 'Slann Lineman', 'Slann Lineman', 'Slann Lineman'],
    snotling: ['Trained Troll', 'Trained Troll', 'Pump Wagon', 'Pump Wagon', 'Snotling Lineman', 'Snotling Lineman', 'Snotling Lineman', 'Snotling Lineman', 'Snotling Lineman'],
    tombkings: ['Tomb Guardian', 'Tomb Guardian', 'Tomb Kings Blitzer', 'Tomb Kings Thrower', 'Skeleton Lineman', 'Skeleton Lineman', 'Skeleton Lineman'],
    undead: ['Mummy', 'Wight Blitzer', 'Ghoul Runner', 'Zombie Lineman', 'Zombie Lineman', 'Skeleton Lineman', 'Skeleton Lineman'],
    underworld: ['Rat Ogre', 'Skaven Blitzer', 'Gutter Runner', 'Skaven Clanrat', 'Goblin Lineman', 'Goblin Lineman', 'Snotling Lineman'],
    vampire: ['Vargheist', 'Vampire Blitzer', 'Vampire Thrower', 'Vampire Runner', 'Thrall Lineman', 'Thrall Lineman', 'Thrall Lineman', 'Thrall Lineman'],
    woodelf: ['Loren Forest Treeman', 'Wardancer', 'Wood Elf Thrower', 'Wood Elf Catcher', 'Wood Elf Lineman', 'Wood Elf Lineman', 'Wood Elf Lineman'],
};
for (const [k, players] of Object.entries(OTHERS)) LINEUPS[k] = { players, rerolls: 2 };
export const EVERYONE = Object.keys(LINEUPS);
export function team(race: string, own = false): TeamDef {
    const l = own && OWN?.[1] === race ? { players: OWN[2]!.split(',').flatMap(x => Array.from({ length: Number(x.split('*')[1] ?? 1) }, () => x.split('*')[0]!)), rerolls: Number(OWN[3]) } : LINEUPS[race]!, rules = (RACES[race]!.specialRules ?? []).filter(r => !/Favoured|Team Captain/.test(r));
    return {
        name: race, rerolls: l.rerolls, apothecary: false, ...(TRIO.includes(race) ? {} : { specialRules: rules }),
        players: l.players.map((n, i) => {
            const p = RACES[race]!.positions.find(q => q.pos === n)!;
            return { name: `${n} ${i + 1}`, position: p.pos, ma: p.ma, st: p.st, ag: p.ag, pa: p.pa, av: p.av, skills: [...p.skills], ...(p.loner ? { loner: p.loner } : {}) };
        }),
    } as TeamDef;
}

/** What one team did in one game (sums; the report divides). */
export interface Style {
    turns: number; held: number; cage: number; corners: number; wasted: number; exposed: number; alone: number; lost: number; steps: number; rows: number;
    passes: number; caught: number; handoffs: number; blocks: number; blitzes: number; dodges: number; fouls: number; turnovers: number;
    standing: number; marked: number; idle: number; drives: number; driveTds: number; tdTurns: number; tds: number; cas: number; throws?: number; throwTds?: number;
}
const blank = (): Style => ({ turns: 0, held: 0, cage: 0, corners: 0, wasted: 0, exposed: 0, alone: 0, lost: 0, steps: 0, rows: 0, passes: 0, caught: 0, handoffs: 0, blocks: 0, blitzes: 0, dodges: 0, fouls: 0, turnovers: 0, standing: 0, marked: 0, idle: 0, drives: 0, driveTds: 0, tdTurns: 0, tds: 0, cas: 0, throws: 0, throwTds: 0 });

export interface Row { team: string; opp: string; seed: number; home: boolean; coach: 'new' | 'frozen'; f: number; a: number; ms: number; turnMs: number; maxTurnMs: number; style: Style }

export function play(race: string, opp: string, seed: number, home: boolean, coach: 'new' | 'frozen'): Row {
    const me: Coach = home ? 'home' : 'away', them = other(me);
    const teams = { [me]: team(race, true), [them]: team(opp) } as Record<Coach, TeamDef>;
    const mk = (side: Coach, n: number) => (side === me && coach === 'new' ? new Bot(side, n) : new Frozen(side, n));
    const brains = { home: mk('home', seed * 2 + 1), away: mk('away', seed * 2 + 8) };
    let s = newMatch({ seed: `trio-${race}-${opp}-${seed}-${home}`, home: teams.home, away: teams.away, ruleset: 'bb7', rules: RULES_VERSION }).state;
    const st = blank(), t0 = performance.now();
    let think = 0, longest = 0, all = 0, heldAt = null as { half: number; rows: number } | null, passing = false, flying = false, receiving = false, driveTurns = 0;
    const of = (b: MatchState, id: string) => b.players[id]!.team;
    for (let n = 0; s.status === 'play'; n++) {
        if (n > 60000) throw new Error('the game does not end');
        const w = awaiting(s);
        if (!w) throw new Error('stuck: nobody to act');
        const t = performance.now();
        const action = brains[w.coach].decide(viewFor(s, w.coach) as MatchState);
        if (w.coach === me) { const dt = performance.now() - t; think += dt; if (s.active === me) all += dt; }
        const r = apply(s, w.coach, action);
        for (const e of r.events) {
            if (e.e === 'driveStart') { receiving = e.kicker !== me; driveTurns = 0; heldAt = null; if (receiving) st.drives++; }
            else if (e.e === 'turnStart' && e.coach === me) {
                all = 0; driveTurns++; flying = false;
                const c = r.state.ball.carrier;
                if (heldAt?.half === e.half && (!c || of(r.state, c) !== me)) { st.lost++; heldAt = null; }
            } else if (e.e === 'touchdown' && e.coach === me) { st.tds++; if (flying) st.throwTds!++; st.tdTurns += driveTurns; if (receiving) st.driveTds++; }
            else if (e.e === 'turnover' && e.coach === me) st.turnovers++;
            else if (e.e === 'pass') { passing = of(s, e.player) === me; if (passing) st.passes++; }
            else if (e.e === 'catch' && passing) { if (of(s, e.player) === me) st.caught++; passing = false; }
            else if (e.e === 'throwMate' && of(s, e.player) === me) { st.throws!++; flying = true; }
            else if (e.e === 'handoff' && of(s, e.player) === me) st.handoffs++;
            else if (e.e === 'blockDice' && of(s, e.att) === me) st.blocks++;
            else if (e.e === 'foul' && of(s, e.player) === me) st.fouls++;
            else if (e.e === 'activate' && e.as === 'blitz' && of(s, e.player) === me) st.blitzes++;
            else if (e.e === 'roll' && e.test === 'dodge' && !e.reroll && of(s, e.player) === me) st.dodges++;
            else if (e.e === 'injury' && e.result === 'cas' && of(s, e.player) === them) st.cas++;
            else if (e.e === 'turnEnd' && e.coach === me) {
                st.turns++; longest = Math.max(longest, all);
                const mine = Object.values(s.players).filter(p => p.team === me && p.at);
                const up = mine.filter(p => p.state === 'standing');
                st.standing += up.length; st.marked += up.filter(p => markers(s, p.at!, them).length > 0).length;
                if (!e.turnover) st.idle += up.filter(p => !p.acted).length / Math.max(1, up.length);
                const c = s.ball.carrier ? s.players[s.ball.carrier]! : null;
                if (c?.team === me && c.at) {
                    const on = up.filter(p => Math.abs(p.at!.x - c.at!.x) === 1 && Math.abs(p.at!.y - c.at!.y) === 1), corners = on.length;
                    // a man on a corner who changes nothing: take him away and they are no likelier to get at the ball
                    const x = ballExposure(s, c.id).p;
                    st.exposed += x; st.corners += corners;
                    st.wasted += on.filter(p => ballExposure({ ...s, players: { ...s.players, [p.id]: { ...p, at: null } } }, c.id).p < x + 0.005).length;
                    const near = up.filter(p => p !== c && Math.max(Math.abs(p.at!.x - c.at!.x), Math.abs(p.at!.y - c.at!.y)) <= 2).length;
                    st.held++; if (corners >= 3) st.cage++; if (near === 0) st.alone++;
                    const rows = Math.abs(c.at.y - endZoneRow(s, me));
                    if (heldAt?.half === s.half) { st.steps++; st.rows += heldAt.rows - rows; }
                    heldAt = { half: s.half, rows };
                } else heldAt = null;
            }
        }
        s = r.state;
    }
    return { team: race, opp, seed, home, coach, f: s.score[me], a: s.score[them], ms: performance.now() - t0, turnMs: think / Math.max(1, st.turns), maxTurnMs: longest, style: st };
}

/** The report's lines: a name, how it's worked out from the sums. */
const LINES: [string, (g: number, s: Style) => string][] = [
    ['touchdowns per drive received', (_, s) => pct(s.driveTds, s.drives)],
    ['turns taken to score', (_, s) => num(s.tdTurns, s.tds)],
    ['rows gained per turn with the ball', (_, s) => num(s.rows, s.steps)],
    ['turns ended with the ball', (_, s) => pct(s.held, s.turns)],
    ['  … in a cage (3+ corners)', (_, s) => pct(s.cage, s.held)],
    ['  … corner men who change nothing', (_, s) => pct(s.wasted, s.corners)],
    ['  … their chance to knock him down', (_, s) => pct(s.exposed, s.held)],
    ['  … nobody within 2 squares', (_, s) => pct(s.alone, s.held)],
    ['  … and lost before the next', (_, s) => pct(s.lost, s.held)],
    ['passes per game (caught)', (g, s) => `${num(s.passes, g)} (${pct(s.caught, s.passes)})`],
    ['hand-offs per game', (g, s) => num(s.handoffs, g)],
    ['block dice thrown per turn', (_, s) => num(s.blocks, s.turns)],
    ['turns with a blitz', (_, s) => pct(s.blitzes, s.turns)],
    ['dodges per turn', (_, s) => num(s.dodges, s.turns)],
    ['our players left in contact', (_, s) => pct(s.marked, s.standing)],
    ['our players who did nothing', (_, s) => pct(s.idle, s.turns)],
    ['turns ended by a turnover', (_, s) => pct(s.turnovers, s.turns)],
    ['team-mates thrown per game (scoring)', (g, s) => `${num(s.throws ?? 0, g)} (${s.throwTds ?? 0})`],
    ['casualties caused per game', (g, s) => num(s.cas, g)],
    ['fouls per game', (g, s) => num(s.fouls, g)],
];
const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : '–');
const num = (a: number, b: number) => (b ? (a / b).toFixed(1) : '–');
const sum = (rows: Row[]) => { const t = blank(); for (const r of rows) for (const k in t) t[k as keyof Style] = (t[k as keyof Style] ?? 0) + (r.style[k as keyof Style] ?? 0); return t; };

function report(rows: Row[]) {
    const coaches = (['frozen', 'new'] as const).filter(c => rows.some(r => r.coach === c));
    const teams = Object.keys(LINEUPS).filter(t => rows.some(r => r.team === t));
    for (const race of teams.length > 3 ? [] : teams) {
        const by = coaches.map(c => rows.filter(r => r.team === race && r.coach === c));
        const line = (name: string, f: (r: Row[]) => string) => console.log(name.padEnd(36) + by.map(r => f(r).padStart(16)).join(''));
        console.log(`\n── ${race} ──`.padEnd(37) + coaches.map(c => c.padStart(16)).join(''));
        line('games', r => String(r.length));
        line('won–drawn–lost', r => `${r.filter(x => x.f > x.a).length}–${r.filter(x => x.f === x.a).length}–${r.filter(x => x.f < x.a).length}`);
        line('touchdowns', r => `${r.reduce((n, x) => n + x.f, 0)}–${r.reduce((n, x) => n + x.a, 0)}`);
        for (const [name, f] of LINES) line(name, r => f(r.length, sum(r)));
        line('thinking per turn (longest)', r => `${Math.round(r.reduce((n, x) => n + x.turnMs, 0) / r.length)} (${Math.round(Math.max(...r.map(x => x.maxTurnMs)))}) ms`);
    }
    // the same team on the same seeds under both coaches: the difference game by game, with its standard error
    const pts = (r: Row) => Math.sign(r.f - r.a);
    for (const race of ['all', ...teams]) {
        const d: number[] = [], td: number[] = [];
        for (const n of rows.filter(r => r.coach === 'new' && (race === 'all' || r.team === race))) {
            const o = rows.find(r => r.coach === 'frozen' && r.team === n.team && r.opp === n.opp && r.seed === n.seed && r.home === n.home);
            if (o) { d.push(pts(n) - pts(o)); td.push(n.f - n.a - (o.f - o.a)); }
        }
        if (!d.length) continue;
        const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length;
        const se = (x: number[]) => Math.sqrt(x.reduce((a, b) => a + (b - mean(x)) ** 2, 0) / Math.max(1, x.length - 1) / x.length);
        const show = (x: number[]) => `${mean(x) >= 0 ? '+' : ''}${mean(x).toFixed(2)} ± ${se(x).toFixed(2)}`;
        if (race === 'all') console.log('\nnew coach against the frozen one, per game (± one standard error; under two of them it may be chance)');
        console.log(`  ${race.padEnd(17)} wins less losses ${show(d)}   touchdown difference ${show(td)}   (${d.length} pairs)`);
    }
}

const arg = (n: string) => { const i = process.argv.indexOf(n); return i < 0 ? undefined : process.argv[i + 1]; };
if (process.argv[1] === fileURLToPath(import.meta.url)) {
    if (arg('--report')) { report(readFileSync(arg('--report')!, 'utf8').trim().split('\n').map(l => JSON.parse(l) as Row)); process.exit(0); }
    const seeds = Number(process.argv[2]?.startsWith('--') ? 4 : process.argv[2] ?? 4), from = Number(arg('--from') ?? 0);
    const asked = !arg('--team') ? TRIO : arg('--team') === 'others' ? Object.keys(OTHERS) : arg('--team')!.split(',');
    const jobs: [string, string, number, boolean, 'new' | 'frozen'][] = [];
    for (let g = from; g < from + seeds; g++) for (const c of ['frozen', 'new'] as const) for (const x of asked) for (const y of TRIO) for (const h of [true, false])
        if ((!arg('--only') || arg('--only') === c)) jobs.push([x, y, g, h, c]);
    const part = arg('--part');
    if (part) {
        // a worker: its share of the games, one JSON line each
        const [k, of] = part.split('/').map(Number) as [number, number];
        jobs.forEach((j, i) => { if (i % of === k) console.log(JSON.stringify(play(...j))); });
    } else {
        const procs = Number(arg('--procs') ?? availableParallelism()), t0 = Date.now(), out: string[] = [];
        console.log(`${jobs.length} games on ${procs} processes`);
        await Promise.all(Array.from({ length: procs }, (_, k) => new Promise<void>((done, fail) => {
            const c = spawn('npx', ['tsx', fileURLToPath(import.meta.url), ...process.argv.slice(2), '--part', `${k}/${procs}`], { stdio: ['ignore', 'pipe', 'inherit'] });
            let buf = '';
            c.stdout.on('data', (d: Buffer) => { buf += d; });
            c.on('close', code => { out.push(...buf.trim().split('\n').filter(Boolean)); if (code) fail(new Error(`a worker stopped (${code})`)); else done(); });
        })));
        const file = arg('--json') ?? join(tmpdir(), 'trio.jsonl');
        writeFileSync(file, `${out.join('\n')}\n`);
        report(out.map(l => JSON.parse(l) as Row));
        console.log(`\n${((Date.now() - t0) / 1000).toFixed(0)} s; every game in ${file} (--report <file> prints this again)`);
    }
}
