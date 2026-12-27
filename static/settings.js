// The Profile & prompts menu: everything here is stored in this browser (see store.js).
let defaultsCache = null;
let providerInfo = null;

async function getDefaults() {
  if (!defaultsCache) {
    const response = await fetch('/api/defaults');
    const result = await response.json();
    if (!response.ok) throw new Error(result.detail || 'Could not load the defaults.');
    defaultsCache = result;
  }
  return defaultsCache;
}

// Copies text and says whether it worked. The Clipboard API can be refused (focus, permissions), so a
// hidden-textarea copy is the fallback.
async function copyToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch { /* try the fallback */ }
  const helper = document.createElement('textarea');
  helper.value = text;
  helper.setAttribute('readonly', '');
  helper.style.cssText = 'position:fixed;top:0;left:0;opacity:0;';
  document.body.appendChild(helper);
  helper.select();
  let copied = false;
  try { copied = document.execCommand('copy'); } catch { copied = false; }
  helper.remove();
  return copied;
}

// Copy button behaviour: shows the result briefly, then goes back so it can be used again.
async function copyWithFeedback(button, text, source) {
  const label = button.querySelector('span');
  const idle = button.dataset.idleLabel || (button.dataset.idleLabel = label.textContent);
  clearTimeout(button.feedbackTimer);
  const copied = await copyToClipboard(text);
  // If the browser refuses, reveal the text so it can be selected and copied by hand.
  if (!copied && source) { source.hidden = false; source.focus(); source.select(); }
  label.textContent = copied ? 'Copied' : "Couldn't copy. Press Ctrl+C";
  button.classList.toggle('is-copied', copied);
  button.feedbackTimer = setTimeout(() => {
    label.textContent = idle;
    button.classList.remove('is-copied');
  }, copied ? 2000 : 5000);
}

const profileTemplateText = defaults => JSON.stringify(defaults.profile_template, null, 2);

// Instructions the user can paste into any AI chat, together with their resumes, to get a ready profile.
function profileGuideText(defaults) {
  return `I am setting up a "master profile" for a resume-writing tool. Read everything I give you (resumes, LinkedIn text, project notes, certificates) and combine it into ONE JSON object that follows the structure below exactly.

Rules:
- Return only the JSON, with no explanation and no Markdown fences.
- Use only facts that appear in my material. Never invent employers, dates, numbers, technologies or results. Leave a field as "" or [] when unknown.
- "experience" and "projects" use "facts": a list of specific, true statements. Include every detail you can find, and keep every number, scale and technology (users, latency, volume, cost or time saved, team size). The tool later rewrites facts into resume bullets.
- Put education newest first and write degrees as "MS Computer Science" or "BE Computer Science".
- "skills" groups skills into 3 to 5 categories, each a list of short names.
- Use full https:// URLs for links.

Structure:
${profileTemplateText(defaults)}`;
}

// ---- AI engine ---------------------------------------------------------------------------------
async function loadProviderInfo() {
  const response = await fetch('/api/ai/providers');
  providerInfo = await response.json();
  if (!response.ok) throw new Error(providerInfo.detail || 'Could not load the AI engines.');
  const saved = providerInfo.byok;
  userState.settings.byok = {kind: saved.kind, model: saved.model, hasKey: saved.has_key, last4: saved.last4};
  ensureProvider();
}

// The chosen engine must be usable: a hosted one needs its key on the server, bring-your-own needs a saved key.
function providerUsable(id) {
  if (id === 'byok') return userState.settings.byok.hasKey;
  return Boolean(providerInfo?.hosted.find(item => item.id === id)?.available);
}

// The built-in engine is whichever hosted one the server prefers and has a key for.
function builtInProvider() {
  if (providerUsable(providerInfo.default)) return providerInfo.default;
  return providerInfo.hosted.find(item => item.available)?.id || '';
}

function ensureProvider() {
  if (userState.settings.provider === 'byok' && userState.settings.byok.hasKey) return;
  userState.settings.provider = builtInProvider() || providerInfo.default;
}

