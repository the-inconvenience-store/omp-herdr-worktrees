# omp-herdr-worktrees

`/wth [branch]` creates a native omp worktree, registers it in Herdr's project
checkout dropdown, and moves the invoking live agent pane into that workspace.
The process and conversation continue; `/wt` is unchanged.

## Install

Requires omp 19.6.1 (19.x), Herdr 0.9.5 or newer, and Git. Run omp inside Herdr.

```sh
omp plugin install git+https://github.com/the-inconvenience-store/omp-herdr-worktrees.git
```

For a local checkout:

```sh
omp plugin link /absolute/path/to/omp-herdr-worktrees
```

Restart omp after installation. Install globally rather than as a project-only
extension, so the observer stays loaded when omp changes directories. For a
one-off session, use `omp -e /absolute/path/to/src/index.ts`.

## Use

Submit in the main omp composer with Enter:

```text
/wth feature/my-change
/wth
```

The optional branch and all native behavior come from `/wt`: CoW/cloning,
carrying changes, worktree location, source cleanup, post-checkout hooks, and
`worktree.onExit`. Configure them in omp's existing `/settings` panel. No separate
plugin settings or Herdr checkout-directory override are applied.

Herdr opens the actual native checkout rather than creating a second one. An
existing target workspace keeps its panes. A new target's initial shell is
removed after the agent arrives, if it is still an idle shell. When necessary, a shell remains in the original
workspace so moving its last pane does not remove that checkout from the UI.

The plugin reports the session's cwd to the terminal so Herdr's automatic branch
label follows the actual checkout. This also repairs stale cwd metadata when a
moved session starts again; no manual workspace naming is required.

### Boundaries

- Native `auto` selects ovnfs when its executable is available. Herdr cannot group
  that private checkout with the original repository, so `/wth` refuses before
  creation. Select a linked-Git isolation backend in `/settings` or use `/wt`.
- Unzoom the source and destination tabs before moving. A layout change or Herdr
  failure after native creation leaves the checkout and relocated omp session
  intact and reports the destination. Recover with `herdr worktree open --cwd
/primary/checkout --path /destination`, then `herdr pane current --current` and
  `herdr pane move <current-pane-id> --tab <returned-tab-id> --split right --focus`.
- Submit one `/wth` at a time. Another submission before its native move notice
  cancels the pending Herdr handoff; overlapping `/wth` commands are refused.
  If native creation fails, the next input clears its pending intent. A second
  `/wth` cancels that stale intent; submit again after native `/wt` has settled.
- RPC, programmatic slash invocation, focused subagent composers, and queued
  follow-up submission are not supported. Use the main composer with Enter.
- omp still owns checkout deletion. With `worktree.onExit` set to remove/force,
  Herdr may retain a workspace whose checkout omp removed. Keep that workspace
  until you close it explicitly; the plugin never deletes a second time or closes
  other workspaces on exit.
- Keep Herdr's separate OMP lifecycle integration installed if you use it;
  this plugin does not replace session restore or agent-state reporting.

The plugin composes omp's public input and message hooks rather than copying its
worktree implementation. See [research](docs/RESEARCH.md) for source references.

## Development

Use Bun 1.4.4.

```sh
bun install --frozen-lockfile
bun run lint
bun run typecheck
bun test
bun run format:check
```

`bun run format` applies Prettier formatting. Oxlint runs correctness, suspicious,
performance, import, and type-aware safety rules. Tests drive the extension's omp
boundary using documented Herdr CLI responses; live integration also needs real
omp and Herdr. No CI, git hooks, or security scanners are configured.
