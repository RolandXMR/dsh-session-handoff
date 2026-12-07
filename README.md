# dsh-session-handoff

Session handoff and communication for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH 0.2.2-rc.5 and later 0.2.x).

An agent in one session can:

1. **Create** a new top-level session in a workspace, including a brand-new directory, and hand it a first message.
2. **List** sessions and workspaces as structured rows, and **read** another session without waking it.
3. **Send a task and get the result back, like a subagent.** The target's final response for the turn the message started returns to the sender: in the `session_send` result when it finishes within `wait_seconds`, otherwise as a message that wakes the sender. Failures and cancellations come back the same way.
4. **Answer for the target.** While that turn runs, the target's tool approvals and questions (including `ask_user_question` and computer-use application access) go to the sender, which answers with `session_send` and `request_id`, or passes them to the user. A sender answers only with the access it already has, or when it asked with `accept_requests`.
5. **Run commands** in another session: `/compact`, and **show or switch its model** (also at creation).
6. **Archive, unarchive, or delete** another session. DSH itself only archives; delete also removes the session's files (to a trash folder by default).

It ships **6 agent tools** and **1 agent skill**:

| Kind | Name | Purpose |
|---|---|---|
| tool | `session_list` | Structured list of sessions and workspaces |
| tool | `session_read` | Read a session's recent messages without waking it; your unfinished messages and its requests for you |
| tool | `session_create` | New session in a (new) workspace, optional first message that reports back |
| tool | `session_send` | Send a task and get its result, failure, or requests back; answer a request with `request_id` |
| tool | `session_command` | `compact`, or `model` (show or switch a session's model) |
| tool | `session_delete` | Delete, archive, or unarchive a session (archived ones included) |
| skill | `session-handoff` | Handoff workflow, result statuses, and request etiquette, loaded on demand |

The tools give the capability; the skill gives the procedure. Only the skill's name and description sit in every prompt, so the detailed workflow costs nothing until an agent needs it.

## Install

```sh
git clone https://github.com/RolandXMR/dsh-session-handoff
```

Then in DSH: **Plugins → Add plugin → local directory**, and pick the clone. An agent with `plugin_manager` can run `install_bundle` with the absolute directory as `target`.

## How it works

| Operation | Host service |
|---|---|
| List | `sessionController.list` joined with `workspaceRegistry` (workspace, archived, pinned) |
| Read | `sessionController.events` (does not activate the session) |
| Create | `workspaceRegistry.create(path)` then `sessionController.create({ workspaceId })` |
| Send | `sessionController.resolveAgent`, then `agent.followup` / `agent.steer`, then `sessions.flush` (the same path the official scheduler uses) |
| Result | Host events: `agent/inbox/claimed` (the message entered turn N), `session/event` (assistant text and tool calls of turn N, then `turn/end` with its reason), `agent/inbox/discarded`, `agent/disposed`, and `agent/status` idle as a safety net |
| Requests | prepended listeners on the Host waterfalls `approval/request` and `user-questions/request`; a request from a target whose tracked turn runs is held and handed to the sender (in its waiting `session_send` result, or as a peer message), and resolved with its answer; on timeout, `decision: "human"`, a deleted sender, a one-way message, a sender without the access below, an ambiguous owner, or plugin unload it continues down the chain to the user |
| Report back | peer message to the sender: `steer` into its running turn, otherwise `followup`, which wakes it |
| Compact | the command runtime's `/compact` in the target's scope, else `compaction.compactNow` |
| Archive / unarchive | `workspaceRegistry.archiveSession(id, { stopActivity })` / `unarchiveSession` |
| Delete | archive (gates further steps), `sessions.flush`, workspace `detachSession`, then move the log directories found through `sessionPersistence.locate` (the session and every subagent session below it) plus `rewind-snapshots/<id>` and `storages/session_projcache/sessions/<id>.json` to `~/.dsh/session-handoff-trash/<time>-<id>/`; optional `workspaceRegistry.delete` of a now-empty workspace |

Design choices:

- **Provenance.** A sent message uses DSH's own `agent-message` source, the one agents use with `send_message`. The target sees a peer message, and DSH's human-only checks (for example goal edits) do not count it as user input. The plugin never calls `sessionController.prompt`, and uses `commands.execute` only for `/compact`, which sends nothing to the model: both record the action as typed by the human.
- **No runtime dependencies.** Services are reached through `ctx.get`, so the bundle installs without resolving `@deepseek-ai/*` packages.
- **Subagents are excluded.** Tools are registered with a `when` condition that admits only top-level sessions.

### Model switching

`session_command` with `command: "model"` shows a session's model (`list_models: true` adds the available models by provider; `model` and `provider` then filter that list) or, with `action: "set"`, switches it: pass `model` (and `provider` when the id exists in several providers) and optionally `reasoning_effort`. `session_create` takes the same `provider`, `model`, and `reasoning_effort` for the new session. The switch records a `model/selection` event, exactly as the composer's model picker does, and takes effect from the session's next step; DSH adds its own model-switch notice to the conversation. Unlike the picker, it does not change the user's default model for new sessions.

### Call and return

`session_send` opens an exchange for the message before delivering it, then follows the target through Host events. The exchange ends at the `turn/end` of the turn that claimed the message:

| `turn/end` reason | `status` |
|---|---|
| `completed`, `max-tokens` (with a warning) | `completed` |
| `error`, `blocked`, `interrupted` | `failed`, with `error` |
| `aborted`, or the message discarded or never run | `cancelled` |

The result carries `response` (the last assistant text of that turn, cut at `maxReplyChars`) and, with `include_steps`, the intermediate texts and tool calls. While the sender waits, the result is its tool result; afterwards it is a `[Reply from session …]` message. The bracketed first line ends with the hop count of the message it answers (`· hop 1`), which is how a chain of new messages is counted; call and return does not add a hop. The limit itself is not written into the message.

A turn can carry more than one sender's message: a `steer` joins the running turn. The turn's final text is then the answer to the turn, not to one message, so every result of that turn carries `sharedTurn: true` and the other messages in `sharedWith`. A prompt raised in such a turn has no single owner, and the plugin does not guess one: it goes to the user.

Exchanges are kept in memory. A DSH restart or a plugin reload forgets them, and their held requests go to the user.

A failed turn is reported once and then dropped. DSH keeps the message in the target's transcript with no reply of its own, so a later turn there can still act on it. The plugin therefore adds a `note` to a failed result, and the next message from the same sender to that session opens with a line telling the target to treat the unanswered message as abandoned. A completed exchange clears that reminder.

### Who may answer a target's requests

`forwardRequests` turns the forwarding on, but a sender answers only when it has the authority to do what it is approving:

- its own session already runs with full file access (`sandboxPolicy`, `danger-full-access`), so answering cannot widen what it could do itself; or
- it asked for the role with `accept_requests: true` on the message that started the turn.

Otherwise the prompt goes to the user. There is no `always allow` in either case: a decision is for this call or this session only. This mirrors how DSH delegates to a subagent — the child does not gain approval rights the parent does not have.

### Deleting sessions

DSH 0.2.x has no session-delete API, only archive. `session_delete` archives first, so the session can never take another step, then moves its files out. The session's Agent may stay in memory until DSH restarts; the plugin hides it from its own tools, and DSH drops it on restart because its log is gone. To restore, move the folders from the trash back to the same place under `~/.dsh` and restart DSH.

The trash keeps the newest 20 deletions (`~/.dsh/session-handoff-trash`) and prunes older roots on the next delete, so it cannot grow without bound. A file that refuses to move is reported in a `partial` result (`stuck`, with the path and the error) instead of aborting the delete: the session stays archived and listed, so the delete can simply be repeated.

## Verified live (DSH 0.2.2-rc.5 Desktop, 2026-12-07)

| Check | Result |
|---|---|
| Tools appear in a top-level session; skill appears in the catalog | ok (loaded without restart after install) |
| `session_list` across 5 workspaces | ok |
| `session_read` of an idle session | ok, target stayed idle |
| `session_create` in a missing directory with `create_directory: true` | ok: directory, workspace, and session created; first message woke it; reply returned with `wait_seconds` |
| `session_send` with `wait_seconds` | ok: reply returned; target identified the sender as another session, not the user |
| Send to own session | refused |
| `compact` | ok in 0.1.3: runs through the command runtime in the target's scope (`Compacted 21 history items (~23059 tokens)`) |
| Hop counting on replies | ok in 0.1.2+: a reply sent in a turn started by a hop-1 message went out as hop 2 |
| Peer frame without `wait_seconds` | ok: an FYI message got no reply |
| `include_archived` on `session_list`; `session_read` of an archived session | ok |
| Code reload after editing the linked package | ok: toggle the plugin off and on in Plugins (no restart needed once installed) |
| `compact` on Relay Check (0.4.0 session) | ok: `Compacted 99 history items (~89229 tokens)`; next `session_send` answered `healthy` with its earlier context intact |
| `model` show with `list_models` and a `model` filter | ok: `hydrogen` returned the four Gemini 4 Hydrogen variants |
| `model` set to `cursor-subscription/gemini-4-hydrogen-high`, then back to `sipo/gpt-6.1-sol-algorithm` with `reasoning_effort: high` | ok: the log shows `model/selection`, DSH's model-changed notice, and the next request header on the new route; the reply named the new model; the user's default model stayed unchanged |
| `session_delete` of two test sessions with `stop_running` and `remove_empty_workspace` | ok: logs moved to `~/.dsh/session-handoff-trash/…`, both workspaces unregistered, sessions gone from the sidebar (0.4.0 also removes the emptied project folder) |

### Call and return (0.5.0, re-run 2026-12-07 after a DSH restart)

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

## Guards

| Guard | Default |
|---|---|
| Send to self, archived, or subagent sessions | refused |
| Sessions in other workspaces | allowed (`allowCrossWorkspace`); set it to false to refuse |
| Spacing per sender→target | 10 s |
| Sends per sender per minute | 6 |
| Hop limit for peer-message chains | 3 |
| Retries of the same tool call | deduplicated |
| Directory roots for `session_create` | `~` |
| Create a missing directory | only with `create_directory: true` |
| Approval prompts and questions during a turn your message started | come to a sender that has full file access or asked with `accept_requests` (`forwardRequests`); the user otherwise, and after `answerTimeoutSeconds` 600 |
| Persistent grants ("Always allow") and plan reviews by an agent | never |
| A prompt in a turn carrying more than one sender's message | the user decides; no sender is guessed |
| Answering a request of another sender's task | refused |
| Delete or archive your own session | refused |
| Delete or archive a running session | refused unless `stop_running: true` |
| Delete | on (`allowSessionDelete`); files go to a trash folder (`trashDeletedSessions`) |
| Trash retention | the newest 20 deletions; older roots are pruned on the next delete |
| Unregister the workspace on delete | only with `remove_empty_workspace: true`, and only when it has no other session; the directory is never touched |
| Characters per sent message / per read message / per reported response | 8000 / 2000 / 8000 |

## Configuration

Override in the profile's `cordis.patch.yml` row `session-handoff`:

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
    maxMessageChars: 8000
    maxReadChars: 2000
    maxReplyChars: 8000
    forwardRequests: true      # 0.4 name: allowAgentAnswers
    answerTimeoutSeconds: 600
    allowSessionDelete: true
    trashDeletedSessions: true
```

## Develop

```sh
npm run check   # syntax check + offline smoke test with mocked Host services
```

## License

MIT
