/* The host supplies an authenticated transport and encrypts each message before storage. */
export function discussion({ call, lock, seal, read, toggle = null }) {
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
  // In opt-in mode a closed drawer and a disabled discussion are distinct.
  let enabled = !toggle;
  const lang = () => document.documentElement.lang;
  const tr = (en, zh) => (lang() === 'en' ? en : zh);
  const article = document.querySelector('article');
  const passages = [...article.querySelectorAll('span[lang]')];
  const wide = matchMedia('(min-width: 880px) and (min-height: 486px)');
  let items = [];
  let person = '';
  let pending = null;
  let active = null;
  let selection = null;
  let highlights = [];
  let viewResolved = false;
  let listView = false;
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
  const switchView = button('', 'rr-mode', () => {
    listView = !listView;
    paint();
    if (active) reveal(active);
  });
  const add = button('', '', () => compose(null, selection));
  const selectedButton = button('', 'rr-select', () => compose(null, selection));
  selectedButton.hidden = true;
  for (const action of [selectedButton, add, open]) {
    action.addEventListener('pointerdown', (event) => {
      if (selection) event.preventDefault();
    });
  }
  const hint = element('p', 'rr-hint');
  actions.append(cancel, send);
  composer.append(citation, named, note, privacy, actions);
  top.append(heading, add, dismiss);
  tabs.append(tabCurrent, tabDone, switchView);
  blocks.append(composer);
  pane.append(top, tabs, status, hint, blocks);
  dock.append(open, exit);
  document.body.append(pane, selectedButton);
  if (toggle) {
    toggle.after(dock);
    toggle.addEventListener('click', () => {
      enabled = !enabled;
      toggle.setAttribute('aria-checked', String(enabled));
      open.hidden = !enabled;
      if (enabled) {
        if (wide.matches) show();
        else sync();
        checkSelection();
      } else {
        selection = null;
        selectedButton.hidden = true;
        close();
        toggle.focus({ preventScroll: true });
      }
    });
    open.hidden = true;
  } else document.body.append(dock);

  function show() {
    pane.hidden = false;
    open.setAttribute('aria-expanded', 'true');
    dock.classList.add('rr-showing');
    mark();
    scheduleLayout();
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
    const from = offset(first, r.startContainer, false);
    const to = offset(last, r.endContainer, true);
    const quote = shown.map((n) => n.textContent.slice(n === first ? from : 0, n === last ? to : undefined))
      .join(' ').trim().replace(/\s+/g, ' ');
    if (!quote) return null;
    return {
      start: passages.indexOf(first), end: passages.indexOf(last), lang: lang(),
      from, to,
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
  // Passage offsets can still be in bounds after the author replaces the text.
  function matchesQuote(a) {
    if (!valid(a)) return false;
    const text = passages.slice(a.start, a.end + 1)
      .filter((span) => span.lang === a.lang)
      .map((span) => span.textContent.slice(span === passages[a.start] ? a.from : 0,
        span === passages[a.end] ? a.to : undefined))
      .join(' ').trim().replace(/\s+/g, ' ');
    return (text.length > 360 ? text.slice(0, 359) + '…' : text) === a.quote;
  }
  function mark() {
    highlights = (enabled ? items : []).filter((m) => !m.parent && (!m.resolved || m.id === active) && m.anchor?.lang === lang())
      .map((m) => ({ id: m.id, range: rangeOf(m.anchor) }));
    if (CSS.highlights && window.Highlight) {
      CSS.highlights.set('passages', new Highlight(...highlights.filter((h) => h.id !== active).map((h) => h.range)));
      const chosen = highlights.filter((h) => h.id === active).map((h) => h.range);
      if (!pane.hidden && pending?.anchor?.lang === lang()) chosen.push(rangeOf(pending.anchor));
      CSS.highlights.set('chosen', new Highlight(...chosen));
    }
    for (const card of blocks.querySelectorAll('.rr-thread')) {
      card.classList.toggle('rr-active', card.id === 'thread-' + active);
    }
  }
  function jump(m) {
    if (!m.anchor) return;
    active = m.id;
    const a = m.anchor;
    if (a.lang !== lang()) document.querySelector('[data-language=' + (a.lang === 'en' ? 'en' : 'zh') + ']').click();
    const el = passages[a.start];
    for (const span of passages.slice(a.start, a.end + 1)) {
      const details = span.closest('details');
      if (details) details.open = true;
    }
    mark();
    requestAnimationFrame(() => {
      const r = rangeOf(a);
      const rail = document.querySelector('aside');
      const space = rail && innerWidth <= 760 && getComputedStyle(rail).position === 'sticky' && !el.closest('h1, .lead') ? rail.offsetHeight : 0;
      if (!wide.matches) close();
      const y = r.getBoundingClientRect().top;
      if (y < space + 30 || y > innerHeight - 100) {
        window.scrollTo({ top: scrollY + y - space - (innerHeight - space) * 0.29, behavior: 'instant' });
      }
      if (!CSS.highlights) {
        getSelection().removeAllRanges();
        getSelection().addRange(r);
      }
      scheduleLayout();
    });
  }
  function checkSelection() {
    if (!enabled) return;
    selection = selectionAnchor();
    add.textContent = selection ? tr('Comment on selection', '评论选中内容') : tr('+ New comment', '+ 新评论');
    positionAction();
  }
  function positionAction() {
    if (!selection || (!wide.matches && !pane.hidden)) {
      selectedButton.hidden = true;
      return;
    }
    const range = rangeOf(selection);
    const rect = [...range.getClientRects()].filter((r) => r.width && r.bottom > 0 && r.top < innerHeight).at(-1);
    if (!rect) {
      selectedButton.hidden = true;
      return;
    }
    selectedButton.hidden = false;
    const limit = pane.hidden ? innerWidth : pane.getBoundingClientRect().left;
    const width = selectedButton.offsetWidth;
    const height = selectedButton.offsetHeight;
    const edge = article.getBoundingClientRect().right;
    const margin = (pane.hidden && document.querySelector('aside')?.getBoundingClientRect().left) || limit;
    const side = wide.matches && edge + width + 15 < margin;
    const x = side ? edge + 9 : Math.min(limit - width - 8, rect.right - 20);
    const y = side ? rect.top - 6 : rect.bottom + height + 10 < innerHeight ? rect.bottom + 8 : rect.top - height - 8;
    selectedButton.style.left = Math.max(8, x) + 'px';
    selectedButton.style.top = Math.max(8, Math.min(innerHeight - height - 8, y)) + 'px';
  }
  document.addEventListener('selectionchange', checkSelection);
  window.addEventListener('scroll', scheduleLayout, { passive: true });
  window.addEventListener('resize', scheduleLayout);
  article.addEventListener('toggle', scheduleLayout, true);
  const observer = new ResizeObserver(scheduleLayout);
  observer.observe(blocks);
  observer.observe(composer);
  observer.observe(document.querySelector('main'));
  article.addEventListener('click', (event) => {
    if (!getSelection().isCollapsed) return;
    const hit = highlights.find(({ range }) => [...range.getClientRects()].some((rect) =>
      event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom));
    if (hit) {
      event.preventDefault();
      show();
      active = hit.id;
      listView = false;
      viewResolved = !!items.find((m) => m.id === active)?.resolved;
      paint();
      reveal(active);
    }
  });
  document.addEventListener('keydown', (event) => {
    if (!enabled) return;
    if (event.key === 'Escape' && !pane.hidden) close();
    if (event.altKey && (event.metaKey || event.ctrlKey) && event.code === 'KeyM') {
      event.preventDefault();
      compose(null, selectionAnchor());
    }
  });
  function compose(parent, anchor) {
    if (composer.inert) return;
    if (!composer.hidden && note.value.trim() && (parent !== pending?.parent || anchor !== pending?.anchor)) {
      if (!confirm(tr('Discard your current draft?', '放弃当前草稿？'))) return;
    }
    if (parent !== pending?.parent || anchor !== pending?.anchor) note.value = '';
    pending = { parent, anchor };
    active = parent;
    viewResolved = false;
    if (anchor) listView = false;
    getSelection().removeAllRanges();
    selectedButton.hidden = true;
    show();
    composer.hidden = false;
    citation.textContent = anchor?.quote || (parent ? items.find((m) => m.id === parent)?.body : '');
    citation.hidden = !citation.textContent;
    if (person) named.value = person;
    paint();
    (named.value ? note : named).focus({ preventScroll: true });
  }
  function reveal(id) {
    const box = document.getElementById('thread-' + id);
    if (!box) return;
    if (inMargin()) scheduleLayout();
    else blocks.scrollTop += box.getBoundingClientRect().top - blocks.getBoundingClientRect().top;
  }
  const inMargin = () => wide.matches && !viewResolved && !listView;
  let frame = 0;
  function scheduleLayout() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      positionAction();
      if (!pane.hidden) alignCards();
    });
  }
  function lineTop(anchor) {
    if (!anchor || anchor.lang !== lang()) return null;
    const first = [...rangeOf(anchor).getClientRects()].find((r) => r.width && r.height);
    return first?.top ?? passages[anchor.start].closest('details')?.getBoundingClientRect().top ?? null;
  }
  // Keep the active card by its line. Neighbouring cards yield space above and below it.
  function alignCards() {
    const cards = [...blocks.children].filter((card) => !card.hidden);
    if (!cards.length || !inMargin()) {
      blocks.style.paddingBottom = '';
      for (const card of cards) card.style.marginTop = '';
      return;
    }
    const bounds = blocks.getBoundingClientRect();
    const heights = cards.map((card) => card.offsetHeight);
    const lines = cards.map((card) => {
      const y = lineTop(card.readingAnchor);
      return y === null ? null : y - bounds.top - 16;
    });
    const visible = (line) => line !== null && line > -bounds.top && line < bounds.height;
    let pivot = composer.hidden ? cards.findIndex((card, i) => card.classList.contains('rr-active') && visible(lines[i]))
      : cards.indexOf(composer);
    if (pivot < 0) pivot = lines.findIndex(visible);
    if (pivot < 0) pivot = Math.max(0, cards.findIndex((card) => card.classList.contains('rr-active')));
    const tops = [];
    const limit = bounds.height - heights[pivot] - 6;
    tops[pivot] = Math.max(0, Math.min(limit, visible(lines[pivot]) ? lines[pivot] : 0));
    for (let i = pivot - 1; i >= 0; i--) {
      tops[i] = Math.min(tops[i + 1] - heights[i] - 12, visible(lines[i]) ? lines[i] : Infinity);
    }
    for (let i = pivot + 1; i < cards.length; i++) {
      tops[i] = Math.max(tops[i - 1] + heights[i - 1] + 12, visible(lines[i]) ? lines[i] : 0);
    }
    cards.forEach((card, i) => {
      const gap = i ? tops[i] - tops[i - 1] - heights[i - 1] : Math.max(0, tops[0]);
      card.style.marginTop = gap + 'px';
    });
    blocks.style.paddingBottom = Math.max(6, bounds.height - tops.at(-1) - heights.at(-1)) + 'px';
    blocks.scrollTop = Math.max(0, -tops[0]);
  }
  function byPassage(a, b) {
    return (a?.start ?? -1) - (b?.start ?? -1) || (a?.from ?? 0) - (b?.from ?? 0);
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
    open.textContent = (toggle ? 'Threads' : tr('Comments', '评论')) + (count ? ' (' + count + ')' : '');
    exit.textContent = tr('Lock', '锁定');
    heading.textContent = tr('Comments', '评论');
    pane.setAttribute('aria-label', heading.textContent);
    dismiss.textContent = tr('Close', '关闭');
    tabCurrent.textContent = tr('Open', '进行中') + ' (' + count + ')';
    tabDone.textContent = tr('Resolved', '已解决') + ' (' + (roots.length - count) + ')';
    tabCurrent.setAttribute('aria-pressed', String(!viewResolved));
    tabDone.setAttribute('aria-pressed', String(viewResolved));
    switchView.hidden = viewResolved || !current.length;
    switchView.textContent = listView ? tr('In margin', '页边显示') : tr('List view', '列表显示');
    add.textContent = selection ? tr('Comment on selection', '评论选中内容') : tr('+ New comment', '+ 新评论');
    selectedButton.textContent = tr('Comment', '评论');
    named.placeholder = tr('Display name', '显示名称');
    named.setAttribute('aria-label', named.placeholder);
    note.placeholder = pending?.parent ? tr('Write a reply…', '回复…') : tr('Write a comment…', '写下评论…');
    note.setAttribute('aria-label', note.placeholder);
    cancel.textContent = tr('Cancel', '取消');
    send.textContent = composer.inert ? tr('Posting…', '发送中…') : pending?.parent ? tr('Reply', '回复') : tr('Post', '发表');
    privacy.textContent = tr('Names are unverified. Anyone with the code can read and resolve threads. You can delete your posts without replies during this session.', '姓名未经验证，持口令者都能阅读并处理讨论。在本次会话中，你可以删除自己尚无回复的留言。');
    hint.hidden = !composer.hidden || !!current.length;
    hint.textContent = viewResolved ? tr('No resolved threads.', '还没有已解决的讨论。')
      : tr('Select a passage to comment on it, or choose New comment to discuss the document.', '选中一段文字进行评论，或点“新评论”讨论整篇文章。');
    // Keep the form mounted so an incoming reply cannot interrupt a draft.
    for (const card of blocks.querySelectorAll('.rr-thread')) card.remove();
    const target = pending?.parent && roots.find((m) => m.id === pending.parent);
    composer.readingAnchor = pending?.anchor || target?.anchor;
    const ordered = inMargin() ? current.sort((a, b) => byPassage(a.anchor, b.anchor)) : current.reverse();
    let beforeDraft = !!target && inMargin();
    for (const m of ordered) {
      const replies = items.filter((x) => x.parent === m.id);
      const thread = element('div', 'rr-thread');
      thread.id = 'thread-' + m.id;
      thread.readingAnchor = m.anchor;
      if (m.anchor) thread.append(button(m.anchor.quote, 'rr-quote', () => jump(m)));
      if (m.earlier) thread.append(element('small', '', tr('Earlier wording', '原文已修改')), element('blockquote', 'rr-quote', m.earlier));
      thread.append(userMessage(m, !replies.length));
      for (const reply of replies) thread.append(userMessage(reply, true));
      const controls = element('div', 'rr-row');
      if (!m.resolved) controls.append(button(tr('Reply', '回复'), '', () => compose(m.id, null)));
      controls.append(button(m.resolved ? tr('Reopen', '重新开启') : tr('Resolve', '解决'), '', () => {
        change('resolve', { id: m.id, resolved: !m.resolved });
      }));
      thread.append(controls);
      if (beforeDraft || (pending?.anchor && inMargin() && byPassage(m.anchor, pending.anchor) < 0)) {
        blocks.insertBefore(thread, composer);
      } else blocks.append(thread);
      if (m.id === pending?.parent) beforeDraft = false;
    }
    blocks.scrollTop = composer.hidden ? held : 0;
    mark();
    scheduleLayout();
  }
  function sync() {
    if (!enabled) return Promise.resolve();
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
          if (typeof msg.name === 'string' && typeof msg.body === 'string' && msg.id === row.id && msg.parent === row.parent) {
            const a = msg.anchor;
            const earlier = a && !matchesQuote(a) && typeof a.quote === 'string' && a.quote.length <= 360 ? a.quote : null;
            if (earlier || valid(a)) out.push({ ...row, name: msg.name, body: msg.body, anchor: earlier ? null : a, earlier });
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
      if (action === 'post') {
        composer.inert = true;
        send.textContent = tr('Posting…', '发送中…');
        const payload = await seal(data);
        await call('post', { id: data.id, parent: data.parent, payload });
        composer.hidden = true;
        note.value = '';
        pending = null;
        active = data.parent || data.id;
      } else await call(action, data);
      if (refreshing) await refreshing;
      await sync();
      if (action === 'post') reveal(active);
    } catch (error) {
      status.textContent = error.status === 409 ? tr('This thread changed. Check the discussion and try again.', '讨论有更新，请检查后重试。')
        : tr('Could not save. Please try again.', '保存失败，请重试。');
      await sync();
    } finally {
      composer.inert = false;
      send.disabled = false;
      send.textContent = pending?.parent ? tr('Reply', '回复') : tr('Post', '发表');
      busy = false;
    }
  }
  composer.addEventListener('submit', async (event) => {
    event.preventDefault();
    const body = note.value.trim();
    person = named.value.trim();
    if (!body || !person || busy) return;
    const id = crypto.randomUUID();
    const { parent, anchor } = pending;
    await change('post', { id, parent, name: person, anchor, body });
  });
  note.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') composer.requestSubmit(); });
  wide.addEventListener('change', paint);
  new MutationObserver(() => {
    getSelection().removeAllRanges();
    selection = null;
    paint();
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
  setInterval(() => { if (!document.hidden) sync(); }, 10000);
  paint();
  sync();
}
