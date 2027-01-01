import { describe, expect, it } from "bun:test";
import {
  type IDataObject,
  type IExecuteFunctions,
  type INode,
  type INodeProperties,
  type IWebhookFunctions,
  NodeHelpers,
  WAIT_INDEFINITELY,
} from "n8n-workflow";
import { Mattermost } from "../src/nodes/Mattermost/Mattermost.node";

const CHANNEL = { __rl: true, mode: "id", value: "chan-1" };

interface Action {
  id: string;
  name: string;
  style: string;
  integration: { url: string; context: IDataObject };
}

/** Runs the operation, and returns what it posted and how long it waits. */
async function run(
  parameters: IDataObject = {},
  overrides: {
    mode?: string;
    continueOnFail?: boolean;
    items?: number;
    httpRequest?: () => Promise<unknown>;
  } = {},
) {
  const requests: Array<{ url: string; body: IDataObject }> = [];
  const waits: Date[] = [];
  const values: IDataObject = {
    operation: "sendAndWait",
    channelId: CHANNEL,
    message: "Move 5 files?",
    ...parameters,
  };
  const items = Array.from({ length: overrides.items ?? 1 }, (_, n) => ({
    json: { n },
  }));
  const ctx = {
    getInputData: () => items,
    getNodeParameter: (name: string, _index: number, fallback?: unknown) =>
      values[name] ?? fallback,
    getCredentials: async () => ({
      baseUrl: "https://mattermost.example.com/",
      accessToken: "test-token",
    }),
    getNode: () => ({ name: "Mattermost", parameters: {} }),
    getMode: () => overrides.mode ?? "trigger",
    getWorkflow: () => ({ id: "wf-1", name: "Clean Up" }),
    getExecutionId: () => "42",
    getInstanceBaseUrl: () => "https://n8n.example.com/",
    getSignedResumeUrl: (query: Record<string, string>) =>
      `https://n8n.example.com/webhook-waiting/42/node-1?${new URLSearchParams(query)}&signature=abc`,
    putExecutionToWait: async (waitTill: Date) => {
      waits.push(waitTill);
    },
    continueOnFail: () => overrides.continueOnFail ?? false,
    helpers: {
      httpRequest: async (request: { url: string; body: IDataObject }) => {
        requests.push(request);
        return overrides.httpRequest?.() ?? { id: "post-1" };
      },
    },
  } as unknown as IExecuteFunctions;
  const output = await new Mattermost().execute.call(ctx);
  const props = requests[0]?.body.props as
    | { attachments: Array<{ actions: Action[] }> }
    | undefined;
  return {
    output,
    requests,
    waits,
    body: requests[0]?.body,
    actions: props?.attachments[0].actions ?? [],
  };
}

/** Presses a button, and returns the reply to Mattermost and the output. */
async function press(query: IDataObject, body: IDataObject) {
  const sent: { status?: number; json?: IDataObject } = {};
  const response = {
    status(code: number) {
      sent.status = code;
      return response;
    },
    json(data: IDataObject) {
      sent.json = data;
    },
  };
  const ctx = {
    getQueryData: () => query,
    getBodyData: () => body,
    getResponseObject: () => response,
  } as unknown as IWebhookFunctions;
  const result = await new Mattermost().webhook.call(ctx);
  return { result, sent };
}

const ALICE = {
  user_id: "id-alice",
  user_name: "alice",
  post_id: "post-1",
  channel_id: "chan-1",
  context: { message: "Move 5 files?", label: "Approve" },
};

describe("Send and Wait — description", () => {
  const { description } = new Mattermost();
  const visible = (parameters: IDataObject): string[] =>
    description.properties
      .filter((property: INodeProperties) =>
        NodeHelpers.displayParameter(
          parameters as INode["parameters"],
          property,
          { typeVersion: 1 },
          description,
        ),
      )
      .map(({ name }) => name);

  it("keeps posting as the default operation", () => {
    const operation = description.properties.find(
      ({ name }) => name === "operation",
    );
    expect(operation?.default).toBe("post");
  });

  it("shows only the fields of the chosen operation", () => {
    expect(visible({ operation: "post" })).toEqual([
      "operation",
      "channelId",
      "message",
      "rootId",
      "files",
      "attachments",
      "advancedOptions",
    ]);
    expect(visible({ operation: "sendAndWait" })).toEqual([
      "operation",
      "channelId",
      "rootId",
      "message",
      "approvalType",
      "approvers",
      "options",
    ]);
  });

  it("accepts only POST, so that opening the URL is not a response", () => {
    expect(description.webhooks?.map((w) => w.httpMethod)).toEqual(["POST"]);
    expect(description.webhooks?.[0].restartWebhook).toBe(true);
  });
});

