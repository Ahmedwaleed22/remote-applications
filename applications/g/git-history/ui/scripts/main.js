import { createHistoryApi, hasRepositories } from "./api/historyApi.js";
import { ICON } from "./config/drawer.js";
import { mountHistoryDrawer } from "./controllers/historyDrawerController.js";
import { createHistoryView } from "./presentation/historyView.js";
import { whenShown } from "./presentation/paneVisibility.js";
import { createHistorySession } from "./services/historySession.js";
import { createRepositoryAvailability } from "./services/repositoryAvailability.js";
import { reachable } from "./services/workspaceTarget.js";

export default function activate(remote) {
  if (!remote.ui.registerDrawer) return;
  // A host without refreshVisibility cannot reveal the toggle once a
  // repository is found, so there it shows whenever the drawer could work.
  const refreshVisibility =
    typeof remote.ui.refreshVisibility === "function"
      ? () => remote.ui.refreshVisibility()
      : null;
  const availability = createRepositoryAvailability({
    check: (projectId) => hasRepositories(createHistoryApi(remote, projectId)),
    changed: () => refreshVisibility?.(),
  });

  remote.ui.registerDrawer({
    id: "history",
    title: "History",
    label: "Git history",
    icon: ICON,
    defaultWidth: 820,
    when: (target) =>
      reachable(remote, target) &&
      (!refreshVisibility || availability.visible(target.projectId)),
    mount: (body, context) =>
      mountHistoryDrawer(body, context, {
        api: reachable(remote, context)
          ? createHistoryApi(remote, context.projectId)
          : null,
        createSession: createHistorySession,
        createView: createHistoryView,
        whenShown,
      }),
  });

  // The agent may have just created or cloned a repository.
  remote.events.on("chat.run.finished", (event) => {
    if (reachable(remote, event)) availability.runFinished(event.projectId);
  });
}
