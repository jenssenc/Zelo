/** AI 文档从原单源操作裁剪至本宿主真实挂载范围。缺失操作继续显式留缺口，
 * 不把其它宿主或未接完的模型/任务能力放进本发行可调用路径。 */
import type { CoreDeploymentLock, CoreOpenApiSource } from "@rental-os/core-contracts";
import { aiLeafToOpenApi30, buildPaths, RENTAL_HTTP_OPERATIONS, type ContractOperation, type SchemaObject } from "@rental-os/rental-core/http-openapi";
import { matchableRequestPath } from "@rental-os/platform-server/request-path";
import { AI_HTTP_COMPONENT_SCHEMAS, AI_HTTP_OPERATIONS } from "@rental-os/rental-legacy-ai-server/runtime/contracts/http-openapi";
import { AI_STAFF_INSPECTION_HTTP_DRAFT, AI_TASK_CENTER_ENTRY_PERMISSIONS } from "@rental-os/shared";
import {
  AI_ASSISTANT_HOST_HTTP,
  AI_ASSISTANT_HOST_SCHEMAS,
  AI_TASK_GUI_CONTROL_HTTP,
  AI_TASK_GUI_CONTROL_SCHEMAS,
  AI_TASK_PARTICIPANT_HTTP,
  AI_TASK_PARTICIPANT_MANAGE_PERMISSION,
  AI_TASK_PARTICIPANT_SCHEMAS
} from "@rental-os/platform-contracts";
import { createRentalHostOpenApi } from "./openapi";
import { RENTAL_AI_CONTROLLERS, RENTAL_AI_INSPECTION_OPERATIONS, createRentalAiHttpPolicy } from "./ai-http-policy";

// 原 OpenAPI 使用 {name}，Nest 使用 :name；统一声明模板后仍按实际方法与处理器闭集选择。
const templatePath = (path: string) => matchableRequestPath(path.replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/gu, ":$1"));
const participantOperations: ContractOperation[] = ([
  ['read', 'readAiTaskParticipant', '读取本人原任务与指定成员的当前参与关系。', 'AiTaskParticipantQuery', 'AiTaskParticipantObservation'],
  ['replace', 'replaceAiTaskParticipant', '显式授予或撤销同空间成员的任务摘要读取。关系与原审计同事务提交；应答不明时沿原操作键核对。', 'AiTaskParticipantCommand', 'AiTaskParticipantOperation'],
  ['operation', 'readAiTaskParticipantOperation', '按原操作键核对本人参与关系的提交结果；未观察到不能证明操作未提交。', 'AiTaskParticipantOperationQuery', 'AiTaskParticipantOperation']
] as const).map(([action, operationId, summary, requestSchema, responseSchema]) => ({ method: 'post',
  path: `/api/${AI_TASK_PARTICIPANT_HTTP.basePath}/${AI_TASK_PARTICIPANT_HTTP[action]}`, tag: 'AI Native', operationId, summary,
  permissions: [AI_TASK_PARTICIPANT_MANAGE_PERMISSION], requestSchema, responseSchema }));
const participantSchemas = new Map<string, SchemaObject>(Object.entries(AI_TASK_PARTICIPANT_SCHEMAS)
  .map(([name, schema]) => [name, aiLeafToOpenApi30(schema)]));
const controlFenceOperations: ContractOperation[] = [
  {
    method: 'post',
    path: `/api/${AI_TASK_GUI_CONTROL_HTTP.basePath}/${AI_TASK_GUI_CONTROL_HTTP.read}`,
    tag: 'AI Native',
    operationId: 'readAiTaskGuiControlFence',
    summary: '按当前身份与原任务读权限读取 GUI 接管与推进控制围栏状态，不启动执行或改变控制修订。',
    authRequired: true,
    permissions: [],
    requestSchema: 'AiTaskGuiControlQuery',
    responseSchema: 'AiTaskGuiControlObservation',
  },
  {
    method: 'post',
    path: `/api/${AI_TASK_GUI_CONTROL_HTTP.basePath}/${AI_TASK_GUI_CONTROL_HTTP.command}`,
    tag: 'AI Native',
    operationId: 'commandAiTaskGuiControlFence',
    summary: '在原任务范围与 CAS 修订保护下执行人工接管、暂停、取消、恢复或只读 GUI 查看登记，并为确定性拒绝保留同操作键回执。',
    permissions: [...AI_TASK_CENTER_ENTRY_PERMISSIONS],
    requestSchema: 'AiTaskGuiControlCommand',
    responseSchema: 'AiTaskGuiControlReceipt',
  },
  {
    method: 'post',
    path: `/api/${AI_TASK_GUI_CONTROL_HTTP.basePath}/${AI_TASK_GUI_CONTROL_HTTP.operation}`,
    tag: 'AI Native',
    operationId: 'readAiTaskGuiControlOperation',
    summary: '按原操作键核对任务控制命令的已提交或确定性拒绝回执；未观察到不代表未提交。',
    authRequired: true,
    permissions: [],
    requestSchema: 'AiTaskGuiControlOperationQuery',
    responseSchema: 'AiTaskGuiControlReceipt',
  },
];
const controlFenceSchemas = new Map<string, SchemaObject>(Object.entries(AI_TASK_GUI_CONTROL_SCHEMAS)
  .map(([name, schema]) => [name, aiLeafToOpenApi30(schema)]));
