# Correspondence Phase 2 investigation

Draft for the opt-in, unranked Starter Kit pilot. These findings describe the source engine at
`da1a29a`. The implementation notes below distinguish the storage layer from the planned multiplayer integration.

## Defender Rally orders

In a friendly Starter Kit correspondence match, open **Orders → Prepare defender Rally** during your Advance or Close Combat phase. You can also plan while the other player handles the next attacker Rally. Check the turn number before submitting.

1. Right-click a hex or counter and choose a normal Rally action. It appears in the side queue without moving a counter or rolling dice. **Rally all** adds one order per eligible unit. Use **Earlier** or **Remove** to revise up to 16 orders. The menu uses the current board. If a choice requires an earlier order to succeed, leave it for manual play.
2. **End Rally after queued orders** is checked by default. It authorizes **Done** after the queue and declines any remaining optional actions, including transfers back to previous holders. Clear it to take over after the queued actions. A mandatory decision or invalid order still stops execution. Plans submitted under the previous checkbox keep the empty-Rally condition until resubmitted.
3. Choose **Submit orders** before going offline. With no actions queued, leave the checkbox checked and choose **Submit End Rally** to decline optional actions for that turn. With no orders and the box unchecked there is nothing to submit. A local edit does not replace the submitted plan until you submit again. **Withdraw orders** cancels the submitted plan. Both require the current server revision.
4. When the attacker finishes Rally, the server executes the valid orders in order, including authorized rolls. It skips orders involving confirmed losses, including a lost leader, destroyed weapons and wrecks. It also skips unnecessary repairs, rallies of unbroken units and transfers to the current holder. Each skip appears only in the defender’s log with the order number, hex and reason. A displaced counter, an unexplained missing record, another illegal action or an unexpected decision stops execution for manual review. Completed actions stay in the normal match history. The remaining instructions are discarded. Continue manually from that position.

