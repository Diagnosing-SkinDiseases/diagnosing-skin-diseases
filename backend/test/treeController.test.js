const test = require("node:test");
const assert = require("node:assert/strict");
const controller = require("../controllers/treeController");
const Tree = require("../models/treeModel");
const Article = require("../models/articleModel");
const { flattenAndValidateForest } = controller;

const node = (currentId, parentId, yesChild = null, noChild = null) => ({
  currentId,
  parentId,
  content: currentId,
  xPos: 0,
  yPos: 0,
  yesChild,
  noChild,
});

test("serializes connected and detached subtrees exactly once", () => {
  const root = node("node0", null, node("node1", "node0"));
  const detached = node("node2", null, node("node3", "node2"));
  const rows = flattenAndValidateForest(root, [detached]);
  assert.equal(rows.length, 4);
  assert.equal(rows.find((row) => row.currentId === "node2").parentId, null);
  assert.equal(rows.find((row) => row.currentId === "node3").parentId, "node2");
  assert.equal(rows.find((row) => row.currentId === "node0").yesChildId, "node1");
});

test("rejects duplicate node IDs and cycles", () => {
  const duplicate = node("node1", "node0");
  const root = node("node0", null, duplicate, node("node1", "node0"));
  assert.throws(() => flattenAndValidateForest(root), /duplicate node ID/);

  const cyclic = node("node0", null);
  cyclic.yesChild = node("node1", "node0", cyclic);
  assert.throws(() => flattenAndValidateForest(cyclic), /duplicate node ID/);
});

test("rejects inconsistent parent references and parented detached roots", () => {
  assert.throws(
    () => flattenAndValidateForest(node("node0", null, node("node1", "wrong"))),
    /Invalid parent reference/,
  );
  assert.throws(
    () => flattenAndValidateForest(node("node0", null), [node("node2", "node0")]),
    /must have no parent/,
  );
});

test("create and update handlers persist detached nodes and return them on read", async (t) => {
  const root = node("node0", null, null, node("node2", "node0"));
  root.xPos = 10;
  const detached = node(
    "node1",
    null,
    node("node3", "node1", node("node4", "node3")),
  );
  detached.xPos = 250;
  detached.yPos = 400;
  const requestBody = {
    name: "Forest save integration",
    nodeTree: root,
    detachedTrees: [detached],
    aboutLink: "https://example.test/articles/123",
    coverImage: "cover.jpg",
    status: "UNPUBLISHED",
    existingMidOffsets: [
      { edgeId: "edge_node1_node3", midOffset: { x: 12, y: -5 } },
    ],
  };
  let stored;
  const originalCreate = Tree.create;
  const originalFindOneAndUpdate = Tree.findOneAndUpdate;
  const originalFindById = Tree.findById;
  const originalArticleFindById = Article.findById;
  t.after(() => {
    Tree.create = originalCreate;
    Tree.findOneAndUpdate = originalFindOneAndUpdate;
    Tree.findById = originalFindById;
    Article.findById = originalArticleFindById;
  });
  Article.findById = async () => null;
  Tree.create = async (record) => {
    stored = { ...record };
    return stored;
  };
  Tree.findOneAndUpdate = async (_query, update) => {
    stored = { ...stored, ...update };
    return stored;
  };
  Tree.findById = async () => stored;

  const response = () => ({
    statusCode: null,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  });
  const idsOf = (records) => records.map((record) => record.currentId);
  const expectedIds = ["node0", "node2", "node1", "node3", "node4"];

  let res = response();
  await controller.createTree({ body: requestBody }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(idsOf(stored.nodes), expectedIds);

  const updateBody = { ...requestBody, id: "0123456789abcdef01234567" };
  res = response();
  await controller.updateTree({ body: updateBody }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(idsOf(stored.nodes), expectedIds);

  res = response();
  await controller.getTree({ query: { id: "0123456789abcdef01234567" } }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(idsOf(res.body.nodes), expectedIds);
  const rowsById = new Map(res.body.nodes.map((record) => [record.currentId, record]));
  assert.equal(rowsById.get("node0").yesChildId, null);
  assert.equal(rowsById.get("node0").noChildId, "node2");
  assert.equal(rowsById.get("node1").parentId, null);
  assert.equal(rowsById.get("node1").yesChildId, "node3");
  assert.equal(rowsById.get("node3").yesChildId, "node4");
  assert.deepEqual(stored.existingMidOffsets, requestBody.existingMidOffsets);
  assert.equal(rowsById.get("node1").xPos, 250);
  assert.equal(rowsById.get("node1").yPos, 400);
});
