import { createHash } from "node:crypto";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import type { MerchantBinding } from "./contracts";
export const fail = (code: ConstructorParameters<typeof MultimodalError>[0], message: string): never => { throw new MultimodalError(code, message); };
export const unavailable = (message: string): never => fail("state_conflict", `未接通：${message}`);
export const hash = (value: string) => createHash("sha256").update(value).digest("hex");
export const channelId = (binding: MerchantBinding) => `multimodal-payment:${binding.id}`;
export const bindingIdFromChannel = (value: string) => /^multimodal-payment:([0-9a-f-]{36})$/.exec(value)?.[1];
export const sameRevision = (actual: number | undefined, expected: number) => { if ((actual ?? 0) !== expected) fail("revision_conflict", "原商户绑定版本已变化"); };
export const identity = (value: MerchantBinding) => requestFingerprint({ enterpriseId: value.enterpriseId, accountId: value.accountId, provider: value.provider,
  configurationId: value.configurationId, configurationVersion: value.configurationVersion, appId: value.appId, merchantId: value.merchantId });
export function eventOperationId(key: string) { return `${key.slice(0, 8)}-${key.slice(8, 12)}-5${key.slice(13, 16)}-a${key.slice(17, 20)}-${key.slice(20, 32)}`; }
