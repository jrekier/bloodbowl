// Who made what we use. Player figures and logos belong to the people who drew them; if one of them asks for a
// name to be added or changed, or an image taken out, change it here (and the files in public/assets).

export interface Credit { what: string; files: string[]; by: string; via: string }

/** Player figures. The sheets follow FUMBBL's icon format (a base column and a team-colour column). */
export const SPRITES: Credit[] = [
    {
        what: 'Humans, Orcs, Dwarfs, Skaven, Goblins, Halflings, Ogres, Imperial Nobility, Chaos Dwarfs, Snotlings, Necromantic Horror, Khorne',
        files: ['human.gif', 'orc.gif', 'dwarf.gif', 'skaven.gif', 'goblin.gif', 'halfling.gif', 'ogre.gif', 'imperialnobility.gif',
            'chaosdwarf.gif', 'snotling.gif', 'necromantic.gif', 'khorne.gif'],
        by: "FUMBBL's community icon artists",
        via: 'the first version of this app',
    },
    {
        what: 'Bretonnians, Shambling Undead, Wood Elves, the Treemen',
        files: ['bretonnian.png', 'undead.png', 'woodelf.png', 'halfling.png'],
        by: "FUMBBL's community icon artists",
        via: 'Tourplay (tourplay.net)',
    },
];

export const LOGOS_CREDIT: Credit[] = [
    { what: 'Team logos', files: ['*_BB2025.svg'], by: 'Tourplay', via: 'tourplay.net' },
    { what: 'Bretonnian logo', files: ['Bretonnian_BB2025.svg'], by: 'traced from an image the commissioner supplied', via: '' },
];
