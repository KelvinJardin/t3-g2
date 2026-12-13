import { describe, expect, it } from 'vitest'
import { approvalFromWords, projectFromWords } from './voiceIntent'

const DEFAULT = [{ decision: 'accept', label: 'Allow' }, { decision: 'acceptForSession', label: 'Allow for this session' }, { decision: 'decline', label: 'Deny' }]

describe('approvalFromWords', () => {
  it.each([
    ['Approve.', 'accept'],
    ['Yes, go ahead', 'accept'],
    ['OK', 'accept'],
    ['Allow for this session.', 'acceptForSession'],
    ['Yes, always', 'acceptForSession'],
    ['Deny', 'decline'],
    ["No, don't do that.", 'decline'],
    ['Reject it', 'decline'],
  ])('%s → %s', (said, decision) => {
    expect(approvalFromWords(said, DEFAULT)).toBe(decision)
  })

  it('gives up when the words are unclear', () => {
    expect(approvalFromWords('Hmm, let me think', DEFAULT)).toBeNull()
    expect(approvalFromWords('Yes, no', DEFAULT)).toBeNull()
    expect(approvalFromWords('', DEFAULT)).toBeNull()
  })

  it('uses the options a tool gives', () => {
    const options = [{ decision: 'yes', label: 'Proceed' }, { decision: 'cancel', label: 'Cancel' }]
    expect(approvalFromWords('proceed', options)).toBe('yes')
    expect(approvalFromWords('approve', options)).toBe('yes')
    expect(approvalFromWords('no', options)).toBe('cancel')
  })
})

describe('projectFromWords', () => {
  const projects = [{ id: '1', title: 'g2-apps' }, { id: '2', title: 'T3 G2' }, { id: '3', title: 't3' }, { id: '4', title: 'Runway Rivals' }]

  it.each([
    ['In G2 apps, add dark mode.', '1', 'add dark mode.'],
    ['New task in g2-apps: add dark mode', '1', 'add dark mode'],
    ['For the G2apps project, fix the icon', '1', 'fix the icon'],
    ['In T3 G2, pin threads from the menu', '2', 'pin threads from the menu'],
    ['In T3, update the README', '3', 'update the README'],
    ['On runway rivals add a new car', '4', 'add a new car'],
  ])('%s', (said, id, rest) => {
    expect(projectFromWords(said, projects)).toEqual({ project: projects.find(p => p.id === id), rest })
  })

  it('leaves the words alone when no project is named first', () => {
    expect(projectFromWords('Add dark mode in g2 apps', projects)).toBeNull()
    expect(projectFromWords('In the kitchen, make tea', projects)).toBeNull()
    expect(projectFromWords('In g2 apps', projects)).toBeNull() // nothing left to ask
  })
})
