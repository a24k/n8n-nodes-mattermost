import { createHash } from "node:crypto";
import {
  type IDataObject,
  type IExecuteFunctions,
  type ILoadOptionsFunctions,
  type INodeExecutionData,
  type INodeListSearchResult,
  type INodePropertyCollection,
  type INodeType,
  type INodeTypeDescription,
  type IWebhookFunctions,
  type IWebhookResponseData,
  NodeApiError,
  NodeConnectionTypes,
  NodeOperationError,
  SEND_AND_WAIT_OPERATION,
} from "n8n-workflow";
import {
  CHANNEL_MODES,
  executionLinkLine,
  toChannelId,
  withExecutionLink,
} from "./helpers";
import {
  handleButtonPress,
  SEND_AND_WAIT_PROPERTIES,
  sendAndWait,
  sendAndWaitWebhooks,
} from "./sendAndWait";

interface AttachmentField {
  title: string;
  value: string;
  short: boolean;
}

interface Attachment {
  fallback: string;
  color?: string;
  text?: string;
  pretext?: string;
  title?: string;
  title_link?: string;
  author_name?: string;
  author_link?: string;
  author_icon?: string;
  image_url?: string;
  thumb_url?: string;
  footer?: string;
  footer_icon?: string;
  fields?: AttachmentField[];
  [key: string]: unknown;
}

/** Value of a parameter that has the fields of `ATTACHMENT_GROUPS`. */
interface AttachmentsParam {
  attachment?: Array<{
    fallback: string;
    color?: string;
    text?: string;
    options?: {
      pretext?: string;
      title?: string;
      title_link?: string;
      author_name?: string;
      author_link?: string;
      author_icon?: string;
      image_url?: string;
      thumb_url?: string;
      footer?: string;
      footer_icon?: string;
    };
    fields?: { field?: AttachmentField[] };
  }>;
}

interface FileUploadResponse {
  file_infos: Array<{ id: string }>;
}

interface PostResponse {
  id: string;
  channel_id: string;
  message: string;
  file_ids?: string[];
  create_at: number;
}

interface ChannelResponse {
  id: string;
  team_id: string;
  type: string;
  display_name: string;
  name: string;
}

interface TeamResponse {
  id: string;
  display_name: string;
}

// Exceptions where subtype alone is not a usable file extension
const MIME_EXT_OVERRIDES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/svg+xml": "svg",
  "text/plain": "txt",
};

/**
 * Appends a file extension derived from the MIME type when the filename has
 * none. Leaves the filename unchanged if it already contains a dot or if the
 * MIME type is `application/octet-stream` (indeterminate type).
 */
function withExtension(fileName: string, mimeType: string): string {
  if (fileName.includes(".")) return fileName;
  if (mimeType === "application/octet-stream") return fileName;
  const ext = MIME_EXT_OVERRIDES[mimeType] ?? mimeType.split("/")[1];
  return ext ? `${fileName}.${ext}` : fileName;
}

// SHA-256 of "${channelId}:${key}", first 20 bytes encoded as lowercase base32 (RFC 4648).
// Alphabet [a-z2-7] satisfies Mattermost's preference_name regex ^[a-z0-9]+([a-z\-\_0-9]+|(__)?)[a-z0-9]+$
// 20 bytes × 8 bits / 5 bits per char = 32 chars = 160 bits of entropy.
function threadPrefName(channelId: string, key: string): string {
  const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";
  const bytes = createHash("sha256")
    .update(`${channelId}:${key}`)
    .digest()
    .subarray(0, 20);
  let result = "";
  let bits = 0;
  let value = 0;
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      result += BASE32[(value >> bits) & 31];
    }
  }
  return result;
}

// Error IDs Mattermost returns when root_id can no longer be replied to:
// the root post was deleted (or is itself a reply), or it is in another channel.
const INVALID_ROOT_ERROR_IDS = [
  "api.post.create_post.root_id.app_error",
  "api.post.create_post.channel_root_id.app_error",
];

/** Returns the `id` of a Mattermost API error response, if there is one. */
function mattermostErrorId(error: unknown): string | undefined {
  // n8n may throw a NodeApiError (context.data) or a raw AxiosError (response.data)
  const e = error as {
    context?: { data?: { id?: string } };
    response?: { data?: { id?: string } };
  };
  return (e.context?.data ?? e.response?.data)?.id;
}

