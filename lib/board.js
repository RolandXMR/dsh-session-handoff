/**
 * The Sessions page's data: which sessions are working, and which handed work
 * to which.
 *
 * Every peer message this plugin delivers opens with one bracketed header line
 * that names the session on the other side:
 *
 *   [Message from session "Title" (session-…) via dsh-session-handoff · hop N · sent …]
 *   [Reply from session "Title" (session-…) via dsh-session-handoff · hop N · sent …]
 *   [Request from session "Title" (session-…) via dsh-session-handoff · hop N · sent …]
 *
 * The session whose log holds the message is this side, so the transcripts are
 * already the durable record of every handoff. The history reads each recent
 * session once through `sessionQuery.filterEvents`, then follows new messages
 * live through `session/event`. A small cache under the DSH home
 * (`session-handoff/history.json`) remembers what was read, so a restart only
 * rereads sessions that changed while the plugin was not watching.
 *
 * @module dsh-session-handoff/board
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { contentText, dshHome, errorText, isoTime } from './util.js'
import { sessionRows } from './sessions.js'

/** First line of a handoff message; older releases wrote `via session-handoff`. */
const HEADER = /^\[(Message|Reply|Request) from (?:session "(.*?)"|another session|session) \((session-[^)\s]+)\)[^\n]*?via (?:dsh-)?session-handoff · hop (\d+)/u

/** Literal text every handoff header carries, for the transcript scan. */
const SCAN_TEXT = 'session-handoff · hop'

/** Handoffs kept in the cache (newest win) and how far back they reach. */
const MAX_EVENTS = 1500
const KEEP_DAYS = 60

/** Sessions updated longer ago than this are not read on first use. */
const SCAN_DAYS = 30

/** The same window for a session that takes part in handoffs: peer messages do not move its `updatedAt`. */
const INVOLVED_DAYS = 180

/** Involved sessions are reread this often, since a peer message leaves no recency stamp to wait for. */
const RESCAN_MS = 300_000

/** How much later than the last event seen live a log may be stamped without a reread. */
const SCAN_SLACK_MS = 5000

/** Characters kept of one preview line. */
const PREVIEW_CHARS = 220

/** Delay before a changed cache is written. */
const SAVE_DELAY_MS = 3000

