// The rules glossary: a short explanation of every skill, trait and team special rule the app knows, plus a few core
// procedures (block dice, injuries), for quick look-up in the team builder and during a match.
//
// Written in our own words, NOT copied from the rulebook: the summaries are meant to remind a coach how a rule works,
// and the `app` notes say how this app plays it where that matters. `draft` marks a summary of a skill the engine
// doesn't play yet that still has to be checked against the 2025 rulebook.

import { SKILLS, SKILLS_IN_PLAY, SPECIAL_RULES, SPECIAL_RULES_IN_PLAY, SPECIAL_RULES_OFF_PITCH } from './races.js';
import { learnableSkills, skillCategory, type SkillCategory } from './skills.js';

export type RuleKind = 'skill' | 'trait' | 'team rule' | 'basics' | 'block die' | 'weather' | 'prayer' | 'desperate measure' | 'sevens';
export type RuleStatus = 'in play' | 'not yet' | 'off the pitch';

export interface RuleEntry {
    name: string;
    kind: RuleKind;
    /** Skills: the rulebook category (traits: 'trait'). */
    category?: SkillCategory;
    /** One or two short sentences. */
    summary: string;
    /** How this app plays it, where that differs from what a coach might expect or is simplified. */
    app?: string;
    /** Skills and team rules: does the engine act on it? */
    status?: RuleStatus;
    /** Summary not yet checked against the rulebook. */
    draft?: boolean;
    /** Other names it is searched by. */
    aka?: string[];
}

interface Text { s: string; app?: string; draft?: true; aka?: string[] }

