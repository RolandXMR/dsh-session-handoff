# dsh-session-handoff

Session handoff and communication for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH 0.2.2-rc.5 and later 0.2.x).

An agent in one session can:

1. **Create** a new top-level session in a workspace, including a brand-new directory, and hand it a first message.
2. **List** sessions and workspaces as structured rows.
3. **Read** another session, and **send** it a message that starts a turn even when it is idle.
4. **Run commands** in another session: `/compact`, `/goal` show, set, edit, clear (pause and resume are opt-in), and **switch its model** (also at creation).
5. **Answer for** a session it handed work to: that session's tool approvals and questions (for example computer-use application access) go to the creating agent first, and to the user only if the agent does not answer.
6. **Archive, unarchive, or delete** another session. DSH itself only archives; delete also removes the session's files (to a trash folder by default).

It ships **7 agent tools** and **1 agent skill**:

| Kind | Name | Purpose |
|---|---|---|
| tool | `session_list` | Structured list of sessions and workspaces |
| tool | `session_read` | Read a session's recent messages without waking it |
| tool | `session_create` | New session in a (new) workspace, optional first message |
| tool | `session_send` | Peer message that wakes the target; optional wait for reply |
| tool | `session_command` | `compact`, `goal` actions, `answerer` (who answers a session's prompts), or `model` (show or switch a session's model) |
| tool | `session_respond` | Answer a managed session's approval prompt or question |
| tool | `session_delete` | Delete, archive, or unarchive a session (archived ones included) |
| skill | `session-handoff` | Handoff workflow and peer-message etiquette, loaded on demand |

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
| Wait | `sessionController.wait({ afterSeq })` |
| Compact | `compaction.compactNow` |
| Goal | `goals.get / create / edit / clear / pause / resume` |
| Agent answerer | prepended listeners on the Host waterfalls `approval/request` and `user-questions/request`; a request from a managed session is held, handed to the manager (peer message, or the result of a `session_send`/`session_create` wait the manager is blocked in), and resolved with its `session_respond` answer; on timeout, `decision: "human"`, an unreachable manager, or plugin unload it continues down the chain to the user |
| Archive / unarchive | `workspaceRegistry.archiveSession(id, { stopActivity })` / `unarchiveSession` |
| Delete | archive (gates further steps), `sessions.flush`, workspace `detachSession`, then move the log directories found through `sessionPersistence.locate` (the session and every subagent session below it) plus `rewind-snapshots/<id>` and `storages/session_projcache/sessions/<id>.json` to `~/.dsh/session-handoff-trash/<time>-<id>/`; optional `workspaceRegistry.delete` of a now-empty workspace |

Design choices:

- **Provenance.** A sent message uses DSH's own `agent-message` source, the one agents use with `send_message`. The target sees a peer message, and DSH's human-only checks (for example goal edits) do not count it as user input. The plugin never calls `sessionController.prompt` or `commands.execute`, because both record the action as typed by the human.
- **No runtime dependencies.** Services are reached through `ctx.get`, so the bundle installs without resolving `@deepseek-ai/*` packages.
- **Subagents are excluded.** Tools are registered with a `when` condition that admits only top-level sessions.

### Model switching

`session_command` with `command: "model"` shows a session's model (`list_models: true` adds the available models by provider; `model` and `provider` then filter that list) or, with `action: "set"`, switches it: pass `model` (and `provider` when the id exists in several providers) and optionally `reasoning_effort`. `session_create` takes the same `provider`, `model`, and `reasoning_effort` for the new session. The switch records a `model/selection` event, exactly as the composer's model picker does, and takes effect from the session's next step; DSH adds its own model-switch notice to the conversation. Unlike the picker, it does not change the user's default model for new sessions.

### Agent answerer

A session created with `session_create` is managed by its creator unless `answerer: "human"` is passed; `session_command` with `command: "answerer"` sets, shows, or clears this for any session. The managing agent receives each approval prompt or question as a message (or in its pending wait result) and answers with `session_respond`. The user sees nothing unless the agent passes the request on or does not answer within `answerTimeoutSeconds` (600). Persistent grants such as computer-use "Always allow" stay with the user unless `allowPersistentGrants` is on. Operating-system permissions (macOS Accessibility, Screen Recording) are outside DSH and still need the user once.

