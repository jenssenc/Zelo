/** 官网地址与本人资料消费原Client合同；只保存原操作定位，失应答不换号重做，不创建身份/密码流程。 */
import { z } from "zod";
import { customerLinkRoutes } from "../portal/account-applications/link-client";
import { relationships } from "../portal/account-applications/organization-client";
import { MyTransferOptions, OrganizationPageQuery } from "../portal/account-applications/organization-contracts";
import { createVerificationClient, verificationHome } from "../customer-verification/client";
export { createVerificationClient, verificationForm } from "../customer-verification/client";
import { closureImpactRoutes, impactHome } from "./closure-impact";
import { ClientError, type ClientAction, type ClientActionField, type ClientItem, type ClientLifetime, type ClientOperationReference,
  type ClientOperationResult, type ClientPageRequest, type ClientRoute, type ClientScope, type ClientSessionPort } from "@rental-os/platform-client-contracts";
import { AccountView, BookDirectoryPage, AddressBookReference, AddressDetail, AddressFields, AddressPage, AddressPurpose, ChangeAddress, ProfileReceipt,
  ProfileReceiptLookup, SaveAccountProfile, SaveAddress } from "./contracts";
export interface ProfileClientRequest {
  request(path: string, options: { method: "get" | "post"; query?: Record<string, unknown>; body?: unknown; retryAuthentication?: false }, lifetime: ClientLifetime): Promise<unknown>;
}
export const PROFILE_ROUTES = { books: "profile-address-books", addresses: "profile-addresses", address: "profile-address", choose: "profile-address-select", create: "profile-address-create",
  edit: "profile-address-edit", account: "profile-account", editAccount: "profile-account-edit" } as const;
const text = (zh: string, en = zh) => ({ "zh-CN": zh, "en-US": en });
const purposes = { sender: "发货地址", recipient: "收货地址" };
const features = { profile: "账户资料", password: "密码", two_factor: "两步验证", security_questions: "安全问题", verification: "实名认证", identity_bindings: "授权账号", payment_bindings: "支付绑定", closure: "注销申请" };
const accountLabels = { displayName: "显示名", account: "用户名", phone: "电话", email: "邮箱", contactAddress: "联系地址" };
const labels: Record<keyof AddressFields, string> = { label: "地址备注名", contactName: "联系人", contactPhone: "电话", countryCode: "国家或地区", province: "省份", city: "城市", district: "区县", street: "街道与门牌", postalCode: "邮编", notes: "补充说明" };
const contactPage="profile-customer-contact",changeContact=contactPage+"-edit";
const transfers="profile-customer-transfers",bind=transfers+"-bind",release=transfers+"-release";
const contactLabels={nickname:"业务昵称",businessPhone:"业务电话",businessEmail:"业务邮箱",mailingAddress:"通讯地址"};
const actions: Record<string, readonly string[]> = { [changeContact]:["save-contact"],[PROFILE_ROUTES.create]: ["save-address"], [PROFILE_ROUTES.edit]: ["save-address"],
  [bind]:["bind-reference"],[release]:["release-reference"],
  [PROFILE_ROUTES.address]: ["default-address", "delete-address"], [PROFILE_ROUTES.editAccount]: ["save-account"] };
const addressBasis = z.object({ id: z.string().uuid().nullable(), revision: z.number().int().min(0), bookRevision: z.number().int().min(0),
  book: AddressBookReference, purpose: AddressPurpose, countryCode: AddressFields.shape.countryCode, isDefault: z.boolean() }).strict();
