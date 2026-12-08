import React, { useCallback, useEffect, useState } from "react";
import {
  ReactFlow,
  MiniMap,
  Controls,
  Background,
  useNodesState,
  useEdgesState,
  useReactFlow,
  ReactFlowProvider,
  Panel,
} from "@xyflow/react";

import "@xyflow/react/dist/style.css";
import "../../../../CSS/UserTreeV2.css";

import QuestionInput from "./FlowComponents/QuestionInput";
import DetailedEdge from "./FlowComponents/DetailedEdge";
import HeightControls from "./FlowComponents/HeightControls";
import LengthControls from "./FlowComponents/LengthControls";
import AngleControls from "./FlowComponents/AngleControls";
import {
  attachDetachedSubtree,
  buildAdminFlowGraph,
  detachSubtreeFromForest,
  getForestNodes,
  reconcileFlowNodes,
  reconcileFlowEdges,
  removeFlowEdgeById,
} from "../../../../treeForest";

const nodeTypes = { questionInput: QuestionInput };

const getNodeId = () => `randomnode_${+new Date()}`;

const flowKey = "example-flow";

const DEFAULT_NEW_NODE_HEIGHT = 350;
const DEFAULT_NEW_NODE_X_OFFSET = 200;

const findNodeInForest = (rootNode, targetNodeId, detachedRoots = []) => {
  const find = (node) => {
    if (node === undefined || node === null) {
      return undefined;
    }

    if (node.currentId === targetNodeId) {
      return node;
    }

    const noResult = find(node.noChild?.[0]);
    const yesResult = find(node.yesChild?.[0]);

    return noResult || yesResult;
  };

  return find(rootNode) || detachedRoots.map(find).find(Boolean);
};

const NodeFlow = ({
  rootNode,
  setRootNode,
  setForest,
  detachedTrees,
  existingMidOffsets,
  setExistingMidOffsets,
}) => {
  return (
    <div
      style={{
        width: "100%",
        height: "80vh",
        backgroundColor: "white",
        border: "1px solid black",
      }}
    >
      <ReactFlowProvider>
        <NodeFlowInstance
          rootNode={rootNode}
          setRootNode={setRootNode}
          setForest={setForest}
          detachedTrees={detachedTrees}
          existingMidOffsets={existingMidOffsets}
          setExistingMidOffsets={setExistingMidOffsets}
        />
      </ReactFlowProvider>
    </div>
  );
};

