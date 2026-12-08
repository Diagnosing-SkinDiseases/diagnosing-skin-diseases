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
  const recordById = new Map();
  const active = new Set();
  const getChild = (value, nodeId, branch) => {
    if (Array.isArray(value)) {
      if (value.length > 1) throw new Error(`Node ${nodeId} has more than one ${branch} destination`);
      return value[0] || null;
    }
    return value || null;
  };
  const visit = (node) => {
    if (!node) return;
    if (!node.currentId) throw new Error("Invalid or duplicate node ID: (missing)");
    if (active.has(node.currentId)) throw new Error(`Directed cycle detected at ${node.currentId}`);
    const yes = getChild(node.yesChild, node.currentId, "Yes");
    const no = getChild(node.noChild, node.currentId, "No");
    const row = {
      currentId: node.currentId,
      parentId: node.parentId ?? null,
      content: node.content,
      xPos: node.xPos,
      yPos: node.yPos,
      yesChildId: yes?.currentId || null,
      noChildId: no?.currentId || null,
    };
    const existing = recordById.get(node.currentId);
    if (existing) {
      if (JSON.stringify(existing) !== JSON.stringify(row)) {
        throw new Error(`Conflicting duplicate node record: ${node.currentId}`);
      }
      active.add(node.currentId);
      visit(yes);
      visit(no);
      active.delete(node.currentId);
      return;
    }
    recordById.set(node.currentId, row);
    rows.push(row);
    active.add(node.currentId);
    visit(yes);
    visit(no);
    active.delete(node.currentId);
  };
  if (!canonicalRoot) throw new Error("A canonical root node is required");
  visit(canonicalRoot);
  for (const detachedRoot of detachedRoots) {
    if (detachedRoot?.parentId != null) {
      throw new Error(`Detached root ${detachedRoot.currentId} must have no parent`);
    }
    visit(detachedRoot);
  }

  const rowsById = new Map(rows.map((node) => [node.currentId, node]));
  const incoming = new Map(rows.map((node) => [node.currentId, []]));
  for (const node of rows) {
    if (node.yesChildId && node.yesChildId === node.noChildId) {
      throw new Error(`Duplicate Yes/No connection from ${node.currentId}`);
    }
    for (const childId of [node.yesChildId, node.noChildId].filter(Boolean)) {
      const child = rowsById.get(childId);
      if (!child) {
        throw new Error(`Invalid child relationship from ${node.currentId} to ${childId}`);
      }
      incoming.get(childId).push(node.currentId);
    }
  }
  for (const node of rows) {
    const parents = incoming.get(node.currentId);
    if (node.currentId === canonicalRoot.currentId && parents.length) {
      throw new Error("The canonical root cannot have an incoming connection");
    }
    if (parents.length === 0 && node.parentId != null) {
      throw new Error(`Node ${node.currentId} has a primary parent but no incoming connection`);
    }
    if (parents.length > 0 && !parents.includes(node.parentId)) {
      throw new Error(`Invalid primary parent reference for node ${node.currentId}`);
    }
  }

  const activeIds = new Set();
  const completeIds = new Set();
  const checkCycle = (id) => {
    if (activeIds.has(id)) throw new Error(`Directed cycle detected at ${id}`);
    if (completeIds.has(id)) return;
    activeIds.add(id);
    const node = rowsById.get(id);
    if (node.yesChildId) checkCycle(node.yesChildId);
    if (node.noChildId) checkCycle(node.noChildId);
    activeIds.delete(id);
    completeIds.add(id);
  };
  rows.forEach((node) => checkCycle(node.currentId));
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
