# Session handoff

Agents in one DSH session can find, read, and create other sessions, and send them tasks the way they use subagents: the final response comes back to the sender, and so do failures, approval prompts, and questions, which the sender can answer.

## Tools

| Tool | What it does |
|---|---|
| `session_list` | Lists sessions and workspaces as structured rows: id, title, workspace, running, the last human prompt (`updatedAt`), archived, pinned. A session woken only by peer messages keeps the prompt time it last had, so that field is not an activity clock. `include_archived` adds archived sessions. |
| `session_read` | Reads the newest messages of a session, archived ones included, without waking it. Also shows your unfinished messages to it, its requests waiting for you, and any reply this plugin could not deliver (`missedReplies`). |
| `session_create` | Creates a session in a workspace. Registers a new directory as a workspace, and creates the directory when asked. Can send a first message, which reports back like `session_send`. |
| `session_send` | Sends a task that starts a turn in the target. Returns its final response within `wait_seconds`, or delivers it later as a message. Also answers the target's approval prompts and questions, as the user would, and can set the target's permission preset first (`permission`). A reply that answers a turn shared with another sender says so (`sharedTurn`, `sharedWith`). |
| `session_command` | Compacts an idle session, shows or switches its model, or shows or switches its permission preset. |
| `session_delete` | Deletes, archives, or unarchives a session. Delete archives it first, then moves its files and its subagent sessions to a trash folder. |

The bundled `session-handoff` skill tells the agent how to write a self-contained task, read the result, and answer requests.

## Sessions side card

A **Sessions** tab in the side card shows which sessions are working right now and which session handed work to which. If you have Better Sidebar it sits beside Files and Tasks; otherwise it is in DSH's right sidebar. Open it from the **+** menu.

- **One panel, no filters:** the sessions at work, plus every session a handoff ties to one of them, plus any session that finished while the reader was elsewhere (the sidebar's unread dot, drawn in the unread colour). The first are drawn in the accent, a handoff partner in grey with an *Idle* pill; a session that is none of these gets no card, and neither does an archived or deleted one (its handoff stays on record and in the counts, but it draws no ghost card and no arrow to nothing). Handoffs count from the last 24 hours, 7 days, or 30 days — the card's one control, sitting in the strip at the bottom beside the legend.
- **Diagram:** every session is a card and every handoff an arrow, a sender above the sessions it handed work to. A session at work with no handoff is still a card, handoffs or not. Sessions with no handoff share one band at the bottom. Cards carry the state pill, the workspace, the name and the message or question in hand, over a bar with what the session is doing right now. A handoff leaves the sender straight down, bends once, and enters the receiver straight down under an open chevron; its state is carried by weight and motion as well as colour — hairline ink at rest, dotted ink when a message waits in an inbox, the accent plus a dot walking the wire while the receiver works on it, amber with the dots marching backwards while an answer is owed. Two labels that would collide step apart. A link that would pass behind a card is routed around it. The layout takes the card's width: two columns, a third when dragged wide, and below two columns it scales the canvas instead of stacking into one column. Everything is centred — the bands, the levels, the short last row of a wrapped level, and a short diagram in the panel. The canvas is fitted to the panel and floored inside it, so the card never grows a horizontal scrollbar; the diagram is the only scroller and the legend and the handoff window stay pinned.
- **Handoff state:** a pill and the card's bar show whether the session is *working*, *waiting* for an answer, *needs to answer*, has a message *queued*, or is *idle* — the grey cards that are only the other end of a handoff. Waiting is amber on both sides: the session that asked, and the sender that owes the answer.
- **The window:** clicking a card opens a small window beside it, the way the Tasks card shows a task: what the session is doing now, the sessions it is linked to, and its handoff history. It goes under the card, else beside it, else over it — never off-screen and never on top of its own card; only its middle scrolls. Escape, a click outside, or the card leaving the viewport closes it. **Open session** switches to it, and a session named inside the window moves the window there.

Earlier handoffs are read once from the session logs. New ones are added as they happen. A session that only peer messages woke never advances its prompt time, so sessions tied to a handoff are reread every five minutes and kept for 180 days, not 30.

## Safety

- Only top-level sessions get the tools. Subagents do not.
- A sent message is recorded as a message from another agent, never as user input.
- No sending to the caller itself, to archived sessions, or to subagent sessions. `allowCrossWorkspace: false` limits every tool to the caller's own workspace, compared by real path, so a symlinked spelling of the same directory still counts as one workspace.
- Rate limits: 10 seconds between messages from one sender to the same target, and 6 messages per minute from one sender in total. A hop limit (`maxHops`) stops chains of sessions messaging each other. Each frame's first line carries the hop count; the limit itself is not shown.
- While a turn started by another session runs, its approval prompts and questions go to that session, as they would go to you; it decides, or passes them to you. A sender that sends with `accept_requests: false` leaves them to you, and so does a prompt raised in a turn that carries more than one sender's message (no sender is guessed). There is no time limit unless `answerTimeoutSeconds` is set, and a request still unanswered when the asking turn ends goes to you rather than leaving the target waiting. A sender can also switch another session's permission preset. Agents can allow once or for a session, never "Always allow". Plan reviews stay with you. Turn this off with `forwardRequests: false`. macOS privacy permissions still need you.
- A reply travels as a peer message. Unloading the plugin writes the messages no sender is waiting inline to `~/.dsh/session-handoff/inflight.json`, and the next load tells those senders their message was abandoned instead of letting them wait for an answer that can never come. A reply that no message could carry (the sender closed, was deleted, or reloaded) is retried once and then kept for `session_read` rather than dropped.
- New workspaces only under `allowedRoots` (default: home directory). Missing directories are created only with `create_directory: true`.
- No archiving or deleting the caller itself. A running session is refused unless `stop_running` is set. Deleted files go to `~/.dsh/session-handoff-trash/` by default (`trashDeletedSessions`), which keeps the newest 20 deletions and prunes older ones; turn delete off with `allowSessionDelete: false`. A file that cannot be moved is reported in a `partial` result and the session stays archived and listed, so the delete can be repeated.

## Configuration

Edit the `session-handoff` row in the profile patch: `allowedRoots`, `allowCrossWorkspace`, `maxHops`, `minSendIntervalSeconds`, `maxSendsPerMinute`, `maxWaitSeconds`, `maxMessageChars`, `maxReadChars`, `maxReplyChars`, `forwardRequests`, `answerTimeoutSeconds`, `allowSessionDelete`, `trashDeletedSessions`.
