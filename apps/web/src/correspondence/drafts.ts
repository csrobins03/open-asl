import { localDraft, checkRevision, type DraftRevision, type DraftStore } from '../game/localDraft';

export interface DraftScope extends DraftRevision {
  uid: string;
  matchId: string;
  side: string;
  kind: 'movement' | 'defense' | 'orders' | 'exercise';
  decisionId: string;
}

const prefix = 'asl.correspondence.v1.';
const kinds = ['movement', 'defense', 'orders', 'exercise'] as const;
const draftKey = (uid: string, matchId: string, side: string, kind: string) =>
  prefix + JSON.stringify([uid, matchId, side, kind]);

function duration(match: string, kind: string) {
  const shortLived =
    kind === 'movement' ||
    kind === 'defense' ||
    kind === 'orders' ||
    (kind === 'exercise' && ['movement', 'movement-v2', 'movement-v3'].includes(match));
  return (shortLived ? 7 : 30) * 86400000;
}

function read(key: string, raw: string, lifetime: number) {
  const saved = JSON.parse(raw);
  if (
    !saved ||
    typeof saved !== 'object' ||
    !('data' in saved) ||
    (saved.scope !== undefined && saved.scope !== key) ||
    typeof saved.decisionId !== 'string' ||
    !saved.decisionId ||
    typeof saved.runtime !== 'string' ||
    !saved.runtime ||
    !Number.isSafeInteger(saved.revision) ||
    saved.revision < 0 ||
    (saved.count !== undefined && (!Number.isSafeInteger(saved.count) || saved.count < 0))
  )
    throw Error('Invalid draft');
  const now = Date.now();
  if (saved.modifiedAt !== undefined) {
    if (!Number.isSafeInteger(saved.modifiedAt) || saved.modifiedAt > now)
      throw Error('Invalid date');
    if (now - saved.modifiedAt >= lifetime) return;
  }
  return saved;
}

export function sweepCorrespondence(key: string, store: DraftStore) {
  if (!key.startsWith(prefix)) return;
  let parts;
  try {
    parts = JSON.parse(key.slice(prefix.length));
  } catch {
    return;
  }
  if (
    !Array.isArray(parts) ||
    parts.length !== 4 ||
    !parts.every((x) => typeof x === 'string' && x)
  )
    return;
  const [uid, match, side, kind] = parts;
  if (!kinds.includes(kind) || draftKey(uid, match, side, kind) !== key) return;
  const slot = localDraft(key, store);
  if (slot.raw === null) return;
  try {
    const saved = read(key, slot.raw, duration(match, kind));
    if (!saved) slot.write(null);
    else if (saved.modifiedAt === undefined)
      slot.write({ ...saved, scope: key, modifiedAt: Date.now() });
  } catch {
    slot.write(null);
  }
}

export function finishCorrespondence(uid: string, match: string, side: string, store?: DraftStore) {
  for (const kind of kinds) localDraft(draftKey(uid, match, side, kind), store).write(null);
}

// One slot per seat and kind. Keep server revision checks independent of local expiry.
export function openDraft<T>(
  scope: DraftScope,
  restore: (value: unknown) => T,
  store?: DraftStore,
) {
  const { uid, matchId, side, kind, decisionId, runtime, count, revision } = scope;
  const key = draftKey(uid, matchId, side, kind);
  const slot = localDraft(key, store);
  let value: T | undefined;
  let issue: 'stale' | 'invalid' | 'conflict' | undefined;
  let modifiedAt: number | undefined;
  const lifetime = duration(matchId, kind);
  if (slot.raw !== null) {
    try {
      const saved = read(key, slot.raw, lifetime);
      if (!saved) {
        issue = 'stale';
        slot.write(null);
      } else {
        issue =
          checkRevision(saved, scope) ?? (saved.decisionId === decisionId ? undefined : 'stale');
        if (!issue) {
          value = restore(saved.data);
          modifiedAt = saved.modifiedAt ?? Date.now();
          if (saved.modifiedAt === undefined) slot.write({ ...saved, scope: key, modifiedAt });
        }
      }
    } catch {
      issue = 'invalid';
    }
  }
  const current = () =>
    issue !== 'conflict' &&
    slot.current() &&
    (modifiedAt === undefined || Date.now() - modifiedAt < lifetime);
  function save(data: T) {
    if (issue === 'conflict') return 'conflict' as const;
    const payload = { decisionId, runtime, count, revision, data, scope: key };
    const time =
      modifiedAt !== undefined && slot.raw === JSON.stringify({ ...payload, modifiedAt })
        ? modifiedAt
        : Date.now();
    const status = slot.write({ ...payload, modifiedAt: time });
    if (status === 'saved') modifiedAt = time;
    return status;
  }
  return {
    key,
    value,
    issue,
    current,
    save,
    clear: () => (issue === 'conflict' ? ('conflict' as const) : slot.write(null)),
  };
}
