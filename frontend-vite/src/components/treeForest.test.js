import test from "node:test";
import assert from "node:assert/strict";
import {
  buildTreeForest,
  buildAdminFlowGraph,
  attachDetachedSubtree,
  detachSubtreeFromForest,
  flattenTreeForest,
  getForestNodes,
  reconcileFlowEdges,
  reconcileFlowNodes,
  removeFlowEdgeById,
  serializeEditorForest,
} from "./treeForest.js";

const rows = [
  { currentId: "node0", parentId: null, yesChildId: null, noChildId: "node2", content: "root", xPos: 0, yPos: 0 },
  { currentId: "node1", parentId: null, yesChildId: "node3", noChildId: null, content: "detached", xPos: 1, yPos: 1 },
  { currentId: "node2", parentId: "node0", yesChildId: null, noChildId: null, content: "other branch", xPos: 2, yPos: 2 },
  { currentId: "node3", parentId: "node1", yesChildId: "node4", noChildId: null, content: "descendant", xPos: 3, yPos: 3 },
  { currentId: "node4", parentId: "node3", yesChildId: null, noChildId: null, content: "leaf", xPos: 4, yPos: 4 },
];

test("reconstructs the canonical root separately from detached subtree roots", () => {
  const { root, detachedRoots } = buildTreeForest(rows);
  assert.equal(root.currentId, "node0");
  assert.deepEqual(root.noChild.map((child) => child.currentId), ["node2"]);
  assert.deepEqual(detachedRoots.map((node) => node.currentId), ["node1"]);
  assert.equal(detachedRoots[0].yesChild[0].yesChild[0].parentId, "node3");
});

test("serializes every connected and detached node once", () => {
  const { root, detachedRoots } = buildTreeForest(rows);
  const serialized = flattenTreeForest(root, detachedRoots);
  assert.deepEqual(serialized.map((node) => node.currentId), ["node0", "node2", "node1", "node3", "node4"]);
  assert.equal(serialized.find((node) => node.currentId === "node1").parentId, null);
});

test("creates the actual admin save payload with every detached descendant", () => {
  const { root, detachedRoots } = buildTreeForest(rows);
  const payload = serializeEditorForest({
    rootNode: root,
    detachedTrees: detachedRoots,
    name: "Regression tree",
    existingMidOffsets: [{ edgeId: "edge_node2_node3", midOffset: { x: 8, y: -4 } }],
  });
  const nodeIds = flattenTreeForest(payload.nodeTree, payload.detachedTrees)
    .map((node) => node.currentId);
  assert.deepEqual(nodeIds, ["node0", "node2", "node1", "node3", "node4"]);
  assert.equal(payload.detachedTrees[0].yesChild.yesChild.currentId, "node4");
  assert.deepEqual(payload.existingMidOffsets[0].midOffset, { x: 8, y: -4 });
});

test("builds the initial React Flow graph for the full forest with saved bends", () => {
  const { root, detachedRoots } = buildTreeForest(rows);
  const payload = serializeEditorForest({ rootNode: root, detachedTrees: detachedRoots });
  const graph = buildAdminFlowGraph(payload.nodeTree, payload.detachedTrees, [
    { edgeId: "edge_node1_node3", midOffset: { x: 16, y: -9 } },
  ]);
  assert.deepEqual(graph.nodes.map((node) => node.id), ["node0", "node2", "node1", "node3", "node4"]);
  assert.deepEqual(graph.edges.map((edge) => [edge.source, edge.target, edge.sourceHandle]), [
    ["node0", "node2", "no"],
    ["node1", "node3", "yes"],
    ["node3", "node4", "yes"],
  ]);
  assert.deepEqual(graph.edges[1].data.midOffset, { x: 16, y: -9 });
  assert.equal(graph.edges.some((edge) => edge.target === "node1"), false);
});

