/** Rebuild the canonical root and disconnected subtree roots from stored rows. */
export const buildTreeForest = (rows = []) => {
  const byId = new Map(
    rows.filter((row) => row?.currentId).map((row) => [row.currentId, { ...row }]),
  );

  for (const node of byId.values()) {
    node.yesChild = [];
    node.noChild = [];
  }

  for (const row of rows) {
    const node = byId.get(row.currentId);
    const yes = byId.get(row.yesChildId);
    const no = byId.get(row.noChildId);
    if (node && yes) {
      node.yesChild = [yes];
      if (yes.currentId !== "node0") yes.parentId = node.currentId;
    }
    if (node && no) {
      node.noChild = [no];
      if (no.currentId !== "node0") no.parentId = node.currentId;
    }
  }

  const roots = [...byId.values()].filter((node) => node.parentId == null);
  const root = byId.get("node0") || roots[0] || null;
  const reachable = new Set();
  const markReachable = (node) => {
    if (!node || reachable.has(node.currentId)) return;
    reachable.add(node.currentId);
    markReachable(node.yesChild[0]);
    markReachable(node.noChild[0]);
  };
  markReachable(root);
  const detachedRoots = roots.filter(
    (node) => node !== root && !reachable.has(node.currentId),
  );
  return { root, detachedRoots };
};

const childValue = (node, branch) => {
  const value = node?.[`${branch}Child`];
  return (Array.isArray(value) ? value[0] : value) || null;
};

const childArray = (node, branch) => {
  const value = node?.[`${branch}Child`];
  if (value == null) return [];
  if (Array.isArray(value)) return value.filter(Boolean);
  if (typeof value === "object") return [value];
  throw new TypeError(`Invalid ${branch}Child relationship`);
};

export const getForestNodes = (rootNode, detachedTrees = []) => {
  const nodes = [];
  const seen = new Set();
  const visit = (node) => {
    if (!node) return;
    if (!node.currentId) throw new Error("A forest node is missing currentId");
    if (seen.has(node.currentId)) {
      throw new Error(`Duplicate or cyclic forest node: ${node.currentId}`);
    }
    seen.add(node.currentId);
    nodes.push(node);
    visit(childValue(node, "yes"));
    visit(childValue(node, "no"));
  };
  visit(rootNode);
  detachedTrees.forEach(visit);
  return nodes;
};

export const reconcileFlowNodes = (flowNodes, rootNode, detachedTrees = []) => {
  const existingById = new Map(flowNodes.map((node) => [node.id, node]));
  const expectedNodes = buildAdminFlowGraph(rootNode, detachedTrees).nodes;
  const nextNodes = expectedNodes.map((expected) => {
    const current = existingById.get(expected.id);
    if (!current) return expected;
    const samePosition = current.position?.x === expected.position.x && current.position?.y === expected.position.y;
    const sameData = current.data?.nodeType === expected.data.nodeType && current.data?.content === expected.data.content;
    if (samePosition && sameData) return current;
    return {
      ...current,
      position: expected.position,
      data: { ...current.data, nodeType: expected.data.nodeType, content: expected.data.content },
    };
  });
  if (nextNodes.length === flowNodes.length && nextNodes.every((node, index) => node === flowNodes[index])) {
    return flowNodes;
  }
  return nextNodes;
};

export const reconcileFlowEdges = (flowEdges, rootNode, detachedTrees = []) => {
  const currentById = new Map(flowEdges.map((edge) => [edge.id, edge]));
  const expectedEdges = buildAdminFlowGraph(rootNode, detachedTrees).edges;
  const nextEdges = expectedEdges.map((expected) => {
    const current = currentById.get(expected.id);
    if (!current) return expected;
    const currentOffset = current.data?.midOffset || expected.data.midOffset;
    const isCurrent =
      current.source === expected.source &&
      current.target === expected.target &&
      current.sourceHandle === expected.sourceHandle &&
      current.className === expected.className &&
      current.type === expected.type &&
      current.data?.sourceHandle === expected.data.sourceHandle &&
      current.data?.admin === true &&
      current.data?.midOffset?.x === currentOffset.x &&
      current.data?.midOffset?.y === currentOffset.y;
    if (isCurrent) return current;
    return {
      ...expected,
      ...current,
      source: expected.source,
      target: expected.target,
      sourceHandle: expected.sourceHandle,
      className: expected.className,
      type: expected.type,
      data: { ...expected.data, ...current.data, sourceHandle: expected.data.sourceHandle, admin: true, midOffset: currentOffset },
    };
  });
  if (nextEdges.length === flowEdges.length && nextEdges.every((edge, index) => edge === flowEdges[index])) {
    return flowEdges;
  }
  return nextEdges;
};

