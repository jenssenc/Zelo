/** One list-query row. Secondary criteria use the original UIArc anchored Popover;
 * page-owned values and transport stay intact; measurement never creates duplicate controls. */
import { Children, Fragment, cloneElement, isValidElement, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { SlidersHorizontal } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/registry/components/popover/popover";
import { ADMIN_LIST_CONTROL_WIDTH as LIST_WIDTH, ADMIN_LIST_METRICS } from "../../app/designTokens";
import { useLocale } from "../../app/locale";
import { Button } from "./Button";
import { SearchField } from "./SearchField";
import { Segmented } from "./Segmented";
import { Tabs } from "./Tabs";
import { Select } from "./Select";
import { ListFilters, listFilterElements, type ListFiltersProps } from "./ListFilters";
import { planListFilters } from "./listFilterLayout";
import styles from "./data-table/DataTable.module.css";

type Kind = "category" | "search" | "filter" | "reset" | "action";
type ItemProps = { children: ReactNode; kind?: Kind; label?: string; active?: boolean; width?: keyof typeof LIST_WIDTH; priority?: boolean; collapsed?: boolean };
type Entry = ItemProps & { key: string; kind: Kind };

function simpleSelect(entry: Entry) {
  return isValidElement<{ value?: unknown; placeholder?: string; options?: { value: unknown; label: string }[]; onChange?: (value: unknown) => void; mode?: string }>(entry.children)
    && entry.children.type === Select && !entry.children.props.mode && Array.isArray(entry.children.props.options) ? entry.children : undefined;
}

function clearEntry(entry: Entry): (() => void) | undefined {
  const select = simpleSelect(entry);
  if (select?.props.onChange) return () => select.props.onChange!(select.props.options?.find(option => option.value === "" || option.value === "all")?.value);
  const child = entry.children;
  if (isValidElement<{ options?: { value: string | number }[]; onChange?: (value: string | number) => void }>(child) && child.type === Segmented && child.props.options?.length && child.props.onChange)
    return () => child.props.onChange!(child.props.options![0].value);
  if (isValidElement<{ onValueChange?: (value: string) => void }>(child) && child.type === SearchField && child.props.onValueChange)
    return () => child.props.onValueChange!("");
  return undefined;
}

/** Explicitly describe a wrapped/custom business filter; ordinary shared fields are inferred. */
export function ListFilterItem({ children }: ItemProps) { return <>{children}</>; }

/** A view switch changes the content schema; it must never become a hidden criterion.
 * Fragments are transparent, but custom fields keep their existing component identity. */
export function splitListControls(children: ReactNode): { navigation: ReactNode[]; filters: ReactNode[] } {
  const navigation: ReactNode[] = [], filters: ReactNode[] = [];
  for (const child of Children.toArray(children)) {
    if (isValidElement<{ children?: ReactNode }>(child) && child.type === Fragment) {
      const nested = splitListControls(child.props.children);
      navigation.push(...nested.navigation); filters.push(...nested.filters);
    } else if (isValidElement(child) && child.type === Tabs) navigation.push(child);
    else filters.push(child);
  }
  return { navigation, filters };
}

function entriesFrom(children: ReactNode, t: (value: string) => string, prefix = ""): Entry[] {
  return Children.toArray(children).flatMap((node, index): Entry[] => {
    if (!isValidElement<Record<string, unknown>>(node)) return [];
    const key = prefix + (node.key ?? index);
    const props = node.props;
    if (node.type === Fragment) return entriesFrom(props.children as ReactNode, t, key + "/");
    if (node.type === ListFilters) return entriesFrom(listFilterElements(props as unknown as ListFiltersProps, t), t, key + "/");
    if (node.type === ListFilterItem) return [{ ...props as ItemProps, key, kind: (props.kind as Kind) ?? "filter" }];
    const kind: Kind = node.type === Segmented ? "category" : node.type === SearchField ? "search"
      : props["data-list-filter-reset"] != null || props.children === t("清除筛选") ? "reset" : node.type === Button ? "action" : "filter";
    const label = props["aria-label"] ?? props.placeholder ?? props.label ?? (kind === "action" ? props.children : undefined);
    const value = props.value ?? props.activeKey ?? props.checked;
    const firstTab = (props.items as { key: string }[] | undefined)?.[0]?.key ?? (kind === "category" ? (props.options as { value: string | number }[] | undefined)?.[0]?.value : undefined);
    return [{ key, kind, children: node, label: typeof label === "string" ? label : undefined,
      active: Array.isArray(value) ? value.some(Boolean) : value != null && value !== "" && value !== "all" && value !== false && value !== firstTab }];
  });
}

export function ListFilterBar({ children }: { children: ReactNode }) {
  const { t } = useLocale();
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const moreTrigger = useRef<HTMLButtonElement>(null);
  const slots = useRef(new Map<string, HTMLDivElement>());
  const measured = useRef(new Map<string, number>());
  const labels = useRef(new Map<string, HTMLSpanElement>());
  const [layout, setLayout] = useState<ReturnType<typeof planListFilters> & {
    compact: boolean; selectWidths: Record<string, number>;
  }>();
  const [open, setOpen] = useState(false);
  const entries = entriesFrom(children, t);
  const categories = entries.filter(item => item.kind === "category");
  const searches = entries.filter(item => item.kind === "search");
  const fields = entries.filter(item => item.kind === "filter" && !item.collapsed);
  const secondaryFields = entries.filter(item => item.kind === "filter" && item.collapsed);
  const explicitResets = entries.filter(item => item.kind === "reset" && !(isValidElement<{ disabled?: boolean }>(item.children) && item.children.props.disabled));
  const actions = entries.filter(item => item.kind === "action");
  const activeEntries = entries.filter(item => item.active && (item.kind === "filter" || item.kind === "search" || item.kind === "category"));
  const canClearAll = activeEntries.length > 0 && activeEntries.every(item => clearEntry(item));
  const resets: Entry[] = explicitResets.length ? explicitResets : canClearAll ? [{ key: "clear-all", kind: "reset", children: <Button type="text" onClick={() => activeEntries.forEach(item => clearEntry(item)?.())}>{t("清除筛选")}</Button> }] : [];
  const compact = layout?.compact ?? false;
  const displayLabel = (entry: Entry) => {
    const select = simpleSelect(entry);
    if (!select) return entry.label ?? "";
    return select.props.options?.find(option => Object.is(option.value, select.props.value))?.label ?? entry.label ?? select.props.placeholder ?? "";
  };
  // Input text and refreshed rows do not change this layout. Observe actual
  // content sizes as well, including late fonts, the refresh clock and badges.
  const geometry = JSON.stringify([...categories, ...searches, ...fields, ...resets, ...actions].map(entry =>
    [entry.key, entry.kind, entry.width, entry.priority, !!simpleSelect(entry)]));
  const forcedMore = secondaryFields.length > 0;
  useLayoutEffect(() => {
    const bar = root.current;
    if (!bar) return;
    const intrinsic = [...categories, ...resets, ...actions];
    const keep = new Set(intrinsic.map(entry => entry.key));
    for (const key of measured.current.keys()) if (!keep.has(key)) measured.current.delete(key);
    const adaptive = fields.filter(entry => !entry.width && simpleSelect(entry));
    const measure = () => {
      const width = bar.clientWidth;
      if (!width) return;
      const narrow = width < ADMIN_LIST_METRICS.categoryInlineMinWidth;
      for (const entry of intrinsic) {
        const node = slots.current.get(entry.key);
        if (!node || !bar.contains(node)) continue;
        // Portalled controls use panel dimensions, not their inline widths.
        const size = entry.kind === "category" ? Math.max(node.scrollWidth, ...[...node.querySelectorAll("*")].map(child => child.scrollWidth))
          : Math.ceil(node.getBoundingClientRect().width);
        measured.current.set(entry.key, size);
      }
      const selectWidths = Object.fromEntries(adaptive.map(entry => [entry.key, Math.min(ADMIN_LIST_METRICS.adaptiveSelectMax,
        Math.max(ADMIN_LIST_METRICS.adaptiveSelectMin, (labels.current.get(entry.key)?.scrollWidth ?? 0) + ADMIN_LIST_METRICS.adaptiveSelectInset))]));
      const sizeOf = (entry: Entry) => measured.current.get(entry.key) ?? LIST_WIDTH[entry.width ?? "select"];
      const category = narrow ? 0 : Math.min(categories.reduce((sum, entry) => sum + (measured.current.get(entry.key) ?? LIST_WIDTH.wide), 0), width * .6);
      const gap = parseFloat(getComputedStyle(bar).columnGap) || 0;
      const moreWidth = moreTrigger.current?.offsetWidth ??
        (width <= ADMIN_LIST_METRICS.compactTriggerMaxWidth ? ADMIN_LIST_METRICS.moreSearchCompactWidth : ADMIN_LIST_METRICS.moreSearchWidth);
      const next = planListFilters({ available: width, category, categoryMin: category,
        search: searches.length ? LIST_WIDTH.search : 0,
        searchMin: searches.length ? LIST_WIDTH.searchMin : 0,
        searchCompactMin: searches.length ? LIST_WIDTH.compact : 0,
        fieldWidths: fields.map(entry => selectWidths[entry.key] ?? LIST_WIDTH[entry.width ?? "select"]),
        preferFirst: Boolean(fields[0]?.priority), actions: actions.map(sizeOf), resets: resets.map(sizeOf),
        gap, moreWidth, collapsedCategory: narrow && categories.length > 0, forcedMore });
      setLayout(previous => previous && previous.compact === narrow && previous.more === next.more && previous.count === next.count
        && previous.search === next.search && previous.category === next.category
        && Object.keys(previous.selectWidths).length === adaptive.length && adaptive.every(item => previous.selectWidths[item.key] === selectWidths[item.key])
        ? previous : { ...next, compact: narrow, selectWidths });
      if (!next.more) setOpen(false);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    if (moreTrigger.current) observer.observe(moreTrigger.current);
    for (const entry of intrinsic) {
      const node = slots.current.get(entry.key);
      if (!node || !bar.contains(node)) continue;
      observer.observe(node);
      if (entry.kind === "category" && node.firstElementChild) observer.observe(node.firstElementChild);
    }
    for (const label of labels.current.values()) observer.observe(label);
    return () => observer.disconnect();
  }, [geometry, forcedMore, compact, layout?.more]);
  const selectWidths = layout?.selectWidths ?? {};
  const inlineFields = fields.slice(0, layout?.count ?? fields.length);
  const collapsed = [...(compact ? categories : []), ...fields.slice(inlineFields.length), ...secondaryFields];
  const activeCount = collapsed.filter(item => item.active).length;
  // A child Select/Combobox may portal outside this panel. Only its actual
  // aria-controls target belongs to this popover; unrelated page overlays do not.
  const ownsPopupTarget = (target: EventTarget | null) => target instanceof Node &&
    [...(panel.current?.querySelectorAll("[aria-controls]") ?? [])].some(control =>
      control.getAttribute("aria-controls")?.split(/\s+/u).some(id => document.getElementById(id)?.contains(target)));
  const item = (entry: Entry, inPanel = false) => <div key={entry.key} data-filter-kind={entry.kind} data-adaptive-select={!entry.width && simpleSelect(entry) ? "" : undefined} data-filter-active={entry.active || undefined}
    ref={node => { if (node) slots.current.set(entry.key, node); else slots.current.delete(entry.key); }}
    style={!inPanel ? { width: entry.kind === "category" && layout ? layout.category / categories.length : entry.kind === "search" && layout ? layout.search : entry.width ? LIST_WIDTH[entry.width] : simpleSelect(entry) ? selectWidths[entry.key] ?? ADMIN_LIST_METRICS.adaptiveSelectMin : undefined } : undefined}
    className={inPanel ? styles.filterPanelField : styles.filterSlot} role={inPanel ? "group" : undefined} aria-label={inPanel ? entry.label : undefined}>
    {inPanel && entry.label && <span className={styles.filterLabel} aria-hidden="true">{entry.label}</span>}
    {!inPanel && compact && entry.kind === "action" && isValidElement<{ icon?: ReactNode; children?: ReactNode; "aria-label"?: string; title?: string }>(entry.children) && entry.children.props.icon
      ? cloneElement(entry.children, { children: null, "aria-label": entry.label, title: entry.label }) : entry.children}
  </div>;
  return <div ref={root} className={styles.filterBar} data-list-filter-bar="" data-has-category={categories.length ? "" : undefined}>
    {searches.map(entry => item(entry))}{!compact && categories.map(entry => item(entry))}{inlineFields.map(entry => item(entry))}
    {layout?.more ? <Popover open={open} onOpenChange={setOpen} modal={false}>
      <PopoverTrigger asChild><Button ref={moreTrigger} className={styles.moreSearch} aria-label={t("更多搜索")}>
        <SlidersHorizontal size={16} aria-hidden="true" /><span className={styles.moreSearchText}>{t("更多搜索")}</span>
        {activeCount > 0 && <span className={styles.filterCount} aria-label={t("{count} 个已选条件", { count: activeCount })}>{activeCount}</span>}
      </Button></PopoverTrigger>
      <PopoverContent ref={panel} side="bottom" align="start" className={styles.filterPopover} aria-label={t("更多搜索")}
        onInteractOutside={event => { if (ownsPopupTarget(event.target)) event.preventDefault(); }}>
        <div className={styles.filterPanelFields}>{collapsed.map(entry => item(entry, true))}</div>
        {resets.length > 0 && <div className={styles.filterPanelFooter}>{resets.map(entry => item(entry, true))}</div>}
      </PopoverContent>
    </Popover> : null}
    {!layout?.more && resets.map(entry => item(entry))}
    {actions.map(entry => item(entry))}
    <div className={styles.filterMeasure} aria-hidden="true">{fields.map(entry => <span key={entry.key} ref={node => { if (node) labels.current.set(entry.key, node); else labels.current.delete(entry.key); }}>{displayLabel(entry)}</span>)}</div>
  </div>;
}
