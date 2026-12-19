/** Provider setup metadata only. A directory entry or HTTP route hint is never
 * model capability evidence, dispatch permission or a billing observation. */
export const AI_PROVIDER_DISCOVERY_PROTOCOLS = ['openai_chat_completions', 'openai_responses', 'anthropic_messages'] as const;
export type AiProviderDiscoveryProtocol = typeof AI_PROVIDER_DISCOVERY_PROTOCOLS[number];
export interface AiProviderDiscoveryInputDraft {
  baseUrl: string; protocol: AiProviderDiscoveryProtocol; expectedRevision: number;
  secretChange: { operation: 'retain' } | { operation: 'replace'; apiKey: string };
}
export interface AiProviderDiscoveryResultDraft {
  observation: 'metadata_only'; observedAt: string;
  models: string[]; truncated: boolean;
  state: 'listed' | 'empty' | 'authentication_failed' | 'unavailable';
  protocols: { protocol: AiProviderDiscoveryProtocol; state: 'candidate' | 'undetermined' }[];
}
const writeOnlyApiKey = { type: 'string', minLength: 1, maxLength: 8192, pattern: '^[\\x21-\\x7e]+$', writeOnly: true };
export const AI_PROVIDER_DISCOVERY_INPUT_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['baseUrl', 'protocol', 'expectedRevision', 'secretChange'], properties: {
    baseUrl: { type: 'string', minLength: 1, maxLength: 2048 },
    protocol: { type: 'string', enum: [...AI_PROVIDER_DISCOVERY_PROTOCOLS] },
    expectedRevision: { type: 'integer', minimum: 0, maximum: 4294967294 },
    secretChange: { oneOf: [
      { type: 'object', additionalProperties: false, required: ['operation'], properties: { operation: { type: 'string', enum: ['retain'] } } },
      { type: 'object', additionalProperties: false, required: ['operation', 'apiKey'], properties: {
        operation: { type: 'string', enum: ['replace'] }, apiKey: writeOnlyApiKey
      } }
    ] }
  }
};
export const AI_PROVIDER_DISCOVERY_RESULT_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['observation', 'observedAt', 'models', 'truncated', 'state', 'protocols'], properties: {
    observation: { type: 'string', enum: ['metadata_only'] }, observedAt: { type: 'string', format: 'date-time' },
    models: { type: 'array', maxItems: 200, uniqueItems: true, items: { type: 'string', minLength: 1, maxLength: 256, pattern: '^[\\w./:-]+$' } },
    truncated: { type: 'boolean' }, state: { enum: ['listed', 'empty', 'authentication_failed', 'unavailable'] },
    protocols: { type: 'array', minItems: 3, maxItems: 3, items: { type: 'object', additionalProperties: false,
      required: ['protocol', 'state'], properties: { protocol: { enum: [...AI_PROVIDER_DISCOVERY_PROTOCOLS] }, state: { enum: ['candidate', 'undetermined'] } } } }
  }
};

/** One explicitly confirmed metadata request. No profile, stored key or generation operation. */
export const AI_PROVIDER_DIRECTORY = {
  access: '/platform/model-directory/access', models: '/platform/model-directory/models',
  permission: 'system:params:manage', mode: 'directory_only_v1'
} as const;
export interface AiProviderDirectoryRequest {
  protocol: AiProviderDiscoveryProtocol;
  baseUrl: string;
  confirmedUrl: string;
  apiKey: string;
}
export const AI_PROVIDER_DIRECTORY_REQUEST_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['protocol', 'baseUrl', 'confirmedUrl', 'apiKey'],
  properties: {
    protocol: AI_PROVIDER_DISCOVERY_INPUT_SCHEMA.properties.protocol,
    baseUrl: AI_PROVIDER_DISCOVERY_INPUT_SCHEMA.properties.baseUrl,
    confirmedUrl: { type: 'string', minLength: 1, maxLength: 2048 },
    apiKey: writeOnlyApiKey
  }
};

/** Display the same canonical URL that the server will check before sending the key. */
export function aiProviderDirectoryTarget(baseUrl: string, protocol: AiProviderDiscoveryProtocol): string | undefined {
  if (!AI_PROVIDER_DISCOVERY_PROTOCOLS.includes(protocol) || typeof baseUrl !== 'string' || baseUrl.length > 2048
    || !/^https:\/\/[^/?#@\\\s]+(?:\/[^?#\\\s]*)?$/iu.test(baseUrl)) return;
  try {
    const url = new URL(baseUrl), path = url.pathname.replace(/\/+$/u, '');
    if (url.username || url.password || !url.hostname.includes('.') || url.hostname.endsWith('.')
      || /(?:^|\.)(?:local|localhost|internal|invalid|test|example|onion)$/iu.test(url.hostname)
      || /^(?:0\.|127\.|10\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.)/u.test(url.hostname)
      || /\/(?:models|chat\/completions|messages|responses|embeddings)$/iu.test(path)) return;
    url.pathname = `${path}${protocol === 'anthropic_messages' && !path.endsWith('/v1') ? '/v1' : ''}/models`;
    return url.href.length <= 2048 ? url.href : undefined;
  } catch { return; }
}
