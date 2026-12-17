import { safeStorage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

type Provider = 'gemini' | 'textread';
type Entry = { id: string; provider: Provider; name: string; key: string };
type Vault = { entries: Entry[]; active: Partial<Record<Provider,string>> };
const allowed = (p: unknown): p is Provider => p === 'gemini' || p === 'textread';

export class KeyVault {
  constructor(private file: string) {}
  private read(): Vault {
    if (!fs.existsSync(this.file)) return { entries: [], active: {} };
    if (!safeStorage.isEncryptionAvailable()) throw Error('secure_storage_unavailable');
    return JSON.parse(safeStorage.decryptString(fs.readFileSync(this.file)));
  }
  private write(v: Vault) {
    if (!safeStorage.isEncryptionAvailable()) throw Error('secure_storage_unavailable');
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const pending = this.file + '.pending';
    fs.writeFileSync(pending, safeStorage.encryptString(JSON.stringify(v)));
    fs.renameSync(pending, this.file);
    this.apply(v);
  }
  private apply(v: Vault) {
    for (const [provider, env] of [['gemini','GEMINI_API_KEY'], ['textread','TEXTREAD_API_KEY']] as const) {
      const e = v.entries.find(x => x.provider === provider && x.id === v.active[provider]);
      if (e) process.env[env] = e.key;
      else delete process.env[env];
    }
  }
  load(legacyFile: string) {
    if (!fs.existsSync(this.file) && fs.existsSync(legacyFile) && safeStorage.isEncryptionAvailable()) {
      const key = safeStorage.decryptString(fs.readFileSync(legacyFile));
      this.write({ entries: [{ id: 'legacy', provider: 'gemini', name: 'کلید قبلی Gemini', key }], active: { gemini: 'legacy' } });
    } else if (fs.existsSync(this.file)) this.apply(this.read());
  }
  list() {
    const v = this.read();
    return { entries: v.entries.map(({id,provider,name}) => ({id,provider,name})), active: v.active };
  }
  save(provider: unknown, name: unknown, key: unknown) {
    if (!allowed(provider) || typeof name !== 'string' || typeof key !== 'string') throw Error('invalid');
    const cleanName = name.trim(), cleanKey = key.trim();
    if (!cleanName || cleanName.length > 80 || !cleanKey || cleanKey.length > 512 || /\s/.test(cleanKey)) throw Error('invalid');
    const v = this.read(), id = randomUUID();
    v.entries.push({id,provider,name:cleanName,key:cleanKey});
    v.active[provider] = id;
    this.write(v);
    return this.list();
  }
  select(id: string) {
    const v = this.read(), e = v.entries.find(x=>x.id===id);
    if (!e) throw Error('invalid');
    v.active[e.provider] = id; this.write(v); return this.list();
  }
  remove(id: string) {
    const v = this.read(), e = v.entries.find(x=>x.id===id);
    if (!e) throw Error('invalid');
    v.entries = v.entries.filter(x=>x.id!==id);
    if (v.active[e.provider] === id) delete v.active[e.provider];
    this.write(v); return this.list();
  }
}
