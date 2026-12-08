import AdminCreateTree from "./AdminCreateTree/AdminCreateTree";
import React from "react";
import { useEffect, useState } from "react";
import { apiGetTree } from "../../../apiControllers/treeApiController";
import { buildTreeForest } from "../../treeForest";

/**
 * Tree component renders the tree creation form for creating or editing a decision tree.
 * @param {Object} props - The props object containing properties passed to the component.
 * @param {string} props.existingId - The ID of the existing tree to edit, if applicable.
 * @param {Function} props.setTreePayload - Function to set the payload of the tree.
 * @returns {JSX.Element} - Returns the JSX element for the Tree component.
 */
const Tree = ({ existingId, setTreePayload }) => {
  const [existingTree, setExistingTree] = useState(null);
  const [detachedTrees, setDetachedTrees] = useState([]);
  const [existingTitle, setExistingTitle] = useState("");
  const [existingAboutLink, setExistingAboutLink] = useState("");
  const [existingCoverImage, setExistingCoverImage] = useState("");
  const [existingMidOffsets, setExistingMidOffsets] = useState([]);
  const [dataLoaded, setDataLoaded] = useState(false);

  /**
   * Renders the appropriate content based on the existence of an existing tree.
   * @returns {JSX.Element} - Returns the JSX element for the tree creation form.
   */
  const renderContent = () => {
    if (existingId) {
      return (
        dataLoaded && (
          <AdminCreateTree
            existingTitle={existingTitle}
            existingTree={existingTree}
            detachedTrees={detachedTrees}
            existingAboutLink={existingAboutLink}
            existingCoverImage={existingCoverImage}
            setTreePayload={setTreePayload}
            existingMidOffsets={existingMidOffsets}
            setExistingMidOffsets={setExistingMidOffsets}
          />
        )
      );
    } else {
      return (
        <AdminCreateTree
          existingTitle={""}
          existingTree={null}
          detachedTrees={[]}
          existingAboutLink={existingAboutLink}
          existingCoverImage={existingCoverImage}
          setTreePayload={setTreePayload}
          existingMidOffsets={existingMidOffsets}
          setExistingMidOffsets={setExistingMidOffsets}
        ></AdminCreateTree>
      );
    }
  };

  /**
   * useEffect hook to fetch the tree data from the API.
   */
  useEffect(() => {
    let cancelled = false;
    setDataLoaded(!existingId);
    /**
     * Fetches the tree data from the API.
     */
    const getTree = async () => {
      if (existingId) {
        apiGetTree(existingId)
          .then((res) => {
            if (cancelled) return;
            const forest = buildTreeForest(res.data.nodes);
            setExistingTree(forest.root);
            setDetachedTrees(forest.detachedRoots);
            setExistingTitle(res.data.name);
            setExistingAboutLink(res.data.aboutLink);
            setExistingCoverImage(res.data.coverImage);
            setDataLoaded(true);
            setExistingMidOffsets(res.data.existingMidOffsets);
          })
          .catch((err) => {
            if (!cancelled) console.error("err", err);
          });
      }
    };

    getTree();
    return () => { cancelled = true; };
  }, [existingId]);

  return renderContent();
};

export default Tree;
