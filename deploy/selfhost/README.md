# Self-hosted Paradev

Runs the Paradev backend on your own infrastructure with billing switched off,
so every feature is available without a paid plan:

- **AWS Lightsail** runs the API, the web app (sign-in and settings),
  Postgres, Redis and the job queue in Docker Compose.
- **Your Cloudflare account** holds the domain's DNS, brings traffic to the
  server through a Cloudflare Tunnel (no open web ports), and runs the relay and
  realtime Workers.

Billing is off (`BILLING_PROVIDER=none`), product feature flags are on
(`SELF_HOSTED=true`), and nothing is sent to PostHog, Stripe or Autumn.

## What works, and what is not set up here

| Works | Needs more |
|---|---|
| Sign-in with email and password (first account, then invitations) | Email: add a Resend API key (`--resend-api-key`) so invitations and notices are sent |
| Organizations, projects, workspaces, terminals and chat in the desktop app | GitHub, Google, Linear, Slack and other integrations: your own OAuth apps in `.env` |
| Automations and their schedules | In-app channels: a Vercel AI Gateway key (`VERCEL_AI_GATEWAY_KEY`) |
| Remote hosts through your relay; live refresh through your realtime Worker | Cloud workspaces and environment builds: your own AWS account (section 6) |
| | Published pages: a two-level wildcard certificate (not set up here) |

## 1. Cloudflare

1. Add your domain to Cloudflare and switch its nameservers.
2. **R2:** enable R2, then create an R2 API token (Object Read & Write). Note the
   account ID, access key ID and secret access key.
3. **API token for deploys:** My Profile → API Tokens → Create Token with
   *Workers Scripts: Edit*, *Workers KV Storage: Edit*, *Workers R2 Storage: Edit*,
   *Account Settings: Read* and *Zone: DNS: Edit* for your zone.
4. **Tunnel:** Zero Trust → Networks → Tunnels → Create a tunnel (cloudflared).
   Copy its token. Add two public hostnames:
   - `api.<domain>` → `http://api:3001`
   - `app.<domain>` → `http://web:3000`
   - For cloud workspaces (section 6): `*.<domain>` → `http://gate:8790`. If the
     dashboard does not add the DNS record, add a proxied `CNAME *` →
     `<tunnel id>.cfargotunnel.com`. Named hostnames still win over `*`.

## 2. Lightsail instance

1. Create an instance: Linux, **Ubuntu 24.04 LTS**, the **8 GB** plan, in the
   region nearest you. Attach a **static IP**.
2. Networking → IPv4 firewall: delete the HTTP rule, and restrict SSH to your
   own IP. The tunnel needs no inbound ports.
3. Turn on **automatic snapshots** (daily).
4. Connect over SSH and prepare the machine:

   ```bash
   sudo apt-get update && sudo apt-get upgrade -y
   sudo apt-get install -y unattended-upgrades git
   curl -fsSL https://get.docker.com | sudo sh
   sudo usermod -aG docker "$USER" && newgrp docker
   curl -fsSL https://bun.sh/install | bash -s "bun-v1.4.3" && source ~/.bashrc
   # Building the web app needs more than 8 GB at peak; add swap.
   sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile
   sudo mkswap /swapfile && sudo swapon /swapfile
   echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
   ```

## 3. Configure and start

On the instance, clone your fork and write the configuration:

```bash
git clone <your fork URL> paradev && cd paradev
bun deploy/selfhost/init.ts --domain <domain> \
  --tunnel-token <tunnel token> \
  --cloudflare-account-id <account id> \
  --r2-access-key-id <R2 key id> --r2-secret-access-key <R2 secret>
```

`deploy/selfhost/.env` now holds every secret. **Back it up somewhere safe**;
`init.ts` refuses to overwrite it, because new secrets would make stored data
unreadable.

Deploy the Workers (from the instance, or any machine with the `.env`):

```bash
bun install --frozen-lockfile
CLOUDFLARE_API_TOKEN=<deploy token> CLOUDFLARE_ACCOUNT_ID=<account id> \
  bun deploy/selfhost/workers.ts
```

Build and start the backend (the first build takes a while):

```bash
bash deploy/selfhost/deploy.sh --no-pull
```

Open `https://app.<domain>`, choose **Create account**, and sign up. The first
account can always sign up; after that, only people an organization invites.

## 4. Point the desktop app at your server

