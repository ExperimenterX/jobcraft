// Save folder: with the File System Access API (Chrome, Edge) resumes and cover letters are written straight into
// a folder the user picked. Other browsers fall back to their normal Downloads folder.
// A browser never reveals a folder's full path, only its name, so the name is what we show.
let currentFolder = null;
// "<resume id>:<extension>" -> the name already written for that draft, so saving it again replaces its own file
const savedFiles = new Map();

const folderSupported = () => typeof window.showDirectoryPicker === 'function';

async function loadFolder() {
  currentFolder = folderSupported() ? (await Store.getFolder()) || null : null;
}

async function pickFolder() {
  // 'readwrite' is requested up front so saving never needs a second prompt in the same session.
  const handle = await window.showDirectoryPicker({id: 'jobcraft', mode: 'readwrite', startIn: 'documents'});
  // The browser's own permission box can't be restyled, so we confirm the choice in our own words first.
  const confirmed = await askConfirm({
    title: 'Save your files in this folder?',
    message: `Resumes and cover letters will be saved in "${handle.name}". Your browser may also ask you to allow access to it. Choose Allow.`,
    confirm: 'Use this folder',
    cancel: 'Cancel',
  });
  if (!confirmed) return null;
  await Store.saveFolder(handle);
  currentFolder = handle;
  return handle;
}

async function clearFolder() {
  await Store.clearFolder();
  currentFolder = null;
}

// 'granted', 'prompt' or 'denied'; a stored handle needs a fresh grant in each new browser session.
async function folderPermission(ask = false) {
  if (!currentFolder) return 'none';
  const options = {mode: 'readwrite'};
  let state = await currentFolder.queryPermission(options);
  if (state === 'prompt' && ask) state = await currentFolder.requestPermission(options);
  return state;
}

// Must run straight from a click, while the browser still treats it as a user action.
async function folderForSaving() {
  if (!currentFolder) return null;
  try {
    if (await folderPermission(true) === 'granted') return currentFolder;
  } catch { /* the folder was moved or removed; fall through to Downloads */ }
  showToast(`Access to "${currentFolder.name}" was not granted, so this file went to your Downloads folder.`, true);
  return null;
}

async function fileExists(directory, name) {
  try {
    await directory.getFileHandle(name);
    return true;
  } catch (error) {
    if (error.name === 'NotFoundError') return false;
    throw error;
  }
}

// Never overwrite an unrelated file: "Name.pdf" becomes "Name-2.pdf" when taken.
async function freeFileName(directory, filename) {
  if (!await fileExists(directory, filename)) return filename;
  const dot = filename.lastIndexOf('.');
  const stem = dot > 0 ? filename.slice(0, dot) : filename;
  const extension = dot > 0 ? filename.slice(dot) : '';
  for (let number = 2; ; number += 1) {
    const candidate = `${stem}-${number}${extension}`;
    if (!await fileExists(directory, candidate)) return candidate;
  }
}

// Writes the file and returns the name it was saved under.
async function writeToFolder(directory, blob, filename, draftKey) {
  const name = savedFiles.get(draftKey) || await freeFileName(directory, filename);
  const handle = await directory.getFileHandle(name, {create: true});
  const writable = await handle.createWritable();
  await writable.write(blob);
  await writable.close();
  savedFiles.set(draftKey, name);
  return name;
}
