# dsh-session-handoff

Hand work between [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH) sessions: an agent in one top-level session gives another top-level session a task, answers that session's approval prompts and questions, and gets the turn's final text back — like a subagent, except both sides stay main sessions the user can open and continue.

![Call and return between two sessions](docs/diagrams/call-and-return.svg)

The design intent: **treat session-to-session interaction like a subagent interaction, but both sides are main agents — there is no sub concept.** `session_send` gives the target a turn and reports that turn's final text the way a subagent's result does; the difference is that the target keeps its sidebar entry, its history, and its own place in the user's workspace.

The plugin ships 6 agent tools and 1 agent skill: list, read, create, send, command, delete. For the user it adds a **Sessions** side card that shows which sessions are working, which handed work to which, and a running feed of what they did to each other (see [The Sessions side card](#the-sessions-side-card)). The tools give the capability, the skill gives the procedure: only the skill's name and description sit in every prompt, so the detailed workflow costs nothing until an agent needs it.

## When to use this instead of a subagent

| You need | A subagent (`subagent`, `send_message`) | These tools |
|---|---|---|
| Short work that needs none of the user's attention | lighter: one call, result in the same turn | overkill |
| Work the user should watch, reopen, or finish by hand | invisible and disposable | a session that stays in the sidebar with its own history |
| Work in another directory or workspace | inherits your cwd | `session_create` with its own `path` |
| A conversation that already exists somewhere | starts empty | `session_read`, then `session_send` |

A subagent is a child. These tools address peers, so nothing is inherited in either direction and every message has to stand on its own.

## Quick start for an agent

1. **List.** `session_list` returns rows of `{ id, title, workspaceId, cwd, running, updatedAt, archived, pinned }`, plus the workspaces when you pass no `workspace`. Filter with `query` (title or id), `status` (`any` / `running` / `idle`), `workspace` (id or path), and `include_archived`; page with `limit` (default 20) and `offset`. Your own row carries `isSelf: true`.
2. **Read before you send.** `session_read { session_id, max_messages, max_chars, before_seq, include_tools }` returns the newest messages without waking the target. A cut message or tool call says so; `max_chars` (up to 20000) reads more of both. It also returns `yourMessages` (messages of yours still in flight) and `pendingRequests` (that session's prompts waiting for your answer).
3. **Send a task.** `session_send { session_id, text, wait_seconds }`. Write a self-contained message: the goal, the paths and facts it needs, and how it knows it is done. The target has none of your context.

### Reading the result

`status` comes before `response`:

| `status` | Meaning | What to do |
|---|---|---|
| `completed` | the turn your message started ended; `response` is its last assistant text | use it |
| `failed` | the turn ended in an error: `error`, optional `code`; `response` is its last text, if any | retry, read, or tell the user — it is not retried for you |
| `cancelled` | the turn was aborted, the message was discarded, or the session went away | retry, or ask the user |
| `needs-input` | it waits for you: `pendingRequests[]` holds its approvals and questions | answer with `request_id` (below) |
| `queued` / `running` | queued behind its current turn, or running it; your wait ran out first | stop polling — the reply arrives as a message |
| `delivered` | a one-way message (`notify: false`): nothing is reported | look later with `session_read` |

`response` is the turn's last assistant text, cut at `maxReplyChars` (8000), with `responseTruncated: true` when it was. While you are still waiting, the result is your tool result; once the wait is over, the same result arrives as a `[Reply from session …]` message.

### Choosing `wait_seconds`

One question decides: **without this result, can my next step still make progress?**

- **No** → pass a small wait (30–60 usually catches a fast answer), and keep going if it times out.
- **Yes** → leave the default `0` and continue working. The reply then arrives as a message that wakes a **later turn**, so it cannot feed the reasoning of the step that sent it. `wait_seconds` is a convenience, not RPC.
- A wait blocks this whole session, and two waits in one step run one after another, not in parallel. Never fan out with waits: send to each session with `0`.

## Tools

| Kind | Name | What it does |
|---|---|---|
| tool | `session_list` | Sessions and workspaces as structured rows |
| tool | `session_read` | Another session's recent messages without waking it; your unfinished messages and its requests for you |
| tool | `session_create` | A new session in a (possibly new) workspace, with an optional first message that reports back |
| tool | `session_send` | Send a task and get its result, failure, or request back; answer a request with `request_id` |
| tool | `session_command` | `compact`, `model` (show or switch a session's model), or `permission` (show or switch its permission preset) |
| tool | `session_delete` | Delete, archive, or unarchive a session (archived ones included) |
| skill | `session-handoff` | The handoff workflow, result statuses, and request etiquette, loaded on demand |

### `session_send` arguments

| Argument | Meaning |
|---|---|
| `session_id` | Target id from `session_list` or `session_create`. Required. |
| `text` | The message. With `request_id`: the answer to a single question (an option label or free text). |
| `mode` | `queue` (default) runs after the target's current turn; `steer` joins its running turn at the next step. |
| `wait_seconds` | Wait up to this long for the result; capped by `maxWaitSeconds` (300). Default `0`: return at once. |
| `notify` | Default `true`. `false` sends a one-way note that reports nothing back (`status: "delivered"`). |
| `include_steps` | Also report its intermediate texts and tool calls (the newest 40). |
| `accept_requests` | That session's approval prompts and questions during the turn this message starts come to you. Default `true`; `false` leaves them to the user. |
| `permission` | Switch that session's permission preset (for example `workspace-write` or `danger-full-access`) before sending, so the turn runs under it. |
| `request_id` | Answer that session's pending request instead of sending a message. |
| `decision` | With `request_id`, for an approval: `allow`, `deny`, or `human` (pass it to the user). |
| `answers` | With `request_id`, for several questions or a multi-select question: `[{ id, selected: ["label"], custom: "free text" }]`. |

Each message is capped at `maxMessageChars` (8000); over that, shorten it or point at a file.

### `session_delete` actions

| `action` | What it does |
|---|---|
| `delete` (default) | Archives the session first, then moves its files to the trash (below). A running session is refused unless `stop_running: true`. `remove_empty_workspace: true` also unregisters the workspace when no session remains — its directory is never touched. |
| `archive` | Reversible hide; also refuses a running session unless `stop_running: true`. |
| `unarchive` | Puts an archived session back. |

## Answering a target's requests

For the turn your message started, the sender stands where the user stands. The target answers in its conversation and its final response comes back to you; its tool approvals and questions (including `ask_user_question` and computer-use "Allow … ?" prompts) come to you instead of the user. Like a question to the user, a held request has no time limit: it waits until you answer, pass it on with `"human"`, or the user stops that turn. The target's footer says so in one line — answer as you would answer the user; it is another agent, so it cannot approve risky actions for the user.

The sender decides, whatever its own access: it allows what it is confident the task needs and passes the rest to the user with `decision: "human"`. Send with `accept_requests: false` to leave a turn's prompts to the user instead. The sender can also set the target's permission preset itself (below), so it chooses how much the target may do without asking.

![Who answers a target's approval prompt or question](docs/diagrams/who-answers.svg)

| Request | Reply |
|---|---|
| a tool approval, or a single approval prompt | `session_send { session_id, request_id, decision: "allow" }` (or `"deny"`, or `"human"`) |
| one question | `session_send { session_id, request_id, text: "<option label or free text>" }` (a multi-select question takes `answers` instead, with several labels in `selected`) |
| several questions | `session_send { session_id, request_id, answers: [{ id, selected: [...] }, ...] }` |

`allow` is for this call or this session only: `always allow` is never offered to an agent, and a plan review never goes to one. Add `wait_seconds` to keep waiting for the final result after answering. Each pending request carries `answerWith`, the form its answer takes. Passed on with `"human"`, the prompt continues to the user; so does a request when its sender is deleted or the plugin unloads. Set `answerTimeoutSeconds` above 0 to add a deadline (DSH's own `ask_user_question` has a similar opt-in `mode: timed`): requests then carry `answerBy`, and go to the user when it passes. A `request_id` answer to a request that went to the user is not applied: it returns `lateAnswer: true` and a `status` — `stale` with the user's answer, `waiting-on-user` while the user decides, or `gone` when the user dismissed the prompt or nobody could answer it — instead of being told only that the request is gone. You cannot answer a request that belongs to another sender's task; the plugin refuses it.

> **An agent is not the user.** A prompt arriving from a peer does not make a risky action routine. Allow a tool when it is the work that was asked for and nothing outside it; pass anything destructive, out of scope, or unclear to the user with `decision: "human"`. macOS Accessibility and Screen Recording are system settings no agent can grant.

## Shared turns

A steered message joins a turn that is already running, so one turn can carry messages from more than one sender. That turn's final text answers the turn, not one message: every result for that turn carries `sharedTurn: true` and `sharedWith` (the other message ids and their sending sessions), so the text is never mistaken for an answer written for one sender alone. A prompt raised in such a turn has no single owner, and the plugin does not guess one: it goes to the user.

## Hops

Every peer message carries a hop count and its send time on the first line (`[Message from session "Build" (session-…) via dsh-session-handoff · hop 1 · sent 2026-12-08 13:18:32Z]`). A message queues behind a busy turn, so the stamp is what lets the receiver judge whether it is still news. Sending from a turn that was itself started by a hop-*n* message creates a hop-*n+1* message; the chain stops at `maxHops` (3), and the refusal says to answer in the conversation instead. A reply adds no hop — it is labelled with the hop level of the sender's own context — so call and return always fits. Answers to a pending request bypass the hop count.

## Rate limits

A sender may message each target once every `minSendIntervalSeconds` (10 s), and send at most `maxSendsPerMinute` (6) messages a minute in total; a refused send says how long to wait. Answers to requests bypass both limits. A retry of the same tool call returns the remembered result instead of sending twice, and a retried `session_create` returns the session it already made.

## Delete and the trash

DSH itself only archives, so `session_delete` builds on that: it archives first, so the session can never take another step, then flushes and detaches it, then moves the session's log directory, the log directories of its subagent sessions, `rewind-snapshots/<id>`, and `storages/session_projcache/sessions/<id>.json` into `~/.dsh/session-handoff-trash/<time>-<id>/`. The trash mirrors the DSH home layout, so restoring means moving the folders back under `~/.dsh` and restarting DSH.

The trash keeps the newest 20 deletions and prunes older roots on the next delete, so it cannot grow without bound; `trashDeletedSessions: false` deletes permanently instead. A file that refuses to move does not abort the delete: the result is `partial`, `stuck[]` names the session, path, and error, and the session stays archived and listed so the delete can simply be repeated. The session's Agent may stay in memory until DSH restarts; the plugin hides it from its own tools, and DSH drops it on restart because its log is gone.

## The Sessions side card

For the user, the plugin adds a **Sessions** tab to the side card. It sits beside Files, Tasks, and Side chat when [dsh-better-sidebar](https://github.com/omdsh-dev/DSH-better-sidebar) is installed, and in DSH's own right sidebar otherwise. Open it from the side card's **+** menu. It has two views, the tabs at the left of its header: **Map** shows at a glance which sessions are working right now and which session handed work to which; **Activity** is the feed of what sessions did to each other, newest first.

- **Header.** The Map / Activity tabs, how many sessions are working and how many questions are waiting for an answer, and Refresh. A dot on *Activity* means something happened since the feed was last open.
- **One look with the Memory card.** The card shares its header, count tiles, timeline, chips, bottom strip, buttons, and empty states with the Memory card of [dsh-session-memory](https://github.com/RolandXMR/dsh-session-memory): one block of styles and parts that both plugins carry (marked `side-card kit` in `client.js`), with one type scale (14 / 13 / 12 / 11 px in DSH's own font) and one set of state colours. The diagram keeps the scale of the Tasks graph.
- **The Activity view.** One line per thing that happened between sessions, phrased as a sentence: *Design Plugin created Handoff demo*, *Design Plugin sent a message to RL/SFT Data*, *RL/SFT Data asked Design Plugin a question*, *Design Plugin approved the tool*, *Handoff demo replied to Design Plugin*, and also *switched the model of*, *set the permission of*, *compacted*, *archived*, *unarchived*, and *deleted*.
  - Each row has an icon for its kind, the time, its state where it has one — a message is *queued*, *working*, *replied*, *failed*, *cancelled*, or *one-way*; a request is *waiting for an answer* or *answered* — and small chips for a steer, the permission a message was sent with, the workspace a session was created in, the tool an approval was for, or the model or preset a command set. Below it, the message, reply, question, or answer as one quiet line, and for a reply the message it answers.
  - **Filters**, as in the Memory card's Activity: a row of tinted tiles above the feed counts each kind — *Sent*, *Replied* (including failed and stopped tasks), *Asked* (approvals and questions with their answers), *Created*, and *Managed* (model, permission, compact, archive, unarchive, delete). Clicking a tile hides or shows that kind; the choice is remembered, the counts follow the scope below, and the strip at the bottom says how many rows the filters hide. In a narrow card the tiles keep their icon and count and drop the label.
  - Sentences are set at body size with session names in bold, and the time sits at the right of the first line, so a long name wraps instead of pushing the row apart. The quote below is tinted by the row's kind and kept to two lines.
  - Rows are grouped by day under sticky headings with the day's count; 80 are drawn, with *Show N earlier* for the rest. A row that a refresh brings in fades in.
  - Session names are links: a click opens the same session window as a card on the Map. A session that no longer exists keeps its last known name but is not a link; this conversation is in the accent.
  - The strip at the bottom counts the rows and scopes them: *All sessions*, or *This conversation* — only what involved the session the card sits beside.

- **One panel, no filters.** The card answers one question — who is working, and what they handed to whom — so it draws exactly that and nothing else.
  - A session at work is a card in the accent: running, waiting for an answer, owing one, with a message queued, or with work it handed out still running.
  - A session that is only the other end of one of those handoffs still gets a card, drawn grey with an *Idle* pill. It explains the arrow and shows where the work came from or went to, but it is not running, so the accent stays for the sessions that are.
  - A session that finished while the reader was looking at something else is drawn in the app's own *done* colour, the one the sidebar marks its unread dot with, so a result that came back is not missed. Opening it clears the mark, exactly as opening it from the sidebar does.
  - A session that is none of these is not drawn at all: an idle session nobody is linked to has nothing to say about who is working.
  - An archived session, or one that has been deleted, never gets a card — not even as the far end of a handoff that is still on record. A box that cannot be opened, read, or found is noise; the arrow that pointed at it goes too, and so does its share of the handoff count in the other card's bar.
- **The diagram.** Every session is a card on a dotted canvas, and every handoff is an arrow between two cards, so `Design Plugin → RL/SFT Data → Merlin Slime Conversion` reads top to bottom.
  - A session at work with no handoff at all is still a card: four sessions working on four unrelated things are four cards and no arrows, which is the true picture.
  - A card carries the session's state as a coloured pill, its workspace or *you are here*, its name, the message or question it is carrying, and a bar with what it is doing right now. The bar sweeps while the session works.
  - A sender sits above the sessions it handed work to. A level of siblings sits side by side. Sessions with no handoff at all share one band at the bottom rather than a band each, so unrelated cards do not fill the panel with gutters.
  - Everything is centred: the bands in the canvas, each level in its band, the short last row of a wrapped level under the middle of the row above it, and a diagram shorter than the panel in the panel itself. A card of six and a card of twenty share the same axis down the middle instead of hugging the left edge.
  - A handoff is a wire plugged into two cards: it drops straight out of the sender, bends once, and drops straight into the receiver, ending in an open chevron instead of a filled arrowhead. Four states, told apart by weight and motion as well as colour, so the diagram still reads in a screenshot:
    - **at rest** — a hairline of ink, no motion: a handoff that happened and stopped.
    - **queued** — the same ink, dotted: a message sitting in someone's inbox.
    - **live** — the accent, heavier, with one dot walking the wire from sender to receiver: work is in flight right now.
    - **waiting** — amber, dotted, and the dots march *backwards*: the answer is what has to come back.
  - A label appears on a link only when there is something to say, or when the pointer is on one of its ends; two labels that would land on each other step apart instead of being written over. The legend lists only the states the diagram actually draws, and disappears when it draws no arrows.
  - An arrow that would pass behind a card is routed around it instead, along the edge of the cards, so every handoff stays traceable from sender to receiver.
  - The layout follows the card's width: two columns when two readable cards fit, a third when the card is dragged wide. Below that the diagram keeps its two columns and scales the whole canvas to the panel rather than collapsing into one tall column of detours.
  - **The handoff window** — 24 h, 7 d, or 30 d — is the card's only control, so it sits in the strip at the bottom level with the legend rather than in a row of its own above the graph.
  - **The panel never scrolls sideways.** The canvas is fitted to the measured width and floored inside it, the canvas clips itself, and the panel's own scroll container hides horizontal overflow — so the only scrollbar the card ever grows is the vertical one, and the diagram itself is the only thing that scrolls (the legend stays pinned at the bottom).
  - Hover over a session to light up its links and fade the rest; hover over a link's label to see the counts in each direction and when the last handoff happened.
  - This conversation is marked.
- **Statuses.**
  - *Waiting for an answer* means a session asked its sender something and is waiting.
  - *Needs to answer* means the other side: the sender that owes the answer. It is amber too, so the session that has to act stands out.
- **The window.** Click a card and a small window opens next to it — the way the Tasks card shows a task — instead of replacing the panel. It says what the session is doing right now (quoting the message it works on or the question it waits on, and for how long), the sessions it is linked to with counts in both directions, and its handoff history: sent, received, answered, asked. The card that owns the window keeps a ring, so the window is never orphaned.
  - The window opens under its card, moves beside it when the bottom of the screen would clip it, and only goes over the diagram when there is no room beside either — the side card is tall and narrow, so covering the diagram to show one card's details is the last resort. It never leaves the screen, and it stays beside its card while the diagram scrolls.
  - Only the middle of the window scrolls, so the head and the one action stay put. Escape, a click outside, a hidden window, or the card leaving the viewport closes it.
  - Session names inside the window are links: clicking one moves the window to that session. **Open session** switches to the session, and double-clicking a card still goes there directly.

Where the data comes from:

- **Live state** comes from the exchanges this plugin tracks.
- **History** comes from the transcripts. Every handoff message opens with a `[Message|Reply|Request from session "…" (id) via dsh-session-handoff · hop N …]` line, so the session logs are already the record.
  - The first time the card opens, it reads recent sessions (updated in the last 30 days) once through `sessionQuery.filterEvents`, in the background with progress shown.
  - After that it follows new handoffs live.
  - `~/.dsh/session-handoff/history.json` remembers what was read, so a restart only rereads sessions that changed while DSH was not running. It keeps up to 1,500 handoffs from the last 60 days.
- **Activity** is recorded where it happens, not read back from transcripts: an inline reply, a create, or a command leaves no message in any log. `~/.dsh/session-handoff/activity.json` keeps the newest 1,000 entries from the last 60 days, each with one line of the text (at most 220 characters). The handoffs the transcripts hold from before the log existed fill the feed further back, so it is not empty on the first day. A message cancelled because the plugin unloads is not logged as a reply, and reading a model or permission (rather than setting it) is not logged at all.
- **Polling.** The card asks the Host route `POST /api/session-handoff/board` (behind DSH's own `/api` access check) every 4 seconds, and only while the card is visible.

## Install

```sh
git clone https://github.com/RolandXMR/dsh-session-handoff
```

Then in DSH: **Plugins → Add plugin → local directory**, and pick the clone. An agent with `plugin_manager` can run `install_bundle` with the absolute directory as `target`.

Requires DSH `>=0.2.2-rc.5 <0.3.0`, which includes `0.3.0-rc.3` under DSH's prerelease matching.

## How it works

| Operation | Host service |
|---|---|
| List | `sessionController.list` joined with `workspaceRegistry` (workspace, archived, pinned) |
| Read | `sessionController.events` (does not activate the session) |
| Create | `workspaceRegistry.create(path)` then `sessionController.create({ workspaceId })` |
| Send | `sessionController.resolveAgent`, then `agent.followup` / `agent.steer`, then `sessions.flush` (the same path the official scheduler uses) |
| Result | Host events: `agent/inbox/claimed` (the message entered turn N), `session/event` (assistant text and tool calls of turn N, then `turn/end` with its reason), `agent/inbox/discarded`, `agent/disposed`, and `agent/status` idle as a safety net |
| Requests | prepended listeners on the Host waterfalls `approval/request` and `user-questions/request`; a request from a target whose tracked turn runs is held and handed to the sender (in its waiting `session_send` result, or as a peer message), and resolved with its answer; on timeout, `decision: "human"`, a deleted sender, a one-way message, `accept_requests: false`, an ambiguous owner, a plan review, or plugin unload it continues down the chain to the user |
| Report back | peer message to the sender: `steer` into its running turn, otherwise `followup`, which wakes it |
| Compact | the command runtime's `/compact` in the target's scope, else `compaction.compactNow` |
| Archive / unarchive | `workspaceRegistry.archiveSession(id, { stopActivity })` / `unarchiveSession` |
| Delete | archive (gates further steps), `sessions.flush`, workspace `detachSession`, then move the log directories found through `sessionPersistence.locate` (the session and every subagent session below it) plus `rewind-snapshots/<id>` and `storages/session_projcache/sessions/<id>.json` to `~/.dsh/session-handoff-trash/<time>-<id>/`; optional `workspaceRegistry.delete` of a now-empty workspace |
| Sessions side card | `sessionController.list` and `workspaceRegistry` for the sessions, the tracked exchanges for what is in flight, `session/event` plus a one-time `sessionQuery.filterEvents` read for handoff history, the plugin's own activity log for the feed, and one JSON route on the Host web server (`connection.fetch.register`) |

The exchange that follows one message ends at the `turn/end` of the turn that claimed it:

| `turn/end` reason | `status` |
|---|---|
| `completed`, `max-tokens` (with a warning) | `completed` |
| `error`, `blocked`, `interrupted` | `failed`, with `error` |
| `aborted`, or the message discarded or never run | `cancelled` |

Exchanges are kept in memory. A DSH restart or a plugin reload forgets them; a sender still waiting when the plugin unloads learns its message was cancelled, and held requests go to the user.

A message whose turn ended without a reply is reported once and then dropped. DSH keeps it in the target's transcript with no reply of its own, so a later turn there can still act on it; the failed result therefore carries a `note`, and the next message from the same sender to that session opens with a line telling the target to treat the unanswered message as abandoned. A completed exchange clears that reminder.

Design choices:

- **Provenance.** A sent message uses DSH's own `agent-message` source, the one agents use with `send_message`. The target sees a peer message, and DSH's human-only checks (for example goal edits) do not count it as user input. The plugin never calls `sessionController.prompt`, and uses `commands.execute` only for `/compact`, which sends nothing to the model: both record the action as typed by the human.
- **No runtime dependencies.** Services are reached through `ctx.get`, so the bundle installs without resolving `@deepseek-ai/*` packages.
- **Subagents are excluded.** Tools are registered with a `when` condition that admits only top-level sessions.

### Permission presets

`session_command` with `command: "permission"` shows a session's permission preset and the available ones, or with `action: "set"` and `preset` switches it; `session_send` and `session_create` take `permission` to switch before the message runs. A preset bundles a sandbox mode and an approval policy: under `danger-full-access` the target asks nothing, so nothing reaches you or the user. The switch goes through DSH's own permission service, the path of the composer's picker and `/permission`, applies from the target's next tool call, and leaves the user's default for new sessions unchanged. If the message then fails to go out, the target's previous preset is restored.

### Model switching

`session_command` with `command: "model"` shows a session's model (`list_models: true` adds the available models by provider; `model` and `provider` then filter that list) or, with `action: "set"`, switches it: pass `model` (and `provider` when the id exists in several providers) and optionally `reasoning_effort`. `session_create` takes the same `provider`, `model`, and `reasoning_effort` for the new session. The switch records a `model/selection` event, exactly as the composer's model picker does, and takes effect from the session's next step; DSH adds its own model-switch notice to the conversation. Unlike the picker, it does not change the user's default model for new sessions.

## Configuration

These are the keys the bundle ships, in `cordis.patch.yml`; override them in the profile patch's `session-handoff` row:

```yaml
- id: session-handoff
  name: 'dsh-session-handoff'
  config:
    allowedRoots: ['~']
    allowCrossWorkspace: true
    maxHops: 3
    minSendIntervalSeconds: 10
    maxSendsPerMinute: 6
    maxWaitSeconds: 300
    maxReplyChars: 8000
    forwardRequests: true
    answerTimeoutSeconds: 0    # 0: no limit, like a question to the user
    allowSessionDelete: true
    trashDeletedSessions: true
```

Two more keys are read with defaults and can be added the same way: `maxMessageChars` (8000, one sent message) and `maxReadChars` (2000, per message in `session_read`; one call may pass `max_chars` up to 20000).

## Guards

| Guard | Default |
|---|---|
| Send to self, archived, or subagent sessions | refused |
| Sessions in other workspaces | allowed (`allowCrossWorkspace`); set it to false to refuse, compared by real path |
| Spacing per sender→target | 10 s |
| Sends per sender per minute | 6 |
| Hop limit for peer-message chains | 3 |
| Retries of the same tool call | deduplicated |
| Directory roots for `session_create` | `~` |
| Create a missing directory | only with `create_directory: true` |
| Approval prompts and questions during a turn your message started | come to the sender unless it sent with `accept_requests: false` (`forwardRequests` turns this off); no time limit unless `answerTimeoutSeconds` is above 0 |
| Persistent grants ("Always allow") and plan reviews by an agent | never |
| A prompt in a turn carrying more than one sender's message | the user decides; no sender is guessed |
| Answering a request of another sender's task | refused |
| Delete or archive your own session | refused |
| Delete or archive a running session | refused unless `stop_running: true` |
| Delete | on (`allowSessionDelete`); files go to a trash folder (`trashDeletedSessions`) |
| Trash retention | the newest 20 deletions; older roots are pruned on the next delete |
| Unregister the workspace on delete | only with `remove_empty_workspace: true`, and only when it has no other session; the directory is never touched |
| Characters per sent message / per read message / per reported response | 8000 / 2000 (`max_chars` up to 20000) / 8000 |

## Verified live (DSH 0.2.2-rc.5 Desktop, 2026-12-07)

| Check | Result |
|---|---|
| Tools appear in a top-level session; skill appears in the catalog | ok (loaded without restart after install) |
| `session_list` across 5 workspaces | ok |
| `session_read` of an idle session | ok, target stayed idle |
| `session_create` in a missing directory with `create_directory: true` | ok: directory, workspace, and session created; first message woke it; reply returned with `wait_seconds` |
| `session_send` with `wait_seconds` | ok: reply returned; target identified the sender as another session, not the user |
| Send to own session | refused |
| `compact` | ok: runs through the command runtime in the target's scope (`Compacted 21 history items (~23059 tokens)`) |
| Hop counting on replies | ok: a reply sent in a turn started by a hop-1 message went out as hop 2 |
| Peer frame without `wait_seconds` | ok: an FYI message got no reply |
| `include_archived` on `session_list`; `session_read` of an archived session | ok |
| Code reload after editing the linked package | ok: toggle the plugin off and on in Plugins (no restart needed once installed) |
| `compact` on a long session | ok: `Compacted 99 history items (~89229 tokens)`; next `session_send` answered `healthy` with its earlier context intact |
| `model` show with `list_models` and a `model` filter | ok: `hydrogen` returned the four Gemini 4 Hydrogen variants |
| `model` set to `cursor-subscription/gemini-4-hydrogen-high`, then back to `sipo/gpt-6.1-sol-algorithm` with `reasoning_effort: high` | ok: the log shows `model/selection`, DSH's model-changed notice, and the next request header on the new route; the reply named the new model; the user's default model stayed unchanged |
| `session_delete` of two test sessions with `stop_running` and `remove_empty_workspace` | ok: logs moved to `~/.dsh/session-handoff-trash/…`, both workspaces unregistered, sessions gone from the sidebar, emptied project folder removed |

### Call and return (re-run 2026-12-07 after a DSH restart)

| Check | Result |
|---|---|
| `session_create` with a first message, `wait_seconds` and `include_steps` | ok: `completed`, `response` was the requested text, `steps` showed its `bash` call |
| Question forwarding | ok: two questions in one `ask_user_question` came back as `needs-input` with `req-b97274ba`; answering with `answers` (one picked option, one free text) returned `color=blue note=note-from-lead` |
| Async send without `wait_seconds` | ok: `status: running`, then a `[Reply from session …]` message with the final answer arrived on its own; hop stayed `0`, as a reply does not add one |
| Failed turn | ok: pointing the target at an unauthenticated provider ended the turn with `ACCOUNT_QUOTA`; the sender got `status: failed`, `error`, `code: "ACCOUNT_QUOTA"`, `response: null` |
| `notify: false` | ok: `status: delivered`, nothing followed |
| `mode: "steer"` while the target runs | ok: `targetWasRunning: true`; the waiting sender got the joined turn's final answer |
| Unanswered message after a failed turn | ok: the `ACCOUNT_QUOTA` failure carried the new `note`; the next message's frame carried "treat it as abandoned", that turn answered only the new instruction, and the message after it had no such line |
| Approval forwarding | ok before this restart: a sandbox-escalation approval came back as `needs-input`, `decision: "deny"` reached the target, and it reported the file was not created. Not reproducible afterwards, because new sessions inherit `danger-full-access` and never ask |

Forwarding prompts to the sender, the permission presets, and labelling a result from a shared turn are covered by `npm run check`, which drives both request waterfalls, the permission service, and the turn events against mocked Host services; they have not yet been re-run live.

## Develop

```sh
npm run check   # syntax check + offline smoke test with mocked Host services
```

No CI: the check is the test.

## For agents

- **A message is all the target gets.** It has none of your context, and you have none of its history except what `session_read` returns. State the goal, the paths, the facts, and how it knows it is done.
- **A reply wakes a later turn.** `wait_seconds` is a convenience, not RPC: with the default `0` the answer arrives as a message, so it cannot change the reasoning of the step that sent it. Ask yourself: without this result, can my next step still make progress?
- **Read `status` first.** `completed`, `failed`, `cancelled`, `needs-input`, `queued`, `running`, and `delivered` are different outcomes; a failed turn is not retried for you, and a cancelled message never ran.
- **Decide the target's prompts as the user would.** Allow what you are confident the task needs, and pass the rest to the user with `decision: "human"`. Choose the target's permission preset to match the task.
- **Spend hops deliberately.** A peer-message chain stops at 3 hops (`maxHops`); buy depth only when the work truly belongs in another session.

The procedure lives in [`skills/session-handoff/SKILL.md`](skills/session-handoff/SKILL.md), which DSH loads on demand; [`docs/DETAIL.md`](docs/DETAIL.md) is the short reference the plugin's detail page links to.

## License

MIT
