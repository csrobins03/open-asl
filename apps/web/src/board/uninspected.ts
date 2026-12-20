import { Container, Graphics, Text } from 'pixi.js';
import type { GameState, Piece, PieceId } from '@asl/engine';
import { UNINSPECTED, UNKNOWN_DEF_ID, locKey } from '@asl/rules';

/*
 * An enemy stack this seat may not inspect (full ASL A12.16): the view holds its top counter (with what it possesses) and
 * one `uninspected` stand-in for the counters beneath. The board draws those as blank counters under the top one, and
 * puts a closed-eye chip with the stack's height on the top counter's group. VASL has no counter for this, so the chip
 * is drawn in the board's own chip style (as the HIP and OCCUPIED chips are).
 */

/** Where the chip goes and what it says: keyed by the piece that wears it (the top counter's group's last counter). */
export interface UninspectedTop {
  top: PieceId;
  standIn: Piece;
  /** Every counter of the stack: the top counter's group and those beneath. */
  height: number;
  /** The top counter is the stack's entrenchment, every unit in it (A2.9, B27.1): the chip goes on the entrenchment's counter. */
  onEntrenchment?: true;
}

export function uninspectedTops(state: GameState, isFixedMg: (p: Piece) => boolean = () => false): Map<PieceId, UninspectedTop> {
  const out = new Map<PieceId, UninspectedTop>();
  for (const s of Object.values(state.pieces)) {
    if (s.defId !== UNKNOWN_DEF_ID || s.tags[UNINSPECTED] !== true || s.loc.kind !== 'hex') continue;
    const loc = locKey(s.loc);
    const top = Object.values(state.pieces).find((p) => p.defId !== UNKNOWN_DEF_ID && p.side === s.side && p.loc.kind === 'hex' && locKey(p.loc) === loc);
    if (!top) {
      // Every unit in the entrenchment: its counter is the top one, over the stand-in (A2.9).
      if (s.loc.pos?.ent) out.set(s.id, { top: s.id, standIn: s, height: 1 + (typeof s.tags['counters'] === 'number' ? (s.tags['counters'] as number) : 0), onEntrenchment: true });
      continue;
    }
    const held = Object.values(state.pieces).filter((p) => p.loc.kind === 'held' && p.loc.by === top.id && !isFixedMg(p));
    const guarded = Object.values(state.pieces).filter((p) => p.loc.kind === 'guarded' && p.loc.by === top.id);
    const group = [top, ...held, ...guarded];
    const beneath = typeof s.tags['counters'] === 'number' ? (s.tags['counters'] as number) : 0;
    out.set(group[group.length - 1]!.id, { top: top.id, standIn: s, height: group.length + beneath });
  }
  return out;
}

/** The chip's text: the stack's height. */
export const uninspectedChipText = (height: number) => `${height}`;

/** A closed eye and the stack's height, at the top left of the counter. */
export function uninspectedChip(height: number): Container {
  const c = new Container();
  c.label = `uninspected-chip:${height}`;
  const tx = new Text({ text: uninspectedChipText(height), style: { fontFamily: 'Oswald, Impact, sans-serif', fontWeight: '700', fontSize: 9, letterSpacing: 0.5, fill: 0xffd27f } });
  const eye = 12;
  // Sized from the text's length, not measured: a 9px Oswald digit is about 5px wide.
  const text = uninspectedChipText(height);
  const w = eye + 5 * text.length + 7;
  const h = 13;
  c.addChild(new Graphics().roundRect(-2, -4, w, h, 2).fill({ color: 0x14171a, alpha: 0.9 }).stroke({ color: 0xc9a24a, width: 1 }));
  // The closed eye: a lid curved down, with three lashes below it.
  const y = -4 + h / 2 - 1;
  const g = new Graphics()
    .moveTo(1, y)
    .quadraticCurveTo(1 + eye / 2 - 1, y + 4, eye - 1, y)
    .moveTo(3, y + 2)
    .lineTo(2, y + 4)
    .moveTo(eye / 2, y + 3)
    .lineTo(eye / 2, y + 5)
    .moveTo(eye - 3, y + 2)
    .lineTo(eye - 2, y + 4)
    .stroke({ color: 0xffd27f, width: 1.2 });
  g.label = 'closed-eye';
  c.addChild(g);
  tx.position.set(eye + 2, -3);
  c.addChild(tx);
  return c;
}
