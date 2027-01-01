# Requirements

This document reflects the current confirmed specification.
It is updated incrementally as draft stories are completed and merged.

---

## Package

| Item | Value |
|------|-------|
| Package name | `@a24k/n8n-nodes-mattermost` |
| Display name | `Mattermost @a24k` |
| npm keyword | `n8n-community-node-package` |
| Target n8n version | 1.x and above |
| Runtime dependencies | None (required for npm Verified node eligibility) |

---

## Operation: Post Message

The default operation (`operation: post`). It covers plain posts, file-attached posts, and rich attachment posts.

### Parameters

#### Top-level

UI order: Channel → Message → Root Post ID → Files → Attachments.

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| Credential | `mattermostApi` | ✅ | Reuses the credential type from `n8n-nodes-base` |
| Channel (`channelId`) | `resourceLocator` | ✅ | Target channel (see below) |
| Message | `string` | — | Post body (Markdown supported) |
| Root Post ID | `string` | — | Parent post ID for thread replies |
| Files | `string` | — | Comma-separated binary property names (see below) |
| Attachments | `fixedCollection` | — | Rich message attachments (see below) |

#### Channel

**Channel** and **Channel for Test Run** are `resourceLocator` fields with the modes `list` (default) and `id`.

- The list has the public and private channels that the account of the credential has joined, sorted by display name. Direct and group messages are left out, because they have no usable display name; their IDs work in `id` mode.
- When the channels belong to more than one team, the team name is added: `Town Square (My Team)`.
- The search ignores case and matches the shown name and the name in the channel URL.
- Before 0.7.0 both fields were strings. The node still accepts a plain string, and `typeVersion` stays 1: with a new version, n8n would drop the saved string when a node is switched to it.
- An empty Channel for Test Run counts as not set.

#### Files

A single `string` field. Enter binary property names separated by commas (e.g. `data, image, report`). Max 10 entries (combined with any entries from `extraBodyFields.files`).

Each name refers to an n8n binary data property on the current item. Files are uploaded via `POST /api/v4/files`; a single `POST /api/v4/posts` call is made after all `file_id`s are collected.

Upload mode is controlled by the **Advanced Options → Upload Files Sequentially** toggle:
- Default (`false`): all uploads are issued concurrently (faster, order not guaranteed). If one fails, the node still waits for the others, so that the IDs of all uploaded files can be reported.
- Sequential (`true`): files are uploaded one at a time in the listed order (UI `files` entries preceded by any `extraBodyFields.files` entries), preserving display order in Mattermost.

When the filename in the binary metadata has no extension, one is appended based on the MIME type (`image/jpeg→jpg`, `image/svg+xml→svg`, `text/plain→txt`; other types use the MIME subtype). `application/octet-stream` is left unchanged.

#### Attachments

`fixedCollection` with `multipleValues: true`. Each attachment:

**Primary (always visible)**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| Fallback | `string` | ✅ | Plain-text fallback for notifications and unsupported clients |
| Color | `string` | — | Left border color (`#hex` or `good` / `warning` / `danger`). Labeled *(optional)* in UI. |
| Text | `string` | — | Attachment body (Markdown and @mention supported). Labeled *(optional)* in UI. |

**Attachment Options (collapsed `collection`)**

| Field | API key | Description |
|-------|---------|-------------|
| Pretext | `pretext` | Text above the attachment (@mention supported) |
| Title | `title` | Title text |
| Title Link | `title_link` | URL for the title |
| Author Name | `author_name` | Author display name |
| Author Link | `author_link` | URL for the author name |
| Author Icon | `author_icon` | Author icon URL (16×16px) |
| Image URL | `image_url` | Image below the body (max 400×300px) |
| Thumb URL | `thumb_url` | Thumbnail on the right (75×75px) |
| Footer | `footer` | Footer text |
| Footer Icon | `footer_icon` | Footer icon URL |

**Fields (nested `fixedCollection`, `multipleValues: true`)**

| Field | Type | Description |
|-------|------|-------------|
| Title | `string` | Column title |
| Value | `string` | Column value (Markdown and @mention supported) |
| Short | `boolean` | If `true`, renders side-by-side with adjacent fields |

#### Advanced Options (collection)

Added after `Attachments`.