function current(scope: ClientScope, lifetime: ClientLifetime) { lifetime.assertCurrent(); if (scope.principal.audience !== "client") throw new ClientError("denied"); }
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
function bookFrom(request: ClientPageRequest) {
  return AddressBookReference.parse(request.params.kind === "personal" ? { kind: "personal" }
    : { kind: request.params.kind, enterpriseId: request.params.enterpriseId, customerId: request.params.customerId });
}
function bookParams(book: AddressBookReference): Record<string, string> { return { ...book }; }
export function createProfileClientPort(http: ProfileClientRequest, session: ClientSessionPort,
  verificationFiles?:Parameters<typeof createVerificationClient>[2]) {
  const read = async (path: string, scope: ClientScope, lifetime: ClientLifetime, query?: Record<string, unknown>) => {
    current(scope, lifetime); const result = await http.request(`/my/profile/${path}`, { method: "get", query }, lifetime); current(scope, lifetime); return result;
  };
  const detail = async (request: ClientPageRequest, scope: ClientScope, lifetime: ClientLifetime) => {
    const book = bookFrom(request), id = z.string().uuid().parse(request.params.id);
    const result = AddressDetail.parse(await read(`addresses/${id}`, scope, lifetime, bookParams(book)));
    if (!same(result.book, book) || result.value.id !== id || result.value.tenantId !== scope.principal.tenantId) throw new ClientError("denied");
    return result;
  };
  const accountValue = async (scope: ClientScope, lifetime: ClientLifetime) => {
    const result = AccountView.parse(await read("account", scope, lifetime));
    if (result.tenantId !== scope.principal.tenantId || result.userId !== scope.principal.subjectId) throw new ClientError("denied"); return result;
  };
  const accept = (input: unknown, reference: ClientOperationReference, scope: ClientScope): ClientOperationResult => {
    const receipt = ProfileReceipt.parse(input), action = receipt.profile.action;
    if (receipt.tenantId !== scope.principal.tenantId || receipt.operationId !== reference.operationKey || receipt.profile.actorAudience !== "client"
      || reference.targetId !== "new-address" && receipt.profile.id !== reference.targetId
      || reference.actionId === "save-address" && action !== "address.saved" || reference.actionId === "delete-address" && action !== "address.deleted"
      || reference.actionId === "default-address" && !["address.default_set", "address.default_cleared"].includes(action)
      || ["save-account","save-contact","bind-reference","release-reference"].includes(reference.actionId)
        && (action !== "account.saved" || receipt.profile.id !== scope.principal.subjectId
        || (reference.actionId==="save-contact")!==(receipt.profile.originalReference==="business-contact:"+reference.operationKey)
        || (reference.actionId.endsWith("-reference"))!==(receipt.profile.originalReference==="transfer-reference:"+reference.operationKey)))
      throw new ClientError("unavailable");
    return { status: "recorded", reference, message: receipt.profile.state === "pending_verification" ? "原身份服务已受理，请回读验证状态；资料尚未确认为已生效。"
      : receipt.profile.state === "deleted" ? "地址已删除；原订单快照保留，编辑中的需求请重新选择地址。" : "原操作已记录，请重新读取资料。" };
  };
  const readReceipt: ClientAction["readReceipt"] = async (reference, scope, lifetime) => {
    current(scope, lifetime);
    if (reference.coreId !== "multimodal" || !actions[reference.routeId]?.includes(reference.actionId)) throw new ClientError("denied");
    const id = z.string().uuid().parse(reference.operationKey), domain = ["save-account","save-contact","bind-reference","release-reference"].includes(reference.actionId) ? "account" : "address";
    const found = ProfileReceiptLookup.parse(await read(`${domain}-operations/${id}`, scope, lifetime));
    return found.status === "recorded" ? accept(found.receipt, reference, scope) : { status: "unknown", reference };
  };
  const prepare = (routeId: string, actionId: string, build: (request: ClientPageRequest, values: Readonly<Record<string, string>>, scope: ClientScope, life: ClientLifetime, operationId: string) => Promise<{ path: string; body: unknown; targetId: string }>): ClientAction["prepare"] =>
    async (request, values, scope, lifetime) => {
      current(scope, lifetime); const operationId = crypto.randomUUID(), prepared = await build(request, values, scope, lifetime, operationId); current(scope, lifetime);
      const body = JSON.parse(JSON.stringify(prepared.body)), reference = Object.freeze({ operationKey: operationId, coreId: "multimodal", routeId, actionId, targetId: prepared.targetId });
      let dispatched = false;
      return { reference, async execute(active) {
        current(scope, active); if (dispatched) return readReceipt(reference, scope, active); dispatched = true;
        try { const result = await http.request(`/my/profile/${prepared.path}`, { method: "post", body, retryAuthentication: false }, active); current(scope, active); return accept(result, reference, scope); }
        catch (error) {
          current(scope, active); const response = (error as { response?: { status?: number; data?: { code?: string } } })?.response;
          const rejected = response?.status === 400 && response.data?.code === "input_invalid" || response?.status === 403 && response.data?.code === "denied"
            || response?.status === 404 && response.data?.code === "not_found" || response?.status === 409 && ["revision_conflict", "state_conflict"].includes(response.data?.code ?? "");
          return rejected ? { status: "rejected", reference, message: "资料未保存，请核对输入和最新版本。" } : { status: "unknown", reference };
        }
      } };
    };
  const books: ClientRoute["load"] = async (request, scope, lifetime) => {
    const offset=z.coerce.number().int().min(0).max(1000000).parse(request.params?.offset??0);
    const {rows,total}=BookDirectoryPage.parse(await read("address-directory",scope,lifetime,{offset,limit:20}));
    const items:ClientItem[]=[{id:"personal",title:"本人地址簿",destination:{routeId:PROFILE_ROUTES.addresses,params:{kind:"personal"}}}];
    for(const row of rows)items.push({id:row.reference.enterpriseId+"-"+row.reference.customerId,title:row.customerName,detail:row.enterpriseName,
      status:row.canManage?"可维护":"只读",destination:{routeId:PROFILE_ROUTES.addresses,params:bookParams(row.reference)}});
    if(offset)items.push({id:"previous",title:"上一页组织",destination:{routeId:PROFILE_ROUTES.books,params:{offset:String(Math.max(0,offset-20))}}});
    if(offset+20<total)items.push({id:"next",title:"下一页组织",destination:{routeId:PROFILE_ROUTES.books,params:{offset:String(offset+20)}}});
    return { title: "地址簿", description: "本人和客户组织分别管理。下单采用确认时快照，后续修改不会改写历史订单。", emptyText: "暂无当前可读的地址簿。",
      items };
  };
  const addresses: ClientRoute["load"] = async (request, scope, lifetime) => {
    const book = bookFrom(request), offset = z.coerce.number().int().min(0).max(1000000).parse(request.params.offset ?? 0);
    const page = AddressPage.parse(await read("addresses", scope, lifetime, { ...bookParams(book), offset, limit: 20 }));
    if (!same(page.book, book)) throw new ClientError("denied");
    const items: ClientItem[] = page.rows.map(row => ({ id: row.id, title: row.label || purposes[row.purpose], detail: `${row.contact} · ${row.phone} · ${row.region}`,
      status: `${purposes[row.purpose]}${row.isDefault ? " · 默认" : ""}`, destination: { routeId: PROFILE_ROUTES.address, params: { ...bookParams(book), id: row.id } } }));
    if (page.canManage) items.unshift({ id: "create", title: "新增地址", destination: { routeId: PROFILE_ROUTES.choose, params: bookParams(book) } });
    if (offset) items.push({ id: "previous", title: "上一页", destination: { routeId: PROFILE_ROUTES.addresses, params: { ...bookParams(book), offset: String(Math.max(0, offset - 20)) } } });
    if (offset + 20 < page.total) items.push({ id: "next", title: "下一页", destination: { routeId: PROFILE_ROUTES.addresses, params: { ...bookParams(book), offset: String(offset + 20) } } });
    return { title: book.kind === "personal" ? "本人地址簿" : "客户组织地址簿", description: `共 ${page.total} 条地址；未设置默认时需明确选取。`, items, emptyText: "尚未保存地址。" };
  };
  const address: ClientRoute["load"] = async (request, scope, lifetime) => {
    const data = await detail(request, scope, lifetime), value = data.value;
    const items: ClientItem[] = [{ id: "purpose", title: purposes[value.purpose], status: data.isDefault ? "本用途默认" : "非默认" },
      ...Object.entries(value.fields).map(([id, content]) => ({ id, title: labels[id as keyof AddressFields], detail: content || "未填写" }))];
    if (data.canManage) items.push({ id: "edit", title: "编辑地址", destination: { routeId: PROFILE_ROUTES.edit, params: { ...bookParams(data.book), id: value.id } } });
    return { title: value.fields.label || "地址详情", description: "删除默认只清除选择；地址变更不修改已确认订单。", items, emptyText: "当前地址不可用。",
      actionBasis: JSON.stringify(addressBasis.parse({ id: value.id, revision: value.revision, bookRevision: data.bookRevision, book: data.book,
        purpose: value.purpose, countryCode: value.fields.countryCode, isDefault: data.isDefault })) };
  };
  const create: ClientRoute["load"] = async (request, scope, lifetime) => {
    const book = bookFrom(request);
    const page = AddressPage.parse(await read("addresses", scope, lifetime, { ...bookParams(book), limit: 1, offset: 0 }));
    if(!same(page.book,book) || !page.canManage)throw new ClientError("denied");
    if(!page.countries)throw new ClientError("unavailable");
    const base = { title: "新增地址", emptyText: "没有当前可用选项。" };
    if (!request.params.purpose) return { ...base, items: Object.entries(purposes).map(([purpose, title]) => ({ id: purpose, title,
      destination: { routeId: PROFILE_ROUTES.choose, params: { ...bookParams(book), purpose } } })) };
    const purpose = AddressPurpose.parse(request.params.purpose);
    if (!request.params.countryCode) return { ...base, items: page.countries.map(row => ({ id: row.countryCode, title: row.label,
      destination: { routeId: PROFILE_ROUTES.create, params: { ...bookParams(book), purpose, countryCode: row.countryCode } } })) };
    const country = page.countries.find(row => row.countryCode === request.params.countryCode); if (!country) throw new ClientError("unavailable");
    return { ...base, description: "填写联系人、可联络电话、街道与门牌；保存不会自动设为默认，保存后可明确设置。",
      items: [{ id: "scope", title: purposes[purpose], detail: country.label }, { id: "required", title: "本地区必填项", detail: country.required.map(field => labels[field]).join("、") }],
      actionBasis: JSON.stringify(addressBasis.parse({ id: null, revision: 0, bookRevision: page.bookRevision, book, purpose, countryCode: country.countryCode, isDefault: false })) };
  };
  const edit: ClientRoute["load"] = async (request, scope, lifetime) => {
    const result = await address(request, scope, lifetime), data = await detail(request, scope, lifetime);
    if (!data.canManage) throw new ClientError("denied");
    return { ...result, title: "编辑地址", description: "仅填写需要修改的项；留空保留原值。备注名、邮编、补充说明可填“清空”。用途与地区保持原值。" };
  };
  const save = (editing: boolean) => prepare(editing ? PROFILE_ROUTES.edit : PROFILE_ROUTES.create, "save-address", async (request, values, scope, life, operationId) => {
    const basis = addressBasis.parse(JSON.parse(request.actionBasis ?? "null")), book = bookFrom(request);
    if (!same(basis.book, book)) throw new ClientError("denied");
    let fields: Record<string, string>;
    if (editing) {
      const data = await detail(request, scope, life);
      if (!data.canManage || basis.id !== data.value.id || basis.revision !== data.value.revision || basis.bookRevision !== data.bookRevision
        || basis.purpose !== data.value.purpose || basis.countryCode !== data.value.fields.countryCode) throw new ClientError("unavailable");
      fields = { ...data.value.fields };
      for (const field of Object.keys(AddressFields.shape)) if (field !== "countryCode" && values[field]?.trim())
        fields[field] = ["label", "postalCode", "notes"].includes(field) && values[field].trim() === "清空" ? "" : values[field].trim();
    } else {
      if (basis.id !== null || basis.revision !== 0 || basis.purpose !== request.params.purpose || basis.countryCode !== request.params.countryCode) throw new ClientError("unavailable");
      const page = AddressPage.parse(await read("addresses", scope, life, { ...bookParams(book), offset: 0, limit: 1 }));
      if (!page.canManage || page.bookRevision !== basis.bookRevision) throw new ClientError("unavailable");
      fields = Object.fromEntries(Object.keys(AddressFields.shape).map(field => [field, field === "countryCode" ? basis.countryCode : values[field]?.trim() ?? ""]));
    }
    return { path: "addresses", targetId: basis.id ?? "new-address", body: SaveAddress.parse({ operationId, book, ...(basis.id ? { id: basis.id } : {}),
      expectedRevision: basis.revision, expectedBookRevision: basis.bookRevision, purpose: basis.purpose, fields, makeDefault: false }) };
  });
  const change = (deleting: boolean) => prepare(PROFILE_ROUTES.address, deleting ? "delete-address" : "default-address", async (request, _values, scope, life, operationId) => {
    const basis = addressBasis.parse(JSON.parse(request.actionBasis ?? "null")), data = await detail(request, scope, life);
    if (!data.canManage || !same(basis.book, data.book) || basis.id !== data.value.id || basis.revision !== data.value.revision || basis.bookRevision !== data.bookRevision
      || basis.isDefault !== data.isDefault) throw new ClientError("unavailable");
    return { path: "address-actions", targetId: data.value.id, body: ChangeAddress.parse({ operationId, book: data.book, id: data.value.id, expectedRevision: data.value.revision,
      expectedBookRevision: data.bookRevision, action: deleting ? "delete" : data.isDefault ? "clear_default" : "set_default" }) };
  });
  const account: ClientRoute["load"] = async (_request, scope, lifetime) => {
    const data = await accountValue(scope, lifetime), currentSession = session.getSnapshot();
    if (currentSession.status !== "authenticated" || currentSession.scope.principal.tenantId !== scope.principal.tenantId || currentSession.scope.principal.subjectId !== scope.principal.subjectId
      || currentSession.scope.sessionRevision !== scope.sessionRevision || currentSession.scope.authorizationRevision !== scope.authorizationRevision) throw new ClientError("stale");
    const items: ClientItem[] = [{ id: "name", title: "账户显示名", detail: data.fields?.displayName ?? currentSession.displayName },
      { id: "tenant", title: "所属租户", detail: currentSession.tenantName }, { id: "identity", title: "客户主体", detail: "登录账号、客户组织和地址联系人分别管理；地址簿不变更实名或登录身份。" },
      { id: "account", title: "登录账号", detail: data.fields?.account ?? "原接口未提供" },
      { id: "phone", title: "账户电话", detail: data.fields?.phone.value ?? "原接口未提供", status: data.fields?.phone.verification === "verified" ? "原身份已验证" : "未取得已验证结果" },
      { id: "email", title: "账户邮箱", detail: data.fields?.email.value ?? "原接口未提供", status: data.fields?.email.verification === "verified" ? "原身份已验证" : "未取得已验证结果" },
      { id: "contact", title: "账户联系地址", detail: data.fields?.contactAddress ?? "原接口未提供" },
      { id: "addresses", title: "管理收发地址", destination: { routeId: PROFILE_ROUTES.books } },
      { id: "relationships", title: "我的客户身份与业务范围", destination: { routeId: relationships } },
      { id: "customer-links", title: "申请关联客户或查看进度", destination: { routeId: "profile-customer-links" } },
      ...(data.businessContact?[{id:"business-contact",title:"本人业务联系资料",destination:{routeId:contactPage}}]:[]),
      { id: "customer-verification", title: "货主实名与企业认证", destination: { routeId: verificationHome } },
      { id: "closure-impact", title: "注销前核对在办业务", destination: { routeId: impactHome } },
      ...(data.transferAccess?[{id:"transfer-references",title:"本人对公转账账户引用",destination:{routeId:transfers}}]:[]),
      ...data.features.filter(row=>row.id!=="verification").map(row => ({ id: row.id, title: features[row.id], detail: row.detail, status: row.status === "available" ? "原接口已提供" : "未接入" }))];
    return { title: "本人账户资料", description: "身份、安全和验证沿原账号办理；退出使用公共页面的退出入口。", items, emptyText: "原身份资料尚不可用。", actionBasis: JSON.stringify({ revision: data.revision }) };
  };
  const editAccount: ClientRoute["load"] = async (request, scope, life) => {
    const data = await accountValue(scope, life); if (!data.editable.length || !data.revision) throw new ClientError("unavailable");
    return { ...await account(request, scope, life), title: "修改本人资料", description: `仅填写需要修改的项。允许项：${data.editable.map(field => accountLabels[field]).join("、")}。电话邮箱的生效与验证由原身份服务决定。` };
  };
  const transferPage=async(req:ClientPageRequest,scope:ClientScope,life:ClientLifetime)=>{
    const query=OrganizationPageQuery.parse(req.params?.after===undefined?{}:{after:req.params.after});
    const data=MyTransferOptions.parse(await read("transfer-references",scope,life,query));
    if(data.tenantId!==scope.principal.tenantId || data.userId!==scope.principal.subjectId)throw new ClientError("denied");
    return data;
  };
  const transferOption=async(req:ClientPageRequest,scope:ClientScope,life:ClientLifetime,activate:boolean)=>{
    const basis=z.string().regex(/^[0-9a-f]{64}$/).parse(req.params.basis);
    const item=(await transferPage(req,scope,life)).rows.find(r=>r.basis===basis);
    if(!item?.canChange || item.active===activate)throw new ClientError("denied");
    return item;
  };
  const transferAction=(activate:boolean):ClientRoute=>{
    const routeId=activate?bind:release,actionId=activate?"bind-reference":"release-reference";
    const title=activate?"绑定对公转账引用":"解除本人引用";
    return {id:routeId,label:text(title),load:async(req,scope,life)=>{
      const v=await transferOption(req,scope,life,activate);
      return {title,description:"仅变更本人的业务引用，不发起付款、不改变退款路径或其他成员的使用权。",
        items:[{id:"account",title:v.accountName,detail:v.bankName+" · 尾号 "+v.tail},
          {id:"company",title:"服务企业",detail:v.enterprise}],emptyText:"",actionBasis:v.basis};
    },actions:[{id:actionId,label:text("确认"+title),readReceipt,prepare:prepare(routeId,actionId,async(req,_values,scope,life,operationId)=>{
      const v=await transferOption(req,scope,life,activate);
      if(v.basis!==req.actionBasis)throw new ClientError("stale");
      const {enterpriseId,partyId,accountId,basis}=v;
      return {path:"account",targetId:scope.principal.subjectId,body:SaveAccountProfile.parse({operationId,
        expectedRevision:String(v.revision),changes:{transferReference:{enterpriseId,partyId,accountId,basis,active:activate}}})};
    })}]};
  };
  const transferRoutes:ClientRoute[]=[{id:transfers,label:text("本人对公转账引用"),load:async(req,scope,life)=>{
    const {rows,next}=await transferPage(req,scope,life),after=req.params?.after;
    const items:ClientItem[]=rows.map(v=>({id:v.basis,title:v.accountName+" · "+v.bankName+" · 尾号 "+v.tail,detail:v.enterprise,
      status:v.usable?"已绑定":v.active?"来源已变化，请解除后重新核对":"可绑定",
      ...(v.canChange?{destination:{routeId:v.active?release:bind,params:{basis:v.basis,...(after?{after}:{})}}}:{})}));
    if(!rows.length && (next || after))items.push({id:"none",title:"本页组织暂无可引用的账户"});
    if(next)items.push({id:"next",title:"下一页组织",destination:{routeId:transfers,params:{after:next}}});
    if(after)items.push({id:"first",title:"返回第一页",destination:{routeId:transfers}});
    return {title:"本人对公转账引用",description:"仅用于本组织与对应服务企业的对公转账核对。此处不办理代扣或线上签约。",
      items,
      emptyText:"暂无可用的已核实账户，请联系服务企业财务核对客户组织和账户。"};
  }},transferAction(true),transferAction(false)];
  return { books, addresses, address, create, edit, account, editAccount, readReceipt, transferRoutes,
    impact:closureImpactRoutes(http,session),
    links:customerLinkRoutes(http,session,async(scope,life)=>!!(await accountValue(scope,life)).transferAccess),
    async contact(_request:ClientPageRequest,scope:ClientScope,life:ClientLifetime,edit=false) {
      const v=(await accountValue(scope,life)).businessContact;
      if(!v || edit && !v.canEdit)throw new ClientError("unavailable");
      const items:ClientItem[]=(Object.keys(contactLabels) as (keyof typeof contactLabels)[]).map(k=>({id:k,title:contactLabels[k],detail:v[k]??"未填写"}));
      if(v.canEdit && !edit)items.push({id:"edit-contact",title:"修改联系资料",destination:{routeId:changeContact}});
      return {title:edit?"修改业务联系资料":"本人业务联系资料",description:edit
        ?"留空保留原值，填写“清除”可删除该项。不能修改登录或找回方式。":"仅用于本人业务联系，不改变登录、找回方式或已签单据。",
        items,
        emptyText:"尚未填写",actionBasis:v.canEdit?String(v.revision):undefined};
    },
    saveContact:prepare(changeContact,"save-contact",async(req,values,scope,life,operationId)=>{
      const v=(await accountValue(scope,life)).businessContact;
      if(!v?.canEdit || String(v.revision)!==req.actionBasis)throw new ClientError("unavailable");
      const businessContact=Object.fromEntries(Object.entries(values).filter(([,x])=>x.trim())
        .map(([k,x])=>[k,x.trim()==="清除"?null:x.trim()]));
      if(!Object.keys(businessContact).length)throw new ClientError("unavailable");
      return {path:"account",targetId:scope.principal.subjectId,body:SaveAccountProfile.parse({
        operationId,expectedRevision:req.actionBasis,changes:{businessContact}})};
    }),
    verification:createVerificationClient(http,session,verificationFiles),
    prepareCreate: save(false), prepareEdit: save(true), prepareDefault: change(false), prepareDelete: change(true),
    prepareAccount: prepare(PROFILE_ROUTES.editAccount, "save-account", async (request, values, scope, life, operationId) => {
      const basis = z.object({ revision: z.string().min(1) }).strict().parse(JSON.parse(request.actionBasis ?? "null")), data = await accountValue(scope, life);
      if (data.revision !== basis.revision || !data.editable.length) throw new ClientError("unavailable");
      const changes = Object.fromEntries(Object.entries(values).filter(([, value]) => value.trim()).map(([key, value]) => [key, value.trim()]));
      if (Object.keys(changes).some(key => !data.editable.includes(key as typeof data.editable[number]))) throw new ClientError("denied");
      return { path: "account", targetId: scope.principal.subjectId, body: SaveAccountProfile.parse({ operationId, expectedRevision: basis.revision, changes }) };
    }) };
}
export function customerProfileRoutes(port: ReturnType<typeof createProfileClientPort>, options: { accountEditing?: boolean } = {}): ClientRoute[] {
  const fields = (editing: boolean): ClientActionField[] => Object.entries(labels).filter(([id]) => id !== "countryCode").map(([name, label]) => ({
    name, label: text(label), kind: name === "notes" ? "textarea" : "text", required: !editing && ["contactName", "contactPhone", "street"].includes(name),
    maxLength: name === "notes" ? 500 : name === "street" ? 300 : name === "postalCode" ? 20 : ["label", "contactName"].includes(name) ? 80 : 40 }));
  const routes: ClientRoute[] = [
    ...port.links,
    ...port.verification.routes,
    ...port.transferRoutes,
    ...port.impact,
    {id:contactPage,label:text("业务联系资料"),load:port.contact},
    {id:changeContact,label:text("修改业务联系资料"),load:(req,scope,life)=>port.contact(req,scope,life,true),
      actions:[{id:"save-contact",label:text("保存业务联系资料"),
      fields:Object.entries(contactLabels).map(([name,label])=>({name,label:text(label),kind:"text",
        maxLength:name==="nickname"?80:name==="businessPhone"?40:name==="businessEmail"?254:500})),
      prepare:port.saveContact,readReceipt:port.readReceipt}]},
    { id: PROFILE_ROUTES.books, label: text("地址簿"), navigation: true, load: port.books },
    { id: PROFILE_ROUTES.addresses, label: text("地址列表"), load: port.addresses },
    { id: PROFILE_ROUTES.choose, label: text("选择收发用途"), load: port.create },
    { id: PROFILE_ROUTES.address, label: text("地址详情"), load: port.address, actions: [
      { id: "default-address", label: text("设为默认或清除当前默认"), prepare: port.prepareDefault, readReceipt: port.readReceipt },
      { id: "delete-address", label: text("确认删除地址"), prepare: port.prepareDelete, readReceipt: port.readReceipt }] },
    { id: PROFILE_ROUTES.create, label: text("新增地址"), load: (request, scope, life) => {
      if (!request.params.purpose || !request.params.countryCode) throw new ClientError("unavailable"); return port.create(request, scope, life);
    }, actions: [{ id: "save-address", label: text("保存地址"), fields: fields(false), prepare: port.prepareCreate, readReceipt: port.readReceipt }] },
    { id: PROFILE_ROUTES.edit, label: text("编辑地址"), load: port.edit, actions: [{ id: "save-address", label: text("保存地址修改"), fields: fields(true), prepare: port.prepareEdit, readReceipt: port.readReceipt }] },
    { id: PROFILE_ROUTES.account, label: text("本人账户"), navigation: true, load: async (request, scope, life) => {
      const page = await port.account(request, scope, life); return options.accountEditing ? { ...page, items: [...page.items, { id: "edit", title: "修改本人资料", destination: { routeId: PROFILE_ROUTES.editAccount } }] } : page;
    } }
  ];
  if (options.accountEditing) routes.push({ id: PROFILE_ROUTES.editAccount, label: text("修改本人资料"), load: port.editAccount, actions: [{ id: "save-account", label: text("提交资料修改"),
    fields: Object.entries(accountLabels).map(([name, label]) => ({ name, label: text(label), kind: "text", maxLength: name === "phone" ? 40 : name === "email" ? 254 : name === "displayName" ? 160 : name === "account" ? 191 : 500 })), prepare: port.prepareAccount, readReceipt: port.readReceipt }] });
  return routes;
}
