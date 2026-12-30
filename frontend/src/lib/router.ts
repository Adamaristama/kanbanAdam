export function getPathname(): string {
  return window.location.pathname;
}

export function navigate(path: string, replace = false): void {
  if (window.location.pathname === path) return;
  if (replace) {
    window.history.replaceState({}, '', path);
  } else {
    window.history.pushState({}, '', path);
  }
  window.dispatchEvent(new Event('app:navigate'));
}
