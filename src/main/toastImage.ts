// Draws a headset notification (shared/toastCard.ts) as a picture. A window
// nobody sees does it: that way emoji have their colours, which the drawing
// tools of the SteamVR helper don't give.

import { BrowserWindow } from 'electron';
import log from 'electron-log';
import { CARD_H, CARD_W, toastHtml, type Toast } from '../shared/toastCard';

const GIVE_UP_MS = 4_000;

/** The card as a PNG, or null when it couldn't be drawn. */
export async function toastImage(toast: Toast): Promise<Buffer | null> {
  let page: BrowserWindow | null = null;
  try {
    page = new BrowserWindow({
      width: CARD_W,
      height: CARD_H,
      show: false,
      frame: false,
      transparent: true,
      webPreferences: {
        offscreen: true,
        javascript: false,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    const contents = page.webContents;
    const drawn = new Promise<Buffer | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), GIVE_UP_MS);
      let loaded = false;
      contents.on('paint', (_e, _area, image) => {
        if (!loaded || image.isEmpty()) return;
        clearTimeout(timer);
        resolve(image.toPNG());
      });
      contents.once('did-finish-load', () => {
        loaded = true;
        contents.invalidate();
      });
    });
    await page.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(toastHtml(toast))}`);
    return await drawn;
  } catch (e) {
    log.warn('[toastImage]', e instanceof Error ? e.message : String(e));
    return null;
  } finally {
    if (page && !page.isDestroyed()) page.destroy();
  }
}
