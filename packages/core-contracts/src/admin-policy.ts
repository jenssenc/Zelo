/** 同一静态规则检查工作区和包内实际字节。禁止加载被检包、解析其配置或执行插件。 */
import { createHash } from "node:crypto";
import { posix } from "node:path";
import postcss from "postcss";
import ts from "typescript";
import type { CoreGateFinding } from "./gate";

/** 常见 Tailwind / 第三方偏色中性灰（R/G/B 不等值，违背 R = G = B 红线）。 */
const KNOWN_TINTED_GRAYS = new Set([
  // Slate
  "f8fafc", "f1f5f9", "e2e8f0", "cbd5e1", "94a3b8", "64748b", "475569", "334155", "1e293b", "0f172a", "020617",
  // Cool Gray
  "f9fafb", "f3f4f6", "e5e7eb", "d1d5db", "9ca3af", "6b7280", "4b5563", "374151", "1f2937", "111827", "030712",
  // Zinc
  "f4f4f5", "e4e4e7", "d4d4d8", "a1a1aa", "71717a", "52525b", "3f3f46", "27272a", "18181b", "09090b",
  // Stone
  "f5f5f4", "e7e5e4", "d6d3d1", "a8a29e", "78716c", "57534e", "44403c", "292524", "1c1917", "0c0a09",
  // AntD / Element 常见冷灰底色与边框
  "f5f7fa", "f0f2f5", "eef2f6", "e5e9f2", "ebeef5", "dcdfe6",
]);

