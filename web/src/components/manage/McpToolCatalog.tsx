import { useState } from "react";
import type { McpToolsResult } from "../../manage";
import { schemaToParams } from "../../lib/mcpTools";
import { normalizeKind } from "../../lib/mcpProbe";

/**
 * One server's tool catalog (spec 20261209-110300 US5).
 *
 * Rendered inline under the server row when the user opens "view tools":
 * the collapsed catalog lists the tool NAMES only — scannable in one pass —
 * and expanding reveals each tool's description and its params table. The
 * deferred hint sits on top: with deferred or codemode exposure the schemas
 * are not resident in every conversation, so the model loads tools via
 * tool_search when it needs them.
 */
export function McpToolCatalog({ result, t }: { result: McpToolsResult | null; t: (k: string, o?: Record<string, unknown>) => string }) {
  const [open, setOpen] = useState<string | null>(null);
  // The catalog starts COLLAPSED: N tool names on one screen. An open catalog
  // renders every tool's description — dozens of paragraphs that would
  // otherwise push the server list off the first screen (audit 20261209:
  // the panel measured 1113% of viewport once a catalog opened). The user
  // opens it deliberately.
  const [expanded, setExpanded] = useState(false);
  if (!result) return null;
  // US5 scenario 3: a server that cannot be reached must SAY why — an empty
  // list reads as "no tools", and silence after a click reads as nothing
  // happening (the audit caught exactly this on a failed stdio server).
  if (!result.ok) {
    return (
      <div className="outcome-banner outcome-fail" data-testid="mcp-tools-failed" data-probe-kind={result.errorKind ?? "unknown"}>
        ✗ {t("manage.mcp.toolsFailed." + normalizeKind(result.errorKind))}
        {result.error ? <span className="panel-row-sub">{result.error}</span> : null}
      </div>
    );
  }
  const tools = result.tools ?? [];
  const deferred = result.exposure === "deferred" || result.exposure === "codemode";
  return (
    <div data-testid="mcp-tool-catalog" data-exposure={result.exposure ?? ""}>
      {deferred ? (
        <div className="panel-note" data-testid="mcp-tools-deferred-hint">
          {t("manage.mcp.toolsDeferredHint")}
        </div>
      ) : null}
      {tools.length === 0 ? (
        <div className="panel-empty" data-testid="mcp-tools-empty">{t("manage.mcp.toolsEmpty")}</div>
      ) : null}
      {tools.length > 0 ? (
        <>
          <div className="panel-row" data-testid="mcp-tool-catalog-summary">
            <div className="panel-row-main">
              <span className="panel-row-title">{t("manage.mcp.toolsCount", { count: tools.length })}</span>
            </div>
            <div className="panel-row-actions">
              <button
                className="btn"
                data-testid="mcp-tool-catalog-toggle"
                onClick={() => setExpanded((v) => !v)}
              >
                {expanded ? t("manage.mcp.collapseCatalog") : t("manage.mcp.expandCatalog")}
              </button>
            </div>
          </div>
          {/* Collapsed: names only, one scannable line per tool. */}
          {!expanded ? (
            <div className="mcp-tool-names" data-testid="mcp-tool-names-collapsed">
              {tools.map((tool) => (
                <span key={tool.name} className="mcp-tool-name" data-testid={"mcp-tool-name-" + tool.name}>
                  {tool.name}
                </span>
              ))}
            </div>
          ) : tools.map((tool, i) => {
            const { params, truncated } = schemaToParams(tool.inputSchema);
            // children come back nested from the pure function; render them under
            // the parent row when the catalog is expanded.
            return (
              <div key={tool.name + i} className="panel-row" data-testid="mcp-tool-row">
                <div className="panel-row-main">
                  <span className="panel-row-title">
                    {tool.name}
                    <span className="panel-row-sub">{tool.description}</span>
                  </span>
                </div>
                <div className="panel-row-actions">
                  <button
                    className="btn"
                    data-testid={"mcp-tool-expand-" + tool.name}
                    onClick={() => setOpen(open === tool.name ? null : tool.name)}
                  >
                    {open === tool.name ? t("manage.mcp.collapse") : t("manage.mcp.expand")}
                  </button>
                </div>
                {open === tool.name ? (
                  <div className="panel-form" data-testid={"mcp-tool-params-" + tool.name}>
                    {truncated ? (
                      <div className="panel-note" data-testid="mcp-tool-schema-truncated">
                        {t("manage.mcp.schemaTruncated")}
                      </div>
                    ) : null}
                    {params.length === 0 ? (
                      <div className="panel-note">{t("manage.mcp.noParams")}</div>
                    ) : (
                      <table className="panel-table" data-testid="mcp-tool-param-table">
                        <thead>
                          <tr>
                            <th>{t("manage.mcp.paramName")}</th>
                            <th>{t("manage.mcp.paramType")}</th>
                            <th>{t("manage.mcp.paramRequired")}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {params.map((p) => (
                            <tr key={p.name} data-testid={"mcp-tool-param-" + p.name}>
                              <td>{p.name}</td>
                              <td>{p.type}</td>
                              <td>{p.required ? t("manage.mcp.yes") : t("manage.mcp.no")}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                    {/* Nested children render under the parent row when expanded. */}
                    {params
                      .filter((p) => (p.children ?? []).length > 0)
                      .map((p) => (
                        <table key={p.name} className="panel-table" data-testid={"mcp-tool-children-" + tool.name}>
                          <thead>
                            <tr>
                              <th>{t("manage.mcp.paramName")}</th>
                              <th>{t("manage.mcp.paramType")}</th>
                              <th>{t("manage.mcp.paramRequired")}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {(p.children ?? []).map((child) => (
                              <tr key={child.name} data-testid={"mcp-tool-child-" + p.name + "-" + child.name}>
                                <td>{child.name}</td>
                                <td>{child.type}</td>
                                <td>{child.required ? t("manage.mcp.yes") : t("manage.mcp.no")}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      ))}
                  </div>
                ) : null}
              </div>
            );
          })}
        </>
      ) : null}
    </div>
  );
}
