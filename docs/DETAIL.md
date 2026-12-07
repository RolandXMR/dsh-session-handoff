# Session handoff

Agents in one DSH session can find, read, create, and message other sessions, and run `/goal` or `/compact` in them, answer their approval prompts and questions, and archive or delete them.

## Tools

| Tool | What it does |
|---|---|
| `session_list` | Lists sessions and workspaces as structured rows: id, title, workspace, running, last update, archived, pinned. `include_archived` adds archived sessions. |
| `session_read` | Reads the newest messages of a session, archived ones included, without waking it. Pages backwards. |
| `session_create` | Creates a session in a workspace. Registers a new directory as a workspace, and creates the directory when asked. Can send a first message. |
| `session_send` | Sends a message that starts a turn in the target, even when it is idle. Can wait for the reply. |
| `session_command` | Compacts an idle session; shows, sets, edits, or clears its goal; shows, sets, or clears who answers its prompts; or shows or switches its model. |
| `session_respond` | Answers a tool approval or question that a managed session is waiting on. Sessions you create are managed by you unless you choose otherwise. |
| `session_delete` | Deletes, archives, or unarchives a session. Delete archives it first, then moves its files and its subagent sessions to a trash folder. |

The bundled `session-handoff` skill tells the agent how to write a self-contained handoff and how to treat peer messages.

## Safety

- Only top-level sessions get the tools. Subagents do not.
- A sent message is recorded as a message from another agent, never as user input.
- No sending to the caller itself, to archived sessions, or to subagent sessions.
- Rate limits per target and per minute, and a hop limit that stops A→B→A loops.
- New workspaces only under `allowedRoots` (default: home directory). Missing directories are created only with `create_directory: true`.
- Goal pause and resume are off by default (`allowGoalPauseResume`).
- A managed session's approvals and questions go to its managing agent, and to you when the agent passes them on or does not answer within 10 minutes. Agents cannot grant "Always allow" by default (`allowPersistentGrants`). macOS privacy permissions still need you.
- No archiving or deleting the caller itself. A running session is refused unless `stop_running` is set. Deleted files go to `~/.dsh/session-handoff-trash/` by default (`trashDeletedSessions`); turn delete off with `allowSessionDelete: false`.

## Configuration

Edit the `session-handoff` row in the profile patch: `allowedRoots`, `allowCrossWorkspace`, `maxHops`, `minSendIntervalSeconds`, `maxSendsPerMinute`, `maxWaitSeconds`, `allowGoalPauseResume`, `allowSessionDelete`, `trashDeletedSessions`, `allowAgentAnswers`, `defaultAnswerer`, `answerTimeoutSeconds`, `allowPersistentGrants`.
