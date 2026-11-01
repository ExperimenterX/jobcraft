// Themed replacements for the browser's built-in confirm() and prompt() boxes.
// Both return a promise: askConfirm -> true/false, askText -> the entered text or null.
function openAsk({title, message, confirm = 'Confirm', cancel = 'Cancel', tone = '', field = null}) {
  const dialog = document.getElementById('ask-dialog');
  const input = document.getElementById('ask-input');
  const confirmButton = document.getElementById('ask-confirm');
  document.getElementById('ask-title').textContent = title;
  document.getElementById('ask-message').textContent = message || '';
  document.getElementById('ask-message').hidden = !message;
  confirmButton.textContent = confirm;
  confirmButton.className = tone === 'danger' ? 'danger' : '';
  document.getElementById('ask-cancel').textContent = cancel;
  input.hidden = !field;
  if (field) {
    input.value = field.value || '';
    input.placeholder = field.placeholder || '';
  }
  return new Promise(resolve => {
    const finish = result => {
      dialog.removeEventListener('cancel', onCancel);
      dialog.close();
      resolve(result);
    };
    const onCancel = event => { event.preventDefault(); finish(null); };
    dialog.addEventListener('cancel', onCancel);
    confirmButton.onclick = () => finish(field ? input.value : true);
    document.getElementById('ask-cancel').onclick = () => finish(null);
    input.onkeydown = event => { if (event.key === 'Enter') { event.preventDefault(); confirmButton.click(); } };
    dialog.showModal();
    if (field) { input.focus(); input.select(); } else confirmButton.focus();
  });
}

async function askConfirm(options) {
  return (await openAsk(options)) === true;
}

async function askText(options) {
  const value = await openAsk({...options, field: {value: options.value, placeholder: options.placeholder}});
  return value === null ? null : String(value).trim();
}
