import type { ScenarioDef } from '@asl/rules';

export const JAY_EXAMPLE_15: ScenarioDef = {
  id: 'jay-example-15',
  product: 'jay-examples',
  number: 'JAY15',
  title: 'Jay Example 15',
  designer: 'Jay Richardson',
  credit: 'Design: Jay Richardson, imported for Open ASL by Delta99',
  place: "Jay's Training Ground, Normandy",
  date: 'June 1944',
  history:
    'This is Movement Example #2 from section 5.4 on pg 82 of the PDF. Set up a German 2-2-8 crew and 50L AT Gun at vP7, with the Gun facing hexspine vP6-vQ7, and an American M4A2(L) at vT6, buttoned up and facing vS6-vS7. The American tank wants to enter vS6. The PDF demonstrates three ways to spend its 14 MP: (A) start, enter vS6, stop, then spend 11 Delay points there; (B) start, spend 12 MP to enter vS6, then stop; or (C) spend 11 Delay points at vT6, start, enter vS6, then stop. Method C is safer because only 2 MP are spent in the 50L AT Gun’s LOS, limiting it to at most two Defensive First Fire shots; methods A and B spend 13 MP in its LOS. AFVs must account for all their MP once they start moving, either by using Delay points while stopped or by paying extra MP to enter a hex. The PDF can be downloaded from https://boardgamegeek.com/filepage/40482/jay-richardsons-asl-starter-kit-tutorials-properly.',
  aftermath: 'n/a',
  victoryText: 'Training scenario; there are no victory conditions.',
  notes: ['pg 82 of PDF'],
  boards: [{ board: 'v', position: '0,0' }],
  turns: 3,
  halfFinalTurn: false,
  month: 6,
  firstSide: 'am',
  sides: [
    { side: 'ge', name: 'German', nationality: 'ge', elr: 3, setupFirst: true },
    { side: 'am', name: 'American', nationality: 'am', elr: 3 },
  ],
  forces: [
    {
      side: 'ge',
      units: [{ def: 'ge.228c', count: 1, withSw: ['ge.AT50L'] }],
      setup: { kind: 'hexes', hexes: ['vP7', 'vP7'] },
    },
    {
      side: 'am',
      units: [{ def: 'am.M4A2L', count: 1 }],
      setup: { kind: 'hexes', hexes: ['vT6'], vca: 4 },
    },
  ],
  victory: [],
  ssr: [],
};
