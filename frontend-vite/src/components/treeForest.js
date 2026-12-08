/** Rebuild the canonical root and disconnected subtree roots from stored rows. */
export const buildTreeForest = (rows = []) => {
  const byId = new Map();
  const rowSignature = (row) => JSON.stringify([
    row.content, row.xPos, row.yPos, row.parentId ?? null,
    row.yesChildId ?? null, row.noChildId ?? null,
  ]);
  for (const row of rows) {
    if (!row?.currentId) continue;
    const previous = byId.get(row.currentId);
    if (previous && rowSignature(previous) !== rowSignature(row)) {
      throw new Error(`Conflicting stored records for node ${row.currentId}`);
    }
    if (!previous) byId.set(row.currentId, { ...row });
  }

  for (const node of byId.values()) {
    node.yesChild = [];
    node.noChild = [];
  }

  const incoming = new Map([...byId.keys()].map((id) => [id, []]));
  for (const row of byId.values()) {
    const node = byId.get(row.currentId);
    if (row.yesChildId && row.yesChildId === row.noChildId) {
      throw new Error(`Duplicate Yes/No connection from ${row.currentId}`);
    }
    const yes = byId.get(row.yesChildId);
    const no = byId.get(row.noChildId);
    if (row.yesChildId && !yes) throw new Error(`Missing node ${row.yesChildId} referenced by ${row.currentId}`);
    if (row.noChildId && !no) throw new Error(`Missing node ${row.noChildId} referenced by ${row.currentId}`);
    if (node && yes) {
      node.yesChild = [yes];
      incoming.get(yes.currentId).push(node.currentId);
    }
    if (node && no) {
      node.noChild = [no];
      incoming.get(no.currentId).push(node.currentId);
    }
  }

  for (const node of byId.values()) {
    const parents = incoming.get(node.currentId).sort();
    if (parents.length === 0 && node.parentId != null) {
      throw new Error(`Node ${node.currentId} has a primary parent but no incoming connection`);
    }
    if (parents.length > 0 && !parents.includes(node.parentId)) {
      throw new Error(`Invalid primary parent reference for node ${node.currentId}`);
    }
  }
  const activeIds = new Set();
  const completeIds = new Set();
  const assertAcyclic = (node) => {
    if (!node || completeIds.has(node.currentId)) return;
    if (activeIds.has(node.currentId)) throw new Error(`Directed cycle detected at ${node.currentId}`);
    activeIds.add(node.currentId);
    assertAcyclic(node.yesChild[0]);
    assertAcyclic(node.noChild[0]);
    activeIds.delete(node.currentId);
    completeIds.add(node.currentId);
  };
  byId.forEach(assertAcyclic);
  const roots = [...byId.values()].filter((node) => incoming.get(node.currentId).length === 0);
  const root = byId.get("node0") || [...roots].sort((a, b) => a.currentId.localeCompare(b.currentId))[0] || null;
  if (root && incoming.get(root.currentId).length > 0) {
    throw new Error("The canonical root cannot have an incoming connection");
  }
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
  const byId = new Map();
  const active = new Set();
  const signature = (node) => JSON.stringify([
    node.content, node.xPos, node.yPos, node.parentId ?? null,
    childValue(node, "yes")?.currentId ?? null,
    childValue(node, "no")?.currentId ?? null,
  ]);
  const visit = (node) => {
    if (!node) return;
    if (!node.currentId) throw new Error("A forest node is missing currentId");
    if (active.has(node.currentId)) throw new Error(`Directed cycle detected at ${node.currentId}`);
    const previous = byId.get(node.currentId);
    if (previous) {
      if (signature(previous) !== signature(node)) {
        throw new Error(`Conflicting records for forest node ${node.currentId}`);
      }
      active.add(node.currentId);
      visit(childValue(node, "yes"));
      visit(childValue(node, "no"));
      active.delete(node.currentId);
      return;
    }
    byId.set(node.currentId, node);
    nodes.push(node);
    active.add(node.currentId);
    visit(childValue(node, "yes"));
    visit(childValue(node, "no"));
    active.delete(node.currentId);
  };
  visit(rootNode);
  detachedTrees.forEach(visit);
  return nodes;
};

const graphFromNodes = (nodes, canonicalRootId) => {
  const registry = new Map(nodes.map((node) => [node.currentId, {
    ...node,
    yesChild: [],
    noChild: [],
  }]));
  const incoming = new Map([...registry.keys()].map((id) => [id, []]));
  for (const node of nodes) {
    const copy = registry.get(node.currentId);
    for (const branch of ["yes", "no"]) {
      const child = childValue(node, branch);
      if (!child) continue;
      const target = registry.get(child.currentId);
      if (!target) throw new Error(`Missing graph destination ${child.currentId}`);
      copy[`${branch}Child`] = [target];
      incoming.get(child.currentId).push(node.currentId);
    }
  }
  for (const node of registry.values()) {
    const parents = incoming.get(node.currentId).sort();
    if (!parents.length) node.parentId = null;
    else if (!parents.includes(node.parentId)) node.parentId = parents[0];
  }
  const rootNode = registry.get(canonicalRootId) || null;
  const detachedTrees = [...registry.values()].filter(
    (node) => node.currentId !== canonicalRootId && incoming.get(node.currentId).length === 0,
  );
  return { rootNode, detachedTrees };
};

