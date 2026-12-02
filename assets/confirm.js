// A small "are you sure?" box in the site's style (styles in assets/dash.css).
//   if (await confirmBox({ title: 'ログアウトしますか？', text: '…', ok: 'ログアウト' })) { … }
// Resolves true for the OK button, false for キャンセル / Esc / a tap outside the box.
function confirmBox({ title, text = '', ok = 'OK', cancel = 'キャンセル' }) {
  let dlg = document.getElementById('confirmBox');
  if (!dlg) {
    dlg = document.createElement('dialog');
    dlg.id = 'confirmBox';
    dlg.className = 'confirm';
    dlg.innerHTML = `
      <form method="dialog" class="confirm-card">
        <h2 class="confirm-title"></h2>
        <p class="confirm-text"></p>
        <div class="confirm-btns">
          <button value="cancel" class="confirm-cancel"></button>
          <button value="ok" class="confirm-ok"></button>
        </div>
      </form>`;
    // a tap on the dimmed area outside the card = キャンセル
    dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close('cancel'); });
    document.body.append(dlg);
  }
  dlg.querySelector('.confirm-title').textContent = title;
  dlg.querySelector('.confirm-text').textContent = text;
  dlg.querySelector('.confirm-text').hidden = !text;
  dlg.querySelector('.confirm-ok').textContent = ok;
  dlg.querySelector('.confirm-cancel').textContent = cancel || '';
  dlg.querySelector('.confirm-cancel').hidden = cancel === null;     // cancel: null → a message with only the OK button
  dlg.returnValue = 'cancel';
  return new Promise(resolve => {
    dlg.addEventListener('close', () => resolve(dlg.returnValue === 'ok'), { once: true });
    dlg.showModal();
    dlg.querySelector(cancel === null ? '.confirm-ok' : '.confirm-cancel').focus();
  });
}
