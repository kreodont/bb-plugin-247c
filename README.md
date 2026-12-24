# 247C for BB

Local tasks, durable dossiers, shared knowledge, work conversations and day planning. Each computer has its own independent SQLite database.

**A tour in under two minutes**, with fictional data. The player starts muted, so
turn the sound on:

https://github.com/user-attachments/assets/8261454c-dcab-43b8-b2e2-c6281de381cf

## What it can access, and what it cannot promise

247C is a local database and a panel inside BB. It has no server, needs no
sign-up and sends no telemetry. Nothing goes to the author. Do not take this on
trust: the code is here, and the key points name the file to check.

**Your data**

- Tasks, saved chats, notes, time and the source messages it has read are stored
  in `plugins/247c/data.db` inside BB's data directory. The file is not encrypted.
  Anyone who can use your account on this computer can read it.
- The AI models you choose in BB see the text they work with: source messages,
  task history, chats and up to three saved notes that match the task. They run
  through your own provider accounts. The `relatedNotes` setting keeps notes from
  other tasks out of a chat.
- 247C keeps and searches only the chats that belong to its tasks. The built-in
  file editor reads and saves the files you open in it.

**Your sources**

- Every source is optional. Nothing is read until you configure an account.
  Hourly checks and Automatic work are off by default ([settings.ts](settings.ts)).
- Gmail, Slack, Jira and Google Calendar are read through the connectors of your
  own Claude account. The collector can call only a fixed list of read operations,
  and the code refuses any other call: see `READ_TOOLS` and `connectCalendar` in
  [source-connectors.ts](source-connectors.ts).
- To reach those connectors, 247C reads the saved Claude login on this computer,
  from Keychain on macOS. The access token goes only to `api.anthropic.com` and
  `mcp-proxy.anthropic.com`, and never to a model. The plugin itself contacts no
  other address.
- The collector has no built-in access to Teams, Outlook or ClickUp. They need a
  local script of your own. An optional calendar script or knowledge tool starts
  only if you set its path.

**Your agents**

- A worker runs in an ordinary BB chat, with the account, tools and permissions
  you chose. It is told to show the result itself and to ask before it sends,
  changes or publishes anything outside
  ([automation-prompts.ts](automation-prompts.ts)).
- That is an instruction, not a lock. 247C does not intercept the tools an agent
  already has. If an agent must never send mail, take that permission away in the
  provider's own settings.
- After you finish a chat, a separate recorder writes down what was decided. It
  uses a model from another family when one is available
  ([recorder.ts](recorder.ts)). Every fact needs a quote that appears word for word
  in the saved chat, and anything recorded as your instruction must be your own
  words. Otherwise the code refuses the record ([conversation.ts](conversation.ts)).
- Proposed task changes wait until you accept them. If you turn on Automatic
  work, they are accepted automatically, except reported time.

**What it cannot promise**

- An agent can be wrong. A quote proves that something was said, not that it is
  true. Open the source before you act on a result.
- BB runs plugins with full trust: 247C has the same rights on your computer as BB
  itself. Read the code, or ask an agent you trust to review it, before you install
  or update. 247C never updates itself.
- This is a personal open-source project under the [MIT license](LICENSE), without
  a warranty.

**Check the addresses yourself**

This command lists every web address written in the code the plugin runs. Start it
in a downloaded copy of the repository:

```sh
git grep -ohE "https?://[a-z.-]+" -- '*.ts' '*.tsx' ':!*test*' | sort -u
```

It prints three lines:

```text
https://api.anthropic.com
https://developers.google.com
https://mcp-proxy.anthropic.com
```

- `api.anthropic.com` gives the list of connectors in your Claude account.
- `mcp-proxy.anthropic.com` passes the read requests to Gmail, Slack, Jira and
  Google Calendar.
- `developers.google.com` is a documentation link in a comment. The plugin never
  opens it.

Any other server named in the code would be listed here. Tests are left out, because
their addresses are only samples. An address assembled from pieces would not show
up, so this is a quick check, not a proof.

`bb plugin disable 247c` stops the plugin. `bb plugin remove 247c` also deletes its
database and settings, so make a [backup](docs/recovery.md) first if you need them.

## Install on another computer

Requires BB ≥ 0.43.4 with Plugin SDK ≥ 0.5.9 and a login for your chosen model provider. Installation and startup are verified on macOS; Windows uses Ubuntu/WSL. Configure and verify source integrations and backups on each computer.

The repository is public, so installing it does not need a GitHub account.

```sh
bb plugin install git:https://github.com/kreodont/bb-plugin-247c.git@main
```

The package includes source code and a ready build. It contains no author tasks, history, accounts or personal settings. **247C** appears in the sidebar with an empty database. Configure Gmail, Slack, Jira and calendar access separately; tasks, dossiers and conversations work without those integrations. The interface and public documentation are in English. Existing task content and conversations retain their original language.

Saved source exports and check snapshots use lossless compression. Existing
history is converted in the background and database space is reclaimed when
checks and reviews are idle. Task records, evidence and recovery remain available;
optional source retention retires old unreferenced payloads while preserving pending proposals, unread intervals, cited evidence and the incremental baseline. Retention is disabled until scheduled explicitly. See [storage compatibility](docs/releases.md).

