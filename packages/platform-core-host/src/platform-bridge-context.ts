/** 内部请求的已验节点来源与原访问证明；只供权威适配器使用，不制造 User 或业务权限。 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { PlatformBridgeError, isPlatformBridgePrincipalAudience,
  type PlatformBridgePrincipalContext } from '@rental-os/core-contracts/platform-bridge';
const context = new AsyncLocalStorage<PlatformBridgePrincipalContext & { authorization: string }>();
export function withPlatformBridgeAuthorization<T>(value: PlatformBridgePrincipalContext & { authorization: string }, work: () => Promise<T>): Promise<T> {
  if (!isPlatformBridgePrincipalAudience(value.principalKind, value.audience) || !value.authorization)
    throw new PlatformBridgeError('denied', '内部主体分面或原访问证明缺失');
  return context.run({ ...value }, work);
}
export function getPlatformBridgePrincipalContext(): PlatformBridgePrincipalContext | undefined {
  const value = context.getStore();
  return value && { principalKind: value.principalKind, audience: value.audience };
}
export function getPlatformBridgeAuthorization(): string {
  const value = context.getStore();
  if (!value) throw new PlatformBridgeError('denied', '缺少原内部访问证明');
  return value.authorization;
}
