/** Column preferences are local to this live table. Only Done applies changes. */
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors } from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { Table, VisibilityState } from "@tanstack/react-table";
import * as Popover from "@radix-ui/react-popover";
import { Check, Columns3, GripVertical, LockKeyhole, Search, X } from "lucide-react";
import { useState } from "react";
import { useLocale } from "../../../app/locale";
import { Button } from "../Button";
import { Input } from "../Input";
import { Switch } from "../Switch";
import styles from "./DataTable.module.css";

function ColumnChoice({ id, name, locked, draggable, checked, toggle }: {
  id: string; name: string; locked: boolean; draggable: boolean; checked: boolean; toggle(value: boolean): void;
}) {
  const { t } = useLocale();
  const { setNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({ id, disabled: !draggable });
  return <div ref={setNodeRef} className={styles.columnItem} style={{ transform: CSS.Transform.toString(transform), transition, zIndex: isDragging ? 1 : undefined }}>
    {draggable ? <button type="button" className={styles.dragHandle} {...attributes} {...listeners}
      aria-label={t("调整列位置") + " · " + name}><GripVertical size={15}/></button> : <LockKeyhole size={14} aria-hidden/>}
    <span title={name} className={styles.columnLabel}>{name}</span>
    <Switch aria-label={name} disabled={locked} checked={checked} onChange={toggle} />
  </div>;
}

export function DataTableViewOptions<T>({ table, label, disabled }: { table: Table<T>; label: (id: string) => string; disabled?: boolean }) {
  const { t } = useLocale();
  const [open, setOpen] = useState(false), [query, setQuery] = useState(""), [searching, setSearching] = useState(false);
  const [order, setOrder] = useState<string[]>([]), [visible, setVisible] = useState<VisibilityState>({});
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const columns = table.getAllLeafColumns();
  const ids = columns.map(column => column.id);
  const movable = (id: string) => {
    const column = columns.find(item => item.id === id);
    return column?.getCanHide() && !column.getIsPinned();
  };
  // Dynamic permissions can remove columns while the popover is open. Never re-add a retired field.
  const draft = [...order.filter(id => ids.includes(id) && movable(id)), ...ids.filter(id => !order.includes(id) && movable(id))];
  let nextMovable = 0;
  const live = ids.map(id => movable(id) ? draft[nextMovable++] : id);
  const available = live.filter(id => id !== "expand" && id !== "select");
  const keyword = query.trim().toLocaleLowerCase();
  const choices = available.filter(id => (label(id) + " " + id).toLocaleLowerCase().includes(keyword));
  const changeOpen = (next: boolean) => {
    if (next) {
      setOrder(ids); setVisible(table.getState().columnVisibility);
      setSearching(available.length > 8); setQuery("");
    }
    setOpen(next);
  };
  const reset = () => {
    setOrder(table.getAllFlatColumns().filter(column => !column.columns.length).map(column => column.id));
    setVisible(table.initialState.columnVisibility ?? {}); setQuery("");
  };
  const apply = () => {
    if (disabled) return;
    table.setColumnOrder(live);
    table.setColumnVisibility(Object.fromEntries(columns.filter(item => item.getCanHide() ? visible[item.id] === false : !item.getIsVisible())
      .map(item => [item.id, false])));
    setOpen(false);
  };
  return <Popover.Root open={open} onOpenChange={changeOpen}>
    <Popover.Trigger asChild><Button size="small" className={styles.viewTrigger} disabled={disabled}
      title={t("显示列")} aria-label={t("显示或隐藏列")}><Columns3 size={16}/><span className={styles.toolLabel}>{t("显示列")}</span></Button></Popover.Trigger>
    <Popover.Portal><Popover.Content className={styles.columnViewMenu} align="end" sideOffset={6} collisionPadding={12}
      aria-label={t("显示或隐藏列")} data-slot="popover-content">
      <div className={styles.toolHeading}><h4>{t("显示列")}</h4>
        <Button type="text" size="small" icon={<Search size={15}/>} aria-label={t("搜索列…")} aria-expanded={searching}
          onClick={() => { setSearching(!searching); setQuery(""); }} />
        <Popover.Close asChild><Button type="text" size="small" aria-label={t("关闭")} icon={<X size={16}/>} /></Popover.Close></div>
      {searching && <div className={styles.columnSearchWrapper}><Input autoFocus allowClear value={query}
        placeholder={t("搜索列…")} aria-label={t("搜索列…")} onChange={event => setQuery(event.target.value)} /></div>}
      <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={[restrictToVerticalAxis]} onDragEnd={({active, over}) => {
        if (!over || active.id === over.id) return;
        const slots = choices.filter(movable), from = slots.indexOf(String(active.id)), to = slots.indexOf(String(over.id));
        if (from < 0 || to < 0) return;
        const moved = arrayMove(slots, from, to);
        let index = 0;
        setOrder(live.map(id => slots.includes(id) ? moved[index++] : id));
      }}>
        <SortableContext items={choices.filter(movable)} strategy={verticalListSortingStrategy}>
          <div className={styles.columnList}>
            {!choices.length && <div className={styles.columnEmpty}>{t("没有匹配的列")}</div>}
            {choices.map(id => <ColumnChoice key={id} id={id} name={label(id)} locked={!table.getColumn(id)?.getCanHide()}
              draggable={!!movable(id)} checked={visible[id] !== false} toggle={value => setVisible(old => ({ ...old, [id]: value }))} />)}
          </div>
        </SortableContext>
      </DndContext>
      <div className={styles.toolFooter}><Button size="small" type="link" onClick={reset}>{t("恢复默认")}</Button>
        <Button size="small" type="primary" disabled={disabled} icon={<Check size={15}/>} onClick={apply}>{t("完成")}</Button></div>
    </Popover.Content></Popover.Portal>
  </Popover.Root>;
}
