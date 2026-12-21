import { expect, it, vi } from 'vitest';
import { newGame, SK_S7 } from '@asl/content';
import { piecesToPlace, swHeldBy, defaultPlacement, defaultSwAssignment } from '@asl/rules';
import { openSetup, retireSetup, setupKey } from '../src/game/setupRecovery';

function table() {
  const { engine, state } = newGame(SK_S7, 'reconnect');
  expect(state.rulesetId).toBe('asl-sk1');
  const env = engine.env(state);
  const d = engine.currentDecision(state)!;
  const units = piecesToPlace(env, d);
  const weapons = units.flatMap((p) => swHeldBy(state, p.id));
  const entries = new Map<string, string>();
  const store = {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => {
      entries.set(key, value);
    },
    removeItem: (key: string) => {
      entries.delete(key);
    },
  };
  const key = setupKey('player', 'room', d.owner);
  const open = (k = key) => openSetup(k, env, d, units, weapons, store);
  const [a, b] = units.filter((p) => p.defId === 'ge.468').map((p) => p.id);
  const sw = weapons[0]!.id;
  const draft = { pending: { [a!]: 'zM6', [b!]: 'zM6' }, swAssign: { [sw]: b! }, hidden: [] };
  return { open, draft, store, key, state, env, d, units, weapons, sw };
}

it('recovers S7 immediately with the exact carrier in a stack, including an intentional clear', () => {
  const { open, draft } = table();
  const tab = open();
  expect(tab.draft).toBeNull();
  expect(tab.save(draft)).toBe('saved');
  const second = open();
  expect(second.draft).toEqual(draft);
  const empty = { pending: {}, swAssign: {}, hidden: [] };
  second.save(empty);
  expect(open().draft).toEqual(empty);
  expect(tab.current()).toBe(false);
  expect(tab.save(draft)).toBe('conflict');
});

it('round trips the entire auto-placed force and retires it only after the recording advances', () => {
  const { open, env, d, units, key, store, state } = table();
  const swAssign = defaultSwAssignment(env, units, {});
  const pending = defaultPlacement(env, d.owner, units, {}, swAssign)!;
  expect(Object.keys(pending)).toHaveLength(units.length);
  const all = { pending, swAssign, hidden: [] };
  const tab = open();
  tab.save(all);
  retireSetup(key, state.seq, store);
  expect(open().draft).toEqual(all);
  retireSetup(key, state.seq + 1, store);
  expect(open().draft).toBeNull();
  expect(tab.save(all)).toBe('conflict');
});

it('isolates users, matches, seats and decisions', () => {
  const { open, draft, d, env, key, units, weapons, store } = table();
  open().save(draft);
  for (const k of [
    setupKey('other', 'room', d.owner),
    setupKey('player', 'other', d.owner),
    setupKey('player', 'room', 'am'),
  ])
    expect(open(k).draft).toBeNull();
  expect(openSetup(key, env, { ...d, id: 'later' }, units, weapons, store).draft).toBeNull();
});

it('rejects corrupt placements, unexpected weapons and missing holders', () => {
  const { open, draft, store, key, sw } = table();
  store.setItem(key, '{');
  expect(open().draft).toBeNull();
  for (const patch of [
    { pending: { alien: 'zM6' }, swAssign: {} },
    { pending: { [Object.keys(draft.pending)[0]!]: 'zZZ99' }, swAssign: {} },
    { swAssign: { [sw]: 'gone' } },
    { swAssign: { fake: Object.keys(draft.pending)[0]! } },
  ]) {
    open().save({ ...draft, ...patch });
    expect(open().draft).toBeNull();
  }
});

it('keeps the board usable if browser storage is blocked', () => {
  const { env, d, key, units, weapons, store, draft } = table();
  const tab = openSetup(key, env, d, units, weapons, {
    ...store,
    getItem() {
      throw Error('blocked');
    },
  });
  expect(tab.draft).toBeNull();
  expect(tab.save(draft)).toBe('unavailable');
});

it('keeps two identical S7 matches and two accounts independent, even across stale tabs', () => {
  const { open, key, store, draft, d } = table();
  const other = setupKey('player', 'other', d.owner);
  const guest = setupKey('guest', 'room', d.owner);
  const a = open(),
    b = open(other),
    c = open(guest);
  a.save(draft);
  b.save({ ...draft, swAssign: {} });
  c.save({ ...draft, hidden: Object.keys(draft.pending) });
  expect(open(key).draft).toEqual(draft);
  expect(open(other).draft?.swAssign).toEqual({});
  expect(open(guest).draft?.hidden).toEqual(Object.keys(draft.pending));
  const stale = open();
  open().save({ ...draft, swAssign: {} });
  expect(stale.save(draft)).toBe('conflict');
  expect(open().draft?.swAssign).toEqual({});
  store.setItem(guest, store.getItem(key)!);
  expect(open(guest).draft).toBeNull();
});

it('expires exactly 30 days after the last change, without refreshing on render', () => {
  const { open, key, store, draft } = table();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1000);
  try {
    const tab = open();
    tab.save(draft);
    const first = store.getItem(key);
    clock.mockReturnValue(2000);
    open().save(draft);
    expect(store.getItem(key)).toBe(first);
    tab.save({ ...draft, swAssign: {} });
    expect(JSON.parse(store.getItem(key)!).modifiedAt).toBe(2000);
    clock.mockReturnValue(2000 + 30 * 86400000 - 1);
    expect(open().draft).toBeTruthy();
    clock.mockReturnValue(2000 + 30 * 86400000);
    expect(open().draft).toBeNull();
  } finally {
    clock.mockRestore();
  }
});

it('ignores malformed metadata and never restores against a different live decision', () => {
  const { open, key, store, draft, d, env, units, weapons } = table();
  open().save(draft);
  const saved = JSON.parse(store.getItem(key)!);
  for (const patch of [
    { modifiedAt: 'yesterday' },
    { seq: '99999' },
    { kind: 'phase' },
    { choices: { openGuns: 42 } },
  ]) {
    store.setItem(key, JSON.stringify({ ...saved, ...patch }));
    expect(open().draft).toBeNull();
    expect(open().current()).toBe(true);
  }
  store.setItem(key, JSON.stringify({ ...saved, decisionId: 'different' }));
  const { engine } = newGame(SK_S7, 'reconnect');
  expect(
    openSetup(key, env, { ...d, id: 'different' }, units, weapons, store, engine).draft,
  ).toBeNull();
});
