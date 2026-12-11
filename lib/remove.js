/**
 * session_delete: archive, unarchive, or delete another session.
 *
 * DSH itself only archives. Delete builds on that:
 *   1. archive the session (stopping its turn, subagents, jobs, and schedules
 *      when asked), which hides it and gates any further step;
 *   2. flush pending writes and detach it from its workspace;
 *   3. move its log directory, its subagent sessions' directories, and its
 *      per-session side files to a trash folder that mirrors the DSH home
 *      layout (or remove them when `trashDeletedSessions` is off).
 *
 * The Agent of a deleted session can stay resident until DSH restarts. It
 * stays archived, so it never runs again, and the plugin hides it from every
 * tool here.
 *
 * @module dsh-session-handoff/remove
 */

import { existsSync } from 'node:fs'
import { mkdir, readdir, rename, rm, rmdir } from 'node:fs/promises'
import { basename, dirname, join, relative } from 'node:path'
import { deletedIds, errorText, sameDirectory, service, sleep, wasDeleted } from './util.js'
import { sessionRows } from './sessions.js'

/** Trash roots kept under `<home>/session-handoff-trash`; older ones are pruned. */
const TRASH_KEEP = 20

/** Find the target row, including archived sessions, and apply the refusals. */
async function targetRow(ctx, caller, sessionId, config, signal) {
  const id = String(sessionId ?? '').trim()
  if (id.length === 0) throw new Error('session_id is required.')
  if (id === caller.id) throw new Error('That is your own session; it cannot be archived or deleted from here.')
  if (wasDeleted(id)) throw new Error(`Session ${id} was already deleted.`)
  const { rows } = await sessionRows(ctx, caller.id, signal)
  const row = rows.find(item => item.id === id)
  if (row === undefined) throw new Error(`No ordinary session has id ${id}. Call session_list with include_archived to find one.`)
  if (!config.allowCrossWorkspace && !sameDirectory(row.cwd, caller.session?.header?.cwd)) {
    throw new Error(`Session ${id} is in another workspace and allowCrossWorkspace is off.`)
  }
  return row
}

/** Whether the target's Agent is running, waiting for approval or an answer included. */
async function isRunning(ctx, sessionId, signal) {
  const live = ctx.get('agents')?.get?.(sessionId)
  if (live !== undefined) return live.status === 'running'
  try {
    const state = await service(ctx, 'sessionController').state({ sessionId }, signal)
    return state.running === true
  } catch {
    return false
  }
}

/** Wait until the Agent leaves `running`, up to `ms`. */
async function settle(ctx, sessionId, ms, signal) {
  const deadline = Date.now() + ms
  while (await isRunning(ctx, sessionId, signal)) {
    if (Date.now() >= deadline) return false
    await sleep(250, signal)
  }
  return true
}

/** Archive with the registry's own admission; reports activity instead of throwing. */
async function archive(registry, sessionId, stopRunning) {
  try {
    await registry.archiveSession(sessionId, stopRunning ? { stopActivity: true } : {})
    return { ok: true }
  } catch (error) {
    if (error?.name === 'WorkspaceActiveSessionError') {
      const kinds = Array.isArray(error.activity) ? error.activity.map(entry => entry.kind) : []
      return { ok: false, busy: true, activity: kinds }
    }
    throw error
  }
}

/** Stored headers of every subagent session below `rootId`. */
function descendantHeaders(headers, rootId) {
  const children = new Map()
  for (const header of headers) {
    if (header?.origin !== 'subagent' || header.parentSession === undefined) continue
    const parent = String(header.parentSession)
    if (!children.has(parent)) children.set(parent, [])
    children.get(parent).push(header)
  }
  const found = []
  const seen = new Set([rootId])
  const queue = [rootId]
  while (queue.length > 0) {
    for (const child of children.get(queue.shift()) ?? []) {
      const childId = String(child.id)
      if (seen.has(childId)) continue
      seen.add(childId)
      found.push(child)
      queue.push(childId)
    }
  }
  return found
}

/**
 * The on-disk paths of one stored session: its log directory and side files.
 * Every path is checked against the layout `<home>/sessions/<project>/<session id>`
 * before anything is moved.
 */