test("live detach, graph reconciliation, reconnect, and reload conserve the five-node forest", () => {
  const connectedRows = rows.map((row) => ({ ...row }));
  connectedRows.find((row) => row.currentId === "node0").yesChildId = "node1";
  connectedRows.find((row) => row.currentId === "node1").parentId = "node0";
  const { root } = buildTreeForest(connectedRows);
  const offsets = [
    { edgeId: "edge_node0_node2", midOffset: { x: 4, y: 7 } },
    { edgeId: "edge_node1_node3", midOffset: { x: 16, y: -9 } },
  ];
  const initial = buildAdminFlowGraph(root, [], offsets);
  assert.equal(initial.nodes.length, 5);
  assert.equal(initial.edges.length, 4);
  const originalNodeIds = initial.nodes.map((node) => node.id).sort();
  const incoming = initial.edges.find((edge) => edge.id === "edge_node0_node1");
  const originalEdgeIds = initial.edges.map((edge) => edge.id).sort();

  const detached = detachSubtreeFromForest(root, [], "node1");
  assert.equal(detached.changed, true);
  const afterNodes = reconcileFlowNodes(initial.nodes, detached.rootNode, detached.detachedTrees);
  const afterEdges = reconcileFlowEdges(
    removeFlowEdgeById(initial.edges, incoming.id),
    detached.rootNode,
    detached.detachedTrees,
  );
  assert.deepEqual(afterNodes.map((node) => node.id).sort(), originalNodeIds);
  assert.equal(afterNodes.length, 5);
  assert.equal(afterNodes.find((node) => node.id === "node1").data.nodeType, "detached");
  assert.deepEqual(
    afterNodes.map(({ id, position, data }) => [id, position.x, position.y, data.content]).sort(),
    initial.nodes.map(({ id, position, data }) => [id, position.x, position.y, data.content]).sort(),
  );
  assert.deepEqual(afterEdges.map((edge) => edge.id).sort(), originalEdgeIds.filter((id) => id !== incoming.id));
  assert.equal(afterEdges.length, 3);
  assert.equal(detached.rootNode.yesChild.length, 0);
  assert.equal(detached.detachedTrees[0].currentId, "node1");
  assert.equal(detached.detachedTrees[0].parentId, null);
  assert.equal(detached.detachedTrees.length, 1);
  assert.equal(detached.detachedTrees.length + 1, 2);
  assert.equal(detached.detachedTrees[0].yesChild[0].currentId, "node3");
  assert.equal(detached.detachedTrees[0].yesChild[0].parentId, "node1");
  assert.equal(detached.detachedTrees[0].yesChild[0].yesChild[0].currentId, "node4");
  assert.deepEqual(
    afterEdges.find((edge) => edge.id === "edge_node1_node3").data.midOffset,
    { x: 16, y: -9 },
  );

  const reconnected = attachDetachedSubtree(
    detached.rootNode,
    detached.detachedTrees,
    "node0",
    "node1",
    "yes",
  );
  assert.ok(reconnected);
  const reconnectedEdges = reconcileFlowEdges(afterEdges, reconnected.rootNode, reconnected.detachedTrees);
  assert.equal(reconnectedEdges.length, 4);
  assert.deepEqual(reconnectedEdges.find((edge) => edge.id === "edge_node0_node1").data.midOffset, { x: 0, y: 0 });

  const rowsAfterReload = flattenTreeForest(reconnected.rootNode, reconnected.detachedTrees);
  const reloaded = buildTreeForest(rowsAfterReload);
  const finalIds = [...reloaded.root.yesChild, ...reloaded.root.noChild]
    .flatMap((node) => [node.currentId, ...node.yesChild.map((child) => child.currentId), ...node.yesChild.flatMap((child) => child.yesChild.map((leaf) => leaf.currentId))])
    .concat(reloaded.root.currentId)
    .sort();
  assert.deepEqual(finalIds, originalNodeIds);
});

test("live detachment accepts object-shaped child links and retains descendants", () => {
  const connectedRows = rows.map((row) => ({ ...row }));
  connectedRows.find((row) => row.currentId === "node0").yesChildId = "node1";
  connectedRows.find((row) => row.currentId === "node1").parentId = "node0";
  const connectedRoot = buildTreeForest(connectedRows).root;
  const objectRoot = serializeEditorForest({ rootNode: connectedRoot }).nodeTree;
  assert.equal(Array.isArray(objectRoot.yesChild), false);
  const detached = detachSubtreeFromForest(objectRoot, [], "node1");
  assert.equal(detached.detachedTrees[0].currentId, "node1");
  assert.equal(detached.detachedTrees[0].yesChild[0].currentId, "node3");
  assert.equal(detached.detachedTrees[0].yesChild[0].yesChild[0].currentId, "node4");
});

