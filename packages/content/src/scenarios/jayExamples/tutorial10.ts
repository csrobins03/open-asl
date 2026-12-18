import type { ScenarioDef } from '@asl/rules';

export const JAY_EXAMPLE_10: ScenarioDef = {
  id: 'jay-example-10',
  product: 'jay-examples',
  number: 'JAY10',
  title: 'Jay Example 10',
  designer: 'Jay Richardson',
  credit: 'Design: Jay Richardson, imported for Open ASL by Delta99',
  place: "Jay's Training Ground, Normandy",
  date: 'June 1944',
  history:
    'This example introduces anti-tank guns from section 4.1.4 on pg 63 of the PDF. The PDF can be downloaded from https://boardgamegeek.com/filepage/40482/jay-richardsons-asl-starter-kit-tutorials-properly.',
  aftermath: 'n/a',
  victoryText: 'Training scenario; there are no victory conditions.',
  notes: [
    'pg 63 of PDF',
    'Set the German 75L AT Gun facing hexspine wS6-wS7.',
  ],
  boards: [{ board: 'w', position: '0,0' }],
  turns: 2,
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
      units: [{ def: 'ge.228c', count: 1, withSw: ['ge.AT75L'] }],
      setup: { kind: 'hexes', hexes: ['wR6', 'wR6'] },
    },
    {
      side: 'am',
      units: [{ def: 'am.666', count: 1 }],
      setup: { kind: 'hexes', hexes: ['wU4'] },
    },
    {
      side: 'am',
      units: [{ def: 'am.666', count: 1 }],
      setup: { kind: 'hexes', hexes: ['wV8'] },
    },
  ],
  victory: [],
  ssr: [],
};
