// About this app: that it's an unofficial fan project, and who made the art it uses.

import type { Me } from '@bb/shared';
import { ICONS_CREDIT, LOGOS_CREDIT, SPRITES, type Credit } from './creditList';
import { Page, TopBar } from './Shell';

function Rows({ items }: { items: Credit[] }) {
    return (
        <dl className="credits">
            {items.map(c => (
                <div key={c.what}>
                    <dt>{c.what}</dt>
                    <dd>By {c.by}{c.via ? <>, via {c.via}</> : null}.</dd>
                </div>
            ))}
        </dl>
    );
}

export function Credits({ me, onSignOut }: { me: Me | null; onSignOut: () => void }) {
    return (
        <>
            <TopBar me={me} onSignOut={onSignOut} here="credits" />
            <Page>
                <header><h1 className="page-h">Credits</h1></header>
                <section className="card parchment credits-card">
                    <div className="h">An unofficial fan project</div>
                    <p>A free app made by and for a group of friends who play Blood Bowl. Nothing in it is for sale.</p>
                    <p>It is not made, endorsed or sponsored by Games Workshop, and has no connection with them. Blood Bowl, the
                        Blood Bowl logo and the names of its teams, races, players and places are trademarks of Games Workshop Ltd,
                        used here without permission and with no challenge to their status intended. The rules it plays are
                        Games Workshop's: to play, you need their rulebook.</p>
                </section>
                <section className="card parchment credits-card">
                    <div className="h">Player figures</div>
                    <Rows items={SPRITES} />
                    <p className="fine left">Thank you to everyone who drew them. If one of them is yours and you would like your
                        name here, a different name, or the figure taken out, tell the commissioner and it will be done.</p>
                </section>
                <section className="card parchment credits-card">
                    <div className="h">Team logos</div>
                    <Rows items={LOGOS_CREDIT} />
                </section>
                <section className="card parchment credits-card">
                    <div className="h">Icons</div>
                    <Rows items={ICONS_CREDIT} />
                </section>
            </Page>
        </>
    );
}
