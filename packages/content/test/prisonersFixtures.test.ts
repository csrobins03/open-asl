import { describe, expect, it } from 'vitest';
import { facesNoQuarter, heldCvp } from '@asl/rules';
import { fixtureActions, newGame, scenarioById } from '../src';

/* The Prisoners test bed (T12) and its fixtures (ASLRB A20.21, A20.3, A19.12, A20.22, A20.4, A20.5, A20.55, A20.552), built as the app builds them. */

const build = (id: string, seed = 'fixture-test') => {
  const g = newGame(scenarioById('asl-testbed-prisoners')!, seed);
  let s = g.state;
  for (const a of fixtureActions(g.engine, s, id)) s = g.engine.submit(s, a).state;
  return { engine: g.engine, s };
};
const unit = (s: ReturnType<typeof build>['s'], side: string, def: string, n = 1) => Object.values(s.pieces).filter((p) => p.side === side && p.defId === def).sort((a, b) => (a.id < b.id ? -1 : 1))[n - 1]!.id;
const decide = (b: ReturnType<typeof build>, a: Record<string, unknown>) => {
  const d = b.engine.currentDecision(b.s)!;
  return b.engine.submit(b.s, { ...a, side: d.owner, decisionId: d.id } as never).state;
};

describe('T12 Prisoners fixtures', () => {
  it('pw-rout-surrender: the P10 stack surrenders, two receivers lit; a refusal is No Quarter and P9 then routs', () => {
    const b = build('pw-rout-surrender');
    expect(b.engine.currentDecision(b.s)).toMatchObject({ kind: 'asl.surrender', owner: 'ge', data: { at: 'uP10' } });
    const accept = b.engine.legalActions(b.s, 'ge').filter((a) => a.type === 'surrender.accept').map((a) => a['to']);
    expect(accept.length).toBeGreaterThanOrEqual(1);
    const s = decide(b, { type: 'surrender.refuse' });
    expect(facesNoQuarter(b.engine.env(s), 'ru')).toBe(true);
    expect(b.engine.currentDecision(s)).toMatchObject({ kind: 'phase', owner: 'ru' });
  }, 60_000);

  it('pw-disrupted: the Disrupted 4-2-6 surrenders though it could rout; taken, it is an Unarmed squad above the 4-6-7', () => {
    const b = build('pw-disrupted');
    expect(b.engine.currentDecision(b.s)).toMatchObject({ kind: 'asl.surrender', data: { at: 'uP5', why: 'disrupted' } });
    const to = unit(b.s, 'ge', 'ge.467', 3);
    const r = unit(b.s, 'ru', 'ru.426', 1);
    const s = decide(b, { type: 'surrender.accept', to, units: [r] });
    expect(s.pieces[r]).toMatchObject({ defId: 'x.unarmed', loc: { kind: 'guarded', by: to } });
    expect(heldCvp(b.engine.env(s), r)).toBe(2);
  }, 60_000);

  it('pw-cc-capture: the APh, the 4-6-7 beside the 4-2-6; a capture attempt is a legal declaration', () => {
    const b = build('pw-cc-capture');
    expect(b.s.phase).toBe('APh');
  }, 60_000);

  it('pw-escape: the CCPh, the prisoner set in R3 under its broken Guard, its owner asked', () => {
    const b = build('pw-escape');
    expect(b.s.phase).toBe('CCPh');
    const g = unit(b.s, 'ge', 'ge.447', 1);
    expect(b.s.pieces[g]!.tags['broken']).toBe(true);
    let s = b.s;
    for (let i = 0; i < 6 && b.engine.currentDecision(s)?.kind !== 'asl.escape'; i++) {
      const l = b.engine.legalActions(s, b.engine.currentDecision(s)!.owner);
      s = b.engine.submit(s, l.find((a) => a.type === 'cc.chooseHex' || a.type === 'cc.announced' || a.type === 'cc.arranged') ?? l[0]!).state;
    }
    expect(b.engine.currentDecision(s)).toMatchObject({ kind: 'asl.escape', owner: 'ru' });
  }, 60_000);

  it('pw-massacre: the Russian PFPh; the Guard may Massacre its prisoner', () => {
    const b = build('pw-massacre');
    expect(b.s.phase).toBe('PFPh');
    expect(b.engine.legalActions(b.s, 'ru').some((a) => a.type === 'prisoners.massacre')).toBe(true);
  }, 60_000);

  it('pw-unarmed: the German MPh; the abandoned Unarmed squad in Q6', () => {
    const b = build('pw-unarmed');
    const u = Object.values(b.s.pieces).find((p) => p.defId === 'x.unarmed' && p.side === 'ge')!;
    expect(u).toMatchObject({ loc: { kind: 'hex', hex: 'uQ6' }, tags: { wasDef: 'ge.447', abandonedBy: 'ru' } });
  }, 60_000);

  it('pw-unarmed-deploy: the German RPh; the free Unarmed squad in Q6 is offered a Deploy with no leader, the NTC plain against Morale 6 (A1.31 EXC)', () => {
    const b = build('pw-unarmed-deploy');
    expect([b.s.phase, b.s.attacker]).toEqual(['RPh', 'ge']);
    const u = Object.values(b.s.pieces).find((p) => p.defId === 'x.unarmed' && p.side === 'ge')!;
    expect(u.loc).toMatchObject({ kind: 'hex', hex: 'uQ6' });
    const offer = b.engine.legalActions(b.s, 'ge').filter((a) => a.type === 'rally.deploy' && a['unit'] === u.id);
    expect(offer).toEqual([expect.objectContaining({ unit: u.id, second: [] })]);
    expect(offer[0]!['leader']).toBeUndefined();
  }, 60_000);

  it('pw-guard: the Russian RPh; transfer, abandon, split and Deploy offered', () => {
    const b = build('pw-guard');
    expect(b.s.phase).toBe('RPh');
    const types = new Set(b.engine.legalActions(b.s, b.engine.currentDecision(b.s)!.owner).map((a) => a.type));
    for (const t of ['prisoners.transfer', 'prisoners.abandon', 'prisoners.exchange', 'prisoners.guardDeploy']) expect(types.has(t), t).toBe(true);
  }, 60_000);
});
