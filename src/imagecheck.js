import sharp from "sharp";
import { sha256 } from "./chain.js";

/**
 * Demo photo screening: brightness, sharpness (blur) and plant-like colour.
 * This is a simple screening aid, NOT proof of plant identity or quality.
 */
export async function processImage(input) {
  let jpeg;
  try {
    jpeg = await sharp(input)
      .rotate()
      .resize(1024, 1024, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 80 })
      .toBuffer();
  } catch {
    throw new Error("This file is not a valid image (use JPG, PNG or WebP)");
  }

  const { data, info } = await sharp(jpeg)
    .resize(256, 256, { fit: "inside" })
    .toColourspace("srgb")
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const w = info.width, h = info.height, c = info.channels, n = w * h;
  const gray = new Float32Array(n);
  let sum = 0, natural = 0;
  for (let i = 0; i < n; i++) {
    const o = i * c;
    const r = data[o], g = data[o + (c >= 3 ? 1 : 0)], b = data[o + (c >= 3 ? 2 : 0)];
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    gray[i] = y;
    sum += y;
    const greenish = g > r * 1.05 && g > b * 1.05 && g > 40;
    const earthy = r > b * 1.15 && g > b * 1.05 && y > 40 && y < 210;
    if (greenish || earthy) natural++;
  }
  const brightness = sum / n;
  const naturalPct = natural / n;

  let s = 0, s2 = 0, m = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const lap = 4 * gray[i] - gray[i - 1] - gray[i + 1] - gray[i - w] - gray[i + w];
      s += lap; s2 += lap * lap; m++;
    }
  }
  const sharpness = m > 0 ? s2 / m - (s / m) ** 2 : 0;

  const bad = [], warn = [];
  if (brightness < 35) bad.push("image is far too dark");
  else if (brightness < 60) warn.push("image is quite dark");
  if (brightness > 235) bad.push("image is overexposed");
  else if (brightness > 210) warn.push("image is very bright");
  if (sharpness < 8) bad.push("image is very blurry");
  else if (sharpness < 25) warn.push("image is slightly blurry");
  if (naturalPct < 0.12) bad.push("colours do not look like a plant or herb");
  else if (naturalPct < 0.3) warn.push("few plant-like colours");

  const verdict = bad.length ? "Bad" : warn.length ? "Suspicious" : "Good";
  const issues = [...bad, ...warn];
  const reason = issues.length
    ? issues.join("; ").replace(/^./, (ch) => ch.toUpperCase()) + "."
    : "Clear, well-lit image with plant-like colours.";

  return {
    jpeg,
    hash: sha256(jpeg),
    verdict,
    reason,
    metrics: {
      brightness: Math.round(brightness * 10) / 10,
      sharpness: Math.round(sharpness * 10) / 10,
      plant_colour_pct: Math.round(naturalPct * 100),
    },
  };
}