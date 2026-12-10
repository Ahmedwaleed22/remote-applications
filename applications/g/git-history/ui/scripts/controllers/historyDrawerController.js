import { REFRESH_ICON } from "../config/drawer.js";
import { headerStatus } from "../services/format.js";

// Fills one chat's History drawer. Repositories are reloaded every time the
// drawer opens, as core's drawer did, since an agent or terminal may have
// committed or switched branches while it was closed.
export function mountHistoryDrawer(body, context, { api, createSession, createView, whenShown }) {
  if (!api) {
    context.setStatus({ label: "Unavailable for this chat", active: false });
    return;
  }
  let view = null;
  const session = createSession(api, render);
  view = createView(body, session);

  function render() {
    if (!view) return;
    view.render();
    const { state } = session;
    context.setStatus(headerStatus(state, session.selectedRepo()));
    context.setActions?.([
      {
        id: "refresh",
        label: "Refresh history",
        icon: REFRESH_ICON,
        busy: state.reposLoading,
        disabled: state.checkoutLoading,
        onClick: () => void session.refresh(),
      },
    ]);
  }

  render();
  const stopWatching = whenShown(body, () => void session.refresh());
  return () => {
    stopWatching();
    session.dispose();
    view.dispose();
  };
}