function engineName(id) {
  if (id === 'byok') {
    const saved = userState.settings.byok;
    const kind = providerInfo?.byok_kinds.find(item => item.id === saved.kind);
    return `Your own ${kind?.label || ''} key${saved.model ? ` (${saved.model})` : ''}`.replace('  ', ' ');
  }
  // Show what is really answering: the engine and its model, e.g. "Groq · openai/gpt-oss-120b".
  const hosted = providerInfo?.hosted.find(item => item.id === id);
  return hosted ? `Built-in engine · ${hosted.label} · ${hosted.model}` : 'Built-in engine';
}

// Two choices only: the ready-made engine, or your own key (provider and model are chosen inside).
function renderEngineChooser(container, onChange = () => {}) {
  const builtIn = builtInProvider();
  const builtInInfo = providerInfo.hosted.find(item => item.id === builtIn);
  const model = builtInInfo?.model;
  const label = builtInInfo?.label;
  const usingOwn = userState.settings.provider === 'byok';
  const cards = [
    {
      id: 'builtin', title: 'Built-in engine', disabled: !builtIn, selected: !usingOwn && Boolean(builtIn),
      text: builtIn ? `Ready to use, nothing to set up. You would be using ${label}, model ${model}.` : 'Not available on this server. Bring your own key instead.',
    },
    {
      id: 'byok', title: 'Bring your own key', disabled: false, selected: usingOwn,
      text: 'Use your own AI account. Choose the provider and model, then paste your key.',
    },
  ];
  container.replaceChildren(...cards.map(card => {
    const label = document.createElement('label');
    label.className = `engine-card${card.disabled ? ' is-disabled' : ''}${card.selected ? ' is-selected' : ''}`;
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'engine';
    radio.value = card.id;
    radio.disabled = card.disabled;
    radio.checked = card.selected;
    radio.addEventListener('change', async () => {
      userState.settings.provider = card.id === 'byok' ? 'byok' : builtIn;
      await Store.saveSettings();
      renderEngineChooser(container, onChange);
      onChange();
    });
    const text = document.createElement('span');
    const title = document.createElement('strong');
    title.textContent = card.title;
    const detail = document.createElement('small');
    detail.textContent = card.text;
    text.append(title, detail);
    label.append(radio, text);
    if (card.id === 'byok' && usingOwn) label.append(byokForm(container, onChange));
    return label;
  }));
}

function fieldRow(labelText, control) {
  const row = document.createElement('label');
  row.className = 'field';
  const caption = document.createElement('span');
  caption.textContent = labelText;
  row.append(caption, control);
  return row;
}

function byokForm(container, onChange) {
  const saved = userState.settings.byok;
  const form = document.createElement('div');
  form.className = 'byok-form';
  form.addEventListener('click', event => event.preventDefault());
  const kind = document.createElement('select');
  providerInfo.byok_kinds.forEach(item => kind.append(new Option(item.label, item.id)));
  kind.value = saved.kind || providerInfo.byok_kinds[0].id;
  // The model list fills in for the chosen provider. The first model is the recommended default and
  // choosing a model is optional; "Other" takes any model id.
  const model = document.createElement('select');
  const custom = document.createElement('input');
  custom.type = 'text';
  custom.placeholder = 'Model id';
  custom.hidden = true;
  const fillModels = selected => {
    const entry = providerInfo.byok_kinds.find(item => item.id === kind.value);
    model.replaceChildren(...entry.models.map((id, index) => new Option(index === 0 ? `${id} (recommended)` : id, id)), new Option('Other…', '__other'));
    const known = entry.models.includes(selected);
    model.value = known ? selected : selected ? '__other' : entry.models[0];
    custom.hidden = model.value !== '__other';
    custom.value = known ? '' : selected || '';
  };
  fillModels(saved.model);
  kind.addEventListener('change', () => fillModels(''));
  model.addEventListener('change', () => { custom.hidden = model.value !== '__other'; });
  // The recommended model is saved as "" so it keeps following the list's default.
  const chosenModel = () => model.value === '__other' ? custom.value.trim() : model.selectedIndex === 0 ? '' : model.value;
  const key = document.createElement('input');
  key.type = 'password';
  key.autocomplete = 'off';
  key.placeholder = saved.hasKey ? `Saved (ending ${saved.last4}). Paste a new key to replace it` : 'Paste your API key';
  const status = document.createElement('small');
  status.className = 'byok-status';
  const save = document.createElement('button');
  save.type = 'button';
  save.textContent = saved.hasKey ? 'Replace key' : 'Save key';
  save.addEventListener('click', async () => {
    if (key.value.trim().length < 8) { status.textContent = 'Paste your API key first.'; return; }
    save.disabled = true;
    status.textContent = 'Saving…';
    try {
      const result = await request('/api/byok', {kind: kind.value, model: chosenModel(), key: key.value});
      userState.settings.byok = {kind: kind.value, model: chosenModel(), hasKey: true, last4: result.last4};
      await Store.saveSettings();
      renderEngineChooser(container, onChange);
      onChange();
    } catch (error) {
      status.textContent = error.message;
      save.disabled = false;
    }
  });
  const actions = document.createElement('div');
  actions.className = 'byok-actions';
  actions.append(save);
  if (saved.hasKey) {
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'secondary';
    remove.textContent = 'Remove key';
    remove.addEventListener('click', async () => {
      await fetch('/api/byok', {method: 'DELETE'});
      userState.settings.byok = {kind: '', model: '', hasKey: false, last4: ''};
      ensureProvider();
      await Store.saveSettings();
      renderEngineChooser(container, onChange);
      onChange();
    });
    actions.append(remove);
  }
  const note = document.createElement('small');
  note.className = 'byok-note';
  note.textContent = 'Your key is handled securely and used only to run your requests.';
  form.append(fieldRow('Provider', kind), fieldRow('Model', model), custom, fieldRow('API key', key), actions, status, note);
  return form;
}