function pathsOf(persistence, header) {
  const located = persistence.locate?.(header)
  if (typeof located?.path !== 'string') throw new Error(`Cannot locate the log of session ${header.id}.`)
  const dir = dirname(located.path)
  const sessionsRoot = dirname(dirname(dir))
  if (basename(dir) !== String(header.id) || !String(header.id).startsWith('session-') || basename(sessionsRoot) !== 'sessions') {
    throw new Error(`Session ${header.id} is stored at an unexpected path (${dir}); nothing was removed.`)
  }
  const home = dirname(sessionsRoot)
  const sideFiles = [
    join(home, 'rewind-snapshots', String(header.id)),
    join(home, 'storages', 'session_projcache', 'sessions', `${header.id}.json`),
  ]
  return { home, logDir: existsSync(dir) ? dir : null, paths: [dir, ...sideFiles].filter(path => existsSync(path)) }
}

/** Move one path into the trash, keeping its location relative to the DSH home. */
async function toTrash(home, trashRoot, path) {
  const destination = join(trashRoot, relative(home, path))
  await mkdir(dirname(destination), { recursive: true })
  await rename(path, destination)
}

/**
 * Drop the oldest trash roots beyond `TRASH_KEEP`. Root names start with the
 * creation instant, so their order is their age. Returns the pruned names.
 */
async function pruneTrash(home) {
  const root = join(home, 'session-handoff-trash')
  let names
  try { names = (await readdir(root)).filter(name => !name.startsWith('.')).sort() } catch { return [] }
  const pruned = []
  for (const name of names.slice(0, Math.max(names.length - TRASH_KEEP, 0))) {
    try {
      await rm(join(root, name), { recursive: true, force: true })
      pruned.push(name)
    } catch { /* a root we cannot remove stays; the next delete tries again */ }
  }
  return pruned
}

/** Unregister a workspace that no longer accounts any session. The directory stays. */
async function dropEmptyWorkspace(registry, workspaceId) {
  const record = registry.list().find(workspace => String(workspace.id) === workspaceId)
  if (record === undefined) return { id: workspaceId, removed: false, reason: 'not registered' }
  const remaining = (record.sessionIds ?? []).map(String).filter(id => !wasDeleted(id))
  if (remaining.length > 0) return { id: workspaceId, removed: false, reason: `${remaining.length} session(s) remain` }
  await registry.delete(workspaceId)
  return { id: workspaceId, path: String(record.path), removed: true, note: 'Workspace unregistered; its directory was not touched.' }
}

