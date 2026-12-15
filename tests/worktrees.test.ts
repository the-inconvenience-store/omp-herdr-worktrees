import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
import * as fs from 'node:fs'
import * as terminal from '@oh-my-pi/pi-utils'
import { destination, host, moveSteps, prepareSteps } from './host.ts'

let terminalOutput = spyOn(process.stdout, 'write')
let terminalDescriptor = spyOn(terminal, 'terminalOutputFd')
let directOutput = spyOn(fs, 'writeSync')
const originalEnv = {
  HERDR_ENV: process.env.HERDR_ENV,
  HERDR_PANE_ID: process.env.HERDR_PANE_ID,
}
beforeEach(() => {
  terminalOutput = spyOn(process.stdout, 'write').mockReturnValue(true)
  terminalDescriptor = spyOn(terminal, 'terminalOutputFd').mockReturnValue(123)
  directOutput = spyOn(fs, 'writeSync').mockReturnValue(0)
  process.env.HERDR_ENV = '1'
  process.env.HERDR_PANE_ID = 'w1:p1'
})
afterEach(() => {
  terminalOutput.mockRestore()
  terminalDescriptor.mockRestore()
  directOutput.mockRestore()
  for (const [key, value] of Object.entries(originalEnv)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

// Contract: native creation is reused; pane movement happens only after a matching move notice.
// Regression: a rewritten command moves a focused sibling, or loses the invoking terminal.
// Gap: this repository previously had no implementation or boundary tests.
test('named /wth delegates creation to /wt and transfers the same terminal', async () => {
  const fixture = host([...prepareSteps(), ...moveSteps()])
  expect(await fixture.input('/wth feature/one')).toEqual({
    text: '/wt feature/one',
  })
  expect(fixture.calls.filter((args) => args.includes('move'))).toEqual([])
  await fixture.moved()
  expect(fixture.steps).toEqual([])
  expect(directOutput).toHaveBeenCalledWith(
    123,
    '\x1b]7;file:///worktrees/feature%20one\x1b\\',
  )
  expect(terminalOutput).not.toHaveBeenCalled()
  expect(fixture.notices.at(-1)).toEqual({
    message: `Moved this pane to the Herdr worktree: ${destination}`,
    level: 'info',
  })
  const count = fixture.calls.length
  await fixture.moved()
  expect(fixture.calls.length).toBe(count)
})

test('bare /wth leaves branch generation to native omp', async () => {
  const fixture = host(prepareSteps())
  expect(await fixture.input('/wth')).toEqual({ text: '/wt' })
})

test.each(['/wt other', '/worktree other', '/move elsewhere', '/wth-other'])(
  'does not intercept %s',
  async (input) => {
    const fixture = host()
    expect(await fixture.input(input)).toBeUndefined()
    await fixture.moved()
    expect(fixture.calls).toEqual([])
    expect(terminalOutput).not.toHaveBeenCalled()
    expect(directOutput).not.toHaveBeenCalled()
  },
)

test('startup repairs terminal cwd when resuming an already-moved session', async () => {
  const fixture = host()
  fixture.state.cwd = '/worktrees/feature #one'
  await fixture.emit('session_start', { type: 'session_start' })
  expect(directOutput).toHaveBeenCalledWith(
    123,
    '\x1b]7;file:///worktrees/feature%20%23one\x1b\\',
  )
  expect(fixture.calls).toEqual([])
})

test('without a private terminal descriptor startup uses the unguarded stdout stream', async () => {
  terminalDescriptor.mockReturnValue(null)
  const fixture = host()
  await fixture.emit('session_start', { type: 'session_start' })
  expect(terminalOutput).toHaveBeenCalledWith(
    '\x1b]7;file:///repo%20with%20spaces\x1b\\',
  )
  expect(directOutput).not.toHaveBeenCalled()
})

test.each(['headless', 'subagent', 'outside-herdr'])(
  'startup in %s does not write terminal controls',
  async (context) => {
    const fixture = host()
    if (context === 'headless') fixture.ctx.hasUI = false
    if (context === 'subagent') fixture.ctx.agent.kind = 'sub'
    if (context === 'outside-herdr') delete process.env.HERDR_ENV
    await fixture.emit('session_start', { type: 'session_start' })
    expect(terminalOutput).not.toHaveBeenCalled()
  },
)

test('preserves a sole source pane workspace and removes only the new target shell', async () => {
  const fixture = host([...prepareSteps(), ...moveSteps({ sole: true })])
  await fixture.input('/wth')
  await fixture.moved()
  expect(fixture.steps).toEqual([])
  expect(fixture.notices.at(-1)?.level).toBe('info')
})

test('existing target workspace keeps its panes', async () => {
  const fixture = host([...prepareSteps(), ...moveSteps({ alreadyOpen: true })])
  await fixture.input('/wth')
  await fixture.moved()
  expect(fixture.calls.some((args) => args.includes('close'))).toBe(false)
  expect(fixture.notices.at(-1)?.level).toBe('info')
})

test('repeated invocation from a linked checkout still registers under the primary checkout', async () => {
  const linked = '/worktrees/previous'
  const fixture = host([...prepareSteps(linked), ...moveSteps()])
  fixture.state.cwd = linked
  expect(await fixture.input('/wth next')).toEqual({ text: '/wt next' })
  await fixture.moved(linked)
  expect(fixture.steps).toEqual([])
  expect(fixture.notices.at(-1)?.level).toBe('info')
})

test('registration failure reports partial success without removing the checkout', async () => {
  const steps = moveSteps()
  const open = steps[0]
  if (!open) throw new Error('Missing open fixture')
  const fixture = host([
    ...prepareSteps(),
    { ...open, error: 'server unavailable' },
  ])
  await fixture.input('/wth')
  await fixture.moved()
  expect(fixture.notices.at(-1)?.message).toContain(
    'The checkout and session are kept',
  )
  expect(fixture.notices.at(-1)?.message).toContain(destination)
  expect(
    fixture.calls.some(
      (args) => args.includes('remove') || args.includes('close'),
    ),
  ).toBe(false)
})

test('a successful CLI response with changed:false is a refusal, not success', async () => {
  const fixture = host([...prepareSteps(), ...moveSteps({ refused: true })])
  await fixture.input('/wth')
  await fixture.moved()
  expect(fixture.notices.at(-1)?.message).toContain('zoomed_tab')
  expect(fixture.notices.at(-1)?.level).toBe('error')
  expect(fixture.calls.some((args) => args.includes('close'))).toBe(false)
})

test('outside Herdr /wth is consumed before native creation', async () => {
  delete process.env.HERDR_ENV
  const fixture = host()
  expect(await fixture.input('/wth')).toEqual({ handled: true })
  expect(fixture.calls).toEqual([])
  expect(fixture.notices.at(-1)?.message).toContain('Herdr-managed pane')
})

test.each(['rpc', 'extension'])(
  'refuses the %s input transport without submitting an LLM prompt',
  async (inputSource) => {
    const fixture = host()
    expect(await fixture.input('/wth', inputSource)).toEqual({ handled: true })
    expect(fixture.calls).toEqual([])
    expect(fixture.notices.at(-1)?.level).toBe('error')
  },
)

test('an available ovnfs executable under auto is rejected before any worktree mutation', async () => {
  const fixture = host([], {
    'isolation.backend': 'auto',
    'ovnfs.path': process.execPath,
  })
  expect(await fixture.input('/wth')).toEqual({ handled: true })
  expect(fixture.calls).toEqual([])
  expect(fixture.notices.at(-1)?.message).toContain('ovnfs')
})

test('auto with an unavailable configured ovnfs executable still uses native Git fallback', async () => {
  const fixture = host(prepareSteps(), {
    'isolation.backend': 'auto',
    'ovnfs.path': '/does-not-exist/wth-ovnfs',
  })
  expect(await fixture.input('/wth')).toEqual({ text: '/wt' })
})

test('zoomed source is refused before creation', async () => {
  const steps = prepareSteps().slice(0, 2)
  const layout = steps[1]
  if (!layout) throw new Error('Missing layout fixture')
  layout.result = { layout: { zoomed: true } }
  const fixture = host(steps)
  expect(await fixture.input('/wth')).toEqual({ handled: true })
  expect(fixture.notices.at(-1)?.message).toContain('Unzoom')
})

test('an unrelated submission clears stale intent left by a failed native command', async () => {
  const fixture = host(prepareSteps())
  await fixture.input('/wth invalid-branch')
  await fixture.input('/wt ordinary')
  await fixture.moved()
  expect(fixture.calls.length).toBe(3)
  expect(fixture.notices).toEqual([])
})

test('overlapping /wth submissions cancel ambiguous intent instead of transferring the wrong checkout', async () => {
  const fixture = host(prepareSteps())
  await fixture.input('/wth first')
  expect(await fixture.input('/wth second')).toEqual({ handled: true })
  await fixture.moved()
  expect(fixture.calls.length).toBe(3)
  expect(fixture.notices.at(-1)?.message).toContain('Cancelled')
})

test('a notice from another source or session never moves a pane', async () => {
  const fixture = host(prepareSteps())
  await fixture.input('/wth')
  await fixture.moved('/somewhere-else')
  fixture.state.session = 'different-session'
  await fixture.moved()
  expect(fixture.calls.length).toBe(3)
})

test.each(['session_before_switch', 'session_shutdown'])(
  '%s clears pending handoff intent',
  async (event) => {
    const fixture = host(prepareSteps())
    await fixture.input('/wth')
    await fixture.emit(event, { type: event })
    await fixture.moved()
    expect(fixture.calls.length).toBe(3)
  },
)

test('a busy target shell is preserved after moving the agent', async () => {
  const steps = moveSteps()
  const process = steps.find((step) => step.argv.includes('process-info'))
  if (!process) throw new Error('Missing process fixture')
  process.result = {
    process_info: { shell_pid: 100, foreground_processes: [{ pid: 200 }] },
  }
  steps.pop()
  const fixture = host([...prepareSteps(), ...steps])
  await fixture.input('/wth')
  await fixture.moved()
  expect(fixture.notices.at(-1)?.level).toBe('warning')
  expect(fixture.notices.at(-1)?.message).toContain('shell was retained')
  expect(fixture.calls.some((args) => args.includes('close'))).toBe(false)
})

test('missing foreground process information retains the target shell', async () => {
  const steps = moveSteps()
  const process = steps.find((step) => step.argv.includes('process-info'))
  if (!process) throw new Error('Missing process fixture')
  process.result = { process_info: { shell_pid: 100 } }
  steps.pop()
  const fixture = host([...prepareSteps(), ...steps])
  await fixture.input('/wth')
  await fixture.moved()
  expect(fixture.notices.at(-1)?.level).toBe('warning')
  expect(fixture.calls.some((args) => args.includes('close'))).toBe(false)
})

test('a replaced caller terminal is never moved', async () => {
  const steps = moveSteps().slice(0, 2)
  const current = steps[1]
  if (!current) throw new Error('Missing caller fixture')
  current.result = {
    pane: { pane_id: 'w1:p3', workspace_id: 'w1', terminal_id: 'term_other' },
  }
  const fixture = host([...prepareSteps(), ...steps])
  await fixture.input('/wth')
  await fixture.moved()
  expect(fixture.notices.at(-1)?.message).toContain('invoking terminal changed')
  expect(fixture.calls.some((args) => args.includes('move'))).toBe(false)
})

test('session-changing input is refused while Herdr transfer is running', async () => {
  const steps = moveSteps()
  const first = steps[0]
  if (!first) throw new Error('Missing registration fixture')
  const gate = Promise.withResolvers<void>()
  first.wait = gate.promise
  const fixture = host([...prepareSteps(), ...steps])
  await fixture.input('/wth')
  const transferred = fixture.moved()
  expect(await fixture.input('/wth second')).toEqual({ handled: true })
  expect(directOutput).not.toHaveBeenCalled()
  gate.resolve()
  await transferred
  expect(
    fixture.notices.some((notice) =>
      notice.message.includes('Wait for the current'),
    ),
  ).toBe(true)
  expect(fixture.notices.at(-1)?.level).toBe('info')
})

test('subagent contexts cannot move their parent pane', async () => {
  const fixture = host()
  fixture.ctx.agent.kind = 'sub'
  expect(await fixture.input('/wth')).toEqual({ handled: true })
  expect(fixture.calls).toEqual([])
})

test('a failed native command can be followed by a fresh /wth after stale intent is cancelled', async () => {
  const fixture = host([...prepareSteps(), ...prepareSteps(), ...moveSteps()])
  await fixture.input('/wth invalid')
  expect(await fixture.input('/wth replacement')).toEqual({ handled: true })
  expect(await fixture.input('/wth replacement')).toEqual({
    text: '/wt replacement',
  })
  await fixture.moved()
  expect(fixture.notices.at(-1)?.level).toBe('info')
})

test('malformed Herdr output fails closed before native creation', async () => {
  const fixture = host([
    { argv: ['herdr', 'pane', 'current', '--current'], stdout: '{invalid' },
  ])
  expect(await fixture.input('/wth')).toEqual({ handled: true })
  expect(fixture.notices.at(-1)?.level).toBe('error')
})
