import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Release overview · Northstar</title>
  <link rel="stylesheet" href="/app.css">
</head>
<body>
  <header class="topbar">
    <div class="brand"><span class="mark" aria-hidden="true">N</span> Northstar</div>
    <span class="workspace">Workspace / Product</span>
  </header>
  <main>
    <div class="breadcrumb">Product <span>/</span> Releases</div>
    <section class="intro">
      <div class="eyebrow"><span class="dot"></span> RELEASE WORKSPACE</div>
      <h1>Release overview</h1>
      <p>Track the latest release and review its progress.</p>
    </section>
    <section class="card" aria-label="Current release">
      <div class="card-head"><span class="eyebrow">CURRENT RELEASE</span><span class="status"><span class="dot"></span> On track</span></div>
      <h2>Atlas 2.4</h2>
      <p class="muted">Production · Scheduled for Jan 24</p>
      <div class="progress-label"><span>Rollout progress</span><strong>75%</strong></div>
      <div class="track" role="progressbar" aria-label="Rollout progress" aria-valuenow="75" aria-valuemin="0" aria-valuemax="100"><span></span></div>
      <button class="release-button" type="button" onclick="document.getElementById('details').hidden = false">View release details <span aria-hidden="true">→</span></button>
      <p id="details" hidden>Atlas 2.4 is rolling out to production.</p>
    </section>
  </main>
</body>
</html>`;

export async function startServer(port = 0) {
  const server = createServer(async (request, response) => {
    const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
    if (pathname === '/app.css') {
      try {
        // Read on every request so a verified repair is visible immediately.
        const css = await readFile(new URL('./app.css', import.meta.url));
        response.writeHead(200, { 'content-type': 'text/css; charset=utf-8', 'cache-control': 'no-store' });
        response.end(css);
      } catch {
        response.writeHead(500);
        response.end('Stylesheet unavailable');
      }
      return;
    }
    if (pathname !== '/') {
      response.writeHead(404);
      response.end('Not found');
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(html);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 4173);
  const server = await startServer(port);
  console.log(`Local project: ${server.baseUrl}`);
}
