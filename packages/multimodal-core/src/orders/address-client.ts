/** 下单选址消费原本人/组织地址簿；导航只携引用，完整资料每次复权读取，快照由保存事务产生。 */
import { z } from "zod";
import { ClientError, type ClientItem, type ClientPageRequest, type ClientRoute } from "@rental-os/platform-client-contracts";
import { BookDirectoryPage, AddressBookReference, AddressDetail, AddressPage, AddressReference, type AddressSnapshot } from "../customer-profile/contracts";
import { SaveDemand, type DemandPayload } from "./contracts";
import { CustomerOrderDocument } from "./projections";
import type { DemandAddressSelections, DemandAddressSnapshots } from "./address-selection";
import type { ProjectClientDependencies } from "./project-client";
export const ADDRESS_CLIENT_ROUTES = { addressBooks: "transport-address-books", addressChoices: "transport-address-choices", demandAddresses: "transport-demand-addresses" } as const;
const keys = ["origin", "destination", "contact"] as const;
type AddressKey = typeof keys[number];
const labels: Record<AddressKey, string> = { origin: "发货", destination: "收货", contact: "服务联系" };
const kindOf = (request: ClientPageRequest) => z.enum(["transport", "service"]).parse(request.params.draftKind);
const keysOf = (kind: "transport" | "service"): readonly AddressKey[] => kind === "transport" ? ["origin", "destination"] : ["contact"];
const refName = (key: AddressKey) => `${key}Reference`;
function selection(request: ClientPageRequest, key: AddressKey) {
  const value = request.params[refName(key)];
  if (!value) return undefined;
  const ref = AddressReference.parse(JSON.parse(value));
  if (ref.purpose !== (key === "destination" ? "recipient" : "sender")) throw new ClientError("unavailable");
  return ref;
}
function params(request: ClientPageRequest, kind: "transport" | "service") {
  const values: Record<string, string> = { draftKind: kind };
  if (request.params.id) values.id = z.string().uuid().parse(request.params.id);
  for (const key of keysOf(kind)) { const ref = selection(request, key); if (ref) values[refName(key)] = JSON.stringify(ref); }
  return values;
}
const destination = (request: ClientPageRequest, kind: "transport" | "service") => request.params.id ? ADDRESS_CLIENT_ROUTES.demandAddresses : kind === "transport" ? "transport-draft" : "service-draft";
export function addressSnapshotText(snapshot: Pick<AddressSnapshot, "fields" | "reference" | "capturedAt">) {
  const value = snapshot.fields;
  return `${value.countryCode} ${value.province} ${value.city} ${value.district} ${value.street}；${value.contactName} ${value.contactPhone}；邮编 ${value.postalCode || "未填写"}；补充说明 ${value.notes || "无"}；地址版本 ${snapshot.reference.revision}，采纳时间 ${snapshot.capturedAt}`;
}
export function addressSnapshotItems(snapshots: DemandAddressSnapshots | undefined): ClientItem[] {
  return keys.flatMap(key => { const value = snapshots?.[key]; return value ? [{ id: `address-${key}`, title: `${labels[key]}地址快照（${value.owner.kind === "personal" ? "个人地址簿" : "客户组织地址簿"}）`, detail: addressSnapshotText(value) }] : []; });
}
/** 手填必须明确；没有改选的编辑草稿保留原引用，让服务端提交时重核。 */
export function draftAddressInput(request: ClientPageRequest, values: Readonly<Record<string, string>>, kind: "transport" | "service", previous?: DemandPayload) {
  const selections: DemandAddressSelections = {}, payload: Record<string, unknown> = {};
  for (const key of keysOf(kind)) {
    const mode = values[`${key}Mode`]?.trim();
    if (mode && !["手填", "manual", "已选", "selected"].includes(mode)) throw new Error("地址来源请填写手填或已选，留空沿当前选择");
    const ref = selection(request, key), manual = mode === "手填" || mode === "manual";
    if (ref && !manual) { selections[key] = { kind: "reference", reference: ref }; continue; }
    const fieldNames = ["Region", "Address", "ContactName", "ContactPhone"];
    const entered = fieldNames.some(name => Boolean(values[`${key}${name}`]?.trim()));
    if (previous && !manual && !entered) { payload[key] = (previous as unknown as Record<string, unknown>)[key]; continue; }
    if (previous && !manual && entered) throw new Error("修改手填字段前，请明确将地址来源设为手填");
    if ((mode === "已选" || mode === "selected") && !ref) throw new Error("请先选择一个地址，再保存草稿");
    selections[key] = { kind: "manual" };
    payload[key] = { region: values[`${key}Region`], address: values[`${key}Address`], contactName: values[`${key}ContactName`], contactPhone: values[`${key}ContactPhone`], node: null };
  }
  return { payload, selections };
}
export function createOrdersAddressClient({ read, prepare }: ProjectClientDependencies) {
  const preview = async (request: ClientPageRequest, kind: "transport" | "service", scope: Parameters<ClientRoute["load"]>[1], lifetime: Parameters<ClientRoute["load"]>[2]) => {
    const items: ClientItem[] = [];
    for (const key of keysOf(kind)) {
      const ref = selection(request, key);
      if (ref) {
        const detail = AddressDetail.parse(await read(`/my/profile/addresses/${ref.id}`, scope, lifetime, ref.book));
        if (detail.value.id !== ref.id || detail.value.revision !== ref.revision || detail.value.purpose !== ref.purpose || detail.value.state !== "active"
          || detail.value.tenantId !== scope.principal.tenantId || JSON.stringify(detail.book) !== JSON.stringify(ref.book)) throw new ClientError("unavailable");
        const value = detail.value.fields;
        items.push({ id: `selected-${key}`, title: `已选${labels[key]}地址`, detail: `${value.province} ${value.city} ${value.district} ${value.street}；${value.contactName} ${value.contactPhone}；补充说明 ${value.notes || "无"}；版本 ${ref.revision}` });
      }
      items.push({ id: `choose-${key}`, title: `选择${labels[key]}地址或默认地址`, destination: { routeId: ADDRESS_CLIENT_ROUTES.addressBooks, params: { ...params(request, kind), addressKey: key } } });
    }
    return items;
  };
  const selectedKey = (request: ClientPageRequest) => {
    const key = z.enum(keys).parse(request.params.addressKey);
    if (!keysOf(kindOf(request)).includes(key)) throw new ClientError("unavailable"); return key;
  };
  const addressBooks: ClientRoute["load"] = async (request, scope, lifetime) => {
    const kind=kindOf(request), key=selectedKey(request);
    const offset=z.number().int().min(0).max(1000000).parse(Number(request.params.bookOffset??0));
    const page=BookDirectoryPage.parse(await read("/my/profile/address-directory",scope,lifetime,{offset,limit:20}));
    // 地址簿页码不能成为后续地址列表的起点，已选的另一端地址只保留原引用。
    const original={...params(request,kind),addressKey:key};
    const choose=(book:AddressBookReference)=>({routeId:ADDRESS_CLIENT_ROUTES.addressChoices,
      params:{...original,book:JSON.stringify(book)}});
    const browse=(start:number)=>({routeId:ADDRESS_CLIENT_ROUTES.addressBooks,params:{...original,bookOffset:String(start)}});
    const items:ClientItem[]=[{id:"personal",title:"本人地址簿",destination:choose({kind:"personal"})}];
    for(const {reference,customerName,enterpriseName} of page.rows)items.push({
      id:reference.enterpriseId+"-"+reference.customerId,title:customerName,detail:enterpriseName,destination:choose(reference)});
    if(offset)items.push({id:"previous",title:"上一页组织",destination:browse(Math.max(0,offset-20))});
    if(offset+20<page.total)items.push({id:"next",title:"下一页组织",destination:browse(offset+20)});
    return {title:`选择${labels[key]}地址簿`,description:"先选地址，再填写本次需求；组织地址仍按当前客户成员关系读取。",emptyText:"当前没有可读地址簿。",items};
  };
  const addressChoices: ClientRoute["load"] = async (request, scope, lifetime) => {
    const kind = kindOf(request), key = selectedKey(request), book = AddressBookReference.parse(JSON.parse(request.params.book ?? "null"));
    const purpose = key === "destination" ? "recipient" : "sender", offset = z.number().int().min(0).max(1000000).parse(Number(request.params.offset ?? 0));
    const page = AddressPage.parse(await read("/my/profile/addresses", scope, lifetime, { ...book, purpose, offset, limit: 20 }));
    if (JSON.stringify(page.book) !== JSON.stringify(book)) throw new ClientError("unavailable");
    const pick = (id: string, revision: number) => ({ routeId: destination(request, kind), params: { ...params(request, kind), [refName(key)]: JSON.stringify(AddressReference.parse({ book, id, revision, purpose })) } });
    const items: ClientItem[] = page.rows.map(value => {
      if (value.purpose !== purpose) throw new ClientError("unavailable");
      return { id: value.id, title: value.label || `${labels[key]}地址`, detail: `${value.region} · ${value.contact} ${value.phone}`, status: value.isDefault ? "默认" : undefined, destination: pick(value.id, value.revision) };
    });
    const defaultId = page.defaults[purpose];
    if (defaultId && !page.rows.some(value => value.id === defaultId)) {
      const detail = AddressDetail.parse(await read(`/my/profile/addresses/${defaultId}`, scope, lifetime, book));
      if (detail.value.id !== defaultId || detail.value.tenantId !== scope.principal.tenantId || JSON.stringify(detail.book) !== JSON.stringify(book)
        || detail.value.purpose !== purpose || !detail.isDefault || detail.value.state !== "active") throw new ClientError("unavailable");
      items.unshift({ id: "default", title: `使用本簿默认${labels[key]}地址`, destination: pick(detail.value.id, detail.value.revision) });
    }
    const pageParams = { ...params(request, kind), addressKey: key, book: JSON.stringify(book) };
    if (offset) items.push({ id: "previous", title: "上一页", destination: { routeId: ADDRESS_CLIENT_ROUTES.addressChoices, params: { ...pageParams, offset: String(Math.max(0, offset - 20)) } } });
    if (offset + 20 < page.total) items.push({ id: "next", title: "下一页", destination: { routeId: ADDRESS_CLIENT_ROUTES.addressChoices, params: { ...pageParams, offset: String(offset + 20) } } });
    return { title: `选择${labels[key]}地址`, description: "选择后会显示完整地址供核对；保存与提交均检查原版本。", items, emptyText: "本簿尚无该用途地址，可回需求页手填或在原地址簿维护。" };
  };
  const draft = (kind: "transport" | "service"): ClientRoute["load"] => async (request, scope, lifetime) => ({ title: kind === "transport" ? "保存运输需求草稿" : "保存独立服务草稿",
    description: "可先选择原地址再填需求，或直接手填。保存后核对草稿，再提交询价。", items: await preview(request, kind, scope, lifetime), emptyText: "请填写本次需求。" });
  const existing = async (request: ClientPageRequest, scope: Parameters<ClientRoute["load"]>[1], lifetime: Parameters<ClientRoute["load"]>[2]) => {
    const id = z.string().uuid().parse(request.params.id), record = CustomerOrderDocument.parse(await read(`/my/transport/records/demand/${id}`, scope, lifetime));
    if (record.kind !== "demand" || record.value.id !== id || record.value.tenantId !== scope.principal.tenantId || record.value.requesterUserId !== scope.principal.subjectId
      || record.value.state !== "draft" || record.value.payload.kind !== kindOf(request)) throw new ClientError("unavailable");
    return record.value;
  };
  const demandAddresses: ClientRoute["load"] = async (request, scope, lifetime) => {
    const value = await existing(request, scope, lifetime);
    return { title: "修改草稿地址", description: "未改选的地址保留原引用；已提交的需求按原快照读取。", items: [...addressSnapshotItems(value.addressSnapshots), ...await preview(request, value.payload.kind, scope, lifetime)],
      actionBasis: JSON.stringify({ id: value.id, revision: value.revision }), emptyText: "请选用原地址或明确手填。" };
  };
  return { addressBooks, addressChoices, demandAddresses, transportDraft: draft("transport"), serviceDraft: draft("service"),
    prepareDemandAddresses: prepare(ADDRESS_CLIENT_ROUTES.demandAddresses, "save-demand-addresses", async (request, values, operationId, scope, lifetime) => {
      const previous = await existing(request, scope, lifetime);
      if (request.actionBasis !== JSON.stringify({ id: previous.id, revision: previous.revision })) throw new ClientError("unavailable");
      const input = draftAddressInput(request, values, previous.payload.kind, previous.payload), payload = { ...previous.payload } as Record<string, unknown>;
      for (const key of keysOf(previous.payload.kind)) delete payload[key];
      return { path: "/my/transport/demands", body: SaveDemand.parse({ operationId, id: previous.id, expectedRevision: previous.revision, evidence: values.evidence,
        payload: { ...payload, ...input.payload }, addressSelections: input.selections }) };
    }) };
}
