/**
 * JSON route for the Sessions page, mounted on the Host web server under
 * `/api/session-handoff/*`, behind the host's own `/api` access check.
 *
 * Each route takes a POST with a JSON body and answers
 * `{ ok: true, value }` or `{ ok: false, error: { message } }`.
 *
 * @module dsh-session-handoff/routes
 */

import { errorText } from './util.js'

export const API_PREFIX = '/api/session-handoff'

function json(body, status = 200) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } })
}

/**
 * Register the routes once the web server's `connection` service exists. A
 * Host without it (a terminal-only profile) keeps the tools and skips the page.
 * @param {any} ctx - plugin context.
 * @param {Record<string, (body: any) => Promise<unknown>>} routes - name → handler.
 */
export function registerRoutes(ctx, routes) {
  if (typeof ctx.inject !== 'function') return
  ctx.inject(['connection'], scoped => {
    const fetchRoutes = scoped.connection?.fetch
    if (typeof fetchRoutes?.register !== 'function') {
      scoped.logger?.warn?.('session-handoff: this host cannot serve plugin routes; the Sessions page is unavailable')
      return
    }
    for (const [name, handler] of Object.entries(routes)) {
      scoped.effect(() => fetchRoutes.register({
        path: `${API_PREFIX}/${name}`,
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: async request => {
          let body
          try {
            const text = await request.text()
            body = text.trim() === '' ? {} : JSON.parse(text)
          } catch {
            return json({ ok: false, error: { message: 'Request body is not JSON.' } }, 400)
          }
          try {
            return json({ ok: true, value: await handler(body ?? {}) })
          } catch (error) {
            return json({ ok: false, error: { message: errorText(error) } })
          }
        },
      }), `session-handoff: route ${name}`)
    }
  })
}
