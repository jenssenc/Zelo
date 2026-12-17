/** 仅校验地址字段和当前范围；不宣称电话已验证或地址已由物流/地图确认。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../contracts";
import { DemandAddress } from "../orders/address-contracts";
import { AddressBookOwner, AddressBookReference, AddressFields, AddressPolicy, AddressSummary, type Address, type AddressBook } from "./contracts";
import type { ProfileContext } from "./ports";
export const DEFAULT_ADDRESS_RULES = { countries: [{ countryCode: "CN", label: "中国大陆", required: ["province", "city", "district"], postalCodeRule: "cn_six_digits" }] } as const;
export const profileDenied = (message = "当前身份无权读取或办理该地址簿"): never => { throw new MultimodalError("denied", message); };
export const profileConflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
export const bookId = (tenantId: string, owner: AddressBookOwner) => requestFingerprint({ domain: "multimodal-address-book-1", tenantId, owner });
export async function authorizeAddressBookIn(context: ProfileContext, input: AddressBookReference, write = false) {
  const book = AddressBookReference.parse(input), { principal, access, store } = context;
  if (principal.tenantId !== access.tenantId || principal.subjectId !== access.userId || !["client", "operator"].includes(principal.audience)
    || !access.profilePermissions?.includes(write ? "addresses:manage" : "addresses:read")) profileDenied();
  if (book.kind === "personal") {
    if (principal.audience !== "client") profileDenied("后台不能代读或修改个人地址资料");
    return { owner: AddressBookOwner.parse({ kind: "personal", userId: access.userId }), label: "本人地址簿" };
  }
  const enterprise = await store.find(book.enterpriseId), customer = await store.directory.party(book.enterpriseId, book.customerId);
  if (!enterprise || enterprise.id!==book.enterpriseId || enterprise.tenantId !== access.tenantId || !customer || customer.tenantId !== access.tenantId
    || customer.id!==book.customerId || customer.enterpriseId !== book.enterpriseId || customer.kind !== "customer" || customer.entityKind !== "organization" || customer.state === "deleted") return profileDenied();
  if (principal.audience === "client") {
    const member = (await store.directory.customerMembers(book.enterpriseId, book.customerId)).find(row =>
      row.enterpriseId===book.enterpriseId && row.partyId===book.customerId && row.userId === access.userId && row.active);
    if (!member || write && !["administrator", "business"].includes(member.role)) profileDenied("客户组织成员或地址办理岗位已失效");
  } else {
    if (write && access.supervisionRead) profileDenied("监管读取权不能代企业修改客户地址");
    const supervisoryRead = !write && access.supervisionRead && access.dataScope === "all";
    if (!supervisoryRead) {
      const inScope = access.dataScope === "all" || access.dataScope === "own" && enterprise.createdBy === access.userId
        || access.dataScope === "organization" && access.organizationId !== null && enterprise.organizationId === access.organizationId;
      const member = (await store.members(book.enterpriseId)).find(row => row.enterpriseId===book.enterpriseId && row.userId === access.userId && row.active);
      if (!inScope || !member || write && !["administrator", "business"].includes(member.role)) profileDenied("企业当前业务范围和岗位不能办理该组织地址");
    }
  }
  if (write && (!(["active", "suspended"] as string[]).includes(enterprise.state) || customer.state !== "active")) profileConflict("企业或客户组织当前不能维护地址");
  return { owner: AddressBookOwner.parse({ kind: "customer", enterpriseId: enterprise.id, customerId: customer.id }),
    customerName:customer.legalName,enterpriseName:enterprise.legalName,label: `${customer.legalName} · ${enterprise.legalName}`.slice(0, 191) };
}
export function validateAddress(input: AddressFields, countries: readonly AddressPolicy[]) {
  const fields = AddressFields.parse(input), policy = countries.find(row => row.countryCode === fields.countryCode);
  if (!policy) return profileConflict("该国家或地区的地址规则尚未接入");
  const requiredLabels = { province: "省份", city: "城市", district: "区县", postalCode: "邮编" };
  for (const field of policy.required) if (!fields[field]) profileConflict(`请填写${requiredLabels[field]}`);
  if (fields.postalCode && policy.postalCodeRule === "cn_six_digits" && !/^\d{6}$/u.test(fields.postalCode)) profileConflict("中国大陆邮编须为6位数字");
  toDemandAddress(fields); return fields;
}
export function toDemandAddress(fields: AddressFields) {
  return DemandAddress.parse({ region: [fields.countryCode, fields.province, fields.city, fields.district].filter(Boolean).join(" / "),
    address: [fields.street, fields.postalCode ? `邮编 ${fields.postalCode}` : ""].filter(Boolean).join("，"),
    contactName: fields.contactName, contactPhone: fields.contactPhone, node: null });
}
export function addressSummary(value: Address, book: AddressBook) {
  const name = Array.from(value.fields.contactName), phone = value.fields.contactPhone.replace(/\D/gu, "");
  return AddressSummary.parse({ id: value.id, revision: value.revision, purpose: value.purpose, label: value.fields.label,
    contact: `${name[0]}${"*".repeat(Math.min(3, Math.max(1, name.length - 1)))}`, phone: `***${phone.slice(-4)}`,
    region: [value.fields.countryCode, value.fields.province, value.fields.city, value.fields.district].filter(Boolean).join(" / "),
    isDefault: book.defaults[value.purpose] === value.id, updatedAt: value.updatedAt });
}
