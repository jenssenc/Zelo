/** 原助手／资料详情的知识引用插槽；纯文本与原版本可逐条选择，当前权限及来源查看由宿主处理。 */
import { Fragment } from "react";
import { QueryState, useLocale } from "@rental-os/platform-admin/core";
import { Alert, Button, DataTableStatus, ListSection, RecordFacts } from "@rental-os/platform-admin/ui";
import { currentKnowledgeReferences, knowledgeReferencesCopy, knowledgeReferencesError, knowledgeReferenceSourceKey,
  knowledgeReferenceSelected, knowledgeReferenceLocator, knowledgeManualEntryAvailable, useKnowledgeReferenceControls,
  type KnowledgeReferencesProps } from "./knowledge-references-view";

export function KnowledgeReferencesPanel(props: KnowledgeReferencesProps) {
  const { locale } = useLocale(), text = knowledgeReferencesCopy(locale), view = currentKnowledgeReferences(props), controls = useKnowledgeReferenceControls(props);
  const disabled = Boolean(props.disabled || controls.busy);
  const manual = view.value && props.onManualEntry && knowledgeManualEntryAvailable(view.value.manualEntry)
    ? <Button htmlType="button" disabled={disabled} onClick={event => { event.stopPropagation(); void controls.manual(); }}>{text.manual}</Button> : undefined;
  return <ListSection title={text.heading}>
    <QueryState loading={props.loading} transitionKey={JSON.stringify(props.current)}>
      {view.state === "loading" ? <p role="status">{text.loading}</p>
        : view.state === "error" || view.state === "invalidated" || !view.value && view.state === "unavailable" ?
          <Alert type="error" title={view.state === "error" ? knowledgeReferencesError(props.error, locale) : text[view.state]} description={text.recovery} />
          : view.state === "unread" ? <Alert type="info" title={text.unread} description={text.recovery} />
            : view.value && <>
              {view.state !== "ready" ? <Alert type={view.state === "failed" ? "error" : "info"} title={text[view.value.status]} /> : <>
                <p>{text.guidance}</p>
                <RecordFacts items={[
                  { key: "projection", label: text.projection, value: view.value.projection && text[view.value.projection] },
                  { key: "binding", label: text.binding, value: view.value.bindingRevision },
                ]} />
                {view.value.matches.map(match => {
                  const selected = knowledgeReferenceSelected(props, match.source);
                  return <ListSection key={knowledgeReferenceSourceKey(match.source)} title={match.title} extra={<>
                    {selected && <DataTableStatus tone="info">{text.selected}</DataTableStatus>}
                    {props.onSelect && <Button htmlType="button" aria-pressed={selected} disabled={disabled} onClick={event => {
                      event.stopPropagation(); void controls.select(match.source, !selected);
                    }}>{selected ? text.remove : text.select}</Button>}
                    {props.onOpenSource && <Button htmlType="button" disabled={disabled} onClick={event => {
                      event.stopPropagation(); void controls.open(match.source);
                    }}>{text.open}</Button>}
                  </>}>
                    <p>{match.excerpt.split(/\r?\n/u).map((line, index) => <Fragment key={index}>{index > 0 && <br />}{line}</Fragment>)}</p>
                    <RecordFacts items={[
                      { key: "document", label: text.document, value: match.source.documentId },
                      { key: "document-version", label: text.documentVersion, value: match.source.documentVersion },
                      { key: "acl-revision", label: text.aclRevision, value: match.source.aclRevision },
                      { key: "chunk", label: text.chunk, value: match.source.chunkId },
                      { key: "locator", label: text.locator, value: knowledgeReferenceLocator(match.source, locale) },
                      { key: "valid-from", label: text.from, value: match.validFrom },
                      { key: "valid-until", label: text.until, value: match.validUntil ?? text.noUntil },
                    ]} />
                  </ListSection>;
                })}
                {!props.onSelect && <p role="status">{text.selectionMissing}</p>}
                {!props.onOpenSource && <p role="status">{text.sourceMissing}</p>}
              </>}
              {!!view.value.missing.length && <ul>{view.value.missing.map((reason, index) => <li key={`${reason}-${index}`}>{text[reason]}</li>)}</ul>}
              {manual ?? <p role="status">{text.manualMissing}</p>}
            </>}
    </QueryState>
    {controls.failed && <Alert type="error" title={text.actionFailed} />}
  </ListSection>;
}
export type { KnowledgeReferencesProps, KnowledgeReferencesResult, KnowledgeReferenceSource } from "./knowledge-references-view";