| Option | Name | Type | Default | Description |
|--------|------|------|---------|-------------|
| Execution Link | `executionLink` | `options` | `end` | Adds a line that links to the n8n execution. `end`: at the end of the message; `afterFirstLine`: below its first line. No line is added unless the option is added. |
| Extra Body Fields | `extraBodyFields` | `json` | `{}` | JSON object merged into the Mattermost post body. Use to set API fields not exposed in the UI (e.g. `metadata.priority`, custom `props` keys). |
| Silent Post | `silentPost` | `boolean` | `false` | Posts without notifications, unread badges or the "New Messages" line. |
| Thread Group Key | `threadGroupKey` | `string` | `""` | Logical identifier for a thread group. Posts with the same Thread Group Key and Channel are automatically linked as a Mattermost thread. Ignored if Root Post ID is also set. |
| Channel for Test Run | `testChannelId` | `resourceLocator` | empty | When set, posts are sent to this channel instead of Channel during test runs (manual executions from the editor). Useful for routing test runs to a sandbox channel without modifying the main Channel. Corresponds to `$execution.mode === "test"` in n8n expressions. |
| Update Root Post | `updateRootPost` | `boolean` | `false` | In a Thread Group Key thread, keeps the latest content in the root post and all of the history in the replies. |
| Root Post Message | `rootPostMessage` | `string` | `""` | Message of the root post, if it should differ from the reply. Shown only when Update Root Post is on. |
| Root Post Attachments | `rootPostAttachments` | `fixedCollection` | `{}` | Attachments of the root post, with the same fields as Attachments. Shown only when Update Root Post is on. |
| Upload Files Sequentially | `uploadFilesSequentially` | `boolean` | `false` | When enabled, files are uploaded one at a time in the listed order. Use to control display order. Parallel upload (default) is faster but does not guarantee order. |

**Execution Link rules:**

