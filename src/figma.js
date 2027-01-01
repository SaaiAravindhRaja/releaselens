import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

async function findFigmaGateway(signal) {
  let result;
  try {
    const { stdout } = await execFileAsync('sprite-env', ['connectors', 'find', 'figma'], {
      timeout: 10_000, signal,
    });
    result = JSON.parse(stdout);
  } catch {
    signal?.throwIfAborted();
    throw new Error('Could not discover the Figma connector. Run on a Sprite with a connected Figma connector, or provide gatewayUrl.');
  }
  if (result.match !== 'connected' || !result.connector?.gateway_base_url) {
    throw new Error('The Figma connector is not connected to this Sprite. Configure its access in Fly.io first.');
  }
  return result.connector.gateway_base_url;
}

async function readJson(fetchImpl, url, label, signal) {
  signal.throwIfAborted();
  const response = await fetchImpl(url, { signal });
  signal.throwIfAborted();
  if (!response.ok) throw new Error(`${label} failed (HTTP ${response.status}).`);
  const data = await response.json();
  signal.throwIfAborted();
  if (data.err) throw new Error(`${label} failed: ${data.err}`);
  return data;
}

/**
 * Read a Figma node and its PNG using the Fly Figma connector.
 *
 * fileKey and nodeId identify a Figma node. nodeId accepts `123:456` or
 * `123-456`. gatewayUrl and fetchImpl can be supplied for local integration
 * tests. When gatewayUrl is omitted, the Sprite discovers its connector.
 * The PNG is pinned to the version returned with the node when available.
 */
export async function getFigmaReference(key, { signal, timeoutMs = 30_000 } = {}) {
  signal?.throwIfAborted();
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2 ** 31 - 1) {
    throw new RangeError('timeoutMs must be a positive timer duration.');
  }
  const { fileKey, nodeId, gatewayUrl, fetchImpl = fetch } = key;
  if (typeof fileKey !== 'string' || !/^[a-zA-Z0-9]+$/.test(fileKey)) {
    throw new Error('fileKey must be a Figma file key.');
  }
  if (typeof nodeId !== 'string' || !/^\d+[:-]\d+$/.test(nodeId)) {
    throw new Error('nodeId must be a Figma node ID such as 123:456.');
  }
  const controller = new AbortController();
  const forwardAbort = () => controller.abort(signal.reason);
  signal?.addEventListener('abort', forwardAbort, { once: true });
  const timeout = setTimeout(() => {
    controller.abort(new Error(`Figma reference timed out after ${timeoutMs} ms.`));
  }, timeoutMs);
  const aborted = new Promise((_, reject) => {
    controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true });
  });
  try {
    return await Promise.race([readReference({ fileKey, nodeId, gatewayUrl, fetchImpl }, controller.signal), aborted]);
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', forwardAbort);
  }
}

async function readReference({ fileKey, nodeId, gatewayUrl, fetchImpl }, signal) {
  const normalizedId = nodeId.replace('-', ':');
  const gateway = (gatewayUrl ?? await findFigmaGateway(signal)).replace(/\/+$/, '');
  signal.throwIfAborted();
  const nodeQuery = new URLSearchParams({ ids: normalizedId });
  const data = await readJson(fetchImpl, `${gateway}/v1/files/${fileKey}/nodes?${nodeQuery}`, 'Figma node lookup', signal);
  const document = data.nodes?.[normalizedId]?.document;
  if (!document) throw new Error('Figma did not return the requested node.');

  const imageQuery = new URLSearchParams({ ids: normalizedId, format: 'png', scale: '1', use_absolute_bounds: 'true' });
  if (data.version) imageQuery.set('version', data.version);
  const rendered = await readJson(fetchImpl, `${gateway}/v1/images/${fileKey}?${imageQuery}`, 'Figma image export', signal);
  const imageUrl = rendered.images?.[normalizedId];
  if (!imageUrl) throw new Error('Figma could not render the requested node.');
  signal.throwIfAborted();
  const response = await fetchImpl(imageUrl, { signal });
  signal.throwIfAborted();
  if (!response.ok) throw new Error(`Figma image download failed (HTTP ${response.status}).`);
  const image = Buffer.from(await response.arrayBuffer());
  signal.throwIfAborted();
  return { image, version: data.version, document };
}
