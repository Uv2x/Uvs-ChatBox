# Releasing a new version

Uv's Chat Box updates itself from **GitHub Releases** on
[github.com/Uv2x/Uvs-ChatBox](https://github.com/Uv2x/Uvs-ChatBox/releases).

Every installed copy checks 20 seconds after launch and then every 4 hours.
When a newer release exists, a banner offers **Download → Restart to update**.
The install has no window; the app closes and opens again by itself. If you skip
the restart, the update installs the next time you quit. If a quiet install
fails, the next start says so and offers the normal installer.

## How it works

- `package.json` → `build.publish` names the repo (`Uv2x/Uvs-ChatBox`).
  electron-builder bakes that into `resources/app-update.yml` inside every
  installer it builds.
- Each release carries a small `latest.yml` that lists the newest version, the
  installer's file name, and its SHA-512. The app reads that file, compares
  versions, and verifies the download before installing.
- The repo must be **public**. A private repo would need a token inside the
  app, and that token would ship to everyone who installs it.

## Shipping an update

### 1. Bump the version

Every release needs a **higher** version than the last one. Pick one:

```powershell
npm version patch --no-git-tag-version   # 1.1.0 → 1.1.1  (bug fixes)
npm version minor --no-git-tag-version   # 1.1.0 → 1.2.0  (new features)
```

Then add the release notes to the top of `CHANGELOG` in
`src/shared/changelog.ts` (same version number, today's date, one short line
per change). Users see them once in the **What's new** window after updating,
and `npm test` fails if the new version has no notes.

### 2. Test, then build the installer

```powershell
npm test
npm run package
```

If any test fails, fix it before releasing.

This creates three files in `release/` that matter:

| File                                    | What it is                                |
| --------------------------------------- | ----------------------------------------- |
| `Uvs-Chat-Box-Setup-X.Y.Z.exe`          | the installer                             |
| `Uvs-Chat-Box-Setup-X.Y.Z.exe.blockmap` | lets updates download only what changed   |
| `latest.yml`                            | tells installed apps a new version exists |

### 3. Publish on GitHub

1. Go to **github.com/Uv2x/Uvs-ChatBox → Releases → Draft a new release**.
2. **Choose a tag**: type `vX.Y.Z` (e.g. `v1.2.0`) and click _Create new tag_.
3. Title it the same, and write what changed.
4. Drag in **all three files** from step 2. `latest.yml` is the one that makes
   auto-update work, so don't skip it.
5. Leave _Set as a pre-release_ **unticked**, then click **Publish release**.

Within 4 hours every running copy shows the update banner. Restarting the app
makes it show sooner.

### Faster: publish with the GitHub CLI

`gh` is installed and signed in as Uv2x, so after step 2 one command does all
of step 3 (replace `1.2.0` with your version, and write what changed):

```powershell
gh release create v1.2.0 --title "Uv's Chat Box 1.2.0" --notes "What changed..." release/Uvs-Chat-Box-Setup-1.2.0.exe release/Uvs-Chat-Box-Setup-1.2.0.exe.blockmap release/latest.yml
```

Push your code first (`git push`) so the tag points at the code you built.

### Optional: one command instead of steps 2–3

If you have a GitHub token, `npm run release` builds and uploads everything
itself. Create a fine-grained token at _GitHub → Settings → Developer settings →
Personal access tokens_, limited to this repo with **Contents: Read and write**.
Then put it **only in your own terminal** for that session:

```powershell
$env:GH_TOKEN = "github_pat_..."
npm run release
```

Never commit the token, paste it into the app, or share it.

## Rules that break updates if ignored

- **Never reuse a version number.** Installed apps only update to a _higher_
  version.
- **Don't rename the files.** `latest.yml` points at the installer by its exact
  name.
- **Drafts and pre-releases are invisible** to the updater. Publish it.
- **Keep the repo public** (see above).

## Checking it worked

Open the app → **🩺 System Check** → _App updates_ row:

| Shows                              | Meaning                                    |
| ---------------------------------- | ------------------------------------------ |
| Up to date                         | the feed works and you have the newest     |
| vX.Y.Z is available                | the update banner should be showing        |
| No release published on GitHub yet | no _published_ release with a `latest.yml` |
| Can't reach GitHub                 | internet / firewall problem                |
| Not set up for this build          | a dev build, or one built before 1.1.0     |

**Settings → Updates** shows the same state, with _Check now_.

## First install

Copies built before **1.1.0** have no update feed, so they can't find updates.
Install 1.1.0 (or newer) once by hand from the Releases page. Every release
after that arrives on its own.