/** Every skill and trait. Keyed by the name the app uses (SKILLS, races.json, the league team files). */
const SKILL_TEXT: Record<string, Text> = {
    // ── General ──
    'Block': { s: 'On a Both Down they may choose to stay on their feet. The other player still goes down unless they have Block too.' },
    'Dauntless': { s: 'Blocking someone stronger, they roll a D6 and add their ST. If the total beats the target\'s ST, they block as if their ST equalled the target\'s.' },
    'Fend': { s: 'When they are pushed back, the blocker may not follow up.', app: 'A Juggernaut on a Blitz ignores it.' },
    'Frenzy': { s: 'They must follow up whenever they push someone back. If the target is still standing after the push, they must throw a second block at them (on a Blitz this costs another square of movement).' },
    'Kick': { s: 'When they take the kick-off, it deviates on a D3 instead of a D6. They must stand behind the line of scrimmage and outside the wide zones.', app: 'Applied automatically if one of them stands there. In Sevens: two D3s, the lower counts. The default kicking formation puts him in place.' },
    'Pro': { s: 'Once per activation, after they fail a roll, a D6: on 3+ they may re-roll it.', app: 'Offered before a team re-roll. A Team Captain gets Pro for free.' },
    'Steady Footing': { s: 'If they are knocked down or fall over during their own activation, a D6: on a 6 they stay on their feet and carry on, with no turnover.', app: 'Not on fouls or bomb blasts. The D6 may be re-rolled with Pro or a team re-roll.' },
    'Strip Ball': { s: 'When they block the ball carrier and push them back (Push or Stumble), the carrier drops the ball in the square they are pushed to.', app: 'Sure Hands stops it.' },
    'Sure Hands': { s: 'They may re-roll a failed attempt to pick up the ball, and Strip Ball doesn\'t work against them.' },
    'Tackle': { s: 'Opponents next to them can\'t use Dodge: not to re-roll a dodge out of their tackle zone, nor to stay up on a Stumble when they block them.' },
    'Taunt': { s: 'When they are pushed back, their coach may decide that the blocker must follow up.', app: 'A Frenzied blocker follows up anyway; Fend still prevents it.' },
    'Wrestle': { s: 'On a Both Down, in a block they throw or receive, they may put both players Prone instead: no armour rolls, and no turnover.', app: 'A Juggernaut on a Blitz ignores it.' },

    // ── Agility ──
    'Catch': { s: 'They may re-roll a failed catch (passes, hand-offs, kick-offs, bouncing balls).' },
    'Diving Catch': { s: '+1 to catch an accurate pass aimed at them, and they may try to catch a ball that lands in an empty square next to them.', app: 'Applied automatically. The catch is tried from their own square.' },
    'Diving Tackle': { s: 'When an opponent dodges out of their tackle zone and passes the roll, they may dive: −2 to that dodge, and they land Prone in the square the dodger left.' },
    'Dodge': { s: 'Once a turn they may re-roll a failed dodge. On a Stumble against them they stay up and are only pushed back (unless the blocker has Tackle).' },
    'Defensive': { s: 'During the opponent\'s turn, opponents next to them can\'t use Guard.' },
    'Hit and Run': { s: 'After they block and are still standing, they may move one free square, to a square no opponent marks. Once per activation.', app: 'The squares they may run to are shown in gold.' },
    'Jump Up': { s: 'Standing up costs them no movement. A Prone player with it may even stand up to block, after an Agility test.' },
    'Leap': { s: 'They may jump over any adjacent square, occupied or not, to an empty square two away, and the jump is a little easier.' },
    'Safe Pair of Hands': { s: 'If they go down holding the ball, they may first set it down in an empty square next to them, instead of letting it bounce.' },
    'Side Step': { s: 'When they are pushed back, they pick the square they are pushed to: any empty square next to them.' },
    'Sprint': { s: 'They may Rush three times in an activation instead of two.' },
    'Sure Feet': { s: 'Once a turn they may re-roll a failed Rush.' },

    // ── Strength ──
    'Arm Bar': { s: 'When an opponent falls trying to dodge, jump or leap out of their tackle zone, +1 to the armour or the injury roll.' },
    'Brawler': { s: 'When they block, they may re-roll one Both Down die.', app: 'Once per activation, on a Block (not a Blitz); with Frenzy, the first block only.' },
    'Break Tackle': { s: 'Once a turn, a failed dodge gets +1 (+2 if they have ST 5 or more), which may turn it into a success.' },
    'Bullseye': { s: 'When they throw (or kick) a team-mate, they may re-roll one of the scatters, and a superb throw scatters twice instead of three times.', app: 'Wording of the 2026 errata. Only for players with Throw Team-Mate or Kick Team-Mate.' },
    'Grab': { s: 'When they push a player back, they pick the square the target is pushed to, among the empty squares next to the target. Side Step beats it.', draft: true },
    'Guard': { s: 'They give assists to their team-mates\' blocks even when an opponent marks them.', app: 'Blocks only, not fouls (2025 wording). Defensive cancels it during its owner\'s turn.' },
    'Juggernaut': { s: 'On a Blitz, a Both Down may count as a Push, and the target can\'t use Fend, Stand Firm or Wrestle.' },
    'Mighty Blow': { s: '+1 to the armour or the injury roll of a player they knock down with a block.', aka: ['MB'] },
    'Multiple Block': { s: 'They may block two opponents next to them at once. Both blocks are at −2 ST, and they can\'t follow up.', app: 'Offered as a choice of pairs in the action panel.' },
    'Piling On': { s: 'An older skill (no longer in the 2025 tables): after knocking someone down, they may go Prone themselves to re-roll the armour or injury roll.', draft: true },
    'Stand Firm': { s: 'They may choose not to be pushed back.', app: 'A Juggernaut on a Blitz ignores it.' },
    'Strong Arm': { s: '+1 when they throw a team-mate.' },
    'Thick Skull': { s: 'An injury roll of 8 against them (7 if they\'re Stunty) is Stunned rather than KO.' },

    // ── Passing ──
    'Accurate': { s: '+1 to their Quick and Short passes.', app: 'Not on a Throw Bomb.' },
    'Cannoneer': { s: '+1 to their Long passes and Long Bombs.' },
    'Cloud Burster': { s: 'Nobody may try to intercept their passes, except players with Very Long Legs.' },
    'Give and Go': { s: 'After a hand-off, they may carry on with their move.' },
    'Hail Mary Pass': { s: 'They may throw the ball (or a bomb) to any square on the pitch, rolled as a Long Bomb. It always scatters three times, however good the roll, and can\'t be intercepted.', app: 'Not in a Blizzard, which allows only Quick and Short passes.' },
    'Leader': { s: 'If they are on the pitch when a half starts, their team has one more team re-roll for it. It can only be used while a Leader is on the pitch, and is lost if they all leave as casualties or are sent off.', app: 'Spent before the team\'s own. Nobody may learn it in Sevens.' },
    'Nerves of Steel': { s: 'Being marked gives no penalty on their passes and their catches.', app: 'Not on a Throw Bomb.' },
    'On the Ball': { s: 'Lets them move a few squares (up to 3) during the opponent\'s turn: when the opponents kick off, or when one of them is about to pass.', draft: true },
    'Pass': { s: 'They may re-roll a failed pass.' },
    'Safe Pass': { s: 'If they fumble a pass, they keep hold of the ball instead of dropping it (their action still ends).', draft: true },

    // ── Devious ──
    'Dirty Player': { s: '+1 to the armour or the injury roll when they foul.' },
    'Eye Gouge': { s: 'An opponent they push back gives no assists until that player next activates.' },
    'Fumblerooski': { s: 'While they move with the ball, they may leave it in a square they move out of: no roll, no bounce, no turnover.' },
    'Lethal Flight': { s: 'When they are thrown by a team-mate and land on an opponent, +1 to that player\'s armour or injury roll, and a casualty counts as theirs.', app: 'Only for players with Right Stuff.' },
    'Lone Fouler': { s: 'When they foul with no assists on either side, they may re-roll a failed armour roll.', app: 'Applied automatically.' },
    'Pile Driver': { s: 'After knocking an opponent down with a block, if they are still beside him they may foul him for free. Then they are Placed Prone and their activation ends.', app: 'It isn\'t the team\'s foul of the turn, but they can be sent off for it.' },
    'Put the Boot In': { s: 'They give an assist to a team-mate\'s foul however many opponents mark them.' },
    'Quick Foul': { s: 'Their activation doesn\'t end when they foul: they may carry on with the movement they have left.' },
    'Saboteur': { s: 'When an opponent\'s block knocks them down, before the armour roll they may roll a D6. On a 4+ the blocker is Knocked Down too (a turnover only if he had the ball) and they are Knocked Out.', app: 'Only for players with Secret Weapon.' },
    'Shadowing': { s: 'When an opponent dodges out of their tackle zone, they may follow into the square that player left.', app: 'Applied automatically: a D6, on 4+ they step in. As many times a turn as their MA.' },
    'Sneaky Git': { s: 'When they foul, doubles on an armour roll that doesn\'t break armour don\'t get them sent off.', app: 'Applied automatically.' },
    'Violent Innovator': { s: 'League play: they earn Star Player Points for casualties caused with special actions (Stab, Breathe Fire, chainsaws…).', app: 'Only for players with such an action.' },

    // ── Mutation ──
    'Big Hand': { s: 'They ignore everything that counts against them when they pick up the ball: opponents marking them, Pouring Rain.' },
    'Claws': { s: 'When they knock a player down with a block, that player\'s armour breaks on an 8 or more, whatever their AV.', app: 'Not against Iron Hard Skin.' },
    'Disturbing Presence': { s: 'Every opponent within 3 squares of them gets −1 to pass, throw a team-mate or a bomb, catch, or intercept (one −1 for each such player).' },
    'Extra Arms': { s: '+1 to pick up, catch or intercept the ball.' },
    'Foul Appearance': { s: 'Anyone about to block them rolls a D6 first: on a 1 the blocker can\'t bring themselves to do it, and their activation ends.' },
    'Horns': { s: '+1 ST when they block as part of a Blitz.' },
    'Iron Hard Skin': { s: 'Opponents\' modifiers (assists, Mighty Blow, Dirty Player…) don\'t apply to their armour roll, and Claws doesn\'t work on them.' },
    'Monstrous Mouth': { s: 'Instead of a block they may Chomp an opponent they mark: a D6, and on a 3+ he can\'t leave his square while they go on marking him. Strip Ball doesn\'t work against them.', app: 'A Chomped player can still be pushed, which ends it.' },
    'Prehensile Tail': { s: 'An opponent trying to dodge out of their tackle zone gets an extra −1.' },
    'Tentacles': { s: 'When an opponent tries to dodge, jump or leap out of a square they mark, a D6 plus their Strength, less his: on 6 or more (or a natural 6) he stays where he is and his activation ends.', app: 'Rolled automatically, by the strongest of them if there are several. Not against a Pogo.' },
    'Two Heads': { s: '+1 to their dodges.' },
    'Very Long Legs': { s: '+1 when they Jump or Leap, +2 when they try to intercept a pass, and Cloud Burster doesn\'t stop them intercepting.' },

    // ── Traits ──
    'Always Hungry': { s: 'When they throw a team-mate, on a 1 they try to eat the team-mate instead: another 1 and the team-mate is gone for good; otherwise the team-mate squirms free (a fumble).' },
    'Animal Savagery': { s: 'When they activate, a D6 (+2 if they mean to Block or Blitz): on 4+ they act normally. Otherwise they lash out at a team-mate next to them, or, if there is none, lose their action and their tackle zone until they next activate.', app: 'After lashing out at a team-mate they carry on.' },
    'Bombardier': { s: 'Instead of moving, they may throw a bomb, once a turn for their team. A bomb that lands explodes, knocking down players around it.', app: 'They must already be on their feet. A bomb caught by another Bombardier is thrown on at once.' },
    'Bone Head': { s: 'When they activate, a D6: on a 1 they forget what they were doing. Their action is lost, and they have no tackle zone and give no assists until they next activate.' },
    'Breathe Fire': { s: 'Instead of block dice, they breathe fire on an adjacent opponent: a D6 (−1 if the target has ST 5+). A 6: knocked down. 4–5: placed Prone (no armour roll). 2–3: nothing. 1 or less: they are knocked down themselves.', app: 'Ends their activation, even a Blitz.' },
    'Hatred (Troll)': { s: 'Blocking a Troll, they may re-roll one Player Down result.', app: 'A Troll is anyone whose position is Troll or Trained Troll.', aka: ['Hatred'] },
    'Insignificant': { s: 'A team may not field more players with this trait than players without it.', app: 'A drafting limit; nothing to do in a match.' },
    'Loner': { s: 'They don\'t play well with the team: to use a team re-roll they must first roll a D6 and reach their Loner number (usually 4+). Fail and the re-roll is wasted.', app: 'The number shows on their card, e.g. Loner (4+).' },
    'No Ball': { s: 'They can never hold the ball. A ball that comes to them bounces away.' },
    'Pogo': { s: 'They may bound over the square in front of them to an empty square two away, whatever is in between, as often as their movement allows.' },
    'Projectile Vomit': { s: 'Instead of block dice, they vomit on an adjacent opponent: on 2+ the target makes an armour roll; on a 1 they soil themselves and make the armour roll.' },
    'Really Stupid': { s: 'When they activate, a D6: they need 4+, or 2+ with a team-mate next to them who isn\'t Really Stupid. Fail and their action is lost, and they have no tackle zone until they next activate.' },
    'Regeneration': { s: 'When they suffer a casualty, a D6: on 4+ they recover and go to the reserves instead.', app: 'A Mortuary Assistant or Plague Doctor may let a failed roll be tried again once a game.' },
    'Right Stuff': { s: 'A team-mate with Throw Team-Mate may throw them. They try to land on their feet where they come down.' },
    'Secret Weapon': { s: 'At the end of every drive they play, they are sent off by the referee. A Bribe may keep them on.', app: 'A team with a Bribe in hand is asked whether to try.' },
    'Stab': { s: 'Instead of block dice, they stab an adjacent opponent: the target makes an armour roll (and an injury roll if it breaks). No one is pushed, and it isn\'t a turnover if it fails.' },
    'Stunty': { s: 'They ignore the −1 for being marked when they dodge, but they are easier to hurt (a different injury table: Badly Hurt on a 9) and worse at being caught or intercepting.' },
    'Dump-off': { s: 'When an opponent is about to Block them (or Stab, Vomit or Breathe Fire on them) while they hold the ball, they may first throw a Quick Pass. It can\'t cause a turnover; then the block goes on.' },
    'Punt': { s: 'A Special Action, one a turn: a Move, then they kick the ball. Face an End Zone or a sideline; a D6 for the direction (straight on or a diagonal), a D6 for how far. Caught by whoever is there, or it bounces. On the ground: no turnover; to the other side or into the crowd: a turnover.' },
    'Animosity': { s: 'They don\'t trust their team-mates: before a pass or hand-off to one, a D6. On a 1 they refuse, keep the ball and their activation ends.', app: 'Without a word in brackets it is Animosity (all): any team-mate counts.' },
    'Animosity (Goblin)': { s: 'They don\'t trust Goblins: before a pass or hand-off to a Goblin team-mate, a D6. On a 1 they refuse, keep the ball and their activation ends.', app: 'A Goblin is anyone with Goblin in his position\'s name; Snotlings don\'t count.' },
    'Decay': { s: '+1 to every Casualty Roll made against them, so their injuries tend to be worse.', app: 'Classic games only: Sevens makes no Casualty Roll, so there it does nothing.' },
    'Drunkard': { s: '−1 whenever they try to Rush.' },
    'Pick-me-up': { s: 'At the end of each opposing turn, a D6 for each Prone team-mate within 3 squares of them (they must be Standing): on a 5+ that player stands up.' },
    'Bloodlust (2+)': { s: 'When they activate, a D6 (+1 if they mean to Block or Blitz): on a 2+ all is well. Otherwise they carry on, but must bite a Thrall Lineman next to them before their activation ends — and before they pass, hand off or score. The Thrall takes an Injury Roll (at worst Badly Hurt). No bite: a turnover, they are Distracted and drop the ball.', app: 'A failed Block Action may be made a Move Action instead.', aka: ['Bloodlust'] },
    'Hypnotic Gaze': { s: 'A special action, as many a turn as there are players with it: they may move, then a D6 against an opponent next to them. On a 3+ he is Distracted (no tackle zone until he next acts). Either way their activation ends.', app: 'The computer coach only gazes at opponents who mark its ball carrier.' },
    'Bloodlust (3+)': { s: 'As Bloodlust (2+), but they need a 3+: when they activate, a D6 (+1 if they mean to Block or Blitz), and on less they must bite a Thrall Lineman next to them before their activation ends, or it is a turnover.' },
    'My Ball': { s: 'They never give up the ball of their own will: no Pass or Hand-off Actions, no other skill that lets go of it.' },
    'Trickster': { s: 'When an opponent blocks them, or uses a special action on them, they may first vanish and reappear in any other free square next to that opponent; then it goes on. Not against a Ball & Chain.' },
    'Chainsaw': { s: 'Instead of a block, a D6: on a 2+ the target takes an Armour roll at +3; on a 1 it kicks back and they are Knocked Down. In a Blitz their activation ends there. It can be used on a Foul too. Whenever they go down, +3 to the Armour roll against them.' },
    'Swoop': { s: 'Thrown by a team-mate, they may glide instead of scattering: pick a way to face, a D6 for the direction and a D6 for how many squares. They may then re-roll their landing.' },
    'Ball & Chain': { s: 'All they can do is swing: for each square of their move, pick a way to face and roll a D6 for the direction. No dodging. Anyone standing there is blocked, team-mates too; anyone on the ground is pushed aside and takes an Armour roll. If they go down for any reason, an Injury Roll at once, Stunned counting as KO.', app: 'Knocking down a team-mate is a turnover, as in any block. They may not learn Frenzy, Grab, Leap and the like; the app doesn\'t check.' },
    'Squig Restraint': { s: 'Team-mates within 3 squares of them (while they stand) don\'t roll for Squig Rage.' },
    'Squig Rage': { s: 'When they activate, a D6: on a 3+ they act as they like. On a 1–2 they must block an opponent they mark; with none, they may knock down a team-mate next to them and carry on, or else they are Distracted and their activation ends.' },
    'Plague Ridden': { s: 'Once a game, when their Block kills an opponent (Dead, and no apothecary saves him), a new Lineman joins the team\'s reserves. Not from Big Guys, nor players with Decay, Regeneration or Stunty.', app: 'In Sevens too: a 12 on the Injury roll is Dead there.' },
    'Take Root': { s: 'When they activate, a D6: on a 1 they are Rooted. They still take their action but can\'t move, follow up or be pushed back until they go down.' },
    'Throw Team-Mate': { s: 'They may throw a team-mate who has Right Stuff and is standing next to them.' },
    'Kick Team-Mate': { s: 'They may kick a team-mate who has Right Stuff and is standing next to them: like a Throw Team-Mate, and one a turn besides the team\'s Throw Team-Mate. A fumble: the kicked player takes an Injury Roll (Stunned counts as KO), and drops the ball if he had it.',
        app: 'The computer coach doesn\'t kick (or throw) team-mates on its own.' },
    'Timmm-ber!': { s: 'When they try to stand up, +1 to the roll for each standing team-mate next to them who isn\'t marked (a natural 1 still fails).' },
    'Titchy': { s: '+1 to their dodges, and they are too small to stop anyone: opponents dodging into their tackle zone take no penalty for them.' },
    'Unchannelled Fury': { s: 'When they activate, a D6 (+2 if they mean to Block or Blitz): on a 4+ they act; otherwise their activation ends at once.' },
    'Unsteady': { s: 'They may not take a Secure the Ball action.' },
    'Wild Animal': { s: 'When they activate, a D6 (+2 if they mean to Block or Blitz): on a 4+ they act; otherwise they do nothing this turn.', draft: true },
};

