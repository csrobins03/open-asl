// @vitest-environment jsdom
import { openDraft } from '../src/correspondence/drafts';
import { finishDrafts, sweepDrafts } from '../src/game/sweepDrafts';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi, afterEach } from 'vitest';
import { SK_S7 } from '@asl/content';
import type { MatchDoc } from '@asl/platform';
import { piecesToPlace, swHeldBy } from '@asl/rules';
import { openSetup, setupKey } from '../src/game/setupRecovery';
import { usePersistedGame } from '../src/match/usePersistedGame';
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const commit = vi.hoisted(() => vi.fn());
vi.mock('../src/firebase', () => ({
  db: {},
  errorOf: (error: Error) => error,
  activeRuntimeId: 'test',
}));
vi.mock('firebase/firestore', () => ({
  doc: vi.fn(),
  collection: vi.fn(),
  serverTimestamp: vi.fn(),
  getDocFromServer: async () => ({ data: () => undefined }),
  writeBatch: () => ({ set: vi.fn(), update: vi.fn(), commit }),
}));

let root: ReturnType<typeof createRoot>;
afterEach(() => {
  act(() => root?.unmount());
  localStorage.clear();
  commit.mockReset();
});

function start(bot?: string) {
  const match = {
    status: 'active',
    seed: 'recover',
    createdBy: 'host',
    actionCount: 0,
    summary: { turn: 1, phase: 'setup', attacker: 'am' },
    ...(bot ? { computer: { side: bot } } : {}),
  } as MatchDoc;
  let game: ReturnType<typeof usePersistedGame>;
  function Board() {
    game = usePersistedGame('table', match, SK_S7, []);
    return null;
  }
  root = createRoot(document.createElement('div'));
  act(() => root.render(<Board />));
  const key = setupKey('host', 'table', 'ge');
  function place(seedDraft = true) {
    const { session } = game;
    const d = session.engine.currentDecision(session.state)!;
    expect(session.setupStorageKey).toBe(key);
    if (seedDraft)
      localStorage.setItem(key, JSON.stringify({ seq: session.state.seq, decisionId: d.id }));
    const setup = session.engine.legalActions(session.state, d.owner, ['setup.place'])[0]!;
    expect(session.act(setup)).toBeNull();
  }
  return { game: () => game, key, place };
}
it('hotseat isolates sides and keeps the previous draft until its write succeeds', async () => {
  let accept!: () => void;
  commit.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        accept = resolve;
      }),
  );
  const { game, key, place } = start();
  await act(async () => place());
  expect(game().session.setupStorageKey).toBe(setupKey('host', 'table', 'am'));
  expect(localStorage.getItem(key)).toBeTruthy();
  await act(async () => accept());
  expect(localStorage.getItem(key)).toBeNull();
});
it('computer games only recover the human side', async () => {
  commit.mockResolvedValue(undefined);
  const { game, key, place } = start('am');
  await act(async () => place());
  expect(game().session.setupStorageKey).toBeUndefined();
  expect(localStorage.getItem(key)).toBeNull();
});
it('a refused setup write leaves the human draft for reopening', async () => {
  commit.mockRejectedValue(Error('failed'));
  const { game, key, place } = start('am');
  await act(async () => place());
  expect(game().lock).toBe('save-failed');
  expect(localStorage.getItem(key)).toBeTruthy();
});

it.each(['abandoned', 'complete', 'cancelled'] as const)(
  'cleans both local seats after %s without touching another account or match',
  (status) => {
    const seats = Object.fromEntries(
      ['ge', 'am'].map((side) => [side, { uid: 'host', displayName: 'Player' }]),
    );
    const own = ['ge', 'am'].map((side) => setupKey('host', 'table', side));
    const others = [
      setupKey('guest', 'table', 'ge'),
      setupKey('host', 'other', 'ge'),
      'asl.correspondence.v1.example',
    ];
    for (const key of [...own, ...others]) localStorage.setItem(key, 'private');
    finishDrafts('host', 'table', { seats, status: 'active' });
    for (const key of own) expect(localStorage.getItem(key)).toBe('private');
    finishDrafts('host', 'table', { seats, status });
    for (const key of own) expect(localStorage.getItem(key)).toBeNull();
    for (const key of others) expect(localStorage.getItem(key)).toBe('private');
  },
);

