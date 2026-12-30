import { discussion } from '../reading/discussion.mjs?v=5';

const api = 'https://reading-room-zf.ieffei.chatgpt.site/room';
const toBytes = (s) => new TextEncoder().encode(s);
const fromBytes = (bytes) => new TextDecoder().decode(bytes);
const decode = (s) => Uint8Array.from(atob(s), (char) => char.charCodeAt(0));
const encode = (bytes) => btoa(String.fromCharCode(...bytes));
const form = document.querySelector('form');
const input = document.querySelector('#code');
const status = document.querySelector('#status');
const submit = form.querySelector('button');
const base = location.pathname;

async function request(fields) {
  const login = fields.action === 'login';
  const controller = new AbortController();
  let timer = setTimeout(() => controller.abort(), login ? 30000 : 20000);
  try {
    const response = await fetch(api, {
      method: 'POST', mode: 'cors', cache: 'no-store', credentials: 'omit',
      referrerPolicy: 'no-referrer', redirect: 'error',
      body: JSON.stringify(fields), headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      signal: controller.signal,
    });
    if (!response.ok) throw Object.assign(new Error('Request failed'), { status: response.status });
    if (login) {
      // The login response also carries the full encrypted document.
      clearTimeout(timer);
      timer = setTimeout(() => controller.abort(), 90000);
      status.textContent = 'Passcode accepted. Downloading the document…';
    }
    return await response.json();
  } catch (error) {
    if (error.name === 'AbortError' || error.name === 'TypeError') {
      throw new DOMException('Connection interrupted', 'NetworkError');
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function signIn(proof) {
  const fields = { action: 'login', proof };
  try {
    return await request(fields);
  } catch (error) {
    if (error.name !== 'NetworkError' && ![502, 503, 504].includes(error.status)) throw error;
    status.textContent = 'Connection interrupted. Retrying once…';
    await new Promise((resolve) => setTimeout(resolve, 1000));
    return request(fields);
  }
}

async function unlock(value) {
  const master = await crypto.subtle.importKey('raw', toBytes(value), 'HKDF', false, ['deriveBits']);
  const derive = async (info) => crypto.subtle.deriveBits({
    name: 'HKDF', salt: toBytes('reading-room/1'), info: toBytes(info), hash: 'SHA-256',
  }, master, 256);
  const key = async (label) => crypto.subtle.importKey('raw', await derive(label), 'AES-GCM', false, ['decrypt', 'encrypt']);
  const proof = encode(new Uint8Array(await derive('access')));
  const { session, doc, lifetime } = await signIn(proof);
  const notesKey = await key('discussion');
  async function open(secret, data) {
    const box = decode(data);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: box.subarray(0, 12) }, secret, box.subarray(12));
    return fromBytes(plain);
  }
  async function seal(note) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const body = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, notesKey, toBytes(JSON.stringify(note)));
    return encode([...iv, ...new Uint8Array(body)]);
  }
  const html = await open(await key('document'), doc);
  const content = new DOMParser().parseFromString(html, 'text/html');
  const script = content.querySelector('body > script:not([type])');
  if (!script || !content.querySelector('article')) throw new Error('Document unavailable');
  const runtime = document.createElement('script');
  runtime.textContent = script.textContent.replace(
    /document\.title=titles\[Number\(zh\)\].*?\n/, '\n',
  );
  content.querySelectorAll('script').forEach((n) => n.remove());
  document.getElementById('entrance').remove();
  document.head.append(...content.querySelectorAll('style'));
  document.body.replaceChildren(...content.body.childNodes);
  document.documentElement.dataset.stage = '0';
  document.body.append(runtime);
  const style = document.createElement('link');
  style.rel = 'stylesheet';
  style.href = '../reading/discussion.css?v=3';
  document.head.append(style);
  const deadline = Date.now() + lifetime * 1000;
  let locked = false;
  function lock() {
    if (locked) return;
    locked = true;
    document.body.replaceChildren();
    location.replace(base);
  }
  window.addEventListener('pagehide', () => {
    document.body.replaceChildren();
    fetch(api, { method: 'POST', credentials: 'omit', keepalive: true, redirect: 'error',
      body: JSON.stringify({ session, action: 'logout' }) }).catch(() => {});
  }, { once: true });
  window.addEventListener('pageshow', (event) => { if (event.persisted) lock(); });
  document.addEventListener('visibilitychange', () => { if (Date.now() > deadline) lock(); });
  setTimeout(lock, lifetime * 1000);
  async function call(action, fields = {}) {
    try { return await request({ ...fields, action, session }); }
    catch (err) { if (err.status === 401) lock(); throw err; }
  }
  discussion({ call, lock, seal, read: async (data) => JSON.parse(await open(notesKey, data)) });
  await document.fonts.ready;
  window.dispatchEvent(new Event('resize'));
  if (location.hash) window.dispatchEvent(new Event('hashchange'));
}

if (window.top !== window.self || !crypto.subtle || location.origin !== 'https://zhengfei.info') {
  status.textContent = 'Open the original secure link in your browser.';
} else {
  submit.disabled = false;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    status.textContent = 'Checking the passcode…';
    const code = input.value.replace(/\s/g, '');
    input.value = '';
    try { await unlock(code); }
    catch (error) {
      if (!form.isConnected) { location.replace(base); return; }
      submit.disabled = false;
      status.textContent = error.status === 401 ? 'That passcode didn’t work. Please try again.'
        : error.status === 429 ? 'Too many attempts. Try again in five minutes.'
          : error.name === 'NetworkError' ? 'Connection interrupted. Check your network and try again.'
            : 'Unable to open the document. Please try again shortly.';
      input.focus();
    }
  });
}
