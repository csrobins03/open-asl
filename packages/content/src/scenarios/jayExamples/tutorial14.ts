import type { ScenarioDef } from '@asl/rules';

export const JAY_EXAMPLE_14: ScenarioDef = {
  id: 'jay-example-14',
  product: 'jay-examples',
  number: 'JAY14',
  title: 'Jay Example 14',
  designer: 'Jay Richardson',
  credit: 'Design: Jay Richardson, imported for Open ASL by Delta99',
  place: "Jay's Training Ground, Normandy",
  date: 'June 1944',
  history:
    'This example begins section 5.4 on pg 80 of the PDF and demonstrates basic AFV movement. The PDF gives only one counter: an American M4A2(L) at vF5, buttoned up and facing the vE5-vE6 hexspine. In this facing, the tank may initially enter only vE5 or vE6; to move elsewhere it must first turn its Vehicle Covered Arc, spending 1 MP per hexspine. A stopped vehicle also spends 1 MP to start moving. There are no enemy units in this PDF example, and the scenario runs with the American tank alone on the map. The PDF can be downloaded from https://boardgamegeek.com/filepage/40482/jay-richardsons-asl-starter-kit-tutorials-properly.',
  aftermath: 'n/a',
  victoryText: 'Training scenario; there are no victory conditions.',
  notes: ['pg 80 of PDF'],
  boards: [{ board: 'v', position: '0,0' }],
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
      units: [{ def: 'am.M4A2L', count: 1 }],
      setup: { kind: 'hexes', hexes: ['vF5'], vca: 4 },
    },
  ],
  victory: [],
  ssr: [],
};
