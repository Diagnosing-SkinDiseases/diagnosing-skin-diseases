import test from "node:test";
import assert from "node:assert/strict";
import {
  buildTreeForest,
  buildAdminFlowGraph,
  connectForestNodes,
  deleteForestNode,
  attachDetachedSubtree,
  detachSubtreeFromForest,
  flattenTreeForest,
  getForestNodes,
  reconcileFlowEdges,
  reconcileFlowNodes,
  removeIncomingConnection,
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

const dagRows = [
  { currentId: "node0", parentId: null, yesChildId: "node1", noChildId: "node2", content: "root", xPos: 0, yPos: 0 },
  { currentId: "node1", parentId: "node0", yesChildId: "node3", noChildId: null, content: "A", xPos: 1, yPos: 1 },
  { currentId: "node2", parentId: "node0", yesChildId: null, noChildId: "node3", content: "B", xPos: 2, yPos: 2 },
  { currentId: "node3", parentId: "node1", yesChildId: "node4", noChildId: null, content: "C", xPos: 3, yPos: 3 },
  { currentId: "node4", parentId: "node3", yesChildId: null, noChildId: null, content: "D", xPos: 4, yPos: 4 },
];

test("shared-child reconstruction, persistence projection, and graph rendering preserve unique identities", () => {
  const { root } = buildTreeForest(dagRows);
  const a = root.yesChild[0];
  const b = root.noChild[0];
  const c = a.yesChild[0];
  assert.equal(c, b.noChild[0]);
  assert.equal(c.parentId, "node1");
  assert.equal(getForestNodes(root).find((node) => node.currentId === c.parentId), a);
  assert.equal(getForestNodes(root).find((node) => node.currentId === c.parentId).currentId, "node1");
  assert.equal(getForestNodes(root).length, 5);

  const graph = buildAdminFlowGraph(root, [], [
    { edgeId: "edge_node1_node3", midOffset: { x: 7, y: 2 } },
    { edgeId: "edge_node2_node3", midOffset: { x: -4, y: 8 } },
  ]);
  assert.equal(graph.nodes.length, 5);
  assert.equal(graph.edges.length, 5);
  assert.deepEqual(graph.edges.filter((edge) => edge.target === "node3").map((edge) => edge.id).sort(), [
    "edge_node1_node3", "edge_node2_node3",
  ]);
  assert.deepEqual(graph.edges.find((edge) => edge.id === "edge_node1_node3").data.midOffset, { x: 7, y: 2 });
  assert.deepEqual(graph.edges.find((edge) => edge.id === "edge_node2_node3").data.midOffset, { x: -4, y: 8 });

  const payload = serializeEditorForest({ rootNode: root });
  const rows = flattenTreeForest(payload.nodeTree, payload.detachedTrees);
  assert.equal(rows.length, 5);
  assert.equal(rows.filter((row) => row.currentId === "node3").length, 1);
  assert.equal(rows.find((row) => row.currentId === "node3").parentId, "node1");
  const reversed = buildTreeForest([...rows].reverse());
  assert.equal(reversed.root.yesChild[0].yesChild[0].parentId, "node1");
  assert.equal(reversed.root.noChild[0].noChild[0], reversed.root.yesChild[0].yesChild[0]);
  const duplicateLegacyRecord = buildTreeForest([
    ...rows,
    { ...rows.find((row) => row.currentId === "node3") },
  ]);
  assert.equal(getForestNodes(duplicateLegacyRecord.root, duplicateLegacyRecord.detachedRoots).length, 5);
  assert.throws(() => buildTreeForest([
    ...rows,
    { ...rows.find((row) => row.currentId === "node3"), content: "conflicting copy" },
  ]), /Conflicting stored records/);
});

test("converging connections are accepted, cycle connections rejected, and incoming edges removed individually", () => {
  const rowsWithoutSecondary = dagRows.map((row) => ({ ...row }));
  rowsWithoutSecondary.find((row) => row.currentId === "node2").noChildId = null;
  const { root } = buildTreeForest(rowsWithoutSecondary);
  const connected = connectForestNodes(root, [], "node2", "node3", "no");
  assert.ok(connected);
  assert.equal(getForestNodes(connected.rootNode).length, 5);
  assert.equal(buildAdminFlowGraph(connected.rootNode).edges.length, 5);
  assert.equal(connected.rootNode.noChild[0].noChild[0].parentId, "node1");
  assert.equal(connectForestNodes(connected.rootNode, [], "node4", "node0", "yes"), null);

  const secondaryRemoved = removeIncomingConnection(connected.rootNode, [], "node2", "node3", "no");
  assert.equal(secondaryRemoved.changed, true);
  assert.equal(buildAdminFlowGraph(secondaryRemoved.rootNode).edges.length, 4);
  const beforeGraph = buildAdminFlowGraph(connected.rootNode, [], [
    { edgeId: "edge_node1_node3", midOffset: { x: 9, y: -3 } },
    { edgeId: "edge_node2_node3", midOffset: { x: -6, y: 5 } },
  ]);
  const afterGraph = reconcileFlowEdges(beforeGraph.edges, secondaryRemoved.rootNode, secondaryRemoved.detachedTrees);
  assert.equal(afterGraph.some((edge) => edge.id === "edge_node2_node3"), false);
  assert.deepEqual(afterGraph.find((edge) => edge.id === "edge_node1_node3").data.midOffset, { x: 9, y: -3 });
  assert.deepEqual(
    buildAdminFlowGraph(secondaryRemoved.rootNode).nodes.map(({ id, position }) => [id, position.x, position.y]).sort(),
    beforeGraph.nodes.map(({ id, position }) => [id, position.x, position.y]).sort(),
  );
  assert.equal(secondaryRemoved.rootNode.yesChild[0].yesChild[0].parentId, "node1");
  assert.equal(secondaryRemoved.rootNode.noChild[0].noChild.length, 0);

  const primaryRemoved = removeIncomingConnection(connected.rootNode, [], "node1", "node3", "yes");
  assert.equal(primaryRemoved.changed, true);
  assert.equal(primaryRemoved.rootNode.noChild[0].noChild[0].parentId, "node2");
  assert.equal(getForestNodes(primaryRemoved.rootNode).length, 5);

  const lastRemoved = removeIncomingConnection(primaryRemoved.rootNode, [], "node2", "node3", "no");
  assert.equal(lastRemoved.changed, true);
  assert.deepEqual(lastRemoved.detachedTrees.map((node) => node.currentId), ["node3"]);
  assert.equal(lastRemoved.detachedTrees[0].yesChild[0].currentId, "node4");
  assert.equal(getForestNodes(lastRemoved.rootNode, lastRemoved.detachedTrees).length, 5);
});

test("detachment and deletion preserve shared descendants and promote a public primary parent", () => {
  const { root } = buildTreeForest(dagRows);
  const detached = removeIncomingConnection(root, [], "node0", "node1", "yes");
  assert.equal(detached.changed, true);
  assert.deepEqual(detached.detachedTrees.map((node) => node.currentId), ["node1"]);
  assert.equal(detached.rootNode.noChild[0].noChild[0].currentId, "node3");
  assert.equal(detached.rootNode.noChild[0].noChild[0].parentId, "node2");
  assert.equal(getForestNodes(detached.rootNode, detached.detachedTrees).length, 5);

  const deleted = deleteForestNode(root, [], "node1");
  assert.deepEqual([...deleted.deletedNodeIds], ["node1"]);
  assert.equal(deleted.rootNode.noChild[0].noChild[0].currentId, "node3");
  assert.equal(deleted.rootNode.noChild[0].noChild[0].parentId, "node2");
  assert.equal(getForestNodes(deleted.rootNode, deleted.detachedTrees).length, 4);
});

const makeReportedMultipleParentGraph = () => {
  const nodeIds = ["node0", "node4", "node6", "node30", "node32", "node18", "node22", "node8", "node10", "node16", "node20", "node14", "node24", "node28", "node26"];
  const records = new Map(nodeIds.map((currentId, index) => [currentId, {
    currentId,
    parentId: currentId === "node0" || currentId === "node24" ? null : ({
      node4: "node0", node6: "node0", node30: "node4", node32: "node4", node18: "node16",
      node22: "node18", node8: "node6", node10: "node6", node16: "node8", node20: "node16",
      node14: "node8", node28: "node24", node26: "node24",
    }[currentId]),
    content: currentId === "node18" ? "aa" : currentId,
    xPos: index * 10,
    yPos: index * 20,
    yesChildId: null,
    noChildId: null,
    yesChild: [],
    noChild: [],
  }]));
  const links = [
    ["node0", "yes", "node4"], ["node0", "no", "node6"],
    ["node4", "yes", "node30"], ["node4", "no", "node32"],
    ["node30", "no", "node18"], ["node32", "no", "node18"],
    ["node6", "yes", "node8"], ["node6", "no", "node10"],
    ["node8", "yes", "node16"], ["node8", "no", "node14"],
    ["node16", "yes", "node18"], ["node16", "no", "node20"],
    ["node18", "no", "node22"], ["node24", "yes", "node28"],
    ["node24", "no", "node26"],
  ];
  for (const [sourceId, branch, targetId] of links) {
    records.get(sourceId)[`${branch}Child`] = [records.get(targetId)];
  }
  return { root: records.get("node0"), detachedRoots: [records.get("node24")], links };
};

test("reported 15-node DAG serializes authoritatively across a JSON boundary", () => {
  const graph = makeReportedMultipleParentGraph();
  const node4 = graph.root.yesChild[0];
  assert.equal(node4.yesChildId, null);
  assert.equal(node4.noChildId, null);
  assert.equal(node4.yesChild[0].currentId, "node30");
  assert.equal(node4.noChild[0].currentId, "node32");

  const payload = JSON.parse(JSON.stringify(serializeEditorForest({
    rootNode: graph.root,
    detachedTrees: graph.detachedRoots,
    existingMidOffsets: graph.links.map(([sourceId, , targetId], index) => ({
      edgeId: `edge_${sourceId}_${targetId}`,
      midOffset: { x: index + 1, y: -(index + 1) },
    })),
  })));
  const countOccurrences = (nodeId) => {
    let count = 0;
    const visit = (node) => {
      if (!node) return;
      if (node.currentId === nodeId) count += 1;
      visit(node.yesChild);
      visit(node.noChild);
    };
    visit(payload.nodeTree);
    payload.detachedTrees.forEach(visit);
    return count;
  };
  const nestedNodeOccurrences = (node) => node
    ? 1 + nestedNodeOccurrences(node.yesChild) + nestedNodeOccurrences(node.noChild)
    : 0;
  assert.equal(nestedNodeOccurrences(payload.nodeTree) + payload.detachedTrees.reduce((sum, node) => sum + nestedNodeOccurrences(node), 0), 19);
  assert.equal(countOccurrences("node18"), 3);
  assert.equal(countOccurrences("node22"), 3);
  assert.equal(payload.detachedTrees[0].currentId, "node24");
  assert.equal(Object.hasOwn(payload.nodeTree.yesChild, "yesChildId"), false);
  assert.equal(Object.hasOwn(payload.nodeTree.yesChild, "noChildId"), false);
  const flat = flattenTreeForest(payload.nodeTree, payload.detachedTrees);
  assert.equal(flat.length, 15);
  assert.equal(new Set(flat.map((node) => node.currentId)).size, 15);
  assert.equal(flat.find((node) => node.currentId === "node18").parentId, "node16");
  assert.equal(flat.find((node) => node.currentId === "node4").yesChildId, "node30");
  assert.equal(flat.find((node) => node.currentId === "node4").noChildId, "node32");
  assert.equal(flat.reduce((sum, node) => sum + Number(Boolean(node.yesChildId)) + Number(Boolean(node.noChildId)), 0), 15);
  assert.equal(payload.existingMidOffsets.length, 15);
  const reconstructed = buildTreeForest(flat);
  assert.equal(reconstructed.root.currentId, "node0");
  assert.deepEqual(reconstructed.detachedRoots.map((node) => node.currentId), ["node24"]);
  assert.equal(getForestNodes(reconstructed.root, reconstructed.detachedRoots).length, 15);
  const restoredGraph = buildAdminFlowGraph(reconstructed.root, reconstructed.detachedRoots, payload.existingMidOffsets);
  assert.equal(restoredGraph.nodes.length, 15);
  assert.equal(restoredGraph.edges.length, 15);
  assert.equal(restoredGraph.edges.filter((edge) => edge.target === "node18").length, 3);
  assert.equal(restoredGraph.edges.find((edge) => edge.id === "edge_node16_node18").data.midOffset.x, 11);
  const reordered = buildTreeForest([...flat].reverse());
  const reorderedNode18 = getForestNodes(reordered.root, reordered.detachedRoots).find((node) => node.currentId === "node18");
  assert.equal(reorderedNode18.parentId, "node16");
  assert.equal(buildAdminFlowGraph(reordered.root, reordered.detachedRoots).edges.length, 15);
});
