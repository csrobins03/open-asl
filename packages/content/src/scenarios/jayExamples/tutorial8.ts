import type { ScenarioDef } from '@asl/rules';

export const JAY_EXAMPLE_8: ScenarioDef = {
  id: 'jay-example-8',
  product: 'jay-examples',
  number: 'JAY8',
  title: 'Jay Example 8',
  designer: 'Jay Richardson',
  credit: 'Design: Jay Richardson, imported for Open ASL by Delta99',
  place: "Jay's Training Ground, Normandy",
  date: 'June 1944',
  history:
    'This example continues the Ordnance and To Hit example from section 4.1.1 on pg 61 of the PDF, adding an American 8–1 leader to direct the BAZ 44 shot. The PDF can be downloaded from https://boardgamegeek.com/filepage/40482/jay-richardsons-asl-starter-kit-tutorials-properly.',
  aftermath: 'n/a',
  victoryText: 'Training scenario; there are no victory conditions.',
  notes: [
    'pg 61 of PDF'
  ],
  boards: [{ board: 'w', position: '0,0' }],
  turns: 1,
  halfFinalTurn: true,
  month: 6,
  firstSide: 'am',
  sides: [
    { side: 'ge', name: 'German', nationality: 'ge', elr: 3, setupFirst: true },
    { side: 'am', name: 'American', nationality: 'am', elr: 3 },
  ],
  forces: [
    {
      side: 'am',
      units: [
        { def: 'am.L81', count: 1 },
        { def: 'am.666', count: 1, withSw: ['am.BAZ44'] },
      ],
      setup: { kind: 'hexes', hexes: ['wBB2', 'wBB2'] },
    },
    {
      side: 'ge',
      units: [{ def: 'ge.467', count: 1 }],
      setup: { kind: 'hexes', hexes: ['wAA4'] },
    },
    {
      side: 'ge',
      units: [{ def: 'ge.467', count: 1 }],
      setup: { kind: 'hexes', hexes: ['wBB5'] },
    },
    {
      side: 'ge',
      units: [{ def: 'ge.467', count: 1 }],
      setup: { kind: 'hexes', hexes: ['wEE5'] },
    },
  ],
  victory: [],
  ssr: [],
};
