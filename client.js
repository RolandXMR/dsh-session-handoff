/**
 * dsh-session-handoff — browser half: the Sessions side card.
 *
 * A "Sessions" tab in Better Sidebar's side card (beside Files, Tasks, and
 * Side chat). It answers two questions at a glance: which sessions are
 * working right now, and which session handed work to which. A second view
 * lists what happened between them. It is built from the same kit as the
 * Memory card (dsh-session-memory), so the two read as one family; its
 * diagram keeps the scale of Better Sidebar's Tasks graph.
 *
 * - Header: the Map / Activity tabs (a dot marks unseen activity), how many
 *   sessions work or wait for an answer, and refresh.
 * - The strip at the bottom: the legend and how far back handoffs count.
 * - The diagram: every session is a card, a sender above the sessions it
 *   handed work to, and every handoff an arrow whose colour and motion carry
 *   its state; this conversation is marked, and a group of sessions that share
 *   no handoff sits in a band of its own.
 * - The window: click a card and a small window opens beside it — what the
 *   session is doing now, the sessions it is linked to, and its handoff
 *   history, with Open session to switch to it. The page itself never changes
 *   under the reader; Escape or a click outside closes the window.
 * - Activity: a day-grouped feed, newest first, of sessions creating,
 *   messaging, replying to, asking, answering, commanding, archiving, and
 *   deleting one another, from the Host's activity log (backfilled from the
 *   transcript history). Tinted count tiles on top show or hide each kind,
 *   as in the Memory card's Activity. Names open the same window; the bottom
 *   strip counts the rows and scopes them to all sessions or this
 *   conversation.
 *
 * Without Better Sidebar the same view registers as a tab of DSH's own right
 * sidebar. Data comes from the Host route `api/session-handoff/board`,
 * polled while the tab is visible. Plain React without JSX, so the bundle
 * needs no build step; every colour is a --dsw-* theme token and the type
 * follows DSH's own font.
 */
