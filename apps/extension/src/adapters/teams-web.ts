const patterns = [
  /^https:\/\/teams\.microsoft\.com\//,
  /^https:\/\/teams\.live\.com\//,
  /^https:\/\/([a-z0-9-]+\.)*teams\.cloud\.microsoft\//i,
];

export function matchTeamsUrl(url: string): boolean {
  return patterns.some((p) => p.test(url));
}

export function mountTeams(): void {
  const n = document.getElementById('paper-panel-root');
  if (n) return;
  const root = document.createElement('div');
  root.id = 'paper-panel-root';
  root.style.position = 'fixed';
  root.style.top = '120px';
  root.style.right = '16px';
  root.style.zIndex = '2147483640';
  root.style.padding = '12px';
  root.style.background = '#ffffff';
  root.style.color = '#171717';
  root.style.fontSize = '12px';
  root.style.border = '1px solid #e5e5e5';
  root.style.borderRadius = '8px';
  root.style.boxShadow = 'none';
  root.textContent = 'Paper: ready on Microsoft Teams (web)';
  document.body.appendChild(root);
}
