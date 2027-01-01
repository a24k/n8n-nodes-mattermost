# CLAUDE.md

This file provides guidance for Claude Code when working in this repository.

## Language Policy

All externally visible content must be written in **English**:
- Commit messages
- Pull request titles and descriptions
- Draft and requirements documents under `docs/`

Conversation with the user may be in any language.

## Project Overview

`@a24k/n8n-nodes-mattermost` is an n8n community node that extends the official Mattermost node with support for file attachments, message attachments (rich posts) and approval buttons.

## Docs Structure

```
docs/
  requirements.md       # Living spec: current confirmed specification
  drafts/
    YYYYMMDD-<story>.md # One file per story; deleted after merging into requirements.md
```

**Always work from the draft file specified at the start of a session.**
Do not reference other draft files unless explicitly instructed.
When a story is complete, its content is merged into `requirements.md` and the draft file is deleted.

## Commands

```bash
# Install dependencies
bun install

# Build (compiles TypeScript to dist/ via tsc)
bun run build

# Lint
bun run lint
bun run lint:fix

# Test
bun test
```

## Architecture

```
src/
  nodes/
    Mattermost/
      Mattermost.node.ts      # Main node definition and the Post Message operation
      sendAndWait.ts          # Send and Wait for Response operation
      helpers.ts              # Shared by both operations
      Mattermost.node.json    # Node icon metadata
dist/                         # Compiled output (generated, do not edit)
docs/
  requirements.md
  drafts/
```

No credentials source file is needed. The node references the existing `mattermostApi`
credential type provided by `n8n-nodes-base` directly in its node description.

## Key Implementation Rules

### Credential
Reuse the existing `mattermostApi` credential type from `n8n-nodes-base`. Do not define a new credential type.

The credential exposes these fields (exact names as defined in n8n-nodes-base):
- `baseUrl` — server base URL (note: lowercase `u`, no trailing slash guarantee)
- `accessToken` — bearer token
- `allowUnauthorizedCerts` — boolean, skip SSL validation

When constructing API URLs, strip any trailing slash: `` `${baseUrl.replace(/\/$/, '')}/api/v4/...` ``

### API
Use Mattermost API v4 only.

**File upload** — `POST /api/v4/files?channel_id=<id>`
- Content-Type: `multipart/form-data`
- Form field name for the file binary: **`files`** (plural)
- `channel_id` is passed as a **query parameter** (not a form field)
- Response: `{ file_infos: [{ id: "<file_id>", ... }], client_ids: [...] }`
- Extract the uploaded file ID from `file_infos[0].id`

**Create post** — `POST /api/v4/posts`
- Body: `{ channel_id, message, file_ids, root_id, props: { attachments } }`
- All fields except `channel_id` are optional

**Edit post** — `PUT /api/v4/posts/{post_id}/patch`
- `props` is replaced as a whole; if it is omitted, the old attachments stay. Mattermost itself keeps `from_bot` and similar markers.
- Omitting `file_ids` keeps the files
- A file belongs to one post: Mattermost drops a file ID that is already attached to another post

**List channels** — `GET /api/v4/users/me/channels` (used by `listSearch`)
- Returns all channels of the user at once; there is no paging

**Preferences API (Thread Group Key backing store)**
- Look up: `GET /api/v4/users/me/preferences/{category}/name/{name}`
  - Returns the preference object `{ user_id, category, name, value }` on hit
  - Returns HTTP **400** with `id: "app.preference.get.app_error"` when not found (NOT 404 or 200+`[]`)
- Store: `PUT /api/v4/users/me/preferences` — body is an array of preference objects
  - `user_id` in each object **must be the bot's real user ID** (fetch via `GET /api/v4/users/me`); the literal `"me"` fails `IsValidId()` and causes a silent 400
- Category: `n8n_nodes_mattermost_threadmap`
- Name: SHA-256(`"${effectiveChannelId}:${threadGroupKey}"`) → first 20 bytes → lowercase base32 (RFC 4648) → 32 chars
  - Alphabet `[a-z2-7]` satisfies Mattermost's `preference_name` regex; base64url (uppercase) does not

