# Reported time in session proposals

Finishing a task conversation asks its existing recorder to consider an estimate for the work described in the session. The normal proposal can include reported time alongside task fields, conversation records and knowledge. The recorder cites conversation facts and explains the work, assumptions, and expected human reading and checking. It returns no estimate when the evidence is insufficient or the work was already reported. Neither elapsed chat duration nor measured agent runtime determines the estimate.

The proposal shows the local finish date, the existing daily reported total, the estimated addition and the resulting total. For a conversation spanning several days, the recorder estimates work attributable to the displayed date.

## Adjust the time before accepting

Leave **Reported time** checked and enter a whole number in **Minutes to add**. The preview updates as you type. For example, if the day already has 40 minutes and you enter 15, accepting brings the total to 55 minutes. **Use estimate** restores the original amount. The proposal keeps your edit when you collapse it. **Confirm** in the task list, **Confirm all** and **Accept changes** in the card all use the displayed amount.

Choose **Set to 0** or enter `0` to accept the time decision without adding minutes. The selected fields, records and knowledge are still saved. The day entry, work summary and existing time totals stay unchanged. A blank day stays blank. This also resolves a proposal where time is the only remaining part.

To leave the time decision for later, uncheck **Reported time**. Any edits to that field are ignored when accepting other parts. The original estimate remains pending. **Discuss review** is still available for revisiting the work or its evidence.

## Review history and conflicts

Acceptance applies the selected time addition in the same transaction as the selected task changes. Planned time and measured runtime remain unchanged. Positive additions lock the reported value and link it to the source session and proposal. Review history preserves the original estimate alongside the accepted amount.

If reported time changes after an estimate, 247C automatically excludes the outdated time part and preserves the current day total. The other parts remain available for normal review. This also works for existing proposals and submissions from a stale browser. The original estimate and the reason for excluding it remain in review history. An empty time-only remainder is dismissed without changing the task. Planned-time edits and measured runtime updates leave the estimate valid. A review discussion captures the current baseline for a replacement estimate.

Retrying a review, accepting a request again, or discussing an already accepted session cannot report its original work twice. Partial reviews retain the same source session identity. Ordinary proposal undo only reverses dossier fields; correct accepted time under **Day**.

Existing proposals and recorded hours are unchanged on installation. This feature has no separate inbox, time-proposal table, hourly analysis, daily review reminder or target-hours setting. Per-machine settings and source scripts remain outside the published plugin.


Accepted time estimates may include `workSummary`, a short plain English sentence
about the cited completed work. It is shown in the same proposal before acceptance
and appended to the day's `reportedWorkSummary` only when the accepted addition is positive.
It is separate from `reason`, which explains the estimate. Legacy proposals remain
valid without the optional summary. Editing a day's summary does not change minutes
or invalidate a pending time estimate; correcting minutes preserves the description.
