/** Read Core's original order receipt inside the existing order-read Guard.
 * Only a persisted approval-consumption link may supply the committed order ID. */
import { HttpException } from '@nestjs/common';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import type { AiExecutionContext } from '@rental-os/shared';
import type { RentalOrderConfirmationService } from '../rental-adapters/rental-order-confirmation.service';
import { RentalMerchantDelegatedOrderPort } from '../rental-adapters/rental-merchant-delegated-order.authority';
import type { ApprovedOrderCompositionDependencies } from './approved-order-composition.ports';
import type { AiApprovedOrderRouteAuthority } from './approved-order-route.authority';
import { readApprovedOrderMerchantDelegation, type ApprovedOrderMerchantDelegationSource } from './approved-order-merchant-delegation';
import { deniedOrder, orderContextHash, type PrismaApprovedOrderSource } from './prisma-approved-order.source';

export type ApprovedOrderReceiptConfirmation = ApprovedOrderCompositionDependencies['confirmation'];

export function isOriginalOrderAccessDenied(error: unknown) {
  if (error instanceof HttpException && [401, 403].includes(error.getStatus())) return true;
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
  return typeof code === 'string' && ['FORBIDDEN', 'AUTHENTICATION_FAILED', 'AI_ACCESS_DENIED', 'AI_SCOPE_CHANGED'].includes(code);
}

type Original = Pick<Awaited<ReturnType<PrismaApprovedOrderSource['readCommitted']>>,
  'input' | 'binding' | 'committedId' | 'merchantDelegation'>;

export async function observeOriginalApprovedOrderReceipt(d: { confirmation: ApprovedOrderReceiptConfirmation;
  merchantDelegations?: ApprovedOrderMerchantDelegationSource; review: Pick<AiApprovedOrderRouteAuthority, 'withOrderReview'> },
  context: AiExecutionContext, original: Original): Promise<boolean> {
  const { binding, committedId, merchantDelegation } = original;
  if (context.scope.kind !== 'workspace' || binding.tenantId !== context.scope.tenantId || binding.workspaceId !== context.scope.workspaceId
    || orderContextHash(context) !== orderContextHash(original.input.context)) throw deniedOrder();
  if (!committedId || typeof d.confirmation?.readOrderCreation !== 'function') return false;
  type Receipt = Awaited<ReturnType<RentalOrderConfirmationService['readOrderCreation']>>;
  const observe = async (read: () => Promise<Receipt | null>) => {
    try {
      const receipt = await read();
      return receipt?.state === 'observed' && receipt.retryable === false && receipt.orderId === committedId;
    } catch (error) {
      if (isOriginalOrderAccessDenied(error)) throw deniedOrder();
      return false;
    }
  };
  if (!merchantDelegation) {
    return observe(() => d.confirmation.readOrderCreation(binding.tenantId, binding.request, binding.idempotencyKey, committedId));
  }
  const source = d.merchantDelegations;
  const fingerprintOrderRequest = d.confirmation.fingerprintOrderRequest?.bind(d.confirmation);
  if (!source || !fingerprintOrderRequest || typeof d.confirmation.createApprovedOrder !== 'function') return false;
  const orders = new RentalMerchantDelegatedOrderPort({ fingerprintOrderRequest,
    readOrderCreation: d.confirmation.readOrderCreation.bind(d.confirmation), createApprovedOrder: d.confirmation.createApprovedOrder.bind(d.confirmation) }, source);
  return d.review.withOrderReview(context, binding.request, async (_current, actor) => observe(async () => {
    const read = () => readApprovedOrderMerchantDelegation(source, actor, merchantDelegation.reference, binding.request,
      merchantDelegation.quoteHash, 'read');
    const expected = requestFingerprint(merchantDelegation);
    if (requestFingerprint(await read()) !== expected) return null;
    const receipt = await orders.readOriginal(actor, merchantDelegation.reference);
    return requestFingerprint(await read()) === expected ? receipt : null;
  }));
}
