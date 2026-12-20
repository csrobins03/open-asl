// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { act as reactAct, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { GameState, LoggedEvent } from '@asl/engine';
import { aslCoreModules, piecesModule, redactState, sk2CoreModules, sk3CoreModules, turnModule } from '@asl/rules';
import { sk1CoreModules } from '../../../packages/rules/src/sk1';
import { makeEngine } from '../../../packages/rules/test/fixtures';
import { fixtureActions, newGame, scenarioById } from '@asl/content';
import { StackPeek } from '../src/board/StackPeek';
import { personnelStack } from '../src/board/stacking';
import { uninspectedChip, uninspectedTops } from '../src/board/uninspected';
import { UNINSPECTED_TEXT, emptyBook, lastSeenOf, noteView, rebuildBook } from '../src/game/lastSeen';
import { t } from '../src/i18n';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function render(el: ReturnType<typeof createElement>): string {
  const host = document.createElement('div');
  const root = createRoot(host);
  reactAct(() => root.render(el));
  const text = host.textContent ?? '';
  reactAct(() => root.unmount());
  return text;
}

/** The stack card's header count ("3 counters"). */
function head(el: ReturnType<typeof createElement>): string {
  const host = document.createElement('div');
  const root = createRoot(host);
  reactAct(() => root.render(el));
  const text = host.querySelector('.peek-head .muted')?.textContent ?? '';
  reactAct(() => root.unmount());
  return text;
}

/*
 * An enemy stack the seat may not inspect (full ASL A12.16): the board draws its top counter with a closed-eye chip and
 * the stack's height, the stack card says why nothing more shows, and lists, dimmed, what the seat was last shown of it.
 */
function game() {
  const scenario = { firstSide: 'ge', sides: [{ side: 'ge', name: 'German', nationality: 'ge', elr: 3 }, { side: 'ru', name: 'Russian', nationality: 'ru', elr: 3 }], forces: [] };
  const { engine, state } = makeEngine({
    board: 'z',
    scenario,
    modules: [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules, ...aslCoreModules],
    terrain: { zK4: { terrain: 'woods' } },
    pieces: [
      { id: 'r1', def: 'ru.447', side: 'ru', hex: 'zK5' },
      { id: 'rl', def: 'ru.LMG', side: 'ru', heldBy: 'r1' },
      { id: 'r2', def: 'ru.458', side: 'ru', hex: 'zK5', tags: { onTop: 1 } },
      { id: 'g1', def: 'ge.467', side: 'ge', hex: 'zK2' },
    ],
  });
  // The same stack while the German could see it: g1 one hex off, in the open.
  const seen: GameState = { ...state, pieces: { ...state.pieces, g1: { ...state.pieces['g1']!, loc: { kind: 'hex', hex: 'zL5' } } } };
  return { engine, state, seen };
}

