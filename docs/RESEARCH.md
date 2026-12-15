# `/wth` research

## Recommendation

Build a globally installed omp extension exposing `/wth [branch]`, leaving `/wt` unchanged. For ordinary main-session TUI input, transform `/wth` into native `/wt`, then match the successful structured session-move notice and register its actual destination with `herdr worktree open`. Move the same live pane into the returned workspace. This is a source-backed design, not a tested implementation.

Keep omp in charge of creation, CoW/cloning, existing worktree settings, session relocation, hooks, and exit policy. Keep Herdr in charge of checkout grouping and pane placement. No custom settings panel is required.

Do **not** substitute `herdr worktree create`: it uses plain Git checkout creation, not omp's clone backend. Do not silently override an ovnfs selection: its private checkout cannot be grouped as a linked child of the original repository through this API. [O12][O16][H2][H3]

## Scope and evidence

Research only; no plugin implementation, worktree creation, configuration changes, builds, or tests. The omp findings below use **19.6.1**, source commit [`5ab17fa19e9128932c8cf8a923704e82870fd913`](https://github.com/can1357/oh-my-pi/tree/5ab17fa19e9128932c8cf8a923704e82870fd913); the package declares version 19.6.1. [O1]

The intended command is a new `/wth`; `/wt` must remain unchanged. `/wth` must inherit native omp worktree configuration and session behavior rather than implement another set of worktree defaults. Custom plugin settings are **not required**: the user accepted omitting them. Their current limitation is recorded below for completeness.

## omp: what native `/wt` actually does

### Interactive end-to-end path

1. The built-in slash registry defines `/wt [<branch>]`, alias `/worktree`. Its TUI handler records the submitted command in composer history, clears submitted text, and awaits `InteractiveMode.handleWorktreeCommand`. The separate executable command `omp worktree`/`omp wt` is not the same session-moving operation. [O2][O3]
2. The interactive wrapper refuses transitions blocked by vibe mode, then awaits `CommandController.handleWorktreeCommand`. That controller flushes pending settings and enters the existing BTW/session-move gate. It uses the supplied branch or `wt/<yyyymmdd-hhmmss>`, reads the **current live session cwd**, and aborts an active turn with queue draining paused before creating a checkout. [O4][O5]
3. `createSessionWorktree(cwd, settings, branch, { session })` flushes settings again, requires a Git repository with a commit, rejects invalid/already-existing branches, takes the current HEAD as `baseCommit`, and selects the backend using the same live settings. `keepChanges` defaults to `true`; this is what interactive `/wt` uses. [O38]
4. The controller moves the **existing session**, not a newly launched agent, into the returned path. It captures state, calls `AgentSession.moveSession`, applies cwd-derived state, and rolls back on relocation/rescope failure. A `SessionWorktree` is returned only after relocation succeeds. After a successful move it optionally cleans the source, presents the native summary, and appends a structured `session-move` transcript notice. [O4][O5][O7]
5. Crucially, the **interactive wrapper**, not the creation helper/controller alone, adds the returned worktree to its private launch-owned list, marks its hook in progress, awaits the native post-checkout hook, and clears the in-progress marker in `finally`. Calling just the helper misses both this ownership bookkeeping and the full command pipeline. [O8]

### Session persistence and cwd are more than `chdir`

`AgentSession.moveSession` enforces the mode transition invariant and delegates to `SessionManager.moveTo`. The manager computes the target session bucket, protects source and destination against another live writer, relocates the journal and artifacts, preserves previous session-file breadcrumbs, updates cwd/header/session directory and owner location, and rewrites persisted state. It retains the existing session identity rather than creating a fresh conversation. [O9]

The TUI then changes the process project directory and calls `rescopeSessionToCwd`, with restoration on failure. Rescoping reloads cwd-specific settings and memory, invalidates plugin-root discovery, updates the title prompt, refreshes project scope (including agents, extensions, custom tools, and owned MCP servers), then refreshes skills and slash commands/system prompt. The TUI also refreshes terminal title/VCS state, editor border, and todos. A shell `cd`, a new terminal, or direct worktree creation is not an equivalent replacement. [O5][O10]

### Worktree settings that `/wth` must inherit

| Existing setting                     | Native 19.6.1 behavior                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `isolation.backend`                  | Default `auto`. With `auto` and an available `ovnfs` executable, native `/wt` selects the ovnfs backend. Otherwise it selects the linked-Git backend and supplies the selected native isolation/clone backend. An available executable whose daemon fails does **not** cause a fallback to Git. [O11][O12]                                    |
| `worktree.clone`                     | Default `true`. The linked-Git implementation passes the effective setting to native `worktreeAdd`, together with `backend` and `keepChanges`; its result reports `clonedWith` and `cloneError`. Clone failure can yield a plain checkout with a warning logged by the controller. [O4][O11][O13]                                             |
| `worktree.cleanSource`               | Default `false`. After a successful relocation carrying changes, `true` runs hard reset to HEAD and Git clean in the original checkout. Failure warns but does not undo the completed move. It is skipped for `keepChanges:false`. [O4][O14]                                                                                                  |
| `worktree.base` / `OMP_WORKTREE_DIR` | Configured base must be absolute or `~`-relative; unset defaults to `~/.omp/wt`; the environment variable overrides it. Linked-Git `/wt` computes a branch-derived slug plus primary-repository hash under this base and resolves an available destination path. Do not predict the returned path independently. [O13][O15]                   |
| `ovnfs.path`                         | Configured executable or `ovnfs` on PATH; only `isolation.backend:auto` selects it for `/wt`. ovnfs creates a named checkout, records its identity/provenance and the moving session, checks out the new branch inside it, and returns its actual realpath. This is a **private Git checkout**, not the linked-Git implementation. [O12][O16] |
| `worktree.onStart`                   | Default `off`; supports `ask`/`create`. On eligible fresh interactive launches it uses the same wrapper with `keepChanges:false`, leaving source changes behind. Eligibility requires commits and excludes already-managed worktrees/ovnfs checkouts. A `/wth` plugin should not change this startup policy. [O6][O8][O11]                    |
| `worktree.onExit`                    | Default `keep`; supports `ask`, `remove`, `force`. It is applied to worktrees owned by **this interactive launch**, including `/wt` creations. Preserving the native wrapper is necessary to inherit it. [O8][O11][O17]                                                                                                                       |

Native clone behavior intentionally carries ignored caches **and secrets**, including `.env`, signing configuration, and tool/editor state, as independent copies. The CLI reference also documents exclusions for Python environments (`pyvenv.cfg`) and CMake build trees, target-ignore cleanup for clean clones, preservation of nested repositories, and no per-path exclude list. Replacing this with bare `git worktree add` would not preserve the same behavior. The ovnfs backend is a different path and does not consult `worktree.clone` in its create implementation. [O16][O18]

### Native hooks and cleanup

- The native post-checkout hook receives the worktree-add-style arguments using the new path and base commit. Failure returns display warnings rather than deleting the checkout or throwing. With ovnfs, the private Git directory has no `hooks/`, so only a hook found through `core.hooksPath` runs. Afterward native omp refreshes skills and commands unless the session was disposed. [O19]
- Before exit planning, the TUI stops agent/live-command writers. A checkout whose post-checkout hook is still running is explicitly kept with a warning. Exit planning considers owned checkouts newest first because a later `/wt` can originate in an earlier one. [O17][O39]
- `keep` retains everything; `force` removes without approval; `remove` removes automatically only if there are no uncommitted/untracked changes, new branch commits, or off-branch HEAD; other risky cases ask. Except under `force`, the plan fingerprints the checkout and rechecks it before deletion, retaining it if it changed while closing. Inspection/removal failures warn and keep what could not be safely removed. [O20][O21][O39]
- Git removal force-removes the worktree and deletes its branch only when the branch has not moved from `baseCommit`. ovnfs removal first pushes a moved branch back into the source repository, preserving commits, then removes the recorded checkout. If the process cwd is removed, cleanup first changes to the source cwd and prints a resume note. [O13][O16][O21]
- **Integration implication:** registering an omp-owned checkout with another UI does not transfer omp's ownership. Native `onExit` can later remove a path that the UI still lists. A plugin must not silently change that policy; stale-workspace handling needs an explicit integration decision. [O17][O21]

## omp: extension/plugin integration feasibility

### Supported authoring and installation

A runtime extension is a TS/JS module exporting a default factory receiving `ExtensionAPI`. Register a distinct `wth` command with `pi.registerCommand`; built-in name conflicts are skipped, so attempting to replace `wt` is neither needed nor appropriate. Perform live session actions in handlers, not during factory loading: those actions are uninitialized during load. `pi.exec` is a supported argument-vector process interface; it is suitable for subsequently invoking a separately researched Herdr CLI. [O22][O23]

For installation, a package declares `package.json` → `omp.extensions` as an array of relative entry paths; legacy `pi.extensions` is also accepted. Installed manifests support TS, JS, MJS, and CJS entry files. Development can use `omp --extension /absolute/path/to/module.ts` (`-e`) or `omp plugin link /absolute/path/to/package`; distribution can use `omp plugin install <npm-or-git-spec>`. User-local loose modules are also discovered under `~/.omp/agent/extensions/`, and project modules under launch-cwd `.omp/extensions/`. Installed/link packages live in the active plugins data root, ordinarily `~/.omp/plugins`, with enablement/state in `omp-plugins.lock.json`. Native/configured directory scanning and installed manifests have different extension-resolution rules. [O23][O24]

Import stable host values from `@oh-my-pi/pi-coding-agent`; the runtime resolves them to its own bundled copy. Deep imports are technically resolved too, and the package export map exposes subpaths, but the official guide expressly calls these **internal files** whose movement can prevent the entire extension loading. Packaging is not the missing capability here. [O1][O22]

### Can an extension invoke native `/wt` and await its result?

**There is no direct awaitable command/worktree action, but a public input-hook composition can invoke native `/wt` for an ordinary TUI submission.** These are different claims; lack of a direct API does **not** by itself make a plugin-only `/wth` impossible.

- `ExtensionCommandContext` offers `waitForIdle`, new session, branch, tree navigation, compact, switch-to-**session-file**, and reload. Its base has live cwd and a **read-only** session manager. There is no worktree/create-and-relocate method, arbitrary built-in-command execution method, or supplied live `InteractiveMode`/`AgentSession` instance. `pi.pi` is the package-export namespace, not the invoking mode instance. `getCommands()` returns command metadata, not callable built-in handlers. [O25][O43]
- `pi.sendUserMessage('/wt ...')` is **not a command invocation**. Its implementation deliberately calls `prompt(..., { expandPromptTemplates:false })`, skipping slash-command handling and template expansion. It would submit slash-looking text to the agent rather than safely run `/wt`. [O26]
- An internal async `executeBuiltinSlashCommand` exists, but it requires a `TuiSlashCommandRuntime` containing the full live `InteractiveModeContext`, which the extension context does not expose. The registry also contains a headless handler requiring its own full `SlashCommandRuntime`. Importability of either helper is not possession of its required live host runtime. [O2][O27]
- `createSessionWorktree` is an exported function in an **internal subpath**, not a root export. `AgentSession` and `Settings` classes are root exports, but constructing/importing classes does not grant the current live session object. Even with the helper, the plugin would still lack the native transition gate, relocation/rescope rollback, launch-owned exit list, and complete hook pipeline. Calling a second omp process with `omp wt` also cannot relocate the invoking live session. [O4][O8][O9][O22][O28]

### Plugin-only TUI route: transform input, observe a successful move

**Source-supported composition; not runtime-tested here:** `InputEventResult` permits `{text: replacement}`. In the main-session TUI submit path, omp awaits `input` handlers and adopts their replacement text **before** parsing/dispatching built-in slash commands. Therefore a plugin can recognize the user's `/wth [branch]` and return `/wt [branch]`; native omp then executes its existing full pipeline. The correct 19.6.1 return shape is `{text: ...}`, **not** `{action:'transform', ...}`. A registered `wth` command can provide discovery/autocomplete and an explanatory fallback, but the ordinary TUI path is intercepted before its handler runs. [O40][O41]

A paired `message_end` observer can recognize the structured `session-move` notice described below. That supplies the actual successful destination without predicting filenames or scraping a human summary. Since the normal `/wt` code continues after emitting it, adding Herdr registration/pane movement there does not inherently replace or omit native ownership registration, post-checkout, or exit cleanup. It is an observer, not a native-command completion callback. The `message_end` contract explicitly says subscriber delivery/persistence do not await the handler: Herdr work and the remaining native pipeline can run concurrently. A retained live terminal/process can continue the native pipeline even if its pane is moved. This last cross-application condition must be established by the Herdr research. [O4][O8][O32]

Important implementation boundaries for this route:

- Keep pending intent keyed by live session identity and expected **source cwd**, capture these before awaiting external work, and consume the matching intent **before** starting Herdr I/O. Match both notice details and the current session/destination; do not react to every `session-move`, which would also change ordinary `/move` and `/wt` behavior. [O7][O25][O32]
- A failed/refused `/wt` produces no success notice. There is no public terminal failure/completion result to clear this intent immediately. Clear stale intent on subsequent unrelated user input, session switching, and shutdown; never let a later plain `/wt` inherit a failed `/wth`'s intent. Do not use an arbitrary timeout as proof that native creation finished. [O4][O5][O31][O40]
- Input-hook order is serialized, **not the entire ensuing native command**: the hook-order promise is released before built-in execution. Two overlapping submissions can therefore make a single pending slot ambiguous. A plugin must explicitly serialize/refuse ambiguous outstanding `/wth` intentions or cancel the earlier intention on the next submission. Clearing on the next input is safe against misattribution but can intentionally forgo Herdr integration for an earlier native move still in flight. That limitation must not be advertised as atomic all-or-nothing behavior. [O40]
- Other input extensions chain and can transform/consume the same submission after this plugin. A transformation is not proof native `/wt` actually ran. Only the matched success notice justifies registration. [O41]
- Install the integration as a user/global or explicit extension whose same resolved module remains enabled after rescope. Project-scope reconciliation reuses already-loaded extension instances by resolved path, loads only previously-unloaded enabled paths, and suspends sources no longer enabled. A project-only module can disappear/suspend before the success observer runs; no automatic `session_switch` completion notification should be assumed. [O42]
- Limit this approach explicitly to the ordinary **main-session TUI input** path. Focused-subagent input bypasses this main-session pipeline; follow-up submissions can queue behind compaction; `pi.sendUserMessage` skips command handling. A fallback handler should report an unsupported context rather than forwarding `/wt` as an LLM prompt. Supporting every transport/queued invocation with exact per-operation outcomes would require a stronger host seam. [O26][O40][O44]
- A Herdr failure after omp successfully moved must be reported as partial success, retaining the native worktree/session and a recoverable destination path. Do not undo native source cleanup or delete a checkout to conceal external registration failure. [O4][O14]

**Assessment:** a small plugin-only solution is plausible for the ordinary TUI workflow, preserving the actual native worktree settings and code path. The clean direct API below is an improvement for precise completion/failure/correlation, not a prerequisite inferred merely from its absence. Remaining backend compatibility and cross-application pane constraints must still be resolved.

### Are programmatic messages/commands queued or awaitable?

- `pi.sendUserMessage` returns `Promise<void>`; the interactive extension controller returns the underlying session promise and attaches error reporting. Explicit `deliverAs:'steer'|'followUp'`, and live `aside`, await **queue admission** and then return. With no delivery mode, streaming queues as steer; idle starts the prompt flow. It is not a universal completion barrier for a queued agent turn, still less a built-in-command result. [O26][O29]
- `pi.sendMessage` returns `void`; its interactive implementation starts custom-message delivery and attaches `.then/.catch` without returning a completion promise. [O25][O29]
- Normal registered extension-command dispatch is different: prompt processing finds and directly **awaits** the command handler, even during streaming. The handler is not automatically deferred until idle. `ctx.waitForIdle()` is available when explicitly wanted, but waiting for idle does not perform a worktree transition or observe native command completion. Follow-up batches explicitly reject registered extension commands rather than queue them as slash-command executions. [O25][O30][O45]
- Native TUI `/wt` itself is awaitable _inside its host_: its slash wrapper awaits the interactive method; that method awaits creation, relocation, ownership registration, and post-checkout hook. The missing piece is exposing that action/result to extensions, not making the existing implementation asynchronous. [O3][O8]

### What can an extension observe publicly?

`session_before_switch` / `session_switch` cover `new`, `resume`, and `fork`, not a cwd move. There is no worktree-created/relocated event in these session-event contracts; `/wt`'s code does not emit a session-switch event. `switchSession(path)` switches a session file, not a workspace directory. [O4][O5][O25][O31]

There is a useful observation route, but it is not a full command-completion barrier: successful native `/wt` appends a `custom_message` with `customType:'session-move'` and `details:{fromCwd,cwd}`. A `message_end` extension handler can see its detached snapshot and extract the actual destination without scraping display text. However this message is **not `/wt`-specific** (`/move` uses it too), carries no `SessionWorktree` backend/branch identity or operation correlation, and is emitted by the controller **before** the interactive wrapper registers ownership and runs the post-checkout hook. `message_end` handlers are notification-only and do not block persistence/subscriber delivery. Thus it is not an atomic “native `/wt` fully completed” hook or a safe transaction seam for `/wth`. [O4][O7][O8][O32]

## omp: plugin settings and `/settings` are distinct surfaces

This is informational because the user accepted omitting custom settings.

1. **Existing omp settings:** `lookup(id)` / `all()` from `config/registry` can resolve built-in handles. Their `get`, `listen`, `provenance`, and `isConfigured` methods work against `pi.pi.settings`; `override` is runtime-only, while handle `set` persists the global layer. The extension guide documents this mechanism. `/wth` should reuse the native operation with its existing live settings, not override these values or duplicate defaults. [O33]
2. **Generic registry registration:** `register({id,type,default,ui,...})` really exists and creates a typed setting handle; duplicate IDs throw. This is not the same as a supported `pi.registerSetting` extension API (none exists). [O34]
3. **Actual `/settings` blocker:** the panel's `createSettingsHost()` takes entries from `orderedSettings()`. That function enumerates a hard-coded `DOMAINS` list, collects only handles exported by those domains, caches the result, and does **not** append other registered handles. Consequently importing `register` and giving a Herdr handle `ui` metadata does not get it into `/settings`, even if registration happens before its first opening. Tabs/groups are also built-in lists. This is a concrete source-level limitation, not merely absent documentation. [O35][O36]
4. **Plugin manifest configuration does exist:** `omp.settings` declares string/number/boolean/enum schemas; `omp plugin config list|get|set|delete|validate` operates that separate plugin store. `getPluginSettings(pluginName,cwd)` merges global lockfile settings and read-only project overrides. Manager writes persist under the plugin runtime lockfile; these are not ordinary `config.yml` registry handles, and no bridge puts them into the normal `/settings` panel. A custom `/wth-settings` command or CLI config command would not satisfy the original `/settings` requirement. [O24][O37][O46][O47]

If custom panel settings are revisited, the minimum host improvement would be explicit extension-owned setting registration with lifecycle ownership and inclusion in the panel (or a bridge for manifest settings), rather than mutating internal DOMAINS/caches from plugin code. That is a **proposed API change**, not an API available today.

## Optional cleaner omp integration seam (proposed, not implemented)

Expose one **command-context-only, awaitable native create-and-relocate action**, backed by the **same interactive wrapper used by `/wt`**, returning the real successful `SessionWorktree` (path, source cwd, branch, base commit, change/clone outcome, and optional ovnfs identity), or an explicit failed/cancelled result. Resolve only after native relocation, launch ownership bookkeeping, and post-checkout hook have settled; retain existing settings, mode gates, queue/abort behavior, warnings, and cleanup policy. The existing wrapper already performs this work, but currently discards the controller's returned worktree. [O4][O8][O13][O16]

This is smaller and safer than exposing arbitrary command-string execution or rebuilding `/wt` in a plugin. A `/wth` handler could then call that action and use its returned path for the independently researched Herdr registration/pane operation. Neither the action's name nor its result contract should be treated as established until upstream supplies it. Relative to the plugin-only input-hook route, this would solve exact invocation/result correlation, explicit failure handling, and post-hook completion without pending-intent inference.

**Backend compatibility is a separate hard boundary:** native `auto` can select ovnfs, whose implementation is a private Git checkout rather than a linked Git worktree. Herdr validates membership against the original repository, so exact preservation of native `/wt` settings and guaranteed original-project grouping cannot both hold for that configuration. The plugin must report the incompatibility before mutations, not silently force `isolation.backend`, disable ovnfs, or recreate the checkout differently. [O12][O16][H2]

## Herdr: worktrees, grouping, and live pane movement

### What the Herdr commands do

Herdr 0.9.5 exposes both `worktree.create` and `worktree.open`. `create` creates a checkout and opens its workspace. `open` discovers an existing checkout, reuses its workspace if already open, or creates one, then records worktree membership linking it to the repository's parent workspace. Its response includes `workspace`, `tab`, `root_pane`, `worktree`, and `already_open`. This is the API for Herdr-native worktree grouping, rather than an unrelated `workspace create --cwd ...`. [H1][H2]

Herdr's create implementation executes external `git worktree add`, using `-b` for a new branch. Its create parameters do not supply omp's clone or isolation backend. Creating through omp and opening through Herdr preserves the native checkout behavior while still making Herdr manage the workspace association. [H3]

Example orchestration, using IDs and the destination from actual responses, not inferred names:

```sh
# Resolve the invoking pane, not whichever pane the user focused meanwhile.
herdr pane current --current

# PRIMARY_CHECKOUT is the original repo's main checkout, not a linked child.
# DESTINATION is the actual successful native /wt destination.
herdr worktree open --cwd "$PRIMARY_CHECKOUT" --path "$DESTINATION" --no-focus

# TARGET_TAB is result.tab.tab_id from worktree open.
# CALLER_PANE is result.pane.pane_id from pane current.
herdr pane move "$CALLER_PANE" --tab "$TARGET_TAB" --split right --focus
```

These are an implementation outline, not commands executed during research. A plugin should use `pi.exec` with separate argv values and parse JSON responses. `worktree.open` takes exactly one of `--path`/`--branch`, and at most one of source `--workspace`/`--cwd`. Source workspaces/checkouts must be primary, not linked children. This matters for a second `/wth` invoked from an existing worktree: resolve the primary source independently rather than reuse inherited workspace IDs. [H1][H2]

### Moving a pane is not restarting an agent

`pane.move` keeps the terminal and running process alive, including the agent. Cross-workspace movement assigns a new public pane ID. Continue with `result.move_result.pane.pane_id`, and inspect `changed`/`reason` rather than assuming a zero-exit response means movement occurred. Source or destination zoom returns `changed:false, reason:"zoomed_tab"`. An existing-tab destination requires a split direction. [H1][H4]

Herdr injects `HERDR_ENV`, socket, workspace, tab, and pane context when launching a pane. Its documented inherited-caller alias lets the moved process continue resolving its old pane context, but new orchestration should resolve current state using `pane current --current` and use returned IDs. Do not blindly target the original `HERDR_WORKSPACE_ID`/`HERDR_TAB_ID` after movement. [H1][H5]

Opening a new worktree workspace creates a root shell pane. A polished `/wth` should move into that tab and close **only its own freshly created placeholder**, after successful movement. If `already_open:true`, preserve its existing panes. Moving the last pane out of the source automatically removes the now-empty source workspace; preserve the repository's primary workspace by creating a replacement shell there first when needed. Both placeholder cleanup and source preservation need runtime verification. [H2][H4]

### Compatibility and lifecycle boundaries

- **Linked Git only for original-repository grouping:** opening validates the discovered checkout's repository key and checkout path against the source repo. An ovnfs private repository is not a linked worktree of that source. Preflight this incompatibility before native creation or source cleaning; report it rather than silently changing settings or falling back to an ungrouped workspace. [H2][O12][O16]
- **Partial success:** native `/wt` may complete while Herdr registration or movement fails. Keep the checkout/session and report which phase failed plus its actual path; do not roll back Git/source changes. `worktree.open` can reuse already-open workspaces, supporting recovery without duplicating them. [H2]
- **Exit cleanup:** preserve omp's `worktree.onExit`. A removed checkout can leave a Herdr workspace referencing a missing path. The implementation needs a separate, safe metadata/workspace reconciliation policy; Herdr's `worktree remove` is not a harmless deregistration call. It removes the Git checkout and can close the workspace. [H1][O17][O21]
- **Do not double-own deletion:** do not call `herdr worktree remove` automatically just because omp exits or already removed its checkout. Herdr workspace close and checkout removal are separate operations; group closing can affect other linked workspaces. [H1]
- **Existing agent integration:** Herdr already supplies an OMP lifecycle/session extension. Keep it installed beside `/wth`, not replaced or edited. Its source explicitly marks itself managed/overwritten by updates. It reports lifecycle state and session identity; it does not implement this worktree workflow. [H6][H7]

## Verification and implementation acceptance

Observed locally: `omp --version` reports 19.6.1; `herdr --version` and `herdr status server` report 0.9.5, with a compatible running endpoint. `HERDR_ENV=1`, and `herdr pane current --current` identifies this live OMP pane. Relevant CLI help confirms worktree open/create and pane move flags. These were read-only CLI inspections; no workspace or worktree was created or moved.

Source review establishes available interfaces, not end-to-end proof. Before shipping, verify on disposable repositories inside an isolated Herdr session:

- Plain `/wt` remains untouched; `/wth` with an explicit or generated branch moves the same agent process and conversation into the grouped checkout.
- Clone enabled/disabled, CoW backend selection, dirty/untracked/ignored files, native hooks, source cleanup, and exit policies retain native behavior.
- Existing target workspace, repeated invocation from a linked checkout, sole source pane, existing destination panes, and zoomed layouts.
- Invalid/existing branch, creation/rescope failure, unrelated subsequent `/wt` or `/move`, overlapping submissions, and plugin rescope/reload do not misattribute pending intent.
- Herdr unavailable, registration failure, pane movement refusal, and partial success retain recoverable work and give accurate phase-specific errors.
- Unsupported ovnfs selection is rejected before mutations; native exit removal does not trigger unsafe second deletion or unrelated workspace closure.

## Herdr source references

Herdr source links pin stable 0.9.5 commit `2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01`.

[H1]: https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/docs/next/website/src/content/docs/socket-api.mdx
[H2]: https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/app/api/worktrees.rs#L69-L275
[H3]: https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/worktree.rs#L239-L322
[H4]: https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/app/api/panes.rs#L948-L1368
[H5]: https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/docs/next/website/src/content/docs/agent-skill.mdx
[H6]: https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/docs/next/website/src/content/docs/integrations.mdx
[H7]: https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/integration/assets/omp/herdr-agent-state.ts

## omp source references

All links pin the same 19.6.1 commit, rather than a moving branch.

[O1]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/package.json#L1-L65
[O2]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/slash-commands/builtin-lifecycle.ts#L811-L853
[O3]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/slash-commands/builtin-lifecycle.ts#L212-L222
[O4]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/modes/controllers/command-controller.ts#L1904-L1971
[O5]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/modes/controllers/command-controller.ts#L2000-L2062
[O6]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/session/session-worktree.ts#L43-L52
[O7]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/session/session-move-notice.ts#L14-L51
[O8]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/modes/interactive-mode.ts#L7750-L7787
[O9]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/session/session-manager.ts#L3496-L3727
[O10]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/session/cwd-rescope.ts#L17-L57
[O11]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/task/settings.ts#L44-L188
[O12]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/worktree/worktrees.ts#L10-L24
[O13]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/worktree/git.ts#L11-L58
[O14]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/session/session-worktree.ts#L71-L94
[O15]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/task/settings.ts#L240-L259
[O16]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/worktree/ovnfs.ts#L105-L182
[O17]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/modes/interactive-mode.ts#L6831-L6861
[O18]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/docs/cli-reference.md#L436-L458
[O19]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/session/session-worktree.ts#L99-L145
[O20]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/session/session-worktree.ts#L31-L40
[O21]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/session/session-worktree.ts#L293-L336
[O22]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/docs/extensions.md#L16-L62
[O23]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/docs/skills/authoring-extensions.md#L77-L180
[O24]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/docs/plugin-manager-installer-plumbing.md#L7-L166
[O25]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/extensibility/extensions/types.ts#L997-L1248
[O26]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/session/agent-session.ts#L13345-L13407
[O27]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/slash-commands/builtin-registry.ts#L179-L210
[O28]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/index.ts#L25-L91
[O29]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/modes/controllers/extension-ui-controller.ts#L1870-L1901
[O30]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/session/agent-session.ts#L11871-L11900
[O31]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/extensibility/shared-events.ts#L34-L55
[O32]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/extensibility/extensions/types.ts#L1517-L1539
[O33]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/docs/extensions.md#L381-L401
[O34]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/config/registry.ts#L867-L903
[O35]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/config/all-settings.ts#L53-L143
[O36]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/config/settings-ui.ts#L64-L103
[O37]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/extensibility/plugins/types.ts#L25-L97
[O38]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/session/session-worktree.ts#L147-L186
[O39]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/session/session-worktree.ts#L250-L289
[O40]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/modes/controllers/input-controller.ts#L1647-L1763
[O41]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/extensibility/extensions/runner.ts#L2927-L2963
[O42]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/sdk.ts#L6476-L6566
[O43]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/extensibility/extensions/types.ts#L2193-L2214
[O44]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/modes/controllers/input-controller.ts#L2838-L2871
[O45]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/session/agent-session.ts#L12537-L12544
[O46]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/extensibility/plugins/loader.ts#L491-L503
[O47]: https://github.com/can1357/oh-my-pi/blob/5ab17fa19e9128932c8cf8a923704e82870fd913/packages/coding-agent/src/cli/plugin-cli.ts#L895-L1019
