/** 选用原地址引用或明确手填，完整快照只由原地址服务产生；输入没有快照写口。 */
import { z } from "zod";
import { AddressBookReference, AddressReference, AddressSnapshot } from "../customer-profile/contracts";
export const DemandAddressSelection = z.discriminatedUnion("kind", [z.object({ kind: z.literal("manual") }).strict(),
  z.object({ kind: z.literal("default"), book: AddressBookReference }).strict(), z.object({ kind: z.literal("reference"), reference: AddressReference }).strict()]);
export const DemandAddressSelections = z.object({ origin: DemandAddressSelection.optional(), destination: DemandAddressSelection.optional(), contact: DemandAddressSelection.optional() }).strict();
export type DemandAddressSelections = z.infer<typeof DemandAddressSelections>;
export const DemandAddressSnapshots = z.object({ origin: AddressSnapshot.optional(), destination: AddressSnapshot.optional(), contact: AddressSnapshot.optional() }).strict();
export type DemandAddressSnapshots = z.infer<typeof DemandAddressSnapshots>;