it('cleans orphaned and malformed records once, and gives legacy drafts one recovery period', () => {
  const key = (id: string) => setupKey('host', id, 'ge');
  const now = Date.now();
  const legacy = {
    seq: 1,
    scenarioId: 'sk-s7',
    decisionId: 'd1',
    pending: {},
    hidden: [],
    swAssign: {},
  };
  localStorage.setItem(key('old'), JSON.stringify({ ...legacy, modifiedAt: now - 30 * 86400000 }));
  localStorage.setItem(key('legacy'), JSON.stringify(legacy));
  localStorage.setItem(key('bad'), '{');
  localStorage.setItem(key('live'), JSON.stringify({ ...legacy, modifiedAt: now }));
  localStorage.setItem('asl.setup.v1.other', 'unrelated');
  sweepDrafts();
  expect(localStorage.getItem(key('old'))).toBeNull();
  expect(localStorage.getItem(key('bad'))).toBeNull();
  expect(localStorage.getItem('asl.setup.v1.other')).toBe('unrelated');
  const migrated = localStorage.getItem(key('legacy'))!;
  expect(JSON.parse(migrated)).toMatchObject({ ...legacy, modifiedAt: expect.any(Number) });
  sweepDrafts();
  expect(localStorage.getItem(key('legacy'))).toBe(migrated);
  expect(JSON.parse(localStorage.getItem(key('live'))!).modifiedAt).toBe(now);
});

it.each(['getItem', 'setItem', 'removeItem'] as const)(
  'confirms S7 even when %s throws',
  async (method) => {
    commit.mockResolvedValue(undefined);
    const { game, key, place } = start();
    const { engine, state } = game().session;
    const d = engine.currentDecision(state)!;
    const env = engine.env(state);
    const units = piecesToPlace(env, d);
    const weapons = units.flatMap((u) => swHeldBy(state, u.id));
    const draft = {
      pending: { [units.find((u) => u.defId === 'ge.468')!.id]: 'zM6' },
      swAssign: {},
      hidden: [],
    };
    const failure = vi.spyOn(Storage.prototype, method).mockImplementation(() => {
      throw new DOMException(
        'blocked',
        method === 'setItem' ? 'QuotaExceededError' : 'SecurityError',
      );
    });
    try {
      const local = openSetup(key, env, d, units, weapons, undefined, engine);
      expect(local.save(draft)).toBe(method === 'removeItem' ? 'saved' : 'unavailable');
      expect(local.current()).toBe(true);
      await act(async () => place(false));
      expect(commit).toHaveBeenCalledOnce();
      expect(game().session.setupStorageKey).toBe(setupKey('host', 'table', 'am'));
      expect(failure).toHaveBeenCalled();
    } finally {
      failure.mockRestore();
    }
  },
);

it('sweeps movement and Rally orders after a week and retires all local match drafts for just the signed-in seat', () => {
  const scope = {
    uid: 'host',
    side: 'ge',
    matchId: 'table',
    runtime: 'pin',
    revision: 0,
    decisionId: 'd1',
  };
  const movement = openDraft({ ...scope, kind: 'movement' }, (x) => x);
  const orders = openDraft({ ...scope, kind: 'orders' }, (x) => x);
  const other = openDraft({ ...scope, uid: 'other', kind: 'movement' }, (x) => x);
  const exercise = openDraft(
    { ...scope, uid: 'demo', side: 'both', kind: 'exercise', matchId: 'movement-v3' },
    (x) => x,
  );
  for (const d of [movement, orders, exercise, other]) d.save(['A']);
  localStorage.setItem('asl.handoff.v1.host', 'defaults');
  for (const d of [movement, orders, exercise]) {
    const saved = JSON.parse(localStorage.getItem(d.key)!);
    localStorage.setItem(
      d.key,
      JSON.stringify({ ...saved, modifiedAt: Date.now() - 7 * 86400000 }),
    );
  }
  sweepDrafts();
  expect(localStorage.getItem(movement.key)).toBeNull();
  expect(localStorage.getItem(exercise.key)).toBeNull();
  expect(localStorage.getItem(orders.key)).toBeNull();
  openDraft({ ...scope, kind: 'orders' }, (x) => x).save(['B']);
  expect(localStorage.getItem(orders.key)).toBeTruthy();
  finishDrafts('host', 'table', {
    seats: { ge: { uid: 'host', displayName: 'host' } },
    status: 'complete',
  });
  expect(localStorage.getItem(orders.key)).toBeNull();
  expect(localStorage.getItem(other.key)).toBeTruthy();
  expect(localStorage.getItem('asl.handoff.v1.host')).toBe('defaults');
});
