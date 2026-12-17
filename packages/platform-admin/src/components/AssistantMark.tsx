/** Same role, same artwork in navigation and the assistant directory. */
export function assistantMarkTone(icon: string) {
  return icon === "vehicle" ? "violet" : icon === "chart" ? "orange"
    : icon === "inventory" || icon === "finance" ? "jade" : "blue";
}

export function AssistantMark({ icon, size = 22 }: { icon: string; size?: number }) {
  const color = assistantMarkTone(icon);
  return <img className="assistant-nav-icon" alt="" width={size} height={size} src={`/brand/assistant-${color}.svg`} />;
}

/** Zelo's two-star action mark from the approved workspace header. */
export function AssistantSpark() {
  return <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true">
    <path fill="currentColor" d="M10.3 2Q12.1 11.2 21 13Q12.3 14.6 10.3 24Q8.5 14.8 0 13Q8.5 11 10.3 2M19 0Q20 4.1 24 5Q20 6 19 10Q18 6 14 5Q18 4 19 0" />
  </svg>;
}
