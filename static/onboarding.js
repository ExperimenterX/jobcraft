// First-run setup as a few slides, and the boot sequence that loads the signed-in user's browser data.
const SETUP_STEPS = ['note', 'welcome', 'engine', 'profile', 'resume', 'letter', 'folder', 'tracking', 'done'];
let setupIndex = 0;
let setupProfileValid = false;
let setupDefaults = null;
// Set when a step was opened from the final summary: finishing it returns there.
let returnToSummary = false;

const slideHtml = {
  welcome: me => `
    <h2>Welcome, ${escapeHtml((me.name || '').split(' ')[0] || 'there')}</h2>
    <p class="ob-lead">Let's set up your studio. It takes about two minutes, and you can change everything later.</p>
    <ul class="ob-points">
      <li><b>Your data stays with you.</b> Your profile, prompts and resumes are stored in this browser, not on our servers.</li>
      <li><b>You choose the AI.</b> Use a ready-made engine or bring your own key.</li>
      <li><b>Every prompt is yours to edit.</b> We start you off with strong defaults.</li>
    </ul>`,
  note: () => `<div id="ob-note" class="ob-note"><p class="ob-lead">Loading…</p></div>`,
  engine: () => `
    <h2>Choose your AI engine</h2>
    <p class="ob-lead">This writes your resumes and cover letters. The built-in engine works right away, or you can bring your own key.</p>
    <div id="ob-engines" class="engine-list"></div>`,
  profile: () => `
    <h2>Your master profile</h2>
    <p class="ob-lead">One JSON file with everything true about your career. Each resume is built from it, and nothing outside it is ever invented.</p>
    <div class="ob-tools">
      <button type="button" class="secondary" id="ob-import">Import a .json file</button>
      <button type="button" class="secondary" id="ob-validate">Check profile</button>
      <span id="ob-profile-status" class="ob-status" role="status"></span>
    </div>
    <textarea id="ob-profile" class="ob-text" spellcheck="false" aria-label="Master profile JSON"></textarea>
    <details class="ob-guide">
      <summary>Create it with AI</summary>
      <p>Copy the instructions, paste them into any AI chat (ChatGPT, Claude, Gemini) with your resumes, LinkedIn text and project notes, then paste the JSON it returns above.</p>
      <button type="button" class="copy-button" id="ob-copy-guide" aria-label="Copy the instructions"><svg class="i-copy" viewBox="0 0 16 16" aria-hidden="true"><rect x="5" y="5" width="8.5" height="9.5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M3.5 11V3.5A1.5 1.5 0 0 1 5 2h6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg><svg class="i-check" viewBox="0 0 16 16" aria-hidden="true"><path d="m3.5 8.5 3 3 6-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Copy instructions</span></button>
      <textarea id="ob-guide-text" class="ob-text ob-text-sm" readonly hidden spellcheck="false" aria-label="Instructions to paste into an AI chat"></textarea>
    </details>
    <input id="ob-import-file" class="sr-only" type="file" accept=".json,application/json">`,
  resume: () => `
    <h2>Resume prompts</h2>
    <p class="ob-lead">How the AI writes your resume. The defaults work well; edit them to match your voice.</p>
    <div class="ob-label-row"><label for="ob-resume">Resume prompt</label><button type="button" class="link-button" data-import="ob-resume">Import from file</button></div>
    <textarea id="ob-resume" class="ob-text ob-text-sm" spellcheck="false"></textarea>
    <div class="ob-label-row"><label for="ob-preset">Predefined resume rewrite prompt <span class="label-hint">(used when you start from a saved resume)</span></label><button type="button" class="link-button" data-import="ob-preset">Import from file</button></div>
    <textarea id="ob-preset" class="ob-text ob-text-sm" spellcheck="false"></textarea>`,
  letter: () => `
    <h2>Cover letter and job match</h2>
    <p class="ob-lead">The same for cover letters and the job match estimate.</p>
    <div class="ob-label-row"><label for="ob-letter">Cover letter prompt</label><button type="button" class="link-button" data-import="ob-letter">Import from file</button></div>
    <textarea id="ob-letter" class="ob-text ob-text-sm" spellcheck="false"></textarea>
    <div class="ob-label-row"><label for="ob-match">Job match prompt</label><button type="button" class="link-button" data-import="ob-match">Import from file</button></div>
    <textarea id="ob-match" class="ob-text ob-text-sm" spellcheck="false"></textarea>`,
  folder: () => `
    <h2>Where should your files go?</h2>
    <p class="ob-lead">Pick a folder on this computer. Every resume and cover letter you save is written straight into it, and you can change it anytime in <b>Profile &amp; prompts</b>.</p>
    <div class="ob-folder">
      <div class="ob-folder-card">
        <span class="ob-folder-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg></span>
        <span><strong id="ob-folder-name">No folder chosen</strong><small id="ob-folder-note"></small></span>
      </div>
      <button type="button" id="ob-folder-pick">Choose folder</button>
    </div>
    <label class="ob-field" for="ob-prefix">File names start with <span class="label-hint">(optional)</span></label>
    <input id="ob-prefix" type="text" maxlength="40" placeholder="e.g. AdaLovelace_Grad_2026_  (defaults to your name)">
    <p class="ob-lead ob-small">You can skip this and use your Downloads folder.</p>`,
  tracking: () => `
    <h2>Track your resumes and job descriptions?</h2>
    <p class="ob-lead">When you save a resume as PDF or Word, we can also keep a compressed copy of it with the job description it was written for, so the OrchHub app can later line each resume up with that job's status.</p>
    <ul class="ob-points">
      <li>It happens on <b>Save PDF</b> and <b>Save Word</b>. Nothing is sent otherwise.</li>
      <li>If you edit a tracked resume and save again, the older copy is replaced.</li>
      <li>A note under the save buttons always shows whether tracking is on.</li>
      <li>See and remove tracked items anytime in <b>Profile &amp; prompts</b>.</li>
    </ul>
    <div class="ob-choice">
      <button type="button" class="ob-big" data-track="yes">Yes, track them</button>
      <button type="button" class="ob-big secondary" data-track="no">Not now</button>
    </div>`,
  done: () => `
    <h2>You're all set</h2>
    <p class="ob-lead">Paste a job description, press Compose, and refine the result right in the preview. Use the pencil to change anything.</p>
    <ul class="ob-summary" id="ob-summary"></ul>`,
};

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, char => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[char]));
}

