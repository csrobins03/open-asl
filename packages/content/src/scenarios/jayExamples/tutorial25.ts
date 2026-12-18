import type { ScenarioDef } from '@asl/rules';

export const JAY_EXAMPLE_25: ScenarioDef = {
  id: 'jay-example-25',
  product: 'jay-examples',
  number: 'JAY25',
  title: 'Jay Example 25: Close Combat Example #1',
  designer: 'Jay Richardson',
  credit: 'Design: Jay Richardson, imported for Open ASL by Delta99',
  place: "Jay's Training Ground, Normandy",
  date: 'June 1944',
  history:
    'Close Combat Example #1 in section 5.5, beginning on pg 112 of the PDF. Set up a Russian T-34 M41 at tN4, BU and facing tN3-tO4, and a German 4-6-7 with an 8-1 leader at tO4. In the German APh, advance the leader into tN4; the squad must first pass a PAATC, with a -1 DRM for the leader. The example rolls an 8, modified to 7, so both German units advance and a CC counter is placed. In the CCPh, they combine for a CCV 6 attack with a -1 leadership DRM: a DR of 6 or less eliminates the T-34, a 7 immobilizes it, and the example’s 9 (modified to 8) has no effect. The T-34 then attacks with its 4 FP CMG; against the Germans’ CCV 6 this is 1:2 odds, for a Kill Number of 4, and the example’s DR of 7 has no effect. After both sides attack, replace the CC counter with Melee. The infantry are held in Melee by the stopped tank, but the AFV is not held by enemy infantry and can start up and drive away when eligible. The PDF can be downloaded from https://boardgamegeek.com/filepage/40482/jay-richardsons-asl-starter-kit-tutorials-properly.',
  aftermath: 'n/a',
  victoryText: 'Training scenario; there are no victory conditions.',
  notes: ['pg 112 of PDF'],
  boards: [{ board: 't', position: '0,0' }],
  turns: 5,
  halfFinalTurn: false,
  month: 6,
  firstSide: 'ge',
  sides: [
    { side: 'ge', name: 'German', nationality: 'ge', elr: 3, setupFirst: true },
    { side: 'ru', name: 'Russian', nationality: 'ru', elr: 3 },
  ],
  forces: [
    {
      side: 'ru',
      units: [{ def: 'ru.T34M41', count: 1 }],
      setup: { kind: 'hexes', hexes: ['tN4'], vca: 5 },
    },
    {
      side: 'ge',
      units: [{ def: 'ge.467', count: 1 }, { def: 'ge.L81', count: 1 }],
      setup: { kind: 'hexes', hexes: ['tO4', 'tO4'] },
    },
  ],
  victory: [],
  ssr: [],
};
