import { app, BrowserWindow, clipboard, dialog, ipcMain, net, safeStorage, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, verify } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { checkDialogueUpdate, externalLinks } from './src/release.ts';
import { checkGeminiKey, normalizeGeminiKey, type GeminiKeyResult } from './server/audio/geminiKey.ts';
import { KeyVault } from './keyVault.ts';

if (!app.commandLine.hasSwitch('user-data-dir')) {
  const profile = path.join(app.getPath('appData'), 'استودیوی دیالوگ زرند');
  fs.mkdirSync(profile, { recursive: true });
  app.setPath('userData', profile);
}
const origin = 'http://127.0.0.1:39421';
let window: BrowserWindow | null = null;
let activationWindow: BrowserWindow | null = null;
let activationMachineCode = '';
let finishActivation: ((result: boolean) => void) | null = null;
let licenseActive = false;
const settings = () => path.join(app.getPath('userData'), 'gemini-key.bin');
const vault = () => new KeyVault(path.join(app.getPath('userData'), 'api-keys.bin'));
const licenseFile = () => path.join(app.getPath('userData'), 'license.zaranim');

function getMachineCode(): string {
  const result = execFileSync('reg.exe', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'], { encoding: 'utf8', windowsHide: true });
  const machineGuid = result.match(/MachineGuid\s+REG_SZ\s+([^\r\n]+)/i)?.[1]?.trim();
  if (!machineGuid) throw new Error('شناسهٔ دستگاه در ویندوز در دسترس نیست.');
  return createHash('sha256').update(`DIALOGUE-OFFLINE-LICENSE:${machineGuid}`).digest('hex').slice(0, 24).toUpperCase();
}

function validateLicense(raw: string): boolean {
  try {
    const { payload, signature } = JSON.parse(raw);
    const data = Buffer.from(payload, 'base64url');
    const publicKey = fs.readFileSync(path.join(app.getAppPath(), 'license-public.pem'));
    if (!verify(null, data, publicKey, Buffer.from(signature, 'base64url'))) return false;
    const license = JSON.parse(data.toString('utf8'));
    return license.version === 2
      && license.product === 'com.zaranim.dialoguestudio'
      && typeof license.licenseId === 'string' && license.licenseId.length >= 16
      && typeof license.customer === 'string' && !!license.customer.trim()
      && license.machineCode === getMachineCode()
      && (license.expires === null || (Number.isFinite(Date.parse(license.expires)) && Date.parse(license.expires) > Date.now()));
  } catch {
    return false;
  }
}

async function activate() {
  if (fs.existsSync(licenseFile()) && validateLicense(fs.readFileSync(licenseFile(), 'utf8'))) return true;
  let machineCode = 'شناسه دستگاه در دسترس نیست';
  try { machineCode = getMachineCode(); } catch { /* shown in activation page */ }
  activationMachineCode = machineCode;
  return new Promise<boolean>((resolve) => {
    let finished = false;
    const finish = (result: boolean) => {
      if (finished) return;
      finished = true;
      finishActivation = null;
      activationWindow?.close();
      activationWindow = null;
      resolve(result);
    };
    finishActivation = finish;
    activationWindow = new BrowserWindow({
      title: 'فعال‌سازی دیالوگ', width: 760, height: 680, minWidth: 620, minHeight: 600,
      resizable: true, autoHideMenuBar: true, backgroundColor: '#071021',
      webPreferences: { preload: path.join(app.getAppPath(), 'dist-electron', 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
    });
    activationWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    activationWindow.on('closed', () => finish(false));
    ipcMain.once('activation:ready', (event) => {
      if (event.sender === activationWindow?.webContents) event.sender.send('activation:details', machineCode);
    });
    activationWindow.loadFile(path.join(app.getAppPath(), 'dist', 'activation.html'));
    activationWindow.show();
  });
}

const isActivationSender = (event: Electron.IpcMainInvokeEvent) => !!activationWindow && event.sender === activationWindow.webContents;
ipcMain.handle('activation:copy-code', (event) => {
  if (!isActivationSender(event)) return false;
  clipboard.writeText(activationMachineCode);
  return true;
});
ipcMain.handle('activation:request-license', async (event) => {
  if (!isActivationSender(event)) return false;
  const subject = encodeURIComponent('درخواست لایسنس رسمی دیالوگ');
  const body = encodeURIComponent(`سلام،\nبرای این دستگاه درخواست لایسنس آفلاین دارم.\nکد دستگاه: ${activationMachineCode}\nنام خریدار: `);
  await shell.openExternal(`mailto:mojtaba0150@yahoo.com?subject=${subject}&body=${body}`).catch(() => undefined);
  return true;
});
ipcMain.handle('activation:select-license', async (event) => {
  if (!isActivationSender(event)) return 'untrusted';
  const selection = await dialog.showOpenDialog(activationWindow!, { title: 'انتخاب فایل لایسنس', buttonLabel: 'فعال‌سازی', filters: [{ name: 'لایسنس دیالوگ', extensions: ['zaranim'] }], properties: ['openFile'] });
  if (selection.canceled) return 'cancelled';
  try {
    const raw = fs.statSync(selection.filePaths[0]).size <= 8192 ? fs.readFileSync(selection.filePaths[0], 'utf8') : '';
    if (!validateLicense(raw)) return 'invalid';
    fs.writeFileSync(licenseFile(), raw);
    finishActivation?.(true);
    return 'activated';
  } catch { return 'invalid'; }
});
ipcMain.handle('activation:exit', (event) => {
  if (!isActivationSender(event)) return false;
  activationWindow?.close();
  return true;
});

function trusted(event: Electron.IpcMainInvokeEvent) {
  if (!licenseActive || event.sender !== window?.webContents || !event.senderFrame?.url.startsWith(origin + '/')) {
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
ipcMain.handle('get-license-machine-code', (event) => {
  trusted(event);
  return getMachineCode();
});
ipcMain.handle('get-gemini-key', (event) => {
  trusted(event);
  return process.env.GEMINI_API_KEY ? 'configured' : '';
});
ipcMain.handle('key-vault:list', (event) => { trusted(event); return vault().list(); });
ipcMain.handle('key-vault:save', (event, provider, name, key) => {
  trusted(event);
  if (provider === 'gemini') {
    key = normalizeGeminiKey(key);
    if (!key) throw Error('قالب کلید Gemini معتبر نیست.');
  }
  return vault().save(provider, name, key);
});
ipcMain.handle('key-vault:select', (event, id) => { trusted(event); return vault().select(id); });
ipcMain.handle('key-vault:remove', (event, id) => { trusted(event); return vault().remove(id); });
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
    vault().save('gemini', 'کلید Gemini ' + new Date().toLocaleString('fa-IR'), key);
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
  licenseActive = await activate();
  if (!licenseActive) {
    app.quit();
    return;
  }
  try { vault().load(settings()); } catch { console.warn('Key vault could not be opened.'); }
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
      if (target.href === 'https://mahak-charity.org/online-payment' || target.href === 'https://huggingface.co/mehdi-hf/tiny-ava') {
        shell.openExternal(target.toString());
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
