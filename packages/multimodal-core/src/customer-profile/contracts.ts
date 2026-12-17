/** 地址归本人或原客户组织；默认选择、原操作和下单快照各有明确版本，不授予身份或经营权限。 */
import { z } from "zod";
import { DemandAddress } from "../orders/address-contracts";
const id = z.string().uuid().toLowerCase(), key = z.string().min(1).max(191), revision = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER - 1);
const expected = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 2), at = z.string().datetime();
export const PROFILE_PERMISSIONS = ["addresses:read", "addresses:manage", "profile:read", "profile:manage"] as const;
export type ProfilePermission = typeof PROFILE_PERMISSIONS[number];
export const AddressBookReference = z.discriminatedUnion("kind", [z.object({ kind: z.literal("personal") }).strict(),
  z.object({ kind: z.literal("customer"), enterpriseId: id, customerId: id }).strict()]);
export type AddressBookReference = z.infer<typeof AddressBookReference>;
export const AddressBookOwner = z.discriminatedUnion("kind", [z.object({ kind: z.literal("personal"), userId: key }).strict(),
  z.object({ kind: z.literal("customer"), enterpriseId: id, customerId: id }).strict()]);
export type AddressBookOwner = z.infer<typeof AddressBookOwner>;
export const AddressPurpose = z.enum(["sender", "recipient"]);
export type AddressPurpose = z.infer<typeof AddressPurpose>;
const line = (max: number) => z.string().trim().max(max).refine(value => !/[\u0000-\u001f\u007f]/u.test(value), "请勿填写控制字符");
export const AddressFields = z.object({ label: line(80), contactName: line(80).refine(value => value.length > 0, "请填写联系人"),
  contactPhone: z.string().trim().min(5).max(40).regex(/^\+?[\d ()-]+$/u, "请填写可联络电话").refine(value => value.replace(/\D/gu, "").length >= 5, "请填写可联络电话"),
  countryCode: z.string().regex(/^[A-Z]{2}$/u), province: line(40), city: line(40), district: line(40),
  street: line(300).refine(value => value.length >= 2, "请填写可投递街道与门牌"), postalCode: line(20), notes: line(500) }).strict();
export type AddressFields = z.infer<typeof AddressFields>;
export const AddressPolicy = z.object({ countryCode: AddressFields.shape.countryCode, label: key,
  required: z.array(z.enum(["province", "city", "district", "postalCode"])).max(4), postalCodeRule: z.enum(["cn_six_digits", "not_required"]) }).strict();
export type AddressPolicy = z.infer<typeof AddressPolicy>;
export const AddressBook = z.object({ id: z.string().regex(/^[a-f0-9]{64}$/u), tenantId: key, owner: AddressBookOwner, revision: expected,
  defaults: z.object({ sender: id.nullable(), recipient: id.nullable() }).strict(), updatedAt: at.nullable(), updatedBy: key.nullable() }).strict();
export type AddressBook = z.infer<typeof AddressBook>;
export const Address = z.object({ id, tenantId: key, bookId: AddressBook.shape.id, revision, purpose: AddressPurpose, fields: AddressFields,
  state: z.enum(["active", "deleted"]), createdBy: key, createdAt: at, updatedBy: key, updatedAt: at }).strict();
export type Address = z.infer<typeof Address>;
export const AddressSummary = z.object({ id, revision, purpose: AddressPurpose, label: z.string().max(80), contact: z.string().max(80),
  phone: z.string().max(40), region: z.string().max(160), isDefault: z.boolean(), updatedAt: at }).strict();
export type AddressSummary = z.infer<typeof AddressSummary>;
export const AddressBookCatalog = z.object({ books: z.array(z.object({ reference: AddressBookReference, label: key, canManage: z.boolean() }).strict()).max(500),
  countries: z.array(AddressPolicy).min(1).max(100) }).strict();
export const AddressQuery = z.object({ purpose: AddressPurpose.optional(), offset: z.number().int().min(0).max(1000000).default(0),
  limit: z.number().int().min(1).max(100).default(20) }).strict();
export type AddressQuery = z.infer<typeof AddressQuery>;
export const BookDirectoryQuery=AddressQuery.omit({purpose:true}).extend({
  enterpriseId:z.string().uuid().optional(),search:z.string().trim().max(160).optional(),access:z.enum(["edit","read"]).optional()
});
export type BookDirectoryQuery=z.infer<typeof BookDirectoryQuery>;
export const BookDirectoryPage=z.object({total:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  rows:z.object({reference:z.object({kind:z.literal("customer"),enterpriseId:z.string().uuid(),customerId:z.string().uuid()}).strict(),
    label:key,customerName:z.string().min(1).max(160),enterpriseName:z.string().min(1).max(160),canManage:z.boolean()}).strict().array().max(100)
}).strict();
export const AddressPage = z.object({ book: AddressBookReference, bookRevision: expected, canManage: z.boolean(), rows: z.array(AddressSummary), total: z.number().int().min(0),
  defaults: AddressBook.shape.defaults, countries:AddressPolicy.array().min(1).max(100).optional() }).strict();
export const AddressDetail = z.object({ book: AddressBookReference, bookRevision: expected, canManage: z.boolean(), value: Address, isDefault: z.boolean(), countries: z.array(AddressPolicy) }).strict();
export const SaveAddress = z.object({ operationId: id, book: AddressBookReference, id: id.optional(), expectedRevision: expected, expectedBookRevision: expected,
  purpose: AddressPurpose, fields: AddressFields, makeDefault: z.boolean() }).strict();
