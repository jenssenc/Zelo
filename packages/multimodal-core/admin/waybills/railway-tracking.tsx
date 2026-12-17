/** 原铁路运单的获权轨迹分页；承载区间由原服务核定，原始凭证须另读复权，轨迹不改变运输状态。 */
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, QueryState, Table, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { ActionButton, FormSection } from "@rental-os/platform-admin/ui";
import type { z } from "zod";
import { CargoTrackingPage, ContainerRecordSchema, TrackingQuery } from "../../src/handovers/containers/contracts";
import type { Waybill } from "../../src/waybills/contracts";
import { at, useWaybillsNavigation } from "./shared";

type TrackingPage = z.infer<typeof CargoTrackingPage>;
type Point = TrackingPage["points"][number];
type Scope = { tenantId: string; enterpriseId: string };
const targetLabels = { container: "原箱", resource: "原承载资源", trip: "原趟次" };
const kindLabels = { position: "坐标点", station_event: "站点事件", manual: "人工记录" };
const qualityLabels = { reported: "来源报告", verified: "已核实", suspect: "待核疑点", invalid: "原数据无效" };

export function readRailwayTrackingPage(input: unknown, orderId: string, offset: number, limit: number): TrackingPage {
  const page = CargoTrackingPage.parse(input);
  if (page.orderId !== orderId || !Number.isSafeInteger(page.total)
    || page.points.length !== Math.min(limit, Math.max(0, page.total - offset))
    || new Set(page.points.map(point => point.id)).size !== page.points.length)
    throw new Error("本段原轨迹范围或分页结果不完整，请重新读取");
  return page;
}

/** 列表只提供定位；进入原事件页前由原接口再次核当前企业及完整凭证读取权。 */
export async function readRailwayTrackingOriginal(request: ReturnType<typeof useCoreRequest>["request"], scope: Scope,
  point: Point, isCurrent: () => boolean) {
  const assertCurrent = () => { if (!isCurrent()) throw new Error("本段轨迹、当前会话或读取权限已变化"); };
  assertCurrent();
  const input = await request(`/enterprises/${scope.enterpriseId}/containers/records/tracking/${encodeURIComponent(point.id)}`);
  assertCurrent();
  const record = ContainerRecordSchema.parse(input);
  if (record.kind !== "tracking" || record.value.id !== point.id || record.value.tenantId !== scope.tenantId
    || ![record.value.enterpriseId, record.value.operatorEnterpriseId].includes(scope.enterpriseId)
    || record.value.revision !== point.revision || record.value.state !== "recorded"
    || record.value.target.kind !== point.target.kind || record.value.target.id !== point.target.id
    || record.value.provider !== point.provider || record.value.originalEventId !== point.originalEventId
    || record.value.occurredAt !== point.occurredAt)
    throw new Error("原轨迹已经变化或不属于本企业可读凭证，请重读本段轨迹");
  return record.value;
}