For a quick check, invite a second player to friendly correspondence on Demo Crossroads or set `RALLY=1` on the [normal match seed command](#normal-match-interface). While the Americans have the first Rally decision, the German player can right-click P5, choose **Pass item…** and queue the LMG transfer from the squad to the 8-1 leader. Clear the finish checkbox, submit and disconnect the German player. Finish the American Rally and reconnect as Germany. Check that the leader holds the weapon and Germany still has Rally control. Repeat with withdrawal to verify the squad keeps the weapon.

To test the checked option, queue the P5 LMG transfer and transfer the P6 DC to
the 4-6-7. Submit with **End Rally after queued orders** checked. Once the Americans
finish Rally, verify both transfers and American Prep Fire without a German prompt.

Local drafts use the seven-day orders slot for the signed-in seat and target turn. Submitted plans live under the server-only correspondence collection. They are consumed in the action transaction and cleared on match completion or abandonment. The referee publishes each executed action through normal viewer redaction. A stale submission cannot replace newer orders.

### Undo an accidental Rally finish

In a friendly daily Starter Kit match, choose **Undo** after **Done** to reopen your Rally. Both seats return to the previous decision. An automatic empty defender pass made with that finish also rolls back. Earlier Rally actions stand. A later action, dice result or executed defender order closes this opportunity. Tables using the hidden-information room are excluded. Movement queues use their own withdrawal controls.

## Rally rules to verify before automation

Use the September 2021 ASLSK #4 booklet as the working reference. Page 2 gives it
precedence over the earlier kits. Check later official clarifications and confirm how
the maintainer applies revisions to earlier scenarios. These are questions for review,
not confirmed defects in [the Rally module](../packages/rules/src/sk1/rally.ts).

| ID | Question and test case |
| --- | --- |
| RPh-01 | **Possession versus portage** (§4.0, p. 19). Can a stationary leader receive a weapon that takes the total above 2 PP if the excess is dropped before moving? The engine currently blocks the transfer itself. |
| RPh-02 | **Action allowance** (§3.1, pp. 7–8). Does transfer count against either participant's one action? The SK engine permits a failed repair followed by transfer. Check both giver and recipient, including a leader who rallies others. A weapon recovered this phase cannot be transferred (§4.0). |
| RPh-03 | **Sequencing** (§3.1a–h). The booklet orders the steps and specifies attacker first where applicable. The engine groups decisions by player. Can the defender still recover a weapon before seeing the attacker's repair roll? Test that case before batching decisions. Vehicle Shock is step (g) outside the infantry pilot. Marker removal is (h). |
| RPh-04 | **Pinned units** (§§3.1d, 3.7 and Good Order glossary). Advance expressly requires unpinned units. Rally specifies Good Order. The engine requires both in either phase. Can a unit actually be pinned at the transfer step in a supported scenario? |

The Starter Kit engine gives the attacker the first Rally decision. Once the attacker
finishes, the defender acts. Within each seat's Rally, the engine checks each action
against the current position without advancing through a fixed sequence of substeps.
For example, the [Rally tests](../packages/rules/test/rally.test.ts) allow a leader to
recover a weapon after self-rallying. The queue preserves the submitted order.
An explicit instruction to finish declines optional actions even when an earlier
order made one available. Without that instruction, a new choice such as a newly
rallied leader helping another unit remains with the player.

## Which decisions can the server skip?

**The first automatic finish covers empty Rally turns.** It can save two changes of player between
the attacker's Rally and Prep Fire. Require a positive determination that nothing can be done.
An action count cannot establish this.

In Demo Crossroads with seed `pbem10`, end the American Rally turn. The German action list
contains only `endPhase`, yet at P5 the 4-6-7 can legally transfer its LMG to the 8-1.
[Engine.legalActions](../packages/engine/src/core/engine.ts#L200) skips definitions without a
generator. The UI constructs additional actions and validates them directly. The same issue
applies to recovery, repair and reversing a DM removal choice. See the
[decision tests](../apps/web/test/correspondenceDecisions.test.ts) for the transfer and a
complete Player Turn with both sides declining optional actions.

| Phase | Current behavior | Correspondence decision |
| --- | --- | --- |
| [Rally](../packages/rules/src/sk1/rally.ts#L304) | Always asks attacker then defender. | Check generated options and directly validated choices before finishing either side. |
| [Prep Fire](../packages/rules/src/sk1/firePhases.ts#L141) | Asks the attacker. Fire generation starts with simple declarations. | Check all declarations and weapon options including destruction before considering a skip. |
| [Movement](../packages/rules/src/sk1/movement.ts#L2620) | The engine can return to the mover without DFF. A retained weapon may still give up rate of fire for residual FP. | Preserve that choice and final fire opportunities. The UI ending a spent stack is separate from ending the phase. No DFF standing orders. |
| Defensive Fire | Asks the defender using the same fire module. | Preserve until all defensive options can be ruled out. |
| Advancing Fire | Asks the attacker using the same fire module. | Apply the same completeness check with advancing fire restrictions. |
| [Rout](../packages/rules/src/sk1/rout.ts#L1417) | Already skips empty sides and blocks Done for unfinished or mandatory routs. | Preserve optional routs. Defer standing orders. |
| [Advance](../packages/rules/src/sk1/advance.ts#L151) | Asks the attacker. A transfer can be legal even without an advance. | Check weapon choices as well as movement. |
| [Close Combat](../packages/rules/src/sk1/closeCombat.ts#L538) | No decision when there are no CC hexes. | Leave selection, arrangement and declaration to players. |

[Automatic passing](../functions/src/lib/automaticPass.ts) runs after a manual daily action in
friendly views-model games using the SK1–SK4 ruleset versions and reviewed archived runtime. It stops at
unreviewed rules, hidden positions, dice or an uncertain decision. Each skipped seat gets
a separate recording action and a reason in the viewer log. Only the final snapshot and
deadline are published. Other phases keep their existing engine behavior.

For further coverage, restrict automatic completion to reviewed scenario and runtime
combinations. Check the current owner and phase, validate Done, and stop for any generated
alternative. Also validate candidate weapon and DM choices using the same rule checks as the
board. Treat unsupported scenario rules, missing runtime capabilities and ambiguous choices
as a reason to ask. Never use the fixture helper's pass fallback in a match. It can choose
a mandatory move for a player.

Submit each forced finish through the engine and retain its action and reason. Recompute the
owner after each action. Bound the loop and stop on a repeated decision, terminal result or
unexpected interrupt. Publish the next human decision once, without intermediate alerts or clocks.
Test an empty side against recovery, repair, transfer, DM, mandatory rout and residual FP cases.
Compare replay, phase cleanup and final owner with manual play.

## Why unconfirmed setup disappears in the baseline

The Live experiment lost 27 visible placements. The client has no path to restore its own tray.

1. [GameScreen](../apps/web/src/GameScreen.tsx#L1179) initializes local placements empty and
   resets them when the placement decision changes, including on mount.
2. [useOnlineExtras](../apps/web/src/game/onlineExtras.ts#L13) subscribes to drafts but selects
   only the other side. The placing player never loads their own saved placements.
3. [Publication](../apps/web/src/GameScreen.tsx#L1443) can replace the old document with an
   empty map after 300 ms. Clearing deletes immediately. The browser check did not inspect
   the document during disconnect, so the exact timing of that write remains unverified.
4. The shared map deliberately omits hidden counters. A weapon hex cannot identify its holder
   when two squads share the location. Restoring from that map alone would be incomplete.

## Draft ownership and revision checks

The correspondence pilot depends on the standalone `fix/setup-persistence` work.
Its browser storage covers setup across modes and kits. Correspondence also needs a
server-issued revision that survives undo and distinguishes otherwise identical positions.
The requirements below describe planned integration. Live behavior stays separate.

| Work | Where to resume |
| --- | --- |
| Unconfirmed setup, including exact weapon holders | Local browser profile. Keep the existing filtered opponent preview separate. |
| Unsubmitted unit queues, standing orders and defensive responses | Local browser profile, private to the drafting seat in the UI. |
| Submitted plans, orders and responses | Private server records. Return only the portion authorized for the requesting seat. |
| Accepted actions, dice, next actor and review position | Authoritative server recording and exchange state, with visibility enforced per seat. |

1. Save each edit locally under account, match, seat and decision, including its base
   revision and rules runtime. Restore before publishing previews. Validate choices
   against the current position. Preserve unacknowledged edits during disconnection.
   Warn if browser storage fails. Clearing site data can lose local work.
2. A different browser starts at the last server-recorded decision and authorized
   review position. Unsubmitted edits stay independent. Opening the game, reading
   history and drafting do not advance the decision revision. Track review access
   separately so beginning review can change undo eligibility without erasing drafts.
3. Advance the revision atomically when accepting a decision, queue, decision-changing
   standing order, withdrawal or undo. Never reuse a revision, even if the board,
   action count and dice state return to earlier values. Check it on every submission.
4. On reconnect or a remote update, reject stale edits before restoring, publishing
   or submitting them. Show “This game has advanced. Your previous draft is no longer
   valid.” Resume at the authorized position. An offline device detects invalidation
   when it reconnects. The server cannot erase another browser's local storage remotely.

Use the setup recovery standard for every local draft. Compare the last stored value
before changing or clearing it. Keep edits usable in memory when storage fails.
Local movement, Rally and defensive drafts expire seven days after the last edit, including
the movement exercises. Setup drafts have 30 days. A read or an
unchanged save does not renew the deadline. Give undated legacy drafts one period
from migration. Check on open and sweep once at startup. Clear the player's local
match drafts on confirmed completion, cancellation or abandonment. Leave submitted
server records and persistent preferences intact. Anyone with direct access to the
browser profile can inspect its storage.

**Acceptance checks.** Close immediately after assigning a weapon in a stack, before
the preview timer fires. Verify exact recovery and opponent privacy. Repeat halfway
through a movement queue and a defensive review. Draft on desktop, read and edit on
phone, then reopen desktop and verify its draft survives. Submit from the phone and
verify the desktop warns and rejects its old draft, even after a subsequent undo.

## Review and withdrawal

Apply the [one-step policy](../CORRESPONDENCE_ROADMAP.md#one-step-undo) to each
submission. Persist its owner, ID, base revision, review start, information revealed
to the submitter and undo outcome. Record any reveal before releasing its payload.
Closing a browser cannot make information unseen again.

- **Begin review.** Record the opponent's explicit request for the first step of
  this submission in a transaction before returning it. Keep the step out of lobby
  data, alerts, preload responses and ordinary board loads.
- **Withdraw.** In a transaction against the same record check the seat, submission,
  revision, eligibility, disclosures and review status. If withdrawal wins, deny
  review of the superseded submission. If review wins, require consent unless a
  disclosure already bars undo. Never silently turn a withdrawal into a consent request.
- **Resolve.** Freeze playback during a consent request and recheck eligibility on
  approval. Record the outcome. A successful reversal returns the editable decision
  or ordered unit queue to its owner against a fresh revision. Preserve accepted
  history and keep the previous submission locked. Make retries idempotent.

**Acceptance checks.** Race withdrawal against first review. Verify exactly one wins.
Test approval, refusal, cancellation, reconnect and duplicate requests. Withdraw a
queue, add a forgotten squad and resubmit. Verify that the old review link cannot
expose it. Reject a second undo and a withdrawal after a roll, even with an unopened log.

## Implemented storage layer

The [browser store](../apps/web/src/game/localDraft.ts) compares the value read at
open with the current value before replacing or deleting a draft. This detects
ordinary tab conflicts. Server transactions handle simultaneous submissions.
[Correspondence drafts](../apps/web/src/correspondence/drafts.ts) separate user, match,
seat and kind. Check the server decision, runtime and seat revision before restoring.
[Setup recovery](../apps/web/src/game/setupRecovery.ts) accepts the same revision
through `Session.setupRevision` while retaining sequence checks for existing games.
The single-browser exercises use separate demonstration keys and replay recorded
actions locally. They never connect to the private store.

The [server module](../functions/src/lib/correspondence.ts) stores a bounded JSON
journal at `matches/{matchId}/correspondence/active`. All client access is denied,
including commentators. One read of the match and one of the journal establish
seat, status, recording count and runtime for each transaction. The 800,000-byte
limit leaves room for Firestore metadata. An oversized write aborts the transaction.

- The internal version serializes writes. Opening review changes that version but
  leaves decision revisions alone. Each seat receives only its own revision so
  polling cannot reveal how many hidden answers the other player has submitted.
- A retry of the last request returns its current projection. Older requests face
  the revision and stage checks. Generate a fresh request ID for every new intent.
- An unopened withdrawal returns the original groups privately. After a reveal,
  the referee can commit a prefix and return remaining groups to the mover. A
  reconnect never reads the unexposed response list.

## Server movement pilot

The [correspondenceMovement callable](../functions/src/correspondence.ts) accepts authenticated
members seated at an active, friendly, views-model online match with pace `daily` and a versioned
Starter Kit recording. Choose **Friendly** and **Correspondence** when challenging a player. Open seats and scheduled tables stay Live. Neither local exercise uses the callable.

Each command takes `matchId` and `kind`. Start with `read`. For a change, include the returned
`count` and seat `revision`, plus a unique request `id` reused only for retries. The transaction
reconstructs the position from the private seed and archived recording. It checks seat ownership,
runtime, action count and decision before acting. Use the returned runtime, opaque decision ID,
confirmed count and revision when opening a local draft. Compare counts first because one
ordinary action between exchanges can reset the journal revision. Opening a seat never
invalidates a draft. A private answer, even a pass, closes the withdrawal window.

| Command | Effect |
| --- | --- |
| `submit` | Send ordered `groups`, each with `id`, `units`, `from`, `path` and `doubleTime`. Include the mover’s private `handoff` object. The server validates ordinary paths against simulated passes and limits preflight around hidden information and residual fire. With no defensive windows it commits directly. |
| `withdraw` | Restore the mover's groups before the opponent opens. |
| `requestWithdrawal` | Confirm the displayed queue with `confirmed: true` after opening and before any answer. Pause review on both devices. |
| `approveWithdrawal`, `refuseWithdrawal` | Only the defender may resolve a pending request. Approval restores the whole queue. Refusal closes this submission's undo window. |
| `cancelWithdrawal` | Only the submitter may cancel. Resume review without changing the prompt. |
| `open` | Begin defensive review. A read alone leaves withdrawal available. |
| `answer` | Send the board declaration as `action` with `normalBoard: true`. The separate exercise uses an option index. The engine resolves passes, attacks and retained ROF decisions. Multiple shots stay together. An ordinary pass advances the queue. Only include `handBack: true` when the server offers `canHandBack` after a defensive action. The server rechecks each subsequent expenditure against the actual result. |
| `reveal` | Replay a recorded step without writing it again. Beyond the recorded position, save each newly confirmed expenditure and its defensive results together with the review cursor. The standalone exercise retains its existing acceptance flow. |
| `confirmRemaining` | Compare the remaining orders and handoff settings with the stored queue at the recorded position. Save matching responses in order, then submit only unresolved orders for fresh review. |
| `commit` | Close review without rewriting saved actions. At the recorded position, `canResume` allows editing remaining orders after each confirmed step. Discard later responses and return unused paths privately for editing and resubmission. |

The mover can set `reveal`, `break`, `pin`, `elimination`, `fire`, `residual` and `minimumFP` for each queue. Legacy submissions without settings return after any fire. The server exposes instructions only to the mover and keeps them with withdrawn or partially accepted paths. Only committed actions enter commentator history.

The pilot queues ordinary infantry steps across SK1 through SK4. Show each hex once and a single estimated MF total per group, assuming defensive passes. Declare Double Time at the start of a unit’s move, before plotting its first step. Mark CX at the starting hex and record its application when the move starts. These estimates use only the private seat snapshot.

The normal board uses the same movement controls as Live. Each vehicle or
infantry stack keeps its own orders. End one move before starting the next.
Stopping and restarting a vehicle during its move keeps both orders in its group.
From **Back to match**, start a move on the confirmed board to replace the
unit’s draft path and continue plotting. The earliest affected queue position
is retained when combining groups. For a partial stack with unit-specific
orders, edit the stack in the queue first.
Select the path panel to show just that route on the board. Select it again
to restore the previous overlay. Boxed actions stay in order at their hex,
including target and facing arrows. A group resuming a split is indented
and names the original group and split hex. Its arrows begin at that hex.
**Edit orders** shows the subgroup before its final End Move so the counters
are available for editing. After a handoff, **Continue current stack** returns
to the confirmed position. The first new order replaces that stack’s remaining
path and keeps later groups queued.
Use **Edit orders** to return to an earlier group. **Remove last order** affects
only that group. Choose **Finish editing** to project the
later groups again. **Remove group** leaves the other groups intact.

If defensive fire destroys a vehicle, the server drops its remaining commands.
A stack continues with the units the engine still allows to move. At handoff,
review the results, revise the saved groups if needed, and send them again.
When the handoff settings allow continued play, the server checks the next
group against the changed board before advancing.

**Confirm remaining moves** accepts the unchanged queue. The server preserves
resolved shots and rolls. The board plays the results in order and sends any
unprocessed orders for fresh review. An immediate return can hint at how far
review progressed. The handoff does not identify which hexes offered a shot.
If interrupted, reopen the queue to continue from the last saved batch.

Choosing **Edit remaining moves** closes the submitted exchange. The server
keeps the unused orders and handoff settings at the last reviewed expenditure
for the mover alone. Later provisional responses are discarded. Reloading
restores the draft. Only **Send queue** opens a new exchange. Stale orders for
a different stack or starting hex must be revised before they can execute.

- To split a moving stack, untick the units waiting behind and choose **Go on
  with** on the moving stack. **Stop** ends movement for the indicated units.
  The engine tracks MF already spent by each subgroup.
- Use the moving unit’s menu for Smoke or recovery of a loose weapon. The
  preview ends before the attempt. Submit it and review the result before
  planning more movement.
- For vehicles, plot start, stop, Delay, VCA and turret changes on the board.
  Bounding First Fire with the main armament or MGs ends the sequence. Movement
  returns to the mover at the next decision after any defensive response.
- Banzai options remain under **Movement orders**. Consecutive defensive
  windows stay with the defender. Use individual play for unsupported interrupts.

Sending a queue accepts existing residual FP along that route. Compare each destination with the board at submission. Pause before new or increased residual FP that meets the threshold, even on the final step. Resubmitting the remaining path accepts the updated markers without changing the saved return settings. Random movement before the first defensive window can still require individual play.
On the normal board, each completed pass enters history as the defender advances.
The first defensive shot enters history immediately with its movement step.
Each follow-up shot at that expenditure is recorded as it is made. Even if standing orders allow play to continue, the
server holds later results privately for the mover. Review replays from the
submitted position while the live board stays current. The review board waits
for the counters to load and plays each movement step in turn. When no orders
remain, the mover can end the phase directly from review. Each resubmission starts
this process again.

The queue accepts up to 12 groups and 64 KiB of serialized intentions. Each
transaction can write up to 80 actions. The journal stores each group once and tracks the
remaining orders by position. Terminal results and special decisions beyond this pilot
need integration before rollout. Ordinary action submission is blocked during an exchange.
Live timeout and undo shortcuts are disabled for daily tables. The lobby lists active correspondence games independently of the Live seat. Advisory clocks allow three days per move and one day for defensive review. Opening a queue, firing again or revealing another response keeps the existing deadline. Expiry never forces a pass or awards a win. Server journal cleanup at match end and consent-based undo after a response remain open. Measure replay cost before
expanding the pilot. Each request currently reads the whole recording.

### Focused checks

From `functions/`, run `pnpm exec vitest run test/correspondence.test.ts test/movementQueue.test.ts`.
With a loopback Firestore emulator running the repository rules, set
`FIRESTORE_EMULATOR_HOST=127.0.0.1:8080` (use its actual port) and `GCLOUD_PROJECT=demo-asl-web`.
Run `pnpm exec tsx --tsconfig tsconfig.json test/correspondence.emulator.ts` and
`pnpm exec tsx --tsconfig tsconfig.json test/movementQueue.emulator.ts`. Both use disposable tables. With `FUNCTIONS_EMULATOR=true`, also run
`pnpm exec tsx --tsconfig tsconfig.json test/automaticPass.emulator.ts` to compare Live and daily games.

### Normal match interface

Infantry planning uses the normal board. The draft stays on the mover's device until sent.
After submission, both seats use the normal board for review. The mover sees the
confirmed counters and a private route overlay. On ordinary paths, solid gray arrows
show completed steps and dashed orange arrows show planned steps. Ordered sequences
show the remaining steps the engine can project. Each reveal advances the counters. Each seat's log and effects use only
events revealed to that seat. The separate two-player exercise retains its firing buttons.

Start `pnpm dev` at the repository root. In another terminal at the root, create two emulator accounts and a daily match.

```sh
pnpm seed mover@example.com defender@example.com
cd functions
GCLOUD_PROJECT=demo-asl-web FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 \
  FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 \
  pnpm exec tsx --tsconfig tsconfig.json test/seedCorrespondence.ts sk1 mover@example.com defender@example.com
```

Sign in at http://127.0.0.1:5173/login in separate browser profiles with the two emails and password `password`. Open the same printed match URL in both. Substitute `sk2`, `sk3` or `sk4` for another fixture.

1. The mover starts in the queue automatically. On Crossroads, right-click K8, choose **Move**, click L8 and choose **Send queue**. A single step can be sent directly from the editor. **Finish path** lets you add another group before sending. Use **Move as…** for Assault Movement or Double Time.
2. As defender, choose **Review incoming movement** and watch the first step play after the board loads. Use **Pass** or P at L8. If the unit stops with MF left, pass again at the final **Move over** opportunity in L8.
3. As mover, choose **Play recorded movement** or use **Replay next** for each response. Check the squad at L8. Choose **Finish review** to plan more moves or **End Phase** if finished.

For a fire test, start a fresh Crossroads match. Use **Move as…** and **Double Time**
at K8, then plot L8 → M8 → N7 → O7 and send. As defender, pass the first three
steps. Right-click P5, choose **Fire** and select the 8-1 leader or **No leader**.
Click O7. Use the stack list before firing to change which counters take part.
Resolve any retained ROF and follow-up shots before passing. **Finish defense and
hand back** voluntarily returns movement after a defensive action. A plain pass
advances the submitted plan when the handoff settings permit it.

As mover, replay through O7. Continuous playback stops before any unconfirmed orders. Even if the shot misses, later movement stays queued. Use **Confirm next step** to add one step to match history. Check the log, counters and residual FP against the
defender's results. Only steps beyond the first defended expenditure add to history. Reload halfway through
review and check that the same rolls appear once. Once replay reaches the recorded position,
**Edit remaining moves** stays available while orders remain, including after
confirming a pass or an unopposed move. **Finish review** closes an empty queue. Both seats update automatically.
**Retry sync** appears if a request fails. Repeat with FX off to check immediate presentation.

Before the defender opens review, **Withdraw queue** restores the entire draft. Once review opens, **Request withdrawal** requires consent and closes on the first defensive decision. For an accidental Rally finish, see [Undo](#undo-an-accidental-rally-finish).

While an exchange is pending, use the queue controls to finish it. Each seat receives status changes through its existing view listener. Spectators receive no queue notices. The ordinary board shows committed moves only.

To test a stack, left-click M9 and untick one squad in the stack list before
right-clicking M9. Move the selected squad to M8 and finish its path. Plot the
other squad to N9. Choose **Earlier** on the second row. Check for both numbers
at M9 and match the colored routes to the list. Choose **Edit path** on the
first row to see the second squad back at M9. Click a hex in the path to trim
it, then **Cancel edits** to restore it. To move both squads together, remove
both rows and select the full stack. Carried weapons stay with their squads.

An uncertain step such as residual fire stops the MF estimate. The queue
editor can still record intentions beyond that point. Choose **Back to match** to end the phase or inspect the confirmed position. Use **Actions outside the queue** only
for actions the queue cannot represent. These commit immediately without withdrawal.

### Two-player browser exercise

Run `pnpm dev` from the repository root. In another terminal, from `functions/`, run

```sh
GCLOUD_PROJECT=demo-asl-web FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 \
  FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 \
  pnpm exec tsx --tsconfig tsconfig.json test/seedCorrespondence.ts
```

Append `sk2`, `sk3` or `sk4` to the seed command for Gun Line, Armor or Jungle Village. The default is SK1 Crossroads. The script creates two local Auth accounts and a private game. For SK4, send the sample, drop Japanese concealment at the first opportunity and pass. Verify the mover sees the reveal on review and the second group stays private.

The mover’s planning board shows each group at its intended destination. While editing, later groups stay at their starting hexes until you finish the path. Choose **Edit path** and select a hex in the path to replace the steps after it. **Clear path** starts again from the group’s current hex. **Cancel edits** restores the saved route. The defender sees only revealed steps.

Open both printed links in separate tabs. Each seat uses its own in-memory sign-in. Focus a tab or
choose **Refresh seat** to fetch its latest position. Each run creates a new table.

Choose **Reset exercise** from either seat to restart both players at the original Movement Phase. Confirm the reset, then focus the other tab or choose **Refresh seat**. Both URLs stay the same. The new run uses the same dice seed and starts without the previous queue or drafts. This control is available only in the local two-player exercise.

1. Load the sample in the American tab. Open the same link in a second browser profile
   to create a different draft. Send on the first device and withdraw before review.
   Refresh the second device and verify the old draft expires.
2. Enable **Any unit fires** and send again. Open German review, then request withdrawal as the mover. Check that
   both seats pause until approval, refusal or cancellation. Try a pass before requesting
   again to verify that subsequent decisions prevent withdrawal.
3. Pass to O7 and fire from P5. Finish defensive fire. Reveal responses individually,
   accept the exchange and verify that A resumes at O7 with B and C still queued.

This page exercises the server with a sample and removable groups. Use V2 and V3 for
the full local path editor. Lobby creation and general match controls remain separate.

## Planned multiplayer integration

Keep one server-owned exchange per active match, separate from [shared drafts](../firestore.rules#L224).
Deny all direct client access, including list queries. Use authenticated callables that derive
the seat from the match and return only the information that seat has reached.

| Data | Contents and visibility |
| --- | --- |
| Confirmed recording | Existing ordered actions, runtime segments and redacted views. Only accepted actions enter replay. |
| Exchange header | Base action count, pinned runtime, exchange ID, increasing revision, stage, next seat and review cursors. Keep internal progress private. |
| Mover plan | Ordered groups with stable IDs, unit IDs, movement options and intended steps. Only the mover receives future intentions. |
| Defensive review | Ordered passes, attacks and server-resolved results tied to the plan revision and step. The defender gets the current opportunity. The mover gets one response at a time. |

1. **Send.** Check pilot eligibility, seat, base position and runtime. Rebuild from the recording.
   Validate intentions against simulated passes only up to the first unsupported or random decision.
   Keep private simulations out of [playAction](../functions/src/online.ts#L102), which writes
   visible steps, room views and deadlines.
2. **Defend.** Resolve against the server's provisional state. Return the newly visible step
   without future paths, group counts, dice or stop reason from later steps. Stop on forced
   interruption. Disable ordinary submissions and timeout shortcuts that bypass a pending exchange.
3. **Review.** Save each response as the mover reveals it. Editing remaining moves keeps
   the revealed shot and its effects. Discard later responses but return remaining intentions
   to the mover for selective reuse. Revalidate retained groups in order with fresh decision IDs.
4. **Commit.** Reuse the recording and per-viewer projection logic for the accepted prefix.
   Atomically check match status, seat, action count, runtime and exchange revision with the
   write. Limit batches to fit the transaction. Store a request ID with the outcome so retries
   cannot fire twice. Reject a stale tab even if an undo restored the same action count.
5. **Resume.** Reconstruct from the accepted recording plus the private prefix. Check the
   pinned runtime before the normal [active runtime migration](../functions/src/online.ts#L50).
   Preserve the save and pause if unavailable. Expire superseded private data after acceptance
   or match termination. Never copy it into public reports or spectator steps.

Before enabling the pilot, exercise two seats, an outsider and a spectator in the emulator.
Check reads, callable responses, logs and notifications for future information. Retry a shot,
race two tabs, disconnect on both sides of each handoff and compare cold replay with the
accepted board. Measure document reads, writes, bytes and function time before adding checkpoints.
