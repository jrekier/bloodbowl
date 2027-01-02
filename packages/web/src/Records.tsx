// A league's records: the best of its players, the luck of its coaches, and its dead. Sums made by the server.

import { luckOf, type LeagueRecords, type Star } from '@bb/shared';
import { useEffect, useState } from 'react';
import { api } from './api';
import { HintTitle, StarRow } from './Coach';
import { link } from './nav';
import { CoachLink } from './Shell';

export function Records({ id }: { id: string }) {
    const [r, setR] = useState<LeagueRecords | null>(null);
    useEffect(() => { api<LeagueRecords>('GET', `/api/leagues/${id}/records`).then(setR, () => {}); }, [id]);
    if (!r) return <div className="empty">The scribes are counting…</div>;
    if (r.games === 0) return <div className="empty">No confirmed game yet: nothing to boast about.</div>;
    const board = (title: string, list: Star[], n: (s: Star) => number) => list.length > 0 && (
        <section className="card parchment"><h2 className="card-h">{title}</h2>{list.map(s => <StarRow key={s.teamId + s.pid} s={s} sub={`${s.position}, ${s.team}`} n={n(s)} />)}</section>
    );
    return (
        <div className="coach-grid">
            {board('Touchdowns', r.scorers, s => s.td)}
            {board('Casualties', r.hitters, s => s.cas)}
            {board('Kills', r.killers, s => s.kills)}
            {board('Completions', r.throwers, s => s.comp)}
            {board('Interceptions', r.thieves, s => s.int)}
            {r.luck.length > 0 && (
                <section className="card parchment">
                    <HintTitle title="Nuffle’s favourites">
                        <p><b>+3%</b>: three more successes in every hundred rolls than average luck would give.</p>
                        <p>Rolls are dodges, rushes, pick-ups, passes and the like, in matches in the app.</p>
                    </HintTitle>
                    {r.luck.map(({ coach, luck }) => {
                        const d = luck.passed - luck.expected;
                        return <div key={coach} className="rec-row"><span className="grow"><b><CoachLink name={coach} /></b><span className="sub">{luck.passed} of {luck.tests} rolls succeeded; average luck gives {Math.round(luck.expected)}</span></span>
                            <span className="rec-n">{d >= 0 ? '+' : '−'}{Math.abs(luckOf(luck)).toFixed(1)}%</span></div>;
                    })}
                </section>
            )}
            {(r.biggestWin || r.bloodiest) && (
                <section className="card parchment">
                    <h2 className="card-h">Games to remember</h2>
                    {r.biggestWin && <a className="rec-row" {...link(`/games/${r.biggestWin.gameId}`)}><span className="grow"><b>Biggest win</b><span className="sub">{r.biggestWin.text}</span></span></a>}
                    {r.bloodiest && <a className="rec-row" {...link(`/games/${r.bloodiest.gameId}`)}><span className="grow"><b>Bloodiest</b><span className="sub">{r.bloodiest.text}</span></span></a>}
                </section>
            )}
            {r.fallen.length > 0 && (
                <section className="card parchment">
                    <h2 className="card-h">The fallen</h2>
                    {r.fallen.map((f, i) => <a key={i} className="rec-row" {...link(`/games/${f.gameId}`)}><span className="grow"><b>{f.name}</b><span className="sub">{f.team}{f.by ? ` · killed by ${f.by}` : ''}</span></span></a>)}
                </section>
            )}
        </div>
    );
}
