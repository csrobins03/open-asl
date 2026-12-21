import { ALL_SCENARIOS } from './catalog';
import type { GameState } from '@asl/engine';
const demos = {
  sk1: ['demo-crossroads'],
  sk2: ['demo-gun-line', 'yN5 yN4', 'yL9 yL8'],
  sk3: ['demo-armor', 'yL5 yL4'],
  sk4: ['demo-jungle', 'oW4 oW3', 'oW8 oX7'],
};
export function queueExercise(kit: string) {
  if (!Object.hasOwn(demos, kit)) throw Error('Choose sk1, sk2, sk3 or sk4');
  const [id, ...paths] = demos[kit as keyof typeof demos];
  const scenario = ALL_SCENARIOS.find((s) => s.id === id)!;
  return {
    scenario,
    sample(state: GameState) {
      return paths.flatMap((line, i) => {
        const [from, ...path] = line.split(' ');
        const p = Object.values(state.pieces).find(
          (p) =>
            p.side === 'am' &&
            p.loc.kind === 'hex' &&
            p.loc.hex === from &&
            /^am\.\d/.test(p.defId),
        );
        return p ? [{ name: 'Group ' + (i + 1), from: from!, units: [p.id], path }] : [];
      });
    },
  };
}
