// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi, afterEach } from 'vitest';
import { SK_S7 } from '@asl/content';
import type { MatchDoc } from '@asl/platform';
import { setupKey } from '../src/game/setupRecovery';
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
  act(() => root.unmount());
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
  function place() {
    const { session } = game;
    const d = session.engine.currentDecision(session.state)!;
    expect(session.setupStorageKey).toBe(key);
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
