let currentResume = null;
let currentResumeId = '';
// The file name this resume is saved under, shown under the preview.
let currentResumeName = '';
let resumePreviewUrl = '';
let selectedDocumentType = 'resume';
let currentCoverLetterId = '';
let currentCoverLetter = null;
let coverLetterPreviewUrl = '';
let resumeEditorUrl = '';
let coverLetterEditorUrl = '';
let currentCoverLetterContact = null;
let currentPreviewKind = 'resume';
let editsDirty = false;
let editSaveTimer;
let pendingEditSave = null;
let compositionBusy = false;
let draftKeywordScore = null;
// Which scan produced the results on screen ('keyword' or 'ai'); the rescan button repeats it.
let analysisKind = null;
let lastAiScore = null;
let toastTimer;
let currentSourceName = '';
// A predefined resume is loaded: composing rewrites it with the stronger prompt, starting from presetBase.
let activePreset = '';
let presetBase = null;
let sourceDirty = false;
const $ = id => document.getElementById(id);
const nativeFetch = window.fetch.bind(window);
window.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url;
  const isApi = url.startsWith('/api/');
  const response = await nativeFetch(input, isApi
    ? {...init, headers: {...(init.headers || {}), 'X-AI-Provider': aiProvider()}}
    : init);
  if (isApi && response.status === 401) window.location.href = '/';
  return response;
};
function setStatus(message, state = '') {
  const status = $('status');
  status.textContent = message;
  status.className = state ? `status-${state}` : '';
}
function showToast(message, isError = false, action = null) {
  const toast = $('toast');
  toast.textContent = message;
  if (action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'toast-action';
    button.textContent = action.label;
    button.addEventListener('click', () => {
      toast.className = 'toast';
      action.run();
    });
    toast.appendChild(button);
  }
  toast.className = `toast is-visible${isError ? ' toast-error' : ''}${action ? ' has-action' : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.className = 'toast'; }, action ? 7000 : 4500);
}
function setPreview(kind) {
  currentPreviewKind = kind;
  const isCoverLetter = kind === 'cover-letter';
  $('preview-title').textContent = isCoverLetter ? 'Cover letter preview' : 'Resume preview';
  $('pdf').title = isCoverLetter ? 'Editable cover letter preview' : 'Editable resume preview';
  const editorUrl = (isCoverLetter ? coverLetterEditorUrl : resumeEditorUrl) || 'about:blank';
  if ($('pdf').getAttribute('src') !== editorUrl) $('pdf').src = editorUrl;
  $('resume-tab').classList.toggle('is-active', !isCoverLetter);
  $('resume-tab').setAttribute('aria-selected', String(!isCoverLetter));
  $('cover-letter-tab').classList.toggle('is-active', isCoverLetter);
  $('cover-letter-tab').setAttribute('aria-selected', String(isCoverLetter));
}
function syncCompositionControls() {
  const hasDraft = selectedDocumentType === 'resume'
    ? Boolean(currentResumeId)
    : Boolean(currentCoverLetterId);
  const label = selectedDocumentType === 'resume' ? 'resume' : 'cover letter';
  // Both documents can be composed from step 2 at any time; the tabs only choose what is previewed.
  $('compose').textContent = activePreset ? 'Rewrite' : currentResumeId ? 'Compose new' : 'Compose';
  $('compose').setAttribute('aria-label', activePreset ? 'Rewrite the predefined resume' : 'Compose resume');
  $('instructions-label').textContent = activePreset ? 'Rewrite instructions' : 'Instructions';
  $('instructions').placeholder = activePreset
    ? 'Optional. e.g. Stress cloud migration work, keep Projects to 2…'
    : 'Emphasize backend API experience. Keep it to one page…';
  $('compose-cover-letter').textContent = currentCoverLetterId ? 'Compose new' : 'Compose';
  $('revise').hidden = !currentResumeId;
  $('revise').disabled = !currentResumeId || compositionBusy;
  $('revise-cover-letter').hidden = !currentCoverLetterId;
  $('revise-cover-letter').disabled = !currentCoverLetterId || compositionBusy;
  $('compose-cover-letter').disabled = compositionBusy;
  $('empty-title').textContent = `No ${label} yet`;
  $('empty-text').innerHTML = selectedDocumentType === 'resume'
    ? 'Paste a job description and press <b>Compose</b> under Resume, or load a saved .docx.'
    : 'Paste a job description and press <b>Compose</b> under Cover letter. It uses the resume in the Resume tab when there is one.';
  $('preview-empty').hidden = hasDraft;
  $('preview-frame').classList.toggle('is-busy', compositionBusy);
  $('preview-busy').hidden = !compositionBusy;
  $('compose').disabled = compositionBusy;
  setPreview(selectedDocumentType);
  renderTrackLine();
  renderCaption();
  $('download').disabled = !hasDraft || compositionBusy;
  $('download-word').disabled = !hasDraft || compositionBusy;
  $('float-copy').disabled = !hasDraft || compositionBusy;
  $('open-pdf').disabled = !hasDraft || compositionBusy;
  $('analyze').disabled = !currentResumeId || compositionBusy;
  refreshSectionPanel();
}
function contactAsText(contact) {
  return [
    contact.name,
    contact.location,
    contact.email,
    contact.phone,
    contact.linkedin,
    contact.github,
    contact.portfolio,
  ].filter(Boolean).join('\n');
}
function resumeAsText(resume) {
  const sections = {
    summary: () => ['PROFESSIONAL SUMMARY', resume.summary],
    skills: () => ['TECHNICAL SKILLS', ...Object.entries(resume.skills || {}).map(([category, skills]) => `${category}: ${skills}`)],
    experience: () => ['PROFESSIONAL EXPERIENCE', ...(resume.experience || []).flatMap(item => [
      `${item.company} | ${item.dates}`,
      `${item.role}${item.location ? ` | ${item.location}` : ''}`,
      ...(item.bullets || []).map(bullet => `- ${bullet}`),
    ])],
    projects: () => ['PROJECTS', ...(resume.projects || []).flatMap(item => [
      `${item.name}${item.github ? ` | ${item.github}` : ''}${item.technologies ? ` | ${item.technologies}` : ''}`,
      ...(item.bullets || []).map(bullet => `- ${bullet}`),
    ])],
    education: () => ['EDUCATION', ...(resume.education || []).flatMap(item => [
      `${item.institution} | ${item.dates}`,
      item.degree,
      item.details,
    ])],
    achievements_certifications: () => [
      'ACHIEVEMENTS & CERTIFICATIONS',
      ...(resume.achievements || []).map(item => item.name),
      ...(resume.certifications || []).map(item => item.name),
    ],
  };
  return [contactAsText(resume.contact), ...(resume.section_order || Object.keys(sections))
    .filter(section => sections[section])
    .flatMap(section => sections[section]())]
    .filter(Boolean)
    .join('\n')
    .replace(/\n{3,}/g, '\n\n');
}
function coverLetterAsText(letter, resume) {
  const signOff = [letter.closing, resume.contact.name].filter(Boolean).join('\n');
  return [
    contactAsText(resume.contact),
    letter.company,
    letter.position,
    letter.greeting,
    ...(letter.paragraphs || []),
    letter.thanks,
    signOff,
  ].filter(Boolean).join('\n\n');
}
function activeDocumentText() {
  // Read straight from the preview so unsaved edits are included without waiting for the server.
  const doc = editorDocument();
  if (currentPreviewKind === 'cover-letter') {
    const base = {letter: currentCoverLetter, contact: currentCoverLetterContact || currentResume?.contact || {}};
    const data = doc ? collectEdits(doc, structuredClone(base)) : base;
    return coverLetterAsText(data.letter, {contact: data.contact});
  }
  return resumeAsText(doc ? collectEdits(doc, structuredClone(currentResume)) : currentResume);
}
async function copyActiveDocument() {
  const text = activeDocumentText();
  const copyWithSelection = () => {
    const helper = document.createElement('textarea');
    helper.value = text;
    helper.setAttribute('readonly', '');
    helper.style.position = 'fixed';
    helper.style.opacity = '0';
    document.body.appendChild(helper);
    helper.focus();
    helper.select();
    const copied = document.execCommand('copy');
    helper.remove();
    if (!copied) throw new Error('Clipboard access is unavailable.');
  };
  try {
    // The Clipboard API rejects when focus is inside the preview iframe; fall back to a selection copy.
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      copyWithSelection();
    }
    showToast(`${currentPreviewKind === 'cover-letter' ? 'Cover letter' : 'Resume'} copied to clipboard.`);
    return true;
  } catch (error) {
    showToast(`Could not copy the document: ${error.message}`, true);
    return false;
  }
}
function scoreChange(score, previous, label) {
  if (score === null || previous === null || previous === undefined) return '';
  const change = score - previous;
  return change === 0 ? ` · no change ${label}` : ` · ${change > 0 ? '+' : ''}${change} ${label}`;
}
function uniqueSkills(items, exclude = []) {
  const seen = new Set(exclude.map(item => item.toLowerCase()));
  return (items || []).filter(item => !seen.has(item.toLowerCase()) && seen.add(item.toLowerCase()));
}
function renderChips(id, items, emptyText) {
  const container = $(id);
  container.replaceChildren();
  if (!items?.length) { container.textContent = emptyText; return; }
  items.forEach(item => {
    const chip = document.createElement('span');
    chip.className = 'chip';
    chip.textContent = item;
    container.appendChild(chip);
  });
}
function setAnalysisStale(stale) {
  $('rescan').hidden = !stale;
  $('score-pill-stale').hidden = !stale;
  $('score-pill').title = stale ? 'Edited since last scan. Show job match' : 'Show job match details';
}
function markAnalysisStale() {
  if (analysisKind && currentResumeId) setAnalysisStale(true);
}
function displayAnalysis(a, source = '', kind = 'ai') {
  analysisKind = kind;
  setAnalysisStale(false);
  $('score').textContent = a.score === null ? 'N/A' : `${a.score}/100`;
  const card = $('score-card');
  card.style.setProperty('--score', a.score ?? 0);
  card.classList.remove('is-good', 'is-ok', 'is-low');
  const band = a.score === null ? '' : a.score >= 75 ? 'is-good' : a.score >= 50 ? 'is-ok' : 'is-low';
  if (band) card.classList.add(band);
  $('score-pill').hidden = a.score === null;
  $('score-pill').className = `score-pill ${band}`;
  $('score-pill-value').textContent = a.score === null ? '–' : a.score;
  if (source) $('score-source').textContent = source;
  $('analysis-note').textContent = a.note || 'Keyword coverage is heuristic and not a verified ATS score.';
  const important = uniqueSkills(a.important_missing_skills);
  renderChips('important-missing', important, 'None identified');
  renderChips('missing', uniqueSkills(a.missing_skills, important), 'None detected');
  renderChips('matched', uniqueSkills(a.matched_skills), 'None detected');
  $('related').textContent = a.related_skill_matches?.map(match => `${match.category}: job asks ${match.requested.join(', ')}, profile includes ${match.resume_has.join(', ')}${match.exact_match ? ' (exact match present)' : ' (transferable, not exact)'}`).join('; ') || 'None detected';
}
async function request(path, data, method = 'POST') {
  const response = await fetch(path, {method,headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  const result = await response.json();
  if (!response.ok) {
    const detail = Array.isArray(result.detail)
      ? result.detail.map(issue => `${issue.loc?.slice(1).join('.') || 'request'}: ${issue.msg}`).join('; ')
      : result.detail;
    throw new Error(typeof detail === 'string' ? detail : JSON.stringify(detail));
  }
  return result;
}
// "09 May, 2026": the letter's date, from the user's own clock.
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function todayForLetter(now = new Date()) {
  return `${String(now.getDate()).padStart(2, '0')} ${MONTHS[now.getMonth()]}, ${now.getFullYear()}`;
}
async function compose(kind, revise = false) {
  const jd = $('jd').value.trim();
  if (jd.length < 10) { setStatus('Paste a job description first.', 'error'); return; }
  if (!await flushEditsOrWarn()) return;
  selectedDocumentType = kind;
  compositionBusy = true;
  syncCompositionControls();
  const startedAt = Date.now();
  const documentLabel = kind === 'resume' ? 'resume' : 'cover letter';
  const statusLabel = revise ? `Revising your ${documentLabel}` : `Composing your ${documentLabel}`;
  $('preview-busy-label').textContent = `${statusLabel}…`;
  const updateProgress = () => {
    const seconds = Math.floor((Date.now() - startedAt) / 1000);
    const message = seconds < 12
      ? `${statusLabel} · ${seconds}s`
      : `Still working on your ${documentLabel} · ${seconds}s`;
    setStatus(message, 'loading');
  };
  updateProgress();
  const progressTimer = setInterval(updateProgress, 1000);
  try {
    if (kind === 'resume') {
      console.info('[Job Craft] Starting AI resume composition', {revising: revise});
      const result = await request('/api/generate', {
        jd,
        profile: profileObject(),
        prompts: promptsPayload(),
        filename_prefix: userState.settings.filenamePrefix || '',
        instructions: $('instructions').value,
        location_mode: $('location-mode').value,
        previous_resume: revise ? currentResume : null,
        preset_mode: Boolean(activePreset),
        base_resume: activePreset ? presetBase : null,
      });
      currentResume = result.resume;
      currentResumeId = result.id;
      currentResumeName = result.filename;
      draftJobs.set(result.id, jd);
      resumePreviewUrl = result.preview_url;
      resumeEditorUrl = result.editor_url;
      currentCoverLetterId = '';
      currentCoverLetter = null;
      currentCoverLetterContact = null;
      coverLetterPreviewUrl = '';
      coverLetterEditorUrl = '';
      draftKeywordScore = result.analysis.score;
      displayAnalysis(result.analysis, 'Composed draft · keyword estimate.', 'keyword');
      $('load-note').hidden = true;
      setPreview('resume');
      if (result.pages > 1) {
        setStatus(`Resume composed, but it runs to ${result.pages} pages. Delete or shorten something in the preview to fit one page.`, 'error');
      } else {
        setStatus(`Resume composed${activePreset ? ` from ${activePreset}` : ''} (${result.ai_model}). Preview ready as ${result.filename}.`, 'success');
      }
    } else {
      console.info('[Job Craft] Starting AI cover letter composition', {revising: revise});
      const result = await request('/api/cover-letter', {
        jd,
        profile: profileObject(),
        prompts: promptsPayload(),
        filename_prefix: userState.settings.filenamePrefix || '',
        letter_date: todayForLetter(),
        instructions: $('instructions').value,
        location_mode: $('location-mode').value,
        current_resume: currentResume,
        previous_letter: revise ? currentCoverLetter : null,
      });
      currentCoverLetterId = result.id;
      currentCoverLetter = result.letter;
      currentCoverLetterContact = null;
      coverLetterPreviewUrl = result.preview_url;
      coverLetterEditorUrl = result.editor_url;
      setPreview('cover-letter');
      setStatus(`Cover letter composed (${result.ai_model}). Preview ready as ${result.filename}.`, 'success');
    }
  } catch (error) {
    console.error('[Job Craft] Composition failed', error);
    setStatus(`Composition failed: ${error.message}`, 'error');
  }
  finally {
    clearInterval(progressTimer);
    compositionBusy = false;
    syncCompositionControls();
  }
}
async function selectDocumentType(kind) {
  if (kind === selectedDocumentType || !await flushEditsOrWarn()) return;
  selectedDocumentType = kind;
  syncCompositionControls();
}
$('compose').addEventListener('click', () => compose('resume'));
$('revise').addEventListener('click', () => compose('resume', true));
$('compose-cover-letter').addEventListener('click', () => compose('cover-letter'));
$('revise-cover-letter').addEventListener('click', () => compose('cover-letter', true));
$('resume-tab').addEventListener('click', () => selectDocumentType('resume'));
$('cover-letter-tab').addEventListener('click', () => selectDocumentType('cover-letter'));
$('scan-profile').addEventListener('click', async () => {
  const jd = $('jd').value.trim();
  if (jd.length < 10) { setStatus('Paste a job description first.', 'error'); return; }
  $('scan-profile').disabled = true;
  try {
    const result = await request('/api/ats/profile', {jd, profile: profileObject(), prompts: promptsPayload()});
    displayAnalysis(result, `Master profile · AI estimate${scoreChange(result.score, lastAiScore, 'vs last AI scan')}`);
    lastAiScore = result.score;
    setStatus('Master profile scan complete. Review the gaps before composing.', 'success');
  } catch (error) {
    setStatus(`Profile scan failed: ${error.message}`, 'error');
  } finally {
    $('scan-profile').disabled = false;
  }
});
let floatCopyTimer;
$('float-copy').addEventListener('click', async () => {
  const button = $('float-copy');
  // Copy first, inside the click, so the browser still treats it as a user action; then save.
  const copied = await copyActiveDocument();
  flushEdits().catch(() => {});
  if (!copied) return;
  $('float-copy-label').textContent = 'Copied';
  button.classList.add('is-copied');
  clearTimeout(floatCopyTimer);
  floatCopyTimer = setTimeout(() => {
    $('float-copy-label').textContent = 'Copy';
    button.classList.remove('is-copied');
  }, 1800);
});
$('open-pdf').addEventListener('click', async () => {
  const url = currentPreviewKind === 'cover-letter' ? coverLetterPreviewUrl : resumePreviewUrl;
  if (url && await flushEditsOrWarn()) window.open(`${url}?v=${Date.now()}`, '_blank', 'noopener');
});
$('analyze').addEventListener('click', async () => {
  const jd = $('jd').value.trim();
  if (jd.length < 10) { setStatus('Paste a job description first.', 'error'); return; }
  if (!currentResume || !await flushEditsOrWarn()) return;
  $('analyze').disabled = true;
  setStatus('Scanning your edited resume against the job description…', 'loading');
  try {
    const result = await request('/api/ats/resume', {jd, resume: currentResume, prompts: promptsPayload()});
    displayAnalysis(result, `Your edited resume · AI estimate${scoreChange(result.score, lastAiScore, 'vs last AI scan')}`);
    lastAiScore = result.score;
    setStatus('Edited resume scanned. Review the remaining gaps before saving.', 'success');
  } catch (error) {
    setStatus(`Resume scan failed: ${error.message}`, 'error');
  } finally {
    syncCompositionControls();
  }
});
async function rescoreEditedResume() {
  const jd = $('jd').value.trim();
  if (jd.length < 10 || !currentResume) return;
  try {
    const result = await request('/api/ats', {jd, resume: currentResume});
    if (draftKeywordScore === null) draftKeywordScore = result.score;
    displayAnalysis(result, `Your edited resume · keyword estimate${scoreChange(result.score, draftKeywordScore, 'since draft')}. Use AI scan for a fuller check.`, 'keyword');
  } catch (error) {
    console.warn('[Job Craft] Keyword rescore failed', error);
  }
}
function applyLoadedResume(result, preset = '') {
  currentResume = result.resume;
  currentResumeId = result.id;
  currentResumeName = result.source_filename || result.filename || '';
  resumePreviewUrl = result.preview_url;
  resumeEditorUrl = result.editor_url;
  currentCoverLetterId = '';
  currentCoverLetter = null;
  currentCoverLetterContact = null;
  coverLetterPreviewUrl = '';
  coverLetterEditorUrl = '';
  selectedDocumentType = 'resume';
  draftKeywordScore = null;
  activePreset = preset;
  presetBase = preset ? structuredClone(result.resume) : null;
  $('preset-select').value = preset;
  $('preset-note').hidden = !preset;
  syncCompositionControls();
  rescoreEditedResume();
}
$('load-resume').addEventListener('change', event => {
  const file = event.target.files[0];
  event.target.value = '';
  loadResumeFile(file);
});
['dragenter', 'dragover'].forEach(type => $('load-zone').addEventListener(type, event => {
  event.preventDefault();
  $('load-zone').classList.add('is-dragging');
}));
['dragleave', 'drop'].forEach(type => $('load-zone').addEventListener(type, () => $('load-zone').classList.remove('is-dragging')));
$('load-zone').addEventListener('drop', event => {
  event.preventDefault();
  loadResumeFile(event.dataTransfer.files[0]);
});

// In-place editing: the preview iframe renders the same template as the PDF, with
// data-field / data-list markers mapping each element back to the document JSON.
function editorDocument() {
  try {
    const doc = $('pdf').contentDocument;
    return doc?.body?.querySelector('[data-field]') ? doc : null;
  } catch {
    return null;
  }
}
function setEditStatus(message, isError = false) {
  $('edit-status').textContent = message;
  $('edit-status').classList.toggle('is-error', isError);
}
function editorText(element) {
  return element.textContent.replace(/\s+/g, ' ').trim();
}
function setPath(target, path, value) {
  const keys = path.split('.');
  const last = keys.pop();
  const parent = keys.reduce((node, key) => node?.[key], target);
  if (parent) parent[last] = value;
}
function listItems(element) {
  const items = [...element.children].map(editorText).filter(Boolean);
  return items.length || !editorText(element) ? items : [editorText(element)];
}
function collectEdits(doc, data) {
  doc.querySelectorAll('[data-field]').forEach(element => setPath(data, element.dataset.field, editorText(element)));
  doc.querySelectorAll('[data-list]').forEach(element => setPath(data, element.dataset.list, listItems(element)));
  doc.querySelectorAll('[data-link]').forEach(element => {
    const text = editorText(element);
    if (text === element.dataset.label) return;
    setPath(data, element.dataset.link, !text || /^[a-z]+:/i.test(text) ? text : `https://${text}`);
  });
  // Lines deleted in the preview (no longer in the DOM) are saved as empty values.
  (doc.jcClearables || []).filter(element => !element.isConnected).forEach(element => {
    [element.dataset.field, element.dataset.link, ...(element.dataset.clear || '').split(' ')]
      .filter(Boolean)
      .forEach(path => setPath(data, path, ''));
  });
  if (doc.querySelector('[data-section]')) {
    // Resume: anything rendered but no longer in the DOM was deleted in the preview.
    data.skills = {};
    doc.querySelectorAll('[data-skill-row]').forEach(row => {
      const category = editorText(row.querySelector('[data-skill-key]'));
      const skills = editorText(row.querySelector('[data-skill-value]'));
      if (category && skills) data.skills[category] = skills;
    });
    if (!doc.querySelector('[data-field="summary"]')) data.summary = '';
    // Entries keep the order they have in the preview, so dragging one saves its new position.
    for (const key of ['experience', 'projects', 'education', 'achievements', 'certifications']) {
      const order = [...new Set([...doc.querySelectorAll(`[data-item^="${key}."]`)].map(element => Number(element.dataset.item.split('.')[1])))];
      data[key] = order.map(index => data[key]?.[index]).filter(Boolean);
    }
    const visible = [...doc.querySelectorAll('[data-section]')].map(element => element.dataset.section);
    data.section_order = [...visible, ...(data.section_order || []).filter(section => !visible.includes(section))];
  }
  if (data.achievements) data.achievements = data.achievements.filter(item => item.name);
  if (data.certifications) data.certifications = data.certifications.filter(item => item.name);
  return data;
}
async function saveEdits() {
  const doc = editorDocument();
  if (!doc) return;
  setEditStatus('Saving edits…');
  if (currentPreviewKind === 'cover-letter') {
    const id = currentCoverLetterId;
    const contact = currentCoverLetterContact || currentResume?.contact || {};
    const edited = collectEdits(doc, structuredClone({letter: currentCoverLetter, contact}));
    const result = await request(`/api/cover-letter/${id}`, edited, 'PUT');
    if (id === currentCoverLetterId) {
      currentCoverLetter = result.letter;
      currentCoverLetterContact = result.contact;
    }
  } else {
    const id = currentResumeId;
    const result = await request(`/api/resume/${id}`, collectEdits(doc, structuredClone(currentResume)), 'PUT');
    if (id === currentResumeId) {
      currentResume = result.resume;
      // Keep the results the user is working from; just flag that they are out of date.
      markAnalysisStale();
    }
  }
  setEditStatus('All edits saved');
  if (currentPreviewKind !== 'cover-letter') markTrackStale();
}
function scheduleEditSave() {
  editsDirty = true;
  setEditStatus('Unsaved edits');
  clearTimeout(editSaveTimer);
  editSaveTimer = setTimeout(() => flushEdits().catch(() => {}), 900);
}
async function flushEdits() {
  clearTimeout(editSaveTimer);
  while (pendingEditSave) await pendingEditSave.catch(() => {});
  if (!editsDirty) return;
  editsDirty = false;
  pendingEditSave = saveEdits()
    .catch(error => {
      editsDirty = true;
      setEditStatus(`Edits not saved: ${error.message}`, true);
      throw error;
    })
    .finally(() => { pendingEditSave = null; });
  return pendingEditSave;
}
async function flushEditsOrWarn() {
  try {
    await flushEdits();
    return true;
  } catch (error) {
    showToast(`Could not save your preview edits: ${error.message}`, true);
    return false;
  }
}
function fitEditorToFrame() {
  const doc = editorDocument();
  if (!doc) return;
  doc.documentElement.style.zoom = '1';
  const pageWidth = doc.body.offsetWidth + 32;
  doc.documentElement.style.zoom = String(Math.min(1, $('pdf').clientWidth / pageWidth));
}
function enableEditor() {
  editsDirty = false;
  const doc = editorDocument();
  if (!doc) { setEditStatus(''); return; }
  doc.querySelectorAll('[data-field], [data-link], [data-skill-key], [data-skill-value]').forEach(element => {
    try { element.contentEditable = 'plaintext-only'; } catch { element.contentEditable = 'true'; }
    element.spellcheck = true;
  });
  doc.querySelectorAll('[data-list]').forEach(element => {
    element.contentEditable = 'true';
    element.spellcheck = true;
  });
  doc.addEventListener('input', scheduleEditSave);
  doc.addEventListener('click', event => {
    if (event.target.closest('a')) event.preventDefault();
  });
  doc.addEventListener('keydown', event => {
    const inList = event.target.closest?.('[data-list]');
    if (event.key === 'Enter' && (!inList || event.shiftKey)) event.preventDefault();
    if ((event.ctrlKey || event.metaKey) && ['b', 'i', 'u'].includes(event.key.toLowerCase())) event.preventDefault();
  });
  doc.addEventListener('paste', event => {
    event.preventDefault();
    let text = event.clipboardData.getData('text/plain');
    if (!event.target.closest?.('[data-list]')) text = text.replace(/\s*\n\s*/g, ' ');
    doc.execCommand('insertText', false, text);
  });
  doc.addEventListener('focusout', () => { if (editsDirty) flushEdits().catch(() => {}); });
  doc.jcClearables = [...doc.querySelectorAll('[data-field], [data-link], [data-clear]')];
  enableInlineDelete(doc);
  enableAddEntry(doc);
  fitEditorToFrame();
  setEditStatus('');
  refreshSectionPanel();
  if (pendingSectionScroll) {
    doc.querySelector(pendingSectionScroll)?.scrollIntoView({block: 'center'});
    pendingSectionScroll = '';
  }
}
const DELETE_LABELS = [
  ['[data-list] > *', 'Bullet'],
  ['[data-skill-row]', 'Skill row'],
  ['[data-item^="achievements."], [data-item^="certifications."]', 'Credential'],
  ['.credential-row', 'Row'],
  ['.contact-entry', 'Contact item'],
  ['.project-link', 'Link'],
  // Single lines inside an entry; the entry's own heading line still deletes the whole entry.
  ['[data-field="summary"], [data-field="contact.location"], [data-field$=".degree"], [data-field$=".details"], [data-field$=".technologies"], .subline, p[data-field^="letter."]', 'Line'],
  ['[data-item]', 'Entry'],
];
function deletableTarget(element) {
  for (const [selector, label] of DELETE_LABELS) {
    const target = element.closest?.(selector);
    if (target) return {target, label: target.parentElement?.matches('.letter-body') ? 'Paragraph' : label};
  }
  const heading = element.closest?.('h2');
  const section = heading?.closest('[data-section]');
  return section ? {target: section, label: 'Section'} : null;
}
// What each deletable thing is dragged as: its own kind of sibling within the same parent.
function reorderGroup(element) {
  const parent = element?.parentElement;
  if (!parent) return null;
  let selector = null;
  if (element.matches('[data-section]')) selector = '[data-section]';
  else if (element.matches('[data-skill-row]')) selector = '[data-skill-row]';
  else if (element.matches('[data-item]')) selector = `[data-item^="${element.dataset.item.split('.')[0]}."]`;
  else if (parent.matches('[data-list]')) selector = '*';
  if (!selector) return null;
  const siblings = [...parent.children].filter(child => child.matches(selector));
  return siblings.length > 1 ? {element, parent, siblings} : null;
}
// Hovering a line or row inside an entry offers to drag the entry; inside a section, the section.
function draggableGroup(element) {
  return reorderGroup(element)
    || reorderGroup(element.closest?.('[data-item]'))
    || reorderGroup(element.closest?.('[data-section]'));
}
// Removing the last thing in a row or section leaves only its label; drop that too.
function pruneEmptyContainers(parent) {
  const removed = [];
  let container = parent.closest?.('[data-row], [data-section]');
  while (container) {
    const empty = container.matches('[data-row]')
      ? !container.querySelector('[data-item]')
      : !container.querySelector('[data-item], [data-skill-row], [data-field], [data-row]');
    if (!empty) break;
    const up = container.parentNode;
    removed.push({node: container, parent: up, next: container.nextSibling});
    container.remove();
    container = up.closest?.('[data-row], [data-section]');
  }
  return removed;
}
function enableInlineDelete(doc) {
  const makeButton = (className, text) => {
    const element = doc.createElement('button');
    element.type = 'button';
    element.className = className;
    element.textContent = text;
    element.contentEditable = 'false';
    doc.body.appendChild(element);
    return element;
  };
  const button = makeButton('jc-delete', '×');
  const handle = makeButton('jc-handle', '⠿');
  const dropLine = makeButton('jc-drop-line', '');
  let current = null;
  let group = null;
  let dragging = false;
  let hideTimer;
  const hide = () => {
    clearTimeout(hideTimer);
    current?.target.classList.remove('jc-delete-target');
    current = null;
    group = null;
    button.classList.remove('is-visible');
    handle.classList.remove('is-visible');
  };
  const offsetInBody = element => {
    let x = 0, y = 0;
    for (let node = element; node && node !== doc.body; node = node.offsetParent) {
      x += node.offsetLeft;
      y += node.offsetTop;
    }
    return {x, y};
  };
  const isInline = element => doc.defaultView.getComputedStyle(element).display.startsWith('inline');
  doc.addEventListener('mouseover', event => {
    if (dragging || event.target === button || event.target === handle) return;
    const found = deletableTarget(event.target);
    if (found && found.target === current?.target) { clearTimeout(hideTimer); return; }
    // Grace period so the pointer can cross the margin gap to reach the button.
    if (!found) { clearTimeout(hideTimer); hideTimer = setTimeout(hide, 400); return; }
    hide();
    current = found;
    const {x, y} = offsetInBody(found.target);
    // Block items: sit in the right margin so text stays visible. Inline items (contact entries,
    // credentials) sit just inside their right end, because their neighbours are directly beside them.
    const inline = isInline(found.target);
    button.style.left = `${x + found.target.offsetWidth + (inline ? -16 : 6)}px`;
    button.style.top = `${y + (inline ? -5 : -2)}px`;
    button.title = `Delete ${found.label.toLowerCase()}`;
    button.setAttribute('aria-label', button.title);
    button.classList.add('is-visible');
    group = draggableGroup(found.target);
    if (group) {
      const moved = offsetInBody(group.element);
      const movedInline = isInline(group.element);
      const gutter = parseFloat(doc.defaultView.getComputedStyle(doc.body).paddingLeft) || 0;
      handle.style.left = `${movedInline ? moved.x - 6 : Math.max(2, gutter - 24)}px`;
      handle.style.top = `${moved.y + (movedInline ? -14 : -1)}px`;
      handle.title = group.element.matches('[data-section]') ? 'Drag to move this section' : 'Drag to reorder';
      handle.setAttribute('aria-label', handle.title);
      handle.classList.add('is-visible');
    }
  });
  [button, handle].forEach(control => {
    control.addEventListener('mouseenter', () => {
      clearTimeout(hideTimer);
      if (control === button) current?.target.classList.add('jc-delete-target');
    });
    control.addEventListener('mousedown', event => event.preventDefault());
  });
  button.addEventListener('mouseleave', () => current?.target.classList.remove('jc-delete-target'));
  doc.documentElement.addEventListener('mouseleave', () => { if (!dragging) hide(); });
  button.addEventListener('click', () => {
    if (!current) return;
    const {target, label} = current;
    const parent = target.parentNode;
    const next = target.nextSibling;
    hide();
    target.classList.remove('jc-delete-target');
    target.remove();
    const pruned = pruneEmptyContainers(parent);
    scheduleEditSave();
    refreshSectionPanel();
    showToast(`${label} deleted.`, false, {label: 'Undo', run: () => {
      if (editorDocument() !== doc) return showToast('Nothing to undo; the preview was reloaded.', true);
      // Containers were pruned from the inside out, so restore them outermost first.
      [...pruned].reverse().forEach(item => item.parent.insertBefore(item.node, item.next));
      parent.insertBefore(target, next);
      scheduleEditSave();
      refreshSectionPanel();
    }});
  });
  handle.addEventListener('pointerdown', event => {
    if (!group || event.button !== 0) return;
    event.preventDefault();
    const {element, parent, siblings} = group;
    const others = siblings.filter(sibling => sibling !== element);
    const inline = isInline(element);
    const startIndex = [...parent.children].indexOf(element);
    const startNext = element.nextSibling;
    let reference = others.includes(element.nextElementSibling) ? element.nextElementSibling : null;
    dragging = true;
    handle.setPointerCapture(event.pointerId);
    button.classList.remove('is-visible');
    element.classList.add('jc-dragging');
    doc.body.classList.add('jc-reordering');
    const place = () => {
      const anchor = reference || others[others.length - 1];
      const {x, y} = offsetInBody(anchor);
      const after = !reference;
      dropLine.style.left = `${inline ? x + (after ? anchor.offsetWidth : 0) - 1 : x}px`;
      dropLine.style.top = `${inline ? y : y + (after ? anchor.offsetHeight : 0) - 1}px`;
      dropLine.style.width = inline ? '3px' : `${anchor.offsetWidth}px`;
      dropLine.style.height = inline ? `${anchor.offsetHeight}px` : '3px';
      dropLine.classList.add('is-visible');
    };
    const onMove = move => {
      const pointer = inline ? move.clientX : move.clientY;
      reference = others.find(sibling => {
        const box = sibling.getBoundingClientRect();
        return pointer < (inline ? box.left + box.width / 2 : box.top + box.height / 2);
      }) || null;
      place();
    };
    const finish = () => {
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
      handle.removeEventListener('pointercancel', finish);
      dragging = false;
      element.classList.remove('jc-dragging');
      doc.body.classList.remove('jc-reordering');
      dropLine.classList.remove('is-visible');
    };
    const onUp = up => {
      finish();
      handle.releasePointerCapture?.(up.pointerId);
      parent.insertBefore(element, reference || others[others.length - 1].nextSibling);
      hide();
      if ([...parent.children].indexOf(element) === startIndex) return;
      scheduleEditSave();
      refreshSectionPanel();
      showToast('Moved.', false, {label: 'Undo', run: () => {
        if (editorDocument() !== doc) return showToast('Nothing to undo; the preview was reloaded.', true);
        parent.insertBefore(element, startNext);
        scheduleEditSave();
        refreshSectionPanel();
      }});
    };
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', finish);
    place();
  });
}

