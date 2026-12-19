/** Provider count-tokens codec for the frozen original model input.
 * Messages and opt-in Responses text counting use distinct routes and
 * credentials. A provider observation alone cannot certify a monetary cap.
 * Text and server-resolved native call/result encoding mirror the Messages
 * adapter's input-determining fields (model, system, messages, tools, tool_choice).
 * Native counting does not execute tools or reconstruct caller history. Structured-output
 * serialization is not certified here and is refused rather than silently
 * omitting the schema sent by the generation adapter. */
import { z } from 'zod';
import type { ModelProtocolPolicy } from '../model-protocol-policy';
import type { ModelJsonTransport } from '../model-egress.transport';
import { normalizeTenantModelBaseUrl } from '../tenant-model-config.service';
import { ModelGatewayError, modelProtocolRequestSchema, resolvedNativeToolResultSchema, type ResolvedNativeToolResult,
  type ModelProtocolRequest } from '@rental-os/platform-server/ai-gateway';
import { MODEL_REQUEST_BYTES } from '../model-response-limits';
import { ModelResponseSecretGuard } from '../model-response-secret';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import { encodeNativeToolResultBody, nativeMessagesCountBody } from '../native-tool-result.encoding';

export type CountTokensProtocol = 'anthropic_messages' | 'openai_responses';
export interface CountTokensSupport {
  supported: boolean;
  protocol: string;
  method?: 'provider_count_tokens_receipt';
  /** Precise missing dependency for unsupported configurations; never a
   * character count, byte estimate or model self-report substituted as a bound. */
  missing?: 'provider_count_endpoint_absent' | 'certified_tokenizer_dependency_absent';
}
/** Support is per protocol, not per supplier claim: an OpenAI-compatible base
 * URL does not become countable by naming, and no tokenizer dependency in this
 * lockfile is certified for any configured model. */
export function countTokensSupport(protocol: string, responsesEnabled = false): CountTokensSupport {
  return protocol === 'anthropic_messages' || protocol === 'openai_responses' && responsesEnabled === true
    ? { supported: true, protocol, method: 'provider_count_tokens_receipt' }
    : { supported: false, protocol,
      missing: protocol === 'openai_chat_completions' || protocol === 'openai_responses'
        ? 'provider_count_endpoint_absent' : 'certified_tokenizer_dependency_absent' };
}
const countResponse = z.object({ input_tokens: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER) });

export interface CountTokensRequest {
  url: string;
  headers: Readonly<Record<string, string>>;
  body: string;
  requestHash: string;
}

export interface CountTokensMaterial {
  /** Connection-independent serialization: schema validation, feature policy,
   * text-only conversion and the exact request body. Built BEFORE admission
   * dispatch so a locally unsupported combination never marks the ledger
   * dispatched for a request that was never sent. */
  body: string;
  pathname: string;
}

/** Build the serialized count material from the same frozen protocol input
 * the original dispatch will send. `features` must be the invocation's
 * declared features; media parts and unregistered structured-output schemas
 * are rejected here, before any admission or egress. */
export function prepareCountTokensMaterial(input: Readonly<ModelProtocolRequest>, policy: ModelProtocolPolicy<unknown>,
  protocol: CountTokensProtocol = 'anthropic_messages'): CountTokensMaterial {
  const parsed = modelProtocolRequestSchema.safeParse(structuredClone(input));
  if (!parsed.success) throw new ModelGatewayError('INVALID_REQUEST');
  const request = parsed.data;
  const features = request.features ?? [];
  if (protocol === 'openai_responses') {
    if (features.some(feature => feature !== 'streaming') || request.structuredSchemaHash !== undefined || request.messages.some(m => typeof m.content !== 'string'))
      throw new ModelGatewayError('CAPABILITY_UNSUPPORTED');
    return responsesTextMaterial(request.model, request.messages.map(({ role, content }) => ({ role, content })));
  }
  if (protocol !== 'anthropic_messages') throw new ModelGatewayError('CAPABILITY_UNSUPPORTED');
  if (features.some(feature => feature !== 'tools' && feature !== 'streaming'))
    throw new ModelGatewayError('CAPABILITY_UNSUPPORTED');
  if (request.structuredSchemaHash !== undefined && !features.includes('structuredOutput'))
    throw new ModelGatewayError('CONFIG_INVALID');
  // ChatProtocolPolicy.body() enforces the registered tool schema.
  const supplied = policy.body(features);
  const tool = (supplied.tools as Array<{ function: { name: string; parameters: unknown } }> | undefined)?.[0]?.function;
  // System instructions belong before the conversation, exactly like the
  // messages adapter; reordering would count a different input.
  let conversation = false;
  const system: string[] = [], messages: unknown[] = [];
  for (const message of request.messages) {
    if (message.role === 'system') {
      if (conversation || typeof message.content !== 'string') throw new ModelGatewayError('CAPABILITY_UNSUPPORTED');
      system.push(message.content);
      continue;
    }
    conversation = true;
    messages.push({ role: message.role, content: typeof message.content === 'string' ? message.content
      : message.content.map(part => {
        if (part.kind !== 'text') throw new ModelGatewayError('CAPABILITY_UNSUPPORTED');
        return { type: 'text', text: part.text };
      }) });
  }
  if (!messages.length) throw new ModelGatewayError('CAPABILITY_UNSUPPORTED');
  const body = JSON.stringify({ model: request.model, messages,
    ...(system.length ? { system: system.map(value => ({ type: 'text', text: value })) } : {}),
    ...(tool ? { tools: [{ name: tool.name, input_schema: tool.parameters, strict: true }],
      tool_choice: { type: 'auto', disable_parallel_tool_use: true } } : {}) });
  if (Buffer.byteLength(body) > MODEL_REQUEST_BYTES) throw new ModelGatewayError('INVALID_REQUEST');
  return { body, pathname: '/messages/count_tokens' };
}

