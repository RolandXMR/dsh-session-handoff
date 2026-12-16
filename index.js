/**
 * dsh-session-handoff — let an agent find, read, create, message, and run
 * commands in other DeepSeek Harness sessions, with subagent-style call and
 * return: a message sent with session_send reports the target's final
 * response, failures, approval prompts, and questions back to the sender.
 *
 * Six tools, registered once on the Host and admitted only for top-level
 * sessions (subagents never see them):
 *   session_list, session_read, session_create, session_send, session_command,
 *   session_delete
 *
 * A bundled skill (`skills/session-handoff/SKILL.md`) carries the handoff
 * workflow, so the tools stay short and the instructions load on demand.
 *
 * @module dsh-session-handoff
 */

import { callerOf, isTopLevel, readConfig } from './lib/util.js'
import { listSessions, readSession } from './lib/sessions.js'
import { SendLedger, createSession, deliver } from './lib/delivery.js'
import { runCommand } from './lib/command.js'
import { removeSession } from './lib/remove.js'
import { Exchanges } from './lib/exchange.js'
import { HandoffHistory, boardSnapshot } from './lib/board.js'
import { ActivityLog } from './lib/activity.js'
import { registerRoutes } from './lib/routes.js'

export const name = 'dsh-session-handoff'
export const inject = ['tools']

/** Compile an author-facing parameter map into the object schema the model sees. */
function parameters(spec) {
  const properties = {}
  const required = []
  for (const [key, node] of Object.entries(spec)) {
    const { required: isRequired, ...schema } = node
    properties[key] = schema
    if (isRequired === true) required.push(key)
  }
  return { type: 'object', additionalProperties: false, properties, ...(required.length === 0 ? {} : { required }) }
}

/** One tool whose value renders as pretty JSON. */
function tool({ name: toolName, description, params, run }) {
  return {
    name: toolName,
    description,
    parameters: parameters(params),
    output: {
      schema: { type: 'object' },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    },
    execute: run,
  }
}

