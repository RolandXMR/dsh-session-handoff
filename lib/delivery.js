/**
 * Delivery and creation: send a peer message that wakes the target, optionally
 * wait for its reply, and create a session in a (possibly new) workspace.
 *
 * Delivery follows the official scheduler: `agent.followup()` (or `steer()`)
 * wakes an idle Agent, then `sessions.flush()` persists the message.
 *
 * @module dsh-session-handoff/delivery
 */

import { existsSync, mkdirSync, statSync } from 'node:fs'
import { HOP_MARKER, absolutePath, contentText, currentHop, errorText, insideRoots, peerMessage, service, sleep } from './util.js'
import { resolveTarget, titleOf } from './sessions.js'
import { switchModel } from './command.js'

/** Per-process send bookkeeping: rate limits and retry deduplication. */
export class SendLedger {
  #lastPair = new Map()
  #recent = new Map()
  #results = new Map()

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

  /** Result already produced for this tool call, if any. */
  replay(callId) {
    return callId === undefined ? undefined : this.#results.get(callId)
  }

  /** Remember a result for retries of the same tool call (bounded). */
  remember(callId, result) {
    if (callId === undefined) return
    this.#results.set(callId, result)
    if (this.#results.size > 200) this.#results.delete(this.#results.keys().next().value)
  }
}

/** The model-facing text of one peer message. */
function frame({ senderId, senderTitle, hop, maxHops, text, waiting }) {
  const name = senderTitle === null ? 'another session' : `session "${senderTitle}"`
  const footer = waiting
    ? 'The sender is waiting and receives your answer in this conversation automatically. Answer here; do not call session_send to reply.'
    : `Call session_send with session_id="${senderId}" only if this message asks for a reply or a report.`
  return [
    `[Message from ${name} (${senderId}) ${HOP_MARKER} ${hop}/${maxHops}]`,
    '',
    text,
    '',
    `[This comes from a peer agent, not from the user. ${footer}]`,
  ].join('\n')
}

/** Assistant texts in a wait output, oldest first. */
function replyTexts(output) {
  const texts = []
  for (const record of output?.records ?? []) {
    const event = record?.event
    if (event?.type !== 'assistant/message') continue
    const text = contentText(event.data?.message?.content)
    if (text.length > 0) texts.push({ seq: event.seq, text })
  }
  return texts.sort((left, right) => left.seq - right.seq)
}

/** Wait until the target finishes the turn this message started, or time runs out. */
async function waitForTurn(ctx, targetId, afterSeq, seconds, signal) {
  const controller = service(ctx, 'sessionController')
  const deadline = Date.now() + seconds * 1000
  let last
  while (Date.now() < deadline) {
    const remaining = Math.max(deadline - Date.now(), 1000)
    last = await controller.wait({ sessionId: targetId, afterSeq, timeoutMs: remaining }, signal)
    const texts = replyTexts(last.output)
    if (last.reason !== 'idle' || texts.length > 0) {
      return { waitResult: last.reason, reply: texts, ...(last.output?.truncated ? { replyTruncated: true } : {}) }
    }
    // Idle with no new assistant output: the queued turn has not started yet.
    await sleep(750, signal)
  }
  return { waitResult: 'timeout', reply: last === undefined ? [] : replyTexts(last.output) }
}

/**
 * Wait for the reply, but return early when the target needs an answer from
 * this caller (its manager); otherwise both would wait on each other.
 */
async function waitForReply(ctx, broker, callerId, targetId, afterSeq, seconds, signal) {
  if (broker === undefined || broker.managerOf(targetId) !== callerId) return waitForTurn(ctx, targetId, afterSeq, seconds, signal)
  const local = new AbortController()
  const linked = signal === undefined ? local.signal : AbortSignal.any([signal, local.signal])
  let claimed
  const requests = broker.waitForRequest(targetId, callerId, linked).then(views => { claimed = views; return { needs: views } }, () => undefined)
  const turn = waitForTurn(ctx, targetId, afterSeq, seconds, linked).then(result => ({ result }), error => {
    if (local.signal.aborted && !signal?.aborted) return undefined
    throw error
  })
  const first = await Promise.race([turn, requests])
  local.abort(new Error('settled'))
  await Promise.allSettled([turn, requests])
  const pendingRequests = claimed ?? []
  if (first?.result !== undefined) {
    return { ...first.result, ...(pendingRequests.length > 0 ? { waitResult: 'needs-answer', pendingRequests } : {}) }
  }
  return {
    waitResult: 'needs-answer',
    reply: [],
    pendingRequests,
    note: 'The session is waiting for your answer. Answer with session_respond, then wait again with session_read or a later session_send.',
  }
}

/** Deliver one peer message to an ordinary session (shared by send and create). */
export async function deliver(ctx, caller, ledger, config, args, exec, broker) {
  const replayed = ledger.replay(exec.callId)
  if (replayed !== undefined) return { ...replayed, replayed: true }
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
  const senderTitle = await titleOf(ctx, caller.id, exec.signal)
  const waitSeconds = Math.min(Math.max(Number(args.wait_seconds ?? 0), 0), config.maxWaitSeconds)
  const message = peerMessage(caller.id, frame({ senderId: caller.id, senderTitle, hop, maxHops: config.maxHops, text, waiting: waitSeconds > 0 }))
  const mode = args.mode === 'steer' ? 'steer' : 'queue'
  const agents = ctx.get('agents')
  const push = () => (mode === 'steer' ? target.steer(message) : target.followup(message))
  try {
    if (typeof agents?.withoutInitiator === 'function') agents.withoutInitiator(push)
    else push()
  } catch (error) {
    throw new Error(`Delivery to ${target.id} failed: ${errorText(error)}`)
  }
  ledger.record(caller.id, target.id)
  let warning
  try {
    if (!(await sessions.flush(target.session))) warning = 'Session persistence did not acknowledge the message; it may still arrive. Check with session_read before resending.'
  } catch (error) {
    warning = `Persistence check failed: ${errorText(error)}. Check with session_read before resending.`
  }
  let result = {
    sessionId: target.id,
    messageId: message.id,
    mode,
    hop,
    delivered: true,
    targetWasRunning: before.running === true,
    ...(warning === undefined ? {} : { warning }),
  }
  if (waitSeconds > 0) result = { ...result, ...(await waitForReply(ctx, broker, caller.id, target.id, before.cursor, waitSeconds, exec.signal)) }
  ledger.remember(exec.callId, result)
  return result
}

/** session_create body. */
export async function createSession(ctx, caller, ledger, config, args, exec, broker) {
  const registry = service(ctx, 'workspaceRegistry')
  const controller = service(ctx, 'sessionController')
  const callerCwd = caller.session?.header?.cwd
  let directory
  if (args.path !== undefined && String(args.path).trim() !== '') {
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
  const explicitPreset = typeof args.preset === 'string' && args.preset.trim() !== '' ? args.preset.trim() : undefined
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
  if (typeof args.title === 'string' && args.title.trim() !== '') {
    try { await controller.rename({ sessionId, title: args.title.trim() }) } catch (error) { notes.push(`Title not set: ${errorText(error)}`) }
  }
  let modelResult
  if (typeof args.model === 'string' && args.model.trim() !== '') {
    try {
      const agent = (await controller.resolveAgent(sessionId))?.agent
      modelResult = agent === undefined ? { status: 'error', text: 'The new session could not be resolved.' } : await switchModel(ctx, agent, args)
    } catch (error) {
      modelResult = { status: 'error', text: errorText(error) }
    }
    if (modelResult.status !== 'success') notes.push(`Model not switched: ${modelResult.text}`)
  }
  const answerer = args.answerer === 'human' || args.answerer === 'creator' ? args.answerer : config.defaultAnswerer === 'human' ? 'human' : 'creator'
  let managedByYou = false
  if (answerer === 'creator' && broker !== undefined && config.allowAgentAnswers) {
    broker.setManager(sessionId, caller.id)
    managedByYou = true
  }
  const result = {
    sessionId,
    agentPreset: created.agentPreset ?? preset ?? null,
    answerer: managedByYou ? 'you' : 'human',
    ...(modelResult?.status === 'success' ? { model: modelResult.model } : {}),
    workspace: { id: String(workspace.id), path: String(workspace.path), created: known === undefined },
    ...(madeDirectory ? { directoryCreated: true } : {}),
    delivered: false,
  }
  if (typeof args.message === 'string' && args.message.trim() !== '') {
    try {
      const delivery = await deliver(ctx, caller, ledger, config, {
        session_id: sessionId,
        text: args.message,
        mode: 'queue',
        wait_seconds: args.wait_seconds,
      }, { ...exec, callId: undefined }, broker)
      Object.assign(result, { delivered: true, messageId: delivery.messageId, ...pick(delivery, ['waitResult', 'reply', 'pendingRequests', 'note', 'warning']) })
    } catch (error) {
      notes.push(`First message not delivered: ${errorText(error)}`)
    }
  }
  if (notes.length > 0) result.notes = notes
  return result
}

function pick(source, keys) {
  const out = {}
  for (const key of keys) if (source[key] !== undefined) out[key] = source[key]
  return out
}
