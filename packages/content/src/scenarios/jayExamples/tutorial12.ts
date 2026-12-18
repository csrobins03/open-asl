import type { ScenarioDef } from '@asl/rules';

export const JAY_EXAMPLE_12: ScenarioDef = {
  id: 'jay-example-12',
  product: 'jay-examples',
  number: 'JAY12',
  title: 'Jay Example 12',
  designer: 'Jay Richardson',
  credit: 'Design: Jay Richardson, imported for Open ASL by Delta99',
  place: "Jay's Training Ground, Normandy",
  date: 'June 1944',
  history:
    'This example from section 4.5 on pg 71 of the PDF demonstrates mortar fire. Set up an American 6-6-6 in wAA4, another American 6-6-6 in wBB2, and a German 4-6-7 with a 50* MTR in wBB5. During the German Prep Fire Phase, fire the mortar at wBB2 using the Area Target Type: mortars must use the ATT, and the woods target receives the -1 Air Bursts TEM instead of its normal +1 TEM. The German 50* MTR has a TH# of 7 and can retain ROF while firing on the ATT. The example then fires again at wBB2 with the -1 Acquired Target DRM, before shifting fire to wAA4; switching targets removes the acquisition on wBB2. The PDF can be downloaded from https://boardgamegeek.com/filepage/40482/jay-richardsons-asl-starter-kit-tutorials-properly.',
  aftermath: 'n/a',
  victoryText: 'Training scenario; there are no victory conditions.',
  notes: ['pg 71 of PDF'],
  boards: [{ board: 'w', position: '0,0' }],
  turns: 2,
  halfFinalTurn: false,
  month: 6,
  firstSide: 'ge',
  sides: [
    { side: 'ge', name: 'German', nationality: 'ge', elr: 3, setupFirst: true },
    { side: 'am', name: 'American', nationality: 'am', elr: 3 },
  ],
  forces: [
    {
      side: 'am',
      units: [{ def: 'am.666', count: 1 }],
      setup: { kind: 'hexes', hexes: ['wAA4'] },
    },
    {
      side: 'am',
      units: [{ def: 'am.666', count: 1 }],
      setup: { kind: 'hexes', hexes: ['wBB2'] },
    },
    {
      side: 'ge',
      units: [{ def: 'ge.467', count: 1, withSw: ['ge.MTR'] }],
      setup: { kind: 'hexes', hexes: ['wBB5'] },
    },
  ],
  victory: [],
  ssr: [],
};
