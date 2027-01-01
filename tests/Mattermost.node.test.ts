import { describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import {
  type IExecuteFunctions,
  type ILoadOptionsFunctions,
  type INode,
  type INodeExecutionData,
  NodeHelpers,
} from "n8n-workflow";
import { Mattermost } from "../src/nodes/Mattermost/Mattermost.node";

// Minimal mock factory for IExecuteFunctions
function createMockExecuteFunctions(
  overrides: Partial<{
    getInputData: () => INodeExecutionData[];
    getNodeParameter: (paramName: string, itemIndex: number) => unknown;
    getCredentials: () => Promise<Record<string, unknown>>;
    httpRequest: (...args: unknown[]) => Promise<unknown>;
    assertBinaryData: (
      index: number,
      prop: string,
    ) => { fileName: string; mimeType: string };
    getBinaryDataBuffer: (index: number, prop: string) => Promise<Buffer>;
    continueOnFail: () => boolean;
    getMode: () => string;
    onError: string;
    workflowName: string;
  }>,
): IExecuteFunctions {
  const defaults = {
    getInputData: () => [{ json: {} }] as INodeExecutionData[],
    getNodeParameter: (_paramName: string, _itemIndex: number) => {
      if (_paramName === "advancedOptions") return {};
      return "";
    },
    getCredentials: async () => ({
      baseUrl: "https://mattermost.example.com",
      accessToken: "test-token",
      allowUnauthorizedCerts: false,
    }),
    httpRequest: async () => ({
      id: "post-id-1",
      channel_id: "chan-1",
      message: "hello",
      file_ids: [],
      create_at: 1234567890000,
    }),
    assertBinaryData: (_index: number, _prop: string) => ({
      fileName: "test.txt",
      mimeType: "text/plain",
    }),
    getBinaryDataBuffer: async () => Buffer.from("file content"),
    continueOnFail: () => false,
    getMode: () => "manual",
    onError: undefined as string | undefined,
    workflowName: "Daily Report",
  };

  const merged = { ...defaults, ...overrides };

  return {
    getInputData: merged.getInputData,
    getNodeParameter:
      merged.getNodeParameter as IExecuteFunctions["getNodeParameter"],
    getCredentials:
      merged.getCredentials as IExecuteFunctions["getCredentials"],
    getNode: () => ({
      name: "Mattermost",
      type: "mattermost",
      typeVersion: 1,
      position: [0, 0],
      id: "node-1",
      parameters: {},
      onError: merged.onError,
    }),
    continueOnFail: merged.continueOnFail,
    getMode: merged.getMode,
    getWorkflow: () => ({ id: "wf-1", name: merged.workflowName }),
    getExecutionId: () => "42",
    getInstanceBaseUrl: () => "https://n8n.example.com/",
    helpers: {
      httpRequest:
        merged.httpRequest as IExecuteFunctions["helpers"]["httpRequest"],
      assertBinaryData:
        merged.assertBinaryData as IExecuteFunctions["helpers"]["assertBinaryData"],
      getBinaryDataBuffer:
        merged.getBinaryDataBuffer as IExecuteFunctions["helpers"]["getBinaryDataBuffer"],
    },
  } as unknown as IExecuteFunctions;
}

describe("Mattermost node description", () => {
  it("has correct name and display name", () => {
    const node = new Mattermost();
    expect(node.description.name).toBe("mattermost");
    expect(node.description.displayName).toBe("Mattermost @a24k");
  });

  it("sets usableAsTool to true", () => {
    const node = new Mattermost();
    expect(node.description.usableAsTool).toBe(true);
  });

  it("uses mattermostApi credential", () => {
    const node = new Mattermost();
    const creds = node.description.credentials ?? [];
    expect(creds.some((c) => c.name === "mattermostApi")).toBe(true);
  });

  it("has required properties channelId, message, rootId, files, attachments, advancedOptions", () => {
    const node = new Mattermost();
    const names = node.description.properties.map((p) => p.name);
    expect(names).toContain("channelId");
    expect(names).toContain("message");
    expect(names).toContain("rootId");
    expect(names).toContain("files");
    expect(names).toContain("attachments");
    expect(names).toContain("advancedOptions");
  });

  it("files is a plain string type (comma-separated input)", () => {
    const node = new Mattermost();
    const filesProp = node.description.properties.find(
      (p) => p.name === "files",
    );
    expect(filesProp?.type).toBe("string");
    expect(filesProp?.typeOptions?.multipleValues).toBeUndefined();
  });

  it("advancedOptions contains uploadFilesSequentially and extraBodyFields options", () => {
    const node = new Mattermost();
    const advProp = node.description.properties.find(
      (p) => p.name === "advancedOptions",
    );
    expect(advProp).toBeDefined();
    expect(advProp?.type).toBe("collection");
    const optionNames = (
      advProp?.options as Array<{ name: string }> | undefined
    )?.map((o) => o.name);
    expect(optionNames).toContain("uploadFilesSequentially");
    expect(optionNames).toContain("extraBodyFields");
  });

  it("uploadFilesSequentially defaults to false", () => {
    const node = new Mattermost();
    const advProp = node.description.properties.find(
      (p) => p.name === "advancedOptions",
    );
    const seqOpt = (
      advProp?.options as Array<{ name: string; default: unknown }> | undefined
    )?.find((o) => o.name === "uploadFilesSequentially");
    expect(seqOpt?.default).toBe(false);
  });
});

describe("Mattermost execute — plain post", () => {
  it("posts a plain message and returns normalized output", async () => {
    const requests: unknown[] = [];
    const ctx = createMockExecuteFunctions({
      getNodeParameter: (param: string) => {
        if (param === "channelId") return "chan-1";
        if (param === "message") return "Hello world";
        if (param === "rootId") return "";
        if (param === "files") return "";
        if (param === "attachments") return {};
        if (param === "advancedOptions") return {};
        return "";
      },
      httpRequest: async (opts: unknown) => {
        requests.push(opts);
        return {
          id: "post-1",
          channel_id: "chan-1",
          message: "Hello world",
          file_ids: [],
          create_at: 111,
        };
      },
    });

    const node = new Mattermost();
    const result = await node.execute.call(ctx);

    expect(result[0]).toHaveLength(1);
    expect(result[0][0].json).toEqual({
      post_id: "post-1",
      channel_id: "chan-1",
      message: "Hello world",
      file_ids: [],
      create_at: 111,
    });
    expect(requests).toHaveLength(1); // only the POST /posts call
  });

  it("strips trailing slash from baseUrl", async () => {
    const urls: string[] = [];
    const ctx = createMockExecuteFunctions({
      getCredentials: async () => ({
        baseUrl: "https://mm.example.com/",
        accessToken: "tok",
        allowUnauthorizedCerts: false,
      }),
      getNodeParameter: (param: string) => {
        if (param === "channelId") return "chan-x";
        if (param === "files") return "";
        if (param === "attachments") return {};
        if (param === "advancedOptions") return {};
        return "";
      },
      httpRequest: async (opts: unknown) => {
        urls.push((opts as { url: string }).url);
        return {
          id: "p",
          channel_id: "chan-x",
          message: "",
          file_ids: [],
          create_at: 0,
        };
      },
    });

    const node = new Mattermost();
    await node.execute.call(ctx);
    expect(urls[0]).toBe("https://mm.example.com/api/v4/posts");
  });

  it("includes root_id in post body when set", async () => {
    const bodies: unknown[] = [];
    const ctx = createMockExecuteFunctions({
      getNodeParameter: (param: string) => {
        if (param === "channelId") return "chan-1";
        if (param === "message") return "reply";
        if (param === "rootId") return "parent-post-id";
        if (param === "files") return "";
        if (param === "attachments") return {};
        if (param === "advancedOptions") return {};
        return "";
      },
      httpRequest: async (opts: unknown) => {
        bodies.push((opts as { body: unknown }).body);
        return {
          id: "p2",
          channel_id: "chan-1",
          message: "reply",
          file_ids: [],
          create_at: 0,
        };
      },
    });

    const node = new Mattermost();
    await node.execute.call(ctx);
    expect((bodies[0] as Record<string, unknown>).root_id).toBe(
      "parent-post-id",
    );
  });
});

describe("Mattermost execute — file upload", () => {
  it("uploads files then creates post with file_ids", async () => {
    const requests: Array<{
      url: string;
      method: string;
      body?: unknown;
      formData?: unknown;
    }> = [];
    const ctx = createMockExecuteFunctions({
      getNodeParameter: (param: string) => {
        if (param === "channelId") return "chan-1";
        if (param === "message") return "with file";
        if (param === "rootId") return "";
        if (param === "files") return "data";
        if (param === "attachments") return {};
        if (param === "advancedOptions") return {};
        return "";
      },
      httpRequest: async (opts: unknown) => {
        const o = opts as {
          url: string;
          method: string;
          body?: unknown;
          formData?: unknown;
        };
        requests.push(o);
        if (o.url.includes("/api/v4/files")) {
          return { file_infos: [{ id: "file-id-1" }] };
        }
        return {
          id: "post-1",
          channel_id: "chan-1",
          message: "with file",
          file_ids: ["file-id-1"],
          create_at: 0,
        };
      },
    });

    const node = new Mattermost();
    const result = await node.execute.call(ctx);

    // 1 upload + 1 post
    expect(requests).toHaveLength(2);
    expect(requests[0].url).toMatch(/\/api\/v4\/files\?channel_id=chan-1/);
    expect((requests[1].body as Record<string, unknown>).file_ids).toEqual([
      "file-id-1",
    ]);
    expect(result[0][0].json.file_ids).toEqual(["file-id-1"]);
  });

  it("uploads multiple files in parallel when comma-separated names given", async () => {
    const uploadedUrls: string[] = [];
    let fileIdCounter = 0;
    const ctx = createMockExecuteFunctions({
      getNodeParameter: (param: string) => {
        if (param === "channelId") return "chan-multi";
        if (param === "message") return "";
        if (param === "rootId") return "";
        if (param === "files") return "data, image, report";
        if (param === "attachments") return {};
        if (param === "advancedOptions") return {};
        return "";
      },
      assertBinaryData: (_index: number, _prop: string) => ({
        fileName: `${_prop}.txt`,
        mimeType: "text/plain",
      }),
      httpRequest: async (opts: unknown) => {
        const o = opts as { url: string; method: string; body?: unknown };
        if (o.url.includes("/api/v4/files")) {
          uploadedUrls.push(o.url);
          return { file_infos: [{ id: `fid-${++fileIdCounter}` }] };
        }
        return {
          id: "post-multi",
          channel_id: "chan-multi",
          message: "",
          file_ids: ["fid-1", "fid-2", "fid-3"],
          create_at: 0,
        };
      },
    });

    const node = new Mattermost();
    const result = await node.execute.call(ctx);

    // 3 parallel uploads + 1 post
    expect(uploadedUrls).toHaveLength(3);
    expect(uploadedUrls.every((u) => u.includes("channel_id=chan-multi"))).toBe(
      true,
    );
    const postFileIds = result[0][0].json.file_ids as string[];
    expect(postFileIds).toHaveLength(3);
    expect(postFileIds).toContain("fid-1");
    expect(postFileIds).toContain("fid-2");
    expect(postFileIds).toContain("fid-3");
  });

  it("surfaces uploaded_file_ids on post failure with continueOnFail", async () => {
    let _callCount = 0;
    const ctx = createMockExecuteFunctions({
      continueOnFail: () => true,
      getNodeParameter: (param: string) => {
        if (param === "channelId") return "chan-1";
        if (param === "files") return "data";
        if (param === "attachments") return {};
        if (param === "advancedOptions") return {};
        return "";
      },
      httpRequest: async (opts: unknown) => {
        _callCount++;
        const o = opts as { url: string };
        if (o.url.includes("/api/v4/files")) {
          return { file_infos: [{ id: "file-id-orphan" }] };
        }
        throw new Error("Post failed");
      },
    });

    const node = new Mattermost();
    const result = await node.execute.call(ctx);

    expect(result[0][0].json).toMatchObject({
      error: "Post failed",
      uploaded_file_ids: ["file-id-orphan"],
    });
  });
});

describe("Mattermost execute — sequential upload", () => {
  it("uploads files one at a time in order when uploadFilesSequentially is true", async () => {
    const uploadOrder: string[] = [];
    let fileIdCounter = 0;
    const ctx = createMockExecuteFunctions({
      getNodeParameter: (param: string) => {
        if (param === "channelId") return "chan-seq";
        if (param === "files") return "file1, file2, file3";
        if (param === "attachments") return {};
        if (param === "advancedOptions")
          return { uploadFilesSequentially: true };
        return "";
      },
      assertBinaryData: (_index: number, prop: string) => ({
        fileName: `${prop}.txt`,
        mimeType: "text/plain",
      }),
      httpRequest: async (opts: unknown) => {
        const o = opts as { url: string; body?: unknown };
        if (o.url.includes("/api/v4/files")) {
          // Record which binary property was requested via URL
          uploadOrder.push(o.url);
          return { file_infos: [{ id: `seq-fid-${++fileIdCounter}` }] };
        }
        return {
          id: "post-seq",
          channel_id: "chan-seq",
          message: "",
          file_ids: ["seq-fid-1", "seq-fid-2", "seq-fid-3"],
          create_at: 0,
        };
      },
    });

    const node = new Mattermost();
    const result = await node.execute.call(ctx);

    // 3 uploads + 1 post
    expect(uploadOrder).toHaveLength(3);
    // All uploads go to the correct channel
    expect(uploadOrder.every((u) => u.includes("channel_id=chan-seq"))).toBe(
      true,
    );
    // File IDs are passed to post in order
    expect(
      (result[0][0].json.file_ids as string[]).every((id) =>
        id.startsWith("seq-fid-"),
      ),
    ).toBe(true);
  });

  it("post body contains file_ids in upload order for sequential mode", async () => {
    const bodies: unknown[] = [];
    let callSeq = 0;
    const ctx = createMockExecuteFunctions({
      getNodeParameter: (param: string) => {
        if (param === "channelId") return "chan-ord";
        if (param === "files") return "alpha, beta";
        if (param === "attachments") return {};
        if (param === "advancedOptions")
          return { uploadFilesSequentially: true };
        return "";
      },
      assertBinaryData: (_index: number, prop: string) => ({
        fileName: `${prop}.png`,
        mimeType: "image/png",
      }),
      httpRequest: async (opts: unknown) => {
        const o = opts as { url: string; body?: unknown };
        if (o.url.includes("/api/v4/files")) {
          return { file_infos: [{ id: `id-${++callSeq}` }] };
        }
        bodies.push(o.body);
        return {
          id: "post-ord",
          channel_id: "chan-ord",
          message: "",
          file_ids: [],
          create_at: 0,
        };
      },
    });

    const node = new Mattermost();
    await node.execute.call(ctx);

    const postBody = bodies[0] as Record<string, unknown>;
    // file_ids must be in the same order as the upload sequence
    expect(postBody.file_ids).toEqual(["id-1", "id-2"]);
  });

  it("surfaces uploaded_file_ids for mid-sequence failure with continueOnFail", async () => {
    let uploadCount = 0;
    const ctx = createMockExecuteFunctions({
      continueOnFail: () => true,
      getNodeParameter: (param: string) => {
        if (param === "channelId") return "chan-seq";
        if (param === "files") return "ok1, fail2, ok3";
        if (param === "attachments") return {};
        if (param === "advancedOptions")
          return { uploadFilesSequentially: true };
        return "";
      },
      assertBinaryData: (_index: number, prop: string) => ({
        fileName: `${prop}.txt`,
        mimeType: "text/plain",
      }),
      httpRequest: async (opts: unknown) => {
        const o = opts as { url: string };
        if (o.url.includes("/api/v4/files")) {
          uploadCount++;
          if (uploadCount === 1) {
            return { file_infos: [{ id: "ok-id-1" }] };
          }
          throw new Error("Upload failed at file 2");
        }
        return {
          id: "p",
          channel_id: "c",
          message: "",
          file_ids: [],
          create_at: 0,
        };
      },
    });

    const node = new Mattermost();
    const result = await node.execute.call(ctx);

    expect(result[0][0].json).toMatchObject({
      error: "Upload failed at file 2",
      uploaded_file_ids: ["ok-id-1"],
    });
  });

  it("throws with uploaded_file_ids on mid-sequence failure when continueOnFail is false", async () => {
    let uploadCount = 0;
    const ctx = createMockExecuteFunctions({
      continueOnFail: () => false,
      getNodeParameter: (param: string) => {
        if (param === "channelId") return "chan-seq";
        if (param === "files") return "ok1, fail2";
        if (param === "attachments") return {};
        if (param === "advancedOptions")
          return { uploadFilesSequentially: true };
        return "";
      },
      assertBinaryData: (_index: number, prop: string) => ({
        fileName: `${prop}.txt`,
        mimeType: "text/plain",
      }),
      httpRequest: async (opts: unknown) => {
        const o = opts as { url: string };
        if (o.url.includes("/api/v4/files")) {
          uploadCount++;
          if (uploadCount === 1) {
            return { file_infos: [{ id: "ok-id-1" }] };
          }
          throw new Error("Upload failed");
        }
        return {
          id: "p",
          channel_id: "c",
          message: "",
          file_ids: [],
          create_at: 0,
        };
      },
    });

    const node = new Mattermost();
    await expect(node.execute.call(ctx)).rejects.toThrow("ok-id-1");
  });
});

describe("Mattermost execute — attachments", () => {
  it("builds attachment props correctly", async () => {
    const bodies: unknown[] = [];
    const ctx = createMockExecuteFunctions({
      getNodeParameter: (param: string) => {
        if (param === "channelId") return "chan-1";
        if (param === "message") return "";
        if (param === "rootId") return "";
        if (param === "files") return "";
        if (param === "attachments") {
          return {
            attachment: [
              {
                fallback: "Fallback text",
                color: "#ff0000",
                text: "Body text",
                options: {
                  title: "My Title",
                  title_link: "https://example.com",
                  author_name: "Author",
                },
                fields: {
                  field: [{ title: "Status", value: "OK", short: true }],
                },
              },
            ],
          };
        }
        if (param === "advancedOptions") return {};
        return "";
      },
      httpRequest: async (opts: unknown) => {
        bodies.push((opts as { body: unknown }).body);
        return {
          id: "p3",
          channel_id: "chan-1",
          message: "",
          file_ids: [],
          create_at: 0,
        };
      },
    });

    const node = new Mattermost();
    await node.execute.call(ctx);

    const body = bodies[0] as Record<string, unknown>;
    const props = body.props as { attachments: Attachment[] };
    expect(props).toBeDefined();
    expect(props.attachments).toHaveLength(1);

    const att = props.attachments[0];
    expect(att.fallback).toBe("Fallback text");
    expect(att.color).toBe("#ff0000");
    expect(att.text).toBe("Body text");
    expect(att.title).toBe("My Title");
    expect(att.title_link).toBe("https://example.com");
    expect(att.author_name).toBe("Author");
    expect(att.fields).toEqual([{ title: "Status", value: "OK", short: true }]);
  });
});

describe("Mattermost execute — extraBodyFields", () => {
  it("merges extra fields into post body", async () => {
    const bodies: unknown[] = [];
    const ctx = createMockExecuteFunctions({
      getNodeParameter: (param: string) => {
        if (param === "channelId") return "chan-1";
        if (param === "files") return "";
        if (param === "attachments") return {};
        if (param === "advancedOptions")
          return {
            extraBodyFields: JSON.stringify({
              priority: { priority: "important" },
            }),
          };
        return "";
      },
      httpRequest: async (opts: unknown) => {
        bodies.push((opts as { body: unknown }).body);
        return {
          id: "p",
          channel_id: "chan-1",
          message: "",
          file_ids: [],
          create_at: 0,
        };
      },
    });

    const node = new Mattermost();
    await node.execute.call(ctx);

    const body = bodies[0] as Record<string, unknown>;
    expect((body.priority as Record<string, unknown>).priority).toBe(
      "important",
    );
  });

  it("UI channel_id always wins over JSON channel_id", async () => {
    const bodies: unknown[] = [];
    const ctx = createMockExecuteFunctions({
      getNodeParameter: (param: string) => {
        if (param === "channelId") return "ui-channel";
        if (param === "files") return "";
        if (param === "attachments") return {};
        if (param === "advancedOptions")
          return {
            extraBodyFields: JSON.stringify({ channel_id: "json-channel" }),
          };
        return "";
      },
      httpRequest: async (opts: unknown) => {
        bodies.push((opts as { body: unknown }).body);
        return {
          id: "p",
          channel_id: "ui-channel",
          message: "",
          file_ids: [],
          create_at: 0,
        };
      },
    });

    const node = new Mattermost();
    await node.execute.call(ctx);

    expect((bodies[0] as Record<string, unknown>).channel_id).toBe(
      "ui-channel",
    );
  });

  it("UI message wins if non-empty; JSON message used if UI is empty", async () => {
    const bodies: unknown[] = [];
    const ctx = createMockExecuteFunctions({
      getNodeParameter: (param: string) => {
        if (param === "channelId") return "chan-1";
        if (param === "message") return ""; // UI empty
        if (param === "files") return "";
        if (param === "attachments") return {};
        if (param === "advancedOptions")
          return {
            extraBodyFields: JSON.stringify({ message: "from json" }),
          };
        return "";
      },
      httpRequest: async (opts: unknown) => {
        bodies.push((opts as { body: unknown }).body);
        return {
          id: "p",
          channel_id: "chan-1",
          message: "from json",
          file_ids: [],
          create_at: 0,
        };
      },
    });

    const node = new Mattermost();
    await node.execute.call(ctx);

    expect((bodies[0] as Record<string, unknown>).message).toBe("from json");

    // Now test UI wins when non-empty
    const bodies2: unknown[] = [];
    const ctx2 = createMockExecuteFunctions({
      getNodeParameter: (param: string) => {
        if (param === "channelId") return "chan-1";
        if (param === "message") return "ui message";
        if (param === "files") return "";
        if (param === "attachments") return {};
        if (param === "advancedOptions")
          return {
            extraBodyFields: JSON.stringify({ message: "json message" }),
          };
        return "";
      },
      httpRequest: async (opts: unknown) => {
        bodies2.push((opts as { body: unknown }).body);
        return {
          id: "p",
          channel_id: "chan-1",
          message: "ui message",
          file_ids: [],
          create_at: 0,
        };
      },
    });

    const node2 = new Mattermost();
    await node2.execute.call(ctx2);
    expect((bodies2[0] as Record<string, unknown>).message).toBe("ui message");
  });

  it("concatenates file_ids: JSON first then uploaded", async () => {
    const bodies: unknown[] = [];
    const ctx = createMockExecuteFunctions({
      getNodeParameter: (param: string) => {
        if (param === "channelId") return "chan-1";
        if (param === "files") return "data";
        if (param === "attachments") return {};
        if (param === "advancedOptions")
          return {
            extraBodyFields: JSON.stringify({ file_ids: ["json-fid-1"] }),
          };
        return "";
      },
      httpRequest: async (opts: unknown) => {
        const o = opts as { url: string; body?: unknown };
        if (o.url.includes("/api/v4/files")) {
          return { file_infos: [{ id: "uploaded-fid-1" }] };
        }
        bodies.push(o.body);
        return {
          id: "p",
          channel_id: "chan-1",
          message: "",
          file_ids: [],
          create_at: 0,
        };
      },
    });

    const node = new Mattermost();
    await node.execute.call(ctx);

    const body = bodies[0] as Record<string, unknown>;
    expect(body.file_ids).toEqual(["json-fid-1", "uploaded-fid-1"]);
  });

  it("concatenates props.attachments: JSON first then UI", async () => {
    const bodies: unknown[] = [];
    const ctx = createMockExecuteFunctions({
      getNodeParameter: (param: string) => {
        if (param === "channelId") return "chan-1";
        if (param === "files") return "";
        if (param === "attachments") {
          return {
            attachment: [{ fallback: "ui-att", options: {}, fields: {} }],
          };
        }
        if (param === "advancedOptions")
          return {
            extraBodyFields: JSON.stringify({
              props: { attachments: [{ fallback: "json-att" }] },
            }),
          };
        return "";
      },
      httpRequest: async (opts: unknown) => {
        bodies.push((opts as { body: unknown }).body);
        return {
          id: "p",
          channel_id: "chan-1",
          message: "",
          file_ids: [],
          create_at: 0,
        };
      },
    });

    const node = new Mattermost();
    await node.execute.call(ctx);

    const body = bodies[0] as Record<string, unknown>;
    const attachments = (body.props as { attachments: Attachment[] })
      .attachments;
    expect(attachments).toHaveLength(2);
    expect(attachments[0].fallback).toBe("json-att"); // JSON first
    expect(attachments[1].fallback).toBe("ui-att"); // UI second
  });

  it("preserves other props keys from JSON during deep merge", async () => {
    const bodies: unknown[] = [];
    const ctx = createMockExecuteFunctions({
      getNodeParameter: (param: string) => {
        if (param === "channelId") return "chan-1";
        if (param === "files") return "";
        if (param === "attachments") return {};
        if (param === "advancedOptions")
          return {
            extraBodyFields: JSON.stringify({
              props: {
                custom_key: "custom_value",
                attachments: [{ fallback: "json-att" }],
              },
            }),
          };
        return "";
      },
      httpRequest: async (opts: unknown) => {
        bodies.push((opts as { body: unknown }).body);
        return {
          id: "p",
          channel_id: "chan-1",
          message: "",
          file_ids: [],
          create_at: 0,
        };
      },
    });

    const node = new Mattermost();
    await node.execute.call(ctx);

    const body = bodies[0] as Record<string, unknown>;
    const props = body.props as Record<string, unknown>;
    expect(props.custom_key).toBe("custom_value");
    expect((props.attachments as Attachment[])[0].fallback).toBe("json-att");
  });

  it("accepts extraBodyFields.files as comma-separated string", async () => {
    const uploadedProps: string[] = [];
    const ctx = createMockExecuteFunctions({
      getNodeParameter: (param: string) => {
        if (param === "channelId") return "chan-1";
        if (param === "files") return "ui-file";
        if (param === "attachments") return {};
        if (param === "advancedOptions")
          return {
            extraBodyFields: JSON.stringify({
              files: "json-file1, json-file2",
            }),
          };
        return "";
      },
      assertBinaryData: (_index: number, prop: string) => {
        uploadedProps.push(prop);
        return { fileName: `${prop}.txt`, mimeType: "text/plain" };
      },
      httpRequest: async (opts: unknown) => {
        const o = opts as { url: string };
        if (o.url.includes("/api/v4/files")) {
          return { file_infos: [{ id: `fid-${uploadedProps.length}` }] };
        }
        return {
          id: "p",
          channel_id: "chan-1",
          message: "",
          file_ids: [],
          create_at: 0,
        };
      },
    });

    const node = new Mattermost();
    await node.execute.call(ctx);

    // JSON files first, then UI file
    expect(uploadedProps).toEqual(["json-file1", "json-file2", "ui-file"]);
  });

  it("accepts extraBodyFields.files as JSON array", async () => {
    const uploadedProps: string[] = [];
    const ctx = createMockExecuteFunctions({
      getNodeParameter: (param: string) => {
        if (param === "channelId") return "chan-1";
        if (param === "files") return "";
        if (param === "attachments") return {};
        if (param === "advancedOptions")
          return {
            extraBodyFields: JSON.stringify({
              files: ["arr-file1", "arr-file2"],
            }),
          };
        return "";
      },
      assertBinaryData: (_index: number, prop: string) => {
        uploadedProps.push(prop);
        return { fileName: `${prop}.txt`, mimeType: "text/plain" };
      },
      httpRequest: async (opts: unknown) => {
        const o = opts as { url: string };
        if (o.url.includes("/api/v4/files")) {
          return { file_infos: [{ id: `fid-${uploadedProps.length}` }] };
        }
        return {
          id: "p",
          channel_id: "chan-1",
          message: "",
          file_ids: [],
          create_at: 0,
        };
      },
    });

    const node = new Mattermost();
    await node.execute.call(ctx);

    expect(uploadedProps).toEqual(["arr-file1", "arr-file2"]);
  });

  it("throws NodeOperationError for invalid JSON in extraBodyFields", async () => {
    const ctx = createMockExecuteFunctions({
      continueOnFail: () => false,
      getNodeParameter: (param: string) => {
        if (param === "channelId") return "chan-1";
        if (param === "files") return "";
        if (param === "attachments") return {};
        if (param === "advancedOptions")
          return { extraBodyFields: "not-valid-json{{{" };
        return "";
      },
    });

    const node = new Mattermost();
    await expect(node.execute.call(ctx)).rejects.toThrow(
      "Extra Body Fields is not valid JSON",
    );
  });

  it("throws NodeOperationError when extraBodyFields is a JSON array", async () => {
    const ctx = createMockExecuteFunctions({
      continueOnFail: () => false,
      getNodeParameter: (param: string) => {
        if (param === "channelId") return "chan-1";
        if (param === "files") return "";
        if (param === "attachments") return {};
        if (param === "advancedOptions")
          return { extraBodyFields: "[1, 2, 3]" };
        return "";
      },
    });

    const node = new Mattermost();
    await expect(node.execute.call(ctx)).rejects.toThrow(
      "Extra Body Fields must be a JSON object",
    );
  });

  it("caps total files at 10 when combining JSON and UI files", async () => {
    const uploadedProps: string[] = [];
    const ctx = createMockExecuteFunctions({
      getNodeParameter: (param: string) => {
        if (param === "channelId") return "chan-1";
        // 7 JSON files + 5 UI files = 12, should be capped at 10
        if (param === "files") return "u1, u2, u3, u4, u5";
        if (param === "attachments") return {};
        if (param === "advancedOptions")
          return {
            extraBodyFields: JSON.stringify({
              files: ["j1", "j2", "j3", "j4", "j5", "j6", "j7"],
            }),
          };
        return "";
      },
      assertBinaryData: (_index: number, prop: string) => {
        uploadedProps.push(prop);
        return { fileName: `${prop}.txt`, mimeType: "text/plain" };
      },
      httpRequest: async (opts: unknown) => {
        const o = opts as { url: string };
        if (o.url.includes("/api/v4/files")) {
          return { file_infos: [{ id: `fid-${uploadedProps.length}` }] };
        }
        return {
          id: "p",
          channel_id: "chan-1",
          message: "",
          file_ids: [],
          create_at: 0,
        };
      },
    });

    const node = new Mattermost();
    await node.execute.call(ctx);

    expect(uploadedProps).toHaveLength(10);
    // JSON files first (j1..j7), then UI files until cap (u1..u3)
    expect(uploadedProps).toEqual([
      "j1",
      "j2",
      "j3",
      "j4",
      "j5",
      "j6",
      "j7",
      "u1",
      "u2",
      "u3",
    ]);
  });
});

describe("Mattermost execute — error handling", () => {
  it("rethrows error when continueOnFail is false", async () => {
    const ctx = createMockExecuteFunctions({
      getNodeParameter: (param: string) => {
        if (param === "channelId") return "chan-1";
        if (param === "files") return "";
        if (param === "attachments") return {};
        if (param === "advancedOptions") return {};
        return "";
      },
      httpRequest: async () => {
        throw new Error("Network error");
      },
      continueOnFail: () => false,
    });

    const node = new Mattermost();
    await expect(node.execute.call(ctx)).rejects.toThrow();
  });

  it("returns error json when continueOnFail is true", async () => {
    const ctx = createMockExecuteFunctions({
      getNodeParameter: (param: string) => {
        if (param === "channelId") return "chan-1";
        if (param === "files") return "";
        if (param === "attachments") return {};
        if (param === "advancedOptions") return {};
        return "";
      },
      httpRequest: async () => {
        throw new Error("Upstream error");
      },
      continueOnFail: () => true,
    });

    const node = new Mattermost();
    const result = await node.execute.call(ctx);
    expect(result[0][0].json.error).toBe("Upstream error");
  });

  it("processes multiple items independently", async () => {
    let callIndex = 0;
    const ctx = createMockExecuteFunctions({
      getInputData: () =>
        [{ json: { n: 1 } }, { json: { n: 2 } }] as INodeExecutionData[],
      getNodeParameter: (param: string) => {
        if (param === "channelId") return "chan-1";
        if (param === "message") return `msg-${callIndex++}`;
        if (param === "files") return "";
        if (param === "attachments") return {};
        if (param === "advancedOptions") return {};
        return "";
      },
      httpRequest: async (opts: unknown) => {
        const body = (opts as { body: Record<string, unknown> }).body;
        return {
          id: `post-${body.message}`,
          channel_id: "chan-1",
          message: body.message,
          file_ids: [],
          create_at: 0,
        };
      },
    });

    const node = new Mattermost();
    const result = await node.execute.call(ctx);
    expect(result[0]).toHaveLength(2);
  });
});

describe("Mattermost node description — testChannelId option", () => {
  it("advancedOptions contains testChannelId option", () => {
    const node = new Mattermost();
    const advProp = node.description.properties.find(
      (p) => p.name === "advancedOptions",
    );
    const optionNames = (
      advProp?.options as Array<{ name: string }> | undefined
    )?.map((o) => o.name);
    expect(optionNames).toContain("testChannelId");
  });

  it("testChannelId option is a resource locator with an empty default", () => {
    const node = new Mattermost();
    const advProp = node.description.properties.find(
      (p) => p.name === "advancedOptions",
    );
    const opt = (
      advProp?.options as
        | Array<{
            name: string;
            type: string;
            default: unknown;
          }>
        | undefined
    )?.find((o) => o.name === "testChannelId");
    expect(opt?.type).toBe("resourceLocator");
    expect(opt?.default).toEqual({ mode: "list", value: "" });
  });
});

describe("Mattermost execute — testChannelId routing", () => {
  it("uses testChannelId for post body when mode is manual", async () => {
    const bodies: unknown[] = [];
    const ctx = createMockExecuteFunctions({
      getMode: () => "manual",
      getNodeParameter: (param: string) => {
        if (param === "channelId") return "prod-chan";
        if (param === "files") return "";
        if (param === "attachments") return {};
        if (param === "advancedOptions") return { testChannelId: "test-chan" };
        return "";
      },
      httpRequest: async (opts: unknown) => {
        bodies.push((opts as { body: unknown }).body);
        return {
          id: "p",
          channel_id: "test-chan",
          message: "",
          file_ids: [],
          create_at: 0,
        };
      },
    });

    const node = new Mattermost();
    await node.execute.call(ctx);

    expect((bodies[0] as Record<string, unknown>).channel_id).toBe("test-chan");
  });

  it("uses channelId for post body when mode is manual but testChannelId is empty", async () => {
    const bodies: unknown[] = [];
    const ctx = createMockExecuteFunctions({
      getMode: () => "manual",
      getNodeParameter: (param: string) => {
        if (param === "channelId") return "prod-chan";
        if (param === "files") return "";
        if (param === "attachments") return {};
        if (param === "advancedOptions") return { testChannelId: "" };
        return "";
      },
      httpRequest: async (opts: unknown) => {
        bodies.push((opts as { body: unknown }).body);
        return {
          id: "p",
          channel_id: "prod-chan",
          message: "",
          file_ids: [],
          create_at: 0,
        };
      },
    });

    const node = new Mattermost();
    await node.execute.call(ctx);

    expect((bodies[0] as Record<string, unknown>).channel_id).toBe("prod-chan");
  });

  it("uses channelId for post body when mode is trigger even if testChannelId is set", async () => {
    const bodies: unknown[] = [];
    const ctx = createMockExecuteFunctions({
      getMode: () => "trigger",
      getNodeParameter: (param: string) => {
        if (param === "channelId") return "prod-chan";
        if (param === "files") return "";
        if (param === "attachments") return {};
        if (param === "advancedOptions") return { testChannelId: "test-chan" };
        return "";
      },
      httpRequest: async (opts: unknown) => {
        bodies.push((opts as { body: unknown }).body);
        return {
          id: "p",
          channel_id: "prod-chan",
          message: "",
          file_ids: [],
          create_at: 0,
        };
      },
    });

    const node = new Mattermost();
    await node.execute.call(ctx);

    expect((bodies[0] as Record<string, unknown>).channel_id).toBe("prod-chan");
  });

  it("uses testChannelId in file upload URL when mode is manual", async () => {
    const uploadUrls: string[] = [];
    const ctx = createMockExecuteFunctions({
      getMode: () => "manual",
      getNodeParameter: (param: string) => {
        if (param === "channelId") return "prod-chan";
        if (param === "files") return "data";
        if (param === "attachments") return {};
        if (param === "advancedOptions") return { testChannelId: "test-chan" };
        return "";
      },
      httpRequest: async (opts: unknown) => {
        const o = opts as { url: string };
        if (o.url.includes("/api/v4/files")) {
          uploadUrls.push(o.url);
          return { file_infos: [{ id: "fid-1" }] };
        }
        return {
          id: "p",
          channel_id: "test-chan",
          message: "",
          file_ids: ["fid-1"],
          create_at: 0,
        };
      },
    });

    const node = new Mattermost();
    await node.execute.call(ctx);

    expect(uploadUrls[0]).toContain("channel_id=test-chan");
    expect(uploadUrls[0]).not.toContain("prod-chan");
  });
});

function threadHash(channelId: string, key: string): string {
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

const PREF_CATEGORY = "n8n_nodes_mattermost_threadmap";
const BASE_URL = "https://mattermost.example.com";

describe("Mattermost node description — threadGroupKey option", () => {
  it("advancedOptions contains threadGroupKey option", () => {
    const node = new Mattermost();
    const advProp = node.description.properties.find(
      (p) => p.name === "advancedOptions",
    );
    const optionNames = (
      advProp?.options as Array<{ name: string }> | undefined
    )?.map((o) => o.name);
    expect(optionNames).toContain("threadGroupKey");
  });

  it("threadGroupKey option is type string with empty default", () => {
    const node = new Mattermost();
    const advProp = node.description.properties.find(
      (p) => p.name === "advancedOptions",
    );
    const opt = (
      advProp?.options as
        | Array<{ name: string; type: string; default: unknown }>
        | undefined
    )?.find((o) => o.name === "threadGroupKey");
    expect(opt?.type).toBe("string");
    expect(opt?.default).toBe("");
  });
});

describe("Mattermost execute — Thread Group Key", () => {
  it("Thread Group Key empty: no preferences calls, output unchanged", async () => {
    const urls: string[] = [];
    const ctx = createMockExecuteFunctions({
      getNodeParameter: (param: string) => {
        if (param === "channelId") return "chan-1";
        if (param === "files") return "";
        if (param === "attachments") return {};
        if (param === "advancedOptions") return { threadGroupKey: "" };
        return "";
      },
      httpRequest: async (opts: unknown) => {
        const o = opts as { url: string };
        urls.push(o.url);
        return {
          id: "p1",
          channel_id: "chan-1",
          message: "",
          file_ids: [],
          create_at: 0,
        };
      },
    });

    const node = new Mattermost();
    const result = await node.execute.call(ctx);

    expect(urls).toHaveLength(1);
    expect(urls[0]).toMatch(/\/api\/v4\/posts$/);
    expect(result[0][0].json).not.toHaveProperty("thread_group_key");
  });

  it("Thread Group Key + Root Post ID set: Root Post ID wins, no preferences calls", async () => {
    const urls: string[] = [];
    const bodies: unknown[] = [];
    const ctx = createMockExecuteFunctions({
      getNodeParameter: (param: string) => {
        if (param === "channelId") return "chan-1";
        if (param === "rootId") return "explicit-root-id";
        if (param === "files") return "";
        if (param === "attachments") return {};
        if (param === "advancedOptions") return { threadGroupKey: "my-key" };
        return "";
      },
      httpRequest: async (opts: unknown) => {
        const o = opts as { url: string; body?: unknown };
        urls.push(o.url);
        bodies.push(o.body);
        return {
          id: "p1",
          channel_id: "chan-1",
          message: "",
          file_ids: [],
          create_at: 0,
        };
      },
    });

    const node = new Mattermost();
    await node.execute.call(ctx);

    expect(urls).toHaveLength(1);
    expect(urls[0]).toMatch(/\/api\/v4\/posts$/);
    expect((bodies[0] as Record<string, unknown>).root_id).toBe(
      "explicit-root-id",
    );
  });

  it("Thread Group Key, no existing mapping (404 fallback): creates new post, saves preference, output has thread fields", async () => {
    const hash = threadHash("chan-1", "incident-42");
    const requests: Array<{ method: string; url: string; body?: unknown }> = [];

    const ctx = createMockExecuteFunctions({
      getNodeParameter: (param: string) => {
        if (param === "channelId") return "chan-1";
        if (param === "message") return "first post";
        if (param === "rootId") return "";
        if (param === "files") return "";
        if (param === "attachments") return {};
        if (param === "advancedOptions")
          return { threadGroupKey: "incident-42" };
        return "";
      },
      httpRequest: async (opts: unknown) => {
        const o = opts as { method: string; url: string; body?: unknown };
        requests.push({ method: o.method, url: o.url, body: o.body });
        if (o.method === "GET" && o.url.includes(PREF_CATEGORY)) {
          throw Object.assign(new Error("Not Found"), { httpCode: "404" });
        }
        if (o.method === "GET" && o.url.endsWith("/api/v4/users/me")) {
          return { id: "bot-user-id" };
        }
        if (o.method === "PUT" && o.url.includes("preferences")) {
          return {};
        }
        return {
          id: "new-post-id",
          channel_id: "chan-1",
          message: "first post",
          file_ids: [],
          create_at: 111,
        };
      },
    });

    const node = new Mattermost();
    const result = await node.execute.call(ctx);

    // GET preferences, POST post, GET users/me, PUT preferences
    expect(requests).toHaveLength(4);
    expect(requests[0].method).toBe("GET");
    expect(requests[0].url).toBe(
      `${BASE_URL}/api/v4/users/me/preferences/${PREF_CATEGORY}/name/${hash}`,
    );
    expect(requests[1].method).toBe("POST");
    expect(
      (requests[1].body as Record<string, unknown>).root_id,
    ).toBeUndefined();
    expect(requests[2].method).toBe("GET");
    expect(requests[2].url).toBe(`${BASE_URL}/api/v4/users/me`);
    expect(requests[3].method).toBe("PUT");
    expect(requests[3].url).toBe(`${BASE_URL}/api/v4/users/me/preferences`);
    const prefBody = requests[3].body as Array<Record<string, unknown>>;
    expect(prefBody[0].user_id).toBe("bot-user-id");
    expect(prefBody[0].category).toBe(PREF_CATEGORY);
    expect(prefBody[0].name).toBe(hash);
    expect(prefBody[0].value).toBe("new-post-id");

    expect(result[0][0].json).toMatchObject({
      post_id: "new-post-id",
      thread_group_key: "incident-42",
      thread_root_post_id: null,
    });
  });

  it("Thread Group Key, existing mapping (200): posts as thread reply, output has thread fields", async () => {
    const hash = threadHash("chan-1", "incident-42");
    const requests: Array<{ method: string; url: string; body?: unknown }> = [];

    const ctx = createMockExecuteFunctions({
      getNodeParameter: (param: string) => {
        if (param === "channelId") return "chan-1";
        if (param === "message") return "reply post";
        if (param === "rootId") return "";
        if (param === "files") return "";
        if (param === "attachments") return {};
        if (param === "advancedOptions")
          return { threadGroupKey: "incident-42" };
        return "";
      },
      httpRequest: async (opts: unknown) => {
        const o = opts as { method: string; url: string; body?: unknown };
        requests.push({ method: o.method, url: o.url, body: o.body });
        if (o.method === "GET" && o.url.includes(PREF_CATEGORY)) {
          return {
            user_id: "bot-user",
            category: PREF_CATEGORY,
            name: hash,
            value: "root-post-id",
          };
        }
        return {
          id: "reply-post-id",
          channel_id: "chan-1",
          message: "reply post",
          file_ids: [],
          create_at: 222,
        };
      },
    });

    const node = new Mattermost();
    const result = await node.execute.call(ctx);

    // GET preferences, POST posts (no PUT)
    expect(requests).toHaveLength(2);
    expect(requests[0].method).toBe("GET");
    expect(requests[1].method).toBe("POST");
    expect((requests[1].body as Record<string, unknown>).root_id).toBe(
      "root-post-id",
    );

    expect(result[0][0].json).toMatchObject({
      post_id: "reply-post-id",
      thread_group_key: "incident-42",
      thread_root_post_id: "root-post-id",
    });
  });

  it("Thread Group Key, no existing mapping (400 app.preference.get.app_error): treated as not found, creates new post", async () => {
    const hash = threadHash("chan-1", "incident-42");
    const requests: Array<{ method: string; url: string; body?: unknown }> = [];

    const ctx = createMockExecuteFunctions({
      getNodeParameter: (param: string) => {
        if (param === "channelId") return "chan-1";
        if (param === "message") return "first post";
        if (param === "rootId") return "";
        if (param === "files") return "";
        if (param === "attachments") return {};
        if (param === "advancedOptions")
          return { threadGroupKey: "incident-42" };
        return "";
      },
      httpRequest: async (opts: unknown) => {
        const o = opts as { method: string; url: string; body?: unknown };
        requests.push({ method: o.method, url: o.url, body: o.body });
        if (o.method === "GET" && o.url.includes(PREF_CATEGORY)) {
          // Simulate AxiosError shape (response.data) — what n8n httpRequest actually throws
          throw Object.assign(
            new Error("Request failed with status code 400"),
            {
              response: {
                status: 400,
                data: { id: "app.preference.get.app_error" },
              },
            },
          );
        }
        if (o.method === "GET" && o.url.endsWith("/api/v4/users/me")) {
          return { id: "bot-user-id" };
        }
        if (o.method === "PUT" && o.url.includes("preferences")) {
          return {};
        }
        return {
          id: "new-post-id",
          channel_id: "chan-1",
          message: "first post",
          file_ids: [],
          create_at: 111,
        };
      },
    });

    const node = new Mattermost();
    const result = await node.execute.call(ctx);

    // GET preferences, POST post, GET users/me, PUT preference
    expect(requests).toHaveLength(4);
    expect(requests[0].method).toBe("GET");
    expect(requests[0].url).toContain(hash);
    expect(requests[1].method).toBe("POST");
    expect(requests[2].method).toBe("GET");
    expect(requests[2].url).toContain("/api/v4/users/me");
    expect(requests[3].method).toBe("PUT");

    expect(result[0][0].json).toMatchObject({
      post_id: "new-post-id",
      thread_group_key: "incident-42",
      thread_root_post_id: null,
    });
  });

  it("Preferences GET non-404 error: throws and respects continueOnFail", async () => {
    const ctx = createMockExecuteFunctions({
      continueOnFail: () => true,
      getNodeParameter: (param: string) => {
        if (param === "channelId") return "chan-1";
        if (param === "rootId") return "";
        if (param === "files") return "";
        if (param === "attachments") return {};
        if (param === "advancedOptions") return { threadGroupKey: "my-key" };
        return "";
      },
      httpRequest: async (opts: unknown) => {
        const o = opts as { method: string; url: string };
        if (o.method === "GET" && o.url.includes(PREF_CATEGORY)) {
          throw Object.assign(new Error("Internal Server Error"), {
            httpCode: "500",
          });
        }
        return {
          id: "p",
          channel_id: "chan-1",
          message: "",
          file_ids: [],
          create_at: 0,
        };
      },
    });

    const node = new Mattermost();
    const result = await node.execute.call(ctx);
    expect(result[0][0].json).toHaveProperty("error");
  });

  it("Preferences PUT failure after successful post: silently ignored, post output returned normally", async () => {
    const ctx = createMockExecuteFunctions({
      getNodeParameter: (param: string) => {
        if (param === "channelId") return "chan-1";
        if (param === "rootId") return "";
        if (param === "files") return "";
        if (param === "attachments") return {};
        if (param === "advancedOptions") return { threadGroupKey: "my-key" };
        return "";
      },
      httpRequest: async (opts: unknown) => {
        const o = opts as { method: string; url: string };
        if (o.method === "GET" && o.url.includes(PREF_CATEGORY)) {
          throw Object.assign(new Error("Not Found"), { httpCode: "404" });
        }
        if (o.method === "PUT" && o.url.includes("preferences")) {
          throw new Error("Preferences write failed");
        }
        return {
          id: "new-post-id",
          channel_id: "chan-1",
          message: "",
          file_ids: [],
          create_at: 0,
        };
      },
    });

    const node = new Mattermost();
    const result = await node.execute.call(ctx);

    expect(result[0][0].json).toMatchObject({
      post_id: "new-post-id",
      thread_group_key: "my-key",
      thread_root_post_id: null,
    });
    expect(result[0][0].json).not.toHaveProperty("error");
  });

  it("Hash uses effectiveChannelId (testChannelId) when in manual mode", async () => {
    const hash = threadHash("test-chan", "my-key");
    const getUrls: string[] = [];

    const ctx = createMockExecuteFunctions({
      getMode: () => "manual",
      getNodeParameter: (param: string) => {
        if (param === "channelId") return "prod-chan";
        if (param === "rootId") return "";
        if (param === "files") return "";
        if (param === "attachments") return {};
        if (param === "advancedOptions")
          return { testChannelId: "test-chan", threadGroupKey: "my-key" };
        return "";
      },
      httpRequest: async (opts: unknown) => {
        const o = opts as { method: string; url: string };
        if (o.method === "GET") {
          getUrls.push(o.url);
          throw Object.assign(new Error("Not Found"), { httpCode: "404" });
        }
        if (o.method === "PUT") return {};
        return {
          id: "p",
          channel_id: "test-chan",
          message: "",
          file_ids: [],
          create_at: 0,
        };
      },
    });

    const node = new Mattermost();
    await node.execute.call(ctx);

    expect(getUrls[0]).toContain(hash);
    expect(getUrls[0]).not.toContain(threadHash("prod-chan", "my-key"));
  });
});

// Type used in tests
interface Attachment {
  fallback: string;
  color?: string;
  text?: string;
  title?: string;
  title_link?: string;
  author_name?: string;
  fields?: Array<{ title: string; value: string; short: boolean }>;
  [key: string]: unknown;
}

describe("Mattermost execute — partial failure after uploads", () => {
  // Files named "fail*" are rejected; the others resolve in reverse order
  function createUploadContext(options: {
    files: string;
    sequential?: boolean;
    postFails?: boolean;
    continueOnFail?: boolean;
    onError?: string;
  }) {
    const posts: unknown[] = [];
    const ctx = createMockExecuteFunctions({
      continueOnFail: () => options.continueOnFail ?? true,
      onError: options.onError,
      getNodeParameter: (param: string) => {
        if (param === "channelId") return "chan-1";
        if (param === "files") return options.files;
        if (param === "attachments") return {};
        if (param === "advancedOptions")
          return { uploadFilesSequentially: options.sequential ?? false };
        return "";
      },
      assertBinaryData: (_index: number, prop: string) => ({
        fileName: `${prop}.txt`,
        mimeType: "text/plain",
      }),
      httpRequest: async (opts: unknown) => {
        const o = opts as { url: string; body: unknown };
        if (o.url.includes("/api/v4/files")) {
          const name = ((o.body as FormData).get("files") as File).name.replace(
            ".txt",
            "",
          );
          if (name.startsWith("fail")) throw new Error(`${name} rejected`);
          await new Promise((r) => setTimeout(r, name === "ok1" ? 10 : 1));
          return { file_infos: [{ id: `id-${name}` }] };
        }
        posts.push(o.body);
        throw new Error("post rejected");
      },
    });
    return { ctx, posts };
  }

  it("parallel: reports IDs of files that finish after the first failure", async () => {
    const { ctx, posts } = createUploadContext({
      files: "fail1, ok1, fail2, ok2",
    });
    const result = await new Mattermost().execute.call(ctx);

    expect(result[0]).toEqual([
      {
        json: {
          error: "fail1 rejected",
          uploaded_file_ids: ["id-ok1", "id-ok2"],
        },
        pairedItem: { item: 0 },
      },
    ]);
    expect(posts).toHaveLength(0);
  });

  it("parallel: throws with the uploaded IDs when continueOnFail is false", async () => {
    const { ctx } = createUploadContext({
      files: "fail1, ok1",
      continueOnFail: false,
    });
    await expect(new Mattermost().execute.call(ctx)).rejects.toThrow(
      "uploaded_file_ids: id-ok1. Original error: fail1 rejected",
    );
  });

  it("parallel: returns only the error when no file was uploaded", async () => {
    const { ctx } = createUploadContext({ files: "fail1, fail2" });
    const result = await new Mattermost().execute.call(ctx);
    expect(result[0][0].json).toEqual({ error: "fail1 rejected" });
  });

  it("reports uploaded IDs when the thread lookup fails", async () => {
    const ctx = createMockExecuteFunctions({
      continueOnFail: () => true,
      getNodeParameter: (param: string) => {
        if (param === "files") return "data";
        if (param === "attachments") return {};
        if (param === "advancedOptions") return { threadGroupKey: "key" };
        return "";
      },
      httpRequest: async (opts: unknown) => {
        if ((opts as { url: string }).url.includes("/api/v4/files"))
          return { file_infos: [{ id: "id-data" }] };
        throw new Error("lookup failed");
      },
    });
    const result = await new Mattermost().execute.call(ctx);
    expect(result[0][0].json).toEqual({
      error: "lookup failed",
      uploaded_file_ids: ["id-data"],
    });
  });

  for (const [name, options] of [
    ["parallel upload failure", { files: "ok1, fail1" }],
    ["sequential upload failure", { files: "ok1, fail1", sequential: true }],
    ["post failure", { files: "ok1" }],
  ] as const) {
    it(`error output, ${name}: IDs are in the error text, without extra keys`, async () => {
      const { ctx } = createUploadContext({
        ...options,
        onError: "continueErrorOutput",
      });
      const result = await new Mattermost().execute.call(ctx);
      expect(Object.keys(result[0][0].json)).toEqual(["error"]);
      expect(result[0][0].json.error).toContain("uploaded_file_ids: id-ok1.");
    });
  }
});

describe("Mattermost execute — Thread Group Key with a stale root post", () => {
  // In-memory Mattermost: replies to any root other than a live post are rejected
  function createServer(options: {
    params?: Record<string, unknown>;
    advancedOptions?: Record<string, unknown>;
    postError?: unknown;
    itemCount?: number;
  }) {
    const posts: Array<Record<string, unknown>> = [];
    const livePosts = new Set<string>(["json-root"]);
    let mapping = "deleted-root";
    let puts = 0;
    const ctx = createMockExecuteFunctions({
      continueOnFail: () => true,
      getInputData: () =>
        Array.from({ length: options.itemCount ?? 1 }, () => ({ json: {} })),
      getNodeParameter: (param: string) => {
        if (param === "advancedOptions")
          return { threadGroupKey: "incident-42", ...options.advancedOptions };
        if (options.params && param in options.params)
          return options.params[param];
        if (param === "channelId") return "chan-1";
        if (param === "message") return "hello";
        if (param === "attachments") return {};
        return "";
      },
      httpRequest: async (opts: unknown) => {
        const o = opts as { method: string; url: string; body?: unknown };
        if (o.url.includes("/api/v4/files"))
          return { file_infos: [{ id: "file-1" }] };
        if (o.url.endsWith("/users/me")) return { id: "bot-user" };
        if (o.method === "GET") return { value: mapping };
        if (o.method === "PUT") {
          puts++;
          mapping = (o.body as Array<{ value: string }>)[0].value;
          return {};
        }
        const body = o.body as Record<string, unknown>;
        posts.push(body);
        if (body.root_id && !livePosts.has(body.root_id as string)) {
          throw (
            options.postError ??
            Object.assign(new Error("Request failed with status code 400"), {
              response: {
                status: 400,
                data: { id: "api.post.create_post.root_id.app_error" },
              },
            })
          );
        }
        const id = `post-${posts.length}`;
        livePosts.add(id);
        return { ...body, id, create_at: 1 };
      },
    });
    return { ctx, posts, getMapping: () => mapping, getPuts: () => puts };
  }

  it("posts a new root once, reuses the uploaded files, and replaces the mapping", async () => {
    const server = createServer({ params: { files: "data" } });
    const result = await new Mattermost().execute.call(server.ctx);

    expect(server.posts).toHaveLength(2);
    expect(server.posts[0].root_id).toBe("deleted-root");
    expect(server.posts[1]).toEqual({
      channel_id: "chan-1",
      message: "hello",
      file_ids: ["file-1"],
    });
    expect(server.getMapping()).toBe("post-2");
    expect(result[0][0].json).toMatchObject({
      post_id: "post-2",
      file_ids: ["file-1"],
      thread_group_key: "incident-42",
      thread_root_post_id: null,
    });
  });

  it("later items with the same key reply to the new root", async () => {
    const server = createServer({ itemCount: 3 });
    const result = await new Mattermost().execute.call(server.ctx);

    expect(result[0].map((r) => r.json.thread_root_post_id)).toEqual([
      null,
      "post-2",
      "post-2",
    ]);
    expect(server.getPuts()).toBe(1);
  });

  it("also recovers when the root is in another channel (NodeApiError shape)", async () => {
    const server = createServer({
      postError: Object.assign(new Error("Bad request"), {
        httpCode: "400",
        context: {
          data: { id: "api.post.create_post.channel_root_id.app_error" },
        },
      }),
    });
    await new Mattermost().execute.call(server.ctx);
    expect(server.getMapping()).toBe("post-2");
  });

  it("falls back to root_id from Extra Body Fields, as when no mapping exists", async () => {
    const server = createServer({
      advancedOptions: { extraBodyFields: { root_id: "json-root" } },
    });
    await new Mattermost().execute.call(server.ctx);
    expect(server.posts.map((p) => p.root_id)).toEqual([
      "deleted-root",
      "json-root",
    ]);
  });

  it("does not retry other errors", async () => {
    for (const postError of [
      new Error("socket hang up"),
      Object.assign(new Error("Forbidden"), {
        response: {
          status: 403,
          data: { id: "api.context.permissions.app_error" },
        },
      }),
    ]) {
      const server = createServer({ postError });
      const result = await new Mattermost().execute.call(server.ctx);
      expect(result[0][0].json).toEqual({ error: postError.message });
      expect(server.posts).toHaveLength(1);
      expect(server.getPuts()).toBe(0);
    }
  });

  it("does not retry when Root Post ID is set explicitly", async () => {
    const server = createServer({ params: { rootId: "deleted-root" } });
    const result = await new Mattermost().execute.call(server.ctx);
    expect(result[0][0].json.error).toBeDefined();
    expect(server.posts).toHaveLength(1);
    expect(server.getPuts()).toBe(0);
  });
});

describe("Mattermost execute — Execution Link", () => {
  const LINK =
    "[Daily Report](https://n8n.example.com/workflow/wf-1/executions/42)";

  // Runs one item per entry and returns the bodies sent to POST /posts.
  // Thread mappings are kept in memory; replies to "deleted-root" are rejected.
  async function run(
    items: Array<{
      message?: string;
      rootId?: string;
      advancedOptions?: Record<string, unknown>;
    }>,
    options: { mode?: string; workflowName?: string; mapping?: string } = {},
  ) {
    const posts: Array<Record<string, unknown>> = [];
    let mapping = options.mapping;
    const ctx = createMockExecuteFunctions({
      getInputData: () => items.map(() => ({ json: {} })),
      getMode: () => options.mode ?? "trigger",
      workflowName: options.workflowName ?? "Daily Report",
      getNodeParameter: (param: string, i: number) => {
        if (param === "channelId") return "chan-1";
        if (param === "attachments") return {};
        if (param === "advancedOptions") return items[i].advancedOptions ?? {};
        return (items[i] as Record<string, unknown>)[param] ?? "";
      },
      httpRequest: async (opts: unknown) => {
        const o = opts as { method: string; url: string; body?: unknown };
        if (o.url.endsWith("/users/me")) return { id: "bot-user" };
        if (o.method === "GET") {
          if (mapping) return { value: mapping };
          throw { response: { status: 404 } };
        }
        if (o.method === "PUT") {
          mapping = (o.body as Array<{ value: string }>)[0].value;
          return {};
        }
        const body = o.body as Record<string, unknown>;
        if (body.root_id === "deleted-root") {
          throw {
            response: {
              data: { id: "api.post.create_post.root_id.app_error" },
            },
          };
        }
        posts.push(body);
        return { ...body, id: `post-${posts.length}`, create_at: 1 };
      },
    });
    await new Mattermost().execute.call(ctx);
    return posts;
  }

  const messages = (posts: Array<Record<string, unknown>>) =>
    posts.map((p) => p.message);

  it("adds nothing when the option is not set", async () => {
    expect(messages(await run([{ message: "hello" }]))).toEqual(["hello"]);
  });

  it("end: adds a separate paragraph", async () => {
    const posts = await run([
      { message: "- a\n- b", advancedOptions: { executionLink: "end" } },
    ]);
    expect(messages(posts)).toEqual([`- a\n- b\n\n${LINK} \`production\``]);
  });

  it("afterFirstLine: goes below the first line", async () => {
    const advancedOptions = { executionLink: "afterFirstLine" };
    const posts = await run([
      { message: "## Title\nline 2\nline 3", advancedOptions },
      { message: "## Title", advancedOptions },
    ]);
    expect(messages(posts)).toEqual([
      `## Title\n${LINK} \`production\`\nline 2\nline 3`,
      `## Title\n${LINK} \`production\``,
    ]);
  });

  it("applies to the message from Extra Body Fields, and to a post without a message", async () => {
    const posts = await run([
      {
        advancedOptions: {
          executionLink: "end",
          extraBodyFields: { message: "from JSON" },
        },
      },
      { advancedOptions: { executionLink: "end" } },
    ]);
    expect(messages(posts)).toEqual([
      `from JSON\n\n${LINK} \`production\``,
      `${LINK} \`production\``,
    ]);
  });

  it("shows test for manual executions, and escapes brackets in the name", async () => {
    const posts = await run([{ advancedOptions: { executionLink: "end" } }], {
      mode: "manual",
      workflowName: "[Prod] Report",
    });
    expect(posts[0].message).toBe(
      "[\\[Prod\\] Report](https://n8n.example.com/workflow/wf-1/executions/42) `test`",
    );
  });

  it("links only the first item of each thread", async () => {
    const advancedOptions = { executionLink: "end", threadGroupKey: "key" };
    const posts = await run([
      { message: "root", advancedOptions },
      { message: "reply", advancedOptions },
      {
        message: "other thread",
        rootId: "root-x",
        advancedOptions: { executionLink: "end" },
      },
      {
        message: "other reply",
        rootId: "root-x",
        advancedOptions: { executionLink: "end" },
      },
    ]);
    expect(posts.map((p) => p.root_id)).toEqual([
      undefined,
      "post-1",
      "root-x",
      "root-x",
    ]);
    expect(messages(posts)).toEqual([
      `root\n\n${LINK} \`production\``,
      "reply",
      `other thread\n\n${LINK} \`production\``,
      "other reply",
    ]);
  });

  it("links the first reply to a thread from an earlier execution", async () => {
    const advancedOptions = { executionLink: "end", threadGroupKey: "key" };
    const posts = await run(
      [
        { message: "a", advancedOptions },
        { message: "b", advancedOptions },
      ],
      { mapping: "old-root" },
    );
    expect(messages(posts)).toEqual([`a\n\n${LINK} \`production\``, "b"]);
  });

  it("adds the link once when the post replaces a deleted root", async () => {
    const advancedOptions = { executionLink: "end", threadGroupKey: "key" };
    const posts = await run(
      [
        { message: "a", advancedOptions },
        { message: "b", advancedOptions },
      ],
      { mapping: "deleted-root" },
    );
    expect(posts.map((p) => p.root_id)).toEqual([undefined, "post-1"]);
    expect(messages(posts)).toEqual([`a\n\n${LINK} \`production\``, "b"]);
  });
});

describe("Mattermost execute — Update Root Post", () => {
  const LINK =
    "[Daily Report](https://n8n.example.com/workflow/wf-1/executions/42) `production`";

  // Runs one item per entry and records the requests that create or edit posts.
  // Thread mappings are kept in memory; replies to "deleted-root" are rejected.
  async function run(
    items: Array<{
      message?: string;
      rootId?: string;
      files?: string;
      attachments?: Record<string, unknown>;
      advancedOptions?: Record<string, unknown>;
    }>,
    options: {
      mapping?: string;
      patchError?: unknown;
      replyError?: unknown;
      mappingError?: unknown;
      continueOnFail?: boolean;
    } = {},
  ) {
    const posts: Array<Record<string, unknown>> = [];
    const patches: Array<{ url: string; body: unknown }> = [];
    const calls: string[] = [];
    let mapping = options.mapping;
    const ctx = createMockExecuteFunctions({
      getInputData: () => items.map(() => ({ json: {} })),
      getMode: () => "trigger",
      continueOnFail: () => options.continueOnFail ?? false,
      getNodeParameter: (param: string, i: number) => {
        if (param === "channelId") return "chan-1";
        if (param === "attachments") return items[i].attachments ?? {};
        if (param === "advancedOptions")
          return {
            threadGroupKey: "key",
            updateRootPost: true,
            ...items[i].advancedOptions,
          };
        return (items[i] as Record<string, unknown>)[param] ?? "";
      },
      httpRequest: async (opts: unknown) => {
        const o = opts as { method: string; url: string; body?: unknown };
        if (o.url.includes("/api/v4/files"))
          return { file_infos: [{ id: "file-1" }] };
        if (o.url.endsWith("/users/me")) return { id: "bot-user" };
        if (o.url.endsWith("/patch")) {
          calls.push("patch");
          patches.push({ url: o.url, body: o.body });
          if (options.patchError) throw options.patchError;
          return {};
        }
        if (o.method === "GET") {
          if (mapping) return { value: mapping };
          throw { response: { status: 404 } };
        }
        if (o.method === "PUT") {
          calls.push("map");
          if (options.mappingError) throw options.mappingError;
          mapping = (o.body as Array<{ value: string }>)[0].value;
          return {};
        }
        const body = o.body as Record<string, unknown>;
        if (body.root_id === "deleted-root") {
          throw {
            response: {
              data: { id: "api.post.create_post.root_id.app_error" },
            },
          };
        }
        if (body.root_id && options.replyError) throw options.replyError;
        calls.push("post");
        posts.push(body);
        return { ...body, id: `post-${posts.length}`, create_at: 1 };
      },
    });
    const [output] = await new Mattermost().execute.call(ctx);
    return {
      posts,
      patches,
      calls,
      mapping,
      output: output.map((o) => o.json),
    };
  }

  it("is off by default", async () => {
    const advProp = new Mattermost().description.properties.find(
      (p) => p.name === "advancedOptions",
    );
    const option = (
      advProp?.options as Array<{ name: string; default: unknown }> | undefined
    )?.find((o) => o.name === "updateRootPost");
    expect(option?.default).toBe(false);

    const { patches, output } = await run(
      [{ message: "a", advancedOptions: { updateRootPost: undefined } }],
      { mapping: "root-1" },
    );
    expect(patches).toEqual([]);
    expect(output[0]).not.toHaveProperty("root_post_updated");
  });

  it("replies first, then writes the same message and attachments to the root", async () => {
    const { posts, patches, calls, output } = await run(
      [
        {
          message: "latest",
          files: "data",
          attachments: { attachment: [{ fallback: "UI" }] },
          advancedOptions: {
            extraBodyFields: {
              priority: "x",
              props: { custom: 1, attachments: [{ fallback: "JSON" }] },
            },
          },
        },
      ],
      { mapping: "root-1" },
    );
    expect(calls).toEqual(["post", "patch"]);
    expect(posts[0].root_id).toBe("root-1");
    // Neither the files nor other body fields go to the root
    expect(patches).toEqual([
      {
        url: "https://mattermost.example.com/api/v4/posts/root-1/patch",
        body: {
          message: "latest",
          props: {
            custom: 1,
            attachments: [{ fallback: "JSON" }, { fallback: "UI" }],
          },
        },
      },
    ]);
    expect(output[0]).toMatchObject({
      post_id: "post-1",
      thread_root_post_id: "root-1",
      root_post_updated: true,
    });
    expect(output[0]).not.toHaveProperty("root_update_error");
  });

  it("clears the old message or attachments when the reply has none", async () => {
    const { patches } = await run(
      [
        { message: "text only" },
        { attachments: { attachment: [{ fallback: "f" }] } },
      ],
      { mapping: "root-1" },
    );
    expect(patches.map((p) => p.body)).toEqual([
      { message: "text only", props: {} },
      { message: "", props: { attachments: [{ fallback: "f" }] } },
    ]);
  });

  it("leaves the root alone when the reply has only files", async () => {
    const { patches, output } = await run(
      [{ files: "data", advancedOptions: { executionLink: "end" } }],
      { mapping: "root-1" },
    );
    expect(patches).toEqual([]);
    expect(output[0].root_post_updated).toBe(false);
  });

  it("repeats a new root as the first reply, and later items update the root", async () => {
    for (const mapping of [undefined, "deleted-root"]) {
      const attachments = { attachment: [{ fallback: "f" }] };
      const { posts, patches, calls, output } = await run(
        [{ message: "a", files: "data", attachments }, { message: "b" }],
        { mapping },
      );
      expect(calls).toEqual(["post", "map", "post", "post", "patch"]);
      const content = {
        channel_id: "chan-1",
        message: "a",
        props: { attachments: [{ fallback: "f" }] },
      };
      // Mattermost attaches a file to one post only: the reply, which stays
      expect(posts).toEqual([
        content,
        { ...content, file_ids: ["file-1"], root_id: "post-1" },
        { channel_id: "chan-1", message: "b", root_id: "post-1" },
      ]);
      expect(patches).toEqual([
        {
          url: "https://mattermost.example.com/api/v4/posts/post-1/patch",
          body: { message: "b", props: {} },
        },
      ]);
      expect(output).toMatchObject([
        {
          post_id: "post-2",
          file_ids: ["file-1"],
          thread_root_post_id: "post-1",
          root_post_updated: false,
        },
        {
          post_id: "post-3",
          thread_root_post_id: "post-1",
          root_post_updated: true,
        },
      ]);
    }
  });

  it("does not repeat a root with only files, which later updates keep", async () => {
    const { posts, output } = await run([{ files: "data" }]);
    expect(posts).toEqual([{ channel_id: "chan-1", file_ids: ["file-1"] }]);
    expect(output[0]).toMatchObject({
      post_id: "post-1",
      thread_root_post_id: null,
      root_post_updated: false,
    });
  });

  it("does not repeat a post that replies to root_id from Extra Body Fields", async () => {
    const { posts } = await run([
      {
        message: "a",
        advancedOptions: { extraBodyFields: { root_id: "json-root" } },
      },
    ]);
    expect(posts.map((p) => p.root_id)).toEqual(["json-root"]);
  });

  it("fails when the first reply fails, with the mapping saved for a retry", async () => {
    const replyError = new Error("socket hang up");
    const first = await run([{ message: "a", files: "data" }], {
      replyError,
      continueOnFail: true,
    });
    expect(first.calls).toEqual(["post", "map"]);
    expect(first.mapping).toBe("post-1");
    expect(first.output).toEqual([
      { error: "socket hang up", uploaded_file_ids: ["file-1"] },
    ]);
    await expect(run([{ message: "a" }], { replyError })).rejects.toThrow(
      "socket hang up",
    );

    const retry = await run([{ message: "a", files: "data" }], {
      mapping: first.mapping,
    });
    expect(retry.posts).toEqual([
      {
        channel_id: "chan-1",
        message: "a",
        file_ids: ["file-1"],
        root_id: "post-1",
      },
    ]);
  });

  it("still adds the first reply when the mapping cannot be saved", async () => {
    const { posts } = await run([{ message: "a" }], {
      mappingError: new Error("forbidden"),
    });
    expect(posts.map((p) => p.root_id)).toEqual([undefined, "post-1"]);
  });

  it("is ignored with Root Post ID, or without Thread Group Key", async () => {
    const { patches, output } = await run(
      [
        { message: "a", rootId: "root-x" },
        { message: "b", advancedOptions: { threadGroupKey: "" } },
      ],
      { mapping: "root-1" },
    );
    expect(patches).toEqual([]);
    for (const json of output)
      expect(json).not.toHaveProperty("root_post_updated");
  });

  it("puts the execution link in the root on every update", async () => {
    const advancedOptions = { executionLink: "end" };
    const { posts, patches } = await run(
      [
        { message: "a", advancedOptions },
        { message: "b", advancedOptions },
      ],
      { mapping: "root-1" },
    );
    expect(posts.map((p) => p.message)).toEqual([`a\n\n${LINK}`, "b"]);
    expect(patches.map((p) => (p.body as { message: string }).message)).toEqual(
      [`a\n\n${LINK}`, `b\n\n${LINK}`],
    );
  });

  it("links both a new root and its first reply, but not later replies", async () => {
    const advancedOptions = { executionLink: "end" };
    const { posts } = await run([
      { message: "a", advancedOptions },
      { message: "b", advancedOptions },
    ]);
    expect(posts.map((p) => p.message)).toEqual([
      `a\n\n${LINK}`,
      `a\n\n${LINK}`,
      "b",
    ]);
  });

  it("offers the root post content only while Update Root Post is on", () => {
    const node = {
      typeVersion: 1,
      parameters: {},
    } as unknown as INode;
    const { description } = new Mattermost();
    const content = {
      rootPostMessage: "short",
      rootPostAttachments: { attachment: [{ fallback: "f" }] },
    };
    for (const updateRootPost of [true, false, undefined]) {
      const params = NodeHelpers.getNodeParameters(
        description.properties,
        { advancedOptions: { updateRootPost, ...content } },
        false,
        false,
        node,
        description,
      );
      const options = params?.advancedOptions as Record<string, unknown>;
      expect(options?.rootPostMessage).toBe(
        updateRootPost ? "short" : undefined,
      );
      expect(options?.rootPostAttachments !== undefined).toBe(
        updateRootPost === true,
      );
    }
  });

  it("shows only its own content in the root when any is set", async () => {
    const attachments = { attachment: [{ fallback: "reply" }] };
    const extraBodyFields = {
      props: { custom: 1, attachments: [{ fallback: "JSON" }] },
    };
    const own = { attachment: [{ fallback: "root", color: "good" }] };
    const { posts, patches } = await run(
      [
        { rootPostMessage: "short" },
        { rootPostAttachments: own },
        { rootPostMessage: "short", rootPostAttachments: own },
        { rootPostMessage: "", rootPostAttachments: {} },
      ].map((content) => ({
        message: "details",
        attachments,
        advancedOptions: { extraBodyFields, ...content },
      })),
      { mapping: "root-1" },
    );
    const replyContent = {
      message: "details",
      props: {
        custom: 1,
        attachments: [{ fallback: "JSON" }, { fallback: "reply" }],
      },
    };
    for (const post of posts) expect(post).toMatchObject(replyContent);
    const rootAttachments = own.attachment;
    expect(patches.map((p) => p.body)).toEqual([
      { message: "short", props: { custom: 1 } },
      { message: "", props: { custom: 1, attachments: rootAttachments } },
      { message: "short", props: { custom: 1, attachments: rootAttachments } },
      replyContent,
    ]);
  });

  it("starts a thread with the root's own content, and replies with the rest", async () => {
    for (const mapping of [undefined, "deleted-root"]) {
      const { posts, calls } = await run(
        [
          {
            message: "details",
            files: "data",
            attachments: { attachment: [{ fallback: "f" }] },
            advancedOptions: {
              rootPostMessage: "short",
              executionLink: "end",
            },
          },
        ],
        { mapping },
      );
      expect(calls).toEqual(["post", "map", "post"]);
      expect(posts).toEqual([
        { channel_id: "chan-1", message: `short\n\n${LINK}`, props: {} },
        {
          channel_id: "chan-1",
          message: `details\n\n${LINK}`,
          props: { attachments: [{ fallback: "f" }] },
          file_ids: ["file-1"],
          root_id: "post-1",
        },
      ]);
    }
  });

  it("writes the root's own content also when the reply has only files", async () => {
    const item = {
      files: "data",
      advancedOptions: { rootPostMessage: "short" },
    };
    const { posts, patches } = await run([item, item]);
    expect(posts).toEqual([
      { channel_id: "chan-1", message: "short", props: {} },
      { channel_id: "chan-1", file_ids: ["file-1"], root_id: "post-1" },
      { channel_id: "chan-1", file_ids: ["file-1"], root_id: "post-1" },
    ]);
    expect(patches.map((p) => p.body)).toEqual([
      { message: "short", props: {} },
    ]);
  });

  it("does not start a thread with a root alone when the reply is empty", async () => {
    // The only request is the empty post itself, which Mattermost refuses
    const { posts } = await run([
      { advancedOptions: { rootPostMessage: "short" } },
    ]);
    expect(posts).toEqual([{ channel_id: "chan-1" }]);
  });

  it("still succeeds when only the update fails, and reports the reason", async () => {
    const data = {
      id: "api.post.update_post.permissions_time_limit.app_error",
      message: "Post edit is only allowed for 300 seconds.",
    };
    for (const [patchError, expected] of [
      [
        Object.assign(new Error("Request failed with status code 400"), {
          response: { status: 400, data },
        }),
        `${data.message} (${data.id})`,
      ],
      [
        Object.assign(new Error("Bad request"), { context: { data } }),
        `${data.message} (${data.id})`,
      ],
      [new Error("socket hang up"), "socket hang up"],
    ]) {
      const { posts, output } = await run([{ message: "a" }], {
        mapping: "root-1",
        patchError,
      });
      expect(posts).toHaveLength(1);
      expect(output[0]).toMatchObject({
        post_id: "post-1",
        root_post_updated: false,
        root_update_error: expected,
      });
      expect(output[0]).not.toHaveProperty("error");
    }
  });
});

describe("Mattermost execute — Silent Post", () => {
  const run = async (
    advancedOptions: Record<string, unknown>,
    savedRoot?: string,
  ) => {
    const calls: { method: string; url: string; body?: unknown }[] = [];
    let posts = 0;
    const mock = createMockExecuteFunctions({
      getNodeParameter: (name) => {
        if (name === "channelId") return "chan-1";
        if (name === "message") return "Hello";
        if (name === "advancedOptions") return advancedOptions;
        return "";
      },
      httpRequest: async (opts: unknown) => {
        const call = opts as (typeof calls)[number];
        calls.push(call);
        if (call.url.includes("/name/")) {
          if (savedRoot) return { value: savedRoot };
          throw Object.assign(new Error("not found"), { httpCode: "404" });
        }
        if (call.url.endsWith("/users/me")) return { id: "bot-1" };
        posts++;
        return { id: `post-${posts}`, channel_id: "chan-1", message: "Hello" };
      },
    });
    await new Mattermost().execute.call(mock);
    return calls;
  };
  const postUrls = (calls: Awaited<ReturnType<typeof run>>) =>
    calls.filter((c) => c.method === "POST").map((c) => c.url);
  const POSTS_URL = "https://mattermost.example.com/api/v4/posts";

  it("adds silent=true to the request when enabled", async () => {
    const calls = await run({ silentPost: true });
    expect(postUrls(calls)).toEqual([`${POSTS_URL}?silent=true`]);
    expect(calls[0].body).toEqual({ channel_id: "chan-1", message: "Hello" });
  });

  it("leaves the request unchanged when disabled or not set", async () => {
    expect(postUrls(await run({ silentPost: false }))).toEqual([POSTS_URL]);
    expect(postUrls(await run({}))).toEqual([POSTS_URL]);
  });

  it("makes both a new root post and its first reply silent", async () => {
    const calls = await run({
      silentPost: true,
      threadGroupKey: "k",
      updateRootPost: true,
    });
    expect(postUrls(calls)).toEqual([
      `${POSTS_URL}?silent=true`,
      `${POSTS_URL}?silent=true`,
    ]);
  });

  it("does not change the request that edits the root post", async () => {
    const calls = await run(
      { silentPost: true, threadGroupKey: "k", updateRootPost: true },
      "root-1",
    );
    expect(postUrls(calls)).toEqual([`${POSTS_URL}?silent=true`]);
    expect(calls.find((c) => c.method === "PUT")?.url).toBe(
      `${POSTS_URL}/root-1/patch`,
    );
  });
});

describe("Mattermost execute — channel parameter formats", () => {
  // Returns the channel that the message is posted to
  async function postedChannel(
    channelId: unknown,
    testChannelId?: unknown,
    mode = "manual",
  ): Promise<unknown> {
    let posted: unknown;
    const ctx = createMockExecuteFunctions({
      getMode: () => mode,
      getNodeParameter: (param: string) => {
        if (param === "channelId") return channelId;
        if (param === "attachments") return {};
        if (param === "advancedOptions") {
          return testChannelId === undefined ? {} : { testChannelId };
        }
        return "";
      },
      httpRequest: async (opts: unknown) => {
        posted = (opts as { body: { channel_id: string } }).body.channel_id;
        return { id: "p" };
      },
    });
    await new Mattermost().execute.call(ctx);
    return posted;
  }

  const locator = (value: string, mode = "list") => ({
    __rl: true,
    mode,
    value,
    cachedResultName: "admin/logs",
  });

  it("keeps typeVersion 1, so that saved plain IDs are not dropped", () => {
    expect(new Mattermost().description.version).toBe(1);
  });

  it("accepts a plain ID and both locator modes", async () => {
    expect(await postedChannel("chan-1")).toBe("chan-1");
    expect(await postedChannel(locator("chan-1"))).toBe("chan-1");
    expect(await postedChannel(locator("chan-1", "id"))).toBe("chan-1");
  });

  it("accepts the same formats for the test channel", async () => {
    expect(await postedChannel("chan-1", "test-1")).toBe("test-1");
    expect(await postedChannel(locator("chan-1"), locator("test-1"))).toBe(
      "test-1",
    );
    expect(await postedChannel("chan-1", locator("test-1"), "trigger")).toBe(
      "chan-1",
    );
  });

  it("treats an empty test channel as not set", async () => {
    expect(await postedChannel("chan-1", "")).toBe("chan-1");
    expect(await postedChannel("chan-1", locator(""))).toBe("chan-1");
  });
});

describe("Mattermost listSearch — searchChannels", () => {
  const channel = (
    id: string,
    display_name: string,
    name: string,
    type = "O",
    team_id = "team-1",
  ) => ({ id, display_name, name, type, team_id });

  async function search(channels: unknown[], filter?: string) {
    const requests: Array<Record<string, unknown>> = [];
    const ctx = {
      getCredentials: async () => ({
        baseUrl: "https://mm.example.com/",
        accessToken: "tok",
        allowUnauthorizedCerts: true,
      }),
      helpers: {
        httpRequest: async (opts: Record<string, unknown>) => {
          requests.push(opts);
          return String(opts.url).endsWith("/teams")
            ? [
                { id: "team-1", display_name: "Home" },
                { id: "team-2", display_name: "Work" },
              ]
            : channels;
        },
      },
    } as unknown as ILoadOptionsFunctions;
    const { results } =
      await new Mattermost().methods.listSearch.searchChannels.call(
        ctx,
        filter,
      );
    return { results, requests };
  }

  it("lists joined channels by name, without direct and group messages", async () => {
    const { results, requests } = await search([
      channel("c2", "Town Square", "town-square"),
      channel("c1", "admin/logs", "admin-logs", "P"),
      channel("c3", "", "u1__u2", "D", ""),
      channel("c4", "ann, bob, cat", "0123abcd", "G", ""),
    ]);
    expect(results).toEqual([
      { name: "admin/logs", value: "c1" },
      { name: "Town Square", value: "c2" },
    ]);
    // A single team needs no team names
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      url: "https://mm.example.com/api/v4/users/me/channels",
      headers: { Authorization: "Bearer tok" },
      skipSslCertificateValidation: true,
    });
  });

  it("filters by the shown name and the URL name, ignoring case", async () => {
    const channels = [
      channel("c1", "admin/logs", "admin-logs"),
      channel("c2", "Town Square", "town-square"),
    ];
    const ids = async (filter: string) =>
      (await search(channels, filter)).results.map((r) => r.value);
    expect(await ids("ADMIN/")).toEqual(["c1"]);
    expect(await ids(" town-s ")).toEqual(["c2"]);
    expect(await ids("nothing")).toEqual([]);
  });

  it("adds the team name when the channels are in several teams", async () => {
    const { results } = await search([
      channel("c2", "Town Square", "town-square", "O", "team-2"),
      channel("c1", "Town Square", "town-square", "O", "team-1"),
    ]);
    expect(results).toEqual([
      { name: "Town Square (Home)", value: "c1" },
      { name: "Town Square (Work)", value: "c2" },
    ]);
  });
});