function oneLine(text, max = PREVIEW_CHARS) {
  const flat = String(text ?? '').replace(/\s+/gu, ' ').trim()
  if (flat.length === 0) return null
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`
}

/** The body of a message: between the header and the closing bracketed footer. */
function messageBody(lines) {
  const body = lines.slice(1)
  while (body.length > 0 && body[0].trim() === '') body.shift()
  if (/^\[An earlier message from .* ended without a reply/u.test(body[0] ?? '')) body.shift()
  while (body.length > 0 && body.at(-1).trim() === '') body.pop()
  if (/^\[.*\]$/u.test(body.at(-1) ?? '')) body.pop()
  return body.join('\n')
}

/** The text after a `Response:` or `Last response:` line, up to the closing notes. */
function replyResponse(lines) {
  const start = lines.findIndex(line => line === 'Response:' || line === 'Last response:')
  if (start < 0) return null
  const rest = []
  for (const line of lines.slice(start + 1)) {
    if (/^\[(This is another agent|Cut at|That turn also carried)/u.test(line)) break
    rest.push(line)
  }
  const text = oneLine(rest.join(' '))
  return text === '(no text)' ? null : text
}

/**
 * Read one handoff message. `other` is the session the header names: the
 * sender of a message, the target that replied or asked.
 * @returns undefined for any other text.
 */
export function parseHandoff(text) {
  const raw = String(text ?? '')
  const match = HEADER.exec(raw)
  if (match === null) return undefined
  const [, word, title, other, hop] = match
  const kind = word.toLowerCase()
  const lines = raw.split('\n')
  const base = { kind, other, otherTitle: title === undefined || title === '' ? null : title, hop: Number(hop) }
  if (kind === 'message') return { ...base, preview: oneLine(messageBody(lines)) }
  if (kind === 'reply') {
    return {
      ...base,
      status: /^Status: (\S+)/mu.exec(raw)?.[1] ?? null,
      re: oneLine(/^Your message: "(.*)"$/mu.exec(raw)?.[1]),
      preview: replyResponse(lines),
    }
  }
  const asked = lines.find(line => /^(Tool approval: |Question \([^)]*\): )/u.test(line))
  return {
    ...base,
    re: oneLine(/^Working on your message "(.*)", it asks you:$/mu.exec(raw)?.[1]),
    preview: oneLine(asked),
  }
}

/** One stored handoff from a message found in `owner`'s log. */
export function handoffRecord(owner, seq, time, text) {
  const parsed = parseHandoff(text)
  if (parsed === undefined || parsed.other === owner || typeof seq !== 'number') return undefined
  const { other, otherTitle, ...rest } = parsed
  return {
    id: `${owner}:${seq}`,
    at: typeof time === 'number' && Number.isFinite(time) ? time : Date.now(),
    from: other,
    to: owner,
    fromTitle: otherTitle,
    ...rest,
  }
}

/** One emit listener that logs instead of throwing into the Host. */
function contained(ctx, label, fn) {
  return (...args) => {
    try { fn(...args) } catch (error) { ctx.logger?.warn?.(`session-handoff: ${label} failed: ${errorText(error)}`) }
  }
}

export class HandoffHistory {
  #ctx
  #file
  /** session id → epoch ms through which its log has been read */
  #scanned = {}
  /** id → handoff */
  #events = new Map()
  /** Every message after this instant is seen live. */
  #liveSince = Date.now()
  #dirty = false
  #saveTimer
  #scan = { state: 'idle', done: 0, total: 0 }
  #scanning

  constructor(ctx, file = join(dshHome(), 'session-handoff', 'history.json')) {
    this.#ctx = ctx
    this.#file = file
  }

  /** Read the cache, follow new handoffs, and write the cache on unload. */
  install() {
    this.#load()
    const ctx = this.#ctx
    ctx.on('session/event', contained(ctx, 'history', (session, event) => this.#live(session, event)))
    ctx.effect(() => () => {
      clearTimeout(this.#saveTimer)
      this.#scan.state = 'stopped'
      if (this.#dirty) this.#writeNow()
    }, 'session-handoff: history lifetime')
  }

  #load() {
    let data
    try { data = JSON.parse(readFileSync(this.#file, 'utf8')) } catch { return }
    if (data?.version !== 1) return
    if (data.scanned !== null && typeof data.scanned === 'object') this.#scanned = { ...data.scanned }
    for (const record of Array.isArray(data.events) ? data.events : []) {
      if (typeof record?.id === 'string' && typeof record.from === 'string' && typeof record.to === 'string') this.#events.set(record.id, record)
    }
  }

  #live(session, event) {
    const id = String(session?.id ?? session?.header?.id ?? '')
    if (id === '') return
    // A log read in this process stays complete: every later event arrives here.
    // The stamp alone waits for the next write or the unload, not a write of its own.
    if ((this.#scanned[id] ?? -1) >= this.#liveSince) {
      this.#scanned[id] = Date.now()
      this.#dirty = true
    }
    if (event?.type !== 'user/message' || event.data?.source?.kind !== 'agent-message') return
    const record = handoffRecord(id, event.seq, event.time, contentText(event.data.content))
    if (record !== undefined) this.#add(record)
  }

  #add(record) {
    if (this.#events.has(record.id)) return
    this.#events.set(record.id, record)
    this.#changed()
  }

  /** Drop handoffs past the age limit, then the oldest past the count limit. */
  #trim() {
    const oldest = Date.now() - KEEP_DAYS * 86_400_000
    for (const [id, record] of this.#events) if (record.at < oldest) this.#events.delete(id)
    if (this.#events.size <= MAX_EVENTS) return
    const sorted = [...this.#events.values()].sort((left, right) => left.at - right.at)
    for (const record of sorted.slice(0, this.#events.size - MAX_EVENTS)) this.#events.delete(record.id)
  }

  #changed() {
    this.#dirty = true
    if (this.#saveTimer !== undefined) return
    this.#saveTimer = setTimeout(() => {
      this.#saveTimer = undefined
      this.#write().catch(error => this.#ctx.logger?.warn?.(`session-handoff: history not saved: ${errorText(error)}`))
    }, SAVE_DELAY_MS)
    this.#saveTimer.unref?.()
  }

  #serialized() {
    this.#trim()
    this.#dirty = false
    return JSON.stringify({ version: 1, scanned: this.#scanned, events: [...this.#events.values()] })
  }

  async #write() {
    const text = this.#serialized()
    await mkdir(dirname(this.#file), { recursive: true })
    const temporary = `${this.#file}.${process.pid}.tmp`
    await writeFile(temporary, text)
    await rename(temporary, this.#file)
  }

  #writeNow() {
    try {
      const text = this.#serialized()
      mkdirSync(dirname(this.#file), { recursive: true })
      const temporary = `${this.#file}.${process.pid}.tmp`
      writeFileSync(temporary, text)
      renameSync(temporary, this.#file)
    } catch (error) {
      this.#ctx.logger?.warn?.(`session-handoff: history not saved: ${errorText(error)}`)
    }
  }

  /**
   * Read, in the background, the recent sessions whose logs changed since they
   * were last read. One session at a time, yielding between them, so the Host
   * stays responsive. Resolves when the pass ends.
   */
  refresh(rows, { force = false } = {}) {
    if (this.#scanning !== undefined) return this.#scanning
    const query = this.#ctx.get('sessionQuery')
    if (typeof query?.filterEvents !== 'function') {
      this.#scan = { state: 'unavailable', done: 0, total: 0 }
      return Promise.resolve()
    }
    const now = Date.now()
    const since = now - SCAN_DAYS * 86_400_000
    const partnerSince = now - INVOLVED_DAYS * 86_400_000
    // The Host's `updatedAt` is the last human prompt, not the last activity, so
    // a session that only peer messages woke would look untouched forever. This
    // set names those sessions, and they get a different window and a reread
    // timer instead of never being read again.
    const involved = new Set()
    for (const record of this.#events.values()) {
      involved.add(record.from)
      involved.add(record.to)
    }
    const due = rows.filter(row => {
      const updated = Date.parse(row.updatedAt ?? '') || 0
      const partnered = involved.has(row.id)
      if (row.archived || updated < (partnered ? partnerSince : since)) return false
      if (force) return true
      const read = this.#scanned[row.id]
      // Read in this process: every later message arrived live.
      if (read !== undefined && read >= this.#liveSince) return false
      // The slack absorbs a log stamped just after the last event seen live.
      if (read === undefined || updated > read + SCAN_SLACK_MS) return true
      return partnered && now - read > RESCAN_MS
    })
    if (due.length === 0) return Promise.resolve()
    this.#scan = { state: 'reading', done: 0, total: due.length }
    this.#scanning = (async () => {
      for (const row of due) {
        if (this.#scan.state === 'stopped') return
        await new Promise(resolve => setImmediate(resolve))
        const started = Date.now()
        try {
          const documents = await query.filterEvents(row.id, [{ kind: 'type', values: ['user/message'] }, { kind: 'text', text: SCAN_TEXT }])
          for (const document of documents) {
            const record = handoffRecord(row.id, document.seq, document.time, document.text)
            if (record !== undefined) this.#add(record)
          }
          this.#scanned[row.id] = started
          this.#changed()
        } catch (error) {
          this.#ctx.logger?.warn?.(`session-handoff: could not read ${row.id} for handoffs: ${errorText(error)}`)
        }
        this.#scan.done += 1
      }
    })().finally(() => {
      this.#scanning = undefined
      if (this.#scan.state === 'reading') this.#scan = { state: 'idle', done: 0, total: 0 }
    })
    return this.#scanning
  }

  /** Scan progress for the page. */
  scanState() {
    return { ...this.#scan }
  }

  /** Handoffs newest first. */
  list(limit = 600) {
    return [...this.#events.values()].sort((left, right) => right.at - left.at).slice(0, limit)
  }
}

/**
 * Everything the Sessions page shows, in one read: sessions, workspaces,
 * recorded handoffs, and the messages and requests in flight right now.
 */
export async function boardSnapshot(ctx, history, exchanges, { rescan = false } = {}) {
  const { rows, index } = await sessionRows(ctx, '')
  const pass = history.refresh(rows, { force: rescan })
  // A forced reread is short to wait for when the logs are in memory; the page
  // shows progress either way.
  if (rescan) await Promise.race([pass, new Promise(resolve => setTimeout(resolve, 1500))])
  const live = exchanges.snapshot()
  const events = history.list().map(({ at, ...record }) => ({ ...record, at: isoTime(at) }))
  const involved = new Set([
    ...events.flatMap(record => [record.from, record.to]),
    ...live.messages.flatMap(message => [message.from, message.to]),
  ])
  return {
    generatedAt: new Date().toISOString(),
    scan: history.scanState(),
    workspaces: index.workspaces.map(workspace => ({
      id: String(workspace.id),
      title: workspace.title ?? null,
      path: String(workspace.path),
    })),
    sessions: rows
      .filter(row => !row.archived || involved.has(row.id))
      .map(({ isSelf: _self, ...row }) => row),
    events,
    live,
  }
}
