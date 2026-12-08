"use strict";

const byId = (id) => document.getElementById(id);
const setText = (id, value) => { byId(id).textContent = value; };
const historyData = JSON.parse(byId("history").textContent);
const commits = historyData.commits;
const last = commits.length - 1;
const number = new Intl.NumberFormat("en-US");
const date = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
});
const formatDate = (commit) => date.format(commit.time * 1000);
const formatCount = (count) => number.format(count);
const firstFolder = (path) => path.includes("/") ? path.split("/", 1)[0] : "";
const folderName = (folder) => folder ? folder + "/" : "(root)";
const shortId = (commit) => commit.id.slice(0, 8);
const commitSubject = (commit) => commit.subject || "(no subject)";

const palette = [
  ["#cfe795", "#293b24"], ["#82ac8a", "#172b1c"], ["#d9e8c1", "#2c3e2d"],
  ["#ead6a1", "#433a22"], ["#3c6550", "#f3fbef"], ["#bccfc1", "#2a4034"],
  ["#f0cdbb", "#4d332c"], ["#9ab59f", "#23372c"],
];

function node(tag, className, value) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (value !== undefined) element.textContent = value;
  return element;
}

const touchedPaths = new Set();
const contributors = new Set();
const folderColors = new Map();
const activity = commits.map((commit) => {
  const byFolder = new Map();
  let added = 0;
  let removed = 0;
  contributors.add(commit.author);
  for (const file of commit.files) {
    touchedPaths.add(file.path);
    if (file.from) touchedPaths.add(file.from);
    const folder = firstFolder(file.path);
    if (!folderColors.has(folder)) folderColors.set(folder, palette[folderColors.size % palette.length]);
    byFolder.set(folder, (byFolder.get(folder) ?? 0) + 1);
    added += file.added ?? 0;
    removed += file.removed ?? 0;
  }
  return { byFolder, added, removed };
});

document.title = historyData.name + " · Branchframe";
setText("kind", historyData.demo ? "Demo repository" : (historyData.redacted ? "Redacted replay" : "Repository replay"));
setText("repo", historyData.name);
setText("ref", historyData.ref);
setText("total-commits", formatCount(commits.length));
setText("total-authors", formatCount(contributors.size));
setText("total-paths", formatCount(touchedPaths.size));
setText("start-date", formatDate(commits[0]));
setText("end-date", formatDate(commits[last]));
if (historyData.truncated) {
  setText("range-note", "Showing the most recent " + formatCount(commits.length) + " commits in this history.");
  byId("range-note").hidden = false;
}

const barCount = Math.min(72, commits.length);
const buckets = Array.from({ length: barCount }, () => ({ added: 0, removed: 0 }));
const bucketFor = (index) => Math.floor(index * barCount / commits.length);
activity.forEach(({ added, removed }, index) => {
  const bucket = buckets[bucketFor(index)];
  bucket.added += added;
  bucket.removed += removed;
});
const scale = Math.log1p(Math.max(1, ...buckets.map(({ added, removed }) => Math.max(added, removed))));
const bars = buckets.map(({ added, removed }) => {
  const bar = node("div", "bar");
  if (!added && !removed) bar.append(node("i", "marker"));
  for (const [value, className, height] of [[added, "add", 54], [removed, "remove", 35]]) {
    if (!value) continue;
    const segment = node("i", className);
    segment.style.height = Math.max(3, height * Math.log1p(value) / scale) + "%";
    bar.append(segment);
  }
  return bar;
});
byId("bars").append(...bars);
byId("histogram").title = "Click to jump to a commit. Bar heights use a logarithmic scale.";
byId("scrubber").max = last;
byId("scrubber").disabled = last === 0;
byId("play").disabled = last === 0;

const cumulative = new Map();
let current = -1;
let timer = null;
let visibleTiles = [];

function updateTotals(index, direction) {
  for (const [folder, count] of activity[index].byFolder) {
    const total = (cumulative.get(folder) ?? 0) + direction * count;
    if (total) cumulative.set(folder, total);
    else cumulative.delete(folder);
  }
}

