/**
 * dsh-session-handoff — let an agent find, read, create, message, and run
 * commands in other DeepSeek Harness sessions.
 *
 * Seven tools, registered once on the Host and admitted only for top-level
 * sessions (subagents never see them):
 *   session_list, session_read, session_create, session_send, session_command,
 *   session_respond, session_delete
 *
 * A session can be managed by another: its approval prompts and questions go
 * to the managing agent first (lib/answerer.js), then to the user.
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
import { AnswerBroker } from './lib/answerer.js'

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

function createTools(ctx, config, ledger, broker) {
  return [
    tool({
      name: 'session_list',
      description: 'List ordinary DSH sessions across workspaces as structured rows (id, title, workspace, running, updatedAt, archived, pinned). Without a workspace filter it also lists the workspaces.',
      params: {
        workspace: { type: 'string', description: 'Workspace id or absolute path. Default: all workspaces.' },
        status: { type: 'string', enum: ['any', 'running', 'idle'], description: 'Default any.' },
        query: { type: 'string', description: 'Case-insensitive match on title or session id.' },
        include_archived: { type: 'boolean', description: 'Also list archived sessions; session_read and session_delete accept them. Default false.' },
        limit: { type: 'integer', description: 'Default 20.' },
        offset: { type: 'integer', description: 'Default 0.' },
      },
      run: (args, exec) => listSessions(ctx, callerOf(exec), args, exec.signal, broker),
    }),
    tool({
      name: 'session_read',
      description: 'Read the newest messages of another session, archived ones included, without waking it. Returns user and assistant text with who sent each message; page back with nextBeforeSeq.',
      params: {
        session_id: { type: 'string', required: true, description: 'Id from session_list.' },
        max_messages: { type: 'integer', description: 'Default 10.' },
        before_seq: { type: 'integer', description: 'nextBeforeSeq from the previous page.' },
        include_tools: { type: 'boolean', description: 'Also list tool calls as one-line summaries. Default false.' },
      },
      run: (args, exec) => readSession(ctx, callerOf(exec), args, config, exec.signal, broker),
    }),
    tool({
      name: 'session_create',
      description: 'Create a new top-level session in a workspace, registering the directory as a workspace when it is new, and optionally hand it a first message that starts its work.',
      params: {
        path: { type: 'string', description: 'Absolute directory (~ allowed). Default: this session\'s workspace.' },
        create_directory: { type: 'boolean', description: 'Create the directory when missing. Default false.' },
        title: { type: 'string', description: 'Sidebar title for the new session.' },
        message: { type: 'string', description: 'Self-contained first message; the new session has none of your context.' },
        preset: { type: 'string', description: 'Agent preset id for the new session, such as "standard" or "ptc". Overrides inherit_preset.' },
        inherit_preset: { type: 'boolean', description: 'Use this session\'s agent preset when preset is not set. Default true.' },
        wait_seconds: { type: 'integer', description: 'With message: wait this long for the first reply. Default 0.' },
        answerer: { type: 'string', enum: ['creator', 'human'], description: 'Who answers the new session\'s approval prompts and questions: creator (you, via session_respond; unanswered ones go to the user after a timeout) or human. Default creator.' },
        provider: { type: 'string', description: 'Provider of model; optional when the model id is unique.' },
        model: { type: 'string', description: 'Model id for the new session. Default: the user\'s default model.' },
        reasoning_effort: { type: 'string', description: 'Reasoning effort id for model.' },
      },
      run: (args, exec) => createSession(ctx, callerOf(exec), ledger, config, args, exec, broker),
    }),
    tool({
      name: 'session_send',
      description: 'Send a message to another session; it starts a turn there even when the session is idle. The target sees it as a peer agent message, not as the user.',
      params: {
        session_id: { type: 'string', required: true, description: 'Id from session_list or session_create.' },
        text: { type: 'string', required: true, description: 'Self-contained message.' },
        mode: { type: 'string', enum: ['queue', 'steer'], description: 'queue (default) runs after the target\'s current turn; steer joins its running turn at the next step.' },
        wait_seconds: { type: 'integer', description: 'Wait this long for the reply and return it. Default 0 (return at once).' },
      },
      run: (args, exec) => deliver(ctx, callerOf(exec), ledger, config, args, exec, broker),
    }),
    tool({
      name: 'session_command',
      description: 'Run a session command in another session: compact its history; show, set, edit, clear, pause, or resume its goal; show, set (to you), or clear who answers its approval prompts and questions (answerer); or show or switch its model.',
      params: {
        session_id: { type: 'string', required: true, description: 'Id from session_list.' },
        command: { type: 'string', enum: ['goal', 'compact', 'answerer', 'model'], required: true },
        action: { type: 'string', enum: ['show', 'set', 'edit', 'clear', 'pause', 'resume'], description: 'Default show. Goal pause and resume need allowGoalPauseResume; answerer takes show, set, clear; model takes show, set.' },
        objective: { type: 'string', description: 'Goal objective for set or edit.' },
        max_goal_rounds: { type: 'integer', description: 'Goal round cap for set or edit.' },
        provider: { type: 'string', description: 'Model set: provider id, optional when the model id is unique. Model show with list_models: only this provider.' },
        model: { type: 'string', description: 'Model set: exact model id. Model show with list_models: filter by id or name substring.' },
        reasoning_effort: { type: 'string', description: 'Model set: reasoning effort id.' },
        list_models: { type: 'boolean', description: 'Model show: also list available models by provider (filter with model/provider). Default false.' },
      },
      run: (args, exec) => runCommand(ctx, callerOf(exec), args, config, exec.signal, broker),
    }),
    tool({
      name: 'session_respond',
      description: 'Answer an approval prompt or question that a session you manage is waiting on (you created it, or set yourself as its answerer). Requests arrive as messages or as pendingRequests in session_send, session_create, or session_read results.',
      params: {
        session_id: { type: 'string', required: true, description: 'The session that asked.' },
        request_id: { type: 'string', description: 'Request id; optional when the session has exactly one pending request.' },
        decision: { type: 'string', enum: ['allow', 'deny', 'always', 'human'], description: 'For a tool approval or an approval prompt. always needs allowPersistentGrants. human passes the request to the user.' },
        answer: { type: 'string', description: 'For a single question: an option label, or free text.' },
        answers: {
          type: 'array',
          description: 'For several questions: one item per question id.',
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
        },
      },
      run: async (args, exec) => broker.respond(callerOf(exec), args),
    }),
    tool({
      name: 'session_delete',
      description: 'Delete, archive, or unarchive another session, archived ones included. Delete archives the session, then removes its log and its subagent sessions from DSH (into a trash folder by default); a running session is refused unless stop_running is set. Delete only when the user asked. Archive hides a session reversibly.',
      params: {
        session_id: { type: 'string', required: true, description: 'Id from session_list (use include_archived for archived sessions).' },
        action: { type: 'string', enum: ['delete', 'archive', 'unarchive'], description: 'Default delete.' },
        stop_running: { type: 'boolean', description: 'Stop a running turn, its subagents, jobs, and schedules first instead of refusing. Default false.' },
        remove_empty_workspace: { type: 'boolean', description: 'Delete only: also unregister the workspace when no session remains in it. Its directory is not touched. Default false.' },
      },
      run: (args, exec) => removeSession(ctx, callerOf(exec), args, config, exec.signal, broker),
    }),
  ]
}

/** Register the seven tools for top-level sessions, and the agent answerer. */
export function apply(ctx, rawConfig) {
  const config = readConfig(rawConfig)
  const ledger = new SendLedger()
  const broker = new AnswerBroker(ctx, config)
  broker.install()
  const when = ({ agent }) => agent !== undefined && isTopLevel(agent)
  for (const definition of createTools(ctx, config, ledger, broker)) {
    ctx.effect(() => ctx.tools.register(definition, { when }), `session-handoff: ${definition.name}`)
  }
}