/** Count the same private original call/result blocks sent by Messages native
 * generation. Only the original resolver supplies value; no caller native IDs,
 * task authorization, dispatch or additional request is created by this codec. */
export function prepareNativeCountTokensMaterial(input: Readonly<ModelProtocolRequest>, policy: ModelProtocolPolicy<unknown>,
  value: ResolvedNativeToolResult): CountTokensMaterial {
  if (!policy.nativeToolResults) throw new ModelGatewayError('CAPABILITY_UNSUPPORTED');
  const parsed = resolvedNativeToolResultSchema.safeParse(structuredClone(value));
  if (!parsed.success) throw new ModelGatewayError('INVALID_REQUEST');
  const selected = policy.selected(input.features ?? []);
  selected.parse('', [parsed.data.call]);
  const original = prepareCountTokensMaterial(input, selected);
  const body = encodeNativeToolResultBody('anthropic_messages', input,
    JSON.stringify({ ...JSON.parse(original.body), stream: false }), parsed.data);
  return { pathname: original.pathname, body: nativeMessagesCountBody(body) };
}

function responsesTextMaterial(model: string, input: unknown): CountTokensMaterial {
  const body = JSON.stringify({ model, input });
  if (Buffer.byteLength(body) > MODEL_REQUEST_BYTES) throw new ModelGatewayError('INVALID_REQUEST');
  return { body, pathname: '/responses/input_tokens' };
}

/** Only the same plain text subset as the original generation codec. Refuse
 * new input-bearing fields until their counting semantics are reviewed. */
export function responsesGenerationInputHash(body: string) {
  const value = JSON.parse(body) as Record<string, unknown>;
  if (Object.keys(value).some(key => !['model', 'input', 'stream', 'store', 'max_output_tokens'].includes(key))
    || typeof value.model !== 'string' || !Array.isArray(value.input) || !value.input.length
    || value.input.some(message => !message || typeof message.content !== 'string' || !['system', 'user', 'assistant'].includes(message.role)
      || Object.keys(message).some(key => key !== 'role' && key !== 'content')))
    throw new ModelGatewayError('CAPABILITY_UNSUPPORTED');
  return countTokensMaterialHash(responsesTextMaterial(value.model, value.input));
}

/** Bind the protocol-relative endpoint. The reviewed connection base remains
 * bound separately by the invocation configuration hash. */
export function countTokensMaterialHash(material: Readonly<CountTokensMaterial>) {
  if (material.pathname === '/responses/input_tokens')
    return requestFingerprint({ url: material.pathname, body: material.body });
  if (material.pathname !== '/messages/count_tokens') throw new ModelGatewayError('CONFIG_INVALID');
  return requestFingerprint({ url: `/v1${material.pathname}`, body: material.body });
}

const textBlocks = z.array(z.object({ type: z.literal('text'), text: z.string() }).strict()).min(1);
const messagesInput = z.object({
  model: z.string().min(1), stream: z.boolean(), max_tokens: z.number().int().positive(),
  messages: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.union([z.string(), textBlocks]) }).strict()).min(1),
  system: textBlocks.optional(),
  tools: z.array(z.object({ name: z.string(), input_schema: z.record(z.string(), z.unknown()), strict: z.literal(true) }).strict()).length(1).optional(),
  tool_choice: z.object({ type: z.literal('auto'), disable_parallel_tool_use: z.literal(true) }).strict().optional()
}).strict();

