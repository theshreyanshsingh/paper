const pattern = /^https:\/\/meet\.google\.com\//;

export function matchGoogleMeetUrl(url: string): boolean {
  return pattern.test(url);
}

export function mountGoogleMeet(): void {
  const root = document.createElement('div');
  root.id = 'paper-panel-root';
  root.style.position = 'fixed';
  root.style.top = '96px';
  root.style.right = '16px';
  root.style.zIndex = '2147483640';
  root.style.width = '320px';
  root.style.padding = '12px';
  root.style.background = '#ffffff';
  root.style.color = '#171717';
  root.style.fontSize = '12px';
  root.style.border = '1px solid #e5e5e5';
  root.style.borderRadius = '8px';
  root.style.boxShadow = '0 1px 2px rgba(0,0,0,0.04)';
  root.textContent = 'Paper: ready (workspace capture hooks next)';
  if (!document.getElementById('paper-panel-root')) {
    document.body.appendChild(root);
  }
}
