# Portable code and local configuration

The repository contains common features, fixes, schema migrations and generic setup guidance. Each installation keeps its own tasks, accounts, project routing and preferences outside Git.

247C stores a declarative settings patch at `<BB data directory>/plugins/247c/local.patch.json`, next to its database. This is separate from the installed code directory. On first load it captures effective BB plugin settings; each subsequent load validates and reapplies it **before** starting services or schedules. This includes reloads after `bb plugin update 247c`. There is no source diff to rebase or shell code to execute.

```sh
bb 247c local-patch --json
```

This reports the file location, setting names and whether they match BB, without printing private values. An unreadable, invalid or newer-format patch stops loading with an error and leaves the file unchanged. Repair it against the installed settings schema before retrying; an unknown setting is never silently discarded.

## Editing settings

Use the standard BB plugin settings or CLI. With the default managed patch, every change is mirrored into the patch with an atomic file replacement and owner-only file permissions where supported:

```sh
bb plugin config 247c set timeZone Europe/London
bb plugin config 247c set updateStartHour 9
bb plugin config 247c set updateEndHour 18
bb plugin config 247c set workProvider codex
bb plugin config 247c set workModel gpt-5.6-sol
```

You can also edit the JSON file directly, then run `bb plugin reload 247c`. While BB is running, unrelated changes made directly in the file are retained until reload. A patch has this shape; omitted fields use the installation's saved settings and are filled in on load:

```json
{
  "format": "247c-local-settings-v1",
  "settings": {
    "threadProjectId": "proj_example",
    "timeZone": "Europe/London",
    "updateStartHour": 9,
    "updateEndHour": 18,
    "hourlyUpdates": false,
    "workProvider": "codex",
    "workModel": "gpt-5.6-sol",
    "excludedReviewModels": "[]"
  }
}
```

The patch captures every declared plugin setting, including source account/profile references, watched channels, Jira scope, analysis instructions, calendar import, hourly checks, project ID, preferred work/check models, verification models and review limits. Source configuration and review exclusions retain their BB JSON-string representation. Do not add credentials; authentication stays in the provider's local credential store.

- `reportMeetingsWhenPlanned` fills automatic meeting reported time from planned time during import and planning, including upcoming meetings. The default is false (report after the meeting ends). Calendar duration changes and manual planned edits update automatic reported time; manual reported overrides always win. Cancelled or excluded meetings lose only their automatic hours. This preference is saved in the local patch.
- `timeZone` controls planning dates, midnight splits, calendar reads, UI dates and hourly slots. The previous planning zone remains the default for compatibility. Changing the zone affects future calculations; existing manual entries retain their saved dates.
- `updateStartHour` and `updateEndHour` are inclusive, in that zone. An end before the start covers an overnight window.
- `workProvider`/`workModel` and `syncProvider`/`syncModel` seed new native composers. Blank values leave selection to BB. Review discussions keep the previous worker selection. Hourly checks use nonblank `syncProvider`, `syncModel` and `syncReasoningLevel` settings on every launch. Unset fields, workspace and permissions are reused from the last successful check. Historical requests remain unchanged. For example, set `syncReasoningLevel` to `medium` to avoid inheriting a previous manual check's `max` setting. These choices are saved in the local patch and survive plugin updates.
- `excludedReviewModels` is a JSON array of exact provider/model pairs for account-specific availability restrictions. Model aliases, dated snapshots and context suffixes are normalized. An exclusion affects only its specified provider.

## JSON highlights

The optional **JSON highlights** setting (`jsonHighlights`) contains a JSON
array. It is empty by default. Each rule selects an exact file name (case
insensitive, `.json` or `.jsonc`), a field in an entry, and the value to match.
For example, the following rules highlight jobs by state and build nodes by URL.

```json
[
  {
    "file": "jobs.json",
    "containers": ["queue"],
    "field": "state",
    "match": "blocked",
    "color": "amber",
    "label": "Blocked job"
  },
  {
    "file": "servers.json",
    "field": "link",
    "match": {
      "httpsDomains": ["ci.example.org"],
      "subdomain": "build-[0-9]+",
      "checkQuery": { "name": "node" }
    },
    "color": "blue",
    "label": "Build node"
  }
]
```

