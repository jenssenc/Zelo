/** 原消息／监管详情的普通待办插槽；根提供同源结果与登记导航，不在此调用Task或业务写入。 */
import { QueryState, useLocale } from "@rental-os/platform-admin/core";
import { ActionButton, Alert, Button, DataTableStatus, ListSection, RecordFacts } from "@rental-os/platform-admin/ui";
import { currentEventWorkItems, eventWorkItemsCopy, eventWorkItemsError, eventWorkItemPresentation, eventWorkItemBusinessState,
  eventWorkItemResponsibility, useEventWorkItemsControls, type EventWorkItemsProps } from "./event-work-items-view";

export function EventWorkItemsPanel(props: EventWorkItemsProps) {
  const { locale } = useLocale(), text = eventWorkItemsCopy(locale), view = currentEventWorkItems(props, "operator");
  const controls = useEventWorkItemsControls(props.current.readKey, Boolean(props.disabled || props.loading));
  const disabled = Boolean(props.disabled || props.loading || controls.busy);
  const retry = props.onRetry && <span onClick={event => event.stopPropagation()}>
    <ActionButton key={props.current.readKey} type="button" variant="secondary" intent="retry" label={text.retry}
      pendingLabel={text.loading} successLabel={text.readComplete} disabled={disabled} onAction={async () => {
        if (!await controls.run(props.onRetry!)) throw new Error(text.failed);
      }} />
  </span>;
  return <ListSection title={text.section}>
    <QueryState loading={props.loading} transitionKey={props.current.readKey}>
      {view.state === "loading" ? <p role="status">{text.loading}</p>
        : view.state === "error" || view.state === "unavailable" ? <Alert type="error" title={view.state === "error" ? eventWorkItemsError(props.error, locale) : text.unavailable}
          description={text.recovery} action={retry} />
          : view.state === "unread" ? <Alert type="info" title={text.unread} action={retry} />
            : view.state === "waiting_assignment" || view.state === "not_applicable" ? <>
              <Alert type="info" title={view.state === "waiting_assignment" ? text.waiting : text.empty}
                description={view.state === "waiting_assignment" ? text.waitingDetail : text.emptyDetail} />
              {props.openOrigin ? <Button htmlType="button" disabled={disabled} onClick={event => {
                event.stopPropagation(); void controls.run(props.openOrigin!);
              }}>{text.origin}</Button> : <p role="status">{text.noNavigation}</p>}
            </> : view.value?.items.map(item => {
              const display = eventWorkItemPresentation(item, locale), navigate = props.navigation?.[item.target.kind];
              return <ListSection key={item.key} title={display.title} extra={<>
                <DataTableStatus variant="soft" tone={item.state === "changed" ? "warning" : item.state === "pending" ? "info" : "neutral"}>{display.status}</DataTableStatus>
                {navigate && <Button htmlType="button" disabled={disabled} onClick={event => {
                  event.stopPropagation(); void controls.run(() => navigate(item));
                }}>{display.openLabel}</Button>}
              </>}>
                {display.note && <Alert type={item.state === "changed" ? "warning" : "info"} title={display.note} />}
                <RecordFacts items={[
                  { key: "target", label: text.target, value: `${text[item.target.kind]} · ${item.target.id}` },
                  { key: "responsibility", label: text.responsibility, value: eventWorkItemResponsibility(props, item, locale) ?? text.responsibilityMissing },
                  { key: "business-state", label: text.businessState, value: eventWorkItemBusinessState(item, locale) },
                  { key: "current-revision", label: text.currentRevision, value: item.currentRevision },
                  { key: "source", label: text.source, value: `${text[item.source.kind]} · ${item.source.id}` },
                  { key: "source-revision", label: text.sourceRevision, value: item.source.revision },
                  { key: "target-revision", label: text.targetRevision, value: item.target.revision },
                  { key: "enterprise", label: text.enterprise, value: item.enterpriseId ?? text.publicScope },
                  { key: "delivery", label: text.delivery, value: display.delivery },
                ]} />
                <p>{display.deliveryDetail}</p>
                {!navigate && <p role="status">{text.noNavigation}</p>}
              </ListSection>;
            })}
    </QueryState>
    {controls.failed && <Alert type="error" title={text.actionFailed} />}
  </ListSection>;
}
export type { EventWorkItemsProps } from "./event-work-items-view";
