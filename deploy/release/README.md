# based-server

Your own server for [Based Notes](https://basednotes.app): sync between your devices, sharing, mail, calendar and agents
that run while your computer is off. This folder runs a ready-made image; you need a Linux machine (amd64 or arm64) with
Docker and Docker Compose, about 3 GB of free disk space and 1 GB of memory.

The long guide with pictures of every step is on <https://basednotes.app/docs/>.

## Start

```bash
cp .env.example .env
openssl rand -hex 32        # this is your token
```

Open `.env`, put in the token as `BASED_TOKEN` and the address of your server as `BASED_DOMAIN`.

**With [Tailscale](https://tailscale.com)** (no domain, no open ports, reachable only for your own devices):

```bash
docker compose up -d based backup
sudo tailscale serve --bg --https=443 http://127.0.0.1:8787
```

**With your own domain** (point its DNS record at this machine first, ports 80 and 443 open):

```bash
docker compose up -d
```

`curl https://your-address/health` answers with `"ok":true`. Then open Based Notes, Settings → Sync & server, and enter
the address and the token.

The token is the main key to your workspace. Treat it like a password.

## Update

```bash
./upgrade.sh          # to the newest version
./upgrade.sh 1.2.0    # or to a certain one
```

It copies your data to `backups/` first, fetches the new version and restarts. If the new version does not answer, the
old one comes back on its own. Copies are not deleted for you.

## Backups

The `backup` service writes a copy once a day and keeps 7 days. Set `BASED_BACKUP_AGE_RECIPIENT` in `.env` to encrypt them;
only then they include your mail, calendar and contact accounts. The copies are on the same machine: copy the volume
`based-server_based-backup` somewhere else from time to time.

```bash
./restore.sh                          # lists the days
./restore.sh 2027-01-15               # brings one back
./restore.sh "$PWD/backups/<folder>"  # brings back the copy from before an update
```

## Agents with your own plan

The image does not contain the command line tools of AI providers. Fetch the ones you use; they come from the provider,
whose terms apply, and stay in your data volume:

```bash
docker compose exec based based-clis claude chatgpt    # also: gemini, opencode, copilot
docker compose restart based
docker compose exec based claude                       # sign in once: /login, then /exit
docker compose exec based codex login --device-auth
```

For Claude you sign in to Claude Code yourself, as above. Based does not offer a Claude sign-in and does not take a Claude
token, because Anthropic does not allow that in other apps. Without Claude Code, set `BASED_ANTHROPIC_API_KEY` in `.env`.

A plan is meant for one person's own use. For a server that several people use, set API keys in `.env` instead.

## Moving here from a build of your own

Did you run `docker compose up --build` in a copy of the repository before? Your data is in the volume
`deploy_based-data` there. Stop the old server (`docker compose down`, never with `-v`), copy your `.env` here and add
`BASED_VERSION`, then add `COMPOSE_PROJECT_NAME=deploy` to it so this folder uses the same volumes.

## License

AGPL-3.0-or-later, see `LICENSE`. Source: <https://github.com/elija-7580/Based>.
