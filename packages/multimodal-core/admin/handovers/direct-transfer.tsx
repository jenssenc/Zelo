/** 沿原运单办理不入库过驳。双方各自签署；原操作未知时只核对收据。 */
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CorePage, Form, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection, RecordFacts } from "@rental-os/platform-admin/ui";
import { Id } from "../../src/enterprise-contracts";
import { HandoverRecordSchema, SaveDirectHandoverSource, type HandoverAcceptedLine } from "../../src/handovers/contracts";
import { ConfirmProjectDirectTransfer, DirectTransferPending, DirectTransferTargets } from "../../src/handovers/direct-transfer-contracts";
import { wholeBoxManifestMeasurement } from "../../src/handovers/whole-box-contracts";
import { MULTIMODAL_DIRECT_TRANSFER_HTTP as HTTP } from "../../src/handovers/direct-transfer-http-contracts";
import { TripCapacityOptions, WaybillReceiptLookup, WaybillReceiptSchema, WaybillRecordSchema } from "../../src/waybills/contracts";
import { useMultimodalOriginalOperation } from "../transport-resources/operation";
import { OccurrenceFields, WaybillFeedback, WaybillRecordChoice } from "../waybills/shared";
import { blankMeasurement, CargoFields, dateField, MeasurementFields, noteField, quantityField, WholeBoxFields, wholeBoxObservationFields, wholeBoxObservationsInput } from "./fields";
import { at, destination, HandoverFeedback, permit, recordPath, unitLabels, useHandoverNavigation, useHandoverOperation } from "./shared";
import { useEnterpriseWorkAccess } from "../directory-shared";
import { ArrivalWeighingOriginalField, OriginWeighingFields, useWeighingAttachmentActivity } from "./weighing/fields";

type Values = Record<string, unknown>;
const url = (route: { path: string }, enterpriseId: string, id?: string) => "/" + route.path.replace(":enterpriseId", enterpriseId).replace(":id", id ?? "");
const executionRecord = (enterpriseId: string, kind: "waybill" | "trip", id: string) => `/enterprises/${enterpriseId}/transport-execution/${kind}/${id}`;
const back = (enterpriseId: string, recordId: string): CoreAdminPageAction<Values> => ({ id: "back", kind: "navigate", slot: "navigation", label: "返回运单",
  permissions: permit("waybills:read"), to: destination("waybills-detail", { enterpriseId, kind: "waybill", recordId }) });

