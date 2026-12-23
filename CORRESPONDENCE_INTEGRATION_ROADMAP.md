# Correspondence integration roadmap

**Current milestone** — Verify defensive review and result playback across SK1–SK4 in friendly daily matches.

The pilot covers opt-in, unranked **SK1 through SK4**. Crossroads is the first test case.
Keep Live play unchanged and preserve individual play for decisions the queue cannot handle.

## Where the draft stands

Friendly invitations, separate Live seats, defender Rally orders and a server-managed
movement exchange already exist. [MatchRoute](apps/web/src/match/MatchRoute.tsx) opens
[MovementQueue](apps/web/src/correspondence/MovementQueue.tsx) with a private
[planning session](apps/web/src/correspondence/planningSession.ts) for GameScreen.
The mover can plot ordinary infantry movement, Assault Movement and whole-group
Double Time. The server validates the submitted orders. The separate queue screen
still handles uncertain infantry projections. Defense and result review use
the normal board and each seat's own history.
The mover sees the active path during review. Mid-move splits, Smoke, weapon
recovery and vehicle orders keep separate sequences for each moving group. Declare Double Time
only at the start. Smoke, recovery and Bounding First Fire end the sequence for
result review. See the [movement controls](docs/correspondence-phase-2.md#normal-match-interface).

Defenders can submit **End Rally** with zero actions or withdraw it before
their Rally begins. A submitted finish still requires the engine to allow Done.

Keep the [prototype walkthroughs](CORRESPONDENCE_ROADMAP.md#compare-the-movement-prototypes)
and [two-player exercise](docs/correspondence-phase-2.md#two-player-browser-exercise)
as repeatable checks. The [Phase 2 investigation](docs/correspondence-phase-2.md)
covers the server protocol, private drafts and recovery.

On the normal board, record passes as the defender advances. Record the movement
and first shot immediately, then each follow-up shot as it is made. Later orders
stay private until the mover confirms each step, regardless of handoff settings.
Review starts at submission and replays recorded steps without changing the live
position. Each resubmission starts a new review.

At an eligible handoff, close the submission and return only the unplayed
orders at the mover’s current review step as a private draft. Discard subsequent
defensive answers. Require explicit resubmission and recheck the active stack
and starting hex before applying a resumed infantry step. Revisit clearing the
draft if preserving it proves unreliable.

Starting movement from the confirmed match board reopens the private draft
and replaces that unit’s unexecuted route in place. A new unit joins the end.
An active stack resumes from its recorded position. Only **Send queue** submits
these orders for review.

Infantry and vehicle panels show the full route with boxed actions. Selecting
a panel isolates its path and numbered start without opening the editor. Split
groups are indented and identify the parent group and hex. The first special
action still converts paths to commands internally. Check MF and MP totals
for mixed queues and verify the badges on narrow screens in the browser.

## What the prototypes taught us

| Observation | Integration decision |
| --- | --- |
| The local sample made it easy to mistake a new squad for a rerouted one. Its fixed roster omitted both M9 squads. | Identify the moving group and current step. Use the engine's available units and stack choices. Keep sample routes and suggested shots in the exercises. |
| Showing every final position while editing the first path made later groups appear to have moved. | Show earlier destinations, the selected group's plotted endpoint and later groups at their starts. Restore the whole projection on finishing the edit. |
| Repeating MF at every hex crowded the queue. Clearing an active route looked like keeping it. | List each route in board notation with one MF summary. Show when CX starts. Allow trimming, replacing and cancelling edits. Distinguish removing a group from ending a move in its current hex. |
| After P6 fired, the 9-1 stack appeared to skip M7. A residual attack could also clear the movement counter and produce a negative final cost. | Show every entered hex, including steps with no fire decision. Read step cost before resolving effects. Never manufacture a Pass click to explain movement. |
| V2 protected future paths but interrupted play after ineffective fire. V3 let the defender continue, sometimes learning a route the mover later changed. | Let friendly players set return conditions. Preserve the unused queue privately. Keep ranked play out of the pilot while the information gained from discarded play remains unresolved. |
| A plain pass could send an unchanged plan back. The mover could also resume before the defender did anything. | Pass advances the queue. Allow voluntary handback only after a defensive action. Once replay catches up to the recording, keep **Edit remaining moves** available after each confirmation while orders remain. |
| A submitted path into known residual fire stopped again on the last step. | Submission accepts existing residual FP. Pause privately before new or increased FP meeting the selected threshold. Resolve the actual attack on entry. |
| The same Crossroads rolls repeated. Adding the 8-1 at P5 changed a passed MC into a pin at O7. | Keep the fixed seed for reproduction. Record firers, weapons, leadership, dice, checks and outcomes. Never reroll accepted results on reconnect. |

The [VASL PBEM guide, section 3](https://vasl.info/intro.htm) provides the model for
stepping through movement and returning play when circumstances change. Enforce the
reveal boundary on the server. Hiding future steps in the interface alone is insufficient.

## Integration sequence

### 1. Checkpoint the working prototypes

- Review the diff against upstream main. Separate unrelated work and note the exact
  revision, runtime and seed used for comparison. Run the default repository suite and
  workspace type checks, then repeat the two-seat emulator checks.
- Capture both seats before changing the interface. Record any failures or untested
  cases. Sign off the reviewed commits and push the draft checkpoint.

**Exit check** — A clean checkout can repeat an all-pass exchange, a defensive shot,
a residual stop and a reconnect. Keep focused results distinct from the full suite.

#### Evidence to carry into the checkpoint

During prototyping, focused movement and queue tests, workspace type checks and both
Firestore emulator checks passed. The reset exercise also passed a two-seat check
through the local server, including rejection of a stale submission. Those runs covered
successive draft revisions. Repeat the checks below on the same checkpoint revision.

- [x] Draft checkpoint `ccc708d`, Crossroads seed `pbem10`, archived runtime
  `8c38f341df8e4bcea0f1f2aac11ec1e65e6123c475110d04fb7838e073b32eba`.
  The branch also contains setup recovery work to separate during PR preparation.
- [ ] Run `.firebase/local/run typecheck` and `.firebase/local/run test` from the
  repository root in WSL. Record failures and skipped tests separately.
- [ ] Repeat the [emulator checks](docs/correspondence-phase-2.md#focused-checks)
  for access control, withdrawal, progressive review, commit and queue reuse.
- [ ] Capture the mover and defender views in the
  [normal match interface](docs/correspondence-phase-2.md#normal-match-interface).
  Wait for the phase splash to clear before acting. Repeat the same sequence after
  integration for before-and-after screenshots.
- [ ] Compare handoffs, steps requiring a click and paths that had to be replotted.
  The original 15-opportunity all-pass example counted 30 seat changes in Live and
  two in the prototype. Recheck those counts in the integrated game.

### 2. Plan movement on the normal board

Use [GameScreen](apps/web/src/GameScreen.tsx) for unit selection, movement declarations
and plotting. Keep the draft separate from the confirmed board. Reuse the
[preview](packages/content/src/movementPreview.ts) and
[server validation](functions/src/lib/movementQueue.ts). Stop estimates at uncertain
outcomes. Revalidate after editing, reordering or resuming.

Give each group's path a distinct color and use the same color beside its queue
entry. Mark each starting hex with the group's queue position, starting at 1.
If groups share a starting hex, show all their numbers without covering the counters.
Keep colors with their groups and update the numbers whenever the queue order changes.

**Exit check** — In Crossroads, move the M9 squads separately and together with their
support weapons. Queue the squads separately, then move one earlier in the queue.
Check that both numbers at M9 match the reordered list and each path retains its color.
Edit A while B and C remain at L9 and J8. Trim C at M7, cancel,
then restore the full plan. Verify that the defender receives no draft or future path
and that an all-pass queue ends in the same position as individual Live moves.

#### First integration checks

- Crossroads in two browser profiles, using the normal match route. Plotted the
  M9 squads separately to M8 and N9 and reordered them. In a separate run, sent
  the full stack to M8. Both seats reconnected during review. The defender passed
  twice, and the mover revealed both responses and accepted without replotting.
- The automated three-group example checked 15 defensive windows and compared
  the final state with individual moves. The browser check covered the shorter
  M9 exchange. A complete browser comparison of the longer example remains open.
- Workspace type checks, all three emulator checks and the shortened local suite
  passed (5,095 tests in 567 files). The slow checks were excluded. Before and
  after screenshots of both seats are local review artifacts.

### 3. Review defense and results on the normal board

Keep the match board mounted from Prep Fire through Movement. While the server
confirms the phase change and loads the private draft, keep the board read-only
so the existing phase wheel can finish without a temporary queue screen.

- Replace the exhaustive firing buttons with Live selection of firers, weapons and
  targets. Never suggest eligible firing hexes. Allow all legal follow-up shots and
  retained rate-of-fire decisions before closing the expenditure.
- Feed each seat's newly revealed events into the existing movement and attack effects.
  Show checks, pins, breaks, losses and residual markers in order. Respect disabled
  animations. React rendering alone does not replay events. Avoid duplicate effects
  on refresh, reconnect or acceptance.
- Follow the [handoff settings](CORRESPONDENCE_ROADMAP.md#when-to-hand-movement-back-after-fire).
  Explain a return to the mover without suggesting a tactical response. Preserve
  accepted actions and revalidate only the remaining intentions.

**Exit check** — Use two authenticated seats in a normal match. Compare P5 fire at O7
with and without leadership. Check a second shot, a split stack and a handback.
Run J8 → N7 with known residual FP, then repeat with new fire. Check both views,
the committed replay and a spectator for premature disclosure or repeated rolls.

#### Integration checks

- Two authenticated Crossroads browsers used the normal board through O7. The
  defender selected P5 with the 8-1 leader, saw a 2MC, pin and 2 residual FP,
  then handed back. The mover revealed four responses and chose acceptance.
  See the [walkthrough](docs/correspondence-phase-2.md#normal-match-interface).
- Automated checks compare directed and undirected fire with Live, exercise
  split stacks, ROF and residual thresholds, and check overlapping event histories.
  The emulator checks first fire, private continuation and replay from submission,
  including retries. Closing review releases remaining orders without duplicating history.
- Still check the spectator UI, FX off, repeated reconnects and a second shot in
  the browser. Compare the accepted replay with both seats.

### 4. Verify correspondence across Starter Kit mechanics

| Fixture | Required coverage |
| --- | --- |
| SK1 Crossroads | Infantry, leaders, support weapons, CX, residual fire and final fire opportunities |
| SK2 Gun Line | Ordnance selection, hidden guns and crews, and legal revelation. Include S30 as a separate privacy check. |
| SK3 Armor | Vehicle paths, facing, MP expenditure, Motion and reaction fire |
| SK4 Jungle Village | Concealment loss, Banzai impulses and consecutive defensive decisions |

**Exit check** — Exercise each kit in both seats. Compare legal options and outcomes
with Live. Unsupported orders must stop safely at an individual decision with the
confirmed position intact. Record coverage gaps by kit.

#### Coverage gaps

- SK1 browser planning split the M9 stack at M8 and continued one squad to N7.
  Test recovery with both seats and repeat the longer residual FP route.
- SK2 ordnance matches an individual engine submission. S30 has a separate private
  setup regression. Check hidden gun and crew revelation through review in both browsers.
- SK3 browser planning covered two Shermans at L1 and M2. An engine test destroys
  the L1 Sherman and resubmits the four remaining vehicle groups. The emulator
  recorded 95 actions across five groups, with one copy per seat. Engine tests
  also cover Motion, Delay, VCA and a Bounding First Fire handback. Verify
  turret changes, reaction fire and destruction from both seats on the board.
- SK4 concealment loss and the sample Banzai sequence have engine comparisons.
  Check successive impulse decisions and playback in both browsers.

### 5. Finish complete games across sessions

Play from invitation and setup through completion. Verify defender Rally orders in
attacker-then-defender order, empty decisions, movement, remaining phases and mandatory
choices. Close either browser during planning, defense and review. Test stale tabs,
withdrawal, retries, pinned runtime recovery and simultaneous Live games.

**Exit check** — Both players can identify whose decision is pending, resume without
re-entering the queue and finish with matching histories. Check deadlines, concessions,
seat cleanup and optional notifications. Keep informal response expectations separate
from clock enforcement.

## Later decisions

Evaluate private pre-send playback, optional path visibility controls and additional
standing orders after normal-board testing. Keep exercise reset and deterministic
walkthroughs development-only. If ranked correspondence is pursued, require a handoff
after all fire at each expenditure, even when the mover is unaffected.
