# Handoff: Orvyn obsidian + acid-lime workbench

You are picking up a finished, pushed redesign of the Orvyn dashboard. It is not deployed yet.

- Repo: `ZestSlash1/OrvynAI`
- Branch: `projectx/awesome-lovelace-j2m1hb`, head commit `71243bc`, one commit on top of `main` at `7e666ab`
- PR: https://github.com/ZestSlash1/OrvynAI/pull/7 (draft). The PR description and its comments explain every CI result.
- Start with `git fetch origin && git checkout projectx/awesome-lovelace-j2m1hb`
- Read `CLAUDE.md` at the repo root first. It sets the house rules: Let It Crash, no broad or silent catches, FastAPI raises `HTTPException`, tests never catch.

## What was built

### Backend: `ods/extensions/services/dashboard-api/routers/pixel.py`
The new code is appended from line ~2440. Nothing above that line changed.

- `GET /api/pixel/workspace/tree?project=`
  - Returns the nested tree: `{project, children, truncated, excluded}`.
  - File nodes are `{name, path, type:'file', size, ext, version}`.
  - Excludes `node_modules`, `.next`, `.git`, `__pycache__`, `.venv`, `.pytest_cache` and `.mypy_cache`. Skips symlinks. Capped at 20k entries.
- `GET /api/pixel/workspace/file?project=&path=`
  - Returns UTF-8 text up to 5 MB, and 413 above that.
  - Binary files come back as `binary: true, content: null`.
- `POST /api/pixel/workspace/file` with `{project, path, content, base_version?}`
  - Writes atomically: temp file in the same directory, then fsync, chmod `0o664` and `os.replace`.
  - Returns 409 if `base_version` doesn't match the file on disk.
  - Versions are the string `"{mtime_ns}-{size}"`. Keep them strings: `mtime_ns` exceeds JS safe integers.
- `GET /api/pixel/workspace/search?project=&q=`
  - Content search for the explorer. Queries are 2–200 chars.
  - Limits: files over 1 MB are skipped, the scan stops at 60 MB, and results stop at 300 matches.
- Path safety:
  - Paths go through the existing `_safe_upload_relpath`, then a resolve-and-containment check, which also blocks symlink escapes.
  - Project names must be direct child directories of the uploads root, matching `[A-Za-z0-9._ -]{1,80}`.
- Tests: `dashboard-api/tests/test_pixel_workspace_files.py`, 29 tests, all passing.

### nginx: `ods/extensions/services/dashboard/nginx.conf`
- One new location, `location ~ ^/api/pixel/workspace/(tree|file|search)$`.
- It sits behind `auth_request /_ods_dashboard_gate` with `client_max_body_size 12m`.
- It deliberately has no `add_header`: a location-level `add_header` would drop the server's security headers.

### Frontend: `ods/extensions/services/dashboard/src/`
- `styles/orvyn-theme.css` (imported in `main.jsx`)
  - Holds the palette tokens and remaps the existing `--theme-*` RGB-triplet variables, so every page is themed without per-page rewrites.
  - Also styles the composer dock, the send button, the palette and sign-in.
