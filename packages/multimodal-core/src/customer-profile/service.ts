/** 本人/客户组织地址与原身份资料入口；写入、默认替换及原收据全部参加原执行器，不另开事务。 */
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../contracts";
import { AccountChangeResult, AccountFeature, AccountView, Address, AddressBook, AddressBookCatalog, AddressBookReference, AddressDetail, AddressPage,
  AddressPolicy, AddressQuery, AddressReference, AddressSnapshot, ChangeAddress, ProfileReceipt, SaveAccountProfile, SaveAddress, type ProfilePermission } from "./contracts";
import type { AccountSources, AddressRules, ProfileAccess, ProfileContext, ProfileExecution, ProfileStore, StoredProfileReceipt } from "./ports";
import { addressSummary, authorizeAddressBookIn, bookId, DEFAULT_ADDRESS_RULES, profileConflict as conflict, profileDenied as denied, toDemandAddress, validateAddress } from "./rules";
const same = (a: unknown, b: unknown) => requestFingerprint(a) === requestFingerprint(b);
function expected(actual: number, input: number) { if (actual !== input) throw new MultimodalError("revision_conflict", "地址或默认选择已变化，请重新读取后办理"); }
export class MultimodalCustomerProfileService {
  private readonly countries: AddressPolicy[];
  constructor(private readonly execution: ProfileExecution, private readonly accounts?: AccountSources,
    rules?: AddressRules, private readonly clock: () => Date = () => new Date()) {
    this.countries = (rules?.countries ?? DEFAULT_ADDRESS_RULES.countries).map(row => AddressPolicy.parse(row));
    if (!this.countries.length || new Set(this.countries.map(row => row.countryCode)).size !== this.countries.length) throw new Error("地址地区规则为空或重复");
  }
  private context(principal: CorePrincipal, store: ProfileStore, access: ProfileAccess, permission: ProfilePermission): ProfileContext {
    if (principal.tenantId !== access.tenantId || principal.subjectId !== access.userId || !["client", "operator"].includes(principal.audience)
      || !access.profilePermissions?.includes(permission)) denied();
    if (!store.customerProfile) conflict("原地址事务仓储尚未接入");
    return { principal, store, access };
  }
  private run<T>(principal: CorePrincipal, permission: ProfilePermission, work: (context: ProfileContext) => Promise<T>,
    write = false, purpose: "business" | "original_receipt" = "business") {
    return this.execution.run({ principal, permission, purpose, write, startsNewBusiness: false, targetAudience: principal.audience === "client" ? "client" : "operator" },
      (store, access) => work(this.context(principal, store, access, permission)));
  }
  private change<T extends { operationId: string }>(principal: CorePrincipal, permission: ProfilePermission, action: string, input: T,
    work: (context: ProfileContext) => Promise<ProfileReceipt>) {
    const fingerprint = requestFingerprint({ principal, permission, action, input });
    return this.run(principal, permission, async context => {
      const repository = context.store.customerProfile, previous = await repository.operation(input.operationId);
      if (previous.status !== "absent") {
        if (previous.status !== "recorded" || previous.receipt.actorId !== principal.subjectId || previous.receipt.fingerprint !== fingerprint)
          throw new MultimodalError("operation_conflict", "操作号已用于其他请求，请核对原结果");
        await this.assertReceiptIn(context, previous.receipt);
        const { actorId: _actor, fingerprint: _hash, ...receipt } = previous.receipt; return receipt;
      }
      const receipt = ProfileReceipt.parse(await work(context));
      await repository.saveReceipt({ ...receipt, actorId: principal.subjectId, fingerprint }); return receipt;
    }, true);
  }
  private async authorizedBook(context: ProfileContext, reference: AddressBookReference, write = false) {
    const authority = await authorizeAddressBookIn(context, reference, write), id = bookId(context.access.tenantId, authority.owner);
    const existing = await context.store.customerProfile.book(id);
    if (existing && (!same(existing.owner, authority.owner) || existing.tenantId !== context.access.tenantId)) throw new Error("地址簿归属不符");
    const value = existing ?? AddressBook.parse({ id, tenantId: context.access.tenantId, owner: authority.owner, revision: 0,
      defaults: { sender: null, recipient: null }, updatedAt: null, updatedBy: null });
    return { value, label: authority.label };
  }
  private async canManage(context: ProfileContext, reference: AddressBookReference) {
    try { await authorizeAddressBookIn(context, reference, true); return true; }
    catch (error) { if (error instanceof MultimodalError && ["denied", "state_conflict"].includes(error.code)) return false; throw error; }
  }
  private async active(context: ProfileContext, book: AddressBook, id: string) {
    const value = await context.store.customerProfile.address(book.id, id);
    if (!value || value.state !== "active" || value.tenantId !== book.tenantId || value.bookId !== book.id) throw new MultimodalError("not_found", "地址已删除或不可见，请重新选择");
    return value;
  }
  private async saveBook(context: ProfileContext, previous: AddressBook, defaults: AddressBook["defaults"]) {
    const value = AddressBook.parse({ ...previous, revision: previous.revision + 1, defaults, updatedAt: this.clock().toISOString(), updatedBy: context.access.userId });
    await context.store.customerProfile.saveBook(value, previous.revision); return value;
  }
  private receipt(context: ProfileContext, operationId: string, book: AddressBookReference, value: Address, bookRevision: number,
    action: ProfileReceipt["profile"]["action"]) {
    return ProfileReceipt.parse({ operationId, tenantId: context.access.tenantId, enterpriseId: book.kind === "customer" ? book.enterpriseId : null,
      profile: { kind: "address", id: value.id, revision: String(value.revision), action, actorAudience: context.principal.audience,
        book, bookRevision, state: value.state, originalReference: null } });
  }
  catalog(principal: CorePrincipal) {
    return this.run(principal, "addresses:read", async context => {
      const references: AddressBookReference[] = principal.audience === "client" ? [{ kind: "personal" }] : [];
      references.push(...await context.store.customerProfile.customerBookCandidates(context.access.userId, principal.audience === "client" ? "client" : "operator",
        Boolean(context.access.supervisionRead && context.access.dataScope === "all")));
      const books = [];
      for (const reference of references) {
        try { const authority = await authorizeAddressBookIn(context, reference); books.push({ reference, label: authority.label, canManage: await this.canManage(context, reference) }); }
        catch (error) { if (error instanceof MultimodalError && ["denied", "not_found"].includes(error.code)) continue; throw error; }
      }
      return AddressBookCatalog.parse({ books, countries: this.countries });
    });
  }
  page(principal: CorePrincipal, input: unknown, queryInput: unknown) {
    const reference = AddressBookReference.parse(input), query = AddressQuery.parse(queryInput);
    return this.run(principal, "addresses:read", async context => {
      const { value: book } = await this.authorizedBook(context, reference), page = await context.store.customerProfile.page(book.id, query);
      for (const purpose of ["sender", "recipient"] as const) if (book.defaults[purpose]) {
        const current = await this.active(context, book, book.defaults[purpose]!); if (current.purpose !== purpose) throw new Error("默认地址用途不符");
      }
      return AddressPage.parse({ book: reference, bookRevision: book.revision, defaults: book.defaults, canManage: await this.canManage(context, reference),
        rows: page.rows.map(row => addressSummary(row, book)), total: page.total });
    });
  }
  detail(principal: CorePrincipal, input: unknown, id: string) {
    const reference = AddressBookReference.parse(input);
    return this.run(principal, "addresses:read", async context => {
      const { value: book } = await this.authorizedBook(context, reference), value = await this.active(context, book, id);
      return AddressDetail.parse({ book: reference, bookRevision: book.revision, canManage: await this.canManage(context, reference), value,
        isDefault: book.defaults[value.purpose] === value.id, countries: this.countries });
    });
  }
  saveAddress(principal: CorePrincipal, input: unknown) {
    const parsed = SaveAddress.parse(input);
    return this.change(principal, "addresses:manage", "address.saved", parsed, async context => {
      const { value: book } = await this.authorizedBook(context, parsed.book, true); expected(book.revision, parsed.expectedBookRevision);
      const previous = parsed.id ? await this.active(context, book, parsed.id) : undefined; expected(previous?.revision ?? 0, parsed.expectedRevision);
      if (previous && previous.purpose !== parsed.purpose) conflict("地址用途不能改写，请为另一个用途新增地址");
      const fields = validateAddress(parsed.fields, this.countries), now = this.clock().toISOString();
      const value = Address.parse({ id: previous?.id ?? randomUUID(), bookId: book.id, tenantId: book.tenantId, revision: parsed.expectedRevision + 1,
        purpose: parsed.purpose, state: "active", fields, createdBy: previous?.createdBy ?? context.access.userId, createdAt: previous?.createdAt ?? now,
        updatedBy: context.access.userId, updatedAt: now });
      // 先存簿再写地址均在同一原事务；任何一步失败回滚。默认位置只有簿内每用途的一个槽位。
      const next = await this.saveBook(context, book, parsed.makeDefault ? { ...book.defaults, [value.purpose]: value.id } : book.defaults);
      await context.store.customerProfile.saveAddress(value, parsed.expectedRevision);
      return this.receipt(context, parsed.operationId, parsed.book, value, next.revision, "address.saved");
    });
  }
  changeAddress(principal: CorePrincipal, input: unknown) {
    const parsed = ChangeAddress.parse(input);
    return this.change(principal, "addresses:manage", `address.${parsed.action}`, parsed, async context => {
      const { value: book } = await this.authorizedBook(context, parsed.book, true); expected(book.revision, parsed.expectedBookRevision);
      const previous = await this.active(context, book, parsed.id); expected(previous.revision, parsed.expectedRevision);
      const defaults = { ...book.defaults };
      if (parsed.action === "set_default") {
        if (defaults[previous.purpose] === previous.id) conflict("该地址已是此用途默认地址"); defaults[previous.purpose] = previous.id;
      } else if (parsed.action === "clear_default") {
        if (defaults[previous.purpose] !== previous.id) conflict("该地址不是当前默认地址"); defaults[previous.purpose] = null;
      } else if (defaults[previous.purpose] === previous.id) defaults[previous.purpose] = null;
      const next = await this.saveBook(context, book, defaults);
      const value = parsed.action === "delete" ? Address.parse({ ...previous, revision: previous.revision + 1, state: "deleted", updatedBy: context.access.userId, updatedAt: this.clock().toISOString() }) : previous;
      if (parsed.action === "delete") await context.store.customerProfile.saveAddress(value, previous.revision);
      return this.receipt(context, parsed.operationId, parsed.book, value, next.revision,
        parsed.action === "delete" ? "address.deleted" : parsed.action === "set_default" ? "address.default_set" : "address.default_cleared");
    });
  }
  /** MM05原事务内调用：只接受当前可用且精确版本地址；结果随原需求/订单持久化，不在之后回查替换历史。 */
  async defaultAddressReferenceIn(context: ProfileContext, input: AddressBookReference, purpose: "sender" | "recipient"): Promise<AddressReference | null> {
    const reference = AddressBookReference.parse(input), { value: book } = await this.authorizedBook(context, reference), id = book.defaults[purpose];
    if (!id) return null;
    const value = await this.active(context, book, id); if (value.purpose !== purpose) throw new Error("默认地址用途不符");
    return AddressReference.parse({ book: reference, id: value.id, revision: value.revision, purpose });
  }
  async addressSnapshotIn(context: ProfileContext, input: AddressReference): Promise<AddressSnapshot> {
    const reference = AddressReference.parse(input), { value: book } = await this.authorizedBook(context, reference.book);
    const value = await this.active(context, book, reference.id); expected(value.revision, reference.revision);
    if (value.purpose !== reference.purpose) conflict("选用地址用途不符");
    const fields = validateAddress(value.fields, this.countries);
    return AddressSnapshot.parse({ version: "multimodal-address-snapshot-1", tenantId: book.tenantId, owner: book.owner, reference, capturedAt: this.clock().toISOString(), fields, demandAddress: toDemandAddress(fields) });
  }
  private self(context: ProfileContext) { if (context.principal.audience !== "client") denied("账户资料仅供当前客户本人办理"); }
  private async accountIn(context: ProfileContext) {
    this.self(context);
    if (!this.accounts) return AccountView.parse({ tenantId: context.access.tenantId, userId: context.access.userId, availability: "not_connected", revision: null, fields: null, editable: [],
      features: AccountFeature.options.map(id => ({ id, status: "not_connected", detail: id === "password" ? "原客户认证支持强制改密；普通账户安全入口尚未接入" : "该项原身份办理入口尚未接入" })) });
    const value = AccountView.parse(await this.accounts.readIn(context));
    if (value.userId !== context.access.userId || value.tenantId !== context.access.tenantId) denied();
    if (value.availability === "connected" ? !value.revision || !value.fields : value.fields !== null || value.revision !== null || value.editable.length > 0) throw new Error("原身份资料状态不完整");
    return value;
  }
  account(principal: CorePrincipal) { return this.run(principal, "profile:read", context => this.accountIn(context)); }
  saveAccountProfile(principal: CorePrincipal, input: unknown) {
    const parsed = SaveAccountProfile.parse(input);
    return this.change(principal, "profile:manage", "account.saved", parsed, async context => {
      const account = await this.accountIn(context);
      if (!this.accounts?.saveIn || account.availability !== "connected") return conflict("原账号资料保存与验证接点尚未接入");
      if (account.revision !== parsed.expectedRevision) throw new MultimodalError("revision_conflict", "原账户资料已变化");
      if (Object.keys(parsed.changes).some(field => !account.editable.includes(field as typeof account.editable[number]))) denied("原身份合同不允许修改该字段");
      const result = AccountChangeResult.parse(await this.accounts.saveIn(context, parsed));
      return ProfileReceipt.parse({ operationId: parsed.operationId, tenantId: context.access.tenantId, enterpriseId: null,
        profile: { kind: "account", id: context.access.userId, revision: result.revision, action: "account.saved", actorAudience: "client", book: null,
          bookRevision: null, state: result.state, originalReference: result.originalReference } });
    });
  }
  async assertReceiptIn(context: ProfileContext, receipt: StoredProfileReceipt) {
    if (receipt.tenantId !== context.access.tenantId || receipt.actorId !== context.access.userId || receipt.profile.actorAudience !== context.principal.audience) denied();
    if (receipt.profile.kind === "address") {
      if (!receipt.profile.book) denied(); await this.authorizedBook(context, receipt.profile.book!);
    } else { this.self(context); if (receipt.profile.id !== context.access.userId) denied(); }
  }
  originalReceipt(principal: CorePrincipal, id: string, kind: "address" | "account" = "address") {
    return this.run(principal, kind === "address" ? "addresses:read" : "profile:read", async context => {
      const found = await context.store.customerProfile.operation(id); if (found.status !== "recorded") return { status: "unavailable" as const };
      if (found.receipt.profile.kind !== kind) denied();
      await this.assertReceiptIn(context, found.receipt); const { actorId: _actor, fingerprint: _hash, ...receipt } = found.receipt;
      return { status: "recorded" as const, receipt };
    }, false, "original_receipt");
  }
}
