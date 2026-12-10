import {
  CHECK_ICON,
  CHECKPOINT_FILE_PREVIEW,
  CHECKPOINT_MESSAGE_MAX,
  CHEVRON_ICON,
} from "../config/drawer.js";
import {
  displayPath,
  isDeletedFile,
  isNewFile,
  parseUnifiedDiff,
} from "../services/diffModel.js";
import { formatDate, repoLabel } from "../services/format.js";

// Draws one session into the drawer body. Text from the repository (paths,
// subjects, author names, patches) is only ever set as textContent; markup
// comes from this file's constants.
export function createHistoryView(body, session) {
  const root = element("div", "git-history");
  root.innerHTML = `
    <div class="git-history__columns">
      <section class="git-history__sidebar">
        <div class="git-history__picker">
          <select class="git-history__repo" title="Git repository"></select>
          <div class="git-history__repo-meta" hidden>
            <span class="git-history__repo-state"></span>
            <span class="git-history__separator">/</span>
            <span class="git-history__repo-path"></span>
          </div>
        </div>
        <div class="git-history__commits"></div>
      </section>
      <section class="git-history__detail">
        <div class="git-history__commit-bar">
          <div class="git-history__commit-text">
            <div class="git-history__commit-title"></div>
            <div class="git-history__commit-meta"></div>
          </div>
          <button type="button" class="git-history__switch" title="Switch to selected commit">
            <span class="git-history__switch-icon" aria-hidden="true">${CHECK_ICON}</span>
            <span>Switch</span>
          </button>
        </div>
        <form class="git-history__checkpoint" hidden>
          <p class="git-history__checkpoint-lead">
            This repository has uncommitted changes. Save them all in a checkpoint
            commit before switching, so nothing is lost.
          </p>
          <ul class="git-history__checkpoint-files"></ul>
          <label class="git-history__checkpoint-label">
            Checkpoint message
            <input class="git-history__checkpoint-message" type="text" maxlength="${CHECKPOINT_MESSAGE_MAX}" required>
          </label>
          <div class="git-history__checkpoint-actions">
            <button type="submit" class="git-history__button git-history__button--primary">Save checkpoint and switch</button>
            <button type="button" class="git-history__button git-history__checkpoint-cancel">Cancel</button>
          </div>
        </form>
        <div class="git-history__banner" role="status" hidden></div>
        <div class="git-history__diff"></div>
      </section>
    </div>`;
  body.append(root);

  const parts = {
    repo: root.querySelector(".git-history__repo"),
    repoMeta: root.querySelector(".git-history__repo-meta"),
    repoState: root.querySelector(".git-history__repo-state"),
    repoPath: root.querySelector(".git-history__repo-path"),
    commits: root.querySelector(".git-history__commits"),
    commitTitle: root.querySelector(".git-history__commit-title"),
    commitMeta: root.querySelector(".git-history__commit-meta"),
    switchButton: root.querySelector(".git-history__switch"),
    checkpoint: root.querySelector(".git-history__checkpoint"),
    checkpointFiles: root.querySelector(".git-history__checkpoint-files"),
    checkpointMessage: root.querySelector(".git-history__checkpoint-message"),
    checkpointCancel: root.querySelector(".git-history__checkpoint-cancel"),
    banner: root.querySelector(".git-history__banner"),
    diff: root.querySelector(".git-history__diff"),
  };

  parts.repo.addEventListener("change", () => session.selectRepo(parts.repo.value));
  parts.commits.addEventListener("click", (event) => {
    const button = event.target.closest("[data-sha]");
    if (button) session.selectCommit(button.dataset.sha);
  });
  parts.switchButton.addEventListener("click", () => session.requestSwitch());
  parts.checkpointMessage.addEventListener("input", () =>
    session.setCheckpointMessage(parts.checkpointMessage.value),
  );
  parts.checkpoint.addEventListener("submit", (event) => {
    event.preventDefault();
    session.confirmCheckpoint();
  });
  parts.checkpointCancel.addEventListener("click", () => session.cancelCheckpoint());

  // What each part was last drawn from, so a render redraws only what changed.
  const drawn = { repos: null, commitsKey: null, diffKey: null, checkpoint: null };

  function render() {
    const { state } = session;
    const repo = session.selectedRepo();
    const commit = session.selectedCommit();

    if (drawn.repos !== state.repos) {
      drawn.repos = state.repos;
      parts.repo.replaceChildren(
        ...(state.repos.length === 0
          ? [option("", "No repositories")]
          : state.repos.map((item) => option(item.id, `${repoLabel(item)}${item.dirty ? " *" : ""}`))),
      );
    }
    parts.repo.value = state.selectedRepoId;
    parts.repo.disabled = state.reposLoading || state.repos.length === 0;
    parts.repoMeta.hidden = !repo;
    if (repo) {
      parts.repoState.textContent = repo.dirty ? "Dirty" : "Clean";
      parts.repoPath.textContent = repo.path;
    }

    const commitsKey = [state.commits, state.selectedSha, state.commitsLoading];
    if (!sameKey(drawn.commitsKey, commitsKey)) {
      drawn.commitsKey = commitsKey;
      parts.commits.replaceChildren(
        state.commitsLoading
          ? placeholder("Loading commits...")
          : state.commits.length === 0
            ? placeholder("No commits")
            : commitList(state.commits, state.selectedSha),
      );
    }

    parts.commitTitle.textContent = commit ? commit.subject || commit.shortSha : "Select a commit";
    parts.commitMeta.textContent = commit
      ? `${commit.shortSha} · ${commit.authorName || "unknown"} · ${formatDate(commit.authorDate)}`
      : "";
    parts.switchButton.disabled = !session.canSwitch();
    parts.switchButton.classList.toggle("git-history__switch--busy", state.checkoutLoading);

    if (drawn.checkpoint !== state.checkpoint) {
      const opening = !drawn.checkpoint && state.checkpoint;
      drawn.checkpoint = state.checkpoint;
      parts.checkpoint.hidden = !state.checkpoint;
      if (state.checkpoint) {
        parts.checkpointFiles.replaceChildren(...checkpointFiles(state.checkpoint.files));
        if (opening) {
          parts.checkpointMessage.value = state.checkpoint.message;
          parts.checkpointMessage.focus();
        }
      }
    }
    for (const control of parts.checkpoint.querySelectorAll("input, button")) {
      control.disabled = state.checkoutLoading;
    }

    const banner = state.error || state.notice;
    parts.banner.hidden = !banner;
    parts.banner.textContent = banner || "";
    parts.banner.classList.toggle("git-history__banner--error", Boolean(state.error));

    const diffKey = [state.diff, state.diffLoading];
    if (!sameKey(drawn.diffKey, diffKey)) {
      drawn.diffKey = diffKey;
      parts.diff.replaceChildren(
        state.diffLoading
          ? placeholder("Loading diff...")
          : state.diff
            ? diffView(state.diff)
            : placeholder("No diff"),
      );
    }
  }

  return {
    render,
    dispose: () => root.remove(),
  };
}

