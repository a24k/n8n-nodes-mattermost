# @a24k/n8n-nodes-mattermost

[![CI](https://github.com/a24k/n8n-nodes-mattermost/actions/workflows/ci.yml/badge.svg)](https://github.com/a24k/n8n-nodes-mattermost/actions/workflows/ci.yml)

An [n8n](https://n8n.io/) community node for [Mattermost](https://mattermost.com/) that extends the built-in Mattermost node with support for **file attachments**, **rich message attachments** (Slack-compatible) and **approval buttons**.

## What's different from the built-in node

The built-in Mattermost node already supports plain posts, thread replies, and rich message attachments. The main gaps this node fills are **file upload** and **waiting for an approval**.

| Feature | Built-in `n8n-nodes-base` | This node |
|---------|--------------------------|-----------|
| Plain posts | ✅ | ✅ |
| Thread replies | ✅ | ✅ |
| Rich attachments (props) | ✅ | ✅ |
| File attachments | ❌ | ✅ Up to 10 files (parallel or sequential) |
| Extra body fields | ❌ | ✅ Merge arbitrary JSON into the post body |
| Channel list | ⚠️ Fails for bot accounts ([n8n#14851](https://github.com/n8n-io/n8n/issues/14851)) | ✅ Choose the channel by name, or enter its ID |
| Thread Group Key | ❌ | ✅ Auto-thread posts by logical key |
| Root post update | ❌ | ✅ Show the latest state in the root post, with the history or details in the replies |
| Execution link | ❌ | ✅ Link each post to the n8n execution that sent it |
| Silent posts | ❌ | ✅ Post without notifications or unread badges |
| Approval buttons | ❌ | ✅ Wait until someone approves or declines, also as human review for AI agents |
| AI Agent tool | ✅ | ✅ |

## Installation

In your n8n instance:

1. Go to **Settings → Community Nodes**
2. Click **Install**
3. Enter `@a24k/n8n-nodes-mattermost`
4. Click **Install**

The node appears as **Mattermost @a24k** in the node palette.

> Requires n8n 1.x or later.
> To use as an AI Agent tool, set `N8N_COMMUNITY_PACKAGES_ALLOW_TOOL_USAGE=true` on your n8n instance.

## Credentials

This node reuses the built-in **Mattermost API** credential type (`mattermostApi`). No additional credential setup is required.

1. In n8n, go to **Credentials → Add Credential → Mattermost API**
2. Fill in:
   - **Base URL** — your Mattermost server URL (e.g. `https://mattermost.example.com`)
   - **Access Token** — a [personal access token](https://developers.mattermost.com/integrate/reference/personal-access-token/) or bot token
   - **Allow Unauthorized Certs** — enable only if your server uses a self-signed certificate

## Operation: Post Message

The default operation. It covers plain posts, file-attached posts, and rich attachment posts.

### Parameters

| Parameter | Required | Description |
|-----------|----------|-------------|
| Channel | ✅ | Target channel, from a list or by ID (see [Channel](#channel)) |
| Message | — | Post body. Markdown supported. |
| Root Post ID | — | Parent post ID for thread replies |
| Files | — | Comma-separated binary property names (see [File attachments](#file-attachments)) |
| Attachments | — | One or more rich attachments (see [Rich attachments](#rich-attachments)) |
| Advanced Options | — | Execution link, threading, extra body fields and more (see [Advanced Options](#advanced-options)) |

### Channel

Choose how to set the channel:

- **From List** — search the channels by name. The list shows the public and private channels that the account of the access token has joined. If they are in several teams, the team is shown too.
- **By ID** — enter the channel ID (find it in **Channel Info** in the Mattermost UI), or an expression that returns it. Use this for direct messages, and for channels that are not in the list.

**Channel for Test Run** under Advanced Options works the same way. Workflows that were saved with a plain channel ID keep working without changes.

### File attachments

Enter binary property names separated by commas in the **Files** field (e.g. `data, image, report`). Each name must match a binary property on the current n8n item. Up to 10 files are supported; all files are uploaded before the post is created.

By default, files are uploaded in **parallel** (faster). To guarantee display order in Mattermost, enable **Upload Files Sequentially** under Advanced Options.

**Example workflow:**

```
HTTP Request (download file) → Mattermost @a24k (post with attachment)
```

In the Mattermost node, set **Files** to `data` (the default binary property name from HTTP Request).

To attach multiple files from a single item, set **Files** to e.g. `data, screenshot, log`.

**Filename handling:** if the binary data has no file extension, one is inferred from the MIME type (`image/jpeg` → `.jpg`, `image/svg+xml` → `.svg`, `text/plain` → `.txt`; other types use the MIME subtype as-is). `application/octet-stream` is left unchanged.

### Rich attachments

Click **Add Attachment** to add one or more [Slack-compatible message attachments](https://developers.mattermost.com/integrate/reference/message-attachments/).

**Required field:**

| Field | Description |
|-------|-------------|
| Fallback | Plain-text summary shown in notifications and clients that don't support rich formatting |

**Optional fields:**

| Field | Description |
|-------|-------------|
| Color | Left border color — `#rrggbb` hex, or keywords `good` (green), `warning` (yellow), `danger` (red) |
| Text | Attachment body. Markdown and @mentions supported. |

**Attachment Options** (expand to reveal):

| Field | Description |
|-------|-------------|
| Pretext | Text displayed above the attachment. @mentions supported. |
| Title | Title text |
| Title Link | URL the title links to |
| Author Name | Author display name |
| Author Link | URL the author name links to |
| Author Icon | Author icon image URL (16×16 px) |
| Image URL | Image displayed below the body (max 400×300 px) |
| Thumb URL | Thumbnail image on the right (75×75 px) |
| Footer | Footer text |
| Footer Icon | Footer icon image URL |

**Fields** (table-style columns within an attachment):

| Field | Description |
|-------|-------------|
| Title | Column header |
| Value | Column content. Markdown and @mentions supported. |
| Short | If enabled, renders side-by-side with the adjacent field |

### Advanced Options

Expand **Advanced Options** to access:

| Option | Description |
|--------|-------------|
| Execution Link | Adds a line that links to the n8n execution (see [Execution link](#execution-link)). |
| Extra Body Fields | A JSON object merged into the Mattermost post body. Use this to set API fields not exposed in the UI (e.g. `metadata.priority`, custom `props` keys). UI fields win on conflict for `channel_id`, `message`, and `root_id`. Arrays (`file_ids`, `props.attachments`) are concatenated (JSON entries first). Must be a valid JSON object. |
| Silent Post | Posts without notifications or unread badges (see [Silent post](#silent-post)). |
| Thread Group Key | Logical identifier for a thread group. Posts with the same Thread Group Key and Channel are automatically linked as a Mattermost thread — no separate lookup node required. Ignored if Root Post ID is also set. |
| Channel for Test Run | When set, posts are sent to this channel instead of **Channel** during test runs (manual executions from the editor — equivalent to `$execution.mode === "test"`). Useful for routing test runs to a sandbox channel without modifying the main Channel. |
| Update Root Post | When enabled, each reply also replaces the content of the thread's root post (see [Update root post](#update-root-post)). Requires Thread Group Key. |
| Root Post Message | Message of the root post, if it should differ from the reply. Available when Update Root Post is on. |
| Root Post Attachments | Attachments of the root post, if they should differ from the reply. Available when Update Root Post is on. |
| Upload Files Sequentially | When enabled, files are uploaded one at a time in the listed order, preserving display order in Mattermost. Default is parallel upload (faster, order not guaranteed). |

### Execution link

Add **Execution Link** under Advanced Options to see which execution sent a post, and open it with one click. The node adds this line to the message, with the workflow name and the execution mode (`test` or `production`):

```markdown
[Daily Report](https://n8n.example.com/workflow/abc123/executions/456) `production`
```

| Position | Where the line goes |
|----------|---------------------|
| End of Message (default) | In a separate paragraph at the end |
| After First Line | Below the first line, such as a heading. Do not use it when the message starts with a table or a code block. |

- The line is also added when the message comes from Extra Body Fields, or when there is no message.
- When several items go to the same thread, only the first one gets the line. A later execution that replies to the thread adds its own.
- The URL is the public URL of your n8n instance. If it is wrong, set [`N8N_EDITOR_BASE_URL`](https://docs.n8n.io/hosting/configuration/environment-variables/deployment/) (on n8n 1.x, `WEBHOOK_URL`).
- The link opens only if n8n saves the execution (see the workflow settings).

### Silent post

Turn on **Silent Post** under Advanced Options for posts that are only a record, such as regular snapshots or logs. The post is visible in the channel, but Mattermost sends no notification, shows no unread badge and draws no "New Messages" line. This also applies to @mentions in the post.

- It requires Mattermost 11.10 or later. Older servers ignore the option and notify as usual.
- The access token must belong to a bot account. With a personal access token, Mattermost refuses the post (HTTP 403).
- It cannot be combined with persistent notifications (`metadata.priority` in Extra Body Fields). Mattermost refuses such a post.
- With Update Root Post, a new root post and its first reply are both silent.

### Update root post

For a workflow that regularly posts to the same thread, enable **Update Root Post** under Advanced Options, together with **Thread Group Key**. Each run still adds a reply, and then replaces the message and attachments of the root post with those of the reply. The channel always shows the latest state, and the replies keep the full history: the run that starts a thread adds its content both as the root post and as the first reply.

To show something else in the root post, such as a short status while the replies have the details, turn on Update Root Post and then add **Root Post Message**, **Root Post Attachments** or both under Advanced Options. The root post then shows only what you set there: with just a Root Post Message, it has no attachments, even if the reply has some. If both are empty, it shows the same as the reply.

- Leave Update Root Post off if the root post must not change after it was posted.
- Files are attached to the replies, not to the root post, unless the first post has only files. A reply with only files does not update the root post. Neither exception applies if the root post has its own content.
- With Execution Link, the root post always links to the execution that updated it last.
- An @mention that is in both the root post and the reply notifies twice when a run starts a thread. Later runs notify only for the reply, because updating the root post does not notify.
- The account of the access token needs the permission to edit its own posts. The server setting that limits how long posts can be edited (`PostEditTimeLimit`) must allow for the lifetime of a thread.
- If the update fails, the node still succeeds, because the reply was posted. The reason is in `root_update_error`.

### Output

On success:

```json
{
  "post_id": "abc123",
  "channel_id": "xyz456",
  "message": "Hello!",
  "file_ids": ["fid1", "fid2"],
  "create_at": 1234567890000
}
```

When **Thread Group Key** is set, two additional fields are included:

```json
{
  "post_id": "abc123",
  "channel_id": "xyz456",
  "message": "Hello!",
  "file_ids": [],
  "create_at": 1234567890000,
  "thread_group_key": "my-incident-123",
  "thread_root_post_id": null
}
```

`thread_root_post_id` is `null` for a new root post and the root post ID for thread replies.

With **Update Root Post**, the output describes the reply, also when the run started the thread, and `thread_root_post_id` is the root post. `root_post_updated` tells whether the root post was edited. If the edit failed, `root_update_error` has the reason.

If the root post of a thread was deleted, the next post with the same key starts a new thread, and later posts follow it.

### Error handling

The node respects n8n's **Continue on Fail** setting.

If some files were uploaded but another upload or the post creation fails, the error output includes `uploaded_file_ids` so downstream nodes can handle orphaned files:

```json
{
  "error": "...",
  "uploaded_file_ids": ["fid1", "fid2"]
}
```

With **On Error** set to **Continue (using error output)**, the IDs are part of the `error` text instead of a separate field, because n8n sends items with extra fields to the success output.

> Mattermost does not provide a public API to delete orphaned files, so cleanup must be handled at the infrastructure level.

## Operation: Send and Wait for Response

Posts a message with buttons and pauses the workflow until someone presses one. Use it, for example, to have a person approve a deletion before it happens.

```
List old files → Mattermost @a24k (Send and Wait for Response) → If data.approved is true → Delete
```

After a press, the buttons are replaced by the result, such as "✅ **Approve** (@alice)", and the workflow continues.

### Before you start

This operation needs an n8n version with signed resume URLs. It was tested with n8n 3.7.6 and Mattermost 12.2.1.

The **Mattermost server**, not the browser or app, calls n8n when a button is pressed. So the server must be able to reach n8n:

- By default it uses the public webhook URL of n8n (`N8N_WEBHOOK_URL`, or `WEBHOOK_URL` in older versions).
- If the public URL is behind a login, such as Cloudflare Access, or cannot be reached from the server, set **Callback Base URL** under Options to an address that works from there, for example `http://n8n:5678`. It applies to this node only, because the credential belongs to n8n and has no such field.
- If that address is internal, a Mattermost administrator must add its host name to **System Console → Environment → Developer → Allow untrusted internal connections to** ([`AllowedUntrustedInternalConnections`](https://docs.mattermost.com/configure/environment-configuration-settings.html)).

If Mattermost cannot reach n8n, the node keeps waiting. The web app shows "Action integration error", but the mobile app may show nothing. The reason is in the Mattermost server log at level `DEBUG`. Once the connection works, the same button can be pressed again.

### Parameters

| Parameter | Required | Description |
|-----------|----------|-------------|
| Channel | ✅ | Target channel (see [Channel](#channel)) |
| Root Post ID | — | Parent post ID, to ask in a thread |
| Message | ✅ | The message above the buttons. Markdown supported. |
| Buttons | — | **Approve and Decline** (default) or **Approve Only** |
| Approvers | — | Comma-separated usernames or user IDs of those who may respond. If empty, everyone in the channel may. If someone else presses a button, only they see a notice, and the node keeps waiting. |

| Option | Description |
|--------|-------------|
| Approve Button Label, Decline Button Label | Text of the buttons |
| Callback Base URL | Scheme, host and port at which the Mattermost server reaches n8n. Empty means the public URL of n8n. |
| Channel for Test Run | As in [Advanced Options](#advanced-options) |
| Execution Link | As in [Execution link](#execution-link) |
| Limit Wait Time | How long to wait. Without this option, the node waits without a limit. |

The node sends one message per run, whatever the number of input items. Expressions use the first item.

### Output

```json
{
  "data": {
    "approved": true,
    "respondedAt": "2027-01-01T09:00:00.000Z",
    "responder": { "id": "uid123", "username": "alice" },
    "post_id": "abc123",
    "channel_id": "xyz456"
  }
}
```

**When the wait time is over**, the workflow continues with the *input* of the node, and there is no `data.approved`. So run the next step only if `data.approved` is `true`, rather than if it is not `false`. The buttons stay in the post, but pressing them then only shows an error. A short limit can take effect up to about a minute late.

### Human review for AI agents

n8n also offers this operation as a human review step for the tools of an AI Agent. The tool runs only after approval. A decline, or the end of the wait time, rejects the call. Use this review step rather than adding the node as a normal tool.

### Security

- The button URLs are signed by n8n and are not shown to users. The Mattermost server log contains them, so whoever can read that log can respond in the name of someone else.
- Usernames can change. Use user IDs in **Approvers** if that matters.

## License

[MIT](LICENSE)
