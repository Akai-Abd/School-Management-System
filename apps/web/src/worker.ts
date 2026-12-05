interface WorkerEnv {
  API_ORIGIN: string;
  ASSETS: { fetch(request: Request): Promise<Response> };
}

const PROXY_PREFIXES = ['/api', '/public', '/healthz', '/readyz'];

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    const shouldProxy = PROXY_PREFIXES.some(
      (prefix) => url.pathname === prefix || url.pathname.startsWith(`${prefix}/`),
    );

    if (shouldProxy) {
      const target = new URL(`${url.pathname}${url.search}`, env.API_ORIGIN);
      const headers = new Headers(request.headers);
      headers.delete('host');
      return fetch(target, {
        method: request.method,
        headers,
        body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body,
        redirect: 'manual',
      });
    }

    return env.ASSETS.fetch(request);
  },
};