- Omit `containers` for entries at the root. Use `["", "queue"]` to include
  root entries and entries inside the named object. Only direct fields count.
- A string `match` requires an exact value. The HTTPS form checks a single
  subdomain before one of the specified domains. It rejects user information
  and nonstandard ports. The subdomain pattern matches the entire DNS label
  without regard to case. Use letters, digits, hyphens and simple character
  classes with at most two quantifiers (`+`, `*`, `?`). For example,
  `build-[0-9]+` matches `build-42`.
- Optional `checkQuery` requires every occurrence of the named URL parameter,
  if supplied, to match the subdomain. Both comparisons ignore case. An
  optional `separator` of `_`, `.` or `-` converts that character to a hyphen
  in the parameter value before comparison.
- Colors are `blue`, `green`, `amber`, `red` and `purple`. Hover over a stripe
  to see the label. Ambiguous entries and incomplete values stay uncolored.
  Compare keeps diff colors. Rules run in the editor without network requests
  or changes to file contents. Keep credentials out of the rules.

Use at most 24 rules and 8,192 characters. Files above 1,048,576 UTF-16
code units skip highlighting. Clear the setting to disable it.

## Work chat draft checks

This feature is off by default. Choose a BB user skill and an exact model
available on the review host. Check that the selected provider may receive
work drafts, the skill and the listed references. Each qualifying reply can
use a model call and count toward usage or billing.

```sh
bb plugin config 247c set draftChecks '{"skill":"work-style","providerId":"codex","model":"gpt-6.1-terra","references":["references/examples.md"],"checks":["signoff","long-dash","long-sentence","formatting"]}'
```

- **What gets checked.** In a 247C work chat or assignment the worker is asked to
  call `c247_draft_style` before each reply. A completed answer can contain
  several drafts. Give each a destination line naming the service or identifying
  it as a reply, then a closed, top-level Markdown fence with language `text`.
  Detection uses the line and block format. Unlabelled prose, code, interrupted
  answers and ordinary BB chats are outside the check. Opening old chats does
  not start reviews.
- **What the warning means.** BB looks for the selected skill file read or a
  successful guide tool call in the same turn before the message. Evidence of
  reading a file cannot prove the worker followed it. The optional local checks
  flag closing phrases, long dashes, sentences over 35 words and formatting.
  Missing destination links also get a warning.
- **What the model sees.** One hidden BB thread receives the drafts and service
  types, `SKILL.md`, the selected Markdown files in `references/` and optional
  `guidance`. The provider also gets the usual BB and project instructions.
  247C omits the surrounding conversation, destination lines and dossier.
  Details inside the draft or examples are still included. Use `feedbackLanguage`
  for the language of model comments. The reviewer has no 247C tools. BB
  retains its archived chat, including the revised wording. 247C keeps up to
  150 completed checks with fingerprints and comments in plugin storage.
  It can recover the verified revision from that chat after a reload.
- **Automatic revisions.** When the model finds a style issue it returns a
  complete revision with its feedback in the same call. The reply keeps its
  original language. A missing skill read or destination link alone does not
  trigger a rewrite. 247C checks the suggested text for changes to numbers,
  links, mentions and other details. For an explicit chat typo correction it
  can accept just the corrected value. If a revision fails these checks, the
  original stays visible. Check the meaning before sending.
- **Copying.** On BB hosts with the code fence renderer (tested in 0.52.1),
  let 247C render `text` blocks. The card shows feedback as it arrives.
  **Copy** takes the text shown at the top. Expand **Original draft** to compare.
  **Copy anyway** always copies the original. The saved conversation stays
  unchanged. The reviewer never sends messages to the recipient or writes to
  the clipboard. If a guide is missing, a model is unavailable
  or a review takes over two minutes, the card shows an unavailable check.
  The same applies to more than six drafts in one message or drafts over
  8,000 characters. There is no substitute model.

To check a specific saved reply or retry an unavailable result, run
`bb 247c draft-check <worker-thread-id> <message-seq> --json`. This can start
a review. Repeating the command while it runs or after success reuses its
result. Reviews from 0.6.5 stay available. An explicit check of one of those
replies uses the new reviewer once. To disable new reviews, run
`bb plugin config 247c unset draftChecks`.

