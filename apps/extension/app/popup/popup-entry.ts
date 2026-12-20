import { ensurePaperFont } from '../../src/lib/paper-font';
import { startPaperUi } from './main';

// Opened as Chrome's toolbar popup (not the stand-alone window): fixed width, height from content.
if (new URLSearchParams(location.search).get('ui') === 'popup') {
  document.documentElement.classList.add('paper-popup');
}
void ensurePaperFont(document);
void startPaperUi();
