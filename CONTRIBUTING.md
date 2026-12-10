# Contributing

## Reporting bugs

Open an issue with a minimal reproduction: the hook handler code, the Claude Code event JSON, and the unexpected behavior.

## Submitting changes

1. Fork the repo and create a branch from `main`: `feat/your-feature` or `fix/your-bug`
2. Make your changes, add tests
3. Run `npm run lint`, `npm test` and `npm run build` — all must pass (`lint` type-checks the tests too, including the compile-time API checks in `src/__tests__/types.test.ts`)
4. Open a pull request; CI runs automatically
5. A maintainer will review and merge

## Branch naming

- `feat/` — new feature
- `fix/` — bug fix
- `chore/` — maintenance
- `docs/` — documentation only

## Commit style

Short imperative message: `feat: add WorktreeCreate context` or `fix: handle empty stdin`.  
Mark a breaking change with `!` (`feat!: ...`) — it goes under **Breaking** in the CHANGELOG.  
No `Closes #N` in commit messages — only in the PR body.

## Release

Releases are published by the maintainer via the manual **Release** workflow on GitHub Actions (Actions → Release → Run workflow → pick patch / minor / major).  
Publishing to npm uses [trusted publishing (OIDC)](https://docs.npmjs.com/about-trusted-publishing), not a token: the workflow runs with `id-token: write` and publishes with `npm publish --provenance`, so there is no `NPM_TOKEN` secret to set up. The one-time prerequisite is maintainer-side: this repository must be configured as a trusted publisher on npmjs.com.
