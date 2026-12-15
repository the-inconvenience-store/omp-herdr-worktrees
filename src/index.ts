import type {
  ExtensionAPI,
  ExtensionContext,
  InputEvent,
  InputEventResult,
  MessageEndEvent,
} from '@oh-my-pi/pi-coding-agent'
import * as fs from 'node:fs'
import { pathToFileURL } from 'node:url'
import { lookup } from '@oh-my-pi/pi-coding-agent/config/registry'
import { terminalOutputFd } from '@oh-my-pi/pi-utils'
import { Herdr, type Handoff } from './herdr.ts'

interface Intent {
  session: string
  source: string
  handoff?: Handoff
}

function details(event: MessageEndEvent) {
  const message = event.message
  if (message.role !== 'custom' || message.customType !== 'session-move')
    return undefined
  const value: unknown = message.details
  if (typeof value !== 'object' || value === null) return undefined
  if (!('fromCwd' in value) || !('cwd' in value)) return undefined
  if (typeof value.fromCwd !== 'string' || typeof value.cwd !== 'string')
    return undefined
  return { source: value.fromCwd, destination: value.cwd }
}

function requireGitBackend(pi: ExtensionAPI): void {
  const backend = lookup('isolation.backend')
  const executable = lookup('ovnfs.path')
  if (!backend || !executable) {
    throw new Error(
      '/wth requires omp 19.6.1 or newer with native worktree settings',
    )
  }
  if (backend.get(pi.pi.settings) !== 'auto') return
  const configured = executable.get(pi.pi.settings)
  const command =
    typeof configured === 'string' ? configured.trim() || 'ovnfs' : 'ovnfs'
  const normalized =
    process.platform === 'win32' ? command.replaceAll('\\', '/') : command
  if (Bun.which(normalized)) {
    throw new Error(
      'Native /wt would use ovnfs, which Herdr cannot group as a linked Git worktree. Choose a Git isolation backend in /settings or use /wt.',
    )
  }
}

function reportDirectory(ctx: ExtensionContext): void {
  if (
    ctx.mode !== 'tui' ||
    !ctx.hasUI ||
    ctx.agent.kind !== 'main' ||
    process.env.HERDR_ENV !== '1'
  )
    return
  // omp guards stdout during the TUI; use its preserved terminal descriptor.
  const report = `\x1b]7;${pathToFileURL(ctx.sessionManager.getCwd()).href}\x1b\\`
  const fd = terminalOutputFd()
  if (fd === null) process.stdout.write(report)
  else fs.writeSync(fd, report)
}

class WorktreePlugin {
  private pending?: Intent
  private active?: Promise<void>
  private controller?: AbortController
  private readonly herdr: Herdr

  constructor(private readonly pi: ExtensionAPI) {
    this.herdr = new Herdr((command, args, options) =>
      pi.exec(command, args, options),
    )
  }

  async input(
    event: InputEvent,
    ctx: ExtensionContext,
  ): Promise<InputEventResult | undefined> {
    const requested = /^\/wth(?:\s|$)/.test(event.text)
    if (
      this.active &&
      /^\/(?:wth|wt|worktree|move|new|resume|fork|reload)(?:\s|$)/.test(
        event.text,
      )
    ) {
      ctx.ui.notify(
        'Wait for the current Herdr pane transfer to finish.',
        'warning',
      )
      return { handled: true }
    }
    const previous = this.pending
    this.pending = undefined
    if (!requested) return undefined
    if (previous) {
      ctx.ui.notify(
        'Cancelled the previous pending Herdr handoff. Wait for native /wt to finish before retrying /wth.',
        'warning',
      )
      return { handled: true }
    }
    const intent: Intent = {
      session: ctx.sessionManager.getSessionId(),
      source: ctx.sessionManager.getCwd(),
    }
    this.pending = intent
    try {
      intent.handoff = await this.prepare(event, ctx, intent.source)
      if (this.pending !== intent) return { handled: true }
      return { text: `/wt${event.text.slice('/wth'.length)}` }
    } catch (error) {
      if (this.pending === intent) this.pending = undefined
      ctx.ui.notify(
        error instanceof Error ? error.message : String(error),
        'error',
      )
      return { handled: true }
    }
  }

  private async prepare(
    event: InputEvent,
    ctx: ExtensionContext,
    source: string,
  ): Promise<Handoff> {
    if (
      event.source !== 'interactive' ||
      ctx.mode !== 'tui' ||
      ctx.agent.kind !== 'main' ||
      !ctx.hasUI
    ) {
      throw new Error(
        '/wth must be submitted in the main interactive omp composer.',
      )
    }
    if (process.env.HERDR_ENV !== '1' || !process.env.HERDR_PANE_ID) {
      throw new Error('/wth must run inside a Herdr-managed pane.')
    }
    await this.pi.pi.settings.flush()
    requireGitBackend(this.pi)
    return await this.herdr.prepare(source)
  }

  moved(event: MessageEndEvent, ctx: ExtensionContext): void {
    const intent = this.pending
    const move = details(event)
    if (!intent?.handoff || !move || move.source !== intent.source) return
    if (
      ctx.sessionManager.getSessionId() !== intent.session ||
      ctx.sessionManager.getCwd() !== move.destination
    )
      return
    this.pending = undefined
    const controller = new AbortController()
    this.controller = controller
    ctx.ui.setStatus('wth', 'Moving pane to Herdr worktree…')
    this.active = this.herdr
      .move(intent.handoff, move.destination, controller.signal)
      .then((warning) => {
        // Reporting earlier lets Herdr mistake the source workspace for the new checkout.
        reportDirectory(ctx)
        ctx.ui.notify(
          warning ??
            `Moved this pane to the Herdr worktree: ${move.destination}`,
          warning ? 'warning' : 'info',
        )
      })
      .catch((error: unknown) => {
        const reason = error instanceof Error ? error.message : String(error)
        ctx.ui.notify(
          `omp moved to ${move.destination}, but Herdr integration failed: ${reason}. The checkout and session are kept.`,
          'error',
        )
      })
      .finally(() => {
        ctx.ui.setStatus('wth', undefined)
        this.active = undefined
        this.controller = undefined
      })
  }

  cancel(): void {
    this.pending = undefined
    this.controller?.abort()
  }

  async shutdown(): Promise<void> {
    this.cancel()
    await this.active
  }
}

export default function worktrees(pi: ExtensionAPI): void {
  const plugin = new WorktreePlugin(pi)
  pi.registerCommand('wth', {
    description:
      'Create a native omp worktree and move this pane into its Herdr workspace',
    handler: (_args, ctx) => {
      ctx.ui.notify(
        'Submit /wth [branch] directly in the main interactive composer; programmatic slash invocation is unsupported.',
        'error',
      )
      return Promise.resolve()
    },
  })
  pi.on('session_start', (_event, ctx) => {
    reportDirectory(ctx)
  })
  pi.on('input', (event, ctx) => plugin.input(event, ctx))
  pi.on('message_end', (event, ctx) => {
    plugin.moved(event, ctx)
  })
  pi.on('session_before_switch', () => {
    plugin.cancel()
  })
  pi.on('session_shutdown', () => plugin.shutdown())
}
