// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { PublicProfileDoc } from '@asl/platform';

type Constraint = { kind: 'where'; op: string; value: string } | { kind: 'orderBy' } | { kind: 'limit'; n: number };
const fake = vi.hoisted(() => ({ api: vi.fn(), profiles: [] as { uid: string; nicknameNormalized: string; nickname: string }[], lobby: [] as unknown[] }));
vi.mock('firebase/firestore', () => ({
  collection: () => ({}),
  where: (_field: string, op: string, value: string) => ({ kind: 'where', op, value }),
  orderBy: () => ({ kind: 'orderBy' }),
  limit: (n: number) => ({ kind: 'limit', n }),
  query: (_c: unknown, ...constraints: Constraint[]) => constraints,
  // A small Firestore: range filters, ordering and a limit on nicknameNormalized.
  onSnapshot: (constraints: Constraint[], next: (snap: unknown) => void) => {
    let rows = [...fake.profiles].sort((a, b) => (a.nicknameNormalized < b.nicknameNormalized ? -1 : 1));
    for (const c of constraints) {
      if (c.kind === 'where') rows = rows.filter((r) => (c.op === '>=' ? r.nicknameNormalized >= c.value : r.nicknameNormalized < c.value));
      if (c.kind === 'limit') rows = rows.slice(0, c.n);
    }
    next({ docs: rows.map((r) => ({ id: r.uid, data: () => r })) });
    return () => {};
  },
}));
vi.mock('../src/firebase', () => ({ db: {}, api: fake.api }));
vi.mock('../src/auth/AuthProvider', () => ({ useMember: () => ({ user: { uid: 'me' } }) }));
vi.mock('../src/lobby-v2/LobbyUsers', () => ({ useLobbyUsers: () => ({ players: fake.lobby, ready: true, unavailable: null }) }));
vi.mock('../src/profile/Avatar', () => ({ Avatar: () => null }));
import { UserPicker } from '../src/lobby/UserPicker';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let host: HTMLDivElement;
const profile = (uid: string, nickname: string) => ({ uid, nickname, nicknameNormalized: nickname.toLowerCase(), xp: 0, elo: 1200, wins: 0, losses: 0, draws: 0, medals: [] }) as unknown as PublicProfileDoc;
const names = () => [...document.querySelectorAll('.user-row b')].map((b) => b.textContent);

function type(text: string) {
  const input = document.querySelector<HTMLInputElement>('input[aria-label="Find a player"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  act(() => { vi.advanceTimersByTime(1000); });
}

beforeEach(async () => {
  vi.useFakeTimers();
  // Far more players than one page: Aa000 … Aa799, then the rest of the alphabet.
  fake.profiles = [...Array.from({ length: 800 }, (_, i) => profile(`a${i}`, `Aa${String(i).padStart(3, '0')}`)), profile('q', 'Quikbeam'), profile('w', 'Wolfgang'), profile('me', 'Myself')];
  fake.lobby = [];
  fake.api.mockReset().mockResolvedValue([...fake.profiles.slice(500, 699), profile('w', 'Wolfgang')]);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(createElement(UserPicker, { title: 'Challenge a player', onPick: () => {}, onClose: () => {} })));
  await act(async () => { vi.advanceTimersByTime(0); });
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.useRealTimers(); });

describe('challenge a player', () => {
  it('opens on the recent selection and restores it after clearing a search', () => {
    expect(fake.api).toHaveBeenCalledWith('getRecentPlayers', undefined);
    expect(document.body.textContent).toContain('Recently online');
    expect(names()).toHaveLength(200);
    expect(names()[0]).toBe('Aa500');
    expect(names()).toContain('Wolfgang');
    type('aa');
    expect(names()).toHaveLength(50);
    expect(names()[0]).toBe('Aa000');
    type('');
    expect(names()[0]).toBe('Aa500');
    expect(fake.api).toHaveBeenCalledTimes(1);
    expect(names()).not.toContain('Quikbeam');
    expect(document.body.textContent).toContain('Type the start of a name to find anyone else.');
  });

  it('finds a player far down the alphabet by name, ignoring case', () => {
    type('quik');
    expect(names()).toEqual(['Quikbeam']);
    type('W');
    expect(names()).toEqual(['Wolfgang']);
  });

  it('never offers the player themselves', () => {
    type('my');
    expect(names()).toEqual([]);
    expect(document.body.textContent).toContain('No one by that name.');
  });

  it('lists everyone in the Lobby, even beyond the first page', () => {
    fake.lobby = [profile('w', 'Wolfgang'), profile('q', 'Quikbeam')];
    expect(names()).not.toContain('Quikbeam');
    act(() => root.render(createElement(UserPicker, { title: 'Challenge a player', onPick: () => {}, onClose: () => {} })));
    expect(document.body.textContent).toContain('In the Lobby now');
    expect(names().slice(0, 2)).toEqual(['Wolfgang', 'Quikbeam']);
    expect(names().filter((n) => n === 'Wolfgang')).toHaveLength(1);
  });
});
