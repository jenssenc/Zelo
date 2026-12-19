/** Enterprise setup only. No stored credentials, profile mutation, generation or automatic retries. */
import { BadRequestException, ForbiddenException, HttpException, ServiceUnavailableException } from '@nestjs/common';
import type { ServerResponse } from 'node:http';
import { z } from 'zod';
import { AI_PROVIDER_DISCOVERY_PROTOCOLS, aiProviderDirectoryTarget, type AiProviderDirectoryRequest } from '@rental-os/platform-contracts/ai-provider-discovery';
import { createNativeModelEgressTransport } from '../../ai-gateway/model-egress.transport';
import { modelEgressUrl } from '../../ai-gateway/model-egress-policy';
import { ModelGatewayError } from '../../ai-gateway/model-gateway.ports';
import { discoverProviderMetadata } from '../../ai-gateway/provider-discovery.service';

export interface DirectoryRequest { res?: ServerResponse; body?: unknown }
const command: z.ZodType<AiProviderDirectoryRequest> = z.object({
  protocol: z.enum(AI_PROVIDER_DISCOVERY_PROTOCOLS), baseUrl: z.string().min(1).max(2048),
  confirmedUrl: z.string().min(1).max(2048), apiKey: z.string().min(1).max(8192).regex(/^[\x21-\x7e]+$/u)
}).strict();
const invalid = () => new BadRequestException('请核对供应商地址、协议和本次密钥');

export class TenantProviderDirectory {
  private readonly transport = createNativeModelEgressTransport(10000);
  private readonly windows = new Map<string, { until: number; count: number; pending: boolean }>();

  async read(request: DirectoryRequest, body: unknown, authorize: () => Promise<string>) {
    const parsed = command.safeParse(body);
    if (!parsed.success) throw invalid();
    const { baseUrl, protocol, apiKey, confirmedUrl } = parsed.data;
    if (aiProviderDirectoryTarget(baseUrl, protocol) !== confirmedUrl) throw invalid();
    try { modelEgressUrl(confirmedUrl); } catch { throw invalid(); }
    const response = request.res;
    if (!response || response.destroyed) throw new ServiceUnavailableException();
    const closed = new AbortController(), cancel = () => closed.abort();
    const signal = AbortSignal.any([closed.signal, AbortSignal.timeout(12000)]);
    response.once('close', cancel);
    try {
      const tenantId = await authorize();
      const ensureConnected = () => {
        if (signal.aborted || response.destroyed) throw new ModelGatewayError('CANCELLED');
      };
      ensureConnected();
      const current = async () => {
        ensureConnected();
        if (await authorize() !== tenantId) throw new ForbiddenException();
        ensureConnected();
      };
      const now = Date.now();
      for (const [key, slot] of this.windows) if (!slot.pending && slot.until <= now) this.windows.delete(key);
      const slot = this.windows.get(tenantId) ?? { until: now + 60000, count: 0, pending: false };
      if (slot.pending || slot.count >= 6 || this.windows.size >= 4096 && !this.windows.has(tenantId))
        throw new HttpException('目录请求过于频繁，请稍后手动重试', 429);
      slot.pending = true; slot.count++;
      this.windows.set(tenantId, slot);
      try {
        // The credential is valid only for the exact destination shown to the administrator.
        const result = await discoverProviderMetadata({ protocol, baseUrl, expectedRevision: 0,
          secretChange: { operation: 'replace', apiKey } }, 'models', apiKey, {
          getModelDirectory: input => {
            if (input.url !== confirmedUrl) throw new ModelGatewayError('CONFIG_INVALID');
            return this.transport.getModelDirectory(input, current);
          }
        }, current, signal);
        return result;
      } finally { slot.pending = false; }
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (error instanceof ModelGatewayError && error.code === 'CONFIG_INVALID') throw invalid();
      throw new ServiceUnavailableException('供应商目录暂不可用');
    } finally { response.off('close', cancel); }
  }
}
