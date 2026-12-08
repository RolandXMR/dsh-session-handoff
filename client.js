/**
 * dsh-session-handoff — browser half: the Sessions side card.
 *
 * A "Sessions" tab in Better Sidebar's side card (beside Files, Tasks, and
 * Side chat), drawn in the same language as its Tasks tab. It answers two
 * questions at a glance: which sessions are working right now, and which
 * session handed work to which.
 *
 * - Header: the page name, how many sessions work or wait for an answer,
 *   the view switch (tree or map), and refresh.
 * - Toolbar: Working / Linked / All, and how far back handoffs count.
 * - Handoff tree: each session that handed work out, with the sessions it
 *   handed work to nested under it and the state of each handoff beside it;
 *   sessions without handoffs follow. This conversation is marked.
 * - Handoff map: the same links drawn left to right, sender to receiver,
 *   scaled to the card; useful when the card is wide or full screen.
 * - Detail: select a session to see what it is doing now, the sessions it is
 *   linked to, and its handoff history; Open session switches to it.
 *
 * Without Better Sidebar the same view registers as a tab of DSH's own right
 * sidebar. Data comes from the Host route `api/session-handoff/board`,
 * polled while the tab is visible. Plain React without JSX, so the bundle
 * needs no build step; every color is a --dsw-* theme token.
 */
