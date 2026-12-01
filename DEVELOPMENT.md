# Developing Paradev

This guide is for contributors building Paradev from source. If you just want to use Paradev, [download the macOS app](https://github.com/paradevai/paradev/releases/latest) instead.

## Prerequisites

| Tool | Install |
|:-----|:--------|
| [Bun](https://bun.sh/) v1.4.3+ (pinned in `.bun-version`) | `curl -fsSL https://bun.sh/install \| bash` |
| [Docker](https://docs.docker.com/get-docker/) | Docker Desktop or OrbStack |
| `jq` | `brew install jq` |
| Git 2.20+ and [`gh`](https://cli.github.com/) | `brew install gh` |

macOS is the primary supported platform. Linux is untested. Windows support is in progress: see [Windows](#windows).

## Run it from a Paradev workspace

```bash
git clone https://github.com/paradevai/paradev.git
```

Add the clone to the installed Paradev app and create a workspace for your
change. Paradev creates that workspace as an isolated git worktree. In the new
workspace terminal, run:

```bash
./.paradev/setup.local.sh
bun run dev
```

Run `setup.local.sh` separately in every new worktree before `bun run dev`. The
setup and workspace-specific app identity allow the development desktop app to
run alongside the installed Paradev app and development apps from other
worktrees.

**You do not need a Neon account, Stripe keys, or any other third-party
credentials.** `.env.local.example` ships fake placeholders that pass env
validation, and `setup.local.sh` runs everything against a local Docker stack.

### What `setup.local.sh` does

1. Copies `.env.local.example` → `.env`
2. Allocates a per-workspace port range so multiple worktrees don't collide
3. Brings up Postgres + neon-proxy + Redis (behind an HTTP shim, for the relay) via `docker compose` (project-scoped to this worktree)
4. Runs `bun install` and `bun run db:migrate`
5. Seeds a `Local Admin` dev account via `bun run db:seed-dev`
6. Writes a gitignored `.paradev/config.local.json` overlay so subsequent worktrees automatically use this setup

Re-run the script any time to refresh the workspace. To tear the local DB stack down:

```bash
./.paradev/teardown.local.sh
```

### Signing in

After `bun run dev`, open the web app and click the **"Sign in as dev"** button on the sign-in page (also available in the desktop sign-in screen). Or use the credentials directly:

- Email: `admin@local.test`
- Password: `supersetdev`

The dev sign-in button and email/password auth are gated on `NODE_ENV=development`. They don't ship in production.

## Manual setup (advanced)

If you need to point at real Neon / third-party services instead of the local Docker stack:

```bash
cp .env.example .env             # fill in real Neon, Stripe, etc. credentials
bun install
bun run dev
```

## Building the desktop app

```bash
bun run build
open apps/desktop/release
```

## Windows

The desktop app builds and runs on Windows: terminals use ConPTY with PowerShell, and WSL distros can be added as hosts. A `desktop-windows-v<version>` tag runs `.github/workflows/release-desktop-windows.yml`, which builds the NSIS installer and publishes it as the repository's latest release. Installed apps check that release for updates: the build sets `DESKTOP_UPDATE_REPO` to the repository it runs in. The installer is unsigned unless signing variables are set (see `apps/desktop/scripts/windows-signing.ts`).

### Prerequisites

| Tool | Install |
|:-----|:--------|
| [Bun](https://bun.sh/) (version in `.bun-version`) | `powershell -c "irm bun.sh/install.ps1 \| iex"` |
| [Git for Windows](https://git-scm.com/download/win) | Includes Git Bash |
| Visual Studio 2022 Build Tools | Workload "Desktop development with C++", plus the "MSVC Spectre-mitigated libs" component for your toolset (needed by `node-pty`) |
| Python 3 | Used by `node-gyp` to build native modules |
| Docker Desktop | Only for `setup.local.sh` |

Turn on long paths before you clone. Some source paths are longer than 260 characters:

```powershell
git config --global core.longpaths true
```

If you already cloned without it, run `git config core.longpaths true` in the clone, then `git restore --source=HEAD :/`.

If more than one Visual Studio is installed, node-gyp picks the newest one, which may not have the Spectre-mitigated libs. Point it at the one that does before `bun install`:

```powershell
$env:npm_config_msvs_version = "2022"
```

### Setup and build

Run `.paradev/setup.local.sh` from Git Bash. On Windows, `bash` on `PATH` can be WSL's `C:\Windows\System32\bash.exe`, which does not see your Windows tools. `bun install`, `bun run dev` and `bun run build` work from PowerShell.

`bun run build` must run on Windows to build the Windows app; it cannot be cross-compiled from macOS. The NSIS installer is written to `apps/desktop/release/`.

## Common commands

```bash
bun dev                # Start the api, web, and desktop dev servers
bun run dev:all        # Start every dev server in the monorepo
bun test               # Run tests
bun run lint:fix       # Fix lint + format
bun run typecheck      # Type-check all packages
bun run check:i18n     # Regenerate and audit translation catalogs
bun run build          # Build the desktop app
```

See [`AGENTS.md`](./AGENTS.md) for repo structure, monorepo conventions, and database/migration workflow.

## Troubleshooting

- **Dev desktop exits while the installed app is running**: launch development
  from a Paradev workspace instead of the repository's main checkout, run
  `./.paradev/setup.local.sh` in that worktree, then run `bun run dev` again.
- **Port collision**: `setup.local.sh` allocates a fresh port window per worktree. If you ran the script before this change landed, re-run it to migrate.
- **DB connection errors after pulling main**: re-run `./.paradev/setup.local.sh`; it's idempotent and will apply any new migrations.
- **Stuck Docker stack**: `./.paradev/teardown.local.sh` then re-run setup.

## Contributing

See [`CONTRIBUTING.md`](./CONTRIBUTING.md) for the PR process and code-of-conduct expectations.
