import { useState } from 'react';
import { useHotseat } from './hotseat';
import { Match } from './Match';
import { css, LOGOS, ROSTERS } from './teams';

export function App() {
    const hs = useHotseat();
    if (hs.game) return <Match hs={hs} />;
    return <NewMatch onStart={hs.start} />;
}

function NewMatch({ onStart }: { onStart: (home: string, away: string) => void }) {
    const [home, setHome] = useState('humans');
    const [away, setAway] = useState('orcs');
    const picker = (label: string, value: string, set: (k: string) => void, other: string) => (
        <section className="pick">
            <div className="pick-h">{label}</div>
            <div className="pick-grid">
                {ROSTERS.map(r => (
                    <button key={r.key} className={`pick-team ${value === r.key ? 'on' : ''}`} disabled={r.key === other}
                            style={value === r.key ? { borderColor: css(r.colour), boxShadow: `inset 0 3px 0 ${css(r.colour)}` } : undefined}
                            onClick={() => set(r.key)}>
                        <img src={LOGOS[r.key]} alt="" />
                        <span className="pick-name">{r.name}</span>
                        <span className="pick-race">{r.race === 'imperialnobility' ? 'Imperial Nobility' : r.race[0]!.toUpperCase() + r.race.slice(1)}</span>
                    </button>
                ))}
            </div>
        </section>
    );
    return (
        <div className="newmatch">
            <header><div className="wordmark">BLOOD BOWL<span>.</span></div><div className="sub">Hot-seat · BB7 · both coaches on this device</div></header>
            {picker('HOME', home, setHome, away)}
            {picker('AWAY', away, setAway, home)}
            <button className="btn pri wide" onClick={() => onStart(home, away)}>Kick off</button>
            <p className="fine">Early build: move, rush, dodge, block, push, the ball and turnovers are in. Toss, set-up, kick-off, passing and most skills come next — players line up in a fixed formation for now.</p>
        </div>
    );
}
