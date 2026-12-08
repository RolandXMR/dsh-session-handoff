# Session handoff

Agents in one DSH session can find, read, and create other sessions, and send them tasks the way they use subagents: the final response comes back to the sender, and so do failures, approval prompts, and questions, which the sender can answer.

## Tools

| Tool | What it does |
|---|---|
| `session_list` | Lists sessions and workspaces as structured rows: id, title, workspace, running, last update, archived, pinned. `include_archived` adds archived sessions. |
| `session_read` | Reads the newest messages of a session, archived ones included, without waking it. Also shows your unfinished messages to it and its requests waiting for you. |
| `session_create` | Creates a session in a workspace. Registers a new directory as a workspace, and creates the directory when asked. Can send a first message, which reports back like `session_send`. |
| `session_send` | Sends a task that starts a turn in the target. Returns its final response within `wait_seconds`, or delivers it later as a message. Also answers the target's approval prompts and questions, as the user would, and can set the target's permission preset first (`permission`). A reply that answers a turn shared with another sender says so (`sharedTurn`, `sharedWith`). |
| `session_command` | Compacts an idle session, shows or switches its model, or shows or switches its permission preset. |
| `session_delete` | Deletes, archives, or unarchives a session. Delete archives it first, then moves its files and its subagent sessions to a trash folder. |

The bundled `session-handoff` skill tells the agent how to write a self-contained task, read the result, and answer requests.

## Sessions side card

A **Sessions** tab in the side card shows which sessions are working right now and which session handed work to which. If you have Better Sidebar it sits beside Files and Tasks; otherwise it is in DSH's right sidebar. Open it from the **+** menu.

- **Filters:** Working, Linked, or All. Handoffs count from the last 24 hours, 7 days, or 30 days.
- **Tree view:** each sender, with the sessions it handed work to nested beneath it.
- **Map view:** the same links as arrows from sender to receiver.
- **Handoff state:** a chip shows whether the receiver is *working on it*, has the message *queued*, or *asks for an answer*. Waiting is shown in amber on both sides: the session that asked, and the sender that *needs to answer*.
- **Session details:** select a session to see what it is doing now, the sessions it is linked to, and its handoff history. **Open session** switches to it.

Earlier handoffs are read once from the session logs. New ones are added as they happen.

## Safety

- Only top-level sessions get the tools. Subagents do not.
- A sent message is recorded as a message from another agent, never as user input.
- No sending to the caller itself, to archived sessions, or to subagent sessions. `allowCrossWorkspace: false` limits every tool to the caller's own workspace, compared by real path, so a symlinked spelling of the same directory still counts as one workspace.
- Rate limits: 10 seconds between messages from one sender to the same target, and 6 messages per minute from one sender in total. A hop limit (`maxHops`) stops chains of sessions messaging each other. Each frame's first line carries the hop count; the limit itself is not shown.
- While a turn started by another session runs, its approval prompts and questions go to that session, as they would go to you; it decides, or passes them to you. A sender that sends with `accept_requests: false` leaves them to you, and so does a prompt raised in a turn that carries more than one sender's message (no sender is guessed). There is no time limit unless `answerTimeoutSeconds` is set. A sender can also switch another session's permission preset. Agents can allow once or for a session, never "Always allow". Plan reviews stay with you. Turn this off with `forwardRequests: false`. macOS privacy permissions still need you.
- New workspaces only under `allowedRoots` (default: home directory). Missing directories are created only with `create_directory: true`.
- No archiving or deleting the caller itself. A running session is refused unless `stop_running` is set. Deleted files go to `~/.dsh/session-handoff-trash/` by default (`trashDeletedSessions`), which keeps the newest 20 deletions and prunes older ones; turn delete off with `allowSessionDelete: false`. A file that cannot be moved is reported in a `partial` result and the session stays archived and listed, so the delete can be repeated.

## Configuration

Edit the `session-handoff` row in the profile patch: `allowedRoots`, `allowCrossWorkspace`, `maxHops`, `minSendIntervalSeconds`, `maxSendsPerMinute`, `maxWaitSeconds`, `maxMessageChars`, `maxReadChars`, `maxReplyChars`, `forwardRequests`, `answerTimeoutSeconds`, `allowSessionDelete`, `trashDeletedSessions`.
