import {
  type IDataObject,
  type IExecuteFunctions,
  type INodeExecutionData,
  type INodeProperties,
  type IWebhookDescription,
  type IWebhookFunctions,
  type IWebhookResponseData,
  NodeApiError,
  NodeOperationError,
  SEND_AND_WAIT_OPERATION,
  WAIT_INDEFINITELY,
} from "n8n-workflow";
import {
  CHANNEL_MODES,
  executionLinkLine,
  toChannelId,
  withExecutionLink,
} from "./helpers";

const UNIT_MS: Record<string, number> = {
  minutes: 60_000,
  hours: 3_600_000,
  days: 86_400_000,
};

/** What Mattermost sends when someone presses a button (the fields used here). */
interface ButtonPress {
  user_id?: string;
  user_name?: string;
  post_id?: string;
  channel_id?: string;
  context?: { message?: string; label?: string };
}

/**
 * Only POST: Mattermost always uses it, so that opening the URL in a browser or a
 * link preview never counts as a response.
 */
export const sendAndWaitWebhooks: IWebhookDescription[] = [
  {
    name: "default",
    httpMethod: "POST",
    responseMode: "onReceived",
    path: "={{ $nodeId }}",
    restartWebhook: true,
    isFullPath: true,
  },
];

const displayOptions: INodeProperties["displayOptions"] = {
  show: { operation: [SEND_AND_WAIT_OPERATION] },
};

export const SEND_AND_WAIT_PROPERTIES: INodeProperties[] = [
  {
    displayName: "Message",
    name: "message",
    displayOptions,
    type: "string",
    typeOptions: {
      rows: 4,
    },
    required: true,
    default: "",
    description: "The message above the buttons (Markdown supported)",
  },
  {
    displayName: "Buttons",
    name: "approvalType",
    displayOptions,
    type: "options",
    options: [
      { name: "Approve and Decline", value: "double" },
      { name: "Approve Only", value: "single" },
    ],
    default: "double",
    description: "The buttons to show below the message",
  },
  {
    displayName: "Approvers (optional)",
    name: "approvers",
    displayOptions,
    type: "string",
    default: "",
    placeholder: "e.g. alice, bob",
    description:
      "Comma-separated usernames or user IDs of those who may respond. If someone else presses a button, only they see a notice, and the node keeps waiting. If empty, everyone in the channel may respond.",
  },
  {
    displayName: "Options",
    name: "options",
    displayOptions,
    type: "collection",
    placeholder: "Add Option",
    default: {},
    options: [
      {
        displayName: "Approve Button Label",
        name: "approveLabel",
        type: "string",
        default: "Approve",
      },
      {
        displayName: "Callback Base URL",
        name: "callbackBaseUrl",
        type: "string",
        default: "",
        placeholder: "e.g. http://n8n:5678",
        description:
          "Scheme, host and port at which the Mattermost server reaches n8n, if it cannot use the public URL of n8n. Internal addresses must be allowed in Mattermost under Allow untrusted internal connections to.",
      },
      {
        displayName: "Channel for Test Run",
        name: "testChannelId",
        type: "resourceLocator",
        default: { mode: "list", value: "" },
        description:
          "When set, the message is sent to this channel instead of Channel during test executions",
        modes: CHANNEL_MODES,
      },
      {
        displayName: "Decline Button Label",
        name: "declineLabel",
        type: "string",
        default: "Decline",
      },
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
          "Where to add a line that links to this n8n execution, with the workflow name and the execution mode (test or production)",
      },
      {
        displayName: "Limit Wait Time",
        name: "limitWaitTime",
        type: "fixedCollection",
        default: { values: { amount: 1, unit: "hours" } },
        description:
          "How long to wait for a response. After that, the workflow continues with the input of this node and without data.approved.",
        options: [
          {
            displayName: "Values",
            name: "values",
            values: [
              {
                displayName: "Amount",
                name: "amount",
                type: "number",
                typeOptions: { minValue: 0, numberPrecision: 2 },
                default: 1,
              },
              {
                displayName: "Unit",
                name: "unit",
                type: "options",
                options: [
                  { name: "Minutes", value: "minutes" },
                  { name: "Hours", value: "hours" },
                  { name: "Days", value: "days" },
                ],
                default: "hours",
              },
            ],
          },
        ],
      },
    ],
  },
];

function splitApprovers(list: string): string[] {
  return list
    .split(",")
    .map((name) => name.trim().replace(/^@/, "").toLowerCase())
    .filter((name) => name.length > 0);
}

/** Reads Approvers. A value without any name must not open the buttons to everyone. */
function readApprovers(ctx: IExecuteFunctions): string[] {
  const value = ctx.getNodeParameter("approvers", 0, "");
  if (value === "") return [];
  const approvers = typeof value === "string" ? splitApprovers(value) : [];
  if (approvers.length === 0) {
    throw new NodeOperationError(ctx.getNode(), "Approvers has no names", {
      description:
        "Enter usernames or user IDs separated by commas, or leave the field empty to let everyone in the channel respond.",
      itemIndex: 0,
    });
  }
  return approvers;
}

function readWaitTill(ctx: IExecuteFunctions, options: IDataObject): Date {
  const limit = (options.limitWaitTime as IDataObject | undefined)?.values as
    | { amount?: number; unit?: string }
    | undefined;
  if (!limit) return WAIT_INDEFINITELY;
  const waitTill = new Date(
    Date.now() + Number(limit.amount ?? 1) * UNIT_MS[limit.unit ?? "hours"],
  );
  if (!(waitTill.getTime() > Date.now())) {
    throw new NodeOperationError(
      ctx.getNode(),
      "Limit Wait Time must be longer than 0",
      { itemIndex: 0 },
    );
  }
  return waitTill;
}

