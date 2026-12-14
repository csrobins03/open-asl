import { expect, it, vi } from 'vitest';
import { getRecentPlayers } from '../src/lobbyProfiles';

const store = vi.hoisted(() => ({
  orderBy: vi.fn().mockReturnThis(),
  limit: vi.fn().mockReturnThis(),
  select: vi.fn().mockReturnThis(),
  get: vi.fn(),
  doc: (id: string) => id,
  getAll: vi.fn(),
}));
vi.mock('../src/lib/app', () => ({ db: { collection: () => store, getAll: store.getAll } }));

function call(member?: boolean) {
  const auth = member === undefined ? undefined : { uid: 'self', token: { member } };
  return getRecentPlayers.run({ auth } as Parameters<typeof getRecentPlayers.run>[0]);
}

it('requires membership', async () => {
  await expect(call()).rejects.toMatchObject({ code: 'unauthenticated' });
  await expect(call(false)).rejects.toMatchObject({ code: 'permission-denied' });
});

it('selects the newest accounts but returns only alphabetical picker fields', async () => {
  store.get.mockResolvedValue({ docs: ['z', 'self', 'missing', 'a'].map(id => ({ id })) });
  store.getAll.mockResolvedValue([
    { id: 'z', data: () => ({ nickname: 'Zoe', lastSeenAt: 10, email: 'private' }) },
    { id: 'missing', data: () => undefined },
    { id: 'a', data: () => ({ nickname: 'alice', updatedAt: 5, notAvailable: true }) },
  ]);
  const players = await call(true);
  expect(store.orderBy).toHaveBeenCalledWith('lastSeenAt', 'desc');
  expect(store.limit).toHaveBeenCalledWith(200);
  expect(store.select).toHaveBeenCalledWith();
  expect(store.getAll).toHaveBeenCalledWith('z', 'missing', 'a', expect.any(Object));
  expect(players).toEqual([
    { uid: 'a', nickname: 'alice', notAvailable: true },
    { uid: 'z', nickname: 'Zoe' },
  ]);
});
