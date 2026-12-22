(() => {
  "use strict";

  const VIEW_W = 960;
  const VIEW_H = 540;
  const WORLD_W = 7680;
  const GROUND_Y = 458;
  const GRAVITY = 2200;
  const MAX_FALL = 980;

  const canvas = document.getElementById("game");
  const ctx = canvas.getContext("2d");

  const ui = {
    load: document.getElementById("load-ui"),
    loadTip: document.getElementById("load-tip"),
    title: document.getElementById("title-ui"),
    titleTip: document.getElementById("title-tip"),
    pause: document.getElementById("pause-ui"),
    over: document.getElementById("over-ui"),
    win: document.getElementById("win-ui"),
    touch: document.getElementById("touch"),
    hud: document.getElementById("hud"),
    hudHearts: document.getElementById("hud-hearts"),
    hudScore: document.getElementById("hud-score"),
    hudSnag: document.getElementById("hud-snag"),
    hudDimmie: document.getElementById("hud-dimmie"),
    hudDrink: document.getElementById("hud-drink"),
    hudChair: document.getElementById("hud-chair"),
    hudShield: document.getElementById("hud-shield"),
    pauseBtn: document.getElementById("btn-pause"),
    muteBtn: document.getElementById("btn-mute"),
    rotate: document.getElementById("rotate"),
    winTotals: document.getElementById("win-totals"),
    winScore: document.getElementById("win-score"),
  };

  const keys = Object.create(null);
  const touch = { left: false, right: false, jump: false, jumpPressed: false };
  const heldPointers = new Map();
  const params = new URLSearchParams(location.search);
  const forceTouch = params.get("touch") === "1";
  let autopilot = params.get("autopilot") === "1";
  let playAnyway = false;

  const CHARACTERS = {
    roo: { id: "roo", name: "Roo", w: 32, h: 56, speed: 292, accel: 2400, jump: -760, air: 0.92, hops: 1 },
    koala: { id: "koala", name: "Koala", w: 34, h: 48, speed: 252, accel: 2100, jump: -680, air: 1, hops: 2 },
  };

  const ITEM_SCORE = {
    snag: 100, dimmie: 80, drink: 50, chair: 150,
    lamington: 70, vegemite: 70, thong: 40, sunscreen: 60,
  };

  const CHEERS = [
    "Ripper!", "Fair dinkum!", "Strewth!", "Too easy", "She'll be right",
    "Good on ya", "Heaps good", "Sweet as", "No wukkas", "Crikey!",
    "Onya mate!", "Chuck a snag on the barbie",
  ];
  const TIPS = [
    "Tip: Don't let the bin chook nick your snag.",
    "Tip: Swoopin' season — hop over the magpie, or give it a boot.",
    "Tip: Slip, slop, slap. Sunscreen buys ya a few safe seconds.",
    "Tip: Hold hop for a bigger bounce, legend.",
    "Tip: Hot sand is a no-go. Chuck a hop over it.",
    "Tip: Camp chairs are worth a motza. Don't leave 'em behind.",
    "Tip: Bloody mozzies hang about. Stomp 'em or duck past.",
    "Tip: The Hills Hoist is just for show. The barbie is the finish.",
  ];

  let audioCtx = null;
  let muted = false;
  let musicTimer = 0;
  let selectedChar = "roo";
  let screen = "load";
  let lastTime = 0;
  let camX = 0;
  let shake = 0;
  let time = 0;
  let tipIndex = 0;
  let lastCheer = "";
  let hudCache = "";

  const state = {
    char: CHARACTERS.roo,
    player: null,
    lives: 3,
    score: 0,
    items: { snag: 0, dimmie: 0, drink: 0, chair: 0 },
    extras: 0,
    checkpoint: 90,
    invuln: 0,
    shield: 0,
    hurtFlash: 0,
    won: false,
    dead: false,
    paused: false,
    elapsed: 0,
    lastHit: "",
  };

  let platforms = [];
  let solids = [];
  let items = [];
  let hazards = [];
  let enemies = [];
  let particles = [];
  let floaters = [];
  let checkpoints = [];

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function aabb(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  }

  function foeBox(e) {
    if (e.kind === "magpie") return { x: e.x + 10, y: e.y + 8, w: e.w - 20, h: e.h - 14 };
    if (e.kind === "mozzie") return { x: e.x + 5, y: e.y + 4, w: e.w - 10, h: e.h - 8 };
    return e;
  }

  function cheer() {
    let pick = CHEERS[Math.floor(Math.random() * CHEERS.length)];
    if (pick === lastCheer) pick = CHEERS[(CHEERS.indexOf(pick) + 3) % CHEERS.length];
    lastCheer = pick;
    return pick;
  }

  function nextTip() {
    tipIndex = (tipIndex + 1) % TIPS.length;
    return TIPS[tipIndex];
  }

  function ensureAudio() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === "suspended") audioCtx.resume();
  }

  function tone(freq, dur, type, gain, slide) {
    if (muted || !audioCtx) return;
    const t0 = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    osc.type = type || "square";
    osc.frequency.setValueAtTime(freq, t0);
    if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(40, slide), t0 + dur);
    g.gain.setValueAtTime(gain || 0.05, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(audioCtx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  const sfx = {
    jump() { tone(420, 0.12, "square", 0.035, 680); },
    double() { tone(520, 0.1, "triangle", 0.04, 820); },
    land() { tone(180, 0.05, "triangle", 0.025); },
    collect() { tone(740, 0.08, "square", 0.035, 1100); },
    hurt() { tone(220, 0.16, "sawtooth", 0.04, 90); },
    stomp() { tone(300, 0.1, "square", 0.045, 140); },
    steal() { tone(260, 0.16, "triangle", 0.045, 160); },
    shield() { tone(660, 0.14, "triangle", 0.04, 990); },
    win() {
      tone(523, 0.12, "square", 0.045);
      setTimeout(() => tone(659, 0.12, "square", 0.045), 120);
      setTimeout(() => tone(784, 0.2, "square", 0.045), 240);
    },
    over() { tone(196, 0.32, "sawtooth", 0.045, 80); },
    ui() { tone(640, 0.06, "square", 0.03); },
  };

  function buildLevel() {
    platforms = [];
    solids = [];
    items = [];
    hazards = [];
    enemies = [];
    particles = [];
    floaters = [];

    const grounds = [
      [0, 1096],
      [1168, 980],
      [2216, 980],
      [3264, 840],
      [4172, 940],
      [5180, 860],
      [6108, 800],
      [6976, 704],
    ];
    grounds.forEach(([x, w]) => {
      solids.push({ x, y: GROUND_Y, w, h: VIEW_H - GROUND_Y + 40, kind: "ground" });
    });

    [
      [360, 352, 130], [640, 292, 120], [1300, 340, 140], [1560, 276, 120],
      [1780, 338, 110], [2360, 346, 150], [2620, 282, 130], [2900, 340, 120],
      [3440, 332, 140], [3700, 268, 120], [4320, 340, 150], [4600, 276, 130],
      [4860, 338, 120], [5360, 328, 150], [5640, 264, 120], [6280, 336, 150],
      [6540, 274, 130], [7120, 348, 140],
    ].forEach(([x, y, w]) => platforms.push({ x, y, w, h: 18, kind: "plat" }));

    const addItem = (type, x, y) => items.push({
      type, x, y, w: 28, h: 28, taken: false, bob: Math.random() * Math.PI * 2,
    });

    [
      ["snag", 220], ["drink", 320], ["dimmie", 480], ["snag", 780], ["chair", 940],
      ["dimmie", 1260], ["drink", 1440], ["snag", 1700], ["dimmie", 1960],
      ["snag", 2260], ["chair", 2500], ["drink", 2760], ["dimmie", 3020],
      ["snag", 3340], ["drink", 3560], ["dimmie", 3820],
      ["chair", 4240], ["snag", 4460], ["drink", 4740], ["dimmie", 4960],
      ["snag", 5260], ["drink", 5480], ["dimmie", 5740], ["chair", 5920],
      ["snag", 6200], ["drink", 6440], ["dimmie", 6680],
      ["snag", 7080], ["drink", 7240], ["dimmie", 7360],
    ].forEach(([type, x]) => addItem(type, x, GROUND_Y - 34));

    addItem("snag", 400, 316);
    addItem("drink", 680, 256);
    addItem("dimmie", 1340, 304);
    addItem("chair", 1600, 240);
    addItem("snag", 2400, 310);
    addItem("drink", 2660, 246);
    addItem("dimmie", 3480, 296);
    addItem("snag", 3740, 232);
    addItem("chair", 4360, 304);
    addItem("drink", 4640, 240);
    addItem("dimmie", 5400, 292);
    addItem("snag", 5680, 228);
    addItem("chair", 6320, 300);
    addItem("drink", 6580, 238);

    addItem("lamington", 700, GROUND_Y - 34);
    addItem("vegemite", 1880, GROUND_Y - 34);
    addItem("thong", 2680, GROUND_Y - 34);
    addItem("sunscreen", 3180, GROUND_Y - 36);
    addItem("lamington", 3900, GROUND_Y - 34);
    addItem("vegemite", 5080, GROUND_Y - 34);
    addItem("sunscreen", 5860, GROUND_Y - 36);
    addItem("thong", 6760, GROUND_Y - 34);
    addItem("lamington", 1620, 240);

    const sand = (x, w) => hazards.push({ kind: "sand", x, y: GROUND_Y - 8, w, h: 10, cool: 0 });
    sand(900, 52);
    sand(2800, 54);
    sand(4800, 52);
    sand(6480, 50);

    const sprinkler = (x) => hazards.push({
      kind: "sprinkler", x, y: GROUND_Y - 42, w: 26, h: 42, t: Math.random() * 2.2, on: false,
    });
    sprinkler(560);
    sprinkler(1900);
    sprinkler(3620);
    sprinkler(5400);
    sprinkler(6740);

    const mozzie = (x, y) => enemies.push({
      kind: "mozzie", x, y, w: 22, h: 16, baseY: y, t: Math.random() * 6, alive: true,
    });
    mozzie(1500, 286);
    mozzie(2540, 278);
    mozzie(3960, 282);
    mozzie(4980, 288);
    mozzie(6180, 280);

    const magpie = (x) => enemies.push({
      kind: "magpie", x, y: 210, w: 46, h: 30, homeX: x, homeY: 210, t: Math.random() * 4,
      mode: "perch", alive: true, swoop: 0, warned: false,
    });
    magpie(1360);
    magpie(3080);
    magpie(4520);
    magpie(6220);
    magpie(7180);

    const ibis = (x, min, max) => enemies.push({
      kind: "ibis", x, y: GROUND_Y - 42, w: 36, h: 42, min, max, dir: 1, alive: true, flee: 0, stolen: false,
    });
    ibis(2000, 1800, 2100);
    ibis(3780, 3520, 4020);
    ibis(5560, 5300, 5820);

    const ball = (x, min, max) => enemies.push({
      kind: "cricket", x, y: GROUND_Y - 18, w: 18, h: 18, min, max, dir: 1, alive: true,
    });
    ball(2420, 2280, 2680);
    ball(4680, 4500, 4920);
    ball(6320, 6160, 6520);

    checkpoints = [90, 2280, 4240, 6180];
  }

  function spawnPlayer() {
    const c = state.char;
    state.player = {
      x: state.checkpoint, y: GROUND_Y - c.h, w: c.w, h: c.h,
      vx: 0, vy: 0, onGround: true, facing: 1, coyote: 0, jumpBuf: 0,
      hops: c.hops, holdingJump: false, squash: 1, run: 0, wasGround: true,
    };
  }

  function resetRun() {
    state.char = CHARACTERS[selectedChar];
    state.lives = 3;
    state.score = 0;
    state.items = { snag: 0, dimmie: 0, drink: 0, chair: 0 };
    state.extras = 0;
    state.checkpoint = 90;
    state.invuln = 0;
    state.shield = 0;
    state.hurtFlash = 0;
    state.won = false;
    state.dead = false;
    state.paused = false;
    state.elapsed = 0;
    state.lastHit = "";
    camX = 0;
    shake = 0;
    hudCache = "";
    buildLevel();
    spawnPlayer();
  }

  function show(el, on) { el.classList.toggle("hidden", !on); }

  function wantsTouch() {
    const landscapePhone = window.innerWidth > window.innerHeight && window.innerHeight <= 520;
    return forceTouch || landscapePhone || matchMedia("(pointer: coarse)").matches || navigator.maxTouchPoints > 0;
  }

  function setScreen(next) {
    screen = next;
    show(ui.load, next === "load");
    show(ui.title, next === "title");
    show(ui.pause, next === "pause");
    show(ui.over, next === "over");
    show(ui.win, next === "win");
    const playing = next === "play" || next === "pause";
    document.body.classList.toggle("playing", next === "play");
    show(ui.hud, playing);
    show(ui.pauseBtn, next === "play");
    const touchOn = next === "play" && wantsTouch();
    show(ui.touch, touchOn);
    ui.touch.setAttribute("aria-hidden", touchOn ? "false" : "true");
    if (playing) syncHud(true);
  }

  function startGame() {
    ensureAudio();
    sfx.ui();
    resetRun();
    setScreen("play");
  }

  function goTitle() {
    state.paused = false;
    ui.titleTip.textContent = nextTip();
    setScreen("title");
  }

  function groundAt(x) {
    for (const g of solids) if (x >= g.x && x <= g.x + g.w) return g;
    return null;
  }

  function burst(x, y, color, n) {
    const count = Math.min(n, 10);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = 40 + Math.random() * 120;
      particles.push({
        x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 40,
        life: 0.32 + Math.random() * 0.25, color, r: 2 + Math.random() * 3,
      });
    }
  }

  function floater(x, y, text, color) {
    floaters.push({ x, y, text, color: color || "#fff6df", life: 0.95 });
  }

  function hurt(reason, callout) {
    if (state.invuln > 0 || state.shield > 0 || state.dead || state.won) return;
    state.lives -= 1;
    state.invuln = 1.45;
    state.hurtFlash = 0.32;
    state.lastHit = reason || "";
    shake = 7;
    sfx.hurt();
    const p = state.player;
    p.vy = -280;
    p.vx = -p.facing * 170;
    burst(p.x + p.w / 2, p.y + p.h / 2, "#d62828", 8);
    if (callout) floater(p.x, p.y - 12, callout, "#ffe08a");
    if (state.lives <= 0) {
      state.dead = true;
      sfx.over();
      setScreen("over");
    }
  }

  function pitFall() {
    if (state.dead || state.won) return;
    state.lives -= 1;
    state.lastHit = "pothole";
    sfx.hurt();
    shake = 6;
    if (state.lives <= 0) {
      state.dead = true;
      sfx.over();
      setScreen("over");
      return;
    }
    state.invuln = 1.15;
    spawnPlayer();
    camX = clamp(state.player.x - VIEW_W * 0.34, 0, WORLD_W - VIEW_W);
    floater(state.player.x, state.player.y - 8, "She'll be right", "#fff6df");
  }

  function collect(item) {
    item.taken = true;
    state.score += ITEM_SCORE[item.type] || 40;
    if (state.items[item.type] != null) state.items[item.type] += 1;
    else state.extras += 1;
    if (item.type === "sunscreen") {
      state.shield = 7;
      sfx.shield();
      floater(item.x, item.y - 10, "Slip, slop, slap!", "#ffe08a");
    } else {
      sfx.collect();
      floater(item.x, item.y - 10, cheer(), "#fff6df");
    }
    burst(item.x + 14, item.y + 14, item.type === "drink" ? "#7ec8f0" : "#f0c12e", 7);
  }

  function finishLevel() {
    if (state.won) return;
    state.won = true;
    const bonus = state.lives * 200 + Math.max(0, 800 - Math.floor(state.elapsed) * 4);
    state.score += bonus;
    sfx.win();
    ui.winTotals.innerHTML = [
      ["Snags", state.items.snag],
      ["Dimmies", state.items.dimmie],
      ["Tinnies", state.items.drink],
      ["Camp chairs", state.items.chair],
    ].map(([label, n]) => `<li>${label}<br>${n}</li>`).join("");
    ui.winScore.textContent = "Score " + state.score + " · extras " + state.extras + " · lives left " + state.lives;
    setScreen("win");
  }

  function syncHud(force) {
    const key = [state.lives, state.score, state.items.snag, state.items.dimmie, state.items.drink, state.items.chair, state.shield > 0 ? 1 : 0].join("|");
    if (!force && key === hudCache) return;
    hudCache = key;
    ui.hudHearts.innerHTML = [0, 1, 2].map((i) => `<span class="${i < state.lives ? "" : "off"}"></span>`).join("");
    ui.hudScore.textContent = "Score " + state.score;
    ui.hudSnag.textContent = String(state.items.snag);
    ui.hudDimmie.textContent = String(state.items.dimmie);
    ui.hudDrink.textContent = String(state.items.drink);
    ui.hudChair.textContent = String(state.items.chair);
    show(ui.hudShield, state.shield > 0);
  }

  function inputState() {
    return {
      left: keys.ArrowLeft || keys.KeyA || touch.left,
      right: keys.ArrowRight || keys.KeyD || touch.right,
      jumpHeld: keys.Space || keys.ArrowUp || keys.KeyW || touch.jump,
    };
  }

  function runAutopilot() {
    if (!autopilot || screen !== "play" || !state.player) return;
    const p = state.player;
    touch.left = false;
    touch.right = true;
    const foot = p.x + p.w * 0.72;
    const gapSoon = !groundAt(foot + 28) || !groundAt(foot + 74);
    let danger = false;
    for (const h of hazards) {
      if (h.kind === "sand" && h.x < foot + 58 && h.x + h.w > foot - 2) danger = true;
      if (h.kind === "sprinkler" && h.on && h.x < foot + 84 && h.x + h.w > foot - 8) danger = true;
    }
    for (const e of enemies) {
      if (!e.alive) continue;
      const close = e.x < foot + 100 && e.x + e.w > foot - 12;
      if (!close) continue;
      if (e.kind === "magpie" && (e.mode === "swoop" || e.mode === "warn") && Math.abs(e.x - p.x) < 120) danger = true;
      else if (e.kind === "cricket" && Math.abs(e.x - p.x) < 70) danger = true;
      else if (e.kind !== "magpie" && e.kind !== "cricket" && e.y > p.y + p.h - 18 && e.y < p.y + p.h + 8) danger = true;
    }
    const needJump = (gapSoon || danger) && (p.onGround || p.coyote > 0 || (state.char.id === "koala" && !p.onGround && p.vy > 60 && p.hops > 0));
    if (needJump) {
      if (!touch.jump) touch.jumpPressed = true;
      touch.jump = true;
    } else if (!p.onGround && p.vy < -40) {
      touch.jump = true;
    } else {
      touch.jump = false;
    }
  }

  function updatePlayer(dt) {
    const p = state.player;
    const c = state.char;
    const input = inputState();
    let move = 0;
    if (input.left) move -= 1;
    if (input.right) move += 1;
    if (move !== 0) p.facing = move;

    const target = move * c.speed;
    const accel = p.onGround ? c.accel : c.accel * c.air;
    if (p.vx < target) p.vx = Math.min(target, p.vx + accel * dt);
    else if (p.vx > target) p.vx = Math.max(target, p.vx - accel * dt);
    if (move === 0 && p.onGround) {
      const fr = 2800 * dt;
      if (Math.abs(p.vx) <= fr) p.vx = 0;
      else p.vx -= Math.sign(p.vx) * fr;
    }

    if (touch.jumpPressed || keys._jumpPressed) {
      p.jumpBuf = 0.14;
      touch.jumpPressed = false;
      keys._jumpPressed = false;
    }
    p.jumpBuf = Math.max(0, p.jumpBuf - dt);
    p.coyote = p.onGround ? 0.11 : Math.max(0, p.coyote - dt);

    const canGroundJump = p.coyote > 0;
    const canAirJump = c.hops > 1 && p.hops > 0 && !p.onGround && p.coyote <= 0;
    if (p.jumpBuf > 0 && (canGroundJump || canAirJump)) {
      const air = !canGroundJump;
      p.vy = air ? c.jump * 0.86 : c.jump;
      p.onGround = false;
      p.coyote = 0;
      p.jumpBuf = 0;
      p.hops = air ? p.hops - 1 : c.hops - 1;
      p.holdingJump = true;
      p.squash = 1.16;
      if (air) sfx.double();
      else sfx.jump();
    }

    if (!input.jumpHeld && p.holdingJump && p.vy < -170) {
      p.vy = -170;
      p.holdingJump = false;
    }
    if (!input.jumpHeld) p.holdingJump = false;

    p.vy = Math.min(MAX_FALL, p.vy + GRAVITY * dt);
    const prevBottom = p.y + p.h;
    p.x = clamp(p.x + p.vx * dt, 0, WORLD_W - p.w);
    p.y += p.vy * dt;
    p.onGround = false;

    for (const g of solids) {
      if (p.x + p.w > g.x && p.x < g.x + g.w && p.y + p.h > g.y && p.y < g.y + g.h) {
        if (p.vy >= 0 && prevBottom <= g.y + 14) {
          p.y = g.y - p.h;
          p.vy = 0;
          p.onGround = true;
        }
      }
    }
    for (const plat of platforms) {
      if (p.vy >= 0 && prevBottom <= plat.y + 8 && p.y + p.h >= plat.y && p.x + p.w > plat.x + 4 && p.x < plat.x + plat.w - 4) {
        p.y = plat.y - p.h;
        p.vy = 0;
        p.onGround = true;
      }
    }

    if (p.onGround) {
      p.hops = c.hops;
      if (!p.wasGround) {
        p.squash = 0.8;
        sfx.land();
      }
      p.run += Math.abs(p.vx) * dt * 0.045;
    } else {
      p.run += dt * 4;
    }
    p.wasGround = p.onGround;
    p.squash = lerp(p.squash, 1, 1 - Math.pow(0.001, dt));

    if (p.y > VIEW_H + 30) pitFall();
    for (const cp of checkpoints) if (p.x > cp) state.checkpoint = cp;
  }

  function updateWorld(dt) {
    const p = state.player;
    state.elapsed += dt;
    state.invuln = Math.max(0, state.invuln - dt);
    state.shield = Math.max(0, state.shield - dt);
    state.hurtFlash = Math.max(0, state.hurtFlash - dt);
    shake = Math.max(0, shake - dt * 18);

    for (const item of items) {
      if (item.taken) continue;
      item.bob += dt * 4;
      const box = { x: item.x, y: item.y + Math.sin(item.bob) * 3, w: item.w, h: item.h };
      if (aabb(p, box)) collect(item);
    }

    for (const h of hazards) {
      if (h.kind === "sprinkler") {
        h.t += dt;
        const cycle = h.t % 2.6;
        h.on = cycle > 1.35 && cycle < 2.15;
        if (h.on) {
          const spray = { x: h.x - 4, y: h.y, w: h.w + 8, h: h.h };
          if (aabb(p, spray)) hurt("sprinkler", "Oi, the sprinkler!");
        }
      } else if (h.kind === "sand") {
        h.cool = Math.max(0, h.cool - dt);
        if (h.cool <= 0 && p.onGround && p.x + p.w > h.x && p.x < h.x + h.w && Math.abs(p.y + p.h - GROUND_Y) < 3) {
          h.cool = 1;
          hurt("sand", "Hot sand, mate!");
          if (!state.dead) p.vy = -340;
        }
      }
    }

    for (const e of enemies) {
      if (!e.alive) continue;
      if (e.kind === "mozzie") {
        e.t += dt;
        e.y = e.baseY + Math.sin(e.t * 2.6) * 12;
        e.x += Math.sin(e.t * 1.2) * 14 * dt;
      } else if (e.kind === "ibis") {
        if (e.flee > 0) {
          e.flee -= dt;
          e.x += e.dir * 140 * dt;
        } else {
          e.x += e.dir * 42 * dt;
          if (e.x < e.min) { e.x = e.min; e.dir = 1; }
          if (e.x > e.max) { e.x = e.max; e.dir = -1; }
        }
        e.y = GROUND_Y - e.h;
      } else if (e.kind === "cricket") {
        e.x += e.dir * 78 * dt;
        if (e.x < e.min) { e.x = e.min; e.dir = 1; }
        if (e.x > e.max) { e.x = e.max; e.dir = -1; }
        e.y = GROUND_Y - e.h;
      } else if (e.kind === "magpie") {
        e.t += dt;
        const dx = (p.x + p.w / 2) - (e.x + e.w / 2);
        if (e.mode === "perch") {
          e.x = e.homeX + Math.sin(e.t * 1.2) * 22;
          e.y = e.homeY + Math.sin(e.t * 2) * 6;
          if (Math.abs(dx) < 230 && Math.abs(dx) > 36) {
            e.mode = "warn";
            e.swoop = 0;
            if (!e.warned) {
              e.warned = true;
              floater(e.x, e.y - 8, "Swoopin' season!", "#ffe08a");
            }
          }
        } else if (e.mode === "warn") {
          e.swoop += dt;
          e.y = e.homeY + Math.sin(e.swoop * 18) * 4;
          if (e.swoop > 0.45) {
            e.mode = "swoop";
            e.swoop = 0;
          }
        } else if (e.mode === "swoop") {
          e.swoop += dt;
          const dir = p.x >= e.x ? 1 : -1;
          e.x += dir * 150 * dt;
          e.y += ((GROUND_Y - 34) - e.y) * Math.min(1, dt * 8);
          if (e.swoop > 1.15) e.mode = "rise";
        } else {
          e.y -= 150 * dt;
          e.x += (e.homeX - e.x) * Math.min(1, dt * 1.8);
          if (e.y <= e.homeY) {
            e.y = e.homeY;
            e.mode = "perch";
            e.warned = false;
          }
        }
      }

      if (!aabb(p, e)) continue;
      const stomping = p.vy > 40 && (p.y + p.h) <= e.y + e.h * 0.72;
      if (stomping && e.kind !== "ibis") {
        e.alive = false;
        p.vy = state.char.id === "roo" ? -430 : -370;
        state.score += 50;
        sfx.stomp();
        burst(e.x + e.w / 2, e.y, "#ffffff", 8);
        floater(e.x, e.y - 8, cheer(), "#fff6df");
      } else if (e.kind === "ibis") {
        if (stomping) {
          e.flee = 1.2;
          e.dir = p.x < e.x ? 1 : -1;
          p.vy = -340;
          state.score += 40;
          sfx.stomp();
          floater(e.x, e.y - 8, "Rack off, bin chook!", "#fff6df");
        } else if (e.flee <= 0 && state.items.snag > 0) {
          state.items.snag -= 1;
          state.score = Math.max(0, state.score - 40);
          e.flee = 1.5;
          e.dir = p.x < e.x ? 1 : -1;
          e.stolen = true;
          sfx.steal();
          floater(p.x, p.y - 12, "Oi! Me snag!", "#ffd36a");
          state.invuln = Math.max(state.invuln, 0.7);
        } else if (e.flee <= 0) {
          hurt("ibis", "Bin chicken about!");
        }
      } else if (e.kind === "mozzie") {
        if (aabb(p, foeBox(e))) hurt("mozzie", "Bloody mozzies!");
      } else if (e.kind === "magpie") {
        if (aabb(p, foeBox(e))) hurt("magpie", "Swoopin' season!");
      } else if (e.kind === "cricket") {
        hurt("cricket", "Howzat!");
      }
    }

    if (p.x > 7420 && p.onGround) finishLevel();

    for (const pt of particles) {
      pt.life -= dt;
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vy += 420 * dt;
    }
    particles = particles.filter((pt) => pt.life > 0);
    for (const f of floaters) {
      f.life -= dt;
      f.y -= 26 * dt;
    }
    floaters = floaters.filter((f) => f.life > 0);

    const targetCam = clamp(p.x - VIEW_W * 0.34, 0, WORLD_W - VIEW_W);
    camX = lerp(camX, targetCam, 1 - Math.pow(0.0008, dt));
    syncHud(false);
  }

  function update(dt) {
    time += dt;
    if (screen === "title" || screen === "over" || screen === "win" || screen === "load") {
      camX = (Math.sin(time * 0.12) * 0.5 + 0.5) * 120;
      return;
    }
    if (screen !== "play" || state.paused) return;
    runAutopilot();
    updatePlayer(dt);
    if (screen === "play") updateWorld(dt);

    if (!muted && audioCtx) {
      musicTimer -= dt;
      if (musicTimer <= 0) {
        musicTimer = 0.46;
        const notes = [392, 494, 587, 494, 440, 523, 659, 523];
        tone(notes[Math.floor(time / 0.46) % notes.length], 0.14, "triangle", 0.01);
      }
    }
  }

  function roundRect(x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  function drawStar(x, y, r, points) {
    ctx.beginPath();
    for (let i = 0; i < points * 2; i++) {
      const rad = i % 2 === 0 ? r : r * 0.45;
      const a = -Math.PI / 2 + (i * Math.PI) / points;
      const px = x + Math.cos(a) * rad;
      const py = y + Math.sin(a) * rad;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
  }

  function drawFlag(x, y, w, h) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.fillStyle = "#012169";
    ctx.fillRect(x, y, w, h);
    const cw = w * 0.48;
    const ch = h * 0.52;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(x, y, cw, ch);
    ctx.fillStyle = "#c8102e";
    ctx.fillRect(x + cw * 0.4, y, cw * 0.2, ch);
    ctx.fillRect(x, y + ch * 0.38, cw, ch * 0.24);
    ctx.fillStyle = "#012169";
    ctx.fillRect(x + cw * 0.46, y, cw * 0.08, ch);
    ctx.fillRect(x, y + ch * 0.44, cw, ch * 0.12);
    ctx.fillStyle = "#ffffff";
    drawStar(x + w * 0.24, y + h * 0.76, h * 0.16, 7);
    [[0.68, 0.28, 0.07], [0.82, 0.46, 0.055], [0.7, 0.62, 0.06], [0.58, 0.48, 0.045], [0.76, 0.74, 0.035]]
      .forEach(([sx, sy, sr]) => drawStar(x + w * sx, y + h * sy, h * sr, 7));
    ctx.restore();
  }

  function drawWattle(x, y, s) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(s, s);
    ctx.strokeStyle = "#3f7a32";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, 28);
    ctx.quadraticCurveTo(6, 8, 2, -8);
    ctx.stroke();
    ctx.fillStyle = "#f0c12e";
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(Math.cos(a) * 8, -10 + Math.sin(a) * 7, 5.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = "#ffe27a";
    ctx.beginPath();
    ctx.arc(0, -10, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawGum(x, y, s) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(s, s);
    ctx.fillStyle = "#e7d3b0";
    ctx.fillRect(-7, -70, 14, 74);
    ctx.fillStyle = "#6f9a62";
    [[-28, -78, 26], [8, -92, 30], [30, -70, 22], [-8, -108, 24], [18, -58, 18]].forEach(([bx, by, r]) => {
      ctx.beginPath();
      ctx.ellipse(bx, by, r, r * 0.72, -0.4, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.restore();
  }

  function drawBunting(scroll, y) {
    const span = 78;
    const start = -((scroll * 0.35) % span) - span;
    ctx.strokeStyle = "#f4efe4";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(VIEW_W, y + 8);
    ctx.stroke();
    for (let x = start, i = 0; x < VIEW_W + span; x += span, i++) {
      const yy = y + (x / VIEW_W) * 8;
      ctx.save();
      ctx.translate(x, yy);
      if (i % 2 === 0) drawFlag(0, 0, 34, 22);
      else {
        ctx.fillStyle = i % 4 === 1 ? "#d62828" : "#f0c12e";
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(28, 4);
        ctx.lineTo(12, 26);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }
  }

  function drawBackground() {
    const sky = ctx.createLinearGradient(0, 0, 0, VIEW_H);
    sky.addColorStop(0, "#4eb4ea");
    sky.addColorStop(0.55, "#9fd4f2");
    sky.addColorStop(0.78, "#f3c27a");
    sky.addColorStop(1, "#f0a15a");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);

    const sunX = 760 - camX * 0.04;
    const sunY = 392;
    const glow = ctx.createRadialGradient(sunX, sunY, 10, sunX, sunY, 120);
    glow.addColorStop(0, "rgba(255, 236, 170, 0.95)");
    glow.addColorStop(1, "rgba(255, 180, 80, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(sunX, sunY, 120, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#ffe08a";
    ctx.beginPath();
    ctx.arc(sunX, sunY, 28, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "rgba(92, 52, 28, 0.38)";
    ctx.beginPath();
    ctx.ellipse(sunX - 78, sunY + 16, 18, 8, -0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(sunX - 70, sunY - 2, 6, 16);
    ctx.beginPath();
    ctx.moveTo(sunX - 92, sunY + 14);
    ctx.quadraticCurveTo(sunX - 118, sunY + 8, sunX - 124, sunY + 20);
    ctx.quadraticCurveTo(sunX - 104, sunY + 18, sunX - 90, sunY + 18);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(sunX - 64, sunY - 8, 4, 10, 0.2, 0, Math.PI * 2);
    ctx.ellipse(sunX - 56, sunY - 8, 4, 10, -0.1, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#7ea36a";
    ctx.beginPath();
    ctx.moveTo(0, 430);
    for (let x = 0; x <= VIEW_W; x += 40) {
      ctx.lineTo(x, 400 + Math.sin((x + camX * 0.12) * 0.01) * 16);
    }
    ctx.lineTo(VIEW_W, VIEW_H);
    ctx.lineTo(0, VIEW_H);
    ctx.fill();

    for (let i = 0; i < 12; i++) {
      const x = ((i * 240 - camX * 0.28) % (VIEW_W + 240)) - 80;
      drawGum(x, 430, 0.85 + (i % 3) * 0.08);
    }
    ctx.fillStyle = "#8fbf62";
    ctx.fillRect(0, 448, VIEW_W, VIEW_H - 448);
  }

  function drawFence(x, y, w) {
    ctx.fillStyle = "#f4efe6";
    ctx.fillRect(x, y, w, 8);
    ctx.fillRect(x, y + 16, w, 7);
    for (let px = x; px < x + w; px += 28) {
      ctx.fillRect(px, y - 8, 8, 36);
      ctx.beginPath();
      ctx.moveTo(px, y - 8);
      ctx.lineTo(px + 4, y - 16);
      ctx.lineTo(px + 8, y - 8);
      ctx.fill();
    }
  }

  function drawHillsHoist(x, y) {
    ctx.strokeStyle = "#d9dde3";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x, y - 78);
    ctx.moveTo(x - 36, y - 62);
    ctx.lineTo(x + 36, y - 62);
    ctx.moveTo(x, y - 78);
    ctx.lineTo(x - 36, y - 62);
    ctx.moveTo(x, y - 78);
    ctx.lineTo(x + 36, y - 62);
    ctx.stroke();
    drawFlag(x - 16, y - 58, 22, 14);
  }

  function drawDunny(x, y) {
    ctx.fillStyle = "#efe6d2";
    ctx.fillRect(x, y - 62, 42, 62);
    ctx.fillStyle = "#c4533a";
    ctx.beginPath();
    ctx.moveTo(x - 4, y - 62);
    ctx.lineTo(x + 21, y - 82);
    ctx.lineTo(x + 46, y - 62);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#8a5a32";
    ctx.fillRect(x + 14, y - 36, 14, 36);
    ctx.fillStyle = "#0b2f6b";
    ctx.font = "700 9px Fredoka, sans-serif";
    ctx.fillText("DUNNY", x + 4, y - 46);
  }

  function drawWorldDecor() {
    for (let i = 0; i < 10; i++) {
      const x = i * 780 - camX * 0.55;
      if (x < -200 || x > VIEW_W + 80) continue;
      ctx.fillStyle = i % 2 ? "#f3e2c4" : "#efe6d4";
      ctx.fillRect(x, 300, 150, 120);
      ctx.fillStyle = "#c4533a";
      ctx.beginPath();
      ctx.moveTo(x - 10, 304);
      ctx.lineTo(x + 75, 258);
      ctx.lineTo(x + 160, 304);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "#7ec8f0";
      ctx.fillRect(x + 22, 328, 28, 24);
      ctx.fillRect(x + 96, 328, 28, 24);
      ctx.fillStyle = "#8a5a32";
      ctx.fillRect(x + 62, 360, 26, 60);
    }

    for (let i = 0; i < 16; i++) {
      const x = i * 460 - camX * 0.72;
      if (x < -80 || x > VIEW_W + 40) continue;
      drawFence(x, 404, 150);
      drawWattle(x + 180, 430, 0.9);
    }

    const hoistX = 700 - camX * 0.72;
    if (hoistX > -80 && hoistX < VIEW_W + 40) drawHillsHoist(hoistX, GROUND_Y);

    const dunnyX = 2480 - camX;
    if (dunnyX > -60 && dunnyX < VIEW_W + 20) drawDunny(dunnyX, GROUND_Y);
    const dunny2 = 5600 - camX;
    if (dunny2 > -60 && dunny2 < VIEW_W + 20) drawDunny(dunny2, GROUND_Y);
  }

  function drawGround() {
    for (const g of solids) {
      const x = g.x - camX;
      if (x + g.w < -20 || x > VIEW_W + 20) continue;
      ctx.fillStyle = "#6aaa45";
      ctx.fillRect(x, GROUND_Y, g.w, 18);
      ctx.fillStyle = "#c9843a";
      ctx.fillRect(x, GROUND_Y + 16, g.w, VIEW_H - GROUND_Y);
      ctx.strokeStyle = "#3f8a32";
      ctx.lineWidth = 2;
      for (let px = g.x + 10; px < g.x + g.w; px += 24) {
        const sx = px - camX;
        ctx.beginPath();
        ctx.moveTo(sx, GROUND_Y + 2);
        ctx.lineTo(sx - 3, GROUND_Y - 8);
        ctx.moveTo(sx, GROUND_Y + 2);
        ctx.lineTo(sx + 4, GROUND_Y - 7);
        ctx.stroke();
      }
    }
    for (let i = 0; i < solids.length - 1; i++) {
      const a = solids[i];
      const b = solids[i + 1];
      const gapX = a.x + a.w - camX;
      const gapW = b.x - (a.x + a.w);
      ctx.fillStyle = "#5a4636";
      ctx.fillRect(gapX, GROUND_Y + 8, gapW, VIEW_H);
      ctx.fillStyle = "#3d2d22";
      ctx.beginPath();
      ctx.ellipse(gapX + gapW / 2, GROUND_Y + 18, gapW / 2, 10, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawPlatforms() {
    for (const p of platforms) {
      const x = p.x - camX;
      if (x + p.w < -10 || x > VIEW_W + 10) continue;
      ctx.fillStyle = "#c9843a";
      roundRect(x, p.y, p.w, p.h, 6);
      ctx.fill();
      ctx.fillStyle = "#f0c12e";
      ctx.fillRect(x + 6, p.y + 4, p.w - 12, 4);
      ctx.fillStyle = "#8a5a32";
      ctx.fillRect(x + 10, p.y + p.h, 8, 16);
      ctx.fillRect(x + p.w - 18, p.y + p.h, 8, 16);
    }
  }

  function drawSnag(x, y) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-0.3);
    ctx.fillStyle = "#c4622d";
    roundRect(-14, -6, 28, 12, 6);
    ctx.fill();
    ctx.strokeStyle = "#7a3418";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-8, -3); ctx.lineTo(-4, 3);
    ctx.moveTo(0, -3); ctx.lineTo(4, 3);
    ctx.moveTo(8, -3); ctx.lineTo(11, 2);
    ctx.stroke();
    ctx.restore();
  }

  function drawDimmie(x, y) {
    ctx.fillStyle = "#f3e0b5";
    ctx.beginPath();
    ctx.ellipse(x, y + 2, 12, 9, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#d7b57a";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(x - 6, y - 2);
    ctx.quadraticCurveTo(x, y - 8, x + 6, y - 2);
    ctx.stroke();
  }

  function drawDrink(x, y) {
    ctx.fillStyle = "#d9e2ea";
    roundRect(x - 8, y - 12, 16, 24, 3);
    ctx.fill();
    ctx.fillStyle = "#d62828";
    ctx.fillRect(x - 8, y - 4, 16, 6);
    ctx.fillStyle = "#1450b8";
    ctx.fillRect(x - 8, y + 2, 16, 4);
    ctx.fillStyle = "#f4f7fb";
    ctx.fillRect(x - 6, y - 10, 4, 18);
  }

  function drawChair(x, y) {
    ctx.strokeStyle = "#1d4f9c";
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(x - 8, y + 10);
    ctx.lineTo(x - 4, y - 2);
    ctx.lineTo(x + 8, y + 2);
    ctx.lineTo(x + 6, y + 10);
    ctx.moveTo(x - 4, y - 2);
    ctx.lineTo(x - 2, y - 12);
    ctx.lineTo(x + 8, y - 8);
    ctx.stroke();
    ctx.fillStyle = "#d62828";
    ctx.fillRect(x - 5, y - 2, 12, 5);
  }

  function drawLamington(x, y) {
    ctx.fillStyle = "#5a3218";
    roundRect(x - 10, y - 9, 20, 18, 3);
    ctx.fill();
    ctx.fillStyle = "#f4efe6";
    for (let i = 0; i < 8; i++) ctx.fillRect(x - 8 + (i % 4) * 4, y - 7 + Math.floor(i / 4) * 8, 2, 2);
  }

  function drawVegemite(x, y) {
    ctx.fillStyle = "#f0c12e";
    roundRect(x - 9, y - 11, 18, 22, 3);
    ctx.fill();
    ctx.fillStyle = "#d62828";
    ctx.fillRect(x - 9, y - 4, 18, 8);
    ctx.fillStyle = "#0b2f6b";
    ctx.font = "700 7px Fredoka, sans-serif";
    ctx.fillText("YUM", x - 8, y + 2);
  }

  function drawThong(x, y) {
    ctx.strokeStyle = "#1450b8";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(x - 5, y + 2, 6, 9, -0.2, 0, Math.PI * 2);
    ctx.ellipse(x + 6, y + 2, 6, 9, 0.2, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#d62828";
    ctx.beginPath();
    ctx.ellipse(x - 5, y + 3, 4, 6, -0.2, 0, Math.PI * 2);
    ctx.ellipse(x + 6, y + 3, 4, 6, 0.2, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawSunscreen(x, y) {
    ctx.fillStyle = "#f0c12e";
    roundRect(x - 7, y - 12, 14, 22, 4);
    ctx.fill();
    ctx.fillStyle = "#d62828";
    ctx.fillRect(x - 7, y - 4, 14, 6);
    ctx.fillStyle = "#fff6df";
    ctx.fillRect(x - 3, y - 16, 6, 5);
  }

  function drawItems() {
    for (const item of items) {
      if (item.taken) continue;
      const x = item.x + 14 - camX;
      const y = item.y + 14 + Math.sin(item.bob) * 3;
      if (x < -30 || x > VIEW_W + 30) continue;
      ctx.fillStyle = "rgba(255,255,255,0.32)";
      ctx.beginPath();
      ctx.arc(x, y, 16, 0, Math.PI * 2);
      ctx.fill();
      if (item.type === "snag") drawSnag(x, y);
      else if (item.type === "dimmie") drawDimmie(x, y);
      else if (item.type === "drink") drawDrink(x, y);
      else if (item.type === "chair") drawChair(x, y);
      else if (item.type === "lamington") drawLamington(x, y);
      else if (item.type === "vegemite") drawVegemite(x, y);
      else if (item.type === "thong") drawThong(x, y);
      else drawSunscreen(x, y);
    }
  }

  function drawHazards() {
    for (const h of hazards) {
      const x = h.x - camX;
      if (x < -40 || x > VIEW_W + 40) continue;
      if (h.kind === "sand") {
        ctx.fillStyle = "#f0c36a";
        ctx.beginPath();
        ctx.ellipse(x + h.w / 2, GROUND_Y + 2, h.w / 2, 8, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#b4531d";
        ctx.font = "800 12px Nunito, sans-serif";
        ctx.fillText("HOT", x + h.w / 2 - 12, GROUND_Y - 8);
      } else {
        ctx.fillStyle = "#8d99a6";
        ctx.fillRect(x + 9, GROUND_Y - 16, 8, 16);
        ctx.fillStyle = h.on ? "#d62828" : "#7d8b99";
        ctx.beginPath();
        ctx.arc(x + 13, GROUND_Y - 18, 7, 0, Math.PI * 2);
        ctx.fill();
        if (h.on) {
          ctx.strokeStyle = "rgba(180, 220, 255, 0.9)";
          ctx.lineWidth = 2;
          for (let i = 0; i < 5; i++) {
            const a = -Math.PI * 0.85 + i * 0.28;
            ctx.beginPath();
            ctx.moveTo(x + 13, GROUND_Y - 18);
            ctx.lineTo(x + 13 + Math.cos(a) * 28, GROUND_Y - 18 + Math.sin(a) * 30);
            ctx.stroke();
          }
        }
      }
    }
  }

  function drawMozzie(e) {
    const x = e.x - camX + e.w / 2;
    const y = e.y + e.h / 2;
    ctx.fillStyle = "#2b2b2b";
    ctx.beginPath();
    ctx.ellipse(x, y, 7, 4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.75)";
    ctx.lineWidth = 1.5;
    const flap = Math.sin(time * 28) * 5;
    ctx.beginPath();
    ctx.moveTo(x - 2, y);
    ctx.lineTo(x - 10, y - 6 - flap);
    ctx.moveTo(x + 2, y);
    ctx.lineTo(x + 10, y - 6 + flap);
    ctx.stroke();
  }

  function drawMagpie(e) {
    const x = e.x - camX;
    const y = e.y;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(1.28, 1.28);
    ctx.fillStyle = "#1a1a1a";
    ctx.beginPath();
    ctx.ellipse(18, 14, 16, 10, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#f4f4f4";
    ctx.beginPath();
    ctx.ellipse(16, 16, 8, 6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#1a1a1a";
    ctx.beginPath();
    ctx.arc(30, 10, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#f0c12e";
    ctx.beginPath();
    ctx.moveTo(34, 10);
    ctx.lineTo(44, 12);
    ctx.lineTo(34, 14);
    ctx.fill();
    if (e.mode === "warn" || e.mode === "swoop") {
      ctx.fillStyle = "#d62828";
      ctx.font = "800 12px Fredoka, sans-serif";
      ctx.fillText("!", 16, -4);
    }
    ctx.restore();
  }

  function drawIbis(e) {
    const x = e.x - camX;
    const y = e.y;
    ctx.fillStyle = "#f7f7f4";
    ctx.beginPath();
    ctx.ellipse(x + 16, y + 24, 14, 12, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#222";
    ctx.beginPath();
    ctx.ellipse(x + 8, y + 26, 6, 8, 0.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#f7f7f4";
    ctx.beginPath();
    ctx.arc(x + 26, y + 14, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#222";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x + 30, y + 16);
    ctx.quadraticCurveTo(x + 42, y + 24, x + 36, y + 32);
    ctx.stroke();
    ctx.strokeStyle = "#d9a15a";
    ctx.beginPath();
    ctx.moveTo(x + 12, y + 34);
    ctx.lineTo(x + 10, y + 42);
    ctx.moveTo(x + 20, y + 34);
    ctx.lineTo(x + 22, y + 42);
    ctx.stroke();
    if (e.stolen) drawSnag(x + 40, y + 30);
  }

  function drawCricket(e) {
    const x = e.x - camX + 9;
    const y = e.y + 9;
    ctx.fillStyle = "#c0392b";
    ctx.beginPath();
    ctx.arc(x, y, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#f4efe6";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(x, y, 6, -0.8, 0.8);
    ctx.stroke();
  }

  function drawEnemies() {
    for (const e of enemies) {
      if (!e.alive) continue;
      const x = e.x - camX;
      if (x < -50 || x > VIEW_W + 50) continue;
      if (e.kind === "mozzie") drawMozzie(e);
      else if (e.kind === "magpie") drawMagpie(e);
      else if (e.kind === "cricket") drawCricket(e);
      else drawIbis(e);
    }
  }

  function drawShades(x, y, s) {
    ctx.fillStyle = "#0b2f6b";
    roundRect(x - 12 * s, y - 4 * s, 11 * s, 8 * s, 2);
    ctx.fill();
    roundRect(x + 1 * s, y - 4 * s, 11 * s, 8 * s, 2);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(x - 9 * s, y - 2 * s, 2.2 * s, 2.2 * s);
    ctx.fillRect(x + 4 * s, y - 2 * s, 2.2 * s, 2.2 * s);
  }

  function drawRoo(p) {
    const x = p.x - camX + p.w / 2;
    const y = p.y + p.h;
    const face = p.facing || 1;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(face * 1.08, (p.squash || 1) * 1.08);

    ctx.fillStyle = "rgba(40, 30, 20, 0.18)";
    ctx.beginPath();
    ctx.ellipse(0, 2, 18, 4, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#c67a34";
    ctx.beginPath();
    ctx.moveTo(-6, -16);
    ctx.quadraticCurveTo(-38, -6, -46, -24);
    ctx.quadraticCurveTo(-28, -18, -8, -28);
    ctx.closePath();
    ctx.fill();

    const stride = p.onGround ? Math.sin(p.run) * 4 : 5;
    ctx.fillStyle = "#b56a2c";
    roundRect(-13, -18, 10, 18 + stride * 0.15, 4);
    ctx.fill();
    roundRect(3, -18, 10, 18 - stride * 0.15, 4);
    ctx.fill();
    ctx.fillStyle = "#8a4e22";
    roundRect(-16, -4, 16, 5, 2);
    ctx.fill();
    roundRect(2, -4, 16, 5, 2);
    ctx.fill();

    ctx.fillStyle = "#e09a4a";
    ctx.beginPath();
    ctx.ellipse(1, -32, 16, 20, -0.08, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#f6d7ad";
    ctx.beginPath();
    ctx.ellipse(3, -28, 8, 12, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#e09a4a";
    ctx.beginPath();
    ctx.ellipse(12, -34, 5, 10, 0.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#e09a4a";
    ctx.beginPath();
    ctx.ellipse(10, -54, 13, 12, 0.05, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#f3c9a2";
    ctx.beginPath();
    ctx.ellipse(20, -51, 7, 5, 0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#3b2a22";
    ctx.beginPath();
    ctx.arc(24, -51, 2.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#e09a4a";
    ctx.beginPath();
    ctx.ellipse(3, -72, 4.5, 14, -0.25, 0, Math.PI * 2);
    ctx.ellipse(14, -73, 4.5, 15, 0.18, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#f0b7a4";
    ctx.beginPath();
    ctx.ellipse(3, -72, 2.2, 9, -0.25, 0, Math.PI * 2);
    ctx.ellipse(14, -73, 2.2, 9, 0.18, 0, Math.PI * 2);
    ctx.fill();

    drawShades(10, -55, 1.05);

    ctx.fillStyle = "#1450b8";
    ctx.beginPath();
    ctx.moveTo(-1, -42);
    ctx.lineTo(18, -42);
    ctx.lineTo(9, -28);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    drawStar(9, -37, 2.4, 5);

    if (state.shield > 0 && p === state.player) {
      ctx.strokeStyle = "rgba(240, 193, 46, 0.9)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(2, -34, 24, 36, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawKoala(p) {
    const x = p.x - camX + p.w / 2;
    const y = p.y + p.h;
    const face = p.facing || 1;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(face * 1.08, (p.squash || 1) * 1.08);

    ctx.fillStyle = "rgba(40, 30, 20, 0.18)";
    ctx.beginPath();
    ctx.ellipse(0, 2, 17, 4, 0, 0, Math.PI * 2);
    ctx.fill();

    const step = p.onGround ? Math.sin(p.run) * 3 : 0;
    ctx.fillStyle = "#8d9098";
    roundRect(-13, -13, 10, 13 + step, 4);
    ctx.fill();
    roundRect(3, -13, 10, 13 - step, 4);
    ctx.fill();

    ctx.fillStyle = "#9aa0a8";
    ctx.beginPath();
    ctx.ellipse(0, -26, 17, 16, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#d5d8de";
    ctx.beginPath();
    ctx.ellipse(1, -22, 9, 9, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#9aa0a8";
    ctx.beginPath();
    ctx.arc(-15, -42, 11, 0, Math.PI * 2);
    ctx.arc(15, -42, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#f0c2c8";
    ctx.beginPath();
    ctx.arc(-15, -42, 6, 0, Math.PI * 2);
    ctx.arc(15, -42, 6, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#a7adb6";
    ctx.beginPath();
    ctx.arc(0, -38, 15, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#2c2c2c";
    ctx.beginPath();
    ctx.ellipse(0, -34, 5.5, 4.2, 0, 0, Math.PI * 2);
    ctx.fill();

    drawShades(0, -40, 1.08);

    ctx.fillStyle = "#c4a46a";
    ctx.beginPath();
    ctx.ellipse(0, -50, 17, 5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#d7b57a";
    roundRect(-11, -63, 22, 14, 4);
    ctx.fill();
    ctx.strokeStyle = "#8a6a32";
    ctx.lineWidth = 1.2;
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath();
      ctx.moveTo(i * 5, -50);
      ctx.lineTo(i * 6, -41);
      ctx.stroke();
      ctx.fillStyle = "#b08948";
      ctx.fillRect(i * 6 - 1.5, -41, 3, 5);
    }

    if (state.shield > 0 && p === state.player) {
      ctx.strokeStyle = "rgba(240, 193, 46, 0.9)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(0, -30, 24, 34, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawPlayer() {
    const p = state.player;
    if (!p) return;
    if (state.invuln > 0 && Math.floor(time * 16) % 2 === 0) return;
    if (state.char.id === "koala") drawKoala(p);
    else drawRoo(p);
  }

  function drawBBQ() {
    const x = 7460 - camX;
    if (x < -200 || x > VIEW_W + 40) return;
    const y = GROUND_Y;
    ctx.fillStyle = "#f0c12e";
    ctx.fillRect(x - 30, y - 4, 190, 6);

    ctx.fillStyle = "#d62828";
    roundRect(x - 10, y - 38, 46, 34, 4);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(x - 10, y - 26, 46, 6);
    ctx.fillStyle = "#1450b8";
    ctx.font = "700 11px Fredoka, sans-serif";
    ctx.fillText("ESKY", x + 2, y - 12);

    ctx.fillStyle = "#1d3557";
    ctx.beginPath();
    ctx.ellipse(x + 86, y - 28, 34, 16, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#d9dde3";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x + 58, y - 30);
    ctx.lineTo(x + 114, y - 30);
    ctx.stroke();
    drawSnag(x + 74, y - 34);
    drawSnag(x + 94, y - 32);
    drawDimmie(x + 86, y - 40);
    ctx.strokeStyle = "#222";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x + 66, y - 16);
    ctx.lineTo(x + 58, y);
    ctx.moveTo(x + 106, y - 16);
    ctx.lineTo(x + 116, y);
    ctx.stroke();

    ctx.fillStyle = "#d62828";
    roundRect(x + 16, y - 118, 156, 28, 8);
    ctx.fill();
    ctx.fillStyle = "#fff6df";
    ctx.font = "700 14px Fredoka, sans-serif";
    ctx.fillText("BARBIE'S ON!", x + 36, y - 99);

    const mate = {
      x: 7540,
      y: GROUND_Y - (state.char.id === "roo" ? 48 : 56),
      w: 34,
      h: state.char.id === "roo" ? 48 : 56,
      facing: -1,
      onGround: true,
      run: time * 6,
      squash: 1 + Math.sin(time * 6) * 0.04,
    };
    if (state.char.id === "roo") drawKoala(mate);
    else drawRoo(mate);
    drawWattle(x + 160, y - 8, 1.1);
    drawFlag(x + 136, y - 86, 36, 24);
  }

  function drawCheckpoints() {
    checkpoints.forEach((cx, i) => {
      if (i === 0) return;
      const x = cx - camX;
      if (x < -20 || x > VIEW_W + 20) return;
      ctx.strokeStyle = "#f4efe6";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x, GROUND_Y);
      ctx.lineTo(x, GROUND_Y - 54);
      ctx.stroke();
      drawFlag(x, GROUND_Y - 54, 28, 18);
    });
  }

  function drawTitleArt() {
    const roo = { x: camX + 96, y: GROUND_Y - 56, w: 32, h: 56, facing: 1, onGround: true, run: time * 5, squash: 1 };
    const koala = { x: camX + 800, y: GROUND_Y - 48, w: 34, h: 48, facing: -1, onGround: true, run: time * 4, squash: 1 };
    drawRoo(roo);
    drawKoala(koala);
    drawWattle(70, GROUND_Y - 6, 1.15);
    drawWattle(VIEW_W - 64, GROUND_Y - 6, 1.1);
    ctx.fillStyle = "#1d3557";
    ctx.beginPath();
    ctx.ellipse(860, GROUND_Y - 26, 26, 13, 0, 0, Math.PI * 2);
    ctx.fill();
    drawSnag(852, GROUND_Y - 32);
  }

  function drawWinArt() {
    for (let i = 0; i < 16; i++) {
      const x = (i * 70 + time * 36) % (VIEW_W + 40) - 20;
      const y = 36 + ((i * 37 + time * 46) % 160);
      ctx.fillStyle = i % 3 === 0 ? "#d62828" : i % 3 === 1 ? "#f0c12e" : "#ffffff";
      ctx.fillRect(x, y, 6, 10);
    }
  }

  function drawParticles() {
    for (const pt of particles) {
      ctx.globalAlpha = clamp(pt.life * 2, 0, 1);
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x - camX, pt.y, pt.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.font = "800 16px Fredoka, sans-serif";
    ctx.textAlign = "center";
    for (const f of floaters) {
      ctx.globalAlpha = clamp(f.life * 1.3, 0, 1);
      ctx.lineWidth = 5;
      ctx.strokeStyle = "#fffdf6";
      ctx.strokeText(f.text, f.x - camX, f.y);
      ctx.fillStyle = "#0b2f6b";
      ctx.fillText(f.text, f.x - camX, f.y);
    }
    ctx.textAlign = "left";
    ctx.globalAlpha = 1;
  }

  function render() {
    ctx.save();
    if (shake) ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
    drawBackground();
    drawBunting(camX, 16);
    drawWorldDecor();

    const inLevel = screen === "play" || screen === "pause" || screen === "over" || screen === "win";
    if (inLevel) {
      drawGround();
      drawPlatforms();
      drawCheckpoints();
      drawHazards();
      drawItems();
      drawEnemies();
      drawBBQ();
      drawPlayer();
      drawParticles();
      if (screen === "win") drawWinArt();
    } else {
      drawGround();
      drawTitleArt();
    }

    if (state.hurtFlash > 0 && screen === "play") {
      ctx.fillStyle = `rgba(214, 40, 40, ${state.hurtFlash * 0.4})`;
      ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    }
    ctx.restore();
  }

  function resize() {
    const vv = window.visualViewport;
    const w = vv ? vv.width : window.innerWidth;
    const h = vv ? vv.height : window.innerHeight;
    const scale = Math.min(w / VIEW_W, h / VIEW_H);
    canvas.style.width = Math.floor(VIEW_W * scale) + "px";
    canvas.style.height = Math.floor(VIEW_H * scale) + "px";
    const mobile = matchMedia("(pointer: coarse)").matches || w < 980;
    const dpr = Math.min(window.devicePixelRatio || 1, mobile ? 1.5 : 2);
    canvas.width = Math.floor(VIEW_W * dpr);
    canvas.height = Math.floor(VIEW_H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const portrait = h > w + 40 && Math.min(w, h) < 980;
    document.body.classList.toggle("portrait-lock", portrait && !playAnyway);
    show(ui.rotate, portrait && !playAnyway);
    if (screen === "play" || screen === "pause") setScreen(screen);
  }

  function frame(now) {
    const dt = Math.min(0.033, (now - lastTime) / 1000 || 0.016);
    lastTime = now;
    if (!(ui.rotate && !ui.rotate.classList.contains("hidden") && screen === "play")) update(dt);
    render();
    requestAnimationFrame(frame);
  }

  function refreshTouch() {
    let left = false;
    let right = false;
    let jump = false;
    for (const name of heldPointers.values()) {
      if (name === "left") left = true;
      if (name === "right") right = true;
      if (name === "jump") jump = true;
    }
    touch.left = left;
    touch.right = right;
    if (jump && !touch.jump) touch.jumpPressed = true;
    touch.jump = jump;
    document.getElementById("btn-left").classList.toggle("held", left);
    document.getElementById("btn-right").classList.toggle("held", right);
    document.getElementById("btn-jump").classList.toggle("held", jump);
  }

  function bindPad(el, name) {
    el.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      try { el.setPointerCapture(ev.pointerId); } catch (err) { /* ignore */ }
      heldPointers.set(ev.pointerId, name);
      refreshTouch();
      ensureAudio();
    });
    const end = (ev) => {
      if (!heldPointers.has(ev.pointerId)) return;
      heldPointers.delete(ev.pointerId);
      refreshTouch();
    };
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
    el.addEventListener("lostpointercapture", end);
  }

  function bindUi() {
    const pick = (id) => {
      selectedChar = id;
      document.getElementById("pick-roo").classList.toggle("selected", id === "roo");
      document.getElementById("pick-koala").classList.toggle("selected", id === "koala");
      sfx.ui();
    };
    document.getElementById("pick-roo").addEventListener("click", () => pick("roo"));
    document.getElementById("pick-koala").addEventListener("click", () => pick("koala"));
    document.getElementById("btn-start").addEventListener("click", startGame);
    document.getElementById("btn-retry").addEventListener("click", startGame);
    document.getElementById("btn-again").addEventListener("click", startGame);
    document.getElementById("btn-over-title").addEventListener("click", goTitle);
    document.getElementById("btn-win-title").addEventListener("click", goTitle);
    document.getElementById("btn-quit").addEventListener("click", goTitle);
    document.getElementById("btn-resume").addEventListener("click", () => {
      state.paused = false;
      setScreen("play");
    });
    document.getElementById("btn-anyway").addEventListener("click", () => {
      playAnyway = true;
      show(ui.rotate, false);
    });
    ui.pauseBtn.addEventListener("click", () => {
      if (screen !== "play") return;
      state.paused = true;
      setScreen("pause");
    });
    ui.muteBtn.addEventListener("click", () => {
      muted = !muted;
      ui.muteBtn.textContent = muted ? "×" : "♪";
      ensureAudio();
    });

    bindPad(document.getElementById("btn-left"), "left");
    bindPad(document.getElementById("btn-right"), "right");
    bindPad(document.getElementById("btn-jump"), "jump");

    window.addEventListener("keydown", (ev) => {
      if (["ArrowLeft", "ArrowRight", "ArrowUp", "Space", "KeyW", "KeyA", "KeyD"].includes(ev.code)) ev.preventDefault();
      if (!keys[ev.code] && (ev.code === "Space" || ev.code === "ArrowUp" || ev.code === "KeyW")) keys._jumpPressed = true;
      keys[ev.code] = true;
      ensureAudio();
      if (screen === "title" && (ev.code === "Enter" || ev.code === "Space")) startGame();
      if ((screen === "over" || screen === "win") && (ev.code === "Enter" || ev.code === "KeyR" || ev.code === "Space")) startGame();
      if (screen === "play" && (ev.code === "Escape" || ev.code === "KeyP")) {
        state.paused = true;
        setScreen("pause");
      } else if (screen === "pause" && (ev.code === "Escape" || ev.code === "KeyP")) {
        state.paused = false;
        setScreen("play");
      }
    });
    window.addEventListener("keyup", (ev) => { keys[ev.code] = false; });
    window.addEventListener("resize", resize);
    window.addEventListener("orientationchange", () => setTimeout(resize, 80));
    if (window.visualViewport) window.visualViewport.addEventListener("resize", resize);

    const block = (ev) => ev.preventDefault();
    document.addEventListener("gesturestart", block);
    document.addEventListener("contextmenu", block);
    document.addEventListener("selectstart", block);
    document.addEventListener("dblclick", block);
    document.addEventListener("touchmove", (ev) => ev.preventDefault(), { passive: false });
  }

  window.StrayaDash = {
    getState() {
      const p = state.player;
      return {
        screen, lives: state.lives, score: state.score, items: { ...state.items },
        extras: state.extras, char: state.char.id, x: p ? p.x : 0, y: p ? p.y : 0,
        onGround: p ? p.onGround : false, won: state.won, dead: state.dead,
        checkpoint: state.checkpoint, lastHit: state.lastHit, shield: state.shield,
        touch: { ...touch },
        foes: enemies.filter((e) => e.alive && Math.abs(e.x - (p ? p.x : 0)) < 180).map((e) => ({
          kind: e.kind, mode: e.mode || "", x: Math.round(e.x), y: Math.round(e.y),
        })),
      };
    },
    start(char) {
      if (char === "koala" || char === "roo") selectedChar = char;
      startGame();
    },
    setAutopilot(on) { autopilot = !!on; },
    hurt() { state.invuln = 0; state.shield = 0; hurt("debug", "Crikey!"); },
    kill() {
      state.invuln = 0;
      state.shield = 0;
      state.lives = 1;
      hurt("debug", "Stone the flamin' crows!");
    },
    warp(x) {
      if (!state.player) return;
      state.player.x = x;
      state.player.y = GROUND_Y - state.player.h;
      state.player.vx = 0;
      state.player.vy = 0;
      camX = clamp(x - VIEW_W * 0.34, 0, WORLD_W - VIEW_W);
    },
    finish() { finishLevel(); },
  };

  bindUi();
  buildLevel();
  ui.loadTip.textContent = TIPS[0];
  setScreen("load");
  resize();

  const boot = () => {
    setTimeout(() => {
      if (screen === "load") {
        ui.titleTip.textContent = nextTip();
        setScreen("title");
      }
      requestAnimationFrame(frame);
    }, 700);
  };
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(boot);
  else boot();
})();
