// The add-server form's protocol → field mapping (spec 20261209-110300 US2).
//
// A server is either a stdio command or a Streamable HTTP URL, never both, and
// pi decides the transport by which of command/url the entry carries. Before
// this existed the form showed all eight fields at once, so a user could fill
// both sides and only find out at submit that the backend refused. Choosing the
// protocol first means the form shows exactly the fields that protocol uses.
//
// The mapping is a pure function because the repository has no DOM test
// environment: "stdio hides url" is a rule that must be asserted, not eyeballed.

/** The transport a server entry declares; "" means not chosen yet. */
export type McpProtocol = "stdio" | "http" | "";

export const PROTOCOL_STDIO: McpProtocol = "stdio";
export const PROTOCOL_HTTP: McpProtocol = "http";

/**
 * Which protocol owns each transport field. A field absent from this map is
 * protocol-independent (name, description, exposure) and always visible.
 */
const TRANSPORT_FIELDS: Record<string, McpProtocol[]> = {
  command: [PROTOCOL_STDIO],
  args: [PROTOCOL_STDIO],
  env: [PROTOCOL_STDIO],
  cwd: [PROTOCOL_STDIO],
  url: [PROTOCOL_HTTP],
  headers: [PROTOCOL_HTTP],
};

/**
 * True when [field] belongs to [protocol] (or belongs to no protocol at all).
 * With no protocol chosen, every transport field is hidden: the user has to
 * pick one before there is anything meaningful to fill in.
 */
export function isFieldVisible(protocol: McpProtocol, field: string): boolean {
  const owners = TRANSPORT_FIELDS[field];
  if (!owners) return true;
  return owners.includes(protocol);
}

/** The protocol-owned fields a chosen protocol shows, in form order. */
export function transportFields(protocol: McpProtocol): string[] {
  return Object.keys(TRANSPORT_FIELDS).filter((field) => isFieldVisible(protocol, field));
}

/** The locale key naming one protocol; unknown ids fold to the placeholder. */
export function protocolLabelKey(protocol: McpProtocol): string {
  return protocol === PROTOCOL_STDIO
    ? "manage.mcp.protocol.stdio"
    : protocol === PROTOCOL_HTTP
      ? "manage.mcp.protocol.http"
      : "manage.mcp.protocol.pick";
}

/**
 * The required marker the form shows next to a field label. command is only
 * required for stdio, url only for http; args/env/cwd/headers are optional
 * (pi accepts a stdio server with no arguments, so marking args required
 * would make plain commands like `uvx some-tool` unaddable).
 */
export function isFieldRequired(protocol: McpProtocol, field: string): boolean {
  if (field === "name") return true;
  if (protocol === PROTOCOL_STDIO) return field === "command";
  if (protocol === PROTOCOL_HTTP) return field === "url";
  return false;
}
