import type { ScenarioDef } from '@asl/rules';

export const JAY_EXAMPLE_13: ScenarioDef = {
  id: 'jay-example-13',
  product: 'jay-examples',
  number: 'JAY13',
  title: 'Jay Example 13',
  designer: 'Jay Richardson',
  credit: 'Design: Jay Richardson, imported for Open ASL by Delta99',
  place: "Jay's Training Ground, Normandy",
  date: 'June 1944',
  history:
    'This example from section 4.6 on pg 73 of the PDF demonstrates a hidden German 81* MTR firing on a moving American squad. Set up the American 6-6-6 at wEE7. Set up the German 2-2-8 crew with its 81* MTR at wBB2, facing hexspine wBB3-wCC3, using HIP. During the American Movement Phase, the squad moves from wEE7 to wDD6; reveal the mortar and crew there, then take a First Fire shot. The 81* MTR uses the ATT, so its 5/8-inch Area Acquired Target counter stays in wDD6 when the American squad continues to wCC6. The PDF can be downloaded from https://boardgamegeek.com/filepage/40482/jay-richardsons-asl-starter-kit-tutorials-properly.',
  aftermath: 'n/a',
  victoryText: 'Training scenario; there are no victory conditions.',
  notes: ['pg 73 of PDF'],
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
      id: 'ge-mortar',
      units: [{ def: 'ge.228c', count: 1, withSw: ['ge.MTR81s'] }],
      setup: { kind: 'hexes', hexes: ['wBB2', 'wBB2'] },
    },
    {
      side: 'am',
      units: [{ def: 'am.666', count: 1 }],
      setup: { kind: 'hexes', hexes: ['wEE7'] },
    },
  ],
  victory: [],
  ssr: [
    {
      module: 'hidden-units',
      params: { side: 'ge', forces: ['ge-mortar'], notOpenGround: true, rule: 'HIP example' },
      text: 'The German 2-2-8 crew and 81* MTR set up using HIP at wBB2, facing wBB3-wCC3.',
    },
  ],
};
