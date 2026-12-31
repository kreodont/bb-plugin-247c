# Automatic task work

Enable **System → Automatic work** after choosing an explicit work account and model in local 247C settings. The switch and maximum concurrent workers are local settings and survive updates. Automatic work is off on new installations.

New source proposals are validated and accepted with an automation receipt. Their task chats receive the update through a durable queue. Existing pending proposals are not swept into the new mode. Paused tasks can receive accepted dossier updates but their chats are held until manual continuation. A configured worker limit bounds automatic starts; source checks and BB's global concurrency limits remain independent.

A substantive incoming reply on a **Waiting for response** task can open its work chat while the task stays waiting. The analyst supplies verified `discussionEvidenceRefs`; the proposal offers **Open chat with update** independently of **Reopen task**. The worker discusses what changed, checks what can be checked now and can recommend closure. Opening the chat does not resolve an outstanding dependency or reset the waiting date. Own sent replies, bare acknowledgments and unchanged reminders do not request a discussion, and already handled events remain deduplicated. Manual action selections, pause holds and worker limits still apply.

Workers read the dossier and relevant primary source, investigate, prepare drafts and perform local work. They ask for a decision or approval before an external write, send, deployment or publication. This boundary is enforced through worker instructions and the provider's existing permission controls; the plugin does not intercept every external tool. Automatic task acceptance is never permission to modify an external system.

Work sessions normally stay open until you choose **Finish session** or **Finish without time**. An idle reply alone never ends a session. Accepting a source proposal that marks the task **Done** also finishes its idle work conversation, saves the dialogue and starts a separate session review. This works in automatic mode, in the shared list of decisions and when accepting only the status part.

Active responses, background agents, queued messages, pending approvals and open review discussions prevent this automatic finish. Automatic mode waits and retries after the chat becomes idle; a manual acceptance explains why it must wait. The plugin rechecks new user input before freezing the conversation. If the source proposal is stale, both the task and session remain unchanged. Other accepted updates, including **Waiting for response**, can reach the open chat without starting a review.

After source completion, the recorder preserves the accepted task status and summary. It records the session's work and proposes reported time separately, without replacing manual time or counting it twice. A review startup failure retains the completed task and saved transcript for retry.

After the review stops and its transcript has been saved, the original work chat
can continue for explanations, learning or explicitly requested work. Unarchive
it first if needed. Later messages do not reopen the task, restart automatic
work, or change the saved transcript, review or reported-time proposal. Use
**Discuss review** to record corrections to that review, or **New chat** to
record new task work. Messages cannot be sent while collection or review is
running; reviewer threads and sessions without a saved transcript stay protected.

Workers answer directly in the chat without a work checkpoint tool. The final answer includes the useful result and any question that needs your decision. An idle reply releases the automatic worker slot while leaving the session open. After you finish or pause, a separate recorder checks the conversation evidence. Validated task changes, facts and knowledge are accepted automatically. Reported-time estimates remain pending under **Needs you** and preserve manual corrections. Hourly analysis does not add a second daily time estimate while this mode is enabled. Existing calendar time rules are unchanged.

**Finish session** ends the conversation and requires the recorder to choose `done` when the whole request is complete or `waiting` (pending) otherwise. This requirement also applies when Automatic work is off; the proposed status then waits for manual acceptance. It explains the choice; it cannot silently omit the status. Reported-time confirmation stays separate. A finish action alone never proves completion or an external reply request.

**Finish without time** replaces the Pause session header button. It finishes and reviews the conversation normally, with an explicit **0 reported minutes** for that session. The recorder is instructed to return zero and the saved review enforces that choice even if the recorder returns an estimate. Zero is shown as the user's decision, without a separate time-approval checkbox. Existing daily totals, manual time, planned time and measured agent runtime are preserved. Nothing is moved to tomorrow. The choice survives retries and linked review discussions; a separate new work session remains independently reportable. Historical paused sessions keep their saved state and can still be continued manually.

**Tasks** shows chats that wait for an answer and unresolved problems of open tasks under **Needs you**, and running agents under **Working now**. **System → Automatic work** lists the same sessions with queued updates, paused tasks and problems of closed tasks. A chat that was archived before **Finish session** has no review to repeat; **Dismiss** stops reporting it and leaves the task, the session and the saved conversation as they are. Turning the mode off prevents further automatic approvals and source-triggered launches; it does not interrupt a response already running. Uncertain deliveries are never blindly retried, and conflicting proposals keep their revision checks and remain available for review.

## Forwarding misplaced messages

The worker that received an accepted source update can select up to eight
saved messages from it. The receiving task gets their original quotations,
links and dates as progress records. Its work chat receives one update
through the usual queue, reusing an existing chat when possible.

Automatic work can forward messages without asking only when **every** selected
message points to the same single open or waiting task. 247C checks exact
ticket keys at the start of task titles and primary links to ClickUp tasks,
Jira issues and GitHub pull requests. A sender, a previous conversation or
the worker's suggestion alone cannot authorize forwarding.

If Automatic work is off, the worker asks for a check, or the evidence is
ambiguous, the source chat shows the quotes and a searchable task list.
Choose a destination and select **Forward**, or **Cancel**. A cancelled
message needs your confirmation on any later attempt. A stale selection
or an outstanding destination review leaves the messages unsent.

The original history remains available for review. Correct any inaccurate
fields separately. Forwarding cannot create a task, change its status,
record time, relay forwarded messages, or send a reply to the source.
Duplicate requests do not create more records or notifications.

## Scheduled checks for waiting tasks

Select the clock on a waiting task or **Schedule check** on its page. The editor uses the planning time zone. A time that is skipped or repeated during a clock change must be adjusted before saving. A saved check keeps its instant if the planning time zone changes.

To cover long waits, turn on **System → Check long waits**. This option is off by default. It uses the most recent transition into Waiting. Changes to the description, priority and other fields leave that date intact. A task without a recorded start date needs a custom check.

- The default is the first 09:00 after a full calendar month. In shorter months the anniversary falls on the last available day. When you enable the rule, overdue tasks get the next 09:00.
- Setting a custom date replaces the default. **Cancel check** skips the rest of that waiting period. Leaving Waiting clears both the schedule and any cancellation. A new waiting period gets its own default.
- Turning off monthly checks removes pending monthly dates. Custom dates remain in effect. Neither type of check requires automatic approvals.

BB can run checks while the panel is closed. If BB is offline, saved dates are picked up when it returns. A due check waits for a worker slot, respects manual pauses and leaves a review or a bounded assignment undisturbed. When the task reopens, the worker gets a read-only request in the existing work conversation or a new chat. A busy chat queues the message. The worker checks sources, explains what is still missing and suggests a next step. The timer supplies no evidence that a dependency has been resolved.

If a chat could not open, select **Check needs attention** on the task and choose **Retry check**. After an interrupted send, 247C checks the queue and conversation for the original message. If delivery is uncertain, inspect the chat before requesting another check.
