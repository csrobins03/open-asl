import { expect, it } from 'vitest';
import { newGame, SK_S7 } from '@asl/content';
import { piecesToPlace, swHeldBy } from '@asl/rules';
import { previewTheirWeapons } from '../src/game/setupPreview';

it('S7 opponent sees only the LMGs actually placed, even when moved off their original squads', () => {
  const { engine, state } = newGame(SK_S7, 'preview');
  const units = piecesToPlace(engine.env(state), engine.currentDecision(state)!);
  const weapons = units.flatMap((p) => swHeldBy(state, p.id));
  expect(weapons.map((w) => w.defId)).toEqual(['ge.LMG', 'ge.LMG']);
  const [a, b] = weapons.map((w) => w.id);
  const original = units.filter((p) => swHeldBy(state, p.id).length);
  const others = units.filter((p) => p.defId === 'ge.468');
  const placed = { [original[0]!.id]: 'zM7', [original[1]!.id]: 'zN7', [others[0]!.id]: 'zM6', [others[1]!.id]: 'zN6' };
  function view(draft: Record<string, string>) {
    const pieces = { ...state.pieces };
    previewTheirWeapons(pieces, weapons, placed, draft);
    return weapons.map((w) => pieces[w.id]!.loc);
  }
  const tray = { kind: 'offboard', edge: 'setup' };
  expect(view({})).toEqual([tray, tray]);
  expect(view({ [a!]: 'zM6', [b!]: 'zN6' })).toEqual(others.slice(0, 2).map((p) => ({ kind: 'held', by: p.id })));
  expect(view({ [b!]: 'zN6' })).toEqual([tray, { kind: 'held', by: others[1]!.id }]);
  expect(swHeldBy(state, original[0]!.id)).toHaveLength(1);
});

it('shows a weapon in a shared hex without assigning a guessed carrier or restoring a redacted weapon', () => {
  const { engine, state } = newGame(SK_S7, 'stack');
  const units = piecesToPlace(engine.env(state), engine.currentDecision(state)!);
  const weapons = units.flatMap((p) => swHeldBy(state, p.id));
  const pieces = { ...state.pieces };
  const loc = { kind: 'hex', hex: 'zM7' } as const;
  const stack = units.slice(0, 2);
  for (const unit of stack) pieces[unit.id] = { ...unit, loc };
  const placed = Object.fromEntries(stack.map((unit) => [unit.id, loc.hex]));
  const visible = weapons[0]!.id;
  const hidden = weapons[1]!.id;
  delete pieces[hidden];
  previewTheirWeapons(pieces, weapons, placed, { [visible]: loc.hex, [hidden]: loc.hex });
  // Setup drafts currently share weapon locations but not carrier IDs.
  // With multiple units in the hex, the preview cannot determine possession.
  expect(pieces[visible]!.loc).toEqual(loc);
  expect(pieces[hidden]).toBeUndefined();
});
