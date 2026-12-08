import "bootstrap/dist/css/bootstrap.min.css";
import React from "react";
import "./styles/AdminCreateTrees.css";
import { useState, useEffect, useCallback } from "react";
import EditTreeTitle from "./EditTreeTitle";
import NodeFlow from "./NodeFlow/NodeFlow";
import ArticleCover from "./ArticleCover";
import AboutLink from "./AboutLink";
import { getForestNodes, serializeEditorForest, updateForestNode } from "../../../treeForest";

/**
 * AdminCreateTree component allows creating or editing a decision tree in the admin panel.
 * @param {Object} props - The props object containing properties passed to the component.
 * @param {Object|null} props.existingTree - The existing tree data (null if creating a new tree).
 * @param {string} props.existingTitle - The existing title of the tree.
 * @param {string} props.existingCoverImage - The existing cover image URL of the tree.
 * @param {string} props.existingAboutLink - The existing about link of the tree.
 * @param {Function} props.setTreePayload - Function to set the tree payload.
 * @returns {JSX.Element} - Returns the JSX element for the AdminCreateTree component.
 */
const AdminCreateTree = ({
  existingTree,
  detachedTrees: initialDetachedTrees = [],
  existingTitle,
  existingCoverImage,
  existingAboutLink,
  existingMidOffsets,
  setExistingMidOffsets,
  setTreePayload,
}) => {
  // Title state
  const [title, setTitle] = useState(existingTitle !== "" ? existingTitle : "");

  // Node State
  const [forest, setForest] = useState(() => ({
    rootNode: existingTree ?? {
      currentId: "node0",
      content: "",
      parentId: null,
      noChild: [],
      yesChild: [],
      xPos: 0,
      yPos: 0,
    },
    detachedTrees: initialDetachedTrees,
  }));
  const { rootNode, detachedTrees } = forest;
  const setRootNode = useCallback((update) => {
    const current = forest;
    const apply = typeof update === "function" ? update : () => update;
    const componentRoots = [current.rootNode, ...current.detachedTrees];
    const updatedRoots = componentRoots.map((root) => apply(root));
    const oldById = new Map(getForestNodes(current.rootNode, current.detachedTrees).map((node) => [node.currentId, node]));
    const updatedById = new Map();
    updatedRoots.forEach((root) => getForestNodes(root, []).forEach((node) => {
      if (!updatedById.has(node.currentId)) updatedById.set(node.currentId, node);
    }));
    let next = current;
    for (const [nodeId, updatedNode] of updatedById) {
      const previous = oldById.get(nodeId);
      if (previous && (previous.content !== updatedNode.content || previous.xPos !== updatedNode.xPos || previous.yPos !== updatedNode.yPos)) {
        next = updateForestNode(next.rootNode, next.detachedTrees, nodeId, (node) => ({
          ...node,
          content: updatedNode.content,
          xPos: updatedNode.xPos,
          yPos: updatedNode.yPos,
        }));
      }
    }
    if (next === current) next = { ...current, rootNode: updatedRoots[0] };
    setForest(next);
  }, [forest]);
  // Image State
  const [coverImage, setCoverImage] = useState(
    existingCoverImage !== "" ? existingCoverImage : ""
  );

  // AboutLink state
  const [aboutLink, setAboutLink] = useState(
    existingAboutLink !== "" ? existingAboutLink : ""
  );

  useEffect(() => {
    const payload = serializeEditorForest({
      rootNode,
      detachedTrees,
      name: title,
      coverImage,
      aboutLink,
      existingMidOffsets,
      status: "published",
    });
    setTreePayload(payload);
  }, [
    title,
    rootNode,
    detachedTrees,
    coverImage,
    aboutLink,
    existingMidOffsets,
    setTreePayload,
  ]);

  return (
    <>
      <div className="content-section">
        <div className="title-section">
          {/* EditTreeTitle component */}
          <EditTreeTitle title={title} setTitle={setTitle}></EditTreeTitle>
          {/* AboutLink component */}
          <AboutLink
            aboutLink={aboutLink}
            setAboutLink={setAboutLink}
          ></AboutLink>
          {/* ArticleCover component */}
          <ArticleCover
            coverImage={coverImage}
            setCoverImage={setCoverImage}
          ></ArticleCover>

          {/* NodeArea component - ARCHIVED FOR REFERENCE*/}
          {/* <NodeArea rootNode={rootNode} setRootNode={setRootNode}></NodeArea> */}

          {/* NodeFlow component - CURRENT VERSION*/}
          <NodeFlow
            rootNode={rootNode}
            setRootNode={setRootNode}
            setForest={setForest}
            detachedTrees={detachedTrees}
            existingMidOffsets={existingMidOffsets}
            setExistingMidOffsets={setExistingMidOffsets}
          ></NodeFlow>
        </div>
      </div>
    </>
  );
};

export default AdminCreateTree;
