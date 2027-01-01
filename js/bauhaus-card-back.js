/*!
 * Verso animado do Bauhaus (Tecno Tarot, TA-283) para a web. Um arquivo, sem dependências, Canvas 2D.
 *
 * COMO USAR
 *   <canvas id="verso" style="width: 280px"></canvas>
 *   <script src="bauhaus-card-back-web.js"></script>
 *   <script>
 *     const verso = BauhausCardBack.start(document.getElementById('verso'));
 *     // quando a carta virar ou sair da página:
 *     verso.stop();
 *   </script>
 *
 * API
 *   BauhausCardBack.start(canvas, { seed, date })
 *     Desenha e anima o verso no canvas. `seed` (inteiro ou BigInt) é opcional: a mesma semente e a mesma data repetem o mesmo jogo.
 *     `date` (Date) é opcional e vale agora; a lua, a hora local e o dia definem a composição inicial.
 *     Se o canvas já tiver um verso, o anterior é encerrado. Devolve:
 *       pause()   congela a figura onde está
 *       resume()  continua do mesmo ponto
 *       stop()    encerra e solta os observadores; a última figura fica no canvas
 *
 * O QUE ELE FAZ SOZINHO
 *   Tamanho: basta a largura em CSS. A altura segue a proporção 933 x 1600 e o bitmap segue o devicePixelRatio.
 *   Para quando o canvas sai da tela ou a aba fica oculta, e continua do mesmo ponto.
 *   Com prefers-reduced-motion, mostra a composição inicial parada.
 *   Se o canvas não tiver aria-hidden, aria-label nem role, recebe aria-hidden="true" (é decorativo).
 *
 * VELOCIDADE
 *   Os três vazios saem juntos em 0. Os dois primeiros se reencontram exatamente a cada 14400 ms,
 *   e os três se reencontram exatamente a cada MEET_MS = 129600 ms.
 *
 * Baseado no motor do app (tools/card_back_tile_puzzle.py), com três vazios e ciclos 10% mais rápidos. Requer BigInt e ResizeObserver
 * (navegadores de 2020 em diante).
 */