export function DirectTransferSourcePage() {
  const { params } = useHandoverNavigation(), { queryKey } = useCoreRequest();
  return <Source key={JSON.stringify([queryKey, params])} enterpriseId={Id.parse(params.enterpriseId)} waybillId={Id.parse(params.recordId)}
    handoverId={params.handoverId ? Id.parse(params.handoverId) : undefined} />;
}
function Source({ enterpriseId, waybillId, handoverId }: { enterpriseId: string; waybillId: string; handoverId?: string }) {
  const { allowed } = useEnterpriseWorkAccess(enterpriseId, "dispatch");
  const { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>(), [offset, setOffset] = useState(0), limit = 30, initialized = useRef(false);
  const operation = useHandoverOperation(enterpriseId, "handover", handoverId), attachments = useWeighingAttachmentActivity();
  const record = useQuery({ queryKey: [...queryKey, "direct-source-draft", enterpriseId, handoverId], enabled: Boolean(handoverId), meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const result = HandoverRecordSchema.parse(await request(recordPath(enterpriseId, "handover", Id.parse(handoverId)), { signal }));
    if (result.kind !== "handover" || !result.value.directTarget || result.value.state !== "draft" || result.value.waybillId !== waybillId || result.value.operatorEnterpriseId !== enterpriseId)
      throw new Error("只可编辑本企业尚未提交的原过驳草稿"); return result.value;
  } });
  const choices = useQuery({ queryKey: [...queryKey, "direct-targets", enterpriseId, waybillId, offset], meta: { liveRefresh: false }, queryFn: async ({ signal }) =>
    DirectTransferTargets.parse(await request(url(HTTP.directTransferTargets, enterpriseId, waybillId), { signal, params: { offset, limit } })) });
  const basis = choices.error || choices.isFetching ? undefined : choices.data, previous = record.error ? undefined : record.data;
  const targetId = Form.useWatch("targetId", form) as string | undefined;
  const target = basis?.rows.find(row => row.waybillId === targetId && (!previous || row.revision === previous.directTarget?.revision));
  const locked = !allowed || operation.busy || operation.unknown || !operation.ready || Boolean(operation.receipt), disabled = locked || !basis || Boolean(handoverId && (!previous || record.isFetching));
  const editor = useCoreForm({ form, permissions: permit("handovers:manage"), disabled: disabled || !target || attachments.busy, onSave: async (values: Values) => {
    if (disabled || !basis || !target || attachments.busy) throw new Error("先核当前上段保管和准确下段草稿版本");
    const sealedBoxes = basis.source.boxes && wholeBoxObservationsInput(values.sealedBoxes);
    if (sealedBoxes?.some(box => !basis.source.boxes?.some(row => row.registry === box.registry && row.identifier === box.identifier)))
      throw new Error("现场箱号须对应本运单现有完整在箱位置");
    const command = SaveDirectHandoverSource.parse({ operationId: crypto.randomUUID(), ...(previous ? { id: previous.id } : {}), expectedRevision: previous?.revision ?? 0,
      waybillId, expectedWaybillRevision: basis.source.revision, receiverEnterpriseId: target.enterpriseId, receiverCommissionId: target.commissionId,
      directTarget: { waybillId: target.waybillId, revision: target.revision }, ...(sealedBoxes ? { lines: [], sealedBoxes } : { lines: values.lines }),
      occurredAt: values.occurredAt, evidence: values.evidence, photos: previous?.photos ?? [] });
    return operation.execute(url(HTTP.directTransferSaveSource, enterpriseId), command);
  } });
  useEffect(() => { if (previous && !initialized.current) {
    form.setFieldsValue({ targetId: previous.directTarget?.waybillId, occurredAt: previous.occurredAt, evidence: previous.evidence,
      ...(previous.wholeBoxTransfer ? { sealedBoxes: previous.wholeBoxTransfer.boxes.map(box => wholeBoxObservationFields(box.sent)) } : {}),
      lines: previous.lines.map(({ originWeighing, ...line }) => ({ ...line,
        ...(originWeighing ? { originWeighing: { receiptFileId: originWeighing.receiptFileId, measurement: originWeighing.measurement } } : {}) })) });
    initialized.current = true; editor.markClean();
  } }, [previous, form, editor.markClean]);
  const dirty = () => editor.formProps.onValuesChange?.({}, form.getFieldsValue()), actions: CoreAdminPageAction<Values>[] = [back(enterpriseId, waybillId)];
  if (operation.unknown) actions.push({ id: "recover", kind: "command", label: "核对原交出草稿", execute: async () => { await operation.reconcile(); editor.markClean(); } });
  else if (allowed && !operation.receipt) actions.push({ id: "save", kind: "command", label: "保存过驳交出草稿", emphasis: "primary", permissions: permit("handovers:manage"),
    disabled: disabled || !target || attachments.busy, pending: editor.busy, execute: async () => editor.submit(await form.validateFields()) });
  return <Form form={form} layout="vertical" disabled={locked || editor.busy} onValuesChange={editor.formProps.onValuesChange}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown || attachments.dirty} busy={editor.busy || operation.busy || attachments.busy} />
    <CorePage title="直接过驳交出" actions={actions}>
      <HandoverFeedback operation={operation} error={editor.error} />
      {!operation.receipt && <QueryState loading={choices.isPending || Boolean(handoverId && record.isPending)} error={choices.error || record.error}
        onRetry={async () => { if (record.error) await record.refetch({ throwOnError: true }); await choices.refetch({ throwOnError: true }); }}>
        {basis && <><FormSection title="原承运衔接" description={`上段实际到达 ${at(basis.source.arrivedAt)}`}>
          <Form.Item name="targetId" label="接收企业的下段运单" rules={[{ required: true }]}><Select disabled={disabled || Boolean(previous)}
            options={basis.rows.map(row => ({ value: row.waybillId, label: `${row.number} · ${row.legalName} · 版本 ${row.revision}` }))} /></Form.Item>
          <Button disabled={locked || !offset || editor.dirty && !previous} onClick={() => setOffset(offset - limit)}>上一页</Button>
          <Button disabled={locked || offset + limit >= basis.total || editor.dirty && !previous} onClick={() => setOffset(offset + limit)}>下一页</Button>
          {target && <p>下段货量：{target.cargo.map(line => `${line.quantity} ${unitLabels[line.unit]}`).join("、")}</p>}
          {previous && !target && <Alert type="warning" title="当前页未找到草稿所绑定的下段版本" description="请核对其他页；原下段版本变化时须重新准备交出。" />}
        </FormSection>
        {basis.source.boxes ? <><RecordFacts items={basis.source.boxes.map(box => ({ key: box.container.id, label: `${box.registry} ${box.identifier}`, value: `${box.containerType} · ${box.teu} TEU` }))} />
          <WholeBoxFields disabled={disabled || editor.busy} /></> : <CargoFields measured disabled={disabled || editor.busy} positions={basis.source.positions.map(row => ({ id: row.positionId, revision: row.revision, unit: unitLabels[row.unit], available: row.available }))}
          onPosition={(index, revision) => { form.setFieldValue(["lines", index, "expectedRevision"], revision); dirty(); }}
          extra={index => <OriginWeighingFields index={index} handoverId={handoverId} enterpriseId={enterpriseId} disabled={disabled || editor.busy}
            busy={attachments.busy} onDirty={dirty} activity={attachments.change} />} />}
        {dateField(["occurredAt"], "实际交出时间", disabled)}{noteField(["evidence"], "交出依据", disabled)}</>}
      </QueryState>}
    </CorePage>
  </Form>;
}

