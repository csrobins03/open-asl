import { useLayoutEffect, useState } from 'react';
import { openDraft } from './drafts';
import type { SaveStatus } from '../game/localDraft';

// Both seats share one browser in these development exercises only.
export function useExercise<T>(name: string, runtime: string, restore: (value: unknown) => T) {
  const [slot] = useState(() =>
    openDraft(
      {
        uid: 'demo',
        matchId: name,
        side: 'both',
        kind: 'exercise',
        decisionId: name,
        runtime,
        revision: 0,
      },
      restore,
    ),
  );
  const [status, setStatus] = useState<SaveStatus>();
  useLayoutEffect(() => {
    function changed() {
      if (!slot.current()) setStatus('conflict');
    }
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, [slot]);
  return {
    saved: slot.value,
    save: (data: T) => setStatus(slot.save(data)),
    reset: () => {
      slot.clear();
      location.reload();
    },
    notice:
      status === 'conflict'
        ? 'Another tab changed this exercise. Reload to continue.'
        : status === 'unavailable'
          ? 'Browser storage unavailable. Keep this tab open.'
          : slot.issue
            ? 'Older or invalid exercise discarded.'
            : slot.value
              ? 'Resumed in this browser.'
              : 'Saved in this browser.',
  };
}
