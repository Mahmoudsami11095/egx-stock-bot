import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const svgPath = path.resolve(rootDir, '../frontend/src/favicon.svg');
const resourcesDir = path.resolve(rootDir, 'resources');

fs.mkdirSync(resourcesDir, { recursive: true });

if (!fs.existsSync(svgPath)) {
  throw new Error(`Source SVG not found: ${svgPath}`);
}

const svgBuffer = fs.readFileSync(svgPath);

// 1. icon-only.png (1024x1024)
await sharp(svgBuffer, { density: 300 })
  .resize(1024, 1024, { fit: 'contain', background: { r: 9, g: 13, b: 22, alpha: 1 } })
  .png()
  .toFile(path.join(resourcesDir, 'icon-only.png'));

// 2. icon-foreground.png (1024x1024 with 660x660 centered emblem for adaptive icon safe zone)
const fgEmblem = await sharp(svgBuffer, { density: 300 })
  .resize(660, 660, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
  .png()
  .toBuffer();

await sharp({
  create: {
    width: 1024,
    height: 1024,
    channels: 4,
    background: { r: 0, g: 0, b: 0, alpha: 0 },
  },
})
  .composite([{ input: fgEmblem, gravity: 'center' }])
  .png()
  .toFile(path.join(resourcesDir, 'icon-foreground.png'));

// 3. icon-background.png (1024x1024 solid #090d16)
await sharp({
  create: {
    width: 1024,
    height: 1024,
    channels: 4,
    background: { r: 9, g: 13, b: 22, alpha: 1 },
  },
})
  .png()
  .toFile(path.join(resourcesDir, 'icon-background.png'));

// 4. splash.png & splash-dark.png (2732x2732 solid #0b0f19 with centered 512x512 emblem)
const splashEmblem = await sharp(svgBuffer, { density: 300 })
  .resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
  .png()
  .toBuffer();

for (const filename of ['splash.png', 'splash-dark.png']) {
  await sharp({
    create: {
      width: 2732,
      height: 2732,
      channels: 4,
      background: { r: 11, g: 15, b: 25, alpha: 1 },
    },
  })
    .composite([{ input: splashEmblem, gravity: 'center' }])
    .png()
    .toFile(path.join(resourcesDir, filename));
}

console.log('✅ Generated Android icon and splash source PNGs in mobile/resources/');
