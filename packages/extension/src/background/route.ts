// Going to another page of a single-page application the way its own menu does. Loading the application anew for each page of the demo takes
// seconds with a big one, and the customer looks at an empty window meanwhile. Vue applications tell where their router is; whatever does
// not, or does not know the address, is loaded as usual.

/** Runs in the page itself, so nothing from outside of it can be used here. True when the page of that address is there now. */
async function push(url: string, ms: number): Promise<boolean> {
  type Matched = { path: string }[];
  type Router = {
    resolve(to: string): { href: string; matched?: Matched; resolved?: { matched: Matched } };
    push(to: string): Promise<unknown> | undefined;
    options?: { history?: { base?: string } };        // vue-router 4 and later
    history?: { base?: string };                      // vue-router 3
  };
  type Root = Element & { __vue_app__?: { config?: { globalProperties?: { $router?: Router } } }; __vue__?: { $router?: Router } };
  const to = new URL(url), here = () => location.href === to.href;
  // The same page with other parameters often looks at them only when it is made.
  if (to.origin !== location.origin || to.pathname === location.pathname) return false;
  let router: Router | undefined;
  for (const el of document.querySelectorAll<Root>('[data-v-app], #app, body > *')) if ((router = el.__vue_app__?.config?.globalProperties?.$router ?? el.__vue__?.$router)) break;
  if (!router) return false;
  const base = (router.options?.history?.base ?? router.history?.base ?? '').replace(/\/$/, ''), path = to.href.slice(to.origin.length);
  if (base && !path.startsWith(base + '/')) return false;
  const r = router.resolve(path.slice(base.length)), matched = r.matched ?? r.resolved?.matched ?? [];
  // no page, or the one for "page not found": the address may belong to something else on this server
  if (new URL(r.href, location.href).href !== to.href || !matched.length || matched.some((m) => m.path === '*' || m.path.includes('(.*)'))) return false;

  const dialogs = () => [...document.querySelectorAll('[role=dialog], [role=alertdialog], dialog[open]')].filter((el) => el.checkVisibility());
  const open = dialogs();
  const scrolled = [...document.querySelectorAll('*')].filter((el) => el.scrollTop > 0 && !el.closest('nav, aside, [role=navigation], [role=menu], [class*=menu], [class*=sidebar], textarea'));
  const end = performance.now() + ms, late = new Promise<true>((ok) => { setTimeout(() => ok(true), ms); });
  const failed = await Promise.race([Promise.resolve(router.push(path.slice(base.length))).then((x) => x instanceof Error, () => true), late]);
  if (failed || !here()) return false;                // refused, sent elsewhere, or its code did not come
  // the page before is still fading out
  const frame = () => new Promise<void>((ok) => { const t = setTimeout(ok, 100); requestAnimationFrame(() => { clearTimeout(t); ok(); }); });
  const faded = Math.min(end, performance.now() + 800);
  do await frame(); while (performance.now() < faded && document.querySelector('[class*="-leave-active"], [class*="-enter-active"]'));
  // Something from the page before stays in front of the new one.
  if (dialogs().some((el) => open.includes(el))) return false;
  for (const el of scrolled) if (el.isConnected) el.scrollTop = 0;
  return here();
}

const PUSH_MS = 2500;
/** Asks the application in this tab to show the page of that address. False when it has to be loaded. */
export async function pushRoute(tab: number, url: string): Promise<boolean> {
  const late = new Promise<null>((ok) => { setTimeout(() => ok(null), PUSH_MS + 1500); });
  const r = await Promise.race([chrome.scripting.executeScript({ target: { tabId: tab }, world: 'MAIN', injectImmediately: true, func: push, args: [url, PUSH_MS] }), late]).catch(() => null);
  return r?.[0]?.result === true;
}
