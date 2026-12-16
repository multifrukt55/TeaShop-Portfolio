// Keep React and application imports behind a catchable module boundary.
const startup = window.TeaShopStartup
startup.modules()
Promise.all([
  import('./render'),
  new Promise<void>((resolve) => startup.whenSdkSettled(resolve)),
]).then(([{ renderApp }]) => {
  if (startup.rendering()) {
    try { renderApp() } catch { startup.reactFailed() }
  }
}).catch(() => startup.moduleFailed())
