/* The host supplies an authenticated transport and encrypts each message before storage. */
export function discussion({ call, lock, seal, read }) {
  const element = (tag, cls, text) => {
    const item = document.createElement(tag);
    if (cls) item.className = cls;
    if (text != null) item.textContent = text;
    return item;
  };
  const button = (text, cls, handler) => {
    const b = element('button', cls, text);
    b.type = 'button';
    b.addEventListener('click', handler);
    return b;
  };
  const lang = () => document.documentElement.lang;
  const tr = (en, zh) => (lang() === 'en' ? en : zh);
  const article = document.querySelector('article');
  const passages = [...article.querySelectorAll('span[lang]')];
  let items = [];
  let person = '';
  let pending = null;
  let active = null;
  let selection = null;
  let highlights = [];
  let viewResolved = false;
  let busy = false;
  let refreshing = null;
  let lastList = '';
  const blocks = element('div', 'rr-blocks');
  const pane = element('div', 'rr-pane');
  pane.hidden = true;
  pane.setAttribute('role', 'region');
  const top = element('div', 'rr-top');
  const dock = element('div', 'rr-dock');
  const status = element('div', 'rr-status');
  status.setAttribute('role', 'status');
  const composer = element('form', 'rr-composer');
  composer.hidden = true;
  const citation = element('blockquote');
  const named = element('input');
  named.type = 'text';
  named.maxLength = 48;
  named.autocomplete = 'off';
  named.required = true;
  const note = element('textarea');
  note.required = true;
  note.maxLength = 2000;
  note.rows = 3;
  const send = element('button', 'rr-solid');
  send.type = 'submit';
  const privacy = element('small');
  const actions = element('div', 'rr-row');
  const cancel = button('', '', () => {
    composer.hidden = true;
    note.value = '';
    pending = null;
    paint();
  });
  const open = button('', 'rr-open', () => {
    if (!pane.hidden) close();
    else show();
  });
  open.setAttribute('aria-controls', 'reading-discussion');
  open.setAttribute('aria-expanded', 'false');
  pane.id = 'reading-discussion';
  const exit = button('', 'rr-lock', lock);
  const heading = element('strong');
  const dismiss = button('', 'rr-dismiss', close);
  const tabs = element('div', 'rr-filter');
  const tabCurrent = button('', '', () => tab(false));
  const tabDone = button('', '', () => tab(true));
  const add = button('', '', () => compose(null, selection));
  const selectedButton = button('', 'rr-select', () => compose(null, selection));
  selectedButton.hidden = true;
  selectedButton.addEventListener('pointerdown', (e) => e.preventDefault());
  const hint = element('p', 'rr-hint');
  actions.append(cancel, send);
  composer.append(citation, named, note, privacy, actions);
  top.append(heading, dismiss);
  tabs.append(tabCurrent, tabDone, add);
  pane.append(top, tabs, status, composer, hint, blocks);
  dock.append(open, exit);
  document.body.append(pane, dock, selectedButton);

  function show() {
    pane.hidden = false;
    open.setAttribute('aria-expanded', 'true');
    dock.classList.add('rr-showing');
    sync();
  }
  function close() {
    pane.hidden = true;
    open.setAttribute('aria-expanded', 'false');
    dock.classList.remove('rr-showing');
    active = null;
    mark();
    open.focus({ preventScroll: true });
  }
  function tab(resolved) {
    viewResolved = resolved;
    active = null;
    paint();
    blocks.scrollTop = 0;
  }

  // Store offsets against the original bilingual spans. Highlighting never changes the DOM.
  function selectionAnchor() {
    const s = getSelection();
    if (!s || s.isCollapsed || !s.rangeCount) return null;
    const r = s.getRangeAt(0);
    if (!article.contains(r.commonAncestorContainer)) return null;
    const shown = passages.filter((n) => n.lang === lang() && n.getClientRects().length && r.intersectsNode(n));
    if (!shown.length) return null;
    const first = shown[0];
    const last = shown.at(-1);
    function offset(n, point, end) {
      const part = document.createRange();
      part.selectNodeContents(n);
      if (!n.contains(point)) return end ? n.textContent.length : 0;
      part.setEnd(point, end ? r.endOffset : r.startOffset);
      return part.toString().length;
    }
    const quote = s.toString().trim().replace(/\s+/g, ' ');
    if (!quote) return null;
    return {
      start: passages.indexOf(first), end: passages.indexOf(last), lang: lang(),
      from: offset(first, r.startContainer, false), to: offset(last, r.endContainer, true),
      quote: quote.length > 360 ? quote.slice(0, 359) + '…' : quote,
    };
  }
  function point(n, pos) {
    const walker = document.createTreeWalker(n, NodeFilter.SHOW_TEXT);
    let left = pos;
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (left <= node.length) return [node, left];
      left -= node.length;
    }
    return [n, n.childNodes.length];
  }
  function rangeOf(a) {
    const r = document.createRange();
    r.setStart(...point(passages[a.start], a.from));
    r.setEnd(...point(passages[a.end], a.to));
    return r;
  }
  function valid(a) {
    if (!a) return true;
    return ['en', 'zh-Hans'].includes(a.lang) && typeof a.quote === 'string' && a.quote.length <= 360
      && [a.start, a.end, a.from, a.to].every((x) => Number.isSafeInteger(x) && x >= 0)
      && a.end >= a.start && passages[a.start]?.lang === a.lang && passages[a.end]?.lang === a.lang
      && a.from <= passages[a.start].textContent.length && a.to <= passages[a.end].textContent.length;
  }
  function mark() {
    highlights = items.filter((m) => !m.parent && (!m.resolved || m.id === active) && m.anchor?.lang === lang())
      .map((m) => ({ id: m.id, range: rangeOf(m.anchor) }));
    if (CSS.highlights && window.Highlight) {
      CSS.highlights.set('passages', new Highlight(...highlights.filter((h) => h.id !== active).map((h) => h.range)));
      CSS.highlights.set('chosen', new Highlight(...highlights.filter((h) => h.id === active).map((h) => h.range)));
    }
  }
  function jump(m) {
    if (!m.anchor) return;
    active = m.id;
    const a = m.anchor;
    if (a.lang !== lang()) document.querySelector('[data-language=' + (a.lang === 'en' ? 'en' : 'zh') + ']').click();
    const el = passages[a.start];
    if (el.closest('details')) el.closest('details').open = true;
    mark();
    requestAnimationFrame(() => {
      const r = rangeOf(a);
      const rail = document.querySelector('aside');
      const space = innerWidth <= 760 && getComputedStyle(rail).position === 'sticky' ? rail.offsetHeight : 0;
      if (innerWidth < 940) close();
      window.scrollTo({ top: scrollY + r.getBoundingClientRect().top - space - 64, behavior: 'instant' });
      if (!CSS.highlights) getSelection().selectAllChildren(el);
    });
  }
  function checkSelection() {
    selection = selectionAnchor();
    selectedButton.hidden = !selection;
    if (!selection) return;
    const rect = getSelection().getRangeAt(0).getBoundingClientRect();
    selectedButton.style.left = Math.max(8, Math.min(innerWidth - selectedButton.offsetWidth - 8, rect.right - 20)) + 'px';
    selectedButton.style.top = Math.max(8, Math.min(innerHeight - 50, rect.bottom + 7)) + 'px';
  }
  document.addEventListener('selectionchange', checkSelection);
  window.addEventListener('scroll', () => { selectedButton.hidden = true; }, { passive: true });
  article.addEventListener('click', (event) => {
    if (!getSelection().isCollapsed) return;
    const hit = highlights.find(({ range }) => [...range.getClientRects()].some((rect) =>
      event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom));
    if (hit) {
      event.preventDefault();
      show();
      active = hit.id;
      viewResolved = !!items.find((m) => m.id === active)?.resolved;
      paint();
      reveal(active);
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !pane.hidden) close();
    if (event.altKey && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'm') {
      event.preventDefault();
      compose(null, selectionAnchor());
    }
  });
  function compose(parent, anchor) {
    if (!composer.hidden && note.value.trim() && (parent !== pending?.parent || anchor !== pending?.anchor)) {
      if (!confirm(tr('Discard your current draft?', '放弃当前草稿？'))) return;
    }
    if (parent !== pending?.parent || anchor !== pending?.anchor) note.value = '';
    pending = { parent, anchor };
    active = parent;
    viewResolved = false;
    getSelection().removeAllRanges();
    selectedButton.hidden = true;
    show();
    composer.hidden = false;
    citation.textContent = anchor?.quote || (parent ? items.find((m) => m.id === parent)?.body : '');
    citation.hidden = !citation.textContent;
    if (person) named.value = person;
    paint();
    (named.value ? note : named).focus();
  }
  function reveal(id) {
    const box = document.getElementById('thread-' + id);
    if (box) blocks.scrollTop += box.getBoundingClientRect().top - blocks.getBoundingClientRect().top;
  }
  function userMessage(m, removable) {
    const msg = element('div', 'rr-message');
    const line = element('div', 'rr-author');
    const time = element('time', '', new Date(m.posted).toLocaleString(lang(), {
      month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
    }));
    line.append(element('b', '', m.name), time);
    if (m.mine && removable) line.append(button(tr('Delete', '删除'), 'rr-del', () => {
      if (confirm(tr('Delete your comment?', '删除这条评论？'))) change('delete', { id: m.id });
    }));
    msg.append(line, element('p', '', m.body));
    return msg;
  }
  function paint() {
    const roots = items.filter((m) => !m.parent);
    const count = roots.filter((m) => !m.resolved).length;
    const current = roots.filter((m) => !!m.resolved === viewResolved);
    const held = blocks.scrollTop;
    open.textContent = tr('Comments', '评论') + (count ? ' (' + count + ')' : '');
    exit.textContent = tr('Lock', '锁定');
    heading.textContent = tr('Discussion', '讨论');
    pane.setAttribute('aria-label', heading.textContent);
    dismiss.textContent = tr('Close', '关闭');
    tabCurrent.textContent = tr('Open', '进行中') + ' (' + count + ')';
    tabDone.textContent = tr('Resolved', '已解决') + ' (' + (roots.length - count) + ')';
    tabCurrent.setAttribute('aria-pressed', String(!viewResolved));
    tabDone.setAttribute('aria-pressed', String(viewResolved));
    add.textContent = tr('New comment', '新评论');
    selectedButton.textContent = tr('Comment', '评论');
    named.placeholder = tr('Display name', '显示名称');
    named.setAttribute('aria-label', named.placeholder);
    note.placeholder = pending?.parent ? tr('Write a reply…', '回复…') : tr('Write a comment…', '写下评论…');
    note.setAttribute('aria-label', note.placeholder);
    cancel.textContent = tr('Cancel', '取消');
    send.textContent = pending?.parent ? tr('Reply', '回复') : tr('Post', '发表');
    privacy.textContent = tr('Names are unverified. Anyone with the code can read and resolve threads. You can delete your posts without replies during this session.', '姓名未经验证，持口令者都能阅读并处理讨论。在本次会话中，你可以删除自己尚无回复的留言。');
    hint.hidden = !composer.hidden || !!current.length;
    hint.textContent = viewResolved ? tr('No resolved threads.', '还没有已解决的讨论。')
      : tr('Select a passage to comment on it, or choose New comment to discuss the document.', '选中一段文字进行评论，或点“新评论”讨论整篇文章。');
    blocks.replaceChildren();
    for (const m of current.reverse()) {
      const replies = items.filter((x) => x.parent === m.id);
      const thread = element('div', 'rr-thread');
      thread.id = 'thread-' + m.id;
      if (m.anchor) thread.append(button(m.anchor.quote, 'rr-quote', () => jump(m)));
      thread.append(userMessage(m, !replies.length));
      for (const reply of replies) thread.append(userMessage(reply, true));
      const controls = element('div', 'rr-row');
      if (!m.resolved) controls.append(button(tr('Reply', '回复'), '', () => compose(m.id, null)));
      controls.append(button(m.resolved ? tr('Reopen', '重新开启') : tr('Resolve', '解决'), '', () => {
        change('resolve', { id: m.id, resolved: !m.resolved });
      }));
      thread.append(controls);
      blocks.append(thread);
    }
    blocks.scrollTop = held;
    mark();
  }
  function sync() {
    if (!refreshing) refreshing = load().finally(() => { refreshing = null; });
    return refreshing;
  }
  async function load() {
    try {
      let rows = [];
      let page;
      do {
        page = (await call('list', { after: rows.at(-1)?.seq || 0 })).rows;
        rows = rows.concat(page);
      } while (page.length === 100);
      const signature = rows.map((r) => r.seq + '/' + r.resolved).join(',');
      if (status.dataset.offline) { status.textContent = ''; delete status.dataset.offline; }
      if (lastList === signature) return;
      const out = [];
      for (const row of rows) {
        try {
          const msg = await read(row.payload);
          if (typeof msg.name === 'string' && typeof msg.body === 'string' && valid(msg.anchor) && msg.id === row.id && msg.parent === row.parent) {
            out.push({ ...row, name: msg.name, body: msg.body, anchor: msg.anchor });
          }
        } catch { /* Unreadable records cannot supply markup or block other readers. */ }
      }
      items = out;
      lastList = signature;
      paint();
    } catch {
      status.dataset.offline = '1';
      status.textContent = tr('Unable to refresh. Retrying…', '刷新失败，正在重试…');
    }
  }
  async function change(action, data) {
    if (busy) return;
    busy = true;
    send.disabled = true;
    status.textContent = '';
    try {
      await call(action, data);
      if (action === 'post') {
        composer.hidden = true;
        note.value = '';
        pending = null;
        active = data.parent || data.id;
      }
      if (refreshing) await refreshing;
      await sync();
      if (action === 'post') reveal(active);
    } catch (error) {
      status.textContent = error.status === 409 ? tr('This thread changed. Check the discussion and try again.', '讨论有更新，请检查后重试。')
        : tr('Could not save. Please try again.', '保存失败，请重试。');
      await sync();
    } finally { send.disabled = false; busy = false; }
  }
  composer.addEventListener('submit', async (event) => {
    event.preventDefault();
    const body = note.value.trim();
    person = named.value.trim();
    if (!body || !person || busy) return;
    const id = crypto.randomUUID();
    const { parent, anchor } = pending;
    const payload = await seal({ id, parent, name: person, anchor, body });
    await change('post', { id, parent, payload });
  });
  note.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') composer.requestSubmit(); });
  new MutationObserver(paint).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
  setInterval(() => { if (!document.hidden) sync(); }, 10000);
  paint();
  sync();
}