## Existing external patches

Installations already using `localSettingsPatch` keep their explicit external file as the only active patch. Its version-1 format and behavior remain supported: `{ "version": 1, "settings": { ... } }`. The plugin reads that file instead of creating or applying the managed patch. It does not rewrite a user-owned external file; GUI edits to listed keys remain temporary until the file is edited too. `null` restores a setting's descriptor default. Clear `localSettingsPatch` and reload to use the managed file again. See [external patch compatibility](local-settings.md).

The `composerDefaults` JSON setting provides a shared account/model choice for all native composers and takes precedence over the separate work/check defaults. External calendar readers, collector folders and existing day-planner IDs are also local settings; keep their scripts and automation definitions outside the managed checkout.

`threadInstructions` adds up to 1500 characters of installation-specific guidance
to all 247C work, review and source-check sessions, including older threads in
other projects. It also covers ordinary threads and forks in the configured
Thread project. Empty text adds nothing. The instructions supplement each role's
existing tool and output rules. Keep required machine formats and literal source
quotations intact when writing prose-style guidance. New provider sessions read
the current value; a running session retains its existing instructions until BB
constructs it again. The setting is saved in the active local patch like other
preferences, and the published default is empty.

`scopeAgentsToProject` limits 247C agent tools and their attached instructions to
the configured `threadProjectId` and conversations created by 247C, including
older workers, reviews and source analysts in other projects. Unrelated projects
receive no 247C agent tools or instructions. The panel and CLI remain available.
The default is false for compatibility. With the setting enabled and no project
selected, only 247C-created conversations receive the agent tools. This local
preference survives updates through the settings patch. BB applies it when the
provider session is next constructed; existing conversation text is not erased.

## Settings owned by BB and providers

Keep workspace-specific operating rules in `<workspace>/.bb/AGENTS.md`, rather
than the global `<BB data directory>/AGENTS.md`. BB loads that exact workspace
file for all providers; it does not search parent directories or use the project
name to locate it. Check the actual workspace of existing conversations before
moving instructions. Personal paths and account details belong only in local
files, outside the shared plugin repository.

**Pinned files** uses a separate local-settings store managed by
`local-settings.ts`: `<BB data directory>/plugins/247c/pinned-files.local.json`.
It contains only shortcut IDs, names, absolute paths and machine IDs. It is
atomically saved with owner-only permissions where supported. Updates preserve
it because installed code lives elsewhere. This store is deliberately separate
from `local.patch.json` and BB settings: neither the registry nor the files it
references are added to 247C backup/export payloads. Do not put file contents or
credentials in shortcut names. Adding and opening a shortcut never grants an
agent access to the file. BB's file preview and File Editor own file access.

Paths belong to the machine running BB. Windows installations accept native
Windows paths; WSL installations convert Windows paths with `wslpath -u` before
saving the shortcut. The stored Linux path is also passed to the file editor.
Custom drive mount locations are supported. If conversion fails, supply the
Linux path or check WSL's drive mount and `wslpath`; existing shortcuts stay
unchanged. No target-file access is needed to add a shortcut.

The referenced project's folder and environment, morning-planner automation, provider logins and read-permission allowlists remain in their native **local** BB/provider configuration. Plugin updates do not replace them. Browser preferences also remain local. Do not turn these into source-code edits or copy one computer's IDs to another. The setup agent must inspect the target installation and configure them there; see [the setup guide](setup-agent.md).

## Backups and another computer

The original snapshot preserves draft check settings. The prepared restore
settings turn them off until you verify the skill and reviewer on the new host.

Snapshots include the exact local patch separately as `settings/247c.local.patch.json`, as well as effective BB settings. Recovery produces `settings/247c.local.patch.for-restore.json` with source scheduling paused and the old project ID cleared. It leaves the original patch for reference and does not automatically activate it on another computer. Configure local account access, paths and IDs before using the prepared patch.

For an independent new database, install common code, select the local BB project and configure that computer's settings. 247C creates its own local patch. Keep actual patches and backup archives out of Git, even in a private repository. Only generic examples belong here.