async function deleteSession(ctx, row, args, config, signal, exchanges) {
  if (!config.allowSessionDelete) {
    return { status: 'refused', text: 'Deleting sessions is off (allowSessionDelete). Use action "archive", or ask the user to enable it.' }
  }
  const registry = service(ctx, 'workspaceRegistry')
  const persistence = service(ctx, 'sessionPersistence')
  const stopRunning = args.stop_running === true

  if (!stopRunning && await isRunning(ctx, row.id, signal)) {
    return { status: 'busy', text: 'The session is running (a turn, or a prompt waiting for an answer). Pass stop_running: true to stop it first, or try later.' }
  }
  if (!row.archived) {
    const archived = await archive(registry, row.id, stopRunning)
    if (!archived.ok) return { status: 'busy', activity: archived.activity, text: `The session is active (${archived.activity.join(', ')}). Pass stop_running: true to stop that work first.` }
  } else if (stopRunning && typeof registry.stopSessionActivity === 'function') {
    await registry.stopSessionActivity(row.id)
  }
  if (!(await settle(ctx, row.id, 15_000, signal))) {
    return { status: 'busy', text: 'The session was archived but its turn has not stopped yet. Try again in a moment.' }
  }

  const sessions = ctx.get('sessions')
  const headers = (await persistence.list({ signal })).map(snapshot => snapshot.header)
  const rootHeader = headers.find(header => String(header?.id) === row.id) ?? sessions?.get?.(row.id)?.header
  const targets = [
    ...(rootHeader === undefined ? [] : [rootHeader]),
    ...descendantHeaders(headers, row.id),
  ]

  for (const header of targets) {
    const live = sessions?.get?.(header.id)
    if (live !== undefined) {
      try { await sessions.flush(live) } catch { /* the move below still runs */ }
    }
  }

  const located = targets.map(header => ({ id: String(header.id), ...pathsOf(persistence, header) }))

  if (row.workspaceId !== null) {
    try { await registry.get?.(row.workspaceId)?.detachSession?.(row.id) } catch { /* membership is pruned on restart */ }
  }

  const trash = config.trashDeletedSessions
  const stamp = new Date().toISOString().replace(/[:.]/gu, '-')
  const trashRoot = trash && located.length > 0 ? join(located[0].home, 'session-handoff-trash', `${stamp}-${row.id}`) : null
  const removed = []
  const stuck = []
  for (const entry of located) {
    // A path that refuses to move leaves that session visible but archived, so
    // the move can be retried; the other sessions of the group still go.
    const failed = []
    for (const path of entry.paths) {
      try {
        if (trashRoot === null) await rm(path, { recursive: true, force: true })
        else await toTrash(entry.home, trashRoot, path)
      } catch (error) {
        failed.push(path)
        stuck.push({ sessionId: entry.id, path, error: errorText(error) })
      }
    }
    if (failed.length > 0) continue
    deletedIds.add(entry.id)
    removed.push(entry.id)
  }
  // A project folder (`<home>/sessions/<project>`) left empty by the move goes
  // too. rmdir refuses a non-empty folder, so other sessions are never touched.
  const projects = new Set(located.flatMap(entry => (entry.logDir === null ? [] : [dirname(entry.logDir)])))
  for (const project of projects) {
    try { await rmdir(project) } catch { /* not empty, or already gone */ }
  }
  // Hide it from every tool only when all of it is gone; a partly moved session
  // stays visible (archived) so the delete can be repeated.
  if (stuck.length === 0) deletedIds.add(row.id)
  for (const id of removed.length === 0 ? [row.id] : removed) exchanges.forget(id)
  const pruned = trashRoot === null ? [] : await pruneTrash(located[0].home)

  let workspace
  if (args.remove_empty_workspace === true && row.workspaceId !== null) {
    try { workspace = await dropEmptyWorkspace(registry, row.workspaceId) } catch (error) {
      workspace = { id: row.workspaceId, removed: false, reason: errorText(error) }
    }
  }

  const partial = stuck.length > 0
  return {
    status: partial ? 'partial' : 'success',
    title: row.title,
    removedSessions: removed.length === 0 ? (partial ? [] : [row.id]) : removed,
    ...(partial ? { stuck } : {}),
    ...(trashRoot === null
      ? {}
      : { trash: trashRoot, ...(pruned.length === 0 ? {} : { trashPruned: pruned.length }) }),
    ...(partial
      ? { text: 'The session is archived, but some of its files could not be moved out of DSH, so it stays listed. Fix the paths in "stuck" and delete it again before restarting DSH.' }
      : trashRoot === null
        ? { text: 'Session deleted permanently.' }
        : { text: 'Session deleted. Its files are in the trash folder, laid out like the DSH home; move them back and restart DSH to restore. The folder keeps the newest 20 deletions and prunes the rest.' }),
    ...(workspace === undefined ? {} : { workspace }),
  }
}

/** session_delete body. A change that took is recorded in the activity log. */
export async function removeSession(ctx, caller, args, config, signal, exchanges) {
  const action = args.action ?? 'delete'
  const row = await targetRow(ctx, caller, args.session_id, config, signal)
  const result = await applyRemoval(ctx, row, action, args, config, signal, exchanges)
  if (result.changed === true) exchanges.activity.record({ kind: action, from: caller.id, to: row.id, toTitle: row.title, ...(result.status === 'partial' ? { status: 'partial' } : {}) })
  const { changed: _changed, ...reply } = result
  return { sessionId: row.id, action, ...reply }
}

async function applyRemoval(ctx, row, action, args, config, signal, exchanges) {
  const registry = service(ctx, 'workspaceRegistry')
  switch (action) {
    case 'archive': {
      if (row.archived) return { status: 'success', text: 'Already archived.' }
      const archived = await archive(registry, row.id, args.stop_running === true)
      if (!archived.ok) return { status: 'busy', activity: archived.activity, text: `The session is active (${archived.activity.join(', ')}). Pass stop_running: true to stop that work first.` }
      return { status: 'success', changed: true, title: row.title, text: 'Session archived. Unarchive restores it.' }
    }
    case 'unarchive':
      if (!row.archived) return { status: 'success', text: 'The session is not archived.' }
      await registry.unarchiveSession(row.id)
      return { status: 'success', changed: true, title: row.title, text: 'Session unarchived.' }
    case 'delete': {
      const result = await deleteSession(ctx, row, args, config, signal, exchanges)
      return { ...result, changed: result.status === 'success' || result.status === 'partial' }
    }
    default:
      throw new Error(`Unknown action "${action}". Use delete, archive, or unarchive.`)
  }
}
