// Chat cwd is the host path to the bind-mounted project workspace. Inside the
// container, where Git runs, the same directory is /workspace.
const WORKSPACE =
  /^\/var\/lib\/remote\/projects\/([a-z0-9][a-z0-9-]*)\/workspace(?:\/.*)?$/;

/** Whether a chat works in a project workspace Git History can read. */
export function inProjectWorkspace(cwd) {
  return WORKSPACE.test(cwd || "");
}

/** The drawer reads the project's own installation, never another project's. */
export function reachable(remote, target) {
  return Boolean(
    target.projectId &&
      target.chatId &&
      inProjectWorkspace(target.cwd) &&
      remote.backend.instances.some(
        (instance) => instance.projectId === target.projectId,
      ),
  );
}
