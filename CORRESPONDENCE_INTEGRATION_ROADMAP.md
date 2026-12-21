# Correspondence integration roadmap

**Next milestone** — In a friendly daily match, plot and revise an infantry queue on the
normal game board. Send it to the existing server exchange. Keep the current defensive
review available while the mover's workflow is integrated.

The pilot covers opt-in, unranked **SK1 through SK4**. Crossroads is the first test case.
Keep Live play unchanged and preserve individual play for decisions the queue cannot handle.

## Where the draft stands

Friendly invitations, separate Live seats, defender Rally orders and a server-managed
movement exchange already exist. [MatchRoute](apps/web/src/match/MatchRoute.tsx) opens
[MovementQueue](apps/web/src/correspondence/MovementQueue.tsx) as a separate screen.
It draws the board, lists defensive actions as buttons and reports results in text.
Opening it from a match still bypasses the usual board interactions and animations.

Keep the [prototype walkthroughs](CORRESPONDENCE_ROADMAP.md#compare-the-movement-prototypes)
and [two-player exercise](docs/correspondence-phase-2.md#two-player-browser-exercise)
as repeatable checks. The [Phase 2 investigation](docs/correspondence-phase-2.md)
covers the server protocol, private drafts and recovery.

## What the prototypes taught us

| Observation | Integration decision |
| --- | --- |
| The local sample made it easy to mistake a new squad for a rerouted one. Its fixed roster omitted both M9 squads. | Identify the moving group and current step. Use the engine's available units and stack choices. Keep sample routes and suggested shots in the exercises. |
| Showing every final position while editing the first path made later groups appear to have moved. | Show earlier destinations, the selected group's plotted endpoint and later groups at their starts. Restore the whole projection on finishing the edit. |
| Repeating MF at every hex crowded the queue. Clearing an active route looked like keeping it. | List each route in board notation with one MF summary. Show when CX starts. Allow trimming, replacing and cancelling edits. Distinguish removing a group from ending a move in its current hex. |
| After P6 fired, the 9-1 stack appeared to skip M7. A residual attack could also clear the movement counter and produce a negative final cost. | Show every entered hex, including steps with no fire decision. Read step cost before resolving effects. Never manufacture a Pass click to explain movement. |
| V2 protected future paths but interrupted play after ineffective fire. V3 let the defender continue, sometimes learning a route the mover later changed. | Let friendly players set return conditions. Preserve the unused queue privately. Keep ranked play out of the pilot while the information gained from discarded play remains unresolved. |
| A plain pass could send an unchanged plan back. The mover could also resume before the defender did anything. | Pass advances the queue. Allow voluntary handback and **Resume here** only at a defensive action at the current expenditure. Always allow acceptance after full review. |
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

- [ ] Record the commit, rules runtime and fixture seed. Crossroads uses `pbem10`.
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

### 3. Review defense and results on the normal board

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

### 4. Verify the full Starter Kit range

| Fixture | Required coverage |
| --- | --- |
| SK1 Crossroads | Infantry, leaders, support weapons, CX, residual fire and final fire opportunities |
| SK2 Gun Line | Ordnance selection, hidden guns and crews, and legal revelation. Include S30 as a separate privacy check. |
| SK3 Armor | Vehicle paths, facing, MP expenditure, Motion and reaction fire |
| SK4 Jungle Village | Concealment loss, Banzai impulses and consecutive defensive decisions |

**Exit check** — Exercise each kit in both seats. Compare legal options and outcomes
with Live. Unsupported orders must stop safely at an individual decision with the
confirmed position intact. Record coverage gaps by kit.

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