export const ChangeAddress = z.object({ operationId: id, book: AddressBookReference, id, expectedRevision: revision, expectedBookRevision: expected,
  action: z.enum(["delete", "set_default", "clear_default"]) }).strict();
export const AddressReference = z.object({ book: AddressBookReference, id, revision, purpose: AddressPurpose }).strict();
export type AddressReference = z.infer<typeof AddressReference>;
export const AddressSnapshot = z.object({ version: z.literal("multimodal-address-snapshot-1"), tenantId: key, owner: AddressBookOwner, reference: AddressReference, capturedAt: at,
  fields: AddressFields, demandAddress: DemandAddress }).strict();
export type AddressSnapshot = z.infer<typeof AddressSnapshot>;

export const AccountField = z.enum(["displayName", "account", "phone", "email", "contactAddress"]);
export const AccountFeature = z.enum(["profile", "password", "two_factor", "security_questions", "verification", "identity_bindings", "payment_bindings", "closure"]);
// 业务联系方式仅供本人留存，不作为登录名、找回凭据或已通过验证的联系方式。
export const BusinessContact = z.object({
  nickname:z.string().trim().min(1).max(80).regex(/^[^\x00-\x1f\x7f]+$/).nullable(),
  businessPhone:z.string().trim().min(5).max(40).regex(/^\+?[0-9](?:[ ()-]*[0-9]){4,}$/).nullable(),
  businessEmail:z.string().trim().email().max(254).nullable(),
  mailingAddress:z.string().trim().min(2).max(500).regex(/^[^\x00-\x1f\x7f]+$/).nullable()
}).strict();
export const ContactVersion=BusinessContact.extend({tenantId:key,userId:key,revision,operationId:id,updatedAt:at});
export type ContactVersion=z.infer<typeof ContactVersion>;
export const TransferTarget=z.object({enterpriseId:id,partyId:id,accountId:id}).strict();
export type TransferTarget=z.infer<typeof TransferTarget>;
export const TransferChange=TransferTarget.extend({active:z.boolean(),basis:z.string().regex(/^[0-9a-f]{64}$/)});
export const TransferVersion=TransferChange.extend({tenantId:key,userId:key,revision,operationId:id,updatedAt:at,
  purpose:z.literal("corporate_transfer"),accountName:z.string().min(2).max(160),bankName:z.string().min(1).max(160),
  tail:z.string().regex(/^[0-9]{4}$/),accountRevision:revision,memberRevision:revision,partyRevision:revision});
export type TransferVersion=z.infer<typeof TransferVersion>;
export const TransferOption=TransferVersion.omit({tenantId:true,userId:true,operationId:true,updatedAt:true})
  .extend({enterprise:z.string(),revision:expected,usable:z.boolean(),canChange:z.boolean()});
export type TransferOption=z.infer<typeof TransferOption>;
export const AccountView = z.object({ tenantId: key, userId: key, availability: z.enum(["connected", "not_connected"]), revision: key.nullable(),
  transferAccess:z.boolean().optional(),
  businessContact:BusinessContact.extend({revision:expected,updatedAt:at.nullable(),canEdit:z.boolean()}).optional(),
  fields: z.object({ displayName: z.string().max(160), account: z.string().max(191).nullable(), contactAddress: z.string().max(500).nullable(),
    phone: z.object({ value: z.string().max(40).nullable(), verification: z.enum(["verified", "unverified", "pending", "unavailable"]) }).strict(),
    email: z.object({ value: z.string().max(254).nullable(), verification: z.enum(["verified", "unverified", "pending", "unavailable"]) }).strict() }).strict().nullable(),
  editable: z.array(AccountField).max(5), features: z.array(z.object({ id: AccountFeature, status: z.enum(["available", "not_connected"]),
    detail: z.string().min(1).max(500) }).strict()).max(8) }).strict();
export type AccountView = z.infer<typeof AccountView>;
export const SaveAccountProfile = z.object({ operationId: id, expectedRevision: key, changes: z.object({
  transferReference:TransferChange.optional(),
  businessContact:BusinessContact.partial().optional(),displayName: line(160).optional(), account: line(191).optional(),
  phone: z.string().trim().min(5).max(40).optional(), email: z.string().trim().email().max(254).optional(), contactAddress: line(500).optional() }).strict()
  .refine(value => Object.values(value).some(item => item !== undefined), "请填写需要修改的资料") }).strict();
export type SaveAccountProfile = z.infer<typeof SaveAccountProfile>;
export const AccountChangeResult = z.object({ revision: key, originalReference: key, state: z.enum(["updated", "pending_verification"]) }).strict();
export type AccountChangeResult = z.infer<typeof AccountChangeResult>;
export const ProfileReceipt = z.object({ operationId: id, tenantId: key, enterpriseId: id.nullable(), profile: z.object({
  kind: z.enum(["address", "account"]), id: key, revision: key, action: z.enum(["address.saved", "address.deleted", "address.default_set", "address.default_cleared", "account.saved"]),
  actorAudience: z.enum(["client", "operator"]), book: AddressBookReference.nullable(), bookRevision: expected.nullable(),
  state: z.enum(["active", "deleted", "updated", "pending_verification"]), originalReference: key.nullable() }).strict() }).strict();
export type ProfileReceipt = z.infer<typeof ProfileReceipt>;
export const ProfileReceiptLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("recorded"), receipt: ProfileReceipt }).strict(), z.object({ status: z.literal("unavailable") }).strict()]);