describe("Send and Wait — execute", () => {
  it("posts one message with two buttons and waits without limit", async () => {
    const { requests, body, actions, waits, output } = await run(
      {},
      { items: 3 },
    );
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe("https://mattermost.example.com/api/v4/posts");
    expect(body?.channel_id).toBe("chan-1");
    expect(body?.message).toBe("Move 5 files?");
    expect(body).not.toHaveProperty("root_id");
    expect(actions.map(({ name, style }) => [name, style])).toEqual([
      ["Approve", "primary"],
      ["Decline", "danger"],
    ]);
    expect(actions.map((a) => a.integration.url)).toEqual([
      "https://n8n.example.com/webhook-waiting/42/node-1?approved=true&signature=abc",
      "https://n8n.example.com/webhook-waiting/42/node-1?approved=false&signature=abc",
    ]);
    expect(waits).toEqual([WAIT_INDEFINITELY]);
    expect(output[0]).toHaveLength(3);
  });

  it("can show only the approve button, with own labels and in a thread", async () => {
    const { actions, body } = await run({
      approvalType: "single",
      rootId: "root-1",
      options: { approveLabel: "承認" },
    });
    expect(actions.map(({ name }) => name)).toEqual(["承認"]);
    expect(actions[0].integration.context.label).toBe("承認");
    expect(body?.root_id).toBe("root-1");
  });

  it("signs the normalized approvers with the URL", async () => {
    const { actions } = await run({ approvers: "@Alice, id-bob ," });
    for (const { integration } of actions) {
      expect(new URL(integration.url).searchParams.get("approvers")).toBe(
        "alice,id-bob",
      );
    }
  });

  it("refuses approvers without a name instead of letting everyone respond", async () => {
    for (const approvers of [" , ", " ", ["alice"]]) {
      await expect(run({ approvers })).rejects.toThrow(
        "Approvers has no names",
      );
    }
  });

  it("moves the buttons to the callback base URL and keeps path and query", async () => {
    for (const callbackBaseUrl of ["http://n8n:5678", "http://n8n:5678/"]) {
      const { actions } = await run({ options: { callbackBaseUrl } });
      expect(actions[0].integration.url).toBe(
        "http://n8n:5678/webhook-waiting/42/node-1?approved=true&signature=abc",
      );
    }
  });

  it("refuses an invalid callback base URL before posting", async () => {
    for (const callbackBaseUrl of ["n8n:5678", "nope", "http://n8n/path"]) {
      await expect(run({ options: { callbackBaseUrl } })).rejects.toThrow(
        "Callback Base URL must be",
      );
    }
  });

  it("limits the wait time", async () => {
    const before = Date.now();
    const { waits } = await run({
      options: { limitWaitTime: { values: { amount: 2, unit: "days" } } },
    });
    const waited = waits[0].getTime() - before;
    expect(waited).toBeGreaterThanOrEqual(2 * 86_400_000);
    expect(waited).toBeLessThan(2 * 86_400_000 + 5_000);
  });

  it("refuses a wait time of zero or an invalid one before posting", async () => {
    for (const values of [{ amount: 0 }, { amount: 1, unit: "years" }]) {
      const { output, requests } = await run(
        { options: { limitWaitTime: { values } } },
        { continueOnFail: true },
      );
      expect(output[0][0].json.error).toContain("Limit Wait Time");
      expect(requests).toHaveLength(0);
    }
  });

  it("uses the channel for test runs only in test runs", async () => {
    const options = { testChannelId: { ...CHANNEL, value: "test-1" } };
    const test = await run({ options }, { mode: "manual" });
    const production = await run({ options });
    expect(test.body?.channel_id).toBe("test-1");
    expect(production.body?.channel_id).toBe("chan-1");
  });

  it("adds the execution link, also to the message after the response", async () => {
    const { body, actions } = await run({ options: { executionLink: "end" } });
    expect(body?.message).toBe(
      "Move 5 files?\n\n[Clean Up](https://n8n.example.com/workflow/wf-1/executions/42) `production`",
    );
    expect(actions[0].integration.context.message).toBe(
      body?.message as string,
    );
  });

  it("does not wait if the post fails", async () => {
    const httpRequest = async () => {
      throw new Error("Forbidden");
    };
    await expect(run({}, { httpRequest })).rejects.toThrow("Forbidden");
    const { output, waits } = await run(
      {},
      { httpRequest, continueOnFail: true },
    );
    expect(output).toEqual([
      [{ json: { error: "Forbidden" }, pairedItem: { item: 0 } }],
    ]);
    expect(waits).toHaveLength(0);
  });
});

describe("Send and Wait — button press", () => {
  it("returns the decision and replaces the buttons", async () => {
    const { result } = await press({ approved: "true" }, ALICE);
    expect(result.webhookResponse).toEqual({
      update: {
        message: "Move 5 files?\n\n✅ **Approve** (@alice)",
        props: {},
      },
    });
    expect(result.workflowData?.[0][0].json.data).toEqual({
      approved: true,
      respondedAt: expect.any(String),
      responder: { id: "id-alice", username: "alice" },
      post_id: "post-1",
      channel_id: "chan-1",
    });
  });

  it("declines unless the URL says approved=true", async () => {
    for (const query of [{ approved: "false" }, {}]) {
      const { result } = await press(query, ALICE);
      const data = result.workflowData?.[0][0].json.data as IDataObject;
      expect(data.approved).toBe(false);
    }
  });

  it("accepts an approver by username or ID", async () => {
    for (const approvers of ["bob,alice", "id-alice"]) {
      const { result } = await press({ approved: "true", approvers }, ALICE);
      expect(result.workflowData).toBeDefined();
    }
  });

  it("tells others that they may not respond, and keeps waiting", async () => {
    for (const approvers of ["bob", "ali", ""]) {
      const { result, sent } = await press(
        { approved: "true", approvers },
        ALICE,
      );
      expect(result).toEqual({ noWebhookResponse: true });
      expect(sent.status).toBe(200);
      expect(sent.json?.ephemeral_text).toContain("not allowed");
    }
  });

  it("refuses a request without a user, and keeps waiting", async () => {
    const { result, sent } = await press({ approved: "true" }, {});
    expect(result).toEqual({ noWebhookResponse: true });
    expect(sent.status).toBe(400);
  });
});