### Channel Parameters
`channelId` and `testChannelId` are `resourceLocator` fields that were strings before 0.7.0. Always read them with `toChannelId()`, and do not raise `typeVersion` for them: n8n drops a saved string when a node is switched to a new version.

### Operations
`operation` defaults to `post`; read it with that fallback, because nodes saved before 0.10.0 do not have it. Limit new Post Message parameters to `operation: ["post"]` with `displayOptions`: n8n copies all others into the human review node that it generates from `sendAndWait`.

In `webhook()`, return `{ noWebhookResponse: true }` without `workflowData` to keep waiting. When the wait time is over, n8n passes the input through without running the node.

### File Upload Flow
1. For each file item, read n8n binary data:
   - `const binaryMeta = this.helpers.assertBinaryData(itemIndex, binaryPropertyName)` → filename, mimeType
   - `const buffer = await this.helpers.getBinaryDataBuffer(itemIndex, binaryPropertyName)` → Buffer
2. Upload all files in parallel via `Promise.allSettled`, so that the IDs of the uploaded files are known even if one fails; each upload uses form field name `files`
3. Collect `file_infos[0].id` from each upload response
4. Make a single post with all collected `file_id`s

If the post fails after successful uploads, the error output must include `uploaded_file_ids` so downstream nodes can handle cleanup.

> **Note on orphaned files**: Mattermost does not provide a public API to delete orphaned files (files with no associated post). The node surfaces `uploaded_file_ids` in the error output so that operators can handle this at the infrastructure level if needed.

### No Runtime Dependencies
Do not add any runtime dependencies (`dependencies` in `package.json`). All logic must be implemented using Node.js built-ins and the n8n framework only. This is required for npm Verified node eligibility.

### continueOnFail
Always wrap execution in a try/catch and respect `this.continueOnFail()`.

### AI Agent Support
Set `usableAsTool: true` in the node description.

## package.json Requirements

```json
{
  "name": "@a24k/n8n-nodes-mattermost",
  "keywords": ["n8n-community-node-package"],
  "n8n": {
    "n8nNodesApiVersion": 1,
    "nodes": ["dist/nodes/Mattermost/Mattermost.node.js"]
  }
}
```

No `credentials` entry is needed because `mattermostApi` is defined in `n8n-nodes-base`,
not in this package. Only list credentials that this package itself defines.

## Publishing

Merging a pull request that raises `version` in `package.json` publishes it.
`.github/workflows/cd-npm.yml` tests the package, publishes it to npm, waits until npm has scanned
and serves it, then creates the git tag and the GitHub release with generated notes. n8n offers the
update right away, but can install it only once the release exists. A merge that leaves the version
alone publishes nothing.

- The pull request of a fix or a feature may raise the version itself. To ship several changes
  together, raise it only in the last one.
- The package has no runtime dependencies, so a pull request that only updates dependencies does
  not raise the version: users would get the same package.
- Everything on `main` ships with the release, and npm does not accept the same version twice, so
  the merge is the last check.
- If a run fails, re-run it from the Actions tab.
- Do not rename `cd-npm.yml`: npm trusts it by its file name.
- Do not publish under another tag and move `latest` afterwards: npm then shows no README.
- Jobs with `id-token: write` can publish, so they do not install, test or build anything.
- Do not create tags or releases by hand: a version that has a tag is not published.

## Creating GitHub PRs (Claude Code on the web environment)

`gh` is not available in this environment, but `GITHUB_TOKEN` is set.
Use curl to call the GitHub API directly:

```bash
curl -s -X POST "https://api.github.com/repos/a24k/n8n-nodes-mattermost/pulls" \
  -H "Authorization: Bearer $GITHUB_TOKEN" \
  -H "Accept: application/vnd.github.v3+json" \
  -H "Content-Type: application/json" \
  -d "$(jq -n \
    --arg title "PR title" \
    --arg head "branch-name" \
    --arg base "main" \
    --arg body "PR body" \
    '{title: $title, head: $head, base: $base, body: $body}')" \
  | python3 -c "import sys,json; d=json.load(sys.stdin); print(d.get('html_url') or d.get('message'))"
```