/** How the core rules work, in a line or two: the questions that come up at the table. */
const BASICS: { name: string; s: string; app?: string; aka?: string[] }[] = [
    { name: 'Block dice', s: 'Equal ST: one die. One player stronger: two dice, and the stronger one picks the result. More than twice as strong: three dice. Assists from team-mates add to ST for this.', aka: ['block', 'how many dice', 'strength'] },
    { name: 'Assists', s: 'A team-mate next to the target (for the blocker), or next to the blocker (for the target), adds +1 ST to the block, provided no other opponent marks them. Guard ignores that condition.', aka: ['assist', 'support'] },
    { name: 'Dodging', s: 'Leaving a square where an opponent marks them, a player makes an Agility test: −1 for each opponent marking the square they move into.', aka: ['tackle zone', 'marked'] },
    { name: 'Rush', s: 'After their MA is spent a player may Rush up to twice (three times with Sprint): one more square each, a D6 each, failing on a 1.', aka: ['GFI', 'going for it'] },
    { name: 'Turnover', s: 'The active team\'s turn ends at once when one of its players is knocked down or falls, a pass or hand-off isn\'t caught by a team-mate, the ball carrier is knocked down, a player is sent off, or a touchdown is scored.' },
    { name: 'Armour and injury', s: 'A player knocked down rolls 2D6 against their AV: beat it and their armour breaks, then 2D6 on the injury table: 2–7 Stunned, 8–9 KO, 10+ Casualty (Stunty: 2–6 Stunned, 7–8 KO, 9 Badly Hurt, 10+ Casualty).', aka: ['AV', 'KO', 'casualty', 'stunned'] },
    { name: 'Jump', s: 'Any player may jump over an adjacent Prone or Stunned player to an empty square on the other side: two squares of movement and an Agility test, with marking penalties from the worse of the two squares.' },
    { name: 'Secure the Ball', s: 'A special action: a pick-up on a flat 2+ (no Sure Hands), and the player stops there. Only when no standing opponent is within 2 squares of the ball.', app: 'Not for Big Guys, Unsteady or No Ball players.' },
];