(function (root) {
  'use strict';

  // Tokens (design-tokens.md, grupo card_back_animation) ------------------------------------------------------------

  const BASE_CYCLE_MS = 1800; // ciclo do 1º vazio: 10% mais rápido que os 2000 ms anteriores
  const MEET_MS = 129600; // período comum dos três vazios
  const PHASING = [7, 8, 9]; // duração relativa dos ciclos: em MEET_MS fazem 72, 63 e 56 ciclos
  const MOVE_PAUSE = [128, 125]; // partes do ciclo em movimento e em pausa
  const TOROIDAL_PERMILLE = 350; // chance de volta pela borda oposta
  const MID_SCALE = 0.88; // escala da peça no meio do tombo
  const FPS = 30;
  const WIDTH = 933;
  const HEIGHT = 1600;
  const MARGIN = 22.5;
  const CELL = 140;
  const INSET = 1; // recuo nos lados virados para um vão ou para a margem
  const SEAM_BLEED = 0.75; // px do bitmap: quanto a peça passa da célula nas junções internas do bloco
  const BLOCK_COLS = [2, 2, 2];
  const BLOCK_ROWS = [3, 1, 1, 2, 1, 2];
  const EMPTY_CELLS = [23, 24, 58]; // fileira 4 coluna 6, fileira 5 coluna 1 e fileira 10 coluna 5 (antes SY)
  const PAPER = '#F6F1DF';
  // W (papel) fica de fora: é transparente, para um canto creme nunca cobrir a peça vizinha.
  const INKS = { R: '#E74A30', B: '#2B5CA1', Y: '#F9DA42', O: '#F77728', K: '#302B26' };
  const TILES = [
    'SR QY1 SB TWY0 SB SY', 'QY3 SK CY TRB0 QY3 SK', 'TKB0 TWR1 TBO0 TWB1 SR TWO1', 'TYB1 SR TYB1 SY SB SY',
    'SY TRB0 DY0 HRB0 QY3 TOB0', 'SK TWY1 TOB0 TWY1 SK TWB1', 'QY3 TRO0 TKW1 TOB0 QY3 SR', 'SB TBY0 SY TRB0 SY TWK1',
    'SR TWY1 TBO0 TKW1 SK TWY1', 'SY TOK1 TWO1 SR SY TWB1',
  ].join(' ').split(' ');

  // Tempo em ticks inteiros: 1 ms = 7 x 253 ticks. Toda duração é exata, então nada acumula erro.
  const TICKS_PER_MS = PHASING[0] * (MOVE_PAUSE[0] + MOVE_PAUSE[1]);
  const MOVE_TICKS = PHASING.map((share) => BASE_CYCLE_MS * share * MOVE_PAUSE[0]);
  const PAUSE_TICKS = PHASING.map((share) => BASE_CYCLE_MS * share * MOVE_PAUSE[1]);

  const sum = (list) => list.reduce((a, b) => a + b, 0);
  const COLS = sum(BLOCK_COLS);
  const ROWS = sum(BLOCK_ROWS);
  const MAX_FRAME_MS = 100; // um engasgo atrasa o jogo, nunca faz uma peça saltar

  // Direções: onde está a vizinha, vista do vazio (esquerda, direita, cima, baixo).
  const STEP_ROW = [0, 0, -1, 1];
  const STEP_COL = [-1, 1, 0, 0];
  const TURN = [1, -1, 1, -1]; // para a direita ou para baixo gira no sentido horário
  // Lados da peça no sentido horário: cima, direita, baixo, esquerda.
  const SIDE_ROW = [-1, 0, 1, 0];
  const SIDE_COL = [0, 1, 0, -1];

  // Motor -----------------------------------------------------------------------------------------------------------

  function splitMix64(seed) {
    const wrap = (n) => BigInt.asUintN(64, n);
    let state = wrap(BigInt(seed));
    return function below(n) {
      state = wrap(state + 0x9e3779b97f4a7c15n);
      let z = state;
      z = wrap((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n);
      z = wrap((z ^ (z >> 27n)) * 0x94d049bb133111ebn);
      return Number(((z ^ (z >> 31n)) >> 33n) % BigInt(n));
    };
  }

  function blockOf(index, blocks) {
    let block = 0;
    for (let edge = blocks[0]; index >= edge; edge += blocks[block]) block++;
    return block;
  }

  function axis(index, blocks, extent) {
    const gap = (extent - 2 * MARGIN - sum(blocks) * CELL) / (blocks.length - 1);
    return MARGIN + index * CELL + blockOf(index, blocks) * gap + CELL / 2;
  }

  const CENTERS = TILES.map((_, cell) => ({
    x: axis(cell % COLS, BLOCK_COLS, WIDTH),
    y: axis(Math.floor(cell / COLS), BLOCK_ROWS, HEIGHT),
  }));

  /** Lados que encostam em outra célula do mesmo bloco: bit 0 cima, 1 direita, 2 baixo, 3 esquerda da peça girada. */
  function seams(cell, quarter) {
    const row = Math.floor(cell / COLS);
    const col = cell % COLS;
    let mask = 0;
    for (let side = 0; side < 4; side++) {
      const r = row + SIDE_ROW[(side + quarter) % 4];
      const c = col + SIDE_COL[(side + quarter) % 4];
      if (r >= 0 && r < ROWS && c >= 0 && c < COLS &&
          blockOf(r, BLOCK_ROWS) === blockOf(row, BLOCK_ROWS) && blockOf(c, BLOCK_COLS) === blockOf(col, BLOCK_COLS)) {
        mask |= 1 << side;
      }
    }
    return mask;
  }

  function neighbour(cell, direction) {
    const r = Math.floor(cell / COLS) + STEP_ROW[direction];
    const c = (cell % COLS) + STEP_COL[direction];
    return {
      direction,
      source: ((r + ROWS) % ROWS) * COLS + ((c + COLS) % COLS),
      wraps: r < 0 || r >= ROWS || c < 0 || c >= COLS,
    };
  }

  function near(a, b) {
    const dr = Math.abs(Math.floor(a / COLS) - Math.floor(b / COLS));
    const dc = Math.abs((a % COLS) - (b % COLS));
    return Math.min(dr, ROWS - dr) <= 1 && Math.min(dc, COLS - dc) <= 1;
  }

  class Engine {
    constructor(seed, board = null) {
      this.below = splitMix64(seed);
      this.nowMs = 0; // sempre inteiro
      this.moves = 0;
      this.revision = 0; // muda quando uma peça levanta ou pousa
      this.tiles = board ? board.tiles.slice() : TILES;
      this.context = board ? board.context : null;
      const empty = board ? board.holes : EMPTY_CELLS;
      this.pieces = this.tiles.map((_, i) => (empty.includes(i) ? -1 : i)); // -1: vazio ou em voo
      this.quarters = board ? board.quarters.slice() : TILES.map(() => 0);
      this.holes = empty.map((cell, index) => ({ index, cell, startTick: 0, move: null }));
    }

    get moving() {
      return this.holes.some((hole) => hole.move);
    }

    /** Milissegundos, para cima, até a próxima peça levantar ou pousar. */
    get msUntilNextEvent() {
      const next = Math.min(...this.holes.map((hole) => this.eventTick(hole)));
      return Math.max(0, Math.ceil((next - this.nowMs * TICKS_PER_MS) / TICKS_PER_MS));
    }

    eventTick(hole) {
      return hole.startTick + (hole.move ? MOVE_TICKS[hole.index] : 0);
    }

    /** Resolve em ordem tudo o que acontece até agora + ms. No empate, pouso antes de saída. */
    advance(ms) {
      this.nowMs += ms;
      const target = this.nowMs * TICKS_PER_MS;
      for (;;) {
        const hole = this.holes.reduce((a, b) => {
          const order = this.eventTick(a) - this.eventTick(b) || (a.move ? 0 : 1) - (b.move ? 0 : 1);
          return order <= 0 ? a : b;
        });
        const at = this.eventTick(hole);
        if (at > target) return;
        if (hole.move) this.land(hole, at);
        else this.start(hole, at);
      }
    }

    start(hole, at) {
      const inner = [];
      const wrapping = [];
      for (let direction = 0; direction < 4; direction++) {
        const option = neighbour(hole.cell, direction);
        // Os vazios ficam a uma célula inteira de distância: duas peças em voo nunca se tocam. Os outros lados entram
        // todos no sorteio, inclusive a peça que acabou de pousar: ela pode voltar para a casa anterior.
        if (this.holes.some((other) => other !== hole &&
            (near(option.source, other.cell) || (other.move && near(option.source, other.move.source))))) continue;
        (option.wraps ? wrapping : inner).push(option);
      }
      let options = inner.length ? inner : wrapping;
      if (inner.length && wrapping.length && this.below(1000) < TOROIDAL_PERMILLE) options = wrapping;
      const { source, direction, wraps } = options[this.below(options.length)];
      hole.startTick = at;
      hole.move = { source, direction, wraps, piece: this.pieces[source], quarter: this.quarters[source] };
      this.pieces[source] = -1;
      this.quarters[source] = 0;
      this.revision++;
    }

    land(hole, at) {
      const { source, direction, piece, quarter } = hole.move;
      this.pieces[hole.cell] = piece;
      this.quarters[hole.cell] = (quarter + TURN[direction] + 4) % 4;
      hole.cell = source;
      hole.move = null;
      hole.startTick = at + PAUSE_TICKS[hole.index];
      this.moves++;
      this.revision++;
    }

    /** Peças em voo. A que dá a volta pela borda sai duas vezes: deixando um lado e entrando pelo outro. */
    movers() {
      const out = [];
      for (const hole of this.holes) {
        if (!hole.move) continue;
        const { source, direction, wraps, piece, quarter } = hole.move;
        const t = (this.nowMs * TICKS_PER_MS - hole.startTick) / MOVE_TICKS[hole.index];
        const e = 0.5 - 0.5 * Math.cos(Math.PI * t); // velocidade em seno
        const leaving = t < 0.5;
        const shape = {
          piece,
          degrees: quarter * 90 + TURN[direction] * 90 * e,
          scale: 1 - (1 - MID_SCALE) * Math.sin(Math.PI * e),
          cell: leaving ? source : hole.cell,
          quarter: leaving ? quarter : (quarter + TURN[direction] + 4) % 4,
          joined: 1 - Math.sin(Math.PI * e), // 1 em repouso, 0 no meio do tombo
        };
        const from = CENTERS[source];
        const to = CENTERS[hole.cell];
        if (!wraps) {
          out.push({ ...shape, x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e });
          continue;
        }
        const tx = -STEP_COL[direction] * CELL;
        const ty = -STEP_ROW[direction] * CELL;
        out.push({ ...shape, x: from.x + tx * e, y: from.y + ty * e });
        out.push({ ...shape, x: to.x - tx * (1 - e), y: to.y - ty * (1 - e) });
      }
      return out;
    }
  }

  // Contexto e composição inicial -----------------------------------------------------------------------------------
  // Lua: TarotCore/MoonPhase.swift (suncalc/Meeus). Períodos e dia da semana: DayContext.swift. Estação: DefaultDraw.swift.

  function moonIllumination(date) {
    const rad = (degrees) => degrees * Math.PI / 180;
    const days = Math.trunc(date.getTime()) / 86400000 - 0.5 + 2440588 - 2451545;
    const obliquity = rad(23.4397);
    const earthSunKm = 149598000;
    const equatorial = (longitude, latitude) => ({
      ra: Math.atan2(Math.sin(longitude) * Math.cos(obliquity) - Math.tan(latitude) * Math.sin(obliquity), Math.cos(longitude)),
      dec: Math.asin(Math.sin(latitude) * Math.cos(obliquity) + Math.cos(latitude) * Math.sin(obliquity) * Math.sin(longitude)),
    });
    const anomaly = rad(357.5291 + 0.98560028 * days);
    const center = rad(1.9148 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly) + 0.0003 * Math.sin(3 * anomaly));
    const sun = equatorial(anomaly + center + rad(102.9372) + Math.PI, 0);
    const L = rad(218.316 + 13.176396 * days);
    const M = rad(134.963 + 13.064993 * days);
    const F = rad(93.272 + 13.229350 * days);
    const moon = equatorial(L + rad(6.289 * Math.sin(M)), rad(5.128 * Math.sin(F)));
    const distance = 385001 - 20905 * Math.cos(M);
    const delta = sun.ra - moon.ra;
    const geocentric = Math.acos(Math.min(1, Math.max(-1,
      Math.sin(sun.dec) * Math.sin(moon.dec) + Math.cos(sun.dec) * Math.cos(moon.dec) * Math.cos(delta))));
    const elongation = Math.atan2(earthSunKm * Math.sin(geocentric), distance - earthSunKm * Math.cos(geocentric));
    const angle = Math.atan2(
      Math.cos(sun.dec) * Math.sin(delta),
      Math.sin(sun.dec) * Math.cos(moon.dec) - Math.cos(sun.dec) * Math.sin(moon.dec) * Math.cos(delta));
    const fraction = (1 + Math.cos(elongation)) / 2;
    const phase = 0.5 + 0.5 * elongation * (angle < 0 ? -1 : 1) / Math.PI;
    const unit = (v) => { const r = v % 1; return r < 0 ? r + 1 : r; };
    return { phase, fraction, phaseCode: Math.trunc(unit(unit(phase) + 1 / 16) * 8) % 8 };
  }

  // FNV-1a 64 de TarotCore/CompositionSeed.swift. As chaves abaixo são só ASCII.
  function contextHash(values) {
    let hash = 14695981039346656037n;
    const text = values.join('|');
    for (let i = 0; i < text.length; i++) {
      hash ^= BigInt(text.charCodeAt(i));
      hash = BigInt.asUintN(64, hash * 1099511628211n);
    }
    return hash;
  }

  const WEEKDAYS = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];
  const COLORS = ['R', 'B', 'Y', 'O', 'K'];
  // Pesos [R, B, Y, O, K] em horas locais; entre eles, interpolação suave.
  const COLOR_KEYS = [
    [0,  [14, 32, 12, 12, 30]],
    [3,  [14, 33, 12, 11, 30]],
    [6,  [20, 18, 28, 20, 14]],
    [10, [22, 14, 32, 20, 12]],
    [13, [23, 13, 30, 22, 12]],
    [17, [28, 12, 22, 26, 12]],
    [19, [24, 22, 16, 18, 20]],
    [22, [15, 31, 12, 12, 30]],
    [24, [14, 32, 12, 12, 30]],
  ];
  // Estação meteorológica do hemisfério sul, padrão do app: verão, outono, inverno, primavera.
  const SEASON_COLORS = [
    [1, -1, 1, 1, -2],
    [1, 0, -1, 1, -1],
    [-1, 2, -1, -1, 1],
    [0, -1, 1, 0, 0],
  ];
  // Por dia da semana (domingo..sábado): passo da orientação por macro-coluna e por macro-linha.
  const WEEKDAY_FLOW = [[0, 0], [1, 0], [0, 1], [1, 1], [3, 1], [1, 3], [2, 1]];
  // Pesos das famílias por dia: curvas [C, D, Q] e retas [S, T, H].
  const WEEKDAY_SHAPES = [
    [4, 3, 4, 4, 5, 1],
    [3, 3, 5, 5, 5, 1],
    [3, 4, 4, 4, 6, 1],
    [4, 3, 5, 5, 4, 1],
    [3, 3, 4, 4, 5, 2],
    [4, 4, 3, 5, 5, 1],
    [3, 4, 5, 4, 6, 1],
  ];
  const CURVES = ['C', 'D', 'Q'];
  const STRAIGHTS = ['S', 'T', 'H'];

  function contextOf(input) {
    const date = input instanceof Date ? input : new Date(input);
    if (Number.isNaN(date.getTime())) throw new RangeError('Invalid date');
    const year = date.getFullYear();
    const month = date.getMonth() + 1;
    const day = date.getDate();
    const hour = date.getHours();
    const minute = date.getMinutes();
    const weekday = date.getDay();
    const dateISO = String(year).padStart(4, '0') + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0');
    const period = hour < 6 ? 'madrugada' : hour < 12 ? 'manha' : hour < 18 ? 'tarde' : 'noite';
    const season = month === 12 || month <= 2 ? 0 : month <= 5 ? 1 : month <= 8 ? 2 : 3;
    const moon = moonIllumination(date);
    const h = hour + minute / 60;
    let k = 0;
    while (k < COLOR_KEYS.length - 2 && h >= COLOR_KEYS[k + 1][0]) k++;
    const [h0, c0] = COLOR_KEYS[k];
    const [h1, c1] = COLOR_KEYS[k + 1];
    const t = (h - h0) / (h1 - h0);
    const e = t * t * (3 - 2 * t);
    const colorWeights = c0.map((v, i) => v + (c1[i] - v) * e + SEASON_COLORS[season][i]);
    return {
      dateISO, weekday, weekdayKey: WEEKDAYS[weekday], hour, minute, period, season,
      moonPhase: moon.phase, moonFraction: moon.fraction, moonPhaseCode: moon.phaseCode,
      curveRatio: 0.20 + 0.25 * moon.fraction, colorWeights,
    };
  }

  function weightedIndex(below, weights) {
    let total = 0;
    for (const w of weights) total += w;
    let r = (below(1000000) / 1000000) * total;
    let last = -1;
    for (let i = 0; i < weights.length; i++) {
      if (weights[i] <= 0) continue;
      last = i;
      r -= weights[i];
      if (r < 0) return i;
    }
    return last;
  }

  /** Maiores restos: reparte um total inteiro, com um mínimo opcional por item. */
  function allocate(total, weights, minimum = 0) {
    const rest = total - minimum * weights.length;
    const s = sum(weights);
    const raw = weights.map((w) => rest * w / s);
    const out = raw.map((v) => Math.floor(v));
    const order = raw.map((_, i) => i).sort((a, b) => (raw[b] - out[b]) - (raw[a] - out[a]) || a - b);
    let left = rest - sum(out);
    for (let i = 0; left > 0; i++, left--) out[order[i]]++;
    return out.map((v) => v + minimum);
  }

  const blockIndex = (cell) => blockOf(Math.floor(cell / COLS), BLOCK_ROWS) * 3 + blockOf(cell % COLS, BLOCK_COLS);

  function toroidalDistance(a, b) {
    const dr = Math.abs(Math.floor(a / COLS) - Math.floor(b / COLS));
    const dc = Math.abs((a % COLS) - (b % COLS));
    return Math.min(dr, ROWS - dr) + Math.min(dc, COLS - dc);
  }

  function generateBoard(seed, date = new Date()) {
    const context = contextOf(date);
    const seedText = BigInt.asUintN(64, BigInt(seed)).toString();
    const daily = splitMix64(contextHash(['bauhaus-day', context.dateISO, context.weekdayKey]));
    const visit = splitMix64(contextHash(['bauhaus-board', context.dateISO, context.weekdayKey, seedText]));
    const wd = context.weekday;
    const [flowCol, flowRow] = WEEKDAY_FLOW[wd];
    const dailyTurn = daily(4);
    const dailyColumn = daily(3);

    // Cada macro-bloco tem uma orientação e uma família preferida, definidas pelo dia e variadas na visita.
    const blocks = [];
    for (let b = 0; b < 18; b++) {
      const bc = b % 3;
      const br = Math.floor(b / 3);
      const dailyCurve = daily(3);
      const dailyStraight = daily(2);
      let turn = (dailyTurn + wd + bc * flowCol + br * flowRow) % 4;
      let curve = dailyCurve;
      let straight = dailyStraight;
      if (visit(100) < 30) turn = (turn + 1 + visit(3)) % 4;
      if (visit(100) < 30) curve = visit(3);
      if (visit(100) < 30) straight = visit(2);
      blocks.push({ turn, curve: CURVES[curve], straight: STRAIGHTS[straight] });
    }

    // Um vazio em cada terço vertical e em cada macro-coluna, com distância toroidal de Manhattan >= 3.
    const thirds = [[0, 2], [3, 6], [7, 9]];
    const preferredRows = thirds.map(([a, b]) => a + daily((b - a + 1)));
    let holes = null;
    for (let attempt = 0; attempt < 100 && !holes; attempt++) {
      const columns = [0, 1, 2].map((i) => (i + dailyColumn + wd) % 3);
      if (visit(2)) [columns[1], columns[2]] = [columns[2], columns[1]];
      const shift = visit(3);
      const chosen = [];
      for (let third = 0; third < 3; third++) {
        const column = columns[(third + shift) % 3];
        const candidates = [];
        for (let row = thirds[third][0]; row <= thirds[third][1]; row++) {
          for (let c = column * 2; c < column * 2 + 2; c++) {
            const cell = row * COLS + c;
            if (chosen.every((other) => toroidalDistance(cell, other) >= 3)) candidates.push(cell);
          }
        }
        if (!candidates.length) break;
        chosen.push(candidates[weightedIndex(visit, candidates.map((cell) => (Math.floor(cell / COLS) === preferredRows[third] ? 3 : 1)))]);
      }
      if (chosen.length === 3) holes = chosen;
    }
    if (!holes) holes = [7, 28, 51];

    const visible = [];
    for (let cell = 0; cell < 60; cell++) if (!holes.includes(cell)) visible.push(cell);

    const curved = Math.round(visible.length * context.curveRatio);
    const sw = WEEKDAY_SHAPES[wd];
    const curveCounts = allocate(curved, sw.slice(0, 3), 2);
    const straightCounts = allocate(visible.length - curved, sw.slice(3), 2);
    const shapes = CURVES.concat(STRAIGHTS);
    const shapeLeft = curveCounts.concat(straightCounts);

    // 6 peças de base para cada tinta; o restante segue os pesos da hora e da estação.
    const colorWeights = context.colorWeights;
    const colorLeft = allocate(visible.length, colorWeights.map((w) => Math.max(0, w - 100 * 6 / visible.length)), 6);

    const tiles = new Array(60).fill('SW');
    const quarters = new Array(60).fill(0);
    const primary = (cell) => (cell >= 0 && !holes.includes(cell) && tiles[cell] !== 'SW' ? tiles[cell][1] : null);
    const isVisible = (cell) => !holes.includes(cell);

    for (const cell of visible) {
      const block = blocks[blockIndex(cell)];
      const row = Math.floor(cell / COLS);
      const col = cell % COLS;
      const left = col > 0 && blockIndex(cell - 1) === blockIndex(cell) ? cell - 1 : -1;
      const up = row > 0 && blockIndex(cell - COLS) === blockIndex(cell) ? cell - COLS : -1;

      const s = weightedIndex(visit, shapeLeft.map((n, i) => n * (shapes[i] === block.curve || shapes[i] === block.straight ? 3 : 1)));
      const shape = shapes[s];
      shapeLeft[s]--;

      const weights = colorLeft.map((n, i) => {
        if (!n) return 0;
        const color = COLORS[i];
        let w = n;
        if (left >= 0 && primary(left) === color) {
          w *= 0.25;
        }
        if (up >= 0 && primary(up) === color) w *= 0.25;
        // Nunca três cores principais iguais seguidas dentro do mesmo macro-bloco.
        if (row >= 2 && up >= 0 && blockIndex(cell - 2 * COLS) === blockIndex(cell) &&
            primary(up) === color && primary(cell - 2 * COLS) === color) w = 0;
        return w;
      });
      // Macro-colunas têm só 2 células: uma sequência horizontal de 3 cruza blocos. Também evita 3 na mesma linha.
      if (col >= 2) {
        const a = primary(cell - 1);
        const b = primary(cell - 2);
        if (a && a === b) weights[COLORS.indexOf(a)] = 0;
      }
      let c = weightedIndex(visit, weights);
      if (c < 0) c = weightedIndex(visit, colorLeft);
      const color = COLORS[c];
      colorLeft[c]--;

      if (shape === 'S' || shape === 'C') tiles[cell] = shape + color;
      else if (shape === 'Q' || shape === 'D') tiles[cell] = shape + color + '0';
      else {
        const others = COLORS.filter((x) => x !== color);
        const secondWeights = others.map((x) => colorWeights[COLORS.indexOf(x)]);
        const second = visit(100) < 25 ? 'W' : others[weightedIndex(visit, secondWeights)];
        tiles[cell] = shape + color + second + '0';
      }
      quarters[cell] = visit(100) < 70 ? block.turn : (block.turn + 1 + visit(3)) % 4;
    }

    // Reparo raro: se o fim da distribuição esgotou as alternativas, troca cores entre células.
    const triples = () => {
      const bad = [];
      for (let row = 0; row < ROWS; row++) {
        for (let col = 0; col < COLS; col++) {
          const cell = row * COLS + col;
          if (!isVisible(cell)) continue;
          if (col + 2 < COLS && primary(cell + 1) === primary(cell) && primary(cell + 2) === primary(cell)) bad.push(cell + 2);
          if (row + 2 < ROWS && blockIndex(cell) === blockIndex(cell + 2 * COLS) &&
              primary(cell + COLS) === primary(cell) && primary(cell + 2 * COLS) === primary(cell)) bad.push(cell + 2 * COLS);
        }
      }
      return bad;
    };
    let bad = triples();
    for (let attempt = 0; bad.length && attempt < 60; attempt++) {
      const a = bad[0];
      let fixed = false;
      for (const b of visible) {
        if (tiles[a][1] === tiles[b][1]) continue;
        const oldA = tiles[a];
        const oldB = tiles[b];
        const recolor = (code, color) => {
          const next = code[0] + color + code.slice(2);
          if ((next[0] === 'T' || next[0] === 'H') && next[2] === color) {
            return next.slice(0, 2) + COLORS[(COLORS.indexOf(color) + 1) % 5] + next.slice(3);
          }
          return next;
        };
        tiles[a] = recolor(oldA, oldB[1]);
        tiles[b] = recolor(oldB, oldA[1]);
        const nextBad = triples();
        if (nextBad.length < bad.length) { bad = nextBad; fixed = true; break; }
        tiles[a] = oldA;
        tiles[b] = oldB;
      }
      if (!fixed) break;
    }
    return { tiles, quarters, holes, context };
  }

  // Desenho ---------------------------------------------------------------------------------------------------------

  const SIDE = CELL - 2 * INSET;
  // Nas peças de duas cores, a 2ª entra só este tanto por baixo da 1ª. O bastante para o papel não aparecer entre elas, e
  // sem chegar às bordas da 1ª, onde deixaria um fio da sua cor.
  const UNDERLAP = 8;

  /** Preenchimentos de uma peça, na ordem de pintura. As formas são definidas no giro 0 e giradas no sentido horário. */
  function buildLook(code) {
    const a = INKS[code[1]];
    const b = INKS[code[2]];
    const fills = [];
    const add = (color, build) => {
      if (!color) return;
      const path = new Path2D();
      build(path);
      fills.push({ color, path });
    };
    const left = (path) => path.rect(0, 0, SIDE / 2, SIDE);
    const disc = (path) => path.arc(SIDE / 2, SIDE / 2, SIDE / 2, 0, 2 * Math.PI);
    switch (code[0]) {
      case 'S': // quadrado
        add(a, (path) => path.rect(0, 0, SIDE, SIDE));
        break;
      case 'C': // círculo
        add(a, disc);
        break;
      case 'Q': // quarto de círculo no canto de cima, à esquerda
        add(a, (path) => {
          path.moveTo(0, 0);
          path.arc(0, 0, SIDE, 0, Math.PI / 2);
          path.closePath();
        });
        break;
      case 'T': // diagonal "\": 1ª cor embaixo à esquerda, 2ª em cima à direita
        add(b, (path) => {
          if (a) {
            path.moveTo(SIDE - UNDERLAP, SIDE);
            path.lineTo(0, UNDERLAP);
          }
          path.lineTo(0, 0);
          path.lineTo(SIDE, 0);
          path.lineTo(SIDE, SIDE);
          path.closePath();
        });
        add(a, (path) => {
          path.moveTo(0, 0);
          path.lineTo(SIDE, SIDE);
          path.lineTo(0, SIDE);
          path.closePath();
        });
        break;
      case 'H': // 1ª cor na metade esquerda, 2ª na direita
        add(b, (path) => path.rect(SIDE / 2 - (a ? UNDERLAP : 0), 0, SIDE / 2 + (a ? UNDERLAP : 0), SIDE));
        add(a, left);
        break;
      case 'D': // reta à esquerda, meio disco à direita
        add(a, left);
        add(a, disc);
        break;
    }
    return { own: Number(code[code.length - 1]) || 0, fills };
  }

  const looks = new Map(); // código da peça -> forma, montada uma vez só

  function lookOf(code) {
    let look = looks.get(code);
    if (!look) looks.set(code, look = buildLook(code));
    return look;
  }

  /** Uma peça em volta do centro. */
  function drawPiece(ctx, at, bleed, tiles = TILES) {
    const { own, fills } = lookOf(tiles[at.piece]);
    const mask = seams(at.cell, at.quarter + own);
    // O lado numa junção passa da célula, por cima da vizinha; os outros mantêm o recuo.
    const grown = (INSET + bleed) * at.joined;
    const up = mask & 1 ? grown : 0;
    const right = mask & 2 ? grown : 0;
    const down = mask & 4 ? grown : 0;
    const left = mask & 8 ? grown : 0;
    ctx.save();
    ctx.translate(at.x, at.y);
    ctx.rotate(((at.degrees + own * 90) * Math.PI) / 180);
    ctx.scale(at.scale, at.scale);
    ctx.translate(-SIDE / 2 - left, -SIDE / 2 - up);
    ctx.scale((SIDE + left + right) / SIDE, (SIDE + up + down) / SIDE);
    for (const { color, path } of fills) {
      ctx.fillStyle = color;
      ctx.fill(path);
    }
    ctx.restore();
  }

  /** Coordenadas do desenho (933 x 1600), com recorte na área da grade: a margem é sempre papel. */
  function enterGrid(ctx, width, height) {
    ctx.save();
    ctx.scale(width / WIDTH, height / HEIGHT);
    ctx.beginPath();
    ctx.rect(MARGIN, MARGIN, WIDTH - 2 * MARGIN, HEIGHT - 2 * MARGIN);
    ctx.clip();
  }

  /** Desenha um estado no canvas inteiro. As peças paradas ficam num bitmap, refeito só quando uma levanta ou pousa. */
  class Painter {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d', { alpha: false });
      this.rest = canvas.ownerDocument.createElement('canvas');
      this.revision = -1;
    }

    draw(engine) {
      const { width, height } = this.canvas;
      if (!width || !height) return;
      const bleed = (SEAM_BLEED * WIDTH) / width; // em px do bitmap: carta pequena também não mostra o fio creme
      const rest = this.rest;
      if (rest.width !== width || rest.height !== height || this.revision !== engine.revision) {
        rest.width = width;
        rest.height = height;
        const ctx = rest.getContext('2d', { alpha: false });
        ctx.fillStyle = PAPER;
        ctx.fillRect(0, 0, width, height);
        enterGrid(ctx, width, height);
        engine.pieces.forEach((piece, cell) => {
          if (piece < 0) return;
          const quarter = engine.quarters[cell];
          drawPiece(ctx, { piece, ...CENTERS[cell], degrees: quarter * 90, scale: 1, cell, quarter, joined: 1 }, bleed, engine.tiles);
        });
        ctx.restore();
        this.revision = engine.revision;
      }
      this.ctx.drawImage(rest, 0, 0);
      enterGrid(this.ctx, width, height);
      for (const mover of engine.movers()) drawPiece(this.ctx, mover, bleed, engine.tiles);
      this.ctx.restore();
    }
  }

  // Ciclo de vida ---------------------------------------------------------------------------------------------------

  const active = new WeakMap();

  function randomSeed() {
    return BigInt(Math.floor(Math.random() * Number.MAX_SAFE_INTEGER));
  }

  function start(canvas, options) {
    const { seed = randomSeed(), date = new Date() } = options || {};
    const board = generateBoard(seed, date);
    const previous = active.get(canvas);
    if (previous) previous.stop();

    const engine = new Engine(seed, board);
    const still = new Engine(seed, board); // composição inicial, para prefers-reduced-motion
    const painter = new Painter(canvas);
    const reduced = root.matchMedia ? root.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
    let paused = false;
    let stopped = false;
    let onScreen = true;
    let raf = 0;
    let nap = 0;
    // Instante (performance.now) que o jogo alcançou. Todo passo parte daqui: o atraso de um quadro ou de um cochilo é
    // compensado no seguinte, e o reencontro dos três cai em 129,6 s também no relógio de parede.
    let reached = 0;

    const draw = () => painter.draw(reduced.matches ? still : engine);
    const canRun = () => !stopped && !paused && !reduced.matches && onScreen && !document.hidden;

    function halt() {
      cancelAnimationFrame(raf);
      clearTimeout(nap);
      raf = nap = 0;
    }

    /** Liga ou desliga o relógio. O tempo parado não conta. */
    function sync() {
      if (!canRun()) {
        halt();
      } else if (!raf && !nap) {
        reached = performance.now();
        next();
      }
    }

    function next() {
      if (engine.moving) {
        raf = requestAnimationFrame(frame);
        return;
      }
      const wait = engine.msUntilNextEvent;
      nap = setTimeout(() => {
        nap = 0;
        engine.advance(wait);
        reached += wait;
        raf = requestAnimationFrame(frame);
      }, Math.max(0, reached + wait - performance.now()));
    }

    function frame(now) {
      raf = 0;
      const ms = Math.floor(now - reached); // o motor anda em ms inteiros; a fração fica para o próximo quadro
      // A folga deixa uma tela de 60 Hz desenhar a cada 2 quadros.
      if (ms >= 1000 / FPS - 4) {
        engine.advance(Math.min(ms, MAX_FRAME_MS));
        reached += ms;
        draw();
      }
      next();
    }

    function resize() {
      const width = canvas.clientWidth;
      if (!width) return;
      const pixels = Math.round(width * (root.devicePixelRatio || 1));
      const height = Math.round((pixels * HEIGHT) / WIDTH);
      if (canvas.width === pixels && canvas.height === height) return;
      canvas.width = pixels;
      canvas.height = height;
      // Sem largura em CSS, o canvas teria o tamanho do bitmap e cresceria a cada medida: fixa a largura encontrada.
      if (canvas.clientWidth !== width) canvas.style.width = `${width}px`;
      draw();
    }

    const handleReduced = () => {
      sync();
      draw();
    };

    if (!canvas.hasAttribute('aria-hidden') && !canvas.hasAttribute('aria-label') && !canvas.hasAttribute('role')) {
      canvas.setAttribute('aria-hidden', 'true');
    }
    canvas.style.aspectRatio = `${WIDTH} / ${HEIGHT}`;
    canvas.style.height = 'auto';

    const sizes = new ResizeObserver(resize);
    sizes.observe(canvas);
    const views = new IntersectionObserver((entries) => {
      onScreen = entries[entries.length - 1].isIntersecting;
      sync();
    });
    views.observe(canvas);
    document.addEventListener('visibilitychange', sync);
    root.addEventListener('resize', resize); // zoom ou troca de tela muda o devicePixelRatio sem mudar o tamanho em CSS
    if (reduced.addEventListener) reduced.addEventListener('change', handleReduced);

    const controller = {
      pause() {
        paused = true;
        sync();
      },
      resume() {
        paused = false;
        sync();
      },
      stop() {
        if (stopped) return;
        stopped = true;
        halt();
        sizes.disconnect();
        views.disconnect();
        document.removeEventListener('visibilitychange', sync);
        root.removeEventListener('resize', resize);
        if (reduced.removeEventListener) reduced.removeEventListener('change', handleReduced);
        if (active.get(canvas) === controller) active.delete(canvas);
      },
    };
    active.set(canvas, controller);
    resize();
    draw();
    sync();
    return controller;
  }

  const api = { start };
  // Só para testes: o motor e o desenho de um estado, sem relógio.
  Object.defineProperty(api, '_internals', { value: { Engine, Painter, seams, TICKS_PER_MS, MOVE_TICKS, PAUSE_TICKS, generateBoard, contextOf, moonIllumination, drawPiece, toroidalDistance, near } });
  root.BauhausCardBack = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