function checkIsTintedNeutralHex(hexInput: string): { tinted: boolean; r: number; g: number; b: number; hex: string } {
  let hex = hexInput.toLowerCase().replace(/^#/, "");
  if (hex.length === 3 || hex.length === 4) hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
  else if (hex.length === 8) hex = hex.slice(0, 6);
  if (hex.length !== 6 || !/^[0-9a-f]{6}$/.test(hex)) return { tinted: false, r: 0, g: 0, b: 0, hex };
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const spread = max - min;
  if (spread === 0) return { tinted: false, r, g, b, hex };
  if (KNOWN_TINTED_GRAYS.has(hex)) return { tinted: true, r, g, b, hex };
  // Low-saturation tinted neutral grays (avoid false-positives on saturated brand/status tints like #eff6ff / #fef2f2)
  const l = (max + min) / 510;
  const sat = l === 0 || l === 1 ? 0 : (spread / 255) / (1 - Math.abs(2 * l - 1));
  // Subtle near-grays where channels differ slightly and saturation is visually gray-ish (< 0.20)
  if (spread <= 4 || spread <= 18 && sat <= 0.20) return { tinted: true, r, g, b, hex };
  return { tinted: false, r, g, b, hex };
}

const sdk = "@rental-os/platform-admin";
const publicAdmin = new Set([
  "/collaboration", "", "/core", "/ui", "/agent-presentations", "/agent-layout.css",
  "/inbox-triage", "/split-bar", "/holo-card", "/spotlight-grid", "/product-listing.css",
  "/copilot-layout.css", "/copilot-panel.css", "/native-ui", "/shell", "/runtime",
  "/files", "/session-pages", "/application", "/messaging", "/access",
  "/access/permissions", "/forms", "/motion", "/locale", "/theme",
  "/styles", "/record-detail.module.css", "/subscription", "/subscription/client", "/subscription/subscriptionDateField",
  "/subscription/subscriptionLabels", "/subscription/subscriptionOperations", "/subscription/subscriptionReminder", "/subscription/useSubscriptionCategoryLabels", "/subscription/index",
  "/subscription/subscription-access", "/subscription/subscriptionRoutes", "/integrations", "/integration-client", "/insight-metrics",
  "/platform-settings", "/platform-settings/client", "/platform-settings/styles", "/platform-tools", "/platform-tools/client",
  "/notifications", "/sound", "/core-packages", "/appearance", "/platform-settings/console-client",
  "/platform-settings/official-calendar-dates", "/business-components", "/automation", "/external-integrations", "/commerce",
]);
const workbench = "@rental-os/rental-legacy-ai-admin";
const taskPorts = new Set([
  "/budget-session", "/formatters", "/host", "/management-locale",
  "/model-control", "/model-text", "/request-timing", "/safe-display",
  "/task-cancellation", "/task-center", "/task-center-reader", "/task-display",
  "/task-model-controls", "/task-model-sources", "/tenant-model-settings", "/usage-quantity",
  "/visible-observation", "/visible-observation-host", "/visible-observation-session", "/workbench-display-host",
  "/workbench-model-control-session", "/workbench.module.css",
]);
const utilities = new Set([
  "react", "react/jsx-runtime", "react/jsx-dev-runtime", "react-dom", "react-router-dom", "react-markdown",
  "@tanstack/react-query", "@tanstack/react-table", "@dnd-kit/core", "lucide-react", "motion/react",
  "dayjs", "dayjs/plugin/utc", "zustand", "zustand/middleware", "zod", "ajv", "ajv-formats",
]);
const contracts = ["@rental-os/core-contracts", "@rental-os/platform-contracts", "@rental-os/platform-client-contracts", "@rental-os/shared"];
const controls = /^(?:button|input|textarea|select|option|form|table|progress|meter|dialog|menu|datalist)$/i;
const roles = /^(?:button|checkbox|switch|tab|radio|combobox|slider|listbox|textbox|spinbutton|menuitem)$/;
const privateShell = /^(?:BrowserRouter|HashRouter|RouterProvider|createBrowserRouter|createHashRouter|PlatformShell|BusinessShell)$/;
const protectedSelector = /[.](?:asp-|operator-work-toggle|workspace-main-panel)|[.](?:ant-|arc-|app-(?:workspace|content)|business-shell|platform-shell|workspace-(?:main|header|sidebar)|rental-(?:arc-|tabs|animated-icon))|\[data-(?:surface-action|button-kind|core-action|admin-content|sidebar|record-card|copilot-field|rental-arc-|slot\s*=\s*["']?sidebar)/i;
const appearance = /^(?:--|background|color|border|boxShadow|shadow|outline|font|textShadow|letterSpacing|lineHeight|padding|opacity|animation|transition|transform|filter|appearance|cursor|pointerEvents|accentColor|fill|stroke)/i;
const globalToken = /^--(?:rental-|surface(?:-|$)|foreground|text-|border(?:-|$)|space-|ux-|accent|radius-|font-|focus-ring|duration-|motion-)/i;
const widgets = /^(?:Button|ActionButton|SaveButton|ContentAction|CopyButton|Checkbox|Radio|Slider|Switch|Select|Segmented|Input|InputNumber|Tabs|Drawer|Modal|DatePicker|TimePicker|SearchField|DataTable|Table|Form|Tag|Card|Alert|Upload|FileUpload|ColorPicker|Progress|Typography|CorePage|Dropdown|Tooltip|IconButton)$/;
const isPath = (s: string, base: string) => s === base || s.startsWith(base + "/");
const isType = (node: ts.Node) => ts.isImportDeclaration(node)
  ? node.importClause?.isTypeOnly || !node.importClause?.name && node.importClause?.namedBindings && ts.isNamedImports(node.importClause.namedBindings)
    && node.importClause.namedBindings.elements.length > 0 && node.importClause.namedBindings.elements.every(item => item.isTypeOnly)
  : ts.isExportDeclaration(node) && (node.isTypeOnly || node.exportClause && ts.isNamedExports(node.exportClause)
    && node.exportClause.elements.length > 0 && node.exportClause.elements.every(item => item.isTypeOnly));

export type AdminMaterial = { file: string; text: string; coreId: string; packageName?: string };
type AdminImport = { path: string; line: number; self?: boolean };
// 宿主在读锁、装配、准备安装时反复核对同一包。只缓存文件解析，不缓存包准入、文件存在性或权限。
const parsedFiles = new Map<string, { issues: CoreGateFinding[]; imports: AdminImport[] }>();
function analyze(input: AdminMaterial) {
  const key = createHash("sha256").update(JSON.stringify([input.coreId, input.packageName, input.file])).update(input.text).digest("hex");
  let parsed = parsedFiles.get(key);
  if (!parsed) {
    const imports: AdminImport[] = [];
    parsed = { issues: inspectSource(input, imports), imports };
    if (parsed.issues.length + imports.length < 256) {
      if (parsedFiles.size >= 2048) parsedFiles.delete(parsedFiles.keys().next().value!);
      parsedFiles.set(key, parsed);
    }
  }
  return parsed;
}
export function inspectAdminMaterial(input: AdminMaterial) {
  return analyze(input).issues.map(issue => ({ ...issue }));
}

/** 条件导出中的每个运行时分支都可能被宿主选择。声明文件不执行，无法静态核对的映射拒绝。 */
function runtimeTargets(value: unknown, depth = 0): string[] {
  if (typeof value === "string") return [value];
  if (!value || typeof value !== "object" || depth > 8) return [];
  return Object.entries(value).flatMap(([condition, branch]) => condition === "types" ? [] : runtimeTargets(branch, depth + 1));
}

/** 只解析已核定材料中的相对路径和本包精确导出，不执行模块或构建插件。 */
export function inspectAdminBundle(input: {
  coreId: string; packageName?: string; entry?: string; files: ReadonlySet<string>; read(file: string): string; exports?: Record<string, unknown>; sourceTree?: boolean;
}) {
  const pending = new Set([...input.files].filter(file => isAdminMaterial(file, input.entry)));
  const findings: CoreGateFinding[] = [];
  for (const file of pending) {
    const parsed = analyze({ coreId: input.coreId, packageName: input.packageName, file, text: input.read(file) });
    findings.push(...parsed.issues.map(issue => ({ ...issue })));
    for (const ref of parsed.imports) {
      if (ref.self) {
        const targets = runtimeTargets(input.exports?.[ref.path]);
        if (!targets.length) targets.push("");
        for (const target of targets) {
          const path = target.slice(2);
          // 脚手架与未构建工作区只读对应源文件；归档必须包含实际可执行目标。
          const source = input.sourceTree && /^dist\/.+\.js$/.test(path) ? "src/" + path.slice(5, -3) : undefined;
          const candidates = [path, ...(source ? [source + ".ts", source + ".tsx"] : [])].filter(name => input.files.has(name));
          if (!target.startsWith("./") || posix.normalize(path) !== path || path.startsWith("../") || !candidates.length)
            findings.push({ standard: "STD-05", severity: "error", code: "STD-05-UI-LIBRARY", file, line: ref.line,
              message: "无法核对本包后台依赖：" + ref.path, fixHint: "声明明确的包内运行时出口和对应材料。" });
          else for (const candidate of candidates) pending.add(candidate);
        }
        continue;
      }
      const base = ref.path.replace(/\.js$/i, "");
      const target = [ref.path, ...[".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", "/index.ts", "/index.tsx", "/index.js", "/index.jsx"].map(ext => base + ext)]
        .find(candidate => input.files.has(candidate));
      if (target) pending.add(target);
      else findings.push({ standard: "STD-05", severity: "error", code: "STD-05-UI-LIBRARY", file, line: ref.line,
        message: "缺少后台运行时依赖：" + ref.path, fixHint: "核对导入路径，并将源文件或样式登记为清单资产。" });
    }
  }
  return findings;
}
export function isAdminMaterial(file: string, entry?: string) {
  return file === entry || /^(?:admin|src\/admin)\/.*\.(?:[cm]?[tj]sx?|css|scss|sass|less|vue|svelte)$/i.test(file);
}

// 允许读取宿主明暗、动效状态，实际样式必须落在本 Core 的根类或模块局部类内。
function scopedSelector(raw: string, module: boolean, coreId: string): boolean {
  const selector = raw.trim().replace(/^(?::root\[data-theme=["']?(?:light|dark)["']?\]|:global\(\[data-reduced-motion=["']?(?:true|false)["']?\]\))\s+/i, "");
  if (/:global\b|\\|\[\s*class\s*[*~^$|]?=|\.[\w-]+_[\w-]+__[\w-]{5,}\b/i.test(selector)) return false;
  const local = (part: string) => module ? /^\.[a-z_][\w-]*/i.test(part) : part.startsWith("." + coreId + "-");
  const group = /^:(?:is|where)\(([^()]+)\)/.exec(selector);
  return group ? postcss.list.comma(group[1]).every(local) : local(selector);
}

/** 不以 archive、SOURCE.md 或文件名白名单豁免任何业务源文件。 */
function inspectSource({ file, text, coreId, packageName }: AdminMaterial, imports: AdminImport[]): CoreGateFinding[] {
  const result: CoreGateFinding[] = [];
  function add(code: string, line: number, message: string) {
    result.push({ code, standard: code.startsWith("STD-04-") ? "STD-04" : "STD-05", severity: "error", file, line, message,
      fixHint: "通过 @rental-os/platform-admin 的正式出口使用组件与语义变量；缺少能力在底座补齐，业务只传内容、布局与回调。" });
  }
  function checkColors(value: string, line: number) {
    const hexes = Array.from(value.matchAll(/#([a-f\d]{3,8})\b/gi), m => m[1]);
    for (const m of value.matchAll(/rgba?\(\s*(\d{1,3})[,\s]+(\d{1,3})[,\s]+(\d{1,3})/gi))
      hexes.push(m.slice(1, 4).map(c => Number(c).toString(16).padStart(2, "0")).join(""));
    for (const hex of hexes) if (checkIsTintedNeutralHex(hex).tinted)
      add("STD-05-NEUTRAL-COLOR-TINT", line, "偏色中性灰 #" + hex + "，请使用底座中性色变量");
  }
  if (/\.css$/i.test(file)) {
    const violation = (line: number, reason: string) => add("STD-05-CSS-SHELL-OR-TOKEN-OVERRIDE", line, reason);
    try {
      const root = postcss.parse(text, { from: undefined });
      root.walkAtRules(rule => {
        if (/^(?:import|use|forward|tailwind|apply|config|plugin|theme|property)$/i.test(rule.name))
          violation(rule.source?.start?.line ?? 1, "禁止业务 CSS 引入外部样式系统或重新注册主题");
      });
      root.walkRules(rule => {
        if (rule.parent?.type === "atrule" && /^(?:-webkit-)?keyframes$/i.test(rule.parent.name)) return;
        const selector = rule.selector.replace(/\/\*[^]*?\*\//g, "");
        const line = rule.source?.start?.line ?? 1;
        if (protectedSelector.test(selector) || postcss.list.comma(selector).some(s => !scopedSelector(s, /\.module\.css$/i.test(file), coreId)))
          violation(line, "请从本 Core 前缀或模块局部类开始，不能覆盖外壳、公共组件内部节点或全局元素：" + selector);
        const targetsControl = /(?:^|[ >~+(,])(?:button|select|input|textarea|dialog|table)(?=$|[ :.#\[)>,])|\[role=["']?(?:button|checkbox|combobox)/i.test(selector);
        if (targetsControl && rule.nodes.some(n => n.type === "decl" && appearance.test(n.prop.replaceAll("-", ""))))
          violation(line, "公共控件外观和交互状态由底座管理：" + selector);
      });
      root.walkDecls(decl => {
        checkColors(decl.value, decl.source?.start?.line ?? 1);
        if (globalToken.test(decl.prop)) violation(decl.source?.start?.line ?? 1, "禁止重定义底座变量 " + decl.prop);
      });
    } catch { violation(1, "样式无法解析，不能确认组件边界"); }
    return result;
  }
  if (!/\.[cm]?[jt]sx?$/i.test(file)) {
    add("STD-05-UI-LIBRARY", 1, "后台入口只接受 React、TS/JS 与标准 CSS");
    return result;
  }
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true,
    /\.tsx$/.test(file) ? ts.ScriptKind.TSX : /\.[cm]?js[x]?$/.test(file) ? ts.ScriptKind.JSX : ts.ScriptKind.TS);
  const line = (node: ts.Node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  const aliases = new Set<string>();
  const buttons = new Set(["Button", "ActionButton", "SaveButton", "ContentAction", "IconButton"]);
  const constructors = new Set(["createElement", "jsx", "jsxs", "jsxDEV"]);
  const bindings = new Map<string, ts.Expression>();
  const styleError = (node: ts.Node) => add("STD-05-CONTROL-OVERRIDE", line(node), "禁止用属性、样式或组件插槽改写底座控件外观、主题与交互状态");
  const nativeError = (node: ts.Node) => add("STD-05-PRIVATE-CONTROL", line(node), "禁止手写按钮、表单、表格等受管控件或用普通元素模拟控件");
  const libraryError = (node: ts.Node, name: string) => add("STD-05-UI-LIBRARY", line(node), "不在底座后台 SDK 与非界面依赖清单内：" + name);
  const checkImport = (node: ts.Node, name: string) => {
    const clause = ts.isImportDeclaration(node) ? node.importClause : undefined;
    const named = clause?.namedBindings;
    const elements = named && ts.isNamedImports(named) ? named.elements : undefined;
    if (name.includes("\\") || name.includes("?") || name.includes("#") || name.split("/").includes("..") && !name.startsWith(".")) return libraryError(node, name);
    if ((isPath(name, sdk) || isPath(name, workbench)) && /\/(?:source|src|dist|config)(?:\/|$)/.test(name))
      return add("STD-05-INTERNAL-SOURCE-IMPORT", line(node), "禁止依赖内部实现 " + name);
    if (isPath(name, sdk) && !publicAdmin.has(name.slice(sdk.length))) return libraryError(node, name);
    if (isPath(name, workbench)) {
      if (name !== workbench + "/workbench" && !(coreId === "rental" && taskPorts.has(name.slice(workbench.length)))) libraryError(node, name);
      return;
    }
    if (isType(node)) return;
    if (name.startsWith(".")) {
      const normalized = posix.join(posix.dirname(file), name);
      if (normalized.startsWith("../") || /\.(?:less|scss|sass|vue|svelte)$/i.test(name)) libraryError(node, name);
      else imports.push({ path: normalized, line: line(node) });
      return;
    }
    if (isPath(name, "antd")) return add("STD-05-RAW-ANTD-MANAGED", line(node), "禁止从 AntD 值导入或转发组件，布局件也通过 /ui 使用");
    if (name === "axios" && !clause?.name && elements?.length && elements.every(e => (e.propertyName ?? e.name).text === "isAxiosError" || e.isTypeOnly)) return;
    if (isPath(name, sdk) || name === "react-router-dom") {
      if (name === sdk + "/record-detail.module.css") return;
      if (clause?.name || named && ts.isNamespaceImport(named) || ts.isExportDeclaration(node) && !node.exportClause || ts.isCallExpression(node)) return libraryError(node, name);
      const members = ts.isExportDeclaration(node) && node.exportClause && ts.isNamedExports(node.exportClause) ? node.exportClause.elements : elements;
      for (const item of members ?? []) {
        if (item.isTypeOnly) continue;
        const original = (item.propertyName ?? item.name).text;
        if (privateShell.test(original)) add("STD-04-PRIVATE-ROUTER-OR-SHELL", line(item), "宿主独占 " + original);
        if (buttons.has(original)) buttons.add(item.name.text);
        if (widgets.test(original)) aliases.add(item.name.text);
      }
      return;
    }
    if (name.startsWith("react")) for (const item of elements ?? []) if (constructors.has((item.propertyName ?? item.name).text)) constructors.add(item.name.text);
    if (packageName && isPath(name, packageName)) {
      imports.push({ self: true, path: "." + name.slice(packageName.length), line: line(node) });
      return;
    }
    if (utilities.has(name) || contracts.some(base => isPath(name, base))) return;
    libraryError(node, name);
  };
  const resolveValue = (expr: ts.Expression, depth = 0): ts.Expression => {
    if (depth > 12) return expr;
    if (ts.isIdentifier(expr) && bindings.has(expr.text)) return resolveValue(bindings.get(expr.text)!, depth + 1);
    return ts.isAsExpression(expr) || ts.isParenthesizedExpression(expr) || ts.isSatisfiesExpression(expr)
      ? resolveValue(expr.expression, depth + 1) : expr;
  };
  function checkStyle(expr: ts.Expression, depth = 0): void {
    const value = resolveValue(expr);
    if (depth > 12) return styleError(expr);
    if (ts.isConditionalExpression(value)) {
      checkStyle(value.whenTrue, depth + 1);
      checkStyle(value.whenFalse, depth + 1);
    } else if (ts.isObjectLiteralExpression(value)) {
      for (const p of value.properties) {
        if (ts.isSpreadAssignment(p)) checkStyle(p.expression, depth + 1);
        else if (!p.name || ts.isComputedPropertyName(p.name) || appearance.test(p.name.getText(sf).replace(/["']/g, "").replaceAll("-", ""))) styleError(p);
      }
    } else if (value.getText(sf) !== "undefined" && value.kind !== ts.SyntaxKind.NullKeyword) styleError(expr);
  }
  // JSX、展开属性和编译后的 React 工厂调用都走同一判断，保留业务事件及布局属性。
  const checkProp = (tag: string, native: boolean, name: string, expr: ts.Expression | undefined, node: ts.Node) => {
    const value = expr && resolveValue(expr);
    if (native) {
      if (name === "onClick" && tag !== "a" && tag !== "label"
        && !/^\(?\w+\)?\s*=>\s*\w+\.stopPropagation\(\)$/.test(value?.getText(sf) ?? "")) nativeError(node);
      if (name === "role" && value && ts.isStringLiteralLike(value) && roles.test(value.text)) nativeError(node);
      if (name === "style" && value) checkColors(value.getText(sf), line(node));
      return;
    }
    if (buttons.has(tag) && ["className", "rootClassName", "color"].includes(name)) return styleError(node);
    if (name === "style" && value) checkStyle(value);
    if (["styles", "classNames", "rootStyle", "theme", "components", "dangerouslySetInnerHTML", "css", "sx"].includes(name)) styleError(node);
    if (name === "className" && value && /(?:^|["'\s])(?:bg-|text-(?:red|blue|gray|slate)-|!?(?:rounded|shadow|p[xy]?)-|ant-|arc-btn)/.test(value.getText(sf))) styleError(node);
  };
  function checkProps(tag: string, native: boolean, expr: ts.Expression, depth = 0): void {
    if (depth > 12) return styleError(expr);
    const obj = resolveValue(expr);
    if (ts.isConditionalExpression(obj)) {
      checkProps(tag, native, obj.whenTrue, depth + 1);
      checkProps(tag, native, obj.whenFalse, depth + 1);
    } else if (ts.isObjectLiteralExpression(obj)) {
      for (const p of obj.properties) {
        if (ts.isSpreadAssignment(p)) checkProps(tag, native, p.expression, depth + 1);
        else if (ts.isShorthandPropertyAssignment(p)) checkProp(tag, native, p.name.text, p.name, p);
        else if (p.name) {
          const key = ts.isComputedPropertyName(p.name) ? resolveValue(p.name.expression) : p.name;
          if (ts.isStringLiteralLike(key) || ts.isIdentifier(key))
            checkProp(tag, native, key.text, ts.isPropertyAssignment(p) ? p.initializer : undefined, p);
        }
      }
    }
  }
  for (const node of sf.statements) {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier))
      checkImport(node, node.moduleSpecifier.text);
    if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference) && ts.isStringLiteral(node.moduleReference.expression))
      checkImport(node, node.moduleReference.expression.text);
  }
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      bindings.set(node.name.text, node.initializer);
      const value = resolveValue(node.initializer);
      if (ts.isIdentifier(value) && aliases.has(value.text)) aliases.add(node.name.text);
      if (ts.isIdentifier(value) && buttons.has(value.text)) buttons.add(node.name.text);
    }
    if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
      const tag = node.tagName.getText(sf).split(".")[0];
      const managed = aliases.has(tag) || widgets.test(tag);
      const native = /^[a-z]/.test(tag) && !ts.isPropertyAccessExpression(node.tagName);
      if (native && (controls.test(tag) || tag === "style" || tag === "link" || tag === "script")) nativeError(node);
      for (const p of node.attributes.properties) {
        if (ts.isJsxSpreadAttribute(p)) { if (native || managed) checkProps(tag, native, p.expression); continue; }
        const name = p.name.getText(sf);
        const value = p.initializer && (ts.isJsxExpression(p.initializer) ? p.initializer.expression : ts.isStringLiteral(p.initializer) ? p.initializer : undefined);
        if (native || managed) checkProp(tag, native, name, value, p);
      }
    }
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const arg = node.arguments[0];
      if (callee.kind === ts.SyntaxKind.ImportKeyword || ts.isIdentifier(callee) && callee.text === "require") {
        if (arg && ts.isStringLiteralLike(arg)) checkImport(node, arg.text);
        else libraryError(node, "非静态模块路径");
      }
      const name = ts.isPropertyAccessExpression(callee) ? callee.name.text : ts.isIdentifier(callee) ? callee.text : "";
      if (ts.isPropertyAccessExpression(callee)) {
        const receiver = callee.expression.getText(sf);
        if (receiver === "axios" && name === "create")
          add("STD-05-PRIVATE-HTTP-AUTH", line(node), "请求须经公共运行时，禁止另建 HTTP 客户端");
        if ((receiver === "window.location" || receiver === "location") && (name === "assign" || name === "replace"))
          add("STD-04-UNSAFE-WINDOW-NAV", line(node), "页面跳转须经受控路由");
      }
      if (arg && constructors.has(name)) {
        const tag = resolveValue(arg);
        if (ts.isStringLiteralLike(tag)) {
          if (controls.test(tag.text) || ["style", "link", "script"].includes(tag.text)) nativeError(node);
          if (node.arguments[1]) checkProps(tag.text, true, node.arguments[1]);
        }
        if (ts.isIdentifier(tag) && (aliases.has(tag.text) || widgets.test(tag.text)) && node.arguments[1]) checkProps(tag.text, false, node.arguments[1]);
      }
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
      && /^(?:window\.)?location(?:\.href)?$/.test(node.left.getText(sf)))
      add("STD-04-UNSAFE-WINDOW-NAV", line(node), "禁止直接写入浏览器地址，页面跳转须经受控路由");
    if (ts.isPropertyAssignment(node)) {
      const key = ts.isComputedPropertyName(node.name) ? resolveValue(node.name.expression) : node.name;
      if ((ts.isIdentifier(key) || ts.isStringLiteralLike(key)) && key.text.toLowerCase() === "authorization"
        && /\bBearer\s/i.test(resolveValue(node.initializer).getText(sf)))
        add("STD-05-PRIVATE-HTTP-AUTH", line(node), "鉴权头由底座运行时管理");
    }
    if (ts.isStringLiteralLike(node) && /^(?:[a-z0-9]+_)*(?:access|refresh)_token$/i.test(node.text))
      add("STD-05-PRIVATE-HTTP-AUTH", line(node), "会话凭据存储由公共运行时管理");
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return result;
}
