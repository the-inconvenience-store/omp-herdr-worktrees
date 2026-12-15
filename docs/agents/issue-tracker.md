# Issue tracker: GitHub

Issues and specs live in `the-inconvenience-store/omp-herdr-worktrees`.
Use `gh` from this repository; confirm the target with `gh repo view --json nameWithOwner` before the first issue write.

- Create/read/list: `gh issue create`, `gh issue view`, `gh issue list`.
- Comment/edit: `gh issue comment`, `gh issue edit`.
- Close: post the explanation with `gh issue comment`, then `gh issue close`.
- Link child issues and blockers using GitHub native sub-issues and dependencies; if unavailable, use `Part of #N` and `Blocked by: #N` in the body.
- Check labels with `gh label list` before applying them; GitHub rejects missing labels. Create missing labels only with approval.
- Use `docs/agents/triage-labels.md` for triage roles.
- Wayfinder maps use `wayfinder:map`; children use `wayfinder:research`, `wayfinder:prototype`, `wayfinder:grilling`, or `wayfinder:task`. Claim with `gh issue edit N --add-assignee @me`.

**PRs as a request surface: no.**

Publishing to the issue tracker means creating a GitHub issue. Fetching a ticket means reading the corresponding issue.
