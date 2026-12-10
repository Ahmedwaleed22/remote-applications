import { DirtyWorkingTreeError } from "../api/historyApi.js";
import { COMMIT_LIMIT } from "../config/drawer.js";
import { shortSha } from "./format.js";

// One drawer's view of the project's repositories: which repository and
// commit are selected, the selected commit's patch, and a switch in progress.
// It never touches the DOM; `changed` is called after every state change.
export function createHistorySession(api, changed) {
  const state = {
    repos: [],
    selectedRepoId: "",
    commits: [],
    selectedSha: "",
    diff: "",
    reposLoading: false,
    commitsLoading: false,
    diffLoading: false,
    checkoutLoading: false,
    error: null,
    notice: null,
    /** `{ files, message }` while the checkpoint form is open. */
    checkpoint: null,
  };
  // A response is applied only while it is still the latest of its kind, so
  // a slow answer cannot replace what a later click asked for.
  const latest = { repos: 0, commits: 0, diff: 0 };
  let disposed = false;

  function update(patch) {
    if (disposed) return;
    Object.assign(state, patch);
    changed();
  }

  function message(error) {
    return error instanceof Error && error.message ? error.message : "history request failed";
  }

  function selectedRepo() {
    return state.repos.find((repo) => repo.id === state.selectedRepoId) ?? null;
  }

  function selectedCommit() {
    return state.commits.find((commit) => commit.sha === state.selectedSha) ?? null;
  }

  async function loadRepos() {
    const request = ++latest.repos;
    update({ reposLoading: true, error: null });
    try {
      const response = await api.repos();
      if (request !== latest.repos) return;
      const repos = response?.repos || [];
      const selectedRepoId = repos.some((repo) => repo.id === state.selectedRepoId)
        ? state.selectedRepoId
        : repos[0]?.id || "";
      update({ repos, selectedRepoId, reposLoading: false });
      if (selectedRepoId) await loadCommits(selectedRepoId);
      else update({ commits: [], selectedSha: "", diff: "" });
    } catch (error) {
      if (request !== latest.repos) return;
      update({
        reposLoading: false,
        error: message(error),
        repos: [],
        commits: [],
        selectedSha: "",
        diff: "",
      });
    }
  }

  async function loadCommits(repoId) {
    const request = ++latest.commits;
    update({ commitsLoading: true, error: null });
    try {
      const response = await api.commits(repoId, COMMIT_LIMIT);
      if (request !== latest.commits) return;
      const commits = response?.commits || [];
      const selectedSha = commits.some((commit) => commit.sha === state.selectedSha)
        ? state.selectedSha
        : commits[0]?.sha || "";
      update({ commits, selectedSha, commitsLoading: false });
      if (selectedSha) await loadDiff(repoId, selectedSha);
      else update({ diff: "" });
    } catch (error) {
      if (request !== latest.commits) return;
      update({
        commitsLoading: false,
        error: message(error),
        commits: [],
        selectedSha: "",
        diff: "",
      });
    }
  }

  async function loadDiff(repoId, sha) {
    const request = ++latest.diff;
    update({ diffLoading: true, error: null });
    try {
      const response = await api.diff(repoId, sha);
      if (request !== latest.diff) return;
      update({
        diff: response?.diff || "",
        diffLoading: false,
        ...(response?.truncated ? { notice: "Diff truncated at 768 KB." } : {}),
      });
    } catch (error) {
      if (request !== latest.diff) return;
      update({ diffLoading: false, error: message(error), diff: "" });
    }
  }

  function openCheckpoint(commit, files) {
    update({
      checkpoint: { files, message: `Checkpoint before switching to ${commit.shortSha}` },
      error: null,
      notice: null,
    });
  }

  async function checkout(checkpointMessage) {
    const repo = selectedRepo();
    const commit = selectedCommit();
    if (!repo || !commit || state.checkoutLoading) return;
    update({ checkoutLoading: true, error: null, notice: null });
    try {
      const response = await api.checkout(repo.id, commit.sha, checkpointMessage);
      const saved = response?.checkpointSha
        ? ` Checkpoint ${shortSha(response.checkpointSha)} saved.`
        : "";
      update({
        checkoutLoading: false,
        repos: state.repos.map((item) => (item.id === response?.repo?.id ? response.repo : item)),
        checkpoint: null,
        notice: `Switched to ${commit.shortSha}.${saved}`,
      });
      await loadCommits(repo.id);
    } catch (error) {
      update({ checkoutLoading: false });
      if (error instanceof DirtyWorkingTreeError) openCheckpoint(commit, error.dirtyFiles);
      else update({ error: message(error) });
    }
  }

  return {
    state,
    selectedRepo,
    selectedCommit,
    canSwitch() {
      const repo = selectedRepo();
      const commit = selectedCommit();
      return Boolean(repo && commit && repo.currentSha !== commit.sha && !state.checkoutLoading);
    },
    refresh: () => loadRepos(),
    selectRepo(repoId) {
      if (repoId === state.selectedRepoId) return;
      update({ selectedRepoId: repoId, selectedSha: "", diff: "", notice: null, checkpoint: null });
      if (repoId) void loadCommits(repoId);
    },
    selectCommit(sha) {
      update({ selectedSha: sha, notice: null, checkpoint: null });
      if (state.selectedRepoId) void loadDiff(state.selectedRepoId, sha);
    },
    /** Switch, or ask for a checkpoint first when the tree is known dirty. */
    requestSwitch() {
      const repo = selectedRepo();
      const commit = selectedCommit();
      if (!repo || !commit || state.checkoutLoading) return;
      if (repo.dirty) openCheckpoint(commit, repo.dirtyFiles || []);
      else void checkout("");
    },
    setCheckpointMessage(value) {
      if (!state.checkpoint) return;
      state.checkpoint = { ...state.checkpoint, message: value };
    },
    cancelCheckpoint: () => update({ checkpoint: null }),
    confirmCheckpoint() {
      if (!state.checkpoint) return;
      if (!state.checkpoint.message.trim()) {
        update({ error: "Checkpoint message is required." });
        return;
      }
      void checkout(state.checkpoint.message);
    },
    dispose() {
      disposed = true;
    },
  };
}