function openEngineDialog() {
  renderEngineChooser($('ai-choices'), () => { $('ai-status').textContent = ''; });
  $('ai-dialog').showModal();
}

// Reads a text file chosen by the user, so prompts they already have can be brought in.
function importTextFile(onText) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.md,.txt,.json,text/plain,text/markdown,application/json';
  input.addEventListener('change', async () => {
    const file = input.files[0];
    if (file) onText(await file.text(), file.name);
  });
  input.click();
}

// ---- Source editor (profile + prompts) -----------------------------------------------------------
const SOURCES = {
  master_profile: {title: 'Master profile', note: 'JSON, saved in this browser'},
  resume_prompt: {title: 'Resume prompt', key: 'resume'},
  resume_preset_prompt: {title: 'Predefined resume prompt', key: 'resume_preset'},
  cover_letter_prompt: {title: 'Cover letter prompt', key: 'cover_letter'},
  job_match_prompt: {title: 'Job match prompt', key: 'job_match'},
};

async function sourceDefault(name) {
  const defaults = await getDefaults();
  return name === 'master_profile' ? profileTemplateText(defaults) : defaults.prompts[SOURCES[name].key];
}

async function sourceValue(name) {
  const current = name === 'master_profile' ? userState.profileText : userState.prompts[SOURCES[name].key];
  return current || sourceDefault(name);
}

async function openSourceEditor(sourceName) {
  if (sourceDirty && !await askConfirm({title: 'Discard unsaved edits?', confirm: 'Discard', tone: 'danger'})) return;
  currentSourceName = sourceName;
  sourceDirty = false;
  $('source-title').textContent = SOURCES[sourceName].title;
  $('source-filename').textContent = SOURCES[sourceName].note || 'Saved in this browser';
  $('source-status').textContent = 'Loading…';
  $('source-content').value = '';
  $('save-source').disabled = true;
  $('reset-source').disabled = true;
  $('source-dialog').showModal();
  try {
    $('source-content').value = await sourceValue(sourceName);
    $('source-status').textContent = '';
    $('save-source').disabled = false;
    $('reset-source').disabled = false;
  } catch (error) {
    $('source-status').textContent = error.message;
  }
}

async function closeSourceEditor() {
  if (sourceDirty && !await askConfirm({title: 'Discard unsaved edits?', confirm: 'Discard', tone: 'danger'})) return;
  sourceDirty = false;
  $('source-dialog').close();
}

