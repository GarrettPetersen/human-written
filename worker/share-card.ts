import { initWasm, Resvg } from "@resvg/resvg-wasm";
import resvgWasm from "@resvg/resvg-wasm/index_bg.wasm?module";
import atkinsonRegularUrl from "@fontsource/atkinson-hyperlegible/files/atkinson-hyperlegible-latin-400-normal.woff2?url";
import atkinsonBoldUrl from "@fontsource/atkinson-hyperlegible/files/atkinson-hyperlegible-latin-700-normal.woff2?url";
import { productShareCardSvg } from "../src/lib/shareCard";
import type { AppEnv } from "./types";

const rendererReady = initWasm(resvgWasm);
let fontsPromise: Promise<Uint8Array[]> | null = null;
let wordmarkPromise: Promise<string> | null = null;

export async function productShareCard(request: Request, env: AppEnv): Promise<Response> {
  const wordmarkDataUrl = await loadBrandWordmark(request, env);
  return shareCardResponse(request, env, productShareCardSvg(wordmarkDataUrl));
}

export function loadBrandWordmark(request: Request, env: AppEnv): Promise<string> {
  wordmarkPromise ??= loadEmbeddedSvg("/brand/human-penned-wordmark.svg", request, env).catch((error) => {
    wordmarkPromise = null;
    throw error;
  });
  return wordmarkPromise;
}

export async function shareCardResponse(
  request: Request,
  env: AppEnv,
  svg: string,
): Promise<Response> {
  const headers = new Headers({
    "cache-control": "public, max-age=300",
    "content-type": "image/png",
    "x-content-type-options": "nosniff",
  });
  if (request.method === "HEAD") return new Response(null, { status: 200, headers });

  const [, fontBuffers] = await Promise.all([rendererReady, loadFonts(request, env)]);
  const renderer = new Resvg(svg, {
    background: "#ffffff",
    fitTo: { mode: "original" },
    font: {
      defaultFontFamily: "Atkinson Hyperlegible",
      fontBuffers,
      loadSystemFonts: false,
      sansSerifFamily: "Atkinson Hyperlegible",
    },
    shapeRendering: 2,
    textRendering: 1,
  });
  const rendered = renderer.render();
  const png = rendered.asPng().slice();
  rendered.free();
  renderer.free();
  return new Response(png, { status: 200, headers });
}

function loadFonts(request: Request, env: AppEnv): Promise<Uint8Array[]> {
  fontsPromise ??= Promise.all([
    loadFont(atkinsonRegularUrl, request, env),
    loadFont(atkinsonBoldUrl, request, env),
  ]).catch((error) => {
    fontsPromise = null;
    throw error;
  });
  return fontsPromise;
}

async function loadFont(path: string, request: Request, env: AppEnv): Promise<Uint8Array> {
  const response = await env.ASSETS.fetch(new Request(new URL(path, request.url)));
  if (!response.ok) {
    throw new Error(`Share-card font asset returned ${response.status}.`);
  }
  return new Uint8Array(await response.arrayBuffer());
}

async function loadEmbeddedSvg(path: string, request: Request, env: AppEnv): Promise<string> {
  const response = await env.ASSETS.fetch(new Request(new URL(path, request.url)));
  if (!response.ok) {
    throw new Error(`Share-card brand asset returned ${response.status}.`);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 32_768) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 32_768));
  }
  return `data:image/svg+xml;base64,${btoa(binary)}`;
}
