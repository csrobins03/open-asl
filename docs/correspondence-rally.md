# Rally in correspondence

Start `pnpm --filter @asl/web dev` and open `/?fixture=rally` on the development server.
The exercise uses modified Demo Crossroads positions, the SK1 engine and seed `rally-1`.
One person plays both seats. Reset restores the position and retains the checkboxes for
comparison. Refresh restores orders, overrides and the current step by replaying the saved actions.
The movement exercise remains at `/?fixture=correspondence`.

## Decisions by step

The working reference is ASLSK #4, September 2021, §3.1a–h (pp. 7–8) and §4.0.
See [RPh-01 through RPh-04](correspondence-phase-2.md#rally-rules-to-verify-before-automation)
for earlier-kit applicability and unresolved rulings. Use the ordered activities below.
Both sides complete each of b–f, attacker first, before the next activity starts.
Within a side's opportunity the player chooses the order of eligible units. Recheck
eligibility after each action. The general limit is one action per unit with an exception
for leaders rallying themselves and others. Transfer accounting is still under review.

| Step | Who and what | Correspondence treatment |
| --- | --- | --- |
| a. Reinforcements | Attacker resolves any SSR arrival roll and sets up forces due this turn offboard. | Skip if none due. Require placement even with one proposed formation. The exercise offers presets and excludes SSR rolls. |
| b. Recovery | Either side chooses a Good Order unit and an unpossessed SW or Gun in its hex. A modified dr below 6 succeeds, with +1 for CX. | Offer all valid pairs or decline. A recovered weapon cannot transfer this phase. Only SW in this exercise. |
| c. Repair | Either side chooses a Good Order holder and its own nationality's malfunctioning weapon. Roll at or below the repair number. A 6 destroys it. | Offer attempts or decline. A repair can change transfer choices. Vehicle repairs are outside this pilot. |
| d. Transfer | Either side can rearrange weapon possession between friendly Good Order units in the same location. Choose the weapon and recipient. | One valid transfer is enough to stop. Finish when satisfied or decline all. Keep enforcing current validation pending rulings. |
| e. Self-rally | Both sides may try eligible units, including leaders. Only the attacker gets one extra eligible ordinary broken MMC attempt. Apply +1 and no own leadership bonus. | Always ask if available. Spending an attempt can forfeit a later assisted rally. |
| f. Unit rallies | Either side chooses a Good Order leader and stacked broken units. A newly rallied leader can assist. One rally attempt per unit per Player Turn. | Ask even with one target. Allow individually ordered rolls or the engine's group action where legal. An original 12 risks casualty reduction. |
| g. Shock | Both sides resolve affected vehicles, including Unconfirmed Kill. | Absent in SK1. A required roll must be resolved and recorded before proceeding in any future vehicle implementation. |
| h. Marker removal | Both sides keep DM beside a Known Enemy Unit. Otherwise remove DM except that a broken unit outside woods or buildings may elect to retain it. | Automate mandatory cleanup. Ask for voluntary DM because it can affect Rout. The engine defaults to keep. Removal selections are editable until Finish. |

For assisted rallies the engine applies broken morale, DM (+4), woods/building (−1)
and leadership. Do not assume rolling is harmless or choose a leader for the player.
The fixture processes attacker DM preferences first for consistency. This is a design
choice for (h). Cleanup runs once after both seats finish.

## Try the six positions

| Position | Walkthrough | Manual handoffs if all optional actions are declined |
| --- | --- | ---: |
| Both sides | Recover at K8, then use the German 4-6-7 at P6. Repair the MMG and then the LMG. The MMG repairs, the LMG is lost and only the M9 transfer remains for the Americans. | 6 |
| P5 | Check German **Decline transfers**. Begin and override to give the LMG to the 8-1. Reset and continue instead to leave it with the squad. | 2 |
| J8 | Self-rally the 9-1. The 7-4-7 now has a leader-assisted attempt. Try using the squad's own attempt first on a fresh run. | 0 |
| L8 | Finish self-rally without rolling. Select Remove DM, then Keep DM to cancel it, or finish with removal selected. Compare at Prep Fire. | 0 |
| Reinforcements | Choose a south-edge formation. Neither Finish nor a standing pass can bypass setup. | 0 |
| No decisions | Begin and inspect the log. All twelve side opportunities are empty. Prep Fire is ready immediately. | 0 |

Count a handoff when a different human must act, starting with the American attacker
and including the return to American Prep Fire. Consecutive decisions for one person
cost no extra handoff. Zero can still involve American decisions. The comparison uses
the first placement preset when required and never rolls optional dice.

**Reviewed orders** pause before showing what comes next. Continue commits the pass.
Override returns control for the whole step. Returning to review P5 still costs two
handoffs. **Apply orders without review** is a separate experiment requiring confirmation.
It commits matching passes immediately. P5 then costs zero handoffs. In the mixed
position German orders declining recovery and repairs reduce six to two when everyone
otherwise passes. Actual play can produce different counts. These comparisons use the
same ordered steps in both runs. Live groups activities by seat, so it is a different baseline.

Orders cover only one seat and activity for this Rally. Keeping optional DM accepts
the engine default. There are no orders to roll, place units, transfer a particular
weapon, pass DFF or decide Rout. Empty opportunities require no consent or undo.
A reviewed pass closes before later information appears. Reset is a test control.
There is no committed-action undo in this exercise.

## Implementation and release checks

[The local controller](../apps/web/src/correspondence/rally.ts) tracks the step outside
the shared rules. It uses the normal attacker handoff, a fixture-only return decision
between activities and the normal defender finish for final cleanup. This lets the
defender choose recovery before seeing any attacker repair outcome. Do not send these
local actions to Live. Replay requires the same modified opening state and local rules.

The generated action list alone misses legal weapon choices and DM revisions. The
controller also enumerates candidates and submits them to the engine validator.
Unexpected decision kinds or owners stop the exercise. That enumeration covers only
these fixed positions. Before broadening eligibility, require the following checks.

1. Resolve the earlier-kit rulings, including whether either transfer participant
   spends an action, the leader's 2 PP limit and pinned units. Test failed repair then
   transfer, transfer then rally, and a freshly recovered weapon with a valid recipient.
2. Move step ownership and complete choice detection into versioned rules. Stop on
   unknown capabilities, SSR, interrupts or unsupported pieces. Test forced DM in
   shelter and next to enemies, failed rallies, casualty reduction and multiple leaders.
3. Store private orders and the review position on the server. Commit against the
   current revision before releasing later dice, board changes or messages. Test
   reconnect, repeat submissions, simultaneous tabs and refusal of post-reveal edits.
   Never leak the other seat's orders or simulated handoff forecast.
4. Compare accepted replay, RNG and cleanup with the approved rules sequence. Count
   real notifications and clock changes. Keep automatic passes out of the proposed
   [one-step undo policy](../CORRESPONDENCE_ROADMAP.md#one-step-undo). A provisional DM edit is local to the open choice.

Run `pnpm test apps/web/test/correspondenceRally.test.ts` and
`pnpm --filter @asl/web typecheck`. Repeat P5 and J8 with touch and desktop controls.