async function saveSource() {
  const text = $('source-content').value;
  if (!text.trim()) { $('source-status').textContent = 'This cannot be empty. Use Reset to default to restore it.'; return; }
  $('save-source').disabled = true;
  $('source-status').textContent = 'Saving…';
  $('source-status').classList.remove('is-error');
  try {
    if (currentSourceName === 'master_profile') {
      const profile = JSON.parse(text);
      await request('/api/profile/validate', {profile});
      await Store.saveProfile(text);
    } else {
      userState.prompts[SOURCES[currentSourceName].key] = text;
      await Store.savePrompts();
    }
    sourceDirty = false;
    $('source-dialog').close();
    showToast(`Saved ${SOURCES[currentSourceName].title.toLowerCase()}.`);
  } catch (error) {
    if (error instanceof SyntaxError) {
      const info = describeJsonError(text, error);
      $('source-status').textContent = `Not saved. This is not valid JSON.\n${info.text}`;
      pointToJsonError($('source-content'), info);
    } else {
      $('source-status').textContent = `Not saved. ${error.message}`;
    }
    $('source-status').classList.add('is-error');
  } finally {
    $('save-source').disabled = false;
  }
}

document.querySelectorAll('[data-source]').forEach(button => {
  button.addEventListener('click', () => {
    button.closest('.settings-menu').open = false;
    openSourceEditor(button.dataset.source);
  });
});
$('source-content').addEventListener('input', () => {
  sourceDirty = true;
  $('source-status').textContent = 'Unsaved changes';
});
$('close-source').addEventListener('click', closeSourceEditor);
$('cancel-source').addEventListener('click', closeSourceEditor);
$('source-dialog').addEventListener('cancel', event => {
  if (!sourceDirty) return;
  // A themed question can't block this event, so keep the dialog open and ask.
  event.preventDefault();
  askConfirm({title: 'Discard unsaved edits?', confirm: 'Discard', tone: 'danger'}).then(discard => {
    if (discard) { sourceDirty = false; $('source-dialog').close(); }
  });
});
$('reset-source').addEventListener('click', async () => {
  if (!await askConfirm({title: 'Restore the default?', message: 'The text is replaced with the built-in default. Nothing is saved until you press Save.', confirm: 'Restore default'})) return;
  $('source-content').value = await sourceDefault(currentSourceName);
  sourceDirty = true;
  $('source-status').textContent = 'Default restored. Save to keep it.';
});
$('save-source').addEventListener('click', saveSource);
$('import-source').addEventListener('click', () => importTextFile((text, name) => {
  $('source-content').value = text;
  sourceDirty = true;
  $('source-status').textContent = `Imported ${name}. Save to keep it.`;
}));

// ---- Loading resumes and predefined resumes -------------------------------------------------------
async function loadDocxBuffer(buffer, filename, preset = '') {
  if (!await flushEditsOrWarn()) return;
  setStatus(`Loading ${filename}…`, 'loading');
  try {
    const result = await request('/api/resume/load', {filename, content_b64: Store.toBase64(buffer), profile: profileObject()});
    applyLoadedResume(result, preset);
    if (preset) {
      $('load-note').hidden = true;
      setStatus(`Loaded predefined resume ${preset}. Paste a job description and press Rewrite.`, 'success');
    } else {
      $('load-note').textContent = `Loaded ${result.source_filename}.`
        + (result.exact ? '' : ' Rebuilt from the Word layout, so check the content before saving.');
      $('load-note').hidden = false;
      setStatus(`Loaded ${result.source_filename}. Edit it in the preview.`, 'success');
    }
    return true;
  } catch (error) {
    // An unreadable file is reported, never half-loaded.
    setStatus(`Could not load ${filename}: ${error.message}`, 'error');
    showToast(`Could not load ${filename}: ${error.message}`, true);
    return false;
  }
}

async function loadResumeFile(file) {
  if (!file) return;
  await loadDocxBuffer(await file.arrayBuffer(), file.name);
}

async function loadPreset(name) {
  if (!name) { activePreset = ''; presetBase = null; $('preset-note').hidden = true; syncCompositionControls(); return; }
  const record = await Store.presets.get(name);
  if (!record) { $('preset-select').value = activePreset; showToast('That predefined resume is no longer saved.', true); return; }
  if (!await loadDocxBuffer(record.data, `${name}.docx`, name)) $('preset-select').value = activePreset;
}

