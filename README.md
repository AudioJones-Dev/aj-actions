# aj-actions

Central, governed **CI infrastructure** for AJ Digital repositories. Reference these building blocks instead of copy-pasting workflow steps or the dashboard-sync script into every repo, so a single fix propagates everywhere.

Canonical home per the **Repository Runtime & Dashboard Truth-State Standard** (§9, Propagation Model) in the AJ Digital vault.

## What's here

| Path | Type | Purpose |
|---|---|---|
| `.github/workflows/node-ci.reusable.yml` | Reusable workflow | Standard Node/TS CI (checkout + setup-node at the Node-24-runtime majors, install, lint/typecheck/test/build). |
| `.github/workflows/ontos-contract-ci.reusable.yml` | Reusable workflow | Standard ONTOS consumer contract validation CI (`ontos.consumer.json`, optional release lock, pinned JSON Schemas, optional contract tests). |
| `actions/dashboard-sync/` | Composite action | Sync a JSON build dashboard from live GitHub issue/PR state. `merged_at`-aware: a closed-unmerged PR never reads as Done. |
| `actions/ontos-validate/` | Composite action | Zero-dependency Node 22 validator for ONTOS consumer manifests, release locks, and pinned JSON Schema 2020-12 files. |

## Canonical action majors

Pinned per §5 of the standard (Node-24 runtime):

```txt
actions/checkout@v6
actions/setup-node@v6
actions/upload-pages-artifact@v5
actions/deploy-pages@v5
```

Project `node-version:` is **separate** from the action runtime (§6) and is chosen by each consumer.

## Usage — reusable Node CI

In a consumer repo, replace the hand-rolled CI job with a call to this workflow:

```yaml
# .github/workflows/ci.yml
name: CI
on:
  push:
    branches: [main]
  pull_request:
    branches: [main]

jobs:
  ci:
    uses: AudioJones-Dev/aj-actions/.github/workflows/node-ci.reusable.yml@v1
    with:
      node-version: '20'        # project runtime; or use node-version-file
      package-manager: npm       # npm | pnpm | yarn
      lint: 'npm run lint'
      typecheck: 'npm run typecheck'
      test: 'npm test'
      build: 'npm run build'
    secrets: inherit             # if your build needs repo secrets
```

pnpm example:

```yaml
  ci:
    uses: AudioJones-Dev/aj-actions/.github/workflows/node-ci.reusable.yml@v1
    with:
      node-version-file: .nvmrc
      package-manager: pnpm
      pnpm-version: '9'
      lint: 'pnpm turbo run lint'
      typecheck: 'pnpm turbo run typecheck'
      test: 'pnpm turbo run test'
      build: 'pnpm turbo run build'
```

Any step whose input is left empty is skipped.

### Inputs

| Input | Default | Notes |
|---|---|---|
| `runs-on` | `ubuntu-latest` | Runner label. |
| `node-version` | `20` | Used when `node-version-file` is empty. |
| `node-version-file` | `''` | e.g. `.nvmrc`; takes precedence over `node-version`. |
| `package-manager` | `npm` | `npm` \| `pnpm` \| `yarn`. Drives caching + default install. |
| `pnpm-version` | `''` | Required form for pnpm if not pinned via `packageManager` in package.json. |
| `working-directory` | `.` | Monorepo subdir. |
| `install` | `''` | Override install command; empty = PM default (`npm ci` / `pnpm install --frozen-lockfile` / `yarn install --frozen-lockfile`). |
| `lint` / `typecheck` / `test` / `build` | `''` | Command to run for each; empty skips that step. |

## Usage — dashboard-sync

```yaml
# in a dashboard repo's workflow
      - uses: actions/checkout@v6
      - uses: AudioJones-Dev/aj-actions/actions/dashboard-sync@v1
        with:
          data-path: dashboard/dashboard-data.json
          github-token: ${{ secrets.GITHUB_TOKEN }}
```

The action rewrites `data-path` in place from live issue/PR state. Status rules (§8, `closed != done`):

```txt
closed issue OR merged PR        -> Done / 100
closed PR without merge          -> never auto-complete; stale "Done" demoted to To Do / 0
open / reopened item marked Done -> walk back to In Progress
```

Commit the refreshed file in a following step if you want it persisted (see the `responseos` dashboard workflow for the canonical pattern).

## Versioning

- Reference by the floating major tag (`@v1`) for automatic minor/patch pickup, or pin an immutable tag (`@v1.0.0`) for maximum reproducibility.
- The floating `@v1` tag is advanced only after a **canary** repo (`responseos`) validates a change, to bound blast radius (§9 operational discipline).

## Scope

This repo owns shared CI building blocks only. Branch/merge/PR policy, deploy/approval gates, and secret management live in their own standards — see the vault doctrine. Don't vendor a second copy of anything here into another repo; reference it.
