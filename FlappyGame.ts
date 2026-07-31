// FlappyGame — canvas-based, delta-timed, 60fps target.
// Handles rendering, physics, pillars, particles, screen shake, input.

export interface FlappyCallbacks {
  onScore?: (score: number) => void;
  onGameOver?: (finalScore: number) => void;
}

interface Pillar {
  x: number;
  gapY: number;   // center of gap
  gapH: number;   // gap height
  w: number;
  passed: boolean;
  hue: number;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;   // seconds remaining
  maxLife: number;
  size: number;
  color: string;
  rot: number;
  vr: number;
  gravity: number;
  shape: "circle" | "feather" | "star";
}

interface Cloud {
  x: number;
  y: number;
  scale: number;
  speed: number;
}

interface Mountain {
  x: number;
  h: number;
  w: number;
  shade: number;
}

// Fixed logical resolution — canvas is scaled to fit.
const LOGICAL_W = 480;
const LOGICAL_H = 854; // ~9:16 portrait

// Physics
const GRAVITY = 1800;           // px/s^2
const FLAP_VELOCITY = -560;     // px/s
const MAX_FALL = 900;
const SCROLL_SPEED = 200;       // px/s (base)

// Pillars
const PILLAR_WIDTH = 78;
const PILLAR_GAP = 190;         // vertical space
const PILLAR_INTERVAL = 1.35;   // seconds between spawns
const GROUND_H = 90;

// Bird
const BIRD_X = LOGICAL_W * 0.28;
const BIRD_R = 20;

type Mode = "idle" | "playing" | "paused" | "dead";

export default class FlappyGame {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private cb: FlappyCallbacks;
  private raf = 0;
  private lastT = 0;

  private mode: Mode = "idle";
  private inputEnabled = false;

  // World
  private birdY = LOGICAL_H / 2;
  private birdV = 0;
  private birdRot = 0;
  private wingPhase = 0;
  private pillars: Pillar[] = [];
  private particles: Particle[] = [];
  private clouds: Cloud[] = [];
  private mountains: Mountain[] = [];
  private spawnTimer = 0;
  private score = 0;
  private scorePulse = 0;

  // Effects
  private shakeT = 0;
  private shakeAmp = 0;
  private flashT = 0;
  private time = 0;
  private groundOffset = 0;

  // Idle bob
  private idleBob = 0;

  // Cleanup handlers
  private listeners: Array<() => void> = [];

  constructor(canvas: HTMLCanvasElement, cb: FlappyCallbacks = {}) {
    this.canvas = canvas;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("2D context unavailable");
    this.ctx = ctx;
    this.cb = cb;

    this.initClouds();
    this.initMountains();
    this.resize();

    const onResize = () => this.resize();
    window.addEventListener("resize", onResize);
    this.listeners.push(() => window.removeEventListener("resize", onResize));

    // Input: pointer & touch on canvas
    const onPointerDown = (e: PointerEvent) => {
      if (!this.inputEnabled) return;
      e.preventDefault();
      this.flap();
    };
    canvas.addEventListener("pointerdown", onPointerDown);
    this.listeners.push(() => canvas.removeEventListener("pointerdown", onPointerDown));

    // Keyboard flap
    const onKey = (e: KeyboardEvent) => {
      if (!this.inputEnabled) return;
      if (e.code === "Space" || e.key === "ArrowUp" || e.key === "w" || e.key === "W") {
        e.preventDefault();
        this.flap();
      }
    };
    window.addEventListener("keydown", onKey);
    this.listeners.push(() => window.removeEventListener("keydown", onKey));

    // prevent context menu
    const onCtx = (e: Event) => e.preventDefault();
    canvas.addEventListener("contextmenu", onCtx);
    this.listeners.push(() => canvas.removeEventListener("contextmenu", onCtx));
  }

