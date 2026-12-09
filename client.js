/**
 * dsh-session-handoff — browser half: the Sessions side card.
 *
 * A "Sessions" tab in Better Sidebar's side card (beside Files, Tasks, and
 * Side chat), drawn in the same language as its Tasks tab. It answers two
 * questions at a glance: which sessions are working right now, and which
 * session handed work to which.
 *
 * - Header: the page name, how many sessions work or wait for an answer,
 *   the view switch (diagram or list), and refresh.
 * - Toolbar: Working / Linked / All, and how far back handoffs count.
 * - The diagram: every session is a card, a sender above the sessions it
 *   handed work to, and every handoff an arrow whose colour and motion carry
 *   its state; this conversation is marked, and a group of sessions that share
 *   no handoff sits in a band of its own.
 * - The list: the same handoffs as indented rows, for scanning a long tail.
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
        'view.label': 'View',
        'view.diagram': 'Handoff diagram',
        'view.list': 'List',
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
        'card.here': 'you are here',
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
        'edge.tip': '{from} → {to}: {messages}',
        'edge.tipLast': 'Last: {when}',
        'dg.label': 'Sessions at work, and the work they hand to each other',
        'dg.legend.sent': 'hands work to',
        'dg.legend.live': 'working on it',
        'dg.legend.waiting': 'asks for an answer',
        'card.handoffs.one': '1 handoff',
        'card.handoffs.other': '{count} handoffs',
        'card.waits': 'waits for an answer',
        'card.asks': 'needs to answer',
        'card.works': 'working on it',
        'card.queued': 'a message is queued',
        'card.none': 'No handoffs',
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
        'view.label': '视图',
        'view.diagram': '交接图',
        'view.list': '列表',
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
        'card.here': '当前对话',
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
        'edge.tip': '{from} → {to}：{messages}',
        'edge.tipLast': '最近一次：{when}',
        'dg.label': '正在工作的会话，以及它们之间交接的任务',
        'dg.legend.sent': '交接给',
        'dg.legend.live': '正在处理',
        'dg.legend.waiting': '请求答复',
        'card.handoffs.one': '1 次交接',
        'card.handoffs.other': '{count} 次交接',
        'card.waits': '等待答复',
        'card.asks': '待答复',
        'card.works': '正在处理',
        'card.queued': '消息排队中',
        'card.none': '暂无交接',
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

    // ---- diagram geometry -------------------------------------------------------

    /**
     * The card box. JS owns every number: the layout hands each card an exact
     * box, the card renders inside it (height fixed, clipped), and the arrows
     * are drawn from the same box, so type size and geometry can never drift
     * apart. The height is the sum of the rows the card draws: 6px top
     * padding + a 15px status row + a two-line name (2×17) + a two-line
     * preview (2×13) + 5px bottom padding + the 22px state bar + 2px border.
     *
     * The layout follows the panel: two columns whenever two readable cards
     * fit, a third when the card is dragged wide. When even two do not fit the
     * diagram keeps its two columns and the view scales the canvas down to the
     * panel (see {@link DIAGRAM_WIDE}), so a stack of overlapping detours never
     * replaces the shape of the handoffs.
     */
    const CARD_MIN_W = 178
    const CARD_MAX_W = 288
    const CARD_H = 115
    /** The gutter between two cards of one row. */
    const GAP_X = 24
    /** The gutter between two levels — it must hold a handoff chip (17px). */
    const GAP_Y = 54
    /** The gutter between two rows of the SAME level (a wrapped sibling row). */
    const ROW_GAP = 22
    /** The gutter between two groups of sessions that share no handoff. Wider
     *  than a level gap, so two unrelated graphs never read as one. */
    const BAND_GAP = 66
    const DG_PAD = 20
    /**
     * The width the diagram lays itself out at when the panel is narrower than
     * two cards. One stacked column turns every handoff that skips past a row
     * into a detour, so the layout keeps two columns and the view scales the
     * result down to the panel instead — the same bargain the Tasks graph
     * strikes with its own narrow panel.
     */
    const DIAGRAM_WIDE = 2 * CARD_MIN_W + GAP_X + 2 * DG_PAD
    /** A routed connector rides a lane just OUTSIDE the cards, in slots this far
     *  apart, so two of them never draw over each other. Hugging the cards keeps
     *  the detour short where the canvas is wide and the lane narrow. */
    const LANE_INSET = 6
    const LANE_PITCH = 6

    /**
     * The sessions the diagram draws: everyone in scope, plus the other end of
     * any handoff that touches one of them — a session that handed work to a
     * working one explains the arrow, so it keeps its card even when it is not
     * itself in scope.
     *
     * Everyone in scope is drawn even with no handoff at all. Four sessions
     * working on four unrelated things are four cards without arrows, which is
     * the true picture of the panel; drawing only the ends of handoffs left the
     * working panel empty the moment nothing had been handed over.
     */
    function diagramNodes(pairs, scope) {
      const ids = new Set(scope)
      for (const pair of pairs) {
        if (!scope.has(pair.from) && !scope.has(pair.to)) continue
        ids.add(pair.from)
        ids.add(pair.to)
      }
      return [...ids]
    }

    /**
     * Lay the sessions out top down: a sender sits above the sessions it handed
     * work to, so a chain reads downwards the way the handoffs happen.
     *
     * Pure geometry, no view state. Members of one level sit side by side in
     * rows of at most `cols`; `cols` follows the panel's width, so the narrow
     * side card gets one wide card per row and a wide panel two or three.
     * Levels are ordered by a barycentre sweep (the crossing reduction the
     * Tasks graph uses), and groups with no handoff between them stack in
     * separate bands, biggest first.
     */
    function layoutDiagram(ids, edges, rank, width) {
      const avail = Math.max(CARD_MIN_W, width - 2 * DG_PAD)
      const cols = Math.max(1, Math.min(3, Math.floor((avail + GAP_X) / (CARD_MIN_W + GAP_X)), Math.max(ids.length, 1)))
      const cardW = Math.min(CARD_MAX_W, (avail - (cols - 1) * GAP_X) / cols)
      const boxes = new Map()
      if (ids.length === 0) {
        return { boxes, width: Math.max(width, CARD_MIN_W + 2 * DG_PAD), height: 2 * DG_PAD + CARD_H, cols, wrapped: false }
      }

      const succ = new Map(ids.map(id => [id, []]))
      const pred = new Map(ids.map(id => [id, []]))
      const near = new Map(ids.map(id => [id, []]))
      for (const edge of edges) {
        if (!succ.has(edge.src) || !succ.has(edge.dst)) continue
        succ.get(edge.src).push(edge.dst)
        pred.get(edge.dst).push(edge.src)
        near.get(edge.src).push(edge.dst)
        near.get(edge.dst).push(edge.src)
      }
      const byRank = (left, right) => rank(left) - rank(right)

      // Groups of sessions that reach each other through handoffs, biggest
      // first. Sessions with no handoff at all reach nobody, so they share ONE
      // band at the bottom: they have no edges to lay out, and a band apiece
      // would fill the panel with whitespace between unrelated cards.
      const seen = new Set()
      const groups = []
      for (const start of [...ids].sort(byRank)) {
        if (seen.has(start)) continue
        const members = []
        const queue = [start]
        seen.add(start)
        while (queue.length > 0) {
          const id = queue.shift()
          members.push(id)
          for (const other of near.get(id)) if (!seen.has(other)) { seen.add(other); queue.push(other) }
        }
        groups.push(members.sort(byRank))
      }
      groups.sort((left, right) => right.length - left.length || byRank(left[0], right[0]))
      const singles = groups.filter(group => group.length === 1).flat().sort(byRank)
      const membersList = groups.filter(group => group.length > 1)
      if (singles.length > 0) membersList.push(singles)

      /** The levels of one group: every session below each session that sends to it. */
      const levelsOf = members => {
        // A loop would make "below" circular: the edge that closes it is dropped
        // from the depth count (the arrow is still drawn, just sideways).
        const back = new Set()
        const state = new Map()
        const visit = id => {
          state.set(id, 'open')
          for (const next of succ.get(id)) {
            if (state.get(next) === 'open') back.add(`${id}>${next}`)
            else if (!state.has(next)) visit(next)
          }
          state.set(id, 'done')
        }
        for (const id of members) if (!state.has(id)) visit(id)
        const depth = new Map()
        const depthOf = id => {
          if (depth.has(id)) return depth.get(id)
          depth.set(id, 0)
          let value = 0
          for (const from of pred.get(id)) {
            if (from === id || back.has(`${from}>${id}`)) continue
            value = Math.max(value, depthOf(from) + 1)
          }
          depth.set(id, value)
          return value
        }
        for (const id of members) depthOf(id)
        const levels = []
        for (const id of members) (levels[depth.get(id)] ??= []).push(id)
        for (const level of levels) level.sort(byRank)
        // Crossing reduction: order each level by where its neighbours sit in
        // the level above, then below, four times. Without it two children of
        // two senders cross wherever the rank order happens to put them.
        const slot = new Map()
        const index = () => levels.forEach(level => level.forEach((id, position) => slot.set(id, position)))
        index()
        for (let sweep = 0; sweep < 4; sweep++) {
          const down = sweep % 2 === 0
          const order = down ? levels.slice(1) : levels.slice(0, -1).reverse()
          for (const level of order) {
            const key = new Map(level.map(id => {
              const others = (down ? pred : succ).get(id).filter(other => depth.get(other) !== depth.get(id))
              const where = others.map(other => slot.get(other))
              return [id, where.length > 0 ? where.reduce((sum, value) => sum + value, 0) / where.length : slot.get(id)]
            }))
            level.sort((left, right) => key.get(left) - key.get(right) || byRank(left, right))
            index()
          }
        }
        return levels
      }

      // The bands: one group's levels, the tallest first, each centred.
      const bands = membersList.map(members => {
        const levels = levelsOf(members)
        let height = 0
        const tops = levels.map(level => {
          const top = height
          const rows = Math.ceil(level.length / cols)
          height += rows * CARD_H + (rows - 1) * ROW_GAP + GAP_Y
          return top
        })
        height -= GAP_Y
        let w = 0
        for (const level of levels) {
          const wide = Math.min(level.length, cols)
          w = Math.max(w, wide * cardW + (wide - 1) * GAP_X)
        }
        return { levels, tops, height, w }
      })
      let widest = 0
      for (const band of bands) widest = Math.max(widest, band.w)
      const canvasW = Math.max(width, widest + 2 * DG_PAD)
      let top = DG_PAD
      let wrapped = false
      for (const band of bands) {
        for (const level of band.levels) if (level.length > cols) wrapped = true
        const left = DG_PAD + (canvasW - 2 * DG_PAD - band.w) / 2
        band.levels.forEach((level, levelIndex) => {
          const wide = Math.min(level.length, cols)
          const levelW = wide * cardW + (wide - 1) * GAP_X
          const offset = left + (band.w - levelW) / 2
          level.forEach((id, position) => {
            const col = position % cols
            const row = Math.floor(position / cols)
            boxes.set(id, {
              x: offset + col * (cardW + GAP_X),
              y: top + band.tops[levelIndex] + row * (CARD_H + ROW_GAP),
              w: cardW,
              h: CARD_H,
              depth: levelIndex,
            })
          })
        })
        top += band.height + BAND_GAP
      }
      return { boxes, width: canvasW, height: Math.max(top - BAND_GAP + DG_PAD, 2 * DG_PAD + CARD_H), cols, wrapped }
    }

    /** One decimal is enough for a path and keeps the `d` diff small. */
    const round = value => Math.round(value * 10) / 10

    /** A rounded polyline: an orthogonal connector that reads as one stroke. */
    function polyline(points, radius) {
      const parts = [`M ${round(points[0][0])} ${round(points[0][1])}`]
      for (let i = 1; i < points.length - 1; i++) {
        const [px, py] = points[i - 1]
        const [x, y] = points[i]
        const [nx, ny] = points[i + 1]
        const before = Math.hypot(x - px, y - py) || 1
        const after = Math.hypot(nx - x, ny - y) || 1
        const r = Math.min(radius, before / 2, after / 2)
        parts.push(
          `L ${round(x + (px - x) / before * r)} ${round(y + (py - y) / before * r)}`,
          `Q ${round(x)} ${round(y)} ${round(x + (nx - x) / after * r)} ${round(y + (ny - y) / after * r)}`,
        )
      }
      const last = points.at(-1)
      parts.push(`L ${round(last[0])} ${round(last[1])}`)
      return parts.join(' ')
    }

    const CROSS_SAMPLES = 14

    /**
     * The plain connector: out of the sender's bottom edge and into the
     * receiver's top edge, straight down when they share a centre and an S when
     * they do not. Also returns sampled points, so a caller can ask whether the
     * line would run over a card.
     */
    function straightRoute(from, to) {
      const sx = from.x + from.w / 2
      const sy = from.y + from.h
      const ex = to.x + to.w / 2
      const ey = to.y
      const k = Math.min(52, Math.max(16, (ey - sy) * 0.5))
      const points = []
      for (let i = 1; i < CROSS_SAMPLES; i++) {
        const t = i / CROSS_SAMPLES
        const u = 1 - t
        points.push([
          u * u * u * sx + 3 * u * u * t * sx + 3 * u * t * t * ex + t * t * t * ex,
          u * u * u * sy + 3 * u * u * t * (sy + k) + 3 * u * t * t * (ey - k) + t * t * t * ey,
        ])
      }
      return {
        d: `M ${round(sx)} ${round(sy)} C ${round(sx)} ${round(sy + k)}, ${round(ex)} ${round(ey - k)}, ${round(ex)} ${round(ey)}`,
        mx: (sx + ex) / 2,
        my: (sy + ey) / 2,
        points,
      }
    }

    /** Whether a sampled connector would run over a card that is neither of its ends. */
    function runsOverCard(points, boxes, from, to) {
      for (const [x, y] of points) {
        for (const box of boxes) {
          if (box === from || box === to) continue
          if (x > box.x + 1 && x < box.x + box.w - 1 && y > box.y + 1 && y < box.y + box.h - 1) return true
        }
      }
      return false
    }

    /**
     * The connector of one handoff, routed: out of the sender's bottom, across
     * the gap below it, down a lane that no card can reach, across the gap
     * above the receiver, and in at its top. This is the form a handoff takes
     * when the plain S would run over a card — a session two rows below sits
     * behind a sibling, or a loop climbs back up — because a diagram whose
     * arrows disappear behind boxes cannot be read.
     *
     * @param from - the sender's box.
     * @param to - the receiver's box.
     * @param lane - the x of the free strip the vertical leg travels in.
     */
    function routedRoute(from, to, lane) {
      const sx = from.x + from.w / 2
      const sy = from.y + from.h
      const ex = to.x + to.w / 2
      const ey = to.y
      // The two horizontal legs ride the gaps between the rows, where no card
      // can be; the vertical leg rides the lane, where no card can be either.
      const y1 = sy + 11
      const y2 = ey - 11
      return {
        d: polyline([[sx, sy], [sx, y1], [lane, y1], [lane, y2], [ex, y2], [ex, ey]], 6),
        mx: (sx + lane) / 2,
        my: y1,
        points: [],
      }
    }

    /**
     * Whether a handoff needs the routed form at all: it does when the plain
     * line would run over a card, and always when it does not descend (a loop,
     * or the quieter direction of a pair).
     */
    function needsRouting(from, to, context) {
      if (to.y - (from.y + from.h) < 12) return true
      return runsOverCard(straightRoute(from, to).points, context.boxes, from, to)
    }


    // ---- icons -----------------------------------------------------------------

    function Icon({ d, size = 14, children, className, ...rest }) {
      return h('svg', { className: `shb-icon${className ? ` ${className}` : ''}`, width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, ...rest },
        d ? h('path', { d }) : null, children)
    }
    const RefreshIcon = () => h(Icon, { size: 14, d: 'M20 11a8 8 0 0 0-14.6-4.5M4 4v4h4M4 13a8 8 0 0 0 14.6 4.5M20 20v-4h-4' })
    const ListIcon = () => h(Icon, { size: 14, d: 'M5 4v14a2 2 0 0 0 2 2h3M5 10h5M14 8h6M14 13h6M14 18h6' })
    const DiagramIcon = () => h(Icon, { size: 14 }, h('rect', { x: 2.5, y: 9, width: 6, height: 6, rx: 1.5 }), h('rect', { x: 15.5, y: 3.5, width: 6, height: 6, rx: 1.5 }), h('rect', { x: 15.5, y: 14.5, width: 6, height: 6, rx: 1.5 }), h('path', { d: 'M8.5 12h2a2 2 0 0 0 2-2V8.5a2 2 0 0 1 2-2h1M10.5 12a2 2 0 0 1 2 2v1.5a2 2 0 0 0 2 2h1' }))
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
    function edgeLabel(state, messages, t) {
      if (state === 'waiting') return t('edge.waiting')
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
    function rowMeta(session, fact, model, t, now) {
      const workspace = workspaceName(model.workspaces.get(session.workspaceId), t)
      let state
      if (fact.status === 'idle') {
        const updated = timeOf(session.updatedAt)
        state = updated > 0 ? t('row.active', { when: relativeTime(updated, now, t) }) : t('status.idle')
      } else {
        state = t(`status.${fact.status}`)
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

    // ---- the diagram -------------------------------------------------------------

    /** The pill naming a session's state. An idle session shows none: calm is the point. */
    function StatusPill({ status, t }) {
      if (status === 'idle' || status === undefined) return null
      return h('span', { className: 'shb-dg-pill', 'data-status': status }, t(`short.${status}`))
    }

    /** What a card quotes: the question it waits on, else the newest message it carries. */
    function cardPreview(fact, t) {
      if (fact.waitsOn.length > 0) return requestText(fact.waitsOn[0], t)
      if (fact.askedBy.length > 0) return requestText(fact.askedBy[0], t)
      const usable = message => typeof message?.preview === 'string' && message.preview.trim() !== ''
      const live = [...fact.liveIn, ...fact.liveOut].filter(usable)
      if (live.length > 0) return live[0].preview
      const pairs = [...fact.in, ...fact.out].filter(pair => usable(pair.last)).sort((left, right) => right.lastAt - left.lastAt)
      return pairs.length > 0 ? pairs[0].last.preview : ''
    }

    /** The card's bar: what this session is doing with the sessions around it. */
    function cardActivity(fact, t) {
      if (fact.status === 'waiting') return t('card.waits')
      if (fact.status === 'asked') return t('card.asks')
      if (fact.status === 'missing') return t('status.missing')
      if (fact.status === 'archived') return t('status.archived')
      // A message being worked on either way is the card's news; a message
      // still queued is the other half of the same story.
      if ([...fact.liveIn, ...fact.liveOut].some(message => message.state === 'running')) return t('card.works')
      if (fact.liveIn.length > 0 || fact.liveOut.length > 0) return t('card.queued')
      const count = fact.in.length + fact.out.length
      // A session that handed work to nobody has nothing to say in the bar: the
      // card's body already says it is on no handoff, so the bar keeps only the
      // state dot and the time.
      return count > 0 ? plural(t, 'card.handoffs', count) : ''
    }

    /**
     * One session as a card: the two segments of the Tasks graph — an identity
     * segment over the state's faint tint (state pill, workspace, name, and the
     * message it carries) and a bar carrying what it is doing right now. The
     * bar sweeps while the session works, the same motion the conversation
     * uses. The slot owns the position so it can glide; the card owns the
     * entrance, so the two animations never fight over `transform`.
     */
    function SessionCard({ id, box, index, model, t, now, currentId, focus, dim, onSelect, onOpen, onHover }) {
      const session = model.sessions.get(id)
      const fact = model.facts.get(id)
      const name = sessionName(session, t)
      const workspace = workspaceName(model.workspaces.get(session.workspaceId), t)
      const preview = cardPreview(fact, t)
      const activity = cardActivity(fact, t)
      const canOpen = session.known && !session.archived && id !== currentId
      const lastAt = Math.max(fact.lastHandoff, timeOf(session.updatedAt))
      const time = lastAt > 0 ? relativeTime(lastAt, now, t) : ''
      return h('div', {
        className: 'shb-dg-slot',
        'data-id': id,
        style: { transform: `translate3d(${round(box.x)}px, ${round(box.y)}px, 0)`, width: round(box.w), height: box.h },
      },
      h('button', {
        type: 'button',
        className: 'shb-dg-card',
        'data-status': fact.status,
        'data-current': id === currentId ? 'true' : undefined,
        'data-dim': dim ? 'true' : undefined,
        'data-focus': focus ? 'true' : undefined,
        style: { animationDelay: `${Math.min(index, 14) * 28}ms` },
        title: [name, workspace, activity, canOpen ? t('row.open') : null].filter(Boolean).join('\n'),
        'aria-label': t('select', { name }),
        onClick: () => onSelect(id),
        onDoubleClick: () => { if (canOpen) onOpen(id) },
        onMouseEnter: () => onHover(id),
        onMouseLeave: () => onHover(null),
        onFocus: () => onHover(id),
        onBlur: () => onHover(null),
      },
      h('span', { className: 'shb-dg-top' },
        h('span', { className: 'shb-dg-head' },
          h(StatusPill, { status: fact.status, t }),
          h('span', { className: 'shb-dg-where', 'data-current': id === currentId ? 'true' : undefined }, id === currentId ? t('card.here') : workspace)),
        h('span', { className: 'shb-dg-name' }, name),
        h('span', { className: 'shb-dg-preview', 'data-empty': preview === '' ? 'true' : undefined }, preview === '' ? t('card.none') : preview)),
      h('span', { className: 'shb-dg-bar', 'data-running': fact.status === 'working' ? 'true' : undefined },
        h(StatusDot, { status: fact.status }),
        h('span', { className: 'shb-dg-activity' }, activity),
        time === '' ? null : h('span', { className: 'shb-dg-time' }, time))))
    }

    /**
     * The diagram: a dotted canvas of session cards, a sender above the sessions
     * it handed work to, arrows between them. The arrows carry the state — ink
     * for a handoff at rest, the accent with marching dashes for one being
     * worked on, amber for one that waits for an answer — so the diagram is
     * read without labels; a chip only appears where the state has something
     * to say (or on the links of the session under the pointer).
     *
     * The canvas SCROLLS instead of scaling: a card may not shrink below the
     * page's 12px type, so a tall diagram scrolls and the type stays readable.
     */
    function DiagramView({ model, scope, rank, t, now, currentId, onSelect, onOpen }) {
      const hostRef = useRef(null)
      const [width, setWidth] = useState(360)
      const [hoverId, setHoverId] = useState(null)
      useLayoutEffect(() => {
        const element = hostRef.current
        if (element === null) return undefined
        const measure = () => setWidth(element.clientWidth || 360)
        measure()
        const observer = new ResizeObserver(measure)
        observer.observe(element)
        return () => observer.disconnect()
      }, [])

      const nodeIds = useMemo(() => diagramNodes(model.pairs, scope), [model, scope])

      // One arrow per pair of sessions; the busier direction sets the flow and
      // the other direction only adds an arrow head at the start.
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
          const main = [...edge.pairs].sort((left, right) => (right.messages + right.live.length) - (left.messages + left.live.length) || right.lastAt - left.lastAt)[0]
          return { ...edge, src: main.from, dst: main.to, both: edge.pairs.length > 1, state: edgeState(edge.pairs) }
        })
      }, [model, nodeIds])

      const layout = useMemo(() => {
        const lined = layoutDiagram(nodeIds, edges, rank, width)
        if (!lined.wrapped || lined.cols > 1 || width >= DIAGRAM_WIDE) return lined
        return layoutDiagram(nodeIds, edges, rank, DIAGRAM_WIDE)
      }, [nodeIds, edges, rank, width])
      // Fit the panel: a layout that needed two columns shrinks rather than
      // wrapping into one.
      const scale = Math.min(1, width / Math.max(layout.width, 1))
      const routes = useMemo(() => {
        const boxes = [...layout.boxes.values()]
        const context = { boxes }
        let minX = Infinity
        let maxX = -Infinity
        for (const box of boxes) {
          minX = Math.min(minX, box.x)
          maxX = Math.max(maxX, box.x + box.w)
        }
        // Routed connectors travel in a lane at the canvas edge. Two of them on
        // the same side would cross each other, so they take turns between the
        // two slots and read as a bundle instead.
        const used = { left: 0, right: 0 }
        return edges.map(edge => {
          const from = layout.boxes.get(edge.src)
          const to = layout.boxes.get(edge.dst)
          if (from === undefined || to === undefined) return null
          if (!needsRouting(from, to, context)) return { edge, ...straightRoute(from, to) }
          const side = to.x + to.w / 2 >= from.x + from.w / 2 ? 'right' : 'left'
          const slot = used[side]++ % 2
          const lane = side === 'right' ? maxX + LANE_INSET + slot * LANE_PITCH : minX - LANE_INSET - slot * LANE_PITCH
          return { edge, ...routedRoute(from, to, lane) }
        }).filter(Boolean)
      }, [edges, layout])

      const order = useMemo(() => [...nodeIds].sort((left, right) => {
        const a = layout.boxes.get(left)
        const b = layout.boxes.get(right)
        return (a?.y ?? 0) - (b?.y ?? 0) || (a?.x ?? 0) - (b?.x ?? 0)
      }), [nodeIds, layout])

      const focus = hoverId !== null && layout.boxes.has(hoverId) ? hoverId : null
      const touching = edge => focus !== null && (edge.src === focus || edge.dst === focus)
      const near = new Set(focus === null ? [] : [focus, ...edges.filter(touching).flatMap(edge => [edge.src, edge.dst])])
      // The legend says what an arrow means, so it only lists the arrows this
      // diagram actually draws: no arrows, no legend.
      const states = new Set(edges.map(edge => edge.state))
      const legend = [
        { state: 'idle', key: 'dg.legend.sent', head: true },
        { state: 'live', key: 'dg.legend.live' },
        { state: 'waiting', key: 'dg.legend.waiting' },
      ].filter(item => states.has(item.state))
      // The canvas is fitted to the panel, so it can never be wider than it.
      // The width is FLOORED inside the measured width, because a fraction of a
      // pixel over it is all it takes for the panel to grow a horizontal
      // scrollbar over a diagram that already fits.
      const canvasW = Math.min(Math.floor(layout.width * scale), width)
      const canvasH = Math.floor(layout.height * scale)

      const legendEl = legend.length === 0 ? null : h('div', { className: 'shb-dg-legend' },
        legend.map(item => h('span', { key: item.state },
          h('svg', { width: 20, height: 8, 'aria-hidden': true },
            item.head
              ? [h('path', { key: 'line', d: 'M1 4h13', className: 'shb-legend-line' }), h('path', { key: 'head', d: 'M12 1l4 3-4 3', className: 'shb-legend-line' })]
              : h('path', { d: 'M1 4h18', className: 'shb-legend-line', 'data-state': item.state })),
          t(item.key))))

      return h('div', { className: 'shb-dg' },
        h('div', { className: 'shb-dg-scroll', ref: hostRef, role: 'group', 'aria-label': t('dg.label') },
          h('div', { className: 'shb-dg-sizer', style: { width: canvasW, height: canvasH } },
          h('div', {
            className: 'shb-dg-inner',
            style: { width: round(layout.width), height: round(layout.height), transform: scale === 1 ? undefined : `scale(${scale})` },
          },
            h('svg', { className: 'shb-dg-edges', width: round(layout.width), height: round(layout.height), 'aria-hidden': true },
              h('defs', null, ['idle', 'live', 'queued', 'waiting'].map(state => h('marker', {
                key: state, id: `shb-arrow-${state}`, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse', markerUnits: 'userSpaceOnUse',
              }, h('path', { d: 'M0 0 L10 5 L0 10 z', className: 'shb-arrow', 'data-state': state })))),
              routes.map(route => h('path', {
                key: route.edge.key,
                d: route.d,
                className: 'shb-dg-edge',
                'data-state': route.edge.state,
                'data-dim': focus !== null && !touching(route.edge) ? 'true' : undefined,
                markerEnd: `url(#shb-arrow-${route.edge.state})`,
                markerStart: route.edge.both ? `url(#shb-arrow-${route.edge.state})` : undefined,
              }))),
            routes.map(route => {
              // A handoff at rest says nothing that its card does not already
              // say; it only speaks when the reader points at one of its ends.
              if (route.edge.state === 'idle' && !touching(route.edge)) return null
              const messages = route.edge.pairs.reduce((sum, pair) => sum + pair.messages, 0)
              return h('span', {
                key: route.edge.key,
                className: 'shb-dg-chip',
                'data-state': route.edge.state,
                'data-dim': focus !== null && !touching(route.edge) ? 'true' : undefined,
                style: { left: round(route.mx), top: round(route.my) },
                title: edgeTip(route.edge.pairs, model, t, now),
              },
              route.edge.state === 'idle' ? null : h('span', { className: 'shb-pulse', 'aria-hidden': true }),
              h('span', { className: 'shb-chip-text' }, edgeLabel(route.edge.state, messages, t)))
            }),
            order.map((id, index) => h(SessionCard, {
              key: id,
              id,
              index,
              box: layout.boxes.get(id),
              model,
              t,
              now,
              currentId,
              focus: id === focus,
              dim: focus !== null && !near.has(id),
              onSelect,
              onOpen,
              onHover: setHoverId,
            }))))),
        legendEl)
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

    /** The saved view. The diagram is the page; the list is the fallback for a
     *  long tail of sessions. The two spellings shipped before the diagram are
     *  mapped onto these instead of being dropped. */
    function readView() {
      try {
        const saved = window.localStorage.getItem(VIEW_KEY)
        return saved === 'list' || saved === 'tree' ? 'list' : 'diagram'
      } catch { return 'diagram' }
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
          const target = [...(rootRef.current?.querySelectorAll('.shb-row, .shb-dg-slot') ?? [])].find(element => element.dataset.id === id)
          target?.querySelector('button')?.focus()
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
          h('div', { className: 'shb-switch', role: 'group', 'aria-label': t('view.label') },
            h('button', { type: 'button', className: 'shb-icon-button', 'aria-pressed': view === 'diagram', 'aria-label': t('view.diagram'), title: t('view.diagram'), onClick: () => setView('diagram') }, h(DiagramIcon)),
            h('button', { type: 'button', className: 'shb-icon-button', 'aria-pressed': view === 'list', 'aria-label': t('view.list'), title: t('view.list'), onClick: () => setView('list') }, h(ListIcon))),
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

        // The diagram is the whole panel — its canvas fills the body, and the
        // body itself never scrolls (see `.shb-body[data-view="diagram"]`), so
        // the panel has exactly one scroller and no second scrollbar.
        const diagramMode = !firstLoad && scope.size > 0 && view === 'diagram'
        let body
        if (firstLoad) {
          body = board.error === null ? h('div', { className: 'shb-empty', role: 'status' }, t('loading')) : null
        } else if (scope.size === 0) {
          body = h('div', { className: 'shb-empty' },
            h('p', null, filter === 'working' ? t('empty.working') : filter === 'linked' ? t('empty.linked', { window: windowLabel }) : t('empty.all')),
            filter === 'linked' || (filter === 'working' && counts.linked === 0) ? h('p', { className: 'shb-empty-hint' }, t('empty.hint')) : null,
            filter === 'working' && counts.all > 0 ? h('button', { type: 'button', className: 'shb-outline', onClick: () => setFilter('all') }, t('empty.showAll')) : null)
        } else if (diagramMode) {
          // The diagram is the page, handoffs or not: a session with no handoff
          // is still a session at work, and a box of its own says so.
          body = h(DiagramView, { model, scope, rank, t, now, currentId, onSelect: select, onOpen: openSession })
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
          h('div', { className: 'shb-body', 'data-view': diagramMode ? 'diagram' : undefined }, body))
      }
    }

    // ---- styles ------------------------------------------------------------------
    // Better Sidebar's Tasks language: 12px body, 11px meta, 28px controls,
    // l1/l2 hairlines, no shadow in flow, one accent (business-primary), amber
    // only for a handoff that waits for an answer.

    const CSS = `
.shb-root{--shb-live:var(--dsw-alias-state-business-primary,var(--dsw-alias-brand-primary,#3b82f6));--shb-warn:var(--dsw-alias-state-warn-primary,#d99a06);--shb-l1:var(--dsw-alias-border-l1,rgba(127,127,127,.12));--shb-l2:var(--dsw-alias-border-l2,rgba(127,127,127,.2));flex:1;min-width:0;min-height:0;height:100%;display:flex;flex-direction:column;overflow:hidden;color:var(--dsw-alias-label-primary,inherit);font:var(--dsw-font-xxs-12,400 12px/18px system-ui);-webkit-font-smoothing:antialiased;container-type:inline-size;container-name:shb}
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
.shb-body{flex:1;min-height:0;overflow:auto;overflow-x:hidden;padding:2px 0 40px;scrollbar-width:thin}
/* The diagram IS the panel: its canvas fills the body and the body itself does
   not scroll, so the panel has one scroller (the canvas) and the legend stays
   pinned to the bottom instead of floating under a short diagram. */
.shb-body[data-view="diagram"]{display:flex;flex-direction:column;overflow:hidden;padding:0}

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

/* diagram: a dotted canvas of session cards, arrows between them.

   The card is the Tasks graph's two-segment recipe at the side card's own
   scale: an identity segment over the state's faint tint, and a bar carrying
   what the session is doing. Its HEIGHT IS FIXED, because the layout hands the
   card an exact box and draws the arrows from that box — the card clips
   instead of growing, so a long name can never push the diagram out of shape. */
.shb-dg{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column}
/* Never a horizontal scrollbar: the canvas is fitted to the panel's width, so
   the only scroll the diagram ever needs is down. */
.shb-dg-scroll{flex:1;min-width:0;min-height:0;overflow-x:hidden;overflow-y:auto;scrollbar-width:thin;background-image:radial-gradient(circle,var(--shb-l2) .7px,transparent .7px);background-size:16px 16px;background-position:0 0}
/* The sizer is the canvas at the size the view draws it: a scaled canvas (see
   DIAGRAM_WIDE) sits inside it, and the clip keeps the unscaled layout wider
   than the sizer from ever asking the panel for a scrollbar. */
.shb-dg-sizer{position:relative;overflow:hidden}
.shb-dg-inner{position:absolute;top:0;left:0;transform-origin:0 0;overflow:hidden}
.shb-dg-edges{position:absolute;top:0;left:0;overflow:visible;pointer-events:none}

/* A connector leaves the sender's bottom edge and enters the receiver's top
   edge: ink at rest, the accent while the receiver works on it, amber — wider,
   so it reads through the dashed ink of everything else — while it waits for
   an answer. Dashes march along the live states because motion says "in
   flight" faster than any label. */
.shb-dg-edge{fill:none;stroke:var(--dsw-alias-label-tertiary,#888);stroke-width:1.5;stroke-linecap:round;transition:opacity .18s ease,d .3s cubic-bezier(.2,.9,.25,1)}
.shb-dg-edge[data-state="live"]{stroke:var(--shb-live);stroke-dasharray:6 5;animation:shb-flow 1s linear infinite}
.shb-dg-edge[data-state="queued"]{stroke:var(--shb-live);stroke-dasharray:2 5}
.shb-dg-edge[data-state="waiting"]{stroke:var(--shb-warn);stroke-width:2;stroke-dasharray:7 4;animation:shb-flow 1.5s linear infinite}
.shb-dg-edge[data-dim="true"],.shb-dg-chip[data-dim="true"]{opacity:.25}
.shb-arrow{fill:var(--dsw-alias-label-tertiary,#888)}
.shb-arrow[data-state="live"],.shb-arrow[data-state="queued"]{fill:var(--shb-live)}
.shb-arrow[data-state="waiting"]{fill:var(--shb-warn)}

/* The state chip on a link. It sits ON the curve, so it is painted like the
   cards (layer-1 fill) and rides above the arrows. */
.shb-dg-chip{position:absolute;z-index:2;display:inline-flex;align-items:center;gap:4px;max-width:160px;height:17px;padding:0 6px;transform:translate(-50%,-50%);border:1px solid var(--shb-l2);border-radius:9px;background:var(--dsw-alias-bg-layer-1,#fff);font:var(--dsw-font-xxxs-11,400 11px/15px system-ui);color:var(--dsw-alias-label-secondary,inherit);white-space:nowrap;overflow:hidden;cursor:default;transition:left .3s cubic-bezier(.2,.9,.25,1),top .3s cubic-bezier(.2,.9,.25,1),opacity .18s ease}
.shb-dg-chip[data-state="live"],.shb-dg-chip[data-state="queued"]{color:var(--shb-live);border-color:color-mix(in srgb,var(--shb-live) 42%,transparent)}
.shb-dg-chip[data-state="waiting"]{color:var(--dsw-alias-state-warn-label,var(--shb-warn));border-color:color-mix(in srgb,var(--shb-warn) 55%,transparent);background:color-mix(in srgb,var(--shb-warn) 12%,var(--dsw-alias-bg-layer-1,#fff))}

/* ── the session card ─────────────────────────────────────────────────── */

.shb-dg-slot{position:absolute;top:0;left:0;transition:transform .3s cubic-bezier(.2,.9,.25,1)}
.shb-dg-card{position:relative;display:flex;flex-direction:column;width:100%;height:100%;padding:0;border:1px solid var(--shb-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1,#fff);overflow:hidden;text-align:left;cursor:pointer;animation:shb-card-in .32s cubic-bezier(.2,.9,.25,1.06) backwards}
.shb-dg-card:hover{border-color:color-mix(in srgb,var(--shb-live) 45%,var(--shb-l2))}
.shb-dg-card[data-status="working"]{--shb-tint:8%;--shb-tone:var(--shb-live);border-color:color-mix(in srgb,var(--shb-live) 42%,transparent)}
.shb-dg-card[data-status="waiting"]{--shb-tint:12%;--shb-tone:var(--shb-warn);border-color:color-mix(in srgb,var(--shb-warn) 58%,transparent)}
.shb-dg-card[data-status="asked"]{--shb-tint:8%;--shb-tone:var(--shb-warn);border-color:color-mix(in srgb,var(--shb-warn) 46%,transparent)}
.shb-dg-card[data-status="queued"]{--shb-tint:4%;--shb-tone:var(--shb-live);border-style:dashed;border-color:color-mix(in srgb,var(--shb-live) 45%,transparent)}
.shb-dg-card[data-status="archived"],.shb-dg-card[data-status="missing"]{--shb-tint:0%;border-style:dashed;opacity:.72}
/* This conversation: the accent edge, the way the Tasks graph marks its root. */
.shb-dg-card[data-current="true"]{border-color:var(--shb-live);border-width:2px}
.shb-dg-card[data-dim="true"]{opacity:.42}
.shb-dg-card[data-focus="true"]{border-color:color-mix(in srgb,var(--shb-live) 55%,var(--shb-l2))}

.shb-dg-top{flex:1;min-height:0;display:flex;flex-direction:column;gap:2px;padding:6px 9px 5px;overflow:hidden;background:color-mix(in srgb,var(--shb-tone,var(--shb-live)) var(--shb-tint,0%),var(--dsw-alias-bg-layer-1,#fff))}
.shb-dg-head{flex:none;display:flex;align-items:center;gap:6px;height:15px;min-width:0}
.shb-dg-where{flex:1;min-width:0;text-align:right;font:var(--dsw-font-xxxs-11,400 11px/15px system-ui);color:var(--dsw-alias-label-tertiary,inherit);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.shb-dg-where[data-current="true"]{color:var(--shb-live)}

/* The state pill. It is the card's one strong colour, so a narrow card can be
   read from its top-left corner alone. */
.shb-dg-pill{flex:none;display:inline-flex;align-items:center;height:15px;padding:0 5px;border:1px solid var(--shb-l2);border-radius:4px;font:var(--dsw-font-xxxs-11,400 11px/13px system-ui);white-space:nowrap}
.shb-dg-pill[data-status="working"]{color:var(--shb-live);border-color:color-mix(in srgb,var(--shb-live) 40%,transparent);background:color-mix(in srgb,var(--shb-live) 13%,transparent)}
.shb-dg-pill[data-status="queued"]{color:var(--shb-live);border-color:color-mix(in srgb,var(--shb-live) 35%,transparent);border-style:dashed}
.shb-dg-pill[data-status="waiting"]{color:var(--dsw-alias-state-warn-label,var(--shb-warn));border-color:color-mix(in srgb,var(--shb-warn) 50%,transparent);background:color-mix(in srgb,var(--shb-warn) 15%,transparent)}
.shb-dg-pill[data-status="asked"]{color:var(--dsw-alias-state-warn-label,var(--shb-warn));border-color:color-mix(in srgb,var(--shb-warn) 40%,transparent)}
.shb-dg-pill[data-status="archived"],.shb-dg-pill[data-status="missing"]{color:var(--dsw-alias-label-tertiary,inherit)}

/* The name: two lines, so a long session title stays whole instead of
   ellipsizing to two characters. */
.shb-dg-name{flex:none;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;overflow-wrap:anywhere;font:var(--dsw-font-xxs-strong-12,600 12px/17px system-ui);color:var(--dsw-alias-label-primary,inherit)}
/* What the session is carrying: the message it works on, the question it waits
   on, or the newest thing another session said to it. */
.shb-dg-preview{flex:none;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;overflow-wrap:anywhere;margin-top:2px;font-size:10px;line-height:13px;color:var(--dsw-alias-label-secondary,inherit)}
.shb-dg-preview[data-empty="true"]{color:var(--dsw-alias-label-tertiary,inherit)}

.shb-dg-bar{position:relative;flex:none;display:flex;align-items:center;gap:5px;height:22px;padding:0 8px;border-top:1px solid var(--shb-l2);background:var(--dsw-alias-bg-base,transparent);font:var(--dsw-font-xxxs-11,400 11px/16px system-ui);color:var(--dsw-alias-label-secondary,inherit);overflow:hidden}
.shb-dg-activity{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.shb-dg-card[data-status="working"] .shb-dg-activity,.shb-dg-card[data-status="queued"] .shb-dg-activity{color:var(--shb-live)}
.shb-dg-card[data-status="waiting"] .shb-dg-activity,.shb-dg-card[data-status="asked"] .shb-dg-activity{color:var(--dsw-alias-state-warn-label,var(--shb-warn))}
.shb-dg-time{flex:none;font-family:var(--ds-font-family-code,monospace);font-size:10px;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-tertiary,inherit)}

/* Working: a light band sweeps the bar, the same motion the conversation's
   shimmer uses. Decoration only — the state word carries the information. */
.shb-dg-bar[data-running="true"]::after{content:'';position:absolute;top:0;bottom:0;left:0;width:100%;background-image:linear-gradient(90deg,transparent 0%,color-mix(in srgb,var(--shb-live) 20%,transparent) 50%,transparent 100%);transform:translateX(-100%);animation:shb-bar-sweep 1.5s cubic-bezier(.33,0,.67,1) infinite;pointer-events:none}

.shb-dg-legend{flex:none;display:flex;flex-wrap:wrap;gap:2px 12px;padding:6px 12px 8px;border-top:1px solid var(--shb-l1);color:var(--dsw-alias-label-tertiary,inherit);font:var(--dsw-font-xxxs-11,400 11px/16px system-ui)}
.shb-dg-legend span{display:inline-flex;align-items:center;gap:5px;white-space:nowrap}
.shb-dg-legend svg{overflow:visible}
.shb-legend-line{fill:none;stroke:var(--dsw-alias-label-tertiary,#888);stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
.shb-legend-line[data-state="live"]{stroke:var(--shb-live);stroke-dasharray:4 3}
.shb-legend-line[data-state="waiting"]{stroke:var(--shb-warn);stroke-width:2;stroke-dasharray:4 3}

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
.shb-detail-body{flex:1;min-width:0;min-height:0;overflow-x:hidden;overflow-y:auto;padding:12px 14px 40px;scrollbar-width:thin}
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
/* A card ARRIVES: a small rise and scale-up with a slight overshoot, staggered
   by the graph's inline delay, so a card that a poll adds reads as motion and
   not as a repaint. Mount-only — the page's own poll never replays it. */
@keyframes shb-card-in{from{opacity:0;transform:translateY(6px) scale(.965)}to{opacity:1;transform:none}}
@keyframes shb-bar-sweep{0%{transform:translateX(-100%)}66.6667%,100%{transform:translateX(100%)}}
/* Motion is decoration everywhere in this page: every state it draws is also
   written in words and colour. */
@media (prefers-reduced-motion: reduce){
  .shb-dot svg,.shb-dg-edge,.shb-dg-card,.shb-dg-bar::after,.shb-pulse,.shb-icon-button svg{animation:none!important}
  .shb-dg-slot,.shb-dg-chip{transition:none!important}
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
