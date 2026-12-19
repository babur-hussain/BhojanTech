export interface RegisteredRouteEntry {
  method: string;
  path: string;
}

function normalizePath(prefix: string, layerPath: string): string {
  const cleanPrefix = prefix === '/' ? '' : prefix.replace(/\/+$/, '');
  const cleanLayer = layerPath === '/' ? '' : layerPath.replace(/^\/+/, '');
  const joined = `${cleanPrefix}/${cleanLayer}`.replace(/\/+/g, '/');
  return joined.startsWith('/') ? joined : `/${joined}`;
}

function regexToMountPrefix(regexp: RegExp | undefined): string {
  if (!regexp || regexp.source === '^\\/?$') return '';
  let src = regexp.source
    .replace(/^\^\\\//, '/')
    .replace(/^\^/, '')
    .replace(/\\\/\?\(\?=\\\/\|\$\)$/, '')
    .replace(/\(\?=\\\/\|\$\)$/, '')
    .replace(/\$$/, '')
    .replace(/\\\//g, '/');
  if (src === '/' || src === '') return '';
  return src.startsWith('/') ? src : `/${src}`;
}

/**
 * Recursively enumerates all registered Express routes (`method`, `path`) from an app or router stack.
 */
export function extractExpressRoutes(appOrRouter: any, prefix = ''): RegisteredRouteEntry[] {
  const routes: RegisteredRouteEntry[] = [];
  const stack: any[] = appOrRouter?._router?.stack || appOrRouter?.stack || [];

  for (const layer of stack) {
    if (layer?.route?.path) {
      const routePaths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
      const methods = Object.entries(layer.route.methods || {})
        .filter(([, enabled]) => Boolean(enabled))
        .map(([m]) => m.toUpperCase());
      for (const rp of routePaths) {
        const fullPath = normalizePath(prefix, String(rp));
        for (const m of methods) {
          routes.push({ method: m, path: fullPath });
        }
      }
    } else if (layer?.name === 'router' && layer?.handle?.stack) {
      const mount = regexToMountPrefix(layer.regexp);
      const nextPrefix = normalizePath(prefix, mount);
      routes.push(...extractExpressRoutes(layer.handle, nextPrefix));
    }
  }

  return routes.sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
}