function commitList(commits, selectedSha) {
  const list = document.createDocumentFragment();
  for (const commit of commits) {
    const button = element("button", "git-history__commit");
    button.type = "button";
    button.dataset.sha = commit.sha;
    button.title = commit.sha;
    button.classList.toggle("git-history__commit--selected", commit.sha === selectedSha);
    button.setAttribute("aria-pressed", String(commit.sha === selectedSha));

    const top = element("div", "git-history__commit-top");
    top.append(element("span", "git-history__sha", commit.shortSha));
    if (commit.isHead) top.append(element("span", "git-history__head", "HEAD"));
    const bottom = element("div", "git-history__commit-byline");
    bottom.append(
      element("span", "git-history__author", commit.authorName || "unknown"),
      element("span", "git-history__separator", "/"),
      element("span", "git-history__date", formatDate(commit.authorDate)),
    );
    button.append(top, element("div", "git-history__subject", commit.subject || "(no subject)"), bottom);
    list.append(button);
  }
  return list;
}

function checkpointFiles(files) {
  const items = files
    .slice(0, CHECKPOINT_FILE_PREVIEW)
    .map((file) => element("li", "git-history__checkpoint-file", file));
  if (files.length > CHECKPOINT_FILE_PREVIEW) {
    items.push(
      element(
        "li",
        "git-history__checkpoint-more",
        `and ${files.length - CHECKPOINT_FILE_PREVIEW} more`,
      ),
    );
  }
  return items;
}

