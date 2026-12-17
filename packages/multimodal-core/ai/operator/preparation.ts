/** 准备只写原不可变输入；创建和派发分开，失应答仅查询同一准备号。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { AiExecutionContext } from "@rental-os/platform-contracts/ai-gateway";
import { PrepareGoal, PreparedGoal, PreparationObservation, PreparationQuery, OperatorAssistantError, denied, unavailable, type ScopeProof } from "./contracts";
import { same, withOperator } from "./authority";
import { OPERATOR_SCENES, readOperatorPublication } from "./contribution";
import type { OperatorIntegration } from "./ports";

export const preparedInputHash = (request: PrepareGoal, scope: ScopeProof) => requestFingerprint({ version: "multimodal-operator-input-1", request, scope });
export function preparedGoalFields(request: PrepareGoal): PreparedGoal["fields"] {
  const fields = request.fields, output: PreparedGoal["fields"] = [];
  if (fields.from && fields.to) output.push({ label: "统计期间", value: `${fields.from} — ${fields.to}` });
  if (fields.mode) output.push({ label: "运输方式", value: fields.mode });
  if (fields.region) output.push({ label: "地区", value: fields.region });
  if (fields.enterpriseIds.length) output.push({ label: "业务企业", value: fields.enterpriseIds.join("、") });
  if (fields.projectId) output.push({ label: "原项目", value: fields.projectId });
  for (const source of request.sources) output.push({ label: "原业务来源", value: `${source.objectType}:${source.objectId}@${source.revision}` });
  return output;
}
export function assertPrepared(value: PreparedGoal, scope: ScopeProof) {
  if (!same(value.request.selection, scope.selection) || !same(value.scope.selection, scope.selection)
    || value.scope.tenantId !== scope.tenantId || value.scope.userId !== scope.userId || value.scope.projection !== scope.projection
    || value.locator.sceneCode !== OPERATOR_SCENES[scope.selection.role].sceneCode || value.inputHash !== preparedInputHash(value.request, value.scope)
    || !same(value.fields, preparedGoalFields(value.request))) denied();
  if (value.request.sources.some(source => source.tenantId !== scope.tenantId)) denied();
}
export function createOperatorPreparation(integration: OperatorIntegration) {
  const required = () => integration.inputs ?? unavailable("原任务不可变输入保存及首创围栏尚未接入");
  async function inspect(context: AiExecutionContext, scope: ScopeProof, preparationKey: string) {
    const result = PreparationObservation.parse(await required().read(context, preparationKey));
    if (result.preparationKey !== preparationKey) denied();
    if (result.state === "observed") {
      const value = result.prepared; assertPrepared(value, scope);
      if (value.request.preparationKey !== preparationKey) denied();
      await required().authorizeSources(context, scope, value.request);
    }
    return result;
  }
  return {
    required, inspect,
    async read(raw: unknown) {
      const query = PreparationQuery.parse(raw);
      return withOperator(integration, query.selection, (context, scope) => inspect(context, scope, query.preparationKey));
    },
    async save(raw: unknown) {
      const request = PrepareGoal.parse(raw);
      return withOperator(integration, request.selection, async (context, scope) => {
        const contribution = integration.contributions.forRole(request.selection.role), nodes = contribution.template.variants[request.variant];
        if (!nodes) throw new OperatorAssistantError("invalid", "未登记的负责人模板变体");
        if (nodes.length) unavailable("公共operator多Agent计划、当前委托及根子资源出口尚未接通；请选负责人单任务");
        if (request.sources.some(source => source.tenantId !== scope.tenantId)) denied();
        if (scope.selection.role === "carrier" && request.fields.enterpriseIds.some(id => id !== scope.selection.enterpriseId)) denied();
        const publication = await readOperatorPublication(integration, context, scope, "prepare");
        if (publication.state !== "available") throw new OperatorAssistantError(publication.state === "unpublished" ? "unpublished" : "not_connected", publication.reason);
        const inputs = required();
        await inputs.authorizeSources(context, scope, request);
        const inputHash = preparedInputHash(request, scope);
        let saved: PreparedGoal;
        try { saved = PreparedGoal.parse(await inputs.save(context, { request, scope, inputHash, fields: preparedGoalFields(request) })); }
        catch (error) {
          if (error instanceof OperatorAssistantError && ["denied", "invalid", "changed"].includes(error.code)) throw error;
          // 没有证明未保存，禁止借异常再写一份输入。
          return inspect(context, scope, request.preparationKey);
        }
        assertPrepared(saved, scope);
        if (!same(saved.request, request) || saved.inputHash !== inputHash || !same(saved.scope, scope)) denied();
        const observed = await inspect(context, scope, request.preparationKey);
        if (observed.state === "observed" && !same(observed.prepared, saved)) throw new OperatorAssistantError("changed", "原准备内容已变化");
        return observed;
      });
    }
  };
}
