// Who made what we use. Player figures and logos belong to the people who drew them; if one of them asks for a
// name to be added or changed, or an image taken out, change it here (and the files in public/assets).

export interface Credit { what: string; files: string[]; by: string; via: string }

/** Player figures: all from FUMBBL's icon sets (a base column and a team-colour column). */
export const SPRITES: Credit[] = [
    {
        what: 'Every team',
        files: ['human.gif', 'orc.gif', 'dwarf.gif', 'skaven.gif', 'goblin.gif', 'halfling.gif', 'ogre.gif', 'imperialnobility.gif',
            'chaosdwarf.gif', 'snotling.gif', 'necromantic.gif', 'khorne.gif', 'bretonnian.png', 'undead.png', 'woodelf.png', 'halfling.png'],
        by: "FUMBBL's community icon artists",
        via: 'fumbbl.com',
    },
];

export const LOGOS_CREDIT: Credit[] = [
    { what: 'Team logos', files: ['*_BB2025.svg'], by: 'Tourplay', via: 'tourplay.net' },
    { what: 'Bretonnian logo', files: ['Bretonnian_BB2025.svg'], by: 'traced from an image the commissioner supplied', via: '' },
];

/** Icons not drawn here. */
export const ICONS_CREDIT: Credit[] = [
    { what: 'The ball, the whistle, the cleats and the open door', files: ['sports_football', 'sports', 'shoe_cleats', 'door_open'], by: 'Material Symbols (Google), Apache License 2.0', via: 'fonts.google.com/icons' },
    { what: 'The mitt for a pass caught', files: ['glove-fill'], by: 'MingCute, Apache License 2.0', via: 'mingcute.com' },
    { what: 'The helmet for a casualty caused', files: ['football-helmet'], by: 'Material Design Icons (Pictogrammers), Apache License 2.0', via: 'pictogrammers.com' },
];