export const updateForestNode = (rootNode, detachedTrees, targetId, update) => {
  const nodes = getForestNodes(rootNode, detachedTrees);
  if (!nodes.some((node) => node.currentId === targetId)) return { rootNode, detachedTrees };
  return graphFromNodes(nodes.map((node) => node.currentId === targetId ? update(node) : node), rootNode?.currentId);
};

const reachableIds = (rootNode) => {
  const reachable = new Set();
  const visit = (node) => {
    if (!node || reachable.has(node.currentId)) return;
    reachable.add(node.currentId);
    visit(childValue(node, "yes"));
    visit(childValue(node, "no"));
  };
  visit(rootNode);
  return reachable;
};

const wouldCreateCycle = (nodes, sourceId, targetId) => {
  const byId = new Map(nodes.map((node) => [node.currentId, node]));
  const visited = new Set();
  const visit = (node) => {
    if (!node || visited.has(node.currentId)) return false;
    if (node.currentId === sourceId) return true;
    visited.add(node.currentId);
    return visit(childValue(node, "yes")) || visit(childValue(node, "no"));
  };
  return visit(byId.get(targetId));
};

export const connectForestNodes = (rootNode, detachedTrees, sourceId, targetId, branch) => {
  if (!["yes", "no"].includes(branch) || sourceId === targetId) return null;
  const nodes = getForestNodes(rootNode, detachedTrees);
  const source = nodes.find((node) => node.currentId === sourceId);
  const target = nodes.find((node) => node.currentId === targetId);
  if (!source || !target || targetId === rootNode?.currentId || childValue(source, branch)) return null;
  if (["yes", "no"].some((b) => childValue(source, b)?.currentId === targetId)) return null;
  if (wouldCreateCycle(nodes, sourceId, targetId)) return null;
  const updated = nodes.map((node) => node.currentId === sourceId
    ? { ...node, [`${branch}Child`]: [{ currentId: targetId }] }
    : node);
  const targetParents = nodes.flatMap((node) => ["yes", "no"]
    .filter((b) => childValue(node, b)?.currentId === targetId).map(() => node.currentId));
  const primaryParentId = target.parentId ?? sourceId;
  return graphFromNodes(updated.map((node) => node.currentId === targetId
    ? { ...node, parentId: targetParents.includes(primaryParentId) ? primaryParentId : sourceId }
    : node), rootNode?.currentId);
};

