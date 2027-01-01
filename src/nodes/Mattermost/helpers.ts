import type { IExecuteFunctions, INodeProperties } from "n8n-workflow";

/** Builds the line that links to the current execution: workflow name and mode. */
export function executionLinkLine(ctx: IExecuteFunctions): string {
  const { id, name } = ctx.getWorkflow();
  const label = (name || "n8n workflow").replace(/[\\[\]]/g, "\\$&");
  const baseUrl = ctx.getInstanceBaseUrl().replace(/\/$/, "");
  // Same wording as $execution.mode in expressions
  const mode = ctx.getMode() === "manual" ? "test" : "production";
  return `[${label}](${baseUrl}/workflow/${id}/executions/${ctx.getExecutionId()}) \`${mode}\``;
}

/** Inserts the execution link line into a message at the given position. */
export function withExecutionLink(
  message: string,
  link: string,
  position: string,
): string {
  if (!message) return link;
  if (position === "afterFirstLine") {
    const [firstLine, ...rest] = message.split("\n");
    return [firstLine, link, ...rest].join("\n");
  }
  // The blank line keeps the link out of a list or quote that ends the message
  return `${message}\n\n${link}`;
}

export const CHANNEL_MODES: INodeProperties["modes"] = [
  {
    displayName: "From List",
    name: "list",
    type: "list",
    typeOptions: {
      searchListMethod: "searchChannels",
      searchable: true,
    },
  },
  {
    displayName: "By ID",
    name: "id",
    type: "string",
    placeholder: "e.g. 4xp9fdt77pncbef59f4k1qe83o",
  },
];

/**
 * Reads a channel parameter. Workflows saved before the channel list existed have
 * a plain ID here instead of a resource locator, and so do some expressions.
 */
export function toChannelId(param: unknown): string {
  const value =
    typeof param === "object" && param !== null
      ? (param as { value?: unknown }).value
      : param;
  return typeof value === "string" ? value : "";
}
