/**
 * Run the compatibility gate before any business request. Keeping this sequence
 * outside app.mjs makes the no-business-on-mismatch rule directly testable.
 *
 * @param {object} options
 * @param {{getStartup:() => Promise<import('./api/health.mjs').StartupStatus>}} options.health
 * @param {() => Promise<unknown>} options.refreshPapers
 * @param {() => Promise<unknown>} options.refreshGroups
 * @param {() => Promise<unknown>} options.loadSettings
 * @param {() => boolean} options.isOnline
 * @returns {Promise<import('./api/health.mjs').StartupStatus>}
 */
export async function prepareStartup({health, refreshPapers, refreshGroups, loadSettings, isOnline}) {
  const startup = await health.getStartup();
  if (startup.status !== 'ready') return startup;

  try { await refreshPapers(); } catch (error) { /* Keep the empty library and retry button. */ }
  if (isOnline()) {
    await refreshGroups();
    await loadSettings();
  }
  return startup;
}