  setInputEnabled(v: boolean) { this.inputEnabled = v; }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.listeners.forEach((fn) => fn());
    this.listeners = [];
  }

  start() {
    this.lastT = performance.now();
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      const dtMs = Math.min(48, now - this.lastT);
      this.lastT = now;
      const dt = dtMs / 1000;
      this.update(dt);
      this.render();
    };
    this.raf = requestAnimationFrame(loop);
  }

  // ---- Public state control ----
  reset() {
    this.birdY = LOGICAL_H * 0.42;
    this.birdV = 0;
    this.birdRot = 0;
    this.pillars = [];
    this.particles = [];
    this.spawnTimer = 0.4;
    this.score = 0;
    this.scorePulse = 0;
    this.shakeT = 0;
    this.shakeAmp = 0;
    this.flashT = 0;
    this.mode = "idle";
  }

  beginRun() {
    this.mode = "playing";
    this.inputEnabled = true;
    // Prime with a small upward kick so the player has time to react
    this.birdV = FLAP_VELOCITY * 0.6;
    this.emitFeathers(BIRD_X, this.birdY, 6);
  }

  pause() {
    if (this.mode === "playing") this.mode = "paused";
  }
  resume() {
    if (this.mode === "paused") this.mode = "playing";
  }

  // ---- Input ----
  private flap() {
    if (this.mode !== "playing") return;
    this.birdV = FLAP_VELOCITY;
    this.wingPhase = 0;
    this.emitFeathers(BIRD_X - 8, this.birdY + 4, 4);
  }

  // ---- Setup ----
  private initClouds() {
    this.clouds = [];
    for (let i = 0; i < 6; i++) {
      this.clouds.push({
        x: Math.random() * LOGICAL_W,
        y: 60 + Math.random() * 260,
        scale: 0.6 + Math.random() * 0.9,
        speed: 12 + Math.random() * 18,
      });
    }
  }

  private initMountains() {
    this.mountains = [];
    let x = 0;
    while (x < LOGICAL_W + 200) {
      const w = 120 + Math.random() * 140;
      this.mountains.push({
        x,
        w,
        h: 120 + Math.random() * 140,
        shade: 0.5 + Math.random() * 0.4,
      });
      x += w * 0.55;
    }
  }

  private resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = this.canvas.getBoundingClientRect();
    // If not attached yet, use logical size
    const cssW = rect.width || LOGICAL_W;
    const cssH = rect.height || LOGICAL_H;
    this.canvas.width = Math.floor(cssW * dpr);
    this.canvas.height = Math.floor(cssH * dpr);
  }

  // ---- Update ----
  private update(dt: number) {
    this.time += dt;

    // Ambient scroll (used in menu too)
    const scroll = SCROLL_SPEED * (this.mode === "idle" ? 0.35 : 1);
    this.groundOffset = (this.groundOffset + scroll * dt) % 48;

    // Clouds move regardless
    for (const c of this.clouds) {
      c.x -= c.speed * dt * (this.mode === "playing" ? 0.6 : 0.3);
      if (c.x < -120 * c.scale) {
        c.x = LOGICAL_W + 60;
        c.y = 60 + Math.random() * 260;
        c.scale = 0.6 + Math.random() * 0.9;
      }
    }

    // Mountains slow parallax
    for (const m of this.mountains) {
      m.x -= scroll * 0.15 * dt;
    }
    // Recycle mountains
    const totalW = this.mountains.reduce((s, m) => s + m.w * 0.55, 0);
    for (const m of this.mountains) {
      if (m.x + m.w < -20) {
        m.x += totalW + 60;
        m.h = 120 + Math.random() * 140;
        m.shade = 0.5 + Math.random() * 0.4;
      }
    }

    // Particles
    for (const p of this.particles) {
      p.life -= dt;
      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
    }
    this.particles = this.particles.filter((p) => p.life > 0);

    // Score pulse decay
    if (this.scorePulse > 0) this.scorePulse = Math.max(0, this.scorePulse - dt * 4);

    // Shake / flash decay
    if (this.shakeT > 0) this.shakeT = Math.max(0, this.shakeT - dt);
    if (this.flashT > 0) this.flashT = Math.max(0, this.flashT - dt);

    if (this.mode === "idle") {
      // Bird gently bobs
      this.idleBob += dt;
      this.birdY = LOGICAL_H * 0.5 + Math.sin(this.idleBob * 2.6) * 14;
      this.birdRot = Math.sin(this.idleBob * 2.6) * 0.15;
      this.wingPhase += dt * 10;
      return;
    }

    if (this.mode !== "playing") return;

    // Bird physics
    this.birdV += GRAVITY * dt;
    if (this.birdV > MAX_FALL) this.birdV = MAX_FALL;
    this.birdY += this.birdV * dt;
    // Rotation tied to velocity
    const targetRot = Math.max(-0.55, Math.min(1.4, this.birdV / 500));
    this.birdRot += (targetRot - this.birdRot) * Math.min(1, dt * 8);
    this.wingPhase += dt * (this.birdV < 0 ? 28 : 14);

    // Spawn pillars
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      this.spawnTimer = PILLAR_INTERVAL;
      this.spawnPillar();
    }

    // Move pillars
    for (const p of this.pillars) p.x -= SCROLL_SPEED * dt;
    // Score when passed
    for (const p of this.pillars) {
      if (!p.passed && p.x + p.w < BIRD_X - BIRD_R) {
        p.passed = true;
        this.score += 1;
        this.scorePulse = 1;
        this.cb.onScore?.(this.score);
        this.emitSparks(BIRD_X, this.birdY);
      }
    }
    this.pillars = this.pillars.filter((p) => p.x + p.w > -20);

    // Collisions
    if (this.checkCollision()) {
      this.die();
      return;
    }
  }

  private spawnPillar() {
    const margin = 80;
    const minCenter = margin + PILLAR_GAP / 2;
    const maxCenter = LOGICAL_H - GROUND_H - margin - PILLAR_GAP / 2;
    // Difficulty: shrink gap slightly with score
    const gapH = Math.max(140, PILLAR_GAP - Math.min(50, this.score * 1.5));
    const gapY = minCenter + Math.random() * (maxCenter - minCenter);
    this.pillars.push({
      x: LOGICAL_W + 20,
      gapY,
      gapH,
      w: PILLAR_WIDTH,
      passed: false,
      hue: 130 + Math.random() * 40, // greenish
    });
  }

  private checkCollision(): boolean {
    // Ground / ceiling
    if (this.birdY + BIRD_R * 0.85 >= LOGICAL_H - GROUND_H) {
      this.birdY = LOGICAL_H - GROUND_H - BIRD_R * 0.85;
      return true;
    }
    if (this.birdY - BIRD_R < 0) {
      this.birdY = BIRD_R;
      this.birdV = 0;
      // Don't die from ceiling — just clamp
      return false;
    }
    // Pillars
    const bx = BIRD_X;
    const by = this.birdY;
    for (const p of this.pillars) {
      if (bx + BIRD_R * 0.8 < p.x) continue;
      if (bx - BIRD_R * 0.8 > p.x + p.w) continue;
      const topEnd = p.gapY - p.gapH / 2;
      const bottomStart = p.gapY + p.gapH / 2;
      if (by - BIRD_R * 0.85 < topEnd || by + BIRD_R * 0.85 > bottomStart) {
        return true;
      }
    }
    return false;
  }

  private die() {
    if (this.mode === "dead") return;
    this.mode = "dead";
    this.inputEnabled = false;
    this.shakeT = 0.5;
    this.shakeAmp = 14;
    this.flashT = 0.25;
    this.emitBurst(BIRD_X, this.birdY, 24);
    // Small delay before showing game over screen so shake plays
    setTimeout(() => this.cb.onGameOver?.(this.score), 550);
  }

  // ---- Particles ----
  private emitFeathers(x: number, y: number, n: number) {
    for (let i = 0; i < n; i++) {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * 1.4;
      const spd = 80 + Math.random() * 100;
      this.particles.push({
        x, y,
        vx: Math.cos(a) * spd * 0.4 - 40,
        vy: Math.sin(a) * spd,
        life: 0.6 + Math.random() * 0.4,
        maxLife: 1,
        size: 3 + Math.random() * 3,
        color: ["#fde68a", "#fbbf24", "#fff"][Math.floor(Math.random() * 3)],
        rot: Math.random() * Math.PI * 2,
        vr: (Math.random() - 0.5) * 8,
        gravity: 400,
        shape: "feather",
      });
    }
  }

  private emitSparks(x: number, y: number) {
    for (let i = 0; i < 10; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 120 + Math.random() * 180;
      this.particles.push({
        x, y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 60,
        life: 0.5 + Math.random() * 0.3,
        maxLife: 0.8,
        size: 2 + Math.random() * 3,
        color: ["#fde68a", "#fff", "#fca5a5", "#93c5fd"][Math.floor(Math.random() * 4)],
        rot: 0,
        vr: 0,
        gravity: 200,
        shape: "star",
      });
    }
  }

  private emitBurst(x: number, y: number, n: number) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 100 + Math.random() * 260;
      this.particles.push({
        x, y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        life: 0.7 + Math.random() * 0.6,
        maxLife: 1.3,
        size: 3 + Math.random() * 4,
        color: ["#fde68a", "#fbbf24", "#f97316", "#fecaca", "#fff"][Math.floor(Math.random() * 5)],
        rot: Math.random() * Math.PI * 2,
        vr: (Math.random() - 0.5) * 10,
        gravity: 700,
        shape: Math.random() < 0.5 ? "feather" : "circle",
      });
    }
  }

  // ---- Render ----
  private render() {
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;

    // Fit LOGICAL to actual canvas size
    const scale = Math.min(W / LOGICAL_W, H / LOGICAL_H);
    // Actually use "cover" so it fills but scaled to fit either dim — use fit so no distortion
    const drawW = LOGICAL_W * scale;
    const drawH = LOGICAL_H * scale;
    const offX = (W - drawW) / 2;
    const offY = (H - drawH) / 2;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    // Clear with sky gradient
    const skyGrad = ctx.createLinearGradient(0, 0, 0, H);
    skyGrad.addColorStop(0, "#4fa4d8");
    skyGrad.addColorStop(0.55, "#7dc7e8");
    skyGrad.addColorStop(1, "#f5e5b8");
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, W, H);

    // Screen shake
    let sx = 0, sy = 0;
    if (this.shakeT > 0) {
      const t = this.shakeT;
      sx = (Math.random() - 0.5) * this.shakeAmp * t * 2;
      sy = (Math.random() - 0.5) * this.shakeAmp * t * 2;
    }

    // Apply logical transform
    ctx.setTransform(scale, 0, 0, scale, offX + sx * scale, offY + sy * scale);

    // Sun glow
    ctx.save();
    const sunX = LOGICAL_W * 0.75;
    const sunY = 130;
    const g = ctx.createRadialGradient(sunX, sunY, 10, sunX, sunY, 200);
    g.addColorStop(0, "rgba(255,240,180,0.9)");
    g.addColorStop(1, "rgba(255,240,180,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);
    ctx.fillStyle = "#fff2c4";
    ctx.beginPath();
    ctx.arc(sunX, sunY, 42, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Mountains (back layer)
    this.drawMountains();

    // Clouds
    this.drawClouds();

    // Pillars
    this.drawPillars();

    // Ground
    this.drawGround();

    // Bird
    this.drawBird();

    // Particles
    this.drawParticles();

    // Flash overlay
    if (this.flashT > 0) {
      ctx.fillStyle = `rgba(255,255,255,${this.flashT * 1.4})`;
      ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);
    }

    // Ready hint when idle
    if (this.mode === "idle") {
      // subtle drifting hint
      ctx.save();
      ctx.globalAlpha = 0.6 + Math.sin(this.time * 3) * 0.3;
      ctx.fillStyle = "#fff";
      ctx.font = "bold 18px system-ui, -apple-system, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("Press PLAY to begin", LOGICAL_W / 2, LOGICAL_H - GROUND_H - 24);
      ctx.restore();
    }
  }

  private drawMountains() {
    const ctx = this.ctx;
    const baseY = LOGICAL_H - GROUND_H;
    // Sort a copy left-to-right for consistent drawing
    const list = [...this.mountains].sort((a, b) => a.x - b.x);
    for (const m of list) {
      ctx.beginPath();
      ctx.moveTo(m.x, baseY);
      ctx.lineTo(m.x + m.w / 2, baseY - m.h);
      ctx.lineTo(m.x + m.w, baseY);
      ctx.closePath();
      const shade = m.shade;
      const grd = ctx.createLinearGradient(0, baseY - m.h, 0, baseY);
      grd.addColorStop(0, `rgba(${80 * shade | 0}, ${120 * shade | 0}, ${140 * shade | 0}, 1)`);
      grd.addColorStop(1, `rgba(${60 * shade | 0}, ${90 * shade | 0}, ${110 * shade | 0}, 1)`);
      ctx.fillStyle = grd;
      ctx.fill();
      // snow cap
      ctx.beginPath();
      ctx.moveTo(m.x + m.w / 2 - 18, baseY - m.h + 34);
      ctx.lineTo(m.x + m.w / 2, baseY - m.h);
      ctx.lineTo(m.x + m.w / 2 + 18, baseY - m.h + 34);
      ctx.closePath();
      ctx.fillStyle = "rgba(255,255,255,0.85)";
      ctx.fill();
    }
  }

  private drawClouds() {
    const ctx = this.ctx;
    for (const c of this.clouds) {
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.scale(c.scale, c.scale);
      ctx.fillStyle = "rgba(255,255,255,0.9)";
      ctx.beginPath();
      ctx.arc(0, 0, 20, 0, Math.PI * 2);
      ctx.arc(20, -4, 26, 0, Math.PI * 2);
      ctx.arc(46, 2, 20, 0, Math.PI * 2);
      ctx.arc(30, 10, 22, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  private drawPillars() {
    const ctx = this.ctx;
    const groundY = LOGICAL_H - GROUND_H;
    for (const p of this.pillars) {
      const topEnd = p.gapY - p.gapH / 2;
      const bottomStart = p.gapY + p.gapH / 2;

      // Top pillar
      this.drawPillarBody(p.x, 0, p.w, topEnd, p.hue);
      // Bottom pillar
      this.drawPillarBody(p.x, bottomStart, p.w, groundY - bottomStart, p.hue);

      // Caps
      const capH = 22;
      const capW = p.w + 12;
      this.drawPillarCap(p.x - 6, topEnd - capH, capW, capH, p.hue);
      this.drawPillarCap(p.x - 6, bottomStart, capW, capH, p.hue);

      // Glow when bird is aligned in gap
      const dx = BIRD_X - (p.x + p.w / 2);
      if (Math.abs(dx) < 80 && !p.passed) {
        ctx.save();
        ctx.globalAlpha = 0.25;
        const grd = ctx.createRadialGradient(p.x + p.w / 2, p.gapY, 10, p.x + p.w / 2, p.gapY, 90);
        grd.addColorStop(0, "rgba(255, 240, 180, 0.9)");
        grd.addColorStop(1, "rgba(255, 240, 180, 0)");
        ctx.fillStyle = grd;
        ctx.fillRect(p.x - 40, p.gapY - 100, p.w + 80, 200);
        ctx.restore();
      }
    }
  }

  private drawPillarBody(x: number, y: number, w: number, h: number, hue: number) {
    if (h <= 0) return;
    const ctx = this.ctx;
    const grd = ctx.createLinearGradient(x, 0, x + w, 0);
    grd.addColorStop(0, `hsl(${hue}, 55%, 35%)`);
    grd.addColorStop(0.5, `hsl(${hue}, 60%, 50%)`);
    grd.addColorStop(1, `hsl(${hue}, 55%, 30%)`);
    ctx.fillStyle = grd;
    ctx.fillRect(x, y, w, h);
    // vertical highlight
    ctx.fillStyle = `hsla(${hue}, 70%, 70%, 0.35)`;
    ctx.fillRect(x + 8, y, 4, h);
    // outline
    ctx.strokeStyle = `hsl(${hue}, 50%, 22%)`;
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 1, y + 0.5, w - 2, h);
  }

  private drawPillarCap(x: number, y: number, w: number, h: number, hue: number) {
    const ctx = this.ctx;
    const grd = ctx.createLinearGradient(x, 0, x + w, 0);
    grd.addColorStop(0, `hsl(${hue}, 55%, 30%)`);
    grd.addColorStop(0.5, `hsl(${hue}, 60%, 45%)`);
    grd.addColorStop(1, `hsl(${hue}, 55%, 28%)`);
    ctx.fillStyle = grd;
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = `hsl(${hue}, 50%, 20%)`;
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 1, y + 0.5, w - 2, h);
    // highlight
    ctx.fillStyle = `hsla(${hue}, 70%, 70%, 0.4)`;
    ctx.fillRect(x + 6, y + 3, 5, h - 6);
  }

  private drawGround() {
    const ctx = this.ctx;
    const y = LOGICAL_H - GROUND_H;
    // dirt gradient
    const grd = ctx.createLinearGradient(0, y, 0, LOGICAL_H);
    grd.addColorStop(0, "#d9b06a");
    grd.addColorStop(1, "#8a5b2a");
    ctx.fillStyle = grd;
    ctx.fillRect(0, y, LOGICAL_W, GROUND_H);

    // Grass strip on top
    ctx.fillStyle = "#65a742";
    ctx.fillRect(0, y, LOGICAL_W, 14);
    ctx.fillStyle = "#4c8a2f";
    ctx.fillRect(0, y + 14, LOGICAL_W, 4);

    // Scrolling texture stripes
    ctx.save();
    ctx.translate(-this.groundOffset, 0);
    for (let x = 0; x < LOGICAL_W + 96; x += 48) {
      ctx.fillStyle = "rgba(0,0,0,0.08)";
      ctx.fillRect(x, y + 20, 24, GROUND_H - 20);
    }
    ctx.restore();
  }

  private drawBird() {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(BIRD_X, this.birdY);
    ctx.rotate(this.birdRot);

    // Body shadow
    ctx.beginPath();
    ctx.ellipse(2, 4, BIRD_R + 2, BIRD_R - 2, 0, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(0,0,0,0.15)";
    ctx.fill();

    // Body
    const bodyGrd = ctx.createLinearGradient(0, -BIRD_R, 0, BIRD_R);
    bodyGrd.addColorStop(0, "#fde68a");
    bodyGrd.addColorStop(1, "#f59e0b");
    ctx.fillStyle = bodyGrd;
    ctx.beginPath();
    ctx.ellipse(0, 0, BIRD_R, BIRD_R * 0.9, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#7c4a08";
    ctx.lineWidth = 2;
    ctx.stroke();

    // Belly
    ctx.fillStyle = "#fff7d6";
    ctx.beginPath();
    ctx.ellipse(-2, 5, BIRD_R * 0.7, BIRD_R * 0.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Wing (animated)
    const wingY = Math.sin(this.wingPhase) * 6;
    ctx.save();
    ctx.translate(-4, 2 + wingY * 0.2);
    ctx.rotate(wingY * 0.05);
    ctx.fillStyle = "#eab308";
    ctx.strokeStyle = "#7c4a08";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(0, 0, 12, 8 + wingY * 0.3, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Eye white
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.arc(8, -4, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#7c4a08";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Pupil
    ctx.fillStyle = "#1e293b";
    ctx.beginPath();
    ctx.arc(10, -4, 2.5, 0, Math.PI * 2);
    ctx.fill();
    // pupil shine
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.arc(11, -5, 1, 0, Math.PI * 2);
    ctx.fill();

    // Beak
    ctx.fillStyle = "#f97316";
    ctx.strokeStyle = "#7c2d12";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(14, -1);
    ctx.lineTo(26, 2);
    ctx.lineTo(14, 6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // beak line
    ctx.beginPath();
    ctx.moveTo(14, 3);
    ctx.lineTo(24, 3);
    ctx.stroke();

    ctx.restore();
  }

  private drawParticles() {
    const ctx = this.ctx;
    for (const p of this.particles) {
      const alpha = Math.max(0, Math.min(1, p.life / p.maxLife));
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      if (p.shape === "circle") {
        ctx.beginPath();
        ctx.arc(0, 0, p.size, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.shape === "star") {
        ctx.fillRect(-p.size / 2, -0.8, p.size, 1.6);
        ctx.fillRect(-0.8, -p.size / 2, 1.6, p.size);
      } else {
        // feather - small ellipse
        ctx.beginPath();
        ctx.ellipse(0, 0, p.size, p.size * 0.5, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }
}