test("successive detachment splits nodes from canonical and detached components", () => {
  const sixNodeRows = [
    { currentId: "node0", parentId: null, yesChildId: "node1", noChildId: "node2", content: "root", xPos: 0, yPos: 0 },
    { currentId: "node1", parentId: "node0", yesChildId: "node3", noChildId: "node4", content: "one", xPos: 1, yPos: 1 },
    { currentId: "node2", parentId: "node0", yesChildId: null, noChildId: null, content: "two", xPos: 2, yPos: 2 },
    { currentId: "node3", parentId: "node1", yesChildId: null, noChildId: "node5", content: "three", xPos: 3, yPos: 3 },
    { currentId: "node4", parentId: "node1", yesChildId: null, noChildId: null, content: "four", xPos: 4, yPos: 4 },
    { currentId: "node5", parentId: "node3", yesChildId: null, noChildId: null, content: "five", xPos: 5, yPos: 5 },
  ];
  const { root } = buildTreeForest(sixNodeRows);
  const initial = buildAdminFlowGraph(root, []);
  const originalNodeIds = initial.nodes.map((node) => node.id).sort();
  assert.equal(initial.nodes.length, 6);
  assert.equal(initial.edges.length, 5);

  const first = detachSubtreeFromForest(root, [], "node1");
  assert.equal(first.changed, true);
  let flowNodes = reconcileFlowNodes(initial.nodes, first.rootNode, first.detachedTrees);
  let flowEdges = reconcileFlowEdges(initial.edges, first.rootNode, first.detachedTrees);
  assert.equal(flowNodes.length, 6);
  assert.equal(flowEdges.length, 4);
  assert.deepEqual(first.detachedTrees.map((node) => node.currentId), ["node1"]);
  assert.deepEqual(getForestNodes(first.rootNode, first.detachedTrees).map((node) => node.currentId).sort(), originalNodeIds);

  const second = detachSubtreeFromForest(first.rootNode, first.detachedTrees, "node3");
  assert.equal(second.changed, true);
  flowNodes = reconcileFlowNodes(flowNodes, second.rootNode, second.detachedTrees);
  flowEdges = reconcileFlowEdges(flowEdges, second.rootNode, second.detachedTrees);
  assert.equal(flowNodes.length, 6);
  assert.equal(flowEdges.length, 3);
  assert.deepEqual(second.detachedTrees.map((node) => node.currentId), ["node1", "node3"]);
  assert.deepEqual(second.detachedTrees[0].noChild.map((node) => node.currentId), ["node4"]);
  assert.deepEqual(second.detachedTrees[1].noChild.map((node) => node.currentId), ["node5"]);
  assert.equal(flowEdges.some((edge) => edge.id === "edge_node1_node3"), false);
  assert.equal(flowEdges.some((edge) => edge.id === "edge_node3_node5"), true);
  assert.deepEqual(getForestNodes(second.rootNode, second.detachedTrees).map((node) => node.currentId).sort(), originalNodeIds);

  const third = detachSubtreeFromForest(second.rootNode, second.detachedTrees, "node5");
  assert.equal(third.changed, true);
  flowNodes = reconcileFlowNodes(flowNodes, third.rootNode, third.detachedTrees);
  flowEdges = reconcileFlowEdges(flowEdges, third.rootNode, third.detachedTrees);
  assert.equal(flowNodes.length, 6);
  assert.equal(flowEdges.length, 2);
  assert.deepEqual(third.detachedTrees.map((node) => node.currentId), ["node1", "node3", "node5"]);
  assert.deepEqual(getForestNodes(third.rootNode, third.detachedTrees).map((node) => node.currentId).sort(), originalNodeIds);
  assert.deepEqual(flowEdges.map((edge) => edge.id).sort(), ["edge_node0_node2", "edge_node1_node4"]);
});
