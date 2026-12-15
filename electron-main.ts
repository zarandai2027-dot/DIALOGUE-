import { app, BrowserWindow, dialog, ipcMain, net, safeStorage, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { checkDialogueUpdate, externalLinks } from './src/release.ts';
import { checkGeminiKey, normalizeGeminiKey, type GeminiKeyResult } from './server/audio/geminiKey.ts';

if (!app.commandLine.hasSwitch('user-data-dir')) {
  const profile = path.join(app.getPath('appData'), 'استودیوی دیالوگ زرند');
  fs.mkdirSync(profile, { recursive: true });
  app.setPath('userData', profile);
}
const origin = 'http://127.0.0.1:39421';
let window: BrowserWindow | null = null;
const settings = () => path.join(app.getPath('userData'), 'gemini-key.bin');

function trusted(event: Electron.IpcMainInvokeEvent) {
  if (event.sender !== window?.webContents || !event.senderFrame?.url.startsWith(origin + '/')) {
    throw new Error('درخواست از پنجرهٔ استودیو ارسال نشده است.');
  }
}

ipcMain.handle('open-external', (event, destination: string) => {
  trusted(event);
  if (!Object.hasOwn(externalLinks, destination)) return;
  return shell.openExternal(externalLinks[destination as keyof typeof externalLinks]);
});
ipcMain.handle('send-contact-email', async (event, input: unknown) => {
  trusted(event);
  if (!input || typeof input !== 'object') return false;
  const message = input as Record<string, unknown>;
  const name = typeof message.name === 'string' ? message.name.trim().slice(0, 120) : '';
  const replyEmail = typeof message.email === 'string' ? message.email.trim().slice(0, 254) : '';
  const subject = typeof message.subject === 'string' ? message.subject.trim().slice(0, 160) : '';
  const body = typeof message.message === 'string' ? message.message.trim().slice(0, 5000) : '';
  if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(replyEmail) || !body) return false;
  const mailSubject = encodeURIComponent(subject || 'پیام از نرم‌افزار دیالوگ');
  const mailBody = encodeURIComponent(`نام: ${name}\nایمیل پاسخ: ${replyEmail}\n\n${body}`);
  await shell.openExternal(`mailto:mojtaba0150@yahoo.com?subject=${mailSubject}&body=${mailBody}`);
  return true;
});
ipcMain.handle('check-for-update', (event) => {
  trusted(event);
  return checkDialogueUpdate(app.getVersion(), (url, init) =>
    net.fetch(url instanceof URL ? url.toString() : url as string | Request, init));
});
ipcMain.handle('get-gemini-key', (event) => {
  trusted(event);
  return process.env.GEMINI_API_KEY ? 'configured' : '';
});
let savingKey = false;
ipcMain.handle('set-gemini-key', async (event, value: unknown): Promise<GeminiKeyResult> => {
  trusted(event);
  const key = normalizeGeminiKey(value);
  if (!key) return 'format';
  if (!safeStorage.isEncryptionAvailable() || savingKey) return 'storage';

  savingKey = true;
  try {
    const check = await checkGeminiKey(key);
    if (check !== 'accepted') return check;
    const pending = settings() + '.pending';
    fs.writeFileSync(pending, safeStorage.encryptString(key));
    fs.renameSync(pending, settings());
    process.env.GEMINI_API_KEY = key;
    return 'saved';
  } catch {
    return 'storage';
  } finally {
    savingKey = false;
  }
});
ipcMain.handle('dialog-open', (event, options) => {
  trusted(event);
  return dialog.showOpenDialog(window!, options);
});
ipcMain.handle('dialog-save', (event, options) => {
  trusted(event);
  return dialog.showSaveDialog(window!, options);
});
ipcMain.handle('save-audio-file', async (event, data: number[], filename: string) => {
  trusted(event);
  if (!Array.isArray(data) || data.length > 100_000_000 || path.basename(filename) !== filename) return false;
  const target = await dialog.showSaveDialog(window!, { defaultPath: filename });
  if (target.canceled || !target.filePath) return false;
  await fs.promises.writeFile(target.filePath, Buffer.from(data));
  return true;
});

async function openStudio() {
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  if (safeStorage.isEncryptionAvailable() && fs.existsSync(settings())) {
    process.env.GEMINI_API_KEY = safeStorage.decryptString(fs.readFileSync(settings()));
  }
  process.env.ZARANIM_DESKTOP = '1';
  process.env.ZARANIM_DATA_DIR = path.join(app.getPath('userData'), 'data');
  process.env.ZARANIM_APP_DIR = app.getAppPath();
  process.env.ZARANIM_DIST_DIR = path.join(app.getAppPath(), 'dist');
  process.env.NODE_ENV = 'production';

  const serverModule = './server.mjs';
  const { startServer } = await import(serverModule) as typeof import('./server.ts');
  const server = await startServer();
  app.once('will-quit', () => server.close());
  window = new BrowserWindow({
    title: 'دیالوگ',
    width: 1440,
    icon: path.join(app.getAppPath(), 'assets', 'dialogue.ico'),
    height: 900,
    minWidth: 740,
    minHeight: 540,
    webPreferences: {
      preload: path.join(app.getAppPath(), 'dist-electron', 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const target = new URL(url);
      if ((target.protocol === 'https:' && target.hostname === 'donofa.com' && target.pathname.replace(/\/$/, '') === '/dialogue') ||
          target.toString() === externalLinks.github || target.toString() === externalLinks.github + '/' ||
          target.toString() === externalLinks.contact) {
        void shell.openExternal(target.toString());
      }
    } catch { /* ignore invalid external URLs */ }
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, url) => {
    if (new URL(url).origin !== origin) event.preventDefault();
  });
  await window.loadURL(origin);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => window?.focus());
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(openStudio).catch(() => {
    dialog.showErrorBox('دیالوگ', 'راه‌اندازی استودیو ممکن نشد. برنامه را ببندید و دوباره امتحان کنید.');
    app.quit();
  });
}
