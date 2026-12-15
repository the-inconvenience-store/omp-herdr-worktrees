import type { ExtensionAPI } from '@oh-my-pi/pi-coding-agent'

export type Execute = ExtensionAPI['exec']

type JsonObject = Record<string, unknown>

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function object(value: unknown): JsonObject {
  if (!isObject(value)) throw new Error('Herdr returned an invalid object')
  return value
}

function text(value: JsonObject, key: string): string {
  const result = value[key]
  if (typeof result !== 'string' || !result) {
    throw new Error(`Herdr response is missing ${key}`)
  }
  return result
}

function flag(value: JsonObject, key: string): boolean {
  const result = value[key]
  if (typeof result !== 'boolean') {
    throw new Error(`Herdr response is missing ${key}`)
  }
  return result
}

function array(value: JsonObject, key: string): unknown[] {
  const result = value[key]
  if (!Array.isArray(result)) {
    throw new Error(`Herdr response is missing ${key}`)
  }
  return result as unknown[]
}

function pane(value: unknown) {
  const data = object(value)
  return {
    id: text(data, 'pane_id'),
    workspace: text(data, 'workspace_id'),
    terminal: text(data, 'terminal_id'),
  }
}

export interface Handoff {
  source: string
  primary: string
  terminal: string
}

export class Herdr {
  constructor(private readonly exec: Execute) {}

  private async call(
    args: string[],
    signal?: AbortSignal,
  ): Promise<JsonObject> {
    const result = await this.exec('herdr', args, { timeout: 15_000, signal })
    if (result.code !== 0 || result.killed) {
      throw new Error(result.stderr.trim() || `herdr ${args.join(' ')} failed`)
    }
    const envelope = object(JSON.parse(result.stdout) as unknown)
    if (envelope.error) {
      const error = object(envelope.error)
      throw new Error(text(error, 'message'))
    }
    return object(envelope.result)
  }

  private async unzoomed(id: string, signal?: AbortSignal): Promise<void> {
    const result = await this.call(['pane', 'layout', '--pane', id], signal)
    if (flag(object(result.layout), 'zoomed')) {
      throw new Error(
        'Unzoom the source and destination tabs before using /wth',
      )
    }
  }

  async prepare(source: string): Promise<Handoff> {
    const current = pane(
      (await this.call(['pane', 'current', '--current'])).pane,
    )
    await this.unzoomed(current.id)
    const git = await this.exec(
      'git',
      ['-C', source, 'worktree', 'list', '--porcelain', '-z'],
      { timeout: 10_000 },
    )
    if (git.code !== 0 || git.killed) {
      throw new Error(
        git.stderr.trim() || 'Cannot discover the primary Git checkout',
      )
    }
    const first = git.stdout.split('\0\0')[0] ?? ''
    const location = first.split('\0')[0] ?? ''
    if (
      !location.startsWith('worktree ') ||
      first.split('\0').includes('bare')
    ) {
      throw new Error('/wth requires a repository with a primary Git checkout')
    }
    return {
      source,
      primary: location.slice('worktree '.length),
      terminal: current.terminal,
    }
  }

  async move(
    handoff: Handoff,
    destination: string,
    signal: AbortSignal,
  ): Promise<string | undefined> {
    const opened = await this.call(
      [
        'worktree',
        'open',
        '--cwd',
        handoff.primary,
        '--path',
        destination,
        '--no-focus',
      ],
      signal,
    )
    const target = pane(opened.root_pane)
    const tab = text(object(opened.tab), 'tab_id')
    const alreadyOpen = flag(opened, 'already_open')
    const caller = pane(
      (await this.call(['pane', 'current', '--current'], signal)).pane,
    )
    if (caller.terminal !== handoff.terminal) {
      throw new Error(
        'The invoking terminal changed; the worktree was registered but no pane was moved',
      )
    }
    if (caller.workspace === target.workspace) return undefined
    await this.unzoomed(caller.id, signal)
    await this.unzoomed(target.id, signal)
    const panes = await this.call(
      ['pane', 'list', '--workspace', caller.workspace],
      signal,
    )
    if (array(panes, 'panes').length === 1) {
      await this.call(
        [
          'pane',
          'split',
          caller.id,
          '--direction',
          'right',
          '--cwd',
          handoff.source,
          '--no-focus',
        ],
        signal,
      )
    }
    const result = await this.call(
      ['pane', 'move', caller.id, '--tab', tab, '--split', 'right', '--focus'],
      signal,
    )
    const moved = object(result.move_result)
    if (!flag(moved, 'changed')) {
      throw new Error(`Herdr refused pane movement: ${text(moved, 'reason')}`)
    }
    const actual = pane(moved.pane)
    if (
      actual.workspace !== target.workspace ||
      actual.terminal !== handoff.terminal
    ) {
      throw new Error(
        'Herdr moved a different terminal or workspace than requested',
      )
    }
    if (!alreadyOpen && target.id !== actual.id) {
      return await this.closePlaceholder(target.id, signal)
    }
    return undefined
  }

  private async closePlaceholder(
    id: string,
    signal: AbortSignal,
  ): Promise<string | undefined> {
    const result = await this.call(
      ['pane', 'process-info', '--pane', id],
      signal,
    )
    const info = object(result.process_info)
    const processes =
      info.foreground_processes === undefined
        ? []
        : array(info, 'foreground_processes')
    if (
      typeof info.shell_pid !== 'number' ||
      processes.length !== 1 ||
      object(processes[0]).pid !== info.shell_pid
    ) {
      return 'Pane moved; the new workspace shell was retained because it is not confirmed idle.'
    }
    await this.call(['pane', 'close', id], signal)
    return undefined
  }
}
