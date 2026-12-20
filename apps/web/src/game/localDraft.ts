export interface DraftRevision {
  runtime: string;
  revision: number;
  // Journal revisions restart after an ordinary single action.
  count?: number;
}
export function checkRevision(saved: DraftRevision, current: DraftRevision) {
  if (!Number.isSafeInteger(saved.revision)) return 'invalid';
  if (saved.count !== current.count) {
    if (current.count === undefined || saved.count === undefined) return 'stale';
    if (!Number.isSafeInteger(saved.count)) return 'invalid';
    return saved.count > current.count ? 'conflict' : 'stale';
  }
  if (saved.revision > current.revision) return 'conflict';
  if (saved.revision !== current.revision || saved.runtime !== current.runtime) return 'stale';
  return undefined;
}
export type DraftStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export type SaveStatus = 'saved' | 'conflict' | 'unavailable';

// Compare the exact value read at open against subsequent edits from other
// tabs. Best effort only. The server must check the revision on submission.
export function localDraft(key: string, store?: DraftStore) {
  let raw: string | null = null;
  let unavailable = false;
  try {
    store ??= localStorage;
    raw = store.getItem(key);
  } catch {
    unavailable = true;
  }
  function current() {
    try {
      return unavailable || store?.getItem(key) === raw;
    } catch {
      return true;
    }
  }
  function write(value: unknown): SaveStatus {
    try {
      if (!store || unavailable) return 'unavailable';
      if (store.getItem(key) !== raw) return 'conflict';
      const next = value === null ? null : JSON.stringify(value);
      if (next !== raw) {
        if (next === null) store.removeItem(key);
        else store.setItem(key, next);
        raw = next;
      }
      return 'saved';
    } catch {
      return 'unavailable';
    }
  }
  return {
    key,
    current,
    write,
    get raw() {
      return raw;
    },
  };
}