window.__ModuleLoader__.load({
  id: 'dsh-session-handoff',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useMemo, useRef, useCallback, useLayoutEffect } = React

    const NS = 'sessionHandoff'
    const TAB_ID = 'session-handoff:sessions'
    const VIEW_KEY = 'dsh-session-handoff:view'
    const POLL_MS = 4000
    const SCAN_POLL_MS = 1500
    const WINDOWS = { day: 86_400_000, week: 7 * 86_400_000, month: 30 * 86_400_000 }
    const HISTORY_LIMIT = 60
    const KNOWN_STATUS = new Set(['completed', 'failed', 'cancelled'])

    const DICT = {
      en: {
        'title': 'Sessions',
        'description': 'Sessions at work, and the work they hand to each other',
        'head.working.one': '1 working',
        'head.working.other': '{count} working',
        'head.waiting.one': '1 question waiting',
        'head.waiting.other': '{count} questions waiting',
        'head.none': 'none working',
        'head.count.one': '1 session',
        'head.count.other': '{count} sessions',
        'view.tree': 'Handoff tree',
        'view.map': 'Handoff map',
        'refresh': 'Refresh',
        'filter.label': 'Show sessions',
        'filter.working': 'Working',
        'filter.linked': 'Linked',
        'filter.all': 'All',
        'window.label': 'Count handoffs from the last',
        'window.day': '24 hours',
        'window.week': '7 days',
        'window.month': '30 days',
        'window.day.short': '24 h',
        'window.week.short': '7 d',
        'window.month.short': '30 d',
        'section.links': 'Handoffs',
        'section.alone': 'No handoffs',
        'row.current': 'this conversation',
        'row.repeat': 'shown above',
        'row.active': 'active {when}',
        'row.open': 'Double-click to open the session',
        'row.openAction': 'Open session',
        'edge.messages.one': '1 message',
        'edge.messages.other': '{count} messages',
        'edge.replies.one': '1 answered',
        'edge.replies.other': '{count} answered',
        'edge.working': 'working on it',
        'edge.queued': 'queued',
        'edge.waiting': 'asks for an answer',
        'edge.waitingShort': 'asks back',
        'edge.tip': '{from} → {to}: {messages}',
        'edge.tipLast': 'Last: {when}',
        'map.label': 'Map of the work sessions hand to each other',
        'map.legend.sent': 'hands work to',
        'map.legend.live': 'working on it',
        'map.legend.waiting': 'asks the sender for an answer',
        'status.working': 'Working',
        'status.waiting': 'Waiting for an answer',
        'status.asked': 'Needs to answer',
        'short.working': 'Working',
        'short.waiting': 'Waiting',
        'short.asked': 'To answer',
        'short.queued': 'Queued',
        'short.archived': 'Archived',
        'short.missing': 'Deleted',
        'status.queued': 'Message queued',
        'status.idle': 'Idle',
        'status.archived': 'Archived',
        'status.missing': 'Deleted or unavailable',
        'group.ungrouped': 'Ungrouped',
        'empty.working': 'No session is working right now.',
        'empty.linked': 'No session handed work to another in the last {window}.',
        'empty.all': 'No sessions yet.',
        'empty.showAll': 'Show all sessions',
        'empty.hint': 'When a session hands a task to another with session_send or session_create, the two are linked here: the sender on top, the sessions it handed work to beneath it.',
        'scan.reading': 'Reading earlier handoffs ({done} of {total} sessions)…',
        'scan.unavailable': 'Earlier handoffs cannot be read in this DSH version; new ones appear as they happen.',
        'error.load': 'Sessions could not be loaded: {message}',
        'retry': 'Retry',
        'loading': 'Loading sessions…',
        'untitled': 'Untitled session',
        'time.now': 'just now',
        'time.min': '{count} min ago',
        'time.hour': '{count} h ago',
        'time.day': '{count} d ago',
        'dur.now': 'under a minute',
        'dur.min': '{count} min',
        'dur.hour': '{count} h',
        'dur.day': '{count} d',
        'detail.back': 'All sessions',
        'detail.open': 'Open session',
        'detail.openDisabled': 'This session cannot be opened from here.',
        'detail.copyId': 'Copy id',
        'detail.copied': 'Copied',
        'detail.workspace': 'Workspace',
        'detail.id': 'Session id',
        'detail.updated': 'Last active',
        'detail.now': 'Right now',
        'detail.nothingNow': 'No handoff in progress.',
        'detail.links': 'Linked sessions',
        'detail.linksEmpty': 'Not linked to another session in the last {window}.',
        'detail.history': 'Handoff history',
        'detail.historyEmpty': 'No handoff recorded for this session.',
        'detail.historyMore': 'Showing the newest {count}.',
        'now.waitingOn': 'Waiting for {name} to answer',
        'now.askedBy': '{name} waits for this session to answer',
        'now.workingFor': 'Working on a message from {name}',
        'now.queuedFrom': 'A message from {name} is queued',
        'now.handedTo': '{name} is working on a message from this session',
        'now.queuedTo': 'A message to {name} is queued',
        'now.since': 'for {duration}',
        'now.approval': 'Approve tool: {tool}',
        'link.out': 'Sent {messages}',
        'link.in': 'Received {messages}',
        'link.answered': '{count} answered',
        'history.sent': 'Sent work to {name}',
        'history.received': 'Received work from {name}',
        'history.replyIn': '{name} answered',
        'history.replyOut': 'Answered {name}',
        'history.requestIn': '{name} asked for an answer',
        'history.requestOut': 'Asked {name} for an answer',
        'history.re': 'About “{text}”',
        'history.status.completed': 'completed',
        'history.status.failed': 'failed',
        'history.status.cancelled': 'cancelled',
        'select': 'Show details of {name}',
      },
      zh: {
        'title': '会话',
        'description': '正在工作的会话，以及它们之间相互交接的任务',
        'head.working.one': '1 个工作中',
        'head.working.other': '{count} 个工作中',
        'head.waiting.one': '1 个问题待答复',
        'head.waiting.other': '{count} 个问题待答复',
        'head.none': '没有会话在工作',
        'head.count.one': '1 个会话',
        'head.count.other': '{count} 个会话',
        'view.tree': '交接树',
        'view.map': '交接图',
        'refresh': '刷新',
        'filter.label': '显示会话',
        'filter.working': '工作中',
        'filter.linked': '有交接',
        'filter.all': '全部',
        'window.label': '统计最近多久的交接',
        'window.day': '24 小时',
        'window.week': '7 天',
        'window.month': '30 天',
        'window.day.short': '24 时',
        'window.week.short': '7 天',
        'window.month.short': '30 天',
        'section.links': '交接',
        'section.alone': '没有交接',
        'row.current': '当前对话',
        'row.repeat': '见上方',
        'row.active': '{when}活跃',
        'row.open': '双击打开会话',
        'row.openAction': '打开会话',
        'edge.messages.one': '1 条消息',
        'edge.messages.other': '{count} 条消息',
        'edge.replies.one': '已答复 1 条',
        'edge.replies.other': '已答复 {count} 条',
        'edge.working': '处理中',
        'edge.queued': '排队中',
        'edge.waiting': '请求答复',
        'edge.waitingShort': '反问',
        'edge.tip': '{from} → {to}：{messages}',
        'edge.tipLast': '最近一次：{when}',
        'map.label': '会话之间相互交接任务的关系图',
        'map.legend.sent': '交接给',
        'map.legend.live': '处理中',
        'map.legend.waiting': '向发送方请求答复',
        'status.working': '工作中',
        'status.waiting': '等待答复',
        'status.asked': '需要答复',
        'short.working': '工作中',
        'short.waiting': '等待中',
        'short.asked': '待答复',
        'short.queued': '排队中',
        'short.archived': '已归档',
        'short.missing': '已删除',
        'status.queued': '消息排队中',
        'status.idle': '空闲',
        'status.archived': '已归档',
        'status.missing': '已删除或不可用',
        'group.ungrouped': '未分组',
        'empty.working': '当前没有正在工作的会话。',
        'empty.linked': '最近 {window}内没有会话把任务交给其他会话。',
        'empty.all': '还没有会话。',
        'empty.showAll': '显示全部会话',
        'empty.hint': '当一个会话用 session_send 或 session_create 把任务交给另一个会话时，二者会在这里相连：发送方在上，接手任务的会话在它下方。',
        'scan.reading': '正在读取早先的交接（已读取 {done}/{total} 个会话）…',
        'scan.unavailable': '当前 DSH 版本无法读取早先的交接；新的交接发生时会显示。',
        'error.load': '无法加载会话：{message}',
        'retry': '重试',
        'loading': '正在加载会话…',
        'untitled': '未命名会话',
        'time.now': '刚刚',
        'time.min': '{count} 分钟前',
        'time.hour': '{count} 小时前',
        'time.day': '{count} 天前',
        'dur.now': '不到 1 分钟',
        'dur.min': '{count} 分钟',
        'dur.hour': '{count} 小时',
        'dur.day': '{count} 天',
        'detail.back': '全部会话',
        'detail.open': '打开会话',
        'detail.openDisabled': '无法从这里打开此会话。',
        'detail.copyId': '复制 ID',
        'detail.copied': '已复制',
        'detail.workspace': '工作区',
        'detail.id': '会话 ID',
        'detail.updated': '最近活跃',
        'detail.now': '当前',
        'detail.nothingNow': '没有进行中的交接。',
        'detail.links': '关联会话',
        'detail.linksEmpty': '最近 {window}内没有与其他会话关联。',
        'detail.history': '交接记录',
        'detail.historyEmpty': '此会话没有交接记录。',
        'detail.historyMore': '仅显示最新 {count} 条。',
        'now.waitingOn': '等待 {name} 答复',
        'now.askedBy': '{name} 在等待此会话答复',
        'now.workingFor': '正在处理 {name} 的消息',
        'now.queuedFrom': '{name} 的消息在排队',
        'now.handedTo': '{name} 正在处理此会话的消息',
        'now.queuedTo': '发给 {name} 的消息在排队',
        'now.since': '已持续 {duration}',
        'now.approval': '批准工具：{tool}',
        'link.out': '发出 {messages}',
        'link.in': '收到 {messages}',
        'link.answered': '已答复 {count} 条',
        'history.sent': '把任务交给 {name}',
        'history.received': '收到 {name} 的任务',
        'history.replyIn': '{name} 已答复',
        'history.replyOut': '已答复 {name}',
        'history.requestIn': '{name} 请求答复',
        'history.requestOut': '请求 {name} 答复',
        'history.re': '关于“{text}”',
        'history.status.completed': '已完成',
        'history.status.failed': '失败',
        'history.status.cancelled': '已取消',
        'select': '查看 {name} 的详情',
      },
    }

    // ---- data ----------------------------------------------------------------

    async function call(route, body) {
      const response = await fetch(`api/session-handoff/${route}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body ?? {}),
      })
      let parsed
      try { parsed = await response.json() } catch { throw new Error(`HTTP ${response.status}`) }
      if (parsed?.ok !== true) throw new Error(parsed?.error?.message ?? `HTTP ${response.status}`)
      return parsed.value
    }

    /** Poll the board while the tab is visible and the window is in front. */
    function useBoard(active) {
      const [state, setState] = useState({ data: null, error: null, loading: true })
      const busy = useRef(false)
      const alive = useRef(true)
      const scanning = useRef(false)
      const load = useCallback(async () => {
        if (busy.current) return
        busy.current = true
        try {
          const data = await call('board')
          scanning.current = data?.scan?.state === 'reading'
          if (alive.current) setState({ data, error: null, loading: false })
        } catch (error) {
          if (alive.current) setState(previous => ({ ...previous, error: error instanceof Error ? error.message : String(error), loading: false }))
        } finally {
          busy.current = false
        }
      }, [])
      useEffect(() => {
        alive.current = true
        if (!active) return () => { alive.current = false }
        let timer
        const tick = async () => {
          if (document.visibilityState === 'visible') await load()
          if (alive.current) timer = setTimeout(tick, scanning.current ? SCAN_POLL_MS : POLL_MS)
        }
        void tick()
        const onVisible = () => { if (document.visibilityState === 'visible') void load() }
        document.addEventListener('visibilitychange', onVisible)
        return () => {
          alive.current = false
          clearTimeout(timer)
          document.removeEventListener('visibilitychange', onVisible)
        }
      }, [load, active])
      return { ...state, reload: load }
    }

    /** A clock that ticks so relative times stay true. */
    function useNow(ms = 20_000) {
      const [now, setNow] = useState(Date.now())
      useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), ms)
        return () => clearInterval(timer)
      }, [ms])
      return now
    }

    // ---- wording -------------------------------------------------------------

    function plural(t, base, count, params = {}) {
      return t(`${base}.${count === 1 ? 'one' : 'other'}`, { count, ...params })
    }

    function shortId(id) {
      return String(id).replace(/^session-/u, '').slice(0, 8)
    }

    function sessionName(session, t) {
      const title = typeof session?.title === 'string' ? session.title.trim() : ''
      return title !== '' ? title : `${t('untitled')} · ${shortId(session?.id ?? '')}`
    }

    function workspaceName(workspace, t) {
      if (workspace === undefined || workspace === null) return t('group.ungrouped')
      const title = typeof workspace.title === 'string' ? workspace.title.trim() : ''
      if (title !== '') return title
      const parts = String(workspace.path ?? '').split(/[\\/]/u).filter(Boolean)
      return parts.at(-1) ?? String(workspace.path ?? '')
    }

    function relativeTime(ms, now, t) {
      if (!Number.isFinite(ms) || ms <= 0) return ''
      const minutes = Math.floor(Math.max(now - ms, 0) / 60_000)
      if (minutes < 1) return t('time.now')
      if (minutes < 60) return t('time.min', { count: minutes })
      const hours = Math.floor(minutes / 60)
      if (hours < 24) return t('time.hour', { count: hours })
      return t('time.day', { count: Math.floor(hours / 24) })
    }

    function duration(ms, t) {
      const minutes = Math.floor(Math.max(ms, 0) / 60_000)
      if (minutes < 1) return t('dur.now')
      if (minutes < 60) return t('dur.min', { count: minutes })
      const hours = Math.floor(minutes / 60)
      return hours < 24 ? t('dur.hour', { count: hours }) : t('dur.day', { count: Math.floor(hours / 24) })
    }

    function absoluteTime(ms) {
      if (!Number.isFinite(ms) || ms <= 0) return undefined
      try { return new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) } catch { return new Date(ms).toISOString() }
    }

    function timeOf(value) {
      const ms = typeof value === 'number' ? value : Date.parse(value ?? '')
      return Number.isFinite(ms) ? ms : 0
    }

    // ---- model ---------------------------------------------------------------

    const STATUS_RANK = { asked: 0, waiting: 1, working: 2, queued: 3, idle: 4, archived: 5, missing: 6 }

    /**
     * Fold the board into sessions, directed pairs (sender → receiver), and per
     * session facts. Replies and requests travel back along their message's pair.
     */
    function buildModel(data, windowMs, now) {
      const workspaces = new Map((data?.workspaces ?? []).map(workspace => [workspace.id, workspace]))
      const sessions = new Map()
      for (const row of data?.sessions ?? []) sessions.set(row.id, { ...row, known: true })
      const ensure = (id, title) => {
        let session = sessions.get(id)
        if (session === undefined) {
          session = { id, title: title ?? null, workspaceId: null, cwd: null, running: false, updatedAt: null, archived: false, known: false }
          sessions.set(id, session)
        } else if ((session.title === null || session.title === '') && title) {
          session.title = title
        }
        return session
      }
      const events = (data?.events ?? []).map(event => ({ ...event, time: timeOf(event.at) }))
      const live = { messages: data?.live?.messages ?? [], requests: data?.live?.requests ?? [] }
      const since = now - windowMs
      const pairs = new Map()
      const pairOf = (from, to) => {
        const key = `${from}>${to}`
        let pair = pairs.get(key)
        if (pair === undefined) {
          pair = { key, from, to, messages: 0, replies: 0, lastAt: 0, last: null, live: [], pending: [] }
          pairs.set(key, pair)
        }
        return pair
      }
      let handoffs = 0
      for (const event of events) {
        ensure(event.from, event.fromTitle)
        ensure(event.to, null)
        if (event.time < since) continue
        const pair = event.kind === 'message' ? pairOf(event.from, event.to) : pairOf(event.to, event.from)
        if (event.kind === 'message') { pair.messages += 1; handoffs += 1 }
        if (event.kind === 'reply') pair.replies += 1
        if (event.time > pair.lastAt) { pair.lastAt = event.time; pair.last = event }
      }
      for (const message of live.messages) {
        ensure(message.from, null)
        ensure(message.to, null)
        const pair = pairOf(message.from, message.to)
        pair.live.push(message)
        pair.lastAt = Math.max(pair.lastAt, timeOf(message.since))
      }
      for (const request of live.requests) {
        ensure(request.from, null)
        ensure(request.to, null)
        pairOf(request.to, request.from).pending.push(request)
      }
      const facts = new Map()
      for (const session of sessions.values()) {
        facts.set(session.id, { out: [], in: [], liveOut: [], liveIn: [], waitsOn: [], askedBy: [], lastHandoff: 0, status: 'idle' })
      }
      for (const pair of pairs.values()) {
        facts.get(pair.from).out.push(pair)
        facts.get(pair.to).in.push(pair)
        for (const id of [pair.from, pair.to]) facts.get(id).lastHandoff = Math.max(facts.get(id).lastHandoff, pair.lastAt)
      }
      for (const message of live.messages) {
        facts.get(message.from).liveOut.push(message)
        facts.get(message.to).liveIn.push(message)
      }
      for (const request of live.requests) {
        facts.get(request.from).waitsOn.push(request)
        facts.get(request.to).askedBy.push(request)
      }
      for (const session of sessions.values()) {
        const fact = facts.get(session.id)
        fact.status = !session.known ? 'missing'
          : session.archived ? 'archived'
            : fact.waitsOn.length > 0 ? 'waiting'
              : fact.askedBy.length > 0 ? 'asked'
                : session.running ? 'working'
                : fact.liveIn.some(message => message.state === 'queued') ? 'queued'
                  : 'idle'
        fact.linked = fact.out.length + fact.in.length > 0
        fact.busy = fact.status !== 'idle' && fact.status !== 'archived' && fact.status !== 'missing' || fact.liveOut.length > 0
      }
      return { sessions, workspaces, pairs: [...pairs.values()], facts, events, handoffs }
    }

    /** The state an arrow shows: the most urgent of its pairs. */
    function edgeState(pairs) {
      if (pairs.some(pair => pair.pending.length > 0)) return 'waiting'
      if (pairs.some(pair => pair.live.some(message => message.state === 'running'))) return 'live'
      if (pairs.some(pair => pair.live.length > 0)) return 'queued'
      return 'idle'
    }

    // ---- map layout ------------------------------------------------------------

    const NODE_W = 184
    const NODE_H = 48
    const ROW_GAP = 12
    const GROUP_GAP = 24
    const MIN_NODE_W = 140
    const MIN_GAP = 96
    const MAX_GAP = 160
    const PAD_X = 14
    const PAD_Y = 14

    /**
     * Lay out the map left to right: each group of connected sessions is a
     * band, and inside it a session sits one column right of the furthest
     * session that sends to it. Rows are ordered to keep arrows short.
     */
    function layoutMap(nodeIds, edges, rank) {
      const succ = new Map(nodeIds.map(id => [id, []]))
      const pred = new Map(nodeIds.map(id => [id, []]))
      const near = new Map(nodeIds.map(id => [id, new Set()]))
      for (const edge of edges) {
        succ.get(edge.src).push(edge.dst)
        pred.get(edge.dst).push(edge.src)
        near.get(edge.src).add(edge.dst)
        near.get(edge.dst).add(edge.src)
      }
      const byRank = (left, right) => rank(left) - rank(right)
      const seen = new Set()
      const groups = []
      for (const start of [...nodeIds].sort(byRank)) {
        if (seen.has(start)) continue
        const members = []
        const queue = [start]
        seen.add(start)
        while (queue.length > 0) {
          const id = queue.shift()
          members.push(id)
          for (const other of near.get(id)) if (!seen.has(other)) { seen.add(other); queue.push(other) }
        }
        groups.push(members)
      }
      const bands = groups.map(members => {
        // Break cycles: an arrow back into the current walk does not set a column.
        const back = new Set()
        const state = new Map()
        const roots = members.filter(id => pred.get(id).length === 0).sort(byRank)
        const visit = id => {
          state.set(id, 'open')
          for (const next of succ.get(id)) {
            if (state.get(next) === 'open') back.add(`${id}>${next}`)
            else if (!state.has(next)) visit(next)
          }
          state.set(id, 'done')
        }
        for (const id of [...roots, ...[...members].sort(byRank)]) if (!state.has(id)) visit(id)
        const column = new Map()
        const depth = id => {
          if (column.has(id)) return column.get(id)
          column.set(id, 0)
          let value = 0
          for (const from of pred.get(id)) if (!back.has(`${from}>${id}`)) value = Math.max(value, depth(from) + 1)
          column.set(id, value)
          return value
        }
        for (const id of members) depth(id)
        const columns = []
        for (const id of members) (columns[column.get(id)] ??= []).push(id)
        for (const list of columns) list.sort(byRank)
        // Order rows by the average row of their neighbours, a few sweeps each way.
        const rowOf = new Map()
        const index = () => columns.forEach(list => list.forEach((id, row) => rowOf.set(id, row)))
        const center = (id, side) => {
          const others = (side === 'left' ? pred : succ).get(id).filter(other => column.get(other) !== column.get(id))
          if (others.length === 0) return rowOf.get(id)
          return others.reduce((sum, other) => sum + rowOf.get(other), 0) / others.length
        }
        index()
        for (let sweep = 0; sweep < 4; sweep++) {
          const side = sweep % 2 === 0 ? 'left' : 'right'
          const order = side === 'left' ? columns.slice(1) : columns.slice(0, -1).reverse()
          for (const list of order) {
            const keys = new Map(list.map(id => [id, center(id, side)]))
            list.sort((left, right) => keys.get(left) - keys.get(right) || byRank(left, right))
            index()
          }
        }
        const rows = Math.max(...columns.map(list => list.length))
        return { columns, column, rows }
      })
      const columnCount = Math.max(1, ...bands.map(band => band.columns.length))
      return { bands, columnCount }
    }

    /** Pixel positions for a layout at a given width. */
    function placeMap(layout, width) {
      const { bands, columnCount } = layout
      // Wide enough: full-size cards with a roomy gap. Narrow: cards shrink first,
      // so arrows keep room for their labels; below that the map scrolls sideways.
      const avail = width - 2 * PAD_X
      let nodeW = NODE_W
      let gap = 0
      if (columnCount > 1) {
        gap = (avail - columnCount * NODE_W) / (columnCount - 1)
        if (gap < MIN_GAP) {
          nodeW = Math.max(MIN_NODE_W, Math.min(NODE_W, (avail - (columnCount - 1) * MIN_GAP) / columnCount))
          gap = MIN_GAP
        }
        gap = Math.min(gap, MAX_GAP)
      }
      const used = columnCount * nodeW + (columnCount - 1) * gap
      const left = Math.max(PAD_X, (width - used) / 2)
      const positions = new Map()
      let top = PAD_Y
      for (const band of bands) {
        const bandHeight = band.rows * NODE_H + (band.rows - 1) * ROW_GAP
        band.columns.forEach((list, columnIndex) => {
          const height = list.length * NODE_H + (list.length - 1) * ROW_GAP
          const offset = (bandHeight - height) / 2
          list.forEach((id, row) => {
            positions.set(id, { x: left + columnIndex * (nodeW + gap), y: top + offset + row * (NODE_H + ROW_GAP), column: columnIndex, w: nodeW })
          })
        })
        top += bandHeight + GROUP_GAP
      }
      const height = Math.max(top - GROUP_GAP + PAD_Y, NODE_H + 2 * PAD_Y)
      return { positions, width: Math.max(width, used + 2 * PAD_X), height, gap }
    }

    /** A curve from the sender's right edge to the receiver's left edge, or back for an arrow against the flow. */
    function edgePath(from, to) {
      const forward = to.column > from.column
      const sx = forward ? from.x + from.w : from.x
      const ex = forward ? to.x : to.x + to.w
      const sy = from.y + NODE_H / 2
      const ey = to.y + NODE_H / 2
      if (forward || to.column < from.column) {
        const bend = Math.max(36, Math.abs(ex - sx) / 2) * (forward ? 1 : -1)
        return { d: `M ${sx} ${sy} C ${sx + bend} ${sy}, ${ex - bend} ${ey}, ${ex} ${ey}`, mx: (sx + ex) / 2, my: (sy + ey) / 2 }
      }
      // Same column: loop out to the right.
      const x = from.x + from.w
      const reach = x + 56
      return { d: `M ${x} ${sy} C ${reach} ${sy}, ${reach} ${ey}, ${x} ${ey}`, mx: reach - 14, my: (sy + ey) / 2 }
    }


    // ---- icons -----------------------------------------------------------------

    function Icon({ d, size = 14, children, className, ...rest }) {
      return h('svg', { className: `shb-icon${className ? ` ${className}` : ''}`, width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, ...rest },
        d ? h('path', { d }) : null, children)
    }
    const RefreshIcon = () => h(Icon, { size: 14, d: 'M20 11a8 8 0 0 0-14.6-4.5M4 4v4h4M4 13a8 8 0 0 0 14.6 4.5M20 20v-4h-4' })
    const TreeIcon = () => h(Icon, { size: 14, d: 'M5 4v14a2 2 0 0 0 2 2h3M5 10h5M14 8h6M14 13h6M14 18h6' })
    const MapIcon = () => h(Icon, { size: 14 }, h('rect', { x: 2.5, y: 9, width: 6, height: 6, rx: 1.5 }), h('rect', { x: 15.5, y: 3.5, width: 6, height: 6, rx: 1.5 }), h('rect', { x: 15.5, y: 14.5, width: 6, height: 6, rx: 1.5 }), h('path', { d: 'M8.5 12h2a2 2 0 0 0 2-2V8.5a2 2 0 0 1 2-2h1M10.5 12a2 2 0 0 1 2 2v1.5a2 2 0 0 0 2 2h1' }))
    const BackIcon = () => h(Icon, { size: 14, d: 'M15 6l-6 6 6 6' })
    const OutIcon = () => h(Icon, { size: 12, d: 'M5 12h13m-5-5 5 5-5 5' })
    const InIcon = () => h(Icon, { size: 12, d: 'M19 12H6m5-5-5 5 5 5' })
    const ReplyIcon = () => h(Icon, { size: 12, d: 'M10 8 5 13l5 5M5 13h9a5 5 0 0 0 5-5V6' })
    const AskIcon = () => h(Icon, { size: 12 }, h('circle', { cx: 12, cy: 12, r: 9 }), h('path', { d: 'M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5v.2M12 17h.01' }))
    const CopyIcon = () => h(Icon, { size: 12 }, h('rect', { x: 8, y: 8, width: 12, height: 12, rx: 2 }), h('path', { d: 'M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2' }))
    const OpenIcon = () => h(Icon, { size: 13, d: 'M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4' })

    /** Tab glyph: one session handing work to two others, in the theme's accent. */
    function TabGlyph(size) {
      const s = typeof size === 'number' ? size : 14
      return h('span', { className: 'shb-tab-glyph' },
        h('svg', { width: s, height: s, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
          h('rect', { x: 2.5, y: 9, width: 7, height: 6, rx: 1.6 }),
          h('rect', { x: 14.5, y: 3.5, width: 7, height: 6, rx: 1.6 }),
          h('rect', { x: 14.5, y: 14.5, width: 7, height: 6, rx: 1.6 }),
          h('path', { d: 'M9.5 12h1.5a2 2 0 0 0 2-2V8.5a2 2 0 0 1 1.5-1.9M11 12a2 2 0 0 1 2 2v1.5a2 2 0 0 0 1.5 1.9' })))
    }

    /** Status mark: a turning ring while working, amber while waiting for an answer. */
    function StatusDot({ status }) {
      return h('span', { className: 'shb-dot', 'data-status': status, 'aria-hidden': true },
        status === 'working'
          ? h('svg', { width: 10, height: 10, viewBox: '0 0 16 16' },
            h('circle', { cx: 8, cy: 8, r: 6, fill: 'none', strokeWidth: 2.4, className: 'shb-ring-track' }),
            h('circle', { cx: 8, cy: 8, r: 6, fill: 'none', strokeWidth: 2.4, strokeLinecap: 'round', strokeDasharray: '12 26', className: 'shb-ring-arc' }))
          : null)
    }

    // ---- small parts -----------------------------------------------------------

    function Name({ id, model, t, onSelect }) {
      const name = sessionName(model.sessions.get(id) ?? { id }, t)
      return h('button', { type: 'button', className: 'shb-name', title: name, onClick: () => onSelect(id) }, name)
    }

    /** Put sentence parts around one clickable session name: "Sent work to {name}". */
    function Sentence({ text, children }) {
      const [before, after] = String(text).split('\u0000')
      return h(React.Fragment, null, before, children, after ?? '')
    }

    function requestText(request, t) {
      return request.kind === 'approval' ? t('now.approval', { tool: request.tool || '?' }) : request.question
    }

    /** What a handoff shows beside the receiving session: its state, else how many messages. */
    function edgeLabel(state, messages, t, short = false) {
      if (state === 'waiting') return t(short ? 'edge.waitingShort' : 'edge.waiting')
      if (state === 'live') return t('edge.working')
      if (state === 'queued') return t('edge.queued')
      return plural(t, 'edge.messages', messages)
    }

    function edgeTip(pairs, model, t, now) {
      const lines = pairs.map(pair => t('edge.tip', {
        from: sessionName(model.sessions.get(pair.from), t),
        to: sessionName(model.sessions.get(pair.to), t),
        messages: [plural(t, 'edge.messages', pair.messages), ...(pair.replies > 0 ? [plural(t, 'edge.replies', pair.replies)] : [])].join(' · '),
      }))
      const lastAt = Math.max(0, ...pairs.map(pair => pair.lastAt))
      if (lastAt > 0) lines.push(t('edge.tipLast', { when: relativeTime(lastAt, now, t) }))
      return lines.join('\n')
    }

    /** The second line of a session row: workspace, then what it is doing or when it was last active. */
    function rowMeta(session, fact, model, t, now, short = false) {
      const workspace = workspaceName(model.workspaces.get(session.workspaceId), t)
      let state
      if (fact.status === 'idle') {
        const updated = timeOf(session.updatedAt)
        state = updated > 0 ? t('row.active', { when: relativeTime(updated, now, t) }) : t('status.idle')
      } else {
        state = t(`${short ? 'short' : 'status'}.${fact.status}`)
      }
      return `${state} · ${workspace}`
    }

    // ---- handoff tree ------------------------------------------------------------

    /**
     * Senders on top, the sessions they handed work to nested beneath. A session
     * reached a second time (two senders, or a cycle) is listed again as a short
     * "shown above" row instead of repeating its subtree.
     */
    function buildTree(model, scope, rank) {
      const pairs = model.pairs.filter(pair => scope.has(pair.from) || scope.has(pair.to))
      const out = new Map()
      const incoming = new Map()
      const members = new Set()
      for (const pair of pairs) {
        members.add(pair.from)
        members.add(pair.to)
        if (!out.has(pair.from)) out.set(pair.from, [])
        out.get(pair.from).push(pair)
        incoming.set(pair.to, (incoming.get(pair.to) ?? 0) + 1)
      }
      const byRank = (left, right) => rank(left) - rank(right)
      const placed = new Set()
      const grow = (id, pair, ancestors) => {
        const node = { id, pair, children: [], repeat: placed.has(id) || ancestors.has(id) }
        placed.add(id)
        if (node.repeat) return node
        const next = new Set(ancestors).add(id)
        node.children = [...(out.get(id) ?? [])]
          .sort((left, right) => rank(left.to) - rank(right.to) || right.lastAt - left.lastAt)
          .map(child => grow(child.to, child, next))
        return node
      }
      const trees = []
      for (const id of [...members].filter(id => !incoming.has(id)).sort(byRank)) trees.push(grow(id, null, new Set()))
      // A loop has no session without a sender: start it at its busiest member.
      for (const id of [...members].sort(byRank)) if (!placed.has(id)) trees.push(grow(id, null, new Set()))
      const best = node => Math.min(rank(node.id), ...node.children.map(best))
      trees.sort((left, right) => best(left) - best(right))
      const alone = [...scope].filter(id => !members.has(id)).sort(byRank)
      return { trees, alone }
    }

    function TreeRow({ node, depth, model, t, now, currentId, onSelect, onOpen, last }) {
      const session = model.sessions.get(node.id)
      const fact = model.facts.get(node.id)
      const name = sessionName(session, t)
      const pair = node.pair
      const state = pair === null ? null : edgeState([pair])
      const meta = node.repeat ? t('row.repeat') : rowMeta(session, fact, model, t, now)
      const chip = pair === null ? null : edgeLabel(state, pair.messages, t)
      const canOpen = session.known && !session.archived && node.id !== currentId
      const row = h('div', {
        className: 'shb-row',
        'data-id': node.id,
        'data-status': fact.status,
        'data-current': node.id === currentId ? 'true' : undefined,
        'data-repeat': node.repeat ? 'true' : undefined,
      },
      h('button', {
        type: 'button',
        className: 'shb-row-select',
        title: canOpen ? t('row.open') : undefined,
        'aria-label': [t('select', { name }), meta, chip].filter(Boolean).join(', '),
        onClick: () => onSelect(node.id),
        onDoubleClick: () => { if (canOpen) onOpen(node.id) },
      },
      h(StatusDot, { status: fact.status }),
      h('span', { className: 'shb-row-main' },
        h('span', { className: 'shb-row-title' },
          h('span', { className: 'shb-row-name' }, name),
          node.id === currentId ? h('span', { className: 'shb-tag', 'data-tone': 'current' }, t('row.current')) : null),
        h('span', { className: 'shb-row-meta' }, meta)),
      chip === null ? null : h('span', { className: 'shb-edge-chip', 'data-state': state, title: edgeTip([pair], model, t, now) },
        state === 'idle' ? null : h('span', { className: 'shb-pulse', 'aria-hidden': true }),
        h('span', { className: 'shb-chip-text' }, chip))),
      canOpen ? h('button', { type: 'button', className: 'shb-icon-button shb-row-open', 'aria-label': `${t('row.openAction')}: ${name}`, title: t('row.openAction'), onClick: () => onOpen(node.id) }, h(OpenIcon)) : null)
      return h('li', { className: depth > 0 ? `shb-branch${last ? ' shb-branch-last' : ''}` : 'shb-root-item' },
        row,
        node.children.length > 0
          ? h('ul', { className: 'shb-kids' }, node.children.map((child, index) => h(TreeRow, {
            key: `${child.id}:${index}`, node: child, depth: depth + 1, model, t, now, currentId, onSelect, onOpen, last: index === node.children.length - 1,
          })))
          : null)
    }

    function TreeView({ model, scope, rank, t, now, currentId, onSelect, onOpen }) {
      const { trees, alone } = useMemo(() => buildTree(model, scope, rank), [model, scope, rank])
      return h('div', { className: 'shb-tree' },
        trees.length > 0 ? h('div', { className: 'shb-section-label' }, t('section.links')) : null,
        trees.length > 0 ? h('ul', { className: 'shb-list' }, trees.map(node => h(TreeRow, { key: node.id, node, depth: 0, model, t, now, currentId, onSelect, onOpen }))) : null,
        alone.length > 0 ? h('div', { className: 'shb-section-label' }, t('section.alone')) : null,
        alone.length > 0 ? h('ul', { className: 'shb-list' }, alone.map(id => h(TreeRow, { key: id, node: { id, pair: null, children: [], repeat: false }, depth: 0, model, t, now, currentId, onSelect, onOpen }))) : null)
    }

    // ---- handoff map -------------------------------------------------------------

    const MIN_SCALE = 0.62

    function MapView({ model, scope, rank, t, now, currentId, onSelect, onOpen }) {
      const box = useRef(null)
      const [width, setWidth] = useState(360)
      const [hoverId, setHoverId] = useState(null)
      useLayoutEffect(() => {
        const element = box.current
        if (element === null) return undefined
        const measure = () => setWidth(element.clientWidth || 360)
        measure()
        const observer = new ResizeObserver(measure)
        observer.observe(element)
        return () => observer.disconnect()
      }, [])
      const nodeIds = useMemo(() => {
        const ids = new Set()
        for (const pair of model.pairs) {
          if (!scope.has(pair.from) && !scope.has(pair.to)) continue
          ids.add(pair.from)
          ids.add(pair.to)
        }
        return [...ids]
      }, [model, scope])
      const edges = useMemo(() => {
        const ids = new Set(nodeIds)
        const merged = new Map()
        for (const pair of model.pairs) {
          if (!ids.has(pair.from) || !ids.has(pair.to)) continue
          const key = [pair.from, pair.to].sort().join('|')
          const edge = merged.get(key) ?? { key, pairs: [] }
          edge.pairs.push(pair)
          merged.set(key, edge)
        }
        return [...merged.values()].map(edge => {
          // The busier direction sets the flow; the other gets an arrow head at the start.
          const main = [...edge.pairs].sort((left, right) => (right.messages + right.live.length) - (left.messages + left.live.length) || right.lastAt - left.lastAt)[0]
          return { ...edge, src: main.from, dst: main.to, both: edge.pairs.length > 1, state: edgeState(edge.pairs) }
        })
      }, [model, nodeIds])
      const layout = useMemo(() => layoutMap(nodeIds, edges, rank), [nodeIds, edges, rank])
      const placed = useMemo(() => placeMap(layout, width), [layout, width])
      const scale = placed.width > width ? Math.max(MIN_SCALE, width / placed.width) : 1
      const focus = hoverId
      const touching = edge => focus !== null && (edge.src === focus || edge.dst === focus)
      const neighbours = new Set(focus === null ? [] : [focus, ...edges.filter(touching).flatMap(edge => [edge.src, edge.dst])])

      return h('div', { className: 'shb-map-wrap' },
        h('div', { className: 'shb-map-scroll', ref: box },
          h('div', { className: 'shb-map-sizer', style: { width: placed.width * scale, height: placed.height * scale } }, h('div', {
            className: 'shb-map',
            role: 'group',
            'aria-label': t('map.label'),
            style: { width: placed.width, height: placed.height, transform: scale === 1 ? undefined : `scale(${scale})` },
          },
          h('svg', { className: 'shb-map-edges', width: placed.width, height: placed.height, 'aria-hidden': true },
            h('defs', null, ['idle', 'live', 'queued', 'waiting'].map(state => h('marker', {
              key: state, id: `shb-arrow-${state}`, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse', markerUnits: 'userSpaceOnUse',
            }, h('path', { d: 'M0 0 L10 5 L0 10 z', className: 'shb-arrow', 'data-state': state })))),
            edges.map(edge => {
              const from = placed.positions.get(edge.src)
              const to = placed.positions.get(edge.dst)
              if (from === undefined || to === undefined) return null
              return h('path', {
                key: edge.key,
                d: edgePath(from, to).d,
                className: 'shb-edge',
                'data-state': edge.state,
                'data-dim': focus !== null && !touching(edge) ? 'true' : undefined,
                markerEnd: `url(#shb-arrow-${edge.state})`,
                markerStart: edge.both ? `url(#shb-arrow-${edge.state})` : undefined,
              })
            })),
          edges.map(edge => {
            const from = placed.positions.get(edge.src)
            const to = placed.positions.get(edge.dst)
            if (from === undefined || to === undefined) return null
            const { mx, my } = edgePath(from, to)
            const messages = edge.pairs.reduce((sum, pair) => sum + pair.messages, 0)
            return h('span', {
              key: edge.key,
              className: 'shb-edge-chip shb-edge-float',
              'data-state': edge.state,
              'data-dim': focus !== null && !touching(edge) ? 'true' : undefined,
              style: { left: mx, top: my, maxWidth: Math.max(placed.gap - 12, 84) },
              title: edgeTip(edge.pairs, model, t, now),
            }, edge.state === 'idle' ? null : h('span', { className: 'shb-pulse', 'aria-hidden': true }), h('span', { className: 'shb-chip-text' }, edgeLabel(edge.state, messages, t, true)))
          }),
          [...nodeIds].sort((left, right) => {
            const a = placed.positions.get(left)
            const b = placed.positions.get(right)
            return (a?.x ?? 0) - (b?.x ?? 0) || (a?.y ?? 0) - (b?.y ?? 0)
          }).map(id => {
            const position = placed.positions.get(id)
            if (position === undefined) return null
            const session = model.sessions.get(id)
            const fact = model.facts.get(id)
            const name = sessionName(session, t)
            return h('button', {
              key: id,
              type: 'button',
              className: 'shb-node',
              'data-status': fact.status,
              'data-current': id === currentId ? 'true' : undefined,
              'data-dim': focus !== null && !neighbours.has(id) ? 'true' : undefined,
              style: { left: position.x, top: position.y, width: position.w, height: NODE_H },
              title: `${name}\n${t('row.open')}`,
              'aria-label': t('select', { name }),
              onClick: () => onSelect(id),
              onDoubleClick: () => onOpen(id),
              onMouseEnter: () => setHoverId(id),
              onMouseLeave: () => setHoverId(null),
              onFocus: () => setHoverId(id),
              onBlur: () => setHoverId(null),
            },
            h('span', { className: 'shb-node-top' }, h(StatusDot, { status: fact.status }), h('span', { className: 'shb-node-title' }, name)),
            h('span', { className: 'shb-node-sub' }, rowMeta(session, fact, model, t, now, true)))
          })))),
        h('div', { className: 'shb-legend', 'aria-hidden': true },
          h('span', null, h('svg', { width: 18, height: 8 }, h('path', { d: 'M1 4h12', className: 'shb-legend-line' }), h('path', { d: 'M11 1l4 3-4 3', className: 'shb-legend-line' })), t('map.legend.sent')),
          h('span', null, h('svg', { width: 18, height: 8 }, h('path', { d: 'M1 4h16', className: 'shb-legend-line', 'data-state': 'live' })), t('map.legend.live')),
          h('span', null, h('svg', { width: 18, height: 8 }, h('path', { d: 'M1 4h16', className: 'shb-legend-line', 'data-state': 'waiting' })), t('map.legend.waiting'))))
    }

    // ---- detail ------------------------------------------------------------------

    function Section({ title, children }) {
      return h('section', { className: 'shb-section' }, h('h3', null, title), children)
    }

    function Detail({ id, model, t, now, windowKey, currentId, onSelect, onOpen, onBack }) {
      const session = model.sessions.get(id)
      const fact = model.facts.get(id)
      const backRef = useRef(null)
      const [copied, setCopied] = useState(false)
      useEffect(() => {
        setCopied(false)
        backRef.current?.focus()
      }, [id])
      if (session === undefined || fact === undefined) return null
      const name = sessionName(session, t)
      const workspace = model.workspaces.get(session.workspaceId)
      const canOpen = session.known && !session.archived && id !== currentId
      const updated = timeOf(session.updatedAt)
      const say = (key, other) => h(Sentence, { text: t(key, { name: '\u0000' }) }, h(Name, { id: other, model, t, onSelect }))

      const nowItems = [
        ...fact.waitsOn.map(request => ({ key: `w${request.requestId}`, tone: 'waiting', title: say('now.waitingOn', request.to), body: requestText(request, t), at: timeOf(request.askedAt) })),
        ...fact.askedBy.map(request => ({ key: `a${request.requestId}`, tone: 'waiting', title: say('now.askedBy', request.from), body: requestText(request, t), at: timeOf(request.askedAt) })),
        ...fact.liveIn.map(message => ({ key: `i${message.messageId}`, tone: message.state === 'running' ? 'live' : 'queued', title: say(message.state === 'running' ? 'now.workingFor' : 'now.queuedFrom', message.from), body: message.preview, at: timeOf(message.since) })),
        ...fact.liveOut.map(message => ({ key: `o${message.messageId}`, tone: message.state === 'running' ? 'live' : 'queued', title: say(message.state === 'running' ? 'now.handedTo' : 'now.queuedTo', message.to), body: message.preview, at: timeOf(message.since) })),
      ]
      const links = [
        ...fact.out.map(pair => ({ key: `o${pair.to}`, other: pair.to, dir: 'out', pair })),
        ...fact.in.map(pair => ({ key: `i${pair.from}`, other: pair.from, dir: 'in', pair })),
      ].sort((left, right) => right.pair.lastAt - left.pair.lastAt)
      const history = model.events.filter(event => event.from === id || event.to === id)
      const shown = history.slice(0, HISTORY_LIMIT)

      return h('div', { className: 'shb-detail' },
        h('div', { className: 'shb-detail-bar' },
          h('button', { type: 'button', className: 'shb-back', ref: backRef, onClick: onBack }, h(BackIcon), t('detail.back'))),
        h('div', { className: 'shb-detail-body' },
          h('div', { className: 'shb-detail-head' },
            h('span', { className: 'shb-status', 'data-status': fact.status }, h(StatusDot, { status: fact.status }), t(`status.${fact.status}`)),
            id === currentId ? h('span', { className: 'shb-tag', 'data-tone': 'current' }, t('row.current')) : null),
          h('h2', { className: 'shb-detail-title' }, name),
          id === currentId ? null : h('button', { type: 'button', className: 'shb-primary', disabled: !canOpen, title: canOpen ? undefined : t('detail.openDisabled'), onClick: () => onOpen(id) }, h(OpenIcon), t('detail.open')),
          h('dl', { className: 'shb-facts' },
            h('dt', null, t('detail.workspace')),
            h('dd', null, h('span', null, workspaceName(workspace, t)), workspace?.path || session.cwd ? h('span', { className: 'shb-mono shb-faint' }, workspace?.path ?? session.cwd) : null),
            h('dt', null, t('detail.id')),
            h('dd', { className: 'shb-id-row' },
              h('span', { className: 'shb-mono' }, id),
              h('button', {
                type: 'button',
                className: 'shb-link',
                onClick: () => { void navigator.clipboard?.writeText(id).then(() => setCopied(true), () => {}) },
              }, h(CopyIcon), copied ? t('detail.copied') : t('detail.copyId'))),
            updated > 0 ? h('dt', null, t('detail.updated')) : null,
            updated > 0 ? h('dd', { title: absoluteTime(updated) }, relativeTime(updated, now, t)) : null),
          h(Section, { title: t('detail.now') },
            nowItems.length === 0
              ? h('p', { className: 'shb-faint' }, t('detail.nothingNow'))
              : h('ul', { className: 'shb-now' }, nowItems.map(item => h('li', { key: item.key, 'data-tone': item.tone },
                h('div', { className: 'shb-now-title' }, item.title),
                item.body ? h('div', { className: 'shb-quote' }, item.body) : null,
                item.at > 0 ? h('div', { className: 'shb-faint', title: absoluteTime(item.at) }, t('now.since', { duration: duration(now - item.at, t) })) : null)))),
          h(Section, { title: t('detail.links') },
            links.length === 0
              ? h('p', { className: 'shb-faint' }, t('detail.linksEmpty', { window: t(`window.${windowKey}`) }))
              : h('ul', { className: 'shb-links' }, links.map(link => {
                const { pair } = link
                const state = edgeState([pair])
                const parts = [t(link.dir === 'out' ? 'link.out' : 'link.in', { messages: plural(t, 'edge.messages', pair.messages) })]
                if (pair.replies > 0) parts.push(t('link.answered', { count: pair.replies }))
                if (state !== 'idle') parts.push(edgeLabel(state, 0, t))
                return h('li', { key: link.key },
                  h('span', { className: 'shb-link-dir', 'data-state': state }, link.dir === 'out' ? h(OutIcon) : h(InIcon)),
                  h('div', { className: 'shb-link-main' },
                    h(Name, { id: link.other, model, t, onSelect }),
                    h('span', { className: 'shb-faint' }, parts.join(' · '))),
                  pair.lastAt > 0 ? h('span', { className: 'shb-faint shb-link-time', title: absoluteTime(pair.lastAt) }, relativeTime(pair.lastAt, now, t)) : null)
              }))),
          h(Section, { title: t('detail.history') },
            history.length === 0
              ? h('p', { className: 'shb-faint' }, t('detail.historyEmpty'))
              : h(React.Fragment, null,
                h('ol', { className: 'shb-history' }, shown.map(event => {
                  const outgoing = event.from === id
                  const other = outgoing ? event.to : event.from
                  const key = event.kind === 'message' ? (outgoing ? 'history.sent' : 'history.received')
                    : event.kind === 'reply' ? (outgoing ? 'history.replyOut' : 'history.replyIn')
                      : (outgoing ? 'history.requestOut' : 'history.requestIn')
                  const icon = event.kind === 'message' ? (outgoing ? h(OutIcon) : h(InIcon)) : event.kind === 'reply' ? h(ReplyIcon) : h(AskIcon)
                  const status = event.kind === 'reply' && event.status ? event.status : null
                  return h('li', { key: event.id, 'data-kind': event.kind },
                    h('span', { className: 'shb-history-icon' }, icon),
                    h('div', { className: 'shb-history-main' },
                      h('div', { className: 'shb-history-head' },
                        h('span', { className: 'shb-history-title' }, say(key, other)),
                        status ? h('span', { className: 'shb-tag', 'data-status': status }, KNOWN_STATUS.has(status) ? t(`history.status.${status}`) : status) : null,
                        h('span', { className: 'shb-faint shb-history-time', title: absoluteTime(event.time) }, relativeTime(event.time, now, t))),
                      event.preview ? h('div', { className: 'shb-quote' }, event.preview) : null,
                      event.re && event.kind !== 'message' ? h('div', { className: 'shb-faint shb-clamp' }, t('history.re', { text: event.re })) : null))
                })),
                history.length > shown.length ? h('p', { className: 'shb-faint' }, t('detail.historyMore', { count: shown.length })) : null))))
    }

    // ---- the tab -----------------------------------------------------------------

    function readView() {
      try { return window.localStorage.getItem(VIEW_KEY) === 'map' ? 'map' : 'tree' } catch { return 'tree' }
    }

    function makeTab(ctx, t) {
      const openSession = id => {
        try { ctx.get('uiWorkspace')?.openSession(id) } catch { /* not available in this shell */ }
      }
      return function SessionsTab({ currentId, visible }) {
        const board = useBoard(visible !== false)
        const now = useNow()
        const [filter, setFilter] = useState('working')
        const [windowKey, setWindowKey] = useState('week')
        const [view, setViewState] = useState(readView)
        const [selectedId, setSelectedId] = useState(null)
        const [spinning, setSpinning] = useState(false)
        const setView = next => {
          setViewState(next)
          try { window.localStorage.setItem(VIEW_KEY, next) } catch { /* private mode */ }
        }
        const model = useMemo(() => buildModel(board.data, WINDOWS[windowKey], Date.now()), [board.data, windowKey])
        const rank = useCallback(id => {
          const fact = model.facts.get(id)
          return (STATUS_RANK[fact?.status] ?? 9) * 1e13 - Math.max(fact?.lastHandoff ?? 0, timeOf(model.sessions.get(id)?.updatedAt))
        }, [model])

        const counts = useMemo(() => {
          const result = { working: 0, waiting: 0, linked: 0, all: 0 }
          for (const session of model.sessions.values()) {
            if (!session.known) continue
            const fact = model.facts.get(session.id)
            if (!session.archived) result.all += 1
            if (fact.busy) result.working += 1
            if (fact.linked) result.linked += 1
          }
          result.waiting = board.data?.live?.requests?.length ?? 0
          return result
        }, [model, board.data])

        const scope = useMemo(() => new Set([...model.sessions.values()].filter(session => {
          if (!session.known) return false
          const fact = model.facts.get(session.id)
          if (filter === 'working') return fact.busy
          if (filter === 'linked') return fact.linked
          return !session.archived
        }).map(session => session.id)), [model, filter])

        useEffect(() => {
          if (selectedId !== null && board.data !== null && !model.sessions.has(selectedId)) setSelectedId(null)
        }, [model, selectedId, board.data])

        const rootRef = useRef(null)
        const returnTo = useRef(null)
        const select = useCallback(id => {
          setSelectedId(current => {
            if (current === null) returnTo.current = id
            return id
          })
        }, [])
        const back = useCallback(() => setSelectedId(null), [])
        useEffect(() => {
          if (selectedId !== null || returnTo.current === null) return
          const id = returnTo.current
          returnTo.current = null
          const target = [...(rootRef.current?.querySelectorAll('.shb-row') ?? [])].find(element => element.dataset.id === id)
          target?.querySelector('.shb-row-select')?.focus()
        }, [selectedId])
        const onKeyDown = event => {
          if (event.key !== 'Escape' || event.defaultPrevented || selectedId === null) return
          event.preventDefault()
          back()
        }
        const firstLoad = board.data === null
        const scan = board.data?.scan
        const windowLabel = t(`window.${windowKey}`)
        const subject = firstLoad ? ''
          : [counts.working > 0 ? plural(t, 'head.working', counts.working) : t('head.none'), counts.waiting > 0 ? plural(t, 'head.waiting', counts.waiting) : null].filter(Boolean).join(' · ')

        const header = h('div', { className: 'shb-header' },
          h('div', { className: 'shb-heading' },
            h('span', { className: 'shb-title' }, t('title')),
            subject ? h('span', { className: 'shb-sep' }, '·') : null,
            subject ? h('span', { className: 'shb-subject', 'data-tone': counts.waiting > 0 ? 'waiting' : counts.working > 0 ? 'live' : undefined }, subject) : null),
          firstLoad ? null : h('span', { className: 'shb-count' }, plural(t, 'head.count', counts.all)),
          h('div', { className: 'shb-switch', role: 'group' },
            h('button', { type: 'button', className: 'shb-icon-button', 'aria-pressed': view === 'tree', 'aria-label': t('view.tree'), title: t('view.tree'), onClick: () => setView('tree') }, h(TreeIcon)),
            h('button', { type: 'button', className: 'shb-icon-button', 'aria-pressed': view === 'map', 'aria-label': t('view.map'), title: t('view.map'), onClick: () => setView('map') }, h(MapIcon))),
          h('button', {
            type: 'button',
            className: 'shb-icon-button',
            'aria-label': t('refresh'),
            title: t('refresh'),
            'data-spin': spinning ? 'true' : undefined,
            onClick: () => {
              setSpinning(true)
              void board.reload().finally(() => setSpinning(false))
            },
          }, h(RefreshIcon)))

        if (selectedId !== null && model.sessions.has(selectedId)) {
          return h('div', { className: 'shb-root', ref: rootRef, onKeyDown }, header,
            h(Detail, { id: selectedId, model, t, now, windowKey, currentId, onSelect: select, onOpen: openSession, onBack: back }))
        }

        const toolbar = h('div', { className: 'shb-toolbar' },
          h('div', { className: 'shb-filters', role: 'group', 'aria-label': t('filter.label') },
            ['working', 'linked', 'all'].map(value => h('button', {
              key: value,
              type: 'button',
              className: 'shb-filter',
              'aria-pressed': filter === value,
              onClick: () => setFilter(value),
            }, t(`filter.${value}`), firstLoad ? null : h('span', { className: 'shb-filter-count' }, counts[value])))),
          h('div', { className: 'shb-segment', role: 'group', 'aria-label': t('window.label'), title: `${t('window.label')}: ${windowLabel}` },
            Object.keys(WINDOWS).map(key => h('button', {
              key,
              type: 'button',
              'aria-pressed': windowKey === key,
              'aria-label': t(`window.${key}`),
              onClick: () => setWindowKey(key),
            }, t(`window.${key}.short`)))))

        let body
        if (firstLoad) {
          body = board.error === null ? h('div', { className: 'shb-empty', role: 'status' }, t('loading')) : null
        } else if (scope.size === 0) {
          body = h('div', { className: 'shb-empty' },
            h('p', null, filter === 'working' ? t('empty.working') : filter === 'linked' ? t('empty.linked', { window: windowLabel }) : t('empty.all')),
            filter === 'linked' || (filter === 'working' && counts.linked === 0) ? h('p', { className: 'shb-empty-hint' }, t('empty.hint')) : null,
            filter === 'working' && counts.all > 0 ? h('button', { type: 'button', className: 'shb-outline', onClick: () => setFilter('all') }, t('empty.showAll')) : null)
        } else if (view === 'map') {
          const linked = [...scope].some(id => model.facts.get(id).linked)
          body = linked
            ? h(MapView, { model, scope, rank, t, now, currentId, onSelect: select, onOpen: openSession })
            : h('div', { className: 'shb-empty' }, h('p', null, t('empty.linked', { window: windowLabel })), h('p', { className: 'shb-empty-hint' }, t('empty.hint')))
          if (linked) body = h(React.Fragment, null, body, h(TreeView, { model, scope: new Set([...scope].filter(id => !model.facts.get(id).linked)), rank, t, now, currentId, onSelect: select, onOpen: openSession }))
        } else {
          body = h(TreeView, { model, scope, rank, t, now, currentId, onSelect: select, onOpen: openSession })
        }

        return h('div', { className: 'shb-root', ref: rootRef },
          header,
          toolbar,
          board.error !== null
            ? h('div', { className: 'shb-banner', 'data-tone': 'error', role: 'alert' },
              h('span', null, t('error.load', { message: board.error })),
              h('button', { type: 'button', className: 'shb-outline', onClick: () => { void board.reload() } }, t('retry')))
            : null,
          scan?.state === 'reading' ? h('div', { className: 'shb-banner', role: 'status' }, t('scan.reading', { done: scan.done, total: scan.total })) : null,
          scan?.state === 'unavailable' ? h('div', { className: 'shb-banner' }, t('scan.unavailable')) : null,
          h('div', { className: 'shb-body' }, body))
      }
    }

    // ---- styles ------------------------------------------------------------------
    // Better Sidebar's Tasks language: 12px body, 11px meta, 28px controls,
    // l1/l2 hairlines, no shadow in flow, one accent (business-primary), amber
    // only for a handoff that waits for an answer.

    const CSS = `
.shb-root{--shb-live:var(--dsw-alias-state-business-primary,var(--dsw-alias-brand-primary,#3b82f6));--shb-warn:var(--dsw-alias-state-warn-primary,#d99a06);--shb-l1:var(--dsw-alias-border-l1,rgba(127,127,127,.12));--shb-l2:var(--dsw-alias-border-l2,rgba(127,127,127,.2));flex:1;min-height:0;height:100%;display:flex;flex-direction:column;color:var(--dsw-alias-label-primary,inherit);font:var(--dsw-font-xxs-12,400 12px/18px system-ui);-webkit-font-smoothing:antialiased;container-type:inline-size;container-name:shb}
.shb-root *,.shb-root *::before,.shb-root *::after{box-sizing:border-box}
.shb-root button{font:inherit;color:inherit}
.shb-root :focus-visible{outline:2px solid var(--dsw-alias-interactive-bg-hover-accent,var(--shb-live));outline-offset:-1px}
.shb-icon{flex:none;display:block}
.shb-tab-glyph{display:inline-flex;color:var(--dsw-alias-brand-primary,var(--dsw-alias-label-primary))}
.shb-faint{margin:0;color:var(--dsw-alias-label-tertiary,inherit);font:var(--dsw-font-xxxs-11,400 11px/16px system-ui)}
.shb-mono{font-family:var(--ds-font-family-code,ui-monospace,monospace);font-size:11px;overflow-wrap:anywhere}

/* header: the Tasks page row */
.shb-header{flex:none;display:flex;align-items:center;gap:6px;height:36px;padding:0 6px 0 12px;border-bottom:1px solid var(--shb-l1)}
.shb-heading{flex:1;min-width:0;display:flex;align-items:baseline;gap:5px;overflow:hidden}
.shb-title{flex:none;font:var(--dsw-font-xxs-strong-12,600 12px/18px system-ui);white-space:nowrap}
.shb-sep{flex:none;color:var(--dsw-alias-label-tertiary,inherit)}
.shb-subject{flex:1;min-width:0;color:var(--dsw-alias-label-tertiary,inherit);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.shb-subject[data-tone="live"]{color:var(--shb-live)}
.shb-subject[data-tone="waiting"]{color:var(--dsw-alias-state-warn-label,var(--shb-warn))}
.shb-count{flex:none;font-family:var(--ds-font-family-code,monospace);font-size:10px;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary,inherit);white-space:nowrap}
.shb-switch{flex:none;display:inline-flex;gap:1px;padding:1px;border:1px solid var(--shb-l2);border-radius:6px}
.shb-switch .shb-icon-button{width:24px;height:22px;border-radius:4px}
.shb-switch .shb-icon-button[aria-pressed="true"]{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12));color:var(--dsw-alias-label-primary,inherit)}
.shb-icon-button{flex:none;display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary,inherit);cursor:pointer}
.shb-icon-button:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1));color:var(--dsw-alias-label-primary,inherit)}
.shb-icon-button[data-spin="true"] svg{animation:shb-spin .9s linear infinite}

/* toolbar: filters and the handoff window */
.shb-toolbar{flex:none;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px;padding:8px 10px 4px}
.shb-filters{display:flex;flex-wrap:wrap;gap:2px}
.shb-filter{display:inline-flex;align-items:center;gap:5px;height:24px;padding:0 8px;border:0;border-radius:12px;background:transparent;color:var(--dsw-alias-label-tertiary,inherit);white-space:nowrap;cursor:pointer}
.shb-filter:hover{color:var(--dsw-alias-label-secondary,inherit)}
.shb-filter[aria-pressed="true"]{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1));color:var(--dsw-alias-label-primary,inherit)}
.shb-filter-count{font-size:10px;font-family:var(--ds-font-family-code,monospace);color:var(--dsw-alias-label-tertiary,inherit);font-variant-numeric:tabular-nums}
.shb-segment{display:inline-flex;gap:1px;padding:1px;border:1px solid var(--shb-l2);border-radius:6px}
.shb-segment button{border:0;background:transparent;padding:0 6px;height:20px;border-radius:4px;font:var(--dsw-font-xxxs-11,400 11px/16px system-ui);color:var(--dsw-alias-label-tertiary,inherit);cursor:pointer;white-space:nowrap}
.shb-segment button[aria-pressed="true"]{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12));color:var(--dsw-alias-label-primary,inherit)}
.shb-banner{flex:none;display:flex;align-items:center;justify-content:space-between;gap:8px;margin:2px 10px 4px;padding:0 2px;color:var(--dsw-alias-label-tertiary,inherit);font:var(--dsw-font-xxxs-11,400 11px/16px system-ui)}
.shb-banner[data-tone="error"]{padding:6px 8px;border-radius:6px;color:var(--dsw-alias-state-error-primary,#d33);background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#d33) 8%,transparent)}
.shb-body{flex:1;min-height:0;overflow:auto;padding:2px 0 40px;scrollbar-width:thin}

/* tree: Tasks' tree rows, with the handoff state at the end of the receiving row */
.shb-tree{padding:0 10px}
.shb-section-label{margin:10px 8px 2px;font:var(--dsw-font-xxxs-11,400 11px/16px system-ui);color:var(--dsw-alias-label-tertiary,inherit)}
.shb-list,.shb-kids{list-style:none;margin:0;padding:0}
.shb-kids{margin-left:11px;padding-left:14px}
.shb-branch{position:relative}
.shb-branch::before{content:'';position:absolute;left:-14px;top:0;bottom:0;width:1px;background:var(--shb-l2)}
.shb-branch-last::before{bottom:auto;height:17px}
.shb-branch::after{content:'';position:absolute;left:-14px;top:17px;width:10px;height:1px;background:var(--shb-l2)}
.shb-row{position:relative;display:flex;align-items:center;gap:4px;border-radius:4px}
.shb-row:hover,.shb-row:focus-within{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08))}
.shb-row[data-current="true"]::before{content:'';position:absolute;left:0;top:5px;bottom:5px;width:2px;border-radius:1px;background:var(--shb-live)}
.shb-row[data-repeat="true"]{opacity:.62}
.shb-row-select{flex:1;min-width:0;display:flex;align-items:flex-start;gap:7px;min-height:34px;padding:4px 4px 4px 8px;border:0;background:transparent;text-align:left;cursor:pointer;border-radius:4px}
.shb-row-select:focus-visible{outline-offset:-2px}
.shb-row-select>.shb-dot{margin-top:4px}
.shb-row-select>.shb-edge-chip{align-self:center}
.shb-row-main{flex:1;min-width:0;display:flex;flex-direction:column}
.shb-row-title{display:flex;align-items:center;gap:6px;min-width:0;font:var(--dsw-font-xxs-strong-12,600 12px/18px system-ui)}
.shb-row-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.shb-row[data-status="idle"] .shb-row-name,.shb-row[data-status="archived"] .shb-row-name,.shb-row[data-status="missing"] .shb-row-name{font-weight:400}
.shb-row-meta{font:var(--dsw-font-xxxs-11,400 11px/16px system-ui);color:var(--dsw-alias-label-secondary,inherit);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.shb-row-open{flex:none;width:24px;height:24px;margin-right:4px;opacity:0}
.shb-row:hover .shb-row-open,.shb-row:focus-within .shb-row-open{opacity:1}
.shb-tag{flex:none;padding:0 5px;border-radius:4px;border:1px solid var(--shb-l2);font:var(--dsw-font-xxxs-11,400 11px/15px system-ui);font-weight:400;color:var(--dsw-alias-label-secondary,inherit);white-space:nowrap}
.shb-tag[data-tone="current"]{border-color:color-mix(in srgb,var(--shb-live) 40%,transparent);color:var(--shb-live)}
.shb-tag[data-status="failed"]{color:var(--dsw-alias-state-error-primary,#d33)}
.shb-edge-chip{flex:none;display:inline-flex;align-items:center;gap:4px;max-width:46%;padding:0 6px;border:1px solid var(--shb-l2);border-radius:9px;background:var(--dsw-alias-bg-layer-1,transparent);font:var(--dsw-font-xxxs-11,400 11px/16px system-ui);color:var(--dsw-alias-label-secondary,inherit);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.shb-edge-chip[data-state="live"],.shb-edge-chip[data-state="queued"]{color:var(--shb-live);border-color:color-mix(in srgb,var(--shb-live) 40%,transparent)}
.shb-edge-chip[data-state="waiting"]{color:var(--dsw-alias-state-warn-label,var(--shb-warn));border-color:color-mix(in srgb,var(--shb-warn) 50%,transparent);background:color-mix(in srgb,var(--shb-warn) 9%,var(--dsw-alias-bg-layer-1,transparent))}
.shb-chip-text{overflow:hidden;text-overflow:ellipsis}
.shb-pulse{flex:none;width:5px;height:5px;border-radius:50%;background:currentColor;animation:shb-pulse 1.4s ease-in-out infinite}

/* status dot: Tasks' state dot, a turning ring while a session works */
.shb-dot{flex:none;display:inline-flex;align-items:center;justify-content:center;width:10px;height:10px}
.shb-dot::before{content:'';width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-label-tertiary,#999)}
.shb-dot[data-status="working"]::before{display:none}
.shb-dot svg{display:block;animation:shb-spin 1.1s linear infinite}
.shb-ring-track{stroke:color-mix(in srgb,var(--shb-live) 22%,transparent)}
.shb-ring-arc{stroke:var(--shb-live)}
.shb-dot[data-status="waiting"]::before,.shb-dot[data-status="asked"]::before{width:7px;height:7px;background:var(--shb-warn);box-shadow:0 0 0 2px color-mix(in srgb,var(--shb-warn) 25%,transparent)}
.shb-dot[data-status="queued"]::before{width:7px;height:7px;background:transparent;border:1.5px dashed var(--shb-live)}
.shb-dot[data-status="archived"]::before,.shb-dot[data-status="missing"]::before{background:transparent;border:1.2px solid var(--dsw-alias-label-tertiary,#999)}

/* map */
.shb-map-wrap{padding:6px 10px 0}
.shb-map-scroll{overflow-x:auto;overflow-y:hidden;border:1px solid var(--shb-l1);border-radius:6px;background-image:radial-gradient(circle,var(--shb-l1) .6px,transparent .6px);background-size:16px 16px}
.shb-map-sizer{position:relative;overflow:hidden}
.shb-map{position:relative;transform-origin:0 0}
.shb-map-edges{position:absolute;inset:0;overflow:visible;pointer-events:none}
.shb-edge{fill:none;stroke:var(--dsw-alias-label-tertiary,#888);stroke-width:1.5;stroke-linecap:round;transition:opacity .15s}
.shb-edge[data-state="live"]{stroke:var(--shb-live);stroke-dasharray:6 5;animation:shb-flow 1s linear infinite}
.shb-edge[data-state="queued"]{stroke:var(--shb-live);stroke-dasharray:2 5}
.shb-edge[data-state="waiting"]{stroke:var(--shb-warn);stroke-width:2}
.shb-edge[data-dim="true"],.shb-edge-float[data-dim="true"]{opacity:.4}
.shb-arrow{fill:var(--dsw-alias-label-tertiary,#888)}
.shb-arrow[data-state="live"],.shb-arrow[data-state="queued"]{fill:var(--shb-live)}
.shb-arrow[data-state="waiting"]{fill:var(--shb-warn)}
.shb-edge-float{position:absolute;transform:translate(-50%,-50%);z-index:1;cursor:default}
.shb-node{position:absolute;display:flex;flex-direction:column;justify-content:center;gap:1px;padding:6px 9px;border:1px solid var(--shb-l2);border-radius:6px;background:var(--dsw-alias-bg-layer-1,#fff);text-align:left;cursor:pointer;z-index:2;transition:opacity .15s,background .15s}
.shb-node:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08))}
.shb-node[data-status="working"]{border-color:color-mix(in srgb,var(--shb-live) 50%,transparent)}
.shb-node[data-status="waiting"],.shb-node[data-status="asked"]{border-color:color-mix(in srgb,var(--shb-warn) 60%,transparent)}
.shb-node[data-status="archived"],.shb-node[data-status="missing"]{border-style:dashed;background:var(--dsw-alias-bg-base,transparent)}
.shb-node[data-current="true"]{box-shadow:inset 2px 0 0 var(--shb-live)}
.shb-node[data-dim="true"]{opacity:.4}
.shb-node-top{display:flex;align-items:center;gap:6px;min-width:0}
.shb-node-title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:var(--dsw-font-xxs-strong-12,600 12px/18px system-ui)}
.shb-node-sub{padding-left:16px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:var(--dsw-font-xxxs-11,400 11px/16px system-ui);color:var(--dsw-alias-label-secondary,inherit)}
.shb-legend{display:flex;flex-wrap:wrap;gap:2px 12px;padding:6px 2px 0;color:var(--dsw-alias-label-tertiary,inherit);font:var(--dsw-font-xxxs-11,400 11px/16px system-ui)}
.shb-legend span{display:inline-flex;align-items:center;gap:5px;white-space:nowrap}
.shb-legend svg{overflow:visible}
.shb-legend-line{fill:none;stroke:var(--dsw-alias-label-tertiary,#888);stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
.shb-legend-line[data-state="live"]{stroke:var(--shb-live);stroke-dasharray:4 3}
.shb-legend-line[data-state="waiting"]{stroke:var(--shb-warn);stroke-width:2}

/* empty and loading */
.shb-empty{display:flex;flex-direction:column;align-items:center;gap:6px;padding:28px 18px;text-align:center;color:var(--dsw-alias-label-tertiary,inherit)}
.shb-empty p{margin:0}
.shb-empty-hint{max-width:340px;font:var(--dsw-font-xxxs-11,400 11px/16px system-ui)}
.shb-outline{margin-top:4px;height:26px;padding:0 10px;border:1px solid var(--shb-l2);border-radius:6px;background:transparent;cursor:pointer}
.shb-outline:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08))}

/* detail: drills in over the list */
.shb-detail{flex:1;min-height:0;display:flex;flex-direction:column}
.shb-detail-bar{flex:none;display:flex;align-items:center;height:32px;padding:0 6px;border-bottom:1px solid var(--shb-l1)}
.shb-back{display:inline-flex;align-items:center;gap:4px;height:26px;padding:0 8px 0 4px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary,inherit);cursor:pointer}
.shb-back:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08));color:var(--dsw-alias-label-primary,inherit)}
.shb-detail-body{flex:1;min-height:0;overflow:auto;padding:12px 14px 40px;scrollbar-width:thin}
.shb-detail-head{display:flex;align-items:center;gap:6px;margin-bottom:6px}
.shb-status{display:inline-flex;align-items:center;gap:5px;padding:0 7px 0 5px;height:20px;border-radius:10px;background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08));color:var(--dsw-alias-label-secondary,inherit);font:var(--dsw-font-xxxs-11,400 11px/16px system-ui)}
.shb-status[data-status="working"]{color:var(--shb-live)}
.shb-status[data-status="waiting"],.shb-status[data-status="asked"]{color:var(--dsw-alias-state-warn-label,var(--shb-warn));background:color-mix(in srgb,var(--shb-warn) 12%,transparent)}
.shb-detail-title{margin:0 0 10px;font:var(--dsw-font-s-strong-14,600 14px/20px system-ui);overflow-wrap:anywhere}
.shb-primary{display:inline-flex;align-items:center;gap:5px;height:28px;margin-bottom:12px;padding:0 12px;border:0;border-radius:6px;background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-label-primary,#111));color:var(--dsw-alias-bg-base,#fff)!important;cursor:pointer}
.shb-primary:hover{opacity:.9}
.shb-primary:disabled{opacity:.4;cursor:default}
.shb-facts{display:grid;grid-template-columns:auto 1fr;gap:4px 12px;margin:0}
.shb-facts dt{color:var(--dsw-alias-label-tertiary,inherit)}
.shb-facts dd{margin:0;min-width:0;display:flex;flex-direction:column}
.shb-facts dd.shb-id-row{flex-direction:row;align-items:center;flex-wrap:wrap;gap:6px}
.shb-link{display:inline-flex;align-items:center;gap:3px;padding:0;border:0;background:transparent;color:var(--dsw-alias-label-secondary,inherit);font:var(--dsw-font-xxxs-11,400 11px/16px system-ui);cursor:pointer}
.shb-link:hover{color:var(--dsw-alias-label-primary,inherit);text-decoration:underline}
.shb-section{margin-top:16px}
.shb-section h3{margin:0 0 6px;font:var(--dsw-font-xxxs-strong-11,600 11px/16px system-ui);color:var(--dsw-alias-label-secondary,inherit)}
.shb-name{display:inline;max-width:100%;padding:0;border:0;background:transparent;font-weight:600;text-align:left;cursor:pointer;overflow-wrap:anywhere}
.shb-name:hover{text-decoration:underline;text-underline-offset:2px}
.shb-quote{margin-top:2px;padding-left:8px;border-left:2px solid var(--shb-l2);color:var(--dsw-alias-label-secondary,inherit);display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}
.shb-clamp{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere;margin-top:2px}
.shb-now{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.shb-now>li{display:flex;flex-direction:column;gap:2px;padding:8px 10px;border:1px solid var(--shb-l2);border-radius:6px}
.shb-now>li[data-tone="live"]{border-color:color-mix(in srgb,var(--shb-live) 40%,transparent)}
.shb-now>li[data-tone="waiting"]{border-color:color-mix(in srgb,var(--shb-warn) 55%,transparent);background:color-mix(in srgb,var(--shb-warn) 7%,transparent)}
.shb-links{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:2px}
.shb-links>li{display:flex;align-items:flex-start;gap:8px;padding:4px 2px}
.shb-link-dir{flex:none;display:flex;align-items:center;justify-content:center;width:20px;height:20px;border-radius:5px;border:1px solid var(--shb-l2);color:var(--dsw-alias-label-tertiary,inherit)}
.shb-link-dir[data-state="live"],.shb-link-dir[data-state="queued"]{color:var(--shb-live)}
.shb-link-dir[data-state="waiting"]{color:var(--shb-warn)}
.shb-link-main{flex:1;min-width:0;display:flex;flex-direction:column}
.shb-link-time{flex:none;padding-top:1px}
.shb-history{list-style:none;margin:0;padding:0}
.shb-history>li{position:relative;display:flex;gap:8px;padding:0 0 12px}
.shb-history>li:not(:last-child)::before{content:'';position:absolute;left:9.5px;top:22px;bottom:2px;width:1px;background:var(--shb-l2)}
.shb-history-icon{flex:none;display:flex;align-items:center;justify-content:center;width:20px;height:20px;border-radius:50%;border:1px solid var(--shb-l2);background:var(--dsw-alias-bg-base,transparent);color:var(--dsw-alias-label-tertiary,inherit)}
.shb-history>li[data-kind="request"] .shb-history-icon{color:var(--shb-warn)}
.shb-history-main{flex:1;min-width:0}
.shb-history-head{display:flex;align-items:baseline;gap:6px;flex-wrap:wrap;line-height:20px}
.shb-history-title{min-width:0}
.shb-history-time{margin-left:auto}

@keyframes shb-spin{to{transform:rotate(360deg)}}
@keyframes shb-flow{to{stroke-dashoffset:-11}}
@keyframes shb-pulse{0%,100%{opacity:1}50%{opacity:.35}}
@media (prefers-reduced-motion: reduce){
  .shb-dot svg,.shb-edge,.shb-pulse,.shb-icon-button svg{animation:none!important}
}
`

    // ---- registration ------------------------------------------------------------

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, DICT), 'session-handoff: dictionaries')
        ctx.effect(() => {
          const tag = document.createElement('style')
          tag.dataset.sessionHandoff = ''
          tag.textContent = CSS
          document.head.appendChild(tag)
          return () => { tag.remove() }
        }, 'session-handoff: styles')
        const t = ctx.locale.bind(NS)
        const SessionsTab = makeTab(ctx, t)
        const descriptor = {
          id: TAB_ID,
          title: () => t('title'),
          description: () => t('description'),
          icon: TabGlyph,
          order: 35,
          single: true,
        }
        // Better Sidebar's side card: a tab beside Files, Tasks, and Side chat.
        let sideCard = false
        let dropNative = () => {}
        ctx.inject(['betterSidebar'], scoped => {
          sideCard = true
          // Better Sidebar mirrors its tabs into the native sidebar itself.
          dropNative()
          scoped.effect(() => scoped.betterSidebar.registerTab({
            ...descriptor,
            component: ({ scope, visible }) => h(SessionsTab, { currentId: scope?.sessionId ?? null, visible }),
          }), 'session-handoff: side card tab')
          scoped.effect(() => () => { sideCard = false }, 'session-handoff: side card presence')
        })
        // Without Better Sidebar, the same view is a tab of DSH's own right sidebar.
        // Waiting a moment lets a Better Sidebar that loads later claim the tab first.
        ctx.inject(['sidebarRightTabs'], scoped => {
          let disposeNative
          const timer = setTimeout(() => {
            if (sideCard) return
            const disposeType = scoped.sidebarRightTabs.register({
              id: TAB_ID,
              kind: TAB_ID,
              title: () => t('title'),
              guide: [{ id: TAB_ID, order: 35, title: () => t('title'), description: () => t('description'), icon: () => TabGlyph(16) }],
            })
            const disposeSlot = scoped.slots.inject('sidebar.right.pane.tab', () => scoped.slots.register({ name: 'sidebar.right.pane.tab', key: TAB_ID, locale: NS },
              props => h(SessionsTab, { currentId: typeof props?.sessionId === 'string' ? props.sessionId : null, visible: true })))
            disposeNative = () => {
              disposeNative = undefined
              try { disposeType?.() } catch { /* already gone */ }
              try { disposeSlot?.() } catch { /* already gone */ }
            }
            dropNative = () => disposeNative?.()
          }, 1500)
          scoped.effect(() => () => {
            clearTimeout(timer)
            disposeNative?.()
          }, 'session-handoff: native right tab')
        })
      },
    }
  },
})