async function refreshPresets() {
  const presets = await Store.presets.list();
  const select = $('preset-select');
  select.replaceChildren(new Option('None selected', ''), ...presets.map(preset => new Option(preset.name, preset.name)));
  select.value = presets.some(preset => preset.name === activePreset) ? activePreset : '';
  if (activePreset && !select.value) { activePreset = ''; presetBase = null; $('preset-note').hidden = true; syncCompositionControls(); }
  $('preset-list').replaceChildren(...presets.map(preset => {
    const item = document.createElement('li');
    const name = document.createElement('span');
    name.textContent = preset.name;
    const rename = document.createElement('button');
    rename.type = 'button';
    rename.className = 'secondary';
    rename.textContent = 'Rename';
    rename.addEventListener('click', async () => {
      const next = await askText({title: 'Rename predefined resume', value: preset.name, confirm: 'Rename'});
      if (!next || next === preset.name) return;
      if (presets.some(other => other.name.toLowerCase() === next.toLowerCase())) { $('preset-status').textContent = `"${next}" already exists.`; return; }
      const record = await Store.presets.get(preset.name);
      await Store.presets.put(next, record.data);
      await Store.presets.remove(preset.name);
      if (activePreset === preset.name) activePreset = next;
      await refreshPresets();
    });
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'secondary';
    remove.textContent = 'Remove';
    remove.addEventListener('click', async () => {
      if (!await askConfirm({title: 'Remove predefined resume?', message: `"${preset.name}" will be removed from your predefined resumes.`, confirm: 'Remove', tone: 'danger'})) return;
      await Store.presets.remove(preset.name);
      await refreshPresets();
    });
    item.append(name, rename, remove);
    return item;
  }));
  $('preset-status').textContent = presets.length ? '' : 'No predefined resumes yet. Add a .docx to start.';
}

function openPresetManager() {
  $('preset-status').textContent = '';
  refreshPresets().catch(error => { $('preset-status').textContent = error.message; });
  $('preset-dialog').showModal();
}

async function addPresetFile(file) {
  if (!file) return;
  const name = file.name.replace(/\.docx$/i, '').trim();
  $('preset-status').textContent = `Checking ${file.name}…`;
  try {
    if (!/\.docx$/i.test(file.name)) throw new Error('Choose a .docx Word resume.');
    const exists = (await Store.presets.list()).some(preset => preset.name.toLowerCase() === name.toLowerCase());
    if (exists && !await askConfirm({title: 'Replace predefined resume?', message: `A predefined resume named "${name}" already exists.`, confirm: 'Replace'})) { $('preset-status').textContent = ''; return; }
    const data = await file.arrayBuffer();
    // The file is parsed before it is kept, so one that cannot be read is rejected with the reason.
    await request('/api/resume/load', {filename: file.name, content_b64: Store.toBase64(data), profile: profileObject()});
    await Store.presets.put(name, data);
    await refreshPresets();
    $('preset-status').textContent = `Added ${name}.`;
  } catch (error) {
    $('preset-status').textContent = `Could not add ${file.name}: ${error.message}`;
  }
}

$('preset-select').addEventListener('change', event => loadPreset(event.target.value));
$('manage-presets').addEventListener('click', openPresetManager);
$('open-presets').addEventListener('click', event => { event.target.closest('.settings-menu').open = false; openPresetManager(); });
$('preset-close').addEventListener('click', () => $('preset-dialog').close());
$('preset-add').addEventListener('click', () => $('preset-file').click());
$('preset-file').addEventListener('change', event => {
  const file = event.target.files[0];
  event.target.value = '';
  addPresetFile(file);
});

// ---- Backup, guide, account ---------------------------------------------------------------------------
$('open-ai').addEventListener('click', event => { event.target.closest('.settings-menu').open = false; openEngineDialog(); });
$('ai-close').addEventListener('click', () => $('ai-dialog').close());