/** The faces of a block die. */
const BLOCK_DIE: { name: string; s: string; aka?: string[] }[] = [
    { name: 'Attacker Down', s: 'The blocker is knocked down. A turnover.', aka: ['skull'] },
    { name: 'Both Down', s: 'Both players are knocked down, except those with Block. If the blocker goes down, it\'s a turnover. Wrestle may put both Prone instead.' },
    { name: 'Push', s: 'The target is pushed back one square; the blocker may follow up into the square the target left.', aka: ['pushed'] },
    { name: 'Stumble', s: 'The target is pushed back and knocked down, unless they have Dodge (and the blocker hasn\'t Tackle): then it\'s only a Push.', aka: ['Defender Stumbles'] },
    { name: 'POW', s: 'The target is pushed back and knocked down.', aka: ['Defender Down', 'Pow!'] },
];

const SEVENS: { name: string; s: string; aka?: string[] }[] = [
    { name: 'Sevens Veteran', s: 'One Lineman per Sevens team may be made a Veteran: MA −1, and once a game they may re-roll a failed pick-up, catch or pass, or a block that would floor them.', aka: ['Veteran'] },
];

const entry = (name: string, kind: RuleKind, t: Text, extra?: Partial<RuleEntry>): RuleEntry => ({
    name, kind, summary: t.s, ...(t.app ? { app: t.app } : {}), ...(t.draft ? { draft: true } : {}), ...(t.aka ? { aka: t.aka } : {}), ...extra,
});

