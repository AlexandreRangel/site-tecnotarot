// Reading typography for the daily-card ficha (MYS-37).
// Mirrors tarot-app design-tokens.md t2434u / t2472u (ReadingLineBreaker + ReadingHyphenator):
// justified body; word space never below the natural space (floor, reading_min_word_space_fraction 1.0)
// and never above reading_max_word_space_letters (2.0) average letters (ceiling) unless no other
// arrangement exists; Knuth-Plass optimal breaks per paragraph; hyphenation with the TeX hyph-utf8
// patterns (pt, en-us, es, fr, de-1996, it, nl, ru, tr): words >= 6 letters, >= 2 letters before and
// >= 3 after the hyphen, at most 2 hyphenated lines in a row. The last line stays left aligned.
// Needed on the web because Chrome ships no hyphenation dictionaries (hyphens: auto does nothing there).
// Progressive enhancement: without JS, or on failure, the CSS rules apply unchanged.
(() => {
  "use strict";

  const PATTERN_FILES = { pt: "pt", en: "en-us", es: "es", fr: "fr", de: "de-1996", it: "it", nl: "nl", ru: "ru", tr: "tr" };
  // Scripts that keep native line breaking (same list as the ficha's .ficha-no-track).
  const NATIVE_BREAK_LOCALES = new Set(["ar", "he", "hi", "ja", "ko", "th", "zh-Hans", "zh-Hant"]);
  const CYRILLIC = new Set(["ru", "uk", "bg", "sr", "be"]);
  const LATIN_SAMPLE = "abcdefghijklmnopqrstuvwxyz";
  const CYRILLIC_SAMPLE = "абвгдежзийклмнопрстуфхцчшщъыьэюя";

  const MAX_WORD_SPACE_LETTERS = 2.0;
  const MIN_WORD_SPACE_FRACTION = 1.0;
  const LINE_PENALTY = 10;
  const HYPHEN_PENALTY = 50;
  const DOUBLE_HYPHEN_DEMERITS = 3000;
  const FINAL_HYPHEN_DEMERITS = 5000;
  const ADJACENT_FITNESS_DEMERITS = 3000;
  const MAX_CONSECUTIVE_HYPHENS = 2;
  const MIN_WORD_LETTERS = 6;
  const MIN_LEFT = 2;
  const MIN_RIGHT = 3;
  const OVER_DEMERITS = 1e8;
  const OVERFULL_DEMERITS = 1e14;
  const EPS = 1e-3;
  const SHY = "\u00AD";

  const hyphenators = new Map();
  let measureCanvas = null;

  // ---------------------------------------------------------------- hyphenation (Knuth-Liang)
  function parseTex(tex) {
    const clean = tex.split("\n").map((l) => { const i = l.indexOf("%"); return i >= 0 ? l.slice(0, i) : l; }).join("\n");
    const block = (cmd) => {
      const at = clean.indexOf(cmd + "{");
      if (at < 0) return [];
      const open = at + cmd.length + 1;
      const close = clean.indexOf("}", open);
      if (close < 0) return [];
      return clean.slice(open, close).split(/\s+/).filter(Boolean);
    };
    const patterns = new Map();
    let maxPattern = 0;
    for (const tok of block("\\patterns")) {
      let letters = "";
      const values = [];
      let pending = 0;
      for (const c of tok) {
        if (c >= "0" && c <= "9") pending = c.charCodeAt(0) - 48;
        else { values.push(pending); pending = 0; letters += c.toLowerCase(); }
      }
      values.push(pending);
      patterns.set(letters, values);
      maxPattern = Math.max(maxPattern, letters.length);
    }
    const exceptions = new Map();
    for (const tok of block("\\hyphenation")) {
      let word = "";
      const pts = [];
      for (const c of tok) { if (c === "-") pts.push(word.length); else word += c.toLowerCase(); }
      exceptions.set(word, pts);
    }
    const cache = new Map();
    return {
      points(word) {
        const chars = Array.from(word);
        if (chars.length < MIN_WORD_LETTERS) return [];
        if (cache.has(word)) return cache.get(word);
        const lower = chars.map((c) => (c === "\u2019" ? "'" : c.toLowerCase()));
        let res = exceptions.get(lower.join(""));
        if (!res) {
          const dotted = ["."].concat(lower, ["."]);
          const values = new Array(dotted.length + 1).fill(0);
          for (let s = 0; s < dotted.length; s++) {
            const longest = Math.min(maxPattern, dotted.length - s);
            let key = "";
            for (let len = 1; len <= longest; len++) {
              key += dotted[s + len - 1];
              const p = patterns.get(key);
              if (!p) continue;
              for (let k = 0; k < p.length; k++) if (p[k] > values[s + k]) values[s + k] = p[k];
            }
          }
          res = [];
          for (let p = 1; p < lower.length; p++) if (values[p + 1] % 2 === 1) res.push(p);
        }
        const kept = res.filter((p) => p >= MIN_LEFT && chars.length - p >= MIN_RIGHT);
        if (cache.size > 4096) cache.clear();
        cache.set(word, kept);
        return kept;
      },
    };
  }

  function loadHyphenator(locale) {
    const tag = PATTERN_FILES[(locale || "").split("-")[0].toLowerCase()];
    if (!tag) return Promise.resolve(null);
    if (!hyphenators.has(tag)) {
      hyphenators.set(tag, fetch("/assets/hyphenation/hyph-" + tag + ".tex")
        .then((r) => (r.ok ? r.text() : Promise.reject(new Error("hyph " + r.status))))
        .then(parseTex)
        .catch(() => null));
    }
    return hyphenators.get(tag);
  }

  const LETTER_RE = /\p{L}/u;
  const WORD_CHAR_RE = /[\p{L}\p{M}'\u2019]/u;

  // Hyphen offsets (char indices) inside a token; only pure letter words (apostrophes inside) qualify.
  function tokenHyphens(token, hyph) {
    if (!hyph) return [];
    const chars = Array.from(token);
    let a = 0;
    let b = chars.length;
    while (a < b && !LETTER_RE.test(chars[a])) a++;
    while (b > a && !LETTER_RE.test(chars[b - 1])) b--;
    if (b - a < MIN_WORD_LETTERS) return [];
    for (let i = a; i < b; i++) if (!WORD_CHAR_RE.test(chars[i])) return [];
    const core = chars.slice(a, b).join("");
    return hyph.points(core).map((p) => a + p).filter((off) => {
      const left = chars.slice(0, off).filter((c) => LETTER_RE.test(c)).length;
      const right = chars.slice(off).filter((c) => LETTER_RE.test(c)).length;
      return left >= MIN_LEFT && right >= MIN_RIGHT;
    });
  }

  // ---------------------------------------------------------------- paragraph model
  function flatten(p) {
    const chars = [];
    const walk = (node, bold) => {
      for (const child of node.childNodes) {
        if (child.nodeType === 3) {
          for (const ch of child.data) chars.push({ ch, bold });
        } else if (child.nodeType === 1) {
          if (child.classList && child.classList.contains("tt-line")) {
            walk(child, bold);
            continue;
          }
          if (child.tagName === "BR") { chars.push({ ch: " ", bold }); continue; }
          const w = parseInt(getComputedStyle(child).fontWeight, 10);
          walk(child, bold || child.tagName === "STRONG" || child.tagName === "B" || w >= 600);
        }
      }
    };
    walk(p, false);
    const out = [];
    for (const c of chars) {
      if (c.ch === SHY) continue;
      if (/\s/.test(c.ch)) {
        if (out.length && out[out.length - 1].ch !== " ") out.push({ ch: " ", bold: false });
      } else out.push(c);
    }
    while (out.length && out[out.length - 1].ch === " ") out.pop();
    return out;
  }

  function makeMeasurer(p) {
    const cs = getComputedStyle(p);
    if (!measureCanvas) measureCanvas = document.createElement("canvas");
    const ctx = measureCanvas.getContext("2d");
    const regular = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const bold = `${cs.fontStyle} 600 ${cs.fontSize} ${cs.fontFamily}`;
    const ls = parseFloat(cs.letterSpacing) || 0;
    const measure = (chars, from, to) => {
      let w = 0;
      let i = from;
      while (i < to) {
        const b = chars[i].bold;
        let s = "";
        while (i < to && chars[i].bold === b) { s += chars[i].ch; i++; }
        ctx.font = b ? bold : regular;
        w += ctx.measureText(s).width + ls * Array.from(s).length;
      }
      return w;
    };
    ctx.font = regular;
    const spaceW = ctx.measureText(" ").width + ls;
    const hyphenW = ctx.measureText("-").width + ls;
    const langEl = p.closest("[lang]") || document.documentElement;
    const lang = langEl.lang || "en";
    const sample = CYRILLIC.has(lang.split("-")[0].toLowerCase()) ? CYRILLIC_SAMPLE : LATIN_SAMPLE;
    const letters = Array.from(sample);
    const letterW = (ctx.measureText(sample).width + ls * letters.length) / letters.length;
    return { measure, spaceW, hyphenW, letterW, cs };
  }

  // ---------------------------------------------------------------- Knuth-Plass
  function breakParagraph(tokens, width, indent, m) {
    // Breakpoint: { tok, off, hyphen, start }. Line ends after token tok's first `off` chars
    // (off = token length for a break at the following space).
    const bps = [{ tok: 0, off: 0, hyphen: false, start: true }];
    tokens.forEach((t, i) => {
      for (const h of t.hyphens) bps.push({ tok: i, off: h, hyphen: true });
      bps.push({ tok: i, off: t.chars.length, hyphen: false });
    });
    const n = bps.length;
    const last = n - 1;

    function content(a, b) {
      const A = bps[a];
      const B = bps[b];
      let startTok = A.tok;
      let startOff = A.off;
      if (!A.start && !A.hyphen) { startTok = A.tok + 1; startOff = 0; }
      let w = 0;
      if (startTok === B.tok) {
        w += m.measure(tokens[B.tok].chars, startOff, B.off);
      } else {
        w += m.measure(tokens[startTok].chars, startOff, tokens[startTok].chars.length);
        for (let k = startTok + 1; k < B.tok; k++) {
          w += tokens[k].width;
          w += m.spaceW;
        }
        if (B.tok < tokens.length) {
          w += m.spaceW;
          w += m.measure(tokens[B.tok].chars, 0, B.off);
        }
      }
      if (B.hyphen) w += m.hyphenW;
      return w;
    }
    function gaps(a, b) {
      const A = bps[a];
      const B = bps[b];
      let startTok = A.tok;
      if (!A.start && !A.hyphen) startTok = A.tok + 1;
      return Math.max(0, B.tok - startTok);
    }

    const minGap = m.spaceW * MIN_WORD_SPACE_FRACTION;
    const maxGap = m.letterW * MAX_WORD_SPACE_LETTERS;

    function lineEval(a, b, first) {
      const isLast = b === last;
      const avail = width - (first ? indent : 0);
      const c = content(a, b);
      const g = gaps(a, b);
      const slack = avail - c - g * minGap;
      let gap = minGap;
      let over = false;
      let badness = 0;
      const overfull = slack < -EPS;
      if (!isLast) {
        if (g === 0) {
          over = slack > EPS;
          badness = over ? 10000 : 0;
        } else {
          gap = (avail - c) / g;
          if (gap > maxGap + EPS) over = true;
          const r = Math.max(0, slack) / Math.max(g * minGap, 1e-6);
          badness = Math.min(10000, 100 * r * r * r);
        }
      }
      return { isLast, gap, over, overfull, badness, g };
    }

    const fitness = (gap, g) => {
      if (g === 0) return 1;
      const r = (gap - minGap) / Math.max(minGap, 1e-6);
      if (r < 0.25) return 0;
      if (r < 1.0) return 1;
      if (r < 2.5) return 2;
      return 3;
    };

    let active = [{ bp: 0, hyph: false, consec: 0, fit: 1, demerits: 0, prev: null }];
    for (let b = 1; b < n; b++) {
      const B = bps[b];
      const cands = [];
      const relaxed = [];
      for (const node of active) {
        const a = node.bp;
        const ev = lineEval(a, b, a === 0);
        let d = (LINE_PENALTY + ev.badness) ** 2;
        if (B.hyphen) d += HYPHEN_PENALTY ** 2;
        if (B.hyphen && node.hyph) d += DOUBLE_HYPHEN_DEMERITS;
        if (ev.isLast && node.hyph) d += FINAL_HYPHEN_DEMERITS;
        if (ev.over) d += OVER_DEMERITS * (ev.g === 0 ? 2 : Math.max(1, ev.gap / maxGap));
        if (ev.overfull) d += OVERFULL_DEMERITS;
        const fit = ev.isLast ? 1 : fitness(ev.gap, ev.g);
        if (Math.abs(fit - node.fit) > 1) d += ADJACENT_FITNESS_DEMERITS;
        const consec = B.hyphen ? node.consec + 1 : 0;
        const cand = { bp: b, hyph: B.hyphen, consec, fit, demerits: node.demerits + d, prev: node };
        relaxed.push(cand);
        if (consec <= MAX_CONSECUTIVE_HYPHENS) cands.push(cand);
      }
      const pool = cands.length ? cands : relaxed;
      pool.sort((x, y) => x.demerits - y.demerits);
      const keep = [];
      const perClass = new Map();
      for (const c of pool) {
        const k = c.fit * 10 + Math.min(c.consec, 3);
        const cnt = perClass.get(k) || 0;
        if (cnt < 3) { keep.push(c); perClass.set(k, cnt + 1); }
        if (keep.length >= 12) break;
      }
      // Keep every earlier breakpoint reachable (a later line may start there) plus the best ways to end here.
      active = active.concat(keep);
      // Drop breakpoints that can no longer start a feasible line (even the next breakpoint overflows).
      if (b + 1 < n) {
        active = active.filter((nd) => nd.bp === b || !lineEval(nd.bp, b + 1, nd.bp === 0).overfull || nd.bp === b);
      }
    }
    // Earlier breakpoints stay active, so pick the best path that reaches the paragraph end.
    const finals = active.filter((nd) => nd.bp === last);
    finals.sort((x, y) => x.demerits - y.demerits);
    const chain = [];
    let node = finals[0];
    while (node && node.prev) { chain.push(node); node = node.prev; }
    chain.reverse();
    const lines = [];
    let a = 0;
    for (const nd of chain) {
      const ev = lineEval(a, nd.bp, a === 0);
      lines.push({ a, b: nd.bp, gap: ev.gap, last: ev.isLast, over: ev.over });
      a = nd.bp;
    }
    return { lines, bps };
  }

  // ---------------------------------------------------------------- rendering
  function escapeHtml(s) {
    return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  function renderChars(chars, from, to) {
    let html = "";
    let i = from;
    let open = false;
    while (i < to) {
      const b = chars[i].bold;
      let s = "";
      while (i < to && chars[i].bold === b) { s += chars[i].ch; i++; }
      if (b && !open) { html += '<strong class="ficha-lead-in">'; open = true; }
      if (!b && open) { html += "</strong>"; open = false; }
      html += escapeHtml(s);
    }
    if (open) html += "</strong>";
    return html;
  }

  function restore(p) {
    if (p.classList.contains("tt-lined") && p.dataset.ttOriginal != null) {
      p.innerHTML = p.dataset.ttOriginal;
      p.classList.remove("tt-lined");
    }
  }

  function contentWidth(p, cs) {
    return p.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
  }

  function layoutParagraph(p, hyph) {
    restore(p);
    p.dataset.ttOriginal = p.innerHTML;
    const flat = flatten(p);
    if (!flat.length) return;
    const m = makeMeasurer(p);
    const cs = m.cs;

    const tokens = [];
    let cur = [];
    const pushTok = () => { if (cur.length) { tokens.push({ chars: cur, text: cur.map((c) => c.ch).join("") }); cur = []; } };
    for (const c of flat) { if (c.ch === " ") pushTok(); else cur.push(c); }
    pushTok();
    for (const t of tokens) {
      t.width = m.measure(t.chars, 0, t.chars.length);
      t.hyphens = tokenHyphens(t.text, hyph);
    }
    const width = contentWidth(p, cs);
    const indent = parseFloat(cs.textIndent) || 0;
    if (!(width > 40) || !tokens.length) return;

    const { lines, bps } = breakParagraph(tokens, width, indent, m);
    if (!lines.length) return;

    const html = [];
    lines.forEach((ln, li) => {
      const A = bps[ln.a];
      const B = bps[ln.b];
      let startTok = A.tok;
      let startOff = A.off;
      if (!A.start && !A.hyphen) { startTok = A.tok + 1; startOff = 0; }
      let inner = "";
      if (startTok === B.tok) {
        inner += renderChars(tokens[B.tok].chars, startOff, B.off);
      } else {
        inner += renderChars(tokens[startTok].chars, startOff, tokens[startTok].chars.length);
        for (let k = startTok + 1; k < B.tok; k++) inner += " " + renderChars(tokens[k].chars, 0, tokens[k].chars.length);
        if (B.tok < tokens.length) inner += " " + renderChars(tokens[B.tok].chars, 0, B.off);
      }
      if (B.hyphen) inner += "-";
      const style = [];
      if (li === 0 && indent) style.push(`text-indent:${indent}px`);
      html.push(`<span class="tt-line${ln.last ? " tt-last" : ""}"${style.length ? ` style="${style.join(";")}"` : ""}>${inner}</span>`);
    });
    p.innerHTML = html.join("");
    p.classList.add("tt-lined");
    p.dataset.ttWidth = String(Math.round(width));
    p.dataset.ttLines = String(lines.length);
    p.dataset.ttOver = String(lines.filter((l) => l.over).length);
  }

  // ---------------------------------------------------------------- orchestration
  let scheduled = 0;
  let running = false;

  function currentLocale(root) {
    return root.getAttribute("lang") || document.documentElement.lang || "en";
  }

  function flipInProgress() {
    const section = document.getElementById("daily-draw");
    return Boolean(section && section.classList.contains("is-daily-flipping"));
  }

  async function layoutAll() {
    const root = document.getElementById("daily-ficha");
    if (!root || flipInProgress()) return;
    const locale = currentLocale(root);
    const paragraphs = Array.from(root.querySelectorAll(".ficha-body p"));
    if (!paragraphs.length) return;
    if (NATIVE_BREAK_LOCALES.has(locale) || root.classList.contains("ficha-no-track")) {
      running = true;
      paragraphs.forEach(restore);
      running = false;
      return;
    }
    const hyph = await loadHyphenator(locale);
    if (document.fonts && document.fonts.ready) { try { await document.fonts.ready; } catch (e) { /* ignore */ } }
    // The reading layout is expensive; do it after the card has finished turning.
    if (flipInProgress()) return;
    running = true;
    try {
      for (const p of paragraphs) {
        if (p.classList.contains("tt-lined")) {
          const cs = getComputedStyle(p);
          if (p.dataset.ttWidth === String(Math.round(contentWidth(p, cs))) && p.dataset.ttLocale === locale) continue;
        }
        try {
          layoutParagraph(p, hyph);
          p.dataset.ttLocale = locale;
        } catch (e) {
          restore(p);
        }
      }
    } finally {
      running = false;
    }
  }

  function schedule() {
    cancelAnimationFrame(scheduled);
    scheduled = requestAnimationFrame(() => layoutAll());
  }

  function init() {
    const root = document.getElementById("daily-ficha");
    if (!root) return;
    const setLang = () => {
      const lang = document.documentElement.lang || "en";
      if (root.getAttribute("lang") !== lang) root.setAttribute("lang", lang);
    };
    setLang();
    new MutationObserver(() => {
      if (running) return;
      setLang();
      schedule();
    }).observe(root, { childList: true, subtree: true });
    new MutationObserver(() => { setLang(); schedule(); })
      .observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
    if (typeof ResizeObserver !== "undefined") {
      let lastW = 0;
      new ResizeObserver((entries) => {
        const w = Math.round(entries[0].contentRect.width);
        if (w !== lastW) { lastW = w; schedule(); }
      }).observe(root);
    } else {
      window.addEventListener("resize", schedule);
    }
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(schedule);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();

  window.TecnoReadingTypography = { relayout: schedule };
})();
