import type { ScenarioDef } from '@asl/rules';

export const JAY_EXAMPLE_11: ScenarioDef = {
  id: 'jay-example-11',
  product: 'jay-examples',
  number: 'JAY11',
  title: 'Jay Example 11',
  designer: 'Jay Richardson',
  credit: 'Design: Jay Richardson, imported for Open ASL by Delta99',
  place: "Jay's Training Ground, Normandy",
  date: 'June 1944',
  history:
    'This example demonstrates firing Ordnance Smoke using the Area Target Type (ATT), from section 4.1 on pg 67 of the PDF. The German attackers use the 75L AT Gun to place Smoke on the American position before crossing Open Ground. The PDF can be downloaded from https://boardgamegeek.com/filepage/40482/jay-richardsons-asl-starter-kit-tutorials-properly.',
  aftermath: 'n/a',
  victoryText: 'Training scenario; there are no victory conditions.',
  notes: [
    'pg 67 of PDF',
    'Set the German 75L AT Gun at wF8 facing hexspine wE8-wF7. It fires Smoke at wC5 using the ATT: at range 5 the TH# is 7, with a -2 DRM for firing Smoke at less than 13 hexes. The gun has an s7 Smoke depletion number; a successful shot places a +3 Ordnance Smoke counter. Using the ATT loses ROF, and Smoke shots do not place Acquired Target counters.',
  ],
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
      setup: { kind: 'hexes', hexes: ['wC5'] },
    },
    {
      side: 'ge',
      units: [{ def: 'ge.467', count: 1 }, { def: 'ge.L92', count: 1 }],
      setup: { kind: 'hexes', hexes: ['wC8', 'wC8'] },
    },
    {
      side: 'ge',
      units: [{ def: 'ge.467', count: 1 }],
      setup: { kind: 'hexes', hexes: ['wD7'] },
    },
    {
      side: 'ge',
      units: [{ def: 'ge.228c', count: 1, withSw: ['ge.AT75L'] }],
      setup: { kind: 'hexes', hexes: ['wF8', 'wF8'] },
    },
  ],
  victory: [],
  ssr: [],
};
