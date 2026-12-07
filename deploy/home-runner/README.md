# One-click deploy to the home Docker host

`.github/workflows/deploy-home.yml` builds the chosen branch on the home Docker host and recreates the `tg-job-ops` container. It runs on a self-hosted GitHub Actions runner on that host. The runner only makes outbound HTTPS calls to GitHub, so no ports are opened and no registry is needed.

## Deploy

GitHub → **Actions** → **Deploy to home server** → **Run workflow**. Pick the branch in "Use workflow from", or type a branch, tag or SHA into the `ref` input. The run builds the image (about 10 minutes), recreates the container, waits for it to report healthy and prints the logs if it doesn't.

The container keeps using `/root/tgjobops/docker-compose.yml` and `.env` on the host. The workflow only swaps the image for the locally built `tg-job-ops:local`.

## One-time runner setup

1. GitHub → repo **Settings** → **Actions** → **Runners** → **New self-hosted runner** → Linux. Copy only the token from the `./config.sh --url … --token XXXX` line. It is valid for 1 hour.
2. Portainer → **Stacks** → **Add stack** → name `github-runner` → **Web editor**. Paste `docker-compose.yml` from this folder.
3. Under **Environment variables**, add `RUNNER_TOKEN` = the token, then click **Deploy the stack**.
4. The runner shows as **Idle** under Settings → Actions → Runners, with the label `home-docker`. The registration is stored in the `runner-data` volume, so restarts don't need a new token.

## Security

The runner can control Docker on the host through the Docker socket. Anything that runs on it effectively has root on that machine.

- Only `workflow_dispatch` targets it, and only people with write access to the repo can trigger that.
- The repo is public. Under **Settings → Actions → General → Fork pull request workflows**, require approval for **all external contributors**. Otherwise a fork PR could add its own workflow with `runs-on: self-hosted`.
- To shut it down, stop the stack and remove the runner under Settings → Actions → Runners.