The delegation map is stored in `~/.dsh/storages/session-handoff-answerers.json`.

### Deleting sessions

DSH 0.2.x has no session-delete API, only archive. `session_delete` archives first, so the session can never take another step, then moves its files out. The session's Agent may stay in memory until DSH restarts; the plugin hides it from its own tools, and DSH drops it on restart because its log is gone. To restore, move the folders from the trash back to the same place under `~/.dsh` and restart DSH.

## Verified live (DSH 0.2.2-rc.5 Desktop, 2026-12-07)

| Check | Result |
|---|---|
| 5 tools appear in a top-level session; skill appears in the catalog | ok (loaded without restart after install) |
| `session_list` across 5 workspaces | ok |
| `session_read` of an idle session | ok, target stayed idle |
| `session_create` in a missing directory with `create_directory: true` | ok: directory, workspace, and session created; first message woke it; reply returned with `wait_seconds` |
| `session_send` with `wait_seconds` | ok: reply returned; target identified the sender as another session, not the user |
| Send to own session | refused |
| `goal` show / set | ok: target started its goal round by itself and completed it |
| `goal` pause (default config) | refused |
| `compact` | ok in 0.1.3: runs through the command runtime in the target's scope (`Compacted 21 history items (~23059 tokens)`) |
| Hop counting on replies | ok in 0.1.2+: a reply sent in a turn started by a hop-1 message went out as hop 2 |
| Peer frame without `wait_seconds` | ok: an FYI message got no reply |
| `include_archived` on `session_list`; `session_read` of an archived session | ok |
| Code reload after editing the linked package | ok: toggle the plugin off and on in Plugins (no restart needed once installed) |
| `compact` on Relay Check (0.4.0 session) | ok: `Compacted 99 history items (~89229 tokens)`; next `session_send` answered `healthy` with its earlier context intact |
| `model` show with `list_models` and a `model` filter | ok: `hydrogen` returned the four Gemini 4 Hydrogen variants |
| `model` set to `cursor-subscription/gemini-4-hydrogen-high`, then back to `sipo/gpt-6.1-sol-algorithm` with `reasoning_effort: high` | ok: the log shows `model/selection`, DSH's model-changed notice, and the next request header on the new route; the reply named the new model; the user's default model stayed unchanged |
| `session_delete` of two test sessions with `stop_running` and `remove_empty_workspace` | ok: logs moved to `~/.dsh/session-handoff-trash/…`, both workspaces unregistered, sessions gone from the sidebar (0.4.0 also removes the emptied project folder) |

## Guards

| Guard | Default |
|---|---|
| Send to self, archived, or subagent sessions | refused |
| Spacing per sender→target | 10 s |
| Sends per sender per minute | 6 |
| Hop limit for peer-message chains | 3 |
| Retries of the same tool call | deduplicated |
| Directory roots for `session_create` | `~` |
| Create a missing directory | only with `create_directory: true` |
| Goal pause / resume from another session | off |
| Approval prompts and questions of a session you created | answered by you (`allowAgentAnswers`, `defaultAnswerer: creator`); user after `answerTimeoutSeconds` 600 |
| Persistent grants ("Always allow") by an agent | off (`allowPersistentGrants`) |
| Answering for a session you do not manage | refused |
| Delete or archive your own session | refused |
| Delete or archive a running session | refused unless `stop_running: true` |
| Delete | on (`allowSessionDelete`); files go to a trash folder (`trashDeletedSessions`) |
| Unregister the workspace on delete | only with `remove_empty_workspace: true`, and only when it has no other session; the directory is never touched |
| Characters per sent message / per read message | 8000 / 2000 |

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
    allowGoalPauseResume: false
    allowSessionDelete: true
    trashDeletedSessions: true
    allowAgentAnswers: true
    defaultAnswerer: creator   # or human
    answerTimeoutSeconds: 600
    allowPersistentGrants: false
```

## Develop

```sh
npm run check   # syntax check + offline smoke test with mocked Host services
```

## License

MIT
