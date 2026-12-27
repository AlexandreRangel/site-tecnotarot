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
 *   BauhausCardBack.start(canvas, { seed })
 *     Desenha e anima o verso no canvas. `seed` (inteiro ou BigInt) é opcional: a mesma semente repete o mesmo jogo.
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
    constructor(seed) {
      this.below = splitMix64(seed);
      this.nowMs = 0; // sempre inteiro
      this.moves = 0;
      this.revision = 0; // muda quando uma peça levanta ou pousa
      this.pieces = TILES.map((_, i) => (EMPTY_CELLS.includes(i) ? -1 : i)); // -1: vazio ou em voo
      this.quarters = TILES.map(() => 0);
      this.holes = EMPTY_CELLS.map((cell, index) => ({ index, cell, startTick: 0, move: null }));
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

  // Desenho ---------------------------------------------------------------------------------------------------------

  const SIDE = CELL - 2 * INSET;
  // Nas peças de duas cores, a 2ª entra só este tanto por baixo da 1ª. O bastante para o papel não aparecer entre elas, e
  // sem chegar às bordas da 1ª, onde deixaria um fio da sua cor.
  const UNDERLAP = 8;

  function fillShape(ctx, color, build) {
    if (!color) return;
    ctx.fillStyle = color;
    ctx.beginPath();
    build();
    ctx.fill();
  }

  /** Uma peça em volta do centro. As formas são definidas no giro 0 e giradas no sentido horário. */
  function drawPiece(ctx, at, bleed) {
    const code = TILES[at.piece];
    const own = Number(code[code.length - 1]) || 0;
    const a = INKS[code[1]];
    const b = INKS[code[2]];
    const mask = seams(at.cell, at.quarter + own);
    // O lado numa junção passa da célula, por cima da vizinha; os outros mantêm o recuo.
    const grow = [0, 1, 2, 3].map((side) => ((mask >> side) & 1 ? (INSET + bleed) * at.joined : 0));
    const full = () => ctx.rect(0, 0, SIDE, SIDE);
    const left = () => ctx.rect(0, 0, SIDE / 2, SIDE);
    const disc = () => ctx.arc(SIDE / 2, SIDE / 2, SIDE / 2, 0, 2 * Math.PI);
    ctx.save();
    ctx.translate(at.x, at.y);
    ctx.rotate(((at.degrees + own * 90) * Math.PI) / 180);
    ctx.scale(at.scale, at.scale);
    ctx.translate(-SIDE / 2 - grow[3], -SIDE / 2 - grow[0]);
    ctx.scale((SIDE + grow[3] + grow[1]) / SIDE, (SIDE + grow[0] + grow[2]) / SIDE);
    switch (code[0]) {
      case 'S': // quadrado
        fillShape(ctx, a, full);
        break;
      case 'C': // círculo
        fillShape(ctx, a, disc);
        break;
      case 'Q': // quarto de círculo no canto de cima, à esquerda
        fillShape(ctx, a, () => {
          ctx.moveTo(0, 0);
          ctx.arc(0, 0, SIDE, 0, Math.PI / 2);
          ctx.closePath();
        });
        break;
      case 'T': // diagonal "\": 1ª cor embaixo à esquerda, 2ª em cima à direita
        fillShape(ctx, b, () => {
          if (a) {
            ctx.moveTo(SIDE - UNDERLAP, SIDE);
            ctx.lineTo(0, UNDERLAP);
          }
          ctx.lineTo(0, 0);
          ctx.lineTo(SIDE, 0);
          ctx.lineTo(SIDE, SIDE);
          ctx.closePath();
        });
        fillShape(ctx, a, () => {
          ctx.moveTo(0, 0);
          ctx.lineTo(SIDE, SIDE);
          ctx.lineTo(0, SIDE);
          ctx.closePath();
        });
        break;
      case 'H': // 1ª cor na metade esquerda, 2ª na direita
        fillShape(ctx, b, () => ctx.rect(SIDE / 2 - (a ? UNDERLAP : 0), 0, SIDE / 2 + (a ? UNDERLAP : 0), SIDE));
        fillShape(ctx, a, left);
        break;
      case 'D': // reta à esquerda, meio disco à direita
        fillShape(ctx, a, left);
        fillShape(ctx, a, disc);
        break;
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
          drawPiece(ctx, { piece, ...CENTERS[cell], degrees: quarter * 90, scale: 1, cell, quarter, joined: 1 }, bleed);
        });
        ctx.restore();
        this.revision = engine.revision;
      }
      this.ctx.drawImage(rest, 0, 0);
      enterGrid(this.ctx, width, height);
      for (const mover of engine.movers()) drawPiece(this.ctx, mover, bleed);
      this.ctx.restore();
    }
  }

  // Ciclo de vida ---------------------------------------------------------------------------------------------------

  const active = new WeakMap();

  function randomSeed() {
    return BigInt(Math.floor(Math.random() * Number.MAX_SAFE_INTEGER));
  }

  function start(canvas, options) {
    const { seed = randomSeed() } = options || {};
    const previous = active.get(canvas);
    if (previous) previous.stop();

    const engine = new Engine(seed);
    const still = new Engine(seed); // composição inicial, para prefers-reduced-motion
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
  Object.defineProperty(api, '_internals', { value: { Engine, Painter, seams, TICKS_PER_MS, MOVE_TICKS, PAUSE_TICKS } });
  root.BauhausCardBack = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