The desktop app's server URLs and its Content-Security-Policy are fixed when it
is built, so build an installer for your domain on your Windows machine (it
reads `deploy/selfhost/desktop.env`, written from the domain, in place of the
repository's `.env`; no server secrets are needed):

```powershell
bun deploy/selfhost/desktop.ts --domain <domain> --cloudflare-account-id <account id>
```

Install `apps\desktop\release\Paradev-<version>-x64.exe`, then sign in with the
account you created. Building the installer again without `--domain` (plain
`bun run compile:app` and `package`) goes back to paradev.com.

## 5. Projects inside WSL

Each WSL distro becomes a Linux host: its projects, worktrees, terminals and
agents run inside Linux. From a terminal in the self-hosted desktop app (it
already points the CLI at your server):

```powershell
# Optional: a Linux CLI built from this repository (needs Docker Desktop)
docker build -f deploy/selfhost/Dockerfile --target cli-dist --output type=local,dest=deploy/selfhost/cli .
paradev hosts add-wsl Ubuntu --cli-tarball deploy/selfhost/cli/superset-linux-x64.tar.gz
```

Without `--cli-tarball` it installs the published CLI. The command installs the
CLI in the distro, signs it in, runs the host as a systemd user service (or a
background process), and records the distro in `~/.paradev/wsl-hosts.json`.
While the desktop app is open it keeps each recorded distro running, since WSL
stops an idle distro. Create workspaces on that host with their Linux paths
(`/home/<you>/repo`), and install your agents (for example `claude`) inside the
distro.

## 6. Cloud workspaces on your AWS account

Each cloud workspace is one EC2 instance in your account, launched from a box
image you build once. Costs are kept to what you use:

- A box **stops itself** 15 minutes after the last use (its agent shuts the
  instance down; the API pushes the deadline out while the workspace is open
  or an agent is working). A stopped box bills only its disk.
- No NAT gateway, no load balancer, no public ports on boxes: each box has a
  public IPv4 for its own outbound traffic only (billed only while running),
  and the server reaches it over Lightsail VPC peering.
- Workspaces stopped for 30 days are terminated (`AWS_BOX_RETAIN_STOPPED_DAYS`),
  and build boxes are terminated once their image exists.
- Set `AWS_BOX_SPOT=true` for spot capacity (about 60–70% off compute). An
  interruption stops the box; its disk stays and the next open starts it.

Rough us-east-1 figures: a 2 vCPU box (`small`, t3a.medium) costs about
$0.04 an hour while running plus $2.40 a month for its 30 GB disk; a `medium`
(4 vCPU, c6a.xlarge) about $0.15 an hour. The default machine size is
`medium`; choose `small` in the organization's settings to halve it.

**Setup** (once):

1. In the AWS console, create an IAM user for the server with the policy in
   `deploy/selfhost/aws/iam-policy.json`, and an access key for it. Spot
   (optional) also needs the EC2 Spot service-linked role, which AWS creates
   the first time an admin requests spot capacity.
2. On the server, with your own admin AWS credentials, in the Lightsail
   instance's region (find its **private IP** on the instance's page):

   ```bash
   bun deploy/selfhost/aws/setup.ts --region <region> --server-private-ip <private ip> --write
   ```

   Then do the two Lightsail steps it prints (enable VPC peering; allow TCP
   8443 from the default VPC's range), and add `AWS_BOX_ACCESS_KEY_ID` and
   `AWS_BOX_SECRET_ACCESS_KEY` to `deploy/selfhost/.env`.
3. Build the box image on a machine with Docker (your Windows machine works),
   with admin AWS credentials and the server's `deploy/selfhost/.env` copied
   over (it uploads through your private R2 bucket):

   ```bash
   bun run --cwd packages/sandbox image --local
   bun deploy/selfhost/aws/build-box-ami.ts
   ```

   Put the printed `AWS_BOX_AMI_ID` in `deploy/selfhost/.env`, run
   `bash deploy/selfhost/deploy.sh --no-pull` (it starts the `gate`,
   `egress-proxy` and `box-housekeeping` services when
   `SANDBOX_PROVIDER=aws`), and run the printed `record-bundle` command once.

How a box is reached and kept honest:

- Clients reach a workspace at `https://<workspace id>-<port>.<domain>`, which
  the tunnel sends to the `gate` service; the gate checks the ticket the API
  minted and forwards to the box's private address with the box's own secret.
- Credentials never reach a box. Its HTTPS to credential hosts (model APIs,
  GitHub) goes to the `egress-proxy`, which swaps the box's placeholders for the
  real values; all other traffic goes straight out. The proxy's CA is
  installed in each box's trust store.
- Boxes keep upstream's asset CDN for downloads after the image (agent CLI
  updates). To serve them from your own R2 bucket, publish with the sandbox
  package's `assets`/`release` scripts and set `SANDBOX_ASSET_BASE_URL`.

## Day to day

| Task | Command |
|---|---|
| Update to the latest code | `bash deploy/selfhost/deploy.sh` |
| Logs | `docker compose -f deploy/selfhost/docker-compose.yml logs -f api` |
| Database backup | `bash deploy/selfhost/backup.sh` (add to cron for nightly) |
| Re-create job schedules now | `docker compose -f deploy/selfhost/docker-compose.yml restart schedules` |
| New box image (after a sandbox change) | `bun deploy/selfhost/aws/build-box-ami.ts`, then update `AWS_BOX_AMI_ID` |
| Box instances | EC2 console, filter by tag `paradev:box` |

## How it fits together

- `docker-compose.yml`: Postgres plus the Neon HTTP proxy (the API's database
  driver speaks Neon's protocol; it reaches the proxy as `db.localtest.me`),
  Redis plus an Upstash REST shim, the QStash development server, a one-shot
  `migrate`, the API, the web app, `schedules`, and `cloudflared`.
- `schedules.ts`: creates the API's scheduled jobs in QStash and re-creates
  them if the queue restarts (it keeps state in memory).
- `workers.ts`: writes copies of the relay and realtime Worker configs for your
  domain to `deploy/selfhost/workers/`, creates the KV namespace and R2 buckets,
  deploys, and sets the secrets they share with the API. `--dry-run` bundles
  them without an account.
- Queued jobs reach the API at its public URL, because each job checks a
  signature over that URL.