const NodeFlowInstance = ({
  rootNode,
  setRootNode,
  setForest,
  detachedTrees = [],
  existingMidOffsets,
  setExistingMidOffsets,
}) => {
  /*
   * ============================================================
   * EDITOR STATE
   * ============================================================
   */

  const [initialGraph] = useState(() =>
    buildAdminFlowGraph(rootNode, detachedTrees, existingMidOffsets),
  );
  const [nodes, setNodes, onNodesChange] = useNodesState(initialGraph.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(initialGraph.edges);
  const [idCounter, setIdCounter] = useState(initialGraph.idCounter);

  const findTreeNodeById = (_rootNode, targetNodeId) =>
    findNodeInForest(rootNode, targetNodeId, detachedTrees);

  const [selectedNode, setSelectedNode] = useState(
    findTreeNodeById(rootNode, rootNode?.currentId),
  );

  const [canvasKey, setCanvasKey] = useState(0);

  const forceReRender = () => {
    setCanvasKey((prevKey) => prevKey + 1);
  };

  const [maxTreeHeight, setMaxTreeHeight] = useState(0);
  const [savedXOffset, setSavedXOffset] = useState(0);
  const [rfInstance, setRfInstance] = useState(null);

  const { setViewport } = useReactFlow();

  /*
   * ============================================================
   * LINK BUILDER
   * ============================================================
   */

  const [showLinkBuilder, setShowLinkBuilder] = useState(false);
  const [linkText, setLinkText] = useState("");
  const [linkHref, setLinkHref] = useState("");

  const generatedLink = `<br/><a href="${linkHref}" target="_blank" rel="noopener noreferrer">${linkText}</a>`;

  /*
   * ============================================================
   * INITIAL TREE LOADING
   * ============================================================
   */

  useEffect(() => {
    setNodes((current) => reconcileFlowNodes(current, rootNode, detachedTrees));
  }, [rootNode, detachedTrees]);

  useEffect(() => {
    setEdges((current) => reconcileFlowEdges(current, rootNode, detachedTrees));
  }, [rootNode, detachedTrees]);

  function findEdgeByNodes(edges, currentNodeId, parentNodeId) {
    return (
      edges.find(
        (edge) => edge.source === parentNodeId && edge.target === currentNodeId,
      ) || null
    );
  }

  const forceNodesReRender = () => {
    setRootNode((prevRootNode) => ({
      ...prevRootNode,
      data: {
        ...prevRootNode?.data,
        _forceUpdate: Math.random(),
      },
    }));
  };

  useEffect(() => {
    if (selectedNode) {
      forceReRender();
      forceNodesReRender();
    }
  }, [selectedNode]);

  /*
   * ============================================================
   * MIDPOINT OFFSET DATA
   * ============================================================
   */

  const findMidOffset = (edgeId) => {
    const match = existingMidOffsets?.find((e) => e.edgeId === edgeId);

    return match?.midOffset || { x: 0, y: 0 };
  };

  const extractMidOffsets = (edges) => {
    return edges
      .filter((edge) => edge.data?.midOffset)
      .map((edge) => ({
        edgeId: edge.id,
        midOffset: edge.data.midOffset,
      }));
  };

  useEffect(() => {
    if (typeof existingMidOffsets === "undefined") {
      return;
    }

    setExistingMidOffsets(extractMidOffsets(edges));
  }, [edges]);

  useEffect(() => {}, [existingMidOffsets]);

  /*
   * ============================================================
   * TREE UTILITIES
   * ============================================================
   */

  function flattenTree(tree) {
    return getForestNodes(tree, tree === rootNode ? detachedTrees : []);
  }

  const generateNodeId = () => {
    setIdCounter((prevVal) => prevVal + 1);
    return `node${idCounter + 1}`;
  };

  function generateNode(content) {
    const newId = generateNodeId();

    const newNode = {
      currentId: newId,
      content: content,
      parentId: null,
      noChild: [],
      yesChild: [],
      xPos: 0,
      yPos: 0,
    };

    return newNode;
  }

  const updateNodeContent = (nodeIdToUpdate, newContent) => {
    const update = (node) => {
      if (!node) return node;
      return {
        ...node,
        content: node.currentId === nodeIdToUpdate ? newContent : node.content,
        noChild: (node.noChild || []).map(update),
        yesChild: (node.yesChild || []).map(update),
      };
    };
    const nextForest = {
      rootNode: update(rootNode),
      detachedTrees: detachedTrees.map(update),
    };
    setForest(nextForest);
    if (selectedNode?.currentId === nodeIdToUpdate) {
      setSelectedNode(findNodeInForest(nextForest.rootNode, nodeIdToUpdate, nextForest.detachedTrees));
    }
  };

  /*
   * ============================================================
   * MULTI-SELECTION
   * ============================================================
   */

  const [multiSelectOn, setMultiSelectOn] = useState(false);

  const [multiSelectList, setMultiSelectList] = useState([]);

  const selectedIncomingEdges = selectedNode
    ? edges.filter((edge) => edge.target === selectedNode.currentId)
    : [];
  const incomingEdge =
    selectedNode &&
    selectedNode.currentId !== rootNode?.currentId &&
    !multiSelectOn &&
    multiSelectList.length === 0 &&
    selectedIncomingEdges.length === 1 &&
    selectedIncomingEdges[0].source === selectedNode.parentId
      ? selectedIncomingEdges[0]
      : null;

  const resetSelectedArrowBend = () => {
    if (!incomingEdge) return;

    setEdges((currentEdges) =>
      currentEdges.map((edge) =>
        edge.id === incomingEdge.id &&
        edge.source === incomingEdge.source &&
        edge.target === selectedNode.currentId
          ? {
              ...edge,
              data: {
                ...edge.data,
                midOffset: { x: 0, y: 0 },
              },
            }
          : edge,
      ),
    );
  };

  const removeSelectedIncomingArrow = () => {
    if (!incomingEdge || selectedNode.currentId === rootNode?.currentId) return;
    const currentSelectedNode = findTreeNodeById(rootNode, selectedNode.currentId);
    if (!currentSelectedNode) return;
    const transition = detachSubtreeFromForest(rootNode, detachedTrees, selectedNode.currentId);
    if (!transition.changed) return;
    const detachedNode = findNodeInForest(
      transition.rootNode,
      selectedNode.currentId,
      transition.detachedTrees,
    );
    setForest({
      rootNode: transition.rootNode,
      detachedTrees: transition.detachedTrees,
    });
    setEdges((current) => removeFlowEdgeById(current, incomingEdge.id));
    setExistingMidOffsets((current) =>
      (current || []).filter((item) => item.edgeId !== incomingEdge.id),
    );
    setNodes((current) => current.map((node) => node.id === selectedNode.currentId
      ? { ...node, data: { ...node.data, nodeType: "detached" } }
      : node));
    setSelectedNode(detachedNode);
  };

  const toggleMultiSelect = () => {
    setMultiSelectOn((prevState) => {
      if (!multiSelectOn) {
        setSelectedNode(null);
      } else {
        setSelectedNode(findTreeNodeById(rootNode, rootNode?.currentId));

        setMultiSelectList([]);
      }

      return !prevState;
    });

    forceReRender();
    forceNodesReRender();
  };

  /*
   * ============================================================
   * INJECT EDITOR DATA INTO NODES
   * ============================================================
   */

  const loadedNodes = nodes.map((node) => ({
    ...node,
    data: {
      ...node.data,
      allNodes: nodes,
      setAllNodes: setNodes,
      maxTreeHeight,
      setMaxTreeHeight,
      savedXOffset,
      setSavedXOffset,
      rootNode,
      detachedTrees,
      generateNode,
      generateNodeId,
      updateNodeContent,
      setRootNode,
      setEdges,
      edges,
      flattenTree,
      selectedNode,
      setSelectedNode,
      forceReRender,
      forceNodesReRender,
      multiSelectOn,
      setMultiSelectOn,
      multiSelectList,
      setMultiSelectList,
    },
  }));

  /*
   * ============================================================
   * TREE RELATIONSHIP OPERATIONS
   * ============================================================
   */

  const addYesChild = (targetNodeId, nodeToInsert) => {
    let inserted = false;
    const add = (node) => {
      if (!node) return node;
      if (node.currentId === targetNodeId && !(node.yesChild || []).length) {
        inserted = true;
        return { ...node, yesChild: [{ ...nodeToInsert, parentId: node.currentId }] };
      }
      return {
        ...node,
        noChild: (node.noChild || []).map(add),
        yesChild: (node.yesChild || []).map(add),
      };
    };
    const nextRoot = add(rootNode);
    const nextDetached = detachedTrees.map(add);
    if (!inserted) return;
    setForest({ rootNode: nextRoot, detachedTrees: nextDetached });
    const selected = selectedNode && findNodeInForest(nextRoot, selectedNode.currentId, nextDetached);
    if (selected) setSelectedNode(selected);
  };

  const addNoChild = (targetNodeId, nodeToInsert) => {
    let inserted = false;
    const add = (node) => {
      if (!node) return node;
      if (node.currentId === targetNodeId && !(node.noChild || []).length) {
        inserted = true;
        return { ...node, noChild: [{ ...nodeToInsert, parentId: node.currentId }] };
      }
      return {
        ...node,
        noChild: (node.noChild || []).map(add),
        yesChild: (node.yesChild || []).map(add),
      };
    };
    const nextRoot = add(rootNode);
    const nextDetached = detachedTrees.map(add);
    if (!inserted) return;
    setForest({ rootNode: nextRoot, detachedTrees: nextDetached });
    const selected = selectedNode && findNodeInForest(nextRoot, selectedNode.currentId, nextDetached);
    if (selected) setSelectedNode(selected);
  };

  /*
   * ============================================================
   * MANUAL CONNECTION CREATION
   * ============================================================
   */

  const onConnect = useCallback(
    (params) => {
      const source = findNodeInForest(rootNode, params.source, detachedTrees);
      const target = findNodeInForest(rootNode, params.target, detachedTrees);
      const handle = params.sourceHandle;
      if (
        !source ||
        !target ||
        source.currentId === target.currentId ||
        target.currentId === rootNode?.currentId ||
        target.parentId != null ||
        !["yes", "no"].includes(handle) ||
        edges.some((edge) => edge.target === target.currentId) ||
        edges.some((edge) => edge.source === source.currentId && edge.sourceHandle === handle) ||
        edges.some((edge) => edge.id === `edge_${source.currentId}_${target.currentId}`) ||
        (handle === "yes" ? source.yesChild?.length : source.noChild?.length)
      ) return;

      const nextForest = attachDetachedSubtree(
        rootNode,
        detachedTrees,
        source.currentId,
        target.currentId,
        handle,
      );
      if (!nextForest) return;
      setForest(nextForest);
      setNodes((current) => current.map((node) => node.id === target.currentId
        ? { ...node, data: { ...node.data, nodeType: handle } }
        : node));
      setSelectedNode(findNodeInForest(nextForest.rootNode, target.currentId, nextForest.detachedTrees));
      setEdges((current) => current.concat({
        id: `edge_${source.currentId}_${target.currentId}`,
        source: source.currentId,
        target: target.currentId,
        sourceHandle: handle,
        className: handle === "no" ? "ut-tree-flow-no-edge" : "ut-tree-flow-yes-edge",
        type: "detailed",
        data: { sourceHandle: handle, admin: true, midOffset: { x: 0, y: 0 } },
        selectable: false,
      }));
      setExistingMidOffsets((current) =>
        (current || []).filter((item) => item.edgeId !== `edge_${source.currentId}_${target.currentId}`),
      );
    },
    [rootNode, detachedTrees, edges, setForest, setNodes, setSelectedNode, setEdges, setExistingMidOffsets],
  );

  const isValidConnection = useCallback((params) => {
    const source = findNodeInForest(rootNode, params.source, detachedTrees);
    const target = findNodeInForest(rootNode, params.target, detachedTrees);
    const handle = params.sourceHandle;
    if (!source || !target || source.currentId === target.currentId || target.currentId === rootNode?.currentId || target.parentId != null || !["yes", "no"].includes(handle)) return false;
    if (edges.some((edge) => edge.target === target.currentId || (edge.source === source.currentId && edge.sourceHandle === handle) || edge.id === `edge_${source.currentId}_${target.currentId}`)) return false;
    return !!attachDetachedSubtree(rootNode, detachedTrees, source.currentId, target.currentId, handle);
  }, [rootNode, detachedTrees, edges]);

  /*
   * ============================================================
   * NODE DELETION
   * ============================================================
   */

  const deleteChild = () => {
    if (!selectedNode || selectedNode.currentId === rootNode?.currentId) return;
    const deletedNodeIds = new Set();

    const collectDeletedNodeIds = (node) => {
      if (!node) {
        return;
      }

      deletedNodeIds.add(node.currentId);
      (node.noChild || []).forEach(collectDeletedNodeIds);
      (node.yesChild || []).forEach(collectDeletedNodeIds);
    };

    collectDeletedNodeIds(findTreeNodeById(rootNode, selectedNode.currentId));

    const deleteNodeRecursively = (node) => {
      if (node.currentId === selectedNode.currentId) {
        return null;
      }

      const updatedNoChild = (node.noChild || []).map(deleteNodeRecursively);

      const updatedYesChild = (node.yesChild || []).map(deleteNodeRecursively);

      return {
        ...node,
        noChild: updatedNoChild.filter(Boolean),
        yesChild: updatedYesChild.filter(Boolean),
      };
    };

    const updatedRootNode = deleteNodeRecursively(rootNode);
    const updatedDetached = detachedTrees
      .map(deleteNodeRecursively)
      .filter(Boolean);

    setNodes((nds) => nds.filter((node) => !deletedNodeIds.has(node.id)));
    setEdges((eds) =>
      eds.filter(
        (edge) =>
          !deletedNodeIds.has(edge.source) && !deletedNodeIds.has(edge.target),
      ),
    );
    setForest({ rootNode: updatedRootNode, detachedTrees: updatedDetached });
    const deletedEdgeIds = new Set(edges
      .filter((edge) => deletedNodeIds.has(edge.source) || deletedNodeIds.has(edge.target))
      .map((edge) => edge.id));
    setExistingMidOffsets((current) => (current || []).filter((item) => !deletedEdgeIds.has(item.edgeId)));
  };

  const onDeleteNode = () => {
    if (!selectedNode || selectedNode.currentId === rootNode?.currentId) return;
    deleteChild();
    setSelectedNode(null);
  };

  /*
   * ============================================================
   * NODE CREATION
   * ============================================================
   */

  const addNewNode = (newNodeType) => {
    const newNode = {
      id: generateNodeId(),
      data: {
        getNodeId,
        setAllNodes: setNodes,
        savedXOffset,
        setSavedXOffset,
        rootNode,
        generateNodeId,
        updateNodeContent,
        setRootNode,
        generateNode,
        nodeType: newNodeType === "no" ? "no" : "yes",
      },
      type: "questionInput",
      position: {
        x:
          newNodeType === "no"
            ? selectedNode.xPos - (DEFAULT_NEW_NODE_X_OFFSET + savedXOffset)
            : selectedNode.xPos + (DEFAULT_NEW_NODE_X_OFFSET + savedXOffset),
        y: selectedNode.yPos + DEFAULT_NEW_NODE_HEIGHT,
      },
    };

    setNodes((nds) => nds.concat(newNode));

    let edgeId = `edge_${selectedNode.currentId}_${newNode.id}`;

    const newEdge = {
      id: edgeId,
      source: selectedNode.currentId,
      target: newNode.id,
      sourceHandle: newNodeType,
      className:
        newNodeType === "no" ? "ut-tree-flow-no-edge" : "ut-tree-flow-yes-edge",
      type: "detailed",
      data: {
        sourceHandle: newNodeType,
        admin: true,
        midOffset: findMidOffset(edgeId),
        setExistingMidOffsets: setExistingMidOffsets,
      },
      selectable: false,
    };

    setEdges((eds) => eds.concat(newEdge));
  };

  const onAddYesNode = () => {
    addNewNode("yes");
  };

  const onAddNoNode = () => {
    addNewNode("no");
  };

  const onAddNode = (nodeType) => {
    let newNode = generateNode();
    let targetNodeId = selectedNode.currentId;

    let addType = nodeType;

    newNode.parentId = targetNodeId;

    newNode.yPos = selectedNode.yPos + DEFAULT_NEW_NODE_HEIGHT;

    if (addType === "yes") {
      newNode.xPos =
        selectedNode.xPos + (DEFAULT_NEW_NODE_X_OFFSET + savedXOffset);

      addYesChild(targetNodeId, newNode);

      onAddYesNode();
    } else {
      newNode.xPos =
        selectedNode.xPos - (DEFAULT_NEW_NODE_X_OFFSET + savedXOffset);

      addNoChild(targetNodeId, newNode);

      onAddNoNode();
    }
  };

  const addYesChildToSelectedNode = () => {
    onAddNode("yes");
  };

  const AddNoChildToSelectedNode = () => {
    onAddNode("no");
  };

  /*
   * ============================================================
   * NODE DRAGGING AND POSITION UPDATES
   * ============================================================
   */

  const [initialY, setInitialY] = useState(null);

  const [lockedY, setLockedY] = useState(false);

  const handleNodeDragStart = (event, node) => {
    setInitialY(node.position.y);
  };

  const handleNodeDrag = (event, node) => {
    if (lockedY) {
      setNodes((nds) =>
        nds.map((n) =>
          n.id === node.id
            ? {
                ...n,
                position: {
                  x: node.position.x,
                  y: initialY,
                },
              }
            : n,
        ),
      );
    } else {
      setNodes((nds) =>
        nds.map((n) =>
          n.id === node.id
            ? {
                ...n,
                position: {
                  x: node.position.x,
                  y: node.position.y,
                },
              }
            : n,
        ),
      );
    }
  };

  const updateNodePosition = (nodeIdToUpdate, newPos) => {
    const updatePositionRecursively = (node) => {
      if (!node) return node;
      if (node.currentId === nodeIdToUpdate) {
        if (lockedY) {
          newPos.y = initialY;
        }

        return {
          ...node,
          xPos: newPos.x,
          yPos: newPos.y,
        };
      }

      const updatedNoChild = (node.noChild || []).map(updatePositionRecursively);

      const updatedYesChild = (node.yesChild || []).map(updatePositionRecursively);

      return {
        ...node,
        noChild: updatedNoChild,
        yesChild: updatedYesChild,
      };
    };

    const nextRoot = updatePositionRecursively(rootNode);
    const nextDetached = detachedTrees.map(updatePositionRecursively);
    setForest({ rootNode: nextRoot, detachedTrees: nextDetached });
    if (selectedNode?.currentId === nodeIdToUpdate) {
      setSelectedNode(findNodeInForest(nextRoot, nodeIdToUpdate, nextDetached));
    }
  };

  const handleNodeDragStop = (event, node) => {
    updateNodePosition(node.id, node.position);
  };

  /*
   * ============================================================
   * DEDUPLICATION
   * ============================================================
   */

  const deduplicateNodes = (nodes) => {
    const seen = new Set();

    return nodes.filter((node) => {
      if (seen.has(node.id)) {
        return false;
      }

      seen.add(node.id);
      return true;
    });
  };

  const deduplicateEdges = (edges) => {
    const seen = new Set();

    return edges.filter((edge) => {
      if (seen.has(edge.id)) {
        return false;
      }

      seen.add(edge.id);
      return true;
    });
  };

  useEffect(() => {
    setEdges((prevEdges) => deduplicateEdges(prevEdges));

    setNodes((prevNodes) => deduplicateNodes(prevNodes));
  }, []);


  /*
   * ============================================================
   * REACT FLOW RENDERING
   * ============================================================
   *
   * The Admin Editor now uses its own local
   * DetailedEdge wrapper.
   *
   * Edges remain behind nodes.
   */

  return (
    <ReactFlow
      className="admin-tree-editor-flow"
      nodes={loadedNodes}
      edges={edges}
      edgeTypes={{
        detailed: DetailedEdge,
      }}
      onNodesChange={onNodesChange}
      onEdgesChange={onEdgesChange}
      onConnect={onConnect}
      isValidConnection={isValidConnection}
      onInit={setRfInstance}
      fitView
      fitViewOptions={{
        padding: 0.1,
      }}
      nodeTypes={nodeTypes}
      minZoom={0.05}
      deleteKeyCode={"Disabled"}
      onNodeDragStop={handleNodeDragStop}
      onNodeDragStart={handleNodeDragStart}
      onNodeDrag={handleNodeDrag}
      elevateEdgesOnSelect={false}
      elevateNodesOnSelect={false}
      proOptions={{
        hideAttribution: true,
      }}
    >
      {/*
       * Keep all editor edges below nodes.
       * These rules are scoped to this editor.
       */}
      <style>
        {`
          .admin-tree-editor-flow .react-flow__edges {
            z-index: 0 !important;
          }

          .admin-tree-editor-flow .react-flow__nodes {
            z-index: 1 !important;
          }

          .admin-tree-editor-flow .react-flow__edge {
            z-index: 0 !important;
          }
        `}
      </style>

      <Panel position="top-right">
        <div
          style={{
            backgroundColor: "lightgrey",
            border: "1px solid black",
            padding: "10px",
            borderRadius: "8px",
          }}
        >
          <button
            className="tree-flow-panel-btn"
            onClick={AddNoChildToSelectedNode}
            disabled={!selectedNode || selectedNode.noChild.length !== 0}
          >
            Add No
          </button>

          <button
            className="tree-flow-panel-btn"
            onClick={addYesChildToSelectedNode}
            disabled={!selectedNode || selectedNode.yesChild.length !== 0}
          >
            Add Yes
          </button>

          <button
            className="tree-flow-panel-btn"
            onClick={onDeleteNode}
            disabled={!selectedNode || selectedNode.currentId === rootNode?.currentId}
          >
            Delete
          </button>

          <HeightControls
            initialY={initialY}
            setInitialY={setInitialY}
            lockedY={lockedY}
            setLockedY={setLockedY}
            selectedNode={selectedNode}
            findTreeNodeById={findTreeNodeById}
            rootNode={rootNode}
            setRootNode={setRootNode}
            nodes={nodes}
            setNodes={setNodes}
            multiSelectOn={multiSelectOn}
            multiSelectList={multiSelectList}
          />

          <LengthControls
            selectedNode={selectedNode}
            rootNode={rootNode}
            findTreeNodeById={findTreeNodeById}
            setRootNode={setRootNode}
            setNodes={setNodes}
            multiSelectOn={multiSelectOn}
            multiSelectList={multiSelectList}
          />

          <AngleControls
            selectedNode={selectedNode}
            rootNode={rootNode}
            findTreeNodeById={findTreeNodeById}
            setRootNode={setRootNode}
            setNodes={setNodes}
            multiSelectOn={multiSelectOn}
            multiSelectList={multiSelectList}
          />

          <button
            type="button"
            className="tree-flow-panel-btn"
            onClick={resetSelectedArrowBend}
            disabled={!incomingEdge}
            title="Reset the connection arrow to its default bend."
          >
            Reset Arrow Bend
          </button>

          <button
            type="button"
            className="tree-flow-panel-btn tree-flow-detach-btn"
            onClick={removeSelectedIncomingArrow}
            disabled={!incomingEdge || multiSelectOn}
            title="Remove the incoming connection while keeping this node and its descendants."
          >
            Remove Incoming Arrow
          </button>

          <button
            className={
              multiSelectOn
                ? "tree-flow-panel-btn-locked"
                : "tree-flow-panel-btn"
            }
            onClick={toggleMultiSelect}
          >
            Multi Select
          </button>

          <button
            className="tree-flow-panel-btn"
            onClick={() => setShowLinkBuilder(!showLinkBuilder)}
          >
            {showLinkBuilder ? "Hide Link Builder" : "Add Link"}
          </button>

          {showLinkBuilder && (
            <div
              style={{
                marginTop: "1em",
                display: "flex",
                flexDirection: "column",
              }}
            >
              <input
                type="text"
                placeholder="Text to display"
                value={linkText}
                onChange={(e) => setLinkText(e.target.value)}
                style={{
                  marginBottom: "0.5em",
                }}
              />

              <input
                type="text"
                placeholder="Target URL"
                value={linkHref}
                onChange={(e) => setLinkHref(e.target.value)}
                style={{
                  marginBottom: "0.5em",
                }}
              />

              <textarea
                className="tree-flow-link-output"
                placeholder="Generated Link"
                readOnly
                value={linkText && linkHref ? generatedLink : ""}
                rows={1}
                style={{
                  resize: "none",
                }}
                onClick={(e) => {
                  e.preventDefault();
                  e.target.select();

                  navigator.clipboard
                    .writeText(e.target.value)
                    .then(() => {})
                    .catch((err) => {
                      console.error("Failed to copy: ", err);
                    });

                  e.target.blur();
                }}
              />
            </div>
          )}
        </div>
      </Panel>

      <Controls />
      <MiniMap />
      <Background variant="dots" gap={12} size={1} />
    </ReactFlow>
  );
};

export default NodeFlow;
