/** 校验原保存计划的业务边界与资源上界，不生成ID、账目、调度或执行权。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { aiTaskRunPlanSchema } from "@rental-os/ai-native-server/task-runner-resources";
import type { AiTaskRunnerPlan } from "@rental-os/platform-server/ai-runtime";
import { CatalogError, CatalogPlan, OwnerCode, fail, type SpecialistCode } from "./contracts";
import { OWNER_PROJECTIONS } from "./definitions";
import { catalogTool, definitionTools } from "./tools";
import { templateFor } from "./templates";
import { businessScene } from "./scenes";
const unique = (values: readonly string[]) => new Set(values).size === values.length;
const same = (left: unknown, right: unknown) => requestFingerprint(left) === requestFingerprint(right);
export function validateCatalogPlan(raw: unknown, sceneCode: string, sceneVersion = "1") {
  const plan = CatalogPlan.parse(raw), template = templateFor(plan.templateCode, plan.templateVersion), scene = businessScene(sceneCode, sceneVersion);
  if (!template || !scene || !Object.hasOwn(template.variants, plan.variant) || !scene.variants.includes(plan.variant)
    || !scene.templateCodes.includes(template.code) || !scene.ownerCodes.includes(template.ownerCode)) fail("未登记的场景/模板组合");
  const expected = template.variants[plan.variant], root = plan.nodes.find(node => node.nodeId === "owner");
  if (!root || root.definitionCode !== template.ownerCode || root.taskId !== plan.rootTaskId || root.parentTaskId !== null || !root.required
    || plan.nodes.length !== expected.length + 1 || !unique(plan.nodes.map(node => node.nodeId)) || !unique(plan.nodes.map(node => node.taskId))) fail("任务须为唯一负责人及模板最多三个专业节点");
  const expectedAudience = template.ownerCode === "multimodal.agent.shipper" ? "client" : "operator";
  if (plan.subject.audience !== expectedAudience || !scene.audiences.includes(expectedAudience)
    || plan.subject.businessScope.projection !== OWNER_PROJECTIONS[template.ownerCode]) fail("场景受众或当前业务投影不符");
  if (!same([...root.dependsOn].sort(), expected.map(node => node.nodeId).sort())) fail("负责人须收齐所选专业结果后汇总");
  for (const node of plan.nodes) {
    if (!same(node.subject, plan.subject) || !unique(node.dependsOn) || node.dependsOn.includes(node.nodeId)) fail("节点不能更换主体/范围或自依赖");
    if (node !== root) {
      const registered = expected.find(value => value.nodeId === node.nodeId);
      if (!registered || node.definitionCode !== registered.definitionCode || node.parentTaskId !== root.taskId || node.required !== registered.required
        || !same([...node.dependsOn].sort(), [...registered.dependsOn].sort())) fail("专业节点/依赖/必需性必须来自静态模板");
    }
    const tools = definitionTools(template.ownerCode, node === root ? undefined : node.definitionCode as SpecialistCode);
    if (node.tools.length > node.limits.maxSteps || !unique(node.tools.map(tool => tool.registrationRef))) fail("节点步骤超限或登记引用重复");
    if (node.tools.filter(tool => tool.kind === "model").length > node.limits.maxCalls) fail("模型步骤超过节点原调用上限");
    for (const call of node.tools) {
      // 原模型基础步骤独立于T01～T51业务目录，仍须原Gateway/模型发布和原资源计量。
      if (call.kind === "model") {
        if (node !== root && call.purpose !== "analyze") fail("专业节点不能组织下一层计划或负责人汇总");
        continue;
      }
      const tool = catalogTool(call.toolCode, call.toolVersion);
      if (!tools.some(value => value.code === tool.code) || !scene.allowedEffects.includes(tool.effect)) fail("工具超出当前角色/节点/场景白名单");
      if ((tool.effect === "none") !== (call.operation === "readonly")) fail("原工具副作用与Runner操作类型不符");
      if ((tool.effect === "none") !== (call.intentKey === null)) fail("副作用必须绑定原业务意图，纯读不能冒领执行意图");
      if (node !== root && tool.risk === "R2") fail("专业节点不能执行负责人批准动作");
    }
  }
  const visited = new Set<string>(), active = new Set<string>(), order: string[] = [];
  const visit = (id: string) => {
    if (active.has(id)) fail("模板依赖存在环"); if (visited.has(id)) return;
    const node = plan.nodes.find(value => value.nodeId === id); if (!node) fail("依赖节点不存在");
    active.add(id); node.dependsOn.forEach(visit); active.delete(id); visited.add(id); order.push(id);
  };
  plan.nodes.forEach(node => visit(node.nodeId));
  const limits = plan.resourcePolicy.limits;
  for (const key of ["maxSteps", "maxCalls", "maxTotalMs", "maxOutputBytes"] as const)
    if (plan.nodes.reduce((sum, node) => sum + node.limits[key], 0) > limits[key]) fail("根预算未覆盖负责人规划/汇总及全部专业份额");
  if (plan.nodes.some(node => node.limits.maxStepMs > limits.maxStepMs)) fail("节点单步时限超过根政策");
  if (!unique(plan.intents.map(intent => intent.intentKey)) || !unique(plan.intents.map(intent => intent.operationId))
    || !unique(plan.intents.map(intent => requestFingerprint({ source: intent.source, toolCode: intent.toolCode, inputHash: intent.inputHash })))
    || !unique(plan.nodes.flatMap(node => node.tools.map(tool => tool.registrationRef)))) fail("原意图/操作/步骤登记重复");
  const actions = plan.nodes.flatMap(node => node.tools.filter(tool => tool.intentKey !== null).map(tool => ({ node, tool })));
  for (const intent of plan.intents) {
    const tool = catalogTool(intent.toolCode, intent.toolVersion), uses = actions.filter(value => value.tool.intentKey === intent.intentKey);
    if (intent.source.tenantId !== plan.subject.tenantId || tool.effect === "none") fail("原意图范围或副作用不符");
    if (intent.executor.kind === "automation") {
      if (uses.length || template.ownerCode !== "multimodal.agent.carrier" || ![26, 28, 31, 33, 34, 35].includes(tool.number))
        fail("自动化原意图不得由Agent重占；仅保留原政策白名单定位");
    } else if (uses.length !== 1 || uses[0].node.nodeId !== intent.executor.nodeId || uses[0].tool.toolCode !== intent.toolCode)
      fail("每个原业务意图须只有一个固定执行节点");
  }
  if (actions.some(value => !plan.intents.some(intent => intent.intentKey === value.tool.intentKey))) fail("步骤没有对应原意图");
  return { plan, scene, template, topologicalOrder: order, planHash: requestFingerprint(plan),
    collaboration: "not_connected" as const, executionGranted: false as const };
}
/** 重启/修订/换Agent不能丢失原意图或换操作号；完成和取消的原意图也需保留供恢复。 */
export function assertOriginalIntents(previous: CatalogPlan, next: CatalogPlan) {
  previous = CatalogPlan.parse(previous); next = CatalogPlan.parse(next);
  if (previous.rootTaskId !== next.rootTaskId || !same(previous.subject, next.subject) || !same(previous.input, next.input)
    || previous.planRevision > next.planRevision || previous.planRevision === next.planRevision && !same(previous, next)) fail("原计划身份或版本已变化");
  for (const old of previous.intents) {
    const current = next.intents.find(value => value.intentKey === old.intentKey);
    if (!current || !same(old, current)) fail("原业务意图/操作/执行方不得随计划修订替换");
  }
  for (const added of next.intents.filter(value => !previous.intents.some(old => old.intentKey === value.intentKey)))
    if (previous.intents.some(old => old.toolCode === added.toolCode && same(old.source, added.source) && old.inputHash === added.inputHash))
      fail("同一原对象/版本/输入不得换意图号重做");
  if (!same(previous.resourcePolicy, next.resourcePolicy)) fail("后继计划必须沿原资源政策，不以修订重置预算");
}
/** 只有已保存的单负责人计划能投影为当前公开Runner计划；多Task计划绝不摊平伪装单Agent。 */
export function projectSingleTaskPlan(raw: unknown, sceneCode: string, original: { runId: string; taskRevision: number }): AiTaskRunnerPlan {
  const checked = validateCatalogPlan(raw, sceneCode), root = checked.plan.nodes[0];
  if (checked.plan.nodes.length !== 1 || !OwnerCode.safeParse(root.definitionCode).success)
    throw new CatalogError("not_connected", "本树缺正式根子Task协作接点，不能把多Agent计划交给单Task运行器");
  return aiTaskRunPlanSchema.parse({ taskId: root.taskId, runId: original.runId, taskRevision: original.taskRevision,
    steps: root.tools.map(call => ({ registrationRef: call.registrationRef, toolCode: call.toolCode, toolVersion: call.toolVersion,
      operation: call.operation })), limits: root.limits });
}