For large task histories, the source analyst gets a searchable index of
closed tasks and can read their saved details locally. Extra snapshot pages
must be read before the check can finish. [Source checks](docs/sources.md#missed-update-checks)
resume from each source's last successful checkpoint.

**Automatic work** can accept new incoming changes, start task chats and apply session reviews while leaving reported time for your confirmation. Accepting **Done** from a source update also finishes an idle work chat and saves its session for review; active work is left to finish first. **Finish session** asks the recorder to choose done or pending. **Finish without time** performs the same review with an explicit 0 reported minutes for that session, preserving existing time and the day plan. Enable the mode under **System → Automatic work** after selecting your work account and model. See [Automatic task work](docs/automatic-work.md).

## The panel

The panel has four places and one search field.

- **Tasks** shows everything in one list. **Needs you** comes first: session time to confirm, changes to review, chats where the agent has answered, and anything that failed. Below it are the tasks an agent is working on, open tasks, tasks **Waiting for someone** with the reason, the number of days and the time left until the next check, and closed tasks. Each open task has one row.
- **Day** shows reported time. A strip gives the total for every day of the week. Choose a day to edit its entries, or **Week** for totals by task.
- **Updates** shows when mail, messages, issues and the calendar were last checked, and turns red when a check fails. Open it for coverage, history and a manual check.
- **System** (the gear) holds what runs behind the tasks: automatic work, checks of long waits, backlog review, notes and UX recording. Each row shows its current state.

**Find a task, chat or note** searches tasks, conversations, dossier history and notes together, from any page. **New task** is available on every page too. Links that earlier versions created to Proposals, Failed reviews, Updates and other pages still open the matching place.

The orange number beside **247C** in the sidebar counts decisions waiting for you and opens **Tasks**. It also works with Enter or Space when focused. The panel options menu remains available to its right.

A task opens as one page in reading order: actions, links to its sources, changes waiting for your decision, where things stand, its chats and its history. **Open chat** or **New chat** stays visible while you scroll, with **Review changes** when something waits for a decision and **Open review** while a recorder is running. Chat buttons go directly to the native BB thread. **Details** beside a chat shows its review, the saved dialogue and recovery actions.

In BB's icon-rail layout, enable **Show plugin links above chats** in 247C settings to restore text shortcuts above the chat list. The shortcuts follow the visible plugin panels and their order in **Customize rail**. The 247C row also shows proposal and task counts, reported time, and review/source warnings. This preference defaults to off and is preserved in the installation's local settings patch.

A task with an open chat shows when that chat was opened. The pulse under **Working now** means that an agent is running; an open chat by itself does not.

- [Source updater health warnings](skills/updater-health.md)
- [Local OpenKnowledge export and search](skills/knowledge-search.md)
- [Local configuration and update patches](docs/local-configuration.md)
- [Source configuration](docs/sources.md)
- [Setup-agent guide and local read permissions](docs/setup-agent.md)
- [Windows installation with WSL2](docs/windows.md)
- [Backups, Google Drive and recovery](docs/recovery.md)
- [Storage retention and daily maintenance](docs/storage-retention.md)
- [License (MIT)](LICENSE)
- [Third-party notices](THIRD_PARTY_NOTICES.md)

To update an installation tracking `main`, run `bb plugin update 247c`. The local settings patch is automatically reapplied when the updated plugin loads. Make a backup before changing versions. Each release tag identifies one immutable code version.

Use `bb plugin source 247c --json` to confirm the installed commit. A `path:`
installation loads that folder directly and does not track GitHub updates.
Keep development in a separate Git checkout and install published builds from
the managed Git source. See [release and recovery checks](docs/releases.md).

If an accepted next step has been completed or canceled, a review can propose clearing it based on a result or decision in the conversation, even while the overall task remains open. Assigning a new next step requires an explicit user instruction. All proposed changes require acceptance.

After an error, **Retry review** first revalidates saved responses from the same session against the current rules. A response can be recovered without new generation only when the transcript and accepted dossier are unchanged. Previously proposed or rejected responses are not reused. The result still awaits your acceptance. If no suitable response exists, or you explicitly selected a model, a new review starts.

**ZSH** in the chat header opens BB's terminal panel in that thread's workspace. It starts a login zsh on the thread's machine and reuses the same 247C terminal on subsequent clicks. Closing the terminal tab ends that terminal; the next click starts a new one. The machine needs zsh, and older BB clients without the terminal-panel API show an update message.

**247C: Switch task** in BB's command palette (default shortcut Cmd+Shift+K, rebindable in BB) opens a task switcher. Open chats are listed first, most recently updated on top, followed by other open tasks. Type to filter by title or customer; arrow keys and Enter open the chat, and a task without one gets a new chat.

Open tasks are ordered by priority, then by their last accepted change. Waiting and closed tasks are ordered by their last accepted change. Pending proposals and time entries do not affect the order.

Installation-specific project IDs, model preferences, collector paths and planner
references can be kept in a [local settings patch](docs/local-settings.md). The
plugin reapplies it when loading after an update; actual values stay outside Git.

## Day planning and time

Open **Day** to see and edit **Reported** time for each task and meeting. **Details** on an entry adds the work summary, **Planned** time, measured agent time, the plan for the day and its history. Planned time is your intention; actual time sums completed agent runs linked to the task, including parallel agents. Reported time is an editable work-report value. Enter manual time as `10m`, `3h`, `1h 20m` or `1:20`; a blank field differs from an explicit zero. Edits save after a short pause, on Enter, or when you leave the field or the page. The task title opens the task; **Back to time** returns to the selected date. Type in **Add a task to this day** to add an entry.

Hourly updates also reconcile the day plan. Work on an existing task outside the plan adds an entry with planned = 0; existing planned values are preserved. Measurement starts with the day tracking is first enabled, including work already completed that day, and catches up after restarts. **Refresh agent time** runs the same check immediately. No empty plan or new task is created merely to represent a chat.

Actual uses BB start/completion receipts, subtracts recorded provider approval/question waits, and splits runs at local midnight. Idle chat gaps and unfinished runs are excluded; unfinished work appears after completion. Parallel agents are added, so actual is agent runtime rather than elapsed human working time. Only explicitly linked task threads and their descendants count. Missing telemetry stays unknown; source-analysis chats and unrelated conversations are excluded. Provider workflow agents count when BB supplies per-agent start and duration receipts; cached work is excluded.

Automatic reported values are clearly labeled **estimate · review**, with a rationale. The hourly analyst proposes minutes from the volume, complexity and type of work, including the user's likely reading, understanding and checking of the results. These estimates are independent of agent runtime: there is no multiplier, ratio floor or ceiling. Measurements leave reported blank until there is enough work evidence for an estimate and never rescale existing estimates. Estimates are drafts for review, never measurements of the user's hours. **Confirm reported** or a manual edit locks the value; later updates preserve it, including zero and blank. **Request AI estimate** clears a manual override and makes the entry eligible for the next hourly review. Manual reported time has no ratio limit or excess warning. Previously saved estimates and their history remain readable; eligible estimates can be revised by the analyst under the new rules.

The week strip shows reported totals by day. **Week** lists reported time by task, with a repeated meeting on one line. Planned and agent time totals are under **Planning, calendar and agent time**. Reports flag automatic estimates so they can be reviewed before external use. Weeks start Monday; dates use the configured planning time zone. You can edit past dates and closed tasks. **Done for this day** marks only the daily step. **Continue on another day** preserves original time and creates a continuation with blank values. **Remove from day** excludes planned and reported time from day, week and task totals. Saved manual reported values and history remain available through **Show removed**; **Restore to day** includes those values again. Measured actual time remains in reports. Entry details include a history of measured updates, estimates and manual corrections.

Each reported entry has a short **Work summary** in English. Edit it under the entry's **Details**; it saves automatically and does not change minutes. Session reviews propose a concise description of completed work separately from the time-estimate rationale, and accepting the time part adds that description to the day. Later minute corrections preserve it. Meetings default to a neutral label based on their calendar title, without inventing discussion outcomes. Older entries without a saved description remain editable; planned steps are never presented as completed work. Continuing on another day starts with a blank description.

The assistant records manual time only from an explicit instruction, such as “Set this task's reported time for September 10 to 20 minutes” or “Add another 5 minutes.” Measurement and labeled estimates have separate automatic paths. The time journal does not change dossier revisions or make task proposals stale.

During **Check for updates**, a script independently reads the work Google Calendar selected by `sources.calendarId`. It imports meetings from the Monday of the selected week through seven days after the selected date. **Check calendar** is also available under **Planning, calendar and agent time** on a day and on the **Sources** page. Import uses the connected configured calendar without running a model. All-day events, focus time, out-of-office events and declined invitations do not receive automatic hours.

A meeting's planned time defaults to its calendar duration. After it ends, reported time automatically equals planned time. Actual always equals reported, including manual corrections and zero attendance. Planned and reported fields can be edited independently; calendar updates preserve manual overrides. **Did not attend** sets reported time to zero. **Planned from calendar** and **Automatic reported time** restore the respective field's automatic calculation. If a meeting moves, manually reported time retains its original date, which can be edited separately. Cancellation removes automatic hours while preserving manual reports and history. Connection errors preserve existing meetings.

Enable the local `reportMeetingsWhenPlanned` setting to fill automatic meeting reported time from planned time immediately, including upcoming meetings. Duration changes keep automatic values aligned; manual reported corrections, including zero and blank, remain authoritative. The default waits until the meeting ends.

[Time journal rules and assistant tools](skills/day-planning.md).

## Gmail, Slack and Jira updates

Open **Updates**, then click **Check for updates** to start immediately with the saved analysis settings. Progress appears on the same page; repeated clicks do not start a second check. Each source resumes from the exact time of its last complete run. As with scheduled checks, unchanged documents are reused and the model is skipped when there is no new source or day-plan work to analyze.

Successful check chats archive automatically after the final response. Their results, proposals and chat links remain available in **Sources → Check history**. Incomplete checks and failures remain visible. Chats with a new user message after completion, or chats manually restored from the archive, remain under manual control. Cleanup also resumes after BB restarts.

Use **Custom check…** to choose an analysis model in BB's native composer, add instructions or enable **Set a start date** for a different interval. On a fresh installation, complete one custom check to save the account and workspace for future one-click checks. A first run covers the last 24 hours unless a start date is selected.

Since 0.2.16, a script collects changes, full threads and Jira comments in parallel through configured connectors, using the saved login for the configured Claude profile on the BB server. Collection does not run a corporate model or consume its generation quota. The panel shows threads read and elapsed time. The selected model then receives the exported data and task snapshot, analyzes them and prepares proposals. Quotes are checked against the script's saved responses.

Since 0.2.17, export pages are limited to 24 KB including JSON so models receive complete pages. Proposals are saved in batches. Invalid task IDs and quotes are listed in the response, and completing the check requires a separate explicit submission. Missing proposals from a completed run can be recovered from saved analysis without new generation; they still await approval in the panel.

An orange badge beside **247C** in the sidebar counts pending session and source proposals. It appears first, followed by the open task count and today's reported time, so the notification stays visible in BB's narrow sidebar indicator. It updates automatically and disappears at zero. Counts above 9 display `9+`, with the exact number in the tooltip. BB hides extra sidebar indicators on compact screens; the same count is at the top of **Tasks**.

**Needs you** brings together new tasks, source updates and session outcomes, including proposals that do not have a task yet. A finished session usually needs one answer: check the minutes and choose **Confirm**, or settle all of them with **Confirm all**. Other changes show which fields they touch. **Accept** or **Create** applies one of them, **Accept all** applies every change that is ready, and the arrow opens the full card with facts, quotes, before and after values, **Reject** and a checkbox for each part. The list respects parts and minutes you changed in a card, also after you close it. A new task is created only after acceptance. Stale proposals need individual attention. When a task has several alternatives, **Accept all** leaves them for you. One failed acceptance does not undo successful ones, and each result is retained.

After fully accepting a session proposal in the chat modal, the modal closes and focus returns to the chat. Partial acceptance keeps remaining changes open for review. On the standalone proposal page, **Changes accepted** offers **Choose next task**, **Open chat** for the same task and **All tasks**, with expandable accepted details. Saved receipts can also be reopened from the chat.

Accepted work stays in the same list, in the section that matches its new status. A task that was completed moves to **Closed**, which shows how many tasks closed in the last 24 hours. Opening a chat from a closed task keeps its status.

The task page shows the same decisions with Before/After fields, facts, verbatim quotes and links. **Create task from proposal** creates a new task. All fields and records are selected by default. Accepting an update saves the selected fields and records with a single receipt; the task's history supports undoing fields.

Source statuses are independent. Errors, incomplete pagination or unread linked threads preserve the previous interval. Even the first failed run retains its start when retried days later. The interval end is fixed at the run's start. A manual date later than the previous checkpoint does not close the unchecked gap. Repeated findings are deduplicated by message. A new check can replace a stale proposal after the dossier changes.

The **Check sources on the configured hourly schedule** setting runs checks every day, including weekends, while BB is running. The inclusive hour window and IANA time zone are local settings; daylight saving time follows that zone. It uses the account, model and reasoning level from the last successful check. The workspace follows **Thread project** when configured; otherwise it uses the saved workspace. If a check is still running, that scheduled start is skipped; the next run resumes from saved checkpoints. Proposals continue to require acceptance.

Collection starts only on request or through the enabled schedule. It does not modify email, messages or Jira. [Tools, intervals and limits](skills/source-sync.md).

Configured [local collectors](docs/local-source-collector.md) can also submit
Teams, Outlook and ClickUp findings into the same list of decisions. Their saved
receipts substantiate quotes, and users review changes before applying them.
The time page can use an external calendar reader and run an existing planner
through **Create day plan**; see the [setup guide](docs/setup-agent.md).

## Getting started

A durable task retains context, accepted results, its next step and history across BB work sessions. Work happens in ordinary BB threads with your chosen model. Set **Thread project** in plugin settings to group all new work conversations, review discussions, recorders, verification threads and source checks in one BB project using its default local folder. The composer opens in that project. Existing threads keep their original project. See the [setup-agent guide](docs/setup-agent.md#project-for-247c-threads) for configuration and recovery.

Open **247C** in BB's sidebar. Create a task and add its initial context. The dossier can hold observations, decisions, constraints and an explicitly agreed next step. Set priority with one of four buttons, ordered green, yellow, orange, red: neither urgent nor important, important only, urgent only, or both. Each click saves both values together. The current choice has a checkmark and outline; an unknown priority stays unclassified until you choose a button.

BB's own back and forward buttons follow the pages you open in the panel, including search results. Before a button in the panel leaves a day, pending time and day-setting edits are saved; a validation error or conflicting edit keeps the page open for correction.

For a quick time entry, use **Open task** in a linked thread, choose a date under **Time** (today by default), then click **Log time**. The day opens at that task with its Reported field focused. If the task is missing from that day, this action adds it with planned = 0 and leaves reported blank. Existing time is preserved. **Return to thread** stays visible at the top of the task and day plan, saves pending time and day settings, and returns directly to the originating conversation. The return destination travels with the link, so different tabs and conversations keep their own destination. Opening a task from a day plan also retains that date when logging time.

The links below the task actions open the original Gmail message, Slack message or Jira issue in a new tab. The primary source comes first, followed by the latest ones. Repeated URLs appear once; **All N sources** opens the full list. Saved source links also appear on existing tasks, without a new check or approval. Pending or rejected suggestions do not add links.

Click **Source** beside **Open task** in any linked thread to open the task's primary source directly. The tooltip identifies the service and URL; compact headers show an external-link icon. The optional **Primary source** field on the new-task form, or `primarySourceUrl` in `c247_create`, saves the originating message, issue or document. Tasks created by accepting source proposals pin their first accepted original source. Existing tasks use the first original source, or their earliest accepted source when no original source is available. Open the full list and use **Make primary** beside another accepted link to change the shortcut. The choice persists across updates and backups, appears first, and refreshes in linked work and review threads. Choosing or opening a source does not change task revisions, approve proposals, record time or run a model. Tasks without a source show no shortcut.

Records from an earlier import also expose their saved ClickUp source fields here, including workspace-specific URLs and explicitly listed related tickets. A ClickUp URL kept only in imported notes appears when its ticket ID matches the task title. This derives links from the existing migration context without changing task records, priorities or revisions.

A colored dot marks a task whose priority is set: red for urgent and important, orange for urgent and less important, yellow for important without urgency, and green for neither. A task without a chosen priority has no dot.

Choose an available provider and model in the native composer when starting a conversation. A review discussion uses the original session's account and model, which you can change in the composer before sending.

In Threads, the work conversation is named **247C · task title**, making its dossier easy to identify. Manually edited thread titles are preserved. Click **Open task** in the thread header to return to its dossier at any time, including during work and after completion. This button also appears on linked review and verification threads. On narrow screens it becomes a target icon with the same tooltip. Opening the task does not finish the session or accept changes. The header also shows a clickable **Reported today** value for the linked task across all its sessions, using the day plan's configured time zone. Click the value to set the day's reported total in a small editor without leaving the thread. Opening or canceling the editor does not create an entry. Saving a missing entry adds it with planned = 0; existing planned values are preserved. The adjacent arrow opens today's time at that task, adding a missing row with planned = 0 and reported left blank. **Return to thread** leads back to the originating conversation. Concurrent edits are reported instead of overwritten. It refreshes after time edits, on reconnect and when returning to the window. Blank time is shown as an em dash, explicit zero as **0m**, and unconfirmed AI values carry an **estimate** label. A failed refresh shows **unavailable** instead of presenting stale time as current.

Click **Proposal** beside **Open task** to open the proposal from that exact session, with **Return to thread** available at the top. The shortcut appears when the session has a proposal, follows the remaining parts after a partial review or a refreshed draft, and still opens the decision after acceptance or rejection. It updates automatically when the review finishes and uses a checklist icon on narrow screens. Opening it does not run an agent or accept changes.

**New chat** creates an empty BB thread with your saved work account and model and opens it; write the first message there. To choose another account, model or workspace first, use **New chat with options** beside **Chats** on the task page. No acceptance criteria are required. The assistant receives the dossier and responds normally. You can keep talking between responses and after pauses, without a conversation time limit.

A failed conversation review shows a notification anywhere in BB, a red **!** beside 247C and **Review failed** on the affected task and thread. Unresolved failures stay at the top of **Tasks** under **Needs repair**, including failures before a recorder thread was created, with **Retry review** and **Details**. The popup stays away while that list is on screen, and dismissing it keeps the persistent indicators. Repeated failures after a retry notify again; successful recovery clears the warning. Alerts survive reloads and disconnections. Closed tasks keep old failures beside their chats; explicit review discussions on closed tasks still notify.

A failed background read of BB's chat status leaves the conversation open and retries automatically. If an earlier error already blocked an unfinished conversation, use **Open task → Chats → Details → Resume chat**. This checks that the original chat is available and re-enables it with its existing context. It does not send a message or create another agent. Cancelled sessions and finished, frozen conversations cannot be resumed; finished conversations use **Retry review** or **Discuss review**.

When you say you replied, sent a message or posted a comment, the work agent should re-read that conversation through available read-only access. It checks the actual sender, destination, timestamp and body against the agreed answer, then cites the source and flags substantive mistakes or missing information. Drafts, quoted text and copied answers do not prove delivery. Missing access or missing messages remain explicitly unverified. This policy never authorizes sending or editing a reply. It applies to work-agent configuration, including existing chats when BB next starts or resumes their provider session; source analysts and snapshot-only reviewers retain their own restrictions.

When finished, click **Finish session** on the right side of the 247C work thread header or in the chat's details on the task page, beside **Open task**. On narrow screens the finish button becomes a checkmark. After completion, **Open task** remains available. Finishing stops the current response, closes the chat to new messages and saves the full text conversation, including answers to BB questions. A separate session prepares dossier and knowledge records.

While the recorder is running, **Open review** in the original work chat opens its current review chat directly. Before that chat is ready, the disabled button says **Starting review…**. Automatic repairs and retries update the destination; the link is checked again when clicked. Once review finishes, **Proposal** opens the prepared changes, or **Review failed** opens a failed attempt. Opening the review does not send a message or start another agent.

**Proposal** opens a modal over the current chat. Review the same fields, records,
quotes and time estimates, then accept or reject all changes or selected parts.
Partial decisions keep the remaining proposal in the modal; full acceptance
closes it automatically and restores focus to the chat. **Back to chat**, Escape or the close
button dismisses the modal without making a decision. Saving temporarily disables
dismissal and repeat submissions, and errors remain visible for retry. **Discuss
review** opens the discussion composer in the modal; only sending a message starts
the discussion. **Open full page** keeps the existing standalone view available.

If BB reports `HTTP 502: Runtime shutting down` while stopping the original chat, 247C retries that stop at most twice, after brief delays. It confirms that the chat has settled before saving the transcript and starting one recorder. This recovery does not resend messages, change the selected review model or repeat model work. Other errors and persistent shutdown failures still produce the review-failure notification. An uncertain recorder launch is never automatically repeated.

The review model is selected automatically from those available in BB: Codex Sol after any Claude model (Sonnet, Opus or Fable), and personal Sonnet after Codex. Spark, Luna, Haiku, mini/nano and unknown models are excluded, including as fallbacks or prior manual choices. Selection uses the model active when the conversation finishes; changing an account, alias or context window does not count as changing the model. Sol and Sonnet remain preferred on retries, even when that uses the worker's model family. Terra is the first fallback, followed by Fable, Opus or Astra. Models outside this explicit list are never substituted automatically. Reasoning is set to low when supported. The selected model appears in the chat's details and the selection reason in the task log.

Automatic selection uses personal Claude and Codex. A corporate account may review only a corporate conversation. Provider-specific eligibility rules can exclude models listed in a catalog. Failure to load one catalog does not prevent choosing from another. If no model is available, the conversation stays open so you can retry finishing after access is restored. A catalog listing does not guarantee available account quota.

A session decision shows changed fields, new records, quotes and knowledge. All parts are selected by default: **Accept changes** saves the whole proposal in one operation. Uncheck parts to accept or reject only the selected fields, individual records or knowledge notes. Unchecked parts remain pending in a separate proposal based on the resulting dossier revision. **Reject** leaves permanent records unchanged. If a review fails or the dossier changes, **Retry review** uses the saved conversation and current dossier. JSON, citation and proposal structure errors can trigger up to two automatic repair attempts with precise feedback and the same transcript snapshot. The repair count is configurable; zero disables repairs. Repairs do not extend the overall review deadline. Access or storage errors, cancellation and dossier changes do not trigger automatic repairs. After an error, another available option is preferred: Sol → Sonnet or Sonnet → Sol.

A stale dossier proposal can be recovered in its card: **Refresh proposal** handles a priority-only change without a model call; **Review current task** lets you reconcile selected parts with the latest task. Both prepare a new pending proposal for separate acceptance and preserve the original in history. See [partial review and conflict recovery](docs/partial-review.md).

**Waiting for response** is a light-blue status for unfinished tasks awaiting a reply. Use the button at the top of the task; **Resume task** returns it to Open. Waiting tasks have their own section, retain urgency and importance, and remain available to chats, updates and day planning. Switching between Open and Waiting leaves the current chat running. Agents can propose the transition with evidence; only accepting a proposal applies it.

Use the clock on a waiting task or **Schedule check** on its page to choose a date and time in the planning time zone. At that time 247C reopens the task and asks a worker to check the latest dossier and relevant sources, explain what changed and identify what is still missing. It reuses an open work chat or creates one with the saved chat defaults. Use the same control to reschedule or cancel. Leaving Waiting clears the schedule.

**System → Check long waits** adds a default check for each waiting period. The first 09:00 after a full calendar month is used. Already overdue tasks get the next 09:00 when you enable the option. A custom date takes priority. Canceling skips the rest of that waiting period. This setting is off on new installations. [Scheduled checks](docs/automatic-work.md#scheduled-checks-for-waiting-tasks) share the worker limit and run independently of automatic approvals.

The recorder receives the 247C workflow, priorities, dossier and session list. It can propose **title, status, urgency, importance, summary, next step, questions, blockers, artifacts and knowledge**. Title and priority changes require a user decision; archiving and reopening also require an explicit decision in the conversation. For example, “reduce urgency and importance, but keep the task open” produces two separate **Yes → No** changes while keeping the task open. Mentioning priority only in the summary does not change its fields. Manual priority edits advance the dossier revision, so an old proposal cannot overwrite the new choice. Any accepted fields, including title and priority, can be reversed through a compensating proposal in history.

**Discuss review** is available beside a proposal and in a finished chat's details. It opens the composer for a new linked conversation. Send a clarification; the assistant receives the original transcript, previous review and current dossier. After the discussion ends, the new review considers both conversations, later corrections and the actual authors of quoted messages. An unaccepted earlier proposal is replaced only after a valid new one is ready; cancellation or failure preserves it. The proposal cannot be accepted while its discussion is open. A closed task can be discussed without reopening it. Accepting the revised results also archives finished source conversations in that chain. A review superseded by a later discussion cannot be retried; retry the latest review to preserve corrections.

Resolving a session review with at least one accepted part automatically archives its thread in Threads, even while the task stays open. The conversation remains accessible from task history; continue working in a new session from the dossier. This also applies to previously accepted sessions. Temporary archival failures are retried in the background. If you manually restore a successfully archived thread, subsequent updates to an open task do not hide it again.

When the whole task is complete, the review proposes **Task status: Open → Done** with supporting evidence. **Accept and complete task** saves records, knowledge and status together; the same proposal may clear a completed next step. Ending a conversation or completing one stage does not by itself complete the task. The review considers later corrections and outstanding required actions. If completion is supported by the assistant's reported recheck, the quote and author make that attribution visible for your review.

Task status stays unchanged until acceptance. Any failure rolls back the entire operation, including status. Repeated acceptance does not apply changes twice. Finish any other open work session first. After acceptance, find the task under **Closed**; **Past changes → Propose undoing completion and changes** prepares restoration of its previous status and fields while preserving historical facts and knowledge.

Completing or archiving a task archives all its finished work and review chats, including earlier sessions. An open discussion of a closed task remains in Threads until it ends. Transcripts and 247C history links are preserved. This works for proposal acceptance and manual status changes. The plugin also handles tasks closed before an update and retries temporary archival failures. Reopening a task does not resume old sessions; start a new conversation.

**System → Notes** stores accepted conversation knowledge and imported Markdown documents. Search full text, titles, tags and paths. Use **Read in full** to expand large documents. Conversation records link to their dossier and source thread; documents link to the original file on the appropriate computer. Assistants search with `c247_knowledge` and paginate with `nextOffset`.

A new work chat also starts with up to three saved notes that share rare words with its task, usually from other tasks. This way a lesson from one task can prevent the same mistake in the next. The choice is a local word comparison without a model, so a note may not apply; the agent is asked to check the source and to name a note that changed its answer. Turn this off with **Give work chats related saved notes** in the plugin settings.

When explicitly requested, documents can be copied through the `importKnowledge` RPC. Full text is preserved with its source path, modification time and SHA-256. Reimporting the same path updates its copy without duplicates. Later source-file changes do not sync automatically. Import creates no tasks or sessions and does not approve conversation proposals. [Import format and verification](skills/knowledge-import.md).

## Full-text task and conversation search

**Find a task, chat or note** searches all tasks, including closed and archived
ones, current accepted fields, the complete dossier history, work-chat messages,
reviewer outputs and saved notes. Results appear while you type. Every matching
task has one row, with its mentions in chats and history folded under it. Tasks
that only mention the words come next, then notes. An excerpt opens the matching
message. Use the arrow keys to move through results, **Enter** to open the first
one and **Esc** to clear the field.

In a 247C chat, **Command+F** on macOS or **Ctrl+F** on Windows/Linux opens
**Find in thread**. It searches your messages and assistant replies, including
older messages outside the visible history. It matches literal text without
regard to case, even across bold text, inline code and link labels.
Results show one excerpt per matching message, newest first.
Click a result or use **Enter** and **Shift+Enter** to move between messages.
**Esc** closes Find. In an embedded conversation, choosing a message opens
the thread at that message.

Use **Command+Shift+F** or **Ctrl+Shift+F** in a chat for **Search all 247C**.
On 247C pages outside the chat, **Command+F** or **Ctrl+F** opens that global
search directly. Selected text becomes the query, up to 300 characters.
Global search opened from a thread includes **Return to thread**. The
shortcuts apply to chats created by 247C or in its configured **Thread
project**. Other chats, modal dialogs, terminals, browsers and file editors
keep their own Find behavior.

Global search uses a local SQLite FTS5 index. Both searches run without
starting a model or using provider tokens.
Words are combined with AND. An ordinary word also matches longer words that
start with it and its own other forms: Russian endings and English plurals. The
Russian letters е and ё count as the same letter. Quoted phrases and identifiers
such as `BK-812` remain exact. This is a word search, not semantic search.

Existing accepted records and saved conversations are indexed in the background.
Bound BB chats are paged independently of review-size limits. Persistent cursors
resume interrupted indexing, active chats refresh automatically, and events queue
finished chats for another read. The page shows indexing progress and unreadable
chats instead of claiming complete coverage; **Retry indexing** retries failures.
Chats explicitly reported as missing by BB are excluded from coverage totals and
do not produce warnings or repeated retries. Temporary read errors remain visible.
Saved conversation text remains searchable when its original chat is unavailable.
Review outputs remain discussion history and do not become accepted task fields.

The derived index lives in the local plugin database. It does not read pinned
files, attachments, arbitrary workspace files, tool arguments/results, or the full
source-export archive. Reviewer snapshot prompts and agent-only context are
excluded. The plugin does not log search queries or result text, and the current
query stays only in window memory, outside routes and UX recording payloads.

## Navigation and local UX recording

**Pinned files** is available in every thread header and the 247C page header.
Pin an existing file by absolute path (or `~/...`) and give it an optional name.
When BB runs in WSL, Windows paths such as `C:\Users\example\notes.json` are
converted with `wslpath` using that installation's mount configuration. You can
also enter the Linux path directly. Pinning does not read the target file.
In a thread, click a shortcut to open BB's side-panel preview; enable the installed **File
Editor** plugin to edit supported files there. Unpinning removes only the
shortcut. 247C never opens, reads, copies, indexes or attaches the target file.
Names, paths and the owning machine ID are stored only in the installation's
`pinned-files.local.json`, outside task data and exported settings. The list
survives updates but is excluded from 247C backups, source exports and UX
recording. Configure shortcuts separately on each computer. The 247C page manages the
list; opening requires a thread with a workspace on the file’s machine.

**New chat** on a task creates an empty native BB thread in the configured project and opens it immediately, using the saved work account and model (or BB project defaults). Write the first message in that thread; no starter message or task action is sent on your behalf. The task binding and instructions survive restarts, and the assistant reads the accepted dossier before task work. **Open chat** continues an existing active task conversation without starting a session. A day entry has the same shortcut under **Details**; it saves pending time edits before navigating and keeps the draft visible if saving fails.

**System → UX recording** (also available in the plugin's settings) provides a local, optional usability recorder. It is off by default. **Start continuous recording** records until an explicit pause, across plugin updates and BB restarts. Existing timed studies keep their original deadline until you explicitly start continuous recording. Recording runs without a floating banner. Status, last saved time and **Something feels awkward** feedback are available on the recording page. Pause requires confirmation on the recording page. Control and recovery history shows when recording was started, paused, cleared or interrupted by storage errors. **Delete recording** stops recording and clears raw events and daily counts.

The recorder stores page types, predefined action identifiers, click/scroll coordinates, viewport dimensions, UI build, sparse pointer positions (at most once per second), focus changes and selected action outcomes/durations. It records only 247C surfaces and its own controls in linked threads. It does not capture chat text, task titles, raw task/thread IDs, field values, keystrokes, screenshots, DOM snapshots or external URLs. Only a deliberately submitted feedback comment contains free text. Browsers declaring WebDriver automation are excluded. No model is invoked and no analytics service is contacted.

State and bounded JSONL chunks live beside the plugin database in `ux-recording/`, separately from task records and source exports. Files are private to the local account (directory 0700, files 0600). Each chunk is at most 512 KB; raw logs rotate oldest first at 16 MB instead of stopping. Events expire within seven days, with the oldest partial hour removed early. Anonymous daily counts (actions, outcomes and errors, without coordinates, client IDs or feedback text) survive rotation for up to 90 days. Cleanup runs at startup and at least once per minute while running; a closed BB cannot record or clean up. The UI reports the last successful save. Temporary storage failures retry automatically without resetting opt-in. A bounded browser-session buffer retries recent events after frontend reload, with the same batch ID. New batches carry the actual plugin version and compatible older clients remain accepted after updates. Repeated focus changes are coalesced, and clicks and outcomes are shown separately from pointer and focus samples. Recording never blocks task operations. Long outages or a browser crash can still lose buffered samples; this is diagnostic sampling, not a complete session replay.

The report summarizes common actions, page transitions, operation outcomes, rapid repeat clicks and marked moments. It keeps browser sessions separate and preserves the UI build to compare later changes. Repeated clicks and pauses need interpretation; neither cursor position nor time on a page proves user attention or frustration. Raw coordinates are retained for targeted inspection, not displayed as a heatmap. Reports are read locally on demand; there is no scheduled agent analysis.

## Stored data

- Tasks, statuses and separate importance and urgency classifications.
- Immutable facts with sources; accepted summary, next step, questions, blockers and artifacts.
- Evidence-backed proposals tied to an exact base revision. Stale changes cannot be applied; repeated acceptance does not duplicate effects.
- Application receipts and undo through new proposals. Original drafts, exact selected subsets and decisions remain in history. See [partial review behavior](docs/partial-review.md).
- Frozen finished transcripts, proposed records with exact quotes, and accepted knowledge with provenance.
- For legacy sessions with acceptance criteria: criteria, observed files with SHA-256 and independent review findings.

BB manages the plugin's own SQLite database. The original dossier kernel was ported from the 247C project; provenance is recorded in `core/UPSTREAM.json`. Installation does not automatically import BB projects, an older 247C database or chats, and does not start agents.

## Boundaries and compatibility

Reviews read the entire text conversation, not just the final response. BB pagination is followed to the beginning without silent truncation. A review supports up to 512 KiB of text and 4,000 messages. Attachment contents and command execution are not independently verified; proposals disclose attachment presence. A conversation citation establishes the source of a claim, not the truth of every assistant statement.

In work conversations, a new next step requires an explicit user instruction. Source checks may propose a translated request from email, Slack or Jira, retaining its external provenance and original quote for human acceptance. Task completion may also clear a fulfilled step using the same completion evidence. Summaries may paraphrase cited facts; word overlap is not used as a semantic check. The user reviews meaning and caveats before acceptance. Each new record requires real quotes, and proposals can be saved only against the current dossier revision. Accepted facts are immutable. Undo creates a compensating proposal and preserves historical conversation records and knowledge.

A new conversation needs only the selected available provider: Codex, Claude Code or corporate Claude. The configurable 1–60 minute limit, default 20, applies to reviews rather than conversations. Each model run uses the chosen provider's quota. Legacy sessions created with acceptance criteria continue their independent verification workflow using another model family; their data and proposals remain compatible.

Open conversations survive plugin reloads. If a reload interrupts a review, **Retry review** processes the saved transcript. Canceling a session stops it without preparing updates; it does not undo actions performed in the work chat.

Plugin tools and instructions define a workflow, not isolation from an agent with full computer access. Approval governs 247C records. The plugin does not automatically read unrelated conversations or import projects or old databases on installation.

## Workspace selection compatibility

Since 0.2.4, the plugin accepts BB's provider environment format (`type: "provider"`) for personal folders, projects and worktrees. With **Thread project** unset, the chosen environment is passed unchanged to BB. When configured, all new threads use that project's default local folder, including launches from older saved requests. Account and model availability are checked on the target machine. Legacy `host`, `reuse` and `project-default` options are also supported.

## CLI and development

```sh
bb 247c list --json
bb 247c show <task-id>
bb 247c knowledge "invoice booked"
bb 247c new "Prepare a plan"
```

Source layout: `app.tsx` is the panel, `server.ts` exposes BB surfaces, `repository.ts` handles storage, `runtime.ts` manages sessions, `recorder.ts` selects review models, `conversation.ts` reads transcripts and validates sources, and `core/` contains the dossier kernel.

```sh
npm ci --include=dev
npm run typecheck
npm test
bb plugin build
bb plugin install . --yes
```

For an installed plugin, use `bb plugin dev`, or build and run `bb plugin reload 247c`. Reloads preserve open conversations; interrupted reviews require a retry. Inspect status with `bb plugin list` and logs with `bb plugin logs 247c`.

Tests cover multi-turn conversations, finishing with the button, pagination, provenance, atomic saves, cancellation, retry and reload. They use the official `@get-bb/plugin-sdk/testing`, real SQLite and the frontend harness to verify revisions, evidence, apply/undo behavior, session boundaries, model changes, repairs, cancellation during file reads and core UI workflows. Requires BB ≥ 0.42 and the pinned Plugin SDK 0.4.47.

Build release artifacts with the stable BB 0.42.1 CLI so their SDK metadata
matches the minimum supported runtime. A development BB can have a newer SDK
even when its BB version number is the same. On macOS or Linux, bypass a
development runtime's `BB_CLI` override when building a release:

```sh
env -u BB_CLI -u BB_CLI_DIR npx --package=bb-app@0.42.1 bb plugin build
```

Check that both `dist/server.meta.json` and `dist/app.meta.json` report
`sdkVersion: "0.4.47"`, then verify installation in a separate stable BB instance
before tagging the release. Keep runtime data and verification logs outside Git.

Finishing a conversation can include an optional, evidence-backed reported-time estimate in its normal proposal. Each time part is reviewed independently and is applied only on acceptance. See [Session reported time](docs/session-reported-time.md).

## Built-in file editor

247C includes the file editor on every installation. Open a supported text file
from a chat, workspace or pinned shortcut to edit it in BB. Auto-save is on by
default; Save and Command/Ctrl+S are also available. Conflicting disk changes
require Reload or an explicit Overwrite. **Show in folder** opens Finder, Windows
Explorer (including WSL) or the Linux file manager on the file’s machine; that
machine needs an active desktop session. Linux falls back to opening the parent
folder when file selection is unavailable.

Update 247C normally on each computer. If the separate `file-editor-save` plugin
is installed, save open edits and disable it after updating. A client with an
explicit file-opener preference can select **247C File Editor**. Files and pinned
shortcuts remain on their original machines; installation does not sync them.

### Compare files and review worker changes

Open a text file and choose **Compare**. The original is read-only. You can
edit the current file in the comparison and return with **Editor**. Both views
share the same buffer, undo history, auto-save setting and save conflict checks.

- **When opened** keeps the initial text as the baseline, even after a save.
- **On disk** reads a snapshot of the current file on its machine. Choose
  **Re-read disk** to refresh just that snapshot. Compare starts here if a
  save encountered a conflict.
- **Another file** lets you browse or enter a path on the same machine. Paths
  are relative to the workspace root, thread storage or the open host file's
  directory. Workspace and thread storage comparisons stay within their root.

Choose **Unified** for inline changes or **Split** for two columns. The arrows
move between changes. Long unchanged sections can be expanded in the editor.

For edits and pull request walkthroughs, 247C asks workers to save a verified
unified patch in thread storage and link the files they discuss. For local
edits, use a clean Git baseline or compare saved versions with `diff -u`.
Include new and deleted files. Exclude unrelated edits, generated output and
secrets. Explain any omissions. Save each revision separately so earlier
links keep pointing at the changes under discussion.

Include the commit ID in a pull request report name, for example
`review-a1b2c3d4.diff`. Run `bb 247c diff-links --json` in the same thread
to get Markdown links for the report and each file section.

When a 247C worker formats a filename as inline code, BB also makes it
clickable in the conversation, including earlier replies. The link opens
the matching section in a saved patch from that worker's thread. A commit
ID next to the filename helps select the right revision. If several files
or reports match, choose one from **Choose a diff**. Existing links, code
blocks, user messages and saved transcripts stay unchanged.

Open a `.diff` or `.patch` link to see file and line counts, select a file and
review the changes. Wide panels have a filterable list. Narrow panels have a
file selector. **Wrap** fits long lines. **Raw** opens the patch text itself
for editing in BB. Binary changes are labeled. Oversized or incomplete patches
can be inspected in Raw within the editor's 8 MiB text limit.

Choose **Full file** beside **Unified** and **Split** to read the entire
file at the reviewed revision. **After** shows the result. Choose **Before**
to see the original. Added files have only **After** and deleted files have
only **Before**. Switch back to a diff layout to resume the review. The
viewer never applies patches or opens paths named in their headers.

Workers save the extra context alongside the patch when it is safe to do so.
To prepare it manually for `changes.diff`, repeat the same scoped Git diff
with `--full-index -U1000000 --output=changes.diff.full`. For plain unified
patches use `diff -U1000000` on the same saved copies. Check unchanged lines
for secrets before saving the extra context. Each report and companion is
limited to 8 MiB and 100,000 lines. The viewer checks the matching sections
and available Git object IDs. Older reports still work. If the patch alone
cannot establish the whole file and matching context is missing, **Full file**
explains why the text is unavailable.

Choose **Copy file diff link** beside a file to copy a Markdown link such as
`[file.go](/workspace/review.diff:23)`. In BB the link selects that file
in the comparison while keeping the rest of the report available. Use the
one-based line of the file's `diff --git` header, or its `---` header for
plain unified patches. Other lines and multi-line ranges open in **Raw**.
Save any edits to the patch before copying a link.

On a local Mac with Swift from Xcode or Command Line Tools, a plain click on a
thread storage report or a file link inside it opens a separate 247C window.
The next file opens in the same window. Resize it or move it to another display.
Use `[` and `]` for the previous and next files, or choose a name from the list.
**Raw** in this window shows the selected file's patch as read-only text.

Press **⌘F** or click the magnifying glass to find text in the current file.
Select a word first to use it as the query. Search ignores case, includes
both sides of a change and counts shared lines once. **Enter** goes to the
next match, **Shift+Enter** goes back and **Esc** closes the search bar.
The query follows you between files and modes. In **Full file**, search
includes unchanged lines in the selected version. In the BB editor,
**⌘S** still saves changes.

The window uses a local WebKit view with no network access. The plugin passes
the saved report over a pipe. Closing the window or unloading 247C ends the viewer.

Turn off **Open diff links in a separate window** in 247C settings to use the
side panel by default. From the panel, **Open in separate window** opens the
selected file from a saved thread report. The side panel still supports editing
the patch. Other platforms, remote storage, explicit alternative file openers
and unsupported reports retain normal BB navigation. From the thread that owns
the report you can also run `bb 247c diff /absolute/path/review.diff --line 23`
to open a file header directly.

Developers: run `npm ci --include=dev` and `npm run build`. The build packages the
lazy Monaco editor and its worker into `dist/monaco` and the separate viewer
into `dist/patch-window`. The editor itself uses shipped assets on every platform.
