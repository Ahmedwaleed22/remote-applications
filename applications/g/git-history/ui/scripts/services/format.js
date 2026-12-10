export function repoLabel(repo) {
  return repo.relativePath === "." ? `${repo.name} / root` : repo.relativePath;
}

export function shortSha(sha) {
  return sha ? sha.slice(0, 7) : "unknown";
}

/** Date only, as Remote formats it: "Jan 5, 2026". */
export function formatDate(unixSeconds, locale) {
  if (!unixSeconds) return "unknown";
  return new Date(unixSeconds * 1000).toLocaleDateString(locale, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

/** The line under the drawer title: where the selected repository stands. */
export function headerStatus(state, selectedRepo) {
  if (selectedRepo) {
    return {
      label: `${repoLabel(selectedRepo)} · ${shortSha(selectedRepo.currentSha)} · ${selectedRepo.currentRef}`,
      active: true,
    };
  }
  return {
    label: state.reposLoading ? "Loading repos..." : "No git repos",
    active: false,
  };
}
