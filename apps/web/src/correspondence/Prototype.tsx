import { pathLabel as summary, pathArrows } from './paths';
import { type Handoff, defaultHandoff, immediateHandoff, parseHandoff } from '@asl/content';
import { preferences, HandoffPanel } from './HandoffPanel';
import type { Action } from '@asl/engine';
import type { Statics } from '@asl/rules';
import { useExercise } from './useExercise';
import { useLayoutEffect, useMemo, useState } from 'react';
import { BoardView, type BoardOverlay } from '../board/BoardView';
import { crossroads, editing, play, retained, type Answer, type Route } from './exchange';
import { groups, reviewMovement, type Choice } from './movement';
import './prototype.css';

const fixture = new URLSearchParams(location.search).get('fixture');
const version =
  fixture === 'correspondence-v3' ? 'v3' : fixture === 'correspondence-v2' ? 'v2' : undefined;
type Decision = Answer | Choice;

const placements = [{ board: 'y', x: 0, y: 0 }];
const end = (r: Route) => r.path.at(-1) ?? r.from;
type Mode = 'Record movement' | 'Defensive First Fire' | 'Review responses' | 'Keep movements';

export default function Prototype() {
  const [demo] = useState(crossroads);
  const { engine } = demo;
  const roster = useMemo(() => (version ? groups(demo.routes) : demo.routes), [demo]);
  const [source, pick] = useState('');
  const [weapon, arm] = useState<number>();
  const [target, aim] = useState('');
  function clearSelection() {
    pick('');
    arm(undefined);
    aim('');
  }
  function resolve(
    state: typeof demo.state,
    paths: Route[],
    decisions: Decision[],
    policy?: Handoff,
  ) {
    return version
      ? reviewMovement(engine, state, paths, decisions as Choice[], version, policy)
      : play(engine, state, paths, decisions as Answer[]);
  }
  type Snapshot = {
    handoff?: Handoff;
    actions: Action[];
    history: string[];
    routes: Route[];
    mode: Mode;
    index: number;
    draft?: Route;
    answers: Decision[];
    cursor: number;
    keep: string[];
  };
  const exercise = useExercise(
    version ? 'movement-' + version : 'movement',
    engine.ruleset.versionHash,
    (raw) => {
      const x = raw as Snapshot;
      const base = x.actions.reduce((state, a) => engine.submit(state, a).state, demo.state);
      const validRoute = (r: Route) =>
        roster.some(
          (group) =>
            group.name === r.name && JSON.stringify(group.units) === JSON.stringify(r.units),
        ) &&
        typeof r.from === 'string' &&
        Array.isArray(r.path) &&
        r.path.every((h) => typeof h === 'string');
      if (
        !['Record movement', 'Defensive First Fire', 'Review responses', 'Keep movements'].includes(
          x.mode,
        ) ||
        !x.routes.every(validRoute) ||
        !x.history.every((h) => typeof h === 'string') ||
        !Array.isArray(x.keep) ||
        !x.answers.every(
          (a) =>
            a === 'Pass' ||
            (version ? Number.isInteger(a) || a === 'Continue' || a === 'Return' : a === 'Fire'),
        ) ||
        !Number.isInteger(x.index) ||
        x.index < -1 ||
        (!x.draft && x.index >= x.routes.length) ||
        (x.draft && (x.index < 0 || x.index > x.routes.length || !validRoute(x.draft)))
      )
        throw Error('Invalid movement draft');
      const replay = resolve(
        base,
        x.routes,
        x.answers,
        x.handoff
          ? parseHandoff(x.handoff)
          : version === 'v3'
            ? { ...defaultHandoff, break: false }
            : undefined,
      );
      if (
        (x.mode === 'Review responses' && !replay.responses[x.cursor]) ||
        (x.mode === 'Defensive First Fire' && !replay.prompt)
      )
        throw Error('Invalid cursor');
      return x;
    },
  );
  const saved = exercise.saved;
  const owner = 'local-' + version;
  const [handoff, setHandoff] = useState(
    () =>
      saved?.handoff ??
      (saved && version === 'v3'
        ? { ...defaultHandoff, break: false }
        : preferences(owner, version === 'v2' ? immediateHandoff : defaultHandoff)),
  );

  const [confirmed, confirm] = useState(() => ({
    state:
      saved?.actions.reduce((state, a) => engine.submit(state, a).state, demo.state) ?? demo.state,
    actions: saved?.actions ?? ([] as Action[]),
  }));
  const base = confirmed.state;
  const [history, setHistory] = useState<string[]>(saved?.history ?? []);
  const [routes, setRoutes] = useState(saved?.routes ?? (version ? [] : demo.routes));
  const [mode, setMode] = useState<Mode>(saved?.mode ?? 'Record movement');
  const [index, select] = useState(saved?.index ?? -1);
  const [draft, setDraft] = useState<Route | undefined>(saved?.draft);
  const [answers, setAnswers] = useState<Decision[]>(saved?.answers ?? []);
  const [cursor, seek] = useState(saved?.cursor ?? 0);
  const [keep, setKeep] = useState<string[]>(saved?.keep ?? []);
  useLayoutEffect(
    () =>
      exercise.save({
        handoff,
        actions: confirmed.actions,
        history,
        routes,
        mode,
        index,
        ...(draft ? { draft } : {}),
        answers,
        cursor,
        keep,
      }),
    [handoff, confirmed, history, routes, mode, index, draft, answers, cursor, keep],
  );
  const recording = mode === 'Record movement',
    defending = mode === 'Defensive First Fire',
    review = mode === 'Review responses';
  const plan = useMemo(() => play(engine, base, routes), [engine, base, routes]);
  const pendingPaths = routes.filter((r) => r.path.length);
  const ending = routes.find((r) => r.ongoing && !r.path.length);
  const exchange = useMemo(
    () => (defending || review ? resolve(base, routes, answers, handoff) : undefined),
    [engine, base, routes, answers, handoff, defending, review],
  );
  const current = exchange?.responses[cursor];
  const prompt = exchange?.prompt;
  const windowDff = prompt && 'options' in prompt ? prompt : undefined;
  const shot = windowDff?.options.find((o) => o.index === weapon);
  const entry = recording ? (draft ?? routes[index]) : undefined;
  const row = plan.rows[index];
  const before = row?.before ?? plan.state;
  const preview = draft ? play(engine, before, [draft]) : undefined;
  const costs = (preview?.rows[0] ?? row)?.costs;
  let legal: string[] = [];
  if (draft && !preview?.error) legal = editing(engine, before, draft);
  let shown = defending
    ? exchange!.state
    : review
      ? current!.state
      : entry
        ? before
        : recording
          ? plan.state
          : base;
  const available = useMemo(() => {
    if (!version)
      return roster.filter(
        (r) => !routes.some((q) => q.name === r.name) && !history.some((h) => h.startsWith(r.name)),
      );
    if (!recording || plan.error) return [];
    const starts = engine.legalActions(plan.state, 'am').filter((a) => a.type === 'move.start');
    return roster.filter((r) =>
      starts.some((a) => JSON.stringify(a['units']) === JSON.stringify(r.units)),
    );
  }, [plan, recording, engine, roster, routes, history]);
  const overlay: BoardOverlay = {};
  if (recording) overlay.arrows = pathArrows(routes);
  if (review) overlay.arrows = pathArrows(current?.remaining ?? []);
  if (mode === 'Keep movements')
    overlay.arrows = pathArrows(routes.filter((r) => keep.includes(r.name)));
  if (entry) {
    overlay.selectedHex = entry.from;
    overlay.selectedPieces = new Set(entry.units);
    overlay.highlights = new Map(legal.map((h) => [h, 0x9cbb4e]));
    overlay.arrows = pathArrows([entry]);
    overlay.badges = entry.path.map((hex, i) => ({
      hex,
      text: costs?.[i] != null ? costs[i] + ' MF' : '!',
    }));
    // Only the view gets a duplicate counter. Never feed ghosts to the engine.
    if (entry.path.length) {
      const p = shown.pieces[entry.units[0]!]!;
      const id = p.id + '.preview';
      shown = {
        ...shown,
        pieces: { ...shown.pieces, [id]: { ...p, id, loc: { kind: 'hex', hex: end(entry) } } },
      };
      overlay.ghost = new Set([id]);
    }
  }
  if (windowDff) {
    overlay.selectedHex = target || source || windowDff.hex;
    overlay.selectedPieces = new Set(shot?.ids ?? []);
    if (shot && target) overlay.arrows = shot.sources.map((from) => ({ from, to: target }));
  }
  function boardClick(hex: string) {
    if (draft) return append(hex);
    if (!version) return;
    if (recording && !entry && !plan.error) {
      const choices = available.filter((r) => r.from === hex);
      if (choices.length === 1) edit(routes.length, choices[0]!);
      else pick(choices.length ? hex : '');
    }
    if (windowDff) {
      if (shot?.target === hex) aim(hex);
      else {
        clearSelection();
        pick(hex);
      }
    }
  }
  if (version && recording && !entry) {
    overlay.highlights = new Map(available.map((r) => [r.from, 0x9cbb4e]));
    if (source) overlay.selectedHex = source;
  }

  function close() {
    clearSelection();
    select(-1);
    setDraft(undefined);
  }
  function edit(i: number, r: Route) {
    clearSelection();
    select(i);
    setDraft({ ...r, path: [] });
  }
  function append(hex: string) {
    if (draft && legal.includes(hex)) setDraft({ ...draft, path: [...draft.path, hex] });
  }
  function swap(i: number, j: number) {
    const next = routes.slice();
    next[i] = routes[j]!;
    next[j] = routes[i]!;
    setRoutes(next);
    close();
  }
  function send() {
    close();
    setAnswers([]);
    seek(0);
    if (!plan.responses.length) {
      // Ending an exhausted move may create no further interrupt.
      confirm({ state: plan.state, actions: [...confirmed.actions, ...plan.actions] });
      setHistory([...history, ...routes.map((r) => r.name + ' · ' + summary(r))]);
      setRoutes([]);
    } else setMode('Defensive First Fire');
  }
  function answer(...decisions: Decision[]) {
    clearSelection();
    const next = [...answers, ...decisions];
    setAnswers(next);
    const result = resolve(base, routes, next, handoff);
    if (!result.prompt && result.responses.length) setMode('Review responses');
  }
  function accept(resume: boolean) {
    const responses = exchange!.responses;
    const last = resume ? current! : responses.at(-1)!;
    setHistory([
      ...history,
      ...responses.slice(0, resume ? cursor + 1 : responses.length).map((r) => r.label),
    ]);
    const accepted = resume || exchange!.error ? last : exchange!;
    confirm({ state: accepted.state, actions: [...confirmed.actions, ...accepted.actions] });
    const rest = resume || exchange!.error || last.stopped ? last.remaining : [];
    if (!rest.length)
      setHandoff(preferences(owner, version === 'v2' ? immediateHandoff : defaultHandoff));
    setRoutes(rest);
    setKeep(rest.map((r) => r.name));
    setAnswers([]);
    seek(0);
    setMode(rest.some((r) => r.path.length) ? 'Keep movements' : 'Record movement');
  }
  const sample = !history.length && JSON.stringify(routes[0]) === JSON.stringify(demo.routes[0]);
  const next = review ? current?.remaining.find((r) => !r.ongoing) : undefined;
  const visible = exchange?.responses.slice(0, review ? cursor : undefined) ?? [];
  return (
    <main className="correspondence">
      <section style={{ position: 'relative' }}>
        <BoardView
          state={shown}
          statics={engine.statics as Statics}
          placements={placements}
          overlay={overlay}
          animate={false}
          onHexClick={boardClick}
        />
      </section>
      <aside>
        <small>DEMO CROSSROADS · LOCAL PROTOTYPE {version}</small>
        <h2>{mode}</h2>
        <small role="status">{exercise.notice}</small>
        <p>{defending ? 'German defender' : 'American mover'} · Turn 1 · Movement</p>
        {version && (
          <details className="movement-guide" open>
            <summary>Exercise guide · {version}</summary>
            <div>
              {recording
                ? history.length
                  ? 'Inspect the remaining routes, edit a path or send them unchanged. Check residual FP before entering a marked hex.'
                  : 'Select K8, L9 or J8 on the board, then choose highlighted hexes. For the guided exercise, load the sample and send it.'
                : defending
                  ? windowDff?.handoff
                    ? windowDff.handoff === 'nextGroup'
                      ? 'This group cannot move further. Skip its remaining steps or hand back to the mover.'
                      : 'Return now or reveal one more safe step. The mover’s return conditions apply before the next step.'
                    : windowDff?.canFinishAndContinue
                      ? 'Fire again, or finish fire here and choose whether to continue movement or hand back.'
                      : windowDff?.log.length
                        ? 'Check the attack below. Select another firer or pass to end fire here.'
                        : sample && windowDff?.hex === 'yO7' && windowDff.label.startsWith('A')
                          ? 'Try P5 → 467 + LMG → O7. Expect a passed MC and 2 residual FP.'
                          : windowDff?.hex === 'yO8' && windowDff.label.startsWith('B')
                            ? 'Try P1 → 447 + MMG → O8. Expect a pin.'
                            : 'Pass to advance, or select a firing hex, a weapon group and the moving target.'
                  : review
                    ? 'Review each step in order. You can revise the remaining queue at a defensive action.'
                    : routes[0]?.from === 'yO7'
                      ? 'Keep A and C, clear B and try changing A’s next step to O6.'
                      : 'Keep the paths you want to reuse. Review them before sending again.'}
            </div>
          </details>
        )}
        {recording && version && <HandoffPanel owner={owner} value={handoff} change={setHandoff} />}
        {recording && (
          <>
            <p>
              {draft
                ? 'Choose highlighted hexes in order. All groups use Double Time.'
                : entry
                  ? 'Position before this move · dashed path to destination'
                  : 'Projected position · assuming passes'}
            </p>
            {!draft && ending && (
              <article>
                <strong>
                  {ending.name} · End movement at {ending.from.slice(1)}
                </strong>
                <p>No further steps. The defender may still fire here when the move ends.</p>
                <button className="mini" onClick={() => edit(routes.indexOf(ending), ending)}>
                  Plot a new path
                </button>
              </article>
            )}
            {!draft &&
              routes.map((r, i) =>
                r === ending ? null : (
                  <article key={r.name}>
                    <button
                      disabled={!plan.rows[i]}
                      className={index === i ? 'active' : ''}
                      onClick={() => select(i)}
                    >
                      {version && (ending ? i : i + 1) + '. '}
                      {r.name} · {summary(r)} ·{' '}
                      {plan.rows[i]?.costs.reduce((a, b) => a + b, 0) ?? '–'} MF
                    </button>
                    <div>
                      <button className="mini" disabled={!plan.rows[i]} onClick={() => edit(i, r)}>
                        Edit
                      </button>
                      <button
                        className="mini"
                        disabled={i === 0 || routes[i - 1]?.ongoing}
                        onClick={() => swap(i, i - 1)}
                      >
                        Earlier
                      </button>
                      <button
                        className="mini"
                        disabled={!!r.ongoing || i === routes.length - 1}
                        onClick={() => swap(i, i + 1)}
                      >
                        Later
                      </button>
                      <button
                        className="mini"
                        onClick={() => {
                          setRoutes(
                            r.ongoing
                              ? [{ ...r, path: [] }, ...routes.slice(1)]
                              : routes.filter((q) => q !== r),
                          );
                          close();
                        }}
                      >
                        {r.ongoing ? 'End here' : 'Remove'}
                      </button>
                    </div>
                    {version && !plan.rows[i] && (
                      <p role="alert">Blocked by an earlier invalid path</p>
                    )}
                    {plan.error && i === plan.rows.length - 1 && <p role="alert">{plan.error}</p>}
                  </article>
                ),
              )}
            {draft && (
              <article>
                <strong>
                  {draft.name} · {costs?.reduce((a, b) => a + b, 0) ?? 0} MF
                </strong>
                <p>{[draft.from, ...draft.path].map((h) => h.slice(1)).join(' → ')}</p>
                <div>
                  {legal.map((h) => (
                    <button className="mini" key={h} onClick={() => append(h)}>
                      {h.slice(1)}
                    </button>
                  ))}
                </div>
                <button
                  disabled={!draft.path.length}
                  onClick={() => setDraft({ ...draft, path: draft.path.slice(0, -1) })}
                >
                  Back one hex
                </button>
                <button
                  className="primary"
                  disabled={!draft.path.length || !!preview?.error}
                  onClick={() => {
                    const next = routes.slice();
                    next[index] = draft;
                    setRoutes(next);
                    close();
                  }}
                >
                  Save path
                </button>
                {preview?.error && <p role="alert">{preview.error}</p>}
              </article>
            )}
            {entry && <button onClick={close}>Return to plan</button>}
            {!draft && (
              <>
                {version && !history.length && !routes.length && (
                  <button
                    className="primary"
                    onClick={() => {
                      close();
                      setRoutes(demo.routes);
                    }}
                  >
                    Load sample A → B → C
                  </button>
                )}
                {version && !history.length && !routes.length && (
                  <button
                    onClick={() => {
                      close();
                      setRoutes(
                        demo.routes.map((r, i) =>
                          i === 1 ? { ...r, path: ['yL8', 'yM8', 'yN7', 'yO7'] } : r,
                        ),
                      );
                    }}
                  >
                    Load residual test · B follows A
                  </button>
                )}
                {version && source && <button onClick={clearSelection}>Show all groups</button>}
                {available
                  .filter((r) => !source || r.from === source)
                  .map((r) => (
                    <button
                      key={r.name}
                      disabled={!!plan.error}
                      onClick={() => edit(routes.length, r)}
                    >
                      {version ? r.from.slice(1) : 'Record movement'} · {r.name}
                    </button>
                  ))}
                {routes.length > 0 ? (
                  <button className="primary" disabled={!!plan.error} onClick={send}>
                    {ending && !pendingPaths.length
                      ? 'End movement at ' +
                        ending.from.slice(1) +
                        (plan.responses.length ? ' and send for review' : '')
                      : 'Send for review'}
                  </button>
                ) : (
                  <p>{available.length ? 'Choose a group to record.' : 'Exchange complete'}</p>
                )}
              </>
            )}
          </>
        )}
        {windowDff && (
          <article>
            <strong className="movement-step">{windowDff.label}</strong>
            <div>
              {windowDff.canFinishAndContinue ? (
                <>
                  <button className="primary" onClick={() => answer('Pass', 'Continue')}>
                    Finish fire and continue one step
                  </button>
                  <button onClick={() => answer('Pass', 'Return')}>
                    Finish fire and hand back
                  </button>
                </>
              ) : windowDff.handoff ? (
                <button className="primary" onClick={() => answer('Continue')}>
                  {windowDff.handoff === 'nextGroup'
                    ? 'Continue with next group'
                    : 'Continue one step'}
                </button>
              ) : (
                <button className="primary" onClick={() => answer('Pass')}>
                  {windowDff.log.length ? 'Finish fire here' : 'Pass'}
                </button>
              )}
              {windowDff.canReturn && <button onClick={() => answer('Return')}>Hand back</button>}
            </div>
            {!windowDff.handoff && (
              <>
                <small>1 · Select firing hex on board</small>
                <div>
                  {[...new Set(windowDff.options.flatMap((o) => o.sources))].map((h) => (
                    <button
                      key={h}
                      className={source === h ? 'active mini' : 'mini'}
                      onClick={() => {
                        clearSelection();
                        pick(h);
                      }}
                    >
                      {h.slice(1)}
                    </button>
                  ))}
                </div>
                {!windowDff.options.length && <p>No legal attacks.</p>}
                {source && (
                  <>
                    <small>2 · Choose firers and weapons</small>
                    <div>
                      {windowDff.options
                        .filter((o) => o.sources.includes(source))
                        .map((o) => (
                          <button
                            key={o.index}
                            className={weapon === o.index ? 'active mini' : 'mini'}
                            onClick={() => {
                              arm(o.index);
                              aim('');
                            }}
                          >
                            {o.label}
                          </button>
                        ))}
                    </div>
                    {!windowDff.options.some((o) => o.sources.includes(source)) && (
                      <p>No legal declaration from this hex.</p>
                    )}
                  </>
                )}
                {shot && (
                  <>
                    <small>3 · Select moving target</small>
                    <div>
                      <button className={target ? 'active' : ''} onClick={() => aim(shot.target)}>
                        {shot.target.slice(1)}
                      </button>
                      <button
                        disabled={target !== shot.target}
                        className="primary"
                        onClick={() => answer(shot.index)}
                      >
                        Fire
                      </button>
                    </div>
                  </>
                )}
              </>
            )}
          </article>
        )}
        {defending && prompt && 'scripted' in prompt && (
          <article>
            <strong>{prompt.label}</strong>
            <p>Suggested response · {prompt.scripted && prompt.fire ? 'Fire' : 'Pass'}</p>
            <button onClick={() => answer('Pass')}>Pass</button>
            <button disabled={!prompt.fire} onClick={() => answer('Fire')}>
              {prompt.fire ? 'Fire from ' + prompt.fire : 'No eligible firer'}
            </button>
          </article>
        )}
        {review && current && (
          <article>
            <strong>
              Response {cursor + 1} · {current.label.split(' · ').slice(0, 3).join(' · ')}
            </strong>
            <button
              className="primary"
              onClick={() =>
                cursor + 1 === exchange!.responses.length ? accept(false) : seek(cursor + 1)
              }
            >
              {cursor + 1 === exchange!.responses.length ? 'Accept exchange' : 'Continue review'}
            </button>
            {current.canResume && current.remaining.length > 0 && (
              <button onClick={() => accept(true)}>Resume here</button>
            )}
          </article>
        )}
        {mode === 'Keep movements' && (
          <>
            <p>Choose paths to keep in the planner. Nothing is sent yet.</p>
            {pendingPaths.map((r) => (
              <article key={r.name}>
                <label>
                  <input
                    type="checkbox"
                    checked={keep.includes(r.name)}
                    onChange={(e) =>
                      setKeep(
                        e.target.checked ? [...keep, r.name] : keep.filter((n) => n !== r.name),
                      )
                    }
                  />{' '}
                  Keep {r.name} · {summary(r)}
                </label>
                {!keep.includes(r.name) && (
                  <p>{r.ongoing ? 'End movement at ' + r.from.slice(1) : 'Remove from queue'}</p>
                )}
              </article>
            ))}
            <button onClick={() => setKeep(pendingPaths.map((r) => r.name))}>Select all</button>
            <button onClick={() => setKeep([])}>Clear all</button>
            <button
              className="primary"
              onClick={() => {
                setRoutes(retained(routes, keep));
                setMode('Record movement');
              }}
            >
              Apply selection and return to planner
            </button>
          </>
        )}
        {review && current && (
          <article aria-live="polite">
            {current.label}
            {next && <p>Next group · {next.name}</p>}
          </article>
        )}
        {!!windowDff?.log.length && (
          <article aria-live="polite">
            {windowDff.log.map((line, i) => (
              <p key={i}>{line}</p>
            ))}
          </article>
        )}
        {exchange?.error && (!review || cursor === exchange.responses.length - 1) && (
          <p role="alert">{exchange.error}</p>
        )}
        {visible.length > 0 && (
          <details open>
            <summary>
              {defending ? 'Defensive responses' : 'Accepted responses'} ({visible.length})
            </summary>
            {visible
              .slice()
              .reverse()
              .map((r, i) => (
                <p key={i}>{r.label}</p>
              ))}
          </details>
        )}

        {history.length > 0 && (
          <details>
            <summary>Confirmed actions ({history.length})</summary>
            {history.map((h, i) => (
              <p key={i}>{h}</p>
            ))}
          </details>
        )}
        <hr />
        <nav>
          <a href="/?fixture=correspondence-v2">V2 · Immediate</a> ·{' '}
          <a href="/?fixture=correspondence-v3">V3 · Return conditions</a>
        </nav>
        <button className="ghost mini" onClick={exercise.reset}>
          Reset demonstration
        </button>
      </aside>
    </main>
  );
}
