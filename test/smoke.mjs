// Offline smoke test against mocked Host services. Run: node test/smoke.mjs
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'
import { DEFAULTS, contentText, readConfig } from '../lib/util.js'
import { HandoffHistory, boardSnapshot, parseHandoff } from '../lib/board.js'
import { resolveTarget } from '../lib/sessions.js'
import { Exchanges } from '../lib/exchange.js'

const delivered = []
function fakeAgent(id, cwd, extra = {}) {
  const events = []
  let selection = { provider: 'sipo', model: 'gpt-x' }
  return {
    id,
    model: { current: () => selection, select: s => { selection = { ...s } } },
    session: { header: { id, cwd, agentPreset: 'standard', delegationDepth: 0, ...extra }, ownEvents: () => events },
    events,
    followup: m => delivered.push({ to: id, m, mode: 'queue' }),
    steer: m => delivered.push({ to: id, m, mode: 'steer' }),
    ctx: { get: name => (name === 'compaction' ? { compactNow: async () => ({ shadowedSeqs: [1, 2, 3], shadowedTokenCount: 500 }) } : undefined) },
  }
}
const A = fakeAgent('session-a', '/w/one')
const B = fakeAgent('session-b', '/w/two')
const C = fakeAgent('session-c', '/w/two', { origin: 'subagent', delegationDepth: 1 })
const agents = { 'session-a': A, 'session-b': B, 'session-c': C }
const workspaces = [
  { id: 'ws1', path: '/w/one', title: 'one', sessionIds: ['session-a'] },
  { id: 'ws2', path: '/w/two', title: 'two', sessionIds: ['session-b', 'session-old'] },
]
const services = {
  sessionController: {
    list: async () => ({ items: [
      { sessionId: 'session-a', updatedAt: Date.now() - 1000, running: true, blank: false, cwd: '/w/one', projections: { values: { title: 'Alpha' } } },
      { sessionId: 'session-b', updatedAt: 2, running: false, blank: false, cwd: '/w/two', projections: { values: { title: 'Beta' } } },
      { sessionId: 'session-old', updatedAt: 1, running: false, blank: false, cwd: '/w/two' },
      { sessionId: 'session-c', updatedAt: 4, running: false, blank: false, origin: 'subagent', cwd: '/w/two' },
      { sessionId: 'session-blank', updatedAt: 5, running: false, blank: true },
      ...(agents['session-new'] ? [{ sessionId: 'session-new', updatedAt: 0, running: false, blank: false, cwd: '/tmp' }] : []),
      ...(agents['session-gone'] ? [{ sessionId: 'session-gone', updatedAt: 0, running: false, blank: false, cwd: '/w/two' }] : []),
      ...(agents['session-stuck'] ? [{ sessionId: 'session-stuck', updatedAt: 0, running: false, blank: false, cwd: '/w/two' }] : []),
      ...(agents['session-gate'] ? [{ sessionId: 'session-gate', updatedAt: 0, running: false, blank: false, cwd: '/w/two' }] : []),
      ...(agents['session-share'] ? [{ sessionId: 'session-share', updatedAt: 0, running: false, blank: false, cwd: '/w/two' }] : []),
      ...(agents['session-fix-1'] ? [{ sessionId: 'session-fix-1', updatedAt: 0, running: false, blank: false, cwd: '/w/two' }] : []),
      ...(agents['session-fix-2'] ? [{ sessionId: 'session-fix-2', updatedAt: 0, running: false, blank: false, cwd: '/w/two' }] : []),
      ...(agents['session-e'] ? [{ sessionId: 'session-e', updatedAt: 0, running: false, blank: false, cwd: '/w/two' }] : []),
      ...(agents['session-fix-3'] ? [{ sessionId: 'session-fix-3', updatedAt: 0, running: false, blank: false, cwd: '/w/two' }] : []),
    ] }),
    resolveAgent: async id => (agents[id] ? { agent: agents[id] } : { error: { message: 'not found' } }),
    events: async () => ({ hasMore: true, records: [
      { type: 'event', event: { type: 'user/message', seq: 8, time: 1, data: { content: [{ type: 'text', text: 'hello' }], source: { kind: 'user' } } } },
      { type: 'event', event: { type: 'assistant/message', seq: 9, time: 2, data: { message: { content: [{ type: 'reasoning', text: 'hmm' }, { type: 'text', text: 'hi there' }] } } } },
      { type: 'event', event: { type: 'user/message', seq: 8.5, time: 1, data: { content: [{ type: 'text', text: '<system-reminder>ctx' }], source: { kind: 'runtime-context', form: 'snapshot' } } } },
      { type: 'event', event: { type: 'user/message', seq: 8.6, time: 1, data: { content: [{ type: 'text', text: 'skills' }], source: { kind: 'skill-catalog', form: 'catalog' } } } },
      { type: 'event', event: { type: 'tool/call', seq: 10, time: 3, data: { name: 'bash', arguments: '{"command":"ls"}' } } },
    ] }),
    state: async () => ({ cursor: 10, running: false, active: true, queue: [], pendingInput: [] }),
    wait: async () => ({ reason: 'idle', state: {}, output: { truncated: false, records: [
      { type: 'event', event: { type: 'assistant/message', seq: 12, data: { message: { content: [{ type: 'text', text: 'done!' }] } } } },
    ] } }),
    create: async req => { agents['session-new'] = fakeAgent('session-new', '/tmp'); return { sessionId: 'session-new', agentPreset: req.agentPreset } },
    rename: async () => ({}),
  },
  workspaceRegistry: {
    list: () => workspaces,
    archivedSessionIds: ['session-old'],
    pinnedSessionIds: ['session-b'],
    resolveByPath: async p => workspaces.find(w => w.path === p),
    create: async p => { const w = { id: 'ws-new', path: p, title: null, sessionIds: [] }; workspaces.push(w); return w },
  },
  sessions: { flush: async () => true },
  llm: {
    listProviders: () => [{ id: 'sipo', name: 'Sipo' }, { id: 'cursor-subscription', name: 'Cursor' }, { id: 'broken', name: 'Broken' }],
    listModels: async id => {
      if (id === 'broken') throw new Error('offline')
      return id === 'sipo' ? [{ id: 'gpt-x', name: 'GPT X' }, { id: 'shared', name: 'S' }] : [{ id: 'gemini-4-hydrogen-high', name: 'Gemini 4 Hydrogen' }, { id: 'shared', name: 'S' }]
    },
    resolveCallConfig: async sel => { if (sel.reasoningEffort === 'bogus') throw new Error('unknown effort'); return sel },
  },
  agents: { withoutInitiator: fn => fn() },
}
// DSH's permission presets, shaped like the real service: apply() writes the
// preset and calls back for the approval policy, as the /permission command does.
const permissionLog = []
const presetState = new Map()
const presetTable = { 'workspace-write': { approval: 'ask' }, 'danger-full-access': { approval: 'never' } }
services.permissionPresets = {
  names: Object.keys(presetTable),
  catalog: () => ({ options: Object.keys(presetTable).map(value => ({ value, name: value, description: `${value} preset` })) }),
  current: session => presetState.get(session.header.id) ?? 'workspace-write',
  apply: (session, name, setApproval) => { presetState.set(session.header.id, name); setApproval(presetTable[name].approval) },
}
services.approval = { setPolicy: (agent, policy) => permissionLog.push(`${agent.id}:${policy}`) }
// A fake DSH home so delete never touches ~/.dsh.
const home = mkdtempSync(join(tmpdir(), 'dsh-home-'))
mkdirSync(join(home, 'sessions'), { recursive: true })
// The handoff history writes its cache under the DSH home.
process.env.DSH_HOME = home
const logDir = id => join(home, 'sessions', '--w-two--', id)
services.sessionPersistence = {
  list: async () => [],
  locate: header => ({ kind: 'jsonl', path: join(logDir(header.id), 'session.v4.jsonl.zstd') }),
}
const tools = new Map()
const hooks = {}
const disposers = []
const ctx = {
  get: name => services[name],
  effect: fn => {
    const added = fn()
    if (typeof added === 'function') disposers.push(added)
    return added ?? (() => {})
  },
  on: (name, fn, prepend) => { (hooks[name] ??= [])[prepend ? 'unshift' : 'push'](fn); return () => {} },
  tools: { register: (def, opts) => { tools.set(def.name, { def, opts }); return () => {} } },
}
const waterfall = (name, request, inner) => {
  const chain = [...(hooks[name] ?? [])]
  const dispatch = () => { const fn = chain.shift(); return fn === undefined ? inner() : fn(request, dispatch) }
  return dispatch()
}
const emit = (name, ...args) => { for (const fn of hooks[name] ?? []) fn(...args) }
const tick = (ms = 10) => new Promise(resolve => setTimeout(resolve, ms))
const lastTo = id => delivered.filter(item => item.to === id).at(-1)
/** Play one target turn for the message last delivered to it. */
function playTurn(agent, turn, { text = 'done!', end = { kind: 'completed' }, tools = [] } = {}) {
  const message = lastTo(agent.id).m
  emit('agent/inbox/claimed', { agent, message, turn })
  for (const name of tools) emit('session/event', { id: agent.id }, { type: 'tool/call', seq: 100, data: { turn, step: 1, name, arguments: '{}' } })
  if (text !== null) emit('session/event', { id: agent.id }, { type: 'assistant/message', seq: 101, data: { turn, step: 1, message: { content: [{ type: 'text', text }] } } })
  emit('session/event', { id: agent.id }, { type: 'turn/end', seq: 102, data: { turn, reason: end } })
}
apply(ctx, { allowedRoots: [tmpdir(), '~'], minSendIntervalSeconds: 1, maxSendsPerMinute: 20 })
assert.deepEqual([...tools.keys()].sort(), ['session_command', 'session_create', 'session_delete', 'session_list', 'session_read', 'session_send'])
assert.equal(tools.get('session_list').opts.when({ agent: C }), false, 'hidden from subagents')
assert.equal(tools.get('session_list').opts.when({ agent: A }), true)

let handoffRegistry
apply({
  ...ctx,
  on: () => () => {},
  tools: {
    include(source) {
      handoffRegistry = source
      return () => {}
    },
  },
})
assert.deepEqual(handoffRegistry.getAll().map(def => def.name).sort(), [...tools.keys()].sort())
assert.equal(handoffRegistry.getAll(A).length, tools.size)
assert.equal(handoffRegistry.get('session_list', A).name, 'session_list')
assert.deepEqual(handoffRegistry.getAll(C), [], 'new registry hides every tool from subagents')
assert.equal(handoffRegistry.get('session_list', C), undefined)

// A row value replaces a default only when it has the default's type; numbers must be finite and not negative.
assert.equal(readConfig({ forwardRequests: false }).forwardRequests, false)
assert.equal(readConfig({ maxHops: -1 }).maxHops, DEFAULTS.maxHops)
assert.equal(readConfig({ maxWaitSeconds: Number.NaN }).maxWaitSeconds, DEFAULTS.maxWaitSeconds)
assert.equal(readConfig({ maxWaitSeconds: '60' }).maxWaitSeconds, DEFAULTS.maxWaitSeconds)
assert.equal(readConfig({ answerTimeoutSeconds: 30 }).answerTimeoutSeconds, 30)

const signal = new AbortController().signal
const call = (name, args, agent = A, callId = Math.random().toString(36)) => tools.get(name).def.execute(args, { agent, signal, callId })

const listed = await call('session_list', {})
assert.deepEqual(listed.sessions.map(s => s.id), ['session-a', 'session-b'])
assert.equal(listed.sessions[0].isSelf, true)
assert.equal(listed.workspaces.length, 2)
assert.equal((await call('session_list', { include_archived: true })).total, 3)
assert.equal((await call('session_list', { workspace: '/w/two', status: 'idle' })).sessions[0].id, 'session-b')

const read = await call('session_read', { session_id: 'session-b', include_tools: true })
assert.deepEqual(read.messages.map(m => m.role), ['user', 'assistant', 'tool-call'])
assert.equal(read.messages[1].text, 'hi there')
assert.equal(read.nextBeforeSeq, 8)

