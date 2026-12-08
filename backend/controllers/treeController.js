const Tree = require("../models/treeModel");
const Article = require("../models/articleModel");
const mongoose = require("mongoose");
const ObjectId = mongoose.Types.ObjectId;

// Create Tree
const createTree = async (req, res) => {
  let { name, nodeTree, detachedTrees = [], aboutLink, status, coverImage, existingMidOffsets } =
    req.body;

  if (status) {
    status = status.toUpperCase();
  }
  try {
    nodeTree = flattenAndValidateForest(nodeTree, detachedTrees);
    const articleId = extractArticleId(aboutLink);
    const previewText = await extractPreviewText(articleId);

    const tree = await Tree.create({
      name,
      nodes: nodeTree,
      aboutLink,
      status,
      coverImage,
      previewText,
      existingMidOffsets,
    });
    res.status(200).json(tree);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
};

// Read all trees
const getAllTrees = async (req, res) => {
  try {
    const trees = await Tree.find({});
    res.status(200).json(trees);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
};

// Read single tree
const getTree = async (req, res) => {
  const { id } = req.query;
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ error: "Invalid id" });
  }

  const tree = await Tree.findById(id);

  if (!tree) {
    return res.status(404).json({ error: "Tree not found" });
  }
  res.status(200).json(tree);
};

// Update tree
const updateTree = async (req, res) => {
  let { nodeTree, detachedTrees = [], status, aboutLink } = req.body;
  if (status) {
    status = status.toUpperCase();
    req.body.status = status;
  }
  const { id, ...data } = req.body;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ error: "Invalid id" });
  }

  try {
    delete data.detachedTrees;
    if (nodeTree) {
      data.nodes = flattenAndValidateForest(nodeTree, detachedTrees);
      delete data.nodeTree;
    }
    if (aboutLink) {
      const articleId = extractArticleId(aboutLink);
      data.previewText = await extractPreviewText(articleId);
    }
    const tree = await Tree.findOneAndUpdate(
      { _id: ObjectId.createFromHexString(id) },
      { ...data },
      { runValidators: true }
    );
    if (!tree) {
      return res.status(404).json({ error: "Tree not found" });
    }
    res.status(200).json(tree);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
};

// Delete tree
const deleteTree = async (req, res) => {
  const { id } = req.query;
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ error: "Invalid id" });
  }

  const tree = await Tree.findOneAndDelete({
    _id: ObjectId.createFromHexString(id),
  });
  if (!tree) {
    return res.status(404).json({ error: "Tree not found" });
  }
  res.status(200).json(tree);
};

// Helper functions
const flattenAndValidateForest = (canonicalRoot, detachedRoots = []) => {
  const rows = [];
  const seen = new Set();
  const visit = (node, expectedParentId) => {
    if (!node) return;
    if (!node.currentId || seen.has(node.currentId)) {
      throw new Error(`Invalid or duplicate node ID: ${node.currentId || "(missing)"}`);
    }
    if (node.parentId != null && node.parentId !== expectedParentId) {
      throw new Error(`Invalid parent reference for node ${node.currentId}`);
    }
    seen.add(node.currentId);
    const yes = node.yesChild || null;
    const no = node.noChild || null;
    rows.push({
      currentId: node.currentId,
      parentId: expectedParentId,
      content: node.content,
      xPos: node.xPos,
      yPos: node.yPos,
      yesChildId: yes?.currentId || null,
      noChildId: no?.currentId || null,
    });
    visit(yes, node.currentId);
    visit(no, node.currentId);
  };
  if (!canonicalRoot) throw new Error("A canonical root node is required");
  visit(canonicalRoot, null);
  for (const detachedRoot of detachedRoots) {
    if (detachedRoot?.parentId != null) {
      throw new Error(`Detached root ${detachedRoot.currentId} must have no parent`);
    }
    visit(detachedRoot, null);
  }

  const byId = new Map(rows.map((node) => [node.currentId, node]));
  const parentCounts = new Map();
  for (const node of rows) {
    for (const childId of [node.yesChildId, node.noChildId].filter(Boolean)) {
      const child = byId.get(childId);
      if (!child || child.parentId !== node.currentId) {
        throw new Error(`Invalid child relationship from ${node.currentId} to ${childId}`);
      }
      parentCounts.set(childId, (parentCounts.get(childId) || 0) + 1);
    }
  }
  if (rows.some((node) => (parentCounts.get(node.currentId) || 0) > 1)) {
    throw new Error("A node cannot have more than one parent");
  }
  return rows;
};

/**
 * Extracts the article ID from a given URL.
 * @param {string} url - The URL to extract the article ID from.
 * @returns {string} The article ID extracted from the URL.
 */
const extractArticleId = (url) => {
  const parts = url.split("/");
  return parts.pop();
};

/**
 * Extracts a preview text from an article with the given ID.
 * It takes the first content block of type 'PARAGRAPH' and extracts up to
 * 100 characters of its content. If the content is longer than 100 characters,
 * it ensures the preview text ends on a full word by finding the last space and
 * truncating there. If the content is shorter than 100 characters, the full
 * content is returned.
 * @param {string} articleId - The ID of the article to extract the preview
 * text from.
 * @returns {string} The preview text.
 */
const extractPreviewText = async (articleId) => {
  try {
    const article = await Article.findById(articleId);
    if (!article || !article.content || article.content.length === 0) {
      return "";
    }
    // Find the first content block of type 'PARAGRAPH'
    const paragraphBlock = article.content.find(
      (block) => block.type === "PARAGRAPH"
    ).content;
    if (!paragraphBlock) {
      return "";
    }

    // Extract up to 100 characters
    const previewLength = 100;
    let previewText = paragraphBlock.slice(0, previewLength).trimEnd();

    // Ensure it ends on a full word and not in the middle of a word
    if (paragraphBlock.length > previewLength) {
      const lastSpaceIndex = previewText.lastIndexOf(" ");
      if (lastSpaceIndex > 0) {
        previewText = previewText.slice(0, lastSpaceIndex);
      }
      previewText = `${previewText}...`;
    }

    return previewText;
  } catch (error) {
    console.error("Error extracting preview text:", error);
    return "";
  }
};

module.exports = {
  createTree,
  getAllTrees,
  getTree,
  updateTree,
  deleteTree,
  flattenAndValidateForest,
};
