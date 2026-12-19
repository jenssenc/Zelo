/** 只校连接治理和交换信封；金额、货量、审批和实际履约交原领域权威。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import type { CarrierCapability, CarrierCommand, CarrierConnection, CarrierDefinition } from "./contracts";
export const fail = (code: ConstructorParameters<typeof MultimodalError>[0], message: string): never => { throw new MultimodalError(code, message); };
export const unavailable = (message: string): never => fail("state_conflict", `未接通：${message}`);
export const sameRevision = (actual: number | undefined, expected: number) => { if ((actual ?? 0) !== expected) fail("revision_conflict", "原连接或映射版本已变化"); };
export const capabilityKey = (value: Pick<CarrierCapability, "operation" | "version">) => `${value.operation}:${value.version}`;
export const commandDigest = (command: Omit<CarrierCommand, "requestDigest"> | CarrierCommand) => {
  const { requestDigest: _digest, ...values } = command as CarrierCommand; return requestFingerprint(values);
};
export function validateDefinition(value: CarrierDefinition) {
  if (new Set(value.capabilities.map(capabilityKey)).size !== value.capabilities.length || new Set(value.authorities.map(item => item.domain)).size !== value.authorities.length) fail("state_conflict", "能力或领域重复");
  if (value.sourceSystem === "multimodal-platform") fail("state_conflict", "外部系统不能使用本平台来源标识");
  for (const cap of value.capabilities) {
    if (new Set(cap.fields).size !== cap.fields.length) fail("state_conflict", "能力字段重复");
    const authority = value.authorities.find(item => item.domain === cap.domain), rules = authority?.rules.filter(item => item.operation === cap.operation) ?? [];
    if (!authority || cap.fields.some(field => rules.filter(rule => rule.fields.includes(field)).length !== 1)) fail("state_conflict", "每项能力及字段必须登记唯一领域主办");
  }
  for (const authority of value.authorities) {
    const keys = authority.rules.flatMap(rule => rule.fields.map(field => `${rule.operation}:${field}`));
    if (new Set(keys).size !== keys.length) fail("state_conflict", "同一动作字段不能有两个主办权威");
    for (const rule of authority.rules) {
      const fields = value.capabilities.filter(item => item.operation === rule.operation && item.domain === authority.domain).flatMap(item => item.fields);
      if (!fields.length || rule.fields.some(field => !fields.includes(field))) fail("state_conflict", "主办规则必须对应已声明能力及字段");
      if (authority.mode !== "cooperative" && [rule.authority, rule.creates, rule.approves, rule.confirms, rule.corrects].some(side => side !== authority.mode)) fail("state_conflict", "单一主办模式与动作责任不符");
      if (rule.authority === "carrier" && rule.platformAccess === "edit") fail("state_conflict", "对方主办字段不能在平台直接编辑");
    }
  }
  for (const values of [value.scope.customers, value.scope.projects, value.scope.contracts]) if (new Set(values).size !== values.length) fail("state_conflict", "授权范围重复");
}
export function connectionAuthority(connection: CarrierConnection, domain: string, operation: string, field: string) {
  return connection.authorities.filter(item => item.domain === domain).flatMap(item => item.rules).find(rule => rule.operation === operation && rule.fields.includes(field));
}
export const routingFingerprint = (value: CarrierDefinition) => requestFingerprint({ sourceSystem: value.sourceSystem, provider: value.provider, environment: value.environment,
  direction: value.direction, apiVersion: value.apiVersion, mappingVersion: value.mappingVersion, serviceIdentityId: value.serviceIdentityId,
  target: value.target, credentialReference: value.credentialReference, callbackPolicy: value.callbackPolicy, scope: value.scope, capabilities: value.capabilities, authorities: value.authorities, ownerUserId: value.ownerUserId, historyFrom: value.historyFrom });
