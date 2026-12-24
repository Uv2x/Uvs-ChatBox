// The window with VRChat's own login page, for vrchatLogin.ts. It is a plain
// browser window: nothing of this app runs in it and nothing typed is read.
// The only thing taken from it is the login VRChat gives once it is done. What
// the window kept is in memory, and wiped when it closes.

import { BrowserWindow, session, type Cookie } from 'electron';
import log from 'electron-log';
import { isVrchatPage } from './vrchatLogin';

const LOGIN_PAGE = 'https://vrchat.com/home/login';
const PARTITION = 'vrchat-login'; // no "persist:": never written to disk
const SETTLE_MS = 800;

export interface LoginWindow {
  show(): void;
  close(): void;
}

/** @param onLogin the login so far; it can still miss the second step.
 *  @param onClosed the window is gone, by the player or by close(). */
export function openLoginWindow(
  parent: BrowserWindow | null,
  onLogin: (cookies: string[]) => void,
  onClosed: () => void,
): LoginWindow {
  const ses = session.fromPartition(PARTITION);
  ses.setPermissionRequestHandler((_wc, _permission, answer) => answer(false));
  ses.setPermissionCheckHandler(() => false);
  const noDownload = (e: Electron.Event) => e.preventDefault();
  ses.on('will-download', noDownload);

  const w = new BrowserWindow({
    width: 520,
    height: 760,
    parent: parent ?? undefined,
    autoHideMenuBar: true,
    title: 'vrchat.com',
    webPreferences: {
      session: ses,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      devTools: false,
    },
  });
  w.removeMenu();

  let timer: NodeJS.Timeout | null = null;
  const look = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      ses.cookies
        .get({ url: 'https://vrchat.com/' })
        .then((all) => {
          const mine = all.filter((c) => c.name === 'auth' || c.name === 'twoFactorAuth');
          if (!w.isDestroyed() && mine.some((c) => c.name === 'auth'))
            onLogin(mine.map((c) => `${c.name}=${c.value}`));
        })
        .catch(() => undefined);
    }, SETTLE_MS);
  };
  const changed = (_e: Electron.Event, c: Cookie, _why: string, removed: boolean) => {
    if (!removed && (c.name === 'auth' || c.name === 'twoFactorAuth')) look();
  };
  ses.cookies.on('changed', changed);

  // There is no address bar, so the title says whose page this is.
  const wc = w.webContents;
  w.on('page-title-updated', (e) => e.preventDefault());
  const where = () => {
    try {
      w.setTitle(new URL(wc.getURL()).host);
    } catch {
      /* nothing loaded yet */
    }
    look();
  };
  wc.on('did-navigate', where);
  wc.on('did-navigate-in-page', where);
  const onlyVrchat = (e: Electron.Event<{ url: string; isMainFrame: boolean }>) => {
    if (e.isMainFrame && !isVrchatPage(e.url)) e.preventDefault();
  };
  wc.on('will-navigate', onlyVrchat);
  wc.on('will-redirect', onlyVrchat);
  wc.setWindowOpenHandler(({ url }) => {
    if (isVrchatPage(url)) void w.loadURL(url).catch(() => undefined);
    return { action: 'deny' };
  });

  w.on('closed', () => {
    if (timer) clearTimeout(timer);
    ses.cookies.removeListener('changed', changed);
    ses.removeListener('will-download', noDownload);
    ses.clearStorageData().catch(() => undefined);
    onClosed();
  });
  w.loadURL(LOGIN_PAGE).catch((e: Error) => log.warn('[vrchat login] page:', e.message));
  return {
    show: () => {
      if (!w.isDestroyed()) w.show();
    },
    close: () => {
      if (!w.isDestroyed()) w.destroy();
    },
  };
}
