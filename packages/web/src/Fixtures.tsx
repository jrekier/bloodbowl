// A league fixture: two teams face to face, each pennant flush to its own edge, names inside, an iron plaque between
// (a score, or "v"). Used by the games and challenges lists and the play-off bracket.

import { raceName, type LeagueTeam } from '@bb/shared';
import type { ReactNode } from 'react';
import { nameFit } from './decor';
import { css, light } from './kits';
import { Logo } from './Shell';

/** A team's little pennant, as hung over the game page, flush to its edge of a fixture. */
export function Pennant({ t }: { t?: Pick<LeagueTeam, 'race' | 'colour'> }) {
    if (!t) return <span className="fx-pennant" />;
    return (
        <span className={`fx-pennant ${light(t.colour) ? 'light' : ''}`} style={{ backgroundColor: css(t.colour) }}>
            <Logo race={t.race} size={30} />
        </span>
    );
}

/**
 * Two teams face to face: pennants at the edges, names inside, the plaque between (a score, or "v"). A team not known
 * yet (a play-off still to be decided) shows `waiting` ("Winner of Semi-final 1"); `seeds` go before the coach;
 * `lost` greys out the side that went out.
 */
export function Fixture({ home, away, me, middle, sub, waiting, seeds, lost }: {
    home?: LeagueTeam; away?: LeagueTeam; me: string; middle: ReactNode; sub?: ReactNode;
    waiting?: [string?, string?]; seeds?: [number?, number?]; lost?: 'home' | 'away' | null;
}) {
    const side = (t: LeagueTeam | undefined, x: 'home' | 'away') => {
        const i = x === 'home' ? 0 : 1, seed = seeds?.[i];
        return (
            <div className={`fx-side ${x}${lost === x ? ' lost' : ''}${!t && waiting?.[i] ? ' tbd' : ''}`}>
                <Pennant t={t} />
                <div className="fx-names">
                    <div className={'fx-team' + nameFit(t?.name ?? waiting?.[i])}>{t?.name ?? waiting?.[i] ?? '?'}</div>
                    <div className="fx-coach">{t && <>{seed ? <span className="fx-seed">#{seed}</span> : null}<span className="fx-race">{raceName(t.race)} · </span>{t.coach.toLowerCase() === me ? 'thee' : t.coach}</>}</div>
                </div>
            </div>
        );
    };
    return (
        <div className="fixture">
            {side(home, 'home')}
            <div className="fx-mid">
                <div className="fx-plaque">{middle}</div>
                {sub && <div className="fx-sub">{sub}</div>}
            </div>
            {side(away, 'away')}
        </div>
    );
}