/** Returns a function that moves a resume URL to the host of Callback Base URL. */
function callbackUrlMapper(
  ctx: IExecuteFunctions,
  baseUrl: string,
): (resumeUrl: string) => string {
  if (!baseUrl) return (resumeUrl) => resumeUrl;
  let base: URL | undefined;
  try {
    base = new URL(baseUrl);
  } catch {
    // Reported below
  }
  if (
    !base ||
    !["http:", "https:"].includes(base.protocol) ||
    base.pathname !== "/" ||
    base.search ||
    base.hash
  ) {
    throw new NodeOperationError(
      ctx.getNode(),
      "Callback Base URL must be an http or https URL without a path",
      { itemIndex: 0 },
    );
  }
  const { origin } = base;
  return (resumeUrl) => {
    // The signature covers the path and the query, but not the host
    const { pathname, search } = new URL(resumeUrl);
    return `${origin}${pathname}${search}`;
  };
}

/** Posts one message with buttons, whatever the number of items, and waits. */
export async function sendAndWait(
  ctx: IExecuteFunctions,
): Promise<INodeExecutionData[][]> {
  try {
    const options = ctx.getNodeParameter("options", 0, {}) as IDataObject;
    const testChannelId = toChannelId(options.testChannelId);
    const channelId =
      testChannelId && ctx.getMode() === "manual"
        ? testChannelId
        : toChannelId(ctx.getNodeParameter("channelId", 0));
    const rootId = ctx.getNodeParameter("rootId", 0, "") as string;

    const text = String(ctx.getNodeParameter("message", 0) ?? "");
    const message = options.executionLink
      ? withExecutionLink(
          text,
          executionLinkLine(ctx),
          options.executionLink as string,
        )
      : text;

    const approvers = readApprovers(ctx);
    const waitTill = readWaitTill(ctx, options);
    const toCallbackUrl = callbackUrlMapper(
      ctx,
      String(options.callbackBaseUrl ?? "").trim(),
    );

    const button = (approved: boolean, label: string, style: string) => ({
      id: approved ? "approve" : "decline",
      type: "button",
      name: label,
      style,
      integration: {
        // The approvers are part of the signed URL: an expression could give another
        // result when the button is pressed
        url: toCallbackUrl(
          ctx.getSignedResumeUrl({
            approved: String(approved),
            ...(approvers.length > 0 && { approvers: approvers.join(",") }),
          }),
        ),
        // Mattermost sends this back, but does not show it to users
        context: { message, label },
      },
    });
    const actions = [
      button(true, (options.approveLabel as string) || "Approve", "primary"),
    ];
    if (ctx.getNodeParameter("approvalType", 0, "double") === "double") {
      actions.push(
        button(false, (options.declineLabel as string) || "Decline", "danger"),
      );
    }

    const credentials = await ctx.getCredentials("mattermostApi");
    await ctx.helpers.httpRequest({
      method: "POST",
      url: `${(credentials.baseUrl as string).replace(/\/$/, "")}/api/v4/posts`,
      headers: {
        Authorization: `Bearer ${credentials.accessToken}`,
        "Content-Type": "application/json",
      },
      body: {
        channel_id: channelId,
        message,
        ...(rootId && { root_id: rootId }),
        props: { attachments: [{ actions }] },
      },
      json: true,
      skipSslCertificateValidation:
        credentials.allowUnauthorizedCerts as boolean,
    });

    await ctx.putExecutionToWait(waitTill);
    // n8n replaces this with the response, or keeps it if the wait time is over
    return [ctx.getInputData()];
  } catch (error) {
    if (ctx.continueOnFail()) {
      return [
        [
          {
            json: { error: (error as Error).message },
            pairedItem: { item: 0 },
          },
        ],
      ];
    }
    if (error instanceof NodeApiError || error instanceof NodeOperationError) {
      throw error;
    }
    throw new NodeOperationError(ctx.getNode(), error as Error, {
      itemIndex: 0,
    });
  }
}

/**
 * Handles a pressed button. n8n has already checked the signature of the URL, which
 * only the Mattermost server knows, so the user in the body can be trusted.
 */
export async function handleButtonPress(
  ctx: IWebhookFunctions,
): Promise<IWebhookResponseData> {
  const query = ctx.getQueryData() as { approved?: string; approvers?: string };
  const press = ctx.getBodyData() as ButtonPress;
  const response = ctx.getResponseObject();

  if (!press.user_id) {
    response.status(400).json({ error: "Not a button press from Mattermost" });
    return { noWebhookResponse: true };
  }

  const username = press.user_name ?? "";
  if (query.approvers !== undefined) {
    const approvers = splitApprovers(String(query.approvers));
    if (
      !approvers.includes(press.user_id) &&
      !approvers.includes(username.toLowerCase())
    ) {
      // Without workflowData, the execution keeps waiting
      response.status(200).json({
        ephemeral_text: "You are not allowed to respond to this request.",
      });
      return { noWebhookResponse: true };
    }
  }

  const approved = query.approved === "true";
  const { message = "", label = approved ? "Approve" : "Decline" } =
    press.context ?? {};
  const outcome = `${approved ? "✅" : "❌"} **${label}** (@${username})`;

  return {
    webhookResponse: {
      // Empty props remove the buttons
      update: { message: `${message}\n\n${outcome}`, props: {} },
    },
    workflowData: [
      [
        {
          json: {
            data: {
              approved,
              respondedAt: new Date().toISOString(),
              responder: { id: press.user_id, username },
              post_id: press.post_id,
              channel_id: press.channel_id,
            },
          },
        },
      ],
    ],
  };
}