const assistantFeaturesOperation: ContractOperation = {
  method: 'post', path: `/api/${AI_ASSISTANT_HOST_HTTP.path}`, tag: 'AI Native', operationId: 'readAiAssistantHostFeatures',
  summary: '读取当前经营空间的原附件与任务控制入口是否已装配；实际资源和动作仍逐项核权。',
  authRequired: true, permissions: [], requestSchema: 'AiAssistantHostFeaturesQuery', responseSchema: 'AiAssistantHostFeatures',
};
const assistantFeaturesSchemas = new Map<string, SchemaObject>(Object.entries(AI_ASSISTANT_HOST_SCHEMAS)
  .map(([name, schema]) => [name, aiLeafToOpenApi30(schema)]));

export function createRentalAiOpenApi(lock: CoreDeploymentLock, policy = createRentalAiHttpPolicy(),
  additional: readonly CoreOpenApiSource[] = [], options: Parameters<typeof createRentalHostOpenApi>[3] = {}) {
  policy.assertReviewed();
  const rental = createRentalHostOpenApi(lock, { ...policy,
    routes: Object.freeze(policy.routes.filter(route => !RENTAL_AI_CONTROLLERS.some(controller => route.controller === controller))) }, additional, options);
  // 此组合确实装配原检查证据工厂，恢复其同源成功合同；无 AI 的固定 Core
  // 贡献继续保留 503。文档选择来自已审定处理器，不是请求或清单的启用标记。
  const evidencePath = "/api/staff/v1/uploads/{fileAssetId}/inspection-binding";
  const evidence = rental.paths[evidencePath]?.post as Record<string, unknown> | undefined;
  const originalEvidence = RENTAL_HTTP_OPERATIONS.find(operation => operation.path === evidencePath && operation.method === "post");
  if (!evidence || !originalEvidence || evidence["x-hostAccess"] !== "transactional-write")
    throw new Error("AI 检查证据文档缺少同源实际写入接点");
  const rentalReferences = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(rentalReferences);
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value).map(([key, child]) => {
      if (key !== "$ref" || typeof child !== "string" || !child.startsWith("#/components/schemas/"))
        return [key, rentalReferences(child)];
      const name = `rental.${child.slice("#/components/schemas/".length)}`;
      if (!Object.hasOwn(rental.components!.schemas!, name)) throw new Error("AI 检查证据缺少原 Rental schema");
      return [key, `#/components/schemas/${name}`];
    }));
  };
  const originalResponses = (buildPaths([originalEvidence])[evidencePath].post as Record<string, unknown>).responses;
  evidence.responses = rentalReferences(originalResponses);
  delete evidence["x-availability"];
  const routes = policy.routes.filter(route => RENTAL_AI_CONTROLLERS.some(controller => route.controller === controller));
  const manualBase = matchableRequestPath(`/${AI_STAFF_INSPECTION_HTTP_DRAFT.basePath}`);
  const selected = [...AI_HTTP_OPERATIONS, ...participantOperations, ...controlFenceOperations, assistantFeaturesOperation].filter(operation => {
    const path = templatePath(operation.path), method = operation.method.toUpperCase();
    if (path.startsWith(manualBase + "/") && !RENTAL_AI_INSPECTION_OPERATIONS.includes(path.slice(manualBase.length + 1))) return false;
    return routes.some(route => route.method === method && (route.path === path
      || route.path === manualBase + "/:operation" && path.startsWith(manualBase + "/")));
  });
  const identities = selected.map(operation => `${operation.method} ${operation.path}`);
  if (new Set(identities).size !== identities.length) throw new Error("AI 原文档有重复操作，不能覆盖产物");
  const paths = buildPaths(selected), schemas: Record<string, SchemaObject> = {};
  const prefix = "#/components/schemas/";
  const rewrite = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(rewrite);
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value).map(([key, child]) => {
      if (key !== "$ref" || typeof child !== "string" || !child.startsWith(prefix)) return [key, rewrite(child)];
      const name = child.slice(prefix.length), target = `ai-native.${name}`;
      if (!(target in schemas)) {
        const source = participantSchemas.get(name) ?? controlFenceSchemas.get(name) ?? assistantFeaturesSchemas.get(name) ?? AI_HTTP_COMPONENT_SCHEMAS[name];
        if (!source) throw new Error(`AI 原 schema 引用缺失：${name}`);
        schemas[target] = {};
        schemas[target] = rewrite(source) as SchemaObject;
      }
      return [key, prefix + target];
    }));
  };
  const contribution = rewrite(paths) as typeof paths;
  for (const [path, methods] of Object.entries(contribution)) {
    if (Object.prototype.hasOwnProperty.call(rental.paths, path)) throw new Error("AI 文档与原宿主路径冲突");
    rental.paths[path] = methods;
  }
  Object.assign(rental.components!.schemas!, schemas);
  rental["x-aiNativeMountedControllers"] = RENTAL_AI_CONTROLLERS.map(controller => controller.name);
  const expandedRoutes = routes.flatMap(route => route.path === `${manualBase}/:operation`
    ? RENTAL_AI_INSPECTION_OPERATIONS.map(operation => ({ method: route.method, path: `${manualBase}/${operation}` }))
    : [{ method: route.method, path: route.path }]);
  rental["x-aiNativeDocumentationGaps"] = expandedRoutes.filter(route =>
    !selected.some(item => item.method.toUpperCase() === route.method && templatePath(item.path) === route.path))
    .map(route => ({ ...route, path: `/api${route.path}`, kind: "missing-original-operation" }));
  return rental;
}