export function DirectTransferLoadPage() {
  const { params } = useHandoverNavigation(), { queryKey } = useCoreRequest();
  return <Load key={JSON.stringify([queryKey, params])} enterpriseId={Id.parse(params.enterpriseId)} waybillId={Id.parse(params.recordId)} />;
}
const loadPermissions = [...permit("handovers:confirm"), ...permit("waybills:manage"), ...permit("waybills:execute")];
function Load({ enterpriseId, waybillId }: { enterpriseId: string; waybillId: string }) {
  const { allowed } = useEnterpriseWorkAccess(enterpriseId, "dispatch");
  const { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>(), attachments = useWeighingAttachmentActivity();
  const operation = useMultimodalOriginalOperation({ module: "direct-transfer-load", receipt: WaybillReceiptSchema.parse, lookup: WaybillReceiptLookup.parse,
    identity: receipt => {
      const primary = receipt.records[0]; if (receipt.action !== "load_waybill" || primary.kind !== "waybill" || primary.state !== "loaded") throw new Error("返回的不是原过驳装载收据");
      return { id: primary.id, tenantId: receipt.tenantId, enterpriseId: receipt.enterpriseId };
    } }, waybillId, enterpriseId);
  const enabled = !operation.unknown && !operation.receipt;
  const inputKey = [...queryKey, "direct-load", enterpriseId, waybillId];
  const pending = useQuery({ queryKey: [...inputKey, "sources"], enabled, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const result = DirectTransferPending.parse(await request(url(HTTP.directTransferPending, enterpriseId, waybillId), { signal }));
    if (result.waybillId !== waybillId) throw new Error("原待收交接不属于本运单"); return result;
  } });
  const billQuery = useQuery({ queryKey: [...inputKey, "bill"], enabled, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const result = WaybillRecordSchema.parse(await request(executionRecord(enterpriseId, "waybill", waybillId), { signal }));
    if (result.kind !== "waybill" || result.value.id !== waybillId || result.value.operatorEnterpriseId !== enterpriseId) throw new Error("原下段运单不属于本企业"); return result.value;
  } });
  const bill = billQuery.error || billQuery.isFetching ? undefined : billQuery.data;
  const tripId = Form.useWatch("tripId", form) as string | undefined;
  const capacity = useQuery({ queryKey: [...inputKey, "capacity", tripId], enabled: enabled && Boolean(tripId), meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const id = Id.parse(tripId), result = TripCapacityOptions.parse(await request(`/enterprises/${enterpriseId}/trips/${id}/capacity-options`, { signal }));
    if (result.tripId !== id) throw new Error("原容量不属于所选趟次"); return result;
  } });
  const source = pending.error || pending.isFetching ? undefined : pending.data, cap = capacity.error || capacity.isFetching ? undefined : capacity.data;
  const boxes = source?.rows.flatMap(row => row.wholeBoxTransfer?.boxes ?? []) ?? [], sealed = Boolean(boxes.length), declared = new Set(bill?.cargo.flatMap(line => line.containerIds));
  const completeBoxes = !sealed || boxes.length === declared.size && new Set(boxes.map(box => box.container.id)).size === declared.size
    && boxes.every(box => declared.has(box.container.id)) && source?.rows.every(row => row.wholeBoxTransfer);
  const tripBasis = useQuery({ queryKey: [...inputKey, "box-trip", tripId], enabled: enabled && Boolean(tripId) && sealed, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const id = Id.parse(tripId), row = WaybillRecordSchema.parse(await request(executionRecord(enterpriseId, "trip", id), { signal }));
    if (row.kind !== "trip" || row.value.id !== id || row.value.enterpriseId !== enterpriseId || row.value.state !== "scheduled") throw new Error("整箱须沿本企业已安排趟次");
    return row.value;
  } });
  const tripRecord = tripBasis.isFetching || tripBasis.error || tripBasis.data?.revision !== cap?.revision ? undefined : tripBasis.data;
  const assignment = tripRecord?.assignment, carriers = !assignment ? [] : assignment.mode === "road" ? [assignment.trailer ?? assignment.vehicle] : assignment.mode === "rail"
    ? assignment.wagons : assignment.mode === "water" ? [assignment.vessel] : [assignment.quota];
  const boxKey = sealed ? JSON.stringify(source!.rows.map(row => [row.id, row.revision])) : undefined, initializedBoxes = useRef<string | undefined>(undefined);
  useEffect(() => { if (boxKey && initializedBoxes.current !== boxKey) {
    form.setFieldValue("sealedBoxes", boxes.map(box => ({ registry: box.sent.registry, identifier: box.sent.identifier, measurementChoice: "measured", measurement: blankMeasurement() })));
    initializedBoxes.current = boxKey;
  } }, [boxKey, boxes, form]);
  const locked = !allowed || operation.busy || operation.unknown || !operation.ready || Boolean(operation.receipt), ready = Boolean(bill?.state === "draft" && source?.revision === bill.revision && source.rows.length && completeBoxes);
  const editor = useCoreForm({ form, permissions: loadPermissions, disabled: locked || !ready || !cap || sealed && !tripRecord || attachments.busy, onSave: async (values: Values) => {
    if (locked || !ready || !bill || !source || !cap || values.tripId !== cap.tripId || sealed && !tripRecord || attachments.busy) throw new Error("先核对本下段、原交出和趟次容量");
    const acceptances = values.acceptances as Record<string, Record<string, Omit<HandoverAcceptedLine, "positionId">>>;
    const occurrence = values.occurrence as { occurredAt: string };
    const chose = values.boxCarriers as Record<string, string> | undefined;
    const placements = sealed && carriers.length > 1 ? boxes.map(box => ({ containerId: box.container.id, carrier: carriers.find(row => row.id === chose?.[box.container.id]) })) : undefined;
    const command = ConfirmProjectDirectTransfer.parse({ operationId: crypto.randomUUID(), evidence: values.evidence,
      occurrence: { ...values.occurrence as object, evidence: values.evidence },
      ...(sealed ? { measurements: [], sealedBoxes: wholeBoxObservationsInput(values.sealedBoxes) }
        : { measurements: bill.cargo.map(line => ({ lineId: line.lineId, measurement: { ...blankMeasurement(), ...(values.measurements as Record<string, Values>)?.[line.lineId] } })) }),
      target: { waybillId, expectedRevision: bill.revision, tripId: cap.tripId, expectedTripRevision: cap.revision, bookingId: values.bookingId ?? null,
        ...(placements ? { boxPlacements: placements } : {}),
        capacities: (values.capacities as Array<{ targetId: string; unit: string; quantity: string }> ?? []).map(row => ({
          target: cap.rows.find(resource => resource.target.id === row.targetId && resource.dimensions.some(dimension => dimension.unit === row.unit))?.target,
          unit: row.unit, quantity: row.quantity })) },
      sources: source.rows.map(row => ({ handoverId: row.id, expectedRevision: row.revision,
        lines: row.lines.map(line => { if (sealed) return { positionId: line.positionId, acceptedQuantity: line.quantity, difference: "none",
          measurement: wholeBoxManifestMeasurement(occurrence.occurredAt, values.evidence as string), evidence: values.evidence };
          const value = acceptances?.[row.id]?.[line.positionId];
          return { ...value, measurement: { ...blankMeasurement(), ...value?.measurement }, positionId: line.positionId }; }) })) });
    return operation.execute(url(HTTP.directTransferConfirm, enterpriseId), command);
  } });
  const dirty = () => editor.formProps.onValuesChange?.({}, form.getFieldsValue()), disabled = locked || editor.busy || !ready;
  const actions: CoreAdminPageAction<Values>[] = [back(enterpriseId, waybillId)];
  if (operation.unknown) actions.push({ id: "recover", kind: "command", label: "核对原装载收据", execute: async () => { await operation.reconcile(); editor.markClean(); } });
  else if (allowed && !operation.receipt) actions.push({ id: "confirm", kind: "command", label: "确认交接并实装", emphasis: "primary", permissions: loadPermissions,
    disabled: disabled || !cap || sealed && !tripRecord || attachments.busy, pending: editor.busy, confirmation: "确认本批已经实际转装到所选趟次？上段退出保管，下段进入已装载待发。",
    execute: async () => editor.submit(await form.validateFields()) });
  const trip = operation.receipt?.records.find(row => row.kind === "trip");
  if (trip) actions.push({ id: "trip", kind: "navigate", label: "继续办理原趟次发运", permissions: permit("waybills:read"),
    to: destination("waybills-detail", { enterpriseId, kind: "trip", recordId: trip.id }) });
  return <Form form={form} layout="vertical" disabled={locked || editor.busy} onValuesChange={editor.formProps.onValuesChange}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown || attachments.dirty} busy={editor.busy || operation.busy || attachments.busy} />
    <CorePage title="直接过驳实收与装载" actions={actions}>
      <WaybillFeedback operation={operation} error={editor.error} />
      {enabled && <QueryState loading={pending.isPending || billQuery.isPending} error={pending.error || billQuery.error}
        onRetry={async () => { await Promise.all([pending.refetch({ throwOnError: true }), billQuery.refetch({ throwOnError: true })]); }}>
        {!ready ? <Alert type="info" title="暂无完整可确认的同版本过驳交出" description="请先由实际交出方在上段运单提交交接；整箱需等下段运单所列全部原箱的交出到齐。" /> : bill && source && <>
          <FormSection title="下段实际承载" description={`运单 ${bill.number}`}>
            <Form.Item name="tripId" label="已安排资源的趟次" rules={[{ required: true }]}><WaybillRecordChoice enterpriseId={enterpriseId} kind="trip" state="scheduled" mode={bill.mode} disabled={disabled}
              selectable={row => row.kind === "trip" && row.value.from.id === bill.sender.node?.id && row.value.from.version === bill.sender.node?.version
                && row.value.to.id === bill.receiver.node?.id && row.value.to.version === bill.receiver.node?.version}
              onChange={() => { form.setFieldValue("capacities", []); form.setFieldValue("boxCarriers", {}); }} /></Form.Item>
            {bill.mode !== "road" && <Form.Item name="bookingId" label="本次原已确认班期预订"><WaybillRecordChoice enterpriseId={enterpriseId} kind="booking" state="confirmed" mode={bill.mode} disabled={disabled} /></Form.Item>}
            {tripId && <QueryState loading={capacity.isPending || capacity.isFetching} error={capacity.error} onRetry={() => capacity.refetch({ throwOnError: true })}>
              {cap && <Form.List name="capacities">{(fields, rows) => <>{fields.map(field => <FormSection key={field.key} title={`容量 ${field.name + 1}`}>
                <Form.Item name={[field.name, "targetId"]} label="原承载资源" rules={[{ required: true }]}><Select disabled={disabled}
                  options={cap.rows.map(row => ({ value: row.target.id, label: row.title }))} onChange={() => form.setFieldValue(["capacities", field.name, "unit"], undefined)} /></Form.Item>
                <Form.Item noStyle shouldUpdate>{({ getFieldValue }) => <Form.Item name={[field.name, "unit"]} label="资源容量计量" rules={[{ required: true }]}><Select disabled={disabled}
                  options={cap.rows.find(row => row.target.id === getFieldValue(["capacities", field.name, "targetId"]))?.dimensions.map(row => ({ value: row.unit,
                    label: `${unitLabels[row.unit]} · 确认 ${row.confirmed ?? "待核"} · 已占 ${row.occupied}` })) ?? []} /></Form.Item>}</Form.Item>
                {quantityField([field.name, "quantity"], "本次承载量", disabled)}<Button disabled={disabled} onClick={() => rows.remove(field.name)}>移除此容量</Button>
              </FormSection>)}<Button disabled={disabled || fields.length >= 700} onClick={() => rows.add({})}>添加容量</Button></>}</Form.List>}
            </QueryState>}
            {sealed && tripId && <QueryState loading={tripBasis.isPending || tripBasis.isFetching} error={tripBasis.error} onRetry={() => tripBasis.refetch({ throwOnError: true })}>
              {carriers.length > 1 && boxes.map(box => <Form.Item key={box.container.id} name={["boxCarriers", box.container.id]} label={`${box.sent.identifier} 的实装车皮`} rules={[{ required: true }]}>
                <Select disabled={disabled} options={carriers.map(row => ({ value: row.id, label: cap?.rows.find(resource => resource.target.id === row.id)?.title ?? row.id }))} /></Form.Item>)}
            </QueryState>}
          </FormSection>
          {sealed ? <><Alert type="info" title="按原封志和清单接收整箱" description="填写每只原箱的实际含箱总重。按体积分配时也要填写整箱外部体积。有封志或外观异议时先记录实际异常。" />
            <WholeBoxFields expected={boxes.map(box => box.sent)} disabled={disabled} />
            {source.rows.map(row => <FormSection key={row.id} title={`${row.waybillNumber} · ${row.legalName}`} description={`实际交出 ${at(row.occurredAt)} · ${row.evidence}`}>
              <p>{row.wholeBoxTransfer?.boxes.map(box => box.sent.identifier).join("、")} · {row.lines.length} 条原清单</p></FormSection>)}
          </> : <>
          {source.rows.map(row => <FormSection key={row.id} title={`${row.waybillNumber} · ${row.legalName}`} description={`实际交出 ${at(row.occurredAt)} · ${row.evidence}`}>
            {row.lines.map(line => { const name = ["acceptances", row.id, line.positionId]; return <FormSection key={line.positionId} title={`原交出量 ${line.quantity}`}>
              <RecordFacts items={[{ key: "measurement", label: "原计量", value: line.measurement.externalReference }, { key: "condition", label: "原货况", value: line.condition === "intact" ? "完好" : "需处理货况" }]} />
              {quantityField([...name, "acceptedQuantity"], "本行实际接收量", disabled)}
              <Form.Item name={[...name, "difference"]} label="计量差异" rules={[{ required: true }]}><Select disabled={disabled} options={[{ value: "none", label: "无差异" }, { value: "measurement", label: "计量差异，数量相符" }]} /></Form.Item>
              <MeasurementFields name={[...name, "measurement"]} disabled={disabled} />{noteField([...name, "evidence"], "本行实际依据", disabled)}
              <ArrivalWeighingOriginalField handoverId={row.id} line={line} enterpriseId={enterpriseId} name={[...name, "receiptFileId"]} fullName={[...name, "receiptFileId"]}
                disabled={disabled} onDirty={dirty} onActivityChange={value => attachments.change(`${row.id}:${line.positionId}`, value)} />
            </FormSection>; })}
          </FormSection>)}
          {bill.cargo.map(line => <FormSection key={line.lineId} title={`实装计量：${line.title} ${line.quantity} ${unitLabels[line.unit]}`}>
            <MeasurementFields name={["measurements", line.lineId]} disabled={disabled} />
          </FormSection>)}
          </>}
          <OccurrenceFields disabled={disabled} />{dateField(["occurrence", "occurredAt"], "实际接收与装载时间", disabled)}{noteField(["evidence"], "双方交接与本次装载依据", disabled)}
        </>}
      </QueryState>}
    </CorePage>
  </Form>;
}
