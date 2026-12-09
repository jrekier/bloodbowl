// League teams: the experienced teams of the league we play in, brought in from their Tourplay sheets to practise
// against. They are listed on their own tab of the Practice screen, apart from the stock practice teams.
//
// To add a team:
//   1. Put its file here, named after the team (e.g. `grimtooths-ladz.json`), in the same shape as the others:
//      name, race (a key of races.json: humans, orcs, dwarfs, skaven, imperialnobility), colour and awayColour (RGB),
//      rerolls, apothecary, cheerleaders, assistantCoaches, fanFactor, tv and treasury (gp, as on the sheet), and the
//      players: name, pos (the position as races.json names it), ma, st, ag, pa (null for none), av, skills — the
//      numbers and skills as the sheet shows them, advancements and injuries included. Sprites are optional: without
//      one, a player gets his position's look.
//   2. Import it below and add it to LEAGUE_TEAMS with a short key (letters, digits and dashes).

import kneecapSmashers from './kneecap-smashers.json' with { type: 'json' };
import trashPandas from './trash-pandas.json' with { type: 'json' };

export const LEAGUE_TEAMS: [key: string, team: unknown][] = [
    ['kneecap-smashers', kneecapSmashers],
    ['trash-pandas', trashPandas],
];