export const addForestChild = (rootNode, detachedTrees, sourceId, newNode, branch) => {
  if (!newNode?.currentId || !["yes", "no"].includes(branch)) return null;
  const nodes = getForestNodes(rootNode, detachedTrees);
  const source = nodes.find((node) => node.currentId === sourceId);
  if (!source || nodes.some((node) => node.currentId === newNode.currentId) || childValue(source, branch)) return null;
  const addition = { ...newNode, parentId: sourceId, yesChild: [], noChild: [] };
  const updated = nodes.map((node) => node.currentId === sourceId
    ? { ...node, [`${branch}Child`]: [{ currentId: addition.currentId }] }
    : node);
  return graphFromNodes([...updated, addition], rootNode?.currentId);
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

/** Remove one directed edge while retaining every node and unrelated edge. */
export const removeIncomingConnection = (rootNode, detachedTrees = [], sourceId, targetId, branch) => {
  if (!rootNode || !["yes", "no"].includes(branch) || targetId === rootNode.currentId) {
    return { changed: false, rootNode, detachedTrees };
  }
  const nodes = getForestNodes(rootNode, detachedTrees);
  const source = nodes.find((node) => node.currentId === sourceId);
  const target = nodes.find((node) => node.currentId === targetId);
  if (!source || !target || childValue(source, branch)?.currentId !== targetId) {
    return { changed: false, rootNode, detachedTrees };
  }
  const beforeIds = nodes.map((node) => node.currentId).sort();
  const afterRemoving = nodes.map((node) => node.currentId === sourceId
    ? { ...node, [`${branch}Child`]: [] }
    : node);
  const remainingParents = afterRemoving.flatMap((node) => ["yes", "no"]
    .filter((b) => childValue(node, b)?.currentId === targetId).map(() => node.currentId));
  let primaryParentId = target.parentId;
  if (!remainingParents.includes(primaryParentId)) {
    const interim = graphFromNodes(afterRemoving, rootNode.currentId);
    const publicIds = reachableIds(interim.rootNode);
    primaryParentId = [...remainingParents].sort((a, b) =>
      Number(publicIds.has(b)) - Number(publicIds.has(a)) || a.localeCompare(b),
    )[0] ?? null;
  }
  const nextNodes = afterRemoving.map((node) => node.currentId === targetId
    ? { ...node, parentId: primaryParentId }
    : node);
  let result = graphFromNodes(nextNodes, rootNode.currentId);
  const publiclyReachable = reachableIds(result.rootNode);
  const resultNodes = getForestNodes(result.rootNode, result.detachedTrees);
  const repaired = resultNodes.map((node) => {
    if (!publiclyReachable.has(node.currentId) || !node.parentId || publiclyReachable.has(node.parentId)) return node;
    const reachableParents = resultNodes.flatMap((parent) => ["yes", "no"]
      .filter((b) => childValue(parent, b)?.currentId === node.currentId && publiclyReachable.has(parent.currentId))
      .map(() => parent.currentId));
    return { ...node, parentId: [...reachableParents].sort()[0] ?? node.parentId };
  });
  result = graphFromNodes(repaired, rootNode.currentId);
  const afterIds = getForestNodes(result.rootNode, result.detachedTrees).map((node) => node.currentId).sort();
  if (beforeIds.length !== afterIds.length || beforeIds.some((id, index) => id !== afterIds[index])) {
    throw new Error("Removing an incoming connection must conserve all node IDs");
  }
  return { changed: true, ...result };
};

/** Compatibility wrapper: remove the selected node's designated primary edge. */
export const detachSubtreeFromForest = (rootNode, detachedTrees = [], targetId) => {
  const target = getForestNodes(rootNode, detachedTrees).find((node) => node.currentId === targetId);
  if (!target || target.parentId == null) return { changed: false, rootNode, detachedTrees };
  const parent = getForestNodes(rootNode, detachedTrees).find((node) => node.currentId === target.parentId);
  const branch = ["yes", "no"].find((candidate) => childValue(parent, candidate)?.currentId === targetId);
  if (!branch) return { changed: false, rootNode, detachedTrees };
  return removeIncomingConnection(rootNode, detachedTrees, parent.currentId, targetId, branch);
};

/** Compatibility name retained for callers that reconnect forest components. */
export const attachDetachedSubtree = (rootNode, detachedTrees = [], sourceId, targetId, branch) => {
  return connectForestNodes(rootNode, detachedTrees, sourceId, targetId, branch);
};

/** Delete a node and descendants owned only by it, preserving shared descendants. */
export const deleteForestNode = (rootNode, detachedTrees = [], targetId) => {
  if (!rootNode || targetId === rootNode.currentId) return null;
  const nodes = getForestNodes(rootNode, detachedTrees);
  if (!nodes.some((node) => node.currentId === targetId)) return null;
  const byId = new Map(nodes.map((node) => [node.currentId, node]));
  const parents = new Map(nodes.map((node) => [node.currentId, []]));
  for (const node of nodes) for (const branch of ["yes", "no"]) {
    const child = childValue(node, branch);
    if (child) parents.get(child.currentId).push(node.currentId);
  }
  const deleted = new Set([targetId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const id of [...deleted]) {
      const node = byId.get(id);
      for (const branch of ["yes", "no"]) {
        const child = childValue(node, branch);
        if (child && !deleted.has(child.currentId) && parents.get(child.currentId).every((parentId) => deleted.has(parentId))) {
          deleted.add(child.currentId);
          changed = true;
        }
      }
    }
  }
  let survivors = nodes.filter((node) => !deleted.has(node.currentId)).map((node) => ({
    ...node,
    yesChild: deleted.has(childValue(node, "yes")?.currentId) ? [] : childArray(node, "yes"),
    noChild: deleted.has(childValue(node, "no")?.currentId) ? [] : childArray(node, "no"),
  }));
  const incoming = new Map(survivors.map((node) => [node.currentId, []]));
  for (const node of survivors) for (const branch of ["yes", "no"]) {
    const child = childValue(node, branch);
    if (child) incoming.get(child.currentId).push(node.currentId);
  }
  const temp = graphFromNodes(survivors, rootNode.currentId);
  const publicIds = reachableIds(temp.rootNode);
  survivors = survivors.map((node) => {
    const parentsLeft = incoming.get(node.currentId);
    if (parentsLeft.includes(node.parentId)) return node;
    const promoted = [...parentsLeft].sort((a, b) =>
      Number(publicIds.has(b)) - Number(publicIds.has(a)) || a.localeCompare(b),
    )[0] ?? null;
    return { ...node, parentId: promoted };
  });
  const result = graphFromNodes(survivors, rootNode.currentId);
  return { ...result, deletedNodeIds: deleted };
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
    const nodeData = { ...node };
    delete nodeData.yesChildId;
    delete nodeData.noChildId;
    const yesChild = Array.isArray(node.yesChild)
      ? node.yesChild[0]
      : node.yesChild;
    const noChild = Array.isArray(node.noChild)
      ? node.noChild[0]
      : node.noChild;
    return {
      ...nodeData,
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
      if (child && (child.parentId === node.currentId || !branchByChildId.has(child.currentId))) {
        branchByChildId.set(child.currentId, branch);
      }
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
