/** Shipments are grouped by the original order. A direction is identified by the
 * recorded milestone, never by the current order status or a predicted date. */
import { useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Package, PackageOpen } from "lucide-react";
import dayjs from "dayjs";
import { CorePage } from "@rental-os/platform-admin/core";
import { useLocale } from "@rental-os/platform-admin/locale";
import { Alert, Button, DataTableLabel, DataTableStatus, DataTableText, ListSection, PageEnter,
  QueryState, SearchField, Segmented, Table, Select, ListFilterItem, CardFacts } from "@rental-os/platform-admin/ui";
import type { RentalCoreOrderStatus, RentalOrder, RentalOrderListQuery, RentalOrderPage } from "@rental-os/rental-core";
import { rentalOrderSessionIdentity, useRentalOrderContext } from "./page-context";
import { orderStatusLabels } from "./rentalOrderColumns";

type Milestone = NonNullable<RentalOrderPage["shipments"]>[number];
type Shipment = { order: RentalOrder; event: Milestone; returning: boolean };
function visibleShipments(page?: RentalOrderPage) {
  const orders = new Map(page?.items.map(order => [order.id, order]));
  const current = new Map<string, Shipment>();
  for (const event of page?.shipments ?? []) {
    const order = orders.get(event.orderId);
    if (!order || order.fulfillmentMode !== "carrier_shipping") continue;
    const returning = event.type === "customer_handoff" || event.type === "warehouse_received";
    const key = JSON.stringify([order.id, returning, event.trackingNumber]);
    // The server projects the latest event first, including deterministic tie breaks.
    if (!current.has(key)) current.set(key, { order, event, returning });
  }
  return [...current.values()];
}

