import { stylesFor } from './styles.js';

/** Derive the same CSS declarations used by the mapped preview. */
export function buildStyleChecks(document, mappings = []) {
  return mappings.map(mapping => {
    const css = stylesFor(document, [mapping]);
    const declarations = css.slice(`${mapping.selector} {\n`.length, -2).split('\n');
    const properties = declarations.map(declaration => {
      const match = declaration.trim().match(/^([^:]+): (.*);$/);
      if (!match) throw new Error(`Could not read style declaration for ${mapping.nodeId}.`);
      return { name: match[1], expected: match[2] };
    });
    return { selector: mapping.selector, nodeId: mapping.nodeId, properties };
  });
}

/** Inspect mapped selectors in the current page and compare computed CSS values. */
export async function inspectStyleChecks(page, checks) {
  return page.evaluate(checks => {
    // Read the page before creating the temporary normalization element.
    const results = checks.map(({ selector, nodeId, properties }) => {
      let elements = [];
      let error;
      try {
        elements = [...document.querySelectorAll(selector)];
        if (!elements.length) error = 'No elements matched selector.';
      } catch {
        error = 'Invalid selector.';
      }
      const computed = elements.map(element => getComputedStyle(element));
      return {
        selector, nodeId, matchCount: elements.length, ...(error ? { error } : {}),
        properties: properties.map(({ name, expected }) => ({
          name, expected, actualValues: computed.map(style => style.getPropertyValue(name).trim()),
        })),
      };
    });

    const probe = document.createElement('span');
    document.documentElement.append(probe);
    try {
      for (const result of results) {
        for (const property of result.properties) {
          probe.style.cssText = 'all: initial !important; position: fixed !important; visibility: hidden !important; pointer-events: none !important;';
          probe.style.setProperty(property.name, property.expected, 'important');
          const normalizedExpected = probe.style.getPropertyValue(property.name)
            ? getComputedStyle(probe).getPropertyValue(property.name).trim() : null;
          property.normalizedExpected = normalizedExpected;
          property.matches = normalizedExpected !== null && property.actualValues.length > 0 &&
            property.actualValues.every(value => value === normalizedExpected);
        }
      }
    } finally {
      probe.remove();
    }
    return results;
  }, checks);
}
