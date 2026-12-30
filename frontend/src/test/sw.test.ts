import { describe, expect, it, vi } from 'vitest';
import swSource from '../../public/sw.js?raw';

type Handler = (event: unknown) => void;

interface FakeRequest {
  method: string;
  url: string;
  mode?: string;
}

function setupServiceWorker() {
  const handlers = new Map<string, Handler>();
  const put = vi.fn(async (_request: FakeRequest, _response?: unknown) => undefined);
  const match = vi.fn(async (_request: FakeRequest | string): Promise<unknown> => undefined);
  const addAll = vi.fn(async (_assets: string[]) => undefined);
  const cache = { addAll, match, put };
  const caches = {
    open: vi.fn(async () => cache),
    keys: vi.fn(async () => ['kanban-shell-v1', 'old-cache']),
    delete: vi.fn(async () => true),
  };
  const fetchMock = vi.fn(async () => ({
    ok: true,
    type: 'basic',
    clone() {
      return this;
    },
  }));
  const self = {
    location: { origin: 'https://app.example' },
    addEventListener: (type: string, handler: Handler) => handlers.set(type, handler),
    skipWaiting: vi.fn(async () => undefined),
    clients: { claim: vi.fn(async () => undefined) },
  };

  new Function('self', 'caches', 'fetch', 'URL', swSource)(self, caches, fetchMock, URL);

  async function dispatchFetch(request: FakeRequest): Promise<boolean> {
    let responded: Promise<unknown> | undefined;
    const event = {
      request,
      respondWith: (promise: Promise<unknown>) => {
        responded = promise;
      },
    };
    handlers.get('fetch')?.(event);
    if (responded) await responded;
    return responded !== undefined;
  }

  async function dispatchLifecycle(type: 'install' | 'activate'): Promise<void> {
    const waits: Promise<unknown>[] = [];
    handlers.get(type)?.({ waitUntil: (promise: Promise<unknown>) => waits.push(promise) });
    await Promise.all(waits);
  }

  return { dispatchFetch, dispatchLifecycle, addAll, put, match, fetchMock };
}

describe('service worker app-shell-only', () => {
  it('precache hanya app shell tanpa /api/*', async () => {
    const sw = setupServiceWorker();
    await sw.dispatchLifecycle('install');

    expect(sw.addAll).toHaveBeenCalledTimes(1);
    const assets = sw.addAll.mock.calls[0]?.[0] ?? [];
    expect(assets).toEqual(['/', '/manifest.webmanifest', '/icons/icon-192.svg', '/icons/icon-512.svg']);
    expect(assets.some((asset) => asset.startsWith('/api'))).toBe(false);
  });

  it('bypass /api/*, /healthz, non-GET, dan cross-origin tanpa cache.put', async () => {
    const sw = setupServiceWorker();
    const bypassed: FakeRequest[] = [
      { method: 'GET', url: 'https://app.example/api/tasks?q=&priority=' },
      { method: 'GET', url: 'https://app.example/api/auth/me' },
      { method: 'GET', url: 'https://app.example/healthz' },
      { method: 'POST', url: 'https://app.example/api/tasks' },
      { method: 'PATCH', url: 'https://app.example/api/tasks/1' },
      { method: 'DELETE', url: 'https://app.example/api/tasks/1' },
      { method: 'GET', url: 'https://cdn.example/script.js' },
      { method: 'GET', url: 'https://app.example/%61pi/tasks' },
      { method: 'GET', url: 'https://app.example/%61pi/auth/me' },
      { method: 'GET', url: 'https://app.example//api/tasks' },
      { method: 'GET', url: 'https://app.example/login?leak=1' },
      { method: 'GET', url: 'https://app.example/login' },
      { method: 'GET', url: 'https://app.example/assets/app.js?v=1' },
    ];

    for (const request of bypassed) {
      const handled = await sw.dispatchFetch(request);
      expect(handled).toBe(false);
    }

    expect(sw.fetchMock).not.toHaveBeenCalled();
    expect(sw.match).not.toHaveBeenCalled();
    expect(sw.put).not.toHaveBeenCalled();
  });

  it('tolak cache.put untuk response redirected, no-store, private, atau URL terlarang', async () => {
    const cases = [
      { name: 'redirected', response: { ok: true, type: 'basic', redirected: true } },
      { name: 'no-store', response: { ok: true, type: 'basic', headers: new Headers({ 'Cache-Control': 'no-store' }) } },
      { name: 'private', response: { ok: true, type: 'basic', headers: new Headers({ 'Cache-Control': 'private, max-age=0' }) } },
      { name: 'disallowed-url', response: { ok: true, type: 'basic', url: 'https://app.example/api/tasks' } },
      { name: 'cross-origin-url', response: { ok: true, type: 'basic', url: 'https://cdn.example/assets/app.js' } },
    ];

    for (const item of cases) {
      const sw = setupServiceWorker();
      const response = {
        ...item.response,
        clone() {
          return this;
        },
      };
      sw.fetchMock.mockImplementationOnce(async () => response);
      const handled = await sw.dispatchFetch({ method: 'GET', url: 'https://app.example/assets/app.js' });
      expect(handled, item.name).toBe(true);
      expect(sw.put, item.name).not.toHaveBeenCalled();
    }
  });

  it('navigasi offline /?workspace=1 memakai cached / app shell tanpa cache.put', async () => {
    const sw = setupServiceWorker();
    const shellResponse = { ok: true, type: 'basic', body: 'shell' };
    sw.match.mockImplementation(async (request: FakeRequest | string) =>
      request === '/' || request === '/index.html' ? shellResponse : undefined
    );
    sw.fetchMock.mockRejectedValueOnce(new Error('offline'));

    const handled = await sw.dispatchFetch({
      method: 'GET',
      url: 'https://app.example/?workspace=1',
      mode: 'navigate',
    });

    expect(handled).toBe(true);
    expect(sw.match).toHaveBeenCalledWith('/');
    expect(sw.put).not.toHaveBeenCalled();
  });

  it('/api/tasks?workspace_id=1 tetap tidak di-intercept atau di-cache termasuk mode navigate', async () => {
    const sw = setupServiceWorker();
    for (const request of [
      { method: 'GET', url: 'https://app.example/api/tasks?workspace_id=1' },
      { method: 'GET', url: 'https://app.example/api/tasks?workspace_id=1', mode: 'navigate' },
    ]) {
      const handled = await sw.dispatchFetch(request);
      expect(handled).toBe(false);
    }
    expect(sw.fetchMock).not.toHaveBeenCalled();
    expect(sw.match).not.toHaveBeenCalled();
    expect(sw.put).not.toHaveBeenCalled();
  });

  it('cache aset shell same-origin GET dan tidak pernah menyentuh path terlarang', async () => {
    const sw = setupServiceWorker();
    const handled = await sw.dispatchFetch({ method: 'GET', url: 'https://app.example/assets/app.js' });
    expect(handled).toBe(true);
    expect(sw.put).toHaveBeenCalledTimes(1);
    const putRequest = sw.put.mock.calls[0]?.[0];
    expect(putRequest?.url).toBe('https://app.example/assets/app.js');
    expect(putRequest?.url).not.toContain('/api/');
    expect(putRequest?.url).not.toContain('/healthz');
  });
});
