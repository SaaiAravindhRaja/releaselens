export function summarizeRehearsal(result) {
  const screens = items => items.map(({ name, ratio, differentPixels, regions, regionCount, ignoredPixels, comparedPixels, ignoreRegions, styleDiagnostics, render }) => ({
    name, ratio, differentPixels, ...(regions && { regions, regionCount }),
    ...(ignoredPixels > 0 && { ignoredPixels, comparedPixels, ignoreRegions }),
    ...(styleDiagnostics && { styleDiagnostics }),
    ...(render && { render }),
  }));
  return {
    references: result.references,
    baseline: screens(result.baseline),
    attempts: result.attempts.map(attempt => ({
      name: attempt.name, accepted: attempt.accepted, screens: screens(attempt.screens),
      ...(attempt.error && { error: attempt.error }),
      ...(attempt.decision && { decision: attempt.decision }),
    })),
    accepted: result.accepted?.name ?? null,
  };
}
