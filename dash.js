/* Uranium Dashboard v2 — client-side app (vanilla JS, no dependencies).
   Real data: /api/me, /api/guilds, /api/guilds/:id/control, /health, /commands.json.
   Preview pages are clearly labelled and never claim to be live. */
(() => {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  /* Local file previews have no backend: run in clearly-labelled preview mode. */
  const STATIC_PREVIEW = location.protocol === 'file:';
  const LIVE_DASHBOARD = '/dashboard';

  const ROUTES = {
    overview: { label: 'Overview', icon: '◈' },
    servers: { label: 'Servers', icon: '▦' },
    moderation: { label: 'Moderation', icon: '🛡' },
    automod: { label: 'AutoMod', icon: '⚙' },
    welcome: { label: 'Welcome', icon: '👋' },
    logs: { label: 'Logs', icon: '📜' },
    music: { label: 'Music', icon: '🎵' },
    levels: { label: 'Levels', icon: '📈' },
    settings: { label: 'Settings', icon: '⚙' },
    premium: { label: 'Premium', icon: '💎' },
    audit: { label: 'Audit log', icon: '🕘' },
    commands: { label: 'Command library', icon: '⌘' }
  };

  const CMD_ICONS = {
    member: '👤', message: '💬', channel: '📺', role: '🏷️', voice: '🔊', server: '🏰',
    automod: '🛡️', info: 'ℹ️', music: '🎵', ai: '🤖', premium: '💎', license: '🔑',
    utility: '🧮', community: '🌐', fun: '🎮', servertools: '🧰', support: '📨',
    template: '🧩', security: '🔐', application: '📝', stats: '📊', reminders: '⏰',
    directory: '🗂️', engagement: '📈', devtools: '🛠️', antinuke: '🚨'
  };

  const state = {
    user: null,
    guilds: [],
    catalog: null,
    catalogError: '',
    filter: 'manageable',
    serverQuery: '',
    selectedGuildId: '',
    controlGuildId: '',
    controlChannels: [],
    route: 'overview',
    botOnline: null,
    audit: [],
    palette: { open: false, index: 0, items: [], lastFocus: null },
    commands: { page: 0, category: 'all', query: '' }
  };

  const store = {
    get(key, fallback) { try { const raw = sessionStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch { return fallback; } },
    set(key, value) { try { sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore */ } }
  };

  /* ---------- Helpers ---------- */
  const escapeHTML = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const initials = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2).map((p) => p[0]).join('').toUpperCase() || '?';
  const guildAvatarURL = (g) => g.icon ? 'https://cdn.discordapp.com/icons/' + encodeURIComponent(g.id) + '/' + encodeURIComponent(g.icon) + '.png?size=96' : '';
  const userAvatarURL = (u) => u.avatar ? 'https://cdn.discordapp.com/avatars/' + encodeURIComponent(u.id) + '/' + encodeURIComponent(u.avatar) + '.png?size=64' : '';
  const avatarHTML = (g) => guildAvatarURL(g)
    ? '<span class="server-avatar"><img src="' + escapeHTML(guildAvatarURL(g)) + '" alt="" loading="lazy" style="width:100%;height:100%;object-fit:cover;border-radius:inherit"></span>'
    : '<span class="server-avatar">' + escapeHTML(initials(g.name)) + '</span>';

  /* ---------- Toasts ---------- */
  function toast(message, type = 'info') {
    const wrap = $('#toasts');
    if (!wrap) return;
    const el = document.createElement('div');
    el.className = 'toast' + (type === 'ok' ? ' ok' : type === 'err' ? ' err' : '');
    el.setAttribute('role', type === 'err' ? 'alert' : 'status');
    const dot = document.createElement('span'); dot.className = 't-dot'; dot.setAttribute('aria-hidden', 'true');
    const text = document.createElement('span'); text.textContent = String(message || '');
    el.append(dot, text);
    wrap.append(el);
    const remove = () => { el.classList.add('out'); setTimeout(() => el.remove(), 300); };
    setTimeout(remove, 3400);
    el.addEventListener('click', remove);
  }

  /* ---------- Sparklines (sample trend, clearly decorative) ---------- */
  function seeded(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  function initSparklines() {
    const colors = { violet: '#a78bfa', cyan: '#22d3ee', lime: '#c6ff3d', amber: '#fbbf24' };
    $$('.spark').forEach((svg, idx) => {
      const color = colors[svg.dataset.spark] || colors.violet;
      const rand = seeded(101 + idx * 37);
      const w = 92, h = 34, n = 9;
      const vals = Array.from({ length: n }, (_, i) => 0.25 + 0.5 * Math.sin(i * 0.8 + idx) * 0.35 + rand() * 0.55);
      const pts = vals.map((v, i) => [Math.round((i / (n - 1)) * w), Math.round(h - 4 - Math.max(0.05, Math.min(1, v)) * (h - 8))]);
      const line = pts.map((p, i) => (i ? 'L' : 'M') + p[0] + ' ' + p[1]).join(' ');
      const area = line + ' L' + w + ' ' + h + ' L0 ' + h + ' Z';
      const linePath = $('path.line', svg);
      const areaPath = $('path.area', svg);
      if (linePath) { linePath.setAttribute('d', line); linePath.setAttribute('stroke', color); }
      if (areaPath) { areaPath.setAttribute('d', area); areaPath.setAttribute('fill', color); }
    });
  }

  /* ---------- Count up ---------- */
  function animateCount(el, target) {
    if (!el) return;
    const end = Number(target) || 0;
    if (reduceMotion) { el.textContent = end.toLocaleString(); return; }
    const start = performance.now();
    const duration = 850;
    const from = 0;
    function tick(now) {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      el.textContent = Math.round(from + (end - from) * eased).toLocaleString();
      if (t < 1) requestAnimationFrame(tick);
      else el.textContent = end.toLocaleString();
    }
    requestAnimationFrame(tick);
  }

  /* ---------- Reveal on scroll ---------- */
  let revealObserver = null;
  function initReveal(root) {
    const nodes = $$('.reveal', root || document);
    if (!('IntersectionObserver' in window) || reduceMotion) { nodes.forEach((n) => n.classList.add('in')); return; }
    if (!revealObserver) {
      revealObserver = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) { entry.target.classList.add('in'); revealObserver.unobserve(entry.target); }
        });
      }, { threshold: 0.08, rootMargin: '0px 0px -30px 0px' });
    }
    nodes.forEach((n) => {
      n.classList.remove('in');
      revealObserver.observe(n);
      // Elements already in the viewport should reveal immediately after paint.
      requestAnimationFrame(() => {
        const r = n.getBoundingClientRect();
        if (r.top < window.innerHeight && r.bottom > 0) { n.classList.add('in'); revealObserver.unobserve(n); }
      });
    });
  }

  /* ---------- Routing ---------- */
  function parseHash() {
    const raw = location.hash.replace(/^#\/?/, '').split(/[?/]/)[0].toLowerCase();
    return ROUTES[raw] ? raw : 'overview';
  }
  function routeTo(name) {
    if (!ROUTES[name]) name = 'overview';
    const current = location.hash.replace(/^#\/?/, '').split(/[?/]/)[0].toLowerCase();
    if (current === name) renderRoute(name);
    else location.hash = name;
  }
  function moveIndicator() {
    $$('.nav-group').forEach((group) => {
      const indicator = $('.nav-indicator', group);
      const active = $('.side-link.active', group);
      if (!indicator) return;
      if (!active) { indicator.style.opacity = '0'; return; }
      indicator.style.opacity = '1';
      indicator.style.height = active.offsetHeight + 'px';
      indicator.style.transform = 'translateY(' + active.offsetTop + 'px)';
    });
  }
  function closeSidebar() {
    const sidebar = $('#sidebar');
    const scrim = $('#scrim');
    sidebar.classList.remove('open');
    scrim.classList.remove('show');
    $('#menuBtn').setAttribute('aria-expanded', 'false');
  }
  function renderRoute(name, opts = {}) {
    if (!ROUTES[name]) name = 'overview';
    state.route = name;
    $$('.view').forEach((view) => {
      const active = view.dataset.view === name;
      view.hidden = !active;
      view.classList.toggle('active', active);
      if (active) {
        view.classList.remove('enter');
        // Force reflow so the enter animation replays on every navigation.
        void view.offsetWidth;
        view.classList.add('enter');
      }
    });
    $$('.side-link[data-route]').forEach((link) => {
      const active = link.dataset.route === name;
      link.classList.toggle('active', active);
      if (active) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    const label = ROUTES[name].label;
    $('#pageCrumb').textContent = label;
    document.title = 'Uranium • ' + label;
    closeSidebar();
    closeServerMenu();
    moveIndicator();
    if (!opts.keepScroll) window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
    initReveal($('#view-' + name));
    onEnterView(name);
  }
  function onEnterView(name) {
    if (name === 'commands') renderCommands();
    if (name === 'settings') {
      if (STATIC_PREVIEW) {
        const st = $('#settingsStatus');
        if (st) st.textContent = 'Preview mode — server settings are read-only. Open the live dashboard to load and save them.';
        return;
      }
      if (state.selectedGuildId) {
        const select = $('#controlGuild');
        if (select.value !== state.selectedGuildId) select.value = state.selectedGuildId;
        if (state.controlGuildId !== state.selectedGuildId) loadControl(state.selectedGuildId);
      }
    }
    if (name === 'audit') renderAudit();
    if (name === 'servers') renderServers();
    if (name === 'overview') renderFeatured();
    moveIndicator();
  }

  /* ---------- Profile / guilds ---------- */
  function applyProfile() {
    const user = state.user;
    if (!user) return;
    const name = user.username || 'Discord user';
    $('#profileName').textContent = name;
    $('#overviewName').textContent = ', ' + name + '.';
    const avatar = $('#profileAvatar');
    avatar.replaceChildren();
    const url = userAvatarURL(user);
    if (url) {
      const img = document.createElement('img'); img.src = url; img.alt = ''; img.loading = 'lazy';
      avatar.append(img);
    } else {
      avatar.textContent = initials(name);
    }
    $('#sessionUserLine').textContent = 'Signed in as ' + name + ' via Discord OAuth.';
  }

  async function loadProfile() {
    if (STATIC_PREVIEW) return;
    try {
      // Check the public session endpoint first so logged-out visitors are sent to
      // login without triggering a noisy 401 from /api/me in the console.
      const sessionRes = await fetch('/api/session', { credentials: 'same-origin', cache: 'no-store' });
      if (!sessionRes.ok) throw new Error('Could not check your login session.');
      const sessionData = await sessionRes.json().catch(() => ({}));
      if (!sessionData.user) { location.href = '/login?next=%2Fdashboard'; return; }
      state.user = sessionData.user;
      applyProfile();
    } catch (err) {
      toast(err.message || 'Could not load your profile.', 'err');
    }
    await loadGuilds();
  }

  async function loadGuilds() {
    if (STATIC_PREVIEW) return;
    try {
      const res = await fetch('/api/guilds', { credentials: 'same-origin', cache: 'no-store' });
      if (res.status === 401 || res.status === 403) { location.href = '/login'; return; }
      if (!res.ok) throw new Error('Could not load your Discord servers.');
      const list = await res.json();
      state.guilds = Array.isArray(list) ? list : [];
      const manageable = state.guilds.filter((g) => g.manageable);
      $('#statTotal').textContent = '';
      animateCount($('#statTotal'), state.guilds.length);
      animateCount($('#statManageable'), manageable.length);
      $('#sessionGuildLine').textContent = state.guilds.length + ' servers found · ' + manageable.length + ' manageable by you.';
      const saved = store.get('uranium.dash.guild', '');
      if (!state.selectedGuildId || !manageable.some((g) => g.id === state.selectedGuildId)) {
        state.selectedGuildId = manageable.some((g) => g.id === saved) ? saved : (manageable[0] ? manageable[0].id : '');
      }
      renderServerPicker();
      renderServers();
      renderFeatured();
      renderControlGuildOptions();
      if (state.route === 'settings' && state.selectedGuildId) loadControl(state.selectedGuildId);
      if (state.palette.open) renderPalette();
    } catch (err) {
      toast(err.message || 'Could not load your servers.', 'err');
      const box = $('#allServers');
      if (box) box.innerHTML = '<div class="empty-state">Could not load your servers. Use the refresh button to try again.</div>';
    }
  }

  function selectedGuild() {
    return state.guilds.find((g) => g.id === state.selectedGuildId) || null;
  }

  function setSelectedGuild(id, opts = {}) {
    const guild = state.guilds.find((g) => g.id === id);
    if (!guild) return;
    state.selectedGuildId = guild.id;
    store.set('uranium.dash.guild', guild.id);
    renderServerPicker();
    closeServerMenu();
    renderFeatured();
    renderServers();
    renderControlGuildOptions();
    if (!opts.silent) toast('Active server: ' + guild.name, 'ok');
    if (state.route === 'settings') loadControl(guild.id);
    else if (opts.openSettings) routeTo('settings');
  }

  /* ---------- Server picker ---------- */
  function renderServerPicker() {
    const guild = selectedGuild();
    const nameEl = $('#spName');
    const avEl = $('#spAvatar');
    if (guild) {
      nameEl.textContent = guild.name;
      const url = guildAvatarURL(guild);
      if (url) { avEl.innerHTML = '<img src="' + escapeHTML(url) + '" alt="" loading="lazy" style="width:100%;height:100%;object-fit:cover">'; }
      else { avEl.textContent = initials(guild.name); }
    } else {
      nameEl.textContent = 'Select server';
      avEl.textContent = '☢';
    }
    const list = $('#serverMenuList');
    const manageable = state.guilds.filter((g) => g.manageable);
    list.replaceChildren();
    if (!manageable.length) {
      const empty = document.createElement('div'); empty.className = 'palette-empty'; empty.textContent = 'No manageable servers found.';
      list.append(empty);
      return;
    }
    manageable.forEach((g) => {
      const btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'server-opt' + (g.id === state.selectedGuildId ? ' active' : '');
      btn.setAttribute('role', 'option'); btn.setAttribute('aria-selected', g.id === state.selectedGuildId ? 'true' : 'false');
      const url = guildAvatarURL(g);
      btn.innerHTML = '<span class="sp-avatar">' + (url ? '<img src="' + escapeHTML(url) + '" alt="" loading="lazy">' : escapeHTML(initials(g.name))) + '</span>' +
        '<span class="sp-meta"><span>' + escapeHTML(g.name) + '</span><small>ID · ' + escapeHTML(g.id) + '</small></span>' +
        '<span class="sp-check" aria-hidden="true">✓</span>';
      btn.addEventListener('click', () => setSelectedGuild(g.id));
      list.append(btn);
    });
  }
  function closeServerMenu() {
    const menu = $('#serverMenu');
    const btn = $('#serverPickerBtn');
    if (menu && !menu.hidden) menu.hidden = true;
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }

  /* ---------- Servers view ---------- */
  function serverCard(g, opts = {}) {
    const manageable = !!g.manageable;
    const card = document.createElement('article');
    card.className = 'server-card';
    const url = guildAvatarURL(g);
    const avatar = url
      ? '<span class="server-avatar"><img src="' + escapeHTML(url) + '" alt="" loading="lazy" style="width:100%;height:100%;object-fit:cover;border-radius:inherit"></span>'
      : '<span class="server-avatar">' + escapeHTML(initials(g.name)) + '</span>';
    const selected = g.id === state.selectedGuildId;
    card.innerHTML =
      '<div class="server-top">' + avatar +
        '<div style="min-width:0;flex:1"><h3 class="server-name">' + escapeHTML(g.name) + '</h3><p class="server-id">ID · ' + escapeHTML(g.id) + '</p></div>' +
        '<span class="chip ' + (manageable ? 'lime' : 'muted') + '">' + (manageable ? '✓ Manageable' : 'View only') + '</span>' +
      '</div>' +
      '<div class="server-actions">' +
        (manageable
          ? '<button class="btn btn-sm ' + (selected && opts.featured ? 'btn-primary' : 'btn-violet') + '" type="button" data-configure="' + escapeHTML(g.id) + '">' + (opts.featured ? 'Configure' : '⚙ Configure') + '</button>'
          : '<span class="btn btn-sm disabled" aria-disabled="true">No manage access</span>') +
        '<a class="icon-action" href="https://discord.com/channels/' + encodeURIComponent(g.id) + '" target="_blank" rel="noopener" aria-label="Open ' + escapeHTML(g.name) + ' in Discord" title="Open in Discord">↗</a>' +
        '<button class="icon-action" type="button" data-copy="' + escapeHTML(g.id) + '" aria-label="Copy server ID" title="Copy server ID">⧉</button>' +
      '</div>';
    return card;
  }

  function filteredGuilds() {
    const q = state.serverQuery.trim().toLowerCase();
    return state.guilds.filter((g) => (state.filter === 'all' || g.manageable) && (!q || g.name.toLowerCase().includes(q) || g.id.includes(q)));
  }

  function renderServers() {
    const box = $('#allServers');
    if (!box) return;
    const list = filteredGuilds();
    const manageable = state.guilds.filter((g) => g.manageable);
    box.replaceChildren();
    if (!list.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = STATIC_PREVIEW
        ? 'Preview mode — the live server list needs Discord sign-in on the live dashboard.'
        : (state.filter === 'manageable' ? 'No manageable servers match your search.' : 'No servers match your search.');
      box.append(empty);
    } else {
      list.forEach((g) => box.append(serverCard(g)));
    }
    const count = $('#serverCount');
    if (count) count.textContent = 'Showing ' + list.length + ' of ' + (state.filter === 'all' ? state.guilds.length : manageable.length) + ' servers';
  }

  function renderFeatured() {
    const box = $('#featuredServers');
    if (!box) return;
    const manageable = state.guilds.filter((g) => g.manageable);
    box.replaceChildren();
    if (STATIC_PREVIEW) {
      const note = document.createElement('div');
      note.className = 'empty-state';
      note.innerHTML = 'Preview mode — sign in on the <a href="' + LIVE_DASHBOARD + '" style="color:var(--lime)">live dashboard</a> to see the servers your Discord account can manage.';
      box.append(note);
      return;
    }
    if (!state.guilds.length && !state.user) {
      box.innerHTML = '<div class="skeleton-card"></div><div class="skeleton-card"></div>';
      return;
    }
    if (!manageable.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = 'No manageable servers were found for this Discord account. Ask a server owner for Manage Server access, or add Uranium to a server you own.';
      box.append(empty);
      return;
    }
    manageable.slice(0, 3).forEach((g) => box.append(serverCard(g, { featured: true })));
  }

  /* ---------- Bot health ---------- */
  async function checkHealth() {
    if (STATIC_PREVIEW) {
      const side = $('#botStatus'); const text = $('#botStatusText'); const stat = $('#statBot'); const chip = $('#statBotChip'); const botLine = $('#settingsBotLine');
      if (side) { side.classList.add('offline'); }
      if (text) text.textContent = 'Preview mode';
      if (stat) stat.textContent = 'Preview';
      if (chip) { chip.textContent = 'Preview'; chip.className = 'stat-chip'; }
      if (botLine) botLine.textContent = 'Preview mode — bot status is shown on the live dashboard.';
      state.botOnline = null;
      return;
    }
    const side = $('#botStatus');
    const text = $('#botStatusText');
    const stat = $('#statBot');
    const chip = $('#statBotChip');
    const botLine = $('#settingsBotLine');
    try {
      const res = await fetch('/health', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      const online = res.ok && (data.status === 'ok' || data.status === 'healthy');
      state.botOnline = online;
      side.classList.toggle('offline', !online);
      text.textContent = online ? 'Bot service online' : 'Bot service unavailable';
      stat.textContent = online ? 'Online' : 'Offline';
      chip.textContent = online ? 'Live' : 'Offline';
      chip.className = 'stat-chip' + (online ? ' live' : '');
      if (botLine) botLine.textContent = online ? 'Uranium bot /health responded OK.' : 'Uranium bot /health did not respond OK.';
    } catch {
      state.botOnline = false;
      side.classList.add('offline');
      text.textContent = 'Bot status unknown';
      stat.textContent = 'Unknown';
      chip.textContent = 'Unknown';
      if (botLine) botLine.textContent = 'Could not reach /health from this browser.';
    }
  }

  /* ---------- Command catalog ---------- */
  function flatCommands() {
    if (!state.catalog) return [];
    return state.catalog.flatMap((cat) => (cat.commands || []).map((cmd) => Object.assign({ category: cat.name }, cmd)));
  }

  async function loadCatalog() {
    try {
      const res = await fetch('/commands.json', { cache: 'no-store' });
      if (!res.ok) throw new Error('Command catalog could not be loaded.');
      const data = await res.json();
      state.catalog = Array.isArray(data.categories) ? data.categories : [];
      const total = Number(data.total) || flatCommands().length;
      state.totalCommands = total;
      $('#statCommands').textContent = '';
      animateCount($('#statCommands'), total);
      $('#statCommandsFoot').textContent = state.catalog.length + ' categories · /commands.json';
      $('#commandsSubtitle').textContent = 'Search all ' + total.toLocaleString() + ' implemented commands, including slash syntax, prefix examples and access notes.';
      $('#categorySummary').textContent = state.catalog.length + ' categories · ' + total.toLocaleString() + ' commands in the live catalog.';
      renderOverviewCategories();
      renderCategorySelect();
      renderCategoryCommandLists();
      renderCommands();
      if (state.palette.open) renderPalette();
    } catch (err) {
      state.catalogError = err.message || 'Command catalog unavailable.';
      const grid = $('#commandGrid');
      if (grid) grid.innerHTML = '<div class="empty-state">Could not load the command catalog. Refresh the page to retry.</div>';
      const count = $('#commandCount');
      if (count) count.textContent = state.catalogError;
      ['#moderationCommands', '#automodCommands', '#musicCommands', '#premiumCommands', '#levelsCommands'].forEach((sel) => {
        const box = $(sel);
        if (box) box.innerHTML = '<div class="empty-state">Command catalog unavailable right now.</div>';
      });
    }
  }

  function renderOverviewCategories() {
    const box = $('#overviewCategories');
    if (!box || !state.catalog) return;
    box.replaceChildren();
    const sorted = state.catalog.slice().sort((a, b) => (b.commands || []).length - (a.commands || []).length).slice(0, 6);
    sorted.forEach((cat) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'feed-item';
      item.style.textAlign = 'left';
      item.style.cursor = 'pointer';
      item.innerHTML = '<span class="feed-ico" aria-hidden="true">' + (CMD_ICONS[cat.name] || '📚') + '</span>' +
        '<div class="feed-body"><b>' + escapeHTML(cat.name) + '</b><p>' + escapeHTML(cat.description || '') + '</p></div>' +
        '<span class="chip violet">' + (cat.commands || []).length + ' cmds</span>';
      item.addEventListener('click', () => {
        state.commands.category = cat.name;
        state.commands.query = '';
        state.commands.page = 0;
        const search = $('#commandSearch'); if (search) search.value = '';
        const select = $('#commandCategory'); if (select) select.value = cat.name;
        routeTo('commands');
      });
      box.append(item);
    });
  }

  function renderCategorySelect() {
    const select = $('#commandCategory');
    if (!select || !state.catalog) return;
    const current = state.commands.category;
    select.replaceChildren(new Option('All categories (' + (state.totalCommands || 0) + ')', 'all'));
    state.catalog.forEach((cat) => select.add(new Option(cat.name + ' (' + (cat.commands || []).length + ')', cat.name)));
    select.value = state.catalog.some((c) => c.name === current) ? current : 'all';
    state.commands.category = select.value;
  }

  function commandCard(item) {
    const restricted = item.access && item.access !== 'Available subject to command permissions';
    const card = document.createElement('article');
    card.className = 'cmd-card';
    card.innerHTML = '<span class="cmd-ico" aria-hidden="true">' + (CMD_ICONS[item.category] || '📚') + '</span>' +
      '<div class="cmd-body"><span class="cmd-key">' + escapeHTML(item.slash || ('/' + item.category + ' ' + item.name)) + '</span>' +
      '<h3>' + escapeHTML(item.name) + '</h3><p>' + escapeHTML(item.description || '') + '</p>' +
      '<div class="cmd-meta"><code class="cmd-syntax">' + escapeHTML(item.prefix || '') + '</code>' +
      (restricted ? '<span class="cmd-access">' + escapeHTML(item.access) + '</span>' : '') +
      '</div></div>';
    return card;
  }

  function renderCategoryCommandLists() {
    if (!state.catalog) return;
    const groups = {
      '#moderationCommands': ['member', 'message', 'channel', 'role'],
      '#automodCommands': ['automod', 'antinuke', 'security'],
      '#musicCommands': ['music'],
      '#premiumCommands': ['premium', 'license'],
      '#levelsCommands': ['engagement', 'stats', 'reminders']
    };
    Object.entries(groups).forEach(([selector, names]) => {
      const box = $(selector);
      if (!box) return;
      const items = state.catalog.filter((c) => names.includes(c.name)).flatMap((c) => (c.commands || []).map((cmd) => Object.assign({ category: c.name }, cmd))).slice(0, 8);
      box.replaceChildren();
      if (!items.length) { box.innerHTML = '<div class="empty-state">No commands found in this group.</div>'; return; }
      items.forEach((item) => box.append(commandCard(item)));
    });
  }

  function renderCommands() {
    const grid = $('#commandGrid');
    if (!grid || !state.catalog) return;
    const all = flatCommands();
    const q = state.commands.query.trim().toLowerCase();
    const items = all.filter((cmd) => (state.commands.category === 'all' || cmd.category === state.commands.category) &&
      (!q || [cmd.name, cmd.description, cmd.category, cmd.slash, cmd.prefix, cmd.access].join(' ').toLowerCase().includes(q)));
    const pageSize = 30;
    const pages = Math.max(1, Math.ceil(items.length / pageSize));
    state.commands.page = Math.max(0, Math.min(state.commands.page, pages - 1));
    const start = state.commands.page * pageSize;
    const visible = items.slice(start, start + pageSize);
    grid.replaceChildren();
    if (!visible.length) {
      grid.innerHTML = '<div class="empty-state">No commands match your search. Try another word or category.</div>';
    } else {
      visible.forEach((item) => grid.append(commandCard(item)));
    }
    const count = $('#commandCount');
    if (count) count.textContent = items.length ? 'Showing ' + (start + 1) + '–' + Math.min(start + pageSize, items.length) + ' of ' + items.length + ' commands' : '0 commands';
    const label = $('#commandPageLabel'); if (label) label.textContent = 'Page ' + (state.commands.page + 1) + ' of ' + pages;
    const prev = $('#commandPrev'), next = $('#commandNext');
    if (prev) prev.disabled = state.commands.page === 0;
    if (next) next.disabled = state.commands.page >= pages - 1;
  }

  /* ---------- Live guild control (Settings, real-time) ---------- */
  const SETTING_FIELDS = {
    prefix: '#settingPrefix', ai: '#settingAI', aiChannel: '#settingAIChannel', modlog: '#settingModlog', npServer: '#settingNpServer',
    'welcome.enabled': '#settingWelcomeEnabled', 'welcome.channel': '#settingWelcomeChannel', 'welcome.message': '#settingWelcomeMessage',
    'goodbye.enabled': '#settingGoodbyeEnabled', 'goodbye.channel': '#settingGoodbyeChannel', 'goodbye.message': '#settingGoodbyeMessage',
    'automod.enabled': '#amEnabled', 'automod.blockInvites': '#amBlockInvites', 'automod.blockLinks': '#amBlockLinks', 'automod.blockEveryone': '#amBlockEveryone',
    'automod.spamEnabled': '#amSpamEnabled', 'automod.capsEnabled': '#amCapsEnabled', 'automod.badWordsEnabled': '#amBadWordsEnabled', 'automod.mentionSpamEnabled': '#amMentionSpamEnabled',
    'automod.action': '#amAction', 'automod.timeoutMinutes': '#amTimeoutMinutes', 'automod.spamThreshold': '#amSpamThreshold', 'automod.spamWindowSec': '#amSpamWindowSec',
    'automod.capsPercent': '#amCapsPercent', 'automod.mentionLimit': '#amMentionLimit', 'automod.logChannel': '#amLogChannel', 'automod.badWords': '#amBadWords',
    'logs.modlog': '#logModlog', 'logs.messageLog': '#logMessage', 'logs.joinLeaveLog': '#logJoinLeave',
    'modshift.timezone': '#msTimezone', 'modshift.alertsChannel': '#msAlertsChannel', 'modshift.coverageChannel': '#msCoverageChannel',
    'modshift.onDutyRole': '#msOnDutyRole', 'modshift.seniorRole': '#msSeniorRole', 'modshift.pendingAgeMin': '#msPendingAgeMin',
    'modshift.escalationEnabled': '#msEscalationEnabled', 'modshift.autoDutyRole': '#msAutoDutyRole',
    'music.defaultStation': '#muDefaultStation', 'music.defaultVolume': '#muDefaultVolume', 'music.djRole': '#muDjRole',
    'tickets.panelChannelId': '#tkPanelChannel', 'tickets.logChannelId': '#tkLogChannel', 'tickets.panelTitle': '#tkPanelTitle', 'tickets.panelMessage': '#tkPanelMessage'
  };
  const BOOL_FIELDS = ['ai', 'npServer', 'welcome.enabled', 'goodbye.enabled', 'automod.enabled', 'automod.blockInvites', 'automod.blockLinks', 'automod.blockEveryone', 'automod.spamEnabled', 'automod.capsEnabled', 'automod.badWordsEnabled', 'automod.mentionSpamEnabled', 'modshift.escalationEnabled', 'modshift.autoDutyRole'];
  const NUMBER_FIELDS = ['automod.timeoutMinutes', 'automod.spamThreshold', 'automod.spamWindowSec', 'automod.capsPercent', 'automod.mentionLimit', 'modshift.pendingAgeMin', 'music.defaultVolume'];
  const SELECT_FIELDS = ['aiChannel', 'modlog', 'welcome.channel', 'goodbye.channel', 'automod.logChannel', 'logs.modlog', 'logs.messageLog', 'logs.joinLeaveLog', 'modshift.alertsChannel', 'modshift.coverageChannel', 'modshift.onDutyRole', 'modshift.seniorRole', 'music.djRole', 'tickets.panelChannelId', 'tickets.logChannelId'];
  let controlEvents = null;
  let controlSettings = null;

  function renderControlGuildOptions() {
    const select = $('#controlGuild');
    if (!select) return;
    const manageable = state.guilds.filter((g) => g.manageable);
    const current = state.selectedGuildId;
    select.replaceChildren(new Option(manageable.length ? 'Select a server…' : 'No manageable servers found', ''));
    manageable.forEach((g) => select.add(new Option(g.name, g.id)));
    if (current && manageable.some((g) => g.id === current)) select.value = current;
  }

  function setSettingsStatus(message, tone = '') {
    const status = $('#settingsStatus');
    if (!status) return;
    status.textContent = message;
    status.className = 'small muted';
    status.style.color = tone === 'ok' ? 'var(--lime)' : tone === 'err' ? 'var(--rose)' : '';
  }

  function setControlEnabled(enabled) {
    const form = $('#settingsForm');
    if (form) form.querySelectorAll('input, select, textarea').forEach((el) => { el.disabled = !enabled; });
    const prefix = $('#settingPrefix'); if (prefix) prefix.disabled = !enabled;
    const save = $('#saveSettings'); if (save) save.disabled = !enabled;
    const ai = $('#settingAI');
    if (ai && enabled && ai.dataset.locked === 'true') ai.disabled = true;
  }

  function fillSelect(selector, items, placeholder, selected) {
    const el = $(selector);
    if (!el) return;
    el.replaceChildren(new Option(placeholder, ''));
    (items || []).forEach((item) => el.add(new Option(item.label, item.id)));
    el.value = selected || '';
    if (el.value !== (selected || '')) el.value = '';
  }

  function populateSelects() {
    const channels = (state.controlChannels || []).map((ch) => ({ id: ch.id, label: (ch.type === 2 ? '🔊 ' : '# ') + ch.name }));
    const roles = (state.controlRoles || []).map((r) => ({ id: r.id, label: '@' + r.name }));
    $$('#settingsForm select[data-ch]').forEach((el) => {
      const current = el.value;
      const isRole = el.dataset.ch === 'role';
      const placeholder = el.querySelector('option')?.textContent || (isRole ? 'Not set' : 'Disabled');
      fillSelect('#' + el.id, isRole ? roles : channels, placeholder, current);
    });
    const stations = (state.controlMeta && state.controlMeta.stations) || [];
    const st = $('#muDefaultStation');
    if (st) { const cur = st.value; st.replaceChildren(); stations.forEach((x) => st.add(new Option(x.name, x.key))); st.value = cur; }
  }

  function applySettingsToForm(settings) {
    controlSettings = settings || {};
    const s = controlSettings;
    const set = (sel, value) => { const el = $(sel); if (el) el.value = value == null ? '' : value; };
    const chk = (sel, value) => { const el = $(sel); if (el) el.checked = !!value; };
    set('#settingPrefix', s.prefix || '!');
    chk('#settingAI', s.ai); const ai = $('#settingAI'); if (ai) ai.dataset.locked = s.aiLocked ? 'true' : 'false';
    const lockNote = $('#settingAILockNote'); if (lockNote) lockNote.hidden = !s.aiLocked;
    chk('#settingNpServer', s.npServer);
    set('#settingAIChannel', s.aiChannel); set('#settingModlog', s.modlog);
    const w = s.welcome || {}; chk('#settingWelcomeEnabled', w.enabled); set('#settingWelcomeChannel', w.channel); set('#settingWelcomeMessage', w.message || '');
    const g = s.goodbye || {}; chk('#settingGoodbyeEnabled', g.enabled); set('#settingGoodbyeChannel', g.channel); set('#settingGoodbyeMessage', g.message || '');
    const a = s.automod || {};
    chk('#amEnabled', a.enabled); chk('#amBlockInvites', a.blockInvites); chk('#amBlockLinks', a.blockLinks); chk('#amBlockEveryone', a.blockEveryone);
    chk('#amSpamEnabled', a.spamEnabled); chk('#amCapsEnabled', a.capsEnabled); chk('#amBadWordsEnabled', a.badWordsEnabled); chk('#amMentionSpamEnabled', a.mentionSpamEnabled);
    set('#amAction', a.action || 'delete'); set('#amTimeoutMinutes', a.timeoutMinutes); set('#amSpamThreshold', a.spamThreshold); set('#amSpamWindowSec', a.spamWindowSec);
    set('#amCapsPercent', a.capsPercent); set('#amMentionLimit', a.mentionLimit); set('#amLogChannel', a.logChannel); set('#amBadWords', (a.badWords || []).join(', '));
    const l = s.logs || {}; set('#logModlog', l.modlog || s.modlog || ''); set('#logMessage', l.messageLog); set('#logJoinLeave', l.joinLeaveLog);
    const m = s.modshift || {};
    set('#msTimezone', m.timezone || 'UTC'); set('#msAlertsChannel', m.alertsChannel); set('#msCoverageChannel', m.coverageChannel);
    set('#msOnDutyRole', m.onDutyRole); set('#msSeniorRole', m.seniorRole); set('#msPendingAgeMin', m.pendingAgeMin);
    chk('#msEscalationEnabled', m.escalationEnabled); chk('#msAutoDutyRole', m.autoDutyRole);
    const cov = $('#msCoverageInfo'); if (cov) cov.textContent = m.coverageSlots != null ? (m.coverageSlots + ' coverage schedule slot(s) configured. Manage shift slots with /modshift schedule.') : '';
    const mu = s.music || {}; set('#muDefaultStation', mu.defaultStation); set('#muDefaultVolume', mu.defaultVolume); set('#muDjRole', mu.djRole);
    const tk = s.tickets || {}; set('#tkPanelChannel', tk.panelChannelId); set('#tkLogChannel', tk.logChannelId); set('#tkPanelTitle', tk.panelTitle); set('#tkPanelMessage', tk.panelMessage);
    const tkc = $('#tkCategoriesInfo'); if (tkc) tkc.textContent = (tk.categories || []).length ? ((tk.categories || []).length + ' ticket category(s): ' + (tk.categories || []).map((x) => x.name).join(', ')) : 'No ticket categories yet. Add them with /support ticket-category-add.';
  }

  function collectSettings() {
    const s = {};
    const val = (key) => { const el = $(SETTING_FIELDS[key]); if (!el) return undefined; return el.type === 'checkbox' ? el.checked : el.value; };
    s.prefix = String(val('prefix') || '!').trim();
    s.ai = val('ai'); s.aiChannel = val('aiChannel'); s.modlog = val('modlog'); s.npServer = val('npServer');
    s.welcome = { enabled: val('welcome.enabled'), channel: val('welcome.channel'), message: val('welcome.message') };
    s.goodbye = { enabled: val('goodbye.enabled'), channel: val('goodbye.channel'), message: val('goodbye.message') };
    s.automod = {
      enabled: val('automod.enabled'), blockInvites: val('automod.blockInvites'), blockLinks: val('automod.blockLinks'), blockEveryone: val('automod.blockEveryone'),
      spamEnabled: val('automod.spamEnabled'), capsEnabled: val('automod.capsEnabled'), badWordsEnabled: val('automod.badWordsEnabled'), mentionSpamEnabled: val('automod.mentionSpamEnabled'),
      action: val('automod.action'), timeoutMinutes: Number(val('automod.timeoutMinutes')), spamThreshold: Number(val('automod.spamThreshold')), spamWindowSec: Number(val('automod.spamWindowSec')),
      capsPercent: Number(val('automod.capsPercent')), mentionLimit: Number(val('automod.mentionLimit')), logChannel: val('automod.logChannel'),
      badWords: String(val('automod.badWords') || '').split(/[\n,]+/).map((x) => x.trim()).filter(Boolean)
    };
    s.logs = { modlog: val('logs.modlog'), messageLog: val('logs.messageLog'), joinLeaveLog: val('logs.joinLeaveLog') };
    s.modshift = {
      timezone: String(val('modshift.timezone') || 'UTC').trim(), alertsChannel: val('modshift.alertsChannel'), coverageChannel: val('modshift.coverageChannel'),
      onDutyRole: val('modshift.onDutyRole'), seniorRole: val('modshift.seniorRole'), pendingAgeMin: Number(val('modshift.pendingAgeMin')),
      escalationEnabled: val('modshift.escalationEnabled'), autoDutyRole: val('modshift.autoDutyRole')
    };
    s.music = { defaultStation: val('music.defaultStation'), defaultVolume: Number(val('music.defaultVolume')), djRole: val('music.djRole') };
    s.tickets = { panelChannelId: val('tickets.panelChannelId'), logChannelId: val('tickets.logChannelId'), panelTitle: val('tickets.panelTitle'), panelMessage: val('tickets.panelMessage') };
    return s;
  }

  function closeControlEvents() { if (controlEvents) { try { controlEvents.close(); } catch { /* ignore */ } controlEvents = null; } }
  function openControlEvents(guildId) {
    closeControlEvents();
    if (typeof EventSource === 'undefined' || STATIC_PREVIEW) return;
    const chip = $('#sseChip'); const line = $('#sseLine');
    try {
      controlEvents = new EventSource('/api/guilds/' + encodeURIComponent(guildId) + '/events');
      controlEvents.onopen = () => { if (chip) chip.textContent = '● Live'; if (line) line.textContent = 'Connected — changes saved in another tab appear here automatically.'; };
      controlEvents.addEventListener('settings', (ev) => {
        try {
          const data = JSON.parse(ev.data);
          if (String(data.by) === String(state.user && state.user.id)) return;
          if (data.settings && String(state.controlGuildId) === String(guildId)) {
            applySettingsToForm(data.settings);
            const saved = $('#lastSavedLine'); if (saved) saved.textContent = 'Updated from another session at ' + new Date(data.at).toLocaleTimeString() + (data.changed && data.changed.length ? ' · ' + data.changed.join(', ') : '');
            setSettingsStatus('Settings updated live from another session.', 'ok');
            toast('Settings updated live', 'ok');
          }
        } catch { /* ignore */ }
      });
      controlEvents.onerror = () => { if (chip) chip.textContent = '● Reconnecting'; };
    } catch { /* SSE unsupported: reload button still works */ }
  }

  async function loadControl(guildId) {
    if (STATIC_PREVIEW) {
      setSettingsStatus('Preview mode — server settings are read-only. Open the live dashboard to load and save them.', 'err');
      return;
    }
    const guild = state.guilds.find((g) => g.id === guildId);
    if (!guild || !guild.manageable) {
      setSettingsStatus('Choose a server where you have Manage Server access.', 'err');
      return;
    }
    state.controlGuildId = guildId;
    const select = $('#controlGuild'); if (select) select.value = guildId;
    $('#settingsGuildTitle').textContent = guild.name;
    setSettingsStatus('Connecting to Uranium bot… this may take a little while if the service is waking up.');
    const feedback = $('#settingsFeedback'); if (feedback) { feedback.textContent = ''; feedback.className = 'status-line'; }
    setControlEnabled(false);
    const reload = $('#reloadControl'); if (reload) reload.disabled = true;
    try {
      const res = await fetch('/api/guilds/' + encodeURIComponent(guildId) + '/settings', { credentials: 'same-origin', cache: 'no-store' });
      if (res.status === 401) { location.href = '/login'; return; }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not load server settings.');
      state.controlChannels = Array.isArray(data.channels) ? data.channels : [];
      state.controlRoles = Array.isArray(data.roles) ? data.roles : [];
      state.controlMeta = data.meta || {};
      applySettingsToForm(data.settings || {});
      populateSelects();
      applySettingsToForm(data.settings || {});
      setControlEnabled(true);
      openControlEvents(guildId);
      setSettingsStatus('Connected. Changes apply to this server’s bot configuration immediately.', 'ok');
      $('#sessionControlLine').textContent = 'Loaded live settings for ' + guild.name + '.';
    } catch (err) {
      setSettingsStatus(err.message || 'Could not load settings.', 'err');
      toast(err.message || 'Could not load settings.', 'err');
      $('#sessionControlLine').textContent = 'Could not load settings for ' + guild.name + '.';
    } finally {
      const reloadBtn = $('#reloadControl'); if (reloadBtn) reloadBtn.disabled = false;
    }
  }

  async function saveControl() {
    if (STATIC_PREVIEW) { toast('Preview mode — open the live dashboard to save settings.', 'err'); return; }
    const guildId = state.controlGuildId || state.selectedGuildId;
    const guild = state.guilds.find((g) => g.id === guildId);
    if (!guild) { toast('Select a server first.', 'err'); return; }
    const button = $('#saveSettings');
    const feedback = $('#settingsFeedback');
    const payload = collectSettings();
    if (!payload.prefix || payload.prefix.length > 3 || /[`\s]/.test(payload.prefix)) {
      feedback.textContent = 'Prefix must be 1–3 characters with no spaces.';
      feedback.className = 'status-line err';
      toast('Prefix must be 1–3 characters with no spaces.', 'err');
      $('#settingPrefix').focus();
      return;
    }
    const original = button.innerHTML;
    button.disabled = true; button.textContent = 'Saving…';
    feedback.textContent = ''; feedback.className = 'status-line';
    try {
      const res = await fetch('/api/guilds/' + encodeURIComponent(guildId) + '/settings', {
        method: 'PUT', credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ settings: payload })
      });
      if (res.status === 401) { location.href = '/login'; return; }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not save settings.');
      const saved = data.settings || payload;
      applySettingsToForm(saved);
      feedback.textContent = 'Saved ✓' + (data.changed && data.changed.length ? ' (' + data.changed.length + ' field' + (data.changed.length === 1 ? '' : 's') + ' updated)' : '');
      feedback.className = 'status-line ok';
      setSettingsStatus('Settings saved and applied live.', 'ok');
      toast('Server settings saved', 'ok');
      const savedLine = $('#lastSavedLine'); if (savedLine) savedLine.textContent = 'Saved ' + (data.changed || []).length + ' change(s) at ' + new Date().toLocaleTimeString() + ' · ' + ((data.changed || []).slice(0, 8).join(', ') || 'no changes');
      addAudit({ guild: guild.name, title: 'Server settings saved', detail: (data.changed || []).slice(0, 10).join(', ') || 'Saved current settings' });
    } catch (err) {
      feedback.textContent = err.message || 'Save failed.';
      feedback.className = 'status-line err';
      toast(err.message || 'Save failed.', 'err');
    } finally {
      button.innerHTML = original; button.disabled = false;
    }
  }

  function channelName(id) {
    if (!id) return '';
    const ch = state.controlChannels.find((c) => c.id === id);
    return ch ? '#' + ch.name : 'channel';
  }

  /* ---------- Session audit ---------- */
  function loadAudit() {
    const saved = store.get('uranium.dash.audit.v2', []);
    state.audit = Array.isArray(saved) ? saved.slice(0, 40) : [];
  }
  function addAudit(entry) {
    const record = Object.assign({ time: Date.now() }, entry);
    state.audit.unshift(record);
    state.audit = state.audit.slice(0, 40);
    store.set('uranium.dash.audit.v2', state.audit);
    renderAudit();
  }
  function renderAudit() {
    const list = $('#auditList');
    if (!list) return;
    const count = $('#auditCount');
    if (count) count.textContent = state.audit.length + (state.audit.length === 1 ? ' entry' : ' entries');
    list.replaceChildren();
    if (!state.audit.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = 'No dashboard actions recorded in this session yet. Save settings on any server and it will appear here.';
      list.append(empty);
      return;
    }
    state.audit.forEach((entry) => {
      const item = document.createElement('div');
      item.className = 'feed-item';
      const time = new Date(entry.time || Date.now());
      const stamp = time.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      item.innerHTML = '<span class="feed-ico lime" aria-hidden="true">✓</span>' +
        '<div class="feed-body"><b>' + escapeHTML(entry.title || 'Dashboard action') + ' · ' + escapeHTML(entry.guild || 'Server') + '</b>' +
        '<p>' + escapeHTML(entry.detail || '') + '</p></div>' +
        '<span class="feed-time">' + escapeHTML(stamp) + '</span>';
      list.append(item);
    });
  }

  /* ---------- Welcome preview ---------- */
  function renderWelcomePreview() {
    const input = $('#welcomeTemplate');
    const out = $('#welcomePreviewText');
    if (!input || !out) return;
    const raw = input.value || 'Welcome {user} to **{server}**!';
    const server = selectedGuild() ? selectedGuild().name : 'Sample Server';
    const replaced = raw
      .replaceAll('{user}', '@newmember')
      .replaceAll('{username}', 'newmember')
      .replaceAll('{server}', server)
      .replaceAll('{memberCount}', '128');
    const safe = escapeHTML(replaced).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    out.innerHTML = safe;
    const label = $('#welcomePreviewServer');
    if (label) label.textContent = server + ' · preview';
  }

  /* ---------- Command palette ---------- */
  function buildPaletteItems() {
    const items = [];
    Object.entries(ROUTES).forEach(([key, meta]) => {
      items.push({ type: 'page', label: meta.label, sub: 'Page', icon: meta.icon, action: () => routeTo(key) });
    });
    state.guilds.filter((g) => g.manageable).forEach((g) => {
      items.push({
        type: 'server', label: g.name, sub: 'Server settings', icon: '▦',
        action: () => setSelectedGuild(g.id, { silent: true, openSettings: true })
      });
    });
    flatCommands().forEach((cmd) => {
      items.push({
        type: 'command', label: cmd.slash || ('/' + cmd.category + ' ' + cmd.name),
        sub: cmd.category + ' · ' + cmd.name, icon: CMD_ICONS[cmd.category] || '⌘',
        action: () => {
          state.commands.category = 'all';
          state.commands.query = cmd.name;
          state.commands.page = 0;
          const select = $('#commandCategory'); if (select) select.value = 'all';
          const search = $('#commandSearch'); if (search) search.value = cmd.name;
          routeTo('commands');
        }
      });
    });
    return items;
  }

  function renderPalette() {
    const list = $('#paletteList');
    const input = $('#paletteInput');
    if (!list || !input) return;
    state.palette.items = [];
    const q = input.value.trim().toLowerCase();
    const tokens = q.split(/\s+/).filter(Boolean);
    const all = buildPaletteItems();
    const filtered = all.filter((item) => tokens.every((t) => (item.label + ' ' + item.sub + ' ' + item.type).toLowerCase().includes(t)));
    const groups = [
      ['Pages', filtered.filter((i) => i.type === 'page')],
      ['Servers', filtered.filter((i) => i.type === 'server')],
      ['Commands', filtered.filter((i) => i.type === 'command').slice(0, 24)]
    ].filter(([, arr]) => arr.length);
    list.replaceChildren();
    if (!groups.length) {
      const empty = document.createElement('div');
      empty.className = 'palette-empty';
      empty.textContent = state.catalog ? 'No results for “' + input.value + '”.' : 'Loading commands…';
      list.append(empty);
      state.palette.items = [];
      return;
    }
    groups.forEach(([title, arr]) => {
      const head = document.createElement('div');
      head.className = 'palette-group';
      head.textContent = title + ' · ' + arr.length;
      list.append(head);
      arr.forEach((item) => {
        const idx = state.palette.items.length;
        state.palette.items.push(item);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'palette-item' + (idx === state.palette.index ? ' sel' : '');
        btn.setAttribute('role', 'option');
        btn.dataset.index = String(idx);
        btn.innerHTML = '<span class="pi-ico" aria-hidden="true">' + escapeHTML(item.icon) + '</span>' +
          '<span>' + escapeHTML(item.label) + '</span><span class="pi-sub">' + escapeHTML(item.sub) + '</span>';
        btn.addEventListener('click', () => activatePalette(idx));
        btn.addEventListener('mousemove', () => {
          if (state.palette.index !== idx) { state.palette.index = idx; updatePaletteSelection(); }
        });
        list.append(btn);
      });
    });
    if (state.palette.index >= state.palette.items.length) state.palette.index = 0;
    updatePaletteSelection();
  }

  function updatePaletteSelection() {
    const list = $('#paletteList');
    if (!list) return;
    $$('.palette-item', list).forEach((el) => el.classList.toggle('sel', Number(el.dataset.index) === state.palette.index));
    const sel = $('.palette-item.sel', list);
    if (sel && sel.scrollIntoView) sel.scrollIntoView({ block: 'nearest' });
  }

  function activatePalette(index) {
    const item = state.palette.items[index];
    if (!item) return;
    closePalette();
    item.action();
  }

  function openPalette() {
    const palette = $('#palette');
    state.palette.open = true;
    state.palette.index = 0;
    state.palette.lastFocus = document.activeElement;
    palette.hidden = false;
    const input = $('#paletteInput');
    input.value = '';
    renderPalette();
    requestAnimationFrame(() => input.focus());
  }
  function closePalette() {
    const palette = $('#palette');
    if (!state.palette.open) return;
    state.palette.open = false;
    palette.hidden = true;
    if (state.palette.lastFocus && state.palette.lastFocus.focus) state.palette.lastFocus.focus();
  }

  /* ---------- Event wiring ---------- */
  function bindEvents() {
    // Sidebar + generic route buttons
    document.addEventListener('click', (e) => {
      const routeBtn = e.target.closest('[data-route], [data-route-link]');
      if (routeBtn) {
        const name = routeBtn.dataset.route || routeBtn.dataset.routeLink;
        if (name) routeTo(name);
        return;
      }
      const configure = e.target.closest('[data-configure]');
      if (configure) {
        const id = configure.dataset.configure;
        setSelectedGuild(id, { silent: true });
        routeTo('settings');
        return;
      }
      const copy = e.target.closest('[data-copy]');
      if (copy) {
        const id = copy.dataset.copy;
        if (!navigator.clipboard || !navigator.clipboard.writeText) { toast('Clipboard is unavailable in this browser.', 'err'); return; }
        navigator.clipboard.writeText(id).then(() => toast('Server ID copied', 'ok')).catch(() => toast('Could not copy.', 'err'));
        return;
      }
      const filter = e.target.closest('[data-filter]');
      if (filter) {
        state.filter = filter.dataset.filter;
        $$('[data-filter]').forEach((el) => el.classList.toggle('active', el === filter));
        renderServers();
        return;
      }
      const pageBtn = e.target.closest('[data-cmd-page]');
      if (pageBtn) {
        state.commands.page += Number(pageBtn.dataset.cmdPage) || 0;
        renderCommands();
        return;
      }
      // Close server picker on outside click
      if (!e.target.closest('#serverPicker')) closeServerMenu();
      // Close mobile sidebar on nav click
      if (e.target.closest('.side-link[data-route]')) closeSidebar();
    });

    // Topbar server picker
    $('#serverPickerBtn').addEventListener('click', () => {
      const menu = $('#serverMenu');
      const open = menu.hidden;
      menu.hidden = !open;
      $('#serverPickerBtn').setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open) {
        const first = $('.server-opt', menu);
        if (first) first.focus();
      }
    });
    $('#serverMenu').addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { closeServerMenu(); $('#serverPickerBtn').focus(); }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const opts = $$('.server-opt', $('#serverMenu'));
        const idx = opts.indexOf(document.activeElement);
        if (!opts.length) return;
        const next = e.key === 'ArrowDown' ? (idx + 1) % opts.length : (idx - 1 + opts.length) % opts.length;
        opts[next].focus();
      }
    });

    // Mobile drawer
    $('#menuBtn').addEventListener('click', () => {
      const sidebar = $('#sidebar');
      const open = !sidebar.classList.contains('open');
      sidebar.classList.toggle('open', open);
      $('#scrim').classList.toggle('show', open);
      $('#menuBtn').setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    $('#scrim').addEventListener('click', closeSidebar);

    // Refresh
    $('#refreshBtn').addEventListener('click', async () => {
      const btn = $('#refreshBtn');
      btn.classList.add('spinning');
      try {
        await Promise.all([loadProfile(), checkHealth(), loadCatalog()]);
        if (state.route === 'settings' && state.selectedGuildId) await loadControl(state.selectedGuildId);
        toast('Dashboard refreshed', 'ok');
      } finally {
        setTimeout(() => btn.classList.remove('spinning'), 400);
      }
    });

    // Servers search
    $('#serverSearch').addEventListener('input', (e) => { state.serverQuery = e.target.value; renderServers(); });

    // Commands search / category
    $('#commandSearch').addEventListener('input', (e) => {
      state.commands.query = e.target.value;
      state.commands.page = 0;
      renderCommands();
    });
    $('#commandCategory').addEventListener('change', (e) => {
      state.commands.category = e.target.value;
      state.commands.page = 0;
      renderCommands();
    });

    // Settings
    $('#controlGuild').addEventListener('change', (e) => {
      state.selectedGuildId = e.target.value;
      if (!e.target.value) return;
      setSelectedGuild(e.target.value, { silent: true });
    });
    $('#reloadControl').addEventListener('click', () => {
      const gid = $('#controlGuild')?.value || state.selectedGuildId;
      if (gid) { state.selectedGuildId = gid; loadControl(gid); }
      else toast('Select a server first.', 'err');
    });
    $('#saveSettings').addEventListener('click', saveControl);
    $('#settingsForm')?.addEventListener('change', () => { const fb = $('#settingsFeedback'); if (fb && fb.textContent) { fb.textContent = 'Unsaved changes'; fb.className = 'status-line'; } });
    $('#settingPrefix').addEventListener('input', (e) => { e.target.value = e.target.value.replace(/[`\s]/g, '').slice(0, 3); });

    // Welcome preview
    $('#welcomeTemplate').addEventListener('input', renderWelcomePreview);

    // Audit clear
    $('#clearAudit').addEventListener('click', () => {
      state.audit = [];
      store.set('uranium.dash.audit.v2', []);
      renderAudit();
      toast('Session audit log cleared', 'ok');
    });

    // Palette open / close
    $('#paletteOpen').addEventListener('click', openPalette);
    $('#palette').addEventListener('mousedown', (e) => { if (e.target === $('#palette')) closePalette(); });
    $('#paletteInput').addEventListener('input', () => { state.palette.index = 0; renderPalette(); });
    $('#paletteInput').addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (!state.palette.items.length) return;
        state.palette.index = (state.palette.index + 1) % state.palette.items.length;
        updatePaletteSelection();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (!state.palette.items.length) return;
        state.palette.index = (state.palette.index - 1 + state.palette.items.length) % state.palette.items.length;
        updatePaletteSelection();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        activatePalette(state.palette.index);
      } else if (e.key === 'Escape') {
        closePalette();
      }
    });

    // Global keyboard shortcuts
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (state.palette.open) closePalette(); else openPalette();
      } else if (e.key === 'Escape') {
        if (state.palette.open) closePalette();
        else if ($('#sidebar').classList.contains('open')) { closeSidebar(); $('#menuBtn').focus(); }
        else closeServerMenu();
      } else if (e.key === '/' && !state.palette.open) {
        const tag = (document.activeElement && document.activeElement.tagName || '').toLowerCase();
        if (tag !== 'input' && tag !== 'textarea' && tag !== 'select') { e.preventDefault(); openPalette(); }
      }
    });

    window.addEventListener('hashchange', () => renderRoute(parseHash()));
    window.addEventListener('resize', () => { moveIndicator(); closeServerMenu(); });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(moveIndicator).catch(() => {});
  }

  /* ---------- Init ---------- */
  function init() {
    if (STATIC_PREVIEW) {
      const banner = $('#staticBanner');
      if (banner) {
        banner.hidden = false;
        const link = $('a', banner);
        if (link) link.href = LIVE_DASHBOARD;
      }
      const sessionUserLine = $('#sessionUserLine');
      if (sessionUserLine) sessionUserLine.textContent = 'Preview mode — sign in on the live dashboard for your Discord profile.';
      const sessionGuildLine = $('#sessionGuildLine');
      if (sessionGuildLine) sessionGuildLine.textContent = 'Preview mode · live server list needs the Discord login.';
    }
    loadAudit();
    initSparklines();
    bindEvents();
    renderWelcomePreview();
    renderAudit();
    renderRoute(parseHash(), { keepScroll: true });
    loadProfile();
    checkHealth();
    loadCatalog();
    // Re-position the animated nav indicator after layout settles.
    setTimeout(moveIndicator, 60);
    setTimeout(moveIndicator, 400);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
