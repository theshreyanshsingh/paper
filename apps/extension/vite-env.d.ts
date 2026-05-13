/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** When `'1'`/`'true'`, keep localhost API/app overrides from chrome.storage (watch-all sets this). */
  readonly VITE_ALLOW_LOOPBACK_APP_STORAGE?: string;
}
