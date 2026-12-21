# pedagog's fork

pedagog-org/code-server is coder/code-server plus what pedagog needs. Its `main` follows upstream
release tags by merge commits. This note is the fork's own; upstream merges don't touch it.

## What the fork changes

- `patches/server-policy.diff` reads `/etc/vscode/policy.json` (VS Code's Linux machine policy
  file):
  - in the server (`serverServices.ts`), through VS Code's `FilePolicyService`;
  - in the web workbench: the server passes the file's contents in the workbench configuration
    (`webClientServer.ts`, `web.api.ts`), and `web.main.ts` serves them as the device policy. As
    `desktop.main.ts` does with the machine policy, the account policy service reads it, and a
    `MultiplexPolicyService` of the two is the `IPolicyService`. The account policy service stays
    the `IManagedSettingsService` and `IAccountPolicyGateService`.
  - It also gives `chat.disableAIFeatures` a `DisableAIFeatures` policy.
- `patches/hide-ai-command.diff` hides "Use AI Features with Copilot for free..." from the command
  palette when `chat.disableAIFeatures` is on.
- `patches/terminal-policy.diff` gives `terminal.integrated.defaultProfile.linux`,
  `terminal.integrated.automationProfile.linux` and `terminal.integrated.profiles.linux` policies
  (`TerminalDefaultProfileLinux`, `TerminalAutomationProfileLinux`, `TerminalProfilesLinux`), so
  `policy.json` can make every terminal and task start through pedagog's shell.
- Our patches come last in `patches/series`, so upstream's patches apply as they are and only
  ours need refreshing after a merge.
- `.github/workflows/release.yaml` is upstream's, without coder's own infrastructure (the
  approval environment, the Cloud KMS App token, attestations) and the `pull_request_target`
  trigger. It allows `-pedagog.N` versions, takes a `targets` input, caches the VS Code build for
  re-runs, runs pedagog's checks, and leaves the files in a draft release whose target is the
  built commit. The header of the file lists the differences.
- `.github/workflows/pedagog-checks.yaml` and `test/pedagog/` are pedagog's gate (below).
- `.github/workflows/publish.yaml` is deleted: the fork never publishes to npm, Docker Hub, GHCR
  or the AUR. When an upstream merge changes it, keep the deletion.

## Checks

`pedagog-checks.yaml` runs on every push and in every release build:

- `pnpm audit --prod --audit-level high`: no critical or high advisories in production
  dependencies.
- The built code-server's `--version` reports the VS Code in `lib/vscode/product.json`.
- Playwright (upstream's e2e setup) drives the web workbench in Chromium:
  - without `policy.json`, a student's `settings.json` applies and the AI command is offered (the
    control);
  - with pedagog's `policy.json` (as pedagog-org/recipes' workspace platform writes it, AI off),
    `telemetry.telemetryLevel` and `update.mode` show the policy values, are disabled and are
    marked "Managed by your organization" although the student's `settings.json` sets them
    otherwise; `chat.disableAIFeatures` is managed and on; the AI command is gone from the
    palette; the three terminal profile settings are managed, and a new terminal and a task
    start through the policy's profile, not the student's; and Help > About reports the same VS
    Code version.
- Screenshots are uploaded as the run's `pedagog-checks-screenshots` artifact.

Run them locally against a built release:

```sh
sudo mkdir -p /etc/vscode && sudo chown "$USER" /etc/vscode
cd test && CODE_SERVER_TEST_ENTRY=$PWD/../release ./node_modules/.bin/playwright test --config pedagog/playwright.config.ts
```

## Updating to a new upstream release

1. On a branch, merge the upstream tag with a merge commit: `git merge --no-ff v4.X.Y`.
2. Resolve `patches/series` by taking upstream's and appending `server-policy.diff`,
   `hide-ai-command.diff` and `terminal-policy.diff`. Take upstream's version of their patches.
3. Apply the series to the new `lib/vscode` (`quilt push -a`) and refresh our patches if they
   fail (`quilt refresh`).
4. Resolve `release.yaml` by keeping the differences its header lists.
5. Push the branch: `pedagog-checks` must pass. Then merge the branch into `main` with a merge
   commit.

## Releasing

1. Run the release from `main`:

   ```sh
   gh workflow run release.yaml --repo pedagog-org/code-server --ref main --field version=v4.X.Y-pedagog.N
   ```

2. The run leaves a draft release. Its notes name the commit, the run and the files' sha256s.
3. Check the debs: download both into a fresh folder, compare their sha256s, and read
   `usr/lib/code-server/lib/vscode/product.json` (VS Code) and `usr/lib/code-server/package.json`
   (code-server) from the arm64 deb's `data.tar.gz`, without running anything from it.
4. Publish at the built commit, then check the tag:

   ```sh
   gh release edit v4.X.Y-pedagog.N --repo pedagog-org/code-server --target <commit> --draft=false
   gh api repos/pedagog-org/code-server/commits/v4.X.Y-pedagog.N --jq .sha
   ```

   Publishing creates the tag at the target. Never move or reuse a tag; a rebuild is a new `-pedagog.N`.

5. Pin it in pedagog-org/recipes (`platforms/ubuntu-22/workspace.yaml`: the assets, tags, sha256s
   and `provides.vscode`). Merge that PR with a merge commit, then bump pedagog's `recipes`
   submodule.
