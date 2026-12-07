/**
 * Shared helpers: configuration, service lookup, message text, and refusals.
 *
 * The plugin has zero runtime dependencies. Every Harness service is reached
 * through `ctx.get` at call time, so installing it never has to satisfy an
 * `@deepseek-ai/*` peer, and a missing optional service disables only the
 * feature that needs it.
 *
 * @module dsh-session-handoff/util
 */

import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { realpathSync } from 'node:fs'

/** Marker that identifies a message this plugin delivered, and its hop count. */
export const HOP_MARKER = 'via session-handoff · hop'
const HOP_PATTERN = /via session-handoff · hop (\d+)\//u

/** Defaults for every tunable value; the profile patch row may override each. */
export const DEFAULTS = Object.freeze({
  allowedRoots: ['~'],
  allowCrossWorkspace: true,
  maxHops: 3,
  minSendIntervalSeconds: 10,
  maxSendsPerMinute: 6,
  maxWaitSeconds: 300,
  maxMessageChars: 8000,
  maxReadChars: 2000,
  allowGoalPauseResume: false,
  allowSessionDelete: true,
  trashDeletedSessions: true,
  allowAgentAnswers: true,
  defaultAnswerer: 'creator',
  answerTimeoutSeconds: 600,
  allowPersistentGrants: false,
})

/**
 * Sessions deleted in this process. Their Agent can stay resident until DSH
 * restarts, so every tool hides them explicitly.
 */
export const deletedIds = new Set()

/** Whether this process deleted a session. */
export function wasDeleted(sessionId) {
  return deletedIds.has(String(sessionId))
}

/** Merge the row config onto the defaults, keeping only known, well-typed keys. */
export function readConfig(raw) {
  const config = { ...DEFAULTS }
  if (raw === null || typeof raw !== 'object') return config
  for (const [key, value] of Object.entries(DEFAULTS)) {
    const given = raw[key]
    if (given === undefined) continue
    if (Array.isArray(value) ? Array.isArray(given) && given.every(item => typeof item === 'string') : typeof given === typeof value) {
      config[key] = given
    }
  }
  return Object.freeze(config)
}

/** Look up a Host service or fail with a reason the model can relay. */
export function service(ctx, name) {
  const found = ctx.get(name)
  if (found === undefined || found === null) {
    throw new Error(`The "${name}" service is not available in this DSH host, so this operation cannot run here.`)
  }
  return found
}

/**
 * Look up a service as one Agent sees it. Preset-scoped services such as
 * `compaction` live on the Agent's context, not on the plugin's Host context.
 */
export function agentService(ctx, agent, name) {
  let found
  try { found = agent?.ctx?.get?.(name) } catch { found = undefined }
  return found ?? service(ctx, name)
}

/** The calling top-level Agent, or a refusal. */
export function callerOf(exec) {
  const agent = exec?.agent
  if (agent === undefined || typeof agent.id !== 'string') {
    throw new Error('session-handoff tools run only inside a conversation.')
  }
  if (!isTopLevel(agent)) {
    throw new Error('session-handoff tools are not available to subagents.')
  }
  return agent
}

/** Whether an Agent is an ordinary top-level session rather than a subagent. */
export function isTopLevel(agent) {
  const header = agent?.session?.header
  if (header === undefined) return false
  return header.origin !== 'subagent' && !(Number(header.delegationDepth ?? 0) > 0)
}

/** Concatenate the text blocks of one message content array. */
export function contentText(content, { includeReasoning = false } = {}) {
  if (!Array.isArray(content)) return ''
  return content
    .filter(block => block !== null && typeof block === 'object'
      && (block.type === 'text' || (includeReasoning && block.type === 'reasoning')))
    .map(block => String(block.text ?? ''))
    .join('\n')
    .trim()
}

/** Cut text to a bound and say so. */
export function bound(text, max) {
  const value = String(text ?? '')
  if (value.length <= max) return { text: value, truncated: false }
  return { text: `${value.slice(0, max)}\n[… ${value.length - max} more characters cut]`, truncated: true }
}

/** Expand `~`, require an absolute path, and normalize it. */
export function absolutePath(input) {
  const raw = String(input ?? '').trim()
  if (raw.length === 0) throw new Error('A path is required.')
  const expanded = raw === '~' ? homedir() : raw.startsWith('~/') ? resolve(homedir(), raw.slice(2)) : raw
  if (!isAbsolute(expanded)) throw new Error(`"${raw}" is not an absolute path.`)
  return resolve(expanded)
}

/**
 * Resolve symlinks through the nearest existing ancestor, so a path that does
 * not exist yet compares correctly with real roots (macOS /var → /private/var).
 */
export function realOrSelf(path) {
  const rest = []
  let current = path
  for (;;) {
    try { return join(realpathSync(current), ...rest.reverse()) } catch { /* climb */ }
    const parent = dirname(current)
    if (parent === current) return path
    rest.push(basename(current))
    current = parent
  }
}

/** Whether `path` lies at or under one of the configured roots. */
export function insideRoots(path, roots) {
  const target = realOrSelf(path)
  return roots.some(root => {
    const base = realOrSelf(absolutePath(root))
    return target === base || target.startsWith(base.endsWith(sep) ? base : base + sep)
  })
}

/** Deep-freeze a plain JSON value. */
export function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child)
    Object.freeze(value)
  }
  return value
}

/**
 * One durable peer message. It uses Harness's own `agent-message` source
 * (the shape `send_message` between agents writes), so the target renders it
 * as a message from another agent and never counts it as human input.
 */
export function peerMessage(senderId, text) {
  return deepFreeze({
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: 'agent-message', form: 'relay', senderSessionId: senderId },
  })
}

/**
 * Highest peer-message hop admitted in the current turn (0 when none).
 *
 * The scan covers every user-role message since the latest `turn/start`,
 * because DSH appends context messages (runtime context, skill catalog,
 * time) after the message that opened the turn.
 */
export function currentHop(session) {
  let events
  try { events = session.ownEvents() } catch { return 0 }
  let hop = 0
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index]
    if (event?.type === 'turn/start') break
    if (event?.type !== 'user/message') continue
    const message = event.data
    if (message?.source?.kind !== 'agent-message') continue
    const match = HOP_PATTERN.exec(contentText(message.content))
    if (match !== null) hop = Math.max(hop, Number(match[1]))
  }
  return hop
}

/** Human-readable local timestamp. */
export function isoTime(ms) {
  return typeof ms === 'number' && Number.isFinite(ms) ? new Date(ms).toISOString() : undefined
}

/** Error text without stack noise. */
export function errorText(error) {
  if (error instanceof Error) return error.message
  if (error !== null && typeof error === 'object' && typeof error.message === 'string') return error.message
  return String(error)
}

/** Sleep that observes cancellation. */
export function sleep(ms, signal) {
  return new Promise((resolveSleep, reject) => {
    if (signal?.aborted) { reject(signal.reason); return }
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolveSleep() }, ms)
    const onAbort = () => { clearTimeout(timer); reject(signal.reason) }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}
