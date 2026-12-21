import { FixtureBuilder } from '@asl/content';
import type { Engine, GameState } from '@asl/engine';
import { defOf, hexOf, moveState } from '@asl/rules';
import type { Response, Route } from './exchange';

export type Choice = number | 'Pass' | 'Return' | 'Continue';
export type Version = 'v2' | 'v3';

export function groups(routes: Route[]) {
  return routes.flatMap((r) =>
    r.units.length === 1
      ? [r]
      : [
          r,
          ...r.units.map((unit, i) => ({
            ...r,
            name: r.name[0] + String(i + 1) + ' · ' + r.name.split(' · ')[1]!.split(' + ')[i],
            units: [unit],
          })),
        ],
  );
}

function attacks(f: FixtureBuilder) {
  const env = f.engine.env(f.state);
  return f.engine
    .legalActions(f.state, 'ge')
    .filter((a) => a.type === 'defFire')
    .map((action, index) => {
      const {
        units,
        sw = [],
        directors = [],
        target,
      } = action['decl'] as {
        units: string[];
        sw?: string[];
        directors?: string[];
        target: string;
      };
      const ids = [...units, ...sw, ...directors];
      const sources = [
        ...new Set(
          ids.map((id) => hexOf(f.state, f.state.pieces[id]!)).filter((h): h is string => !!h),
        ),
      ];
      const label = ids
        .map((id) => {
          const def = defOf(env, f.state.pieces[id]!);
          return def.kind === 'sw' ? def.type : id.split('.').at(-2);
        })
        .join(' + ');
      return { action, index, sources, ids, target, label };
    });
}
type Prompt = {
  label: string;
  hex: string;
  options: ReturnType<typeof attacks>;
  log: string[];
  handoff?: 'step' | 'nextGroup';
  canFinishAndContinue?: boolean;
  canReturn: boolean;
};

function report(f: FixtureBuilder, offset: number) {
  const lines: string[] = [];
  for (const event of f.events.slice(offset)) {
    const p = event.payload as {
      label: string;
      dice: number[];
      kind: string;
      outcome: string;
      target: number;
      final: number;
      key: string;
      value: number;
      hex: string;
      result: { kind: string };
    };
    if (event.type === 'dice.rolled')
      lines.push(p.label.replace(/ for am[.].*$/, '') + ' · ' + p.dice.join('+'));
    if (event.type === 'sk1.check')
      lines.push(p.kind + ' ' + p.final + ' vs ' + p.target + ' · ' + p.outcome);
    if (event.type === 'sk1.fire.result') lines.push(p.result.kind);
    if (event.type === 'hex.marker' && p.key === 'residualFp' && p.value)
      lines.push(p.hex.slice(1) + ' · ' + p.value + ' residual FP');
  }
  return lines;
}

