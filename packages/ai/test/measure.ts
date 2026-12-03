// npx tsx test/measure.ts [games-per-pairing]: how the bot does against a random coach and against itself.
import { botBrain, def, playGame, randomBrain, TEAMS } from './harness.js';
const N = Number(process.argv[2] ?? 2);
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '–');
const names = TEAMS.map(t => t.name);
const only = process.argv[3];
for (const mode of ['bot v random', 'random v bot', 'bot v bot'] as const) {
    if (only && !mode.startsWith(only)) continue;
    let w = 0, d = 0, l = 0, tdFor = 0, tdAg = 0, acts = 0, ms = 0, games = 0, unfinished = 0;
    const st = { passes: 0, completions: 0, handoffs: 0, turnsWithBall: 0, escorted: 0, caged: 0, blocks: 0, cas: 0, fouls: 0, sentOff: 0 };
    const perTeam: Record<string, [number, number]> = {};
    for (let k = 0; k < N; k++) for (let i = 0; i < TEAMS.length; i++) for (let j = 0; j < TEAMS.length; j++) {
        if (i === j) continue;
        const seed = `${mode}-${k}-${i}-${j}`;
        const brains = mode === 'bot v random' ? { home: botBrain('home', k * 100 + i), away: randomBrain('away', k * 100 + j) }
            : mode === 'random v bot' ? { home: randomBrain('home', k * 100 + i), away: botBrain('away', k * 100 + j) }
            : { home: botBrain('home', k * 100 + i), away: botBrain('away', k * 100 + j + 7) };
        const r = playGame(seed, def(TEAMS[i]!), def(TEAMS[j]!), brains);
        games++; acts += r.actions; ms += r.ms; if (!r.finished) unfinished++;
        const [me, them] = mode === 'random v bot' ? [r.score.away, r.score.home] : [r.score.home, r.score.away];
        tdFor += me; tdAg += them;
        const mySide = mode === 'random v bot' ? 'away' : 'home';
        for (const k of Object.keys(st) as (keyof typeof st)[]) st[k] += r.stats[mySide][k];
        if (me > them) w++; else if (me < them) l++; else d++;
        if (mode === 'bot v bot') {
            const h = names[i]!, a = names[j]!;
            perTeam[h] ??= [0, 0]; perTeam[a] ??= [0, 0];
            perTeam[h]![0] += r.score.home; perTeam[h]![1]++; perTeam[a]![0] += r.score.away; perTeam[a]![1]++;
        }
    }
    console.log(`${mode}: ${games} games · W${w} D${d} L${l} · TDs ${(tdFor / games).toFixed(2)} for, ${(tdAg / games).toFixed(2)} against per game · ${Math.round(acts / games)} actions, ${Math.round(ms / games)} ms per game${unfinished ? ` · ${unfinished} UNFINISHED` : ''}`);
    console.log(`  per game (${mode.startsWith('random') ? 'the bot, away' : 'home side'}): ${(st.blocks / games).toFixed(1)} blocks, ${(st.cas / games).toFixed(2)} casualties caused, ${(st.passes / games).toFixed(2)} passes (${st.completions} caught of ${st.passes}), ${(st.handoffs / games).toFixed(2)} hand-offs, ${(st.fouls / games).toFixed(2)} fouls (${st.sentOff} sent off); with the ball, carrier had 2+ team-mates next to him at end of turn ${pct(st.escorted, st.turnsWithBall)}, 3+ ${pct(st.caged, st.turnsWithBall)} (${st.turnsWithBall} turns)`);
    if (mode === 'bot v bot') console.log('  TDs per game by team:', Object.entries(perTeam).map(([n, [td, g]]) => `${n} ${(td / g).toFixed(2)}`).join(', '));
}
