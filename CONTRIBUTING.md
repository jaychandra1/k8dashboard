# Contributing to K8Board

Thanks for helping. This page covers the local setup, the checks CI runs, and how releases work.

## Prerequisites

- **Node.js 22+** (`.nvmrc` pins 22; `.npmrc` sets `engine-strict`).
- `kubectl` on your `PATH` for real clusters. The tests need no cluster: the HTTP suites run the synthetic fixture in `demo.js` with `K8BOARD_DEMO=1` (that flag is test/dev-only and is never set — or forwarded by the desktop app — for users).
- macOS/Linux/Windows all work for development. The packaged macOS build targets Apple Silicon only.

## Setup

```bash
npm ci --ignore-scripts          # no lifecycle scripts from third-party packages
npm rebuild node-pty             # the one native addon we need (Linux has no prebuild)
node scripts/fix-pty-helper.mjs  # restores node-pty's spawn-helper exec bit (macOS)
npm ci --prefix client --ignore-scripts
npm run dev                      # UI on :3000, API on :3001
```

The backend prints `open http://127.0.0.1:3001/#token=…`. Use that `#token=` fragment on the
Vite URL too, or set `K8BOARD_TOKEN=dev-token-…` in your shell so it is stable across restarts.

`./run.sh dev` does the same from one command (never with `sudo` and never via `curl | sh`).

## Checks (what CI runs)

```bash
npm run lint      # eslint (flat config; react-hooks/exhaustive-deps is an error)
npm run format    # prettier --check (run `npm run format:write` to fix)
npm test          # node --test with coverage — unit + HTTP integration tests
npm run build     # client production build
```

The HTTP tests start `server.js` as a child process on a free port with a fixed token and
`KUBECONFIG=/nonexistent`, then exercise auth, host/origin guards, validation, headers and the
WebSocket upgrade. Add a `test/*.test.mjs` for every behaviour you change; keep tests hermetic
(temporary `HOME`, no network).

CI also runs the dependency audit (`npm run audit:gate`, and `-- --client`), CodeQL, a Docker build +
`/healthz` smoke test and a Trivy scan of the image (fails on a fixable HIGH or CRITICAL).

The dependency audit has two rules. An advisory of any severity in something that ships with the app
(`npm audit --omit=dev`) fails. In build tools, a high or critical one fails, unless its package is
listed in `.audit-exceptions.json` with the reason and an expiry date; a critical one can never be
listed. Fix first (`npm audit fix`, a newer version, an `overrides` entry); an exception is only for a
build tool whose fixed release its users cannot run yet.

## Project layout

| Path | What |
|------|------|
| `server.js`, `lib/` | Express backend: auth (`lib/auth.mjs`), validation (`lib/validate.mjs`), caching, kubectl runner, logger |
| `client/` | React + Vite UI |
| `electron/` | Desktop shell (`main.cjs`), packaging hook (`after-pack.cjs`), loading page |
| `assistant.js`, `mcp.js`, `mcp-stdio.js` | AI assistant and MCP server / stdio bridge |
| `aws-eks.js`, `azure-aks.js`, `*-token.js` | Cloud discovery and token helpers |
| `trivy-scan.js` | Security Center scanning |
| `scripts/` | `sync-version.mjs`, `fetch-trivy.mjs` (pinned + checksum-verified), `fix-pty-helper.mjs` |
| `Dockerfile` | Multi-stage image; tool versions are `ARG`s at the top |
| `.github/workflows/` | `ci.yml`, `release.yml` (actions pinned to commit SHAs; Dependabot bumps them) |

## Pull requests

- Keep PRs focused; describe the *why*. Fill in the PR template checklist.
- Security-relevant changes (auth, validation, Electron, Docker, workflows) should explain the
  threat they address and add a test.
- Update `CHANGELOG.md` under **Unreleased**, and docs (`README.md`, `website/docs.html`) when
  behaviour or configuration changes.
- Never commit kubeconfigs, tokens or `.env` files. `.gitignore` covers the usual suspects.
- Do not bump dependency pins by hand unless needed for the change; Dependabot handles routine bumps.

## Coding conventions

- ESM everywhere except `electron/*.cjs`. Prettier: single quotes, 110 columns, semicolons.
- Validate every external input with `lib/validate.mjs` before it reaches `kubectl` or the API.
- Return errors as JSON `{ error, code }`; never HTML.
- Log with `lib/logger.mjs`; never log tokens, kubeconfig contents or Secret data.

## Releases

1. `node scripts/sync-version.mjs 1.2.0` — updates `VERSION`, both `package.json`s, the lockfiles
   and the Dockerfile `ARG APP_VERSION`. Move the **Unreleased** section of `CHANGELOG.md` to the
   new version.
2. Commit, then `git tag v1.2.0 && git push origin main v1.2.0`.
3. The **Build & Release** workflow verifies the tag equals `v$(cat VERSION)` (it fails otherwise),
   builds all installers, pauses for approval on the `release` environment, then publishes the
   GitHub Release on [jaychandra1/K8Board](https://github.com/jaychandra1/K8Board)
   (installers, `SHA256SUMS.txt`, CycloneDX SBOM) and pushes
   `ghcr.io/jaychandra1/k8board:{v1.2.0,1.2,latest}` for amd64 + arm64 (each built on a native
   runner, `ubuntu-24.04` / `ubuntu-24.04-arm`; no QEMU emulation).
   The `release` job needs a `RELEASE_TOKEN` secret (fine-grained PAT on
   jaychandra1/K8Board with Contents: read & write) and fails early with a clear error if it is
   missing. The container image is pushed with this repo's `GITHUB_TOKEN` as `k8board`, and the
   same image as `kubepilot` (its name before the rename, so existing pulls keep updating); after
   the first push of each, make the package public and link it to K8Board in its Package settings.

Manual runs (Actions → Build & Release → Run workflow) are only accepted from `main`.

### Bumping pinned tools

- `kubectl`, `kubelogin`, `trivy`: `ARG`s at the top of the `Dockerfile`; keep `TRIVY_VERSION` equal to
  the constant in `scripts/fetch-trivy.mjs` and `trivy-scan.js`, and `KUBECTL_VERSION` equal to the one in `run.sh`.
  kubelogin is built from source with `KUBELOGIN_MODULE_FIXES`; drop that once a release ships them.
- Base image digest: Dependabot's `docker` ecosystem opens PRs; or resolve one with
  `docker manifest inspect node:22-alpine`.

### Code signing (macOS)

The app is ad-hoc signed today. To ship a notarized build: set `build.mac.identity` and
`hardenedRuntime: true` in `package.json` (entitlements are already wired to
`build/entitlements.mac.plist`), add the certificate/notary secrets to the release workflow, and remove
the ad-hoc signing step in `electron/after-pack.cjs` (the fuses step stays).