function createTools(ctx, config, ledger, exchanges) {
  const answers = {
    type: 'array',
    description: 'With request_id, for several questions or a multi-select question: one item per question id.',
    items: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string' },
        selected: { type: 'array', items: { type: 'string' }, description: 'Option labels.' },
        custom: { type: 'string', description: 'Free-text answer.' },
      },
      required: ['id'],
    },
  }
  return [
    tool({
      name: 'session_list',
      description: 'List ordinary DSH sessions across workspaces as structured rows (id, title, workspace, running, updatedAt, archived, pinned). Without a workspace filter it also lists the workspaces.',
      params: {
        workspace: { type: 'string', description: 'Workspace id or absolute path. Default: all workspaces.' },
        status: { type: 'string', enum: ['any', 'running', 'idle'], description: 'Default any.' },
        query: { type: 'string', description: 'Case-insensitive match on title or session id.' },
        include_archived: { type: 'boolean', description: 'Also list archived sessions. Default false.' },
        limit: { type: 'integer', description: 'Default 20.' },
        offset: { type: 'integer', description: 'Default 0.' },
      },
      run: (args, exec) => listSessions(ctx, callerOf(exec), args, exec.signal),
    }),
    tool({
      name: 'session_read',
      description: 'Read the newest messages of another session, archived ones included, without waking it. Also shows your unfinished messages to it, its requests waiting for your answer, and any reply this plugin could not deliver.',
      params: {
        session_id: { type: 'string', required: true, description: 'Id from session_list.' },
        max_messages: { type: 'integer', description: 'Default 10.' },
        max_chars: { type: 'integer', description: 'Characters kept per message and per tool call. Default 2000 per message (maxReadChars) and 300 per tool call; up to 20000. A cut entry says so and can be re-read with a larger value.' },
        before_seq: { type: 'integer', description: 'nextBeforeSeq from the previous page.' },
        include_tools: { type: 'boolean', description: 'Also list tool calls as one-line summaries. Default false.' },
      },
      run: (args, exec) => readSession(ctx, callerOf(exec), args, config, exec.signal, exchanges),
    }),
    tool({
      name: 'session_create',
      description: 'Create a new top-level session in a workspace, registering the directory as a workspace when it is new, and optionally hand it a first message. The first message reports back like session_send.',
      params: {
        path: { type: 'string', description: 'Absolute directory (~ allowed). Default: this session\'s workspace.' },
        create_directory: { type: 'boolean', description: 'Create the directory when missing. Default false.' },
        title: { type: 'string', description: 'Sidebar title for the new session.' },
        message: { type: 'string', description: 'Self-contained first message; the new session has none of your context.' },
        preset: { type: 'string', description: 'Agent preset id, such as "standard" or "ptc". Overrides inherit_preset.' },
        inherit_preset: { type: 'boolean', description: 'Use this session\'s agent preset when preset is not set. Default true.' },
        wait_seconds: { type: 'integer', description: 'As in session_send. Default 0.' },
        notify: { type: 'boolean', description: 'As in session_send. Default true.' },
        include_steps: { type: 'boolean', description: 'As in session_send. Default false.' },
        accept_requests: { type: 'boolean', description: 'As in session_send.' },
        permission: { type: 'string', description: 'Permission preset for the new session, as in session_send.' },
        provider: { type: 'string', description: 'Provider of model; optional when the model id is unique.' },
        model: { type: 'string', description: 'Model id for the new session. Default: the user\'s default model.' },
        reasoning_effort: { type: 'string', description: 'Reasoning effort id for model.' },
      },
      run: (args, exec) => createSession(ctx, callerOf(exec), ledger, config, args, exec, exchanges),
    }),
    tool({
      name: 'session_send',
      description: 'Send a message to another session and get its result back, like a subagent: its final response, a failure, or an approval prompt or question it needs you to answer. Waits up to wait_seconds; anything later arrives as a message from that session. With request_id, answers that session\'s pending request instead of sending. The target sees a peer agent message, not user input.',
      params: {
        session_id: { type: 'string', required: true, description: 'Id from session_list or session_create.' },
        text: { type: 'string', description: 'Self-contained message. With request_id: the answer to a single question (an option label or free text).' },
        mode: { type: 'string', enum: ['queue', 'steer'], description: 'queue (default) runs after the target\'s current turn; steer joins its running turn at the next step.' },
        wait_seconds: { type: 'integer', description: 'Wait up to this long for the result. Default 0: return at once; the result arrives later as a message.' },
        notify: { type: 'boolean', description: 'Report the result and requests back to you. Default true; false sends a one-way message.' },
        include_steps: { type: 'boolean', description: 'Also report its intermediate texts and tool calls. Default false.' },
        accept_requests: { type: 'boolean', description: 'Default true: that session\'s approval prompts and questions during the turn this message starts come to you, as they would come to the user. false leaves them to the user.' },
        permission: { type: 'string', description: 'Switch that session\'s permission preset (such as "workspace-write" or "danger-full-access") before sending. session_command permission show lists them.' },
        request_id: { type: 'string', description: 'Answer this pending request from the session instead of sending a message.' },
        decision: { type: 'string', enum: ['allow', 'deny', 'human'], description: 'With request_id, for an approval: allow once, deny, or human (pass it to the user).' },
        answers,
      },
      run: (args, exec) => deliver(ctx, callerOf(exec), ledger, config, args, exec, exchanges),
    }),
    tool({
      name: 'session_command',
      description: 'Compact another idle session\'s history, show or switch its model, or show or switch its permission preset.',
      params: {
        session_id: { type: 'string', required: true, description: 'Id from session_list.' },
        command: { type: 'string', enum: ['compact', 'model', 'permission'], required: true },
        action: { type: 'string', enum: ['show', 'set'], description: 'Model and permission. Default show.' },
        preset: { type: 'string', description: 'Permission set: preset name from permission show.' },
        provider: { type: 'string', description: 'Model set: provider id, optional when the model id is unique. Show with list_models: only this provider.' },
        model: { type: 'string', description: 'Model set: exact model id. Show with list_models: filter by id or name substring.' },
        reasoning_effort: { type: 'string', description: 'Model set: reasoning effort id.' },
        list_models: { type: 'boolean', description: 'Model show: also list available models by provider. Default false.' },
      },
      run: (args, exec) => runCommand(ctx, callerOf(exec), args, config, exec.signal, exchanges.activity),
    }),
    tool({
      name: 'session_delete',
      description: 'Delete, archive, or unarchive another session, archived ones included. Delete archives the session, then moves its log and its subagent sessions out of DSH (to a trash folder by default); a running session is refused unless stop_running is set. Delete only when the user asked. Archive hides a session reversibly.',
      params: {
        session_id: { type: 'string', required: true, description: 'Id from session_list (use include_archived for archived sessions).' },
        action: { type: 'string', enum: ['delete', 'archive', 'unarchive'], description: 'Default delete.' },
        stop_running: { type: 'boolean', description: 'Stop a running turn, its subagents, jobs, and schedules first instead of refusing. Default false.' },
        remove_empty_workspace: { type: 'boolean', description: 'Delete only: also unregister the workspace when no session remains in it. Its directory is not touched. Default false.' },
      },
      run: (args, exec) => removeSession(ctx, callerOf(exec), args, config, exec.signal, exchanges),
    }),
  ]
}

/**
 * Register the six tools for top-level sessions, the exchange tracker, and the
 * handoff history behind the Sessions page.
 */
export function apply(ctx, rawConfig) {
  const config = readConfig(rawConfig)
  const ledger = new SendLedger()
  const activity = new ActivityLog(ctx)
  const exchanges = new Exchanges(ctx, config, undefined, activity)
  exchanges.install()
  const history = new HandoffHistory(ctx)
  history.install()
  const when = ({ agent }) => agent !== undefined && isTopLevel(agent)
  const definitions = createTools(ctx, config, ledger, exchanges)
  if (typeof ctx.tools.include === 'function' && typeof ctx.tools.definitions !== 'function') {
    // The root reads this source for each Agent. The unscoped view advertises
    // all names to DSH for conflict detection and preset restrictions.
    const byName = new Map(definitions.map(definition => [definition.name, definition]))
    const admits = agent => agent === undefined || when({ agent })
    ctx.effect(() => ctx.tools.include({
      get: (name, agent) => admits(agent) ? byName.get(name) : undefined,
      getAll: agent => admits(agent) ? definitions : [],
    }), 'session-handoff: tool registry')
  } else {
    for (const definition of definitions) {
      ctx.effect(() => ctx.tools.register(definition, { when }), `session-handoff: ${definition.name}`)
    }
  }
  registerRoutes(ctx, {
    board: body => boardSnapshot(ctx, history, exchanges, { rescan: body.rescan === true }),
  })
}
