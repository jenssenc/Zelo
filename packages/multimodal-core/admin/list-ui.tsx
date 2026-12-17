/**
 * 多式联运管理后台共享列表与卡片视图适配器。
 * 复用平台公开 Table、ListSection、QueryState、UIArc RecordCard 与紧凑/伸缩列宽基线，
 * 不修改平台底座或 UIArc vendor，不引入第二套表格/卡片框架。
 */
import { useEffect, type ComponentType, type ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import type { CoreListQuery } from "@rental-os/platform-admin/core";
import * as adminUI from "@rental-os/platform-admin/ui";
import {
  Button,
  DataTableStatus,
  DeleteOutlined,
  FormSection,
  ListFilterBar,
  ListSection,
  PlusOutlined,
  QueryState,
  Table,
  type DataTableStatusTone,
  type EmptySceneKind,
  type ListCard,
} from "@rental-os/platform-admin/ui";
import type { ColumnType, TableProps } from "antd/es/table";
import styles from "./list-ui.module.css";

const wrappedPageCache = new WeakMap<ComponentType, ComponentType>();

// 旧宿主只公开了内容栈。两版均由宿主决定正文边距和表单布局。
const layouts: { PageStack?: typeof adminUI.RecordDetailStack; RecordDetailStack: typeof adminUI.RecordDetailStack } = adminUI;
const PageStack = layouts.PageStack ?? layouts.RecordDetailStack;

export function withMultimodalPageShell(Page: ComponentType): ComponentType {
  const existing = wrappedPageCache.get(Page);
  if (existing) return existing;
  function MultimodalPageShell() {
    return <PageStack><Page /></PageStack>;
  }
  MultimodalPageShell.displayName = `MultimodalPageShell(${Page.displayName ?? Page.name ?? "Page"})`;
  wrappedPageCache.set(Page, MultimodalPageShell);
  return MultimodalPageShell;
}

/** 统一列宽角色：短标量/状态/金额/时间/操作列传 width<=112 以启用底座 Table 的紧凑贴合模式，主信息列留空由容器平滑伸缩。 */
export const columnRole = {
  primary: (minWidth = 200) => ({ minWidth }),
  text: (minWidth = 148) => ({ minWidth }),
  compact: (minWidth = 88) => ({ width: 112, minWidth }),
  code: (minWidth = 144) => ({ width: 112, minWidth }),
  status: (minWidth = 104) => ({ width: 112, minWidth }),
  money: (minWidth = 120) => ({ width: 112, minWidth, align: "right" as const }),
  dateTime: (minWidth = 148) => ({ width: 112, minWidth }),
  actions: (minWidth = 96) => ({ key: "actions", width: 112, minWidth }),
} as const;

const SHANGHAI_FORMATTER = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

const SHANGHAI_DATE_FORMATTER = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** 紧凑可读时间（YYYY-MM-DD HH:mm，Asia/Shanghai），避免默认 toLocaleString 撑宽表列。 */
export function shortAt(value: string | null | undefined, empty = "未提供"): string {
  if (!value) return empty;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return SHANGHAI_FORMATTER.format(date).replace(/\//g, "-");
}

export function shortDate(value: string | null | undefined, empty = "未提供"): string {
  if (!value) return empty;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return SHANGHAI_DATE_FORMATTER.format(date).replace(/\//g, "-");
}

/** 列表内安全展示长 UUID，悬停可读完整原编号，不撑破列宽。 */
export function ShortCode({ value, empty = "—" }: { value?: string | null; empty?: string }) {
  if (!value) return <span className={styles.codeText}>{empty}</span>;
  const compact = /^MM-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value)
    ? value.slice(0, 11) + "…" + value.slice(-4)
    : value.length > 22 && /^[0-9a-f-]{32,}$/i.test(value) ? value.slice(0, 8) + "…" + value.slice(-4) : value;
  return <span className={styles.codeText} title={value}>{compact}</span>;
}

export function TabularText({ children }: { children: ReactNode }) {
  return <span className={styles.tabular}>{children}</span>;
}

/** 统一样式的行内操作链接区，遵循 Rental 列表清爽无框按钮规范。 */
export function RowActions({ children }: { children: ReactNode }) {
  return <span className={styles.rowActions}>{children}</span>;
}

/** 紧凑行内控件条，防止列表与表单区块内的选择器与翻页按钮被纵向容器拉成全宽。 */
export function InlineControls({ children }: { children: ReactNode }) {
  return <div className={styles.inlineControls} data-inline-controls="">{children}</div>;
}

/** 详情页内的交互办理区：使用强调边界卡片将“业务办理”与上方只读事实清晰区隔。 */
export function ActionPanel({
  title,
  description,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
}) {
  return (
    <FormSection title={title} description={description} data-action-panel="">
      {children}
    </FormSection>
  );
}

/** 动态条目子卡底部操作栏（如移除/排序），靠右对齐不拉满整行。 */
export function RepeaterFooter({ children }: { children: ReactNode }) {
  return <div className={styles.repeaterFooter}>{children}</div>;
}

/** 表单动态列表新增按钮，沿 Rental Core 虚线通栏新增样式。 */
export function RepeaterAddButton({
  children,
  onClick,
  disabled,
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <Button type="dashed" block icon={<PlusOutlined />} disabled={disabled} onClick={onClick}>
      {children}
    </Button>
  );
}

/** 表单动态列表子卡移除按钮，紧凑无框危险态。 */
export function RepeaterRemoveButton({
  children,
  onClick,
  disabled,
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <Button type="text" danger size="small" icon={<DeleteOutlined />} disabled={disabled} onClick={onClick}>
      {children}
    </Button>
  );
}

/** 在双列 FormSection 栅格内显式占据整行的辅助容器。 */
export function FieldSpanFull({ children }: { children: ReactNode }) {
  return <div className={styles.spanFull}>{children}</div>;
}

/** 详情页与表单内的次要说明文字。 */
export function DetailNote({ children }: { children: ReactNode }) {
  return <p className={styles.detailNote}>{children}</p>;
}

export function RowAction({
  children,
  onClick,
  disabled,
  danger,
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <Button type="link" size="small" disabled={disabled} danger={danger} onClick={onClick}>
      {children}
    </Button>
  );
}

export function StatusPill({ tone, children }: { tone: DataTableStatusTone; children: ReactNode }) {
  return <DataTableStatus variant="soft" tone={tone}>{children}</DataTableStatus>;
}

/**
 * 与平台 CoreList 等价的分页列表组件，同时透传底座 Table 的 UIArc `cardView`、
 * `caption` 与 `emptyScene`，让支持浏览/对比的业务页直接启用列表／卡片分段切换与快速查看。
 */
export function MultimodalList<Row extends object>({
  query,
  queryKey,
  title,
  extra,
  initiallyHidden,
  pagination,
  columns,
  rowKey,
  controls,
  rowSelection,
  cardView,
  caption,
  emptyScene,
}: {
  query: CoreListQuery<Row> & { isPlaceholderData?: boolean };
  queryKey: readonly unknown[];
  title?: ReactNode;
  extra?: ReactNode;
  initiallyHidden?: readonly string[];
  pagination: { offset: number; limit: number; onChange: (offset: number, limit: number) => void };
  columns: ColumnType<Row>[];
  rowKey: NonNullable<TableProps<Row>["rowKey"]>;
  controls?: ReactNode;
  rowSelection?: TableProps<Row>["rowSelection"];
  cardView?: ListCard<Row> & { defaultView?: "list" | "cards" };
  caption?: string;
  emptyScene?: EmptySceneKind;
}) {
  const { offset, limit, onChange } = pagination;
  const page = query.isPlaceholderData ? undefined : query.data;
  const last = page?.total ? Math.floor((page.total - 1) / limit) * limit : 0;
  const outside = Boolean(page && offset > last);
  useEffect(() => {
    if (!page || query.isFetching || query.isPending || query.error) return;
    if (outside) onChange(last, limit);
  }, [page, query.isFetching, query.isPending, query.error, outside, last, limit, onChange]);
  const loading = query.isPending || Boolean(query.isPlaceholderData) || (!page && query.isFetching) || outside;
  const busy = loading || query.isFetching || Boolean(query.error);

  return (
    <ListSection title={title} extra={extra} controls={query.error ? undefined : controls}>
      {query.error && controls ? <ListFilterBar>{controls}</ListFilterBar> : null}
      <QueryState
        loading={false}
        error={query.error}
        onRetry={() => query.refetch()}
        transitionKey={JSON.stringify([queryKey, Boolean(query.error && !page)])}
      >
        <Table<Row>
          {...(initiallyHidden && { initiallyHidden })}
          columns={columns}
          rowKey={rowKey}
          dataSource={page?.rows}
          sorting={false}
          caption={caption}
          emptyScene={emptyScene}
          cardView={cardView}
          rowSelection={
            rowSelection
              ? {
                  ...rowSelection,
                  getCheckboxProps: row => ({
                    ...rowSelection.getCheckboxProps?.(row),
                    disabled: busy || rowSelection.getCheckboxProps?.(row)?.disabled,
                  }),
                }
              : undefined
          }
          loading={loading}
          refreshing={query.isFetching}
          onRefresh={() => query.refetch()}
          pagination={{
            current: Math.floor(offset / limit) + 1,
            pageSize: limit,
            total: page?.total,
            showSizeChanger: true,
            disabled: busy,
            onChange: (next, size) => onChange((next - 1) * size, size),
          }}
        />
      </QueryState>
    </ListSection>
  );
}

/* ---------- UIArc RecordCard 内部可复用业务卡片积木 ---------- */

export function CardStack({ children }: { children: ReactNode }) {
  return <div className={styles.cardStack}>{children}</div>;
}

export function CardMetaList({ children }: { children: ReactNode }) {
  return <div className={styles.metaList}>{children}</div>;
}

export function CardMetaRow({
  icon: Icon,
  children,
  muted,
}: {
  icon: ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  children: ReactNode;
  muted?: boolean;
}) {
  return (
    <div className={styles.metaRow} data-muted={muted ? "" : undefined}>
      <Icon className={styles.metaIcon} aria-hidden />
      <span className={styles.metaText}>{children}</span>
    </div>
  );
}

export function CardPillRow({
  items,
  label,
}: {
  items: Array<{
    key: string;
    label: string;
    icon?: ComponentType<{ "aria-hidden"?: boolean }>;
    subtle?: boolean;
    off?: boolean;
  }>;
  label?: string;
}) {
  if (!items.length) return null;
  return (
    <ul className={styles.pillRow} aria-label={label}>
      {items.map(item => {
        const Icon = item.icon;
        return (
          <li
            key={item.key}
            className={styles.pill}
            data-subtle={item.subtle ? "" : undefined}
            data-off={item.off ? "" : undefined}
          >
            {Icon && <Icon aria-hidden />}
            <span>{item.label}</span>
          </li>
        );
      })}
    </ul>
  );
}

export function CardPriceBoard({
  label,
  badge,
  value,
  unit,
  muted,
}: {
  label: string;
  badge?: ReactNode;
  value: ReactNode;
  unit?: ReactNode;
  muted?: boolean;
}) {
  return (
    <div className={styles.priceBoard} data-muted={muted ? "" : undefined}>
      <div className={styles.priceBoardTop}>
        <span>{label}</span>
        {badge}
      </div>
      <div className={styles.priceBoardMain}>
        <span className={styles.priceValue}>{value}</span>
        {unit && <span className={styles.priceUnit}>{unit}</span>}
      </div>
    </div>
  );
}

export function CardTicket({
  inactive,
  kind,
  value,
  cap,
  lead,
  facts,
}: {
  inactive?: boolean;
  kind: string;
  value: ReactNode;
  cap?: ReactNode;
  lead: ReactNode;
  facts: Array<{ label: string; value: ReactNode }>;
}) {
  return (
    <div className={styles.ticketWrap} data-inactive={inactive ? "" : undefined}>
      <div className={styles.ticket}>
        <div className={styles.ticketStub}>
          <span>{kind}</span>
          <strong>{value}</strong>
          {cap && <small>{cap}</small>}
        </div>
        <div className={styles.ticketBody}>
          <p className={styles.ticketLead}>{lead}</p>
          <dl className={styles.ticketMeta}>
            {facts.map(item => (
              <div key={item.label}>
                <dt>{item.label}</dt>
                <dd>{item.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </div>
  );
}

export function CardScheduleStrip({
  fromLabel,
  fromValue,
  toLabel,
  toValue,
}: {
  fromLabel: string;
  fromValue: ReactNode;
  toLabel: string;
  toValue: ReactNode;
}) {
  return (
    <div className={styles.scheduleStrip}>
      <div className={styles.scheduleNode}>
        <span>{fromLabel}</span>
        <strong>{fromValue}</strong>
      </div>
      <span className={styles.scheduleArrow} aria-hidden>
        <ArrowRight size={14} />
      </span>
      <div className={styles.scheduleNode} data-end="">
        <span>{toLabel}</span>
        <strong>{toValue}</strong>
      </div>
    </div>
  );
}

export function CardDividerRow({ label, value }: { label: ReactNode; value: ReactNode }) {
  return (
    <div className={styles.dividerRow}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}
