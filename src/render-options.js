const choices = {
  colorScheme: ['light', 'dark', 'no-preference'],
  reducedMotion: ['reduce', 'no-preference'],
};

/** Validate the optional browser settings shared by a screen and its URL reference. */
export function validateRenderOptions(value, path = 'render') {
  if (value === undefined) return;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError(`${path} must be an object.`);
  for (const [key, setting] of Object.entries(value)) {
    if (!['locale', 'timezoneId', ...Object.keys(choices)].includes(key)) throw new TypeError(`${path}.${key} is not supported.`);
    if (typeof setting !== 'string' || !setting.trim()) throw new TypeError(`${path}.${key} must be a non-empty string.`);
    if (choices[key] && !choices[key].includes(setting)) throw new TypeError(`${path}.${key} has an unsupported value.`);
    try {
      if (key === 'locale') Intl.getCanonicalLocales(setting);
      if (key === 'timezoneId') new Intl.DateTimeFormat('en', { timeZone: setting });
    } catch {
      throw new TypeError(`${path}.${key} is invalid.`);
    }
  }
}

export function screenRenderOptions(config, screen) {
  if (!config.render && !screen.render) return undefined;
  return { ...config.render, ...screen.render };
}