window.__ModuleLoader__.load({
  id: 'dsh-session-handoff',
  factory(require) {
    const React = require('react')
    const { createPortal } = require('react-dom')
    const h = React.createElement
    const { useState, useEffect, useMemo, useRef, useCallback, useLayoutEffect } = React

    /** This card's prefix for class names and custom properties. */
    const P = 'shb'

    // ==== side-card kit: begin ====================================================
    //
    // Shared by Artifacts (dsh-session-artifacts), Sessions (dsh-session-handoff),
    // and Memory (dsh-session-memory): one type scale, softly tinted blocks, controls,
    // activity timeline, and accessible selected/focus/reduced-motion states.
    //
    // Keep this entire marked block byte-identical in all three plugins. It is
    // copied, not imported, so each ships one browser file without a build step
    // and works independently. kit- names take the local prefix P at runtime.
    //
    // Identity uses --kit-brand; data-tone is reserved for semantic states:
    // accent, done, ok, warn, danger, neutral. Fine print remains compact only
    // where geometry requires it; normal metadata is 12px and body copy 13–14px.

    const KIT_CSS = `
:where(.kit-root,.kit-float){
  --kit-family:var(--dsw-font-family,system-ui,sans-serif);
  --kit-mono:var(--ds-font-family-code,ui-monospace,monospace);
  --kit-font-body:400 14px/22px var(--kit-family);
  --kit-font-strong:600 14px/20px var(--kit-family);
  --kit-font-small:400 13px/20px var(--kit-family);
  --kit-font-meta:400 12px/18px var(--kit-family);
  --kit-font-micro:400 11px/14px var(--kit-family);
  --kit-font-eyebrow:600 12px/18px var(--kit-family);
  --kit-ink:var(--dsw-alias-label-primary,#20242c);
  --kit-ink-2:var(--dsw-alias-label-secondary,#525b68);
  --kit-ink-3:color-mix(in srgb,var(--dsw-alias-label-tertiary,#737b87) 70%,var(--kit-ink-2));
  --kit-accent:var(--dsw-alias-state-business-primary,var(--dsw-alias-brand-primary,#3b82f6));
  --kit-done:var(--dsw-alias-state-done-primary,var(--dsw-alias-button-info-fill,#6b5cff));
  --kit-ok:var(--dsw-alias-state-success-primary,#1f9d55);
  --kit-warn:var(--dsw-alias-state-warn-primary,#d99a06);
  --kit-warn-ink:var(--dsw-alias-state-warn-label,color-mix(in srgb,var(--kit-warn) 65%,var(--kit-ink)));
  --kit-danger:var(--dsw-alias-state-error-primary,#d33);
  --kit-l1:var(--dsw-alias-border-l1,rgba(127,127,127,.12));
  --kit-l2:var(--dsw-alias-border-l2,rgba(127,127,127,.2));
  --kit-base:var(--dsw-alias-bg-base,#fff);
  --kit-layer:var(--dsw-alias-bg-layer-1,#fff);
  --kit-hover:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1));
  --kit-surface:color-mix(in srgb,var(--kit-ink) 3%,var(--kit-base));
  --kit-radius:10px;--kit-control-radius:8px;--kit-gutter:16px;
  color:var(--kit-ink);font:var(--kit-font-small);-webkit-font-smoothing:antialiased
}
:where(.kit-root,.kit-float) :where(*,*::before,*::after){box-sizing:border-box}
/* Keep resets below the specificity of the individual components. */
:where(.kit-root,.kit-float) :is(button,input,textarea){font:inherit;color:inherit}
:where(.kit-root,.kit-float) :focus-visible{outline:2px solid var(--kit-accent);outline-offset:-2px}
:where(.kit-root,.kit-float) [data-tone="accent"]{--kit-tone:var(--kit-accent);--kit-tone-ink:color-mix(in srgb,var(--kit-accent) 82%,var(--kit-ink))}
:where(.kit-root,.kit-float) [data-tone="done"]{--kit-tone:var(--kit-done);--kit-tone-ink:color-mix(in srgb,var(--kit-done) 82%,var(--kit-ink))}
:where(.kit-root,.kit-float) [data-tone="ok"]{--kit-tone:var(--kit-ok);--kit-tone-ink:color-mix(in srgb,var(--kit-ok) 82%,var(--kit-ink))}
:where(.kit-root,.kit-float) [data-tone="warn"]{--kit-tone:var(--kit-warn);--kit-tone-ink:var(--kit-warn-ink)}
:where(.kit-root,.kit-float) [data-tone="danger"]{--kit-tone:var(--kit-danger);--kit-tone-ink:color-mix(in srgb,var(--kit-danger) 82%,var(--kit-ink))}
:where(.kit-root,.kit-float) [data-tone="neutral"]{--kit-tone:var(--kit-ink-3);--kit-tone-ink:var(--kit-ink-2)}
.kit-root{flex:1;min-width:0;min-height:0;height:100%;display:flex;flex-direction:column;overflow:hidden;container-type:inline-size;container-name:kit-box}
.kit-icon{flex:none;display:block}
.kit-mono{font-family:var(--kit-mono);font-size:12px;overflow-wrap:anywhere}
.kit-faint{margin:0;color:var(--kit-ink-3);font:var(--kit-font-meta)}
.kit-eyebrow{font:var(--kit-font-eyebrow);color:var(--kit-ink-2)}
.kit-pulse{flex:none;width:5px;height:5px;border-radius:50%;background:currentColor;animation:kit-pulse 1.4s ease-in-out infinite}

/* A calm, consistent toolbar; identity colour is separate from status colour. */
.kit-header{flex:none;display:flex;align-items:center;gap:8px;height:48px;padding:0 10px 0 var(--kit-gutter);border-bottom:1px solid var(--kit-l1);background:var(--kit-surface)}
.kit-views{flex:none;align-self:stretch;display:flex;gap:16px;margin-right:4px}
.kit-views button{position:relative;display:inline-flex;align-items:center;gap:5px;padding:0;border:0;background:transparent;color:var(--kit-ink-2);font:var(--kit-font-small);font-weight:500;white-space:nowrap;cursor:pointer}
.kit-views button:hover{color:var(--kit-ink)}
.kit-views button[aria-selected="true"]{color:var(--kit-ink);font-weight:600}
.kit-views button[aria-selected="true"]::after{content:'';position:absolute;left:0;right:0;bottom:0;height:2px;border-radius:2px;background:var(--kit-brand,var(--kit-accent))}
.kit-badge{min-width:18px;height:18px;padding:0 5px;border-radius:5px;background:var(--kit-hover);color:var(--kit-ink-2);font:var(--kit-font-micro);line-height:18px;text-align:center;font-variant-numeric:tabular-nums}
.kit-new-dot{position:absolute;top:10px;right:-7px;width:5px;height:5px;border-radius:50%;background:var(--kit-accent)}
.kit-summary{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right;font:var(--kit-font-meta);color:var(--kit-ink-3)}
.kit-summary[data-tone],.kit-summary [data-tone]{color:var(--kit-tone-ink)}
.kit-icon-button{flex:none;display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;padding:0;border:0;border-radius:var(--kit-control-radius);background:transparent;color:var(--kit-ink-2);cursor:pointer}
.kit-icon-button:hover:not(:disabled){background:var(--kit-hover);color:var(--kit-ink)}
.kit-icon-button:disabled{opacity:.4;cursor:default}
.kit-icon-button[data-size="small"]{width:24px;height:24px;border-radius:6px}
.kit-icon-button[data-spin="true"] svg{animation:kit-spin .8s linear infinite}
.kit-icon-button[data-done="true"]{color:var(--kit-ok)}
.kit-icon-button[aria-expanded="true"]{background:var(--kit-hover);color:var(--kit-ink)}

/* Compact controls share one surface and retain explicit selected states. */
.kit-segment{flex:none;display:inline-flex;gap:2px;padding:2px;border:1px solid var(--kit-l1);border-radius:var(--kit-control-radius);background:var(--kit-surface)}
.kit-segment button{display:inline-flex;align-items:center;gap:4px;height:24px;padding:0 8px;border:0;border-radius:5px;background:transparent;color:var(--kit-ink-2);font:var(--kit-font-meta);white-space:nowrap;cursor:pointer}
.kit-segment button:hover:not(:disabled){color:var(--kit-ink)}
.kit-segment button[aria-pressed="true"]{background:var(--kit-layer);color:var(--kit-ink);font-weight:600;box-shadow:0 1px 3px color-mix(in srgb,var(--kit-ink) 10%,transparent)}
.kit-segment button:disabled{opacity:.45;cursor:default}
.kit-banner{flex:none;display:flex;align-items:center;justify-content:space-between;gap:8px;margin:12px var(--kit-gutter) 0;color:var(--kit-ink-3);font:var(--kit-font-meta)}
.kit-banner[data-tone]{padding:10px 12px;border:1px solid color-mix(in srgb,var(--kit-tone) 20%,var(--kit-l1));border-radius:var(--kit-radius);background:color-mix(in srgb,var(--kit-tone) 6%,transparent);color:var(--kit-tone-ink);font:var(--kit-font-small)}

/* The body scrolls; a view can instead pin its own toolbar and scroll a child. */
.kit-body{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;overflow-x:hidden;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin}
.kit-body[data-pinned="true"]{overflow:hidden}
.kit-scroll{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;overflow-x:hidden;overflow-y:auto;overscroll-behavior:contain;padding-bottom:20px;scrollbar-width:thin}
.kit-scroll>*{flex:none}
.kit-scroll>.kit-empty{flex:1}
.kit-foot{flex:none;display:flex;align-items:center;gap:8px;min-height:42px;padding:8px var(--kit-gutter);border-top:1px solid var(--kit-l1);background:var(--kit-surface);color:var(--kit-ink-3);font:var(--kit-font-meta)}
.kit-foot-text{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}

/* Empty and loading states use the same rhythm as real content. */
.kit-empty{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:32px 24px;text-align:center;color:var(--kit-ink-3)}
.kit-empty p{margin:0;max-width:300px}
.kit-empty-title{color:var(--kit-ink);font:var(--kit-font-strong)}
.kit-empty-hint{font:var(--kit-font-meta)}
.kit-blank{margin:0;padding:12px 14px;border:1px dashed var(--kit-l2);border-radius:var(--kit-radius);background:var(--kit-surface);color:var(--kit-ink-3)}
.kit-skeleton{display:flex;flex-direction:column;gap:10px;padding:16px var(--kit-gutter)}
.kit-skeleton span{height:60px;border-radius:var(--kit-radius);background:linear-gradient(90deg,var(--kit-l1),var(--kit-l2),var(--kit-l1));background-size:200% 100%;animation:kit-shimmer 1.2s ease-in-out infinite}
.kit-button{flex:none;display:inline-flex;align-items:center;justify-content:center;gap:6px;height:30px;padding:0 11px;border:1px solid var(--kit-l2);border-radius:var(--kit-control-radius);background:transparent;font-weight:500;white-space:nowrap;cursor:pointer}
.kit-button:hover:not(:disabled){background:var(--kit-hover)}
.kit-button[aria-expanded="true"]{background:var(--kit-hover)}
.kit-button:disabled{opacity:.45;cursor:default}
.kit-button[data-size="small"]{height:26px;padding:0 8px;font-weight:400}
.kit-button[data-kind="primary"]{border-color:transparent;background:var(--dsw-alias-button-primary-fill,var(--kit-ink));color:var(--kit-base)}
.kit-button[data-kind="danger"]{border-color:transparent;background:var(--kit-danger);color:#fff}
.kit-button[data-kind="primary"]:hover:not(:disabled),.kit-button[data-kind="danger"]:hover:not(:disabled){opacity:.9}
.kit-button[data-kind="primary"]:hover:not(:disabled){background:var(--dsw-alias-button-primary-fill,var(--kit-ink))}
.kit-button[data-kind="danger"]:hover:not(:disabled){background:var(--kit-danger)}
.kit-button[data-kind="warning"]{border-color:color-mix(in srgb,var(--kit-danger) 30%,transparent);color:var(--kit-danger)}

/* Count tiles retain their semantic colour: a pale fill and a stronger edge. */
.kit-tiles{flex:none;display:flex;align-items:stretch;gap:6px;padding:14px var(--kit-gutter);border-bottom:1px solid var(--kit-l1)}
.kit-tile{flex:1 1 0;min-width:0;display:flex;flex-direction:column;align-items:flex-start;gap:4px;padding:8px;border:1px solid color-mix(in srgb,var(--kit-tone,var(--kit-ink-3)) 45%,var(--kit-base));border-radius:var(--kit-radius);background:color-mix(in srgb,var(--kit-tone,var(--kit-ink-3)) 5%,var(--kit-base));text-align:left;cursor:pointer;transition:background .12s ease,border-color .12s ease}
.kit-tile:hover{background:color-mix(in srgb,var(--kit-tone,var(--kit-ink-3)) 8%,var(--kit-base));border-color:color-mix(in srgb,var(--kit-tone,var(--kit-ink-3)) 60%,var(--kit-base))}
.kit-tile-top{display:flex;align-items:center;gap:6px;min-width:0;max-width:100%}
.kit-tile-top svg{flex:none;color:var(--kit-tone-ink,var(--kit-ink-3))}
.kit-tile-count{min-width:0;overflow:hidden;text-overflow:ellipsis;font:600 16px/20px var(--kit-family);font-variant-numeric:tabular-nums;color:var(--kit-ink)}
.kit-tile-label{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:400 11.5px/16px var(--kit-family);color:var(--kit-ink-2)}
.kit-tile[data-off="true"]{border-color:var(--kit-l2);border-style:dashed;background:transparent}
.kit-tile[data-off="true"] svg{color:var(--kit-ink-3)}
.kit-tile[data-off="true"] .kit-tile-count{color:var(--kit-ink-3)}
.kit-tile[data-off="true"] .kit-tile-label{color:var(--kit-ink-3);text-decoration:line-through;text-decoration-color:currentColor}
.kit-tile[data-empty="true"] .kit-tile-count{color:var(--kit-ink-3)}

/* Sticky day headings, a quiet rail, readable event text and metadata. */
.kit-day{position:sticky;top:0;z-index:1;display:flex;align-items:baseline;gap:8px;margin:0;padding:14px var(--kit-gutter) 10px;background:var(--kit-base);font:var(--kit-font-eyebrow);color:var(--kit-ink-2)}
.kit-day-count{font-weight:400;font-variant-numeric:tabular-nums;color:var(--kit-ink-3)}
.kit-timeline{list-style:none;margin:0;padding:2px var(--kit-gutter) 6px}
.kit-timeline>li{position:relative;display:flex;gap:10px;padding:0 0 20px}
.kit-timeline>li:not(:last-child)::before{content:'';position:absolute;left:12.5px;top:30px;bottom:5px;width:1px;background:var(--kit-l1)}
.kit-timeline>li[data-fresh="true"]{animation:kit-drop .38s cubic-bezier(.2,.9,.25,1.04) backwards}
.kit-tl-icon{flex:none;display:flex;align-items:center;justify-content:center;width:26px;height:26px;border-radius:8px;border:1px solid color-mix(in srgb,var(--kit-tone,var(--kit-ink-3)) 20%,var(--kit-l1));background:color-mix(in srgb,var(--kit-tone,transparent) 6%,var(--kit-base));color:var(--kit-tone-ink,var(--kit-ink-3))}
.kit-tl-main{flex:1;min-width:0;padding-top:2px}
.kit-tl-text{color:var(--kit-ink-2);overflow-wrap:anywhere}
.kit-tl-text::after{content:'';display:table;clear:both}
.kit-tl-time{float:right;margin-left:10px;font:var(--kit-font-meta);line-height:20px;font-variant-numeric:tabular-nums;color:var(--kit-ink-3);white-space:nowrap}
.kit-tl-name{font-weight:600;color:var(--kit-ink)}
.kit-chips{display:flex;flex-wrap:wrap;gap:5px;margin-top:6px}
.kit-chip{display:inline-flex;align-items:center;gap:4px;max-width:100%;height:22px;padding:0 7px;border:1px solid var(--kit-l1);border-radius:6px;background:var(--kit-surface);color:var(--kit-ink-2);font:var(--kit-font-meta);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.kit-chip.kit-mono{font-family:var(--kit-mono);font-size:11.5px}
.kit-chip[data-tone]{border-color:color-mix(in srgb,var(--kit-tone) 25%,var(--kit-l1));color:var(--kit-tone-ink)}
.kit-chip[data-fill="true"]{background:color-mix(in srgb,var(--kit-tone,var(--kit-ink-3)) 7%,transparent)}
.kit-chip[data-dashed="true"]{border-style:dashed}
.kit-quote{margin-top:8px;padding:0 9px;border-left:2px solid color-mix(in srgb,var(--kit-tone,var(--kit-ink-3)) 35%,var(--kit-l1));border-radius:0 6px 6px 0;background:var(--kit-surface);color:var(--kit-ink-2);display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;overflow-wrap:anywhere}

/* Keep labels at ordinary sidebar widths; only the tightest layout drops them. */
@container kit-box (max-width:340px){.kit-tiles{gap:4px}.kit-tile{padding:7px 5px}.kit-tile-top{gap:4px}.kit-tile-label{font-size:11px}}
@container kit-box (max-width:280px){.kit-tile{align-items:center}.kit-tile-label{display:none}.kit-header{gap:5px}.kit-views{gap:12px}}
@container kit-box (max-width:300px){.kit-header .kit-summary{display:none}}
@media (hover:none){.kit-icon-button{min-width:30px;min-height:30px}}
@keyframes kit-spin{to{transform:rotate(360deg)}}
@keyframes kit-pulse{0%,100%{opacity:1}50%{opacity:.35}}
@keyframes kit-shimmer{0%{background-position:100% 0}100%{background-position:-100% 0}}
@keyframes kit-rise{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
@keyframes kit-drop{from{opacity:0;transform:translateY(-6px)}to{opacity:1;transform:none}}
/* Motion is decoration: every state is also written in words. */
@media (prefers-reduced-motion: reduce){
  :where(.kit-root,.kit-float),:where(.kit-root,.kit-float) :where(*,*::before,*::after){animation:none!important;transition:none!important}
}
`

    /** A stylesheet written with `kit-` names, under this card's own prefix. */
    const kitCss = text => text.replace(/\bkit-/gu, `${P}-`)

    function readStored(key) {
      try { return window.localStorage.getItem(key) } catch { return null }
    }

    function writeStored(key, value) {
      try { window.localStorage.setItem(key, value) } catch { /* storage is off; the choice lasts this page */ }
    }

    /** The kinds of activity a reader has hidden, kept across reloads: [hidden, toggle]. */
    function useHidden(key, kinds, initial = []) {
      const [hidden, setHidden] = useState(() => {
        try {
          const stored = readStored(key)
          const list = stored === null ? initial : JSON.parse(stored)
          return new Set(Array.isArray(list) ? list.filter(kind => kinds.includes(kind)) : initial)
        } catch { return new Set(initial) }
      })
      const toggle = useCallback(kind => setHidden((previous) => {
        const next = new Set(previous)
        if (next.has(kind)) next.delete(kind)
        else next.add(kind)
        writeStored(key, JSON.stringify([...next]))
        return next
      }), [key])
      return [hidden, toggle]
    }

    function Icon({ size = 14, d, children, className, ...rest }) {
      return h('svg', { className: `${P}-icon${className ? ` ${className}` : ''}`, width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, ...rest },
        d ? h('path', { d }) : null, children)
    }

    /** The header's view switch, as underlined words: `views` is [{ key, label, title?, badge?, dot? }]. */
    function ViewTabs({ views, value, onChange, label }) {
      return h('div', { className: `${P}-views`, role: 'tablist', 'aria-label': label },
        views.map(view => h('button', {
          key: view.key,
          type: 'button',
          role: 'tab',
          'aria-selected': value === view.key ? 'true' : 'false',
          title: view.title,
          onClick: () => onChange(view.key),
        },
        view.label,
        view.badge ? h('span', { className: `${P}-badge` }, view.badge) : null,
        view.dot ? h('span', { className: `${P}-new-dot`, 'aria-hidden': true }) : null)))
    }

    /** An either-or control: `options` is [{ key, label, title?, icon?, disabled? }]. */
    function Segment({ options, value, onChange, label, title }) {
      return h('div', { className: `${P}-segment`, role: 'group', 'aria-label': label, title },
        options.map(option => h('button', {
          key: option.key,
          type: 'button',
          'aria-pressed': value === option.key ? 'true' : 'false',
          'aria-label': option.title,
          disabled: option.disabled === true,
          onClick: () => onChange(option.key),
        }, option.icon ?? null, option.label)))
    }

    /** One kind of activity as a neutral tile: its glyph, its count, its name. A click hides or shows the kind. */
    function Tile({ tone, icon, count, label, title, shown, onToggle }) {
      return h('button', {
        type: 'button',
        className: `${P}-tile`,
        'data-tone': tone,
        'data-off': shown ? undefined : 'true',
        'data-empty': count === 0 ? 'true' : undefined,
        'aria-pressed': shown ? 'true' : 'false',
        title,
        onClick: onToggle,
      },
      h('span', { className: `${P}-tile-top` }, icon, h('span', { className: `${P}-tile-count` }, String(count))),
      h('span', { className: `${P}-tile-label` }, label))
    }

    /** The heading over one day of a timeline, with how many rows it holds. */
    function DayHead({ label, count }) {
      return h('h3', { className: `${P}-day` }, label, h('span', { className: `${P}-day-count` }, String(count)))
    }

    // ==== side-card kit: end ======================================================

    const NS = 'sessionHandoff'
    const TAB_ID = 'session-handoff:sessions'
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
        'refresh': 'Refresh',
        'window.label': 'Count handoffs from the last',
        'window.day': '24 hours',
        'window.week': '7 days',
        'window.month': '30 days',
        'window.day.short': '24 h',
        'window.week.short': '7 d',
        'window.month.short': '30 d',
        'row.current': 'this conversation',
        'card.here': 'you are here',
        'row.open': 'Double-click to open the session',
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
        'short.idle': 'Idle',
        'short.unread': 'Unread',
        'short.archived': 'Archived',
        'short.missing': 'Deleted',
        'status.queued': 'Message queued',
        'status.idle': 'Idle',
        'status.archived': 'Archived',
        'status.missing': 'Deleted or unavailable',
        'group.ungrouped': 'Ungrouped',
        'empty.working': 'No session is working right now.',
        'empty.hint': 'When a session hands a task to another with session_send or session_create, the two are linked here: the sender on top, the sessions it handed work to beneath it. Sessions that are not working right now are drawn in grey.',
        'scan.reading': 'Reading earlier handoffs ({done} of {total} sessions)…',
        'scan.unavailable': 'Earlier handoffs cannot be read in this DSH version; new ones appear as they happen.',
        'error.load': 'Sessions could not be loaded: {message}',
        'retry': 'Retry',
        'untitled': 'Untitled session',
        'time.now': 'just now',
        'time.min': '{count} min ago',
        'time.hour': '{count} h ago',
        'time.day': '{count} d ago',
        'dur.now': 'under a minute',
        'dur.min': '{count} min',
        'dur.hour': '{count} h',
        'dur.day': '{count} d',
        'detail.session': 'Session',
        'detail.state': 'State',
        'detail.open': 'Open session',
        'detail.copyId': 'Copy id',
        'detail.copied': 'Copied',
        'detail.workspace': 'Workspace',
        'detail.id': 'Session id',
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
        'view.label': 'View',
        'view.map': 'Map',
        'view.activity': 'Activity',
        'view.activityNew': 'Activity: new since you last looked',
        'act.create': '{from} created {to}',
        'act.send': '{from} sent a message to {to}',
        'act.reply.completed': '{from} replied to {to}',
        'act.reply.failed': '{from} failed on the task from {to}',
        'act.reply.cancelled': '{from} stopped the task from {to}',
        'act.request.approval': '{from} asked {to} to approve a tool',
        'act.request.question': '{from} asked {to} a question',
        'act.answer.allowed-once': '{from} allowed the tool {to} asked for',
        'act.answer.rejected': '{from} denied the tool {to} asked for',
        'act.answer.passed-to-user': '{from} passed the request from {to} to the user',
        'act.answer.answered': '{from} answered {to}',
        'act.command.compact': '{from} compacted {to}',
        'act.command.model': '{from} switched the model of {to}',
        'act.command.permission': '{from} changed the permission of {to}',
        'act.archive': '{from} archived {to}',
        'act.unarchive': '{from} unarchived {to}',
        'act.delete': '{from} deleted {to}',
        'act.state.queued': 'Queued',
        'act.state.running': 'Working on it',
        'act.state.completed': 'Replied',
        'act.state.failed': 'Failed',
        'act.state.cancelled': 'Cancelled',
        'act.state.oneWay': 'One-way',
        'act.state.waiting': 'Waiting for an answer',
        'act.state.answered': 'Answered',
        'act.state.partial': 'Partly deleted',
        'act.steer': 'Joined the running turn',
        'act.permission': 'Permission: {value}',
        'act.tool': 'Tool: {tool}',
        'act.re': 'Re “{text}”',
        'act.you': 'This conversation',
        'act.scope.label': 'Show the activity of',
        'act.scope.all': 'All sessions',
        'act.scope.here': 'This conversation',
        'act.count.one': '1 event',
        'act.count.other': '{count} events',
        'act.more': 'Show {count} earlier',
        'act.empty': 'No activity yet.',
        'act.emptyHere': 'This conversation has not worked with another session yet.',
        'act.emptyHint': 'Each time a session creates another, sends it a message, gets its reply, or answers its question, the step is recorded here, newest first.',
        'act.today': 'Today',
        'act.yesterday': 'Yesterday',
        'act.filter.label': 'Show these kinds',
        'act.filter.send': 'Sent',
        'act.filter.reply': 'Replied',
        'act.filter.ask': 'Asked',
        'act.filter.create': 'Created',
        'act.filter.manage': 'Managed',
        'act.filter.sendHint': 'Messages one session sent another',
        'act.filter.replyHint': 'Replies, failed tasks, and stopped tasks',
        'act.filter.askHint': 'Approvals and questions, and their answers',
        'act.filter.createHint': 'Sessions another session created',
        'act.filter.manageHint': 'Model, permission, compact, archive, unarchive, delete',
        'act.filter.hide': 'click to hide',
        'act.hiddenCount': '{count} hidden',
        'act.filter.show': 'click to show',
        'act.filtered': 'Every kind with activity here is hidden. Click a count above to show it again.',
      },
      zh: {
        'title': '会话',
        'description': '正在工作的会话，以及它们之间相互交接的任务',
        'head.working.one': '1 个工作中',
        'head.working.other': '{count} 个工作中',
        'head.waiting.one': '1 个问题待答复',
        'head.waiting.other': '{count} 个问题待答复',
        'head.none': '没有会话在工作',
        'refresh': '刷新',
        'window.label': '统计最近多久的交接',
        'window.day': '24 小时',
        'window.week': '7 天',
        'window.month': '30 天',
        'window.day.short': '24 时',
        'window.week.short': '7 天',
        'window.month.short': '30 天',
        'row.current': '当前对话',
        'card.here': '当前对话',
        'row.open': '双击打开会话',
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
        'short.idle': '空闲',
        'short.unread': '未读',
        'short.archived': '已归档',
        'short.missing': '已删除',
        'status.queued': '消息排队中',
        'status.idle': '空闲',
        'status.archived': '已归档',
        'status.missing': '已删除或不可用',
        'group.ungrouped': '未分组',
        'empty.working': '当前没有正在工作的会话。',
        'empty.hint': '当一个会话用 session_send 或 session_create 把任务交给另一个会话时，二者会在这里相连：发送方在上，接手任务的会话在它下方。当前没有在工作的会话用灰色表示。',
        'scan.reading': '正在读取早先的交接（已读取 {done}/{total} 个会话）…',
        'scan.unavailable': '当前 DSH 版本无法读取早先的交接；新的交接发生时会显示。',
        'error.load': '无法加载会话：{message}',
        'retry': '重试',
        'untitled': '未命名会话',
        'time.now': '刚刚',
        'time.min': '{count} 分钟前',
        'time.hour': '{count} 小时前',
        'time.day': '{count} 天前',
        'dur.now': '不到 1 分钟',
        'dur.min': '{count} 分钟',
        'dur.hour': '{count} 小时',
        'dur.day': '{count} 天',
        'detail.session': '会话',
        'detail.state': '状态',
        'detail.open': '打开会话',
        'detail.copyId': '复制 ID',
        'detail.copied': '已复制',
        'detail.workspace': '工作区',
        'detail.id': '会话 ID',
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
        'view.label': '视图',
        'view.map': '关系图',
        'view.activity': '动态',
        'view.activityNew': '动态：有新记录',
        'act.create': '{from} 创建了 {to}',
        'act.send': '{from} 向 {to} 发送了消息',
        'act.reply.completed': '{from} 回复了 {to}',
        'act.reply.failed': '{from} 处理 {to} 交来的任务失败',
        'act.reply.cancelled': '{from} 停止了 {to} 交来的任务',
        'act.request.approval': '{from} 请 {to} 批准一个工具',
        'act.request.question': '{from} 向 {to} 提了一个问题',
        'act.answer.allowed-once': '{from} 批准了 {to} 请求的工具',
        'act.answer.rejected': '{from} 拒绝了 {to} 请求的工具',
        'act.answer.passed-to-user': '{from} 把 {to} 的请求转给了用户',
        'act.answer.answered': '{from} 答复了 {to}',
        'act.command.compact': '{from} 压缩了 {to} 的上下文',
        'act.command.model': '{from} 切换了 {to} 的模型',
        'act.command.permission': '{from} 更改了 {to} 的权限',
        'act.archive': '{from} 归档了 {to}',
        'act.unarchive': '{from} 取消归档了 {to}',
        'act.delete': '{from} 删除了 {to}',
        'act.state.queued': '排队中',
        'act.state.running': '处理中',
        'act.state.completed': '已回复',
        'act.state.failed': '失败',
        'act.state.cancelled': '已取消',
        'act.state.oneWay': '单向消息',
        'act.state.waiting': '等待答复',
        'act.state.answered': '已答复',
        'act.state.partial': '部分删除',
        'act.steer': '插入了正在运行的回合',
        'act.permission': '权限：{value}',
        'act.tool': '工具：{tool}',
        'act.re': '关于“{text}”',
        'act.you': '当前对话',
        'act.scope.label': '显示哪些会话的动态',
        'act.scope.all': '全部会话',
        'act.scope.here': '当前对话',
        'act.count.one': '1 条动态',
        'act.count.other': '{count} 条动态',
        'act.more': '显示更早的 {count} 条',
        'act.empty': '还没有动态。',
        'act.emptyHere': '当前对话还没有与其他会话往来。',
        'act.emptyHint': '一个会话创建另一个会话、给它发消息、收到它的回复或答复它的问题时，每一步都会记录在这里，最新的在最上面。',
        'act.today': '今天',
        'act.yesterday': '昨天',
        'act.filter.label': '显示这些类型',
        'act.filter.send': '消息',
        'act.filter.reply': '回复',
        'act.filter.ask': '请求',
        'act.filter.create': '创建',
        'act.filter.manage': '管理',
        'act.filter.sendHint': '会话之间发出的消息',
        'act.filter.replyHint': '回复、失败和中止的任务',
        'act.filter.askHint': '批准请求、提问，以及它们的答复',
        'act.filter.createHint': '由其他会话创建的会话',
        'act.filter.manageHint': '切换模型、权限，压缩、归档、取消归档、删除',
        'act.filter.hide': '点击隐藏',
        'act.hiddenCount': '已隐藏 {count} 条',
        'act.filter.show': '点击显示',
        'act.filtered': '这里有动态的类型都被隐藏了，点上面的数字可以重新显示。',
      },
    }

    // ---- data ----------------------------------------------------------------

    async function call(route, body, signal) {
      const response = await fetch(`api/session-handoff/${route}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body ?? {}),
        signal,
      })
      let parsed
      try { parsed = await response.json() } catch { throw new Error(`HTTP ${response.status}`) }
      if (parsed?.ok !== true) throw new Error(parsed?.error?.message ?? `HTTP ${response.status}`)
      return parsed.value
    }

    /**
     * The sessions that finished while the reader was looking at something
     * else — exactly the fact the sidebar marks with its blue dot. It lives in
     * the client's own `uiSession` service (running → stopped, and the session
     * is not the one on screen), so it is read here rather than from the board:
     * it is about the reader, not about the work.
     *
     * Absent in a shell without that service: every session then reads as read.
     */
    function useUnread(ctx) {
      // Looked up on every render rather than once: the panel can mount before
      // that service has published, and a poll re-render then picks it up.
      let source
      try { source = ctx.get?.('uiSession')?.sessionStatus } catch { source = undefined }
      const [snapshot, setSnapshot] = useState(() => (source === undefined ? null : source.getSnapshot()))
      useEffect(() => {
        if (source === undefined) return undefined
        setSnapshot(source.getSnapshot())
        return source.subscribe(() => setSnapshot(source.getSnapshot()))
      }, [source])
      return useMemo(() => {
        const ids = new Set()
        if (snapshot !== null && snapshot !== undefined) {
          for (const [id, status] of snapshot) if (status?.completionUnread === true) ids.add(id)
        }
        return ids
      }, [snapshot])
    }

    /** Share an in-flight request between polling and manual refresh. */
    function useBoard(active) {
      const [state, setState] = useState({ data: null, error: null })
      const pending = useRef(null)
      const alive = useRef(true)
      const scanning = useRef(false)
      useEffect(() => {
        alive.current = true
        return () => { alive.current = false }
      }, [])
      const load = useCallback(() => {
        if (pending.current === null) {
          pending.current = call('board', undefined, AbortSignal.timeout(15_000))
            .then(data => {
              scanning.current = data?.scan?.state === 'reading'
              if (alive.current) setState({ data, error: null })
            }, error => {
              if (alive.current) setState(previous => ({ ...previous, error: error instanceof Error ? error.message : String(error) }))
            })
            .finally(() => { pending.current = null })
        }
        return pending.current
      }, [])
      useEffect(() => {
        if (!active) return undefined
        let stopped = false
        let timer
        const tick = async () => {
          if (document.visibilityState === 'visible') await load()
          if (!stopped) timer = setTimeout(tick, scanning.current ? SCAN_POLL_MS : POLL_MS)
        }
        void tick()
        const onVisible = () => { if (document.visibilityState === 'visible') void load() }
        document.addEventListener('visibilitychange', onVisible)
        return () => {
          stopped = true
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

    /** The view the reader last chose, and how far the Activity view has been read. */
    const VIEW_KEY = 'dsh-session-handoff:view'
    const SEEN_KEY = 'dsh-session-handoff:activity-seen'
    const HIDDEN_KEY = 'dsh-session-handoff:activity-hidden'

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
      for (const event of events) {
        ensure(event.from, event.fromTitle)
        ensure(event.to, null)
        if (event.time < since) continue
        const pair = event.kind === 'message' ? pairOf(event.from, event.to) : pairOf(event.to, event.from)
        if (event.kind === 'message') pair.messages += 1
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
        fact.busy = fact.status !== 'idle' && fact.status !== 'archived' && fact.status !== 'missing' || fact.liveOut.length > 0
      }
      return { sessions, workspaces, pairs: [...pairs.values()], facts, events }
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
    const CARD_H = 118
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
     *
     * `usable` is what keeps a session that no longer exists out of the picture:
     * a handoff keeps its record after its other end is archived or deleted, and
     * a card for a session that cannot be opened, read, or found is a ghost. The
     * arrow goes with it — a line to nothing is worse than no line.
     */
    function diagramNodes(pairs, scope, usable = () => true) {
      const ids = new Set([...scope].filter(usable))
      for (const pair of pairs) {
        if (!scope.has(pair.from) && !scope.has(pair.to)) continue
        if (usable(pair.from)) ids.add(pair.from)
        if (usable(pair.to)) ids.add(pair.to)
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
     *
     * Everything is centred: each band in the canvas, each level in its band,
     * and each row of a wrapped level in that level. A diagram of four cards
     * and a diagram of twenty then share the same axis down the middle, which
     * is what makes the panel read as one picture rather than as a list that
     * happens to have arrows.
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
            const row = Math.floor(position / cols)
            const col = position % cols
            // A level that wraps leaves a short last row. Centring every row
            // inside its level is what keeps a wrapped level reading as one
            // level: the leftover card sits under the middle of the row above
            // it, instead of hanging off the left edge as a separate column.
            const inRow = Math.min(cols, level.length - row * cols)
            const rowW = inRow * cardW + (inRow - 1) * GAP_X
            boxes.set(id, {
              x: offset + (levelW - rowW) / 2 + col * (cardW + GAP_X),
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
    /** How far a connector runs straight out of the sender and into the
     *  receiver before it curves. The Tasks graph draws its edges the same way,
     *  and the stub is what makes a line read as a wire plugged into a card
     *  rather than as a curve that happens to touch it. */
    const EDGE_STUB = 10

    /**
     * The plain connector: a short straight drop out of the sender's bottom
     * edge, one S-bend across the gap, and a short straight drop into the
     * receiver's top edge. Also returns sampled points, so a caller can ask
     * whether the line would run over a card.
     */
    function straightRoute(from, to) {
      const sx = from.x + from.w / 2
      const sy = from.y + from.h
      const ex = to.x + to.w / 2
      const ey = to.y
      const span = Math.max(0, ey - sy)
      const stub = Math.min(EDGE_STUB, span / 3)
      const dy = Math.max(12, (span - 2 * stub) / 2)
      const c1 = sy + stub + dy
      const c2 = ey - stub - dy
      const points = []
      for (let i = 1; i < CROSS_SAMPLES; i++) {
        const t = i / CROSS_SAMPLES
        const u = 1 - t
        points.push([
          u * u * u * sx + 3 * u * u * t * sx + 3 * u * t * t * ex + t * t * t * ex,
          u * u * u * (sy + stub) + 3 * u * u * t * c1 + 3 * u * t * t * c2 + t * t * t * (ey - stub),
        ])
      }
      return {
        d: `M ${round(sx)} ${round(sy)} L ${round(sx)} ${round(sy + stub)} C ${round(sx)} ${round(c1)}, ${round(ex)} ${round(c2)}, ${round(ex)} ${round(ey - stub)} L ${round(ex)} ${round(ey)}`,
        mx: (sx + ex) / 2,
        my: (sy + stub + ey - stub) / 2,
        points,
      }
    }

    /**
     * The open chevron that ends a handoff — two strokes, no fill. A filled
     * triangle reads as a block sitting on the card; a chevron reads as a
     * direction, and it takes the line's own colour and weight.
     *
     * @param x - the point the line enters the card at.
     * @param y - the same point's other coordinate.
     * @param into - true for the head at the receiver (pointing down into it),
     *   false for the head at the sender (pointing up into it).
     */
    function arrowHead(x, y, into = true) {
      const w = 4
      const h = 5
      return into
        ? `M ${round(x - w)} ${round(y - h)} L ${round(x)} ${round(y)} L ${round(x + w)} ${round(y - h)}`
        : `M ${round(x - w)} ${round(y + h)} L ${round(x)} ${round(y)} L ${round(x + w)} ${round(y + h)}`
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
        d: polyline([[sx, sy], [sx, y1], [lane, y1], [lane, y2], [ex, y2], [ex, ey]], 8),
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

    const RefreshIcon = () => h(Icon, { size: 14, d: 'M20 11a8 8 0 0 0-14.6-4.5M4 4v4h4M4 13a8 8 0 0 0 14.6 4.5M20 20v-4h-4' })
    const OutIcon = () => h(Icon, { size: 12, d: 'M5 12h13m-5-5 5 5-5 5' })
    const InIcon = () => h(Icon, { size: 12, d: 'M19 12H6m5-5-5 5 5 5' })
    const ReplyIcon = () => h(Icon, { size: 12, d: 'M10 8 5 13l5 5M5 13h9a5 5 0 0 0 5-5V6' })
    const AskIcon = () => h(Icon, { size: 12 }, h('circle', { cx: 12, cy: 12, r: 9 }), h('path', { d: 'M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5v.2M12 17h.01' }))
    const CopyIcon = () => h(Icon, { size: 12 }, h('rect', { x: 8, y: 8, width: 12, height: 12, rx: 2 }), h('path', { d: 'M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2' }))
    const OpenIcon = () => h(Icon, { size: 13, d: 'M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4' })
    /** One glyph per kind of activity, drawn in the row's tone. */
    const ACT_ICON = {
      create: () => h(Icon, { size: 12, d: 'M12 5v14M5 12h14' }),
      send: () => h(Icon, { size: 12, d: 'M20.5 3.5 3.5 10.6l6.8 2.6 2.6 6.8 7.6-16.5ZM10.3 13.2l4.4-4.4' }),
      reply: ReplyIcon,
      request: AskIcon,
      answer: () => h(Icon, { size: 12, d: 'M5 12.5 9.5 17 19 7.5' }),
      command: () => h(Icon, { size: 12, d: 'M5 7l5 5-5 5M12.5 17H19' }),
      archive: () => h(Icon, { size: 12 }, h('rect', { x: 3.5, y: 4, width: 17, height: 4.5, rx: 1 }), h('path', { d: 'M5 8.5V19a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8.5M10 12.5h4' })),
      unarchive: () => h(Icon, { size: 12 }, h('rect', { x: 3.5, y: 4, width: 17, height: 4.5, rx: 1 }), h('path', { d: 'M5 8.5V19a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8.5M12 17v-5M9.5 14.5 12 12l2.5 2.5' })),
      delete: () => h(Icon, { size: 12, d: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3' }),
    }

    /** Iris session branches; the same connected silhouette as the bundle icon. */
    function TabGlyph(size) {
      const s = typeof size === 'number' ? size : 16
      return h('span', { className: 'shb-tab-glyph' },
        h('svg', { width: s, height: s, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
          h('path', { d: 'M9.5 12H12a1 1 0 0 0 1-1V7.5a1 1 0 0 1 1-1h1M12 12a1 1 0 0 1 1 1v3.5a1 1 0 0 0 1 1h1' }),
          h('rect', { x: 2.5, y: 9, width: 7, height: 6, rx: 1.6, fill: 'currentColor', fillOpacity: .08 }),
          h('rect', { x: 15, y: 3.5, width: 6.5, height: 6, rx: 1.6, fill: 'currentColor', fillOpacity: .08 }),
          h('rect', { x: 15, y: 14.5, width: 6.5, height: 6, rx: 1.6, fill: 'currentColor', fillOpacity: .08 })))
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

    /**
     * A session named in the window. A span, not a button: a button is laid
     * out as one unbreakable box, so a long name would jump to the next line
     * whole instead of wrapping inside its sentence.
     */
    function Name({ id, model, t, onSelect }) {
      const name = sessionName(model.sessions.get(id) ?? { id }, t)
      return h('span', {
        role: 'button',
        tabIndex: 0,
        className: 'shb-name',
        title: name,
        onClick: () => onSelect(id),
        onKeyDown: (event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return
          event.preventDefault()
          onSelect(id)
        },
      }, name)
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

    // ---- the diagram -------------------------------------------------------------

    /**
     * Whether this browser can walk an element along an SVG path. Asked on
     * first use rather than at load: the check answers false while the page is
     * still parsing, and the answer is cached once the panel first draws.
     */
    let cometSupport
    function canWalkPaths() {
      if (cometSupport === undefined) {
        try {
          // `CSS` in this file is our stylesheet, so the platform API is read
          // off the window by name.
          const api = typeof window === 'undefined' ? undefined : window.CSS
          cometSupport = typeof api?.supports === 'function' && api.supports('offset-path', 'path("M 0 0 L 1 1")')
        } catch { cometSupport = false }
      }
      return cometSupport
    }

    /**
     * The pill naming a session's state. Working sessions carry the accent,
     * the other end of a handoff carries grey, and a session that finished
     * while the reader was looking elsewhere carries the unread colour — the
     * same fact the sidebar marks with its blue dot. Every one of them is a
     * word, not only a colour: a grey box with nothing written on it is a
     * puzzle.
     */
    function StatusPill({ status, unread, t }) {
      if (unread) return h('span', { className: 'shb-dg-pill', 'data-status': 'unread' }, t('short.unread'))
      if (status === undefined) return null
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

    /**
     * The card's bar: what this session is doing with the sessions around it.
     * `links` is how many of its handoffs are actually drawn — a handoff whose
     * other end has been deleted is on record but is not in the picture, and a
     * count of arrows you cannot see reads as a bug.
     */
    function cardActivity(fact, t, links) {
      if (fact.status === 'waiting') return t('card.waits')
      if (fact.status === 'asked') return t('card.asks')
      if (fact.status === 'missing') return t('status.missing')
      if (fact.status === 'archived') return t('status.archived')
      // A message being worked on either way is the card's news; a message
      // still queued is the other half of the same story.
      if ([...fact.liveIn, ...fact.liveOut].some(message => message.state === 'running')) return t('card.works')
      if (fact.liveIn.length > 0 || fact.liveOut.length > 0) return t('card.queued')
      // A session that handed work to nobody has nothing to say in the bar: the
      // card's body already says it is on no handoff, so the bar keeps only the
      // state dot and the time.
      return links > 0 ? plural(t, 'card.handoffs', links) : ''
    }

    /**
     * One session as a card: the two segments of the Tasks graph — an identity
     * segment over the state's faint tint (state pill, workspace, name, and the
     * message it carries) and a bar carrying what it is doing right now. The
     * bar sweeps while the session works, the same motion the conversation
     * uses. The slot owns the position so it can glide; the card owns the
     * entrance, so the two animations never fight over `transform`.
     */
    function SessionCard({ id, box, index, model, drawn, t, now, currentId, idle, unread, focus, dim, open, onSelect, onOpen, onHover }) {
      const session = model.sessions.get(id)
      const fact = model.facts.get(id)
      const name = sessionName(session, t)
      const workspace = workspaceName(model.workspaces.get(session.workspaceId), t)
      const preview = cardPreview(fact, t)
      const links = [...fact.in, ...fact.out].filter(pair => drawn.has(pair.from) && drawn.has(pair.to)).length
      const activity = cardActivity(fact, t, links)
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
        // Not at work: the other end of a handoff, drawn in grey so the panel
        // keeps one accent for exactly the sessions that are running.
        'data-idle': idle ? 'true' : undefined,
        // Finished while the reader was elsewhere: the sidebar's unread dot,
        // carried into the diagram so a result that came back is not missed.
        'data-unread': unread ? 'true' : undefined,
        'data-current': id === currentId ? 'true' : undefined,
        'data-dim': dim ? 'true' : undefined,
        'data-focus': focus ? 'true' : undefined,
        'data-open': open ? 'true' : undefined,
        'aria-haspopup': 'dialog',
        'aria-expanded': open,
        style: { animationDelay: `${Math.min(index, 14) * 28}ms` },
        title: [name, workspace, activity, canOpen ? t('row.open') : null].filter(Boolean).join('\n'),
        'aria-label': t('select', { name }),
        onClick: event => onSelect(id, event.currentTarget),
        onDoubleClick: () => { if (canOpen) onOpen(id) },
        onMouseEnter: () => onHover(id),
        onMouseLeave: () => onHover(null),
        onFocus: () => onHover(id),
        onBlur: () => onHover(null),
      },
      h('span', { className: 'shb-dg-top' },
        h('span', { className: 'shb-dg-top-row' },
          h(StatusPill, { status: fact.status, unread, t }),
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
    function DiagramView({ model, nodeIds, unreadIds, rank, t, now, currentId, openId, controls, onSelect, onOpen }) {
      const hostRef = useRef(null)
      const [width, setWidth] = useState(360)
      const [hostH, setHostH] = useState(0)
      const [hoverId, setHoverId] = useState(null)
      useLayoutEffect(() => {
        const element = hostRef.current
        if (element === null) return undefined
        const measure = () => {
          setWidth(element.clientWidth || 360)
          setHostH(element.clientHeight || 0)
        }
        measure()
        const observer = new ResizeObserver(measure)
        observer.observe(element)
        return () => observer.disconnect()
      }, [])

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
        // The head is drawn as its own stroked chevron rather than as an SVG
        // marker: a marker scales with the path it is attached to and cannot
        // carry the line's own weight, and a filled triangle sits on the card
        // like a block. Both ends of a two-way handoff get one.
        const finish = (edge, route, from, to) => ({
          edge,
          ...route,
          head: arrowHead(to.x + to.w / 2, to.y, true),
          tail: edge.both ? arrowHead(from.x + from.w / 2, from.y + from.h, false) : null,
        })
        return edges.map(edge => {
          const from = layout.boxes.get(edge.src)
          const to = layout.boxes.get(edge.dst)
          if (from === undefined || to === undefined) return null
          if (!needsRouting(from, to, context)) return finish(edge, straightRoute(from, to), from, to)
          const side = to.x + to.w / 2 >= from.x + from.w / 2 ? 'right' : 'left'
          const slot = used[side]++ % 2
          const lane = side === 'right' ? maxX + LANE_INSET + slot * LANE_PITCH : minX - LANE_INSET - slot * LANE_PITCH
          return finish(edge, routedRoute(from, to, lane), from, to)
        }).filter(Boolean)
      }, [edges, layout])

      /**
       * Where each handoff's label sits. Two handoffs out of one card put their
       * labels at almost the same point, and a label laid over another label is
       * worse than no label at all: each one that collides steps down until it
       * clears what is already placed. The step is smaller than the gap between
       * two rows, so a label never lands on a card.
       */
      const labels = useMemo(() => {
        const widths = { waiting: 104, live: 82, queued: 66, idle: 64 }
        const placed = []
        const map = new Map()
        for (const route of routes) {
          const width = widths[route.edge.state] ?? 70
          let x = route.mx
          let y = route.my
          for (let guard = 0; guard < 6; guard++) {
            const clash = placed.some(item => Math.abs(item.x - x) < (item.w + width) / 2 && Math.abs(item.y - y) < 19)
            if (!clash) break
            y += 19
          }
          placed.push({ x, y, w: width })
          map.set(route.edge.key, { x, y })
        }
        return map
      }, [routes])

      const drawnIds = useMemo(() => new Set(nodeIds), [nodeIds])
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
      // A diagram shorter than the panel sits in the middle of it instead of
      // hugging the header. The gap is the leftover halved, so a canvas that
      // already fits can never gain a scrollbar from it.
      const topGap = hostH > canvasH + 16 ? Math.floor((hostH - canvasH) / 2) : 0

      const legendEl = legend.length === 0 ? null : h('div', { className: 'shb-dg-legend' },
        legend.map(item => h('span', { key: item.state },
          h('svg', { width: 20, height: 8, 'aria-hidden': true },
            item.head
              ? [h('path', { key: 'line', d: 'M1 4h13', className: 'shb-legend-line' }), h('path', { key: 'head', d: 'M12 1l4 3-4 3', className: 'shb-legend-line' })]
              : h('path', { d: 'M1 4h18', className: 'shb-legend-line', 'data-state': item.state })),
          t(item.key))))

      return h('div', { className: 'shb-dg' },
        h('div', { className: 'shb-dg-scroll', ref: hostRef, role: 'group', 'aria-label': t('dg.label') },
          h('div', { className: 'shb-dg-sizer', style: { width: canvasW, height: canvasH, marginTop: topGap } },
          h('div', {
            className: 'shb-dg-inner',
            style: { width: round(layout.width), height: round(layout.height), transform: scale === 1 ? undefined : `scale(${scale})` },
          },
            h('svg', { className: 'shb-dg-edges', width: round(layout.width), height: round(layout.height), 'aria-hidden': true },
              routes.map(route => {
                const dim = focus !== null && !touching(route.edge) ? 'true' : undefined
                return [
                  h('path', {
                    key: route.edge.key,
                    d: route.d,
                    className: 'shb-dg-edge',
                    'data-state': route.edge.state,
                    'data-dim': dim,
                  }),
                  h('path', {
                    key: `${route.edge.key}·in`,
                    d: route.head,
                    className: 'shb-dg-head',
                    'data-state': route.edge.state,
                    'data-dim': dim,
                  }),
                  route.tail === null ? null : h('path', {
                    key: `${route.edge.key}·out`,
                    d: route.tail,
                    className: 'shb-dg-head',
                    'data-state': route.edge.state,
                    'data-dim': dim,
                  }),
                ]
              })),
            // A live handoff carries a packet along its wire: one dot, walking
            // from sender to receiver. CSS walks it (`offset-path`), so the
            // motion rides the compositor instead of re-rendering the graph.
            canWalkPaths() ? routes.map((route, index) => route.edge.state === 'live'
              ? h('span', {
                key: `comet·${route.edge.key}`,
                className: 'shb-dg-comet',
                'aria-hidden': true,
                'data-dim': focus !== null && !touching(route.edge) ? 'true' : undefined,
                style: { offsetPath: `path("${route.d}")`, animationDelay: `${(index * 0.37) % 1.6}s` },
              })
              : null) : null,
            routes.map(route => {
              // A handoff at rest says nothing that its card does not already
              // say; it only speaks when the reader points at one of its ends.
              if (route.edge.state === 'idle' && !touching(route.edge)) return null
              const messages = route.edge.pairs.reduce((sum, pair) => sum + pair.messages, 0)
              const at = labels.get(route.edge.key) ?? { x: route.mx, y: route.my }
              return h('span', {
                key: route.edge.key,
                className: 'shb-dg-chip',
                'data-state': route.edge.state,
                'data-dim': focus !== null && !touching(route.edge) ? 'true' : undefined,
                style: { left: round(at.x), top: round(at.y) },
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
              drawn: drawnIds,
              t,
              now,
              currentId,
              focus: id === focus,
              dim: focus !== null && !near.has(id),
              idle: !model.facts.get(id)?.busy && !unreadIds.has(id),
              unread: unreadIds.has(id),
              open: id === openId,
              onSelect,
              onOpen,
              onHover: setHoverId,
            }))))),
        h('div', { className: 'shb-foot' }, legendEl ?? h('span', { className: 'shb-foot-text' }), controls))
    }

    // ---- the window -------------------------------------------------------------

    /** The window's default width, and the free space kept at the viewport edges. */
    const POP_WIDTH = 320
    const POP_MARGIN = 8

    /**
     * Where the window goes. Under the card that was clicked, else beside it,
     * else over it. Under is where a popover belongs; beside wins over over
     * because the side card is a tall, narrow panel — a window tall enough to
     * carry a session's history rarely fits above or below a card, and covering
     * the diagram to show one card's details is worse than using the empty space
     * next to the panel. Whichever way it goes, the window stays wholly inside
     * the viewport and keeps its card in sight. Pure, so the placement can be
     * exercised without a browser.
     */
    function popoverPlace(anchor, size, viewport, margin = POP_MARGIN) {
      const gap = 6
      const low = Math.max(margin, viewport.height - size.height - margin)
      const high = Math.max(margin, viewport.width - size.width - margin)
      const clampTop = value => Math.round(Math.min(Math.max(margin, value), low))
      const centredLeft = Math.round(Math.min(Math.max(margin, anchor.left + anchor.width / 2 - size.width / 2), high))
      const below = anchor.top + anchor.height + gap
      if (below + size.height <= viewport.height - margin) return { left: centredLeft, top: Math.round(below) }
      const leftOf = anchor.left - size.width - gap
      if (leftOf >= margin) return { left: Math.round(leftOf), top: clampTop(anchor.top) }
      const rightOf = anchor.left + anchor.width + gap
      if (rightOf + size.width <= viewport.width - margin) return { left: Math.round(rightOf), top: clampTop(anchor.top) }
      const above = anchor.top - size.height - gap
      if (above >= margin) return { left: centredLeft, top: Math.round(above) }
      return { left: centredLeft, top: clampTop(anchor.top) }
    }

    /**
     * A session's card, opened as a small window beside the card that was
     * clicked — the gesture the Tasks page uses, instead of taking the panel
     * over with a page of its own.
     *
     * The window is portaled to `document.body`, centred under its anchor and
     * flipped above it when the viewport bottom would clip it. It closes on an
     * outside mousedown, on Escape, when the document is hidden, when the window
     * loses focus, and when its anchor leaves the viewport (a pane switch hides
     * the diagram with `display:none`, which no DOM event reports). It re-places
     * itself on every render and on scroll, so it stays beside its card when the
     * diagram re-lays out or the canvas scrolls.
     */
    function AnchoredPopover({ anchor, onClose, label, width = POP_WIDTH, children }) {
      const cardRef = useRef(null)
      const closeRef = useRef(onClose)
      closeRef.current = onClose
      const [pos, setPos] = useState(null)
      const cardWidth = Math.min(width, Math.max(0, window.innerWidth - 2 * POP_MARGIN))
      const isPlaced = pos !== null

      const place = useCallback(() => {
        const card = cardRef.current
        if (anchor === null || card === null) return
        const rect = anchor.getBoundingClientRect()
        const next = popoverPlace(rect, { width: cardWidth, height: card.offsetHeight }, { width: window.innerWidth, height: window.innerHeight })
        // The same numbers give back the same object: measuring on every render
        // may not start a render loop.
        setPos(current => current !== null && current.left === next.left && current.top === next.top ? current : next)
      }, [anchor, cardWidth])
      useLayoutEffect(place)
      useLayoutEffect(() => {
        if (isPlaced) cardRef.current?.focus({ preventScroll: true })
      }, [anchor, isPlaced])

      useEffect(() => {
        if (anchor === null) {
          setPos(null)
          return undefined
        }
        const onDown = event => {
          const card = cardRef.current
          if (card !== null && card.contains(event.target)) return
          if (anchor === event.target || anchor.contains(event.target)) return
          closeRef.current('outside')
        }
        const onKeyDown = event => {
          if (event.key !== 'Escape') return
          event.preventDefault()
          closeRef.current('escape')
        }
        const onVisibility = () => { if (document.hidden) closeRef.current('hidden') }
        const onBlur = () => closeRef.current('blur')
        document.addEventListener('mousedown', onDown, true)
        document.addEventListener('keydown', onKeyDown, true)
        document.addEventListener('visibilitychange', onVisibility)
        window.addEventListener('blur', onBlur)
        window.addEventListener('resize', place)
        window.addEventListener('scroll', place, true)
        let observer
        if (typeof IntersectionObserver !== 'undefined') {
          observer = new IntersectionObserver(entries => {
            for (const entry of entries) if (!entry.isIntersecting) closeRef.current('offscreen')
          }, { threshold: 0 })
          observer.observe(anchor)
        }
        return () => {
          document.removeEventListener('mousedown', onDown, true)
          document.removeEventListener('keydown', onKeyDown, true)
          document.removeEventListener('visibilitychange', onVisibility)
          window.removeEventListener('blur', onBlur)
          window.removeEventListener('resize', place)
          window.removeEventListener('scroll', place, true)
          observer?.disconnect()
        }
      }, [anchor, place])

      if (anchor === null) return null
      return createPortal(h('div', {
        ref: cardRef,
        role: 'dialog',
        tabIndex: -1,
        'aria-label': label,
        className: 'shb-pop-layer shb-float',
        style: { left: pos?.left ?? -9999, top: pos?.top ?? -9999, width: cardWidth, visibility: pos === null ? 'hidden' : 'visible' },
      }, children), document.body)
    }

    function Section({ title, children }) {
      return h('section', { className: 'shb-section' }, h('h3', { className: 'shb-eyebrow' }, title), children)
    }

    /**
     * What the window says about one session: the head the Tasks popovers use
     * (a letterspaced uppercase label, the time on the right), the name under
     * its state dot, a key/value grid, then what it is doing now, the sessions
     * it is linked to, and its handoff history. Only the middle scrolls: the
     * head and the one action stay put, so a long history never pushes the way
     * out of the window.
     */
    function PopCard({ id, model, t, now, windowKey, currentId, onSelect, onOpen }) {
      const session = model.sessions.get(id)
      const fact = model.facts.get(id)
      const [copied, setCopied] = useState(false)
      if (session === undefined || fact === undefined) return null
      const name = sessionName(session, t)
      const workspace = model.workspaces.get(session.workspaceId)
      const canOpen = session.known && !session.archived && id !== currentId
      const updated = timeOf(session.updatedAt)
      const say = (key, other) => h(Sentence, { text: t(key, { name: '\u0000' }) }, h(Name, { id: other, model, t, onSelect }))

      const nowItems = [
        ...fact.waitsOn.map(request => ({ key: `w${request.requestId}`, tone: 'warn', title: say('now.waitingOn', request.to), body: requestText(request, t), at: timeOf(request.askedAt) })),
        ...fact.askedBy.map(request => ({ key: `a${request.requestId}`, tone: 'warn', title: say('now.askedBy', request.from), body: requestText(request, t), at: timeOf(request.askedAt) })),
        ...fact.liveIn.map(message => ({ key: `i${message.messageId}`, tone: message.state === 'running' ? 'accent' : undefined, title: say(message.state === 'running' ? 'now.workingFor' : 'now.queuedFrom', message.from), body: message.preview, at: timeOf(message.since) })),
        ...fact.liveOut.map(message => ({ key: `o${message.messageId}`, tone: message.state === 'running' ? 'accent' : undefined, title: say(message.state === 'running' ? 'now.handedTo' : 'now.queuedTo', message.to), body: message.preview, at: timeOf(message.since) })),
      ]
      const links = [
        ...fact.out.map(pair => ({ key: `o${pair.to}`, other: pair.to, dir: 'out', pair })),
        ...fact.in.map(pair => ({ key: `i${pair.from}`, other: pair.from, dir: 'in', pair })),
      ].sort((left, right) => right.pair.lastAt - left.pair.lastAt)
      const history = model.events.filter(event => event.from === id || event.to === id)
      const shown = history.slice(0, HISTORY_LIMIT)

      return h('div', { className: 'shb-pop' },
        h('div', { className: 'shb-pop-head' },
          h('span', { className: 'shb-eyebrow' }, t('detail.session')),
          updated > 0 ? h('span', { className: 'shb-pop-when', title: absoluteTime(updated) }, relativeTime(updated, now, t)) : null),
        h('div', { className: 'shb-pop-title' },
          h(StatusDot, { status: fact.status }),
          h('span', { className: 'shb-pop-name', title: name }, name),
          id === currentId ? h('span', { className: 'shb-chip', 'data-tone': 'accent' }, t('row.current')) : null),
        h('dl', { className: 'shb-facts' },
          h('dt', null, t('detail.state')),
          h('dd', null, t(`status.${fact.status}`)),
          h('dt', null, t('detail.workspace')),
          h('dd', null, h('span', null, workspaceName(workspace, t)), workspace?.path || session.cwd ? h('span', { className: 'shb-mono shb-faint' }, workspace?.path ?? session.cwd) : null),
          h('dt', null, t('detail.id')),
          h('dd', { className: 'shb-id-row' },
            h('span', { className: 'shb-mono' }, id),
            h('button', {
              type: 'button',
              className: 'shb-link',
              onClick: () => { void navigator.clipboard?.writeText(id).then(() => setCopied(true), () => {}) },
            }, h(CopyIcon), copied ? t('detail.copied') : t('detail.copyId')))),
        h('div', { className: 'shb-pop-body' },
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
                  h('span', { className: 'shb-link-dir', 'data-tone': state === 'waiting' ? 'warn' : state === 'live' || state === 'queued' ? 'accent' : undefined }, link.dir === 'out' ? h(OutIcon) : h(InIcon)),
                  h('div', { className: 'shb-link-main' },
                    h(Name, { id: link.other, model, t, onSelect }),
                    h('span', { className: 'shb-faint' }, parts.join(' · '))),
                  pair.lastAt > 0 ? h('span', { className: 'shb-faint shb-link-time', title: absoluteTime(pair.lastAt) }, relativeTime(pair.lastAt, now, t)) : null)
              }))),
          h(Section, { title: t('detail.history') },
            history.length === 0
              ? h('p', { className: 'shb-faint' }, t('detail.historyEmpty'))
              : h(React.Fragment, null,
                h('ol', { className: 'shb-timeline' }, shown.map(event => {
                  const outgoing = event.from === id
                  const other = outgoing ? event.to : event.from
                  const key = event.kind === 'message' ? (outgoing ? 'history.sent' : 'history.received')
                    : event.kind === 'reply' ? (outgoing ? 'history.replyOut' : 'history.replyIn')
                      : (outgoing ? 'history.requestOut' : 'history.requestIn')
                  const icon = event.kind === 'message' ? (outgoing ? h(OutIcon) : h(InIcon)) : event.kind === 'reply' ? h(ReplyIcon) : h(AskIcon)
                  const status = event.kind === 'reply' && event.status ? event.status : null
                  const tone = event.kind === 'message' ? 'accent' : event.kind === 'reply' ? (status === 'failed' ? 'danger' : 'done') : 'warn'
                  return h('li', { key: event.id, 'data-kind': event.kind, 'data-tone': tone },
                    h('span', { className: 'shb-tl-icon' }, icon),
                    h('div', { className: 'shb-tl-main' },
                      h('div', { className: 'shb-tl-text' },
                        h('time', { className: 'shb-tl-time', title: absoluteTime(event.time) }, relativeTime(event.time, now, t)),
                        say(key, other)),
                      status && status !== 'completed' ? h('div', { className: 'shb-chips' },
                        h('span', { className: 'shb-chip', 'data-tone': status === 'failed' ? 'danger' : undefined }, KNOWN_STATUS.has(status) ? t(`history.status.${status}`) : status)) : null,
                      event.preview ? h('div', { className: 'shb-quote' }, event.preview) : null,
                      event.re && event.kind !== 'message' ? h('div', { className: 'shb-faint shb-clamp' }, t('history.re', { text: event.re })) : null))
                })),
                history.length > shown.length ? h('p', { className: 'shb-faint' }, t('detail.historyMore', { count: shown.length })) : null))),
        canOpen
          ? h('div', { className: 'shb-pop-foot' },
            h('button', { type: 'button', className: 'shb-button', 'data-kind': 'primary', onClick: () => onOpen(id) }, h(OpenIcon), t('detail.open')))
          : null)
    }

    // ---- the activity view ---------------------------------------------------------

    /** Rows the Activity view draws before it asks to show earlier ones. */
    const ACT_PAGE = 80

    /**
     * Everything sessions did to each other, newest first. The Host's activity
     * log is the record from the moment it began (`activity.since`); before
     * that, the handoffs read back from the transcripts stand in for it, so the
     * view starts out with the history instead of empty.
     *
     * Each row also learns where it stands now: a message whose turn is still
     * queued or running, or whose reply came back; a request still waiting or
     * already answered.
     */
    /**
     * A forked session carries a copy of its parent's transcript, so a handoff
     * read from the logs can show up once per copy: the same sender, instant,
     * and text, addressed to the parent and to each fork. Keep one — the copy
     * whose recipient sent the other side a message, when one did.
     */
    function dropForkCopies(items) {
      const legacy = items.filter(item => item.id.startsWith('h:'))
      const sent = new Set(legacy.filter(item => item.kind === 'send').map(item => `${item.from}>${item.to}`))
      const groups = new Map()
      for (const item of legacy) {
        const key = `${item.kind}|${item.from}|${item.time}|${item.text ?? ''}`
        groups.set(key, [...(groups.get(key) ?? []), item])
      }
      const drop = new Set()
      for (const group of groups.values()) {
        if (group.length < 2) continue
        const keep = group.find(item => sent.has(`${item.to}>${item.from}`)) ?? group[0]
        for (const item of group) if (item !== keep) drop.add(item)
      }
      if (drop.size > 0) items.splice(0, items.length, ...items.filter(item => !drop.has(item)))
    }

    function buildActivity(data) {
      const since = timeOf(data?.activity?.since) || Infinity
      const items = []
      for (const entry of data?.activity?.entries ?? []) items.push({ ...entry, time: timeOf(entry.at) })
      for (const event of data?.events ?? []) {
        const time = timeOf(event.at)
        if (time >= since) continue
        items.push({
          id: `h:${event.id}`,
          kind: event.kind === 'message' ? 'send' : event.kind,
          from: event.from,
          to: event.to,
          fromTitle: event.fromTitle,
          time,
          text: event.preview,
          re: event.re,
          status: event.status,
          ...(event.kind === 'request' ? { ask: /^Tool approval: /u.test(event.preview ?? '') ? 'approval' : 'question' } : {}),
        })
      }
      dropForkCopies(items)
      items.sort((left, right) => right.time - left.time)
      // A row that missed a title borrows the newest one another row knew, so
      // a session that is gone still reads by name instead of by id.
      const titles = new Map()
      for (const item of items) {
        if (item.fromTitle && !titles.has(item.from)) titles.set(item.from, item.fromTitle)
        if (item.toTitle && !titles.has(item.to)) titles.set(item.to, item.toTitle)
      }
      for (const item of items) {
        if (!item.fromTitle && titles.has(item.from)) item.fromTitle = titles.get(item.from)
        if (!item.toTitle && titles.has(item.to)) item.toTitle = titles.get(item.to)
      }
      const replies = new Map()
      const answered = new Set()
      for (const item of items) {
        if (item.kind === 'reply' && item.messageId !== undefined && !replies.has(item.messageId)) replies.set(item.messageId, item.status)
        if (item.kind === 'answer' && item.requestId !== undefined) answered.add(item.requestId)
      }
      const running = new Map((data?.live?.messages ?? []).map(message => [message.messageId, message.state]))
      const waiting = new Set((data?.live?.requests ?? []).map(request => request.requestId))
      for (const item of items) {
        if (item.kind === 'send' && item.messageId !== undefined) {
          item.state = running.has(item.messageId) ? (running.get(item.messageId) === 'running' ? 'running' : 'queued')
            : replies.get(item.messageId) ?? (item.oneWay === true ? 'oneWay' : undefined)
        } else if (item.kind === 'request' && item.requestId !== undefined) {
          item.state = waiting.has(item.requestId) ? 'waiting' : answered.has(item.requestId) ? 'answered' : undefined
        } else if (item.kind === 'delete' && item.status === 'partial') {
          item.state = 'partial'
        }
      }
      return items
    }

    /** The dictionary key of one row's sentence. */
    function activityKey(item) {
      switch (item.kind) {
        case 'reply': return `act.reply.${KNOWN_STATUS.has(item.status) ? item.status : 'completed'}`
        case 'request': return `act.request.${item.ask === 'approval' ? 'approval' : 'question'}`
        case 'answer': return `act.answer.${['allowed-once', 'rejected', 'passed-to-user'].includes(item.outcome) ? item.outcome : 'answered'}`
        case 'command': return `act.command.${['model', 'permission'].includes(item.command) ? item.command : 'compact'}`
        default: return `act.${item.kind}`
      }
    }

    /** The colour a row's glyph carries: what kind of news it is. */
    function activityTone(item) {
      if (item.kind === 'reply') return item.status === 'failed' ? 'danger' : item.status === 'cancelled' ? undefined : 'done'
      if (item.kind === 'request') return 'warn'
      if (item.kind === 'create') return 'ok'
      if (item.kind === 'send') return 'accent'
      if (item.kind === 'delete') return 'danger'
      if (item.kind === 'archive' || item.kind === 'unarchive') return undefined
      return 'neutral'
    }

    /** "Today", "Yesterday", or the date, for the heading over one day's rows. */
    function dayLabel(ms, now, t) {
      const day = new Date(ms)
      const today = new Date(now)
      const start = date => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
      const back = Math.round((start(today) - start(day)) / 86_400_000)
      if (back === 0) return t('act.today')
      if (back === 1) return t('act.yesterday')
      try {
        return day.toLocaleDateString(undefined, { month: 'short', day: 'numeric', weekday: 'short', ...(day.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }) })
      } catch { return day.toDateString() }
    }

    /** A row's time: how long ago within the hour, the clock time after that. */
    function rowTime(ms, now, t) {
      if (now - ms < 3_600_000) return relativeTime(ms, now, t)
      try { return new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) } catch { return '' }
    }

    /**
     * A message as one quiet preview line: agents write Markdown, and its marks
     * (bold, code ticks, headings, table rules) are noise in a two-line quote.
     */
    function plainPreview(text) {
      if (typeof text !== 'string') return ''
      return text
        .replace(/\*\*|__|`/gu, '')
        .replace(/(^|\s)#{1,6}\s+/gu, '$1')
        .replace(/\|?(\s*:?-{3,}:?\s*\|)+/gu, ' ')
        .replace(/\s*\|\s*/gu, ' · ')
        .replace(/(\s*·)+\s*/gu, ' · ')
        .replace(/\s+/gu, ' ')
        .trim()
        .replace(/^·\s*|\s*·$/gu, '')
    }

    /** Put two clickable session names into one sentence: "{from} sent a message to {to}". */
    function Phrase({ text, from, to }) {
      return h(React.Fragment, null, String(text).split(/([\u0001\u0002])/u).map((part, index) => (
        part === '\u0001' ? h(React.Fragment, { key: index }, from)
          : part === '\u0002' ? h(React.Fragment, { key: index }, to)
            : part)))
    }

    /**
     * A session named in a row. Its current title when the Sessions list still
     * has it, else the title the log kept, else its short id. A session the
     * list no longer has cannot open a window, so it is plain text.
     */
    function ActName({ id, title, model, t, currentId, onPick }) {
      const session = model.sessions.get(id)
      const known = typeof session?.title === 'string' && session.title.trim() !== ''
      const name = known ? sessionName(session, t) : typeof title === 'string' && title.trim() !== '' ? title.trim() : sessionName({ id }, t)
      const here = id === currentId
      const tip = here ? `${name} · ${t('act.you')}` : name
      if (session?.known !== true) return h('span', { className: 'shb-name', 'data-gone': 'true', title: tip }, name)
      // A span, not a button: a button is laid out as one unbreakable box, so a
      // long name would jump to the next line whole instead of wrapping.
      return h('span', {
        role: 'button',
        tabIndex: 0,
        className: 'shb-name',
        'data-current': here ? 'true' : undefined,
        title: tip,
        'aria-haspopup': 'dialog',
        onClick: event => onPick(id, event.currentTarget),
        onKeyDown: (event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return
          event.preventDefault()
          onPick(id, event.currentTarget)
        },
      }, name)
    }

    /** How the chip of each state is drawn: its colour, filled or dashed. */
    const STATE_CHIP = {
      running: { tone: 'accent', fill: true },
      queued: { tone: 'accent', dashed: true },
      completed: { tone: 'done' },
      answered: { tone: 'done' },
      failed: { tone: 'danger' },
      partial: { tone: 'danger' },
      waiting: { tone: 'warn', fill: true },
    }

    /** The marks under a row's sentence: where the step stands now, and its settings. */
    function activityChips(item, t) {
      const chips = []
      if (item.state !== undefined) chips.push({ key: 'state', state: item.state, ...STATE_CHIP[item.state], text: t(`act.state.${item.state}`) })
      if (item.kind === 'send' && item.mode === 'steer') chips.push({ key: 'steer', text: t('act.steer') })
      if (item.kind === 'send' && typeof item.permission === 'string') chips.push({ key: 'perm', text: t('act.permission', { value: item.permission }), mono: true })
      if (item.kind === 'create' && typeof item.workspace === 'string') {
        const base = item.workspace.split(/[\\/]/u).filter(Boolean).at(-1) ?? item.workspace
        chips.push({ key: 'ws', text: base, title: item.workspace, mono: true })
      }
      if (item.kind === 'request' && item.ask === 'approval' && typeof item.tool === 'string') chips.push({ key: 'tool', text: t('act.tool', { tool: item.tool }), mono: true })
      if (item.kind === 'command' && typeof item.value === 'string') chips.push({ key: 'value', text: item.value, mono: true })
      return chips
    }

    /** The filter tiles, in reading order: what a row is about, five kinds a reader can tell apart. */
    const ACT_FILTERS = ['send', 'reply', 'ask', 'create', 'manage']

    const FILTER_ICON = {
      send: ACT_ICON.send,
      reply: ACT_ICON.reply,
      ask: ACT_ICON.request,
      create: ACT_ICON.create,
      manage: ACT_ICON.command,
    }

    /** The colour of each tile: the colour its rows wear down the timeline. */
    const FILTER_TONE = { send: 'accent', reply: 'done', ask: 'warn', create: 'ok', manage: 'neutral' }

    /** Which tile a row counts under. */
    function filterOf(item) {
      switch (item.kind) {
        case 'send': return 'send'
        case 'reply': return 'reply'
        case 'request':
        case 'answer': return 'ask'
        case 'create': return 'create'
        default: return 'manage'
      }
    }

    /**
     * The Activity view: a timeline of what sessions did to each other — one
     * created another, sent it a message, got its reply, answered its
     * question — newest first and grouped by day. Each sentence names both
     * sessions; a name opens the same window a card does. The foot strip
     * narrows the list to this conversation.
     */
    function ActivityView({ model, items, t, now, currentId, onPick }) {
      const [scope, setScope] = useState('all')
      const [shown, setShown] = useState(ACT_PAGE)
      const [hidden, toggle] = useHidden(HIDDEN_KEY, ACT_FILTERS)
      // Rows already on screen when the view opened do not animate in; only the
      // ones a poll brings do, so new activity reads as arriving.
      const seen = useRef(null)
      if (seen.current === null) seen.current = new Set(items.map(item => item.id))
      useEffect(() => { setShown(ACT_PAGE) }, [scope, hidden])
      const scoped = useMemo(() => (scope === 'here' && currentId !== null
        ? items.filter(item => item.from === currentId || item.to === currentId)
        : items), [items, scope, currentId])
      const counts = useMemo(() => {
        const total = Object.fromEntries(ACT_FILTERS.map(kind => [kind, 0]))
        for (const item of scoped) total[filterOf(item)] += 1
        return total
      }, [scoped])
      const visible = useMemo(() => (hidden.size === 0 ? scoped : scoped.filter(item => !hidden.has(filterOf(item)))), [scoped, hidden])
      const page = visible.slice(0, shown)
      const groups = []
      for (const item of page) {
        const label = dayLabel(item.time, now, t)
        if (groups.at(-1)?.label !== label) groups.push({ label, items: [] })
        groups.at(-1).items.push(item)
      }
      const name = (id, title) => h(ActName, { id, title, model, t, currentId, onPick })

      return h(React.Fragment, null,
        scoped.length === 0 ? null : h('div', { className: 'shb-tiles', role: 'group', 'aria-label': t('act.filter.label') },
          ACT_FILTERS.map((kind) => {
            const Glyph = FILTER_ICON[kind]
            return h(Tile, {
              key: kind,
              tone: FILTER_TONE[kind],
              icon: h(Glyph),
              count: counts[kind],
              label: t(`act.filter.${kind}`),
              title: `${t(`act.filter.${kind}`)} \u2014 ${t(`act.filter.${kind}Hint`)} \u00b7 ${t(hidden.has(kind) ? 'act.filter.show' : 'act.filter.hide')}`,
              shown: !hidden.has(kind),
              onToggle: () => toggle(kind),
            })
          })),
        h('div', { className: 'shb-scroll' },
          scoped.length === 0
            ? h('div', { className: 'shb-empty' },
              TabGlyph(28),
              h('p', { className: 'shb-empty-title' }, t(scope === 'here' ? 'act.emptyHere' : 'act.empty')),
              h('p', { className: 'shb-empty-hint' }, t('act.emptyHint')))
            : visible.length === 0
              ? h('p', { className: 'shb-blank shb-filtered' }, t('act.filtered'))
              : h(React.Fragment, null,
                groups.map(group => h('section', { key: group.label },
                  h(DayHead, { label: group.label, count: group.items.length }),
                  h('ol', { className: 'shb-timeline' }, group.items.map((item) => {
                    const Glyph = ACT_ICON[item.kind] ?? ACT_ICON.command
                    const chips = activityChips(item, t)
                    const quote = item.kind === 'request' && item.ask === 'approval' ? '' : plainPreview(item.text)
                    return h('li', {
                      key: item.id,
                      'data-kind': item.kind,
                      'data-tone': activityTone(item),
                      'data-fresh': seen.current.has(item.id) ? undefined : 'true',
                    },
                    h('span', { className: 'shb-tl-icon' }, h(Glyph)),
                    h('div', { className: 'shb-tl-main' },
                      h('div', { className: 'shb-tl-text' },
                        h('time', { className: 'shb-tl-time', dateTime: new Date(item.time).toISOString(), title: absoluteTime(item.time) }, rowTime(item.time, now, t)),
                        h(Phrase, {
                          text: t(activityKey(item), { from: '\u0001', to: '\u0002' }),
                          from: name(item.from, item.fromTitle),
                          to: name(item.to, item.toTitle),
                        })),
                      chips.length === 0 ? null : h('div', { className: 'shb-chips' }, chips.map(chip => h('span', {
                        key: chip.key,
                        className: `shb-chip${chip.mono ? ' shb-mono' : ''}`,
                        'data-tone': chip.tone,
                        'data-fill': chip.fill ? 'true' : undefined,
                        'data-dashed': chip.dashed ? 'true' : undefined,
                        title: chip.title,
                      }, chip.state === 'running' ? h('span', { className: 'shb-pulse' }) : null, chip.text))),
                      quote ? h('div', { className: 'shb-quote' }, quote) : null,
                      item.kind === 'reply' && item.re ? h('div', { className: 'shb-faint shb-act-re' }, t('act.re', { text: item.re })) : null))
                  })))),
                visible.length > page.length
                  ? h('button', { type: 'button', className: 'shb-button shb-act-more', onClick: () => setShown(count => count + ACT_PAGE) },
                    t('act.more', { count: Math.min(ACT_PAGE, visible.length - page.length) }))
                  : null)),
        h('div', { className: 'shb-foot' },
          h('span', { className: 'shb-foot-text' }, plural(t, 'act.count', visible.length),
            scoped.length > visible.length ? ` \u00b7 ${t('act.hiddenCount', { count: scoped.length - visible.length })}` : null),
          h(Segment, {
            label: t('act.scope.label'),
            value: scope,
            onChange: setScope,
            options: ['all', 'here'].map(key => ({ key, label: t(`act.scope.${key}`), disabled: key === 'here' && currentId === null })),
          })))
    }

    // ---- the tab -----------------------------------------------------------------

    function navigateViewTabs(event) {
      if (event.target.getAttribute('role') !== 'tab') return
      const tabs = [...event.target.parentElement.children]
      const index = tabs.indexOf(event.target)
      let next
      switch (event.key) {
        case 'ArrowLeft': next = tabs[(index + tabs.length - 1) % tabs.length]; break
        case 'ArrowRight': next = tabs[(index + 1) % tabs.length]; break
        case 'Home': next = tabs[0]; break
        case 'End': next = tabs.at(-1); break
        default: return
      }
      event.preventDefault()
      next.focus()
      if (next !== event.target) next.click()
    }

    function makeTab(ctx, t) {
      const openSession = id => {
        try { ctx.get('uiWorkspace')?.openSession(id) } catch { /* not available in this shell */ }
      }
      return function SessionsTab({ currentId, visible }) {
        const board = useBoard(visible !== false)
        const unreadIds = useUnread(ctx)
        const now = useNow()
        const [windowKey, setWindowKey] = useState('week')
        const [selected, setSelected] = useState(null)
        const [spinning, setSpinning] = useState(false)
        const [view, setViewState] = useState(() => readStored(VIEW_KEY) === 'activity' ? 'activity' : 'map')
        const model = useMemo(() => buildModel(board.data, WINDOWS[windowKey], Date.now()), [board.data, windowKey])
        const activity = useMemo(() => buildActivity(board.data), [board.data])
        // The Activity tab carries a dot while it holds rows the reader has not
        // seen: newer than the newest row on screen the last time it was open.
        // The first load ever counts as seen, so the dot means news.
        const newest = activity[0]?.time ?? 0
        const [seenAt, setSeenAt] = useState(() => Number(readStored(SEEN_KEY)) || 0)
        const loaded = board.data !== null
        useEffect(() => {
          if (!loaded || visible === false || (view !== 'activity' && seenAt !== 0)) return undefined
          const markSeen = () => {
            const next = Math.max(newest, 1)
            if (document.hidden || next <= seenAt) return
            setSeenAt(next)
            writeStored(SEEN_KEY, String(next))
          }
          markSeen()
          document.addEventListener('visibilitychange', markSeen)
          return () => document.removeEventListener('visibilitychange', markSeen)
        }, [loaded, view, newest, seenAt, visible])
        const setView = useCallback(next => {
          setViewState(next)
          setSelected(null)
          writeStored(VIEW_KEY, next)
        }, [])
        const rank = useCallback(id => {
          const fact = model.facts.get(id)
          return (STATUS_RANK[fact?.status] ?? 9) * 1e13 - Math.max(fact?.lastHandoff ?? 0, timeOf(model.sessions.get(id)?.updatedAt))
        }, [model])

        const counts = useMemo(() => {
          const result = { working: 0 }
          for (const session of model.sessions.values()) {
            if (!session.known) continue
            if (model.facts.get(session.id).busy) result.working += 1
          }
          result.waiting = board.data?.live?.requests?.length ?? 0
          return result
        }, [model, board.data])

        // One panel, so one scope: the sessions at work, plus every session a
        // handoff ties to one of them. The panel is read top down — who is
        // working, and what they handed to whom — and a session that is only
        // the other end of that handoff still belongs in the picture. It is
        // drawn in grey (see `data-idle`) instead of the working accent, so the
        // two are told apart at a glance.
        const scope = useMemo(() => new Set([...model.sessions.values()]
          .filter(session => session.known && model.facts.get(session.id).busy)
          .map(session => session.id)), [model])
        // The diagram draws the working sessions and their handoff partners,
        // plus any session that finished while the reader was elsewhere: a
        // result that came back is worth a card even when nothing ties it to
        // the work in flight. An unread session gets no partner expansion of its
        // own, so one cannot drag a second graph into the panel.
        //
        // A session that is archived, or that no longer exists at all, gets no
        // card: its handoff is still on record and still counted, but a box you
        // cannot open, read, or even find is noise in a picture of what is
        // happening now.
        const nodeIds = useMemo(() => {
          const usable = id => {
            const session = model.sessions.get(id)
            return session !== undefined && session.known === true && session.archived !== true
          }
          const ids = new Set(diagramNodes(model.pairs, scope, usable))
          for (const id of unreadIds) if (usable(id)) ids.add(id)
          return [...ids]
        }, [model, scope, unreadIds])

        const rootRef = useRef(null)
        const selectedRef = useRef(null)
        selectedRef.current = selected
        const viewRef = useRef(view)
        viewRef.current = view
        const cardOf = useCallback(id => {
          const root = rootRef.current
          if (root === null) return null
          const safe = String(id).replace(/["\\]/g, '\\$&')
          try { return root.querySelector(`.shb-dg-slot[data-id="${safe}"] .shb-dg-card`) } catch { return null }
        }, [])
        // A session named inside the window re-anchors the window to that
        // session's card when the diagram draws one; otherwise it stays where it
        // is and only changes what it says. In the Activity view the window
        // hangs from the name that was clicked.
        const select = useCallback((id, element) => {
          const el = element ?? (viewRef.current === 'map' ? cardOf(id) : null)
          setSelected(current => el !== null
            ? { id, el, anchorId: id, view: viewRef.current }
            : current === null ? null : { ...current, id })
        }, [cardOf])
        const close = useCallback(reason => {
          const el = selectedRef.current?.el ?? null
          setSelected(null)
          // Escape hands the keyboard back to the card the reader came from; a
          // click outside belongs to whatever was clicked.
          if (reason === 'escape' && el !== null && document.contains(el)) el.focus()
        }, [])
        // The window lives exactly as long as the card it points at: a refresh
        // that stops drawing that card — the session finished and no handoff
        // ties it to one still at work — takes the window with it, instead of
        // leaving it pinned to nothing.
        useEffect(() => {
          if (selected !== null && selected.view === 'map' && !nodeIds.includes(selected.anchorId)) setSelected(null)
        }, [nodeIds, selected])

        const firstLoad = board.data === null
        const scan = board.data?.scan
        const windowLabel = t(`window.${windowKey}`)
        const subject = firstLoad ? ''
          : [counts.working > 0 ? plural(t, 'head.working', counts.working) : t('head.none'), counts.waiting > 0 ? plural(t, 'head.waiting', counts.waiting) : null].filter(Boolean).join(' · ')

        // The side card's tab already says "Sessions", so the header's first
        // place goes to the two ways of reading it — the Map of who works for
        // whom, and the Activity of what they did, in order — then how many
        // sessions work or wait.
        const fresh = view !== 'activity' && newest > seenAt
        const header = h('div', { className: 'shb-header', onKeyDown: navigateViewTabs },
          h(ViewTabs, {
            label: t('view.label'),
            value: view,
            onChange: setView,
            views: [
              { key: 'map', label: t('view.map') },
              { key: 'activity', label: t('view.activity'), dot: fresh, title: fresh ? t('view.activityNew') : undefined },
            ],
          }),
          h('span', { className: 'shb-summary', title: subject || undefined, 'data-tone': counts.waiting > 0 ? 'warn' : counts.working > 0 ? 'accent' : undefined }, subject),
          h('button', {
            type: 'button',
            className: 'shb-icon-button',
            'aria-label': t('refresh'),
            title: t('refresh'),
            'data-spin': spinning ? 'true' : undefined,
            onClick: () => {
              setSpinning(true)
              void board.reload().finally(() => setTimeout(() => setSpinning(false), 400))
            },
          }, h(RefreshIcon)))

        // How far back handoffs count is the Map's one control, so it rides in
        // the foot strip, level with the legend: no row of chrome above the
        // graph.
        const windowControl = h(Segment, {
          label: t('window.label'),
          title: `${t('window.label')}: ${windowLabel}`,
          value: windowKey,
          onChange: setWindowKey,
          options: Object.keys(WINDOWS).map(key => ({ key, label: t(`window.${key}.short`), title: t(`window.${key}`) })),
        })

        // A view that pins its own parts fills the body and scrolls one of
        // them — the Map its canvas, the Activity its timeline — so the panel
        // has exactly one scroller and the foot strip stays put.
        const pinned = !firstLoad && (view === 'activity' || nodeIds.length > 0)
        let body
        if (firstLoad) {
          body = board.error === null ? h('div', { className: 'shb-skeleton', role: 'status' }, [0, 1, 2].map(index => h('span', { key: index }))) : null
        } else if (view === 'activity') {
          body = h(ActivityView, { model, items: activity, t, now, currentId, onPick: select })
        } else if (!pinned) {
          body = h('div', { className: 'shb-empty' },
            TabGlyph(28),
            h('p', { className: 'shb-empty-title' }, t('empty.working')),
            h('p', { className: 'shb-empty-hint' }, t('empty.hint')))
        } else {
          body = h(DiagramView, {
            model, nodeIds, unreadIds, rank, t, now, currentId,
            openId: selected?.anchorId ?? null,
            controls: windowControl,
            onSelect: select,
            onOpen: openSession,
          })
        }

        return h('div', { className: 'shb-root', ref: rootRef },
          header,
          board.error !== null
            ? h('div', { className: 'shb-banner', 'data-tone': 'danger', role: 'alert' },
              h('span', null, t('error.load', { message: board.error })),
              h('button', { type: 'button', className: 'shb-button', 'data-size': 'small', onClick: () => { void board.reload() } }, t('retry')))
            : null,
          scan?.state === 'reading' ? h('div', { className: 'shb-banner', role: 'status' }, t('scan.reading', { done: scan.done, total: scan.total })) : null,
          scan?.state === 'unavailable' ? h('div', { className: 'shb-banner' }, t('scan.unavailable')) : null,
          h('div', {
            className: 'shb-body',
            role: 'tabpanel',
            'aria-label': t(view === 'map' ? 'view.map' : 'view.activity'),
            'data-pinned': pinned ? 'true' : undefined,
          }, body),
          selected === null ? null : h(AnchoredPopover, { anchor: selected.el, onClose: close, label: sessionName(model.sessions.get(selected.id), t) },
            h(PopCard, { key: selected.id, id: selected.id, model, t, now, windowKey, currentId, onSelect: select, onOpen: openSession })))
      }
    }

    // ---- styles ------------------------------------------------------------------

    // Everything all three cards share comes from the kit above. What follows is the
    // Sessions card's own: the diagram, at the scale of Better Sidebar's Tasks
    // graph (12px names, 11px fine print, no shadow in flow), and the window a
    // card opens. One accent (business-primary) for the sessions at work, amber
    // only for a handoff that waits for an answer.

    const CSS = `${kitCss(KIT_CSS)}
:where(.shb-root,.shb-float,.shb-tab-glyph){--shb-brand:#6957b8}
[data-ds-dark-theme] :where(.shb-root,.shb-float,.shb-tab-glyph){--shb-brand:#b1a2ed}
.shb-tab-glyph{display:inline-flex;color:var(--shb-brand)}

/* Keep the filter name available to assistive technology in a narrow panel. */
@container shb-box (max-width:280px){
  .shb-tile-label{display:block;position:absolute;width:1px;height:1px;clip-path:inset(50%);white-space:nowrap}
}

/* a session named in a sentence; it opens that session's window */
.shb-name{font-weight:600;color:var(--shb-ink);cursor:pointer;overflow-wrap:anywhere}
.shb-name:hover{text-decoration:underline;text-underline-offset:2px}
.shb-name[data-current="true"]{color:var(--shb-accent)}
.shb-name[data-gone="true"]{cursor:default;color:var(--shb-ink-3);text-decoration:line-through;text-decoration-color:color-mix(in srgb,currentColor 45%,transparent)}

/* status dot: Tasks' state dot, a turning ring while a session works */
.shb-dot{flex:none;display:inline-flex;align-items:center;justify-content:center;width:10px;height:10px}
.shb-dot::before{content:'';width:6px;height:6px;border-radius:50%;background:var(--shb-ink-3)}
.shb-dot[data-status="working"]::before{display:none}
.shb-dot svg{display:block;animation:shb-spin 1.1s linear infinite}
.shb-ring-track{stroke:color-mix(in srgb,var(--shb-accent) 16%,transparent)}
.shb-ring-arc{stroke:var(--shb-accent)}
.shb-dot[data-status="waiting"]::before,.shb-dot[data-status="asked"]::before{width:7px;height:7px;background:var(--shb-warn);box-shadow:0 0 0 2px color-mix(in srgb,var(--shb-warn) 14%,transparent)}
.shb-dot[data-status="queued"]::before{width:7px;height:7px;background:transparent;border:1.5px dashed var(--shb-accent)}
.shb-dot[data-status="archived"]::before,.shb-dot[data-status="missing"]::before{background:transparent;border:1.2px solid var(--shb-ink-3)}

/* diagram: a dotted canvas of session cards, arrows between them.

   The card is the Tasks graph's two-segment recipe at the side card's own
   scale: an identity segment over the state's faint tint, and a bar carrying
   what the session is doing. Its HEIGHT IS FIXED, because the layout hands the
   card an exact box and draws the arrows from that box — the card clips
   instead of growing, so a long name can never push the diagram out of shape. */
.shb-dg{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column}
/* Never a horizontal scrollbar: the canvas is fitted to the panel's width, so
   the only scroll the diagram ever needs is down. */
.shb-dg-scroll{flex:1;min-width:0;min-height:0;overflow-x:hidden;overflow-y:auto;scrollbar-width:thin;background-color:var(--shb-base);background-image:radial-gradient(circle,color-mix(in srgb,var(--shb-ink) 9%,transparent) .6px,transparent .6px);background-size:16px 16px;background-position:0 0}
/* The sizer is the canvas at the size the view draws it: a scaled canvas (see
   DIAGRAM_WIDE) sits inside it, and the clip keeps the unscaled layout wider
   than the sizer from ever asking the panel for a scrollbar. */
.shb-dg-sizer{position:relative;overflow:hidden}
.shb-dg-inner{position:absolute;top:0;left:0;transform-origin:0 0;overflow:hidden}
.shb-dg-edges{position:absolute;top:0;left:0;overflow:visible;pointer-events:none}

/* The wire: a short straight drop out of the sender, one S across the gap, a
   short straight drop into the receiver, and an open chevron where it lands.
   The four states are told apart by WEIGHT AND MOTION, not only by colour, so
   the diagram still reads in a screenshot and for a colour-blind reader:

     at rest   hairline ink, no motion — a handoff that happened and stopped.
     queued    the same ink, dotted: a message sitting in someone's inbox.
     live      accent, heavier, with one dot walking the wire sender →
               receiver: work is in flight right now.
     waiting   amber, dotted, and the dots march BACKWARDS: the answer is
               what has to come back. */
.shb-dg-edge{fill:none;stroke:color-mix(in srgb,var(--shb-ink-3) 75%,transparent);stroke-width:1.5;stroke-linecap:round;transition:opacity .18s ease,d .3s cubic-bezier(.2,.9,.25,1)}
.shb-dg-head{fill:none;stroke:color-mix(in srgb,var(--shb-ink-3) 75%,transparent);stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round;transition:opacity .18s ease}
.shb-dg-edge[data-state="queued"]{stroke-dasharray:1.5 4.5}
.shb-dg-edge[data-state="live"]{stroke:var(--shb-accent);stroke-width:2}
.shb-dg-head[data-state="live"]{stroke:var(--shb-accent);stroke-width:2}
.shb-dg-edge[data-state="waiting"]{stroke:var(--shb-warn);stroke-width:2;stroke-dasharray:2 6;animation:shb-flow-back 1.5s linear infinite}
.shb-dg-head[data-state="waiting"]{stroke:var(--shb-warn);stroke-width:2}
.shb-dg-edge[data-dim="true"],.shb-dg-head[data-dim="true"],.shb-dg-chip[data-dim="true"],.shb-dg-comet[data-dim="true"]{opacity:.25}

/* The packet on a live wire. It walks the path itself (offset-path), so the
   motion is composited and the graph never re-renders to animate it. */
.shb-dg-comet{position:absolute;top:0;left:0;width:6px;height:6px;border-radius:50%;background:var(--shb-accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--shb-accent) 14%,transparent);offset-rotate:0deg;animation:shb-comet 1.9s cubic-bezier(.45,.05,.55,.95) infinite;pointer-events:none}

/* The state chip on a link. It sits ON the curve, so it is painted like the
   cards (layer-1 fill) and rides above the arrows. */
.shb-dg-chip{position:absolute;z-index:2;display:inline-flex;align-items:center;gap:4px;max-width:160px;height:18px;padding:0 7px;transform:translate(-50%,-50%);border:1px solid var(--shb-l2);border-radius:var(--shb-control-radius,8px);background:var(--shb-surface,var(--shb-layer));font:var(--shb-font-micro);line-height:16px;color:var(--shb-ink-2);white-space:nowrap;overflow:hidden;cursor:default;transition:left .3s cubic-bezier(.2,.9,.25,1),top .3s cubic-bezier(.2,.9,.25,1),opacity .18s ease}
.shb-dg-chip[data-state="live"]{color:var(--shb-accent);border-color:color-mix(in srgb,var(--shb-accent) 26%,var(--shb-l2))}
.shb-dg-chip[data-state="waiting"]{color:var(--shb-warn-ink);border-color:color-mix(in srgb,var(--shb-warn) 32%,var(--shb-l2));background:color-mix(in srgb,var(--shb-warn) 5%,var(--shb-surface,var(--shb-layer)))}
.shb-chip-text{overflow:hidden;text-overflow:ellipsis}

/* ── the session card ─────────────────────────────────────────────────── */

.shb-dg-slot{position:absolute;top:0;left:0;transition:transform .3s cubic-bezier(.2,.9,.25,1)}
.shb-dg-card{position:relative;display:flex;flex-direction:column;width:100%;height:100%;padding:0;border:1px solid color-mix(in srgb,var(--shb-tone,var(--shb-ink-3)) 45%,var(--shb-base));border-radius:var(--shb-radius,10px);background:var(--shb-base);overflow:hidden;text-align:left;cursor:pointer;animation:shb-card-in .32s cubic-bezier(.2,.9,.25,1.06) backwards}
.shb-dg-card:hover{border-color:color-mix(in srgb,var(--shb-tone,var(--shb-ink-3)) 60%,var(--shb-base))}
.shb-dg-card[data-status="working"]{--shb-tint:5%;--shb-tone:var(--shb-accent)}
.shb-dg-card[data-status="waiting"]{--shb-tint:6%;--shb-tone:var(--shb-warn)}
.shb-dg-card[data-status="asked"]{--shb-tint:4%;--shb-tone:var(--shb-warn)}
.shb-dg-card[data-status="queued"]{--shb-tint:3%;--shb-tone:var(--shb-accent);border-style:dashed}
/* This conversation: a second edge drawn inside the fixed box, not a thicker
   layout border that would steal two pixels from the preview. It also leaves
   the keyboard outline and open-card shadow independent. */
.shb-dg-card[data-current="true"]{border-color:var(--shb-accent)}
.shb-dg-card[data-current="true"]::after{content:'';position:absolute;inset:0;border:1px solid var(--shb-accent);border-radius:calc(var(--shb-radius,10px) - 1px);pointer-events:none}
/* Idle cards stay neutral without fading their names: the state pill and
   untinted surface distinguish them from the sessions that are at work. */
.shb-dg-card[data-idle="true"]{--shb-tint:0%;--shb-tone:var(--shb-ink-3);border-color:var(--shb-l2)}
.shb-dg-card[data-idle="true"] .shb-dg-bar{background:var(--shb-base)}
/* A session that finished while the reader was elsewhere. It is not at work, so
   it must not wear the working accent, and it is news, so it must not fade into
   the grey either: it takes the app's own "done" colour — the one the sidebar's
   unread dot uses — as a wash, a pill and a bar line. */
.shb-dg-card[data-unread="true"]{--shb-tint:5%;--shb-tone:var(--shb-done)}
.shb-dg-card[data-unread="true"] .shb-dg-bar{background:color-mix(in srgb,var(--shb-done) 3%,var(--shb-base))}
.shb-dg-card[data-unread="true"] .shb-dg-activity{color:var(--shb-done)}
/* Pointing at a grey card may not turn it green: the accent belongs to the
   sessions that are running. */
.shb-dg-card[data-idle="true"]:hover{border-color:color-mix(in srgb,var(--shb-ink-3) 40%,var(--shb-l2))}
.shb-dg-card[data-dim="true"]{opacity:.55}
/* The marks of "this is the card you are pointing at / reading" follow the
   card's own tone, so opening the window on a grey card rings it grey instead of
   claiming it is at work. */
.shb-dg-card[data-focus="true"],.shb-dg-card[data-open="true"]{border-color:color-mix(in srgb,var(--shb-tone,var(--shb-ink-3)) 65%,var(--shb-base))}
.shb-dg-card[data-open="true"]{box-shadow:0 0 0 2px color-mix(in srgb,var(--shb-tone,var(--shb-ink-3)) 18%,transparent)}

.shb-dg-top{flex:1;min-height:0;display:flex;flex-direction:column;gap:2px;padding:6px 9px 5px;overflow:hidden;background:color-mix(in srgb,var(--shb-tone,var(--shb-ink-3)) var(--shb-tint,0%),var(--shb-base))}
.shb-dg-top-row{flex:none;display:flex;align-items:center;gap:6px;height:15px;min-width:0}
.shb-dg-where{flex:1;min-width:0;text-align:right;font:var(--shb-font-micro);line-height:15px;color:var(--shb-ink-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.shb-dg-where[data-current="true"]{color:var(--shb-accent)}

/* The state pill. It is the card's one strong colour, so a narrow card can be
   read from its top-left corner alone. */
.shb-dg-pill{flex:none;display:inline-flex;align-items:center;height:15px;padding:0 5px;border:1px solid var(--shb-l2);border-radius:var(--shb-control-radius,8px);font:var(--shb-font-micro);line-height:13px;white-space:nowrap}
.shb-dg-pill[data-status="working"]{color:var(--shb-accent);border-color:color-mix(in srgb,var(--shb-accent) 26%,var(--shb-l1));background:color-mix(in srgb,var(--shb-accent) 8%,transparent)}
.shb-dg-pill[data-status="queued"]{color:var(--shb-accent);border-color:color-mix(in srgb,var(--shb-accent) 26%,var(--shb-l1));border-style:dashed}
.shb-dg-pill[data-status="waiting"]{color:var(--shb-warn-ink);border-color:color-mix(in srgb,var(--shb-warn) 32%,var(--shb-l1));background:color-mix(in srgb,var(--shb-warn) 9%,transparent)}
.shb-dg-pill[data-status="asked"]{color:var(--shb-warn-ink);border-color:color-mix(in srgb,var(--shb-warn) 26%,var(--shb-l1))}
.shb-dg-pill[data-status="idle"]{color:var(--shb-ink-2);border-color:var(--shb-l2);background:transparent}
.shb-dg-pill[data-status="unread"]{color:var(--shb-done);border-color:color-mix(in srgb,var(--shb-done) 28%,var(--shb-l1));background:color-mix(in srgb,var(--shb-done) 8%,transparent)}

/* The name: two lines, so a long session title stays whole instead of
   ellipsizing to two characters. */
.shb-dg-name{flex:none;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;overflow-wrap:anywhere;font:600 12px/17px var(--shb-family);color:var(--shb-ink)}
/* What the session is carrying: the message it works on, the question it waits
   on, or the newest thing another session said to it. */
.shb-dg-preview{flex:none;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;overflow-wrap:anywhere;margin-top:2px;font:var(--shb-font-micro);color:var(--shb-ink-2)}
.shb-dg-preview[data-empty="true"]{color:var(--shb-ink-3)}

.shb-dg-bar{position:relative;flex:none;display:flex;align-items:center;gap:5px;height:22px;padding:0 8px;border-top:1px solid color-mix(in srgb,var(--shb-tone,var(--shb-ink-3)) 30%,var(--shb-base));background:color-mix(in srgb,var(--shb-tone,var(--shb-ink-3)) 2%,var(--shb-base));font:var(--shb-font-micro);line-height:16px;color:var(--shb-ink-2);overflow:hidden}
.shb-dg-activity{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.shb-dg-card[data-status="working"] .shb-dg-activity,.shb-dg-card[data-status="queued"] .shb-dg-activity{color:var(--shb-accent)}
.shb-dg-card[data-status="waiting"] .shb-dg-activity,.shb-dg-card[data-status="asked"] .shb-dg-activity{color:var(--shb-warn-ink)}
.shb-dg-time{flex:none;font-variant-numeric:tabular-nums;color:var(--shb-ink-2)}

/* Working: a light band sweeps the bar, the same motion the conversation's
   shimmer uses. Decoration only — the state word carries the information. */
.shb-dg-bar[data-running="true"]::after{content:'';position:absolute;top:0;bottom:0;left:0;width:100%;background-image:linear-gradient(90deg,transparent 0%,color-mix(in srgb,var(--shb-accent) 10%,transparent) 50%,transparent 100%);transform:translateX(-100%);animation:shb-bar-sweep 1.5s cubic-bezier(.33,0,.67,1) infinite;pointer-events:none}

/* The legend in the foot strip: what an arrow means. The strip is pinned to the
   bottom, so it stays put while a tall diagram scrolls under it. */
.shb-dg-legend{flex:1;min-width:0;display:flex;flex-wrap:wrap;gap:2px 12px}
.shb-dg-legend span{display:inline-flex;align-items:center;gap:5px;white-space:nowrap}
.shb-dg-legend svg{overflow:visible}
.shb-legend-line{fill:none;stroke:var(--shb-ink-3);stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
.shb-legend-line[data-state="live"]{stroke:var(--shb-accent);stroke-dasharray:4 3}
.shb-legend-line[data-state="waiting"]{stroke:var(--shb-warn);stroke-width:2;stroke-dasharray:4 3}

/* the Activity view: what a row adds to the kit's timeline */
.shb-filtered{margin:16px var(--shb-gutter)}
.shb-act-re{margin-top:4px;display:-webkit-box;-webkit-line-clamp:1;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}
.shb-act-more{display:flex;margin:4px auto 0}

/* the window: a session's card, opened beside it. It is portaled to <body>,
   outside the card's root, so it is a kit float: it carries the same colours
   and type. Only its middle scrolls — a long history never pushes the head or
   the one action out of the window. */
.shb-pop-layer{position:fixed;z-index:90}
.shb-pop{display:flex;flex-direction:column;max-height:min(72vh,460px);padding:12px 14px 0;border:1px solid var(--shb-l2);border-radius:var(--shb-radius,10px);background:var(--shb-base);box-shadow:var(--dsw-shadow-lv3,0 8px 24px rgba(0,0,0,.18));animation:shb-pop-in .14s cubic-bezier(.2,.8,.3,1)}
.shb-pop-head{flex:none;display:flex;align-items:center;justify-content:space-between;gap:8px;color:var(--shb-ink-2)}
.shb-pop-head .shb-eyebrow{color:var(--shb-ink-2)}
.shb-pop-when{flex:none;font:var(--shb-font-meta);font-variant-numeric:tabular-nums;color:var(--shb-ink-3)}
.shb-pop-title{flex:none;display:flex;align-items:center;gap:7px;min-width:0;margin:4px 0 10px}
.shb-pop-name{flex:1;min-width:0;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;overflow-wrap:anywhere;font:var(--shb-font-strong);color:var(--shb-ink)}
.shb-pop-body{flex:1;min-width:0;min-height:0;overflow-x:hidden;overflow-y:auto;overscroll-behavior:contain;padding:8px 0 10px;scrollbar-width:thin}
.shb-pop-foot{flex:none;padding:10px 0 12px;border-top:1px solid var(--shb-l1)}
.shb-pop-foot .shb-button{width:100%;height:30px;border-radius:var(--shb-control-radius,8px)}
.shb-pop .shb-quote{-webkit-line-clamp:3}
.shb-pop .shb-timeline{padding:0}

.shb-facts{flex:none;display:grid;grid-template-columns:auto 1fr;gap:3px 12px;margin:0;padding:8px 10px;border:1px solid var(--shb-l1);border-radius:var(--shb-control-radius,8px);background:var(--shb-surface,var(--shb-layer));font:var(--shb-font-meta)}
.shb-facts dt{color:var(--shb-ink-2)}
.shb-facts dd{margin:0;min-width:0;display:flex;flex-direction:column;color:var(--shb-ink);overflow-wrap:anywhere}
.shb-facts dd.shb-id-row{flex-direction:row;align-items:center;flex-wrap:wrap;gap:2px 8px}
.shb-link{display:inline-flex;align-items:center;gap:3px;padding:2px 5px;border:1px solid var(--shb-l2);border-radius:var(--shb-control-radius,8px);background:var(--shb-base);color:var(--shb-ink-2);font:var(--shb-font-meta);cursor:pointer}
.shb-link:hover{background:var(--shb-hover);color:var(--shb-ink)}
.shb-section{margin-top:16px}
.shb-pop-body>.shb-section:first-child{margin-top:2px}
.shb-section h3{margin:0 0 8px;color:var(--shb-ink)}
.shb-clamp{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere;margin-top:3px}
.shb-now{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.shb-now>li{display:flex;flex-direction:column;gap:2px;padding:8px 10px;border:1px solid color-mix(in srgb,var(--shb-tone,var(--shb-ink-3)) 45%,var(--shb-base));border-radius:var(--shb-radius,10px);background:color-mix(in srgb,var(--shb-tone,var(--shb-ink-3)) 5%,var(--shb-base))}
.shb-now>li[data-tone="warn"]{background:color-mix(in srgb,var(--shb-warn) 5%,var(--shb-base))}
.shb-now-title{color:var(--shb-ink)}
.shb-now .shb-quote{margin-top:2px}
.shb-links{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.shb-links>li{display:flex;align-items:flex-start;gap:10px}
.shb-link-dir{flex:none;display:flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:var(--shb-control-radius,8px);border:1px solid color-mix(in srgb,var(--shb-tone,var(--shb-ink-3)) 22%,var(--shb-l1));background:var(--shb-surface,var(--shb-layer));color:var(--shb-tone-ink,var(--shb-ink-2))}
.shb-link-main{flex:1;min-width:0;display:flex;flex-direction:column}
.shb-link-time{flex:none;line-height:20px}

@keyframes shb-flow-back{to{stroke-dashoffset:8}}
@keyframes shb-comet{0%{offset-distance:0%;opacity:0}8%{opacity:1}88%{opacity:1}100%{offset-distance:100%;opacity:0}}
/* A card ARRIVES: a small rise and scale-up with a slight overshoot, staggered
   by the graph's inline delay, so a card that a poll adds reads as motion and
   not as a repaint. Mount-only — the page's own poll never replays it. */
@keyframes shb-card-in{from{opacity:0;transform:translateY(6px) scale(.965)}to{opacity:1;transform:none}}
@keyframes shb-bar-sweep{0%{transform:translateX(-100%)}66.6667%,100%{transform:translateX(100%)}}
@keyframes shb-pop-in{from{opacity:0;transform:translateY(4px) scale(.985)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion: reduce){
  .shb-dg-comet{display:none}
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
