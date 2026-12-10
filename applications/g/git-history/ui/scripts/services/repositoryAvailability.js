// Whether each project's workspace holds a Git repository, so the History
// toggle appears only once one is confirmed. `when` must answer synchronously:
// it starts a check it has not started yet and reports what is known. A check
// is renewed after each agent run, since the agent may have just created or
// cloned a repository. Once one is found it is not checked again; a repository
// disappearing mid-session is not worth polling for. All chats in a project
// share its workspace, so the answer is kept per project.
export function createRepositoryAvailability({ check, changed }) {
  const known = new Map();

  async function start(projectId) {
    const entry = { state: "checking" };
    known.set(projectId, entry);
    let found = false;
    try {
      found = await check(projectId);
    } catch {
      // The workspace may be stopped or unreachable: keep the toggle hidden
      // until the next run asks again.
    }
    if (known.get(projectId) !== entry) return;
    entry.state = found ? "found" : "missing";
    if (found) changed();
  }

  return {
    visible(projectId) {
      const entry = known.get(projectId);
      if (!entry) {
        void start(projectId);
        return false;
      }
      return entry.state === "found";
    },
    runFinished(projectId) {
      if (known.get(projectId)?.state !== "missing") return;
      void start(projectId);
    },
  };
}
