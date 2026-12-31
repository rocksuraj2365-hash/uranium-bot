(function () {
  'use strict';
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));
  const messagesEl = $('#messages');
  const form = $('#composer');
  const input = $('#commandInput');
  const sendBtn = $('#sendBtn');
  const chipsEl = $('#chips');
  const toastsEl = $('#toasts');
  const DEFAULT_PLACEHOLDER = 'Message #general — try ping, help, ms duty status…';
  let busy = false;
  let pendingPrompt = null;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const NAMES = { '200000000000000001': 'Avery', '200000000000000002': 'Nova', '300000000000000001': 'Uranium' };
  const CHANNELS = { '400000000000000001': 'general', '400000000000000002': 'commands', '400000000000000003': 'General Voice' };
  const ROLES = { '500000000000000001': 'Members', '500000000000000002': 'Moderator', '500000000000000003': 'Uranium', '100000000000000001': '@everyone' };

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }
  function safeUrl(url) {
    try { const parsed = new URL(String(url), window.location.origin); return ['http:', 'https:'].includes(parsed.protocol) ? parsed.href : null; } catch { return null; }
  }
  function formatTs(sec, style) {
    const ms = Number(sec) * 1000;
    const d = new Date(ms);
    if (style === 'R') {
      let diff = Math.round((ms - Date.now()) / 1000);
      const units = [['year', 31536000], ['month', 2592000], ['day', 86400], ['hour', 3600], ['minute', 60], ['second', 1]];
      for (const [unit, seconds] of units) {
        if (Math.abs(diff) >= seconds || unit === 'second') {
          const value = Math.round(diff / seconds);
          try { return new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' }).format(value, unit); } catch { return value + ' ' + unit + (Math.abs(value) === 1 ? '' : 's'); }
        }
      }
    }
    if (style === 't') return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (style === 'T') return d.toLocaleTimeString();
    if (style === 'd') return d.toLocaleDateString();
    if (style === 'D') return d.toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' });
    return d.toLocaleString();
  }

  function renderInline(raw) {
    const tokens = [];
    const stash = (html) => { const key = '\u0000' + tokens.length + '\u0000'; tokens.push(html); return key; };
    let text = String(raw == null ? '' : raw);
    text = text.replace(/`([^`\n]+)`/g, (_, code) => stash('<code class="md-inline">' + escapeHtml(code) + '</code>'));
    text = text.replace(/<t:(\d{9,12})(?::([a-zA-Z]))?>/g, (_, sec, style) => stash('<span class="ts" title="' + escapeHtml(new Date(Number(sec) * 1000).toLocaleString()) + '">' + escapeHtml(formatTs(sec, style || 'f')) + '</span>'));
    text = text.replace(/<a?:([a-zA-Z0-9_]{2,32}):(\d{17,20})>/g, (_, name, id) => stash('<img class="emoji" src="https://cdn.discordapp.com/emojis/' + encodeURIComponent(id) + '.png" alt="' + escapeHtml(name) + '" loading="lazy">'));
    text = text.replace(/<@!?(\d{17,20})>/g, (_, id) => stash('<span class="mention">@' + escapeHtml(NAMES[id] || ('user_' + id.slice(-4))) + '</span>'));
    text = text.replace(/<@&(\d{17,20})>/g, (_, id) => stash('<span class="mention">@' + escapeHtml(ROLES[id] || ('role_' + id.slice(-4))) + '</span>'));
    text = text.replace(/<#(\d{17,20})>/g, (_, id) => stash('<span class="mention">#' + escapeHtml(CHANNELS[id] || ('channel_' + id.slice(-4))) + '</span>'));
    text = text.replace(/https?:\/\/[^\s<>]+/g, (url) => {
      const href = safeUrl(url.replace(/[),.;!?]+$/, ''));
      if (!href) return url;
      const trailing = url.slice(url.replace(/[),.;!?]+$/, '').length);
      return stash('<a class="md-link" href="' + escapeHtml(href) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(url) + '</a>') + trailing;
    });
    text = escapeHtml(text);
    text = text.replace(/◆/g, '✦');
    text = text.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    text = text.replace(/__([^_\n]+)__/g, '<u>$1</u>');
    text = text.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
    text = text.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    text = text.replace(/(^|[^_\w])_([^_\n]+)_/g, '$1<em>$2</em>');
    text = text.replace(/\u0000(\d+)\u0000/g, (_, index) => tokens[Number(index)] || '');
    return text;
  }

  function renderMarkdown(raw) {
    const blocks = [];
    let text = String(raw == null ? '' : raw);
    text = text.replace(/```([\s\S]*?)```/g, (_, code) => {
      const key = '\u0001BLOCK' + blocks.length + '\u0001';
      blocks.push('<pre class="md-pre">' + escapeHtml(code.replace(/^\n+|\n+$/g, '')) + '</pre>');
      return key;
    });
    const out = [];
    for (const line of text.split('\n')) {
      const blockMatch = /^\u0001BLOCK(\d+)\u0001$/.exec(line.trim());
      if (blockMatch) { out.push(blocks[Number(blockMatch[1])]); continue; }
      if (/^###\s+/.test(line)) out.push('<div class="md-h3">' + renderInline(line.replace(/^###\s+/, '')) + '</div>');
      else if (/^##\s+/.test(line)) out.push('<div class="md-h2">' + renderInline(line.replace(/^##\s+/, '')) + '</div>');
      else if (/^#\s+/.test(line)) out.push('<div class="md-h1">' + renderInline(line.replace(/^#\s+/, '')) + '</div>');
      else if (/^-#\s+/.test(line)) out.push('<div class="md-sub">' + renderInline(line.replace(/^-#\s+/, '')) + '</div>');
      else if (/^>\s?/.test(line)) out.push('<div class="md-quote">' + renderInline(line.replace(/^>\s?/, '')) + '</div>');
      else if (line.trim() === '') out.push('<div class="md-line"></div>');
      else out.push('<div class="md-line">' + renderInline(line) + '</div>');
    }
    return out.join('');
  }

  function colorHex(value, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback || '#5865f2';
    return '#' + (n & 0xffffff).toString(16).padStart(6, '0');
  }
  function toast(message) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = message;
    toastsEl.appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; el.style.transform = 'translateY(6px)'; el.style.transition = 'all .2s'; setTimeout(() => el.remove(), 220); }, 2600);
  }
  function emojiNode(emoji) {
    if (!emoji) return null;
    if (emoji.id) {
      const img = document.createElement('img');
      img.className = 'emoji';
      img.alt = emoji.name || 'emoji';
      img.src = 'https://cdn.discordapp.com/emojis/' + encodeURIComponent(emoji.id) + (emoji.animated ? '.gif' : '.png');
      img.loading = 'lazy';
      return img;
    }
    const span = document.createElement('span');
    span.textContent = emoji.name || '';
    return span;
  }
  function handleButton(component, sourceEl) {
    const customId = String(component.custom_id || '');
    if (Number(component.style) === 5) {
      const href = safeUrl(component.url);
      if (href) window.open(href, '_blank', 'noopener,noreferrer');
      else toast('That link is not available in the simulator.');
      return;
    }
    if (customId.startsWith('dismiss:')) {
      const msg = (sourceEl && sourceEl.closest && sourceEl.closest('.msg')) || document.querySelector('.msg.is-bot:last-of-type');
      if (msg) { msg.style.transition = 'opacity .18s'; msg.style.opacity = '0'; setTimeout(() => msg.remove(), 180); }
      toast('Result dismissed.');
      return;
    }
    if (customId.startsWith('undo:')) { toast('Undo preview: on Discord this would roll the action back.'); return; }
    if (customId.startsWith('case:')) { toast('Case #' + customId.split(':')[1] + ' is stored in the simulator session.'); return; }
    if (customId.startsWith('help:')) { toast('Help panel controls work on the live Discord message.'); return; }
    toast('Button clicked: ' + (customId || component.label || 'action'));
  }
  function makeButton(component) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cv2-btn style-' + (Number(component.style) || 2);
    if (component.disabled) btn.disabled = true;
    const icon = emojiNode(component.emoji);
    if (icon) btn.appendChild(icon);
    if (component.label) {
      const span = document.createElement('span');
      span.textContent = component.label;
      btn.appendChild(span);
    }
    if (!component.label && !component.emoji) btn.textContent = 'Button';
    btn.addEventListener('click', () => handleButton(component, btn));
    return btn;
  }
  function renderComponent(component) {
    if (!component || typeof component !== 'object') return null;
    const type = Number(component.type);
    if (type === 17) {
      const el = document.createElement('div');
      el.className = 'cv2-container';
      el.style.borderLeftColor = colorHex(component.accent_color);
      for (const child of component.components || []) { const node = renderComponent(child); if (node) el.appendChild(node); }
      return el;
    }
    if (type === 10) {
      const el = document.createElement('div');
      el.className = 'cv2-text';
      el.innerHTML = renderMarkdown(component.content);
      return el;
    }
    if (type === 14) {
      const hr = document.createElement('hr');
      hr.className = 'cv2-sep';
      return hr;
    }
    if (type === 9) {
      const el = document.createElement('div');
      el.className = 'cv2-section';
      const textWrap = document.createElement('div');
      textWrap.className = 'cv2-section-text';
      for (const child of component.components || []) { const node = renderComponent(child); if (node) textWrap.appendChild(node); }
      el.appendChild(textWrap);
      if (component.accessory) { const acc = renderComponent(component.accessory); if (acc) el.appendChild(acc); }
      return el;
    }
    if (type === 1) {
      const el = document.createElement('div');
      el.className = 'cv2-row';
      for (const child of component.components || []) { const node = renderComponent(child); if (node) el.appendChild(node); }
      return el;
    }
    if (type === 2) return makeButton(component);
    if (type === 3) {
      const select = document.createElement('select');
      select.className = 'cv2-select';
      const placeholder = document.createElement('option');
      placeholder.value = '';
      placeholder.textContent = component.placeholder || 'Choose an option…';
      select.appendChild(placeholder);
      for (const option of component.options || []) {
        const opt = document.createElement('option');
        opt.value = String(option.value == null ? option.label : option.value);
        opt.textContent = option.label || opt.value;
        if (option.description) opt.title = option.description;
        select.appendChild(opt);
      }
      if (component.disabled) select.disabled = true;
      select.addEventListener('change', () => toast('Selected: ' + select.options[select.selectedIndex].textContent + ' (preview only)'));
      return select;
    }
    if (type === 11) {
      const url = safeUrl(component.media && component.media.url);
      if (!url) return null;
      const img = document.createElement('img');
      img.className = 'cv2-thumb';
      img.src = url;
      img.alt = component.description || 'Thumbnail';
      img.loading = 'lazy';
      return img;
    }
    if (type === 12) {
      const el = document.createElement('div');
      el.className = 'cv2-gallery';
      for (const item of component.items || []) {
        const url = safeUrl(item && item.media && item.media.url);
        if (!url) continue;
        const img = document.createElement('img');
        img.src = url;
        img.alt = (item.description || 'Attachment image');
        img.loading = 'lazy';
        el.appendChild(img);
      }
      return el.childNodes.length ? el : null;
    }
    if (type === 13) {
      const el = document.createElement('div');
      el.className = 'cv2-file';
      el.textContent = '📎 ' + ((component.file && component.file.url) || 'Attachment');
      return el;
    }
    return null;
  }
  function renderEmbed(embed) {
    const el = document.createElement('div');
    el.className = 'embed';
    el.style.borderLeftColor = colorHex(embed.color);
    if (embed.author && embed.author.name) {
      const author = document.createElement('div');
      author.className = 'embed-footer';
      author.textContent = embed.author.name;
      el.appendChild(author);
    }
    if (embed.title) {
      const title = document.createElement('div');
      title.className = 'embed-title';
      title.textContent = embed.title;
      el.appendChild(title);
    }
    if (embed.description) {
      const desc = document.createElement('div');
      desc.innerHTML = renderMarkdown(embed.description);
      el.appendChild(desc);
    }
    if (Array.isArray(embed.fields) && embed.fields.length) {
      const fields = document.createElement('div');
      fields.className = 'embed-fields';
      for (const field of embed.fields) {
        const item = document.createElement('div');
        item.className = 'embed-field';
        const name = document.createElement('b');
        name.textContent = field.name || '';
        item.appendChild(name);
        const value = document.createElement('div');
        value.innerHTML = renderMarkdown(field.value || '—');
        item.appendChild(value);
        fields.appendChild(item);
      }
      el.appendChild(fields);
    }
    for (const image of [embed.image && embed.image.url, embed.thumbnail && embed.thumbnail.url]) {
      const url = safeUrl(image);
      if (!url) continue;
      const img = document.createElement('img');
      img.src = url;
      img.alt = 'Embed image';
      img.loading = 'lazy';
      el.appendChild(img);
    }
    if (embed.footer && embed.footer.text) {
      const footer = document.createElement('div');
      footer.className = 'embed-footer';
      footer.textContent = embed.footer.text;
      el.appendChild(footer);
    }
    return el;
  }
  function renderPayload(payload) {
    const root = document.createElement('div');
    root.className = 'msg-content';
    if (!payload || typeof payload !== 'object') { root.textContent = String(payload == null ? '' : payload); return root; }
    if (payload.content) { const node = document.createElement('div'); node.innerHTML = renderMarkdown(payload.content); root.appendChild(node); }
    if (Array.isArray(payload.embeds)) for (const embed of payload.embeds) if (embed) root.appendChild(renderEmbed(embed));
    if (Array.isArray(payload.components)) {
      for (const component of payload.components) {
        const node = renderComponent(component);
        if (node) root.appendChild(node);
      }
    }
    if (!root.childNodes.length) root.textContent = '(empty response)';
    return root;
  }

  function scrollBottom() { messagesEl.scrollTop = messagesEl.scrollHeight; }
  function nowLabel() { return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }
  function appendMessage(kind, authorName) {
    const msg = document.createElement('div');
    msg.className = 'msg ' + (kind === 'bot' ? 'is-bot' : 'is-user');
    const avatar = document.createElement('div');
    avatar.className = 'msg-avatar ' + (kind === 'bot' ? 'bot' : 'user');
    avatar.textContent = kind === 'bot' ? '☢' : 'A';
    const body = document.createElement('div');
    body.className = 'msg-body';
    const meta = document.createElement('div');
    meta.className = 'msg-meta';
    const author = document.createElement('span');
    author.className = 'msg-author' + (kind === 'bot' ? ' bot-name' : '');
    author.textContent = authorName;
    meta.appendChild(author);
    if (kind === 'bot') {
      const tag = document.createElement('span');
      tag.className = 'bot-tag';
      tag.textContent = 'APP';
      meta.appendChild(tag);
    }
    const time = document.createElement('span');
    time.className = 'msg-time';
    time.textContent = 'Today at ' + nowLabel();
    meta.appendChild(time);
    const content = document.createElement('div');
    content.className = 'msg-content';
    body.appendChild(meta);
    body.appendChild(content);
    msg.appendChild(avatar);
    msg.appendChild(body);
    messagesEl.appendChild(msg);
    scrollBottom();
    return { msg, content };
  }
  function addUserMessage(text) {
    const { content } = appendMessage('user', 'Avery');
    content.textContent = text;
    scrollBottom();
  }
  function addBotMessage() {
    const bot = appendMessage('bot', 'Uranium');
    bot.content.innerHTML = '<div class="typing" aria-label="Uranium is typing"><span></span><span></span><span></span></div>';
    scrollBottom();
    return bot;
  }

  async function sendCommand(raw) {
    const text = String(raw || '').trim();
    if (!text || busy) return;
    input.value = '';
    addUserMessage(text);
    let requestBody = { input: text };
    if (pendingPrompt && !/^[!/]/.test(text)) {
      requestBody = { input: pendingPrompt, answer: text };
      pendingPrompt = null;
      input.placeholder = DEFAULT_PLACEHOLDER;
    } else {
      pendingPrompt = null;
      input.placeholder = DEFAULT_PLACEHOLDER;
    }
    busy = true;
    sendBtn.disabled = true;
    const bot = addBotMessage();
    try {
      const response = await fetch('/api/simulator/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || ('Request failed (' + response.status + ')'));
      const frames = Array.isArray(data.frames) ? data.frames : [];
      const finalPayload = data.final;
      if (frames.length > 1 && finalPayload) {
        const delay = frames.length > 8 ? 65 : 130;
        for (let i = 0; i < frames.length; i += 1) {
          const payload = frames[i] && frames[i].payload;
          if (!payload) continue;
          bot.content.replaceChildren(renderPayload(payload));
          scrollBottom();
          if (i < frames.length - 1) await sleep(delay);
        }
      }
      if (finalPayload) bot.content.replaceChildren(renderPayload(finalPayload));
      else bot.content.replaceChildren(renderPayload({ content: 'No response returned by the simulator.' }));
      if (data.awaitingPrompt) {
        pendingPrompt = data.promptInput || text;
        input.placeholder = 'Type your answer to the prompt above…';
        toast('Uranium needs one more detail — reply below.');
      }
    } catch (error) {
      bot.content.replaceChildren(renderPayload({ content: '# ⚠️ Simulator error\n' + (error && error.message ? error.message : 'Could not reach the simulator.') }));
    } finally {
      busy = false;
      sendBtn.disabled = false;
      scrollBottom();
      input.focus();
    }
  }

  function setChips(list) {
    chipsEl.replaceChildren();
    for (const item of list) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chip';
      chip.textContent = item;
      chip.addEventListener('click', () => sendCommand(item));
      chipsEl.appendChild(chip);
    }
  }

  function showWelcome() {
    const welcome = {
      flags: 32768,
      components: [{
        type: 17,
        accent_color: 0x5865f2,
        components: [
          { type: 10, content: '# ☢️ Welcome to the Uranium Simulator\n-# Real bot handlers · mocked Discord server · nothing leaves this sandbox' },
          { type: 14, divider: true, spacing: 1 },
          { type: 10, content: 'Type a real prefix or slash-style command below, like `!ping`, `!help`, `!ms duty status`, `!serverinfo`, or `!ban @Nova spamming`.\n\nThe actual command handlers run on the server with a mock moderator, guild, members and channels. Components V2 cards, loading frames, embeds and buttons render here just like Discord — and destructive actions only touch the local mock.' },
          { type: 14, divider: true, spacing: 1 },
          { type: 1, components: [
            { type: 2, style: 2, custom_id: 'dismiss:welcome', label: 'Dismiss', emoji: { name: '✖️' } },
            { type: 2, style: 5, label: 'Browse commands', url: '/commands' },
          ] },
        ],
      }],
    };
    const bot = appendMessage('bot', 'Uranium');
    bot.content.replaceChildren(renderPayload(welcome));
  }

  form.addEventListener('submit', (event) => { event.preventDefault(); sendCommand(input.value); });

  /* ---------- Mobile channel drawer ---------- */
  const shell = document.querySelector('.sim-shell');
  const openDrawerBtn = $('#openDrawer');
  const closeDrawerBtn = $('#closeDrawer');
  const drawerOverlay = $('#drawerOverlay');
  function setDrawer(open) {
    if (!shell) return;
    shell.classList.toggle('drawer-open', open);
    if (openDrawerBtn) openDrawerBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) closeDrawerBtn?.focus?.({ preventScroll: true });
  }
  if (openDrawerBtn) openDrawerBtn.addEventListener('click', () => setDrawer(!shell.classList.contains('drawer-open')));
  if (closeDrawerBtn) closeDrawerBtn.addEventListener('click', () => { setDrawer(false); openDrawerBtn?.focus?.({ preventScroll: true }); });
  if (drawerOverlay) drawerOverlay.addEventListener('click', () => setDrawer(false));
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && shell?.classList.contains('drawer-open')) setDrawer(false); });
  $$('.sidebar [data-fill]').forEach((el) => el.addEventListener('click', () => setDrawer(false)));
  document.querySelectorAll('[data-fill]').forEach((el) => {
    el.addEventListener('click', () => sendCommand(el.getAttribute('data-fill')));
  });
  const railHelp = $('#railHelp');
  if (railHelp) railHelp.addEventListener('click', () => sendCommand('!help'));

  setChips(['!ping', '!help', '!serverinfo', '!ms duty status', '!ban @Nova spamming']);
  showWelcome();
  fetch('/api/simulator/meta').then((response) => response.ok ? response.json() : null).then((meta) => {
    if (meta && Array.isArray(meta.suggestions) && meta.suggestions.length) setChips(meta.suggestions.slice(0, 10));
  }).catch(() => {});
})();