/** Describes a failed request, with the reason that Mattermost gave if there is one. */
function describeError(error: unknown): string {
  const e = error as {
    message?: string;
    context?: { data?: { message?: string } };
    response?: { data?: { message?: string } };
  };
  const reason =
    (e.context?.data ?? e.response?.data)?.message ||
    e.message ||
    "Unknown error";
  const id = mattermostErrorId(error);
  return id ? `${reason} (${id})` : reason;
}

const ATTACHMENT_GROUPS: INodePropertyCollection[] = [
  {
    name: "attachment",
    displayName: "Attachment",
    values: [
      {
        displayName: "Fallback",
        name: "fallback",
        type: "string",
        required: true,
        default: "",
        description:
          "Plain-text fallback for notifications and unsupported clients",
      },
      {
        displayName: "Color (optional)",
        name: "color",
        type: "string",
        default: "",
        description: "Left border color: #hex value or good / warning / danger",
      },
      {
        displayName: "Text (optional)",
        name: "text",
        type: "string",
        typeOptions: {
          rows: 3,
        },
        default: "",
        description: "Attachment body (Markdown and @mention supported)",
      },
      {
        displayName: "Attachment Options",
        name: "options",
        type: "collection",
        placeholder: "Add Option",
        default: {},
        options: [
          {
            displayName: "Author Icon",
            name: "author_icon",
            type: "string",
            default: "",
            description: "Author icon URL (16×16px)",
          },
          {
            displayName: "Author Link",
            name: "author_link",
            type: "string",
            default: "",
            description: "URL for the author name",
          },
          {
            displayName: "Author Name",
            name: "author_name",
            type: "string",
            default: "",
            description: "Author display name",
          },
          {
            displayName: "Footer",
            name: "footer",
            type: "string",
            default: "",
            description: "Footer text",
          },
          {
            displayName: "Footer Icon",
            name: "footer_icon",
            type: "string",
            default: "",
            description: "Footer icon URL",
          },
          {
            displayName: "Image URL",
            name: "image_url",
            type: "string",
            default: "",
            description: "Image displayed below the body (max 400×300px)",
          },
          {
            displayName: "Pretext",
            name: "pretext",
            type: "string",
            default: "",
            description:
              "Text displayed above the attachment (@mention supported)",
          },
          {
            displayName: "Thumb URL",
            name: "thumb_url",
            type: "string",
            default: "",
            description: "Thumbnail displayed on the right side (75×75px)",
          },
          {
            displayName: "Title",
            name: "title",
            type: "string",
            default: "",
            description: "Title text",
          },
          {
            displayName: "Title Link",
            name: "title_link",
            type: "string",
            default: "",
            description: "URL for the title",
          },
        ],
      },
      {
        displayName: "Fields",
        name: "fields",
        type: "fixedCollection",
        typeOptions: {
          multipleValues: true,
        },
        default: {},
        description:
          "Tabular information within the attachment. Click Choose… to add a field.",
        options: [
          {
            name: "field",
            displayName: "Field",
            values: [
              {
                displayName: "Title",
                name: "title",
                type: "string",
                default: "",
                description: "Column title",
              },
              {
                displayName: "Value",
                name: "value",
                type: "string",
                default: "",
                description: "Column value (Markdown and @mention supported)",
              },
              {
                displayName: "Short",
                name: "short",
                type: "boolean",
                default: false,
                description:
                  "Whether to render side-by-side with adjacent fields",
              },
            ],
          },
        ],
      },
    ],
  },
];

/** Converts the value of an attachments parameter to the format of the API. */
function buildAttachments(param: AttachmentsParam | undefined): Attachment[] {
  return (param?.attachment ?? []).map((att) => {
    const result: Attachment = {
      fallback: att.fallback,
    };

    if (att.color) result.color = att.color;
    if (att.text) result.text = att.text;

    const opts = att.options ?? {};
    if (opts.pretext) result.pretext = opts.pretext;
    if (opts.title) result.title = opts.title;
    if (opts.title_link) result.title_link = opts.title_link;
    if (opts.author_name) result.author_name = opts.author_name;
    if (opts.author_link) result.author_link = opts.author_link;
    if (opts.author_icon) result.author_icon = opts.author_icon;
    if (opts.image_url) result.image_url = opts.image_url;
    if (opts.thumb_url) result.thumb_url = opts.thumb_url;
    if (opts.footer) result.footer = opts.footer;
    if (opts.footer_icon) result.footer_icon = opts.footer_icon;

    const fieldItems = att.fields?.field ?? [];
    if (fieldItems.length > 0) {
      result.fields = fieldItems.map((f) => ({
        title: f.title,
        value: f.value,
        short: f.short,
      }));
    }

    return result;
  });
}

