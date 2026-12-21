# Releasing pedagog's code-server

How to bring the fork up to an upstream release, cut `v4.X.Y-pedagog.N`, audit it and hand it to pedagog. What the
fork changes, and why, is in [docs/pedagog.md](docs/pedagog.md).

- Never move or reuse a tag. A rebuild after publishing is the next `-pedagog.N`.
- Merge with merge commits only, here and in pedagog-org/recipes.

## 1. Pick the upstream tag

1. List upstream's releases:

   ```sh
   gh release list -R coder/code-server --limit 10
   ```

2. Name the fork's release `v<upstream>-pedagog.N`: upstream `v4.151.0` becomes `v4.151.0-pedagog.1`. Raise `N` for
   each rebuild of the same upstream tag.
3. Read the VS Code version the tag bundles (`lib/vscode` is a submodule of microsoft/vscode):

   ```sh
   c=$(git ls-tree v4.151.0 lib/vscode | awk '{print $3}')
   gh api "repos/microsoft/vscode/contents/package.json?ref=$c" --jq .content | base64 -d | jq -r .version   # 1.151.0
   ```

   In a build or a deb, the same version is `lib/vscode/product.json`'s `version`, and `code-server --version` prints
   `4.151.0-pedagog.1 <commit> with Code 1.151.0`.

## 2. Merge upstream on a branch

1. Merge the tag:

   ```sh
   git remote add upstream https://github.com/coder/code-server.git   # once
   git fetch upstream --tags
   git checkout -b feat/upstream-v4.X.Y origin/main
   git merge --no-ff v4.X.Y
   ```

2. Resolve the conflicts:
   - `patches/series`: take upstream's, then append ours, in this order:

     ```sh
     git checkout --theirs patches/series
     printf '%s\n' server-policy.diff hide-ai-command.diff terminal-policy.diff >> patches/series
     ```

   - Upstream's patches (e.g. `app-name.diff`): `git checkout --theirs patches/<name>.diff`.
   - `.github/workflows/publish.yaml` (modify/delete): keep the deletion, `git rm .github/workflows/publish.yaml`.
   - `.github/workflows/release.yaml`: take upstream's, then reapply the differences its header lists. Before the
     merge, `git diff v<previous upstream> origin/main -- .github/workflows/release.yaml` shows them.

3. Apply the series to the new VS Code, and port our patches that fail:

   ```sh
   git submodule update --init lib/vscode
   quilt push -a
   # fix the failing patch, then:
   quilt refresh
   quilt pop -a
   ```

   - `server-policy.diff`: wire `policy.json` in `web.main.ts` the way `desktop.main.ts` wires the machine policy file.
     If that needs a design decision, stop and ask.
   - `hide-ai-command.diff` and `terminal-policy.diff` usually need only a refresh. If upstream adds policies for the
     terminal settings, drop ours.

4. Push the branch, open a PR, and wait for the checks (step 3). Then merge it:

   ```sh
   gh pr merge <n> -R pedagog-org/code-server --merge
   ```

## 3. Check it

### pedagog-checks: every failure blocks

`.github/workflows/pedagog-checks.yaml` runs on every push and in every release build.

| Check                                                                  | A failure means                                                                                                          |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Audit: `pnpm audit --prod --audit-level high` (`npm audit --omit=dev`) | A critical or high advisory in a production dependency. Look for a later upstream tag that fixes it, or stop and report. |
| Version: `--version` reports `lib/vscode/product.json`'s version       | The build bundles a different VS Code than the source: the submodule or the build is wrong.                              |
| Control: no `policy.json`                                              | The test setup is broken. The policy results mean nothing until it passes.                                               |
| Policies: telemetry and update managed                                 | `policy.json` doesn't reach the workbench: `server-policy.diff` broke.                                                   |
| AI gate: `chat.disableAIFeatures` managed, AI command hidden           | `server-policy.diff` (the policy) or `hide-ai-command.diff` (the command) broke.                                         |
| Terminal profiles: managed; terminal and task start the policy's shell | `terminal-policy.diff` broke, or upstream moved the settings.                                                            |
| About: Help > About shows the VS Code version                          | As for Version.                                                                                                          |

- Screenshots of failures: `gh run download <run> -R pedagog-org/code-server -n pedagog-checks-screenshots` (in a
  release run, `pedagog-checks-screenshots-release`).
- Run them locally: see "Checks" in [docs/pedagog.md](docs/pedagog.md).
- Upstream's Build workflow (unit, e2e, lint) must pass too.

### CodeQL and Trivy: block only what's ours or reachable

1. List the open alerts (for a PR, add `&ref=refs/pull/<n>/merge`):

   ```sh
   gh api "repos/pedagog-org/code-server/code-scanning/alerts?state=open&per_page=100" \
     --jq '.[] | "\(.tool.name) \(.rule.id) \(.rule.security_severity_level // .rule.severity) \(.most_recent_instance.location.path):\(.most_recent_instance.location.start_line)"'
   ```

2. Tell upstream's alerts from ours:
   - `git diff v4.X.Y origin/main -- src/` is empty, so every alert in `src/` is upstream's code.
   - An alert in what the fork adds (`patches/`, `.github/workflows/`, `test/pedagog/`) is ours.
   - "Trivy Nightly Docker Scan" scans upstream's `codercom/code-server:latest` image, not our debs. Check a finding's
     package against the deb (step 4): `tar -tzf data.tar.gz | grep <package>`. fixuid, for one, is only in the image.