- `components/workbench/`:
  - `WorkbenchContext.jsx`: the provider. Holds mode (split / chat / code, Alt+1–3; code-only is never restored on load, so chat is always beside the code), whether the sidebar's Files section is unfolded, the mobile panes (Code / Chat), and global Ctrl+S. Also wraps the app in `MotionConfig reducedMotion="user"`.
  - `WorkbenchTopBar.jsx`: the 40px chrome (menus, ⌘K pill, mode switch, status pill).
  - `OrvynWorkbench.jsx`: the editor and chat panes and the chat resizer. The editor only takes room once a file is open; until then the chat has the whole stage. Hidden panes stay mounted with `inert`, so the chat's SSE stream survives mode switches.
  - `WorkbenchExplorer.jsx`: the "Files" section of the left sidebar (rendered by `App.jsx` through `Sidebar`'s `files` prop): project row, tree, search, Changes panel and a hover "…" menu. The sidebar itself (`Sidebar.jsx` + `styles/orvyn-sidebar.css`) is a single expanded text sidebar; collapsing hides it (storage key `orvyn-sidebar-collapsed.v2`). The active-file pill is `layoutId="active-file-pill"` (spring 420/32).
  - `WorkbenchEditor.jsx`, plus the lazy-loaded `CodeCanvas.jsx`: tabs, highlighted editor, diff and Markdown preview, conflict banners, toast.
  - `useWorkspace.js`: polls the tree every 3s during an Orvyn turn and every 15s when idle, and tracks change dots.
  - `useEditorTabs.js`: per-project tabs, save with `base_version`, conflict and disk-reload handling.
  - `highlight.js` (core highlight.js with 31 languages) and `FileIcon.jsx`.
  - `workbench.css`
- `lib/orvynWorkbench.js`: window CustomEvents for cross-tree signals, plus pure helpers (tree, diff, format, languages). Tests: `lib/orvynWorkbench.test.js`, 11 passing.
- `lib/workspaceUploader.js`: the folder/zip uploader (gzipped TAR batches and chunked large files), moved out of `PortalWorkspaceUpload.jsx` with no behaviour change.
- Small edits:
  - `App.jsx`: wraps the app in `WorkbenchProvider` and passes the chat into `OrvynWorkbench`.
  - `pages/Pixel.jsx`: only 3 small effects (composer insert, agent-activity publish, runtime publish).
  - `PixelCommandSearch.jsx`: workbench commands and file results appear only once the user types.
  - `ODSLogo.jsx`: the new wordmark.
- New deps: `framer-motion` (its own `motion` chunk in `vite.config.js`) and `highlight.js`.

## Do not break
- The chat stream contract, `POST /api/pixel/chat/stream`, with `chat_id`, `request_id`, `messages`, `history_snapshot` and `image_route` exactly as they are. Also `/chat/context`, `/chat/cancel` and `/status`.
- Auth via `_ods_dashboard_gate`.
- Workspace upload, upload-batch, project and download.
- User-profile and user-conversations sync.
- Image attachments.
- `PixelMascot.jsx` and `orvyn-orb.css`.
- The `/dashboard`, `/models`, `/extensions` and `/settings` routes.
- The backend CSRF middleware rejects any POST whose `Origin` doesn't match `Host`. nginx forwards `$http_host`, so keep it that way.
- The CSP allows only self-hosted fonts (`/fonts/*.woff2`); `style-src` does include `'unsafe-inline'`.
- The ESLint config doesn't declare `CompressionStream`, `Response` or `getComputedStyle`. Use `globalThis.` or `window.` for them.

## Verify
Run these from `ods/extensions/services/dashboard`:
```bash
npm ci && npm run lint && npm run build && npx vitest run
```
- Lint: 0 errors. Warnings are the repo's existing JSX no-unused-vars noise.
- Vitest: about 271 failures are expected, and they fail identically on `main`. The expected failures include `ODSLogo`, `PixelMascot`, `portalIdentity`, and `Pixel*` suites still looking for the old "Message Portal..." placeholder. Compare against `main`: there should be no new failures.

Run this from `ods/extensions/services/dashboard-api`:
```bash
pytest tests/test_pixel_workspace_files.py
```
- That file should pass, 29 tests.
- On the full `pytest tests`, 18 failures in `test_compose_policy_parity.py` and `test_remote_native_identity.py` are expected: they fail on `main` too.

## Still to do
1. **Deploy on the VPS** (zebi-sg-01). Run from `ods/` with the usual `COMPOSE_ARGS`:
   ```bash
   docker compose $COMPOSE_ARGS build dashboard dashboard-api
   docker compose $COMPOSE_ARGS up -d --no-deps dashboard dashboard-api
   ```
   Then, signed in, check:
   - `/api/pixel/workspace/tree?project=<name>`
   - `GET /api/pixel/workspace/file`
   - `POST /api/pixel/workspace/file`
   - `/api/pixel/status`
   - that https://aether.slatebase.dev returns 200.
2. **Security (needs the owner):** commit `7e666ab` on `main` committed what look like real credentials:
   - the `secret_key` in `ods/config/searxng/settings.yml:3`
   - the `api_key` in `ods/extensions/services/hermes/cli-config.yaml.template:68`

   Rotate both keys and replace them with placeholders or values read from `.env`. Then either rewrite history or add the gitleaks fingerprints to `.gitleaksignore`. This is what fails `Scan for secrets`.
3. **GitHub Actions billing:** 32 jobs on the PR never started ("recent account payments have failed or your spending limit needs to be increased"). Fix billing, then re-run them.
4. **CI failures that also fail on `main`** (not caused by this PR):
   - `saved-stack-policy (windows-latest)`
   - `integration-smoke` (version consistency)
   - `powershell-lint` (PSScriptAnalyzer checksum)
   - `suite` (9 contract scripts)
   - `api` (5 compose-policy tests)
   - `runtime` and `compaction-lock` (pixel-agent Node tests)
   - `retained-edge-restart` (needs the renamed `pixel-edge/compose.yaml.disabled`)
5. **Optional follow-ups:**
   - Watch bundle size: `index` and `Pixel` are about 335 KB each.
   - Consider a real formatter (Prettier) behind the Format button. Today it only pretty-prints JSON and trims whitespace.
