import { initializeApp } from 'firebase/app';
import {
  connectAuthEmulator,
  inMemoryPersistence,
  initializeAuth,
  signInWithEmailAndPassword,
} from 'firebase/auth';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { queueExercise, engineFor } from '@asl/content';
import { crossroads } from './exchange';
import MovementQueue, { type Position } from './MovementQueue';
const params = new URLSearchParams(location.search);
const matchId = params.get('match') ?? '',
  seat = params.get('seat') ?? '';
const kit = params.get('kit') ?? 'sk1';
const exercise = queueExercise(kit);
const engine = engineFor(exercise.scenario);

// Isolate the two test seats from the normal app's persistent Auth session.
async function connect() {
  if (
    !import.meta.env.DEV ||
    import.meta.env.VITE_USE_EMULATORS === 'false' ||
    !/^queue-[a-f0-9-]{36}$/.test(matchId) ||
    !['am', 'ge', 'ja'].includes(seat)
  )
    throw Error('Open a seeded emulator seat link.');
  const app = initializeApp(
    { projectId: 'demo-asl-web', apiKey: 'demo-key' },
    'queue-' + crypto.randomUUID(),
  );
  const auth = initializeAuth(app, { persistence: inMemoryPersistence });
  connectAuthEmulator(auth, location.origin, { disableWarnings: true });
  const { user } = await signInWithEmailAndPassword(
    auth,
    seat + '-' + matchId + '@example.test',
    'demo-only',
  );
  const fn = getFunctions(app, location.origin + '/__fn/demo-asl-web/us-central1');
  const movement = httpsCallable<Record<string, unknown>, Position>(fn, 'correspondenceMovement');
  return {
    uid: user.uid,
    call: (request: Record<string, unknown>) => movement({ ...request, exerciseKit: kit }),
  };
}
let connection: ReturnType<typeof connect> | undefined;

export default function OnlineExercise() {
  return (
    <MovementQueue
      matchId={matchId}
      seat={seat}
      scenario={exercise.scenario}
      engine={engine}
      connect={() => (connection ??= connect())}
      sampleFor={(board) => (kit === 'sk1' ? crossroads().routes : exercise.sample(board))}
    />
  );
}
