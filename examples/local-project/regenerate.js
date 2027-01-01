import { readFile, writeFile } from 'node:fs/promises';
import { capturePage } from '../../src/visual.js';
import { stylesFor } from '../../src/styles.js';
import { startServer } from './server.js';

const config = JSON.parse(await readFile(new URL('./config.json', import.meta.url), 'utf8'));
const document = JSON.parse(await readFile(new URL('./design.json', import.meta.url), 'utf8'));
const server = await startServer();
try {
  for (const screen of config.screens) {
    const css = stylesFor(document, screen.mappings);
    const image = await capturePage({
      url: server.baseUrl, width: screen.width, height: screen.height,
      readySelector: screen.readySelector, css,
    });
    await writeFile(new URL(`./${screen.reference.file}`, import.meta.url), image);
    console.log(`Wrote ${screen.reference.file}`);
  }
} finally {
  await server.close();
}