async function openOnboarding(me, from = 0) {
  setupDefaults = await getDefaults();
  setupIndex = from;
  returnToSummary = false;
  setupProfileValid = false;
  $('onboarding').hidden = false;
  document.body.classList.add('ob-open');
  showSetupStep(me);
}

function closeOnboarding() {
  $('onboarding').hidden = true;
  document.body.classList.remove('ob-open');
}

function setupNote(text) { $('ob-profile-status').textContent = text; }

async function validateSetupProfile() {
  const text = $('ob-profile').value;
  try {
    const result = await request('/api/profile/validate', {profile: JSON.parse(text)});
    setupProfileValid = true;
    $('ob-profile-status').classList.remove('is-error');
    userState.profileText = text;
    const counts = result.counts;
    setupNote(`Looks good: ${counts.experience} roles, ${counts.projects} projects, ${counts.skills} skill groups${result.warnings.length ? `. Note: ${result.warnings.join(' ')}` : '.'}`);
  } catch (error) {
    setupProfileValid = false;
    if (error instanceof SyntaxError) {
      const info = describeJsonError(text, error);
      setupNote(`This is not valid JSON.\n${info.text}`);
      pointToJsonError($('ob-profile'), info);
    } else {
      setupNote(error.message);
    }
    $('ob-profile-status').classList.add('is-error');
  }
  return setupProfileValid;
}

