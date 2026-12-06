// npx tsx test/habits.ts — bot v bot, Sevens and Classic: how often players are pushed into the crowd, how many stand
// on a sideline at the end of their turn, and the shape round the ball carrier (corners vs straight beside him, and
// whether the open corner is the one they can get at most easily).
import { botBrain, CLASSIC_TEAMS, def, playGame, TEAMS } from './harness.js';
for (const [rs, teams] of [['bb7', TEAMS], ['bb11', CLASSIC_TEAMS]] as const) {
    const t = { crowdSurfed: 0, onSideline: 0, turns: 0, corners: 0, sides: 0, turnsWithBall: 0, badCorner: 0, lostBall: 0, td: 0, games: 0 };
    for (let k = 0; k < 2; k++) for (let i = 0; i < teams.length; i++) {
        const j = (i + 1 + k) % teams.length;
        const r = playGame(`crowd-${rs}-${k}-${i}`, def(teams[i]!), def(teams[j]!), { home: botBrain('home', k * 10 + i), away: botBrain('away', k * 10 + j + 50) }, 60000, rs);
        for (const c of ['home', 'away'] as const) for (const key of ['crowdSurfed', 'onSideline', 'turns', 'corners', 'sides', 'turnsWithBall', 'badCorner', 'lostBall'] as const) t[key] += r.stats[c][key];
        t.td += r.score.home + r.score.away; t.games++;
    }
    console.log(`${rs}: ${t.games} games · ${(t.crowdSurfed / t.games).toFixed(2)} pushed into the crowd per game · ${(t.onSideline / t.turns).toFixed(2)} on a sideline per turn end · round the carrier: ${(t.corners / t.turnsWithBall).toFixed(2)} on corners, ${(t.sides / t.turnsWithBall).toFixed(2)} beside him, most threatened corner left open ${Math.round((t.badCorner / t.turnsWithBall) * 100)}% · ball lost by our next turn ${Math.round((t.lostBall / t.turnsWithBall) * 100)}% · ${(t.td / t.games).toFixed(2)} TDs a game`);
}
