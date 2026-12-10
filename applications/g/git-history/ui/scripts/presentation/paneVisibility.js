// Calls `shown` each time the drawer body goes from closed to open. A closed
// drawer keeps its body mounted at zero width, so width is the signal: the
// first observation counts as shown, then every reopening after a close.
export function whenShown(body, shown, Observer = globalThis.ResizeObserver) {
  if (typeof Observer !== "function") {
    shown();
    return () => {};
  }
  let visible = false;
  const observer = new Observer((entries) => {
    const width = entries[entries.length - 1]?.contentRect.width ?? 0;
    const nowVisible = width > 0;
    if (nowVisible && !visible) shown();
    visible = nowVisible;
  });
  observer.observe(body);
  return () => observer.disconnect();
}
