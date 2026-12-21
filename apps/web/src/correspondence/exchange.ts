import { DEMO_SCENARIO, FixtureBuilder, newGame } from '@asl/content';
import type { Action, Engine, GameState } from '@asl/engine';
import { moveState } from '@asl/rules';

export interface Route {
  name: string;
  units: string[];
  from: string;
  path: string[];
  ongoing?: boolean;
}

export function crossroads(seed = 'pbem10') {
  const { engine, state } = newGame(DEMO_SCENARIO, seed);
  const f = new FixtureBuilder(engine, state);
  f.until('MPh');
  const group = (name: string, from: string, path: string): Route => ({
    name,
    from,
    units: Object.values(f.state.pieces)
      .filter((p) => p.loc.kind === 'hex' && p.loc.hex === from)
      .map((p) => p.id),
    path: path.split(' ').map((h) => 'y' + h),
  });
  return {
    engine,
    state: f.state,
    routes: [
      group('A · 6-6-6', 'yK8', 'L8 M8 N7 O7 N6'),
      group('B · 6-6-6', 'yL9', 'L8 M8 N7 N8 O8'),
      group('C · 7-4-7 + 9-1', 'yJ8', 'K8 L7 M7 N6 N7'),
    ],
  };
}

// An active stack must still finish its move when its unused path is discarded.
export function retained(routes: Route[], keep: string[]): Route[] {
  return routes.flatMap((r) =>
    keep.includes(r.name) ? [r] : r.ongoing ? [{ ...r, path: [] }] : [],
  );
}

export type Answer = 'Pass' | 'Fire';
export interface Response {
  state: GameState;
  actions: Action[];
  label: string;
  remaining: Route[];
  canResume: boolean;
  stopped: boolean;
}

function start(f: FixtureBuilder, r: Route) {
  if (!r.ongoing) f.act({ type: 'move.start', units: r.units, doubleTime: true });
}

export function editing(engine: Engine, state: GameState, r: Route) {
  const f = new FixtureBuilder(engine, state);
  start(f, r);
  for (const to of r.path) {
    f.act({ type: 'move.step', to });
    f.settle('am');
  }
  return f.engine
    .legalActions(f.state, 'am')
    .filter((a) => a.type === 'move.step')
    .map((a) => String(a['to']));
}

// Replay intentions with fresh decision IDs. Only the planning preview assumes passes.
export function play(engine: Engine, base: GameState, routes: Route[], answers?: Answer[]) {
  const f = new FixtureBuilder(engine, base);
  const responses: Response[] = [];
  const rows: { before: GameState; costs: number[] }[] = [];
  let prompt: { label: string; fire?: string; scripted: boolean } | undefined;
  let error: string | undefined;
  const result = () => ({ state: f.state, actions: f.actions, rows, responses, prompt, error });
  try {
    for (const [i, r] of routes.entries()) {
      const costs: number[] = [];
      rows.push({ before: f.state, costs });
      start(f, r);
      for (let j = 0; j <= r.path.length; j++) {
        const to = r.path[j];
        const hex = to ?? r.path.at(-1) ?? r.from;
        if (to) {
          // Residual fire can end movement and clear the spent MF during the step.
          const env = engine.env(f.state);
          const ms = moveState(env);
          const cost = ms && env.query('move.stepCost', { ms, to }, 1);
          f.act({ type: 'move.step', to });
          if (cost != null) costs.push(cost);
        } else if (moveState(engine.env(f.state))) f.act({ type: 'move.end' });
        else break;
        const label = r.name + ' · ' + hex.slice(1) + (to ? '' : ' · Move over');
        if (f.decision.kind === 'firstFire') {
          const answer = answers ? answers[responses.length] : 'Pass';
          // Prefer the P5 squad for the scripted O7 attack. The engine also offers SW-only shots.
          const attack =
            answer === 'Pass'
              ? undefined
              : engine.legalActions(f.state, 'ge').find((a) => {
                  if (a.type !== 'defFire') return false;
                  const { units } = a['decl'] as { units: string[] };
                  if (!units.length) return false;
                  const loc = f.state.pieces[units[0]!]!.loc;
                  return hex !== 'yO7' || (loc.kind === 'hex' && loc.hex === 'yP5');
                });
          if (!answer) {
            const id = (attack?.['decl'] as { units: string[] } | undefined)?.units[0];
            const loc = id && f.state.pieces[id]?.loc;
            prompt = {
              label,
              fire: loc && loc.kind === 'hex' ? loc.hex.slice(1) : undefined,
              scripted:
                !!to &&
                ((r.name.startsWith('A') && to === 'yO7') ||
                  (r.name.startsWith('B') && to === 'yO8')),
            };
            return result();
          }
          const offset = f.events.length;
          if (answer === 'Fire') {
            if (!attack) throw Error('No legal attack');
            f.act(attack);
          } else f.pass();
          // One attack per opportunity in this experiment. Decline further fire at this expenditure.
          f.settle('am');
          const dice = f.events
            .slice(offset)
            .filter((e) => e.type === 'dice.rolled')
            .map((e) => (e.payload as { dice: number[] }).dice.join('+'));
          const movers = r.units.map((id) => f.state.pieces[id]!);
          const reason = movers.some((p) => p.tags['broken'] || p.loc.kind !== 'hex')
            ? 'Stopped'
            : movers.some((p) => p.tags['pinned'])
              ? 'Pinned'
              : '';
          const remaining = routes.slice(i + 1);
          if (to && !reason && moveState(engine.env(f.state)))
            remaining.unshift({ ...r, ongoing: true, from: to, path: r.path.slice(j + 1) });
          responses.push({
            canResume: answer === 'Fire',
            state: f.state,
            actions: f.actions.slice(),
            label: [label, answer, ...dice, reason || (attack ? 'Continues' : '')]
              .filter(Boolean)
              .join(' · '),
            remaining,
            stopped: !!reason,
          });
          if (reason) return result();
        }
        if (f.decision.owner !== 'am' || f.decision.kind !== 'phase')
          throw Error('Resolve ' + f.decision.kind + ' before continuing');
      }
    }
  } catch (e) {
    error = String(e).replace('Error: Fixture: ', '');
  }
  return result();
}