function bindSetupStep(name) {
  const prompts = userState.prompts;
  const defaults = setupDefaults.prompts;
  if (name === 'note') {
    fetch('/static/developer-note.html').then(response => response.text()).then(html => {
      if ($('ob-note')) $('ob-note').innerHTML = html;
    }).catch(() => { if ($('ob-note')) $('ob-note').textContent = 'The developer note could not be loaded.'; });
  }
  document.querySelectorAll('[data-import]').forEach(button => button.addEventListener('click', () => {
    importTextFile(text => { $(button.dataset.import).value = text; });
  }));
  if (name === 'engine') renderEngineChooser($('ob-engines'), updateSetupButtons);
  if (name === 'profile') {
    $('ob-profile').value = userState.profileText || profileTemplateText(setupDefaults);
    setupProfileValid = false;
    $('ob-profile').addEventListener('input', () => { setupProfileValid = false; setupNote(''); updateSetupButtons(); });
    $('ob-validate').addEventListener('click', async () => { await validateSetupProfile(); updateSetupButtons(); });
    $('ob-import').addEventListener('click', () => $('ob-import-file').click());
    $('ob-import-file').addEventListener('change', async event => {
      const file = event.target.files[0];
      event.target.value = '';
      if (!file) return;
      $('ob-profile').value = await file.text();
      await validateSetupProfile();
      updateSetupButtons();
    });
    $('ob-guide-text').value = profileGuideText(setupDefaults);
    $('ob-copy-guide').addEventListener('click', () => copyWithFeedback($('ob-copy-guide'), $('ob-guide-text').value, $('ob-guide-text')));
    // An existing valid profile needs no re-check.
    if (userState.profileText) validateSetupProfile().then(updateSetupButtons);
  }
  if (name === 'resume') {
    $('ob-resume').value = prompts.resume || defaults.resume;
    $('ob-preset').value = prompts.resume_preset || defaults.resume_preset;
  }
  if (name === 'letter') {
    $('ob-letter').value = prompts.cover_letter || defaults.cover_letter;
    $('ob-match').value = prompts.job_match || defaults.job_match;
  }
  if (name === 'folder') {
    const showFolder = () => {
      $('ob-folder-name').textContent = currentFolder ? currentFolder.name : folderSupported() ? 'No folder chosen' : 'Downloads';
      $('ob-folder-note').textContent = !folderSupported()
        ? "This browser saves files to its Downloads folder. Chrome and Edge can use a folder of your choice."
        : currentFolder ? 'Resumes and cover letters will be saved here.' : "Optional. Without one, files go to your Downloads folder.";
      $('ob-folder-pick').hidden = !folderSupported();
      $('ob-folder-pick').textContent = currentFolder ? 'Change folder' : 'Choose folder';
    };
    $('ob-folder-pick').addEventListener('click', async () => {
      try { if (await pickFolder()) updateSetupButtons(); } catch (error) { if (error.name !== 'AbortError') $('ob-folder-note').textContent = `Could not use that folder: ${error.message}`; }
      showFolder();
    });
    $('ob-prefix').value = userState.settings.filenamePrefix || '';
    showFolder();
  }
  if (name === 'tracking') {
    document.querySelectorAll('[data-track]').forEach(button => button.addEventListener('click', async () => {
      userState.settings.tracking = button.dataset.track === 'yes';
      await Store.saveSettings();
      await advanceSetup(1);
    }));
  }
  if (name === 'done') {
    const changed = (value, original) => value && value !== original;
    const row = (label, value, step) => `<li><span><small>${label}</small><b>${escapeHtml(value)}</b></span>`
      + `<button type="button" class="ob-edit" data-edit="${step}" aria-label="Edit ${escapeHtml(label)}" title="Edit"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 13.5v-2.6l7.9-7.9a1.4 1.4 0 0 1 2 0l.6.6a1.4 1.4 0 0 1 0 2l-7.9 7.9z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="m9.2 4.2 2.6 2.6" stroke="currentColor" stroke-width="1.5"/></svg></button></li>`;
    $('ob-summary').innerHTML = [
      row('AI engine', engineName(userState.settings.provider), 'engine'),
      row('Master profile', JSON.parse(userState.profileText).contact?.name || 'Saved', 'profile'),
      row('Resume prompts', changed(prompts.resume, defaults.resume) || changed(prompts.resume_preset, defaults.resume_preset) ? 'Customised' : 'Default', 'resume'),
      row('Cover letter and job match prompts', changed(prompts.cover_letter, defaults.cover_letter) || changed(prompts.job_match, defaults.job_match) ? 'Customised' : 'Default', 'letter'),
      row('Save folder', `${currentFolder ? currentFolder.name : 'Downloads'}${userState.settings.filenamePrefix ? ` · names start with "${userState.settings.filenamePrefix}"` : ''}`, 'folder'),
      row('Tracking', userState.settings.tracking ? 'On' : 'Off', 'tracking'),
    ].join('');
    document.querySelectorAll('[data-edit]').forEach(button => button.addEventListener('click', () => {
      returnToSummary = true;
      setupIndex = SETUP_STEPS.indexOf(button.dataset.edit);
      showSetupStep(null, -1);
    }));
  }
}

