import test from "node:test";
import assert from "node:assert/strict";
import { goBlocks, evaluate } from "./coverage.mjs";

const dir = "applications/d/demo";
const file = dir + "/backend/internal/demo/run.go";
const layer = { name: "host", rule: "go-coverage", sources: [file] };
const prefix =
  "futrx.local/catalog/applications/demo/backend/internal/demo/run.go:";
function blocks(...records) {
  return goBlocks(
    ["mode: set", ...records.map((s) => prefix + s)].join("\n"),
    dir,
  );
}

test("Go statement coverage unions duplicate blocks across test binaries", () => {
  const data = blocks(
    "3.4,6.2 4 0",
    "3.4,6.2 4 1",
    "3.4,6.2 4 0",
    "8.1,8.5 1 0",
  );
  assert.equal(data.length, 2);
  assert.deepEqual(
    evaluate(layer, data, () => true),
    [],
  ); // exactly 80%
  const [failure] = evaluate(layer, data, (block) => block.start === 8);
  assert.equal(failure.rule, "go-coverage");
  assert.equal(failure.file, file);
  assert.equal(failure.line, 8);
  assert.match(failure.code, /changed: 0.00%/);
});

test("the overall floor applies even with no changed code or no data", () => {
  const unchanged = () => false;
  assert.deepEqual(
    evaluate(layer, blocks("1.1,2.1 1 1", "3.1,4.1 1 0"), unchanged),
    [],
  );
  const [failure] = evaluate(
    layer,
    blocks("1.1,2.1 1 1", "3.1,4.1 2 0"),
    unchanged,
  );
  assert.match(failure.code, /overall: 33.33%/);
  assert.equal(evaluate(layer, [], unchanged)[0].rule, "go-coverage");
  assert.throws(() => goBlocks("mode: set\nbad profile", dir));
});
