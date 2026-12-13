/**
 * Plain spoken words turned into choices, so the glasses work hands-free: "approve" or "deny" on an
 * approval, and "in <project>, ..." at the start of a new thread.
 */

/** Lower case, letters and digits only, single spaces. */
export const normalize = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

const YES = /\b(approve|approved|allow|allowed|yes|yeah|yep|accept|accepted|go ahead|okay|ok|sure|do it|run it|confirm)\b/
const NO = /\b(deny|denied|no|nope|decline|declined|reject|rejected|don t|do not|dont|stop|cancel|refuse)\b/
const SESSION = /\b(session|always|every time|from now on)\b/

type Option = { decision: string; label: string }

const isNo = (o: Option) => /decline|cancel|deny|reject/i.test(o.decision) || /^(deny|decline|cancel|no)\b/i.test(o.label)

/**
 * The approval option the words choose, or null when they are unclear. An option's own label wins
 * ("allow for this session"); otherwise yes-words pick the first allow option (or the session one
 * when "session" or "always" is said), and no-words pick the deny option.
 */
export function approvalFromWords(text: string, options: Option[]): string | null {
  const said = normalize(text)
  if (!said) return null
  const byLabel = [...options].sort((a, b) => b.label.length - a.label.length).find(o => normalize(o.label) && said.includes(normalize(o.label)))
  if (byLabel) return byLabel.decision
  const yes = YES.test(said)
  const no = NO.test(said)
  if (yes === no) return null
  if (no) return options.find(isNo)?.decision ?? null
  const allow = options.filter(o => !isNo(o))
  const session = allow.find(o => /session|always/i.test(`${o.decision} ${o.label}`))
  if (SESSION.test(said) && session) return session.decision
  return allow.find(o => o !== session)?.decision ?? allow[0]?.decision ?? null
}

/** Ways a project's name may come out of speech to text: "g2-apps" as "g2 apps" or "g2apps". */
function spoken(title: string): string[] {
  const words = normalize(title)
  return [...new Set([words, words.replace(/ /g, '')])].filter(Boolean)
}

const LEAD = /^(?:(?:please )?(?:start |make |open |create )?(?:a )?new (?:task|thread|chat) )?(?:in|for|on|inside) (?:the )?(?:project )?/

/**
 * "In g2 apps, add dark mode" → the g2-apps project and "add dark mode". The project must come first,
 * after "in", "for" or "on" (optionally "new task in ..."); the longest matching name wins. Null when
 * no project is named, so the words are sent as they are.
 */
export function projectFromWords<P extends { id: string; title: string }>(text: string, projects: P[]): { project: P; rest: string } | null {
  // Each word with where it ends in the original text, so the rest keeps its case and punctuation.
  const tokens = [...text.matchAll(/[a-z0-9]+/gi)].map(m => ({ word: m[0].toLowerCase(), end: (m.index ?? 0) + m[0].length }))
  const lead = LEAD.exec(tokens.map(t => t.word).join(' '))
  if (!lead) return null
  const skip = lead[0].trim() ? lead[0].trim().split(' ').length : 0
  const words = tokens.slice(skip).map(t => t.word)
  let best: { project: P; used: number } | null = null
  for (const project of projects) {
    for (const name of spoken(project.title)) {
      // Word by word, so "g2 apps" also matches when spoken as "g2apps", and the reverse.
      for (let n = 1; n <= Math.min(words.length, 6); n++) {
        const head = words.slice(0, n)
        if ((head.join(' ') === name || head.join('') === name) && (!best || n > best.used)) best = { project, used: n }
      }
    }
  }
  if (!best) return null
  const rest = trimLead(text.slice(tokens[skip + best.used - 1].end))
  return rest ? { project: best.project, rest } : null
}

/** "project, add dark mode" → "add dark mode": drop a leftover "project" and joining punctuation. */
function trimLead(text: string) {
  return text.replace(/^[\s,.:;-]*(?:project\b)?[\s,.:;-]*/i, '').trim()
}