function layoutTiles(items, width, height, x = 0, y = 0) {
  if (!items.length) return [];
  if (items.length === 1) return [{ ...items[0], x, y, width, height }];
  const total = items.reduce((sum, item) => sum + item.count, 0);
  let slice = items[0].count;
  let split = 1;
  while (split < items.length - 1 && Math.abs(slice + items[split].count - total / 2) < Math.abs(slice - total / 2)) {
    slice += items[split++].count;
  }
  const fraction = slice / total;
  const [left, right] = [items.slice(0, split), items.slice(split)];
  if (width > height) {
    const offset = width * fraction;
    return layoutTiles(left, offset, height, x, y).concat(layoutTiles(right, width - offset, height, x + offset, y));
  }
  const offset = height * fraction;
  return layoutTiles(left, width, offset, x, y).concat(layoutTiles(right, width, height - offset, x, y + offset));
}

function drawMap() {
  const map = byId("change-map");
  const currentlyChanged = activity[current].byFolder;
  visibleTiles = [...cumulative]
    .sort(([folderA, countA], [folderB, countB]) => countB - countA || folderA.localeCompare(folderB))
    .slice(0, 8)
    .map(([folder, count]) => ({ folder, count, active: currentlyChanged.has(folder) }));
  if (!visibleTiles.length) {
    map.replaceChildren(node("p", "empty-map", "No file changes in this part of the history."));
    setText("map-caption", "");
    return;
  }

  const width = map.clientWidth || 600;
  const height = map.clientHeight || 225;
  const tiles = layoutTiles(visibleTiles, width, height).map((tile) => {
    const holder = node("div", tile.active ? "tile active" : "tile");
    holder.style.left = (100 * tile.x / width) + "%";
    holder.style.top = (100 * tile.y / height) + "%";
    holder.style.width = (100 * tile.width / width) + "%";
    holder.style.height = (100 * tile.height / height) + "%";
    [holder.style.backgroundColor, holder.style.color] = folderColors.get(tile.folder);
    const button = node("button");
    button.type = "button";
    const label = folderName(tile.folder);
    button.setAttribute("aria-label", label + ", " + formatCount(tile.count) + " file changes" + (tile.active ? ", changed this commit" : ""));
    button.title = "Find commits touching " + label;
    button.append(node("span", "tile-name", label), node("span", "tile-count", formatCount(tile.count) + " changes"));
    button.addEventListener("click", () => openSearch(tile.folder));
    holder.append(button);
    return holder;
  });
  map.replaceChildren(...tiles);
  setText("map-caption", (cumulative.size > visibleTiles.length ? "Top 8 of " + formatCount(cumulative.size) + " folders · " : "") + "Select a folder to find its commits.");
}

function showCommit() {
  const commit = commits[current];
  const { added, removed } = activity[current];
  setText("subject", commitSubject(commit));
  setText("commit-date", formatDate(commit));
  setText("commit-id", shortId(commit));
  byId("commit-id").title = commit.id;
  setText("author", commit.author || "Unknown contributor");
  const initials = commit.author.trim().split(/\s+/).slice(0, 2).map((word) => Array.from(word)[0] ?? "").join("");
  setText("avatar", initials.toUpperCase() || "?");
  setText("file-count", formatCount(commit.files.length) + (commit.files.length === 1 ? " file" : " files"));
  setText("lines-added", "+" + formatCount(added));
  setText("lines-removed", "−" + formatCount(removed));
  byId("lines-added").setAttribute("aria-label", formatCount(added) + " lines added");
  byId("lines-removed").setAttribute("aria-label", formatCount(removed) + " lines removed");
  const rows = commit.files.slice(0, 300).map((file) => {
    const row = node("li");
    const path = file.from ? file.from + " → " + file.path : file.path;
    const stats = node("span", "file-stats");
    if (file.added === null) stats.textContent = "Binary";
    else stats.append(node("span", "positive", "+" + formatCount(file.added)),
      node("span", "negative", "−" + formatCount(file.removed)));
    row.append(node("span", "file-path", path), stats);
    return row;
  });
  if (!rows.length) rows.push(node("li", "file-stats", "No file changes in this commit."));
  if (commit.files.length > rows.length) rows.push(node("li", "file-stats", "Showing the first 300 paths."));
  byId("files").replaceChildren(...rows);
  byId("files").scrollTop = 0;
}

