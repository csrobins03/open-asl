import type { ScenarioDef } from '@asl/rules';

export const JAY_EXAMPLE_9: ScenarioDef = {
  id: 'jay-example-9',
  product: 'jay-examples',
  number: 'JAY9',
  title: 'Jay Example 9',
  designer: 'Jay Richardson',
  credit: 'Design: Jay Richardson, imported for Open ASL by Delta99',
  place: "Jay's Training Ground, Normandy",
  date: 'June 1944',
  history:
    'This example continues the Ordnance and To Hit example from section 4.1.1 on pg 61 of the PDF, demonstrating the BAZ 44 backblast attack when fired from a building. The PDF can be downloaded from https://boardgamegeek.com/filepage/40482/jay-richardsons-asl-starter-kit-tutorials-properly.',
  aftermath: 'n/a',
  victoryText: 'Training scenario; there are no victory conditions.',
  notes: [
    'pg 61 of PDF',
    'The American 6-6-6 squad and BAZ 44 start in the wooden building at wZ2. When firing at the German squad in wAA4, the Americans may accept a +2 TH DRM or suffer a backblast attack.',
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
      units: [{ def: 'am.666', count: 1, withSw: ['am.BAZ44'] }],
      setup: { kind: 'hexes', hexes: ['wZ2'] },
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
