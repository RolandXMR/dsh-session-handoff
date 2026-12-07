/**
 * Agent answerer: let a managing session answer the approval prompts and
 * questions of a session it handed work to.
 *
 * DSH asks the human through two Host waterfalls: `approval/request` (tool
 * approvals) and `user-questions/request` (ask_user_question, and approval
 * prompts such as computer-use application access). This module listens first
 * on both. For a session that has a managing session, it holds the request,
 * tells the manager (or hands it to a manager already waiting on that session),
 * and resolves it with the manager's `session_respond` answer. Without an
 * answer before the timeout, or when the manager is gone, the request goes on
 * to the human exactly as it would have without this plugin.
 *
 * The delegation map persists in `<dsh home>/storages/session-handoff-answerers.json`.
 *
 * @module dsh-session-handoff/answerer
 */

import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { bound, errorText, peerMessage, wasDeleted } from './util.js'

/** The DSH home directory, from the persistence layout when it is available. */
function dshHome(ctx) {
  try {
    const located = ctx.get('sessionPersistence')?.locate?.({ id: 'session-probe', cwd: homedir() })
    if (typeof located?.path === 'string') {
      const home = dirname(dirname(dirname(dirname(located.path))))
      if (existsSync(join(home, 'sessions'))) return home
    }
  } catch { /* fall back */ }
  return join(homedir(), '.dsh')
}

/** A model-facing view of one question (labels only; detail bounded). */
function questionView(question) {
  const intent = question.intent
  return {
    id: String(question.id),
    question: String(question.question ?? ''),
    ...(question.detail === undefined ? {} : { detail: bound(typeof question.detail === 'string' ? question.detail : JSON.stringify(question.detail), 1500).text }),
    options: (question.options ?? []).map(option => String(option.label)),
    ...(question.multiSelect === true ? { multiSelect: true } : {}),
    ...(intent?.kind === 'approval'
      ? { approval: { allow: intent.approve, deny: intent.reject, ...(intent.always === undefined ? {} : { always: intent.always }) } }
      : {}),
  }
}

export class AnswerBroker {
  #ctx
  #config
  #path
  /** managed session id → { managerId, since } */
  #delegations = new Map()
  /** request id → pending entry */
  #pending = new Map()
  /** target session id → Set of waiter callbacks */
  #waiters = new Map()

  constructor(ctx, config) {
    this.#ctx = ctx
    this.#config = config
    this.#path = join(dshHome(ctx), 'storages', 'session-handoff-answerers.json')
    this.#load()
  }

