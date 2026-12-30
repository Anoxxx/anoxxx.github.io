import { discussion } from '../reading/discussion.mjs?v=4';

const api = 'https://reading-room-zf.ieffei.chatgpt.site/review';
const form = document.querySelector('form');
const input = document.querySelector('#code');
const status = document.querySelector('#status');
const submit = form.querySelector('button');
const bytes = (text) => new TextEncoder().encode(text);
const encode = (data) => btoa(String.fromCharCode(...data));
const decode = (data) => Uint8Array.from(atob(data), (c) => c.charCodeAt(0));

async function request(data) {
  const response = await fetch(api, {
    method: 'POST', credentials: 'omit', cache: 'no-store', redirect: 'error',
    referrerPolicy: 'no-referrer', body: JSON.stringify(data), signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw Object.assign(new Error('Request failed'), { status: response.status });
  return response.json();
}

async function unlock(value) {
  const secret = await crypto.subtle.importKey('raw', bytes(value), 'PBKDF2', false, ['deriveBits']);
  const seed = await crypto.subtle.deriveBits({
    name: 'PBKDF2', salt: bytes('zhengfei.info/review/v1'), iterations: 600000, hash: 'SHA-256',
  }, secret, 256);
  const master = await crypto.subtle.importKey('raw', seed, 'HKDF', false, ['deriveBits']);
  const derive = (label) => crypto.subtle.deriveBits({
    name: 'HKDF', salt: bytes('review/v1'), info: bytes(label), hash: 'SHA-256',
  }, master, 256);
  const key = async (label) => crypto.subtle.importKey('raw', await derive(label), 'AES-GCM', false, ['encrypt', 'decrypt']);
  const proof = encode(new Uint8Array(await derive('access')));
  const { session, doc, lifetime } = await request({ action: 'login', proof });
  const deadline = Date.now() + lifetime * 1000;
  const notesKey = await key('discussion');
  async function decrypt(k, data) {
    const box = decode(data);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: box.subarray(0, 12) }, k, box.subarray(12));
    return new TextDecoder().decode(plain);
  }
  async function seal(note) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const box = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, notesKey, bytes(JSON.stringify(note)));
    return encode([...iv, ...new Uint8Array(box)]);
  }

  const html = await decrypt(await key('document'), doc);
  const content = new DOMParser().parseFromString(html, 'text/html');
  if (!content.querySelector('article h1')) throw new Error('Document unavailable');
  const main = document.querySelector('main');
  main.replaceChildren(...content.body.childNodes);
  main.classList.remove('gate');
  document.querySelector('header').hidden = false;

  let locked = false;
  function clear() {
    if (locked) return;
    locked = true;
    document.body.replaceChildren();
    fetch(api, { method: 'POST', credentials: 'omit', redirect: 'error', keepalive: true,
      body: JSON.stringify({ action: 'logout', session }) }).catch(() => {});
  }
  function lock() {
    clear();
    location.replace(location.pathname);
  }
  addEventListener('pagehide', clear, { once: true });
  addEventListener('pageshow', (event) => { if (event.persisted) lock(); });
  document.addEventListener('visibilitychange', () => { if (Date.now() >= deadline) lock(); });
  setTimeout(lock, Math.max(0, deadline - Date.now()));
  async function call(action, fields = {}) {
    try { return await request({ ...fields, action, session }); }
    catch (error) { if (error.status === 401) lock(); throw error; }
  }
  discussion({ call, lock, seal, toggle: document.querySelector('#comments'),
    read: async (data) => JSON.parse(await decrypt(notesKey, data)) });
  scrollTo(0, 0);
}

if (window.top !== window.self || !crypto.subtle || location.origin !== 'https://zhengfei.info') {
  status.textContent = 'Open the original secure link in your browser.';
} else {
  submit.disabled = false;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    const code = input.value.toUpperCase().replace(/[\s-]/g, '');
    input.value = '';
    submit.disabled = true;
    status.textContent = 'Checking the passcode…';
    try { await unlock(code); }
    catch (error) {
      if (!form.isConnected) { location.replace(location.pathname); return; }
      status.textContent = error.status === 401 ? 'That passcode didn’t work. Please try again.'
        : error.status === 429 ? 'Too many attempts. Try again in five minutes.'
          : 'Could not open the document. Check your connection and try again.';
      submit.disabled = false;
      input.focus();
    }
  });
}