/** Every skill and trait the app knows of: the 2025 skill tables plus everything on a roster. */
export const ALL_SKILL_NAMES: string[] = [...new Set([...learnableSkills(), ...SKILLS])].sort((a, b) => a.localeCompare(b));

function build(): RuleEntry[] {
    const out: RuleEntry[] = [];
    for (const name of ALL_SKILL_NAMES) {
        const t = SKILL_TEXT[name];
        if (!t) continue;                     // the coverage test catches this
        const category = skillCategory(name);
        out.push(entry(name, category === 'trait' ? 'trait' : 'skill', t, { category, status: SKILLS_IN_PLAY.has(name) ? 'in play' : 'not yet' }));
    }
    for (const [name, s] of Object.entries(SPECIAL_RULES)) {
        const status: RuleStatus = SPECIAL_RULES_IN_PLAY.has(name) ? 'in play' : SPECIAL_RULES_OFF_PITCH.has(name) ? 'off the pitch' : 'not yet';
        out.push({ name, kind: 'team rule', summary: s, status, ...(name === 'Masters of Undeath' ? { aka: ['Master of Undeath', 'Necromancer'] } : {}) });
    }
    for (const b of BASICS) out.push(entry(b.name, 'basics', b));
    for (const b of BLOCK_DIE) out.push(entry(b.name, 'block die', b));
    for (const b of SEVENS) out.push(entry(b.name, 'sevens', b));
    return out;
}

