// The inducement picker of the Practice screen and of a league match: one card per team, every inducement its format allows (BB2025 for
// Classic, Spike! Journal 22 for Sevens), with a stepper each, Mercenaries by position, and the money against the
// petty cash. The picker shows the budget; Practice leaves it at that, a league match holds the coach to it.

import { MEASURES, PRAYERS_D16, PRAYERS_D8, TRAINING_SKILLS, type Measure, type Prayer, type RulesetId } from '@bb/rules';
import { gp, MERC_FEE, MERC_SKILL, mercCost, mercenaryPositions, NOT_YET, picksCost, type InducementDef, type Picks, type Profile } from '@bb/shared';
import { useState } from 'react';

export function InducementPicker({ name, race, profiles, list, picks, onChange, budget, treasury, auto, ruleset, debug, startOpen = false }: {
    name: string; race: string; profiles?: Record<string, Profile>; list: InducementDef[]; picks: Picks; onChange: (p: Picks) => void;
    /** What this side may spend (petty cash and treasury), if known. */
    budget: number | null; treasury?: number;
    /** The computer bought these for its team. */
    auto?: boolean;
    ruleset: RulesetId;
    startOpen?: boolean;
    /** ?debug: pick the Prayers and Desperate Measures instead of rolling for them. */
    debug?: boolean;
}) {
    const spent = picksCost(list, picks, race, profiles);
    const count = Object.values(picks.n).reduce((a, b) => a + (b ?? 0), 0) + picks.mercs.length;
    const [open, setOpen] = useState(startOpen);
    const set = (key: InducementDef['key'], k: number) => onChange({ ...picks, n: { ...picks.n, [key]: k } });
    const positions = mercenaryPositions(race, profiles);
    const [mPos, setMPos] = useState('');
    const [mSkill, setMSkill] = useState('');
    const mercDef = list.find(d => d.key === 'mercenaries');
    const over = budget !== null && spent > budget;
    return (
        <details className="induce" open={open} onToggle={e => setOpen((e.target as HTMLDetailsElement).open)}>
            <summary>
                <b>{name}</b>
                <span className="sub">{count ? `${count} bought · ${gp(spent)}` : 'none'}{budget !== null ? <> · <span className={over ? 'over' : ''}>{budget ? `${gp(budget)} to spend` : 'no petty cash'}</span></> : treasury !== undefined ? ` · treasury ${gp(treasury)}` : ''}{auto ? ' · bought by the computer' : ''}</span>
            </summary>
            <div className="induce-list">
                {list.filter(d => d.key !== 'mercenaries').map(d => {
                    const n = picks.n[d.key] ?? 0;
                    return (
                        <div className="staff-row" key={d.key}>
                            <div className="grow"><b>{d.name}</b> <span className="sub">{gp(d.cost)}{d.max > 1 ? ` each, 0–${d.max}` : ''}{d.because ? ` (${d.because})` : ''}</span>
                                <div className="sub">{d.text}</div>
                            </div>
                            <button className="btn sec small step" disabled={n <= 0} onClick={() => set(d.key, n - 1)} aria-label={`One fewer ${d.name}`}>−</button>
                            <b className="staff-n">{n}</b>
                            <button className="btn sec small step" disabled={n >= d.max} onClick={() => set(d.key, n + 1)} aria-label={`One more ${d.name}`}>+</button>
                            {debug && (d.key === 'prayers' || d.key === 'desperateMeasures') && <DebugPick
                                table={d.key === 'prayers' ? (ruleset === 'bb11' ? PRAYERS_D16 : PRAYERS_D8) : MEASURES}
                                chosen={(d.key === 'prayers' ? picks.debug?.prayers : picks.debug?.measures) ?? []}
                                onChange={xs => {
                                    const field = d.key === 'prayers' ? 'prayers' : 'measures';
                                    // the count follows the choice (so the price does); none chosen: rolled as usual
                                    onChange({ ...picks, n: { ...picks.n, [d.key]: xs.length || (picks.n[d.key] ?? 0) }, debug: field === 'prayers' ? { ...picks.debug, prayers: xs as Prayer[] } : { ...picks.debug, measures: xs as Measure[] } });
                                }} />}
                        </div>
                    );
                })}
                {mercDef && positions.length > 0 && (
                    <div className="staff-row merc">
                        <div className="grow"><b>{mercDef.name}</b> <span className="sub">his price +{gp(MERC_FEE)}, a skill +{gp(MERC_SKILL)}, 0–{mercDef.max}</span>
                            <div className="sub">Hired for this game only, with Loner (4+).{ruleset === 'bb11' ? ' Keep within the position limits of thy roster.' : ''}</div>
                            {picks.mercs.map((m, i) => (
                                <div className="merc-hired" key={i}>
                                    <span>{m.pos}{m.skill ? ` + ${m.skill}` : ''} · {gp(mercCost(positions.find(p => p.pos === m.pos)?.cost ?? 0, m.skill))}</span>
                                    <button className="btn sec small" onClick={() => onChange({ ...picks, mercs: picks.mercs.filter((_, j) => j !== i) })} aria-label="Let him go">✕</button>
                                </div>
                            ))}
                            {picks.mercs.length < mercDef.max && (
                                <div className="merc-add">
                                    <select className="select" value={mPos} onChange={e => setMPos(e.target.value)} aria-label="Position">
                                        <option value="">Position…</option>
                                        {positions.map(p => <option key={p.pos} value={p.pos}>{p.pos} ({gp(p.cost + MERC_FEE)})</option>)}
                                    </select>
                                    <select className="select" value={mSkill} onChange={e => setMSkill(e.target.value)} aria-label="Extra skill">
                                        <option value="">No extra skill</option>
                                        {TRAINING_SKILLS.filter(k => !positions.find(p => p.pos === mPos)?.profile.skills.includes(k)).map(k => <option key={k} value={k}>{k}</option>)}
                                    </select>
                                    <button className="btn sec small" disabled={!mPos} onClick={() => { onChange({ ...picks, mercs: [...picks.mercs, { pos: mPos, ...(mSkill ? { skill: mSkill } : {}) }] }); setMPos(''); setMSkill(''); }}>Hire</button>
                                </div>
                            )}
                        </div>
                    </div>
                )}
                {NOT_YET[ruleset] && <div className="sub">{NOT_YET[ruleset]}</div>}
            </div>
        </details>
    );
}

/** Debug: tick the results wanted, in the order ticked. */
function DebugPick({ table, chosen, onChange }: { table: readonly string[]; chosen: string[]; onChange: (xs: string[]) => void }) {
    const toggle = (x: string) => onChange((chosen.includes(x) ? chosen.filter(c => c !== x) : [...chosen, x]));
    return (
        <div className="debug-pick">
            <span className="debug-tag">debug</span>{chosen.length ? ` instead of rolling: ${chosen.length} chosen` : ' pick results instead of rolling:'}
            <div className="debug-chips">
                {table.map(x => <button key={x} className={`chip ${chosen.includes(x) ? 'on' : ''}`} aria-pressed={chosen.includes(x)} onClick={() => toggle(x)}>{x}</button>)}
            </div>
        </div>
    );
}
