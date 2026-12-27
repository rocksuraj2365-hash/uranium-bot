/* Uranium Dashboard v2 — lightweight canvas starfield / particle field.
   No dependencies. Pauses when the tab is hidden and draws a single static
   frame when the user prefers reduced motion. */
(function () {
  'use strict';
  const canvas = document.getElementById('fx');
  if (!canvas || !canvas.getContext) return;
  const ctx = canvas.getContext('2d');
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const COLORS = ['198,255,61', '139,92,246', '34,211,238', '255,255,255'];
  let width = 0, height = 0, dpr = 1;
  let particles = [];
  let raf = 0;
  let last = 0;
  let pointer = { x: 0.5, y: 0.5, tx: 0.5, ty: 0.5 };
  let running = false;

  function rand(min, max) { return min + Math.random() * (max - min); }

  function build() {
    const area = width * height;
    const count = Math.max(28, Math.min(110, Math.round(area / 19000)));
    particles = [];
    for (let i = 0; i < count; i++) {
      const depth = Math.random();
      particles.push({
        x: Math.random() * width,
        y: Math.random() * height,
        r: 0.5 + depth * 1.9,
        vx: (Math.random() - 0.5) * (0.08 + depth * 0.28),
        vy: (Math.random() - 0.5) * (0.08 + depth * 0.28),
        depth,
        color: COLORS[Math.floor(Math.random() * COLORS.length)],
        phase: Math.random() * Math.PI * 2,
        speed: rand(0.006, 0.02)
      });
    }
  }

  function resize() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = width + 'px';
    canvas.style.height = height + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    build();
    if (reduce) draw(0);
  }

  function draw(t) {
    ctx.clearRect(0, 0, width, height);
    pointer.x += (pointer.tx - pointer.x) * 0.04;
    pointer.y += (pointer.ty - pointer.y) * 0.04;
    const px = (pointer.x - 0.5) * 36;
    const py = (pointer.y - 0.5) * 36;

    for (const p of particles) {
      if (!reduce) {
        p.x += p.vx;
        p.y += p.vy;
        if (p.x < -20) p.x = width + 20;
        if (p.x > width + 20) p.x = -20;
        if (p.y < -20) p.y = height + 20;
        if (p.y > height + 20) p.y = -20;
      }
      const twinkle = reduce ? 0.55 : 0.45 + 0.4 * Math.sin(p.phase + t * p.speed);
      const x = p.x - px * p.depth;
      const y = p.y - py * p.depth;
      const glow = p.r * (p.depth > 0.75 ? 3.4 : 2.2);
      const grad = ctx.createRadialGradient(x, y, 0, x, y, glow);
      grad.addColorStop(0, 'rgba(' + p.color + ',' + (twinkle * (0.35 + p.depth * 0.5)).toFixed(3) + ')');
      grad.addColorStop(1, 'rgba(' + p.color + ',0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(x, y, glow, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(' + p.color + ',' + (twinkle * 0.85).toFixed(3) + ')';
      ctx.beginPath();
      ctx.arc(x, y, p.r * 0.55, 0, Math.PI * 2);
      ctx.fill();
    }

    // Faint constellation links for the closest mid-depth particles.
    if (!reduce) {
      ctx.lineWidth = 0.6;
      for (let i = 0; i < particles.length; i++) {
        const a = particles[i];
        if (a.depth < 0.55) continue;
        for (let j = i + 1; j < particles.length; j++) {
          const b = particles[j];
          if (b.depth < 0.55) continue;
          const dx = a.x - b.x, dy = a.y - b.y;
          const d2 = dx * dx + dy * dy;
          if (d2 < 15000) {
            const alpha = (1 - d2 / 15000) * 0.14;
            ctx.strokeStyle = 'rgba(167,139,250,' + alpha.toFixed(3) + ')';
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
          }
        }
      }
    }
  }

  function loop(t) {
    if (!running) return;
    if (t - last > 28) { // ~35fps cap keeps it light on low-power devices
      draw(t);
      last = t;
    }
    raf = requestAnimationFrame(loop);
  }

  function start() {
    if (reduce || running) return;
    running = true;
    last = 0;
    raf = requestAnimationFrame(loop);
  }

  function stop() {
    running = false;
    cancelAnimationFrame(raf);
  }

  window.addEventListener('resize', resize, { passive: true });
  window.addEventListener('pointermove', (e) => {
    pointer.tx = e.clientX / Math.max(1, width);
    pointer.ty = e.clientY / Math.max(1, height);
  }, { passive: true });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop();
    else start();
  });

  resize();
  if (reduce) draw(0);
  else start();
})();