export function ShipmentList({ view }: { view: ReactNode }) {
  const { api, navigation, session, runtime } = useRentalOrderContext();
  const { t, locale } = useLocale();
  const en = locale === "en-US";
  const scope = rentalOrderSessionIdentity(session, runtime.currentSessionEpoch());
  const [input, setInput] = useState("");
  const [query, setQuery] = useState<RentalOrderListQuery>({ shipment: "all", page: 1, pageSize: 10 });
  const orders = useQuery({ queryKey: ["rental-core", "orders", "shipments", scope, query],
    queryFn: ({ signal }) => api.orderPage(query, { signal }) });
  const page = orders.isError || orders.isPlaceholderData ? undefined : orders.data;
  useEffect(() => {
    if (page && page.page > 1 && !page.items.length) setQuery(old => ({ ...old, page: 1 }));
  }, [page]);
  const labels = {
    outbound_dispatched: en ? "Dispatched" : "已寄出", customer_signed: en ? "Signed" : "客户已签收",
    customer_handoff: en ? "Handed over" : "客户已交寄", warehouse_received: en ? "Received" : "仓库已验收"
  };
  const search = (value: string) => setQuery(old => ({ ...old, keyword: value.trim() || undefined, page: 1 }));
  const stateBadge = (event: Milestone) => <DataTableStatus tone={event.type === "customer_handoff" ? "active"
    : event.type === "outbound_dispatched" ? "info" : "success"}>{labels[event.type]}</DataTableStatus>;
  const title = en ? "Shipments" : "寄送运单";
  return <PageEnter><CorePage title={title} view={view}>
    <ListSection controls={<>
      <SearchField label={title} placeholder={en ? "Tracking no., order or customer" : "搜索运单号、订单号或客户"}
        value={input} onValueChange={value => { setInput(value); if (!value) search(""); }} onSearch={search} />
      <Segmented aria-label={en ? "Direction" : "寄送方向"} value={query.shipment} options={[
        { label: t("全部"), value: "all" }, { label: en ? "Outbound" : "寄出", value: "outbound" },
        { label: en ? "Return" : "退回", value: "return" }
      ]} onChange={next => {
        if (next === "all" || next === "outbound" || next === "return") setQuery(old => ({ ...old, shipment: next, page: 1 }));
      }} />
      <ListFilterItem label={t("订单状态")} active={!!query.status}>
        <Select allowClear placeholder={t("全部状态")} aria-label={t("订单状态")} value={query.status}
          options={Object.entries(orderStatusLabels).map(([value, label]) => ({ value, label: t(label) }))}
          onChange={value => setQuery(old => ({ ...old, page: 1, status: value as RentalCoreOrderStatus | undefined }))} />
      </ListFilterItem>
    </>}>
      <QueryState loading={orders.isPending} error={orders.error} onRetry={orders.refetch}>
        {page && !page.shipments ? <Alert type="warning" title={en ? "Shipment data unavailable" : "当前服务未提供寄送记录"} /> :
          <Table<Shipment> caption={title} sorting={false} dataSource={visibleShipments(page)}
            locale={{ emptyText: query.keyword || query.shipment !== "all" || query.status
              ? en ? "No matching shipments" : "没有符合筛选条件的运单"
              : en ? "No shipments recorded in this workspace" : "当前空间暂无寄送记录" }}
            cardView={{
              kind: "catalog", preferCardsOnPhone: true, title: row => row.event.trackingNumber,
              subtitle: row => row.event.carrierName + " · " + (row.returning ? en ? "Return" : "退回" : en ? "Outbound" : "寄出"),
              status: row => stateBadge(row.event),
              body: row => <CardFacts items={[
                { label: t("订单号"), value: row.order.orderNo },
                { label: t("订单状态"), value: t(orderStatusLabels[row.order.status] ?? row.order.status) },
                { label: en ? "Recorded event" : "发生时间", value: dayjs(row.event.occurredAt).format("YYYY-MM-DD HH:mm") }
              ]} />,
              actions: (row, afterClose) => <Button onClick={() => afterClose(() => navigation.openOrder(row.order.id))}>{t("详情")}</Button>
            }}
            rowKey={row => JSON.stringify([row.order.id, row.returning, row.event.trackingNumber])}
            onRefresh={() => orders.refetch()} refreshing={orders.isFetching}
            pagination={{ current: query.page, pageSize: query.pageSize, total: page?.total, showSizeChanger: true,
              showTotal: count => en ? count + " orders" : "共 " + count + " 笔订单",
              onChange: (next, size) => setQuery(old => ({ ...old, page: size === old.pageSize ? next : 1, pageSize: size })) }}
            columns={[
              { title: en ? "Tracking / order" : "运单号 / 租赁订单", key: "tracking", minWidth: 166,
                render: (_, { order, event }) => <DataTableText primary={event.trackingNumber} secondary={order.orderNo} /> },
              { title: en ? "Direction" : "寄送方向", key: "direction", width: 104,
                render: (_, { returning }) => <DataTableLabel icon={returning ? PackageOpen : Package} tone={returning ? "amber" : "blue"}>
                  {returning ? en ? "Return" : "退回" : en ? "Outbound" : "寄出"}</DataTableLabel> },
              { title: en ? "Carrier" : "承运商", key: "carrier", minWidth: 110, render: (_, { event }) => event.carrierName },
              { title: en ? "Items / customer" : "租赁商品 / 客户", key: "customer", minWidth: 160,
                render: (_, { order }) => <DataTableText primary={order.lines.map(line => line.itemGroupName).join("、") || "—"}
                  secondary={order.membershipSnapshot?.personalCustomerName ?? order.customerName} /> },
              { title: en ? "Milestone" : "履约状态", key: "state", minWidth: 118,
                render: (_, { event }) => stateBadge(event) },
              { title: t("订单状态"), key: "order", minWidth: 102, render: (_, { order }) => t(orderStatusLabels[order.status] ?? order.status) },
              { title: en ? "Recorded event" : "发生时间", key: "time", minWidth: 134,
                render: (_, { event }) => dayjs(event.occurredAt).format("YYYY-MM-DD HH:mm") },
              { title: t("操作"), key: "actions", width: 80,
                render: (_, { order }) => <Button type="link" onClick={() => navigation.openOrder(order.id)}>{t("详情")}</Button> }
            ]} />}
      </QueryState>
    </ListSection>
  </CorePage></PageEnter>;
}