// Structured commit diff: one collapsible card per file with +/- counts, hunk
// separators, dual line-number gutters, and colored add/remove rows. A patch
// that is not a recognisable unified diff is shown raw rather than hidden.
function diffView(diff) {
  const files = parseUnifiedDiff(diff);
  if (files.length === 0) return element("pre", "git-history__raw", diff);

  const container = element("div", "git-history__files");
  for (const file of files) container.append(fileCard(file));
  return container;
}

function fileCard(file) {
  const card = element("section", "git-history__file");
  const header = element("button", "git-history__file-header");
  header.type = "button";
  header.title = "Collapse file diff";
  header.setAttribute("aria-expanded", "true");
  const chevron = element("span", "git-history__chevron");
  chevron.setAttribute("aria-hidden", "true");
  chevron.innerHTML = CHEVRON_ICON;
  header.append(chevron, element("span", "git-history__file-path", displayPath(file)));
  if (isNewFile(file)) header.append(badge("new", "added"));
  if (isDeletedFile(file)) header.append(badge("deleted", "removed"));
  if (file.binary) header.append(badge("binary", "neutral"));
  if (file.additions > 0) header.append(element("span", "git-history__count git-history__count--added", `+${file.additions}`));
  if (file.deletions > 0) header.append(element("span", "git-history__count git-history__count--removed", `−${file.deletions}`));

  const content = element("div", "git-history__file-body");
  if (file.binary) {
    content.append(element("div", "git-history__file-note", "Binary file — no text diff."));
  } else if (file.hunks.length === 0) {
    content.append(element("div", "git-history__file-note", "No content changes (mode or rename only)."));
  } else {
    content.append(hunkTable(file.hunks));
  }

  header.addEventListener("click", () => {
    const collapsed = card.classList.toggle("git-history__file--collapsed");
    header.title = collapsed ? "Expand file diff" : "Collapse file diff";
    header.setAttribute("aria-expanded", String(!collapsed));
  });
  card.append(header, content);
  return card;
}

function hunkTable(hunks) {
  const table = element("table", "git-history__hunks");
  const tbody = document.createElement("tbody");
  for (const hunk of hunks) {
    const headerRow = document.createElement("tr");
    const headerCell = element("td", "git-history__hunk-header", hunk.header);
    headerCell.colSpan = 3;
    headerRow.append(headerCell);
    tbody.append(headerRow);
    for (const line of hunk.lines) {
      const row = element("tr", `git-history__line git-history__line--${line.kind}`);
      const code = element("td", "git-history__code");
      code.append(
        element("span", "git-history__marker", line.kind === "add" ? "+" : line.kind === "del" ? "−" : " "),
        document.createTextNode(line.text),
      );
      row.append(
        element("td", "git-history__gutter", line.oldNo === undefined ? "" : String(line.oldNo)),
        element("td", "git-history__gutter", line.newNo === undefined ? "" : String(line.newNo)),
        code,
      );
      tbody.append(row);
    }
  }
  table.append(tbody);
  return table;
}

function badge(label, tone) {
  return element("span", `git-history__badge git-history__badge--${tone}`, label);
}

function placeholder(text) {
  return element("div", "git-history__placeholder", text);
}

function option(value, label) {
  const item = document.createElement("option");
  item.value = value;
  item.textContent = label;
  return item;
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function sameKey(previous, next) {
  return Boolean(previous) && previous.every((value, index) => value === next[index]);
}