  #load() {
    try {
      const data = JSON.parse(readFileSync(this.#path, 'utf8'))
      for (const [sessionId, value] of Object.entries(data?.delegations ?? {})) {
        if (typeof value?.managerId === 'string') this.#delegations.set(sessionId, value)
      }
    } catch { /* no file yet */ }
  }

  #save() {
    try {
      mkdirSync(dirname(this.#path), { recursive: true })
      const temp = `${this.#path}.${process.pid}.tmp`
      writeFileSync(temp, JSON.stringify({ version: 1, delegations: Object.fromEntries(this.#delegations) }, null, 2))
      renameSync(temp, this.#path)
    } catch (error) {
      this.#ctx.logger?.warn?.(`session-handoff: saving answerer delegations failed: ${errorText(error)}`)
    }
  }

  /** Listen first on both human-answer waterfalls; hand held requests to the human on unload. */
  install() {
    const ctx = this.#ctx
    ctx.on('approval/request', (request, next) => this.#intercept('approval', request, next), true)
    ctx.on('user-questions/request', (request, next) => this.#intercept('question', request, next), true)
    ctx.effect(() => () => {
      for (const entry of [...this.#pending.values()]) entry.toHuman('plugin unloaded')
    }, 'session-handoff: answerer lifetime')
  }

  managerOf(sessionId) {
    return this.#delegations.get(String(sessionId))?.managerId
  }

  setManager(sessionId, managerId) {
    this.#delegations.set(String(sessionId), { managerId: String(managerId), since: new Date().toISOString() })
    this.#save()
  }

  clearManager(sessionId) {
    const had = this.#delegations.delete(String(sessionId))
    if (had) this.#save()
    for (const entry of [...this.#pending.values()]) if (entry.sessionId === String(sessionId)) entry.toHuman('answerer cleared')
    return had
  }

  /** Drop every delegation that names a deleted session, on either side. */
  forget(sessionId) {
    const id = String(sessionId)
    let changed = this.#delegations.delete(id)
    for (const [managed, value] of [...this.#delegations]) {
      if (value.managerId === id) { this.#delegations.delete(managed); changed = true }
    }
    if (changed) this.#save()
    for (const entry of [...this.#pending.values()]) {
      if (entry.sessionId === id || entry.managerId === id) entry.toHuman('session deleted')
    }
  }

  /** Pending request views, optionally for one managed session. */
  pending(sessionId) {
    return [...this.#pending.values()]
      .filter(entry => sessionId === undefined || entry.sessionId === String(sessionId))
      .map(entry => entry.view)
  }

  /**
   * Resolve when a request from `targetId` is pending for `managerId`, with the
   * pending views. Returning them marks them as handed over, so no separate
   * notice is sent. Rejects when the signal aborts.
   */
  waitForRequest(targetId, managerId, signal) {
    const existing = this.#claim(targetId, managerId)
    if (existing.length > 0) return Promise.resolve(existing)
    return new Promise((resolve, reject) => {
      const key = String(targetId)
      const waiter = () => {
        const claimed = this.#claim(targetId, managerId)
        if (claimed.length === 0) return false
        cleanup()
        resolve(claimed)
        return true
      }
      const onAbort = () => { cleanup(); reject(signal.reason) }
      const cleanup = () => {
        this.#waiters.get(key)?.delete(waiter)
        signal?.removeEventListener('abort', onAbort)
      }
      if (!this.#waiters.has(key)) this.#waiters.set(key, new Set())
      this.#waiters.get(key).add(waiter)
      signal?.addEventListener('abort', onAbort, { once: true })
    })
  }

  #claim(targetId, managerId) {
    const views = []
    for (const entry of this.#pending.values()) {
      if (entry.sessionId !== String(targetId) || entry.managerId !== String(managerId)) continue
      entry.handedOver = true
      views.push(entry.view)
    }
    return views
  }

  /** Whether a manager is a live, ordinary, unarchived session. */
  async #managerReachable(managerId) {
    if (wasDeleted(managerId)) return undefined
    const registry = this.#ctx.get('workspaceRegistry')
    if ((registry?.archivedSessionIds ?? []).map(String).includes(managerId)) return undefined
    try {
      const resolved = await this.#ctx.get('sessionController')?.resolveAgent(managerId)
      return resolved !== undefined && !('error' in resolved) ? resolved.agent : undefined
    } catch {
      return undefined
    }
  }

  async #intercept(kind, request, next) {
    const agent = request?.agent
    const sessionId = agent === undefined ? undefined : String(agent.id ?? agent.session?.id)
    const managerId = sessionId === undefined ? undefined : this.managerOf(sessionId)
    if (managerId === undefined || !this.#config.allowAgentAnswers || managerId === sessionId) return next()
    if (kind === 'question' && !Array.isArray(request.questions)) return next()
    const manager = await this.#managerReachable(managerId)
    if (manager === undefined) return next()

    const id = `req-${randomUUID().slice(0, 8)}`
    const timeoutSeconds = this.#config.answerTimeoutSeconds
    const view = {
      requestId: id,
      sessionId,
      kind,
      askedAt: new Date().toISOString(),
      expiresInSeconds: timeoutSeconds,
      ...(kind === 'approval'
        ? { tool: String(request.toolName ?? ''), ...(request.reason === undefined ? {} : { reason: bound(String(request.reason), 1500).text }), decisions: ['allow', 'deny', 'human'] }
        : { questions: request.questions.map(questionView) }),
    }

    return await new Promise((resolve, reject) => {
      let settled = false
      const entry = {
        id,
        kind,
        sessionId,
        managerId,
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
          this.#ctx.logger?.info?.(`session-handoff: ${id} for ${sessionId} goes to the user (${reason})`)
          Promise.resolve().then(next).then(resolve, reject)
        },
      }
      const timer = setTimeout(() => entry.toHuman('no answer before the timeout'), timeoutSeconds * 1000)
      timer.unref?.()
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
        this.#pending.delete(id)
      }
      if (request.signal?.aborted) { onAbort(); return }
      request.signal?.addEventListener?.('abort', onAbort, { once: true })
      this.#pending.set(id, entry)

      // A manager already blocked waiting on this session gets the request in its tool result.
      for (const waiter of [...(this.#waiters.get(sessionId) ?? [])]) {
        if (waiter()) break
      }
      if (!entry.handedOver) {
        this.#notify(manager, entry).catch(error => entry.toHuman(`manager not notified: ${errorText(error)}`))
      }
    })
  }

  /** Tell the manager about a request with a peer message (steer when it is mid-turn). */
  async #notify(manager, entry) {
    const view = entry.view
    const lines = [`[Session ${entry.sessionId} needs an answer from you · via session-handoff · request ${entry.id}]`, '']
    if (view.kind === 'approval') {
      lines.push(`Tool approval: ${view.tool}`)
      if (view.reason !== undefined) lines.push(`Reason: ${view.reason}`)
      lines.push('', `Answer: session_respond with session_id="${entry.sessionId}", request_id="${entry.id}", decision "allow" or "deny".`)
    } else {
      for (const question of view.questions) {
        lines.push(`Question (${question.id}): ${question.question}`)
        if (question.detail !== undefined) lines.push(`Detail: ${question.detail}`)
        if (question.options.length > 0) lines.push(`Options: ${question.options.map(label => JSON.stringify(label)).join(', ')}`)
      }
      const approval = view.questions.length === 1 ? view.questions[0].approval : undefined
      lines.push('', approval === undefined
        ? `Answer: session_respond with session_id="${entry.sessionId}", request_id="${entry.id}", and answer (one question) or answers.`
        : `Answer: session_respond with session_id="${entry.sessionId}", request_id="${entry.id}", decision "allow" or "deny".`)
    }
    lines.push(`Use decision "human" to pass it to the user. Unanswered after ${this.#config.answerTimeoutSeconds}s, it goes to the user.`)
    lines.push('', '[This request comes from a session you manage, not from the user. Grant only what the user\'s task needs.]')
    const message = peerMessage(entry.sessionId, lines.join('\n'))
    const agents = this.#ctx.get('agents')
    const push = () => (manager.status === 'running' ? manager.steer(message) : manager.followup(message))
    if (typeof agents?.withoutInitiator === 'function') agents.withoutInitiator(push)
    else push()
    await this.#ctx.get('sessions')?.flush?.(manager.session)
  }

  /** session_respond body. */
  respond(caller, args) {
    const sessionId = String(args.session_id ?? '').trim()
    const forSession = [...this.#pending.values()].filter(entry => entry.sessionId === sessionId)
    let entry
    if (typeof args.request_id === 'string' && args.request_id.trim() !== '') {
      entry = this.#pending.get(args.request_id.trim())
      if (entry === undefined || entry.sessionId !== sessionId) throw new Error(`No pending request ${args.request_id} from session ${sessionId}. It may have been answered, cancelled, or passed to the user.`)
    } else if (forSession.length === 1) {
      entry = forSession[0]
    } else {
      throw new Error(forSession.length === 0 ? `Session ${sessionId} has no pending request.` : `Session ${sessionId} has ${forSession.length} pending requests; pass request_id.`)
    }
    if (entry.managerId !== caller.id) throw new Error(`Only the managing session (${entry.managerId}) can answer request ${entry.id}.`)
    const decision = args.decision
    if (decision === 'human') {
      entry.toHuman('manager passed it to the user')
      return { status: 'passed-to-user', requestId: entry.id }
    }
    if (entry.kind === 'approval') {
      if (decision !== 'allow' && decision !== 'deny') throw new Error('An approval needs decision "allow", "deny", or "human".')
      const outcome = decision === 'allow' ? 'allowed-once' : 'rejected'
      entry.answer(outcome)
      return { status: 'answered', requestId: entry.id, outcome }
    }
    const answers = this.#questionAnswers(entry, args)
    entry.answer({ answers })
    return { status: 'answered', requestId: entry.id, answers }
  }

  #questionAnswers(entry, args) {
    const questions = entry.request.questions
    const views = entry.view.questions
    const single = views.length === 1 ? views[0] : undefined
    if (decision(args) !== undefined) {
      const approval = single?.approval
      if (approval === undefined) throw new Error('decision applies only to a single approval prompt; use answer or answers.')
      let label
      if (args.decision === 'allow') label = approval.allow
      else if (args.decision === 'deny') label = approval.deny
      else if (args.decision === 'always') {
        if (approval.always === undefined) throw new Error('This prompt has no "always" option.')
        if (!this.#config.allowPersistentGrants) throw new Error('Persistent grants are off (allowPersistentGrants). Use "allow" for this session, or "human".')
        label = approval.always
      } else throw new Error(`Unknown decision "${args.decision}".`)
      return [{ id: single.id, selected: [label] }]
    }
    let given
    if (Array.isArray(args.answers)) given = args.answers
    else if (typeof args.answer === 'string' && single !== undefined) given = [{ id: single.id, answer: args.answer }]
    else throw new Error('Give answer (single question), answers, or decision.')
    const out = []
    for (const question of questions) {
      const view = views.find(item => item.id === String(question.id))
      const item = given.find(candidate => String(candidate?.id) === view.id)
      if (item === undefined) throw new Error(`No answer for question ${view.id}.`)
      const labels = Array.isArray(item.selected) ? item.selected.map(String) : typeof item.answer === 'string' && view.options.includes(item.answer) ? [item.answer] : []
      const custom = typeof item.custom === 'string' ? item.custom : typeof item.answer === 'string' && !view.options.includes(item.answer) ? item.answer : undefined
      for (const label of labels) if (!view.options.includes(label)) throw new Error(`"${label}" is not an option of question ${view.id}.`)
      if (view.approval !== undefined) {
        if (labels.length !== 1 || custom !== undefined) throw new Error(`Question ${view.id} is an approval prompt; answer with exactly one option or use decision.`)
        if (labels[0] === view.approval.always && !this.#config.allowPersistentGrants) throw new Error('Persistent grants are off (allowPersistentGrants). Choose the session option, or "human".')
      }
      if (labels.length > 1 && view.multiSelect !== true) throw new Error(`Question ${view.id} takes one option.`)
      if (labels.length === 0 && custom === undefined) throw new Error(`Answer for question ${view.id} is empty.`)
      out.push({ id: view.id, selected: labels, ...(custom === undefined ? {} : { custom }) })
    }
    return out
  }
}

function decision(args) {
  return typeof args.decision === 'string' && args.decision !== 'human' ? args.decision : undefined
}
