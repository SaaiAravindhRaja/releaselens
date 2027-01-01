import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const versions = new Set(['reference', 'current', 'candidate', 'fixed']);
const assets = new Map([
  ['/storefront.css', ['storefront.css', 'text/css; charset=utf-8']],
  ['/storefront.js', ['storefront.js', 'text/javascript; charset=utf-8']],
  ['/vessel.svg', ['vessel.svg', 'image/svg+xml']],
]);

// A checked-in design reference for offline demonstrations. Live runs read
// the corresponding Figma nodes through the Sprite connector.
export const designDocument = {
  id: 'buttons',
  type: 'FRAME',
  name: 'Storefront design',
  children: [
    { id: 'hero-title', type: 'TEXT', name: 'Collection title', style: { fontSize: 60 },
      characters: 'Objects with quiet presence.' },
    {
      id: 'standard',
      type: 'FRAME',
      name: 'Standard button',
      layoutMode: 'HORIZONTAL',
      paddingLeft: 16,
      paddingRight: 16,
      paddingTop: 16,
      paddingBottom: 16,
      children: [{ id: 'standard-label', type: 'TEXT', characters: 'View checkout' }],
    },
    {
      id: 'compact',
      type: 'FRAME',
      name: 'Compact button',
      layoutMode: 'HORIZONTAL',
      paddingLeft: 8,
      paddingRight: 8,
      paddingTop: 8,
      paddingBottom: 8,
      children: [{ id: 'compact-label', type: 'TEXT', characters: 'Apply code' }],
    },
  ],
};

function header(version, route) {
  return `<header class="masthead">
    <a class="wordmark" href="/home?version=${version}" aria-label="Forma Supply home">
      <span class="brand-mark" aria-hidden="true">F</span><span>Forma Supply</span>
    </a>
    <nav aria-label="Main navigation">
      <a href="/home?version=${version}"${route === '/home' ? ' aria-current="page"' : ''}>Collection</a>
      <a href="/checkout?version=${version}"${route === '/checkout' ? ' aria-current="page"' : ''}>Checkout <span class="cart-count">1</span></a>
    </nav>
  </header>`;
}

function home(version) {
  return `<main class="home">
    <section class="hero-copy">
      <p class="eyebrow"><span class="eyebrow-line"></span> The objects collection</p>
      <h1>Objects with<br>quiet presence.</h1>
      <p class="description">Considered forms for everyday spaces. Meet the Arc Vessel, a sculptural ceramic made in warm stone.</p>
      <a class="button button--standard" href="/checkout?version=${version}">View checkout <span aria-hidden="true">→</span></a>
    </section>
    <figure class="product-art">
      <div class="art-stage"><img src="/vessel.svg" alt="Illustration of the curved Arc Vessel in warm ceramic" width="560" height="500"></div>
      <figcaption><span>01 / 01</span><span>Arc Vessel · Sand</span></figcaption>
    </figure>
  </main>`;
}

function checkout(version) {
  return `<main class="checkout">
    <div class="checkout-heading">
      <p class="eyebrow"><span class="eyebrow-line"></span> Your order</p>
      <h1>Checkout</h1>
      <p class="description">Review your order before continuing.</p>
    </div>
    <section class="order-card" aria-label="Order summary">
      <div class="order-item">
        <div class="thumbnail"><img src="/vessel.svg" alt="" width="96" height="86"></div>
        <div><h2>Arc Vessel</h2><p class="muted">Sand ceramic · Qty 1</p></div>
        <strong>$48.00</strong>
      </div>
      <form class="coupon-section" id="coupon-form">
        <label for="coupon">Gift or discount code</label>
        <div class="coupon-row">
          <input id="coupon" placeholder="Enter code" autocomplete="off" aria-describedby="coupon-message">
          <div class="compact-slot"><button type="submit" class="button button--compact">Apply code</button></div>
        </div>
        <p class="coupon-message" id="coupon-message" role="status" aria-live="polite"></p>
      </form>
      <div class="discount" hidden><span>Forma10 discount</span><strong>−$4.80</strong></div>
      <div class="total"><span>Order total</span><strong id="order-total">$48.00</strong></div>
    </section>
  </main>`;
}

function documentFor(route, version) {
  const title = route === '/home' ? 'Collection' : 'Checkout';
  return `<!doctype html>
<html lang="en" data-version="${version}">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${title} · Forma Supply</title>
    <link rel="stylesheet" href="/storefront.css">
    ${version === 'candidate' ? '<link rel="stylesheet" href="/demo-patch.css">' : ''}
    <script src="/storefront.js" defer></script>
  </head>
  <body>${header(version, route)}${route === '/home' ? home(version) : checkout(version)}</body>
</html>`;
}

/**
 * Start a deterministic local fixture. The returned close function resolves
 * after the HTTP server has stopped.
 */
export async function startFixtureServer({ patch = '' } = {}) {
  let demoPatch = patch;
  const files = new Map(await Promise.all(
    [...assets].map(async ([url, [file, type]]) => [
      url, { body: await readFile(new URL(file, import.meta.url)), type },
    ]),
  ));

  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    if (url.pathname === '/demo-patch.css') {
      response.writeHead(200, { 'content-type': 'text/css; charset=utf-8', 'cache-control': 'no-store' });
      response.end(demoPatch);
      return;
    }
    const asset = files.get(url.pathname);
    if (asset) {
      response.writeHead(200, { 'content-type': asset.type });
      response.end(asset.body);
      return;
    }
    const route = url.pathname === '/' ? '/home' : url.pathname;
    const version = url.searchParams.get('version') ?? 'fixed';
    if (!['/home', '/checkout'].includes(route) || !versions.has(version)) {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('Not found');
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(documentFor(route, version));
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    setPatch: value => { demoPatch = value; },
    close: () => new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    }),
  };
}
