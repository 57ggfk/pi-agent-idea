// Tool-catalog schema mapping (spec 20261209-110300 US5).
//
// pi's tools/list returns each tool's inputSchema (a JSON Schema); the catalog
// must turn it into a flat parameter table (name / type / required). The
// repository has no DOM test environment, so this mapping is a pure function
// the vitest suite can call directly.

export interface McpParam {
  name: string;
  /** Human type label; unions collapse to "string | number", objects nest. */
  type: string;
  required: boolean;
  /** Present when the parameter is an object with children (nested view). */
  children?: McpParam[];
}

/** Schemas above this size are truncated with a marker instead of rendered. */
export const SCHEMA_TRUNCATE_BYTES = 4_000;

/** One param of one tool, as the catalog renders it. */
export interface SchemaParams {
  params: McpParam[];
  truncated: boolean;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function unionType(types: string[]): string {
  const unique = Array.from(new Set(types));
  return unique.length === 1 ? unique[0] : unique.join(" | ");
}

/** The effective type of one property (anyOf/oneOf/enum included). */
function propertyType(value: unknown): string {
  if (!isRecord(value)) return "unknown";
  const variants: unknown[] = Array.isArray(value.anyOf)
    ? value.anyOf
    : Array.isArray(value.oneOf)
      ? value.oneOf
      : [];
  if (variants.length > 0) {
    return unionType(variants.map((v) => propertyType(v)));
  }
  if (Array.isArray(value.enum)) return "enum";
  if (typeof value.type === "string") return value.type;
  if (value.properties !== undefined) return "object";
  return "unknown";
}

/**
 * Flattens one tool's inputSchema into params. Nested objects get children
 * (recursively), unions collapse to a single labeled row, and required lists
 * mark the row. A schema too large to render is reported as truncated instead
 * of being walked to the last line.
 */
export function schemaToParams(inputSchema: unknown): SchemaParams {
  if (!isRecord(inputSchema)) return { params: [], truncated: false };
  const text = JSON.stringify(inputSchema) ?? "";
  if (text.length > SCHEMA_TRUNCATE_BYTES) return { params: [], truncated: true };

  const properties = isRecord(inputSchema.properties) ? inputSchema.properties : {};
  const required = Array.isArray(inputSchema.required)
    ? new Set(inputSchema.required.filter((v) => typeof v === "string"))
    : new Set<string>();

  const params: McpParam[] = Object.keys(properties).map((name) => {
    const value = properties[name];
    const type = propertyType(value);
    if (type !== "object") return { name, type, required: required.has(name) };
    // A nested object: its own properties become children so the expanded
    // view can drill in without a second schema fetch.
    const propsObj = isRecord(value) ? value : {};
    const childProps = isRecord(propsObj.properties) ? propsObj.properties : {};
    return {
      name,
      type: "object",
      required: required.has(name),
      children: Object.keys(childProps).map((child) => ({
        name: child,
        type: propertyType(childProps[child]),
        required: Array.isArray(propsObj.required)
          ? new Set(
              (propsObj.required as unknown[]).filter((v) => typeof v === "string"),
            ).has(child)
          : false,
      })),
    };
  });
  return { params, truncated: false };
}
