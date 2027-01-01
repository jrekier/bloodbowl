// Between seasons: the offer to close the last one, and the page where the coach builds his team anew. Prices, limits
// and the dice come from shared and the server; this only shows them.

import {
    AGENT_FEE, DRAFT, gp, position, prices, RACES, raceName, redraftCost, redraftFaults, rehireCost,
    type EntryBody, type RedraftPlan, type Team, type TeamEntry, type TeamPlay,
} from '@bb/shared';
import { useMemo, useState } from 'react';

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** The season is over: what closing it means, and the button. */
export function SeasonOver({ offer, busy, onGo }: { offer: NonNullable<TeamPlay['redraft']>; busy: boolean; onGo: () => void }) {
    const { season: s, budget, format } = offer;
    return (
        <section className="card parchment form-card redraft-offer">
            <h2 className="card-h">The season is over</h2>
            <div>{plural(s.games, 'league game')}: {s.wins} won, {s.draws} drawn, {s.games - s.wins - s.draws} lost. For another season the team is redrafted with <b>{gp(budget)}</b>: a fresh {gp(DRAFT[format].budget)}, its treasury and a bonus for its games{format === 'bb7' ? ' won' : ''}, up to {gp(format === 'bb7' ? 750_000 : 1_300_000)}.</div>
            <div className="sub">First the off-season: the hurt recover{format === 'bb7' ? ', and every player with a skill he has learnt rolls a D6: on a 1 the first team calls him up and he is gone' : ', and niggling injuries may heal'}. Those dice are rolled once and for all.</div>
            <div className="btns"><button className="btn pri" disabled={busy} onClick={onGo}>Begin the off-season</button></div>
        </section>
    );
}

