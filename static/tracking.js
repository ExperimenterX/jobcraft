// Tracking: saving a resume as PDF or Word can also save a compressed copy of it, with the job description
// it was written for, to the user's tracker. A tracked draft keeps one record: later saves overwrite it.
const formatBytes = bytes => bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes} B`;
// resume id -> {application_id, created_at, jd, savedAt, size, stale}
const trackedDrafts = new Map();
// resume id -> the job description it was composed for, so a newly pasted description never leaks into it
const draftJobs = new Map();
let trackingBusy = false;

function trackedJob() {
  return trackedDrafts.get(currentResumeId)?.jd ?? draftJobs.get(currentResumeId) ?? $('jd').value;
}

function renderTrackLine() {
  const line = $('track-line');
  const toggle = $('track-toggle');
  const entry = trackedDrafts.get(currentResumeId);
  const on = userState.settings.tracking;
  toggle.textContent = on ? 'Turn off' : 'Turn on';
  line.dataset.state = !on ? 'off' : entry ? (entry.stale ? 'stale' : 'saved') : 'on';
  let text;
  if (!on) text = 'Tracking is off';
  else if (!entry) text = 'Tracking is on · Save PDF or Word to add this resume and job to your tracker';
  else if (entry.stale) text = 'Tracking is on · changes not tracked yet. Save PDF or Word to update your tracker';
  else text = `Tracking is on · saved to your tracker at ${entry.savedAt}${entry.size ? ` (${entry.size})` : ''}`;
  $('track-text').textContent = text;
  // The caption under the preview shows the same tracked state.
  renderCaption();
}

// An edit changes the resume, so the tracked copy is out of date until the next save.
function markTrackStale() {
  const entry = trackedDrafts.get(currentResumeId);
  if (entry && !entry.stale) { entry.stale = true; renderTrackLine(); }
}

async function setTracking(on) {
  userState.settings.tracking = on;
  await Store.saveSettings();
  renderTrackLine();
}

// Called after a resume file was saved. Returns 'off', 'tracked', 'no-job' or an error message.
async function trackAfterSave(filename) {
  if (!userState.settings.tracking || trackingBusy) return 'off';
  // Missing input is a warning, never a half-saved record; the file itself is already saved.
  if (!currentResumeId || !currentResume) return 'off';
  const known = trackedDrafts.get(currentResumeId);
  let jd = trackedJob();
  if (jd.trim().length < 10) return 'no-job';
  trackingBusy = true;
  try {
    // A tracked resume keeps the job description it was tracked with. If the box now says something
    // different, ask once whether the tracked copy should follow it, instead of guessing.
    if (known) {
      const typed = $('jd').value;
      const same = (a, b) => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim();
      if (typed.trim().length >= 10 && !same(typed, known.jd) && !same(typed, known.jdDeclined || '')) {
        const update = await askConfirm({
          title: 'Update the tracked job description?',
          message: 'The job description in the box is different from the one saved with this resume. Update the tracked copy too, or keep the original?',
          confirm: 'Update it',
          cancel: 'Keep original',
        });
        if (update) jd = typed;
        else known.jdDeclined = typed;
      }
    }
    const result = await request('/api/track', {
      jd,
      resume: currentResume,
      resume_name: filename,
      application_id: known?.application_id || null,
      created_at: known?.created_at || null,
    });
    trackedDrafts.set(currentResumeId, {
      application_id: result.application_id,
      created_at: result.created_at,
      jd,
      jdDeclined: known?.jdDeclined,
      fromTracker: known?.fromTracker,
      savedAt: new Date().toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'}),
      size: formatBytes(result.compressed_bytes),
      stale: false,
    });
    return 'tracked';
  } catch (error) {
    return `error:${error.message}`;
  } finally {
    trackingBusy = false;
    renderTrackLine();
  }
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

async function saveDocument(button, word) {
  const isLetter = currentPreviewKind === 'cover-letter';
  const id = isLetter ? currentCoverLetterId : currentResumeId;
  if (!id) return;
  button.disabled = true;
  try {
    // Folder access is asked for first, while the click still counts as a user action.
    const folder = await folderForSaving();
    if (!await flushEditsOrWarn()) return;
    const kind = word ? 'download-word' : 'download';
    const endpoint = isLetter ? `/api/cover-letter/${kind}/${id}` : `/api/${kind}/${id}`;
    const response = await fetch(endpoint);
    if (!response.ok) {
      const failure = await response.json().catch(() => ({}));
      throw new Error(failure.detail || `Unable to save the ${word ? 'Word document' : 'PDF'}.`);
    }
    const suggested = decodeURIComponent(response.headers.get('X-Filename') || (word ? 'resume.docx' : 'resume.pdf'));
    const blob = await response.blob();
    let filename = suggested;
    let where = 'your Downloads folder';
    let wrote = false;
    if (folder) {
      try {
        filename = await writeToFolder(folder, blob, suggested, `${isLetter ? 'letter' : 'resume'}:${id}:${word ? 'docx' : 'pdf'}`);
        where = `"${folder.name}"`;
        wrote = true;
      } catch (error) {
        showToast(`Could not write to "${folder.name}" (${error.message}). Saved to Downloads instead.`, true);
      }
    }
    if (!wrote) triggerDownload(blob, suggested);
    if (!isLetter) currentResumeName = filename;
    // The tracker records the exact name the file was saved under.
    const tracked = isLetter ? 'off' : await trackAfterSave(filename);
    // One message, so a tracking problem is never hidden behind the "saved" confirmation.
    if (tracked === 'no-job') showToast(`Saved ${filename} to ${where}. Not tracked: add the job description to track this resume.`, true);
    else if (tracked.startsWith('error:')) showToast(`Saved ${filename} to ${where}, but the tracker could not be updated: ${tracked.slice(6)}`, true);
    else showToast(`Saved ${filename} to ${where}${tracked === 'tracked' ? ' and updated your tracker' : ''}.`);
    renderCaption();
  } catch (error) {
    showToast(`Could not save the ${word ? 'Word document' : 'PDF'}: ${error.message}`, true);
  } finally {
    button.disabled = false;
  }
}

// ---- Tracked applications list ---------------------------------------------------------------
async function openTracked() {
  $('tracked-tracking').checked = userState.settings.tracking;
  $('tracked-status').textContent = 'Loading…';
  $('tracked-list').replaceChildren();
  $('tracked-dialog').showModal();
  try {
    const response = await fetch('/api/tracked');
    const items = await response.json();
    if (!response.ok) throw new Error(items.detail || 'Could not load your tracker.');
    renderTracked(items);
  } catch (error) {
    $('tracked-status').textContent = error.message;
  }
}

function renderTracked(items) {
  $('tracked-status').textContent = items.length ? `${items.length} tracked` : 'Nothing tracked yet. Turn tracking on and save a resume to add one.';
  $('tracked-list').replaceChildren(...items.map(item => {
    const row = document.createElement('li');
    const text = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = [item.company, item.role].filter(Boolean).join(' · ') || item.resume_name;
    const meta = document.createElement('span');
    meta.textContent = `${item.resume_name} · updated ${new Date(item.updated_at).toLocaleString([], {dateStyle: 'medium', timeStyle: 'short'})} · ${formatBytes(item.compressed_bytes)}`;
    text.append(title, meta);
    const open = document.createElement('button');
    open.type = 'button';
    open.textContent = 'Open';
    open.addEventListener('click', () => openTrackedItem(item.application_id, open));
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'secondary';
    remove.textContent = 'Remove';
    remove.addEventListener('click', async () => {
      if (!await askConfirm({title: 'Remove from your tracker?', message: `"${title.textContent}" will be removed from your tracked applications.`, confirm: 'Remove', tone: 'danger'})) return;
      try {
        const response = await fetch(`/api/tracked/${item.application_id}`, {method: 'DELETE'});
        if (!response.ok) throw new Error((await response.json()).detail || 'Could not remove it.');
        trackedDrafts.forEach((entry, id) => { if (entry.application_id === item.application_id) trackedDrafts.delete(id); });
        renderTrackLine();
        row.remove();
      } catch (error) {
        $('tracked-status').textContent = error.message;
      }
    });
    row.append(text, open, remove);
    return row;
  }));
}

async function openTrackedItem(applicationId, button) {
  if (!await flushEditsOrWarn()) return;
  button.disabled = true;
  try {
    const response = await fetch(`/api/tracked/${applicationId}/open`);
    const result = await response.json();
    if (!response.ok) throw new Error(result.detail || 'Could not open it.');
    applyLoadedResume(result);
    currentResumeName = result.filename;
    // Saving this resume again replaces the file it came from rather than adding a numbered copy.
    savedFiles.set(`resume:${result.id}:${/\.docx$/i.test(result.filename) ? 'docx' : 'pdf'}`, result.filename);
    $('jd').value = result.jd;
    draftJobs.set(result.id, result.jd);
    // Opened from the tracker: later saves update this same record.
    trackedDrafts.set(result.id, {
      application_id: result.application_id,
      created_at: result.created_at,
      jd: result.jd,
      savedAt: new Date().toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'}),
      size: '',
      stale: false,
      fromTracker: true,
    });
    $('tracked-dialog').close();
    renderTrackLine();
    setStatus(`Opened ${result.filename} from your tracker.`, 'success');
  } catch (error) {
    $('tracked-status').textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

$('track-toggle').addEventListener('click', () => setTracking(!userState.settings.tracking));
$('tracked-tracking').addEventListener('change', event => setTracking(event.target.checked));
$('tracked-close').addEventListener('click', () => $('tracked-dialog').close());
$('open-tracked').addEventListener('click', event => {
  event.target.closest('.settings-menu').open = false;
  openTracked();
});
$('download').addEventListener('click', () => saveDocument($('download'), false));
$('download-word').addEventListener('click', () => saveDocument($('download-word'), true));

// ---- Caption under the preview: which resume this is, for which company and role --------------------------
function renderCaption() {
  const box = $('resume-caption');
  const show = Boolean(currentResumeId && currentResume && currentPreviewKind === 'resume');
  box.hidden = !show;
  if (!show) return;
  $('caption-name').textContent = currentResumeName || 'Untitled resume';
  // Do not overwrite a box the user is typing in.
  [['company', 'caption-company'], ['role', 'caption-role']].forEach(([field, id]) => {
    if (document.activeElement !== $(id)) $(id).value = currentResume[field] || '';
  });
  const entry = trackedDrafts.get(currentResumeId);
  const on = userState.settings.tracking;
  // Tracked: saved and current. Unsaved changes: tracked, but edited since. Untracked: not in the tracker.
  const state = entry ? (entry.stale ? 'unsaved' : 'tracked') : 'untracked';
  const chip = $('caption-chip');
  chip.hidden = false;
  chip.dataset.state = state;
  chip.textContent = {tracked: 'Tracked', unsaved: 'Unsaved changes', untracked: 'Untracked'}[state];
  $('caption-note').textContent = {
    tracked: 'Saving again replaces this entry in your tracker and the saved file. It does not create a new one.',
    unsaved: 'You have changes that are not saved. Saving replaces the tracked entry and the saved file.',
    untracked: on
      ? 'Not tracked yet. Save PDF or Word to add it to your tracker.'
      : 'Tracking is off, so saving will not add this to your tracker.',
  }[state];
}

// The company and role shown in the tracked list can be corrected here.
['company', 'role'].forEach(field => $(`caption-${field}`).addEventListener('input', event => {
  if (!currentResume) return;
  currentResume[field] = event.target.value.trim();
  markTrackStale();
  scheduleEditSave();
}));
