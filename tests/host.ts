import { expect, mock } from 'bun:test'
import type { ExtensionAPI, ExtensionContext } from '@oh-my-pi/pi-coding-agent'
import { Settings } from '@oh-my-pi/pi-coding-agent/config/settings'
import '@oh-my-pi/pi-coding-agent/task/settings'
import worktrees from '../src/index.ts'

export const source = '/repo with spaces'
export const destination = '/worktrees/feature one'
export const currentPane = {
  pane_id: 'w1:p1',
  workspace_id: 'w1',
  tab_id: 'w1:t1',
  terminal_id: 'term_original',
}
export const rootPane = {
  pane_id: 'w2:p1',
  workspace_id: 'w2',
  tab_id: 'w2:t1',
  terminal_id: 'term_shell',
}
export const movedPane = {
  pane_id: 'w2:p2',
  workspace_id: 'w2',
  tab_id: 'w2:t1',
  terminal_id: 'term_original',
}

interface Step {
  argv: string[]
  result?: unknown
  error?: string
  stdout?: string
  wait?: Promise<void>
}

export function prepareSteps(cwd = source): Step[] {
  return [
    {
      argv: ['herdr', 'pane', 'current', '--current'],
      result: { pane: currentPane },
    },
    {
      argv: ['herdr', 'pane', 'layout', '--pane', 'w1:p1'],
      result: { layout: { zoomed: false } },
    },
    {
      argv: ['git', '-C', cwd, 'worktree', 'list', '--porcelain', '-z'],
      stdout: `worktree ${source}\0HEAD abc\0branch refs/heads/main\0\0`,
    },
  ]
}

export function moveSteps(
  options: { alreadyOpen?: boolean; sole?: boolean; refused?: boolean } = {},
): Step[] {
  const steps: Step[] = [
    {
      argv: [
        'herdr',
        'worktree',
        'open',
        '--cwd',
        source,
        '--path',
        destination,
        '--no-focus',
      ],
      result: {
        root_pane: rootPane,
        tab: { tab_id: 'w2:t1' },
        already_open: options.alreadyOpen ?? false,
      },
    },
    {
      argv: ['herdr', 'pane', 'current', '--current'],
      result: { pane: currentPane },
    },
    {
      argv: ['herdr', 'pane', 'layout', '--pane', 'w1:p1'],
      result: { layout: { zoomed: false } },
    },
    {
      argv: ['herdr', 'pane', 'layout', '--pane', 'w2:p1'],
      result: { layout: { zoomed: false } },
    },
    {
      argv: ['herdr', 'pane', 'list', '--workspace', 'w1'],
      result: {
        panes: options.sole
          ? [currentPane]
          : [currentPane, { pane_id: 'w1:p2' }],
      },
    },
  ]
  if (options.sole)
    steps.push({
      argv: [
        'herdr',
        'pane',
        'split',
        'w1:p1',
        '--direction',
        'right',
        '--cwd',
        source,
        '--no-focus',
      ],
      result: { pane: { pane_id: 'w1:p2' } },
    })
  steps.push({
    argv: [
      'herdr',
      'pane',
      'move',
      'w1:p1',
      '--tab',
      'w2:t1',
      '--split',
      'right',
      '--focus',
    ],
    result: {
      move_result: options.refused
        ? { changed: false, reason: 'zoomed_tab' }
        : { changed: true, pane: movedPane },
    },
  })
  if (!options.alreadyOpen && !options.refused)
    steps.push(
      {
        argv: ['herdr', 'pane', 'process-info', '--pane', 'w2:p1'],
        result: {
          process_info: {
            shell_pid: 100,
            foreground_processes: [{ pid: 100 }],
          },
        },
      },
      {
        argv: ['herdr', 'pane', 'close', 'w2:p1'],
        result: { closed: true },
      },
    )
  return steps
}

type Handler = (event: unknown, ctx: ExtensionContext) => unknown

export function host(
  steps: Step[] = [],
  overrides: Record<string, unknown> = {},
) {
  const handlers = new Map<string, Handler>()
  const notices: { message: string; level?: string }[] = []
  const calls: string[][] = []
  const commands = new Map<string, unknown>()
  const settings = Settings.isolated({
    'isolation.backend': 'apfs',
    ...overrides,
  })
  const state = { cwd: source, session: 'session-1' }
  let completion: PromiseWithResolvers<void> | undefined
  const exec = mock(async (command: string, args: string[]) => {
    const argv = [command, ...args]
    calls.push(argv)
    const step = steps.shift()
    if (!step) throw new Error(`Unexpected command: ${argv.join(' ')}`)
    expect(argv).toEqual(step.argv)
    await step.wait
    return {
      code: step.error ? 1 : 0,
      killed: false,
      stdout:
        step.stdout ?? JSON.stringify({ id: 'cli:test', result: step.result }),
      stderr: step.error ?? '',
    }
  })
  // This fixture implements only the external host members the extension consumes.
  const api = {
    on: (event: string, handler: Handler) => {
      handlers.set(event, handler)
    },
    registerCommand: (name: string, command: unknown) => {
      commands.set(name, command)
    },
    exec,
    pi: { settings },
  } as unknown as ExtensionAPI
  const ctx = {
    mode: 'tui',
    hasUI: true,
    agent: { kind: 'main' },
    sessionManager: {
      getCwd: () => state.cwd,
      getSessionId: () => state.session,
    },
    ui: {
      notify: (message: string, level?: string) => {
        notices.push({ message, level })
      },
      setStatus: (_key: string, status: string | undefined) => {
        if (status === undefined) completion?.resolve()
        else completion = Promise.withResolvers<void>()
      },
    },
  } as unknown as ExtensionContext
  worktrees(api)
  async function emit(event: string, value: unknown): Promise<unknown> {
    const handler = handlers.get(event)
    if (!handler) throw new Error(`No handler registered for ${event}`)
    return await handler(value, ctx)
  }
  async function input(text: string, inputSource = 'interactive') {
    return await emit('input', { type: 'input', text, source: inputSource })
  }
  async function moved(fromCwd = source, cwd = destination): Promise<void> {
    state.cwd = cwd
    await emit('message_end', {
      type: 'message_end',
      message: {
        role: 'custom',
        customType: 'session-move',
        details: { fromCwd, cwd },
      },
    })
    await completion?.promise
  }
  return { input, moved, emit, state, ctx, calls, notices, steps, commands }
}