$('open-guide').addEventListener('click', async event => {
  event.target.closest('.settings-menu').open = false;
  $('guide-text').value = profileGuideText(await getDefaults());
  $('guide-text').hidden = true;
  $('guide-dialog').showModal();
});
$('guide-copy').addEventListener('click', () => copyWithFeedback($('guide-copy'), $('guide-text').value, $('guide-text')));
$('guide-close').addEventListener('click', () => $('guide-dialog').close());

$('export-data').addEventListener('click', async event => {
  event.target.closest('.settings-menu').open = false;
  const bundle = await Store.exportAll();
  triggerDownload(new Blob([JSON.stringify(bundle, null, 2)], {type: 'application/json'}), 'jobcraft-backup.json');
  showToast('Backup saved. It contains your profile, prompts and predefined resumes.');
});
$('import-data').addEventListener('click', event => {
  event.target.closest('.settings-menu').open = false;
  $('import-file').click();
});
$('import-file').addEventListener('change', async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file || !await askConfirm({title: 'Restore from this backup?', message: 'It replaces your current profile, prompts and any predefined resumes with the same names.', confirm: 'Restore', tone: 'danger'})) return;
  try {
    await Store.importAll(JSON.parse(await file.text()));
    await refreshPresets();
    renderTrackLine();
    showToast('Backup restored.');
  } catch (error) {
    showToast(`Could not restore the backup: ${error.message}`, true);
  }
});

$('sign-out').addEventListener('click', async () => {
  await nativeFetch('/auth/logout', {method: 'POST'});
  window.location.href = '/';
});

function renderUser(me) {
  const initial = (me.name || me.email || '?').trim()[0].toUpperCase();
  $('user-initial').textContent = initial;
  if (me.picture) {
    const image = $('user-picture');
    image.src = me.picture;
    image.referrerPolicy = 'no-referrer';
    image.hidden = false;
    $('user-initial').hidden = true;
  }
  $('user-name').textContent = me.name || me.email;
  $('user-email').textContent = me.email;
}

// ---- Save folder -----------------------------------------------------------------------------------------
async function renderFolderDialog() {
  const supported = folderSupported();
  let status;
  if (!supported) status = "This browser can't save straight into a folder, so files go to your Downloads folder. Chrome and Edge can use a folder.";
  else if (!currentFolder) status = "No folder chosen. Files go to your browser's Downloads folder.";
  else {
    const permission = await folderPermission(false);
    status = permission === 'granted'
      ? 'Resumes and cover letters are saved here.'
      : 'Your browser will ask to allow access the next time you save.';
  }
  $('folder-name').textContent = currentFolder ? currentFolder.name : supported ? 'Downloads (default)' : 'Downloads';
  $('folder-status').textContent = status;
  $('folder-pick').hidden = !supported;
  $('folder-pick').textContent = currentFolder ? 'Change folder' : 'Choose folder';
  $('folder-clear').hidden = !currentFolder;
  $('folder-prefix').value = userState.settings.filenamePrefix || '';
}

async function chooseFolder() {
  try {
    await pickFolder();
    await renderFolderDialog();
  } catch (error) {
    if (error.name !== 'AbortError') $('folder-status').textContent = `Could not use that folder: ${error.message}`;
  }
}

async function openFolderDialog() {
  await renderFolderDialog();
  $('folder-dialog').showModal();
}
$('open-folder').addEventListener('click', event => {
  event.target.closest('.settings-menu').open = false;
  openFolderDialog();
});
$('folder-pick').addEventListener('click', chooseFolder);
$('folder-clear').addEventListener('click', async () => { await clearFolder(); await renderFolderDialog(); });
$('folder-close').addEventListener('click', () => $('folder-dialog').close());
$('folder-prefix').addEventListener('change', async event => {
  userState.settings.filenamePrefix = event.target.value.replace(/[^A-Za-z0-9 _.-]/g, '').replace(/^[ .]+/, '');
  event.target.value = userState.settings.filenamePrefix;
  await Store.saveSettings();
});

// ---- Menu status lines: the menu shows what is currently chosen -----------------------------------------
function folderSummary() {
  const name = currentFolder ? currentFolder.name : folderSupported() ? 'Downloads folder (none chosen)' : 'Downloads folder';
  return userState.settings.filenamePrefix ? `${name} · names start with "${userState.settings.filenamePrefix}"` : name;
}

