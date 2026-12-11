/**
 * Exchanges: subagent-style call and return between sessions.
 *
 * `session_send` opens one exchange per tracked message before it delivers
 * the message. The exchange follows the target through Host events:
 *
 *   agent/inbox/claimed      the message entered turn N            → running
 *   session/event            assistant text and tool calls of turn N
 *   session/event turn/end   turn N closed                          → done
 *   agent/inbox/discarded, agent/disposed, agent/status idle         → done (cancelled)
 *
 * While turn N runs, its approval prompts and questions (the Host waterfalls
 * `approval/request` and `user-questions/request`) are held for the sender.
 *
 * A finished exchange or a held request goes to the sender's `session_send`
 * call when that call is still waiting. Otherwise it arrives as a peer message
 * that wakes the sender, the way a subagent's completion notice does.
 *
 * Exchanges live in memory only. Unloading writes the ones a sender is still
 * waiting for to `session-handoff/inflight.json`, so the next load can tell
 * those senders their answer is gone instead of letting them wait forever; a
 * hard crash loses the file's chance to be written, never a tracked turn.
 * Held requests go to the user.
 *
 * @module dsh-session-handoff/exchange
 */

import { randomUUID } from 'node:crypto'
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { NO_ACTIVITY } from './activity.js'
import { HOP_MARKER, bound, contentText, dshHome, errorText, oneLine, peerMessage, stampTime, wasDeleted, writeFileAtomic } from './util.js'

/** Intermediate steps kept per exchange (newest win). */
const MAX_STEPS = 40

/** The in-flight record a reload reads to warn the senders it abandoned. */
const INFLIGHT_VERSION = 1

/** Undelivered replies remembered per sender, so `session_read` can still show one. */
const MAX_LOST = 20

/** How long a failed peer message waits before the one retry. */
const RETRY_MS = 1000

/**
 * The one rule both the request message and the inline needs-input result
 * state: asking the user yourself shows them the question twice.
 */
export const ANSWER_RULES = 'To let the user decide, answer with decision "human" instead of asking the user yourself.'

/** A model-facing view of one question. Persistent "always" options are left out. */
function questionView(question) {
  const intent = question.intent
  const always = intent?.kind === 'approval' ? intent.always : undefined
  const options = (question.options ?? []).filter(option => String(option.label) !== always)
  const notes = {}
  for (const option of options) {
    const note = oneLine(option.description, 160)
    if (note !== null) notes[String(option.label)] = note
  }
  return {
    id: String(question.id),
    question: bound(String(question.question ?? ''), 3000).text,
    ...(question.detail === undefined ? {} : { detail: bound(typeof question.detail === 'string' ? question.detail : JSON.stringify(question.detail), 1500).text }),
    options: options.map(option => String(option.label)),
    ...(Object.keys(notes).length === 0 ? {} : { optionNotes: notes }),
    ...(question.multiSelect === true ? { multiSelect: true } : {}),
    ...(intent?.kind === 'approval' ? { approval: { allow: intent.approve, deny: intent.reject, ...(always === undefined ? {} : { always }) } } : {}),
  }
}

/** What an answer to one held request carries, in the words of session_send's parameters. */
function answerForm(kind, questions) {
  if (kind === 'approval' || (questions.length === 1 && questions[0].approval !== undefined)) return 'decision "allow" or "deny"'
  return questions.length > 1 || questions[0]?.multiSelect === true
    ? 'answers (one item per question id; selected takes one or more labels)'
    : 'text (an option label or free text)'
}

/** Status fields for one `turn/end` reason. */
function outcomeOf(reason) {
  switch (reason?.kind) {
    case 'completed':
      return { status: 'completed' }
    case 'max-tokens':
      return { status: 'completed', warning: 'A step hit the output-token limit; the response may be cut short.' }
    case 'error':
      return {
        status: 'failed',
        error: String(reason.error?.message ?? 'The turn failed.'),
        ...(reason.error?.code === undefined ? {} : { code: String(reason.error.code) }),
      }
    case 'aborted':
      return { status: 'cancelled', error: reason.reason?.kind === 'user' ? 'The user stopped the turn.' : `The turn was stopped (${reason.reason?.kind ?? 'cancelled'}).` }
    case 'blocked':
      return { status: 'failed', error: 'A pre-step check in that session rejected the turn before the model ran.' }
    case 'interrupted':
      return { status: 'failed', error: 'DSH exited before the turn finished.' }
    default:
      return { status: 'completed', note: `The turn ended as "${reason?.kind ?? 'unknown'}".` }
  }
}

/** A short readable form of the answers the user gave, for a peer message. */
function describeAnswers(answers) {
  return answers.map(answer => {
    const picked = [...(Array.isArray(answer?.selected) ? answer.selected : []), ...(typeof answer?.custom === 'string' ? [answer.custom] : [])]
    const id = answer?.id === undefined ? '' : `${answer.id}: `
    return `${id}${picked.length === 0 ? '(no answer)' : picked.join(' / ')}`
  }).join('; ')
}

/**
 * How a prompt that went to the user ended, from the value its waterfall
 * resolved with. An approval resolves `allowed-once` or `rejected` when the
 * user decides, and `cancelled` or `unavailable` when nobody can; a question
 * resolves `{ answers }`, or `{ cancelled: true }` when the user dismisses it.
 */
