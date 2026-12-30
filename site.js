/* Uranium Public Site v3 — shared interactions (vanilla JS, no dependencies)
   Works on the Express server and degrades gracefully when opened as a local file.
   Every network call is wrapped so a missing backend never breaks the page. */
(function () {
  'use strict';

  var reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  /* ---------- Nav: scroll state, mobile toggle, active link ---------- */
  var nav = $('#siteNav');
  var toggle = $('#navToggle');
  if (nav) {
    var onScrollNav = function () { nav.classList.toggle('scrolled', window.scrollY > 12); };
    onScrollNav();
    window.addEventListener('scroll', onScrollNav, { passive: true });
  }
  if (toggle && nav) {
    var closeMenu = function () {
      nav.classList.remove('menu-open');
      toggle.setAttribute('aria-expanded', 'false');
      toggle.setAttribute('aria-label', 'Open navigation');
    };
    toggle.addEventListener('click', function () {
      var open = nav.classList.toggle('menu-open');
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      toggle.setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
    });
    $$('.nav-links a', nav).forEach(function (a) { a.addEventListener('click', closeMenu); });
    document.addEventListener('click', function (e) { if (nav.classList.contains('menu-open') && !nav.contains(e.target)) closeMenu(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeMenu(); });
  }
  var path = location.pathname.replace(/\/index\.html?$/i, '/').replace(/\.html$/i, '');
  $$('.nav-links a').forEach(function (a) {
    var href = a.getAttribute('href') || '';
    if (href.indexOf('#') !== -1) return;
    var clean = href.replace(/\/$/, '') || '/';
    if (clean === path || (clean !== '/' && path.indexOf(clean) === 0)) a.classList.add('active');
  });

  /* ---------- Scroll progress bar ---------- */
  var progress = $('#scrollProgress');
  if (progress) {
    var rafProgress = 0;
    var updateProgress = function () {
      rafProgress = 0;
      var doc = document.documentElement;
      var max = doc.scrollHeight - window.innerHeight;
      var ratio = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
      progress.style.transform = 'scaleX(' + ratio.toFixed(4) + ')';
    };
    window.addEventListener('scroll', function () { if (!rafProgress) rafProgress = requestAnimationFrame(updateProgress); }, { passive: true });
    window.addEventListener('resize', updateProgress);
    updateProgress();
  }

  /* ---------- Scroll reveal ---------- */
  var revealEls = $$('.reveal');
  if (revealEls.length) {
    if (reduceMotion || !('IntersectionObserver' in window)) {
      revealEls.forEach(function (el) { el.classList.add('in'); });
    } else {
      var revealObserver = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) { entry.target.classList.add('in'); revealObserver.unobserve(entry.target); }
        });
      }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
      revealEls.forEach(function (el) { revealObserver.observe(el); });
    }
  }

  /* ---------- Animated counters ---------- */
  function formatNumber(n) { return Number(n).toLocaleString('en-US'); }
  function animateCount(el, target) {
    var duration = reduceMotion ? 0 : 1100;
    var start = null;
    var from = 0;
    if (!duration) { el.textContent = formatNumber(target); return; }
    function tick(now) {
      if (start === null) start = now;
      var t = Math.min(1, (now - start) / duration);
      var eased = 1 - Math.pow(1 - t, 3);
      el.textContent = formatNumber(Math.round(from + (target - from) * eased));
      if (t < 1) requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }
  function setCounter(el, target) {
    el.dataset.countTo = String(target);
    if (reduceMotion || !('IntersectionObserver' in window)) { animateCount(el, target); return; }
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) { io.disconnect(); animateCount(el, target); }
      });
    }, { threshold: 0.4 });
    io.observe(el);
  }
  $$('[data-count-to]').forEach(function (el) {
    var target = parseInt(el.getAttribute('data-count-to'), 10);
    if (!isNaN(target) && target > 0) setCounter(el, target);
  });

  /* ---------- Particle field (canvas #fx) ---------- */
  (function particles() {
    var canvas = $('#fx');
    if (!canvas || !canvas.getContext || reduceMotion) return;
    var ctx = canvas.getContext && canvas.getContext('2d');
    if (!ctx) return;
    var COLORS = ['198,255,61', '139,92,246', '34,211,238', '255,255,255'];
    var width = 0, height = 0, dpr = 1, particles = [], raf = 0, running = false, last = 0;
    var pointer = { x: 0.5, y: 0.5, tx: 0.5, ty: 0.5 };

    function build() {
      var count = Math.max(26, Math.min(96, Math.round((width * height) / 21000)));
      particles = [];
      for (var i = 0; i < count; i++) {
        var depth = Math.random();
        particles.push({
          x: Math.random() * width, y: Math.random() * height,
          r: 0.5 + depth * 1.8,
          vx: (Math.random() - 0.5) * (0.07 + depth * 0.24),
          vy: (Math.random() - 0.5) * (0.07 + depth * 0.24),
          depth: depth,
          color: COLORS[Math.floor(Math.random() * COLORS.length)],
          phase: Math.random() * Math.PI * 2,
          speed: 0.006 + Math.random() * 0.014
        });
      }
    }
    function resize() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth; height = window.innerHeight;
      canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
      canvas.style.width = width + 'px'; canvas.style.height = height + 'px';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      build();
    }
    function frame(now) {
      if (!running) return;
      var dt = Math.min(40, now - last || 16); last = now;
      pointer.x += (pointer.tx - pointer.x) * 0.04;
      pointer.y += (pointer.ty - pointer.y) * 0.04;
      ctx.clearRect(0, 0, width, height);
      for (var i = 0; i < particles.length; i++) {
        var p = particles[i];
        p.x += p.vx * dt * 0.06; p.y += p.vy * dt * 0.06;
        if (p.x < -12) p.x = width + 12; if (p.x > width + 12) p.x = -12;
        if (p.y < -12) p.y = height + 12; if (p.y > height + 12) p.y = -12;
        var twinkle = 0.55 + 0.45 * Math.sin(p.phase + now * p.speed);
        var px = p.x + (pointer.x - 0.5) * 26 * p.depth;
        var py = p.y + (pointer.y - 0.5) * 26 * p.depth;
        var alpha = (0.25 + p.depth * 0.55) * twinkle;
        ctx.beginPath();
        ctx.arc(px, py, p.r, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(' + p.color + ',' + alpha.toFixed(3) + ')';
        ctx.fill();
        if (p.depth > 0.72) {
          ctx.beginPath();
          ctx.arc(px, py, p.r * 3.2, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(' + p.color + ',' + (alpha * 0.08).toFixed(3) + ')';
          ctx.fill();
        }
      }
      raf = requestAnimationFrame(frame);
    }
    function start() { if (running) return; running = true; last = 0; raf = requestAnimationFrame(frame); }
    function stop() { running = false; cancelAnimationFrame(raf); }
    resize();
    window.addEventListener('resize', resize);
    window.addEventListener('pointermove', function (e) {
      pointer.tx = e.clientX / Math.max(1, window.innerWidth);
      pointer.ty = e.clientY / Math.max(1, window.innerHeight);
    }, { passive: true });
    document.addEventListener('visibilitychange', function () { if (document.hidden) stop(); else start(); });
    if (!document.hidden) start();
  })();

  /* ---------- Live status pill (/health) ---------- */
  (function healthPill() {
    var pill = $('#statusPill');
    if (!pill) return;
    var text = $('#statusText', pill);
    var sub = $('.status-sub', pill);
    function set(state, label, detail) {
      pill.setAttribute('data-state', state);
      if (text) text.textContent = label;
      if (sub && detail) sub.textContent = detail;
    }
    if (location.protocol === 'file:') { set('offline', 'Local preview', 'no backend'); return; }
    var timer = setTimeout(function () { set('offline', 'Offline', 'status timeout'); }, 6000);
    fetch('/health', { cache: 'no-store' })
      .then(function (res) { if (!res.ok) throw new Error('HTTP ' + res.status); return res.json(); })
      .then(function (data) {
        clearTimeout(timer);
        if (data && data.status === 'ok') set('online', 'Online', 'live /health check');
        else set('offline', 'Offline', 'unexpected response');
      })
      .catch(function () {
        clearTimeout(timer);
        set('offline', 'Offline', 'status unavailable');
      });
  })();

  /* ---------- Command catalog: landing stats + live search preview ---------- */
  (function catalogPreview() {
    var results = $('#cmdResults');
    var input = $('#cmdSearch');
    if (!results || !input) return;
    var chips = $('#catChips');
    var countEl = $('#cmdSearchCount');
    var allLink = $('#cmdSearchAll');
    var footNote = $('#cmdFootNote');
    var state = { query: '', cat: 'all', commands: [], categories: [], loaded: false };
    var MAX_ROWS = 7;

    function esc(v) {
      return String(v == null ? '' : v).replace(/[&<>"']/g, function (ch) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
      });
    }
    function libraryUrl() {
      var params = [];
      if (state.query.trim()) params.push('q=' + encodeURIComponent(state.query.trim()));
      if (state.cat !== 'all') params.push('cat=' + encodeURIComponent(state.cat));
      return '/commands' + (params.length ? '?' + params.join('&') : '');
    }
    function syncAllLink() {
      if (allLink) allLink.setAttribute('href', libraryUrl());
    }
    function renderChips() {
      if (!chips) return;
      chips.replaceChildren();
      var all = document.createElement('button');
      all.type = 'button'; all.className = 'cat-chip'; all.textContent = 'All categories';
      all.setAttribute('aria-pressed', state.cat === 'all' ? 'true' : 'false');
      all.addEventListener('click', function () { state.cat = 'all'; syncChips(); render(); });
      chips.appendChild(all);
      state.categories.forEach(function (cat) {
        var btn = document.createElement('button');
        btn.type = 'button'; btn.className = 'cat-chip';
        btn.textContent = cat.name + ' · ' + cat.commands.length;
        btn.setAttribute('aria-pressed', state.cat === cat.name ? 'true' : 'false');
        btn.addEventListener('click', function () { state.cat = cat.name; syncChips(); render(); });
        chips.appendChild(btn);
      });
    }
    function syncChips() {
      if (!chips) return;
      Array.prototype.forEach.call(chips.children, function (btn, i) {
        var value = i === 0 ? 'all' : state.categories[i - 1].name;
        btn.setAttribute('aria-pressed', state.cat === value ? 'true' : 'false');
      });
    }
    function render() {
      syncAllLink();
      var q = state.query.trim().toLowerCase();
      var filtered = state.commands.filter(function (cmd) {
        if (state.cat !== 'all' && cmd.category !== state.cat) return false;
        if (!q) return true;
        return [cmd.name, cmd.description, cmd.category, cmd.slash, cmd.prefix, cmd.access].join(' ').toLowerCase().indexOf(q) !== -1;
      });
      if (countEl) countEl.textContent = filtered.length + (filtered.length === 1 ? ' match' : ' matches');
      results.replaceChildren();
      if (!filtered.length) {
        var empty = document.createElement('div');
        empty.className = 'cmd-empty';
        empty.textContent = 'No commands match “' + state.query.trim() + '”. Try a shorter word or another category.';
        results.appendChild(empty);
        return;
      }
      filtered.slice(0, MAX_ROWS).forEach(function (cmd) {
        var row = document.createElement('a');
        row.className = 'cmd-row';
        row.setAttribute('href', '/commands?q=' + encodeURIComponent(cmd.name));
        row.innerHTML =
          '<span class="cmd-cat">' + esc(cmd.category) + '</span>' +
          '<span class="cmd-main"><b>' + esc(cmd.name) + '</b><span>' + esc(cmd.description) + '</span></span>' +
          '<code class="cmd-syntax">' + esc(cmd.slash || cmd.prefix || '') + '</code>';
        results.appendChild(row);
      });
      if (footNote) {
        footNote.textContent = filtered.length > MAX_ROWS
          ? 'Showing ' + MAX_ROWS + ' of ' + filtered.length + ' matching commands. Open the library for the full list.'
          : 'Showing ' + filtered.length + ' of ' + state.commands.length + ' commands in the live catalog.';
      }
    }
    function fail() {
      if (countEl) countEl.textContent = '';
      results.replaceChildren();
      var empty = document.createElement('div');
      empty.className = 'cmd-empty';
      empty.textContent = 'The live command catalog could not be loaded right now. Open the command library to browse every command.';
      results.appendChild(empty);
      if (footNote) footNote.textContent = 'Catalog unavailable — counts are hidden rather than guessed.';
      $$('[data-stat]').forEach(function (el) { el.textContent = '—'; });
    }
    function loadStats(data) {
      var total = Number(data.total) || state.commands.length;
      var cats = state.categories.length;
      var DEFAULT_ACCESS = 'Available subject to command permissions';
      var gated = state.commands.filter(function (c) { return c.access && c.access !== DEFAULT_ACCESS; }).length;
      var open = state.commands.length - gated;
      var map = { commands: total, categories: cats, open: open, gated: gated };
      $$('[data-stat]').forEach(function (el) {
        var key = el.getAttribute('data-stat');
        if (key in map) setCounter(el, map[key]);
      });
    }
    fetch('/commands.json', { cache: 'no-store' })
      .then(function (res) { if (!res.ok) throw new Error('HTTP ' + res.status); return res.json(); })
      .then(function (data) {
        state.categories = Array.isArray(data.categories) ? data.categories : [];
        state.commands = state.categories.reduce(function (acc, cat) {
          (cat.commands || []).forEach(function (c) { acc.push(Object.assign({}, c, { category: cat.name })); });
          return acc;
        }, []);
        if (!state.commands.length) throw new Error('Empty catalog');
        state.loaded = true;
        loadStats(data);
        renderChips();
        render();
      })
      .catch(fail);
    input.addEventListener('input', function (e) { state.query = e.target.value; render(); });
  })();

  /* ---------- FAQ accordion: keep one open at a time ---------- */
  var faqItems = $$('.faq-item');
  faqItems.forEach(function (item) {
    item.addEventListener('toggle', function () {
      if (!item.open) return;
      faqItems.forEach(function (other) { if (other !== item) other.open = false; });
    });
  });

  /* ---------- Doc table of contents ---------- */
  (function toc() {
    var layout = $('.doc-layout');
    var tocBox = $('#docToc');
    var content = $('.doc-content');
    if (!layout || !tocBox || !content) return;
    var headings = $$('h2', content).filter(function (h) { return h.textContent.trim().length; });
    if (headings.length < 2) { tocBox.style.display = 'none'; layout.classList.add('no-toc'); return; }
    var used = {};
    var links = [];
    headings.forEach(function (h, i) {
      var slug = h.textContent.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || ('section-' + i);
      if (used[slug]) slug += '-' + (++used[slug]); else used[slug] = 1;
      h.id = slug;
      var a = document.createElement('a');
      a.href = '#' + slug;
      a.textContent = h.textContent.trim();
      tocBox.appendChild(a);
      links.push(a);
    });
    if ('IntersectionObserver' in window) {
      var map = {};
      links.forEach(function (a) { map[a.getAttribute('href').slice(1)] = a; });
      var visible = new Set();
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) visible.add(entry.target.id); else visible.delete(entry.target.id);
        });
        var first = headings.filter(function (h) { return visible.has(h.id); })[0] || null;
        links.forEach(function (a) { a.classList.toggle('active', !!first && a.getAttribute('href') === '#' + first.id); });
      }, { rootMargin: '-20% 0px -65% 0px', threshold: 0 });
      headings.forEach(function (h) { io.observe(h); });
    }
  })();

  /* ---------- Mock chart grow when visible ---------- */
  var charts = $$('.mock-chart');
  if (charts.length && 'IntersectionObserver' in window && !reduceMotion) {
    var chartIO = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add('in');
          $$('i', entry.target).forEach(function (bar, i) { bar.style.setProperty('--i', String(i)); });
          chartIO.unobserve(entry.target);
        }
      });
    }, { threshold: 0.3 });
    charts.forEach(function (c) { chartIO.observe(c); });
  }
})();
