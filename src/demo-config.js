import { designDocument } from '../examples/storefront/server.js';

export function demoConfig(baseUrl) {
  const properties = ['paddingLeft', 'paddingRight', 'paddingTop', 'paddingBottom'];
  return {
    render: { reducedMotion: 'reduce' },
    screens: [
      {
        name: 'home', url: `${baseUrl}/home?version=candidate`, width: 1024, height: 720,
        reference: { url: `${baseUrl}/home?version=reference` }, document: designDocument,
        mappings: [
          { selector: '.hero-copy h1', nodeId: 'hero-title', properties: ['fontSize'] },
          { selector: '.button--standard', nodeId: 'standard', properties },
        ],
      },
      {
        name: 'checkout', url: `${baseUrl}/checkout?version=candidate`, width: 390, height: 720,
        reference: { url: `${baseUrl}/checkout?version=reference` }, document: designDocument,
        mappings: [{ selector: '.button--compact', nodeId: 'compact', properties }],
      },
    ],
    candidates: [{ name: 'shared-padding', css: '.button { padding: 8px; }' }],
  };
}
