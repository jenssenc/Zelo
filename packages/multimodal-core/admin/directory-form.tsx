/** 目录表单沿原Form/SaveButton/未保存保护及操作恢复；字段只准备输入，不在浏览器判定资格或开户成功。 */
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import dayjs, { type Dayjs } from "dayjs";
import { Alert, Button, CorePage, Form, Input, Select, QueryState, UnsavedChangesGuard, useCoreForm, useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { LinkNumber, LinkPreview } from "../src/portal/account-applications/link-contracts";
import { PartyEnterpriseMatch,type CustomerRegistration } from "../src/portal/account-applications/contracts";
import { CustomerApplicationPicker } from "./customer-applications";
import { DatePicker, FormSection, ListSection, RecordDetailStack, RecordFacts } from "@rental-os/platform-admin/ui";
import { MULTIMODAL_HTTP as HTTP } from "@rental-os/multimodal-core/http";
import { EnterpriseSchema } from "@rental-os/multimodal-core/contracts";
import { useEnterpriseOperation, enterpriseOperationFailure } from "./operations";
import { DirectoryStatus, destination, enterpriseQualifications, partyDestination, partyQualifications, permit, options, stateLabels, scopeLabels, memberLabels, qualificationLabels, useDirectoryNavigation } from "./directory-shared";
export const directoryForms = {
  "party-edit": { title: "主体资料", read: "parties:read", write: "parties:manage", route: "saveParty" },
  "party-state": { title: "主体状态管理", read: "parties:read", write: "parties:manage", route: "decideParty" },
  "carrier-link": { title: "关联已入驻物流企业", read: "parties:read", write: "parties:manage", route: "linkCarrier" },
  "customer-link": { title: "核验关联采购企业", read: "parties:read", write: "parties:manage", route: "linkCustomer" },
  "qualification-edit": { title: "资质凭证", read: "qualifications:read", write: "qualifications:manage", route: "saveQualification" },
  "qualification-review": { title: "资质人工核验", read: "qualifications:read", write: "qualifications:manage", route: "verifyQualification" },
  "account-edit": { title: "收付款账户资料", read: "accounts:read", write: "accounts:manage", route: "saveAccount" },
  "account-review": { title: "账户人工核验", read: "accounts:read", write: "accounts:manage", route: "verifyAccount" },
  "customer-member-edit": { title: "客户成员授权", read: "customer-members:read", write: "customer-members:manage", route: "setCustomerMember" }
} as const;
type Values = Record<string, unknown>;
type DirectoryProps = { kind: keyof typeof directoryForms; newCustomer?: boolean; customerRecord?: boolean };
export function DirectoryFormPage(props: DirectoryProps) {
  const { params } = useDirectoryNavigation(), { queryKey } = useCoreRequest();
  return <DirectoryEditor key={JSON.stringify([queryKey, params, props.kind, props.newCustomer, props.customerRecord])} {...props} />;
}
function DirectoryEditor({ kind, newCustomer = false, customerRecord = false }: DirectoryProps) {
  const { params, can } = useDirectoryNavigation(), { enterpriseId } = params;
  const subjectId = newCustomer ? "customer" : customerRecord ? params.partyId : params.subjectId, recordId = newCustomer ? "new" : customerRecord ? params.partyId : params.recordId;
  const config = directoryForms[kind], definition = HTTP[config.route], { request, queryKey } = useCoreRequest();
  const [form] = Form.useForm<Values>(), operation = useEnterpriseOperation(enterpriseId), initialized = useRef(false);
  const [application,setApplication]=useState<CustomerRegistration>();
  const manual=useRef<Values>({});
  const isNew = !customerRecord && recordId === "new", customerLink = kind === "customer-link", linkForm = kind === "carrier-link" || customerLink;
  const partyForm = kind === "party-edit" || kind === "party-state" || linkForm;
  const accountForm = kind.startsWith("account-"), qualificationForm = kind.startsWith("qualification-"), review = kind.endsWith("review");
  const partyId = subjectId === "enterprise" ? null : subjectId, base = `/enterprises/${enterpriseId}`;
  const subject = useQuery({ queryKey: [...queryKey, "form-subject", enterpriseId, subjectId, kind], queryFn: async ({ signal }) => {
    if (partyForm || partyId === null) return EnterpriseSchema.parse(await request(base, { signal }));
    const party = HTTP.party.response.parse(await request(`${base}/parties/${partyId}`, { signal }));
    if (party.enterpriseId !== enterpriseId || party.id !== partyId || kind === "customer-member-edit" && party.kind !== "customer")
      throw new Error("请重新核对当前企业与主体档案");
    return party;
  }, meta: { liveRefresh: false } });
  const query = useQuery<Values>({ queryKey: [...queryKey, "directory-form", enterpriseId, subjectId, kind, recordId], enabled: !isNew,
    queryFn: async ({ signal }) => {
      if (partyForm) {
        const party = HTTP.party.response.parse(await request(`${base}/parties/${recordId}`, { signal }));
        if (party.enterpriseId!==enterpriseId || party.id!==recordId || customerRecord && party.kind!=="customer"
          || linkForm && party.kind!==(customerLink?"customer":"carrier")) throw new Error("请核对当前企业、档案及关联类型");
        return party;
      }
      const path = accountForm ? `${base}/accounts` : qualificationForm ? `${base}/qualifications` : `${base}/parties/${partyId}/members`;
      const response = await request(path, { params: partyId ? { partyId } : {}, signal });
      const rows = accountForm ? HTTP.accounts.response.parse(response) : qualificationForm ? HTTP.qualifications.response.parse(response) : HTTP.customerMembers.response.parse(response);
      const value = rows.find(row => ("id" in row ? row.id : row.userId) === recordId);
      if (!value || value.enterpriseId !== enterpriseId || "userId" in value && value.partyId !== partyId)
        throw new Error("原记录不存在或不可见，请返回列表重新读取");
      return value;
    }, meta: { liveRefresh: false } });
  const previous = query.error ? undefined : query.data;
  const membership = useRef<Values | undefined>(undefined);
  const session = useCoreSession();
  const [number, setNumber] = useState(""), [selected, select] = useState<LinkPreview>();
  const [lookup, inspect] = useState<{number:string; attempt:number}>();
  const linking = kind === "customer-member-edit" && isNew;
  const canPreview = linking && !!partyId && can("parties:read") && can("customer-members:read") && can(config.write)
    && subject.isSuccess && !subject.isFetching && !subject.isPlaceholderData && subject.data.state === "active";
  const preview = useQuery({ queryKey:[...queryKey,"member-link",enterpriseId,partyId,lookup?.attempt], gcTime:0,
    enabled:canPreview && !!lookup && !selected, retry:false, refetchOnWindowFocus:false, meta:{liveRefresh:false},
    queryFn:async ({signal})=>{
      if (!lookup || !partyId) throw new Error("请填写客户提供的关联申请号");
      const data = LinkPreview.parse(await request(base+"/parties/"+partyId+"/member-link-preview", {
        method:"post", data:{number:lookup.number}, signal, retryAuthentication:false
      }));
      if (!session.isCurrent("multimodal") || data.number!==lookup.number || data.enterpriseId!==enterpriseId
        || data.partyId!==partyId || data.partyRevision!==subject.data?.revision) throw new Error("客户资料发生变化，请重新核对");
      return data;
    }});
  const candidate = canPreview && preview.isSuccess && !preview.isFetching && !preview.isPlaceholderData
    && preview.data.number===number && preview.data.partyRevision===subject.data?.revision ? preview.data : undefined;
  const linkMissing = linking && (!canPreview || !selected || selected.partyRevision!==subject.data?.revision);
  const memberChanged = kind === "customer-member-edit" && !isNew && !!membership.current
    && membership.current.revision !== previous?.revision;
  const revoking = Form.useWatch("active", form) === false && kind === "customer-member-edit";
  const unavailable = !subject.data || subject.isFetching || Boolean(subject.error) || !isNew && (!previous || query.isFetching || Boolean(query.error));
  const linkUnavailable = linkForm && (!previous || previous.entityKind !== "organization" || !previous.registrationCode
    || !!previous.linkedEnterpriseId || subject.data?.id!==enterpriseId || subject.data.state!=="active");
  const revoked = kind === "customer-member-edit" && !isNew && membership.current?.active === false;
  const readOnly = revoked || partyForm && isNew && subject.data?.state !== "active" || !can(config.write) || linkUnavailable || !review && (accountForm || qualificationForm) && !isNew && previous?.state !== "draft";
  const eligible=linkForm && !unavailable && !readOnly && !operation.unknown && !operation.receipt && can("parties:read");
  const match=useQuery({queryKey:[...queryKey,"party-enterprise",enterpriseId,recordId,previous?.revision,kind],
    enabled:eligible,refetchOnWindowFocus:false,gcTime:0,retry:false,meta:{liveRefresh:false},
    queryFn:async({signal})=>{
      const row=PartyEnterpriseMatch.parse(await request(base+"/parties/"+recordId+"/enterprise-match",{signal}));
      if(!session.isCurrent("multimodal") || row.enterpriseId!==enterpriseId || row.partyId!==recordId
        || row.partyRevision!==previous?.revision || row.kind!==previous.kind || row.targetId===enterpriseId
        || row.legalName!==previous.legalName || row.creditCode!==previous.registrationCode)throw new Error("主体资料已变化，请重新读取");
      return row;
    }});
  const [adopted,adopt]=useState<typeof match.data>();
  const exact=eligible && match.isSuccess && !match.isFetching && !match.isPlaceholderData && match.isFetchedAfterMount
    && match.data.partyRevision===previous?.revision ? match.data : undefined;
  const verified=exact?.targetId && adopted?.targetId===exact.targetId && adopted.partyRevision===exact.partyRevision ? exact.targetId : undefined;
  const save = async (values: Values) => {
    if (unavailable || readOnly || memberChanged || linkMissing || linkForm && (!verified || !session.isCurrent("multimodal")))
      throw new Error("请先核对当前可办理资料及关联主体");
    if (linking && (!selected || selected.number!==number || selected.enterpriseId!==enterpriseId || selected.partyId!==partyId
      || values.active!==true || values.role!==selected.role || !session.isCurrent("multimodal"))) throw new Error("请重新核对客户本人申请");
    if (kind === "customer-member-edit" && !isNew && (!membership.current || values.userId !== recordId
      || !values.active && (values.role !== membership.current.role || membership.current.active !== true
        || String(values.evidence).trim() === String(membership.current.evidence).trim())))
      throw new Error("请核对原客户岗位并填写本次变更依据");
    const payload = { ...values, ...(kind === "party-edit" && values.entityKind === "individual" ? { registrationCode: null } : {}),
      expectedRevision: linking ? selected?.previousRevision ?? 0 : isNew ? 0 : previous!.revision,
      ...(linkForm ? {linkedEnterpriseId:verified} : {}),
      ...(application && newCustomer ? {application:{applicationNo:application.applicationNo,revision:application.revision}} : {}),
      ...(linking && selected ? {userId:selected.userId,link:{number:selected.number,partyRevision:selected.partyRevision}} : {}),
      ...(!review && (accountForm || qualificationForm || kind === "party-edit") ? { ...(isNew ? {} : { id: recordId }) } : {}),
      ...(!review && (accountForm || qualificationForm) ? { partyId } : {}) };
    const parsed = definition.body.parse({ ...payload, operationId: crypto.randomUUID() });
    const { operationId: _discarded, ...body } = parsed;
    const path = `/${definition.path.replace(":enterpriseId", encodeURIComponent(enterpriseId)).replace(":partyId", encodeURIComponent(partyForm ? recordId : partyId!)).replace(":recordId", encodeURIComponent(recordId))}`;
    return operation.execute(path, body);
  };
  const editor = useCoreForm({ form, onSave: save, permissions: permit(config.write),
    disabled: unavailable || readOnly || memberChanged || !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt) });
  const busy = editor.busy || operation.busy, disabled = unavailable || memberChanged || readOnly || busy || operation.unknown || Boolean(operation.receipt) || !operation.ready;
  const partyKind = customerRecord ? "customer" : isNew ? subjectId : previous?.kind;
  const entityKind = Form.useWatch("entityKind", form);
  const individual = entityKind === "individual";
  const identityLocked = Boolean(application || previous?.activatedAt || previous?.linkedEnterpriseId);
  useEffect(() => {
    if (initialized.current || unavailable || operation.unknown) return;
    const values: Values = kind === "party-edit" ? Object.fromEntries(["kind", "entityKind", "legalName", "registrationCode", "contactName", "contactPhone", "address", "serviceScopes", "evidence"]
      .map(key => [key, previous?.[key] ?? ({ kind: partyKind, entityKind: "organization", registrationCode: null, serviceScopes: [] } as Values)[key]]))
      : kind === "party-state" ? { state: previous?.state === "active" ? "inactive" : "active", evidence: "" }
      : linkForm ? { evidence: "" }
      : review ? { decision: previous?.state === "draft" ? "verify" : accountForm ? "disable" : "revoke", evidence: "" }
      : qualificationForm ? Object.fromEntries(["category", "title", "certificateNumber", "issuer", "scopes", "validFrom", "validUntil", "validityNote", "evidence"]
        .map(key => [key, previous?.[key] ?? ({ scopes: [], validUntil: null, validityNote: "" } as Values)[key]]))
      : accountForm ? Object.fromEntries(["accountName", "bankName", "accountNumber", "currency", "evidence"].map(key => [key, previous?.[key] ?? (key === "accountName" ? subject.data?.legalName : undefined)]))
      : Object.fromEntries(["userId", "role", "active", "evidence"].map(key => [key, previous?.[key] ?? ({ role: "viewer", active: true } as Values)[key]]));
    if (kind === "customer-member-edit" && !isNew) {
      membership.current = previous;
      if (!readOnly) values.evidence = "";
    }
    form.setFieldsValue(values); initialized.current = true; editor.markClean();
  }, [unavailable, previous, subject.data, operation.unknown]);
  const back = customerRecord ? destination("shipper-detail", { enterpriseId, partyId: recordId }) : newCustomer ? destination("shipper-management") : partyForm ? (isNew ? destination(partyKind === "carrier" ? "carriers" : "customers", { enterpriseId })
    : partyKind === "customer" || partyKind === "carrier" ? partyDestination(partyKind, enterpriseId, recordId)
    : destination("party-detail", { enterpriseId, partyId: recordId }))
    : qualificationForm && partyId === null ? enterpriseQualifications(enterpriseId)
    : qualificationForm && subject.data && "kind" in subject.data && !subject.error ? partyQualifications(subject.data.kind, enterpriseId, subjectId)
    : destination(accountForm ? "accounts" : qualificationForm ? "qualifications" : "customer-members", { enterpriseId, subjectId });
  const title = accountForm ? review ? previous?.state === "verified" ? "停用银行账户" : "核验银行账户"
    : isNew ? "登记银行账户" : readOnly ? "查看银行账户" : "编辑银行账户"
    : qualificationForm ? review ? previous?.state === "verified" ? "撤销资质" : "核验资质" : isNew ? "登记资质" : readOnly ? "资质详情" : "编辑资质" : undefined;
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: accountForm ? "返回银行账户" : qualificationForm ? "返回经营资质" : kind === "party-edit" && isNew ? partyKind === "customer" ? "返回客户列表" : "返回合作承运商" : "返回资料", slot: "navigation", to: back }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", intent: "review", label: "核对原提交", emphasis: "primary", disabled: busy,
    execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt) actions.push({ id: "saved", kind: "navigate", label: "查看保存结果", emphasis: "primary", to: operation.receipt.party
    ? partyDestination(operation.receipt.party.kind, enterpriseId, operation.receipt.party.id) : back });
  else if (!readOnly) actions.push({ id: "save", kind: "save", intent: isNew ? "create" : "confirm", label: customerLink ? "确认关联" : review || kind === "party-state" || linkForm ? "确认办理" : "保存资料",
    emphasis: "primary", permissions: permit(config.write), disabled:disabled || linkMissing || linkForm && !verified, form, onSave: editor.submit });
  const text = (name: string, label: string, max: number, required = true, locked = false) => <Form.Item key={name} name={name} label={label} rules={[{ required }, { max }]}>
    <Input disabled={disabled || locked} maxLength={max} /></Form.Item>;
  const evidence = <Form.Item name="evidence" label={revoking ? "本次撤销原因" : customerLink ? "人工关联核验依据" : review ? "人工核验或撤销依据" : "登记或变更依据"} rules={[{ required: true }, { max: 2000 }]}>
    <Input.TextArea disabled={disabled} placeholder="记录材料编号、提供方、核对结果与取得时间。" /></Form.Item>;
  if (readOnly && !isNew && !review && (qualificationForm || accountForm) && !operation.unknown && !operation.receipt) {
    const display = (key: string) => typeof previous?.[key] === "string" && previous[key] ? String(previous[key]) : "未提供";
    const scopes = Array.isArray(previous?.scopes) ? previous.scopes.map(code => scopeLabels[code as keyof typeof scopeLabels] ?? code).join("、") : "";
    return <CorePage<Values> title={title} actions={actions}>
      <QueryState loading={subject.isPending || query.isPending} error={subject.error ?? query.error}
        onRetry={async () => { await Promise.all([subject.refetch({ throwOnError: true }), query.refetch({ throwOnError: true })]); }}>
        {subject.data && previous && !subject.error && <RecordDetailStack>
          <ListSection title={display(accountForm ? "accountName" : "title")}><RecordFacts items={[
            { key: "state", label: "核验状态", value: <DirectoryStatus state={String(previous.state)} /> },
            { key: "owner", label: "所属主体", value: subject.data.legalName },
            ...(accountForm ? [
              { key: "bank", label: "开户银行", value: display("bankName") },
              { key: "number", label: "账号尾号", value: typeof previous.accountNumber === "string" ? "**** " + previous.accountNumber.slice(-4) : "未提供" },
              { key: "currency", label: "币种", value: display("currency") }
            ] : [
              { key: "number", label: "凭证编号", value: display("certificateNumber") },
              { key: "category", label: "凭证类别", value: qualificationLabels[previous.category as keyof typeof qualificationLabels] ?? "未提供" },
              { key: "issuer", label: "颁发或提供方", value: display("issuer") },
              { key: "validity", label: "有效性", value: <DirectoryStatus state={String(previous.validity ?? previous.state)} /> },
              { key: "dates", label: "有效期", value: display("validFrom") + " 至 " + (previous.validUntil ? display("validUntil") : display("validityNote")) },
              { key: "coverage", label: "覆盖业务", value: scopes || "未注明" }
            ])
          ]} /></ListSection>
          <ListSection title="登记依据"><RecordFacts items={[{ key: "evidence", label: "材料与说明", value: display("evidence"), wide: true }]} /></ListSection>
        </RecordDetailStack>}
      </QueryState>
    </CorePage>;
  }
  return <Form form={form} layout="vertical" {...editor.formProps}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown || Boolean(application || adopted) && !operation.receipt} busy={busy} />
    <CorePage<Values> title={kind === "party-edit" && (partyKind === "customer" || partyKind === "carrier")
      ? `${isNew ? "新增" : "编辑"}${partyKind === "customer" ? "客户" : "合作承运商"}` : title} actions={actions} summary={subject.error || partyForm ? undefined : subject.data?.legalName}>
      <QueryState loading={subject.isPending || !isNew && query.isPending} error={subject.error || query.error}
        onRetry={async () => { await subject.refetch({ throwOnError: true }); if (!isNew) await query.refetch({ throwOnError: true }); }}>{null}</QueryState>
      {partyForm && isNew && subject.data && !subject.error && subject.data.state !== "active" && <Alert type="warning" title="当前服务企业已暂停新增业务" />}
      {operation.receipt && <Alert type="success" title="资料已保存" description="已记录本次办理与原始结果。" />}
      {operation.unknown && <Alert type="warning" title="原提交结果待核对" description={`保留操作号 ${operation.operationId}，请核对原结果。`} />}
      {!operation.unknown && Boolean(operation.failure || editor.error) && <Alert type="error" title="本次办理未保存" description={enterpriseOperationFailure(operation.failure || editor.error)} />}
      {review && previous && <RecordFacts items={[{ key: "record", label: "核验对象", value: String(previous.title ?? previous.accountName) },
        { key: "number", label: accountForm ? "账户号码" : "凭证编号", value: String(previous.accountNumber ?? previous.certificateNumber) },
        { key: "basis", label: "原材料依据", value: String(previous.evidence), wide: true }]} />}
      {partyForm && subject.data && !subject.error && <RecordFacts items={[
        { key: "provider", label: "服务企业", value: subject.data.legalName },
        ...(!isNew && previous && !query.error ? [
          { key: "name", label: partyKind === "customer" ? "客户" : "合作承运商", value: String(previous.legalName) },
          { key: "state", label: "当前状态", value: stateLabels[String(previous.state)] },
          { key: "evidence", label: "原登记依据", value: String(previous.evidence), wide: true }
        ] : [])
      ]} />}
      {newCustomer && !operation.receipt && !unavailable && !readOnly && session.isCurrent("multimodal") &&
        <CustomerApplicationPicker enterpriseId={enterpriseId} selected={application} disabled={disabled} adopt={row=>{
          if(disabled || !initialized.current || !session.isCurrent("multimodal"))return;
          if(row){
            if(row.enterpriseId!==enterpriseId || row.existingPartyId || application)return;
            manual.current=form.getFieldsValue(true);
            const {entityKind,legalName,registrationCode,contactName,contactPhone}=row;
            form.setFieldsValue({entityKind,legalName,registrationCode,contactName,contactPhone,address:"",evidence:""});
          } else form.setFieldsValue(manual.current);
          setApplication(row);
        }}/>}
      {kind === "party-edit" && <>
        <FormSection title={partyKind === "customer" ? "客户信息" : "承运商信息"}>
          <Form.Item name="kind" hidden><Input /></Form.Item>
          <Form.Item name="entityKind" label="主体类型" rules={[{ required: true }]}>
            <Select disabled={disabled || !isNew || identityLocked} options={options(partyKind === "carrier" ? { organization: "企业" } : { organization: "企业", individual: "个人" })} />
          </Form.Item>
          {text("legalName", individual ? "客户姓名" : "企业全称", 160, true, identityLocked)}
          {!individual && <Form.Item name="registrationCode" label="统一社会信用代码" normalize={value => value ? String(value).trim().toUpperCase() : null}
            rules={[{ required: true }, { pattern: /^[0-9A-HJ-NPQRTUWXY]{18}$/, message: "请填写有效18位信用代码" }]}>
            <Input disabled={disabled || identityLocked} maxLength={18} />
          </Form.Item>}
          <Form.Item name="serviceScopes" label="承运服务范围" hidden={partyKind === "customer"} rules={[{ required: partyKind === "carrier" }]}>
            <Select mode="multiple" disabled={disabled || partyKind === "customer" || previous?.state === "active"} options={options(scopeLabels)} />
          </Form.Item>
        </FormSection>
        <FormSection title="联系方式">
          {text("contactName", "联系人", 80, true, !!application)}
          <Form.Item name="contactPhone" label="联系电话" rules={[{ required: true }, { min: 5, max: 40 }]}><Input disabled={disabled || !!application} maxLength={40} /></Form.Item>
          {text("address", "联系地址", 500)}
        </FormSection>
      </>}
      <FormSection title={kind === "party-edit" ? "资料依据" : accountForm ? review ? "核验决定" : "银行资料" : config.title}>
        {kind === "party-state" && <Form.Item name="state" label="目标状态" rules={[{ required: true }]}><Select disabled={disabled}
          options={options(previous?.state === "active" ? { inactive: "停用新增业务，保留历史" } : previous?.state === "draft" && !previous.activatedAt
            ? { active: "启用", deleted: "删除无引用草稿" } : { active: "恢复新增业务" })} /></Form.Item>}
        {linkForm && !operation.unknown && !operation.receipt && <>
          {linkUnavailable && !unavailable && <Alert type="warning" title="当前档案不能关联" description="请核对本企业开通状态、原单位信用代码和已有关系。"/>}
          {eligible && <QueryState loading={match.isFetching || match.isPending} error={match.error} onRetry={()=>match.refetch({throwOnError:true})}>
            {exact?.targetId ? <>
              <RecordFacts items={[{key:"target",label:customerLink?"已开通采购企业":"已入驻物流企业",value:exact.legalName},
                {key:"code",label:"统一社会信用代码",value:exact.creditCode}]}/>
              <Button disabled={disabled} onClick={()=>adopt(verified?undefined:exact)}>
                {verified?"取消选用":"确认是同一主体，选用此企业"}
              </Button>
              <Alert type="info" title={verified?"请填写核验依据后提交":"请核对名称和信用代码"}
                description="关联只确认本档案与该法律主体的对应关系。不会合并历史档案或授予对方企业成员权。"/>
            </> : exact ? <Alert type="info" title="未匹配到同一已开通企业" description="请核对当前档案的法定名称、统一社会信用代码和入驻情况。"/> : null}
          </QueryState>}
        </>}
        {qualificationForm && !review && <>
          <Form.Item name="category" label="凭证类别" rules={[{ required: true }]}><Select disabled={disabled} options={options(qualificationLabels)} /></Form.Item>
          {text("title", "资格名称", 160)}{text("certificateNumber", "凭证编号", 160)}{text("issuer", "颁发或提供方", 160)}
          <Form.Item name="scopes" label="凭证覆盖业务范围"><Select disabled={disabled} mode="multiple" options={options(scopeLabels)} /></Form.Item>
          {(["validFrom", "validUntil"] as const).map(name => <Form.Item key={name} name={name} label={name === "validFrom" ? "生效日期" : "截止日期"}
            rules={[{ required: name === "validFrom" }]} getValueProps={value => ({ value: value ? dayjs(value as string) : null })}
            getValueFromEvent={(value: Dayjs | null) => value?.format("YYYY-MM-DD") ?? null}><DatePicker disabled={disabled} /></Form.Item>)}
          {text("validityNote", "期限说明（无固定到期日时必填）", 500, false)}
        </>}
        {accountForm && !review && <>
          {!readOnly && <Alert type="info" title="户名须与所属主体一致" description="核验账户资料不等于开通在线收款。" />}
          {text("accountName", "账户户名", 160, true, isNew)}{text("bankName", "开户银行及支行", 160)}{text("accountNumber", "账户号码", 80)}
          <Form.Item name="currency" label="币种" rules={[{ required: true }, { pattern: /^[A-Z]{3}$/, message: "填写三位币种代码，如CNY" }]}><Input disabled={disabled} maxLength={3} placeholder="如 CNY" /></Form.Item>
        </>}
        {review && <Form.Item name="decision" label="核验处理" rules={[{ required: true }]}><Select disabled={disabled} options={options(previous?.state === "draft"
          ? { verify: "依据材料确认已核验" } : accountForm ? { disable: "停用账户" } : { revoke: "撤销资格" })} /></Form.Item>}
        {kind === "customer-member-edit" && <>
          {memberChanged && !operation.receipt && <Alert type="warning" title="客户关系已变化，请返回原成员名单核对后重开" />}
          {!isNew && !readOnly && membership.current && <Alert type="info" title="原成员依据" description={String(membership.current.evidence)} />}
          {revoked && <Alert type="info" title="这项授权已撤销" description="如需重新加入，请客户重新提交关联申请，再从成员名单的新增入口核对。"/>}
          {linking ? <>
            <Alert type="info" title="请客户登录官网，在本人账户发起客户关联申请" description="确认申请人身份和单位授权，填写本次登记依据。申请号仅用于查找本人申请。" />
            <Form.Item label="客户关联申请号"><Input value={number} disabled={disabled || !canPreview} maxLength={18}
              placeholder="客户提供的 KH 开头申请号" onChange={event=>{
                setNumber(event.target.value.trim().toUpperCase());
                if (selected) { select(undefined); form.setFieldsValue({role:"viewer",evidence:""}); }
                inspect(undefined);
              }}/></Form.Item>
            <Button disabled={disabled || !canPreview || preview.isFetching || !!selected || !LinkNumber.safeParse(number).success}
              onClick={()=>inspect({number,attempt:(lookup?.attempt??0)+1})}>核对申请</Button>
            {lookup && !selected && <QueryState loading={preview.isFetching} error={preview.error}
              onRetry={()=>preview.refetch({throwOnError:true})}>{null}</QueryState>}
            {canPreview && (selected??candidate) && <RecordFacts items={[
              {key:"name",label:"本人账号",value:(selected??candidate)?.displayName},
              {key:"mode",label:"办理类型",value:(selected??candidate)?.previousRevision?"撤销后重新关联":"首次关联"},
              {key:"phone",label:"手机号尾号",value:(selected??candidate)?.phoneSuffix??"未提供"},
              {key:"role",label:"申请岗位",value:memberLabels[(selected??candidate)!.role]}
            ]}/>}
            {candidate && !selected && <Button disabled={disabled} onClick={()=>{
              select(candidate);form.setFieldsValue({role:candidate.role,active:true});
              editor.formProps.onValuesChange?.({role:candidate.role},form.getFieldsValue(true));
            }}>选用本人申请</Button>}
            {selected && linkMissing && <Alert type="warning" title="当前客户资料或授权已变化，请返回名单核对"/>}
          </> : text("userId", "客户账号编号", 191, true, true)}
          <Form.Item name="role" label="客户角色" rules={[{ required: true }]}><Select disabled={disabled || revoking || linking} options={options(memberLabels)} /></Form.Item>
          <Form.Item name="active" label="关系状态" rules={[{ required: true }]}><Select disabled={disabled} onChange={(active:boolean)=>{ if(!active && membership.current) form.setFieldValue("role", membership.current.role); }}
            options={isNew?[{value:true,label:"启用"}]:[{value:true,label:"启用"},{value:false,label:"撤销"}]} /></Form.Item>
          <Alert type="info" title="关联已有客户账号" description="成员关系只对当前客户档案生效，撤销关系不会停用登录账号。" />
        </>}
        {evidence}
      </FormSection>
    </CorePage>
  </Form>;
}
