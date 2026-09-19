import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import opentype from "opentype.js";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outputDirectory = resolve(projectRoot, "public/brand");
const fontFile = resolve(
  projectRoot,
  "node_modules/@fontsource/atkinson-hyperlegible/files/atkinson-hyperlegible-latin-400-normal.woff",
);

const featherPaths = JSON.parse(readFileSync(resolve(projectRoot, "design/logo/feather-paths.json"), "utf8"));

const fontBuffer = readFileSync(fontFile);
const font = opentype.parse(
  fontBuffer.buffer.slice(fontBuffer.byteOffset, fontBuffer.byteOffset + fontBuffer.byteLength),
);
const fontSize = 74;
const baseline = 100;
const opticalGap = 13;
const rightOpticalCorrection = 0.5;
// Optical bounds measured from the rotated, transformed feather silhouette at 2×.
const featherVisualBounds = { x1: 11.35, y1: 9, x2: 83.35, y2: 144 };
const featherY = -6;

const humanPath = font.getPath("Human", 0, baseline, fontSize, { kerning: true });
const humanBounds = humanPath.getBoundingBox();
const initialPenned = font.getPath("Penned", 0, baseline, fontSize, { kerning: true });
const initialPennedBounds = initialPenned.getBoundingBox();

const featherX = humanBounds.x2 + opticalGap - featherVisualBounds.x1;
const featherRight = featherX + featherVisualBounds.x2;
const pennedX = featherRight + opticalGap + rightOpticalCorrection - initialPennedBounds.x1;
const pennedPath = font.getPath("Penned", pennedX, baseline, fontSize, { kerning: true });
const pennedBounds = pennedPath.getBoundingBox();

const wordmarkBounds = {
  x1: humanBounds.x1 - 2,
  y1: featherY + featherVisualBounds.y1 - 2,
  x2: pennedBounds.x2 + 2,
  y2: featherY + featherVisualBounds.y2 + 2,
};

mkdirSync(outputDirectory, { recursive: true });

writeAsset("human-penned-wordmark.svg", wordmarkSvg("#272725"));
writeAsset("human-penned-wordmark-inverse.svg", wordmarkSvg("#f7f7f3"));
writeAsset("human-penned-mark.svg", markSvg("#272725"));
writeAsset("human-penned-mark-inverse.svg", markSvg("#f7f7f3"));
writeAsset("favicon.svg", faviconSvg());

function wordmarkSvg(fill) {
  const width = round(wordmarkBounds.x2 - wordmarkBounds.x1);
  const height = round(wordmarkBounds.y2 - wordmarkBounds.y1);
  return documentSvg({
    title: "Human Penned",
    viewBox: `${round(wordmarkBounds.x1)} ${round(wordmarkBounds.y1)} ${width} ${height}`,
    width: round(width * 2),
    height: round(height * 2),
    content: [
      `<path fill="${fill}" d="${humanPath.toPathData(3)}"/>`,
      featherMarkup(fill, `translate(${round(featherX)} ${featherY}) rotate(8 48 78) scale(.08 .13)`),
      `<path fill="${fill}" d="${pennedPath.toPathData(3)}"/>`,
    ].join("\n  "),
  });
}

function markSvg(fill) {
  return documentSvg({
    title: "Human Penned quill",
    viewBox: "10 7 73 139",
    width: 146,
    height: 278,
    content: featherMarkup(fill, "rotate(8 48 78) scale(.08 .13)"),
  });
}

function faviconSvg() {
  return documentSvg({
    title: "Human Penned",
    viewBox: "0 0 64 64",
    width: 64,
    height: 64,
    content: [
      '<rect width="64" height="64" rx="16" fill="#272725"/>',
      featherMarkup("#fff", "translate(17 7) rotate(8 15 24.5) scale(.025 .0408333)"),
    ].join("\n  "),
  });
}

function featherMarkup(fill, transform) {
  const paths = featherPaths.map((path) => `<path d="${path}"/>`).join("");
  return `<g fill="${fill}" transform="${transform}">${paths}</g>`;
}

function documentSvg({ title, viewBox, width, height, content }) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${viewBox}" role="img" aria-labelledby="title">
  <title id="title">${title}</title>
  <metadata>Human Penned brand artwork. Quill source: The Noun Project feather pen, asset ID 4206275. Original license record retained by the project owner.</metadata>
  ${content}
</svg>
`;
}

function writeAsset(name, contents) {
  writeFileSync(resolve(outputDirectory, name), contents);
}

function round(value) {
  return Number(value.toFixed(3));
}
