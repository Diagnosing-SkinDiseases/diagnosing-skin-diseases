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
  duplicate.content = "conflicting copy";
  const root = node("node0", null, duplicate, node("node1", "node0"));
  assert.throws(() => flattenAndValidateForest(root), /Conflicting duplicate node record/);

  const cyclic = node("node0", null);
  cyclic.yesChild = node("node1", "node0", cyclic);
  assert.throws(() => flattenAndValidateForest(cyclic), /Directed cycle detected/);
});

test("persists converging paths once and preserves the designated primary parent", () => {
  const sharedA = node("node3", "node1", node("node4", "node3"));
  const sharedB = node("node3", "node1", node("node4", "node3"));
  const parentA = node("node1", "node0", sharedA);
  const parentB = node("node2", "node0", null, sharedB);
  const root = node("node0", null, parentA, parentB);
  const rows = flattenAndValidateForest(root);
  assert.deepEqual(rows.map((row) => row.currentId).sort(), ["node0", "node1", "node2", "node3", "node4"]);
  assert.equal(rows.filter((row) => row.currentId === "node3").length, 1);
  assert.equal(rows.find((row) => row.currentId === "node1").yesChildId, "node3");
  assert.equal(rows.find((row) => row.currentId === "node2").noChildId, "node3");
  assert.equal(rows.find((row) => row.currentId === "node3").parentId, "node1");

  const invalidPrimary = node("node3", "nodeX", node("node4", "node3"));
  assert.throws(() => flattenAndValidateForest(
    node("node0", null, node("node1", "node0", invalidPrimary), node("node2", "node0", null, invalidPrimary)),
  ), /Invalid primary parent reference/);
});

test("accepts array-shaped child links while validating a converging DAG", () => {
  const shared = node("node3", "node1", [node("node4", "node3")]);
  const parentA = node("node1", "node0", [shared]);
  const parentB = node("node2", "node0", null, [shared]);
  const root = node("node0", null, [parentA], [parentB]);
  const rows = flattenAndValidateForest(root);
  assert.equal(rows.length, 5);
  assert.equal(rows.find((item) => item.currentId === "node3").parentId, "node1");
});