async function saveSetupStep(name) {
  if (name === 'profile') {
    if (!setupProfileValid && !await validateSetupProfile()) return false;
    await Store.saveProfile($('ob-profile').value);
  }
  if (name === 'resume') {
    userState.prompts.resume = $('ob-resume').value.trim();
    userState.prompts.resume_preset = $('ob-preset').value.trim();
    await Store.savePrompts();
  }
  if (name === 'letter') {
    userState.prompts.cover_letter = $('ob-letter').value.trim();
    userState.prompts.job_match = $('ob-match').value.trim();
    await Store.savePrompts();
  }
  if (name === 'folder') {
    userState.settings.filenamePrefix = $('ob-prefix').value.replace(/[^A-Za-z0-9 _.-]/g, '').replace(/^[ .]+/, '');
    await Store.saveSettings();
  }
  if (name === 'engine') await Store.saveSettings();
  return true;
}

function updateSetupButtons() {
  const name = SETUP_STEPS[setupIndex];
  $('ob-back').hidden = setupIndex === 0 || name === 'done';
  $('ob-next').hidden = name === 'tracking';
  $('ob-back').textContent = returnToSummary ? 'Back to summary' : 'Back';
  $('ob-next').textContent = name === 'done' ? 'Start creating' : returnToSummary ? 'Save and return'
    : name === 'welcome' ? 'Get started' : name === 'folder' && !currentFolder ? 'Skip for now' : 'Continue';
  let blocked = false;
  if (name === 'engine') blocked = !providerUsable(userState.settings.provider);
  $('ob-next').disabled = blocked;
  document.querySelectorAll('#ob-dots i').forEach((dot, index) => {
    dot.classList.toggle('is-done', index < setupIndex);
    dot.classList.toggle('is-current', index === setupIndex);
  });
}

function showSetupStep(me, direction = 1) {
  const name = SETUP_STEPS[setupIndex];
  // Only the developer note is laid out wide; every other slide keeps the normal setup window.
  document.querySelector('.ob-card').classList.toggle('is-wide', name === 'note');
  const slide = $('ob-slide');
  slide.className = 'ob-slide';
  void slide.offsetWidth;
  slide.className = `ob-slide ${direction > 0 ? 'ob-in-right' : 'ob-in-left'}`;
  slide.innerHTML = slideHtml[name](me || window.currentUser || {});
  $('ob-dots').replaceChildren(...SETUP_STEPS.map(() => document.createElement('i')));
  bindSetupStep(name);
  updateSetupButtons();
}

async function advanceSetup(direction) {
  const name = SETUP_STEPS[setupIndex];
  if (returnToSummary && name !== 'done') {
    // Opened from the summary: Save and return keeps the change, Back to summary drops it.
    if (direction > 0 && !await saveSetupStep(name)) return;
    returnToSummary = false;
    setupIndex = SETUP_STEPS.indexOf('done');
    showSetupStep(null, 1);
    return;
  }
  if (direction > 0) {
    $('ob-next').disabled = true;
    const ok = await saveSetupStep(name);
    $('ob-next').disabled = false;
    if (!ok) return;
    if (name === 'done') {
      userState.settings.setupComplete = true;
      await Store.saveSettings();
      Store.requestPersistence();
      closeOnboarding();
      renderTrackLine();
      return;
    }
  }
  setupIndex = Math.min(SETUP_STEPS.length - 1, Math.max(0, setupIndex + direction));
  showSetupStep(null, direction);
}

$('ob-next').addEventListener('click', () => advanceSetup(1));
$('ob-back').addEventListener('click', () => advanceSetup(-1));

async function boot() {
  const response = await fetch('/api/me');
  const me = await response.json();
  window.currentUser = me;
  renderUser(me);
  await Store.open(me.email);
  if (!Store.isPersistent()) showToast("Your browser is blocking storage, so settings won't be kept after you close this tab.", true);
  await Store.loadUserState();
  await loadProviderInfo();
  await refreshPresets();
  await loadFolder().catch(() => {});
  renderTrackLine();
  renderMenuStatus();
  syncCompositionControls();
  if (!userState.settings.setupComplete) await openOnboarding(me, 0);
}

// Setup (or the app) is ready underneath, so the cover can lift without showing a half-built page.
function hideSplash() {
  const splash = $('splash');
  if (!splash) return;
  splash.classList.add('is-done');
  setTimeout(() => splash.remove(), 450);
}

boot().then(hideSplash).catch(error => {
  console.error('[Job Craft] Could not start', error);
  setStatus(`Could not start: ${error.message}`, 'error');
  hideSplash();
});
