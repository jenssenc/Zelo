/** Radix sees Escape before Ant popups; let the child close without discarding its enclosing form. */
export function hasOpenFormPopup(target: EventTarget | null) {
  if (!(target instanceof Element)) return false;
  const overlay = target.closest("[data-rental-arc-drawer], [data-rental-arc-modal]");
  if (!overlay) return false;
  return Array.from(overlay.querySelectorAll<HTMLElement>(
    "[aria-haspopup][aria-expanded='true'], [role='combobox'][aria-expanded='true'], .ant-select-dropdown:not(.ant-select-dropdown-hidden), .ant-picker-dropdown:not(.ant-picker-dropdown-hidden)"
  )).some(popup => popup.getClientRects().length > 0 && getComputedStyle(popup).visibility !== "hidden");
}

/** 原行可能已被刷新移除。只回到打开弹层时的同一页面，不把焦点送到其他空间或后台页签。 */
export function captureOverlayFocus() {
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const page = opener?.closest<HTMLElement>("[data-admin-content]");
  const entry = window.history.state?.key;
  const visible = (node: HTMLElement | null | undefined): node is HTMLElement => Boolean(node?.isConnected
    && !node.closest('[hidden], [inert], [aria-hidden="true"]') && !node.matches(':disabled, [aria-disabled="true"]')
    && node.getClientRects().length && getComputedStyle(node).visibility !== "hidden");
  return (event: Event) => {
    if (window.history.state?.key !== entry) { event.preventDefault(); return; }
    const target = visible(opener) ? opener : visible(page) ? page : null;
    if (!target) return;
    event.preventDefault();
    target.focus({ preventScroll: true });
  };
}
