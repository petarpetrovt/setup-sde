---
name: add-sde-version
description: Add support for the latest Intel SDE (Software Development Emulator) release to this setup-sde action. Finds the newest version on Intel's download page, downloads and verifies the Linux and Windows tarballs, commits them to binaries/ via Git LFS, and updates index.ts, action.yml, the CI matrix, README and CLAUDE.md, then rebuilds dist/. Use when the user asks to add, bump, update to, or support a new/latest SDE version.
---

# Add the latest Intel SDE version

Source of truth: https://www.intel.com/content/www/us/en/download/684897/intel-software-development-emulator.html

## 1. Find the latest release

Fetch the download page (WebFetch, or the `web-fetch` agent if there is no WebFetch tool). Ask for:

- The **"Latest"** version and its release date.
- The exact download URLs of the `-lin.tar.xz` and `-win.tar.xz` files. They have the form
  `https://downloadmirror.intel.com/<id>/sde-external-<version>-<date>-<lin|win>.tar.xz`.
- The **SHA512** checksums. Intel lists only SHA512, and the **file-name headings sit one row off from the hashes**. The block headed `...-lin.tar` (size "XZ ~40 MB", link to the `.tar.xz`) holds the **tarball's** hash. The block headed `...-lin.tar.xz` (size "SIG ~10 KB", link to `.tar.xz.sig`) holds the **signature file's** hash. Pair each hash with the download link in its block, not with the heading. Ask the fetcher to quote heading, hash, size and link for every block. If a tarball doesn't match, download the `.sig` files and hash them too, to confirm which hash belongs to which file.

Take the version and date **from the file names, not the page heading**. The heading can say `10.17` and be dated `December 10` while the file is `sde-external-10.17.0-2026-12-02-lin.tar.xz`. This action builds the file name as `sde-external-${version}-${date}-${platform}.tar.xz`, so:

- `version` = the full version in the file name (e.g. `10.17.0`)
- `date` = the date in the file name (e.g. `2026-12-02`)

If that version is already a key in the `releases` map in [index.ts](../../../index.ts), report that the action is already up to date and stop.

## 2. Download and verify

Download into a new, empty directory in the scratchpad, not the repo, then check each file against Intel's SHA512 before doing anything else:

```bash
curl -fL -o "$DIR/<file>-lin.tar.xz" "<lin url>"
curl -fL -o "$DIR/<file>-win.tar.xz" "<win url>"
sha512sum "$DIR"/*.tar.xz   # must match the page exactly (case-insensitive)
```

If a SHA512 does not match, stop and report it. Do not continue.

Then compute the **SHA256** of each file. `index.ts` stores SHA256 in **uppercase hex** (see `computeSha256`):

```bash
sha256sum "$DIR"/*.tar.xz | awk '{print toupper($1), $2}'
```

## 3. Add the binaries (Git LFS)

`.gitattributes` already routes `binaries/*` through LFS. Copy both files into [binaries/](../../../binaries/) with their exact original file names. Then run `git lfs install` if needed, `git add binaries/<files>`, and confirm with `git lfs status` that they are staged as LFS pointers, not regular blobs.

Do not delete older binaries: every version in `releases` must stay downloadable.

## 4. Update the code and docs

Mirror what commit dfe773d ("Add support for Intel SDE 10.13.1") did:

1. **[index.ts](../../../index.ts)**
   - Add the new entry at the **top** of `releases` (newest first): `date` plus the uppercase SHA256 for `lin` and `win`.
   - Set `defaultSdeVersion` to the new version.
2. **[action.yml](../../../action.yml)**: in `sdeVersion`, set `defaultValue` to the new version and put it first in the `examples:` list in `description`.
3. **[.github/workflows/build.yml](../../../.github/workflows/build.yml)**: put the new version first in `matrix.version`.
4. **[README.md](../../../README.md)**: update the `sdeVersion: ... # possible values: X (default), ...` line.
5. **[CLAUDE.md](../../../CLAUDE.md)**: update any example that names the old default version, if there is one.
6. **Major version / SECURITY.md**: adding an SDE version does not need a major bump. If the user asks for one, bump `package.json` `version`, the `@vX.0` tag in the README examples and the supported-versions table in [SECURITY.md](../../../SECURITY.md) together (see the Security policy in CLAUDE.md). Otherwise leave all three alone.

## 5. Build and test

```bash
npm install            # only if node_modules is missing
npm run build          # regenerates dist/index.js — required, action.yml runs dist/
```

Local smoke test. This downloads from the `binaries` GitHub Release, which only gets the new files after a push to `main`. Before then it is expected to fail with a 404, so say so rather than treating it as a bug:

```bash
INPUT_ENVIRONMENTVARIABLENAME=SDE_PATH INPUT_SDEVERSION=<new version> npm run start
npm run test SDE_PATH
```

As a fallback check before the release exists, extract the downloaded tarball for the current platform from the scratchpad and run `sde -version` (`sde.exe` on Windows) from it.

## 6. Hand back

Summarise for the user: the version and date added, both SHA256 values, which files changed, and the test results. Include the expected 404 if the binaries have not been published yet.

Do not commit or push unless the user asks. If they do, use a branch (not `main`) and a message like `Add support for Intel SDE <version>`. The large LFS upload happens on push.