function renderMenuStatus() {
  $('menu-folder-name').textContent = folderSummary();
  if (providerInfo) $('menu-engine-name').textContent = engineName(userState.settings.provider);
}
document.querySelector('.settings-menu').addEventListener('toggle', event => { if (event.target.open) renderMenuStatus(); });

// ---- Setup guide: everything chosen during setup, together in one popup ----------------------------------
async function setupRows() {
  const defaults = (await getDefaults()).prompts;
  const prompts = userState.prompts;
  const state = (...keys) => keys.some(key => prompts[key] && prompts[key] !== defaults[key]) ? 'Customised' : 'Default';
  let profile = 'Not set';
  try {
    const data = profileObject();
    profile = `${data.contact?.name || 'Saved'} · ${(data.experience || []).length} roles · ${(data.projects || []).length} projects`;
  } catch { /* shown as not set */ }
  const presets = await Store.presets.list();
  return [
    {label: 'AI engine', value: engineName(userState.settings.provider), edit: openEngineDialog},
    {label: 'Master profile', value: profile, edit: () => openSourceEditor('master_profile')},
    {label: 'Resume prompts', value: state('resume', 'resume_preset'), edit: () => openSourceEditor('resume_prompt')},
    {label: 'Cover letter prompt', value: state('cover_letter'), edit: () => openSourceEditor('cover_letter_prompt')},
    {label: 'Job match prompt', value: state('job_match'), edit: () => openSourceEditor('job_match_prompt')},
    {label: 'Predefined resumes', value: presets.length ? `${presets.length} saved` : 'None yet', edit: openPresetManager},
    {label: 'Save folder', value: folderSummary(), edit: openFolderDialog},
    {label: 'Tracking', toggle: true},
    {label: 'Tracked applications', value: 'View your list', edit: openTracked},
  ];
}

async function renderSetupSummary() {
  const rows = await setupRows();
  $('setup-rows').replaceChildren(...rows.map(row => {
    const item = document.createElement('li');
    const text = document.createElement('span');
    const label = document.createElement('small');
    label.textContent = row.label;
    const value = document.createElement('b');
    value.textContent = row.toggle ? (userState.settings.tracking ? 'On' : 'Off') : row.value;
    text.append(label, value);
    let control;
    if (row.toggle) {
      control = document.createElement('input');
      control.type = 'checkbox';
      control.className = 'switch';
      control.checked = userState.settings.tracking;
      control.setAttribute('aria-label', 'Tracking');
      control.addEventListener('change', async () => { await setTracking(control.checked); value.textContent = control.checked ? 'On' : 'Off'; });
    } else {
      control = document.createElement('button');
      control.type = 'button';
      control.className = 'ob-edit';
      control.title = 'Edit';
      control.setAttribute('aria-label', `Edit ${row.label}`);
      control.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 13.5v-2.6l7.9-7.9a1.4 1.4 0 0 1 2 0l.6.6a1.4 1.4 0 0 1 0 2l-7.9 7.9z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="m9.2 4.2 2.6 2.6" stroke="currentColor" stroke-width="1.5"/></svg>';
      control.addEventListener('click', row.edit);
    }
    item.append(text, control);
    return item;
  }));
}

async function openSetupSummary() {
  await renderSetupSummary();
  $('setup-dialog').showModal();
}

// Changes made in an editor opened from the summary show up as soon as that editor closes.
document.querySelectorAll('dialog').forEach(dialog => dialog.addEventListener('close', () => {
  if ($('setup-dialog').open && dialog.id !== 'setup-dialog') renderSetupSummary();
}));
$('setup-close').addEventListener('click', () => $('setup-dialog').close());
$('open-setup').addEventListener('click', event => {
  event.target.closest('.settings-menu').open = false;
  openSetupSummary();
});
$('setup-note').addEventListener('click', async () => {
  $('note-body').textContent = 'Loading…';
  $('note-dialog').showModal();
  try { $('note-body').innerHTML = await (await fetch('/static/developer-note.html')).text(); }
  catch { $('note-body').textContent = 'The developer note could not be loaded.'; }
});
$('note-close').addEventListener('click', () => $('note-dialog').close());