function showFrame(index) {
  const target = Math.max(0, Math.min(last, index));
  if (target === current) return;
  for (let frame = current + 1; frame <= target; frame++) updateTotals(frame, 1);
  for (let frame = current; frame > target; frame--) updateTotals(frame, -1);
  current = target;
  byId("scrubber").value = current;
  byId("scrubber").setAttribute("aria-valuetext", "Commit " + (current + 1) + " of " + commits.length + ", " + formatDate(commits[current]));
  byId("previous").disabled = current === 0;
  byId("next").disabled = current === last;
  setText("position", formatCount(current + 1) + " / " + formatCount(commits.length));
  byId("playhead").style.left = (100 * (current + .5) / commits.length) + "%";
  bars.forEach((bar, index) => bar.classList.toggle("future", index > bucketFor(current)));
  showCommit();
  drawMap();
}

function stopPlayback() {
  window.clearInterval(timer);
  timer = null;
  byId("play-symbol").classList.remove("pause");
  setText("play-label", "Play");
}

function startPlayback() {
  if (!last) return;
  if (current === last) showFrame(0);
  byId("play-symbol").classList.add("pause");
  setText("play-label", "Pause");
  timer = window.setInterval(() => {
    showFrame(current + 1);
    if (current === last) stopPlayback();
  }, 720 / Number(byId("speed").value));
}

function togglePlayback() {
  if (timer !== null) stopPlayback();
  else startPlayback();
}

function jumpTo(index) {
  stopPlayback();
  showFrame(index);
}

const searchDialog = byId("search-dialog");
const query = byId("query");
let searchFolder = null;

function findCommits() {
  const needle = query.value.trim().toLowerCase();
  const results = [];
  let count = 0;
  for (let index = last; index >= 0; index--) {
    const commit = commits[index];
    if (searchFolder !== null && !commit.files.some((file) =>
      firstFolder(file.path) === searchFolder || (file.from && firstFolder(file.from) === searchFolder))) continue;
    if (needle && ![commit.subject, commit.author, commit.id].some((value) => value.toLowerCase().includes(needle)) &&
        !commit.files.some((file) => file.path.toLowerCase().includes(needle) || file.from?.toLowerCase().includes(needle))) continue;
    count++;
    if (results.length >= 100) continue;
    const button = node("button", "result");
    button.type = "button";
    button.append(node("strong", "", commitSubject(commit)), node("code", "", shortId(commit)));
    button.addEventListener("click", () => {
      searchDialog.close();
      jumpTo(index);
      byId("scrubber").focus();
    });
    results.push(button);
  }
  setText("result-count", count ? formatCount(count) + (count === 1 ? " matching commit" : " matching commits") +
    (count > results.length ? " · showing the latest 100" : "") : "No matching commits");
  byId("results").replaceChildren(...results);
  byId("results").scrollTop = 0;
}

function openSearch(folder = null) {
  stopPlayback();
  searchFolder = folder;
  byId("clear-folder").hidden = folder === null;
  if (folder !== null) setText("clear-folder", folderName(folder) + " ×");
  query.value = "";
  findCommits();
  searchDialog.showModal();
  query.focus();
}

function fitLabel(context, value, maxWidth) {
  if (context.measureText(value).width <= maxWidth) return value;
  const letters = Array.from(value);
  let lower = 0;
  let upper = letters.length;
  while (lower + 1 < upper) {
    const middle = Math.floor((lower + upper) / 2);
    if (context.measureText(letters.slice(0, middle).join("") + "…").width <= maxWidth) lower = middle;
    else upper = middle;
  }
  return letters.slice(0, lower).join("") + "…";
}

