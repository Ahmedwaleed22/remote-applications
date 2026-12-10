// Git History's backend routes on the drawer's project installation.

/** A switch refused because the working tree has uncommitted changes. */
export class DirtyWorkingTreeError extends Error {
  constructor(message, dirtyFiles = []) {
    super(message);
    this.name = "DirtyWorkingTreeError";
    this.dirtyFiles = dirtyFiles;
  }
}

export function createHistoryApi(remote, projectId) {
  async function request(path, options = {}) {
    const response = await remote.backend.fetch(path, { ...options, projectId });
    let body = null;
    try {
      body = await response.json();
    } catch {}
    if (response.ok) return body;
    if (response.status === 409 && body?.dirty) {
      throw new DirtyWorkingTreeError(
        body.error || "dirty working tree",
        Array.isArray(body.dirtyFiles) ? body.dirtyFiles : [],
      );
    }
    const reason = typeof body?.error === "string" && body.error ? body.error : "";
    throw new Error(reason || `History request failed (${response.status}).`);
  }

  return {
    repos: () => request("repos", { method: "GET" }),
    commits: (repo, limit) =>
      request("commits", { method: "GET", query: { repo, limit } }),
    diff: (repo, sha) => request("diff", { method: "GET", query: { repo, sha } }),
    checkout: (repo, sha, checkpointMessage) =>
      request("checkout", {
        method: "POST",
        body: { repo, sha, checkpointMessage },
      }),
  };
}

/** Whether the project's workspace holds at least one repository. */
export async function hasRepositories(api) {
  const response = await api.repos();
  return (response?.repos || []).length > 0;
}
