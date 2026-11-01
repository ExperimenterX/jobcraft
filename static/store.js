// Everything a user owns (profile, prompts, settings, predefined resumes) lives in this browser's IndexedDB,
// in a database named after the signed-in email. The server keeps none of it.
const userState = {
  email: '',
  profileText: '',
  prompts: {resume: '', resume_preset: '', cover_letter: '', job_match: ''},
  settings: {
    provider: '',
    tracking: false,
    filenamePrefix: '',
    setupComplete: false,
    byok: {kind: '', model: '', hasKey: false, last4: ''},
  },
};

const Store = (() => {
  let db = null;
  // Private browsing modes can block IndexedDB; the app then works for the session without saving.
  const memory = {kv: new Map(), presets: new Map()};
  let persistent = true;

  const wrap = request => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const store = (name, mode = 'readonly') => db.transaction(name, mode).objectStore(name);

  async function open(email) {
    userState.email = email;
    try {
      db = await new Promise((resolve, reject) => {
        const opening = indexedDB.open(`jobcraft:${email}`, 1);
        opening.onupgradeneeded = () => {
          opening.result.createObjectStore('kv');
          opening.result.createObjectStore('presets', {keyPath: 'name'});
        };
        opening.onsuccess = () => resolve(opening.result);
        opening.onerror = () => reject(opening.error);
      });
    } catch {
      persistent = false;
    }
    return persistent;
  }

  const get = async key => persistent ? wrap(store('kv').get(key)) : memory.kv.get(key);
  const set = async (key, value) => {
    if (persistent) await wrap(store('kv', 'readwrite').put(value, key));
    else memory.kv.set(key, value);
  };

  const remove = async key => {
    if (persistent) await wrap(store('kv', 'readwrite').delete(key));
    else memory.kv.delete(key);
  };
  const folder = {get: () => get('folder'), save: handle => set('folder', handle), clear: () => remove('folder')};

  const presets = {
    async list() {
      const all = persistent ? await wrap(store('presets').getAll()) : [...memory.presets.values()];
      return all.map(({name, updated}) => ({name, updated})).sort((a, b) => a.name.localeCompare(b.name, undefined, {sensitivity: 'base'}));
    },
    async get(name) { return persistent ? wrap(store('presets').get(name)) : memory.presets.get(name); },
    async put(name, data) {
      const record = {name, data, updated: Date.now()};
      if (persistent) await wrap(store('presets', 'readwrite').put(record));
      else memory.presets.set(name, record);
    },
    async remove(name) {
      if (persistent) await wrap(store('presets', 'readwrite').delete(name));
      else memory.presets.delete(name);
    },
  };

  async function loadUserState() {
    const [profile, prompts, settings] = await Promise.all([get('profile'), get('prompts'), get('settings')]);
    userState.profileText = profile || '';
    Object.assign(userState.prompts, prompts || {});
    Object.assign(userState.settings, settings || {});
    userState.settings.byok = {...{kind: '', model: '', hasKey: false, last4: ''}, ...(settings?.byok || {})};
  }

  const saveProfile = text => { userState.profileText = text; return set('profile', text); };
  const savePrompts = () => set('prompts', {...userState.prompts});
  const saveSettings = () => set('settings', JSON.parse(JSON.stringify(userState.settings)));

  const toBase64 = buffer => {
    let binary = '';
    new Uint8Array(buffer).forEach(byte => { binary += String.fromCharCode(byte); });
    return btoa(binary);
  };
  const fromBase64 = text => Uint8Array.from(atob(text), char => char.charCodeAt(0)).buffer;

  // One JSON file with everything, so a user can back up, move browsers, or recover after clearing site data.
  async function exportAll() {
    const records = [];
    for (const {name} of await presets.list()) {
      const record = await presets.get(name);
      records.push({name, data: toBase64(record.data)});
    }
    return {
      app: 'jobcraft', version: 1, exported: new Date().toISOString(),
      profile: userState.profileText, prompts: {...userState.prompts},
      settings: {tracking: userState.settings.tracking, provider: userState.settings.provider},
      presets: records,
    };
  }

  async function importAll(bundle) {
    if (!bundle || bundle.app !== 'jobcraft') throw new Error('This is not a Job Craft backup file.');
    if (typeof bundle.profile === 'string') await saveProfile(bundle.profile);
    if (bundle.prompts) { Object.assign(userState.prompts, bundle.prompts); await savePrompts(); }
    if (bundle.settings) {
      if (typeof bundle.settings.tracking === 'boolean') userState.settings.tracking = bundle.settings.tracking;
      if (bundle.settings.provider) userState.settings.provider = bundle.settings.provider;
      await saveSettings();
    }
    for (const record of bundle.presets || []) await presets.put(record.name, fromBase64(record.data));
  }

  // Asks the browser not to evict this data when storage runs low.
  const requestPersistence = () => navigator.storage?.persist?.().catch(() => false);

  return {toBase64, fromBase64, open, get, set, presets, loadUserState,
    getFolder: folder.get, saveFolder: folder.save, clearFolder: folder.clear, saveProfile, savePrompts, saveSettings, exportAll, importAll, requestPersistence,
    isPersistent: () => persistent};
})();