function exportFrame() {
  const commit = commits[current];
  const { added, removed } = activity[current];
  const canvas = node("canvas");
  canvas.width = 1200;
  canvas.height = 630;
  const context = canvas.getContext("2d");
  if (!context) {
    setText("feedback", "This browser cannot create a PNG.");
    return;
  }
  context.fillStyle = "#f5f4ed";
  context.fillRect(0, 0, 1200, 630);
  context.fillStyle = "#1b221e";
  context.fillRect(0, 0, 1200, 61);
  context.fillStyle = "#d9ff84";
  context.font = "700 24px system-ui, sans-serif";
  context.fillText("Branchframe", 40, 39);
  context.font = "15px monospace";
  context.fillText("COMMIT " + formatCount(current + 1) + " OF " + formatCount(commits.length), 870, 37);
  context.fillStyle = "#191d18";
  context.font = "750 67px system-ui, sans-serif";
  context.fillText(fitLabel(context, historyData.name, 1114), 40, 144);
  context.font = "17px monospace";
  context.fillStyle = "#5b6157";
  context.fillText(fitLabel(context, shortId(commit) + "  ·  " + formatDate(commit) + "  ·  " + commit.author, 1114), 42, 179);
  context.fillStyle = "#191d18";
  context.font = "700 27px system-ui, sans-serif";
  context.fillText(fitLabel(context, commitSubject(commit), 1114), 40, 222);
  context.fillStyle = "#e9eee4";
  context.fillRect(40, 248, 1120, 300);
  for (const tile of layoutTiles(visibleTiles, 1120, 300, 40, 248)) {
    const [background, foreground] = folderColors.get(tile.folder);
    context.fillStyle = background;
    context.fillRect(tile.x + 1, tile.y + 1, Math.max(0, tile.width - 2), Math.max(0, tile.height - 2));
    if (tile.width < 42 || tile.height < 30) continue;
    context.fillStyle = foreground;
    context.font = "700 18px monospace";
    context.fillText(fitLabel(context, folderName(tile.folder), tile.width - 20), tile.x + 10, tile.y + tile.height - 11);
  }
  context.fillStyle = "#34453a";
  context.font = "16px monospace";
  context.fillText("Cumulative file changes by folder", 42, 585);
  context.textAlign = "right";
  context.fillText("+" + formatCount(added) + " added  /  −" + formatCount(removed) + " removed in this commit", 1158, 585);
  canvas.toBlob((blob) => {
    if (!blob) {
      setText("feedback", "Could not create the PNG.");
      return;
    }
    const url = URL.createObjectURL(blob);
    const download = node("a");
    download.href = url;
    download.download = "branchframe-" + (currentFrame + 1) + ".png";
    document.body.append(download);
    download.click();
    download.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setText("feedback", "Frame saved as PNG.");
  }, "image/png");
  const currentFrame = current;
}

byId("play").addEventListener("click", togglePlayback);
byId("previous").addEventListener("click", () => jumpTo(current - 1));
byId("next").addEventListener("click", () => jumpTo(current + 1));
byId("scrubber").addEventListener("input", (event) => jumpTo(Number(event.target.value)));
byId("histogram").addEventListener("click", (event) => {
  const bounds = event.currentTarget.getBoundingClientRect();
  jumpTo(Math.floor(commits.length * (event.clientX - bounds.left) / bounds.width));
});
byId("speed").addEventListener("change", () => {
  if (timer === null) return;
  stopPlayback();
  startPlayback();
});
byId("change-map").addEventListener("focusin", stopPlayback);
byId("open-search").addEventListener("click", () => openSearch());
byId("clear-folder").addEventListener("click", () => {
  searchFolder = null;
  byId("clear-folder").hidden = true;
  findCommits();
  query.focus();
});
query.addEventListener("input", findCommits);
byId("export").addEventListener("click", exportFrame);
document.addEventListener("keydown", (event) => {
  if (searchDialog.open || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey ||
      event.target.closest("input, select, textarea, [contenteditable]")) return;
  if (event.key === "/") {
    event.preventDefault();
    openSearch();
  } else if (event.key === " " && !event.target.closest("button, a")) {
    event.preventDefault();
    togglePlayback();
  } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    event.preventDefault();
    jumpTo(current + (event.key === "ArrowLeft" ? -1 : 1));
  }
});

showFrame(last);
let mapWidth = byId("change-map").clientWidth;
new ResizeObserver(([entry]) => {
  if (Math.abs(entry.contentRect.width - mapWidth) < 1) return;
  mapWidth = entry.contentRect.width;
  drawMap();
}).observe(byId("change-map"));
