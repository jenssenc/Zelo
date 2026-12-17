/** CustomerWebsite知识引用插槽；只读当前本人public／client资料，来源查看与选择沿宿主原寿命。 */
import { Fragment, useId } from "react";
import type { ClientLocale } from "@rental-os/platform-client-contracts";
import { currentKnowledgeReferences, knowledgeReferencesCopy, knowledgeReferencesError, knowledgeReferenceSourceKey, knowledgeReferenceSelected,
  knowledgeReferenceLocator, knowledgeReferenceProjection, knowledgeManualEntryAvailable, useKnowledgeReferenceControls,
  type KnowledgeReferencesProps, type KnowledgeReferencesResult, type KnowledgeReferenceMatch } from "./knowledge-references-view";

export function CustomerKnowledgeReferences(props: KnowledgeReferencesProps & { locale?: ClientLocale }) {
  const locale = props.locale ?? "zh-CN", text = knowledgeReferencesCopy(locale), view = currentKnowledgeReferences(props), heading = useId();
  const controls = useKnowledgeReferenceControls(props), disabled = Boolean(props.disabled || controls.busy);
  const manual = view.value && props.onManualEntry && knowledgeManualEntryAvailable(view.value.manualEntry)
    ? <button type="button" disabled={disabled} onClick={event => { event.stopPropagation(); void controls.manual(); }}>{text.manual}</button> : undefined;
  return <section aria-labelledby={heading} aria-busy={props.loading || controls.busy || undefined}>
    <h2 id={heading}>{text.heading}</h2>
    {view.state === "loading" ? <p role="status">{text.loading}</p>
      : view.state === "error" || view.state === "invalidated" || !view.value && view.state === "unavailable" ? <>
        <p role="alert">{view.state === "error" ? knowledgeReferencesError(props.error, locale) : text[view.state]}</p><p>{text.recovery}</p>
      </> : view.state === "unread" ? <><p role="status">{text.unread}</p><p>{text.recovery}</p></>
        : view.value && <>
          {view.state !== "ready" ? <p role="status">{text[view.value.status]}</p> : <>
            <p>{text.guidance}</p>
            <p>{text.projection}：{knowledgeReferenceProjection(view.value.projection, locale)} · {text.binding}：{view.value.bindingRevision}</p>
            <ul className="zc-items">{view.value.matches.map((match: KnowledgeReferenceMatch, index: number) => {
              const selected = knowledgeReferenceSelected(props, match.source), itemHeading = `${heading}-${index}`;
              return <li key={knowledgeReferenceSourceKey(match.source)}><section aria-labelledby={itemHeading}>
                <h2 id={itemHeading} aria-level={3}>{match.title}</h2>
                <p>{match.excerpt.split(/\r?\n/u).map((line: string, lineIndex: number) => <Fragment key={lineIndex}>{lineIndex > 0 && <br />}{line}</Fragment>)}</p>
                <p>{text.document}：{match.source.documentId}</p>
                <p>{text.documentVersion}：{match.source.documentVersion} · {text.aclRevision}：{match.source.aclRevision}</p>
                <p>{text.chunk}：{match.source.chunkId} · {text.locator}：{knowledgeReferenceLocator(match.source, locale)}</p>
                <p>{text.from}：{match.validFrom}</p><p>{text.until}：{match.validUntil ?? text.noUntil}</p>
                {selected && <p>{text.selected}</p>}
                <div className="zc-controls">
                  {props.onSelect && <button type="button" aria-pressed={selected} disabled={disabled} onClick={event => {
                    event.stopPropagation(); void controls.select(match.source, !selected);
                  }}>{selected ? text.remove : text.select}</button>}
                  {props.onOpenSource && <button type="button" disabled={disabled} onClick={event => {
                    event.stopPropagation(); void controls.open(match.source);
                  }}>{text.open}</button>}
                </div>
              </section></li>;
            })}</ul>
            {!props.onSelect && <p role="status">{text.selectionMissing}</p>}
            {!props.onOpenSource && <p role="status">{text.sourceMissing}</p>}
          </>}
          {!!view.value.missing.length && <ul>{view.value.missing.map((reason: KnowledgeReferencesResult["missing"][number], index: number) => <li key={`${reason}-${index}`}>{text[reason]}</li>)}</ul>}
          {manual ?? <p role="status">{text.manualMissing}</p>}
        </>}
    {controls.failed && <p role="alert">{text.actionFailed}</p>}
  </section>;
}
export type { KnowledgeReferencesProps, KnowledgeReferencesResult, KnowledgeReferenceSource } from "./knowledge-references-view";
