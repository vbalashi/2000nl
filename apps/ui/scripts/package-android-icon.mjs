import { fileURLToPath } from "node:url";
import sharp from "sharp";

// Pixel launchers may enlarge a Chrome shortcut inside a circular adaptive
// mask and put the browser badge at bottom right. Keep the whole original
// 512px tile in the central two thirds of the Android launcher canvas.
const icons = new URL("../public/icons/", import.meta.url);
const tile = fileURLToPath(new URL("icon-512-maskable-v3.png", icons));
const target = fileURLToPath(new URL("icon-768-maskable-v4.png", icons));
await sharp({
  create: {width: 768, height: 768, channels: 3, background: "#191720"},
}).composite([{input: tile, gravity: "centre"}]).png().toFile(target);
