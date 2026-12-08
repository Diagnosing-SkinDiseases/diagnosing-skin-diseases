import React from "react";
import { useEffect, useState } from "react";
import { apiGetTree } from "../../apiControllers/treeApiController";
import UTContent from "./UTContent";
import { useParams } from "react-router-dom";
import { buildTreeForest } from "../treeForest";

const UserTreeV2 = ({ existingId, setTreePayload }) => {
  const [existingTree, setExistingTree] = useState(null);
  const [existingTitle, setExistingTitle] = useState("");
  const [existingAboutLink, setExistingAboutLink] = useState("");
  const [existingCoverImage, setExistingCoverImage] = useState("");
  const [dataLoaded, setDataLoaded] = useState(false);
  const [existingMidOffsets, setExistingMidOffsets] = useState([]);

  const { id } = useParams();

  useEffect(() => {
    const url = new URL(window.location.href);
    const isPreviewMode = url.pathname.includes("/admin/trees/preview");
    if (isPreviewMode) {
      const data = sessionStorage.getItem("previewData");
      const parsed = JSON.parse(data);

      setExistingTree(parsed.nodes?.length
        ? buildTreeForest(parsed.nodes).root
        : toListAllChildren(parsed.nodeTree));
      setExistingTitle(parsed.name);
      setExistingAboutLink(parsed.aboutLink);
      setExistingCoverImage(parsed.coverImage);
      setExistingMidOffsets(parsed.existingMidOffsets);
      setDataLoaded(true);
    } else {
      fetchTreeData();
    }
  }, []);

  const fetchTreeData = async () => {
    try {
      const response = await apiGetTree(id);
      // setTreeData(response.data);
      const data = response.data;

      setExistingTree(buildTreeForest(data.nodes).root);
      setExistingTitle(data.name);
      setExistingAboutLink(data.aboutLink);
      setExistingCoverImage(data.coverImage);
      setDataLoaded(true);
      setExistingMidOffsets(data.existingMidOffsets);
    } catch (error) {
      console.error("Error fetching tree:", error);
    }
  };

  /**
   * Converts a nested tree structure into a flat list of nodes.
   * @param {Object} node - The root node of the tree.
   * @returns {Object} - Returns the root node with all children nested within.
   */
  function toListAllChildren(node) {
    if (!node) {
      return null;
    }

    delete node.yesChildId;
    delete node.noChildId;

    const wrappedNode = {
      ...node,
      yesChild: node.yesChild ? [toListAllChildren(node.yesChild)] : [],
      noChild: node.noChild ? [toListAllChildren(node.noChild)] : [],
    };

    return wrappedNode;
  }

  return (
    dataLoaded && (
      <UTContent
        existingTitle={existingTitle}
        existingTree={existingTree}
        existingAboutLink={existingAboutLink}
        existingCoverImage={existingCoverImage}
        existingMidOffsets={existingMidOffsets}
        setTreePayload={setTreePayload}
      />
    )
  );
};

export default UserTreeV2;
