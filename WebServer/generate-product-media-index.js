const fs = require("node:fs");
const path = require("node:path");

const mediaDirectory = path.join(__dirname, "public", "assets", "products");
const manifestPath = path.join(mediaDirectory, "media-index.json");
const imageExtensions = new Set([".avif", ".gif", ".jpeg", ".jpg", ".png", ".svg", ".webp"]);
const videoExtensions = new Set([".mp4", ".ogg", ".ogv", ".webm"]);

function listMedia(extensions) {
  return fs.readdirSync(mediaDirectory, {withFileTypes: true})
    .filter((entry) => entry.isFile() && extensions.has(path.extname(entry.name).toLowerCase()))
    .map((entry) => ({
      name: entry.name,
      url: `/assets/products/${encodeURIComponent(entry.name)}`,
    }))
    .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
}

fs.mkdirSync(mediaDirectory, {recursive: true});
const manifest = {
  images: listMedia(imageExtensions),
  videos: listMedia(videoExtensions),
};
fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
