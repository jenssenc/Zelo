/** Apply current original corporate reversals to a verified attribution history.
 * No history is deleted: reverse dependent refund attribution, then the original
 * collection attribution before assigning replacement funds. */
import { apportionAssetRent } from "./order-asset-rent";
import { rentCashTargetKey, type RentCashBasis, type RentCashReconciliation } from "./rent-cash-reconciliation";

export function reflectCorporateCashReversals(bases: readonly RentCashBasis[],
  sheet: Omit<RentCashReconciliation, "canAllocate" | "canReverse">) {
  const reversed = new Set(sheet.entries.flatMap(row => row.kind === "reverse" ? [row.allocationId] : []));
  const revoked = new Set(sheet.events.filter(row => row.origin && row.reversal).map(row => row.id));
  const active = sheet.entries.filter(row => row.kind === "allocate" && !reversed.has(row.id) && revoked.has(row.eventId));
  const lines = sheet.lines.map(line => {
    const voided = active.filter(row => rentCashTargetKey(row) === rentCashTargetKey(line))
      .reduce((sum, row) => sum + Math.round(row.amount * 100), 0);
    if (!voided) return line;
    const basis = bases.find(row => rentCashTargetKey(row) === rentCashTargetKey(line))!;
    const shares = apportionAssetRent(voided / 100, basis.assets);
    if (!shares) throw new Error("企业核销冲销分摊无法核对");
    // Retain original cash attribution and its rounded cents. A reversal can
    // expose an unfunded refund; show that deficit instead of inventing cash.
    let tail = 0;
    const assets = line.assets.map(asset => {
      const requested = Math.round(shares.get(asset.assetId)!.amount * 100), accepted = Math.min(requested, Math.round(asset.collected * 100));
      tail += requested - accepted;
      return { ...asset, voided: accepted / 100, net: (Math.round(asset.net * 100) - accepted) / 100 };
    });
    for (const asset of [...assets].sort((a, b) => a.assetId < b.assetId ? -1 : 1)) {
      const moved = Math.min(tail, Math.round((asset.collected - asset.voided) * 100));
      asset.voided = (Math.round(asset.voided * 100) + moved) / 100;
      asset.net = (Math.round(asset.net * 100) - moved) / 100;
      tail -= moved;
    }
    if (tail) throw new Error("企业核销冲销尾差无法核对");
    return { ...line, voided: voided / 100, collectable: 0, refundable: 0, assets };
  });
  return { ...sheet, sourceReversed: active.length > 0, lines,
    events: sheet.events.map(row => revoked.has(row.id) ? { ...row, remaining: 0 } : row) };
}