function userOutcome(kind, value) {
  if (kind === 'approval') {
    return value === 'allowed-once' || value === 'rejected' ? { outcome: 'answered-by-user', answer: value } : { outcome: 'failed-to-user' }
  }
  if (!Array.isArray(value?.answers)) return { outcome: 'failed-to-user' }
  return { outcome: 'answered-by-user', answer: bound(describeAnswers(value.answers), 600).text, answers: value.answers }
}

/** The status a late answer reports, by how the user's prompt stands. */
const LATE_STATUS = { 'passed-to-user': 'waiting-on-user', 'answered-by-user': 'stale', 'failed-to-user': 'gone' }

/** One emit listener that logs instead of throwing into the Host. */
function contained(ctx, label, fn) {
  return (...args) => {
    try { fn(...args) } catch (error) { ctx.logger?.warn?.(`session-handoff: ${label} failed: ${errorText(error)}`) }
  }
}

export class Exchanges {
  #ctx
  #config
  /** message id → exchange */
  #exchanges = new Map()
  /** request id → held request */
  #requests = new Map()
  /** `${callerId}>${targetId}` → a message whose turn ended without a reply */
  #stale = new Map()
  /** request id → a request that went to the user, with the answer when it has one */
  #resolved = new Map()
  /** message id → a finished exchange whose reply could not be delivered */
  #lost = new Map()
  /** Where this process records the messages a reload would abandon. */
  #file
  #activity
  /** Set while unloading: the exchanges it ends are not news for the activity log. */
  #closing = false

  constructor(ctx, config, file = join(dshHome(), 'session-handoff', 'inflight.json'), activity = NO_ACTIVITY) {
    this.#ctx = ctx
    this.#config = config
    this.#file = file
    this.#activity = activity
  }

  /** The activity log every handoff step is recorded in (lib/activity.js). */
  get activity() {
    return this.#activity
  }

