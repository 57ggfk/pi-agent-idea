// Pure visibility rules for the MCP panel's three states, kept out of the
// component so a unit test can pin them without a DOM (the repository has no
// jsdom interaction layer): the empty state must NEVER render while a fetch is
// in flight — pi mcp list really connects every enabled server and takes ~60s,
// and the user reported the tab flashing "no servers configured" during that.
export function showsLoadingState(loading: boolean): boolean {
  return loading;
}

export function showsEmptyState(loading: boolean, serverCount: number): boolean {
  return !loading && serverCount === 0;
}
