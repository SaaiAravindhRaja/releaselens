import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { capturePage } from '../src/visual.js';
import { stylesFor } from '../src/styles.js';
import { runRehearsal } from '../src/rehearsal.js';
import { saveRehearsalReport } from '../src/report-store.js';
import { applyVerifiedRepair } from '../src/verified-repair.js';

const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== '--out' || !args[1])) {
  throw new Error('Usage: node scripts/demo-apply.js [--out new-directory]');
}
const output = resolve(args[1] ?? `artifacts/local-demo-${randomUUID()}`);
const example = resolve(fileURLToPath(new URL('../examples/local-project/', import.meta.url)));
const fromExample = relative(example, output);
if (!fromExample || (fromExample !== '..' && !fromExample.startsWith(`..${sep}`) && !isAbsolute(fromExample))) {
  throw new Error('The demo output must be outside the example directory.');
}
await mkdir(dirname(output), { recursive: true });
await mkdir(output);
const project = join(output, 'project');
await cp(example, project, { recursive: true });
// Start from the known drift even if the source example was previously repaired.
await writeFile(join(project, 'app.css'), await readFile(new URL('./fixtures/example-baseline.css', import.meta.url)));
await writeFile(join(project, 'package.json'), '{"type":"module"}\n');
const configPath = join(project, 'config.json');
const config = JSON.parse(await readFile(configPath, 'utf8'));
const design = JSON.parse(await readFile(join(project, 'design.json'), 'utf8'));
const { startServer } = await import(pathToFileURL(join(project, 'server.js')).href);
const server = await startServer();
try {
  for (const screen of config.screens) {
    screen.url = server.baseUrl;
    const reference = await capturePage({ url: screen.url, width: screen.width, height: screen.height,
      readySelector: screen.readySelector, css: stylesFor(design, screen.mappings) });
    await writeFile(join(project, screen.reference.file), reference);
  }
  await writeFile(configPath, JSON.stringify(config, null, 2) + '\n');
  const before = await runRehearsal(config, { baseDir: project });
  if (!before.accepted) throw new Error('The example did not produce an accepted patch.');
  const report = join(output, 'before');
  await saveRehearsalReport(before, report);
  await applyVerifiedRepair({ config, result: before, baseDir: project, output: report });
  const after = await runRehearsal(config, { baseDir: project, repair: false });
  if (after.baseline.some(screen => screen.differentPixels !== 0)) {
    throw new Error('The final example check still has visual differences.');
  }
  await saveRehearsalReport(after, join(output, 'after'));
  // The copied project can be started later on the example's default port.
  for (const screen of config.screens) screen.url = 'http://127.0.0.1:4173/';
  await writeFile(configPath, JSON.stringify(config, null, 2) + '\n');
  console.log(`Applied and verified ${before.accepted.name} on the isolated example.`);
  console.log(`Before: ${join(report, 'report.html')}`);
  console.log(`Verification: ${join(report, 'verification', 'report.html')}`);
  console.log(`After: ${join(output, 'after', 'report.html')}`);
} finally {
  await server.close();
}
