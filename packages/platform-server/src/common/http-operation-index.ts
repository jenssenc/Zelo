/** Index fixed declarations only. Callers own method normalization and authorization. */
export function indexHttpOperations<T extends { method: string; path: string }>(operations: readonly T[], prefix = "") {
  type Routes = { literals: Map<string, T>; patterns: { matcher: RegExp; operation: T }[] };
  const methods = new Map<string, Routes>();
  function matchPattern(routes: Routes, path: string) {
    for (const { matcher, operation } of routes.patterns) if (matcher.test(path)) return operation;
  }
  for (const operation of operations) {
    let routes = methods.get(operation.method);
    if (!routes) {
      routes = { literals: new Map(), patterns: [] };
      methods.set(operation.method, routes);
    }
    const path = prefix + operation.path;
    const segments = path.split("/");
    if (segments.some(segment => segment.startsWith(":"))) {
      const pattern = segments.map(segment => segment.startsWith(":") ? "[^/]+" : segment.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"));
      routes.patterns.push({ matcher: new RegExp(`^${pattern.join("/")}$`, "u"), operation });
    } else if (!routes.literals.has(path)) {
      // A literal may have already matched an earlier parameter declaration.
      routes.literals.set(path, matchPattern(routes, path) ?? operation);
    }
  }
  return (method: string, path: string): T | undefined => {
    if (prefix && !path.startsWith(prefix)) return;
    const routes = methods.get(method);
    return routes && (routes.literals.get(path) ?? matchPattern(routes, path));
  };
}
