/** 固定地址及本人资料动作；宿主沿原Guard/ALS选择client/operator，不接受参数切换身份。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../contracts";
import { AccountView, AddressBookCatalog, AddressBookReference, AddressDetail, AddressPage, AddressQuery, ChangeAddress, ProfileReceipt,
  ProfileReceiptLookup, SaveAccountProfile, SaveAddress } from "./contracts";
import type { MultimodalCustomerProfileService } from "./service";
const read = { method: "GET", purpose: "business", startsNewBusiness: false } as const;
const write = { method: "POST", purpose: "business", startsNewBusiness: false } as const;
const params = z.object({ recordId: z.string().uuid() }).strict();
export const AddressBookQuery = z.object({ kind: z.enum(["personal", "customer"]), enterpriseId: z.string().uuid().optional(), customerId: z.string().uuid().optional() }).strict();
export const AddressPageQuery = AddressBookQuery.extend(AddressQuery.shape);
export const PROFILE_HTTP = {
  addressCatalog: { ...read, path: "profile/address-books", permission: "addresses:read", response: AddressBookCatalog, summary: "读取当前本人或组织地址簿" },
  addresses: { ...read, path: "profile/addresses", permission: "addresses:read", query: AddressPageQuery, response: AddressPage, summary: "按地址簿读取脱敏列表" },
  address: { ...read, path: "profile/addresses/:recordId", permission: "addresses:read", params, query: AddressBookQuery, response: AddressDetail, summary: "复核原组织或本人后读取地址" },
  saveAddress: { ...write, path: "profile/addresses", permission: "addresses:manage", body: SaveAddress, response: ProfileReceipt, summary: "保存地址版本及明确默认选择" },
  changeAddress: { ...write, path: "profile/address-actions", permission: "addresses:manage", body: ChangeAddress, response: ProfileReceipt, summary: "删除地址或替换清除默认" },
  addressOperation: { ...read, path: "profile/address-operations/:recordId", purpose: "original_receipt", permission: "addresses:read", params, response: ProfileReceiptLookup, summary: "当前范围读取原地址操作" }
} as const;
const client = <T extends { path: string }>(item: T) => ({ ...item, path: `my/${item.path}`, targetAudience: "client" as const });
export const PROFILE_CLIENT_HTTP = {
  addressCatalog: client(PROFILE_HTTP.addressCatalog), addresses: client(PROFILE_HTTP.addresses), address: client(PROFILE_HTTP.address),
  saveAddress: client(PROFILE_HTTP.saveAddress), changeAddress: client(PROFILE_HTTP.changeAddress), addressOperation: client(PROFILE_HTTP.addressOperation),
  account: { ...read, path: "my/profile/account", targetAudience: "client", permission: "profile:read", response: AccountView, summary: "读取本人原账户资料及实际能力" },
  saveAccount: { ...write, path: "my/profile/account", targetAudience: "client", permission: "profile:manage", body: SaveAccountProfile, response: ProfileReceipt, summary: "保存本人业务联系资料或原身份允许字段" },
  accountOperation: { ...read, path: "my/profile/account-operations/:recordId", purpose: "original_receipt", targetAudience: "client", permission: "profile:read", params, response: ProfileReceiptLookup, summary: "读取原本人资料办理结果" }
} as const;
function query(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const value = { ...input } as Record<string, unknown>;
  for (const name of ["offset", "limit"]) if (typeof value[name] === "string" && /^\d+$/u.test(value[name] as string)) value[name] = Number(value[name]);
  return value;
}
function book(input: { kind: string; enterpriseId?: string; customerId?: string }) {
  return AddressBookReference.parse(input.kind === "personal" ? input : { kind: input.kind, enterpriseId: input.enterpriseId, customerId: input.customerId });
}
export function createProfileHttpHandlers(service: MultimodalCustomerProfileService, audience: "client" | "operator") {
  const actor = (principal: CorePrincipal) => { if (principal.audience !== audience) throw new MultimodalError("denied", "地址入口受众不符"); return principal; };
  const id = (input: unknown) => params.parse(input).recordId;
  return {
    addressCatalog: (principal: CorePrincipal) => service.catalog(actor(principal)),
    addresses: (principal: CorePrincipal, input: unknown) => { const { purpose, offset, limit, ...reference } = AddressPageQuery.parse(query(input)); return service.page(actor(principal), book(reference), { purpose, offset, limit }); },
    address: (principal: CorePrincipal, p: unknown, input: unknown) => service.detail(actor(principal), book(AddressBookQuery.parse(input)), id(p)),
    saveAddress: (principal: CorePrincipal, input: unknown) => service.saveAddress(actor(principal), input),
    changeAddress: (principal: CorePrincipal, input: unknown) => service.changeAddress(actor(principal), input),
    addressOperation: (principal: CorePrincipal, input: unknown) => service.originalReceipt(actor(principal), id(input), "address"),
    account: (principal: CorePrincipal) => service.account(actor(principal)),
    saveAccount: (principal: CorePrincipal, input: unknown) => service.saveAccountProfile(actor(principal), input),
    accountOperation: (principal: CorePrincipal, input: unknown) => service.originalReceipt(actor(principal), id(input), "account")
  };
}