3. Decide:
   - **Block:** any alert in our code; a critical or high in a package the deb ships that is reachable as pedagog runs
     code-server (no `--proxy-domain`, behind Traefik's auth, `policy.json` applied).
   - **Record** the rest in the PR and the ticket, each with why it's unreachable. From 4.151: CodeQL's request forgery
     in `domainProxy.ts` (needs `--proxy-domain`); node-tar 7.5.24 (high) in `lib/vscode/node_modules`, used by the
     Copilot agent host.
   - The audit covers the root dependencies only. Only Trivy's image scan sees `lib/vscode`'s.

### Not relevant

- "Test installer on macOS" tests `install.sh` on macOS. Pedagog doesn't install there, and the fork has no macOS
  runner, so it's cancelled. Ignore it.

## 4. Draft and publish

1. Run the release from `main`. Build the Linux targets only: pedagog uses the debs, and a darwin target cancelled for
   lack of a runner stops the draft.

   ```sh
   gh workflow run release.yaml -R pedagog-org/code-server --ref main \
     --field version=v4.X.Y-pedagog.N --field targets=linux-x64,linux-arm64
   gh run list -R pedagog-org/code-server --workflow release.yaml --limit 1 --json databaseId,headSha,status,conclusion
   ```

2. The draft job runs only after pedagog-checks passes. Read the draft's target and the files' digests:

   ```sh
   gh release view v4.X.Y-pedagog.N -R pedagog-org/code-server --json isDraft,targetCommitish,assets \
     --jq '"draft=\(.isDraft) target=\(.targetCommitish)", (.assets[] | "\(.name) \(.digest)")'
   ```

3. Check the debs in a fresh folder, without running anything from them:

   ```sh
   D=$(mktemp -d) && cd "$D"
   gh release download v4.X.Y-pedagog.N -R pedagog-org/code-server -p 'code-server_*_amd64.deb' -p 'code-server_*_arm64.deb'
   shasum -a 256 *.deb   # must match the digests
   ar x code-server_*_arm64.deb data.tar.gz
   tar -xzf data.tar.gz ./usr/lib/code-server/lib/vscode/product.json ./usr/lib/code-server/package.json
   jq -r '"vscode=\(.version) codeServerVersion=\(.codeServerVersion) commit=\(.commit)"' usr/lib/code-server/lib/vscode/product.json
   jq -r .version usr/lib/code-server/package.json
   ```

   Expect the VS Code version from step 1, the release's version, and the draft's target as `commit`. Repeat for amd64,
   then delete the folder.

4. Publish at the built commit, checking the tag before and after:

   ```sh
   gh api repos/pedagog-org/code-server/git/ref/tags/v4.X.Y-pedagog.N   # before: 404, no tag yet
   gh release edit v4.X.Y-pedagog.N -R pedagog-org/code-server --target <built sha> --draft=false
   gh api repos/pedagog-org/code-server/commits/v4.X.Y-pedagog.N --jq .sha   # after: <built sha>
   ```

   Publishing creates the tag at `--target`. Without it, the tag lands on `main`'s head, which may not be what was
   built (pedagog-org/pedagog#195). If the tag is wrong, don't move it: release the next `-pedagog.N`.

## 5. Downstream

1. In pedagog-org/recipes, on a branch, edit `platforms/ubuntu-22/workspace.yaml`: both assets and their `tag`, the
   sha256s from step 4, `provides: { vscode: "1.X.0" }`, the comment line and `CS_VER`.
2. Validate with hammer built from pedagog:

   ```sh
   cargo build -p hammer   # in pedagog
   H=<pedagog>/target/debug/hammer
   for e in examples/*/assignment.yml; do $H plan -a "$e" -r . >/dev/null && echo "$e ok"; done   # in recipes
   $H plan --os ubuntu-22 -r . >/dev/null && echo "ubuntu-22 ok"
   ```

3. Audit the locks against the new VS Code before switching. Planned, not built yet (step 9 of pedagog's
   `docs/plans/2026-12-19-packages-and-registries.md`):

   ```sh
   hammer recipes audit --against <recipes commit>   # or --vscode 1.X.0; --build adds trial builds
   ```

   Until it exists, say in the recipes PR that the locks weren't audited.

4. Merge the recipes PR with a merge commit, never a squash: pedagog's submodule pins its commits.

   ```sh
   gh pr merge <n> -R pedagog-org/recipes --merge
   ```

5. In pedagog, on a branch, bump the `recipes` pointer and open a PR:

   ```sh
   git -C recipes fetch origin && git -C recipes checkout <recipes merge commit>
   git add recipes && git commit -m "chore: bump recipes for code-server v4.X.Y-pedagog.N"
   ```

## 6. Clean up

1. Delete superseded drafts. Check each is a draft, and never delete a tag (no `--cleanup-tag`):

   ```sh
   gh release view <tag> -R pedagog-org/code-server --json isDraft --jq .isDraft   # true
   gh release delete <tag> -R pedagog-org/code-server --yes
   ```

2. Comment on the ticket: the release, built sha, sha256s, each check's result and the recorded alerts. Close it when
   pedagog's pointer bump merges.

## 7. Roll back

1. In pedagog-org/recipes, revert the pin and merge that with a merge commit:

   ```sh
   git revert -m 1 <recipes merge commit>
   ```

2. Bump pedagog's `recipes` pointer to the revert (step 5.5).
3. Leave the release and its tag published. A fixed build is the next `-pedagog.N`.
