const lengths = {
  paddingLeft: 'padding-left',
  paddingRight: 'padding-right',
  paddingTop: 'padding-top',
  paddingBottom: 'padding-bottom',
  fontSize: 'font-size',
  lineHeightPx: 'line-height',
  cornerRadius: 'border-radius',
  itemSpacing: 'gap',
};

function indexNodes(node, result = new Map()) {
  if (!node || typeof node !== 'object') return result;
  if (node.id) result.set(node.id.replace('-', ':'), node);
  for (const child of node.children ?? []) indexNodes(child, result);
  return result;
}

function solidColor(node) {
  const fills = (node.fills ?? []).filter(fill => fill.visible !== false);
  if (fills.length !== 1 || fills[0].type !== 'SOLID') {
    throw new Error(`Node ${node.id} needs one visible solid fill.`);
  }
  const { r, g, b } = fills[0].color ?? {};
  const alpha = fills[0].opacity ?? 1;
  if (![r, g, b, alpha].every(value => Number.isFinite(value) && value >= 0 && value <= 1)) {
    throw new Error(`Node ${node.id} has an invalid fill.`);
  }
  return `rgba(${[r, g, b].map(value => Math.round(value * 255)).join(', ')}, ${alpha})`;
}

/** Turn explicitly mapped, supported Figma properties into a preview stylesheet. */
export function stylesFor(document, mappings = []) {
  const nodes = indexNodes(document);
  return mappings.map(({ selector, nodeId, properties }) => {
    if (typeof selector !== 'string' || !selector.trim() || !Array.isArray(properties) || !properties.length) {
      throw new Error('Each mapping needs a selector, nodeId and properties.');
    }
    const node = nodes.get(String(nodeId).replace('-', ':'));
    if (!node) throw new Error(`Figma node ${nodeId} was not found.`);
    const declarations = properties.map(property => {
      if (property === 'color' || property === 'backgroundColor') {
        return `  ${property === 'color' ? 'color' : 'background-color'}: ${solidColor(node)};`;
      }
      if (property === 'fontWeight') {
        const value = node.style?.fontWeight ?? node.fontWeight;
        if (!Number.isFinite(value)) throw new Error(`Node ${nodeId} lacks ${property}.`);
        return `  font-weight: ${value};`;
      }
      const cssName = lengths[property];
      const value = node[property] ?? node.style?.[property];
      if (!cssName || !Number.isFinite(value) || value < 0) {
        throw new Error(`Unsupported or missing property ${property} on node ${nodeId}.`);
      }
      return `  ${cssName}: ${value}px;`;
    });
    return `${selector} {\n${declarations.join('\n')}\n}`;
  }).join('\n\n');
}