test("existing-tree update stores a shared node once with both incoming relationships", async (t) => {
  const sharedA = node("node3", "node1", node("node4", "node3"));
  const sharedB = node("node3", "node1", node("node4", "node3"));
  const root = node("node0", null, node("node1", "node0", sharedA), node("node2", "node0", null, sharedB));
  const stored = { _id: "0123456789abcdef01234567" };
  const originalFindOneAndUpdate = Tree.findOneAndUpdate;
  const originalArticleFindById = Article.findById;
  t.after(() => {
    Tree.findOneAndUpdate = originalFindOneAndUpdate;
    Article.findById = originalArticleFindById;
  });
  Tree.findOneAndUpdate = async (_query, update) => Object.assign(stored, update);
  Article.findById = async () => null;
  const res = {
    statusCode: null,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };

  await controller.updateTree({ body: {
    id: stored._id,
    name: "Converging diagnostic paths",
    nodeTree: root,
    detachedTrees: [],
    coverImage: "cover.jpg",
    aboutLink: "https://example.test/article/1",
    status: "PUBLISHED",
  } }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(stored.nodes.length, 5);
  assert.equal(stored.nodes.filter((item) => item.currentId === "node3").length, 1);
  assert.equal(stored.nodes.find((item) => item.currentId === "node1").yesChildId, "node3");
  assert.equal(stored.nodes.find((item) => item.currentId === "node2").noChildId, "node3");
  assert.equal(stored.nodes.find((item) => item.currentId === "node3").parentId, "node1");
});

test("existing-tree update accepts the reported nested DAG after JSON cloning", async (t) => {
  const specs = [
    ["node0", null, "node4", "node6"],
    ["node4", "node0", "node30", "node32"],
    ["node30", "node4", null, "node18"],
    ["node32", "node4", null, "node18"],
    ["node6", "node0", "node8", "node10"],
    ["node8", "node6", "node16", "node14"],
    ["node16", "node8", "node18", "node20"],
    ["node18", "node16", null, "node22"],
    ["node22", "node18", null, null],
    ["node20", "node16", null, null],
    ["node14", "node8", null, null],
    ["node10", "node6", null, null],
    ["node24", null, "node28", "node26"],
    ["node28", "node24", null, null],
    ["node26", "node24", null, null],
  ];
  const records = new Map(specs.map(([currentId, parentId, yesId, noId], index) => [currentId, {
    currentId,
    parentId,
    content: currentId === "node18" ? "aa" : currentId,
    xPos: index * 10,
    yPos: index * 20,
    yesId,
    noId,
  }]));
  const makeNestedOccurrence = (id, active = new Set()) => {
    if (!id) return null;
    if (active.has(id)) throw new Error(`Fixture contains a cycle at ${id}`);
    const record = records.get(id);
    const nextActive = new Set(active).add(id);
    return {
      currentId: record.currentId,
      parentId: record.parentId,
      content: record.content,
      xPos: record.xPos,
      yPos: record.yPos,
      ...(id === "node4" ? { yesChildId: null, noChildId: null } : {}),
      yesChild: makeNestedOccurrence(record.yesId, nextActive),
      noChild: makeNestedOccurrence(record.noId, nextActive),
    };
  };
  const body = JSON.parse(JSON.stringify({
    id: "0123456789abcdef01234567",
    name: "Reported multiple-parent graph",
    status: "PUBLISHED",
    nodeTree: makeNestedOccurrence("node0"),
    detachedTrees: [makeNestedOccurrence("node24")],
    existingMidOffsets: specs.flatMap(([sourceId, , yesId, noId], index) =>
      [yesId, noId].filter(Boolean).map((targetId, branchIndex) => ({
        edgeId: `edge_${sourceId}_${targetId}`,
        midOffset: { x: index + branchIndex, y: -(index + branchIndex) },
      })),
    ),
  }));
  const countOccurrences = (node, targetId) => !node ? 0
    : Number(node.currentId === targetId)
      + countOccurrences(node.yesChild, targetId)
      + countOccurrences(node.noChild, targetId);
  const countAll = (node) => !node ? 0 : 1 + countAll(node.yesChild) + countAll(node.noChild);
  assert.equal(countAll(body.nodeTree) + body.detachedTrees.reduce((sum, node) => sum + countAll(node), 0), 19);
  assert.equal(countOccurrences(body.nodeTree, "node18"), 3);
  assert.equal(countOccurrences(body.nodeTree, "node22"), 3);
  const stored = { _id: body.id };
  const originalFindOneAndUpdate = Tree.findOneAndUpdate;
  t.after(() => { Tree.findOneAndUpdate = originalFindOneAndUpdate; });
  Tree.findOneAndUpdate = async (_query, update) => Object.assign(stored, update);
  const res = {
    statusCode: null,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(result) { this.body = result; return this; },
  };

  await controller.updateTree({ body }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(stored.nodes.length, 15);
  assert.equal(new Set(stored.nodes.map((node) => node.currentId)).size, 15);
  assert.equal(stored.nodes.reduce((count, node) => count + Number(Boolean(node.yesChildId)) + Number(Boolean(node.noChildId)), 0), 15);
  assert.equal(stored.nodes.filter((node) => node.currentId === "node18").length, 1);
  assert.equal(stored.nodes.filter((node) => node.currentId === "node22").length, 1);
  const byId = new Map(stored.nodes.map((node) => [node.currentId, node]));
  assert.equal(byId.get("node18").parentId, "node16");
  assert.equal(byId.get("node16").yesChildId, "node18");
  assert.equal(byId.get("node30").noChildId, "node18");
  assert.equal(byId.get("node32").noChildId, "node18");
  assert.equal(byId.get("node18").noChildId, "node22");
  assert.equal(byId.get("node4").yesChildId, "node30");
  assert.equal(byId.get("node4").noChildId, "node32");
  assert.equal(byId.get("node24").parentId, null);
  assert.equal(stored.existingMidOffsets.length, 15);
  assert.equal(byId.get("node18").content, "aa");
  assert.equal(byId.get("node18").xPos, 70);
  assert.equal(byId.get("node18").yPos, 140);
});

test("rejects inconsistent parent references and parented detached roots", () => {
  assert.throws(
    () => flattenAndValidateForest(node("node0", null, node("node1", "wrong"))),
    /Invalid primary parent reference/,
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
