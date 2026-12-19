/** 原 Core 操作核对独立于新业务准入和执行租约。只开放当前本人及原读权，缺记录不表示可重做。
 * 平台只核当前身份/权限；记录及拥有者由 Core 原仓储核定，本地读取事务在数据库层禁止写入。 */
import { z } from 'zod';
import { PlatformBridgeError, assertPlatformFactObservation, type PlatformFactRequest,
  type PlatformFactBridge } from '@rental-os/core-contracts/platform-bridge';
import type { CoreHostSqlClient, CoreHostSqlTransaction } from '@rental-os/core-host/postgres';
import type { RegisteredPlatformBridgeFact } from './platform-bridge-data';
import type { PlatformCoreTransaction } from './ports';

const fact = 'platform.original.authority';
const reference = z.object({ tenantId: z.string().min(1).max(191), subjectId: z.string().min(1).max(191),
  coreId: z.string().min(1).max(64), operationId: z.string().min(1).max(191) }).strict();
export function createPlatformOriginalReceiptFact<Tx extends PlatformCoreTransaction>(input: {
  coreId: string; targetVersion: string; permissionCodes: readonly string[];
}): RegisteredPlatformBridgeFact<Tx> {
  return { ...input, fact, purpose: 'original_receipt', async read(_tx, request, user) {
    if (request.parameters.length !== 2 || request.parameters[0] !== user.id || request.tenantId !== user.tenantId)
      throw new PlatformBridgeError('denied', '原收据定位不属于当前本人');
    return reference.parse({ tenantId: user.tenantId, subjectId: user.id, coreId: request.coreId, operationId: request.parameters[1] });
  } };
}
export function createPlatformCoreOriginalReader<Tx extends CoreHostSqlTransaction>(input: {
  coreId: string; targetVersion: string; database: CoreHostSqlClient<Tx>; bridge: PlatformFactBridge;
}) {
  return { async read<T>(value: z.infer<typeof reference>,
    work: (reader: Pick<CoreHostSqlTransaction, '$queryRaw'>, original: z.infer<typeof reference>) => Promise<T>): Promise<T> {
    const key = reference.parse(value);
    if (key.coreId !== input.coreId) throw new PlatformBridgeError('denied', '原收据不属于当前Core池');
    const request: PlatformFactRequest = { tenantId: key.tenantId, coreId: key.coreId, targetVersion: input.targetVersion,
      fact, parameters: [key.subjectId, key.operationId] };
    const observation = assertPlatformFactObservation(request, await input.bridge.read(request));
    const original = reference.parse(observation.value);
    if (Object.keys(key).some(field => key[field as keyof typeof key] !== original[field as keyof typeof original]))
      throw new PlatformBridgeError('denied', '平台原收据读权与原定位不一致');
    const result = await input.database.$transaction(async tx => {
      await tx.$executeRaw(Object.assign(['SET TRANSACTION READ ONLY'], { raw: ['SET TRANSACTION READ ONLY'] }));
      const result = await work({ $queryRaw: tx.$queryRaw.bind(tx) }, original);
      return result;
    }, { isolationLevel: 'ReadCommitted', timeout: 5000 });
    await input.bridge.revalidate(request, observation);
    return result;
  } };
}
