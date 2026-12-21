import { expect, it } from 'vitest';
import { FixtureBuilder, newGame, queueExercise } from '@asl/content';
import { previewPaths } from '@asl/content';

it.each(['sk1', 'sk2', 'sk3', 'sk4'])(
  'estimates %s MF and flags impossible steps without moving counters',
  (kit) => {
    const { scenario, sample } = queueExercise(kit);
    const { engine, state } = newGame(scenario, 'pbem10');
    const f = new FixtureBuilder(engine, state);
    while (f.decision.kind === 'setup') f.act(engine.legalActions(f.state, f.decision.owner)[0]!);
    f.until('MPh');
    const g = {
      ...(sample(f.state)[0] ?? {
        from: 'yK8',
        units: Object.values(f.state.pieces)
          .filter((p) => p.loc.kind === 'hex' && p.loc.hex === 'yK8')
          .map((p) => p.id),
        path: ['yL8'],
      }),
      doubleTime: true,
    };
    const original = JSON.stringify(f.state);
    expect(previewPaths(engine, f.state, [g])[0]).toContain(' MF');
    expect(previewPaths(engine, f.state, [{ ...g, path: [g.from] }])[0]).not.toContain(' MF');
    expect(JSON.stringify(f.state)).toBe(original);
  },
);
