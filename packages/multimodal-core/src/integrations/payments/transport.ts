/** 本Core原子收款报文映射，复用公共运输/签名/解密；不含SDK、事务、重试、资金状态或任意URL执行。 */
import { z } from "zod";
import { PaymentProviderTransport, PaymentProviderUnknownError, alipayExpireTime, alipayTimestamp, fetchJson, requiredText, sha256,
  signRsa, stableFormContent, verifyRsa, valueOf, wechatExpireTime, certificateSerial,
  type JsonRecord, type PaymentCallbackInput, type ProviderPaymentResult } from "@rental-os/platform-server/integration-payment";
import type { TenantIntegrationRuntimeConfig } from "@rental-os/platform-server/tenant-integration";
import { moneyCents } from "../../settlements/ledger";
import { MAX_EXACT_PROVIDER_CENTS } from "../../settlements/payment-orders/binding";
import { assertRuntimeBinding } from "./configuration";
import type { MerchantBinding, PaymentProvider } from "./contracts";
import type { OriginalPayment } from "./ports";
import { fail, unavailable } from "./rules";

export interface ProviderObservationData {
  provider: PaymentProvider; configurationId: string; configurationVersion: string; appId: string; merchantId: string;
  merchantOrderNo: string; eventId: string; origin: "callback" | "query"; payloadHash: string; currency: string | null;
  occurredAt: string | null; result: ProviderPaymentResult | null; reason: string | null;
}
export interface VerifiedPaymentObservation { readonly kind: "verified-payment-observation" }
const verified = new WeakMap<VerifiedPaymentObservation, { data: ProviderObservationData; configuration: TenantIntegrationRuntimeConfig }>();
function seal(data: ProviderObservationData, configuration: TenantIntegrationRuntimeConfig): VerifiedPaymentObservation {
  const value = Object.freeze({ kind: "verified-payment-observation" as const });
  verified.set(value, { data: structuredClone(data), configuration: structuredClone(configuration) }); return value;
}
export function verifiedPaymentObservation(value: VerifiedPaymentObservation) {
  const data = verified.get(value); if (!data) return fail("denied", "支付证据未经原运输验签"); return structuredClone(data);
}
export interface PaymentCreationAcceptance {
  merchantOrderNo: string; technical: "accepted"; business: "processing";
  checkout: { kind: "wechat_native" | "alipay_qr"; value: string }; responseHash: string;
}
function object(value: unknown): JsonRecord { if (!value || typeof value !== "object" || Array.isArray(value)) throw new PaymentProviderUnknownError("原支付报文不是对象"); return value as JsonRecord; }
function exactAmount(value: unknown, cents: boolean): number | null {
  const raw = typeof value === "number" && Number.isSafeInteger(value) || typeof value === "string" ? String(value) : "";
  if (!(cents ? /^(0|[1-9]\d*)$/ : /^(0|[1-9]\d*)(?:\.\d{1,2})?$/).test(raw)) return null;
  const [whole, fraction = ""] = raw.split("."), total = cents ? BigInt(whole) : BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  if (total <= 0n || total > MAX_EXACT_PROVIDER_CENTS) return null;
  const amount = Number(total) / 100;
  return moneyCents(amount.toFixed(2)) === total ? amount : null;
}
function occurred(value: unknown, alipay = false): string | null {
  if (typeof value !== "string") return null;
  const raw = alipay && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value) ? `${value.replace(" ", "T")}+08:00` : value;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(raw)) return null;
  const time = new Date(raw); return Number.isFinite(time.getTime()) ? time.toISOString() : null;
}
function checkout(value: unknown, provider: "alipay" | "wechat_pay") {
  if (typeof value !== "string" || value.length > 2048) throw new PaymentProviderUnknownError("原收银台二维码缺失");
  let url: URL; try { url = new URL(value); } catch { throw new PaymentProviderUnknownError("原收银台二维码格式无效"); }
  const allowed = provider === "wechat_pay" ? url.protocol === "weixin:" && url.hostname === "wxpay" && url.pathname === "/bizpayurl" && Boolean(url.searchParams.get("pr")) && [...url.searchParams.keys()].every(key => key === "pr")
    : url.protocol === "https:" && url.hostname === "qr.alipay.com" && /^\/[a-zA-Z0-9]+$/.test(url.pathname) && !url.search;
  if (!allowed || url.username || url.password || url.port || url.hash) throw new PaymentProviderUnknownError("原渠道二维码不在固定协议范围"); return value;
}
/** 支付宝签名覆盖原响应对象字节。不能JSON.stringify重排，也不能仅因HTTP200认定受理。 */
function verifyAlipayEnvelope(config: TenantIntegrationRuntimeConfig, raw: string, key: string) {
  if (raw.length > 131072) throw new PaymentProviderUnknownError("支付响应超过允许范围");
  const prefix = new RegExp(`^\\s*\\{\\s*"${key}"\\s*:\\s*`).exec(raw);
  if (!prefix || raw[prefix[0].length] !== "{") throw new PaymentProviderUnknownError("支付宝原签名响应缺失");
  const start = prefix[0].length; let depth = 0, quoted = false, escaped = false, end = -1;
  for (let i = start; i < raw.length; i++) {
    const character = raw[i];
    if (quoted) { if (escaped) escaped = false; else if (character === "\\") escaped = true; else if (character === '"') quoted = false; }
    else if (character === '"') quoted = true;
    else if (character === "{") depth++;
    else if (character === "}" && --depth === 0) { end = i; break; }
  }
  if (end < 0) throw new PaymentProviderUnknownError("支付宝签名响应不完整");
  let suffix: JsonRecord; try { suffix = object(JSON.parse(`{"payload":null${raw.slice(end + 1)}`)); } catch { throw new PaymentProviderUnknownError("支付宝签名包无效"); }
  if (Object.keys(suffix).some(field => !["payload", "sign", "alipay_cert_sn"].includes(field)) || !valueOf(suffix.sign)
    || !verifyRsa(requiredText(config.credentials.alipayPublicKey, "支付宝公钥"), raw.slice(start, end + 1), valueOf(suffix.sign))) throw new PaymentProviderUnknownError("支付宝响应验签失败");
}
export class MultimodalPaymentTransport extends PaymentProviderTransport {
  private async alipay(config: TenantIntegrationRuntimeConfig, method: "alipay.trade.query" | "alipay.trade.precreate", business: JsonRecord, notify = false) {
    const params = { app_id: requiredText(config.settings.appId, "应用ID"), method, format: "JSON", charset: "utf-8", sign_type: "RSA2", timestamp: alipayTimestamp(), version: "1.0",
      ...(notify ? { notify_url: requiredText(config.settings.notifyUrl, "原支付回调地址") } : {}), biz_content: JSON.stringify(business) };
    const key = `${method.replace(/\./g, "_")}_response`, body = new URLSearchParams({ ...params, sign: signRsa(requiredText(config.credentials.appPrivateKey, "应用私钥"), stableFormContent(params)) }).toString();
    const response = await fetchJson(requiredText(config.settings.gatewayUrl, "网关地址"), { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded;charset=utf-8" }, body }, 10000,
      (_response, raw) => verifyAlipayEnvelope(config, raw, key));
    const result = object(response[key]); if (valueOf(result.code) !== "10000") throw new PaymentProviderUnknownError("原支付宝交易未获得可核实结果，保留原号查询"); return result;
  }
  async create(config: TenantIntegrationRuntimeConfig, binding: MerchantBinding, original: OriginalPayment): Promise<PaymentCreationAcceptance> {
    assertRuntimeBinding(config, binding); const ref = original.reference, amount = moneyCents(ref.binding.amount);
    if (ref.binding.configurationId !== binding.configurationId || ref.binding.configurationVersion !== binding.configurationVersion || ref.bindingId !== binding.id
      || ref.bindingRevision !== binding.revision || amount <= 0n || amount > MAX_EXACT_PROVIDER_CENTS || Date.parse(original.order.expiresAt) <= Date.now()) fail("state_conflict", "原子单绑定、金额精度或有效期不符");
    if (binding.provider === "wechat_pay") {
      const result = await this.wechatRequest(config, "POST", "/v3/pay/transactions/native", JSON.stringify({ appid: binding.appId, mchid: binding.merchantId,
        description: `多式联运 ${original.order.id}`, out_trade_no: ref.binding.merchantOrderNo, notify_url: requiredText(config.settings.notifyUrl, "原支付回调地址"),
        amount: { total: Number(amount), currency: ref.binding.currency }, time_expire: wechatExpireTime(new Date(original.order.expiresAt)) }));
      return { merchantOrderNo: ref.binding.merchantOrderNo, technical: "accepted", business: "processing", checkout: { kind: "wechat_native", value: checkout(result.code_url, "wechat_pay") }, responseHash: sha256(JSON.stringify(result)) };
    }
    if (binding.provider !== "alipay") return unavailable("原产品尚不支持本Core CNY收款");
    const result = await this.alipay(config, "alipay.trade.precreate", { out_trade_no: ref.binding.merchantOrderNo, total_amount: ref.binding.amount, subject: `多式联运 ${original.order.id}`, time_expire: alipayExpireTime(new Date(original.order.expiresAt)) }, true);
    if (valueOf(result.out_trade_no) !== ref.binding.merchantOrderNo) throw new PaymentProviderUnknownError("支付宝受理原号不符");
    return { merchantOrderNo: ref.binding.merchantOrderNo, technical: "accepted", business: "processing", checkout: { kind: "alipay_qr", value: checkout(result.qr_code, "alipay") }, responseHash: sha256(JSON.stringify(result)) };
  }
  async query(config: TenantIntegrationRuntimeConfig, binding: MerchantBinding, original: OriginalPayment) {
    assertRuntimeBinding(config, binding); const number = original.reference.binding.merchantOrderNo;
    if (binding.provider === "wechat_pay") {
      const result = await this.wechatRequest(config, "GET", `/v3/pay/transactions/out-trade-no/${encodeURIComponent(number)}?mchid=${encodeURIComponent(binding.merchantId)}`, "");
      return this.wechatObservation(config, result, `query:${sha256(JSON.stringify(result))}`, "query", sha256(JSON.stringify(result)));
    }
    if (binding.provider !== "alipay") return unavailable("原产品尚不支持本Core CNY查单");
    const result = await this.alipay(config, "alipay.trade.query", { out_trade_no: number });
    return this.alipayObservation(config, result, `query:${sha256(JSON.stringify(result))}`, "query", sha256(JSON.stringify(result)));
  }
  verifyCallback(config: TenantIntegrationRuntimeConfig, input: PaymentCallbackInput): VerifiedPaymentObservation {
    if (config.provider === "wechat_pay") {
      if (!Buffer.isBuffer(input.rawBody) || input.rawBody.length > 131072) return fail("denied", "微信回调缺少有界原始请求体");
      const headers = input.headers ?? {}, header = (name: string) => { const matches = Object.entries(headers).filter(([key]) => key.toLowerCase() === name); return matches.length === 1 && typeof matches[0][1] === "string" ? matches[0][1] as string : ""; };
      const time = header("wechatpay-timestamp"), serial = certificateSerial(header("wechatpay-serial"));
      if (!/^\d{10}$/.test(time) || Math.abs(Date.now() / 1000 - Number(time)) > 300 || !this.verifyWechatSignedMessage(config, serial, time, header("wechatpay-nonce"), header("wechatpay-signature"), input.rawBody.toString("utf8"))) return fail("denied", "微信回调签名或时间窗无效");
      const envelope = object(JSON.parse(input.rawBody.toString("utf8"))), resource = object(envelope.resource);
      if (resource.algorithm !== "AEAD_AES_256_GCM" || envelope.event_type !== "TRANSACTION.SUCCESS") return fail("denied", "不支持的微信支付回调类型");
      const result = this.decryptWechatResource(config, resource);
      return this.wechatObservation(config, result, requiredText(envelope.id, "原事件号"), "callback", sha256(input.rawBody));
    }
    if (config.provider !== "alipay") return unavailable("本Core CNY产品回调");
    const values = object(input.body);
    if (Object.keys(values).length > 100 || Object.values(values).some(value => typeof value !== "string" || value.length > 8192)
      || values.sign_type !== "RSA2" || JSON.stringify(values).length > 131072 || !verifyRsa(requiredText(config.credentials.alipayPublicKey, "支付宝公钥"), stableFormContent(values, ["sign", "sign_type"]), valueOf(values.sign))) return fail("denied", "支付宝回调格式或签名无效");
    if (valueOf(values.app_id) !== valueOf(config.settings.appId)) return fail("denied", "支付宝回调应用不符");
    return this.alipayObservation(config, values, requiredText(values.notify_id, "原事件号"), "callback", sha256(stableFormContent(values, ["sign", "sign_type"])));
  }
  private wechatObservation(config: TenantIntegrationRuntimeConfig, body: JsonRecord, eventId: string, origin: "callback" | "query", payloadHash: string) {
    if (valueOf(body.mchid) !== valueOf(config.settings.mchid) || valueOf(body.appid) !== valueOf(config.settings.appId)) return fail("denied", "微信原交易商户或应用不符");
    const money = body.amount ? object(body.amount) : {}, amount = exactAmount(money.total, true), state = valueOf(body.trade_state);
    return this.observation(config, { provider: "wechat_pay", appId: valueOf(body.appid), merchantId: valueOf(body.mchid), merchantOrderNo: valueOf(body.out_trade_no), eventId, origin, payloadHash,
      currency: typeof money.currency === "string" ? money.currency : null, occurredAt: occurred(body.success_time),
      result: amount === null ? null : { amount, state, paid: state === "SUCCESS", closed: ["CLOSED", "REVOKED"].includes(state), externalTransactionId: valueOf(body.transaction_id) },
      reason: amount === null ? "原渠道金额缺失或精度无效" : !["SUCCESS", "NOTPAY", "USERPAYING", "CLOSED", "REVOKED", "PAYERROR"].includes(state) ? "原渠道状态不在已登记映射范围" : null });
  }
  private alipayObservation(config: TenantIntegrationRuntimeConfig, body: JsonRecord, eventId: string, origin: "callback" | "query", payloadHash: string) {
    const amount = exactAmount(body.total_amount, false), state = valueOf(body.trade_status), merchantId = valueOf(body.seller_id);
    return this.observation(config, { provider: "alipay", appId: valueOf(config.settings.appId), merchantId, merchantOrderNo: valueOf(body.out_trade_no), eventId, origin, payloadHash,
      // 此正式目录只登记境内CNY支付宝产品；若报文显式携币种则必须原样核对。
      currency: typeof body.currency === "string" ? body.currency : "CNY", occurredAt: occurred(body.gmt_payment ?? body.send_pay_date ?? body.gmt_close, true),
      result: amount === null ? null : { amount, state, paid: ["TRADE_SUCCESS", "TRADE_FINISHED"].includes(state), closed: state === "TRADE_CLOSED", externalTransactionId: valueOf(body.trade_no) },
      reason: !merchantId ? "原支付宝结果缺少真实卖方商户号" : amount === null ? "原渠道金额缺失或精度无效" : !["TRADE_SUCCESS", "TRADE_FINISHED", "TRADE_CLOSED", "WAIT_BUYER_PAY"].includes(state) ? "原渠道状态不在已登记映射范围" : null });
  }
  private observation(config: TenantIntegrationRuntimeConfig, data: Omit<ProviderObservationData, "configurationId" | "configurationVersion">) {
    if (!config.revision || !/^[a-zA-Z0-9_-]{1,64}$/.test(data.merchantOrderNo) || !z.string().trim().min(1).max(191).safeParse(data.eventId).success) fail("state_conflict", "原配置版本、商户单号或事件号无效");
    return seal({ ...data, configurationId: config.id, configurationVersion: config.revision!.updatedAt.toISOString() }, config);
  }
}
