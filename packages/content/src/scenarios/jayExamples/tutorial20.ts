import type { ScenarioDef } from '@asl/rules';

export const JAY_EXAMPLE_20: ScenarioDef = {
  id: 'jay-example-20',
  product: 'jay-examples',
  number: 'JAY20',
  title: 'Jay Example 20: The Art of Tank Hunting',
  designer: 'Jay Richardson',
  credit: 'Design: Jay Richardson, imported for Open ASL by Delta99',
  place: "Jay's Training Ground, Normandy",
  date: 'June 1944',
  history:
    'Combat Example #2, “The Art of Tank Hunting,” in section 5.4.2, beginning on pg 93 of the PDF. Set up a broken American 6-6-6 without DM at vP7 and a German Pz VG (Panther) at vY3, facing vX2-vX3, BU. The Panther starts its MPh by spending a Start MP and rolling for Mechanical Reliability; the example has it stall, stop, spend Delay points, and successfully restart before moving down the road. An American crew with a HIP 57L AT Gun is hidden at vT7, facing vT6-vU7, and reveals itself to fire when the Panther reaches vT5. The shot demonstrates a close side hit against the Panther, the Moving Target DRM, and how a hidden AT Gun can threaten a much stronger tank. The example explains why armored players must scout for HIP Guns and why facing and route choice matter. The PDF can be downloaded from https://boardgamegeek.com/filepage/40482/jay-richardsons-asl-starter-kit-tutorials-properly.',
  aftermath: 'n/a',
  victoryText: 'Training scenario; there are no victory conditions.',
  notes: ['pg 93 of PDF'],
  boards: [{ board: 'v', position: '0,0' }],
  turns: 2,
  halfFinalTurn: false,
  month: 6,
  firstSide: 'ge',
  sides: [
    { side: 'am', name: 'American', nationality: 'am', elr: 3, setupFirst: true },
    { side: 'ge', name: 'German', nationality: 'ge', elr: 3 },
  ],
  forces: [
    {
      side: 'ge',
      units: [{ def: 'ge.pzvg', count: 1 }],
      setup: { kind: 'hexes', hexes: ['vY3'], vca: 4 },
    },
    {
      side: 'am',
      units: [{ def: 'am.666', count: 1 }],
      setup: { kind: 'hexes', hexes: ['vP7'] },
    },
    {
      side: 'am',
      id: 'am-hip-gun',
      units: [{ def: 'am.228c', count: 1, withSw: ['am.AT57L'] }],
      setup: { kind: 'hexes', hexes: ['vT7'] },
    },
  ],
  victory: [],
  ssr: [
    {
      module: 'hidden-units',
      params: { side: 'am', forces: ['am-hip-gun'], notOpenGround: true, rule: 'HIP ambush example' },
      text: 'The American 2-2-8 crew and 57L AT Gun at vT7 begin hidden, with the Gun facing vT6-vU7.',
    },
    {
      module: 'set-up-broken',
      params: { side: 'am', hexes: ['vP7'], noDm: true },
      text: 'The American 6-6-6 at vP7 begins broken without DM.',
    },
  ],
};