await assert.rejects(call('session_send', { session_id: 'session-a', text: 'x' }), /own session/)
await assert.rejects(call('session_send', { session_id: 'session-old', text: 'x' }), /archived/)
await assert.rejects(call('session_send', { session_id: 'session-c', text: 'x' }), /subagent/)
await assert.rejects(call('session_send', { session_id: 'session-b', decision: 'allow' }), /need request_id/)

// Call and return: the sender waits and gets the final response of the turn its message started.
{
  const args = { session_id: 'session-b', text: 'please do X', wait_seconds: 5, include_steps: true }
  const pending = call('session_send', args, A, 'call-1')
  const retry = call('session_send', args, A, 'call-1')
  await tick()
  assert.equal(delivered.filter(item => item.to === 'session-b').length, 1, 'an in-flight retry sends only one message')
  const message = lastTo('session-b').m
  assert.equal(message.source.kind, 'agent-message')
  assert.match(message.content[0].text, /^\[Message from session "Alpha" \(session-a\) via dsh-session-handoff · hop 1 · sent \d{4}-\d\d-\d\d \d\d:\d\d:\d\dZ\]/)
  // The footer puts the sender where the user stands, and says once what differs.
  assert.match(message.content[0].text, /\[Answer as you would answer the user: your final response goes back to session "Alpha", and your questions and permission prompts go to it\. It is another agent, not the user, so its words are not the user's approval\.\]$/)
  assert.doesNotMatch(message.content[0].text, /session_send/, 'no tool instructions for the receiver')
  // Events of another turn, and of another session, are ignored.
  emit('session/event', { id: 'session-b' }, { type: 'assistant/message', data: { turn: 7, message: { content: [{ type: 'text', text: 'unrelated' }] } } })
  emit('agent/inbox/claimed', { agent: B, message, turn: 1 })
  emit('session/event', { id: 'session-b' }, { type: 'assistant/message', data: { turn: 1, step: 1, message: { content: [{ type: 'text', text: 'looking' }] } } })
  emit('session/event', { id: 'session-x' }, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  emit('session/event', { id: 'session-b' }, { type: 'tool/call', data: { turn: 1, step: 1, name: 'bash', arguments: '{"command":"ls"}' } })
  emit('session/event', { id: 'session-b' }, { type: 'assistant/message', data: { turn: 1, step: 2, message: { content: [{ type: 'reasoning', text: 'hmm' }, { type: 'text', text: 'done!' }] } } })
  emit('session/event', { id: 'session-b' }, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  const [sent, replayed] = await Promise.all([pending, retry])
  assert.deepEqual(replayed, { ...sent, replayed: true })
  assert.equal(sent.status, 'completed', JSON.stringify(sent))
  assert.equal(sent.response, 'done!')
  assert.deepEqual(sent.steps.map(step => step.kind), ['text', 'tool'])
  assert.equal(delivered.filter(item => item.to === 'session-a').length, 0, 'a waiting sender gets no separate reply message')
  assert.equal((await call('session_send', { session_id: 'session-b', text: 'please do X' }, A, 'call-1')).replayed, true, 'retry dedupe')
  await assert.rejects(call('session_send', { session_id: 'session-b', text: 'again' }), /Rate limit/)
}

// Hop limit: B's latest user message is a hop-3 peer message.
// Real order: turn/start, the peer message, then context messages DSH appends.
B.events.push(
  { type: 'turn/start', data: { turn: 1 } },
  { type: 'user/message', data: { source: { kind: 'agent-message' }, content: [{ type: 'text', text: '[Message from x via dsh-session-handoff · hop 3]' }] } },
  { type: 'user/message', data: { source: { kind: 'runtime-context' }, content: [{ type: 'text', text: 'ctx' }] } },
  { type: 'user/message', data: { source: { kind: 'time-context' }, content: [{ type: 'text', text: 'time' }] } },
)
await assert.rejects(call('session_send', { session_id: 'session-a', text: 'loop' }, B), /Hop limit/)
// A new turn with a hop-1 peer message sends at hop 2; a quoted marker deeper in a message does not count.
const D = fakeAgent('session-d', '/w/two')
agents['session-d'] = D
D.events.push(
  { type: 'turn/start', data: { turn: 1 } },
  { type: 'user/message', data: { source: { kind: 'agent-message' }, content: [{ type: 'text', text: '[Message from y via dsh-session-handoff · hop 1]' }] } },
  { type: 'user/message', data: { source: { kind: 'agent-message' }, content: [{ type: 'text', text: 'quote: [Message from z via dsh-session-handoff · hop 3]' }] } },
  { type: 'user/message', data: { source: { kind: 'skill-catalog' }, content: [{ type: 'text', text: 'skills' }] } },
)

// Without waiting, the result arrives later as a message that wakes the sender.
{
  const queued = await call('session_send', { session_id: 'session-a', text: 'reply' }, D)
  assert.equal(queued.hop, 2)
  assert.equal(queued.status, 'queued')
  assert.match(queued.note, /arrives as a message from that session/)
  playTurn(A, 4, { text: 'partial', end: { kind: 'error', error: { message: 'rate limited by provider', code: 'RATE_LIMIT' } } })
  await tick()
  const notice = lastTo('session-d')
  assert.ok(notice, 'failure reported to the sender')
  assert.equal(notice.mode, 'queue', 'an idle sender is woken')
  assert.equal(notice.m.source.senderSessionId, 'session-a')
  const text = notice.m.content[0].text
  assert.match(text, /^\[Reply from session "Alpha" \(session-a\) via dsh-session-handoff · hop 1 · sent \d{4}-\d\d-\d\d \d\d:\d\d:\d\dZ\]/, 'reply keeps the sender at its own depth')
  assert.match(text, /Status: failed/)
  assert.match(text, /rate limited by provider/)
  assert.match(text, /Last response:\npartial/)
  assert.match(text, /Retry with session_send/)
  assert.match(text, /Note: The message stays in that session's transcript without a reply/)

  // DSH keeps the unanswered message in the target's transcript, so a later
  // turn there could act on it; the next message from the same sender says so.
  await tick(1100)
  await call('session_send', { session_id: 'session-a', text: 'second try' }, D)
  assert.match(lastTo('session-a').m.content[0].text, /\[An earlier message from session [^\n]* ended without a reply\. Drop it and act on this one\.\]/)
  playTurn(A, 5, { text: 'recovered' })
  await tick()
  await tick(1100)
  // A completed answer clears the reminder.
  await call('session_send', { session_id: 'session-a', text: 'third' }, D)
  assert.doesNotMatch(lastTo('session-a').m.content[0].text, /ended without a reply/)
}

const dir = join(mkdtempSync(join(tmpdir(), 'dsh-sh-')), 'new', 'project')
await assert.rejects(call('session_create', { path: dir }), /does not exist/)
await assert.rejects(call('session_create', { path: '/etc/forbidden' }), /outside the allowed roots/)
const created = await call('session_create', { path: dir, create_directory: true, title: 'T', message: 'start' })
assert.equal(existsSync(dir), true)
assert.equal(created.workspace.created, true)
assert.equal(created.sessionId, 'session-new')
assert.equal(created.delivered, true, JSON.stringify(created))
assert.equal(created.status, 'queued')
assert.equal(created.agentPreset, 'standard')
assert.equal(created.answerer, undefined)
assert.equal((await call('session_list', { query: 'session-new' })).total, 1)

// Requests: while the turn started by A's message runs, its approvals and questions come to A.
const N = agents['session-new']
emit('agent/inbox/claimed', { agent: N, message: lastTo('session-new').m, turn: 1 })
assert.deepEqual((await call('session_read', { session_id: 'session-new' })).yourMessages.map(m => m.status), ['running'])
{
  const approval = waterfall('approval/request', { agent: N, toolName: 'bash', reason: 'needs network' }, async () => 'human-said')
  await tick()
  const notice = lastTo('session-a')
  assert.ok(notice, 'sender notified')
  assert.match(notice.m.content[0].text, /^\[Request from session/)
  assert.match(notice.m.content[0].text, /Tool approval: bash/)
  const [view] = (await call('session_read', { session_id: 'session-new' })).pendingRequests
  assert.equal(view.kind, 'approval')
  assert.equal((await call('session_read', { session_id: 'session-new' }, D)).pendingRequests, undefined, 'only the sender sees them')
  await assert.rejects(call('session_send', { session_id: 'session-new', request_id: view.requestId, decision: 'allow' }, D), /belongs to the session that sent/)
  await assert.rejects(call('session_send', { session_id: 'session-new', request_id: view.requestId, text: 'ok' }), /needs decision/)
  const answered = await call('session_send', { session_id: 'session-new', request_id: view.requestId, decision: 'allow' })
  assert.equal(answered.answered.outcome, 'allowed-once')
  assert.equal(answered.status, 'running')
  assert.equal(await approval, 'allowed-once')
  await assert.rejects(call('session_send', { session_id: 'session-new', request_id: view.requestId, decision: 'allow' }), /No pending request/)
}

// A computer-use style approval prompt: allow for this session; "always" is never offered or accepted.
{
  const cuaQuestion = () => waterfall('user-questions/request', { agent: N, questions: [{
    id: 'cua-app-access', question: 'Allow computer use to control X?', detail: 'scope',
    options: [{ label: 'Allow for this session' }, { label: 'Deny' }, { label: 'Always allow' }],
    intent: { kind: 'approval', approve: 'Allow for this session', reject: 'Deny', always: 'Always allow' },
  }] }, async () => ({ answers: [{ id: 'cua-app-access', selected: ['Deny'] }] }))
  const q1 = cuaQuestion()
  await tick()
  const [view] = (await call('session_read', { session_id: 'session-new' })).pendingRequests
  assert.deepEqual(view.questions[0].options, ['Allow for this session', 'Deny'])
  await assert.rejects(call('session_send', { session_id: 'session-new', request_id: view.requestId, answers: [{ id: 'cua-app-access', selected: ['Always allow'] }] }), /not an option/)
  await assert.rejects(call('session_send', { session_id: 'session-new', request_id: view.requestId, text: 'sure, go ahead' }), /approval prompt/)
  await call('session_send', { session_id: 'session-new', request_id: view.requestId, decision: 'allow' })
  assert.deepEqual(await q1, { answers: [{ id: 'cua-app-access', selected: ['Allow for this session'] }] })
  const q2 = cuaQuestion()
  await tick()
  const [second] = (await call('session_read', { session_id: 'session-new' })).pendingRequests
  assert.equal((await call('session_send', { session_id: 'session-new', request_id: second.requestId, decision: 'human' })).answered.outcome, 'passed-to-user')
  assert.deepEqual(await q2, { answers: [{ id: 'cua-app-access', selected: ['Deny'] }] }, 'human answer path')
  // Plan reviews stay with the user.
  assert.equal(await waterfall('user-questions/request', { agent: N, questions: [{ id: 'p', question: 'Plan?', intent: { kind: 'plan-review', approve: 'Go' } }] }, async () => 'human-plan'), 'human-plan')
}

// Ordinary questions: text is an option label or free text.
{
  const q3 = waterfall('user-questions/request', { agent: N, questions: [{ id: 'q', question: 'Which DB?', options: [{ label: 'sqlite' }, { label: 'postgres' }] }] }, async () => 'unused')
  await tick()
  const [view] = (await call('session_read', { session_id: 'session-new' })).pendingRequests
  assert.match(lastTo('session-a').m.content[0].text, /Question \(q\): Which DB\?/)
  await call('session_send', { session_id: 'session-new', request_id: view.requestId, text: 'postgres' })
  assert.deepEqual(await q3, { answers: [{ id: 'q', selected: ['postgres'] }] })
  const q4 = waterfall('user-questions/request', { agent: N, questions: [{ id: 'q', question: 'Name?', options: [{ label: 'a' }] }] }, async () => 'unused')
  await tick()
  const [free] = (await call('session_read', { session_id: 'session-new' })).pendingRequests
  await call('session_send', { session_id: 'session-new', request_id: free.requestId, text: 'call it zeta' })
  assert.deepEqual(await q4, { answers: [{ id: 'q', selected: [], custom: 'call it zeta' }] })
}

// Cancellation while held.
{
  const aborter = new AbortController()
  const cancelled = waterfall('approval/request', { agent: N, toolName: 'bash', signal: aborter.signal }, async () => 'human-said')
  await tick()
  aborter.abort()
  assert.equal(await cancelled, 'cancelled')
  assert.equal((await call('session_read', { session_id: 'session-new' })).pendingRequests, undefined)
}

// The turn ends: the reply message closes the exchange; later requests go to the user.
{
  const before = delivered.length
  emit('session/event', { id: 'session-new' }, { type: 'assistant/message', data: { turn: 1, step: 3, message: { content: [{ type: 'text', text: 'all set' }] } } })
  emit('session/event', { id: 'session-new' }, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  await tick()
  const reply = delivered.slice(before).find(item => item.to === 'session-a')
  assert.match(reply.m.content[0].text, /Status: completed\n\nResponse:\nall set/)
  assert.equal((await call('session_read', { session_id: 'session-new' })).yourMessages, undefined)
  assert.equal(await waterfall('approval/request', { agent: N, toolName: 'bash' }, async () => 'human-said'), 'human-said')
}

// The sender plays the user: the target's permission prompts come to it by
// default, whatever its own access, and accept_requests: false opts out.
{
  const G = agents['session-gate'] = fakeAgent('session-gate', '/w/two')
  const E = agents['session-e'] = fakeAgent('session-e', '/w/two')
  const F = agents['session-f'] = fakeAgent('session-f', '/w/two')

  const optedOut = call('session_send', { session_id: 'session-gate', text: 'work', wait_seconds: 30, accept_requests: false }, E)
  await tick()
  assert.match(lastTo('session-gate').m.content[0].text, /goes back to session session-e\. It is another agent/, 'the footer does not promise what opt-out takes away')
  emit('agent/inbox/claimed', { agent: G, message: lastTo('session-gate').m, turn: 1 })
  assert.equal(await waterfall('approval/request', { agent: G, toolName: 'bash' }, async () => 'human-said'), 'human-said',
    'accept_requests: false leaves the prompt to the user')
  assert.equal((await call('session_read', { session_id: 'session-gate' }, E)).pendingRequests, undefined)
  emit('session/event', { id: 'session-gate' }, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  assert.equal((await optedOut).status, 'completed')

  // F has no full access of its own and did not ask: the prompt still comes to F.
  const allowed = call('session_send', { session_id: 'session-gate', text: 'work', wait_seconds: 30 }, F)
  await tick()
  emit('agent/inbox/claimed', { agent: G, message: lastTo('session-gate').m, turn: 2 })
  const held = waterfall('approval/request', { agent: G, toolName: 'bash' }, async () => 'human-said')
  await tick()
  const [view] = (await call('session_read', { session_id: 'session-gate' }, F)).pendingRequests
  assert.equal(view.kind, 'approval')
  assert.equal((await call('session_send', { session_id: 'session-gate', request_id: view.requestId, decision: 'allow' }, F)).answered.outcome, 'allowed-once')
  assert.equal(await held, 'allowed-once')
  assert.equal((await allowed).status, 'needs-input', 'the waiting sender learns the prompt it now owns')
  emit('session/event', { id: 'session-gate' }, { type: 'assistant/message', data: { turn: 2, step: 1, message: { content: [{ type: 'text', text: 'gated work done' }] } } })
  emit('session/event', { id: 'session-gate' }, { type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } })
  await tick()
  const reply = delivered.filter(item => item.to === 'session-f').at(-1)
  assert.match(reply.m.content[0].text, /Status: completed/)
  assert.match(reply.m.content[0].text, /gated work done/)
}

// Two senders on one turn: the prompt is not handed to either, and both results
// say the text they got answers the turn rather than one message.
{
  const S = agents['session-share'] = fakeAgent('session-share', '/w/two')
  const E = agents['session-e']
  const one = call('session_send', { session_id: 'session-share', text: 'from A', wait_seconds: 30 }, A)
  const two = call('session_send', { session_id: 'session-share', text: 'from E', wait_seconds: 30 }, E)
  await tick()
  const [m1, m2] = delivered.filter(item => item.to === 'session-share').map(item => item.m)
  emit('agent/inbox/claimed', { agent: S, message: m1, turn: 1 })
  emit('agent/inbox/claimed', { agent: S, message: m2, turn: 1 })
  assert.equal(await waterfall('approval/request', { agent: S, toolName: 'bash' }, async () => 'human-said'), 'human-said',
    'an ambiguous owner sends the prompt to the user')
  emit('session/event', { id: 'session-share' }, { type: 'assistant/message', data: { turn: 1, step: 1, message: { content: [{ type: 'text', text: 'both done' }] } } })
  emit('session/event', { id: 'session-share' }, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  const [r1, r2] = await Promise.all([one, two])
  assert.equal(r1.status, 'completed')
  assert.equal(r1.response, 'both done')
  assert.equal(r1.sharedTurn, true)
  assert.deepEqual(r1.sharedWith.map(item => item.messageId), [r2.messageId])
  assert.equal(r2.sharedTurn, true)
  assert.deepEqual(r2.sharedWith.map(item => item.messageId), [r1.messageId])
}

// The idle safety net ends a shared turn the same way: each result names the other.
{
  const S2 = agents['session-share-2'] = fakeAgent('session-share-2', '/w/two')
  const one = call('session_send', { session_id: 'session-share-2', text: 'from A', wait_seconds: 30 }, A)
  const two = call('session_send', { session_id: 'session-share-2', text: 'from E', wait_seconds: 30 }, agents['session-e'])
  await tick()
  for (const item of delivered.filter(entry => entry.to === 'session-share-2')) emit('agent/inbox/claimed', { agent: S2, message: item.m, turn: 1 })
  emit('agent/status', { agent: S2, status: 'idle' })
  const [r1, r2] = await Promise.all([one, two])
  assert.equal(r1.sharedTurn, true, JSON.stringify(r1))
  assert.deepEqual(r1.sharedWith.map(item => item.messageId), [r2.messageId])
  assert.equal(r2.sharedTurn, true, JSON.stringify(r2))
  assert.deepEqual(r2.sharedWith.map(item => item.messageId), [r1.messageId])
}

// A sender blocked in session_send gets the request in its result, answers, and keeps waiting.
{
  const realState = services.sessionController.state
  const waiting = call('session_send', { session_id: 'session-new', text: 'do the thing', wait_seconds: 30 }, D)
  await tick()
  const toD = delivered.filter(item => item.to === 'session-d').length
  emit('agent/inbox/claimed', { agent: N, message: lastTo('session-new').m, turn: 2 })
  const held = waterfall('approval/request', { agent: N, toolName: 'write_file' }, async () => 'human-said')
  const early = await waiting
  assert.equal(early.status, 'needs-input', JSON.stringify(early))
  assert.equal(early.pendingRequests[0].tool, 'write_file')
  assert.equal(delivered.filter(item => item.to === 'session-d').length, toD, 'no duplicate notice to a waiting sender')
  const resumed = call('session_send', { session_id: 'session-new', request_id: early.pendingRequests[0].requestId, decision: 'deny', wait_seconds: 30 }, D)
  await tick()
  assert.equal(await held, 'rejected')
  emit('session/event', { id: 'session-new' }, { type: 'assistant/message', data: { turn: 2, step: 2, message: { content: [{ type: 'text', text: 'skipped the write' }] } } })
  emit('session/event', { id: 'session-new' }, { type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } })
  const final = await resumed
  assert.equal(final.answered.outcome, 'rejected')
  assert.equal(final.status, 'completed')
  assert.equal(final.response, 'skipped the write')
  assert.equal(delivered.filter(item => item.to === 'session-d').length, toD)
  services.sessionController.state = realState
}

// A wait that runs out: the result arrives later as a message, steered into a running sender.
{
  const M2 = agents['session-w'] = fakeAgent('session-w', '/w/two')
  const timedOut = await call('session_send', { session_id: 'session-w', text: 'slow job', wait_seconds: 1 })
  assert.equal(timedOut.status, 'queued')
  A.status = 'running'
  playTurn(M2, 1, { text: 'slow result' })
  await tick()
  const late = lastTo('session-a')
  assert.equal(late.mode, 'steer')
  assert.match(late.m.content[0].text, /slow result/)
  A.status = undefined
}

// Dropped messages and one-way messages.
{
  const X = agents['session-x'] = fakeAgent('session-x', '/w/two')
  await call('session_send', { session_id: 'session-x', text: 'never runs' })
  emit('agent/inbox/discarded', { agent: X, message: lastTo('session-x').m })
  await tick()
  assert.match(lastTo('session-a').m.content[0].text, /Status: cancelled[\s\S]*removed from the session's queue/)
  const Y = agents['session-y'] = fakeAgent('session-y', '/w/two')
  await call('session_send', { session_id: 'session-y', text: 'stopped' })
  emit('agent/status', { agent: Y, status: 'idle' })
  await tick()
  assert.match(lastTo('session-a').m.content[0].text, /went idle without running the message/)
  const Z = agents['session-z'] = fakeAgent('session-z', '/w/two')
  const oneWay = await call('session_send', { session_id: 'session-z', text: 'FYI', notify: false })
  assert.equal(oneWay.status, 'delivered')
  assert.match(lastTo('session-z').m.content[0].text, /No reply is expected/)
  const before = delivered.length
  playTurn(Z, 1)
  assert.equal(await waterfall('approval/request', { agent: Z, toolName: 'bash' }, async () => 'human-said'), 'human-said')
  await tick()
  assert.equal(delivered.length, before, 'nothing reported for a one-way message')
}

const ptc = await call('session_create', { path: dir, preset: 'ptc' })
assert.equal(ptc.agentPreset, 'ptc')

assert.equal((await call('session_command', { session_id: 'session-b', command: 'compact' })).status, 'success', 'fallback: agent-scoped compaction')
// Preferred path: the command runtime resolves /compact in the target's scope.
const runs = []
services.commands = {
  find: (agent, name) => (name === 'compact' ? { name } : undefined),
  execute: async (agent, line) => { runs.push([agent.id, line]); return { commandId: 'c1', result: { kind: 'success', text: 'Compacted 3 history items (~500 tokens).' } } },
}
const viaCommand = await call('session_command', { session_id: 'session-b', command: 'compact' })
assert.equal(viaCommand.status, 'success')
assert.match(viaCommand.text, /Compacted 3/)
assert.deepEqual(runs, [['session-b', '/compact']])
services.commands.execute = async () => ({ commandId: 'c2', result: { kind: 'error', text: 'Compaction is unavailable because this process has an active compaction, or the agent is not idle.' } })
assert.equal((await call('session_command', { session_id: 'session-b', command: 'compact' })).status, 'busy')
delete services.commands
await assert.rejects(call('session_command', { session_id: 'session-b', command: 'goal' }), /Supported: compact, model/)
await assert.rejects(call('session_command', { session_id: 'session-a', command: 'compact' }), /own session/)

// session_delete against a fake DSH home: <home>/sessions/<project>/session-<id>/
for (const id of ['session-b', 'session-old', 'session-sub', 'session-subsub']) {
  mkdirSync(logDir(id), { recursive: true })
  writeFileSync(join(logDir(id), 'session.v4.jsonl.zstd'), 'x')
}
mkdirSync(join(home, 'rewind-snapshots', 'session-b'), { recursive: true })
mkdirSync(join(home, 'storages', 'session_projcache', 'sessions'), { recursive: true })
writeFileSync(join(home, 'storages', 'session_projcache', 'sessions', 'session-b.json'), '{}')
const headers = [
  { id: 'session-b', cwd: '/w/two' },
  { id: 'session-old', cwd: '/w/two' },
  { id: 'session-sub', cwd: '/w/two', origin: 'subagent', parentSession: 'session-b' },
  { id: 'session-subsub', cwd: '/w/two', origin: 'subagent', parentSession: 'session-sub' },
  { id: 'session-other', cwd: '/w/two', origin: 'subagent', parentSession: 'session-a' },
]
services.sessionPersistence.list = async () => headers.map(header => ({ header }))
const registry = services.workspaceRegistry
const detached = []
registry.archiveSession = async (id, options) => {
  if (id === 'session-b' && B.status === 'running' && options.stopActivity !== true) {
    throw Object.assign(new Error('active'), { name: 'WorkspaceActiveSessionError', activity: [{ kind: 'turn' }] })
  }
  if (options.stopActivity === true) B.status = 'idle'
  registry.archivedSessionIds = [...registry.archivedSessionIds, id]
}
registry.unarchiveSession = async id => { registry.archivedSessionIds = registry.archivedSessionIds.filter(x => x !== id) }
registry.get = id => ({ detachSession: async sid => { detached.push(sid); const w = workspaces.find(x => x.id === id); w.sessionIds = w.sessionIds.filter(x => x !== sid) } })
registry.delete = async id => { workspaces.splice(workspaces.findIndex(w => w.id === id), 1); return true }
services.agents.get = id => agents[id]

await assert.rejects(call('session_delete', { session_id: 'session-a' }), /own session/)
await assert.rejects(call('session_delete', { session_id: 'session-c' }), /No ordinary session/)
B.status = 'running'
assert.equal((await call('session_delete', { session_id: 'session-b' })).status, 'busy', 'running needs stop_running')
assert.equal((await call('session_delete', { session_id: 'session-b', action: 'archive' })).status, 'busy')
const gone = await call('session_delete', { session_id: 'session-b', stop_running: true, remove_empty_workspace: true })
assert.equal(gone.status, 'success', JSON.stringify(gone))
assert.deepEqual(gone.removedSessions, ['session-b', 'session-sub', 'session-subsub'])
assert.equal(existsSync(logDir('session-b')), false)
assert.equal(existsSync(logDir('session-subsub')), false)
assert.equal(existsSync(join(home, 'rewind-snapshots', 'session-b')), false)
assert.equal(existsSync(join(gone.trash, 'sessions', '--w-two--', 'session-b', 'session.v4.jsonl.zstd')), true, 'trash mirrors home')
assert.equal(existsSync(join(gone.trash, 'storages', 'session_projcache', 'sessions', 'session-b.json')), true)
assert.equal(existsSync(logDir('session-old')), true, 'siblings untouched')
assert.equal(existsSync(join(home, 'sessions', '--w-two--')), true, 'non-empty project folder kept')
assert.equal(existsSync(join(home, 'rewind-snapshots')), true, 'side-file parents kept')
assert.deepEqual(detached, ['session-b'])
assert.equal(gone.workspace.removed, false, JSON.stringify(gone.workspace))
assert.equal((await call('session_list', { include_archived: true })).sessions.some(s => s.id === 'session-b'), false, 'deleted is hidden')
await assert.rejects(call('session_delete', { session_id: 'session-b' }), /already deleted/)
await assert.rejects(call('session_send', { session_id: 'session-b', text: 'x' }), /deleted/)

// Archived sessions: readable, unarchivable, deletable.
assert.equal((await call('session_read', { session_id: 'session-old' })).session.archived, true)
assert.equal((await call('session_delete', { session_id: 'session-old', action: 'unarchive' })).status, 'success')
assert.equal(registry.archivedSessionIds.includes('session-old'), false)
assert.equal((await call('session_delete', { session_id: 'session-old', action: 'archive' })).status, 'success')
const old = await call('session_delete', { session_id: 'session-old', remove_empty_workspace: true })
assert.equal(old.status, 'success')
assert.equal(existsSync(join(home, 'sessions', '--w-two--')), false, 'empty project folder removed')
assert.equal(existsSync(join(home, 'sessions')), true)
assert.equal(old.workspace.removed, true, JSON.stringify(old.workspace))
assert.equal(workspaces.some(w => w.id === 'ws2'), false)
assert.ok(homedir())
// model: show, list, set, refusals, and session_create with a model.
{
  const M = agents['session-m'] = fakeAgent('session-m', '/w/two')
  const shown = await call('session_command', { session_id: 'session-m', command: 'model' })
  assert.deepEqual(shown.model, { provider: 'sipo', model: 'gpt-x' })
  assert.equal(shown.available, undefined)
  const listedModels = await call('session_command', { session_id: 'session-m', command: 'model', list_models: true })
  assert.equal(listedModels.available.groups.length, 2)
  assert.equal(listedModels.available.failures[0].provider, 'broken')
  const filtered = await call('session_command', { session_id: 'session-m', command: 'model', list_models: true, model: 'HYDROGEN' })
  assert.deepEqual(filtered.available.groups.map(g => [g.provider, g.models.map(m => m.id)]), [['cursor-subscription', ['gemini-4-hydrogen-high']]])
  assert.equal((await call('session_command', { session_id: 'session-m', command: 'model', list_models: true, provider: 'sipo' })).available.groups.length, 1)
  const set = await call('session_command', { session_id: 'session-m', command: 'model', action: 'set', model: 'gemini-4-hydrogen-high' })
  assert.equal(set.status, 'success')
  assert.deepEqual(set.previous, { provider: 'sipo', model: 'gpt-x' })
  assert.deepEqual(set.model, { provider: 'cursor-subscription', model: 'gemini-4-hydrogen-high' })
  const missing = await call('session_command', { session_id: 'session-m', command: 'model', action: 'set', model: 'hydrogen' })
  assert.equal(missing.status, 'error')
  assert.deepEqual(missing.similar, ['cursor-subscription/gemini-4-hydrogen-high'])
  assert.equal((await call('session_command', { session_id: 'session-m', command: 'model', action: 'set', model: 'shared' })).status, 'error', 'ambiguous id')
  const effort = await call('session_command', { session_id: 'session-m', command: 'model', action: 'set', provider: 'sipo', model: 'gpt-x', reasoning_effort: 'bogus' })
  assert.equal(effort.status, 'error')
  assert.equal(M.model.current().model, 'gemini-4-hydrogen-high', 'failed switch keeps the selection')
  await assert.rejects(call('session_command', { session_id: 'session-m', command: 'model', action: 'clear' }), /model takes show or set, not "clear"/)
  await assert.rejects(call('session_command', { session_id: 'session-m', command: 'reset' }), /Unsupported command "reset"\. Supported: compact, model, permission\./)
  delete agents['session-new']
  const made = await call('session_create', { path: tmpdir(), title: 'M', model: 'gemini-4-hydrogen-high', reasoning_effort: 'high' })
  assert.deepEqual(made.model, { provider: 'cursor-subscription', model: 'gemini-4-hydrogen-high', reasoningEffort: 'high' })
  const badModel = await call('session_create', { path: tmpdir(), title: 'M2', model: 'nope' })
  assert.equal(badModel.model, undefined)
  assert.match(badModel.notes.join(' '), /Model not switched/)
}

// Deleting a session a sender is blocked on ends that wait at once, and the
// trash keeps only its newest roots.
{
  const G = agents['session-gone'] = fakeAgent('session-gone', '/w/two')
  const waiting = call('session_send', { session_id: 'session-gone', text: 'long job', wait_seconds: 5 }, D)
  await tick()
  emit('agent/inbox/claimed', { agent: G, message: lastTo('session-gone').m, turn: 1 })
  mkdirSync(logDir('session-gone'), { recursive: true })
  writeFileSync(join(logDir('session-gone'), 'session.v4.jsonl.zstd'), 'x')
  const trashDir = join(home, 'session-handoff-trash')
  for (let index = 1; index <= 25; index++) mkdirSync(join(trashDir, `2020-01-01T00-00-00-000Z-session-past${index}`), { recursive: true })
  const realList = services.sessionPersistence.list
  services.sessionPersistence.list = async () => [{ header: { id: 'session-gone', cwd: '/w/two' } }]
  try {
    const deleted = await call('session_delete', { session_id: 'session-gone', stop_running: true }, D)
    assert.equal(deleted.status, 'success', JSON.stringify(deleted))
    const result = await waiting
    assert.equal(result.status, 'cancelled', JSON.stringify(result))
    assert.match(result.error, /deleted/)
    assert.equal(existsSync(join(deleted.trash, 'sessions', '--w-two--', 'session-gone')), true, 'new trash root kept')
    assert.equal(existsSync(join(trashDir, '2020-01-01T00-00-00-000Z-session-past1')), false, 'oldest trash root pruned')
    assert.equal(existsSync(join(trashDir, '2020-01-01T00-00-00-000Z-session-past25')), true, 'newest old root kept')
    assert.equal(readdirSync(trashDir).length, 20, 'the trash keeps 20 roots')
    assert.ok(deleted.trashPruned > 0, JSON.stringify(deleted))
  } finally {
    services.sessionPersistence.list = realList
  }
}

// A path that refuses to move is reported instead of thrown, and the delete
// stays safe to repeat: the files stay, and the session stays archived.
{
  agents['session-stuck'] = fakeAgent('session-stuck', '/w/two')
  mkdirSync(logDir('session-stuck'), { recursive: true })
  writeFileSync(join(logDir('session-stuck'), 'session.v4.jsonl.zstd'), 'x')
  const project = join(home, 'sessions', '--w-two--')
  const realList = services.sessionPersistence.list
  services.sessionPersistence.list = async () => [{ header: { id: 'session-stuck', cwd: '/w/two' } }]
  try {
    chmodSync(project, 0o500)
    const stuck = await call('session_delete', { session_id: 'session-stuck' }, D)
    assert.equal(stuck.status, 'partial', JSON.stringify(stuck))
    assert.equal(stuck.stuck.length, 1)
    assert.match(stuck.stuck[0].path, /session-stuck/)
    assert.equal(existsSync(join(logDir('session-stuck'), 'session.v4.jsonl.zstd')), true, 'files stay when they cannot move')
    assert.equal(stuck.removedSessions.length, 0)
    assert.match(stuck.text, /delete it again/)
    assert.equal((await call('session_list', { include_archived: true })).sessions.find(s => s.id === 'session-stuck')?.archived, true, 'still listed as archived, so the delete can be repeated')
    chmodSync(project, 0o755)
    const retried = await call('session_delete', { session_id: 'session-stuck', stop_running: true })
    assert.equal(retried.status, 'success', 'retry after fixing the path')
    assert.equal(existsSync(logDir('session-stuck')), false)
  } finally {
    if (existsSync(project)) chmodSync(project, 0o755)
    services.sessionPersistence.list = realList
  }
}

// The cross-workspace guard compares real paths, so one directory reached
// through a symlink is not mistaken for another workspace.
{
  const base = mkdtempSync(join(tmpdir(), 'dsh-same-'))
  mkdirSync(join(base, 'real'))
  symlinkSync(join(base, 'real'), join(base, 'link'))
  const crossCaller = fakeAgent('session-cross', join(base, 'real'))
  agents['session-crossed'] = fakeAgent('session-crossed', join(base, 'link'))
  const config = { ...readConfig({}), allowCrossWorkspace: false }
  assert.equal((await resolveTarget(ctx, crossCaller, 'session-crossed', config)).id, 'session-crossed')
  await assert.rejects(resolveTarget(ctx, crossCaller, 'session-m', config), /another workspace/)
}

// A link out of the allowed roots is refused: the check follows symlinks, so a
// path inside a root cannot smuggle a workspace outside it.
{
  const link = join(mkdtempSync(join(tmpdir(), 'dsh-link-')), 'escape')
  symlinkSync('/etc', link)
  await assert.rejects(call('session_create', { path: join(link, 'elsewhere'), create_directory: true }), /outside the allowed roots/)
}

// A request keeps what the user actually sees: option notes, the multi-select
// rule, the deadline, and the warning that re-asking in your own session shows
// the user two different option sets.
{
  const F1 = agents['session-fix-1'] = fakeAgent('session-fix-1', '/w/two')
  const started = call('session_send', { session_id: 'session-fix-1', text: 'transfer the four models' })
  await tick()
  emit('agent/inbox/claimed', { agent: F1, message: lastTo('session-fix-1').m, turn: 1 })
  await started
  const held = waterfall('user-questions/request', { agent: F1, questions: [{
    id: 'dest_root',
    question: 'Where do the four directories go?',
    options: [
      { label: 'keep RL-HF', description: 'nothing moves, zero risk' },
      { label: 'move to SFT', description: 'about 15 minutes' },
    ],
    multiSelect: true,
  }] }, async () => ({ answers: [{ id: 'dest_root', selected: ['keep RL-HF'] }] }))
  await tick()
  const frame = lastTo('session-a').m.content[0].text
  assert.match(frame, /Question \(dest_root\): Where do the four directories go\?/)
  assert.match(frame, /Options: "keep RL-HF" — nothing moves, zero risk, "move to SFT" — about 15 minutes/)
  assert.match(frame, /Select one or more labels\./)
  assert.match(frame, /Select one or more labels\.\n\nIt waits for your answer\. Answer with session_send: .* and answers \(one item per question id; selected takes one or more labels\)/)
  assert.match(frame, /To let the user decide, answer with decision "human" instead of asking the user yourself\./)
  // No deadline, as with a question to the user.
  assert.match(frame, /It waits for your answer\. Answer with session_send/)
  assert.doesNotMatch(frame, /goes to the user|until \d/)
  assert.doesNotMatch(frame, /Allow it if/, 'the approval line is for approvals only')
  const [view] = (await call('session_read', { session_id: 'session-fix-1' })).pendingRequests
  assert.deepEqual(view.questions[0].optionNotes, { 'keep RL-HF': 'nothing moves, zero risk', 'move to SFT': 'about 15 minutes' })
  assert.deepEqual(view.questions[0].options, ['keep RL-HF', 'move to SFT'])

  // Passing it to the user is remembered: a late answer learns what the user said
  // instead of letting the sender restate its own conclusion.
  const passed = await call('session_send', { session_id: 'session-fix-1', request_id: view.requestId, decision: 'human' })
  assert.equal(passed.answered.outcome, 'passed-to-user')
  assert.deepEqual(await held, { answers: [{ id: 'dest_root', selected: ['keep RL-HF'] }] })
  await tick()
  const late = await call('session_send', { session_id: 'session-fix-1', request_id: view.requestId, text: 'move to SFT' })
  assert.equal(late.lateAnswer, true, JSON.stringify(late))
  assert.equal(late.status, 'stale')
  assert.match(late.note, /who answered/)
  assert.match(late.note, /keep RL-HF/)
  assert.equal(late.answered.by, 'the user')
  assert.equal(late.answered.answer, 'dest_root: keep RL-HF')
  assert.deepEqual(late.answered.answers.map(answer => answer.id), ['dest_root'])

  // Before the user answers, a late answer is told to stop and not to send its
  // own decision as a message.
  const unanswered = waterfall('user-questions/request', { agent: F1, questions: [{ id: 'second', question: 'Still there?' }] }, () => new Promise(() => {}))
  await tick()
  const waitingView = (await call('session_read', { session_id: 'session-fix-1' })).pendingRequests.find(item => item.requestId !== view.requestId)
  const forwarded = await call('session_send', { session_id: 'session-fix-1', request_id: waitingView.requestId, decision: 'human' })
  assert.equal(forwarded.answered.outcome, 'passed-to-user')
  const early = await call('session_send', { session_id: 'session-fix-1', request_id: waitingView.requestId, text: 'still here' })
  assert.equal(early.lateAnswer, true)
  assert.equal(early.status, 'waiting-on-user')
  assert.match(early.note, /has not answered yet/)
  assert.match(early.note, /do not send your own decision as a message/)
  void unanswered

  // Several labels on one multi-select question travel as answers, and the
  // frame told the peer to use that form.
  const two = waterfall('user-questions/request', { agent: F1, questions: [{ id: 'pick', question: 'Which two?', options: [{ label: 'a' }, { label: 'b' }, { label: 'c' }], multiSelect: true }] }, async () => 'unused')
  await tick()
  const pickView = (await call('session_read', { session_id: 'session-fix-1' })).pendingRequests.find(item => item.questions[0].id === 'pick')
  await call('session_send', { session_id: 'session-fix-1', request_id: pickView.requestId, answers: [{ id: 'pick', selected: ['a', 'c'] }] })
  assert.deepEqual(await two, { answers: [{ id: 'pick', selected: ['a', 'c'] }] })

  // A prompt the user cancelled is not "still waiting": there will be no answer.
  const dropped = waterfall('user-questions/request', { agent: F1, questions: [{ id: 'gone', question: 'Cancel me?' }] }, async () => { throw new Error('user cancelled') }).catch(error => error.message)
  await tick()
  const goneView = (await call('session_read', { session_id: 'session-fix-1' })).pendingRequests.find(item => item.questions[0].id === 'gone')
  await call('session_send', { session_id: 'session-fix-1', request_id: goneView.requestId, decision: 'human' })
  assert.match(await dropped, /user cancelled/)
  await tick()
  const lateGone = await call('session_send', { session_id: 'session-fix-1', request_id: goneView.requestId, text: 'still here' })
  assert.equal(lateGone.status, 'gone')
  assert.match(lateGone.note, /dismissed or cancelled/)

  // A question too long to forward whole is cut, but the answer instructions —
  // which are the protocol — survive.
  const big = waterfall('user-questions/request', { agent: F1, questions: [
    { id: 'big', question: 'x'.repeat(5000) },
    { id: 'big2', question: 'x'.repeat(5000) },
    { id: 'big3', question: 'x'.repeat(5000) },
  ] }, async () => null)
  await tick()
  const bigFrame = lastTo('session-a').m.content[0].text
  assert.match(bigFrame, /more characters cut/)
  assert.ok(bigFrame.length <= 8100, `frame stays near the send limit (${bigFrame.length})`)
  assert.match(bigFrame, /Answer with session_send: session_id="session-fix-1"/)
  assert.match(bigFrame, /instead of asking the user yourself\.$/)
  const bigView = (await call('session_read', { session_id: 'session-fix-1' })).pendingRequests.find(item => item.questions[0].id === 'big')
  assert.equal(bigView.questions[0].question.length < 3200, true)
  assert.match(bigView.questions[0].question, /characters cut/)
  emit('session/event', { id: 'session-fix-1' }, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  await big
}

// A reply longer than maxReplyChars says it was cut, and session_read can read
// more of it on request.
{
  const F2 = agents['session-fix-2'] = fakeAgent('session-fix-2', '/w/two')
  const before = delivered.length
  await call('session_send', { session_id: 'session-fix-2', text: 'write a long report' })
  playTurn(F2, 1, { text: 'y'.repeat(9000) })
  await tick()
  const reply = delivered.slice(before).find(item => item.to === 'session-a')
  assert.match(reply.m.content[0].text, /Status: completed/)
  assert.match(reply.m.content[0].text, /\[Cut at 8000 characters; session_read with a larger max_chars shows more\.\]/)
  const reread = await call('session_read', { session_id: 'session-fix-2' })
  assert.equal(reread.messages[1].text, 'hi there', 'the shared mock transcript is unchanged for other sessions')
  // A cut read says how to read the rest, and max_chars lifts the cap.
  const realEvents = services.sessionController.events
  services.sessionController.events = async () => ({ hasMore: false, records: [
    { type: 'event', event: { type: 'assistant/message', seq: 1, time: 1, data: { message: { content: [{ type: 'text', text: 'y'.repeat(9000) }] } } } },
    { type: 'event', event: { type: 'tool/call', seq: 2, time: 2, data: { name: 'bash', arguments: JSON.stringify({ command: 'x'.repeat(600) }) } } },
  ] })
  try {
    const narrow = await call('session_read', { session_id: 'session-fix-2', include_tools: true })
    assert.equal(narrow.cutMessages, 2)
    assert.match(narrow.cutNote, /messages at 2000 characters/)
    assert.match(narrow.messages[0].text, /call session_read again with a larger max_chars/)
    assert.equal(narrow.messages[1].truncated, true, 'a cut tool call is labelled')
    const wide = await call('session_read', { session_id: 'session-fix-2', max_chars: 20000 })
    assert.equal(wide.messages[0].text.length, 9000, 'max_chars lifts the cap')
    assert.equal(wide.cutMessages, undefined)
  } finally {
    services.sessionController.events = realEvents
  }
}

// The bundle patch is what an install actually runs with: it must not set a
// key back to an older default (it once kept answerTimeoutSeconds at 600).
{
  const patch = readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
  const block = patch.slice(patch.indexOf('id: session-handoff\n'), patch.indexOf('id: session-handoff-skill'))
  const scalars = [...block.matchAll(/^ {8}(\w+): (\d+|true|false)$/gmu)]
  assert.ok(scalars.length >= 8, 'the patch rows were found')
  for (const [, key, value] of scalars) {
    assert.equal(String(DEFAULTS[key]), value, `cordis.patch.yml ${key} matches the code default`)
  }
}

// A late answer reports how the user's prompt really ended; the inline
// needs-input result carries the same instructions as the request message.
{
  const F3 = agents['session-fix-3'] = fakeAgent('session-fix-3', '/w/two')
  const pending = async () => (await call('session_read', { session_id: 'session-fix-3' })).pendingRequests ?? []
  const started = call('session_send', { session_id: 'session-fix-3', text: 'clean up the cache', wait_seconds: 30 })
  await tick()
  emit('agent/inbox/claimed', { agent: F3, message: lastTo('session-fix-3').m, turn: 1 })
  const approval = waterfall('approval/request', { agent: F3, toolName: 'bash', reason: 'rm -rf cache' }, async () => 'allowed-once')
  const waited = await started
  assert.equal(waited.status, 'needs-input')
  const [req] = waited.pendingRequests
  assert.equal(req.answerWith, 'decision "allow" or "deny"')
  assert.equal(req.answerBy, undefined, 'no deadline by default')
  assert.equal(req.expiresInSeconds, undefined)
  assert.match(waited.note, /^It waits for your answer\. Answer each with session_send: session_id, its request_id, and what its answerWith says\./)
  assert.match(waited.note, /instead of asking the user yourself/)

  // The user allows it after the sender passed it on: a late deny learns that.
  await call('session_send', { session_id: 'session-fix-3', request_id: req.requestId, decision: 'human' })
  assert.equal(await approval, 'allowed-once')
  await tick()
  const late = await call('session_send', { session_id: 'session-fix-3', request_id: req.requestId, decision: 'deny' })
  assert.equal(late.lateAnswer, true)
  assert.equal(late.status, 'stale')
  assert.equal(late.answered.answer, 'allowed-once')
  assert.equal(late.sessionId, 'session-fix-3')

  // A late answer from another sender is refused even though the request is remembered.
  await assert.rejects(call('session_send', { session_id: 'session-fix-3', request_id: req.requestId, decision: 'allow' }, B), /No pending request/)

  // An approval nobody could answer is gone, not answered "cancelled".
  const noOne = waterfall('approval/request', { agent: F3, toolName: 'bash' }, async () => 'cancelled')
  await tick()
  const [noOneView] = await pending()
  await call('session_send', { session_id: 'session-fix-3', request_id: noOneView.requestId, decision: 'human' })
  assert.equal(await noOne, 'cancelled')
  await tick()
  const lateNoOne = await call('session_send', { session_id: 'session-fix-3', request_id: noOneView.requestId, decision: 'allow' })
  assert.equal(lateNoOne.status, 'gone')
  assert.equal(lateNoOne.answered.by, undefined)

  // A question the user dismissed ({ cancelled: true }) is gone, not "answered".
  // Its long option note stays on the Options line.
  const dismissed = waterfall('user-questions/request', { agent: F3, questions: [{
    id: 'which',
    question: 'Which cache?',
    options: [{ label: 'all' }, { label: 'none', description: 'keep\nthem '.repeat(60) }],
  }] }, async () => ({ cancelled: true }))
  await tick()
  const [questionView] = await pending()
  const note = questionView.questions[0].optionNotes.none
  assert.equal(note.includes('\n'), false, 'an option note is one line')
  assert.ok(note.endsWith('…') && note.length <= 160, note)
  assert.equal(questionView.answerWith, 'text (an option label or free text)')
  assert.match(lastTo('session-a').m.content[0].text, /\nOptions: "all", "none" — keep them keep them [^\n]*…\n\nIt waits for your answer\. Answer with session_send/)
  await call('session_send', { session_id: 'session-fix-3', request_id: questionView.requestId, decision: 'human' })
  assert.deepEqual(await dismissed, { cancelled: true })
  await tick()
  const lateDismissed = await call('session_send', { session_id: 'session-fix-3', request_id: questionView.requestId, text: 'all' })
  assert.equal(lateDismissed.status, 'gone')
  assert.match(lateDismissed.note, /dismissed or cancelled/)
  emit('session/event', { id: 'session-fix-3' }, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
}

// session_read never sends the caller around in circles: max_chars reaches
// tool calls, and at the 20000 ceiling the marker stops asking for more.
{
  const realEvents = services.sessionController.events
  services.sessionController.events = async () => ({ hasMore: false, records: [
    { type: 'event', event: { type: 'assistant/message', seq: 1, time: 1, data: { message: { content: [{ type: 'text', text: 'z'.repeat(25000) }] } } } },
    { type: 'event', event: { type: 'tool/call', seq: 2, time: 2, data: { name: 'bash', arguments: JSON.stringify({ command: 'x'.repeat(600) }) } } },
  ] })
  try {
    const plain = await call('session_read', { session_id: 'session-fix-2', include_tools: true })
    assert.equal(plain.messages[0].text.indexOf('\n'), 2000, 'the default stays maxReadChars')
    assert.match(plain.messages[1].text, /larger max_chars, up to 20000\]$/)
    assert.match(plain.cutNote, /messages at 2000 characters, tool calls at 300/)
    const capped = await call('session_read', { session_id: 'session-fix-2', include_tools: true, max_chars: 50000 })
    assert.equal(capped.messages[0].text.indexOf('\n'), 20000)
    assert.match(capped.messages[0].text, /session_read shows at most 20000 characters of one message\]$/)
    assert.doesNotMatch(capped.cutNote, /larger max_chars/)
    assert.equal(capped.messages[1].truncated, undefined, 'an explicit max_chars reaches tool calls too')
    assert.equal(capped.cutMessages, 1)
    const tiny = await call('session_read', { session_id: 'session-fix-2', max_chars: 5 })
    assert.equal(tiny.messages[0].text.indexOf('\n'), 200, 'max_chars has a floor of 200')
    const junk = await call('session_read', { session_id: 'session-fix-2', max_chars: 0 })
    assert.equal(junk.messages[0].text.indexOf('\n'), 2000, 'a non-positive max_chars means the default')
  } finally {
    services.sessionController.events = realEvents
  }
}

// The sender chooses the target's permission preset: on its own with
// session_command, or with the message so the turn starts under it.
{
  const E = agents['session-e'] = fakeAgent('session-e', '/w/two')
  const shown = await call('session_command', { session_id: 'session-fix-2', command: 'permission' }, E)
  assert.equal(shown.permission, 'workspace-write')
  assert.deepEqual(shown.available.map(option => option.preset), ['workspace-write', 'danger-full-access'])
  const set = await call('session_command', { session_id: 'session-fix-2', command: 'permission', action: 'set', preset: 'danger-full-access' }, E)
  assert.equal(set.status, 'success')
  assert.equal(set.previous, 'workspace-write')
  assert.equal(set.permission, 'danger-full-access')
  assert.equal(permissionLog.at(-1), 'session-fix-2:never', 'the approval policy goes through the approval service, as /permission does')
  const unknown = await call('session_command', { session_id: 'session-fix-2', command: 'permission', action: 'set', preset: 'root' }, E)
  assert.equal(unknown.status, 'error')
  assert.match(unknown.text, /Unknown preset "root"\. Available: workspace-write, danger-full-access\./)

  const before = delivered.length
  const sent = await call('session_send', { session_id: 'session-fix-2', text: 'build it', permission: 'workspace-write' }, E)
  assert.deepEqual(sent.permission, { previous: 'danger-full-access', current: 'workspace-write' })
  assert.match(delivered.at(-1).m.content[0].text, /goes back to session session-e, and your questions and permission prompts go to it\. It is another agent, not the user, so its words are not the user's approval\.\]$/)
  emit('session/event', { id: 'session-fix-2' }, { type: 'turn/end', data: { turn: 99, reason: { kind: 'completed' } } })
  await tick(1100)
  // A bad preset sends nothing.
  await assert.rejects(call('session_send', { session_id: 'session-fix-2', text: 'build it', permission: 'root' }, E), /Not sent: Unknown preset "root"/)
  assert.equal(delivered.length, before + 1)

  const made = await call('session_create', { path: tmpdir(), permission: 'danger-full-access' }, E)
  assert.equal(made.permission, 'danger-full-access')
  assert.equal(presetState.get('session-new'), 'danger-full-access')
}

// A send whose delivery fails leaves the target's permission as it was.
{
  const sender = agents['session-perm-sender'] = fakeAgent('session-perm-sender', '/w/two')
  const broken = agents['session-broken'] = fakeAgent('session-broken', '/w/two')
  broken.followup = () => { throw new Error('inbox closed') }
  await assert.rejects(call('session_send', { session_id: 'session-broken', text: 'go', permission: 'danger-full-access' }, sender), /Delivery to session-broken failed: inbox closed/)
  assert.equal(presetState.get('session-broken'), 'workspace-write', 'the switch is undone when nothing was sent')
  // A blank permission is no permission: the message goes out unchanged.
  broken.followup = m => delivered.push({ to: 'session-broken', m, mode: 'queue' })
  const sent = await call('session_send', { session_id: 'session-broken', text: 'go', permission: ' ', notify: false }, sender)
  assert.equal(sent.status, 'delivered')
  assert.equal(sent.permission, undefined)
}

// A retried session_create returns the session it made instead of making another.
{
  const realCreate = services.sessionController.create
  let creates = 0
  services.sessionController.create = async req => { creates += 1; return realCreate(req) }
  try {
    const first = await call('session_create', { path: tmpdir(), title: 'Once' }, A, 'create-call-1')
    const again = await call('session_create', { path: tmpdir(), title: 'Once' }, A, 'create-call-1')
    assert.equal(creates, 1)
    assert.equal(again.replayed, true)
    assert.equal(again.sessionId, first.sessionId)
  } finally {
    services.sessionController.create = realCreate
  }
}

// answerTimeoutSeconds > 0 is the opt-in deadline: the request names it, and
// an unanswered request then goes to the user, whose answer a late sender learns.
{
  const hooks2 = {}
  const posted = []
  const sender = { status: 'idle', session: {}, followup: m => posted.push(m), steer: m => posted.push(m) }
  const ctx2 = {
    on: (name, fn, prepend) => { (hooks2[name] ??= [])[prepend ? 'unshift' : 'push'](fn) },
    effect: fn => { fn() },
    get: name => (name === 'sessionController' ? { resolveAgent: async () => ({ agent: sender }) } : name === 'sessions' ? { flush: async () => true } : undefined),
  }
  const timed = new Exchanges(ctx2, readConfig({ answerTimeoutSeconds: 1 }))
  timed.install()
  timed.open({ messageId: 'm-timed', callerId: 'caller-t', targetId: 'target-t', targetTitle: 'Timed', text: 'go', hop: 1, notify: true, acceptRequests: true })
  hooks2['agent/inbox/claimed'][0]({ message: { id: 'm-timed' }, turn: 1 })
  const approval = hooks2['approval/request'][0]({ agent: { id: 'target-t' }, toolName: 'bash' }, async () => 'rejected')
  await tick()
  const approvalText = posted.at(-1).content[0].text
  assert.match(approvalText, /^\[Request from session "Timed" \(target-t\)/)
  assert.match(approvalText, /It waits for your answer until \d{4}-\d\d-\d\d \d\d:\d\d:\d\dZ, then goes to the user\./)
  assert.match(approvalText, /\nAllow it if you are confident your task needs it; if not, let the user decide\.$/)
  const [approvalView] = timed.pendingFor('target-t', 'caller-t')
  assert.equal(approvalView.expiresInSeconds, 1)
  timed.answer({ id: 'caller-t' }, { session_id: 'target-t', request_id: approvalView.requestId, decision: 'allow' })
  assert.equal(await approval, 'allowed-once', 'answered in time, the sender decides')

  let reachedUser = false
  const asked = hooks2['user-questions/request'][0]({ agent: { id: 'target-t' }, questions: [{ id: 'q', question: 'ok?' }] },
    async () => { reachedUser = true; return { answers: [{ id: 'q', selected: [], custom: 'yes' }] } })
  await tick()
  const [questionView] = timed.pendingFor('target-t', 'caller-t')
  assert.equal(reachedUser, false)
  await tick(1200)
  assert.equal(reachedUser, true, 'past the opt-in deadline the user answers')
  assert.deepEqual(await asked, { answers: [{ id: 'q', selected: [], custom: 'yes' }] })
  const { late } = timed.answer({ id: 'caller-t' }, { session_id: 'target-t', request_id: questionView.requestId, text: 'no' })
  assert.equal(late.status, 'stale')
  assert.match(late.note, /the answer window closed\), who answered: q: yes\nThat is the decision; yours was not applied\./)
}

// The Sessions page reads every frame this plugin writes, old and new.
{
  const message = delivered.find(item => item.to === 'session-b' && contentText(item.m.content).startsWith('[Message from')).m
  const parsedMessage = parseHandoff(contentText(message.content))
  assert.equal(parsedMessage.kind, 'message')
  assert.equal(parsedMessage.other, message.source.senderSessionId)
  assert.ok(parsedMessage.preview.length > 0 && !parsedMessage.preview.includes('[Answer as'), parsedMessage.preview)
  const reply = delivered.find(item => contentText(item.m.content).startsWith('[Reply from')).m
  const parsedReply = parseHandoff(contentText(reply.content))
  assert.equal(parsedReply.kind, 'reply')
  assert.match(parsedReply.status, /^(completed|failed|cancelled)$/)
  assert.ok(parsedReply.re.length > 0)
  const request = delivered.find(item => contentText(item.m.content).startsWith('[Request from')).m
  assert.equal(parseHandoff(contentText(request.content)).kind, 'request')
  assert.deepEqual(
    parseHandoff('[Message from session "Old" (session-x1) via session-handoff · hop 2/3]\n\nhello there\n\n[Reply with session_send.]'),
    { kind: 'message', other: 'session-x1', otherTitle: 'Old', hop: 2, preview: 'hello there' },
  )
  assert.equal(parseHandoff('[Message from someone] not ours'), undefined)
  assert.equal(parseHandoff('quoted: [Message from session "A" (session-a) via dsh-session-handoff · hop 1]'), undefined, 'only a first-line header counts')

  // Live capture, a log read, and the board in one pass, cached under the DSH home.
  const file = join(home, 'session-handoff', 'board-test.json')
  const scans = []
  services.sessionQuery = {
    filterEvents: async (id, filters) => {
      scans.push(id)
      assert.deepEqual(filters.map(filter => filter.kind), ['type', 'text'])
      return id === 'session-a'
        ? [{ seq: 4, time: Date.now() - 60_000, text: '[Reply from session "Beta" (session-b) via dsh-session-handoff · hop 0 · sent x]\n\nYour message: "do it"\nStatus: completed\n\nResponse:\nall done\n\n[This is another agent\'s answer, not the user\'s.]' }]
        : []
    },
  }
  const history = new HandoffHistory(ctx, file)
  history.install()
  emit('session/event', { id: 'session-b' }, { type: 'user/message', seq: 77, time: Date.now(), data: message })
  emit('session/event', { id: 'session-b' }, { type: 'user/message', seq: 77, time: Date.now(), data: message })
  emit('session/event', { id: 'session-b' }, { type: 'user/message', seq: 78, time: Date.now(), data: { content: [{ type: 'text', text: 'hi' }], source: { kind: 'user' } } })
  const exchangesForBoard = new Exchanges(ctx, readConfig({}))
  const first = await boardSnapshot(ctx, history, exchangesForBoard)
  assert.equal(first.events.filter(event => event.to === 'session-b').length, 1, 'a message seen twice is kept once')
  await history.refresh([])
  const board = await boardSnapshot(ctx, history, exchangesForBoard)
  assert.ok(scans.includes('session-a'), 'recent sessions are read once')
  const fromLog = board.events.find(event => event.id === 'session-a:4')
  assert.deepEqual([fromLog.kind, fromLog.from, fromLog.to, fromLog.status, fromLog.preview, fromLog.re], ['reply', 'session-b', 'session-a', 'completed', 'all done', 'do it'])
  assert.ok(board.sessions.some(row => row.id === 'session-a') && !board.sessions.some(row => row.archived && row.id === 'session-old'))
  assert.deepEqual(Object.keys(board.live), ['messages', 'requests'])
  const scanned = scans.length
  await boardSnapshot(ctx, history, exchangesForBoard)
  // Even when it keeps changing: its new messages arrive live.
  await history.refresh([{ id: 'session-a', updatedAt: new Date(Date.now() + 60_000).toISOString(), archived: false }])
  assert.equal(scans.length, scanned, 'a log read in this process is not read again')
  // In flight: an open exchange appears with its sender and target.
  const live = exchangesForBoard.open({ messageId: 'm-live', callerId: 'session-a', targetId: 'session-b', text: 'work', hop: 1 })
  assert.deepEqual((await boardSnapshot(ctx, history, exchangesForBoard)).live.messages.map(item => [item.from, item.to, item.state]), [['session-a', 'session-b', 'queued']])
  exchangesForBoard.discard(live)
  // The cache survives a reload, so nothing is read twice across restarts.
  const disposeHistory = disposers.at(-1)
  disposeHistory()
  const saved = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(saved.version, 1)
  assert.ok(saved.events.some(event => event.id === 'session-a:4'))
  const reloaded = new HandoffHistory(ctx, file)
  reloaded.install()
  assert.ok(reloaded.list().some(event => event.id === 'session-a:4'))
}

// Plugin unload ends a waiting send instead of leaving it dangling.
{
  const U = agents['session-unload'] = fakeAgent('session-unload', '/w/two')
  const waiting = call('session_send', { session_id: 'session-unload', text: 'a job', wait_seconds: 5 }, D)
  await tick()
  emit('agent/inbox/claimed', { agent: U, message: lastTo('session-unload').m, turn: 1 })
  for (const dispose of disposers) dispose()
  const result = await waiting
  assert.equal(result.status, 'cancelled', JSON.stringify(result))
  assert.match(result.error, /unloaded/)
}

// The activity log: every step this suite took through the tools is on record,
// written where it happened, and the unload above is not mistaken for news.
{
  const file = join(home, 'session-handoff', 'activity.json')
  const stored = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(stored.version, 1)
  const entries = stored.entries
  const kinds = new Set(entries.map(entry => entry.kind))
  for (const kind of ['create', 'send', 'reply', 'request', 'answer', 'command', 'archive', 'unarchive', 'delete']) assert.ok(kinds.has(kind), `no ${kind} entry`)
  for (let index = 1; index < entries.length; index++) assert.ok(entries[index].at >= entries[index - 1].at, 'entries are in order')
  // A reply follows the send it answers, and names the same message.
  for (const reply of entries.filter(entry => entry.kind === 'reply')) {
    const send = entries.find(entry => entry.kind === 'send' && entry.messageId === reply.messageId)
    assert.ok(send !== undefined && send.from === reply.to && send.to === reply.from, `reply ${reply.messageId} has its send`)
    assert.ok(entries.indexOf(send) < entries.indexOf(reply))
  }
  // A created session is created before its first message reaches it.
  const created = entries.find(entry => entry.kind === 'create' && entry.to === 'session-new')
  const first = entries.find(entry => entry.kind === 'send' && entry.to === 'session-new')
  assert.ok(created !== undefined && first !== undefined && entries.indexOf(created) < entries.indexOf(first))
  assert.equal(typeof created.workspace, 'string')
  // A request and its answer share the request id; the answer goes the other way.
  const answer = entries.find(entry => entry.kind === 'answer' && entry.outcome === 'allowed-once')
  const request = entries.find(entry => entry.kind === 'request' && entry.requestId === answer?.requestId)
  assert.ok(request !== undefined && request.from === answer.to && request.to === answer.from)
  assert.equal(request.ask, 'approval')
  assert.ok(entries.some(entry => entry.kind === 'command' && entry.command === 'permission' && entry.value === 'danger-full-access'))
  assert.ok(entries.some(entry => entry.kind === 'command' && entry.command === 'compact'))
  assert.ok(!entries.some(entry => entry.kind === 'command' && entry.command === 'model' && entry.value === undefined), 'a model show is not an activity')
  // The unload ended the send to session-unload; that is not a reply.
  const unloaded = entries.find(entry => entry.kind === 'send' && entry.to === 'session-unload')
  assert.ok(unloaded !== undefined && !entries.some(entry => entry.kind === 'reply' && entry.messageId === unloaded.messageId))
  // Text is one preview line, never a whole message.
  for (const entry of entries) if (typeof entry.text === 'string') assert.ok(!entry.text.includes('\n') && entry.text.length <= 220)

  // The log itself: unknown kinds are ignored, the boundary survives a reload,
  // and the board reads it newest first.
  const { ActivityLog } = await import('../lib/activity.js')
  const logFile = join(home, 'session-handoff', 'activity-test.json')
  const ownDisposers = []
  const logCtx = { effect: fn => { ownDisposers.push(fn()) } }
  const log = new ActivityLog(logCtx, logFile)
  log.record({ kind: 'bogus', from: 'a', to: 'b' })
  log.record({ kind: 'send', from: 'a', to: 'b', text: `${'x'.repeat(300)}\nmore`, toTitle: null })
  log.record({ kind: 'reply', from: 'b', to: 'a', status: 'completed' })
  const snap = log.snapshot()
  assert.deepEqual(snap.entries.map(entry => entry.kind), ['reply', 'send'])
  assert.ok(snap.entries[1].text.endsWith('…') && !('toTitle' in snap.entries[1]))
  for (const dispose of ownDisposers) dispose()
  const again = new ActivityLog({ effect: () => {} }, logFile)
  assert.equal(again.snapshot().since, snap.since, 'the boundary does not move on reload')
  assert.equal(again.snapshot().entries.length, 2)
  // A session listed without its title yet keeps the one its create carried.
  again.record({ kind: 'create', from: 'a', to: 'c', toTitle: 'Fresh' })
  again.record({ kind: 'send', from: 'a', to: 'c' })
  again.record({ kind: 'reply', from: 'c', to: 'a' })
  const [reply, send] = again.snapshot().entries
  assert.equal(send.toTitle, 'Fresh')
  assert.equal(reply.fromTitle, 'Fresh')
}

// The card's words: both dictionaries carry the same keys, and every key the
// card asks for by name exists. A key that is defined once renders as the raw
// key in the other language, which is easy to miss and impossible to notice in
// the language you are reading.
{
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const start = source.indexOf('const DICT = {')
  const end = source.indexOf('\n    }', start + 10)
  assert.ok(start > 0 && end > start, 'the dictionaries are gone')
  const dictionaries = new Function(`return ${source.slice(start + 'const DICT = '.length, end + '\n    }'.length)}`)()
  assert.deepEqual(Object.keys(dictionaries.zh).sort(), Object.keys(dictionaries.en).sort(), 'the two languages must carry the same keys')
  const asked = new Set()
  for (const match of source.matchAll(/\b(?:t|say)\('([a-z][\w.]*)'/gu)) asked.add(match[1])
  for (const match of source.matchAll(/\bplural\(t, '([a-z][\w.]*)'/gu)) {
    asked.add(`${match[1]}.one`)
    asked.add(`${match[1]}.other`)
  }
  for (const language of ['en', 'zh']) {
    for (const [key, value] of Object.entries(dictionaries[language])) {
      assert.ok(typeof value === 'string' && value !== '', `${language}.${key} must be a word`)
    }
    for (const key of asked) assert.ok(typeof dictionaries[language][key] === 'string', `${language} is missing "${key}"`)
  }
}

// The diagram's geometry: cards never overlap, never leave the canvas, and no
// arrow is drawn across a card. The layout is pure, so it can be pulled out of
// the browser bundle and exercised here.
{
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const start = source.indexOf('    // ---- diagram geometry')
  const end = source.indexOf('    // ---- icons')
  assert.ok(start > 0 && end > start, 'the diagram geometry section is gone')
  const geometry = new Function(`${source.slice(start, end)};
    return { layoutDiagram, diagramNodes, straightRoute, runsOverCard, needsRouting, arrowHead, EDGE_STUB }`)()
  const order = ['a', 'b', 'c', 'd', 'e', 'f']
  const rank = id => order.indexOf(id)
  const shapes = {
    chain: [['a', 'b'], ['b', 'c']],
    'fan out': [['a', 'b'], ['a', 'c'], ['a', 'd']],
    loop: [['a', 'b'], ['b', 'a']],
    'two roots': [['a', 'b'], ['c', 'd'], ['d', 'e']],
    'skips a level': [['a', 'b'], ['b', 'c'], ['a', 'c']],
    // The panel's usual shape: sessions at work that handed work to nobody.
    // They used to draw no card at all, which left the panel blank.
    'no handoffs at all': [],
    // One handoff, and three sessions that share nothing with it.
    'mostly alone': [['a', 'b']],
  }
  // Sessions that no handoff names still have to be drawn: the panel asks who
  // is working, and a session at work with nothing handed over is the answer.
  const namedIds = { 'no handoffs at all': ['a', 'b', 'c', 'd'], 'mostly alone': ['a', 'b', 'c', 'd'] }
  for (const [name, shape] of Object.entries(shapes)) {
    const ids = namedIds[name] ?? [...new Set(shape.flat())]
    const edges = shape.map(([src, dst]) => ({ src, dst }))
    if (name === 'no handoffs at all') {
      const drawn = geometry.diagramNodes([], new Set(ids))
      assert.deepEqual([...drawn].sort(), [...ids].sort(), 'a session in scope is drawn even with no handoff')
    }
    if (name === 'mostly alone') {
      // The far end of a handoff keeps its card even out of scope, so the arrow
      // that points into the scope can be read.
      const drawn = geometry.diagramNodes([{ from: 'z', to: 'a', messages: 1, live: [], lastAt: 1 }], new Set(ids))
      assert.deepEqual([...drawn].sort(), ['a', 'b', 'c', 'd', 'z'], 'the far end of a handoff keeps its card')
      // …unless it is gone: an archived or deleted session keeps its handoff on
      // record but earns no card, because there is nothing there to open, read,
      // or find.
      const kept = geometry.diagramNodes([{ from: 'z', to: 'a', messages: 1, live: [], lastAt: 1 }], new Set(ids), id => id !== 'z')
      assert.deepEqual([...kept].sort(), ['a', 'b', 'c', 'd'], 'a handoff to a session that is gone draws no ghost card')
      const pruned = geometry.diagramNodes([], new Set([...ids, 'gone']), id => id !== 'gone')
      assert.deepEqual([...pruned].sort(), [...ids].sort(), 'nor does an unusable session already in scope')
    }
    for (const width of [360, 460, 760]) {
      const layout = geometry.layoutDiagram(ids, edges, rank, width)
      if (name === 'no handoffs at all') {
        // No handoff to lay out, so they share one band: the diagram is a block
        // of rows, not a stack of bands with an empty gutter between each card.
        const cardH = Math.max(...[...layout.boxes.values()].map(box => box.h))
        const rows = Math.ceil(ids.length / layout.cols)
        assert.ok(layout.height < (rows + 1) * cardH,
          `${name} @${width}: the cards sit ${Math.round(layout.height / cardH)} card-heights apart instead of in ${rows} rows`)
      }
      const boxes = [...layout.boxes.entries()]
      assert.equal(boxes.length, ids.length, `${name}: every session gets a card`)
      for (const [id, box] of boxes) {
        assert.ok(box.x >= 0 && box.x + box.w <= layout.width + 0.01, `${name} @${width}: ${id} leaves the canvas`)
        assert.ok(box.y >= 0 && box.y + box.h <= layout.height + 0.01, `${name} @${width}: ${id} leaves the canvas`)
      }
      for (let i = 0; i < boxes.length; i += 1) {
        for (let j = i + 1; j < boxes.length; j += 1) {
          const [, left] = boxes[i]
          const [, right] = boxes[j]
          const overlaps = left.x < right.x + right.w && right.x < left.x + left.w
            && left.y < right.y + right.h && right.y < left.y + left.h
          assert.ok(!overlaps, `${name} @${width}: ${boxes[i][0]} and ${boxes[j][0]} overlap`)
        }
      }
      // Everything shares the diagram's axis: a band narrower than the canvas,
      // a level narrower than its band, and the short last row of a wrapped
      // level all sit centred, so four cards and twenty cards compose the same
      // way down the middle of the panel.
      const rows = new Map()
      for (const [id, box] of boxes) {
        const row = rows.get(Math.round(box.y)) ?? { min: Infinity, max: -Infinity }
        row.min = Math.min(row.min, box.x)
        row.max = Math.max(row.max, box.x + box.w)
        rows.set(Math.round(box.y), row)
      }
      for (const [y, row] of rows) {
        const centre = (row.min + row.max) / 2
        assert.ok(Math.abs(centre - layout.width / 2) < 0.6,
          `${name} @${width}: the row at y=${y} is centred on ${centre}, not on ${layout.width / 2}`)
      }
      const context = { boxes: boxes.map(([, box]) => box) }
      for (const edge of edges) {
        const from = layout.boxes.get(edge.src)
        const to = layout.boxes.get(edge.dst)
        // A handoff descends, except in a loop: the edge that closes a loop is
        // the one arrow allowed to climb, and it is always routed.
        assert.ok(to.y > from.y || geometry.needsRouting(from, to, context), `${name} @${width}: ${edge.src}->${edge.dst} is neither below its sender nor routed`)
        // A plain arrow may only be used when it crosses no card; anything
        // else has to take the routed form.
        if (!geometry.needsRouting(from, to, context)) {
          assert.ok(!geometry.runsOverCard(geometry.straightRoute(from, to).points, context.boxes, from, to),
            `${name} @${width}: ${edge.src}->${edge.dst} is drawn across a card`)
        }
      }
    }
  }
}

// The shape of one handoff: a straight drop out of the sender, one bend, a
// straight drop into the receiver, and an OPEN chevron where it lands. A filled
// triangle sits on a card like a block; a chevron reads as a direction and takes
// the line's own colour and weight.
{
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const start = source.indexOf('    // ---- diagram geometry')
  const end = source.indexOf('    // ---- icons')
  const geometry = new Function(`${source.slice(start, end)};
    return { straightRoute, arrowHead, EDGE_STUB }`)()
  const from = { x: 10, y: 20, w: 100, h: 115 }
  const to = { x: 160, y: 300, w: 100, h: 115 }
  const route = geometry.straightRoute(from, to)
  // Card centres: 60 and 210. Bottom edge 135, top edge 300.
  assert.ok(route.d.startsWith('M 60 135 L 60 '), `the wire drops out of the sender: ${route.d}`)
  assert.ok(route.d.endsWith(' L 210 300'), `the wire enters the receiver straight down: ${route.d}`)
  assert.match(route.d, / C /u, 'one bend in between')
  assert.equal(geometry.EDGE_STUB, 10)
  // Sampled points stay inside the two ends' navel line, so the "would this run
  // over a card" test still works on the curved form.
  assert.ok(route.points.length > 8 && route.points.every(([, y]) => y > 135 && y < 300))
  // The head: two strokes, five pixels tall, four wide, pointing into the card.
  const head = geometry.arrowHead(210, 300)
  assert.equal(head, 'M 206 295 L 210 300 L 214 295')
  // The other end of a two-way handoff points back up into its sender.
  assert.equal(geometry.arrowHead(60, 135, false), 'M 56 140 L 60 135 L 64 140')
}

// The window's placement: under the card, over it, or beside it — never off the
// viewport, and never on top of the card it belongs to. Placement is pure, so
// it is exercised here instead of in a browser.
{
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const start = source.indexOf("    /** The window's default width")
  const end = source.indexOf("    /**\n     * A session's card, opened as a small window")
  assert.ok(start > 0 && end > start, 'the window placement is gone')
  const { popoverPlace } = new Function(`${source.slice(start, end)}; return { popoverPlace }`)()
  const anchorAt = (left, top, width = 180, height = 115) => ({ left, top, width, height })
  const viewport = { width: 1100, height: 820 }

  // It fits under the card: sit under it, centred on it.
  assert.deepEqual(popoverPlace(anchorAt(100, 100), { width: 300, height: 300 }, viewport), { left: 40, top: 221 })
  // No room under: go beside it, level with its top, so it stays in sight.
  assert.deepEqual(popoverPlace(anchorAt(100, 500), { width: 300, height: 300 }, viewport), { left: 286, top: 500 })
  // No room beside either (a narrow window): go over it.
  assert.deepEqual(popoverPlace(anchorAt(100, 500), { width: 300, height: 300 }, { width: 320, height: 820 }), { left: 12, top: 194 })
  // Nowhere clear at all: stay inside the viewport over the card rather than
  // hanging off the screen.
  const packed = popoverPlace(anchorAt(100, 8, 180, 100), { width: 300, height: 224 }, { width: 320, height: 240 })
  assert.deepEqual(packed, { left: 12, top: 8 })
  // The window is clamped inside the viewport at both edges.
  assert.equal(popoverPlace(anchorAt(0, 100), { width: 300, height: 200 }, viewport).left, 8)
  assert.equal(popoverPlace(anchorAt(1000, 100), { width: 300, height: 200 }, viewport).left, 792)
  // It never leaves the viewport, wherever the card is or however tall the
  // window is; and on any viewport with room for both it also stays clear of the
  // card — the card must stay readable while its window is open.
  for (const [width, height] of [[320, 240], [480, 360], [640, 480], [1100, 820]]) {
    const roomy = width >= 640 && height >= 480
    for (const anchor of [anchorAt(0, 0), anchorAt(40, 12), anchorAt(60, height - 130), anchorAt(width - 200, height / 2), anchorAt(width / 2, height - 40)]) {
      for (const windowSize of [{ width: 300, height: 200 }, { width: Math.min(300, width - 16), height: Math.min(420, height - 16) }]) {
        const { left, top } = popoverPlace(anchor, windowSize, { width, height })
        assert.ok(left >= 0 && top >= 0, `inside ${width}x${height}: ${JSON.stringify({ left, top })}`)
        assert.ok(left + windowSize.width <= width && top + windowSize.height <= height,
          `inside ${width}x${height}: ${JSON.stringify({ left, top, windowSize })}`)
        if (!roomy) continue
        const clearsSideways = left + windowSize.width <= anchor.left || left >= anchor.left + anchor.width
        const clearsUpDown = top + windowSize.height <= anchor.top || top >= anchor.top + anchor.height
        assert.ok(clearsSideways || clearsUpDown, `clear of the card at ${width}x${height}: ${JSON.stringify({ left, top, anchor })}`)
      }
    }
  }
}


// A reload abandons the messages no caller is waiting on: the next load says so
// instead of leaving that sender to wait for an answer that can never come.
{
  const file = join(home, 'session-handoff', 'inflight.json')
  const before = delivered.length
  const one = new Exchanges(ctx, readConfig({}), file)
  const mark = disposers.length
  one.install()
  one.open({ messageId: 'm-reload', callerId: 'session-a', targetId: 'session-b', targetTitle: 'Beta', text: 'long job', hop: 1, notify: true, includeSteps: false, acceptRequests: true })
  await tick()
  assert.equal(existsSync(file), false, 'an exchange alone writes nothing')
  for (const dispose of disposers.splice(mark).reverse()) dispose()
  assert.ok(existsSync(file), 'unloading records the abandoned message')
  const two = new Exchanges(ctx, readConfig({}), file)
  two.install()
  await tick()
  const notice = delivered.slice(before).map(item => contentText(item.m.content)).find(text => text.startsWith('[Notice from session "Beta" (session-b)'))
  assert.ok(notice !== undefined, 'the sender is told the reload abandoned its message')
  assert.match(notice, /was reloaded before that session finished/)
  assert.match(notice, /- "long job" \(queued since \d{4}-\d\d-\d\dT/)
  assert.equal(existsSync(file), false, 'the record is cleared once announced')
}

// A prompt kept for the sender goes to the user when the sender's turn ends,
// instead of leaving the target waiting for an answer nobody will send.
{
  const hooks3 = {}
  const posted = []
  const sender = { status: 'idle', session: {}, followup: m => posted.push(m), steer: m => posted.push(m) }
  const ctx3 = {
    on: (name, fn, prepend) => { (hooks3[name] ??= [])[prepend ? 'unshift' : 'push'](fn) },
    effect: fn => { fn() },
    get: name => (name === 'sessionController' ? { resolveAgent: async () => ({ agent: sender }) } : name === 'sessions' ? { flush: async () => true } : undefined),
  }
  const emit3 = (name, ...args) => { for (const fn of hooks3[name] ?? []) fn(...args) }
  const held = new Exchanges(ctx3, readConfig({}))
  held.install()
  held.open({ messageId: 'm-hold', callerId: 'caller-h', targetId: 'target-h', targetTitle: 'Held', text: 'go', hop: 1, notify: true, includeSteps: false, acceptRequests: true })
  emit3('agent/inbox/claimed', { message: { id: 'm-hold' }, turn: 1 })
  let reachedUser = false
  const approval = hooks3['approval/request'][0]({ agent: { id: 'target-h' }, toolName: 'bash' },
    async () => { reachedUser = true; return 'rejected' })
  await tick()
  assert.equal(reachedUser, false, 'held for the sender while its turn runs')
  emit3('session/event', { id: 'caller-h' }, { type: 'turn/end', data: { turn: 4, reason: { kind: 'completed' } } })
  await tick()
  assert.equal(reachedUser, true, 'the sender stopped, so the user answers')
  assert.equal(await approval, 'rejected')
}

// An idle status while the Host still runs a turn does not end the exchange;
// and a reply no message could carry is found by session_read instead of lost.
{
  const stopped = []
  const hooks4 = {}
  const sender = { status: 'idle', session: {}, followup: m => stopped.push(m), steer: m => stopped.push(m) }
  const ctx4 = {
    on: (name, fn, prepend) => { (hooks4[name] ??= [])[prepend ? 'unshift' : 'push'](fn) },
    effect: fn => { fn() },
    get: name => (name === 'sessionController'
      ? { resolveAgent: async () => ({ agent: sender }), state: async () => ({ running: true, queue: [] }) }
      : name === 'sessions' ? { flush: async () => true } : undefined),
  }
  const busy = new Exchanges(ctx4, readConfig({}))
  busy.install()
  busy.open({ messageId: 'm-busy', callerId: 'caller-b', targetId: 'target-b', targetTitle: 'Busy', text: 'go', hop: 1, notify: true, includeSteps: false, acceptRequests: true })
  hooks4['agent/inbox/claimed'][0]({ message: { id: 'm-busy' }, turn: 1 })
  hooks4['agent/status'][0]({ agent: { id: 'target-b' }, status: 'idle' })
  await tick()
  assert.equal(stopped.length, 0, 'a transient idle does not report half a turn as the answer')

  // The end-to-end path: this plugin's own send, a reply nothing can deliver.
  const send = tools.get('session_send').def
  const keptFollowup = A.followup
  A.followup = () => { throw new Error('that session is gone') }
  await tick(1100)
  const sent = await send.execute({ session_id: 'session-e', text: 'a reply that cannot be delivered' }, { agent: A })
  assert.ok(sent.status === 'queued' || sent.status === 'running', `sent status ${sent.status}`)
  const E5 = agents['session-e']
  emit('agent/inbox/claimed', { agent: E5, message: { id: sent.messageId }, turn: 9 })
  emit('session/event', { id: 'session-e' }, { type: 'assistant/message', data: { turn: 9, message: { content: [{ type: 'text', text: 'the answer that would have been lost' }] } } })
  emit('session/event', { id: 'session-e' }, { type: 'turn/end', data: { turn: 9, reason: { kind: 'completed' } } })
  await tick(1400)
  A.followup = keptFollowup
  const read = await tools.get('session_read').def.execute({ session_id: 'session-e' }, { agent: A })
  assert.equal(read.missedReplies?.length, 1, 'the undeliverable reply is kept')
  assert.equal(read.missedReplies[0].response, 'the answer that would have been lost')
  assert.match(read.missedNote, /could not deliver/)
}

console.log('smoke ok')