const normalizeSubtree = (node) => {
  if (!node) return null;
  return {
    ...node,
    yesChild: childArray(node, "yes").map(normalizeSubtree),
    noChild: childArray(node, "no").map(normalizeSubtree),
  };
};

/** Atomically split a connected subtree into a detached forest component. */
export const detachSubtreeFromForest = (rootNode, detachedTrees = [], targetId) => {
  if (!rootNode || !targetId || targetId === rootNode.currentId) {
    return { changed: false, rootNode, detachedTrees };
  }
  const forestNodes = getForestNodes(rootNode, detachedTrees);
  const subtree = forestNodes.find((node) => node.currentId === targetId);
  if (!subtree || subtree.parentId == null) {
    return { changed: false, rootNode, detachedTrees };
  }
  const parent = forestNodes.find((node) => node.currentId === subtree.parentId);
  if (!parent) return { changed: false, rootNode, detachedTrees };
  const isLinkedToParent = ["yes", "no"].some((branch) =>
    childArray(parent, branch).some((child) => child.currentId === targetId),
  );
  if (!isLinkedToParent) return { changed: false, rootNode, detachedTrees };

  const beforeIds = getForestNodes(rootNode, detachedTrees).map((node) => node.currentId).sort();
  const remove = (node) => {
    if (!node) return null;
    if (node.currentId === targetId) return null;
    return {
      ...node,
      yesChild: childArray(node, "yes").map(remove).filter(Boolean),
      noChild: childArray(node, "no").map(remove).filter(Boolean),
    };
  };
  const nextRoot = remove(rootNode);
  const nextDetached = detachedTrees.map(remove).filter(Boolean);
  nextDetached.push({ ...normalizeSubtree(subtree), parentId: null });
  const afterIds = getForestNodes(nextRoot, nextDetached).map((node) => node.currentId).sort();
  if (beforeIds.length !== afterIds.length || beforeIds.some((id, index) => id !== afterIds[index])) {
    throw new Error("Detachment must conserve the forest node IDs");
  }
  return { changed: true, rootNode: nextRoot, detachedTrees: nextDetached };
};

/** Attach one detached subtree root to an available Yes/No branch. */
export const attachDetachedSubtree = (rootNode, detachedTrees = [], sourceId, targetId, branch) => {
  if (!rootNode || !["yes", "no"].includes(branch) || sourceId === targetId) return null;
  const source = getForestNodes(rootNode, detachedTrees).find((node) => node.currentId === sourceId);
  const target = detachedTrees.find((node) => node.currentId === targetId);
  if (!source || !target || targetId === rootNode.currentId || target.parentId != null) return null;
  if (childValue(source, branch)) return null;
  const targetIds = new Set(getForestNodes(target, []).map((node) => node.currentId));
  if (targetIds.has(sourceId)) return null;

  const insert = (node) => {
    if (!node) return null;
    const yes = childArray(node, "yes");
    const no = childArray(node, "no");
    if (node.currentId === sourceId) {
      return {
        ...node,
        yesChild: branch === "yes" ? [{ ...normalizeSubtree(target), parentId: sourceId }] : yes.map(insert),
        noChild: branch === "no" ? [{ ...normalizeSubtree(target), parentId: sourceId }] : no.map(insert),
      };
    }
    return { ...node, yesChild: yes.map(insert), noChild: no.map(insert) };
  };
  const nextRoot = insert(rootNode);
  const nextDetached = detachedTrees.filter((node) => node.currentId !== targetId).map(insert);
  const beforeIds = getForestNodes(rootNode, detachedTrees).map((node) => node.currentId).sort();
  const afterIds = getForestNodes(nextRoot, nextDetached).map((node) => node.currentId).sort();
  if (beforeIds.length !== afterIds.length || beforeIds.some((id, index) => id !== afterIds[index])) {
    throw new Error("Reconnection must conserve the forest node IDs");
  }
  return { rootNode: nextRoot, detachedTrees: nextDetached };
};