export class Mattermost implements INodeType {
  description: INodeTypeDescription = {
    displayName: "Mattermost @a24k",
    name: "mattermost",
    icon: "file:mattermost.svg",
    group: ["output"],
    version: 1,
    subtitle: `={{ $parameter["operation"] === "${SEND_AND_WAIT_OPERATION}" ? "Send and Wait for Response" : "Post Message" }}`,
    description:
      "Post messages to Mattermost with file and rich attachment support",
    defaults: {
      name: "Mattermost",
    },
    inputs: [NodeConnectionTypes.Main],
    outputs: [NodeConnectionTypes.Main],
    usableAsTool: true,
    webhooks: sendAndWaitWebhooks,
    waitingNodeTooltip:
      "Execution will continue after someone presses a button in Mattermost",
    credentials: [
      {
        name: "mattermostApi",
        required: true,
      },
    ],
    properties: [
      {
        displayName: "Operation",
        name: "operation",
        type: "options",
        noDataExpression: true,
        options: [
          {
            name: "Post Message",
            value: "post",
            action: "Post a message",
            description: "Post a message, with files and attachments if needed",
          },
          {
            name: "Send and Wait for Response",
            value: SEND_AND_WAIT_OPERATION,
            action: "Send a message and wait for a response",
            description:
              "Post a message with buttons and wait until someone presses one",
          },
        ],
        // Nodes saved before 0.10.0 have no operation
        default: "post",
      },
      {
        displayName: "Channel",
        name: "channelId",
        type: "resourceLocator",
        required: true,
        default: { mode: "list", value: "" },
        description:
          "The channel to post to. The list shows the channels that the account of the credential has joined.",
        modes: CHANNEL_MODES,
      },
      {
        displayName: "Message (optional)",
        name: "message",
        displayOptions: { show: { operation: ["post"] } },
        type: "string",
        typeOptions: {
          rows: 4,
        },
        default: "",
        description: "The message body (Markdown supported)",
      },
      {
        displayName: "Root Post ID (optional)",
        name: "rootId",
        type: "string",
        default: "",
        description: "Parent post ID for thread replies",
      },
      {
        displayName: "Files (optional)",
        name: "files",
        displayOptions: { show: { operation: ["post"] } },
        type: "string",
        default: "",
        placeholder: "data, attachment, image",
        description:
          "Comma-separated list of n8n binary property names containing the files to upload (max 10). Example: data, file2, image",
      },
      {
        displayName: "Attachments",
        name: "attachments",
        displayOptions: { show: { operation: ["post"] } },
        type: "fixedCollection",
        typeOptions: {
          multipleValues: true,
        },
        default: {},
        description:
          "Rich message attachments (Slack-compatible format). Click Choose… to add an attachment.",
        options: ATTACHMENT_GROUPS,
      },
      {
        displayName: "Advanced Options",
        name: "advancedOptions",
        displayOptions: { show: { operation: ["post"] } },
        type: "collection",
        placeholder: "Add Option",
        default: {},
        options: [
          {
            displayName: "Execution Link",
            name: "executionLink",
            type: "options",
            options: [
              {
                name: "After First Line",
                value: "afterFirstLine",
                description: "Below the first line, such as a heading",
              },
              {
                name: "End of Message",
                value: "end",
                description: "In a separate paragraph at the end",
              },
            ],
            default: "end",
            description:
              "Where to add a line that links to this n8n execution, with the workflow name and the execution mode (test or production). When several items go to the same thread, only the first one gets the link.",
          },
          {
            displayName: "Extra Body Fields",
            name: "extraBodyFields",
            type: "json",
            default: "{}",
            description:
              "JSON object merged into the Mattermost post body. Use this to set API fields not available in the UI (e.g. metadata.priority, custom props keys).",
          },
          {
            displayName: "Silent Post",
            name: "silentPost",
            type: "boolean",
            default: false,
            description:
              "Whether to post without notifications, unread badges or the New Messages line, also for @mentions. Requires the access token of a bot account and Mattermost 11.10 or later; older servers ignore it and notify as usual.",
          },
          {
            displayName: "Thread Group Key",
            name: "threadGroupKey",
            type: "string",
            default: "",
            description:
              "Logical identifier for a thread group. Posts with the same Thread Group Key and Channel are automatically linked as a Mattermost thread. Ignored if Root Post ID is also set.",
          },
          {
            displayName: "Channel for Test Run",
            name: "testChannelId",
            type: "resourceLocator",
            default: { mode: "list", value: "" },
            description:
              "When set, posts are sent to this channel instead of Channel during test executions. Useful for routing test runs to a sandbox channel without modifying the main Channel.",
            modes: CHANNEL_MODES,
          },
          {
            displayName: "Update Root Post",
            name: "updateRootPost",
            type: "boolean",
            default: false,
            description:
              "Whether to also replace the message and attachments of the thread's root post with those of each reply, so that the root post shows the latest state. The first post of a thread is also added as a reply, to keep the full history. Files are only added to replies. To show something else in the root post, add Root Post Message or Root Post Attachments. Only used with Thread Group Key.",
          },
          {
            displayName: "Root Post Message",
            name: "rootPostMessage",
            type: "string",
            typeOptions: {
              rows: 4,
            },
            default: "",
            displayOptions: { show: { updateRootPost: [true] } },
            description:
              "Message to show in the root post instead of the content of the reply (Markdown supported). If this or Root Post Attachments is set, the root post shows only these two. If both are empty, it shows the same as the reply.",
          },
          {
            displayName: "Root Post Attachments",
            name: "rootPostAttachments",
            type: "fixedCollection",
            typeOptions: {
              multipleValues: true,
            },
            default: {},
            displayOptions: { show: { updateRootPost: [true] } },
            description:
              "Attachments to show in the root post instead of the content of the reply. If this or Root Post Message is set, the root post shows only these two. If both are empty, it shows the same as the reply.",
            options: ATTACHMENT_GROUPS,
          },
          {
            displayName: "Upload Files Sequentially",
            name: "uploadFilesSequentially",
            type: "boolean",
            default: false,
            description:
              "When enabled, files are uploaded one at a time in the listed order. Use this to control the display order of files in the Mattermost post. Parallel upload (default) is faster but does not guarantee order.",
          },
        ],
      },
      ...SEND_AND_WAIT_PROPERTIES,
    ],
  };

