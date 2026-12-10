import assert from "node:assert/strict";
import test from "node:test";

import { createRepositoryAvailability } from "../scripts/services/repositoryAvailability.js";

const settle = () => new Promise((resolve) => setImmediate(resolve));

function tracker(answers) {
  const checks = [];
  let changes = 0;
  const availability = createRepositoryAvailability({
    check: async (projectId) => {
      checks.push(projectId);
      const answer = answers.shift();
      if (answer instanceof Error) throw answer;
      return answer;
    },
    changed: () => changes++,
  });
  return { availability, checks, changes: () => changes };
}

test("the toggle stays hidden until a repository is found, then asks to be shown", async () => {
  const { availability, checks, changes } = tracker([true]);
  assert.equal(availability.visible("p1"), false);
  assert.equal(availability.visible("p1"), false, "a check in flight is not started again");
  await settle();
  assert.deepEqual(checks, ["p1"]);
  assert.equal(changes(), 1);
  assert.equal(availability.visible("p1"), true);
});

test("a project without a repository is checked again after a run, not before", async () => {
  const { availability, checks, changes } = tracker([false, true]);
  availability.visible("p1");
  await settle();
  assert.equal(availability.visible("p1"), false);
  assert.equal(changes(), 0, "nothing to reveal");

  availability.runFinished("p1");
  await settle();
  assert.deepEqual(checks, ["p1", "p1"]);
  assert.equal(availability.visible("p1"), true);
});

test("a found repository is not checked again", async () => {
  const { availability, checks } = tracker([true]);
  availability.visible("p1");
  await settle();
  availability.runFinished("p1");
  await settle();
  assert.deepEqual(checks, ["p1"]);
});

test("an unreachable workspace keeps the toggle hidden until the next run", async () => {
  const { availability, checks } = tracker([new Error("container stopped"), true]);
  availability.visible("p1");
  await settle();
  assert.equal(availability.visible("p1"), false);
  availability.runFinished("p1");
  await settle();
  assert.deepEqual(checks, ["p1", "p1"]);
  assert.equal(availability.visible("p1"), true);
});

test("projects are tracked separately, and a run in an unseen project checks nothing", async () => {
  const { availability, checks } = tracker([true, false]);
  availability.runFinished("p9");
  availability.visible("p1");
  availability.visible("p2");
  await settle();
  assert.deepEqual(checks, ["p1", "p2"]);
  assert.equal(availability.visible("p1"), true);
  assert.equal(availability.visible("p2"), false);
});
