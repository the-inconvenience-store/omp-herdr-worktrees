# omp-herdr-worktrees

Herdr-aware `/wth` integration for omp. Research and development scaffold only;
the plugin is not implemented yet. See [research](docs/RESEARCH.md) for the design.

## Development

Use Bun 1.4.4.

```sh
bun install --frozen-lockfile
bun run lint
bun run typecheck
bun run format:check
```

Run `bun run format` to apply formatting. Add implementation under `src/`.

ESLint checks JavaScript configuration and applies type-aware rules to TypeScript.
Until implementation exists, typechecking covers the ESLint configuration.
There are no behavioral tests yet.
