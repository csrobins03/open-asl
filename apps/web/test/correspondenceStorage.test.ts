import { it, expect } from 'vitest';
import { openDraft, type DraftScope } from '../src/correspondence/drafts';
import { openSetup, setupKey } from '../src/game/setupRecovery';
import { newGame, SK_S7 } from '@asl/content';
import { piecesToPlace, swHeldBy } from '@asl/rules';
function browser() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}
const scope: DraftScope = {
  uid: 'user',
  matchId: 'one',
  side: 'ge',
  kind: 'movement',
  runtime: 'pinned',
  revision: 1,
  decisionId: 'd1',
};
it('keeps browser drafts independent until the server advances even after undo', () => {
  const desktop = browser(),
    phone = browser();
  const load = (s = scope, store = desktop) => openDraft(s, (x) => x, store);
  load().save(['A', 'B']);
  expect(load(scope, phone).value).toBeUndefined();
  load(scope, phone).save(['C']);
  expect(load().value).toEqual(['A', 'B']);
  for (const other of [
    { uid: 'b' },
    { matchId: 'two' },
    { side: 'am' },
    { kind: 'orders' as const },
    { kind: 'defense' as const },
  ])
    expect(load({ ...scope, ...other }).value).toBeUndefined();
  for (const change of [{ revision: 3 }, { runtime: 'other' }, { decisionId: 'd2' }]) {
    const stale = load({ ...scope, ...change });
    expect(stale.issue).toBe('stale');
    expect(stale.value).toBeUndefined();
  }
  const old = load();
  load({ ...scope, revision: 3 }).save(['D']);
  expect(old.clear()).toBe('conflict');
  expect(load().save([])).toBe('conflict');
});
it('uses the same server revision guard for setup without changing Live recovery', () => {
  const { state, engine } = newGame(SK_S7, 'recover');
  const env = engine.env(state),
    d = engine.currentDecision(state)!;
  const units = piecesToPlace(env, d),
    weapons = units.flatMap((u) => swHeldBy(state, u.id));
  const store = browser();
  const load = (revision: number) =>
    openSetup(setupKey('a', 'b', 'ge'), env, d, units, weapons, store, engine, {
      revision,
      runtime: 'pin',
    });
  const pending = { [units.find((u) => u.defId === 'ge.468')!.id]: 'zM6' };
  load(1).save({ pending, swAssign: {}, hidden: [] });
  expect(load(1).draft?.pending).toEqual(pending);
  expect(load(3).draft).toBeNull();
  expect(load(3).stale).toBe(true);
});

it('discards old device edits when a single action resets the journal revision', () => {
  const storage = browser();
  const desktop = openDraft({ ...scope, count: 5, revision: 7 }, (x) => x, storage);
  desktop.save(['old']);
  const resumed = openDraft({ ...scope, count: 6, revision: 0 }, (x) => x, storage);
  expect(resumed.issue).toBe('stale');
  expect(resumed.value).toBeUndefined();
  resumed.save(['new']);
  expect(desktop.save([])).toBe('conflict');
  expect(openDraft({ ...scope, count: 5, revision: 7 }, (x) => x, storage).clear()).toBe(
    'conflict',
  );
});
