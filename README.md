# dsh-session-handoff

Session handoff and communication for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH 0.2.2-rc.5 and later 0.2.x).

An agent in one session can:

1. **Create** a new top-level session in a workspace, including a brand-new directory, and hand it a first message.
2. **List** sessions and workspaces as structured rows.
3. **Read** another session, and **send** it a message that starts a turn even when it is idle.
4. **Run commands** in another session: `/compact`, and `/goal` show, set, edit, clear (pause and resume are opt-in).

It ships **5 agent tools** and **1 agent skill**:

| Kind | Name | Purpose |
|---|---|---|
| tool | `session_list` | Structured list of sessions and workspaces |
| tool | `session_read` | Read a session's recent messages without waking it |
| tool | `session_create` | New session in a (new) workspace, optional first message |
| tool | `session_send` | Peer message that wakes the target; optional wait for reply |
| tool | `session_command` | `compact`, or `goal` actions |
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

Design choices:

- **Provenance.** A sent message uses DSH's own `agent-message` source, the one agents use with `send_message`. The target sees a peer message, and DSH's human-only checks (for example goal edits) do not count it as user input. The plugin never calls `sessionController.prompt` or `commands.execute`, because both record the action as typed by the human.
- **No runtime dependencies.** Services are reached through `ctx.get`, so the bundle installs without resolving `@deepseek-ai/*` packages.
- **Subagents are excluded.** Tools are registered with a `when` condition that admits only top-level sessions.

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
```

## Develop

```sh
npm run check   # syntax check + offline smoke test with mocked Host services
```

## License

MIT