- Line format: `` [<workflow name>](<instance URL>/workflow/<workflow ID>/executions/<execution ID>) `<mode>` ``. The mode is `test` for manual executions and `production` otherwise, as in `$execution.mode`. `\`, `[` and `]` in the name are escaped.
- The instance URL comes from `getInstanceBaseUrl()`.
- The line is added to the final message, after the Extra Body Fields merge. If the message is empty, the line becomes the message.
- `end` puts a blank line before it, so that it does not become part of a list or quote that ends the message.
- Within one run of the node, only the first post to each thread gets the line. A root post and its replies count as one thread. Posts outside a thread each get it.

**Silent Post rules:**

- Sent as the query parameter `silent=true` of the create-post request, not as a body field: Mattermost removes `silent_notification` from the `props` of a request. Without the option, the request is unchanged.
- Applies to every post that the item creates, including a new root post and its first reply. Editing the root post never notifies, so the edit request is unchanged.
- Requires Mattermost 11.10 or later and the token of a bot account. Older servers ignore the parameter. For other accounts Mattermost returns 403, and the item fails like any other rejected post.

**Update Root Post rules:**

- Applies only to threads from **Thread Group Key**. It does nothing when Root Post ID is set.
- **Root content**: if Root Post Message or Root Post Attachments is set, the root gets only those two, and nothing is filled in from the reply. If both are empty, it gets the final `message` and `props.attachments` of the reply, after the Extra Body Fields merge. An expression that returns an empty value counts as empty.
- **New thread** (including one that replaces a stale root): two posts are created, first the root with the root content and then the first reply, because later updates overwrite the root. The mapping is saved in between.
  - Files are attached only to the reply: Mattermost attaches a file to a single post.
  - If the reply fails, the item fails like any other reply. The root and the mapping exist, so a retry adds the missing reply instead of a second root.
  - Without own root content, a post with neither a message nor attachments (files only) is not repeated: later updates do not remove the files of the root.
  - With own root content, no separate root is created when the reply would be empty: Mattermost refuses an empty reply, which would leave the root alone.
  - A post with `root_id` from Extra Body Fields is not a root and is not repeated.
  - An @mention that is in both posts notifies twice.
- **Existing thread**: the reply is created first, then the root is edited. Mattermost does not notify for the edit, so only an @mention in the reply notifies.
- Other keys in the `props` of Extra Body Fields go to both the root and the reply. `props` is sent even when empty, because Mattermost would keep the old attachments otherwise. Files and other body fields of the root are not changed.
- A reply with neither a message nor attachments (files only) does not change the root, unless the root has its own content.
- With **Execution Link**, the root gets the line on every update, even when the reply does not, because the update replaces the whole message. For the same reason, the line in a new root does not count as the link of the thread: the first reply gets it too.
- When several items go to the same thread, each reply updates the root, so the last one remains.
- If the edit fails, the item still succeeds, because the reply exists and a retry would repeat it. The reason is in `root_update_error`.

**Extra Body Fields merge rules:**

The final post body is built in two passes.

*Pass 1 — Extra Body Fields as base:* Start with the parsed JSON object; arbitrary keys are forwarded to the API as-is.

*Pass 2 — UI fields win on conflict:*

| UI field | Post body key | Rule |
|----------|---------------|------|
| Channel | `channel_id` | UI always wins; overridden by `testChannelId` when non-empty and execution mode is `"manual"` (test run) |
| Message | `message` | UI wins if non-empty |
| Root Post ID | `root_id` | UI wins if non-empty; Thread Group Key lookup second; JSON value last |

*Array concatenation:*

| Source | Post body key | Order |
|--------|---------------|-------|
| `extraBodyFields.files` (string or array) | *(resolved as binary prop names)* | JSON entries first, UI entries appended |
| `extraBodyFields.file_ids` | `file_ids` | JSON IDs first, uploaded IDs appended |
| `extraBodyFields.props.attachments` + UI Attachments | `props.attachments` | JSON entries first, UI entries appended |

Other keys inside `extraBodyFields.props` are deep-merged; keys unique to JSON are preserved.

`extraBodyFields` must be a valid JSON **object**. If it is not an object (e.g. an array or primitive), a `NodeOperationError` is thrown (respecting `continueOnFail`).

---

## Operation: Send and Wait for Response

Posts one message with buttons, puts the execution to wait, and continues it when a button is pressed (`operation: sendAndWait`). `operation` defaults to `post`, and `execute` reads it with that fallback, because nodes saved before 0.10.0 do not have it. `typeVersion` stays 1.

### Parameters

| Parameter | Name | Type | Default | Description |
|-----------|------|------|---------|-------------|
| Channel | `channelId` | `resourceLocator` | — | Shared with Post Message. Required. |
| Root Post ID | `rootId` | `string` | `""` | Shared with Post Message |
| Message | `message` | `string` | — | Required |
| Buttons | `approvalType` | `options` | `double` | `double`: approve and decline. `single`: approve only. |
| Approvers | `approvers` | `string` | `""` | Comma-separated usernames or user IDs; case and a leading `@` are ignored. Empty: everyone in the channel. A value without any name is an error, so that a failed expression does not open the buttons to everyone. |
| Approve / Decline Button Label | `options.approveLabel`, `options.declineLabel` | `string` | `Approve`, `Decline` | Text of the buttons |
| Callback Base URL | `options.callbackBaseUrl` | `string` | `""` | Replaces scheme, host and port of the button URLs. Empty: the public URL of n8n. A path is an error. |
| Channel for Test Run | `options.testChannelId` | `resourceLocator` | empty | As in Post Message |
| Execution Link | `options.executionLink` | `options` | `end` | As in Post Message |
| Limit Wait Time | `options.limitWaitTime` | `fixedCollection` | 1 hour | Amount and unit (minutes, hours, days). Without the option, there is no limit. |

Callback Base URL is a node option, because the `mattermostApi` credential is defined by n8n and cannot get another field.

### Rules

- One message is sent whatever the number of input items; expressions use the first item. All parameters are checked before the message is posted.
- The button URLs are signed resume URLs of n8n (`getSignedResumeUrl`). The signature covers the path and query, which hold the decision and the approvers, but not the host. n8n rejects a changed URL with 401.
- Only `POST` is accepted, so that opening a URL or a link preview never counts as a response. A request without `user_id` gets 400 and the node keeps waiting.
- If someone who is not an approver presses a button, only they see a notice, and the node keeps waiting.
- The response to an accepted press replaces the post: the buttons are removed, and `✅ **<label>** (@<username>)` or `❌ …` is added below the message. The original message comes back from Mattermost in the `context` of the button.
- When the wait time is over, n8n continues with the input of the node, without running the node. The buttons therefore stay in the post; pressing them shows an error.
- n8n generates a human review node for AI agents from this operation (`mattermostHitlTool`). Parameters of Post Message are limited to `operation: post`, or they would appear there too.

### Output

```json
{
  "data": {
    "approved": true,
    "respondedAt": "2027-01-01T09:00:00.000Z",
    "responder": { "id": "...", "username": "..." },
    "post_id": "...",
    "channel_id": "..."
  }
}
```

---

## Output Schema: Post Message

### Success (Thread Group Key not used)

```json
{
  "post_id": "...",
  "channel_id": "...",
  "message": "...",
  "file_ids": ["..."],
  "create_at": 1234567890000
}
```

### Success (Thread Group Key used — new root post)

```json
{
  "post_id": "...",
  "channel_id": "...",
  "message": "...",
  "file_ids": [],
  "create_at": 1234567890000,
  "thread_group_key": "my-incident-123",
  "thread_root_post_id": null
}
```

### Success (Thread Group Key used — thread reply)

```json
{
  "post_id": "...",
  "channel_id": "...",
  "message": "...",
  "file_ids": [],
  "create_at": 1234567890000,
  "thread_group_key": "my-incident-123",
  "thread_root_post_id": "..."
}
```

### Success (Update Root Post enabled)

The post is always the reply, also when the run created the thread; `thread_root_post_id` is the root. It is `null` only when a files-only post became the root, or when Extra Body Fields set `root_id`.

With **Thread Group Key**, `root_post_updated` is added: `true` if the root post was edited, `false` if not (new thread, reply with only files, or failed edit). `root_update_error` is added only when the edit failed.

```json
{
  "post_id": "...",
  "channel_id": "...",
  "message": "...",
  "file_ids": [],
  "create_at": 1234567890000,
  "thread_group_key": "my-incident-123",
  "thread_root_post_id": "...",
  "root_post_updated": false,
  "root_update_error": "..."
}
```

### File upload succeeded, post failed (`continueOnFail`)

```json
{
  "error": "...",
  "uploaded_file_ids": ["..."]
}
```

Mattermost does not provide a public API to delete orphaned files. `uploaded_file_ids` is surfaced so downstream nodes or operators can handle cleanup.

This output also applies when only some of the files could be uploaded, in both upload modes, or when the Thread Group Key lookup fails after the upload. `uploaded_file_ids` contains the IDs of the files that were uploaded, and `error` is the first failure in the listed order. When no file was uploaded, only `error` is returned.

`uploaded_file_ids` is omitted when the node's **On Error** setting is **Continue (using error output)**: n8n routes an item to the error branch only when it has no such extra fields. The IDs are part of the `error` text instead, as they are when the node stops on the error.

---

## Non-functional Requirements

- `continueOnFail()` is respected for all errors
- `usableAsTool: true` is set for AI Agent node support (requires `N8N_COMMUNITY_PACKAGES_ALLOW_TOOL_USAGE=true` on the n8n instance)
- Credential: reuses `mattermostApi` from `n8n-nodes-base`; no `credentials` entry in `package.json`

---

## API Details

| Operation | Endpoint |
|-----------|----------|
| List joined channels | `GET /api/v4/users/me/channels` (Mattermost 6.1 or later) |
| List team names | `GET /api/v4/users/me/teams` |
| File upload | `POST /api/v4/files?channel_id=<id>` |
| Create post | `POST /api/v4/posts` (`?silent=true` with Silent Post) |
| Post with buttons (Send and Wait) | `POST /api/v4/posts` with `props.attachments[0].actions` |
| Edit root post | `PUT /api/v4/posts/{post_id}/patch` |
| Look up thread mapping | `GET /api/v4/users/me/preferences/n8n_nodes_mattermost_threadmap/name/{name}` |
| Resolve bot user ID | `GET /api/v4/users/me` |
| Store thread mapping | `PUT /api/v4/users/me/preferences` |

File upload uses `multipart/form-data` with field name **`files`** (plural). `channel_id` is a query parameter. Response: `{ file_infos: [{ id: "..." }] }`.

### Thread Mapping Storage (Mattermost Preferences API)

| Field | Value |
|-------|-------|
| Category | `n8n_nodes_mattermost_threadmap` |
| Name | SHA-256(`"${effectiveChannelId}:${threadGroupKey}"`) → first 20 bytes → lowercase base32 (RFC 4648) → 32 chars |
| Value | Mattermost Post ID of the root post |

**Preference not found:** `GET` returns HTTP 400 with `id: "app.preference.get.app_error"` (not 404 or 200+`[]`). This is treated as "no mapping exists" — a new root post is created.

**`user_id` in PUT body:** Must be the bot's real user ID (fetched via `GET /api/v4/users/me`). The literal string `"me"` fails Mattermost's `IsValidId()` validation and causes a silent 400.

**Preference PUT failure:** Silently ignored. The post output is returned normally. The next invocation with the same key will create a new root post.

**Stale root post:** When a reply to the mapped root post is rejected because that root is no longer valid, the node posts once more as if no mapping existed, reusing the uploaded files, and overwrites the mapping with the new post. The output is that of a new root post (`thread_root_post_id: null`, except with Update Root Post).

- Only the error IDs `api.post.create_post.root_id.app_error` (deleted root) and `api.post.create_post.channel_root_id.app_error` (root in another channel) trigger this. Other errors are not retried, to avoid duplicate posts and split threads.
- A root given by **Root Post ID** is never replaced; the error is returned.

---

## Out of Scope (Future Consideration)

- File upload as a standalone operation
- Additional Fields escape hatch (arbitrary key/value props)
- Message delete, and editing posts other than the root post of a Thread Group Key thread
- Reaction add
- Send and Wait: free-text or form responses, files, attachments, and Thread Group Key
- Channel management operations