export function Redraft({ t, history, busy, newName, onSign }: { t: Team; history: TeamEntry[]; busy: boolean; newName: (pos: string, taken: string[]) => string; onSign: (plan: RedraftPlan) => void }) {
    const { format, budget } = t.redraft!, c = prices(t.race, format), D = DRAFT[format], race = RACES[t.race]!;
    const [plan, setPlan] = useState<RedraftPlan>({ keep: t.players.map(p => p.pid), hires: [], rerolls: t.rerolls, apothecary: t.apothecary, assistantCoaches: t.assistantCoaches, cheerleaders: t.cheerleaders, fans: 1 });
    const spent = redraftCost(t, plan, format), faults = useMemo(() => redraftFaults(t, history, plan), [t, history, plan]);
    const off = history.filter((e): e is TeamEntry & { body: Extract<EntryBody, { kind: 'offseason' }> } => e.body.kind === 'offseason').at(-1)?.body;
    const before = history.flatMap(e => (e.body.kind === 'hire' || e.body.kind === 'renamePlayer' ? [[e.body.pid, e.body.name] as const] : []));
    const nameOf = (pid: string) => new Map(before).get(pid) ?? 'a player';
    const size = plan.keep.length + plan.hires.length;
    const toggle = (pid: string) => setPlan({ ...plan, keep: plan.keep.includes(pid) ? plan.keep.filter(k => k !== pid) : [...plan.keep, pid] });
    const row = (label: string, cost: string, k: 'rerolls' | 'assistantCoaches' | 'cheerleaders' | 'fans', max: number, min = 0) => (
        <div className="staff-row">
            <div className="grow"><b>{label}</b><div className="sub">{cost} · up to {max}</div></div>
            <button className="btn sec small step" aria-label={`Fewer: ${label}`} disabled={plan[k] <= min} onClick={() => setPlan({ ...plan, [k]: plan[k] - 1 })}>−</button>
            <b className="staff-n">{plan[k]}</b>
            <button className="btn sec small step" aria-label={`More: ${label}`} disabled={plan[k] >= max} onClick={() => setPlan({ ...plan, [k]: plan[k] + 1 })}>+</button>
        </div>
    );
    return (
        <div className="redraft">
            {off && (off.called.length > 0 || off.healed.length > 0 || off.calm.length > 0) && (
                <div className="card parchment form-card">
                    <h2 className="card-h">Word from the off-season</h2>
                    {off.called.map(p => <div key={p}><b>{nameOf(p)}</b> was called up to the first team, without so much as a farewell.</div>)}
                    {[...new Set(off.healed)].map(p => <div key={`h${p}`}><b>{nameOf(p)}</b> is rid of a niggling injury.</div>)}
                    {off.calm.map(x => <div key={x.pid + x.skill}><b>{nameOf(x.pid)}</b> has let go of his {x.skill}.</div>)}
                </div>
            )}
            <div className="budget card parchment">
                <div className="budget-row">
                    <div><small>Spent</small><b className={spent > budget ? 'over' : ''}>{gp(spent)}</b><small> of {gp(budget)}</small></div>
                    <div><small>Left for the treasury</small><b>{gp(Math.max(0, budget - spent))}</b></div>
                    <div><small>Players</small><b>{size}</b><small> of {D.min}–{D.max}</small></div>
                </div>
                <div className="budget-bar"><i style={{ width: `${Math.min(100, (spent / budget) * 100)}%` }} className={spent > budget ? 'over' : ''} /></div>
            </div>
            <section className="card parchment form-card">
                <h2 className="card-h">Who stays?</h2>
                <div className="sub">Each old hand costs his value, and {gp(AGENT_FEE)} to his agent for every season he has been here.</div>
                {t.players.map(p => (
                    <label key={p.pid} className="check redraft-man">
                        <input type="checkbox" checked={plan.keep.includes(p.pid)} onChange={() => toggle(p.pid)} />
                        <span className="grow"><b>{p.name}</b> <span className="sub">{p.position}{p.extra.length ? ` · ${p.extra.join(', ')}` : ''}{p.niggling ? ' · niggling injury' : ''}</span></span>
                        <b>{gp(rehireCost(p))}</b>
                    </label>
                ))}
                {plan.hires.map((h, i) => (
                    <div key={i} className="redraft-man">
                        <span className="grow"><b>{h.name}</b> <span className="sub">{h.position} · new</span></span>
                        <b>{gp(position(t.race, h.position)?.cost ?? 0)}</b>
                        <button className="link" onClick={() => setPlan({ ...plan, hires: plan.hires.filter((_, j) => j !== i) })}>Remove</button>
                    </div>
                ))}
            </section>
            <section className="card parchment form-card">
                <h2 className="card-h">New blood</h2>
                {race.positions.map(pd => (
                    <div key={pd.pos} className="redraft-man">
                        <span className="grow"><b>{pd.pos}</b> <span className="sub">{t.players.filter(p => p.position === pd.pos && plan.keep.includes(p.pid)).length + plan.hires.filter(h => h.position === pd.pos).length} / {pd.limit}</span></span>
                        <b>{gp(pd.cost)}</b>
                        <button className="btn sec small" aria-label={`Hire ${pd.pos}`} onClick={() => setPlan({ ...plan, hires: [...plan.hires, { position: pd.pos, name: newName(pd.pos, [...t.players.map(p => p.name), ...plan.hires.map(h => h.name)]), sprite: plan.hires.length }] })}>Hire</button>
                    </div>
                ))}
            </section>
            <section className="card parchment form-card">
                <h2 className="card-h">Staff</h2>
                {row('Team re-rolls', `${gp(c.reroll)} each`, 'rerolls', D.rerolls)}
                <div className="staff-row">
                    <div className="grow"><b>Apothecary</b><div className="sub">{gp(c.apothecary)}</div></div>
                    {race.noApothecary ? <span className="sub">Not for {raceName(t.race)}</span> : <button className={`btn ${plan.apothecary ? 'pri' : 'sec'} small`} onClick={() => setPlan({ ...plan, apothecary: !plan.apothecary })}>{plan.apothecary ? 'Hired' : 'Hire'}</button>}
                </div>
                {row('Assistant coaches', `${gp(c.assistantCoach)} each`, 'assistantCoaches', D.assistantCoaches)}
                {row('Cheerleaders', `${gp(c.cheerleader)} each`, 'cheerleaders', D.cheerleaders)}
                {row('Dedicated fans', `first free, then ${gp(c.dedicatedFan)} each`, 'fans', D.fans, 1)}
            </section>
            {faults.length > 0 && <div className="card parchment form-card"><div className="warn">{faults.join(' ')}</div></div>}
            <div className="btns"><button className="btn pri" disabled={busy || faults.length > 0} onClick={() => onSign(plan)}>Sign the new roster</button></div>
        </div>
    );
}