export const removeFlowEdgeById = (edges, edgeId) => edges.filter((edge) => edge.id !== edgeId);

/** Convert the editor's nested single-child arrays into persistence rows. */
export const flattenTreeForest = (root, detachedRoots = []) => {
  const rows = [];
  const visited = new Set();
  const visit = (node) => {
    if (!node || visited.has(node.currentId)) return;
    visited.add(node.currentId);
    const yes = (Array.isArray(node.yesChild) ? node.yesChild[0] : node.yesChild) || null;
    const no = (Array.isArray(node.noChild) ? node.noChild[0] : node.noChild) || null;
    rows.push({
      currentId: node.currentId,
      parentId: node.parentId ?? null,
      content: node.content,
      xPos: node.xPos,
      yPos: node.yPos,
      yesChildId: yes?.currentId || null,
      noChildId: no?.currentId || null,
    });
    visit(yes);
    visit(no);
  };
  visit(root);
  detachedRoots.forEach(visit);
  return rows;
};

/** Build the nested request shape consumed by the existing tree API. */
export const serializeEditorForest = ({
  rootNode,
  detachedTrees = [],
  ...metadata
}) => {
  const serialize = (node) => {
    if (!node) return null;
    const yesChild = Array.isArray(node.yesChild)
      ? node.yesChild[0]
      : node.yesChild;
    const noChild = Array.isArray(node.noChild)
      ? node.noChild[0]
      : node.noChild;
    return {
      ...node,
      yesChild: serialize(yesChild),
      noChild: serialize(noChild),
    };
  };

  return {
    ...metadata,
    nodeTree: serialize(rootNode),
    detachedTrees: detachedTrees.map(serialize).filter(Boolean),
  };
};

/** Project the editor forest into the initial React Flow graph. */
export const buildAdminFlowGraph = (
  rootNode,
  detachedTrees = [],
  existingMidOffsets = [],
) => {
  const nodes = [];
  const edges = [];
  const seenEdges = new Set();
  let idCounter = 0;
  const offsetByEdgeId = new Map(
    (existingMidOffsets || []).map((item) => [item.edgeId, item.midOffset]),
  );
  const forestNodes = getForestNodes(rootNode, detachedTrees);
  const detachedIds = new Set(detachedTrees.map((node) => node.currentId));
  const branchByChildId = new Map();
  for (const node of forestNodes) {
    for (const branch of ["yes", "no"]) {
      const child = childValue(node, branch);
      if (child) branchByChildId.set(child.currentId, branch);
    }
  }

  for (const node of forestNodes) {
    const match = node.currentId.match(/\d+/);
    if (match) idCounter = Math.max(idCounter, Number(match[0]) + 1);
    nodes.push({
      id: node.currentId,
      type: "questionInput",
      position: { x: node.xPos, y: node.yPos },
      data: {
        getNodeId: () => `randomnode_${Date.now()}`,
        nodeHeight: 0,
        nodeType:
          node.currentId === rootNode?.currentId
            ? "root"
            : detachedIds.has(node.currentId)
              ? "detached"
              : branchByChildId.get(node.currentId) || "yes",
        content: node.content,
      },
    });

    for (const [branch, className] of [
      ["yes", "ut-tree-flow-yes-edge"],
      ["no", "ut-tree-flow-no-edge"],
    ]) {
      const child = childValue(node, branch);
      if (!child || !child.currentId) continue;
      const edgeId = `edge_${node.currentId}_${child.currentId}`;
      if (!seenEdges.has(edgeId)) {
        seenEdges.add(edgeId);
        edges.push({
          id: edgeId,
          source: node.currentId,
          target: child.currentId,
          sourceHandle: branch,
          className,
          type: "detailed",
          data: {
            sourceHandle: branch,
            admin: true,
            midOffset: offsetByEdgeId.get(edgeId) || { x: 0, y: 0 },
          },
          selectable: false,
        });
      }
    }
  }
  return { nodes, edges, idCounter };
};