export function RailwayTrackingList({ enterpriseId, waybill, disabled, readCurrentWaybill, isCurrent }: {
  enterpriseId: string; waybill: Waybill; disabled: boolean;
  readCurrentWaybill(signal?: AbortSignal): Promise<Waybill>; isCurrent(): boolean;
}) {
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), { can, navigate } = useWaybillsNavigation();
  const [opened, setOpened] = useState(false), [offset, setOffset] = useState(0), limit = 20;
  const scopeKey = JSON.stringify([queryKey, session.data?.tenantId, session.data?.subjectId, enterpriseId, waybill.id, waybill.revision, offset]);
  const canRead = () => !disabled && isCurrent() && session.isCurrent("multimodal") && can("handovers:read") && can("waybills:read")
    && session.data?.tenantId === waybill.tenantId && waybill.operatorEnterpriseId === enterpriseId && waybill.mode === "rail";
  const live = useRef({ active: true, scopeKey, request, canRead, opened, page: undefined as TrackingPage | undefined });
  live.current = { ...live.current, scopeKey, request, canRead, opened };
  useEffect(() => { live.current.active = true; return () => { live.current.active = false; }; }, []);
  const current = () => live.current.active && live.current.scopeKey === scopeKey && live.current.request === request
    && live.current.opened && live.current.canRead();
  const query = useQuery({ queryKey: [...queryKey, "railway-waybill-tracking", enterpriseId, waybill.id, waybill.revision, offset, limit],
    enabled: opened && canRead(), staleTime: 0, refetchOnMount: "always", retry: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      if (!current()) throw new Error("当前没有本段原轨迹读取权限");
      const bill = await readCurrentWaybill(signal);
      if (!current() || bill.id !== waybill.id || bill.revision !== waybill.revision || bill.tenantId !== waybill.tenantId
        || bill.orderId !== waybill.orderId || bill.operatorEnterpriseId !== enterpriseId)
        throw new Error("原运单已变化，请先重读原运单再查看轨迹");
      const params = TrackingQuery.parse({ orderId: bill.orderId, waybillId: bill.id, offset, limit });
      const input = await request(`/enterprises/${enterpriseId}/transport-tracking`, { signal, params });
      if (!current()) throw new Error("本段轨迹读取期间身份或范围已变化");
      return readRailwayTrackingPage(input, bill.orderId, offset, limit);
    } });
  const page = current() && query.isSuccess && query.fetchStatus === "idle" && !query.isPlaceholderData ? query.data : undefined;
  live.current.page = page;
  return canRead() ? <>
    <Button disabled={disabled} onClick={() => { if (canRead()) setOpened(value => !value); }}>{opened ? "收起本段轨迹" : "查看本段原轨迹"}</Button>
    {opened && <FormSection title="本运单获权轨迹" description="外部定位未接入；仅列本段实际承载区间内的原事件。发车、到站和交接仍沿原业务办理。">
      <ActionButton label="重读本段轨迹" disabled={query.isFetching} onAction={async () => {
        if (!current()) throw new Error("当前没有本段轨迹读取权限");
        const result = await query.refetch({ throwOnError: true });
        if (!current()) throw new Error("本段轨迹读取权限已变化"); return result;
      }} />
      <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
        {page && <><p>当前获权事件共 {page.total} 项；来源凭证在打开时按当前企业另行核权。</p>
          <Table<Point> rowKey="id" pagination={false} dataSource={page.points} columns={[
            { title: "原事件", key: "event", render: (_, point) => `${point.provider} · ${point.originalEventId}` },
            { title: "承载对象", key: "target", render: (_, point) => `${targetLabels[point.target.kind]} · ${point.target.id}` },
            { title: "记录／质量", key: "kind", render: (_, point) => `${kindLabels[point.kind]} · ${qualityLabels[point.quality]}` },
            { title: "实际发生", key: "occurred", render: (_, point) => at(point.occurredAt) },
            { title: "接收时间", key: "received", render: (_, point) => at(point.receivedAt) },
            { title: "原结果", key: "original", render: (_, point) => <ActionButton label="查看原事件" onAction={async () => {
              const unchanged = () => current() && live.current.page === page && page.points.includes(point);
              const original = await readRailwayTrackingOriginal(request, { tenantId: waybill.tenantId, enterpriseId }, point, unchanged);
              if (!unchanged()) throw new Error("原轨迹列表已变化，请重读后打开");
              navigate("containers-detail", { enterpriseId, kind: "tracking", recordId: original.id });
            }} /> }
          ]} />
          {!page.points.length && <p>本页没有本段可见的原轨迹事件；这不表示运输尚未发生。</p>}
          <Button disabled={!offset} onClick={() => { if (current() && live.current.page === page) setOffset(Math.max(0, offset - limit)); }}>上一页轨迹</Button>
          <Button disabled={offset + limit >= page.total || !TrackingQuery.shape.offset.safeParse(offset + limit).success}
            onClick={() => { if (current() && live.current.page === page) setOffset(offset + limit); }}>下一页轨迹</Button>
        </>}
      </QueryState>
    </FormSection>}
  </> : null;
}