/** Hash the actual Messages generation body by its input-determining fields.
 * Output limits/streaming are not counted input. Uncertified output schemas or
 * media refuse instead of silently borrowing a plain-text count receipt. */
export function messagesGenerationInputHash(body: string) {
  const value = JSON.parse(body) as Record<string, unknown>;
  if (!messagesInput.safeParse(value).success || (value.tools !== undefined) !== (value.tool_choice !== undefined))
    throw new ModelGatewayError('CAPABILITY_UNSUPPORTED');
  return countTokensMaterialHash({ pathname: '/messages/count_tokens', body: JSON.stringify({
    model: value.model, messages: value.messages,
    ...(value.system !== undefined ? { system: value.system } : {}),
    ...(value.tools !== undefined ? { tools: value.tools, tool_choice: value.tool_choice } : {}) }) });
}

/** Complete the count request with the resolved connection. The material was
 * already serialized and bound before admission dispatch. */
export function anthropicCountTokensRequest(material: Readonly<CountTokensMaterial>, baseUrl: string): CountTokensRequest {
  if (material.pathname !== '/messages/count_tokens') throw new ModelGatewayError('CONFIG_INVALID');
  const base = normalizeTenantModelBaseUrl(baseUrl);
  const url = `${base}${new URL(base).pathname.endsWith('/v1') ? '' : '/v1'}${material.pathname}`;
  return { url, headers: { 'x-api-key': '', 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' },
    body: material.body, requestHash: countTokensMaterialHash(material) };
}

export function responsesCountTokensRequest(material: Readonly<CountTokensMaterial>, baseUrl: string): CountTokensRequest {
  if (material.pathname !== '/responses/input_tokens') throw new ModelGatewayError('CONFIG_INVALID');
  return { url: normalizeTenantModelBaseUrl(baseUrl) + material.pathname,
    headers: { Authorization: '', 'Content-Type': 'application/json' },
    body: material.body, requestHash: countTokensMaterialHash(material) };
}

/** Strict response validation. An unparseable or credential-leaking body is
 * INVALID_RESPONSE, never a zero count; transport-level failures stay with the
 * transport's own error codes so unknown outcomes are not converted here. */
export function parseCountTokensResponse(body: string, credential: string, protocol: CountTokensProtocol = 'anthropic_messages'): number {
  if (typeof body !== 'string' || body.includes(credential)) throw new ModelGatewayError('INVALID_RESPONSE');
  let raw: unknown;
  try { raw = JSON.parse(body); } catch { throw new ModelGatewayError('INVALID_RESPONSE'); }
  if (!raw || typeof raw !== 'object' || 'error' in raw || new ModelResponseSecretGuard(credential).contains(raw)
    || protocol === 'openai_responses' && (!('object' in raw) || raw.object !== 'response.input_tokens'))
    throw new ModelGatewayError('INVALID_RESPONSE');
  const parsed = countResponse.safeParse(raw && typeof raw === 'object' && 'input_tokens' in raw ? raw : null);
  if (!parsed.success) throw new ModelGatewayError('INVALID_RESPONSE');
  return parsed.data.input_tokens;
}

/** One bounded POST, no retry. The transport owns DNS pinning, redirect
 * refusal, timeouts and cancellation; this codec never fetches on its own. */
export async function postCountTokens(transport: ModelJsonTransport, request: CountTokensRequest,
  credential: string, signal: AbortSignal, maxResponseBytes: number): Promise<{ status: number; body: string }> {
  if (!transport || typeof transport.post !== 'function' || signal.aborted) throw new ModelGatewayError(signal?.aborted ? 'CANCELLED' : 'CONFIG_INVALID');
  const pathname = new URL(request.url).pathname;
  if (typeof credential !== 'string' || !/^[\x21-\x7e]{1,8192}$/u.test(credential)) throw new ModelGatewayError('CONFIG_INVALID');
  const responses = pathname.endsWith('/responses/input_tokens');
  if (responses ? request.headers.Authorization !== '' || 'x-api-key' in request.headers
    : !pathname.endsWith('/v1/messages/count_tokens') || request.headers['x-api-key'] !== '' || 'Authorization' in request.headers)
    throw new ModelGatewayError('CONFIG_INVALID');
  const headers: Record<string, string> = responses
    ? { Authorization: 'Bearer ' + credential, 'Content-Type': 'application/json' }
    : { 'x-api-key': credential, 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' };
  return transport.post({ url: request.url, headers,
    body: request.body, signal, maxResponseBytes, redirects: 'error' });
}
