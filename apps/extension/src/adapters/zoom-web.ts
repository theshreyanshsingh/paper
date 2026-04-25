const pattern = /^https:\/\/[a-z0-9.-]*zoom\.us\//i;

export function matchZoomUrl(url: string): boolean {
  return pattern.test(url);
}

export function mountZoom(): void {
  const n = document.getElementById('paper-panel-root');
  if (n) return;
  const root = document.createElement('div');
  root.id = 'paper-panel-root';
  root.style.position = 'fixed';
  root.style.bottom = '16px';
  root.style.right = '16px';
  root.style.zIndex = '2147483640';
  root.style.padding = '12px';
  root.style.background = '#ffffff';
  root.style.color = '#171717';
  root.style.fontSize = '12px';
  root.style.border = '1px solid #e5e5e5';
  root.style.borderRadius = '8px';
  root.style.boxShadow = '0 1px 2px rgba(0,0,0,0.04)';
  root.textContent = 'Paper: ready on Zoom web';
  document.body.appendChild(root);
}
