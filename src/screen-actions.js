const actionTypes = new Set(['click', 'hover', 'fill', 'press', 'selectOption']);

function validateAction(action, index) {
  const prefix = `Screen action ${index + 1}`;
  if (!action || typeof action !== 'object' || Array.isArray(action) || !actionTypes.has(action.type)) {
    throw new TypeError(`${prefix} must have a supported type.`);
  }
  if (typeof action.selector !== 'string' || !action.selector.trim()) {
    throw new TypeError(`${prefix} needs a non-empty selector.`);
  }
  if (action.type === 'fill' && typeof action.value !== 'string') {
    throw new TypeError(`${prefix} needs a string value for fill.`);
  }
  if (action.type === 'press' && (typeof action.key !== 'string' || !action.key.trim())) {
    throw new TypeError(`${prefix} needs a non-empty key for press.`);
  }
  if (action.type === 'selectOption' && typeof action.value !== 'string' &&
      !(Array.isArray(action.value) && action.value.every(value => typeof value === 'string'))) {
    throw new TypeError(`${prefix} needs a string or string array value for selectOption.`);
  }
}

export function validateScreenActions(actions = []) {
  if (!Array.isArray(actions)) throw new TypeError('Screen actions must be an array.');
  for (const [index, action] of actions.entries()) validateAction(action, index);
}

/** Perform configured actions in order using Playwright's locator timeouts. */
export async function performScreenActions(page, actions = [], { afterAction } = {}) {
  validateScreenActions(actions);
  for (const [index, action] of actions.entries()) {
    try {
      const locator = page.locator(action.selector);
      switch (action.type) {
        case 'click': await locator.click(); break;
        case 'hover': await locator.hover(); break;
        case 'fill': await locator.fill(action.value); break;
        case 'press': await locator.press(action.key); break;
        case 'selectOption': await locator.selectOption(action.value); break;
      }
      if (afterAction) await afterAction();
    } catch (error) {
      throw new Error(`Screen action ${index + 1} (${action.type}) failed: ${error?.message ?? String(error)}`, { cause: error });
    }
  }
}
