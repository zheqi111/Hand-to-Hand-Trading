import {api} from './account.js';

let token;
const request=document.querySelector('#request-reset'),reset=document.querySelector('#set-password');
const message=document.querySelector('#reset-message');
function readLink() {
  token=location.hash.slice(1);
  if (token) history.replaceState(null,'',location.pathname);
  request.hidden=Boolean(token);reset.hidden=!token;
  reset.reset();message.textContent='';
}
window.addEventListener('hashchange',readLink);
readLink();
async function submit(e) {
  e.preventDefault();
  const form=e.currentTarget,button=form.querySelector('button'),fields=Object.fromEntries(new FormData(form));
  if (form===reset && fields.password!==fields.confirmation) {message.textContent='Enter the same password in both fields.';return;}
  button.disabled=true;message.textContent='';
  try {
    if (form===request) {
      await api('/api/account/forgot-password',{email:fields.email});
      message.textContent='If an account uses this email, a reset link will arrive shortly. The link expires in 30 minutes.';
    } else {
      await api('/api/account/reset-password',{token,password:fields.password});
      form.reset();form.hidden=true;message.textContent='Your password is updated. Sign in again on your devices.';
    }
  } catch(error) {message.textContent=error.message;if (token)document.querySelector('#another').hidden=false;}
  finally {button.disabled=false;}
}
request.onsubmit=reset.onsubmit=submit;