// Left panel: lists every resume section; missing ones can be added back from the master profile.
const SECTION_DEFS = [
  {key: 'summary', label: 'Summary', section: 'summary', anchor: '[data-section="summary"]'},
  {key: 'skills', label: 'Skills', section: 'skills', anchor: '[data-section="skills"]'},
  {key: 'experience', label: 'Experience', section: 'experience', anchor: '[data-section="experience"]'},
  {key: 'projects', label: 'Projects', section: 'projects', anchor: '[data-section="projects"]'},
  {key: 'education', label: 'Education', section: 'education', anchor: '[data-section="education"]'},
  {key: 'achievements', label: 'Achievements', section: 'achievements_certifications', anchor: '[data-row="achievements"]'},
  {key: 'certifications', label: 'Certifications', section: 'achievements_certifications', anchor: '[data-row="certifications"]'},
];
const DEFAULT_SECTION_ORDER = ['summary', 'skills', 'experience', 'projects', 'education', 'achievements_certifications'];
let pendingSectionScroll = '';
function sectionPresent(doc, def) {
  const element = doc.querySelector(def.anchor);
  return Boolean(element?.querySelector('[data-item], [data-skill-row], [data-field]'));
}
function refreshSectionPanel() {
  const doc = editorDocument();
  const panel = $('section-panel');
  // The panel is always shown so the layout never jumps; it only works once a resume is loaded.
  const active = Boolean(doc) && currentPreviewKind === 'resume' && Boolean(currentResumeId);
  panel.classList.toggle('is-inactive', !active);
  $('section-list').replaceChildren(...SECTION_DEFS.map(def => {
    const present = active && sectionPresent(doc, def);
    const item = document.createElement('li');
    const control = document.createElement('button');
    control.type = 'button';
    control.textContent = def.label;
    control.disabled = !active;
    control.classList.toggle('is-missing', active && !present);
    control.title = !active ? 'Load a resume to use sections' : present ? `Jump to ${def.label}` : `Add ${def.label} back`;
    control.addEventListener('click', () => present
      ? doc.querySelector(def.anchor)?.scrollIntoView({behavior: 'smooth', block: 'center'})
      : addSection(def));
    item.appendChild(control);
    return item;
  }));
}
async function addSection(def) {
  if (!editorDocument() || !await flushEditsOrWarn()) return;
  const id = currentResumeId;
  try {
    const response = await fetch('/api/master/sections', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({profile: profileObject()})});
    const defaults = await response.json();
    if (!response.ok) throw new Error(defaults.detail || 'Could not load the master profile.');
    if (id !== currentResumeId) return;
    const resume = structuredClone(currentResume);
    resume[def.key] = defaults[def.key];
    // Land where it normally belongs relative to the sections already shown.
    const shown = [...editorDocument().querySelectorAll('[data-section]')].map(element => element.dataset.section);
    if (!shown.includes(def.section)) {
      const rank = name => DEFAULT_SECTION_ORDER.indexOf(name);
      const before = shown.findIndex(name => rank(name) > rank(def.section));
      shown.splice(before < 0 ? shown.length : before, 0, def.section);
    }
    resume.section_order = [...shown, ...resume.section_order.filter(name => !shown.includes(name))];
    const result = await request(`/api/resume/${id}`, resume, 'PUT');
    if (id !== currentResumeId) return;
    currentResume = result.resume;
    markAnalysisStale();
    markTrackStale();
    pendingSectionScroll = def.anchor;
    $('pdf').contentWindow.location.reload();
    showToast(`${def.label} added.`);
  } catch (error) {
    showToast(`Could not add ${def.label}: ${error.message}`, true);
  }
}
// "+ Add project" etc. at the end of a section: pick an entry from the master profile, or start blank.
const ENTRY_KINDS = {
  experience: {label: 'experience', blank: () => ({company: 'Company', role: 'Role', location: '', dates: '', bullets: ['Describe your impact.']}),
    key: item => `${item.company}|${item.role}`, title: item => item.company, detail: item => item.role},
  projects: {label: 'project', blank: () => ({name: 'Project name', technologies: '', url: '', github: '', bullets: ['Describe what you built.']}),
    key: item => item.name, title: item => item.name, detail: item => item.technologies},
  education: {label: 'education', blank: () => ({institution: 'Institution', degree: 'Degree', dates: '', details: ''}),
    key: item => `${item.institution}|${item.degree}`, title: item => item.institution, detail: item => item.degree},
};
function enableAddEntry(doc) {
  const kinds = {...Object.fromEntries(Object.keys(ENTRY_KINDS).map(kind => [kind, ENTRY_KINDS[kind].label])), skills: 'skill row'};
  Object.entries(kinds).forEach(([kind, label]) => {
    const section = doc.querySelector(`[data-section="${kind}"]`);
    if (!section) return;
    const add = doc.createElement('button');
    add.type = 'button';
    add.className = 'jc-add';
    add.contentEditable = 'false';
    add.textContent = '+';
    add.title = `Add ${label}`;
    add.setAttribute('aria-label', add.title);
    add.addEventListener('mousedown', event => event.preventDefault());
    add.addEventListener('click', () => addEntry(kind));
    section.appendChild(add);
  });
}
function chooseEntry(kind, candidates) {
  const config = ENTRY_KINDS[kind];
  const dialog = $('entry-dialog');
  $('entry-title').textContent = `Add ${config.label}`;
  return new Promise(resolve => {
    const done = value => { dialog.close(); resolve(value); };
    const option = (title, detail, value, blank = false) => {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = blank ? 'is-blank' : '';
      button.textContent = title;
      if (detail) {
        const small = document.createElement('span');
        small.textContent = detail;
        button.appendChild(small);
      }
      button.addEventListener('click', () => done(value));
      item.appendChild(button);
      return item;
    };
    $('entry-options').replaceChildren(
      ...candidates.map(item => option(config.title(item), config.detail(item), item)),
      option(`Blank ${config.label}`, '', config.blank(), true),
    );
    $('entry-cancel').onclick = () => done(null);
    dialog.oncancel = () => resolve(null);
    dialog.showModal();
  });
}
async function addEntry(kind) {
  if (!editorDocument() || !await flushEditsOrWarn()) return;
  const id = currentResumeId;
  try {
    const resume = structuredClone(currentResume);
    let anchor;
    if (kind === 'skills') {
      let name = 'New category', n = 2;
      while (name in resume.skills) name = `New category ${n++}`;
      resume.skills[name] = 'Skill 1, Skill 2';
      anchor = '[data-skill-row]:last-of-type';
    } else {
      const response = await fetch('/api/master/resume', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({profile: profileObject()})});
      const master = await response.json();
      if (!response.ok) throw new Error(master.detail || 'Could not load the master profile.');
      const config = ENTRY_KINDS[kind];
      const used = new Set(resume[kind].map(item => config.key(item).toLowerCase()));
      const candidates = (master[kind] || []).filter(item => !used.has(config.key(item).toLowerCase()));
      const entry = candidates.length ? await chooseEntry(kind, candidates) : config.blank();
      if (!entry || id !== currentResumeId) return;
      resume[kind].push(entry);
      anchor = `[data-item="${kind}.${resume[kind].length - 1}"]`;
    }
    const result = await request(`/api/resume/${id}`, resume, 'PUT');
    if (id !== currentResumeId) return;
    currentResume = result.resume;
    markAnalysisStale();
    markTrackStale();
    pendingSectionScroll = kind === 'skills' ? '[data-section="skills"]' : anchor;
    $('pdf').contentWindow.location.reload();
  } catch (error) {
    showToast(`Could not add the entry: ${error.message}`, true);
  }
}
$('pdf').addEventListener('load', enableEditor);
window.addEventListener('resize', fitEditorToFrame);
window.addEventListener('beforeunload', event => {
  if (editsDirty || pendingEditSave) event.preventDefault();
});

$('rescan').addEventListener('click', async () => {
  if (analysisKind === 'ai') {
    $('analyze').click();
    return;
  }
  if (!await flushEditsOrWarn()) return;
  $('rescan').disabled = true;
  await rescoreEditedResume();
  $('rescan').disabled = false;
});
$('score-pill').addEventListener('click', () => $('analysis').scrollIntoView({behavior: 'smooth', block: 'start'}));
document.addEventListener('click', event => {
  const menu = document.querySelector('.settings-menu');
  if (menu.open && !menu.contains(event.target)) menu.open = false;
});