/** The glossary. The web adds the weather, Prayers and Desperate Measures, whose texts live with the rules engine. */
export const GLOSSARY: RuleEntry[] = build();

/** For tests: skills the app knows with no glossary text. */
export const skillsWithoutText = (names: Iterable<string>) => [...new Set(names)].filter(n => !SKILL_TEXT[n]);

const norm = (s: string) => s.toLowerCase().replace(/[’']/g, "'").replace(/-/g, '').replace(/\s+/g, ' ').trim();

/** Look a rule up by the name as shown anywhere in the app: "Loner (4+)", "Mighty Blow (+1)", "mighty blow", "MB". */
export function findRule(name: string, list: RuleEntry[] = GLOSSARY): RuleEntry | undefined {
    const n = norm(name), bare = norm(name.replace(/\s*\([^)]*\)\s*$/, ''));
    return list.find(r => norm(r.name) === n) ?? list.find(r => norm(r.name) === bare)
        ?? list.find(r => r.aka?.some(a => norm(a) === n || norm(a) === bare));
}

/** Search names, other names and summaries. Every word must appear; a match on the name ranks first. */
export function searchRules(query: string, list: RuleEntry[] = GLOSSARY): RuleEntry[] {
    const words = norm(query).split(' ').filter(Boolean);
    if (!words.length) return list;
    const scored: [RuleEntry, number][] = [];
    for (const r of list) {
        const name = norm(r.name), aka = (r.aka ?? []).map(norm).join(' | '), body = norm(`${r.summary} ${r.app ?? ''} ${r.kind}`);
        let score = 0, ok = true;
        for (const w of words) {
            if (name.startsWith(w) || name.includes(` ${w}`)) score += 10;
            else if (name.includes(w)) score += 6;
            else if (aka.includes(w)) score += 5;
            else if (body.includes(w)) score += 1;
            else { ok = false; break; }
        }
        if (ok) scored.push([r, score + (norm(query) === name ? 100 : 0)]);
    }
    return scored.sort((a, b) => b[1] - a[1] || a[0].name.localeCompare(b[0].name)).map(x => x[0]);
}
