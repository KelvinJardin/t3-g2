/**
 * Glasses notifications for the Dashboard widget: "a thread needs you", shown as a pop-up even when the
 * T3 app is closed.
 *
 * The Even Realities app POSTs to the notify endpoint every minute with only an opaque recipient id
 * (X-EvenHub-Recipient-Id) and the ids it accepted since last time. It cannot send the widget key there,
 * so the bridge trusts a recipient id only after it came with the right key on a widget data request.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { SummaryThread } from './summary'
import { needsYou } from './summary'

export interface Notice { id: string; title: string; description: string }

/** Acknowledged ids kept per recipient; the Even app itself also remembers the last 256. */
const ACKED_MAX = 300
const MAX_RECIPIENTS = 20

export class Notifier {
  private recipients: string[] = []
  private acked = new Map<string, string[]>()
  /** When each asking thread started asking (its updatedAt then), so its notice keeps one id. */
  private since = new Map<string, string>()
  private notices: Notice[] = []
  /** Test notices (from /notify-test), each shown from its time on. */
  private tests: Array<Notice & { at: number }> = []

  constructor(private readonly file?: string) {
    if (!file) return
    try {
      const saved = JSON.parse(readFileSync(file, 'utf8')) as { recipients?: unknown }
      if (Array.isArray(saved.recipients)) this.recipients = saved.recipients.filter((r): r is string => typeof r === 'string')
    } catch { /* first run */ }
  }

  get boundCount() { return this.recipients.length }

  knows(recipient: string) { return Boolean(recipient) && this.recipients.includes(recipient) }

  /** A widget data request with the right key: notifications may go to this phone. */
  bind(recipient: string) {
    if (!recipient || this.recipients.includes(recipient)) return
    this.recipients = [...this.recipients, recipient].slice(-MAX_RECIPIENTS)
    if (!this.file) return
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      writeFileSync(this.file, JSON.stringify({ recipients: this.recipients }) + '\n', { mode: 0o600 })
    } catch (error) {
      console.error(`notify: cannot save ${this.file}: ${error instanceof Error ? error.message : error}`)
    }
  }

  /** The threads now waiting on you, oldest first. A thread that stops asking drops its notice. */
  update(threads: SummaryThread[], waitingOn: (t: SummaryThread) => string, multiMachine: boolean) {
    const asking = threads.filter(needsYou)
    const keys = new Set(asking.map(t => `${t.machineId}:${t.id}`))
    for (const key of this.since.keys()) if (!keys.has(key)) this.since.delete(key)
    this.notices = asking.map(t => {
      const key = `${t.machineId}:${t.id}`
      if (!this.since.has(key)) this.since.set(key, t.updatedAt)
      const where = multiMachine ? ` (${t.machineLabel})` : ''
      return {
        id: `${key}:${this.since.get(key)}`,
        title: `Needs you: ${t.title}${where}`.slice(0, 100),
        description: (waitingOn(t) || 'The agent is waiting for your answer.').slice(0, 1000),
        sinceAt: this.since.get(key)!,
      }
    }).sort((a, b) => Date.parse(a.sinceAt) - Date.parse(b.sinceAt)).map(({ sinceAt: _, ...n }) => n)
  }

  /** Queues a test notice for every bound phone, shown from `at` on (kept for 10 minutes). */
  test(at: number): Notice {
    const notice = { id: `test:${at}`, title: 'T3 Code test', description: 'Glasses notifications work. A thread that needs you shows here.' }
    this.tests = [...this.tests.filter(t => t.at > Date.now() - 10 * 60_000), { ...notice, at }]
    return notice
  }

  /**
   * One notify POST: record what was accepted, then return the first notice this phone has not
   * accepted yet. Unknown recipients get nothing.
   */
  poll(recipient: string, receivedIds: unknown): Notice | null {
    if (!recipient || !this.recipients.includes(recipient)) return null
    const ids = Array.isArray(receivedIds) ? receivedIds.filter((id): id is string => typeof id === 'string') : []
    const acked = this.acked.get(recipient) ?? []
    const next = [...acked, ...ids.filter(id => !acked.includes(id))].slice(-ACKED_MAX)
    this.acked.set(recipient, next)
    const due = this.tests.filter(t => t.at <= Date.now()).map(({ at: _, ...n }) => n)
    return [...due, ...this.notices].find(n => !next.includes(n.id)) ?? null
  }
}