  methods = {
    listSearch: {
      async searchChannels(
        this: ILoadOptionsFunctions,
        filter?: string,
      ): Promise<INodeListSearchResult> {
        const credentials = await this.getCredentials("mattermostApi");
        const baseUrl = (credentials.baseUrl as string).replace(/\/$/, "");
        const get = (path: string): Promise<unknown> =>
          this.helpers.httpRequest({
            method: "GET",
            url: `${baseUrl}/api/v4/users/me/${path}`,
            headers: { Authorization: `Bearer ${credentials.accessToken}` },
            json: true,
            skipSslCertificateValidation:
              credentials.allowUnauthorizedCerts as boolean,
          });

        // Direct and group messages are left out: they have no usable display name
        const channels = ((await get("channels")) as ChannelResponse[]).filter(
          ({ type }) => type === "O" || type === "P",
        );

        // Every team has channels like Town Square, so name the team if there are several
        const teamNames = new Map<string, string>();
        if (new Set(channels.map((c) => c.team_id)).size > 1) {
          for (const team of (await get("teams")) as TeamResponse[]) {
            teamNames.set(team.id, team.display_name);
          }
        }

        const query = filter?.trim().toLowerCase() ?? "";
        const results = channels
          .map((channel) => {
            const team = teamNames.get(channel.team_id);
            return {
              name: team
                ? `${channel.display_name} (${team})`
                : channel.display_name,
              value: channel.id,
              urlName: channel.name,
            };
          })
          .filter(
            ({ name, urlName }) =>
              name.toLowerCase().includes(query) || urlName.includes(query),
          )
          .map(({ name, value }) => ({ name, value }))
          .sort((a, b) => a.name.localeCompare(b.name));
        return { results };
      },
    },
  };

  webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
    return handleButtonPress(this);
  }

  async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
    if (
      this.getNodeParameter("operation", 0, "post") === SEND_AND_WAIT_OPERATION
    ) {
      return sendAndWait(this);
    }

    const items = this.getInputData();
    const returnData: INodeExecutionData[] = [];

    const credentials = await this.getCredentials("mattermostApi");
    const baseUrl = (credentials.baseUrl as string).replace(/\/$/, "");
    const accessToken = credentials.accessToken as string;
    const allowUnauthorizedCerts =
      credentials.allowUnauthorizedCerts as boolean;

    // Root post IDs of the threads that already have a link to this execution
    const linkedThreads = new Set<string>();

    for (let i = 0; i < items.length; i++) {
      try {
        const channelId = toChannelId(this.getNodeParameter("channelId", i));
        const message = this.getNodeParameter("message", i) as string;
        const rootId = this.getNodeParameter("rootId", i) as string;
        const uiFilesParam = (this.getNodeParameter("files", i, "") as string)
          .split(",")
          .map((s) => s.trim())
          .filter((s) => s.length > 0);
        const attachmentsParam = this.getNodeParameter(
          "attachments",
          i,
        ) as AttachmentsParam;

        // Parse Advanced Options
        const advancedOptionsRaw = this.getNodeParameter(
          "advancedOptions",
          i,
          {},
        ) as unknown;
        const advancedOptions: IDataObject =
          typeof advancedOptionsRaw === "object" &&
          advancedOptionsRaw !== null &&
          !Array.isArray(advancedOptionsRaw)
            ? (advancedOptionsRaw as IDataObject)
            : {};

        const uploadFilesSequentially =
          (advancedOptions.uploadFilesSequentially as boolean) ?? false;

        const testChannelId = toChannelId(advancedOptions.testChannelId);
        const effectiveChannelId =
          testChannelId && this.getMode() === "manual"
            ? testChannelId
            : channelId;

        const threadGroupKey = (advancedOptions.threadGroupKey as string) ?? "";

        const executionLink = (advancedOptions.executionLink as string) ?? "";

        const silentPost = (advancedOptions.silentPost as boolean) ?? false;

        const updateRootPost =
          (advancedOptions.updateRootPost as boolean) ?? false;

        // Parse extraBodyFields
        let extraBodyFields: IDataObject = {};
        const rawExtra = advancedOptions.extraBodyFields;
        if (rawExtra !== undefined && rawExtra !== null && rawExtra !== "") {
          let parsed: unknown;
          if (typeof rawExtra === "string" && rawExtra.trim() !== "{}") {
            try {
              parsed = JSON.parse(rawExtra as string);
            } catch {
              throw new NodeOperationError(
                this.getNode(),
                "Extra Body Fields is not valid JSON",
                { itemIndex: i },
              );
            }
          } else if (typeof rawExtra !== "string") {
            parsed = rawExtra;
          }
          if (parsed !== undefined) {
            if (
              typeof parsed !== "object" ||
              parsed === null ||
              Array.isArray(parsed)
            ) {
              throw new NodeOperationError(
                this.getNode(),
                "Extra Body Fields must be a JSON object",
                { itemIndex: i },
              );
            }
            extraBodyFields = parsed as IDataObject;
          }
        }

        // Build file list: extraBodyFields.files first, then UI files (cap at 10)
        let ebfFilePropNames: string[] = [];
        const rawEbfFiles = extraBodyFields.files;
        if (rawEbfFiles !== undefined && rawEbfFiles !== null) {
          if (typeof rawEbfFiles === "string") {
            ebfFilePropNames = rawEbfFiles
              .split(",")
              .map((s) => s.trim())
              .filter((s) => s.length > 0);
          } else if (Array.isArray(rawEbfFiles)) {
            ebfFilePropNames = (rawEbfFiles as unknown[])
              .map((f) => String(f).trim())
              .filter((s) => s.length > 0);
          }
        }
        const allFilePropNames = [...ebfFilePropNames, ...uiFilesParam].slice(
          0,
          10,
        );

        // Helper: upload a single file and return its file_id
        const uploadSingleFile = async (
          binaryPropertyName: string,
        ): Promise<string> => {
          const binaryMeta = this.helpers.assertBinaryData(
            i,
            binaryPropertyName,
          );
          const buffer = await this.helpers.getBinaryDataBuffer(
            i,
            binaryPropertyName,
          );
          const mimeType = binaryMeta.mimeType ?? "application/octet-stream";
          const fileName = withExtension(
            binaryMeta.fileName ?? "file",
            mimeType,
          );
          const formData = new FormData();
          formData.append(
            "files",
            new Blob([buffer], { type: mimeType }),
            fileName,
          );
          const response = (await this.helpers.httpRequest({
            method: "POST",
            url: `${baseUrl}/api/v4/files?channel_id=${encodeURIComponent(effectiveChannelId)}`,
            headers: {
              Authorization: `Bearer ${accessToken}`,
            },
            body: formData,
            json: true,
            skipSslCertificateValidation: allowUnauthorizedCerts,
          })) as FileUploadResponse;
          return response.file_infos[0].id;
        };

        // Step 1: Upload files (sequential or parallel)
        const uploadedFileIds: string[] = [];

        // Report a failure that leaves uploaded files without a post, with their IDs for cleanup
        const failAfterUpload = (summary: string, cause: Error): void => {
          const detailedMessage = `${summary}. uploaded_file_ids: ${uploadedFileIds.join(", ")}. Original error: ${cause.message}`;
          if (!this.continueOnFail()) {
            throw new NodeOperationError(this.getNode(), detailedMessage, {
              itemIndex: i,
            });
          }
          // With "Continue (using error output)", n8n routes an item to the error
          // branch only if its json has no keys beyond error/message/details, so
          // uploaded_file_ids there would send the failure to the success branch.
          returnData.push({
            json:
              this.getNode().onError === "continueErrorOutput"
                ? { error: detailedMessage }
                : { error: cause.message, uploaded_file_ids: uploadedFileIds },
            pairedItem: { item: i },
          });
        };

        let uploadFailure: { reason: unknown } | undefined;
        if (uploadFilesSequentially) {
          for (const propName of allFilePropNames) {
            try {
              uploadedFileIds.push(await uploadSingleFile(propName));
            } catch (reason) {
              uploadFailure = { reason };
              break;
            }
          }
        } else {
          // Wait for every upload, so that the IDs of all uploaded files are known
          const results = await Promise.allSettled(
            allFilePropNames.map(uploadSingleFile),
          );
          for (const result of results) {
            if (result.status === "fulfilled") {
              uploadedFileIds.push(result.value);
            } else {
              uploadFailure ??= { reason: result.reason };
            }
          }
        }

        if (uploadFailure) {
          if (uploadedFileIds.length === 0) throw uploadFailure.reason;
          failAfterUpload(
            "File upload failed after uploading some files",
            uploadFailure.reason as Error,
          );
          continue;
        }

        // Step 2: Resolve thread group key → root_id via Mattermost Preferences API
        const PREF_CATEGORY = "n8n_nodes_mattermost_threadmap";
        let threadRootPostId: string | null = null;
        const useThreadGroupKey = threadGroupKey && !rootId;

        if (useThreadGroupKey) {
          const prefName = threadPrefName(effectiveChannelId, threadGroupKey);
          const prefUrl = `${baseUrl}/api/v4/users/me/preferences/${PREF_CATEGORY}/name/${prefName}`;
          try {
            const pref = (await this.helpers.httpRequest({
              method: "GET",
              url: prefUrl,
              headers: { Authorization: `Bearer ${accessToken}` },
              json: true,
              skipSslCertificateValidation: allowUnauthorizedCerts,
            })) as { value: string };
            threadRootPostId = pref.value;
          } catch (prefErr) {
            const e = prefErr as Record<string, unknown>;
            const isNotFound =
              e.httpCode === "404" ||
              (e.response as Record<string, unknown> | undefined)?.status ===
                404 ||
              mattermostErrorId(prefErr) === "app.preference.get.app_error";
            if (!isNotFound) {
              if (uploadedFileIds.length > 0) {
                failAfterUpload(
                  "Thread lookup failed after uploading files",
                  prefErr as Error,
                );
                continue;
              }
              throw new NodeOperationError(
                this.getNode(),
                (prefErr as Error).message,
                { itemIndex: i },
              );
            }
          }
        }

        // Step 3: Build attachments
        const builtAttachments = buildAttachments(attachmentsParam);

        // Step 3: Build post body
        // Destructure specially-handled keys from extraBodyFields
        const {
          files: _ebfFiles,
          file_ids: ebfFileIds,
          props: ebfProps,
          channel_id: _ebfChannelId,
          message: ebfMessage,
          root_id: ebfRootId,
          ...ebfRest
        } = extraBodyFields;

        // Start with remaining extra fields as base (Pass 1)
        const postBody: IDataObject = { ...ebfRest };

        // UI wins on channel_id (always); testChannelId overrides when in test mode
        postBody.channel_id = effectiveChannelId;

        // message: UI wins if non-empty, else JSON value
        if (message) {
          postBody.message = message;
        } else if (ebfMessage) {
          postBody.message = ebfMessage;
        }

        // root_id: UI wins if non-empty, else thread group key lookup, else JSON value
        if (rootId) {
          postBody.root_id = rootId;
        } else if (threadRootPostId) {
          postBody.root_id = threadRootPostId;
        } else if (ebfRootId) {
          postBody.root_id = ebfRootId;
        }

        // file_ids: JSON first, then uploaded
        const jsonFileIdsList = Array.isArray(ebfFileIds)
          ? (ebfFileIds as string[])
          : [];
        const allFileIds = [...jsonFileIdsList, ...uploadedFileIds];
        if (allFileIds.length > 0) postBody.file_ids = allFileIds;

        // props: deep merge (JSON props first, UI attachments appended)
        const ebfPropsObj =
          typeof ebfProps === "object" &&
          ebfProps !== null &&
          !Array.isArray(ebfProps)
            ? (ebfProps as IDataObject)
            : {};
        const ebfAttachments = Array.isArray(ebfPropsObj.attachments)
          ? (ebfPropsObj.attachments as Attachment[])
          : [];
        const { attachments: _ebfAttachments, ...ebfPropsRest } = ebfPropsObj;
        const allAttachments = [...ebfAttachments, ...builtAttachments];

        if (allAttachments.length > 0 || Object.keys(ebfPropsRest).length > 0) {
          const finalProps: IDataObject = { ...(ebfPropsRest as IDataObject) };
          if (allAttachments.length > 0) {
            finalProps.attachments = allAttachments;
          }
          postBody.props = finalProps;
        }

        const linkedMessage = (body: IDataObject): string =>
          withExecutionLink(
            String(body.message ?? ""),
            executionLinkLine(this),
            executionLink,
          );

        // Content of the root post: its own if any is set, else that of the reply.
        // Never a mix, so that a short root message does not get the attachments
        // of the reply.
        const rootMessage = String(advancedOptions.rootPostMessage ?? "");
        const rootAttachments = buildAttachments(
          advancedOptions.rootPostAttachments as AttachmentsParam | undefined,
        );
        const hasOwnRootContent =
          rootMessage !== "" || rootAttachments.length > 0;
        const rootContent: IDataObject = hasOwnRootContent
          ? {
              message: rootMessage,
              props:
                rootAttachments.length > 0
                  ? { ...ebfPropsRest, attachments: rootAttachments }
                  : ebfPropsRest,
            }
          : { message: postBody.message ?? "", props: postBody.props ?? {} };

        const replyHasContent =
          Boolean(postBody.message) || allAttachments.length > 0;
        // With only files, there is nothing that an update of the root could show,
        // unless the root has its own content. A reply without anything is refused
        // by Mattermost, and must not leave a new root behind.
        const mayUpdateRoot =
          updateRootPost &&
          Boolean(useThreadGroupKey) &&
          (replyHasContent ||
            (hasOwnRootContent &&
              (allFileIds.length > 0 || executionLink !== "")));

        // Step 4: Create post
        const createPost = async (
          body: IDataObject,
          countLink = true,
        ): Promise<PostResponse> => {
          const rootPostId = body.root_id as string | undefined;
          const addLink =
            executionLink !== "" &&
            !(rootPostId && linkedThreads.has(rootPostId));
          const response = (await this.helpers.httpRequest({
            method: "POST",
            // A query parameter: Mattermost drops the matching key from props
            url: `${baseUrl}/api/v4/posts${silentPost ? "?silent=true" : ""}`,
            headers: {
              Authorization: `Bearer ${accessToken}`,
              "Content-Type": "application/json",
            },
            body: (addLink
              ? { ...body, message: linkedMessage(body) }
              : body) as unknown as Record<string, unknown>,
            json: true,
            skipSslCertificateValidation: allowUnauthorizedCerts,
          })) as PostResponse;
          if (addLink && countLink) {
            linkedThreads.add(rootPostId || response.id);
          }
          return response;
        };

        // A root post that later replies will overwrite is repeated as the first
        // reply (Step 6), so that the thread keeps its content. The files go to that
        // reply only, because Mattermost attaches a file to a single post. The link
        // in the root does not count, so that the first reply gets one that stays.
        let repeatAsReply = false;
        const createPostOrRoot = (body: IDataObject): Promise<PostResponse> => {
          repeatAsReply = mayUpdateRoot && !body.root_id;
          if (!repeatAsReply) return createPost(body);
          const { file_ids: _fileIds, ...rootBody } = body;
          return createPost({ ...rootBody, ...rootContent }, false);
        };

        // Report a failed post, with the IDs of the uploaded files for cleanup
        const failPost = (postError: unknown): void => {
          if (uploadedFileIds.length === 0) throw postError;
          failAfterUpload(
            "Post failed after uploading files",
            postError as Error,
          );
        };

        let postResponse: PostResponse;
        try {
          try {
            postResponse = await createPostOrRoot(postBody);
          } catch (postError) {
            // The saved root post is gone: post once more as if no mapping existed,
            // so that Step 5 replaces the mapping. Any other error could mean a
            // duplicate post or a split thread, and is not retried.
            if (
              threadRootPostId === null ||
              !INVALID_ROOT_ERROR_IDS.includes(
                mattermostErrorId(postError) ?? "",
              )
            ) {
              throw postError;
            }
            threadRootPostId = null;
            const { root_id: _staleRootId, ...retryBody } = postBody;
            if (ebfRootId) retryBody.root_id = ebfRootId;
            postResponse = await createPostOrRoot(retryBody);
          }
        } catch (postError) {
          failPost(postError);
          continue;
        }

        // Step 5: Save thread mapping when a new root post was created
        if (useThreadGroupKey && threadRootPostId === null) {
          const prefName = threadPrefName(effectiveChannelId, threadGroupKey);
          try {
            const me = (await this.helpers.httpRequest({
              method: "GET",
              url: `${baseUrl}/api/v4/users/me`,
              headers: { Authorization: `Bearer ${accessToken}` },
              json: true,
              skipSslCertificateValidation: allowUnauthorizedCerts,
            })) as { id: string };
            await this.helpers.httpRequest({
              method: "PUT",
              url: `${baseUrl}/api/v4/users/me/preferences`,
              headers: {
                Authorization: `Bearer ${accessToken}`,
                "Content-Type": "application/json",
              },
              body: [
                {
                  user_id: me.id,
                  category: PREF_CATEGORY,
                  name: prefName,
                  value: postResponse.id,
                },
              ] as unknown as Record<string, unknown>,
              json: true,
              skipSslCertificateValidation: allowUnauthorizedCerts,
            });
          } catch {
            // Silently ignored: post succeeded but mapping not saved.
            // Next invocation with the same key will create a new thread.
          }
        }

        // Step 6: Keep the history in the replies, and the latest state in the root
        let rootPostUpdated = false;
        let rootUpdateError: string | undefined;
        if (repeatAsReply) {
          // On failure, the item fails like any other reply. The mapping is already
          // saved, so a retry adds the missing reply instead of a second root.
          threadRootPostId = postResponse.id;
          try {
            postResponse = await createPost({
              ...postBody,
              root_id: threadRootPostId,
            });
          } catch (postError) {
            failPost(postError);
            continue;
          }
        } else if (mayUpdateRoot && threadRootPostId !== null) {
          try {
            await this.helpers.httpRequest({
              method: "PUT",
              url: `${baseUrl}/api/v4/posts/${threadRootPostId}/patch`,
              headers: {
                Authorization: `Bearer ${accessToken}`,
                "Content-Type": "application/json",
              },
              body: {
                // Always linked, unlike replies: this replaces the whole message,
                // including the link that an earlier item put there
                message: executionLink
                  ? linkedMessage(rootContent)
                  : rootContent.message,
                // Sent even if empty: Mattermost keeps the old attachments otherwise
                props: rootContent.props,
              },
              json: true,
              skipSslCertificateValidation: allowUnauthorizedCerts,
            });
            rootPostUpdated = true;
          } catch (error) {
            // Not a failure of the item: the reply exists, and a retry would repeat it
            rootUpdateError = describeError(error);
          }
        }

        const output: IDataObject = {
          post_id: postResponse.id,
          channel_id: postResponse.channel_id,
          message: postResponse.message,
          file_ids: postResponse.file_ids ?? [],
          create_at: postResponse.create_at,
        };
        if (useThreadGroupKey) {
          output.thread_group_key = threadGroupKey;
          output.thread_root_post_id = threadRootPostId;
          if (updateRootPost) output.root_post_updated = rootPostUpdated;
          if (rootUpdateError) output.root_update_error = rootUpdateError;
        }

        returnData.push({
          json: output,
          pairedItem: { item: i },
        });
      } catch (error) {
        if (this.continueOnFail()) {
          returnData.push({
            json: {
              error: (error as Error).message,
            },
            pairedItem: { item: i },
          });
          continue;
        }
        if (
          error instanceof NodeApiError ||
          error instanceof NodeOperationError
        ) {
          throw error;
        }
        throw new NodeOperationError(this.getNode(), error as Error, {
          itemIndex: i,
        });
      }
    }

    return [returnData];
  }
}
