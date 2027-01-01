import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PNG } from 'pngjs';
import { getFigmaReference } from '../src/figma.js';

const usage = `Usage: node scripts/verify-figma.js [FILE_KEY NODE_ID]
Alternatively set FIGMA_FILE_KEY and FIGMA_NODE_ID.
Run on a Sprite with its Figma connector connected. Prints JSON metadata only.`;

export async function verifyFigma({ fileKey, nodeId }, getReference = getFigmaReference) {
  const reference = await getReference({ fileKey, nodeId });
  const { width, height } = PNG.sync.read(reference.image);
  return {
    nodeId: nodeId.replace('-', ':'),
    version: reference.version ?? null,
    width,
    height,
  };
}

async function main(args, env) {
  if (args.includes('--help') || args.includes('-h')) {
    console.log(usage);
    return;
  }
  if (args.length !== 0 && args.length !== 2) {
    console.error(usage);
    process.exitCode = 1;
    return;
  }
  const [fileKey, nodeId] = args.length ? args : [env.FIGMA_FILE_KEY, env.FIGMA_NODE_ID];
  if (!fileKey || !nodeId) {
    console.error(usage);
    process.exitCode = 1;
    return;
  }
  try {
    console.log(JSON.stringify(await verifyFigma({ fileKey, nodeId })));
  } catch {
    // Provider errors can contain sensitive values. Do not print them.
    console.error('Figma verification failed. Check the file key, node ID, and Sprite connector access.');
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main(process.argv.slice(2), process.env);
}
