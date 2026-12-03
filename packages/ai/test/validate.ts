// Re-check a tuned playbook on seeds the tuner never saw: npx tsx test/validate.ts <style> '<json overrides>' [seeds-per-opponent]
import { newMatch } from '@bb/rules';
import { Bot, makeup, type Style } from '../src/index.js';
import { botBrain, def, playGame, TEAMS } from './harness.js';
const style = process.argv[2]!, over = JSON.parse(process.argv[3] ?? '{}') as Partial<Style>, K = Number(process.argv[4] ?? 2);
const styleOf = (i: number) => { const { state } = newMatch({ seed: 'x', home: def(TEAMS[i]!), away: def(TEAMS[(i + 1) % 5]!) }); const b = makeup(state, 'home').bash; return b > 6.3 ? 'Bash' : b < 4.6 ? 'Agile' : 'Balanced'; };
const mine = TEAMS.map((_, i) => i).filter(i => styleOf(i) === style);
const run = (o: Partial<Style>) => {
    let pts = 0, td = 0, n = 0;
    for (const i of mine) for (let j = 0; j < TEAMS.length; j++) { if (j === i) continue;
        for (let k = 0; k < K; k++) for (const home of [true, false]) {
            const us = new Bot(home ? 'home' : 'away', 1000 + k * 31 + j, { [style]: o }), them = botBrain(home ? 'away' : 'home', 2000 + k * 17 + i);
            const r = playGame(`fresh-${style}-${i}-${j}-${k}-${home}`, def(TEAMS[home ? i : j]!), def(TEAMS[home ? j : i]!), home ? { home: us, away: them } : { home: them, away: us });
            const [a, b] = home ? [r.score.home, r.score.away] : [r.score.away, r.score.home];
            pts += a > b ? 3 : a === b ? 1 : 0; td += a - b; n++;
        } }
    return `${(pts / n).toFixed(2)} pts/game, TD diff ${(td / n).toFixed(2)} (${n} games)`;
};
console.log(`${style} standard: ${run({})}`);
console.log(`${style} tuned ${JSON.stringify(over)}: ${run(over)}`);
