/**
 * Optional bridge for the G2 Dashboard widget. The Even Realities app fetches widget data itself and
 * cannot send a T3 bearer token, so this small server holds the tokens, reads your T3 machines, and
 * answers GET /widget?key=... with the widget's text. The glasses app works without it.
 *
 * Environment:
 *   WIDGET_KEY    secret the widget sends as ?key= (set the same value on the phone)
 *   T3_MACHINES   JSON list: [{"label":"home","origin":"http://127.0.0.1:3773","token":"..."}]
 *                 or, for one machine, T3_ORIGIN, T3_TOKEN and T3_LABEL
 *   PORT, HOST    where to listen (default 127.0.0.1:8790)
 *
 * Tokens: `t3 auth session issue --scope orchestration:read --scope diagnostics:read --ttl 365d --token-only`
 * (diagnostics:read adds today's spend; without it the spend line is left out).
 */
import { timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import type { PageMachine } from '../glasses/pages'
import { requestSummary } from '../glasses/pages'
import type { Net } from '../net'
import { fromSnapshot } from '../t3/activity'
import { fetchShell, fetchThread } from '../t3/http'
import { DIAGNOSTICS_SCOPE, emptyInsights, hasScope, readLimits, readUsage, type Insights } from '../t3/insights'
import { isOtherThread, pinnedThreads, toPinned } from '../t3/pinned'
import type { Session } from '../t3/session'
import { needsYou, widgetData, type SummaryThread } from './summary'
import type { WidgetData } from './widget'

interface MachineConfig { label: string; origin: string; token: string }

const SHELL_EVERY_MS = 30_000
const INSIGHTS_EVERY_MS = 5 * 60_000

const net: Net = { fetch: globalThis.fetch.bind(globalThis), WebSocket: globalThis.WebSocket, inEven: false }

function machineConfigs(): MachineConfig[] {
  if (process.env.T3_MACHINES) return JSON.parse(process.env.T3_MACHINES) as MachineConfig[]
  const { T3_ORIGIN: origin, T3_TOKEN: token, T3_LABEL: label = 'home' } = process.env
  return origin && token ? [{ label, origin, token }] : []
}

/** The scopes a T3 session token was issued with (its payload is base64url JSON). */
export function tokenScopes(token: string): string {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf8')) as { scopes?: string[] }
    return (payload.scopes ?? []).join(' ')
  } catch {
    return 'orchestration:read'
  }
}

class Watched {
  readonly session: Session
  threads: SummaryThread[] = []
  insights: Insights = emptyInsights()
  online = false
  private insightsAt = 0
  /** What each asking thread waits on, keyed by thread id and its updatedAt. */
  private waiting = new Map<string, { at: string; text: string }>()

  constructor(readonly config: MachineConfig) {
    this.session = { origin: config.origin.replace(/\/$/, ''), accessToken: config.token, expiresAt: Number.MAX_SAFE_INTEGER, scope: tokenScopes(config.token) }
  }

  get id() { return this.config.label }

  async refresh() {
    try {
      const snapshot = await fetchShell(net, this.session)
      const machine = { id: this.id, label: this.config.label }
      const pinned = pinnedThreads(snapshot, machine).map((t, i) => ({ ...t, pinIndex: i }))
      const projects = new Map(snapshot.projects.map(p => [p.id, p.title]))
      const others = snapshot.threads.filter(t => isOtherThread(t)).map(t => ({ ...toPinned(t, projects, machine), pinIndex: null }))
      this.threads = [...pinned, ...others]
      this.online = true
    } catch (error) {
      this.online = false
      console.error(`${this.config.label}: ${error instanceof Error ? error.message : error}`)
      return
    }
    await this.readWaiting()
    if (Date.now() - this.insightsAt > INSIGHTS_EVERY_MS) {
      this.insightsAt = Date.now()
      const [limits, usage] = await Promise.allSettled([
        readLimits(net, this.session, this.id),
        hasScope(this.session, DIAGNOSTICS_SCOPE) ? readUsage(net, this.session) : Promise.resolve(null),
      ])
      this.insights = {
        ...this.insights,
        limits: limits.status === 'fulfilled' ? limits.value : { missing: String(limits.reason) },
        usage: usage.status === 'fulfilled' ? usage.value : { missing: String(usage.reason) },
      }
    }
  }

  /** Reads what each asking thread is waiting on, once per change of that thread. */
  private async readWaiting() {
    const asking = this.threads.filter(needsYou)
    for (const id of this.waiting.keys()) if (!asking.some(t => t.id === id)) this.waiting.delete(id)
    await Promise.all(asking.slice(0, 6).map(async t => {
      if (this.waiting.get(t.id)?.at === t.updatedAt) return
      try {
        const live = fromSnapshot(await fetchThread(net, this.session, t.id) as never)
        this.waiting.set(t.id, { at: t.updatedAt, text: requestSummary(live.requests[0]) })
      } catch { /* tried again next refresh */ }
    }))
  }

  waitingOn(threadId: string) { return this.waiting.get(threadId)?.text ?? '' }

  page(): PageMachine { return { id: this.id, label: this.config.label, online: this.online, insights: this.insights } }
}

function keyMatches(given: string, expected: string): boolean {
  const a = Buffer.from(given)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

function main() {
  const key = process.env.WIDGET_KEY ?? ''
  if (key.length < 16) throw new Error('Set WIDGET_KEY to a random secret of 16 characters or more.')
  const machines = machineConfigs().map(c => new Watched(c))
  if (!machines.length) throw new Error('Set T3_MACHINES, or T3_ORIGIN and T3_TOKEN.')

  let data: WidgetData | null = null
  const build = () => {
    const byId = new Map(machines.map(m => [m.id, m]))
    data = widgetData({
      threads: machines.flatMap(m => m.threads),
      machines: machines.map(m => m.page()),
      waitingOn: t => byId.get(t.machineId)?.waitingOn(t.id) ?? '',
      now: Date.now(),
    })
  }
  const refresh = async () => {
    await Promise.all(machines.map(m => m.refresh()))
    build()
  }
  void refresh()
  setInterval(() => void refresh(), SHELL_EVERY_MS)

  const port = Number(process.env.PORT ?? 8790)
  const host = process.env.HOST ?? '127.0.0.1'
  createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://bridge')
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      res.end(JSON.stringify(body))
    }
    if (url.pathname === '/health') return send(200, { ok: true, machines: machines.map(m => ({ label: m.config.label, online: m.online })) })
    if (url.pathname !== '/widget') return send(404, { error: 'not found' })
    if (!keyMatches(url.searchParams.get('key') ?? '', key)) return send(401, { error: 'bad key' })
    build() // timers ("running 3:12") move on between refreshes
    send(200, data)
  }).listen(port, host, () => console.log(`T3 G2 widget bridge on http://${host}:${port}`))
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop()!)) main()
