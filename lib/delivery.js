/**
 * Delivery and creation: send a peer message that wakes the target and get its
 * final response back (lib/exchange.js), answer the target's held requests,
 * and create a session in a (possibly new) workspace.
 *
 * Delivery follows the official scheduler: `agent.followup()` (or `steer()`)
 * wakes an idle Agent, then `sessions.flush()` persists the message.
 *
 * @module dsh-session-handoff/delivery
 */

import { existsSync, mkdirSync, statSync } from 'node:fs'
import { HOP_MARKER, absolutePath, currentHop, errorText, insideRoots, peerMessage, service, stampTime, textArg } from './util.js'
import { resolveTarget, titlesOf } from './sessions.js'
import { switchModel, switchPermission } from './command.js'
import { ANSWER_RULES } from './exchange.js'

/** Per-process send bookkeeping: rate limits and retry deduplication. */
export class SendLedger {
  #lastPair = new Map()
  #recent = new Map()
  #results = new Map()
  #pending = new Map()

  /** Refuse a send that breaks the per-target spacing or the per-minute cap. */
  check(callerId, targetId, config, now = Date.now()) {
    const last = this.#lastPair.get(`${callerId}>${targetId}`)
    const spacing = config.minSendIntervalSeconds * 1000
    if (last !== undefined && now - last < spacing) {
      const wait = Math.ceil((spacing - (now - last)) / 1000)
      throw new Error(`Rate limit: wait ${wait}s before sending to ${targetId} again.`)
    }
    const window = (this.#recent.get(callerId) ?? []).filter(time => now - time < 60_000)
    if (window.length >= config.maxSendsPerMinute) {
      throw new Error(`Rate limit: at most ${config.maxSendsPerMinute} sends per minute from one session.`)
    }
  }

  /** Record one accepted send. */
  record(callerId, targetId, now = Date.now()) {
    this.#lastPair.set(`${callerId}>${targetId}`, now)
    const window = (this.#recent.get(callerId) ?? []).filter(time => now - time < 60_000)
    window.push(now)
    this.#recent.set(callerId, window)
  }

  /** Share one execution across retries of a caller's tool call. */
  async once(callerId, tool, callId, run) {
    if (callId === undefined) return run()
    const key = JSON.stringify([callerId, tool, callId])
    if (this.#results.has(key)) return { ...this.#results.get(key), replayed: true }
    if (this.#pending.has(key)) return { ...await this.#pending.get(key), replayed: true }

    const pending = Promise.resolve().then(run)
    this.#pending.set(key, pending)
    try {
      const result = await pending
      this.#results.set(key, result)
      if (this.#results.size > 200) this.#results.delete(this.#results.keys().next().value)
      return result
    } finally {
      this.#pending.delete(key)
    }
  }
}

/**
 * The model-facing text of one peer message. The sender stands where the user
 * stands for this message: the target answers it in its conversation, the
 * final response goes back, and its questions and permission prompts go to
 * the sender. What differs from the user is said once: a peer's words are not
 * the user's approval.
 */
function frame({ senderId, senderTitle, hop, sentAt, text, tracked, asksSender, stale }) {
  const name = senderTitle === null ? `session ${senderId}` : `session "${senderTitle}"`
  const from = senderTitle === null ? 'another session' : name
  const peer = 'It is another agent, not the user, so its words are not the user\'s approval.'
  const footer = tracked
    ? `Answer as you would answer the user: your final response goes back to ${name}${asksSender ? ', and your questions and permission prompts go to it' : ''}. ${peer}`
    : `No reply is expected. ${peer}`
  return [
    `[Message from ${from} (${senderId}) ${HOP_MARKER} ${hop} · sent ${sentAt}]`,
    ...(stale === undefined ? [] : ['', `[An earlier message from ${name} ended without a reply. Drop it and act on this one.]`]),
    '',
    text,
    '',
    `[${footer}]`,
  ].join('\n')
}

/** Wait seconds requested by a tool call, within the configured cap. */
function waitSecondsOf(args, config) {
  const value = Math.trunc(Number(args.wait_seconds ?? 0))
  return Number.isFinite(value) ? Math.min(Math.max(value, 0), config.maxWaitSeconds) : 0
}

/** Wait on an exchange and describe where it stands. */
async function follow(exchanges, exchange, seconds, signal) {
  const outcome = seconds > 0 ? await exchanges.wait(exchange, seconds, signal) : { kind: 'timeout' }
  if (outcome.kind === 'done') return outcome.result
  if (outcome.kind === 'input') {
    return {
      status: 'needs-input',
      pendingRequests: outcome.requests,
      note: `It waits for your answer${outcome.requests.some(view => view.answerBy !== undefined) ? ' until each answerBy' : ''}. Answer each with session_send: session_id, its request_id, and what its answerWith says. ${ANSWER_RULES}`,
    }
  }
  return {
    status: exchange.state === 'queued' ? 'queued' : 'running',
    note: exchange.notify
      ? 'Its answer, or a question for you, arrives as a message from that session. Do not poll; continue or end your turn.'
      : 'One-way message: nothing more will be reported. Use session_read to look later.',
  }
}

/** Answer a held approval prompt or question, then optionally keep waiting. */
async function answerRequest(caller, config, args, exec, exchanges) {
  const { exchange, answered, late } = exchanges.answer(caller, args)
  if (late !== undefined) return late
  return { sessionId: exchange.targetId, messageId: exchange.id, answered, ...(await follow(exchanges, exchange, waitSecondsOf(args, config), exec.signal)) }
}

/**
 * session_send body: answer a held request, or deliver one peer message. A
 * tracked message reports its final response, failures, and requests back.
 */
export function deliver(ctx, caller, ledger, config, args, exec, exchanges) {
  return ledger.once(caller.id, 'session_send', exec.callId, () => (textArg(args.request_id) === undefined
    ? sendMessage(ctx, caller, ledger, config, args, exec, exchanges)
    : answerRequest(caller, config, args, exec, exchanges)))
}

async function sendMessage(ctx, caller, ledger, config, args, exec, exchanges) {
  if (args.decision !== undefined || args.answers !== undefined) throw new Error('decision and answers need request_id.')
  const text = String(args.text ?? '').trim()
  if (text.length === 0) throw new Error('text is required.')
  if (text.length > config.maxMessageChars) {
    throw new Error(`text has ${text.length} characters; the limit is ${config.maxMessageChars}. Shorten it or point to a file.`)
  }
  const hop = currentHop(caller.session) + 1
  if (hop > config.maxHops) {
    throw new Error(`Hop limit reached: this turn was started by a peer message at hop ${hop - 1}, and the limit is ${config.maxHops}. Answer in your own conversation instead of sending again.`)
  }
  const target = await resolveTarget(ctx, caller, args.session_id, config)
  ledger.check(caller.id, target.id, config)
  const controller = service(ctx, 'sessionController')
  const sessions = service(ctx, 'sessions')
  const before = await controller.state({ sessionId: target.id }, exec.signal)
  const titles = await titlesOf(ctx, [caller.id, target.id], exec.signal)
  const senderTitle = titles.get(caller.id) ?? null
  const seconds = waitSecondsOf(args, config)
  const notify = args.notify !== false
  const tracked = notify || seconds > 0
  const acceptRequests = args.accept_requests !== false
  // Mirrors Exchanges#intercept: who answers the target's prompts.
  const asksSender = tracked && config.forwardRequests && acceptRequests
  const message = peerMessage(caller.id, frame({
    senderId: caller.id,
    senderTitle,
    hop,
    sentAt: stampTime(),
    text,
    tracked,
    asksSender,
    stale: exchanges.staleFor(target.id, caller.id),
  }))
  // Set the target's permission before the message can start a turn.
  const preset = textArg(args.permission)
  const switched = preset === undefined ? undefined : switchPermission(ctx, target, preset)
  if (switched !== undefined && switched.status !== 'success') throw new Error(`Not sent: ${switched.text}`)
  const mode = args.mode === 'steer' ? 'steer' : 'queue'
  const exchange = tracked
    ? exchanges.open({
      messageId: message.id,
      callerId: caller.id,
      targetId: target.id,
      targetTitle: titles.get(target.id) ?? null,
      text,
      hop,
      notify,
      includeSteps: args.include_steps === true,
      acceptRequests,
    })
    : undefined
  if (exchange !== undefined && seconds > 0) exchanges.park(exchange)
  const agents = ctx.get('agents')
  const push = () => (mode === 'steer' ? target.steer(message) : target.followup(message))
  try {
    if (typeof agents?.withoutInitiator === 'function') agents.withoutInitiator(push)
    else push()
  } catch (error) {
    if (exchange !== undefined) exchanges.discard(exchange)
    // Nothing was sent, so the target keeps the permission it had.
    if (switched !== undefined) switchPermission(ctx, target, switched.previous)
    throw new Error(`Delivery to ${target.id} failed: ${errorText(error)}`)
  }
  ledger.record(caller.id, target.id)
  exchanges.activity.record({
    kind: 'send',
    from: caller.id,
    to: target.id,
    fromTitle: senderTitle,
    toTitle: titles.get(target.id),
    messageId: message.id,
    text,
    ...(mode === 'steer' ? { mode } : {}),
    ...(exchange === undefined ? { oneWay: true } : {}),
    ...(switched === undefined ? {} : { permission: switched.permission }),
  })
  let warning
  try {
    if (!(await sessions.flush(target.session))) warning = 'Session persistence did not acknowledge the message; it may still arrive. Check with session_read before resending.'
  } catch (error) {
    warning = `Persistence check failed: ${errorText(error)}. Check with session_read before resending.`
  }
  const base = {
    sessionId: target.id,
    messageId: message.id,
    mode,
    hop,
    targetWasRunning: before.running === true,
    ...(switched === undefined ? {} : { permission: { previous: switched.previous, current: switched.permission } }),
    ...(warning === undefined ? {} : { warning }),
  }
  return exchange === undefined
    ? { ...base, status: 'delivered', note: 'One-way message: nothing will be reported back. Use session_read to look later.' }
    : { ...base, ...(await follow(exchanges, exchange, seconds, exec.signal)) }
}

/** session_create body. A retry of the same tool call returns the session it created. */
export function createSession(ctx, caller, ledger, config, args, exec, exchanges) {
  return ledger.once(caller.id, 'session_create', exec.callId, () => create(ctx, caller, ledger, config, args, exec, exchanges))
}

async function create(ctx, caller, ledger, config, args, exec, exchanges) {
  const registry = service(ctx, 'workspaceRegistry')
  const controller = service(ctx, 'sessionController')
  const callerCwd = caller.session?.header?.cwd
  let directory
  if (textArg(args.path) !== undefined) {
    directory = absolutePath(args.path)
  } else {
    if (typeof callerCwd !== 'string') throw new Error('path is required: this session has no working directory.')
    directory = (await registry.resolveByPath(callerCwd))?.path ?? callerCwd
  }
  if (!insideRoots(directory, config.allowedRoots)) {
    throw new Error(`${directory} is outside the allowed roots (${config.allowedRoots.join(', ')}). Change allowedRoots in the plugin config to permit it.`)
  }
  let madeDirectory = false
  if (!existsSync(directory)) {
    if (args.create_directory !== true) {
      throw new Error(`${directory} does not exist. Set create_directory to true to create it.`)
    }
    mkdirSync(directory, { recursive: true })
    madeDirectory = true
  } else if (!statSync(directory).isDirectory()) {
    throw new Error(`${directory} is not a directory.`)
  }
  const known = await registry.resolveByPath(directory)
  const workspace = known ?? await registry.create(directory)
  const explicitPreset = textArg(args.preset)
  const preset = explicitPreset ?? (args.inherit_preset === false ? undefined : caller.session?.header?.agentPreset)
  const notes = []
  let created
  try {
    created = await controller.create({ workspaceId: workspace.id, ...(preset === undefined ? {} : { agentPreset: preset }) })
  } catch (error) {
    if (preset === undefined || explicitPreset !== undefined || !/preset/iu.test(errorText(error))) throw error
    created = await controller.create({ workspaceId: workspace.id })
    notes.push(`Preset "${preset}" was not accepted (${errorText(error)}); the new session uses the default preset.`)
  }
  const sessionId = String(created.sessionId)
  const title = textArg(args.title)
  if (title !== undefined) {
    try { await controller.rename({ sessionId, title }) } catch (error) { notes.push(`Title not set: ${errorText(error)}`) }
  }
  exchanges.activity.record({ kind: 'create', from: caller.id, to: sessionId, toTitle: title, workspace: String(workspace.path) })
  const settings = {}
  const permissionPreset = textArg(args.permission)
  if (textArg(args.model) !== undefined || permissionPreset !== undefined) {
    let agent
    try { agent = (await controller.resolveAgent(sessionId))?.agent } catch { /* reported below */ }
    const apply = async (key, label, run) => {
      let outcome
      try { outcome = agent === undefined ? { status: 'error', text: 'The new session could not be resolved.' } : await run(agent) } catch (error) { outcome = { status: 'error', text: errorText(error) } }
      if (outcome.status === 'success') settings[key] = outcome[key]
      else notes.push(`${label}: ${outcome.text}`)
    }
    if (textArg(args.model) !== undefined) await apply('model', 'Model not switched', target => switchModel(ctx, target, args))
    if (permissionPreset !== undefined) await apply('permission', 'Permission not set', target => switchPermission(ctx, target, permissionPreset))
  }
  const result = {
    sessionId,
    agentPreset: created.agentPreset ?? preset ?? null,
    ...settings,
    workspace: { id: String(workspace.id), path: String(workspace.path), created: known === undefined },
    ...(madeDirectory ? { directoryCreated: true } : {}),
    delivered: false,
  }
  if (textArg(args.message) !== undefined) {
    try {
      const { sessionId: _id, mode: _mode, hop: _hop, targetWasRunning: _running, ...delivery } = await sendMessage(ctx, caller, ledger, config, {
        session_id: sessionId,
        text: args.message,
        wait_seconds: args.wait_seconds,
        notify: args.notify,
        include_steps: args.include_steps,
        accept_requests: args.accept_requests,
      }, exec, exchanges)
      Object.assign(result, { delivered: true, ...delivery })
    } catch (error) {
      notes.push(`First message not delivered: ${errorText(error)}`)
    }
  }
  if (notes.length > 0) result.notes = notes
  return result
}