// Replay only through the defender's current expenditure. A choice index is scoped
// to the legal declarations at that exact decision in this pinned demo.
export function reviewMovement(
  engine: Engine,
  base: GameState,
  routes: Route[],
  choices: Choice[],
  version: Version,
) {
  const f = new FixtureBuilder(engine, base);
  const responses: Response[] = [];
  let cursor = 0,
    fired = false;
  const result = (prompt?: Prompt, error?: string) => ({
    responses,
    prompt,
    error,
    state: f.state,
    actions: f.actions,
  });
  try {
    for (const [i, r] of routes.entries()) {
      if (!r.ongoing) f.act({ type: 'move.start', units: r.units, doubleTime: true });
      for (let j = 0; j <= r.path.length; j++) {
        const to = r.path[j],
          hex = to ?? r.path.at(-1) ?? r.from;
        if (
          to &&
          fired &&
          f.state.hexMarkers[to]?.['residualFp'] !== base.hexMarkers[to]?.['residualFp'] &&
          f.state.hexMarkers[to]?.['residualFp']
        ) {
          return result(
            undefined,
            'Paused before entering new residual fire. Review the remaining path.',
          );
        }
        const offset = f.events.length;
        if (to) f.act({ type: 'move.step', to });
        else if (moveState(engine.env(f.state))) f.act({ type: 'move.end' });
        else break;
        const mf = moveState(engine.env(f.state))?.mfHere;
        const label =
          r.name +
          ' · ' +
          hex.slice(1) +
          (to ? ' · Step ' + (j + 1) + (mf ? ' · ' + mf + ' MF' : '') : ' · Move over');
        const log = report(f, offset);
        let shots = 0;
        const affected = () =>
          r.units.some((id) => {
            const p = f.state.pieces[id];
            return !p || p.loc.kind !== 'hex' || p.tags['broken'] || p.tags['pinned'];
          });
        const opportunity = f.decision.kind === 'firstFire';
        while (f.decision.kind === 'firstFire') {
          const options = attacks(f);
          const choice = choices[cursor++];
          if (choice === undefined)
            return result({
              label,
              hex,
              options,
              log,
              canReturn: fired && version === 'v3' && !shots,
              canFinishAndContinue:
                version === 'v3' &&
                shots > 0 &&
                !affected() &&
                (i + 1 < routes.length || !!(to && moveState(engine.env(f.state)))),
            });
          if (choice === 'Return' && fired && !shots) {
            f.pass();
            break;
          }
          if (choice === 'Pass') {
            f.pass();
            break;
          }
          const shot = typeof choice === 'number' ? options[choice] : undefined;
          if (!shot) throw Error('Invalid firing choice');
          const start = f.events.length;
          f.act(shot.action);
          fired = true;
          log.push(
            'Attack ' +
              ++shots +
              ' · ' +
              shot.sources.map((h) => h.slice(1)).join('/') +
              ' · ' +
              shot.label,
            ...report(f, start),
          );
        }
        if (f.decision.kind !== 'phase' || f.decision.owner !== 'am')
          throw Error('Resolve ' + f.decision.kind + ' before continuing');
        if (!opportunity && !affected() && !log.length) {
          if (!to) continue;
          log.push('No First Fire opportunity');
        }
        const remaining = routes.slice(i + 1);
        if (to && !affected() && moveState(engine.env(f.state)))
          remaining.unshift({ ...r, ongoing: true, from: to, path: r.path.slice(j + 1) });
        // Only skip a whole group once the engine has closed its movement.
        const nextGroup =
          version === 'v3' &&
          remaining.length > 0 &&
          !moveState(engine.env(f.state)) &&
          r.units.every((id) => {
            const p = f.state.pieces[id];
            return p?.loc.kind === 'hex' && (p.tags['broken'] || p.tags['pinned']);
          });
        const stopped =
          (affected() && !nextGroup) ||
          choices[cursor - 1] === 'Return' ||
          (shots > 0 && version === 'v2');
        if (!shots && opportunity) log.push('Pass');
        if (affected())
          log.push(
            r.units.some((id) => f.state.pieces[id]?.tags['broken'])
              ? 'Broken'
              : r.units.some((id) => f.state.pieces[id]?.tags['pinned'])
                ? 'Pinned'
                : 'Stopped',
          );
        else if (shots) log.push('Mover unaffected');
        const response = {
          state: f.state,
          actions: f.actions.slice(),
          label: [label, ...log].join(' · '),
          remaining,
          stopped,
        };
        responses.push(response);
        if (stopped) return result();
        if (nextGroup || (shots && remaining.length)) {
          const choice = choices[cursor++];
          if (choice === undefined)
            return result({
              label: nextGroup ? response.label : label,
              hex,
              options: [],
              log: [],
              handoff: nextGroup ? 'nextGroup' : 'step',
              canReturn: true,
            });
          if (choice === 'Return') {
            response.stopped = true;
            return result();
          }
          if (choice !== 'Continue') throw Error('Expected a handoff choice');
          if (nextGroup) break;
        }
      }
    }
    return result();
  } catch (e) {
    return result(undefined, String(e));
  }
}