function profileObject() {
  try {
    const profile = JSON.parse(userState.profileText);
    if (!profile || typeof profile !== 'object' || Array.isArray(profile)) throw new Error('not an object');
    return profile;
  } catch {
    throw new Error('Your master profile is missing or is not valid JSON. Open Profile & prompts, Master profile.');
  }
}

const promptsPayload = () => ({...userState.prompts});
// Empty means "the server's default engine".
const aiProvider = () => userState.settings.provider || '';

// Turns a JSON.parse failure into "Line 5, column 3: ..." plus the offending line and its position,
// whichever way the browser words the error.
function describeJsonError(text, error) {
  const raw = String(error?.message || error);
  let position = null;
  let line = null;
  let column = null;
  const at = raw.match(/position (\d+)/i);
  if (at) position = Number(at[1]);
  const lc = raw.match(/line (\d+) column (\d+)/i);
  if (lc) { line = Number(lc[1]); column = Number(lc[2]); }
  if (position !== null && line === null) {
    const before = text.slice(0, position);
    line = before.split('\n').length;
    column = position - before.lastIndexOf('\n');
  } else if (position === null && line !== null) {
    const lines = text.split('\n');
    position = lines.slice(0, line - 1).reduce((total, current) => total + current.length + 1, 0) + column - 1;
  }
  let reason = raw
    .replace(/\s+in JSON at position \d+(\s*\(line \d+ column \d+\))?/i, '')
    .replace(/\s+at position \d+/i, '')
    .replace(/\s*\(line \d+ column \d+\)/i, '')
    .replace(/\s+at line \d+ column \d+ of the JSON data/i, '')
    .replace(/^JSON\.parse:\s*/i, '')
    .trim();
  if (/end of (the )?JSON|unterminated|unexpected end/i.test(reason)) reason = 'The text ends too early. A closing bracket, brace or quote is probably missing.';
  const snippet = line !== null ? (text.split('\n')[line - 1] || '').trim().slice(0, 80) : '';
  const where = line !== null ? `Line ${line}, column ${column}: ` : '';
  return {
    position, line, column, reason,
    text: `${where}${reason}${snippet ? `\n    ${snippet}` : ''}\nCheck for a missing comma, quote or bracket near there.`,
  };
}

// Puts the cursor on the problem so the user can see it immediately.
function pointToJsonError(field, info) {
  if (info.position === null) return;
  field.focus();
  field.setSelectionRange(info.position, Math.min(field.value.length, info.position + 1));
  const lineHeight = parseFloat(getComputedStyle(field).lineHeight) || 18;
  if (info.line) field.scrollTop = Math.max(0, (info.line - 3) * lineHeight);
}