  /** Listen to the target lifecycle, and first on both human-answer waterfalls. */
  install() {
    const ctx = this.#ctx
    ctx.on('agent/inbox/claimed', contained(ctx, 'claimed', payload => this.#claimed(payload)))
    ctx.on('agent/inbox/discarded', contained(ctx, 'discarded', payload => this.#discarded(payload)))
    ctx.on('session/event', contained(ctx, 'event', (session, event) => this.#event(session, event)))
    ctx.on('agent/status', contained(ctx, 'status', payload => this.#status(payload)))
    ctx.on('agent/disposed', contained(ctx, 'disposed', payload => this.#disposed(payload)))
    if (this.#config.forwardRequests) {
      ctx.on('approval/request', (request, next) => this.#intercept('approval', request, next), true)
      ctx.on('user-questions/request', (request, next) => this.#intercept('question', request, next), true)
    }
    ctx.effect(() => () => {
      // Before the exchanges end: the ones no caller is waiting on have no other
      // way to learn that this process can never finish them.
      this.#saveInflight()
      this.#closing = true
      for (const entry of [...this.#requests.values()]) entry.toHuman('the plugin was unloaded')
      // End the exchanges instead of dropping them: a sender waiting in
      // session_send learns that the reload ended its message.
      const all = [...this.#exchanges.values()]
      for (const exchange of all) exchange.notify = false
      this.#finishAll(all, { status: 'cancelled', error: 'The session-handoff plugin was unloaded before the turn finished.' })
      this.#stale.clear()
      this.#resolved.clear()
    }, 'session-handoff: exchanges lifetime')
    // A reloaded process announces what the previous one abandoned.
    const timer = setTimeout(() => { void this.#announceInflight() }, 0)
    timer.unref?.()
  }

  /** Track one message; call before delivering it. */
  open({ messageId, callerId, targetId, targetTitle, text, hop, notify, includeSteps, acceptRequests }) {
    const exchange = {
      id: String(messageId),
      callerId: String(callerId),
      targetId: String(targetId),
      targetTitle: targetTitle ?? null,
      preview: oneLine(text, 120) ?? '',
      hop,
      openedAt: Date.now(),
      notify: notify !== false,
      includeSteps: includeSteps === true,
      // The sender plays the user for this turn: it answers the target's
      // prompts unless it opted out with accept_requests: false.
      acceptRequests: acceptRequests !== false,
      state: 'queued',
      turn: undefined,
      lastText: '',
      steps: [],
      droppedSteps: 0,
      result: undefined,
      reported: false,
      parked: false,
      waiter: undefined,
    }
    this.#exchanges.set(exchange.id, exchange)
    return exchange
  }

  /** Stop tracking a message whose delivery failed. */
  discard(exchange) {
    this.#exchanges.delete(exchange.id)
  }

  /** Mark that a session_send call will wait on this exchange, so nothing is posted meanwhile. */
  park(exchange) {
    exchange.parked = true
  }

  /** Requests from `targetId` that `callerId` can answer. */
  pendingFor(targetId, callerId) {
    return [...this.#requests.values()]
      .filter(entry => entry.exchange.targetId === String(targetId) && entry.exchange.callerId === String(callerId))
      .map(entry => entry.view)
  }

  /** Exchanges from `callerId` to `targetId` that have not finished. */
  inFlight(targetId, callerId) {
    return [...this.#exchanges.values()]
      .filter(exchange => exchange.targetId === String(targetId) && exchange.callerId === String(callerId))
      .map(exchange => ({ messageId: exchange.id, status: exchange.state, message: exchange.preview }))
  }

  /**
   * What is in flight right now, for the Sessions page: tracked messages that
   * have not finished, and the requests their targets wait to have answered.
   */
  snapshot() {
    return {
      messages: [...this.#exchanges.values()].map(exchange => ({
        messageId: exchange.id,
        from: exchange.callerId,
        to: exchange.targetId,
        state: exchange.state,
        preview: exchange.preview,
        hop: exchange.hop,
        since: new Date(exchange.openedAt).toISOString(),
      })),
      requests: [...this.#requests.values()].map(({ id, kind, exchange, view }) => ({
        requestId: id,
        from: exchange.targetId,
        to: exchange.callerId,
        kind,
        ...(kind === 'approval' ? { tool: view.tool } : { question: oneLine(view.questions[0]?.question, 200) ?? '' }),
        askedAt: view.askedAt,
      })),
    }
  }

  /** Drop everything that involves a deleted session; its held requests go to the user. */
  forget(sessionId) {
    const id = String(sessionId)
    // Finish them rather than drop them: a sender waiting in session_send must
    // learn at once that its message died with the session, not at its wait
    // timeout with an answer that can never arrive.
    const involved = [...this.#exchanges.values()].filter(exchange => exchange.targetId === id || exchange.callerId === id)
    for (const exchange of involved) exchange.notify = false
    this.#finishAll(involved.filter(exchange => exchange.targetId === id), { status: 'cancelled', error: 'The target session was deleted before the turn this message started finished.' })
    this.#finishAll(involved.filter(exchange => exchange.targetId !== id), { status: 'cancelled', error: 'The session that sent this message was deleted, so it is no longer tracked.' })
    for (const entry of [...this.#requests.values()]) {
      if (entry.exchange.targetId === id || entry.exchange.callerId === id) entry.toHuman('the session was deleted')
    }
    for (const pair of [...this.#stale.keys()]) {
      const [callerId, targetId] = pair.split('>')
      if (callerId === id || targetId === id) this.#stale.delete(pair)
    }
    for (const [requestId, record] of [...this.#resolved.entries()]) {
      if (record.callerId === id || record.targetId === id) this.#resolved.delete(requestId)
    }
  }

  // ---- target lifecycle --------------------------------------------------

  #claimed({ message, turn }) {
    const exchange = this.#exchanges.get(String(message?.id))
    if (exchange === undefined || exchange.state !== 'queued') return
    exchange.state = 'running'
    exchange.turn = turn
  }

  #discarded({ message }) {
    const exchange = this.#exchanges.get(String(message?.id))
    if (exchange?.state === 'queued') this.#finish(exchange, { status: 'cancelled', error: 'The message was removed from the session\'s queue before it ran.' })
  }

  #event(session, event) {
    const type = event?.type
    if (type !== 'assistant/message' && type !== 'tool/call' && type !== 'turn/end') return
    const targetId = String(session?.id ?? session?.header?.id ?? '')
    // A held prompt belongs to one turn of the sender. Once that turn ends
    // nobody is left to answer it, so it goes to the user instead of leaving
    // the target waiting for an answer that cannot come.
    if (type === 'turn/end') {
      for (const entry of [...this.#requests.values()]) {
        if (entry.exchange.callerId === targetId) entry.toHuman('the turn that sent the message ended without answering it')
      }
    }
    if (this.#exchanges.size === 0) return
    const running = [...this.#exchanges.values()]
      .filter(exchange => exchange.targetId === targetId && exchange.state === 'running' && event.data?.turn === exchange.turn)
    if (running.length === 0) return
    if (type === 'turn/end') {
      this.#finishAll(running, outcomeOf(event.data.reason))
      return
    }
    for (const exchange of running) {
      if (type === 'assistant/message') {
        const text = contentText(event.data.message?.content)
        if (text.length > 0) {
          exchange.lastText = text
          this.#step(exchange, { kind: 'text', text: bound(text, 600).text })
        }
      } else {
        this.#step(exchange, { kind: 'tool', text: bound(`${event.data.name ?? 'tool'}(${event.data.arguments ?? ''})`, 300).text })
      }
    }
  }

  #step(exchange, step) {
    if (!exchange.includeSteps) return
    exchange.steps.push(step)
    if (exchange.steps.length > MAX_STEPS) {
      exchange.steps.shift()
      exchange.droppedSteps += 1
    }
  }

  /** Safety net: an idle target has no turn left for a tracked message. */
  #status({ agent, status }) {
    if (status !== 'idle') return
    const targetId = String(agent?.id ?? '')
    const mine = [...this.#exchanges.values()].filter(exchange => exchange.targetId === targetId)
    const running = mine.filter(exchange => exchange.state === 'running')
    if (running.length > 0) {
      // `idle` may surface while the Agent still holds a turn (a prompt it
      // waits on, a step about to start). Finishing then would report half a
      // turn as the answer, so confirm with the Host first.
      void this.#stillRunning(targetId).then(still => {
        if (still) return
        this.#finishAll(running.filter(exchange => exchange.state === 'running'), { status: 'completed', note: 'The session went idle without recording the end of the turn.' })
      }).catch(error => this.#ctx.logger?.warn?.(`session-handoff: idle check for ${targetId} failed: ${errorText(error)}`))
    }
    // Queued but never claimed: confirm it left the queue before calling it dropped.
    for (const exchange of mine.filter(entry => entry.state === 'queued')) {
      void this.#stillQueued(exchange).then(queued => {
        if (!queued && exchange.state === 'queued') {
          this.#finish(exchange, { status: 'cancelled', error: 'The session went idle without running the message (its turn was stopped or rejected).' })
        }
      }).catch(error => this.#ctx.logger?.warn?.(`session-handoff: queue check for ${exchange.id} failed: ${errorText(error)}`))
    }
  }

  async #stillQueued(exchange) {
    try {
      const state = await this.#ctx.get('sessionController')?.state?.({ sessionId: exchange.targetId })
      return (state?.queue ?? []).some(item => String(item?.id) === exchange.id)
    } catch {
      return false
    }
  }

  /** Whether the Host still runs a turn in `targetId`; an unknown answer counts as no. */
  async #stillRunning(targetId) {
    try {
      const state = await this.#ctx.get('sessionController')?.state?.({ sessionId: targetId })
      return state?.running === true
    } catch {
      return false
    }
  }

  #disposed({ agent }) {
    const targetId = String(agent?.id ?? '')
    this.#finishAll([...this.#exchanges.values()].filter(exchange => exchange.targetId === targetId), { status: 'cancelled', error: 'The session was closed before it finished.' })
    for (const pair of [...this.#stale.keys()]) if (pair.endsWith(`>${targetId}`)) this.#stale.delete(pair)
  }

  /**
   * The other exchanges on this exchange's turn. A turn can carry messages from
   * more than one sender (a steered message joins the running turn); its final
   * text answers the turn, not one message, so such a result says so.
   */
  #turnmates(exchange) {
    if (exchange.turn === undefined) return []
    return [...this.#exchanges.values()].filter(other => other !== exchange && other.targetId === exchange.targetId && other.turn === exchange.turn)
  }

  /** End several exchanges at once: each names its turnmates before any of them leaves the map. */
  #finishAll(list, outcome) {
    const mates = list.map(exchange => this.#turnmates(exchange))
    list.forEach((exchange, index) => this.#finish(exchange, outcome, mates[index]))
  }

  #finish(exchange, outcome, others = this.#turnmates(exchange)) {
    if (exchange.state === 'done') return
    exchange.state = 'done'
    this.#exchanges.delete(exchange.id)
    const { text, truncated } = bound(exchange.lastText, this.#config.maxReplyChars)
    const steps = [...exchange.steps]
    if (steps.at(-1)?.kind === 'text' && exchange.lastText.length > 0) steps.pop()
    exchange.result = {
      ...outcome,
      ...(others.length === 0
        ? {}
        : { sharedTurn: true, sharedWith: others.map(other => ({ messageId: other.id, sessionId: other.callerId })) }),
      response: text.length > 0 ? text : null,
      ...(truncated ? { responseTruncated: true } : {}),
      ...(exchange.includeSteps ? { steps, ...(exchange.droppedSteps > 0 ? { earlierStepsOmitted: exchange.droppedSteps } : {}) } : {}),
    }
    if (!this.#closing) {
      this.#activity.record({
        kind: 'reply',
        from: exchange.targetId,
        to: exchange.callerId,
        fromTitle: exchange.targetTitle,
        messageId: exchange.id,
        status: outcome.status,
        text: exchange.result.response ?? outcome.error,
        re: exchange.preview,
      })
    }
    for (const entry of [...this.#requests.values()]) if (entry.exchange === exchange) entry.toHuman('the turn ended')
    this.#trackStale(exchange)
    if (exchange.waiter !== undefined) exchange.waiter()
    else if (!exchange.parked) this.#postResult(exchange)
  }

  /**
   * Remember a message whose turn ended without a reply. DSH keeps such a
   * message in the target's transcript unanswered, so a later turn there can
   * treat it as work still to do. The next message from the same sender tells
   * the target to drop it; a completed exchange clears the reminder.
   */
  #trackStale(exchange) {
    const pair = `${exchange.callerId}>${exchange.targetId}`
    if (exchange.result.status === 'completed') {
      this.#stale.delete(pair)
      return
    }
    if (exchange.turn === undefined) return
    this.#stale.set(pair, { status: exchange.result.status, at: new Date().toISOString() })
    if (exchange.result.note === undefined) {
      exchange.result.note = 'The message stays in that session\'s transcript without a reply, so a later turn there may still act on it. The next message you send to that session tells it to treat the message as abandoned.'
    }
  }

  /** The last message from `callerId` to `targetId` that ended without a reply. */
  staleFor(targetId, callerId) {
    return this.#stale.get(`${String(callerId)}>${String(targetId)}`)
  }

  /** Keep only the newest resolved requests; they exist to answer late senders. */
  #trimResolved() {
    while (this.#resolved.size > 50) this.#resolved.delete(this.#resolved.keys().next().value)
  }

  /** Record how the user's prompt ended, for a sender that answers late. */
  #settleResolved(requestId, settled) {
    const record = this.#resolved.get(requestId)
    if (record !== undefined) Object.assign(record, settled)
  }

  /** The result for an answer to a request that already went to the user. */
  #lateAnswer(record, requestId) {
    const { outcome, reason, answer, answers } = record
    const status = LATE_STATUS[outcome]
    const said = `Request ${requestId} went to the user (${reason})`
    return {
      sessionId: record.targetId,
      requestId,
      lateAnswer: true,
      status,
      answered: { requestId, outcome, ...(answer === undefined ? {} : { by: 'the user', answer }), ...(answers === undefined ? {} : { answers }) },
      note: status === 'stale'
        ? `${said}, who answered: ${answer}\nThat is the decision; yours was not applied.`
        : status === 'gone'
          ? `${said} and was dismissed or cancelled, so it has no answer. If the decision still matters, ask that session what it needs now.`
          : `${said}, who has not answered yet. Do not answer it again, and do not send your own decision as a message.`,
    }
  }

  // ---- waiting -----------------------------------------------------------

  /**
   * Wait until the exchange finishes or needs the sender's input. Resolves
   * `{ kind: 'done', result }`, `{ kind: 'input', requests }`, or
   * `{ kind: 'timeout' }`. Whatever it returns is handed over: no message
   * repeats it. On timeout or abort, later news arrives as messages.
   */
  wait(exchange, seconds, signal) {
    exchange.parked = true
    return new Promise((resolve, reject) => {
      let timer
      const release = () => {
        clearTimeout(timer)
        signal?.removeEventListener?.('abort', onAbort)
        exchange.waiter = undefined
        exchange.parked = false
      }
      const check = () => {
        if (exchange.state === 'done' && !exchange.reported) {
          exchange.reported = true
          release()
          resolve({ kind: 'done', result: exchange.result })
          return true
        }
        const requests = this.#handOver(exchange)
        if (requests.length > 0) {
          release()
          resolve({ kind: 'input', requests })
          return true
        }
        return false
      }
      const late = () => {
        release()
        if (exchange.state === 'done' && !exchange.reported) this.#postResult(exchange)
        for (const entry of this.#requests.values()) if (entry.exchange === exchange && !entry.handedOver) this.#postRequest(entry)
      }
      const onAbort = () => { late(); reject(signal.reason) }
      if (signal?.aborted) { onAbort(); return }
      if (check()) return
      exchange.waiter = check
      timer = setTimeout(() => { late(); resolve({ kind: 'timeout' }) }, Math.max(seconds, 0) * 1000)
      signal?.addEventListener?.('abort', onAbort, { once: true })
    })
  }

  #handOver(exchange) {
    const views = []
    for (const entry of this.#requests.values()) {
      if (entry.exchange !== exchange || entry.handedOver) continue
      entry.handedOver = true
      views.push(entry.view)
    }
    return views
  }

  // ---- held approval prompts and questions -------------------------------

  /**
   * The exchange a target's prompt belongs to: `undefined` when nothing runs on
   * it, `null` when several senders' messages run on the same turn. Guessing one
   * of them would let a sender answer a prompt meant for another, so that case
   * goes to the user instead.
   */
  #promptOwner(targetId) {
    const running = []
    for (const exchange of this.#exchanges.values()) {
      if (exchange.targetId === targetId && exchange.state === 'running') running.push(exchange)
    }
    if (running.length === 0) return undefined
    return running.length === 1 ? running[0] : null
  }

  async #intercept(kind, request, next) {
    const targetId = request?.agent === undefined ? undefined : String(request.agent.id ?? request.agent.session?.id)
    const exchange = targetId === undefined ? undefined : this.#promptOwner(targetId)
    if (exchange === null) {
      this.#ctx.logger?.info?.(`session-handoff: a ${kind} from ${targetId} has more than one sender on its turn; the user answers it`)
      return next()
    }
    if (exchange === undefined || wasDeleted(exchange.callerId) || !exchange.acceptRequests) return next()
    if (kind === 'question' && (!Array.isArray(request.questions) || request.questions.some(question => question?.intent?.kind === 'plan-review'))) return next()

    const id = `req-${randomUUID().slice(0, 8)}`
    // Like a question to the user, a held request waits until it is answered,
    // passed on, or its turn stops; answerTimeoutSeconds > 0 adds a deadline.
    const timeoutSeconds = this.#config.answerTimeoutSeconds
    const now = Date.now()
    const questions = kind === 'approval' ? [] : request.questions.map(questionView)
    const view = {
      requestId: id,
      sessionId: targetId,
      kind,
      askedAt: new Date(now).toISOString(),
      // Self-describing, so the inline needs-input result and session_read say
      // as much as the request message does.
      answerWith: answerForm(kind, questions),
      ...(timeoutSeconds > 0 ? { expiresInSeconds: timeoutSeconds, answerBy: stampTime(now + timeoutSeconds * 1000) } : {}),
      ...(kind === 'approval'
        ? { tool: String(request.toolName ?? ''), ...(request.reason === undefined ? {} : { reason: bound(String(request.reason), 1500).text }), decisions: ['allow', 'deny', 'human'] }
        : { questions }),
    }

    return await new Promise((resolve, reject) => {
      let settled = false
      const entry = {
        id,
        kind,
        exchange,
        view,
        request,
        handedOver: false,
        answer: value => {
          if (settled) return false
          settled = true
          cleanup()
          resolve(value)
          return true
        },
        toHuman: reason => {
          if (settled) return
          settled = true
          cleanup()
          this.#ctx.logger?.info?.(`session-handoff: ${id} from ${targetId} goes to the user (${reason})`)
          // The sender's window closed, but the peer may still try to answer.
          // Remember the request and whatever the user finally decides, so a
          // late answer learns the outcome instead of inventing one.
          this.#resolved.set(id, { targetId, callerId: exchange.callerId, outcome: 'passed-to-user', reason })
          this.#trimResolved()
          Promise.resolve().then(next).then(
            value => { this.#settleResolved(id, userOutcome(kind, value)); resolve(value) },
            error => { this.#settleResolved(id, { outcome: 'failed-to-user' }); reject(error) },
          )
        },
      }
      const timer = timeoutSeconds > 0 ? setTimeout(() => entry.toHuman('the answer window closed'), timeoutSeconds * 1000) : undefined
      timer?.unref?.()
      const onAbort = () => {
        if (settled) return
        settled = true
        cleanup()
        if (kind === 'approval') resolve('cancelled')
        else reject(request.signal.reason ?? new Error('The question was cancelled.'))
      }
      const cleanup = () => {
        clearTimeout(timer)
        request.signal?.removeEventListener?.('abort', onAbort)
        this.#requests.delete(id)
      }
      if (request.signal?.aborted) { onAbort(); return }
      request.signal?.addEventListener?.('abort', onAbort, { once: true })
      this.#requests.set(id, entry)
      this.#activity.record({
        kind: 'request',
        from: targetId,
        to: exchange.callerId,
        fromTitle: exchange.targetTitle,
        messageId: exchange.id,
        requestId: id,
        ask: kind,
        ...(kind === 'approval' ? { tool: view.tool } : { text: questions[0]?.question }),
      })
      if (exchange.waiter !== undefined) exchange.waiter()
      else if (!exchange.parked) this.#postRequest(entry)
    })
  }

  /**
   * Answer a held request (`session_send` with `request_id`).
   * @returns the answered outcome for the tool result, and the exchange.
   */
  answer(caller, args) {
    const sessionId = String(args.session_id ?? '').trim()
    const requestId = String(args.request_id ?? '').trim()
    const entry = this.#requests.get(requestId)
    if (entry === undefined || entry.exchange.targetId !== sessionId) {
      // The window closed: the user owns this decision now. Say so, and hand
      // over the answer if the user already gave one, instead of letting the
      // sender restate its own conclusion as a fresh instruction.
      const resolved = this.#resolved.get(requestId)
      if (resolved !== undefined && resolved.targetId === sessionId && resolved.callerId === caller.id) return { late: this.#lateAnswer(resolved, requestId) }
      const open = this.pendingFor(sessionId, caller.id).map(view => view.requestId)
      throw new Error(`No pending request ${requestId} from session ${sessionId}. It may have been answered, cancelled, or passed to the user.${open.length > 0 ? ` Pending: ${open.join(', ')}.` : ''}`)
    }
    if (entry.exchange.callerId !== caller.id) throw new Error(`Request ${requestId} belongs to the session that sent the task (${entry.exchange.callerId}).`)
    const exchange = entry.exchange
    const said = answered => {
      this.#activity.record({
        kind: 'answer',
        from: caller.id,
        to: sessionId,
        toTitle: exchange.targetTitle,
        messageId: exchange.id,
        requestId,
        outcome: answered.outcome ?? 'answered',
        text: answered.answers === undefined ? undefined : describeAnswers(answered.answers),
      })
      return { exchange, answered }
    }
    if (args.decision === 'human') {
      entry.toHuman('passed on with decision "human"')
      return said({ requestId, outcome: 'passed-to-user' })
    }
    if (entry.kind === 'approval') {
      if (args.decision !== 'allow' && args.decision !== 'deny') throw new Error('A tool approval needs decision "allow", "deny", or "human".')
      const outcome = args.decision === 'allow' ? 'allowed-once' : 'rejected'
      entry.answer(outcome)
      return said({ requestId, outcome })
    }
    const answers = questionAnswers(entry.view.questions, args)
    entry.answer({ answers })
    return said({ requestId, answers })
  }

  // ---- messages to the sender --------------------------------------------

  #header(exchange, what) {
    const name = exchange.targetTitle === null ? 'session' : `session "${exchange.targetTitle}"`
    return `[${what} from ${name} (${exchange.targetId}) ${HOP_MARKER} ${Math.max(exchange.hop - 1, 0)} · sent ${stampTime()}]`
  }

  #postResult(exchange) {
    if (!exchange.notify) return
    exchange.reported = true
    const result = exchange.result
    const lines = [this.#header(exchange, 'Reply'), '', `Your message: "${exchange.preview}"`, `Status: ${result.status}`]
    if (result.error !== undefined) lines.push(`Error: ${result.error}`)
    if (result.warning !== undefined) lines.push(`Warning: ${result.warning}`)
    if (result.note !== undefined) lines.push(`Note: ${result.note}`)
    if (exchange.includeSteps && result.steps.length > 0) {
      lines.push('', 'Steps:', ...result.steps.map(step => `- ${step.kind === 'tool' ? 'tool ' : ''}${step.text.replace(/\n/gu, ' ')}`))
    }
    lines.push('', result.status === 'completed' ? 'Response:' : 'Last response:', result.response ?? '(no text)')
    if (result.responseTruncated === true) {
      lines.push('', `[Cut at ${this.#config.maxReplyChars} characters; session_read with a larger max_chars shows more.]`)
    }
    if (result.sharedTurn === true) {
      lines.push('', '[That turn also carried another session\'s message, so this answers the turn, not your message alone.]')
    }
    lines.push('', result.status === 'completed'
      ? '[This is another agent\'s answer, not the user\'s.]'
      : '[This is another agent\'s turn, not the user\'s. Retry with session_send, look with session_read, or tell the user.]')
    void this.#deliver(exchange, lines.join('\n'), 'reply')
  }

  #postRequest(entry) {
    const exchange = entry.exchange
    if (!exchange.notify) { entry.toHuman('the message was one-way'); return }
    entry.handedOver = true
    const view = entry.view
    const intro = [this.#header(exchange, 'Request'), '', `Working on your message "${exchange.preview}", it asks you:`].join('\n')
    const body = []
    if (view.kind === 'approval') {
      body.push(`Tool approval: ${view.tool}`)
      if (view.reason !== undefined) body.push(`Reason: ${view.reason}`)
    } else {
      for (const question of view.questions) {
        body.push(`Question (${question.id}): ${question.question}`)
        if (question.detail !== undefined) body.push(`Detail: ${question.detail}`)
        if (question.options.length > 0) {
          const notes = question.optionNotes ?? {}
          const printed = question.options.map(label => (notes[label] === undefined ? JSON.stringify(label) : `${JSON.stringify(label)} — ${notes[label]}`))
          body.push(`Options: ${printed.join(', ')}`)
        }
        if (question.multiSelect === true) body.push('Select one or more labels.')
      }
    }
    const tail = [
      '',
      `It waits for your answer${view.answerBy === undefined ? '' : ` until ${view.answerBy}, then goes to the user`}. Answer with session_send: session_id="${exchange.targetId}", request_id="${entry.id}", and ${view.answerWith}. ${ANSWER_RULES}`,
      ...(view.kind === 'approval' || view.questions.some(question => question.approval !== undefined) ? ['Allow it if you are confident your task needs it; if not, let the user decide.'] : []),
    ].join('\n')
    // Keep the answer instructions whatever happens: they are the protocol.
    const room = Math.max(this.#config.maxMessageChars - intro.length - tail.length, 500)
    void this.#deliver(exchange, `${intro}\n${bound(body.join('\n'), room).text}\n${tail}`, 'request')
      .then(delivered => { if (!delivered) entry.toHuman('the sender could not be reached') })
  }

  /** Post a peer message to a session: steer into its running turn, or wake it. */
  async #push(senderId, callerId, text) {
    if (wasDeleted(callerId)) throw new Error('the sender was deleted')
    const resolved = await this.#ctx.get('sessionController')?.resolveAgent?.(callerId)
    const sender = resolved !== undefined && resolved !== null && !('error' in resolved) ? resolved.agent : undefined
    if (sender === undefined) throw new Error('the sender session is not available')
    const message = peerMessage(senderId, text)
    const push = () => (sender.status === 'running' ? sender.steer(message) : sender.followup(message))
    const agents = this.#ctx.get('agents')
    if (typeof agents?.withoutInitiator === 'function') agents.withoutInitiator(push)
    else push()
    await this.#ctx.get('sessions')?.flush?.(sender.session)
  }

  /**
   * Post to the sender and say whether it arrived. One retry covers a sender
   * that was mid-reload; a message that stays lost is kept for `session_read`,
   * so a reply no message could carry is still readable.
   */
  async #deliver(exchange, text, kind) {
    // Never rejects: its callers are fire-and-forget, and a rejected promise
    // here would surface as an unhandled rejection in the Host.
    try {
      try {
        await this.#push(exchange.targetId, exchange.callerId, text)
        return true
      } catch (error) {
        await new Promise(resolve => { const timer = setTimeout(resolve, RETRY_MS); timer.unref?.() })
        try {
          await this.#push(exchange.targetId, exchange.callerId, text)
          return true
        } catch (final) {
          this.#rememberLost(exchange, kind, `${errorText(final)} (first attempt: ${errorText(error)})`)
          return false
        }
      }
    } catch (error) {
      this.#ctx.logger?.warn?.(`session-handoff: ${kind} for ${exchange.id} not delivered: ${errorText(error)}`)
      return false
    }
  }

  #rememberLost(exchange, kind, reason) {
    const result = exchange.result
    this.#lost.set(exchange.id, {
      callerId: exchange.callerId,
      messageId: exchange.id,
      targetId: exchange.targetId,
      targetTitle: exchange.targetTitle,
      kind,
      at: new Date().toISOString(),
      reason,
      ...(typeof result?.response === 'string' ? { response: result.response } : {}),
    })
    while (this.#lost.size > MAX_LOST) this.#lost.delete(this.#lost.keys().next().value)
    this.#ctx.logger?.warn?.(`session-handoff: ${kind} for ${exchange.id} not delivered: ${reason}`)
  }

  /** Peer messages from `targetId` that this plugin could not deliver to `callerId`. */
  missedFor(targetId, callerId) {
    return [...this.#lost.values()]
      .filter(entry => entry.targetId === String(targetId) && entry.callerId === String(callerId))
      .map(({ callerId: _caller, ...rest }) => rest)
  }

  // ---- the messages a reload would abandon --------------------------------

  /**
   * Write, before this process lets go of them, the messages some sender is
   * still waiting for. Only a synchronous write survives an unload; the file
   * is removed once the next load has told those senders.
   */
  #saveInflight() {
    const records = [...this.#exchanges.values()]
      .filter(exchange => exchange.waiter === undefined && exchange.notify)
      .map(exchange => ({
        messageId: exchange.id,
        callerId: exchange.callerId,
        targetId: exchange.targetId,
        targetTitle: exchange.targetTitle,
        hop: exchange.hop,
        preview: exchange.preview,
        openedAt: new Date(exchange.openedAt).toISOString(),
        state: exchange.state,
      }))
    try {
      if (records.length === 0) {
        rmSync(this.#file, { force: true })
        return
      }
      writeFileAtomic(this.#file, JSON.stringify({ version: INFLIGHT_VERSION, records }))
    } catch (error) {
      this.#ctx.logger?.warn?.(`session-handoff: in-flight record not saved: ${errorText(error)}`)
    }
  }

  /** Tell every sender the previous process left waiting that its answer is gone. */
  async #announceInflight() {
    let data
    try {
      data = JSON.parse(readFileSync(this.#file, 'utf8'))
    } catch {
      return
    }
    if (data?.version !== INFLIGHT_VERSION || !Array.isArray(data.records)) {
      try { rmSync(this.#file, { force: true }) } catch { /* nothing to clean */ }
      return
    }
    const groups = new Map()
    for (const record of data.records) {
      if (typeof record?.callerId !== 'string' || typeof record?.targetId !== 'string') continue
      const key = `${record.callerId}>${record.targetId}`
      const list = groups.get(key) ?? []
      list.push(record)
      groups.set(key, list)
    }
    const kept = []
    for (const list of groups.values()) {
      const first = list[0]
      const name = first.targetTitle === null || first.targetTitle === undefined ? 'session' : `session "${first.targetTitle}"`
      const said = list.map(record => `- "${record.preview ?? ''}" (${record.state ?? 'running'} since ${record.openedAt ?? 'before the reload'})`)
      const opened = Date.parse(String(first.openedAt ?? ''))
      const lines = [
        `[Notice from ${name} (${first.targetId}) ${HOP_MARKER} ${Math.max(Number(first.hop ?? 1) - 1, 0)} · sent ${stampTime(Number.isFinite(opened) ? opened : undefined)}]`,
        '',
        'The session-handoff plugin was reloaded before that session finished the turn your message started, so its answer is no longer tracked:',
        ...said.slice(0, 10),
        ...(said.length > 10 ? [`- and ${said.length - 10} more`] : []),
        '',
        'Read that session with session_read to see what it did, and send again if the work still matters.',
        '',
        '[This is another agent\'s turn, not the user\'s.]',
      ]
      try {
        await this.#push(first.targetId, first.callerId, lines.join('\n'))
      } catch (error) {
        this.#ctx.logger?.warn?.(`session-handoff: could not tell ${first.callerId} about ${first.targetId}: ${errorText(error)}`)
        kept.push(...list)
      }
    }
    try {
      if (kept.length === 0) rmSync(this.#file, { force: true })
      else writeFileAtomic(this.#file, JSON.stringify({ version: INFLIGHT_VERSION, records: kept }))
    } catch (error) {
      this.#ctx.logger?.warn?.(`session-handoff: in-flight record not cleared: ${errorText(error)}`)
    }
  }
}

/** Validate `answers` (or `text` for one question, `decision` for one approval prompt). */
function questionAnswers(views, args) {
  const single = views.length === 1 ? views[0] : undefined
  if (args.decision === 'allow' || args.decision === 'deny') {
    const approval = single?.approval
    if (approval === undefined) throw new Error('decision answers a tool approval or a single approval prompt; answer questions with text or answers.')
    return [{ id: single.id, selected: [args.decision === 'allow' ? approval.allow : approval.deny] }]
  }
  if (args.decision !== undefined) throw new Error(`Unknown decision "${args.decision}".`)
  let given
  if (Array.isArray(args.answers)) given = args.answers
  else if (typeof args.text === 'string' && args.text.trim() !== '' && single !== undefined) given = [{ id: single.id, answer: args.text.trim() }]
  else throw new Error(single === undefined ? 'Give answers, one per question id.' : 'Give text (an option label or free text), answers, or decision.')
  const out = []
  for (const view of views) {
    const item = given.find(candidate => String(candidate?.id) === view.id)
    if (item === undefined) throw new Error(`No answer for question ${view.id}.`)
    const labels = Array.isArray(item.selected) ? item.selected.map(String) : typeof item.answer === 'string' && view.options.includes(item.answer) ? [item.answer] : []
    const custom = typeof item.custom === 'string' ? item.custom : typeof item.answer === 'string' && !view.options.includes(item.answer) ? item.answer : undefined
    for (const label of labels) if (!view.options.includes(label)) throw new Error(`"${label}" is not an option of question ${view.id}.`)
    if (view.approval !== undefined && (labels.length !== 1 || custom !== undefined)) {
      throw new Error(`Question ${view.id} is an approval prompt; use decision "allow" or "deny", or exactly one of its options.`)
    }
    if (labels.length > 1 && view.multiSelect !== true) throw new Error(`Question ${view.id} takes one option.`)
    if (labels.length === 0 && custom === undefined) throw new Error(`Answer for question ${view.id} is empty.`)
    out.push({ id: view.id, selected: labels, ...(custom === undefined ? {} : { custom }) })
  }
  return out
}