describe('an uninspected enemy stack in the app (A12.16)', () => {
  it('the board draws the top counter on blank counters, with a closed-eye chip giving the height', () => {
    const { engine, state } = game();
    const ge = redactState(engine, state, 'ge');
    const tops = uninspectedTops(ge);
    expect([...tops.entries()].map(([id, t]) => [id, t.top, t.height])).toEqual([['r2', 'r2', 3]]);
    const people = Object.values(ge.pieces).filter((p) => p.side === 'ru');
    // The stand-in (the counters beneath) lies under the top counter.
    expect(personnelStack(engine.env(ge), people).map((p) => p.id)).toEqual(['?u:ru:zK5', 'r2']);
    const chip = uninspectedChip(3);
    expect(chip.label).toBe('uninspected-chip:3');
    expect(chip.children.some((c) => c.label === 'closed-eye')).toBe(true);
  });

  it('every unit in a foxhole: its counter is the top one, the chip goes on it, and the card names it (A2.9, B27.1)', () => {
    const scenario = { firstSide: 'ge', sides: [{ side: 'ge', name: 'German', nationality: 'ge', elr: 3 }, { side: 'ru', name: 'Russian', nationality: 'ru', elr: 3 }], forces: [] };
    const fox = { id: 'test.foxhole', install(r: { setup: (s: { id: string; run: (ctx: { emit: (t: string, p: unknown) => void }) => void }) => void }) {
      r.setup({ id: 'test.foxhole', run: (ctx) => ctx.emit('asl.fort.placed', { side: 'ru', counters: [{ id: 'ru.fort1', side: 'ru', kind: 'foxhole', hex: 'zK5', hidden: false, capacity: 2 }] }) });
    } };
    const { engine, state } = makeEngine({
      board: 'z',
      scenario,
      modules: [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules, ...aslCoreModules],
      extra: [fox as never],
      terrain: { zK4: { terrain: 'woods' } },
      pieces: [
        { id: 'r1', def: 'ru.447', side: 'ru', hex: 'zK5', pos: { ent: 'foxhole' } },
        { id: 'r2', def: 'ru.458', side: 'ru', hex: 'zK5', pos: { ent: 'foxhole' } },
        { id: 'g1', def: 'ge.467', side: 'ge', hex: 'zK2' },
      ],
    });
    const ge = redactState(engine, state, 'ge');
    expect([...uninspectedTops(ge).entries()].map(([id, t]) => [id, t.top, t.height, t.onEntrenchment])).toEqual([['?u:ru:zK5', '?u:ru:zK5', 3, true]]);
    const card = render(createElement(StackPeek, { env: engine.env(ge), hex: 'zK5', at: { x: 10, y: 10 }, bounds: { w: 800, h: 600 } }));
    expect(card).toContain('2 counters beneath the top one (the foxhole)');
  });

  it('foxhole-inspect: the German stack card reads three counters beneath the 7-0 in L1, and two beneath the foxhole in L4 (A2.9, A12.16)', () => {
    const g = newGame(scenarioById('asl-testbed')!, 'uninspected-foxhole');
    let s = g.state;
    for (const a of fixtureActions(g.engine, s, 'foxhole-inspect')) s = g.engine.submit(s, a).state;
    const ge = redactState(g.engine, s, 'ge');
    const tops = uninspectedTops(ge);
    expect([...tops.values()].map((t) => [t.onEntrenchment ?? false, t.height]).sort()).toEqual([[false, 4], [true, 3]]);
    const card = (hex: string) => render(createElement(StackPeek, { env: g.engine.env(ge), hex, at: { x: 10, y: 10 }, bounds: { w: 800, h: 600 } }));
    expect(card('uL1')).toContain('3 counters beneath the top one');
    expect(card('uL1')).not.toContain('(the foxhole)');
    expect(card('uL4')).toContain('2 counters beneath the top one (the foxhole)');
    // The header counts the stack as the chip does: in L4 the foxhole is its top counter, over the two units (A2.9, A12.16).
    const header = (hex: string) => head(createElement(StackPeek, { env: g.engine.env(ge), hex, at: { x: 10, y: 10 }, bounds: { w: 800, h: 600 } }));
    expect(header('uL1')).toBe('4 counters');
    expect(header('uL4')).toBe('3 counters');
  });

  it('the stack card reads the A12.16 line, the counters beneath, and what was last seen, dated', () => {
    const { engine, state, seen } = game();
    let book = noteView(emptyBook(), redactState(engine, seen, 'ge'), 'ge');
    const ge = redactState(engine, state, 'ge');
    book = noteView(book, ge, 'ge');
    const entry = lastSeenOf(book, ge, ge.pieces['?u:ru:zK5']!);
    expect(entry?.how).toBe('inspected');
    const card = render(createElement(StackPeek, { env: engine.env(ge), hex: 'zK5', at: { x: 10, y: 10 }, bounds: { w: 800, h: 600 }, lastSeen: book }));
    expect(card).toContain(t(UNINSPECTED_TEXT));
    expect(card).toContain('2 counters beneath the top one');
    expect(card).toContain(`Last seen inspected, Turn ${state.turn}, German ${state.phase}:`);
    expect(card).toContain('4-4-7 with LMG');
    expect(card).toContain('4-5-8');
    // Without a book: never shown, and nothing listed.
    const bare = render(createElement(StackPeek, { env: engine.env(ge), hex: 'zK5', at: { x: 10, y: 10 }, bounds: { w: 800, h: 600 } }));
    expect(bare).toContain('Last seen: never shown to you');
    expect(bare).not.toContain('4-4-7');
  });

  it('the book holds only what the seat was shown: an uninspected view notes nothing beneath, a showing is noted by Location', () => {
    const { engine, state } = game();
    const ge = redactState(engine, state, 'ge');
    const book = noteView(emptyBook(), ge, 'ge');
    expect(book.byPiece).toEqual({});
    const shown: LoggedEvent = { type: 'asl.cz.shown', payload: { loc: 'zK5', side: 'ru', def: 'ru.458' }, seq: 1 };
    const b2 = noteView(book, ge, 'ge', [shown]);
    expect(b2.byLoc['ru:zK5']).toMatchObject({ how: 'shown', counters: [{ defId: 'ru.458' }] });
    // The owner's own showings are not his to note.
    expect(noteView(emptyBook(), ge, 'ru', [shown]).byLoc).toEqual({});
  });

  it("a reload rebuilds the book from the seat's own steps", () => {
    const { engine, state, seen } = game();
    const empty = engine.initialState({ scenarioId: 'test', sides: ['ge', 'ru'], attacker: 'ge', seed: 'view' });
    const v1 = redactState(engine, seen, 'ge');
    const v2 = redactState(engine, state, 'ge');
    // Each step as a view holds it: one patch from the view before to the view after.
    const patch = (a: GameState, b: GameState): LoggedEvent[] => [{ type: 'view.patch', payload: { turn: b.turn, phase: b.phase, attacker: b.attacker, pieces: { set: b.pieces, del: Object.keys(a.pieces).filter((k) => !(k in b.pieces)) }, ext: { set: b.ext } }, seq: 1 }];
    const steps = [
      { seq: 0, events: patch(empty, v1) },
      { seq: 1, events: patch(v1, v2) },
    ];
    const rebuilt = rebuildBook(engine, empty, steps, 'ge', 1);
    const live = noteView(noteView(emptyBook(), v1, 'ge'), v2, 'ge');
    expect(rebuilt).toEqual(live);
    expect(lastSeenOf(rebuilt, v2, v2.pieces['?u:ru:zK5']!)?.counters.map((c) => c.defId)).toEqual(['ru.447', 'ru.LMG', 'ru.458']);
  });
});
