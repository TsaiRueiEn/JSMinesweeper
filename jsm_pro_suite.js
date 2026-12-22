/**
 * ============================================================================
 * JSMinesweeper Pro Suite (GitHub Pages 專用最終版 v2.0)
 * ----------------------------------------------------------------------------
 * 使用方式：
 *   1. Fork https://github.com/DavidNHill/JSMinesweeper
 *   2. 將本檔案 (jsm_pro_suite.js) 上傳至倉庫根目錄（與 index.html 同層）
 *   3. 在 index.html 的 </body> 前加入一行：
 *      <script src="jsm_pro_suite.js" defer></script>
 *   4. 開啟 GitHub Pages 即可透過免費 HTTPS 網址直接使用！
 *
 * 核心特色：
 *   - 100% 沿用 GitHub 原版 DavidNHill/JSMinesweeper 求解核心
 *   - 全自動無限跑盤 + 即時 Solved 3BV / Clicks 效率 (Efficiency %) 統計與雙曲線趨勢圖
 *   - 停止復歸安全彈窗（保留本次 / 刪除本次 / 清空全部）+ 近 10/50/100 場切換 + CSV 匯出
 *   - 整合電腦視覺自動找格線（2D 週期自相關 + 亞像素對齊）與抗彩邊中位數讀色，
 *     即時擷取外部網頁並自動送入左側原版 JSMinesweeper 分析器求解
 * ============================================================================
 */
(function () {
  "use strict";

  if (window.__JSM_PRO_SUITE_V2__) return;
  window.__JSM_PRO_SUITE_V2__ = true;

  const STORAGE_RECORDS = "jsm_pro_suite_records_v2";
  const STORAGE_BINDINGS = "jsm_pro_suite_bindings_v2";
  const STORAGE_CALIB = "jsm_pro_suite_calib_v2";

  // ==========================================================================
  // 1. 通用工具函式
  // ==========================================================================
  function probeGlobal(name) {
    if (name in window && window[name] !== undefined) return window[name];
    try {
      return (0, eval)(`typeof ${name} !== "undefined" ? ${name} : undefined`);
    } catch (_) {
      return undefined;
    }
  }

  function safeJSONParse(str, fallback) {
    try {
      return str ? JSON.parse(str) : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function formatDuration(sec) {
    if (!Number.isFinite(sec) || sec < 0) return "0.00s";
    if (sec < 60) return sec.toFixed(2) + "s";
    const m = Math.floor(sec / 60);
    const s = (sec % 60).toFixed(1).padStart(4, "0");
    return `${m}m ${s}s`;
  }

  function formatHMS(totalSec) {
    const s = Math.max(0, Math.floor(totalSec));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
    return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
  }

  function isInsideSuite(el) {
    return !!(el && el.closest && el.closest("#jsm-pro-root, #jsm-pro-toggle, #jsm-pro-modal, #jsmp-toast"));
  }

  function cssPath(el) {
    if (!el || el.nodeType !== 1) return "";
    if (el.id) return "#" + CSS.escape(el.id);
    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && cur !== document.body) {
      let sel = cur.tagName.toLowerCase();
      if (cur.id) {
        parts.unshift("#" + CSS.escape(cur.id));
        break;
      }
      let idx = 1;
      let sib = cur.previousElementSibling;
      while (sib) {
        if (sib.tagName === cur.tagName) idx++;
        sib = sib.previousElementSibling;
      }
      sel += `:nth-of-type(${idx})`;
      parts.unshift(sel);
      cur = cur.parentElement;
    }
    return parts.join(" > ");
  }

  function getLabelTextForInput(el) {
    if (!el) return "";
    const texts = [];
    if (el.id) {
      const lbl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (lbl) texts.push(lbl.textContent || "");
    }
    const parentLbl = el.closest("label");
    if (parentLbl) texts.push(parentLbl.textContent || "");
    if (el.nextSibling && el.nextSibling.textContent) texts.push(el.nextSibling.textContent);
    if (el.parentElement) texts.push(el.parentElement.textContent || "");
    texts.push(el.value || "", el.name || "", el.id || "", el.title || "", el.getAttribute("aria-label") || "");
    return texts.join(" ").replace(/\s+/g, " ").trim();
  }

  function fireClick(el) {
    if (!el) return false;
    try {
      el.click();
      return true;
    } catch (_) {
      try {
        el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
        return true;
      } catch (__) {
        return false;
      }
    }
  }

  function setCheckboxState(el, checked) {
    if (!el || el.type !== "checkbox") return false;
    if (!!el.checked !== !!checked) {
      el.checked = !!checked;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      try {
        if (typeof el.onclick === "function") el.onclick();
      } catch (_) {}
    }
    return true;
  }

  function setRadioOrSelect(el, valueMatch) {
    if (!el) return false;
    if (el.tagName === "SELECT") {
      for (const opt of el.options) {
        const txt = (opt.textContent + " " + opt.value).toLowerCase();
        if (valueMatch.test(txt)) {
          el.value = opt.value;
          el.dispatchEvent(new Event("change", { bubbles: true }));
          return true;
        }
      }
      return false;
    }
    if (el.type === "radio") {
      el.checked = true;
      el.dispatchEvent(new Event("change", { bubbles: true }));
      el.click();
      return true;
    }
    return fireClick(el);
  }

  function rgbDist(a, b) {
    const dr = a[0] - b[0];
    const dg = a[1] - b[1];
    const db = a[2] - b[2];
    return Math.sqrt(dr * dr + dg * dg + db * db);
  }

  function rgbToHsv(r, g, b) {
    const rn = r / 255, gn = g / 255, bn = b / 255;
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const d = max - min;
    let h = 0;
    if (d > 1e-6) {
      if (max === rn) h = 60 * (((gn - bn) / d) % 6);
      else if (max === gn) h = 60 * ((bn - rn) / d + 2);
      else h = 60 * ((rn - gn) / d + 4);
      if (h < 0) h += 360;
    }
    const s = max > 1e-6 ? d / max : 0;
    return { h, s, v: max, chroma: d * 255 };
  }

  function hueDist(h1, h2) {
    const d = Math.abs(h1 - h2) % 360;
    return d > 180 ? 360 - d : d;
  }

  function medianOf(arr) {
    if (!arr.length) return 0;
    const sorted = arr.slice().sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) * 0.5;
  }

  // ==========================================================================
  // 2. 原版 JSMinesweeper 智慧橋接層 (JSMBridge)
  // ==========================================================================
  const JSMBridge = {
    customSelectors: safeJSONParse(localStorage.getItem(STORAGE_BINDINGS), {}),
    controls: {},
    lastTileHash: "",
    inferredClicks: 0,
    prevRevealedCount: 0,
    prevFlaggedCount: 0,

    saveBindings() {
      localStorage.setItem(STORAGE_BINDINGS, JSON.stringify(this.customSelectors));
    },

    findControl(key, spec) {
      const customSel = this.customSelectors[key];
      if (customSel) {
        try {
          const found = document.querySelector(customSel);
          if (found && !isInsideSuite(found)) return found;
        } catch (_) {}
      }
      if (spec.ids) {
        for (const id of spec.ids) {
          const el = document.getElementById(id);
          if (el && !isInsideSuite(el)) return el;
        }
      }
      if (spec.selector) {
        const nodes = Array.from(document.querySelectorAll(spec.selector)).filter((n) => !isInsideSuite(n));
        if (spec.filter) {
          const hit = nodes.find(spec.filter);
          if (hit) return hit;
        }
        if (spec.regex) {
          for (const n of nodes) {
            const text = (
              n.tagName === "INPUT"
                ? getLabelTextForInput(n)
                : (n.textContent || n.value || n.title || n.id || "")
            ).replace(/\s+/g, " ").trim();
            if (spec.notRegex && spec.notRegex.test(text)) continue;
            if (spec.regex.test(text)) return n;
          }
        }
      }
      return null;
    },

    discover() {
      const canvases = Array.from(document.querySelectorAll("canvas")).filter((c) => !isInsideSuite(c));
      let mainCanvas = document.getElementById("myCanvas") || document.getElementById("boardCanvas");
      if (!mainCanvas && canvases.length > 0) {
        canvases.sort((a, b) => (b.width * b.height) - (a.width * a.height));
        mainCanvas = canvases[0];
      }

      const c = {};
      c.boardCanvas = this.findControl("boardCanvas", { ids: ["myCanvas", "boardCanvas"] }) || mainCanvas;

      c.btnNewGame = this.findControl("btnNewGame", {
        ids: ["NewGame", "newGame", "btnNewGame", "newgame"],
        selector: "button, input[type='button'], a",
        regex: /new\s*game|reset\s*board|restart/i,
      });

      c.btnPlayAgain = this.findControl("btnPlayAgain", {
        ids: ["PlayAgain", "playAgain", "playagain"],
        selector: "button, input[type='button']",
        regex: /play\s*again/i,
      });

      c.btnAnalyse = this.findControl("btnAnalyse", {
        ids: ["AnalysisButton", "doAnalysis", "analyse", "analyze", "btnAnalyse"],
        selector: "button, input[type='button']",
        regex: /^\s*analy[sz]e\s*$|do\s*analy[sz]is|run\s*solver/i,
        notRegex: /switch|mode|screen|player/i,
      });

      c.btnSwitchMode = this.findControl("btnSwitchMode", {
        ids: ["switchButton", "modeButton", "btnSwitchMode", "toggleMode"],
        selector: "button, input[type='button']",
        regex: /switch\s*to\s*analy|switch\s*to\s*play|analyser|analysis\s*mode|player\s*mode/i,
      });

      c.chkAutoPlay = this.findControl("chkAutoPlay", {
        ids: ["autoPlay", "autoplay", "chkAutoPlay"],
        selector: "input[type='checkbox']",
        regex: /auto\s*play/i,
      });

      c.chkAcceptGuesses = this.findControl("chkAcceptGuesses", {
        ids: ["acceptGuesses", "acceptguesses", "chkAcceptGuesses"],
        selector: "input[type='checkbox']",
        regex: /accept\s*guess/i,
      });

      c.chkFastMode = this.findControl("chkFastMode", {
        ids: ["fastPlay", "fastMode", "fastplay"],
        selector: "input[type='checkbox']",
        regex: /fast\s*(mode|play)/i,
      });

      c.chkShowHints = this.findControl("chkShowHints", {
        ids: ["showHints", "showhints"],
        selector: "input[type='checkbox']",
        regex: /show\s*hint/i,
      });

      c.chkNoGuess = this.findControl("chkNoGuess", {
        ids: ["noGuess", "noguess"],
        selector: "input[type='checkbox']",
        regex: /no\s*guess/i,
      });

      c.chkOpening = this.findControl("chkOpening", {
        ids: ["openingOnStart", "zeroStart", "safeStart", "opening"],
        selector: "input[type='checkbox']",
        regex: /opening\s*on\s*start|zero\s*start|first.*opening/i,
      });

      c.styleSelect = this.findControl("styleSelect", {
        ids: ["playStyle", "playstyle", "style"],
        selector: "select",
        filter: (s) => /efficienc|flag/i.test(s.textContent || ""),
      });

      c.radioStyleEff = this.findControl("radioStyleEff", {
        ids: ["eff", "efficiency", "styleEff"],
        selector: "input[type='radio']",
        regex: /efficiency/i,
        notRegex: /nf\s*efficiency|no\s*flag/i,
      });

      c.radioStyleNFEff = this.findControl("radioStyleNFEff", {
        ids: ["nfeff", "nfEfficiency", "styleNFEff"],
        selector: "input[type='radio']",
        regex: /nf\s*efficiency|no\s*flag.*efficiency/i,
      });

      c.radioStyleFlag = this.findControl("radioStyleFlag", {
        ids: ["flag", "flagging", "styleFlag"],
        selector: "input[type='radio']",
        regex: /flagging|style\s*-?\s*flag\b/i,
        notRegex: /no\s*flag|nf\b/i,
      });

      c.radioStyleNoFlag = this.findControl("radioStyleNoFlag", {
        ids: ["noflag", "noFlagging", "styleNoFlag"],
        selector: "input[type='radio']",
        regex: /no\s*flag/i,
        notRegex: /efficiency/i,
      });

      c.radioBeginner = this.findControl("radioBeginner", {
        ids: ["beginner"],
        selector: "input[type='radio'], button",
        regex: /beginner|9\s*x\s*9/i,
      });

      c.radioIntermediate = this.findControl("radioIntermediate", {
        ids: ["intermediate"],
        selector: "input[type='radio'], button",
        regex: /intermediate|16\s*x\s*16/i,
      });

      c.radioExpert = this.findControl("radioExpert", {
        ids: ["expert"],
        selector: "input[type='radio'], button",
        regex: /expert|30\s*x\s*16/i,
      });

      c.inputWidth = this.findControl("inputWidth", {
        ids: ["width", "boardWidth", "customWidth"],
        selector: "input[type='number'], input[type='text']",
        regex: /\bwidth\b/i,
      });

      c.inputHeight = this.findControl("inputHeight", {
        ids: ["height", "boardHeight", "customHeight"],
        selector: "input[type='number'], input[type='text']",
        regex: /\bheight\b/i,
      });

      c.inputMines = this.findControl("inputMines", {
        ids: ["mines", "numMines", "bombs", "customMines"],
        selector: "input[type='number'], input[type='text']",
        regex: /\bmines?\b|\bbombs?\b/i,
      });

      c.statusLog = this.findControl("statusLog", {
        ids: ["messageLine", "doc_log", "log", "gameStatus", "status"],
        selector: "textarea, #messageLine, .message, [id*='message'], [id*='status']",
      });

      this.controls = c;
      return c;
    },

    getBoardDims(b) {
      if (!b || typeof b !== "object") return { width: 0, height: 0, mines: 0 };
      let width = Number(
        typeof b.getWidth === "function" ? b.getWidth()
          : (b.width ?? b.cols ?? b.max_x ?? b.sizeX ?? 0)
      ) || 0;
      let height = Number(
        typeof b.getHeight === "function" ? b.getHeight()
          : (b.height ?? b.rows ?? b.max_y ?? b.sizeY ?? 0)
      ) || 0;
      const mines = Number(
        typeof b.getMines === "function" ? b.getMines()
          : (b.num_bombs ?? b.mines ?? b.bombCount ?? b.bombs ?? 99)
      ) || 99;
      if ((!width || !height) && Array.isArray(b.tiles) && b.tiles.length > 0) {
        let maxX = -1, maxY = -1;
        for (let i = 0; i < b.tiles.length; i++) {
          const t = b.tiles[i];
          if (!t) continue;
          const tx = typeof t.getX === "function" ? t.getX() : t.x;
          const ty = typeof t.getY === "function" ? t.getY() : t.y;
          if (typeof tx === "number" && tx > maxX) maxX = tx;
          if (typeof ty === "number" && ty > maxY) maxY = ty;
        }
        if (maxX >= 0 && maxY >= 0) {
          width = maxX + 1;
          height = maxY + 1;
        }
      }
      return { width, height, mines };
    },

    getTileAt(b, x, y, width) {
      if (!b) return null;
      if (typeof b.getTileXY === "function") return b.getTileXY(x, y);
      const idx = y * width + x;
      if (typeof b.getTile === "function") return b.getTile(idx);
      if (Array.isArray(b.tiles)) return b.tiles[idx] || null;
      return null;
    },

    isBoardLike(obj) {
      if (!obj || typeof obj !== "object" || obj instanceof Node || obj === window) return false;
      const hasTiles = Array.isArray(obj.tiles) || typeof obj.getTileXY === "function" || typeof obj.getTile === "function";
      if (!hasTiles) return false;
      const d = this.getBoardDims(obj);
      return d.width > 0 && d.height > 0;
    },

    getBoardObject() {
      const names = [
        "board", "masterBoard", "analysisBoard", "analyserBoard",
        "playerBoard", "gameBoard", "theBoard", "currentBoard", "clientBoard",
      ];
      for (const n of names) {
        const cand = probeGlobal(n);
        if (this.isBoardLike(cand)) return cand;
        if (cand && typeof cand === "object" && this.isBoardLike(cand.board)) return cand.board;
      }
      // 備援掃描 window 上的自訂物件（避免原版改名或包在主物件內）
      try {
        for (const k of Object.keys(window)) {
          if (k.startsWith("webkit") || k.startsWith("on") || k === "caches" || k === "frames" || k === "top" || k === "parent" || k === "self") continue;
          let v;
          try { v = window[k]; } catch (_) { continue; }
          if (this.isBoardLike(v)) return v;
          if (v && typeof v === "object" && !(v instanceof Node) && v !== window) {
            try {
              if (this.isBoardLike(v.board)) return v.board;
            } catch (_) {}
          }
        }
      } catch (_) {}
      return null;
    },

    scanGlobalsForDebug() {
      const hits = [];
      const re = /board|tile|solv|analy|mine|game|render|draw|canvas|play/i;
      const probeNames = [
        "board", "masterBoard", "analysisBoard", "analyserBoard", "gameBoard",
        "renderTiles", "doAnalysis", "updateMineCount", "newGame", "doNewGame",
        "analysisMode", "switchToAnalysis", "switchToPlayer", "solver", "Board", "Tile",
      ];
      for (const n of probeNames) {
        const v = probeGlobal(n);
        if (v !== undefined) {
          const kind = typeof v === "function" ? "fn" : (v && typeof v === "object" ? `obj(${Object.keys(v).slice(0, 6).join(",")})` : String(v));
          hits.push(`${n}:${kind}`);
        }
      }
      try {
        for (const k of Object.keys(window)) {
          if (!re.test(k) || k.startsWith("on") || k.startsWith("__JSM")) continue;
          if (probeNames.includes(k)) continue;
          let t = "?";
          try { t = typeof window[k]; } catch (_) {}
          hits.push(`win.${k}:${t}`);
          if (hits.length >= 28) break;
        }
      } catch (_) {}
      return hits;
    },

    lastSyncError: "",

    getStatusText() {
      const parts = [];
      if (this.controls.statusLog) {
        parts.push(this.controls.statusLog.value || this.controls.statusLog.textContent || "");
      }
      const extra = document.querySelectorAll("#messageLine, #status, #doc_log, textarea, p, span, div");
      for (const el of extra) {
        if (isInsideSuite(el) || el.children.length > 2) continue;
        const t = (el.value || el.textContent || "").trim();
        if (t.length > 2 && t.length < 220 && /won|lost|victory|boom|3bv|click|action|efficienc|solved|dead/i.test(t)) {
          parts.push(t);
        }
      }
      return parts.join(" | ");
    },

    isAnalysisMode() {
      const am = probeGlobal("analysisMode");
      if (typeof am === "boolean") return am;
      const btn = this.controls.btnSwitchMode;
      if (btn) {
        const txt = (btn.textContent || btn.value || "").toLowerCase();
        if (/player/.test(txt)) return true;
        if (/analy/.test(txt)) return false;
      }
      return false;
    },

    ensureMode(targetMode) {
      const cur = this.isAnalysisMode();
      if (targetMode === "analysis" && !cur) {
        const fn = probeGlobal("switchToAnalysis") || probeGlobal("toggleAnalysis");
        if (typeof fn === "function") {
          try { fn(); return true; } catch (_) {}
        }
        return fireClick(this.controls.btnSwitchMode);
      }
      if (targetMode === "player" && cur) {
        const fn = probeGlobal("switchToPlayer") || probeGlobal("toggleAnalysis");
        if (typeof fn === "function") {
          try { fn(); return true; } catch (_) {}
        }
        return fireClick(this.controls.btnSwitchMode);
      }
      return true;
    },

    applyPlayStyle(styleKey) {
      const c = this.controls;
      if (c.styleSelect) {
        const map = {
          eff: /^(?!.*nf).*efficienc/i,
          nfeff: /nf.*efficienc|no.*flag.*efficienc/i,
          flag: /^(?!.*no).*flag/i,
          noflag: /no.*flag/i,
        };
        if (setRadioOrSelect(c.styleSelect, map[styleKey])) return true;
      }
      if (styleKey === "eff" && c.radioStyleEff) return setRadioOrSelect(c.radioStyleEff);
      if (styleKey === "nfeff" && c.radioStyleNFEff) return setRadioOrSelect(c.radioStyleNFEff);
      if (styleKey === "flag" && c.radioStyleFlag) return setRadioOrSelect(c.radioStyleFlag);
      if (styleKey === "noflag" && c.radioStyleNoFlag) return setRadioOrSelect(c.radioStyleNoFlag);
      return false;
    },

    startNewGame() {
      this.inferredClicks = 0;
      this.prevRevealedCount = 0;
      this.prevFlaggedCount = 0;
      this.lastTileHash = "";

      const fn = probeGlobal("newGame") || probeGlobal("doNewGame");
      if (typeof fn === "function") {
        try { fn(); return true; } catch (_) {}
      }
      if (this.controls.btnNewGame) {
        return fireClick(this.controls.btnNewGame);
      }
      return false;
    },

    clickStartTileOnCanvas() {
      const canvas = this.controls.boardCanvas;
      if (!canvas) return false;
      const b = this.getBoardObject();
      const dims = this.getBoardDims(b);
      const w = dims.width || 30;
      const h = dims.height || 16;
      const opening = this.controls.chkOpening ? !!this.controls.chkOpening.checked : true;
      const tx = opening ? Math.min(3, Math.floor(w / 2)) : 0;
      const ty = opening ? Math.min(3, Math.floor(h / 2)) : 0;

      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      const cellW = rect.width / w;
      const cellH = rect.height / h;
      const clientX = rect.left + (tx + 0.5) * cellW;
      const clientY = rect.top + (ty + 0.5) * cellH;

      const opts = {
        bubbles: true,
        cancelable: true,
        view: window,
        button: 0,
        buttons: 1,
        clientX,
        clientY,
      };
      canvas.dispatchEvent(new MouseEvent("mousemove", opts));
      canvas.dispatchEvent(new MouseEvent("mousedown", opts));
      canvas.dispatchEvent(new MouseEvent("mouseup", { ...opts, buttons: 0 }));
      canvas.dispatchEvent(new MouseEvent("click", { ...opts, buttons: 0 }));
      return true;
    },

    triggerAnalyse() {
      this.lastSyncError = "";
      const fn = probeGlobal("doAnalysis") || probeGlobal("runAnalysis");
      if (typeof fn === "function") {
        try {
          fn();
          return true;
        } catch (err) {
          this.lastSyncError = "doAnalysis 執行錯誤: " + (err && err.message ? err.message : err);
        }
      }
      if (this.controls.btnAnalyse) {
        if (this.controls.btnAnalyse.disabled) {
          this.lastSyncError = "原版 Analyse 按鈕目前為停用狀態（盤面可能尚未通過合法檢查）";
          return false;
        }
        return fireClick(this.controls.btnAnalyse);
      }
      this.lastSyncError = "找不到原版 doAnalysis 函式或 Analyse 按鈕";
      return false;
    },

    readTile(t) {
      if (!t) return { covered: true, flagged: false, value: 0, bomb: false, exploded: false, prob: null, dead: false };
      const covered = typeof t.isCovered === "function" ? !!t.isCovered()
        : (typeof t.is_covered === "boolean" ? t.is_covered
          : (typeof t.covered === "boolean" ? t.covered : !t.revealed));
      const flagged = typeof t.isFlagged === "function" ? !!t.isFlagged()
        : !!(t.is_flagged || t.flagged || t.flag);
      const value = typeof t.getValue === "function" ? Number(t.getValue())
        : (typeof t.value === "number" ? t.value : 0);
      const bomb = typeof t.isBomb === "function" ? !!t.isBomb()
        : !!(t.is_bomb || t.bomb || t.isMine || t.mine);
      const exploded = typeof t.isExploded === "function" ? !!t.isExploded()
        : !!(t.exploded || t.blasted || t.boom || (bomb && !covered && !flagged));
      const prob = typeof t.probability === "number" ? t.probability
        : (typeof t.mineProb === "number" ? t.mineProb : null);
      const dead = typeof t.isDead === "function" ? !!t.isDead() : !!t.dead;
      return { covered, flagged, value, bomb, exploded, prob, dead };
    },

    compute3BV(width, height, tilesInfo) {
      const idx = (x, y) => y * width + x;
      const inBounds = (x, y) => x >= 0 && x < width && y >= 0 && y < height;

      // 1. 計算已解 Solved 3BV（只統計目前已翻開格）
      const revZeroVisited = new Uint8Array(width * height);
      const nearRevZero = new Uint8Array(width * height);
      let solved3BV = 0;

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = idx(x, y);
          const t = tilesInfo[i];
          if (!t.covered && !t.bomb && t.value === 0 && !revZeroVisited[i]) {
            solved3BV++;
            const q = [[x, y]];
            revZeroVisited[i] = 1;
            while (q.length) {
              const [cx, cy] = q.pop();
              for (let dy = -1; dy <= 1; dy++) {
                for (let dx = -1; dx <= 1; dx++) {
                  const nx = cx + dx, ny = cy + dy;
                  if (!inBounds(nx, ny)) continue;
                  const ni = idx(nx, ny);
                  nearRevZero[ni] = 1;
                  const nt = tilesInfo[ni];
                  if (!nt.covered && !nt.bomb && nt.value === 0 && !revZeroVisited[ni]) {
                    revZeroVisited[ni] = 1;
                    q.push([nx, ny]);
                  }
                }
              }
            }
          }
        }
      }
      for (let i = 0; i < width * height; i++) {
        const t = tilesInfo[i];
        if (!t.covered && !t.bomb && t.value > 0 && !nearRevZero[i]) {
          solved3BV++;
        }
      }

      // 2. 計算全盤 Total 3BV（若原版已配置雷位）
      let hasAnyBombInfo = false;
      for (let i = 0; i < tilesInfo.length; i++) {
        if (tilesInfo[i].bomb) { hasAnyBombInfo = true; break; }
      }
      let total3BV = solved3BV;
      if (hasAnyBombInfo) {
        const realVal = new Int8Array(width * height);
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            const i = idx(x, y);
            if (tilesInfo[i].bomb) { realVal[i] = -1; continue; }
            let cnt = 0;
            for (let dy = -1; dy <= 1; dy++) {
              for (let dx = -1; dx <= 1; dx++) {
                const nx = x + dx, ny = y + dy;
                if (inBounds(nx, ny) && tilesInfo[idx(nx, ny)].bomb) cnt++;
              }
            }
            realVal[i] = cnt;
          }
        }
        const vis = new Uint8Array(width * height);
        const nearZero = new Uint8Array(width * height);
        let t3bv = 0;
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            const i = idx(x, y);
            if (realVal[i] === 0 && !vis[i]) {
              t3bv++;
              const q = [[x, y]];
              vis[i] = 1;
              while (q.length) {
                const [cx, cy] = q.pop();
                for (let dy = -1; dy <= 1; dy++) {
                  for (let dx = -1; dx <= 1; dx++) {
                    const nx = cx + dx, ny = cy + dy;
                    if (!inBounds(nx, ny)) continue;
                    const ni = idx(nx, ny);
                    nearZero[ni] = 1;
                    if (realVal[ni] === 0 && !vis[ni]) {
                      vis[ni] = 1;
                      q.push([nx, ny]);
                    }
                  }
                }
              }
            }
          }
        }
        for (let i = 0; i < width * height; i++) {
          if (realVal[i] > 0 && !nearZero[i]) t3bv++;
        }
        total3BV = Math.max(t3bv, solved3BV);
      }
      return { solved3BV, total3BV };
    },

    getBoardSnapshot() {
      const b = this.getBoardObject();
      const statusText = this.getStatusText();
      const dims = this.getBoardDims(b);

      if (!b || !dims.width || !dims.height) {
        return {
          connected: false,
          width: 0,
          height: 0,
          mines: 0,
          revealedCount: 0,
          flaggedCount: 0,
          state: "unknown",
          solved3BV: 0,
          total3BV: 0,
          clicks: 0,
          efficiency: 0,
          hash: "",
          statusText,
        };
      }

      const w = dims.width;
      const h = dims.height;
      const mines = dims.mines;
      const tilesInfo = new Array(w * h);

      let revealedCount = 0;
      let flaggedCount = 0;
      let explodedCount = 0;
      const hashParts = [];

      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const rawT = this.getTileAt(b, x, y, w);
          const info = this.readTile(rawT);
          tilesInfo[y * w + x] = info;
          if (!info.covered) {
            revealedCount++;
            if (info.exploded) explodedCount++;
            hashParts.push(info.exploded ? "X" : String(info.value));
          } else if (info.flagged) {
            flaggedCount++;
            hashParts.push("F");
          } else {
            hashParts.push(".");
          }
        }
      }

      const hash = hashParts.join("");

      if (revealedCount === 0 && flaggedCount === 0) {
        this.inferredClicks = 0;
      } else if (hash !== this.lastTileHash) {
        const dRev = Math.max(0, revealedCount - this.prevRevealedCount);
        const dFlag = Math.abs(flaggedCount - this.prevFlaggedCount);
        if (dFlag > 0) this.inferredClicks += dFlag;
        if (dRev > 0) this.inferredClicks += 1;
      }
      this.prevRevealedCount = revealedCount;
      this.prevFlaggedCount = flaggedCount;
      this.lastTileHash = hash;

      let nativeClicks = 0;
      const sumClickProps =
        Number(b.leftClicks || 0) +
        Number(b.rightClicks || 0) +
        Number(b.doubleClicks || 0) +
        Number(b.chords || 0);
      if (sumClickProps > 0) nativeClicks = sumClickProps;
      else if (typeof b.clicks === "number" && b.clicks > 0) nativeClicks = b.clicks;
      else if (typeof b.actions === "number" && b.actions > 0) nativeClicks = b.actions;
      else if (typeof b.getClicks === "function") {
        try { nativeClicks = Number(b.getClicks()) || 0; } catch (_) {}
      }

      const mClicks = statusText.match(/(?:clicks?|actions?)\s*[:=]\s*(\d+)/i);
      if (!nativeClicks && mClicks) nativeClicks = parseInt(mClicks[1], 10);

      const { solved3BV, total3BV } = this.compute3BV(w, h, tilesInfo);
      let finalTotal3BV = total3BV;
      const m3bv = statusText.match(/3bv\s*[:=]\s*(\d+)/i);
      if (m3bv) finalTotal3BV = Math.max(finalTotal3BV, parseInt(m3bv[1], 10));

      const clicks = nativeClicks > 0 ? nativeClicks : this.inferredClicks;
      let efficiency = clicks > 0 ? (solved3BV / clicks) * 100 : 0;

      let isLost = false;
      let isWon = false;

      if (typeof b.isDead === "function" && b.isDead()) isLost = true;
      else if (b.dead === true || b.exploded === true || explodedCount > 0) isLost = true;
      else if (/\b(?:game\s*lost|blasted|boom|you\s*lost)\b/i.test(statusText)) isLost = true;

      if (!isLost) {
        if (typeof b.isComplete === "function" && b.isComplete()) isWon = true;
        else if (typeof b.isWon === "function" && b.isWon()) isWon = true;
        else if (revealedCount > 0 && revealedCount >= w * h - mines) isWon = true;
        else if (/\b(?:game\s*won|victory|you\s*won)\b/i.test(statusText)) isWon = true;
      }

      const finalSolved3BV = isWon ? Math.max(solved3BV, finalTotal3BV) : solved3BV;
      if (clicks > 0) efficiency = (finalSolved3BV / clicks) * 100;

      let state = "ready";
      if (isLost) state = "lost";
      else if (isWon) state = "won";
      else if (revealedCount > 0 || flaggedCount > 0) state = "playing";

      return {
        connected: true,
        width: w,
        height: h,
        mines,
        revealedCount,
        flaggedCount,
        state,
        solved3BV: finalSolved3BV,
        total3BV: finalTotal3BV,
        clicks,
        efficiency,
        hash,
        tilesInfo,
        statusText,
      };
    },

    /**
     * 將螢幕擷取辨識出的盤面（含局部容錯遮蔽）直接寫入原版 JSMinesweeper Analyser 並呼叫原版求解
     * grid: Array<Array<string>> ('H' 未開, 'F' 旗子, '0'..'8' 數字)
     */
    syncToAnalyser(grid, cols, rows, totalMines, tolerant = true) {
      this.lastSyncError = "";
      this.ensureMode("analysis");
      const b = this.getBoardObject();
      if (!b) return { ok: false, reason: "找不到原版 JSM 的 board 物件", anomalies: new Set() };

      const d0 = this.getBoardDims(b);
      if (d0.width !== cols || d0.height !== rows) {
        if (this.controls.inputWidth) {
          this.controls.inputWidth.value = String(cols);
          this.controls.inputWidth.dispatchEvent(new Event("change", { bubbles: true }));
        }
        if (this.controls.inputHeight) {
          this.controls.inputHeight.value = String(rows);
          this.controls.inputHeight.dispatchEvent(new Event("change", { bubbles: true }));
        }
        if (this.controls.inputMines) {
          this.controls.inputMines.value = String(totalMines);
          this.controls.inputMines.dispatchEvent(new Event("change", { bubbles: true }));
        }
        if (cols === 30 && rows === 16 && this.controls.radioExpert) fireClick(this.controls.radioExpert);
        else if (cols === 16 && rows === 16 && this.controls.radioIntermediate) fireClick(this.controls.radioIntermediate);
        else if (cols === 9 && rows === 9 && this.controls.radioBeginner) fireClick(this.controls.radioBeginner);
        this.startNewGame();
      }

      const bNow = this.getBoardObject();
      const dNow = this.getBoardDims(bNow);
      if (!bNow || dNow.width !== cols || dNow.height !== rows) {
        return {
          ok: false,
          reason: `左側原版盤面尺寸 (${bNow ? `${dNow.width}×${dNow.height}` : "無"}) 與擷取規格 (${cols}×${rows}) 不符，請先在左側切換相同難度`,
          anomalies: new Set(),
        };
      }

      // 局部容錯預檢：若個別數字格因游標遮擋或誤判造成「鄰近旗數 > 數字」或「數字 > 鄰近旗+未開」，自動遮蔽為 'H' 避免整盤矛盾
      const workGrid = grid.map((row) => row.slice());
      const anomalies = new Set();
      if (tolerant) {
        for (let y = 0; y < rows; y++) {
          for (let x = 0; x < cols; x++) {
            const ch = workGrid[y][x];
            if (ch === "H" || ch === "F") continue;
            const val = parseInt(ch, 10);
            if (isNaN(val)) continue;
            let fCnt = 0;
            let hCnt = 0;
            for (let dy = -1; dy <= 1; dy++) {
              for (let dx = -1; dx <= 1; dx++) {
                if (!dx && !dy) continue;
                const nx = x + dx, ny = y + dy;
                if (nx < 0 || nx >= cols || ny < 0 || ny >= rows) continue;
                if (workGrid[ny][nx] === "F") fCnt++;
                else if (workGrid[ny][nx] === "H") hCnt++;
              }
            }
            if (val < fCnt || val > fCnt + hCnt) {
              anomalies.add(`${x},${y}`);
              workGrid[y][x] = "H";
            }
          }
        }
      }

      // 直接覆寫底層 Tile 屬性（完整相容原版 JSMinesweeper Tile 的 toggleFlag / setValueOnly / is_covered）
      let flagCount = 0;
      let writtenTiles = 0;
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const cell = workGrid[y][x];
          const t = this.getTileAt(bNow, x, y, cols);
          if (!t) continue;
          writtenTiles++;

          // 先統一清除舊旗幟狀態，避免原版 toggleFlag / 相鄰加減干擾
          if (typeof t.isFlagged === "function" && typeof t.toggleFlag === "function") {
            if (t.isFlagged()) t.toggleFlag();
          } else if (typeof t.setFlagged === "function") {
            t.setFlagged(false);
          } else {
            if ("is_flagged" in t) t.is_flagged = false;
            t.flagged = false;
            t.flag = false;
          }

          if (cell === "H") {
            if (typeof t.setCovered === "function") t.setCovered(true);
            else {
              if ("is_covered" in t) t.is_covered = true;
              t.covered = true;
            }
            // 注意：未開格不可呼叫 setValue(0)，因原版 setValue 會自動把格子設成已翻開
            if (typeof t.setValueOnly === "function") t.setValueOnly(0);
            else t.value = 0;
          } else if (cell === "F") {
            flagCount++;
            if (typeof t.setCovered === "function") t.setCovered(true);
            else {
              if ("is_covered" in t) t.is_covered = true;
              t.covered = true;
            }
            if (typeof t.setValueOnly === "function") t.setValueOnly(0);
            else t.value = 0;
            if (typeof t.toggleFlag === "function") t.toggleFlag();
            else if (typeof t.setFlagged === "function") t.setFlagged(true);
            else {
              if ("is_flagged" in t) t.is_flagged = true;
              t.flagged = true;
              t.flag = true;
            }
          } else {
            const val = parseInt(cell, 10) || 0;
            if (typeof t.setCovered === "function") t.setCovered(false);
            else {
              if ("is_covered" in t) t.is_covered = false;
              t.covered = false;
            }
            if (typeof t.setValueOnly === "function") t.setValueOnly(val);
            else if (typeof t.setValue === "function") t.setValue(val);
            else t.value = val;
          }
        }
      }

      const minesLeft = Math.max(0, totalMines - flagCount);
      if ("num_bombs" in bNow) bNow.num_bombs = totalMines;
      if ("mines" in bNow) bNow.mines = totalMines;
      if ("bombs_left" in bNow) bNow.bombs_left = minesLeft;
      if ("minesLeft" in bNow) bNow.minesLeft = minesLeft;

      // 呼叫原版剩餘雷數更新函式，確保原版 Analyser 合法性檢查與按鈕狀態同步更新
      const updMineFn = probeGlobal("updateMineCount");
      if (typeof updMineFn === "function") {
        try { updMineFn(minesLeft); } catch (_) {}
      }

      // 原版 renderTiles 必須傳入 bNow.tiles 才會真正重繪左側畫布
      const renderTilesFn = probeGlobal("renderTiles");
      if (typeof renderTilesFn === "function") {
        try {
          renderTilesFn(bNow.tiles || []);
        } catch (err) {
          this.lastSyncError = "renderTiles 錯誤: " + (err && err.message ? err.message : err);
        }
      } else {
        const fallbackRender = probeGlobal("drawBoard") || probeGlobal("render");
        if (typeof fallbackRender === "function") {
          try { fallbackRender(); } catch (_) {}
        }
      }

      const analysed = this.triggerAnalyse();
      if (!analysed && this.lastSyncError) {
        return { ok: false, reason: this.lastSyncError, flagCount, anomalies, writtenTiles };
      }
      return { ok: true, flagCount, anomalies, writtenTiles };
    },
  };

  // ==========================================================================
  // 3. 預覽畫布快速安全標記疊加（同時讀取原版 JSM 已算出的精確機率）
  // ==========================================================================
  function quickOverlaySolve(grid, cols, rows, totalMines, openingStart = true) {
    const safe = new Set();
    const mines = new Set();
    const probs = new Float32Array(cols * rows).fill(-1);
    const key = (x, y) => `${x},${y}`;
    const inB = (x, y) => x >= 0 && x < cols && y >= 0 && y < rows;

    let knownFlags = 0;
    let hiddenCount = 0;
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        if (grid[y][x] === "F") { knownFlags++; mines.add(key(x, y)); probs[y * cols + x] = 0; }
        else if (grid[y][x] === "H") hiddenCount++;
      }
    }

    // 全未開新局：依開局規則推薦 (3,3) 或 (0,0)
    if (hiddenCount === cols * rows && knownFlags === 0) {
      const sx = openingStart ? Math.min(3, Math.floor(cols / 2)) : 0;
      const sy = openingStart ? Math.min(3, Math.floor(rows / 2)) : 0;
      return {
        safe,
        mines,
        probs,
        bestGuess: { x: sx, y: sy, prob: openingStart ? 1 : 1 - totalMines / (cols * rows), isOpening: true },
      };
    }

    // 基礎邏輯 + 1-2 子集消去
    let changed = true;
    let iter = 0;
    while (changed && iter < 12) {
      changed = false;
      iter++;
      const constraints = [];
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const ch = grid[y][x];
          if (ch === "H" || ch === "F" || ch === "0") continue;
          const v = parseInt(ch, 10);
          if (isNaN(v)) continue;
          let mCnt = 0;
          const unk = [];
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              if (!dx && !dy) continue;
              const nx = x + dx, ny = y + dy;
              if (!inB(nx, ny)) continue;
              const k = key(nx, ny);
              if (grid[ny][nx] === "F" || mines.has(k)) mCnt++;
              else if (grid[ny][nx] === "H" && !safe.has(k)) unk.push(k);
            }
          }
          const rem = v - mCnt;
          if (rem < 0 || unk.length === 0) continue;
          if (rem === 0) {
            for (const k of unk) { safe.add(k); changed = true; }
          } else if (rem === unk.length) {
            for (const k of unk) { mines.add(k); changed = true; }
          } else {
            constraints.push({ set: new Set(unk), rem });
          }
        }
      }
      for (let i = 0; i < constraints.length; i++) {
        for (let j = 0; j < constraints.length; j++) {
          if (i === j) continue;
          const A = constraints[i], B = constraints[j];
          if (A.set.size >= B.set.size) continue;
          let sub = true;
          for (const k of A.set) { if (!B.set.has(k)) { sub = false; break; } }
          if (!sub) continue;
          const diff = [];
          for (const k of B.set) if (!A.set.has(k)) diff.push(k);
          const dRem = B.rem - A.rem;
          if (dRem === 0) {
            for (const k of diff) { safe.add(k); changed = true; }
          } else if (dRem === diff.length) {
            for (const k of diff) { mines.add(k); changed = true; }
          }
        }
      }
    }

    const b = JSMBridge.getBoardObject();
    const bDims = JSMBridge.getBoardDims(b);
    const remMines = Math.max(0, totalMines - mines.size);
    const remUnk = Math.max(1, hiddenCount - safe.size - (mines.size - knownFlags));
    const baseSafeProb = Math.max(0, Math.min(1, 1 - remMines / remUnk));

    let bestGuess = null;
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const i = y * cols + x;
        const k = key(x, y);
        if (grid[y][x] !== "H") continue;
        if (safe.has(k)) { probs[i] = 1; continue; }
        if (mines.has(k)) { probs[i] = 0; continue; }

        let pSafe = baseSafeProb;
        if (b && bDims.width === cols && bDims.height === rows) {
          const rawT = JSMBridge.getTileAt(b, x, y, cols);
          const tInfo = JSMBridge.readTile(rawT);
          if (tInfo.prob !== null && Number.isFinite(tInfo.prob)) {
            pSafe = Math.max(0, Math.min(1, 1 - tInfo.prob));
            if (pSafe >= 0.9999) safe.add(k);
            else if (pSafe <= 0.0001) mines.add(k);
          }
        }
        probs[i] = pSafe;
        if (!bestGuess || pSafe > bestGuess.prob) {
          bestGuess = { x, y, prob: pSafe };
        }
      }
    }

    return { safe, mines, probs, bestGuess };
  }

  // ==========================================================================
  // 4. 狀態管理
  // ==========================================================================
  const State = {
    records: safeJSONParse(localStorage.getItem(STORAGE_RECORDS), []),
    sessionId: "S_" + Date.now(),
    windowFilter: "all",
    activeTab: "runner",
    collapsed: false,

    // Auto Runner
    running: false,
    paused: false,
    playStyle: "eff",
    loopDelayMs: 60,
    gameStartMs: 0,
    lastChangeMs: 0,
    lastHash: "",
    recordedThisGame: false,
    kickedOffThisGame: false,
    nudgedThisGame: false,
    pollTimer: null,
    nextGameTimer: null,

    // Screen Capture & CV Auto-Detect
    capStream: null,
    capVideo: null,
    capAutoSync: false,
    capAutoDim: true,
    capTolerant: true,
    capZoomROI: false,
    capShowLabels: true,
    capTimer: null,
    capCols: 30,
    capRows: 16,
    capMines: 99,
    capPreset: "auto",
    capROI: { x: 40, y: 40, w: 600, h: 320 },
    capDragging: false,
    capDragStart: null,
    capCalibTarget: null,
    capCalibData: safeJSONParse(localStorage.getItem(STORAGE_CALIB), {}),
    capPendingFP: "",
    capStableFP: "",
    capLastGrid: null,
    capLastOverlay: null,
    capLastAnomalies: new Set(),

    // Element Picker
    pickingKey: null,
  };

  function saveRecords() {
    if (State.records.length > 5000) State.records = State.records.slice(-5000);
    localStorage.setItem(STORAGE_RECORDS, JSON.stringify(State.records));
  }

  function getFilteredRecords() {
    const all = State.records;
    if (State.windowFilter === "session") return all.filter((r) => r.sessionId === State.sessionId);
    if (State.windowFilter === "10") return all.slice(-10);
    if (State.windowFilter === "50") return all.slice(-50);
    if (State.windowFilter === "100") return all.slice(-100);
    return all;
  }

  function computeStats(list) {
    const n = list.length;
    if (n === 0) {
      return {
        total: 0, wins: 0, losses: 0, winRate: 0,
        avgTime: 0, bestWinTime: 0, totalTime: 0,
        avgEff: 0, maxEff: 0, maxStreak: 0,
      };
    }
    let wins = 0, totalTime = 0, bestWinTime = Infinity;
    let sumEff = 0, maxEff = 0, curStreak = 0, maxStreak = 0;

    for (const r of list) {
      const dur = (r.durationMs || 0) / 1000;
      totalTime += dur;
      sumEff += r.efficiency || 0;
      if ((r.efficiency || 0) > maxEff) maxEff = r.efficiency || 0;
      if (r.won) {
        wins++;
        curStreak++;
        if (curStreak > maxStreak) maxStreak = curStreak;
        if (dur < bestWinTime) bestWinTime = dur;
      } else {
        curStreak = 0;
      }
    }
    return {
      total: n,
      wins,
      losses: n - wins,
      winRate: (wins / n) * 100,
      avgTime: totalTime / n,
      bestWinTime: Number.isFinite(bestWinTime) ? bestWinTime : 0,
      totalTime,
      avgEff: sumEff / n,
      maxEff,
      maxStreak,
    };
  }

  // ==========================================================================
  // 5. 全自動無限跑盤引擎（驅動 100% 原版 JSMinesweeper）
  // ==========================================================================
  const AutoRunner = {
    start() {
      JSMBridge.discover();
      if (!JSMBridge.getBoardObject()) {
        UI.toast("⚠️ 尚未偵測到原版 board 物件，請先確認左側原版頁面已載入完成。");
      }
      if (!State.running) State.sessionId = "S_" + Date.now();
      State.running = true;
      State.paused = false;

      JSMBridge.ensureMode("player");
      JSMBridge.applyPlayStyle(State.playStyle);
      setCheckboxState(JSMBridge.controls.chkAutoPlay, true);
      setCheckboxState(JSMBridge.controls.chkAcceptGuesses, true);

      this.beginNextGame();
      if (State.pollTimer) clearInterval(State.pollTimer);
      State.pollTimer = setInterval(() => this.tick(), 65);
      UI.renderAll();
    },

    pause() {
      if (!State.running) return;
      State.paused = !State.paused;
      if (State.paused) {
        if (State.nextGameTimer) clearTimeout(State.nextGameTimer);
        setCheckboxState(JSMBridge.controls.chkAutoPlay, false);
      } else {
        setCheckboxState(JSMBridge.controls.chkAutoPlay, true);
        setCheckboxState(JSMBridge.controls.chkAcceptGuesses, true);
        const snap = JSMBridge.getBoardSnapshot();
        if (snap.state === "won" || snap.state === "lost" || snap.state === "ready") {
          this.beginNextGame();
        } else {
          JSMBridge.triggerAnalyse();
        }
      }
      UI.renderAll();
    },

    stopImmediate() {
      State.running = false;
      State.paused = false;
      if (State.pollTimer) { clearInterval(State.pollTimer); State.pollTimer = null; }
      if (State.nextGameTimer) { clearTimeout(State.nextGameTimer); State.nextGameTimer = null; }
      setCheckboxState(JSMBridge.controls.chkAutoPlay, false);
      UI.renderAll();
    },

    openStopResetModal() {
      this.stopImmediate();
      UI.showResetModal();
    },

    beginNextGame() {
      if (!State.running || State.paused) return;
      if (State.nextGameTimer) { clearTimeout(State.nextGameTimer); State.nextGameTimer = null; }

      State.recordedThisGame = false;
      State.kickedOffThisGame = false;
      State.nudgedThisGame = false;
      State.gameStartMs = performance.now();
      State.lastChangeMs = performance.now();
      State.lastHash = "";

      JSMBridge.ensureMode("player");
      setCheckboxState(JSMBridge.controls.chkAutoPlay, true);
      setCheckboxState(JSMBridge.controls.chkAcceptGuesses, true);
      JSMBridge.startNewGame();

      setTimeout(() => {
        if (!State.running || State.paused || State.kickedOffThisGame) return;
        const snap = JSMBridge.getBoardSnapshot();
        if (snap.state === "ready" && snap.revealedCount === 0) {
          State.kickedOffThisGame = true;
          JSMBridge.clickStartTileOnCanvas();
        }
      }, 220);
    },

    tick() {
      const snap = JSMBridge.getBoardSnapshot();
      UI.updateLiveHUD(snap);

      if (!State.running || State.paused) return;
      const now = performance.now();

      if (snap.hash && snap.hash !== State.lastHash) {
        State.lastHash = snap.hash;
        State.lastChangeMs = now;
        State.nudgedThisGame = false;
      }

      if ((snap.state === "won" || snap.state === "lost") && !State.recordedThisGame) {
        State.recordedThisGame = true;
        const durationMs = Math.max(1, Math.round(now - State.gameStartMs));
        State.records.push({
          id: Date.now() + "_" + Math.floor(Math.random() * 10000),
          sessionId: State.sessionId,
          ts: new Date().toISOString(),
          won: snap.state === "won",
          durationMs,
          total3BV: snap.total3BV,
          solved3BV: snap.solved3BV,
          clicks: snap.clicks,
          efficiency: Number(snap.efficiency.toFixed(2)),
          style: State.playStyle,
          size: `${snap.width}x${snap.height}/${snap.mines}`,
        });
        saveRecords();
        UI.renderStatsAndChart();

        State.nextGameTimer = setTimeout(() => {
          this.beginNextGame();
        }, Math.max(20, State.loopDelayMs));
        return;
      }

      const idleMs = now - State.lastChangeMs;
      if (idleMs > 2800 && !State.nudgedThisGame) {
        State.nudgedThisGame = true;
        if (snap.state === "ready") JSMBridge.clickStartTileOnCanvas();
        else {
          setCheckboxState(JSMBridge.controls.chkAutoPlay, true);
          setCheckboxState(JSMBridge.controls.chkAcceptGuesses, true);
          JSMBridge.triggerAnalyse();
        }
      } else if (idleMs > 12000) {
        this.beginNextGame();
      }
    },
  };

  // ==========================================================================
  // 6. 升級版電腦視覺螢幕擷取引擎（自動抓格線 + 亞像素對齊 + 抗彩邊讀色）
  // ==========================================================================
  const ScreenCapture = {
    offscreen: document.createElement("canvas"),

    async startShare() {
      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
          UI.toast("❌ 目前環境不支援螢幕擷取，請透過 HTTPS 網址並使用 Chrome / Edge。");
          return;
        }
        const stream = await navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: { ideal: 10, max: 15 } },
          audio: false,
        });
        this.stopShare();
        State.capStream = stream;
        const vid = document.createElement("video");
        vid.srcObject = stream;
        vid.muted = true;
        vid.playsInline = true;
        await vid.play();
        State.capVideo = vid;

        const vw = vid.videoWidth || 1280;
        const vh = vid.videoHeight || 720;
        State.capROI = {
          x: Math.round(vw * 0.12),
          y: Math.round(vh * 0.15),
          w: Math.round(vw * 0.7),
          h: Math.round(vh * 0.6),
        };

        stream.getVideoTracks()[0].addEventListener("ended", () => this.stopShare());
        UI.toast("✅ 已連線螢幕畫面！正在自動偵測外部盤面與格線...");
        UI.renderCaptureControls();
        this.startPreviewLoop();

        // 稍微延遲等首幀穩定後自動偵測盤面
        setTimeout(() => this.autoDetectBoard(false), 380);
      } catch (err) {
        UI.toast("⚠️ 已取消或無法取得螢幕權限：" + (err && err.message ? err.message : err));
      }
    },

    stopShare() {
      State.capAutoSync = false;
      if (State.capTimer) { clearInterval(State.capTimer); State.capTimer = null; }
      if (State.capStream) {
        State.capStream.getTracks().forEach((t) => t.stop());
        State.capStream = null;
      }
      State.capVideo = null;
      UI.renderCaptureControls();
    },

    startPreviewLoop() {
      if (State.capTimer) clearInterval(State.capTimer);
      State.capTimer = setInterval(() => {
        this.drawPreview();
        if (State.capAutoSync) {
          this.captureAndSync(false);
        }
      }, 280);
    },

    /**
     * 2D 邊緣週期性自相關 + 亞像素梳狀濾波：
     * fullFrame = true 時自動掃描整張畫面找盤面；false 時在目前 ROI 附近做亞像素鎖定。
     */
    autoDetectBoard(insideROI = false) {
      if (!State.capVideo || State.capVideo.readyState < 2) {
        UI.toast("⚠️ 請先開始分享螢幕/視窗。");
        return;
      }
      const vid = State.capVideo;
      const vw = vid.videoWidth;
      const vh = vid.videoHeight;
      this.offscreen.width = vw;
      this.offscreen.height = vh;
      const octx = this.offscreen.getContext("2d", { willReadFrequently: true });
      octx.drawImage(vid, 0, 0, vw, vh);

      const searchX = insideROI ? Math.max(0, Math.floor(State.capROI.x - 16)) : 0;
      const searchY = insideROI ? Math.max(0, Math.floor(State.capROI.y - 16)) : 0;
      const searchW = insideROI ? Math.min(vw - searchX, Math.ceil(State.capROI.w + 32)) : vw;
      const searchH = insideROI ? Math.min(vh - searchY, Math.ceil(State.capROI.h + 32)) : vh;
      if (searchW < 100 || searchH < 100) return;

      const img = octx.getImageData(searchX, searchY, searchW, searchH);
      const data = img.data;

      // 計算水平與垂直邊緣梯度投影（灰階差分）
      const gx = new Float32Array(searchW);
      const gy = new Float32Array(searchH);
      const lum = (px, py) => {
        const o = (py * searchW + px) * 4;
        return 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2];
      };

      const step = searchW > 900 ? 2 : 1;
      for (let y = 1; y < searchH - 1; y += step) {
        let rowEdge = 0;
        for (let x = 1; x < searchW - 1; x += step) {
          const dx = Math.abs(lum(x + 1, y) - lum(x - 1, y));
          const dy = Math.abs(lum(x, y + 1) - lum(x, y - 1));
          gx[x] += dx;
          rowEdge += dy;
        }
        gy[y] = rowEdge;
      }
      if (step === 2) {
        for (let x = 2; x < searchW - 2; x += 2) gx[x] = (gx[x - 1] + gx[x + 1]) * 0.5;
        for (let y = 2; y < searchH - 2; y += 2) gy[y] = (gy[y - 1] + gy[y + 1]) * 0.5;
      }

      // 若是框內鎖定，直接依據目前格數做亞像素梳狀對齊
      const candidates = (!insideROI && State.capAutoDim)
        ? [
            { cols: 30, rows: 16, mines: 99 },
            { cols: 16, rows: 16, mines: 40 },
            { cols: 9, rows: 9, mines: 10 },
          ]
        : [{ cols: State.capCols, rows: State.capRows, mines: State.capMines }];

      // 透過自相關估算可能的單格邊長範圍 (14px ~ 58px)
      let bestPitch = 24;
      let bestAutoScore = -1;
      const minP = insideROI ? Math.max(12, Math.floor((State.capROI.w / State.capCols) * 0.85)) : 14;
      const maxP = insideROI ? Math.min(72, Math.ceil((State.capROI.w / State.capCols) * 1.15)) : Math.min(64, Math.floor(searchW / 9));

      for (let p = minP; p <= maxP; p++) {
        let sx = 0, sy = 0;
        for (let x = 0; x < searchW - p; x++) sx += gx[x] * gx[x + p];
        for (let y = 0; y < searchH - p; y++) sy += gy[y] * gy[y + p];
        const score = (sx / Math.max(1, searchW - p)) * 0.55 + (sy / Math.max(1, searchH - p)) * 0.45;
        if (score > bestAutoScore) {
          bestAutoScore = score;
          bestPitch = p;
        }
      }

      // 在候選尺寸與 pitch 附近用梳狀濾波搜尋最佳 (x0, y0, pitch)
      const combScore = (arr, start, pitch, count) => {
        let sum = 0;
        const len = arr.length;
        for (let i = 0; i <= count; i++) {
          const idx = Math.round(start + i * pitch);
          if (idx < 0 || idx >= len) return -1;
          const v = arr[idx] + (arr[idx - 1] || 0) * 0.35 + (arr[idx + 1] || 0) * 0.35;
          sum += v;
        }
        return sum / (count + 1);
      };

      let bestMatch = null;
      const pitchSeeds = new Set([bestPitch, bestPitch - 1, bestPitch + 1]);
      if (!insideROI) {
        // 額外嘗試 16~48 粗掃避免單一諧波誤導
        for (let p = 16; p <= 48; p += 2) pitchSeeds.add(p);
      }

      for (const dim of candidates) {
        for (const p0 of pitchSeeds) {
          const bw = p0 * dim.cols;
          const bh = p0 * dim.rows;
          if (bw > searchW || bh > searchH || bw < 110 || bh < 110) continue;

          // 找最佳 X 起始與 Y 起始
          let bestX = 0, bestXS = -1;
          const maxX = Math.floor(searchW - bw);
          const xStep = maxX > 120 ? 2 : 1;
          for (let x = 0; x <= maxX; x += xStep) {
            const s = combScore(gx, x, p0, dim.cols);
            if (s > bestXS) { bestXS = s; bestX = x; }
          }

          let bestY = 0, bestYS = -1;
          const maxY = Math.floor(searchH - bh);
          const yStep = maxY > 120 ? 2 : 1;
          for (let y = 0; y <= maxY; y += yStep) {
            const s = combScore(gy, y, p0, dim.rows);
            if (s > bestYS) { bestYS = s; bestY = y; }
          }

          // 評分（偏好較大覆蓋與高邊緣對齊度）
          const totalS = (bestXS + bestYS) * Math.sqrt(dim.cols * dim.rows);
          if (!bestMatch || totalS > bestMatch.score) {
            bestMatch = { dim, x: bestX, y: bestY, pitch: p0, score: totalS };
          }
        }
      }

      if (!bestMatch) {
        UI.toast("⚠️ 未能自動鎖定格線，請手動在預覽畫面拖曳框選純格子區域。");
        return;
      }

      // 亞像素微調 (0.05px 精度解決 110%/125% 瀏覽器縮放累積偏移)
      let fPitch = bestMatch.pitch;
      let fX = bestMatch.x;
      let fY = bestMatch.y;
      let bestFine = -1;
      for (let dp = -1.2; dp <= 1.21; dp += 0.05) {
        const p = bestMatch.pitch + dp;
        if (p * bestMatch.dim.cols >= searchW || p * bestMatch.dim.rows >= searchH) continue;
        for (let dx = -3; dx <= 3; dx++) {
          const sx = combScore(gx, bestMatch.x + dx, p, bestMatch.dim.cols);
          if (sx < 0) continue;
          for (let dy = -3; dy <= 3; dy++) {
            const sy = combScore(gy, bestMatch.y + dy, p, bestMatch.dim.rows);
            if (sy < 0) continue;
            const sc = sx + sy;
            if (sc > bestFine) {
              bestFine = sc;
              fPitch = p;
              fX = bestMatch.x + dx;
              fY = bestMatch.y + dy;
            }
          }
        }
      }

      State.capCols = bestMatch.dim.cols;
      State.capRows = bestMatch.dim.rows;
      State.capMines = bestMatch.dim.mines;
      State.capROI = {
        x: Math.round((searchX + fX) * 10) / 10,
        y: Math.round((searchY + fY) * 10) / 10,
        w: Math.round(fPitch * bestMatch.dim.cols * 10) / 10,
        h: Math.round(fPitch * bestMatch.dim.rows * 10) / 10,
      };
      State.capZoomROI = true;

      const elC = document.getElementById("jsmp-cap-cols");
      const elR = document.getElementById("jsmp-cap-rows");
      const elM = document.getElementById("jsmp-cap-mines");
      if (elC) elC.value = State.capCols;
      if (elR) elR.value = State.capRows;
      if (elM) elM.value = State.capMines;

      UI.renderCaptureControls();
      UI.toast(`🤖 已自動鎖定 ${State.capCols}×${State.capRows}（單格 ${fPitch.toFixed(2)}px）！`);
      this.captureAndSync(true);
    },

    /**
     * 高精度核心筆畫特徵提取（7×7 中位數背景 + 核心筆畫中位數 RGB + 3D 斜邊高光 + 旗幟幾何）
     */
    extractCellFeature(imgData, imgW, x0, y0, cw, ch) {
      const imgH = imgData.height;
      const getPx = (px, py) => {
        const ix = Math.max(0, Math.min(imgW - 1, Math.round(px)));
        const iy = Math.max(0, Math.min(imgH - 1, Math.round(py)));
        const o = (iy * imgW + ix) * 4;
        return [imgData.data[o], imgData.data[o + 1], imgData.data[o + 2]];
      };

      // 1. 偵測 3D 立體斜邊（左上高光 vs 右下陰影）
      const tlPts = [
        getPx(x0 + cw * 0.07, y0 + ch * 0.07),
        getPx(x0 + cw * 0.14, y0 + ch * 0.07),
        getPx(x0 + cw * 0.07, y0 + ch * 0.14),
      ];
      const brPts = [
        getPx(x0 + cw * 0.92, y0 + ch * 0.92),
        getPx(x0 + cw * 0.85, y0 + ch * 0.92),
        getPx(x0 + cw * 0.92, y0 + ch * 0.85),
      ];
      const lumOf = (p) => 0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2];
      const tlLum = Math.max(...tlPts.map(lumOf));
      const brLum = Math.min(...brPts.map(lumOf));
      const bevelDiff = tlLum - brLum;

      // 2. 格內 7×7 採樣取中位數當真實背景色（抗數字與斜邊干擾）
      const rs = [], gs = [], bs = [];
      for (let gy = 0; gy < 7; gy++) {
        for (let gx = 0; gx < 7; gx++) {
          const p = getPx(x0 + cw * (0.18 + gx * 0.106), y0 + ch * (0.18 + gy * 0.106));
          rs.push(p[0]); gs.push(p[1]); bs.push(p[2]);
        }
      }
      const bg = [medianOf(rs), medianOf(gs), medianOf(bs)];
      const bgLum = lumOf(bg);
      const tlHighlight = tlLum - bgLum;

      // 3. 掃描中心安全區 (寬 22%~78%, 高 18%~82%)，找核心前景筆畫像素
      const fgPixels = [];
      let redTop = 0, darkBottom = 0, totalSamples = 0;
      let minFx = 1, maxFx = 0;

      const sx1 = Math.max(0, Math.floor(x0 + cw * 0.22));
      const sx2 = Math.min(imgW - 1, Math.ceil(x0 + cw * 0.78));
      const sy1 = Math.max(0, Math.floor(y0 + ch * 0.18));
      const sy2 = Math.min(imgH - 1, Math.ceil(y0 + ch * 0.82));
      const step = Math.max(1, Math.floor(Math.min(cw, ch) / 16));

      for (let py = sy1; py <= sy2; py += step) {
        const relY = (py - y0) / ch;
        for (let px = sx1; px <= sx2; px += step) {
          const relX = (px - x0) / cw;
          const o = (py * imgW + px) * 4;
          const p = [imgData.data[o], imgData.data[o + 1], imgData.data[o + 2]];
          totalSamples++;
          const d = rgbDist(p, bg);
          if (d > 34) {
            fgPixels.push({ p, d, relX, relY });
            if (relX < minFx) minFx = relX;
            if (relX > maxFx) maxFx = relX;
          }
          if (relY < 0.62 && p[0] > 155 && p[0] - p[1] > 65 && p[0] - p[2] > 65) redTop++;
          if (relY > 0.52 && lumOf(p) < 75) darkBottom++;
        }
      }

      // 取對比最強的前 45% 筆畫像素計算核心中位數 RGB（徹底濾除 ClearType 彩邊）
      fgPixels.sort((a, b) => b.d - a.d);
      const keep = Math.max(1, Math.ceil(fgPixels.length * 0.45));
      const core = fgPixels.slice(0, keep);
      const accent = core.length > 0
        ? [
            medianOf(core.map((c) => c.p[0])),
            medianOf(core.map((c) => c.p[1])),
            medianOf(core.map((c) => c.p[2])),
          ]
        : bg.slice();

      const hsv = rgbToHsv(accent[0], accent[1], accent[2]);
      return {
        bg,
        bgLum,
        accent,
        hsv,
        bevelDiff,
        tlHighlight,
        fgRatio: totalSamples > 0 ? fgPixels.length / totalSamples : 0,
        maxDiff: fgPixels.length > 0 ? fgPixels[0].d : 0,
        redTopRatio: totalSamples > 0 ? redTop / totalSamples : 0,
        darkBotRatio: totalSamples > 0 ? darkBottom / totalSamples : 0,
        strokeSpanX: fgPixels.length > 0 ? Math.max(0, maxFx - minFx) : 0,
      };
    },

    classifyCell(feat) {
      // 1. 優先比對使用者手動吸管校準樣本
      const calib = State.capCalibData[State.capPreset] || {};
      const cKeys = Object.keys(calib);
      if (cKeys.length >= 2) {
        let bestK = null, bestSc = Infinity;
        for (const k of cKeys) {
          const ref = calib[k];
          const sc =
            rgbDist(feat.bg, ref.bg) * 1.0 +
            rgbDist(feat.accent, ref.accent) * 1.45 +
            Math.abs(feat.bevelDiff - ref.bevelDiff) * 1.5 +
            Math.abs(feat.fgRatio - ref.fgRatio) * 180;
          if (sc < bestSc) { bestSc = sc; bestK = k; }
        }
        if (bestK && bestSc < 105) return bestK;
      }

      // 2. Google 踩地雷扁平草地綠自動判定
      const isGoogleGreen = feat.bg[1] > feat.bg[0] + 14 && feat.bg[1] > feat.bg[2] + 30;
      if (State.capPreset === "google" || (State.capPreset === "auto" && isGoogleGreen)) {
        if (isGoogleGreen) {
          return feat.redTopRatio > 0.03 ? "F" : "H";
        }
        if (feat.fgRatio < 0.025 || feat.maxDiff < 38) return "0";
      } else {
        // 3. 傳統 3D 立體斜邊（Minesweeper.Online 亮/暗、經典 WinXP/Arbiter、JSM）
        const isDarkTheme = feat.bgLum < 115;
        const bevelMin = isDarkTheme ? 16 : 26;
        const hlMin = isDarkTheme ? 7 : 12;
        const isRaised = feat.bevelDiff >= bevelMin && feat.tlHighlight >= hlMin;

        if (isRaised) {
          if (feat.redTopRatio > 0.035 || (feat.redTopRatio > 0.018 && feat.darkBotRatio > 0.025)) {
            return "F";
          }
          return "H";
        }
        if (feat.fgRatio < 0.024 || feat.maxDiff < 36) return "0";
      }

      // 4. 數字 1~8 高精度 HSV 色相 + 亮度 + 筆畫寬度分類
      const { h, s, v, chroma } = feat.hsv;
      // 低彩度（黑 7 / 灰 8）
      if (chroma < 28 || s < 0.18) {
        return v < 0.36 ? "7" : "8";
      }
      // 藍色系：1（亮藍） vs 4（深藍/紫藍）
      if (hueDist(h, 225) < 38) {
        if (v < 0.56 && feat.strokeSpanX > 0.25) return "4";
        if (h > 246 && h < 295) return "4"; // Google 紫色 4
        return "1";
      }
      // 紫色（Google 4 / 深色主題 4）
      if (h >= 263 && h <= 318) return "4";
      // 綠色：2
      if (h >= 82 && h <= 156) return "2";
      // 青色：6
      if (h > 156 && h < 198) return "6";
      // 橘/黃（Google 5 / 深色主題 5）
      if (h >= 26 && h < 72) return "5";
      // 紅色系：3（鮮紅） vs 5（暗紅/棗紅）
      if (h <= 25 || h >= 325) {
        return v < 0.62 ? "5" : "3";
      }
      return "1";
    },

    captureAndSync(force = false) {
      if (!State.capVideo || State.capVideo.readyState < 2) {
        if (force) UI.toast("⚠️ 請先點擊「📡 開始分享螢幕/視窗」。");
        return;
      }
      const vid = State.capVideo;
      const vw = vid.videoWidth;
      const vh = vid.videoHeight;
      const roi = State.capROI;
      if (roi.w < 30 || roi.h < 30) return;

      this.offscreen.width = vw;
      this.offscreen.height = vh;
      const octx = this.offscreen.getContext("2d", { willReadFrequently: true });
      octx.drawImage(vid, 0, 0, vw, vh);

      const rx = Math.max(0, Math.min(vw - 1, Math.round(roi.x)));
      const ry = Math.max(0, Math.min(vh - 1, Math.round(roi.y)));
      const rw = Math.max(10, Math.min(vw - rx, Math.round(roi.w)));
      const rh = Math.max(10, Math.min(vh - ry, Math.round(roi.h)));
      const imgData = octx.getImageData(rx, ry, rw, rh);

      const cols = State.capCols;
      const rows = State.capRows;
      const cw = rw / cols;
      const ch = rh / rows;

      const grid = [];
      const fp = [];
      for (let y = 0; y < rows; y++) {
        const rowArr = [];
        for (let x = 0; x < cols; x++) {
          const feat = this.extractCellFeature(imgData, rw, x * cw, y * ch, cw, ch);
          const chCode = this.classifyCell(feat);
          rowArr.push(chCode);
          fp.push(chCode);
        }
        grid.push(rowArr);
      }

      const fingerprint = fp.join("");

      // 2 幀防抖（避免滑鼠游標快速滑過或畫面切換瞬間觸發誤送）
      if (!force) {
        if (fingerprint === State.capStableFP) return;
        if (fingerprint !== State.capPendingFP) {
          State.capPendingFP = fingerprint;
          return;
        }
      }
      State.capPendingFP = fingerprint;
      State.capStableFP = fingerprint;
      State.capLastGrid = grid;

      const finishSync = () => {
        const syncRes = JSMBridge.syncToAnalyser(grid, cols, rows, State.capMines, State.capTolerant);
        State.capLastAnomalies = syncRes.anomalies || new Set();

        setTimeout(() => {
          const opening = JSMBridge.controls.chkOpening ? !!JSMBridge.controls.chkOpening.checked : true;
          State.capLastOverlay = quickOverlaySolve(grid, cols, rows, State.capMines, opening);
          this.drawPreview();
          UI.updateCaptureStatus(syncRes, State.capLastOverlay);
        }, 160);
      };

      // 若左側原版尚在 Player 模式，先切換到 Analyser 並緩衝 220ms，避免原版切換時重設盤面洗掉同步資料
      if (!JSMBridge.isAnalysisMode()) {
        JSMBridge.ensureMode("analysis");
        setTimeout(finishSync, 220);
      } else {
        finishSync();
      }
    },

    calibrateAtPreviewPoint(normX, normY) {
      if (!State.capVideo || !State.capCalibTarget) return;
      const vid = State.capVideo;
      const vw = vid.videoWidth;
      const vh = vid.videoHeight;
      const roi = State.capROI;

      let px, py;
      if (State.capZoomROI) {
        px = roi.x + normX * roi.w;
        py = roi.y + normY * roi.h;
      } else {
        px = normX * vw;
        py = normY * vh;
      }
      if (px < roi.x || px > roi.x + roi.w || py < roi.y || py > roi.y + roi.h) {
        UI.toast("⚠️ 請點選盤面框線「內部」的格子完成校準。");
        return;
      }

      const col = Math.min(State.capCols - 1, Math.floor(((px - roi.x) / roi.w) * State.capCols));
      const row = Math.min(State.capRows - 1, Math.floor(((py - roi.y) / roi.h) * State.capRows));

      this.offscreen.width = vw;
      this.offscreen.height = vh;
      const octx = this.offscreen.getContext("2d", { willReadFrequently: true });
      octx.drawImage(vid, 0, 0, vw, vh);
      const imgData = octx.getImageData(Math.round(roi.x), Math.round(roi.y), Math.round(roi.w), Math.round(roi.h));
      const cw = roi.w / State.capCols;
      const ch = roi.h / State.capRows;
      const feat = this.extractCellFeature(imgData, imgData.width, col * cw, row * ch, cw, ch);

      if (!State.capCalibData[State.capPreset]) State.capCalibData[State.capPreset] = {};
      State.capCalibData[State.capPreset][State.capCalibTarget] = feat;
      localStorage.setItem(STORAGE_CALIB, JSON.stringify(State.capCalibData));

      UI.toast(`🧪 已校準 [${State.capCalibTarget}]（第 ${row + 1} 列第 ${col + 1} 欄）！`);
      State.capCalibTarget = null;
      UI.renderCaptureControls();
      this.captureAndSync(true);
    },

    drawPreview() {
      const canvas = document.getElementById("jsmp-cap-canvas");
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      const W = canvas.width;
      const H = canvas.height;
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = "#020617";
      ctx.fillRect(0, 0, W, H);

      if (!State.capVideo || State.capVideo.readyState < 2) {
        ctx.fillStyle = "#64748b";
        ctx.font = "12px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("點擊上方「📡 開始分享螢幕/視窗」即自動偵測盤面", W / 2, H / 2);
        return;
      }

      const vid = State.capVideo;
      const vw = vid.videoWidth || 1;
      const vh = vid.videoHeight || 1;
      const roi = State.capROI;

      let rx, ry, rw, rh;
      if (State.capZoomROI && roi.w > 20 && roi.h > 20) {
        ctx.drawImage(vid, roi.x, roi.y, roi.w, roi.h, 0, 0, W, H);
        rx = 0; ry = 0; rw = W; rh = H;
      } else {
        ctx.drawImage(vid, 0, 0, W, H);
        const sx = W / vw, sy = H / vh;
        rx = roi.x * sx; ry = roi.y * sy; rw = roi.w * sx; rh = roi.h * sy;
      }

      const cw = rw / State.capCols;
      const ch = rh / State.capRows;

      if (State.capLastOverlay && State.capLastGrid) {
        const ov = State.capLastOverlay;
        for (let y = 0; y < State.capRows; y++) {
          for (let x = 0; x < State.capCols; x++) {
            const k = `${x},${y}`;
            const cx = rx + x * cw;
            const cy = ry + y * ch;
            const chCode = State.capLastGrid[y][x];
            if (ov.safe.has(k)) {
              ctx.fillStyle = "rgba(34, 197, 94, 0.45)";
              ctx.fillRect(cx, cy, cw, ch);
              ctx.strokeStyle = "#22c55e";
              ctx.lineWidth = 1.5;
              ctx.strokeRect(cx + 0.5, cy + 0.5, cw - 1, ch - 1);
            } else if (ov.mines.has(k) && chCode === "H") {
              ctx.fillStyle = "rgba(239, 68, 68, 0.48)";
              ctx.fillRect(cx, cy, cw, ch);
            } else if (ov.bestGuess && ov.bestGuess.x === x && ov.bestGuess.y === y && ov.safe.size === 0) {
              ctx.fillStyle = "rgba(245, 158, 11, 0.52)";
              ctx.fillRect(cx, cy, cw, ch);
              ctx.strokeStyle = "#fbbf24";
              ctx.lineWidth = 2;
              ctx.strokeRect(cx, cy, cw, ch);
            }
            if (State.capLastAnomalies.has(k)) {
              ctx.strokeStyle = "#f43f5e";
              ctx.lineWidth = 1.8;
              ctx.strokeRect(cx + 1, cy + 1, cw - 2, ch - 2);
            }
            if (State.capShowLabels && cw >= 10 && ch >= 10 && chCode !== "H" && chCode !== "0") {
              ctx.fillStyle = chCode === "F" ? "#fbbf24" : "#ffffff";
              ctx.font = `bold ${Math.max(8, Math.floor(Math.min(cw, ch) * 0.55))}px monospace`;
              ctx.textAlign = "left";
              ctx.fillText(chCode, cx + 2, cy + Math.min(ch - 2, 10));
            }
          }
        }
      }

      ctx.strokeStyle = "rgba(56, 189, 248, 0.35)";
      ctx.lineWidth = 0.6;
      ctx.beginPath();
      for (let i = 1; i < State.capCols; i++) {
        ctx.moveTo(rx + i * cw, ry);
        ctx.lineTo(rx + i * cw, ry + rh);
      }
      for (let j = 1; j < State.capRows; j++) {
        ctx.moveTo(rx, ry + j * ch);
        ctx.lineTo(rx + rw, ry + j * ch);
      }
      ctx.stroke();

      ctx.strokeStyle = State.capCalibTarget ? "#f43f5e" : "#facc15";
      ctx.lineWidth = 2;
      ctx.strokeRect(rx + 1, ry + 1, rw - 2, rh - 2);
    },
  };

  // ==========================================================================
  // 7. 手動元素綁定器 (Element Picker)
  // ==========================================================================
  const Picker = {
    highlightEl: null,

    start(key, label) {
      State.pickingKey = key;
      UI.toast(`🎯 請直接點擊左側原版 JSM 頁面上的「${label}」（按 ESC 取消）`);
      document.addEventListener("mouseover", this.onHover, true);
      document.addEventListener("click", this.onClick, true);
      document.addEventListener("keydown", this.onKey, true);
    },

    stop() {
      State.pickingKey = null;
      if (this.highlightEl) {
        this.highlightEl.style.outline = "";
        this.highlightEl = null;
      }
      document.removeEventListener("mouseover", this.onHover, true);
      document.removeEventListener("click", this.onClick, true);
      document.removeEventListener("keydown", this.onKey, true);
    },

    onHover(e) {
      if (isInsideSuite(e.target)) return;
      if (Picker.highlightEl) Picker.highlightEl.style.outline = "";
      Picker.highlightEl = e.target;
      e.target.style.outline = "3px solid #facc15";
    },

    onClick(e) {
      if (isInsideSuite(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
      const sel = cssPath(e.target);
      JSMBridge.customSelectors[State.pickingKey] = sel;
      JSMBridge.saveBindings();
      JSMBridge.discover();
      UI.toast(`✅ 已成功綁定 ${State.pickingKey} -> ${sel}`);
      Picker.stop();
      UI.renderDiagnostics();
    },

    onKey(e) {
      if (e.key === "Escape") {
        Picker.stop();
        UI.toast("已取消手動綁定。");
      }
    },
  };

  // ==========================================================================
  // 7.5 一鍵自動驗收測試引擎 (SelfTest)
  // ==========================================================================
  const SelfTest = {
    busy: false,

    sleep(ms) {
      return new Promise((resolve) => setTimeout(resolve, ms));
    },

    /**
     * 產生 100% 數學無矛盾的合成盤面，用於測試寫入原版 Analyser 與求解器輸出
     * 左上 3×3 開空＋(2,2) 插旗，保證 (3,0),(3,1),(3,2),(0,3),(1,3),(2,3) 皆為 100% 安全格
     */
    buildSyntheticGrid(cols, rows) {
      const grid = Array.from({ length: rows }, () => Array(cols).fill("H"));
      if (cols >= 4 && rows >= 4) {
        grid[0][0] = "0"; grid[0][1] = "0"; grid[0][2] = "0";
        grid[1][0] = "0"; grid[1][1] = "1"; grid[1][2] = "1";
        grid[2][0] = "0"; grid[2][1] = "1"; grid[2][2] = "F";
      }
      return grid;
    },

    /**
     * 繪製標準 3D 踩地雷合成圖卡 (H, F, 0~8) 驗證讀色引擎準確率
     */
    runSyntheticCVTest() {
      const labels = ["H", "F", "0", "1", "2", "3", "4", "5", "6", "7", "8"];
      const colors = {
        "1": "#0000ff", "2": "#008000", "3": "#ff0000", "4": "#000080",
        "5": "#800000", "6": "#008080", "7": "#000000", "8": "#787878",
      };
      const cell = 32;
      const cv = document.createElement("canvas");
      cv.width = cell * labels.length;
      cv.height = cell;
      const ctx = cv.getContext("2d", { willReadFrequently: true });

      labels.forEach((lbl, i) => {
        const x0 = i * cell;
        ctx.fillStyle = "#c0c0c0";
        ctx.fillRect(x0, 0, cell, cell);
        if (lbl === "H" || lbl === "F") {
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(x0, 0, cell, 3);
          ctx.fillRect(x0, 0, 3, cell);
          ctx.fillStyle = "#808080";
          ctx.fillRect(x0, cell - 3, cell, 3);
          ctx.fillRect(x0 + cell - 3, 0, 3, cell);
          if (lbl === "F") {
            ctx.fillStyle = "#ff0000";
            ctx.beginPath();
            ctx.moveTo(x0 + 18, 6);
            ctx.lineTo(x0 + 8, 12);
            ctx.lineTo(x0 + 18, 17);
            ctx.closePath();
            ctx.fill();
            ctx.fillStyle = "#000000";
            ctx.fillRect(x0 + 16, 16, 2, 7);
            ctx.fillRect(x0 + 10, 22, 12, 3);
          }
        } else {
          ctx.strokeStyle = "#808080";
          ctx.lineWidth = 1;
          ctx.strokeRect(x0 + 0.5, 0.5, cell - 1, cell - 1);
          if (lbl !== "0") {
            ctx.fillStyle = colors[lbl];
            ctx.font = "bold 21px Arial, sans-serif";
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillText(lbl, x0 + cell / 2, cell / 2 + 1);
          }
        }
      });

      const img = ctx.getImageData(0, 0, cv.width, cv.height);
      const prevPreset = State.capPreset;
      const prevCalib = State.capCalibData["classic"];
      State.capPreset = "classic";
      delete State.capCalibData["classic"];

      let passCnt = 0;
      const misses = [];
      labels.forEach((lbl, i) => {
        const feat = ScreenCapture.extractCellFeature(img, cv.width, i * cell, 0, cell, cell);
        const got = ScreenCapture.classifyCell(feat);
        if (got === lbl) passCnt++;
        else misses.push(`${lbl}->${got}`);
      });

      State.capPreset = prevPreset;
      if (prevCalib) State.capCalibData["classic"] = prevCalib;
      return { total: labels.length, passCnt, misses };
    },

    async runAll(includeAutoRun = true) {
      if (this.busy) return;
      this.busy = true;
      const btn = document.getElementById("jsmp-btn-selftest");
      const badge = document.getElementById("jsmp-selftest-badge");
      const out = document.getElementById("jsmp-selftest-out");
      const lines = [];
      let failCount = 0;
      let warnCount = 0;

      const log = (tag, msg) => {
        lines.push(`[${tag}] ${msg}`);
        if (tag === "FAIL") failCount++;
        if (tag === "WARN") warnCount++;
        if (out) out.value = lines.join("\n");
      };

      try {
        if (btn) btn.disabled = true;
        if (badge) { badge.textContent = "驗收測試中…"; badge.className = "jsmp-badge warn"; }
        if (State.running) AutoRunner.stopImmediate();

        log("INFO", `JSM Pro Suite v2.0 自動驗收開始 (${new Date().toLocaleTimeString()})`);
        log("INFO", `頁面網址: ${location.href}`);

        // ---- 測試 1：原版核心物件、API 與 Tile 屬性探測 ----
        JSMBridge.discover();
        const b = JSMBridge.getBoardObject();
        const dims = JSMBridge.getBoardDims(b);
        const apiState = {
          renderTiles: typeof probeGlobal("renderTiles") === "function",
          doAnalysis: typeof probeGlobal("doAnalysis") === "function",
          updateMineCount: typeof probeGlobal("updateMineCount") === "function",
          newGame: typeof (probeGlobal("newGame") || probeGlobal("doNewGame")) === "function",
          analysisMode: typeof probeGlobal("analysisMode"),
        };

        if (b && dims.width && dims.height) {
          log("PASS", `測試1-原版Board: 已連線 ${dims.width}×${dims.height}, 雷數=${dims.mines}, tiles=${Array.isArray(b.tiles) ? b.tiles.length : "無"}`);
          const sampleT = JSMBridge.getTileAt(b, 0, 0, dims.width);
          if (sampleT) {
            const ownKeys = Object.keys(sampleT).slice(0, 14).join(",");
            const protoKeys = Object.getOwnPropertyNames(Object.getPrototypeOf(sampleT) || {})
              .filter((k) => k !== "constructor" && typeof sampleT[k] === "function")
              .slice(0, 16)
              .join(",");
            log("INFO", `Tile 屬性: ${ownKeys}`);
            log("INFO", `Tile 方法: ${protoKeys || "(無 prototype 方法)"}`);
          }
        } else {
          log("FAIL", "測試1-原版Board: 找不到全域 board 物件！");
          const dbg = JSMBridge.scanGlobalsForDebug();
          log("INFO", `全域掃描結果: ${dbg.length ? dbg.join(" | ") : "(無相符全域變數)"}`);
          const scripts = Array.from(document.querySelectorAll("script[src]")).map((s) => s.getAttribute("src")).join(", ");
          log("INFO", `已載入 script: ${scripts || "(無)"}`);
        }
        } else {
          log("FAIL", "測試1-原版Board: 找不到全域 board 物件！請確認 index.html 已正確載入原版腳本。");
        }

        if (apiState.renderTiles && apiState.doAnalysis) {
          log("PASS", `測試1-原版API: renderTiles=OK, doAnalysis=OK, updateMineCount=${apiState.updateMineCount ? "OK" : "無"}, newGame=${apiState.newGame ? "OK" : "無"}`);
        } else {
          log("FAIL", `測試1-原版API: 缺少關鍵函式 (${JSON.stringify(apiState)})`);
        }

        const missingCtrls = ["boardCanvas", "btnNewGame", "btnAnalyse", "btnSwitchMode", "chkAutoPlay", "chkAcceptGuesses"]
          .filter((k) => !JSMBridge.controls[k]);
        if (missingCtrls.length === 0) {
          log("PASS", "測試1-DOM按鈕: 核心控制元件 6/6 全數自動綁定成功");
        } else {
          log("WARN", `測試1-DOM按鈕: 未自動偵測到 [${missingCtrls.join(", ")}]（可於下方點擊 🎯 手動綁定）`);
        }

        // ---- 測試 2 & 3：Analyser 盤面注入、讀回驗證與原版求解輸出 ----
        if (b && dims.width >= 4 && dims.height >= 4) {
          const wasAnalysis = JSMBridge.isAnalysisMode();
          if (!wasAnalysis) {
            JSMBridge.ensureMode("analysis");
            await this.sleep(320);
          }

          const bAna = JSMBridge.getBoardObject();
          const dAna = JSMBridge.getBoardDims(bAna);
          const cols = dAna.width || dims.width;
          const rows = dAna.height || dims.height;
          const mines = dAna.mines || 99;
          const testGrid = this.buildSyntheticGrid(cols, rows);
          const syncRes = JSMBridge.syncToAnalyser(testGrid, cols, rows, mines, true);

          await this.sleep(550);

          const bAfter = JSMBridge.getBoardObject();
          const getT = (x, y) => JSMBridge.getTileAt(bAfter, x, y, cols);
          const t00 = JSMBridge.readTile(getT(0, 0));
          const t11 = JSMBridge.readTile(getT(1, 1));
          const t22 = JSMBridge.readTile(getT(2, 2));
          const t33 = JSMBridge.readTile(getT(3, 3));

          const writeOK = !t00.covered && t00.value === 0 && !t11.covered && t11.value === 1 && t22.flagged && t33.covered && !t33.flagged;
          if (syncRes.ok && writeOK) {
            log("PASS", `測試2-盤面注入與重繪: 寫入 ${syncRes.writtenTiles} 格並回讀驗證通過 (0,0)=0, (1,1)=1, (2,2)=F, (3,3)=未開`);
          } else {
            log("FAIL", `測試2-盤面注入與重繪: ok=${syncRes.ok}, reason=${syncRes.reason || "讀回值不符"} | (0,0)=${JSON.stringify(t00)} (2,2)=${JSON.stringify(t22)} (3,3)=${JSON.stringify(t33)}`);
          }

          // 測試 3：檢查原版分析是否產出機率或狀態訊息
          const tSafe = JSMBridge.readTile(getT(3, 0));
          const statusMsg = JSMBridge.getStatusText().slice(0, 140);
          if (tSafe.prob !== null || /safe|guess|solv|prob|move|efficienc/i.test(statusMsg)) {
            log("PASS", `測試3-原版求解輸出: 目標安全格(3,0) mineProb=${tSafe.prob !== null ? tSafe.prob.toFixed(4) : "由畫布顯示"} | 訊息: ${statusMsg || "(無文字)"}`);
          } else {
            log("WARN", `測試3-原版求解輸出: 未從 Tile.probability 讀到數值（請目視確認左側畫布 (3,0)~(3,2) 是否已出現綠色安全標記）| 訊息: ${statusMsg || "(空)"}`);
          }
        }

        // ---- 測試 4：合成 3D 踩地雷圖卡讀色引擎驗證 ----
        const cvRes = this.runSyntheticCVTest();
        if (cvRes.passCnt === cvRes.total) {
          log("PASS", `測試4-讀色辨識核心: 合成 3D 圖卡 (H, F, 0~8) ${cvRes.passCnt}/${cvRes.total} 全數辨識正確`);
        } else {
          log("FAIL", `測試4-讀色辨識核心: ${cvRes.passCnt}/${cvRes.total}，誤判項: ${cvRes.misses.join(", ")}`);
        }

        // ---- 測試 5：可選 2 局原版自動跑盤與 Efficiency 驗證 ----
        if (includeAutoRun && b) {
          log("INFO", "測試5-自動跑盤驗收: 正在啟動原版 Player 模式自動跑 2 局（最多等待 25 秒）...");
          const beforeLen = State.records.length;
          const prevSession = State.sessionId;
          AutoRunner.start();

          const tStart = performance.now();
          while (State.records.length - beforeLen < 2 && performance.now() - tStart < 25000) {
            await this.sleep(250);
          }
          AutoRunner.stopImmediate();

          const added = State.records.slice(beforeLen);
          // 移除暫時驗收局，不汙染使用者正式歷史紀錄
          State.records = State.records.slice(0, beforeLen);
          State.sessionId = prevSession;
          saveRecords();
          UI.renderStatsAndChart();

          if (added.length >= 2) {
            const summary = added.map((r, i) => `#${i + 1}:${r.won ? "勝" : "敗"} ${r.solved3BV}/${r.total3BV} 3BV · ${r.clicks}點 · Eff ${r.efficiency}%`).join(" | ");
            log("PASS", `測試5-自動跑盤驗收: 順利完成 2 局並清理暫存紀錄 (${summary})`);
          } else {
            log("WARN", `測試5-自動跑盤驗收: 25 秒內僅完成 ${added.length}/2 局（請確認左側原版 Auto play 與 Accept guesses 是否已被正確勾選）`);
          }
        }

        const finalTag = failCount > 0 ? `失敗 ${failCount} 項` : (warnCount > 0 ? `通過（${warnCount} 項提醒）` : "全部通過 ✅");
        log("DONE", `=== 驗收結束：${finalTag} ===`);
        if (badge) {
          badge.textContent = finalTag;
          badge.className = "jsmp-badge " + (failCount > 0 ? "warn" : "ok");
        }
        UI.renderDiagnostics();
        UI.toast(`🧪 自動驗收完成：${finalTag}`);
      } catch (err) {
        log("FAIL", "驗收過程發生未預期例外: " + (err && err.stack ? err.stack : err));
        if (badge) { badge.textContent = "執行例外"; badge.className = "jsmp-badge warn"; }
      } finally {
        this.busy = false;
        if (btn) btn.disabled = false;
      }
    },
  };

  // ==========================================================================
  // 8. 樣式與側邊控制台 UI（完全隔離原版網頁 CSS，防止按鈕撐爆與切邊）
  // ==========================================================================
  const STYLES = `
    #jsm-pro-toggle {
      all: unset;
      box-sizing: border-box !important;
      position: fixed !important;
      top: 12px !important;
      right: 12px !important;
      z-index: 100001 !important;
      background: linear-gradient(135deg, #0ea5e9, #2563eb) !important;
      color: #fff !important;
      border: 1px solid rgba(255,255,255,0.22) !important;
      border-radius: 999px !important;
      padding: 8px 14px !important;
      font: 600 13px/1.2 "Segoe UI", "Microsoft JhengHei", system-ui, sans-serif !important;
      cursor: pointer !important;
      box-shadow: 0 6px 20px rgba(2, 6, 23, 0.45) !important;
      display: inline-flex !important;
      align-items: center !important;
      gap: 6px !important;
      min-width: 0 !important;
      width: auto !important;
      height: auto !important;
      margin: 0 !important;
    }
    #jsm-pro-toggle:hover { filter: brightness(1.1); }
    #jsm-pro-toggle.jsmp-hidden { display: none !important; }

    #jsm-pro-root {
      position: fixed !important;
      top: 0 !important;
      right: 0 !important;
      width: 420px !important;
      max-width: 100vw !important;
      height: 100vh !important;
      z-index: 100000 !important;
      background: #0f172a !important;
      color: #e2e8f0 !important;
      border-left: 1px solid #334155 !important;
      box-shadow: -8px 0 32px rgba(0, 0, 0, 0.45) !important;
      font-family: "Segoe UI", "Microsoft JhengHei", system-ui, sans-serif !important;
      font-size: 12.5px !important;
      line-height: 1.35 !important;
      display: flex !important;
      flex-direction: column !important;
      box-sizing: border-box !important;
      overflow-x: hidden !important;
      margin: 0 !important;
      padding: 0 !important;
      text-align: left !important;
      transition: transform 0.2s ease;
    }
    #jsm-pro-root.jsmp-hidden { transform: translateX(100%); pointer-events: none; }
    #jsm-pro-root *, #jsm-pro-modal * { box-sizing: border-box !important; }

    /* 徹底重設原版頁面全域 button/input/select 樣式，避免撐爆版面 */
    #jsm-pro-root button, #jsm-pro-modal button {
      all: unset;
      box-sizing: border-box !important;
      display: inline-flex !important;
      align-items: center !important;
      justify-content: center !important;
      gap: 4px !important;
      min-width: 0 !important;
      max-width: 100% !important;
      width: auto !important;
      height: auto !important;
      min-height: 0 !important;
      margin: 0 !important;
      font-family: "Segoe UI", "Microsoft JhengHei", system-ui, sans-serif !important;
      line-height: 1.25 !important;
      text-align: center !important;
      cursor: pointer !important;
      white-space: nowrap !important;
      overflow: hidden !important;
      text-overflow: ellipsis !important;
    }
    #jsm-pro-root select,
    #jsm-pro-root input[type="number"],
    #jsm-pro-root input[type="text"],
    #jsm-pro-root textarea {
      min-width: 0 !important;
      max-width: 100% !important;
      height: auto !important;
      margin: 0 !important;
      font-family: "Segoe UI", "Microsoft JhengHei", system-ui, sans-serif !important;
    }
    #jsm-pro-root input[type="checkbox"] {
      width: 14px !important;
      height: 14px !important;
      min-width: 14px !important;
      margin: 0 !important;
      padding: 0 !important;
      flex-shrink: 0 !important;
    }

    #jsm-pro-root .jsmp-header {
      padding: 10px 12px !important;
      background: #020617 !important;
      border-bottom: 1px solid #1e293b !important;
      display: flex !important;
      align-items: center !important;
      justify-content: space-between !important;
      gap: 6px !important;
      flex-shrink: 0 !important;
    }
    #jsm-pro-root .jsmp-title {
      font-size: 13.5px !important; font-weight: 700 !important; color: #38bdf8 !important;
      display: flex !important; align-items: center !important; gap: 5px !important;
      min-width: 0 !important; white-space: nowrap !important;
    }
    #jsm-pro-root .jsmp-badge {
      font-size: 10.5px !important; padding: 2px 7px !important; border-radius: 999px !important; font-weight: 600 !important;
      background: #1e293b !important; color: #94a3b8 !important; border: 1px solid #334155 !important;
      white-space: nowrap !important; flex-shrink: 0 !important;
    }
    #jsm-pro-root .jsmp-badge.ok { background: rgba(34,197,94,0.16) !important; color: #4ade80 !important; border-color: rgba(34,197,94,0.4) !important; }
    #jsm-pro-root .jsmp-badge.warn { background: rgba(245,158,11,0.16) !important; color: #fbbf24 !important; border-color: rgba(245,158,11,0.4) !important; }

    #jsm-pro-root .jsmp-tabs {
      display: grid !important;
      grid-template-columns: repeat(4, minmax(0, 1fr)) !important;
      width: 100% !important;
      background: #0b1220 !important;
      border-bottom: 1px solid #1e293b !important;
      flex-shrink: 0 !important;
    }
    #jsm-pro-root .jsmp-tab {
      background: transparent !important;
      border: none !important;
      border-bottom: 2px solid transparent !important;
      color: #94a3b8 !important;
      padding: 9px 2px !important;
      font-size: 12px !important;
      font-weight: 600 !important;
      width: 100% !important;
    }
    #jsm-pro-root .jsmp-tab:hover { color: #e2e8f0 !important; background: rgba(255,255,255,0.03) !important; }
    #jsm-pro-root .jsmp-tab.active { color: #38bdf8 !important; border-bottom-color: #38bdf8 !important; background: rgba(56,189,248,0.08) !important; }

    #jsm-pro-root .jsmp-body {
      flex: 1 !important; overflow-y: auto !important; overflow-x: hidden !important;
      padding: 10px 12px !important; display: flex; flex-direction: column; gap: 9px;
    }

    #jsm-pro-root .jsmp-card {
      background: #1e293b !important;
      border: 1px solid #334155 !important;
      border-radius: 10px !important;
      padding: 10px 11px !important;
      width: 100% !important;
    }
    #jsm-pro-root .jsmp-card-title {
      font-size: 12px !important; font-weight: 700 !important; color: #cbd5e1 !important; margin-bottom: 8px !important;
      display: flex !important; justify-content: space-between !important; align-items: center !important; gap: 6px !important;
    }

    #jsm-pro-root .jsmp-row { display: flex !important; gap: 6px !important; align-items: center !important; flex-wrap: wrap !important; }
    #jsm-pro-root .jsmp-grid-2 { display: grid !important; grid-template-columns: repeat(2, minmax(0, 1fr)) !important; gap: 6px !important; width: 100% !important; }
    #jsm-pro-root .jsmp-grid-3 { display: grid !important; grid-template-columns: repeat(3, minmax(0, 1fr)) !important; gap: 6px !important; width: 100% !important; }
    #jsm-pro-root .jsmp-grid-4 { display: grid !important; grid-template-columns: repeat(4, minmax(0, 1fr)) !important; gap: 5px !important; width: 100% !important; }

    #jsm-pro-root .jsmp-kpi {
      background: #0f172a !important;
      border: 1px solid #263348 !important;
      border-radius: 8px !important;
      padding: 7px 4px !important;
      text-align: center !important;
      min-width: 0 !important;
    }
    #jsm-pro-root .jsmp-kpi-lbl { font-size: 10.5px !important; color: #94a3b8 !important; white-space: nowrap !important; }
    #jsm-pro-root .jsmp-kpi-val { font-size: 13.5px !important; font-weight: 700 !important; color: #f8fafc !important; margin-top: 2px !important; }
    #jsm-pro-root .jsmp-kpi-val.green { color: #4ade80 !important; }
    #jsm-pro-root .jsmp-kpi-val.blue { color: #38bdf8 !important; }
    #jsm-pro-root .jsmp-kpi-val.amber { color: #fbbf24 !important; }

    #jsm-pro-root .jsmp-btn, #jsm-pro-modal .jsmp-btn {
      background: #334155 !important;
      color: #f8fafc !important;
      border: 1px solid #475569 !important;
      border-radius: 7px !important;
      padding: 6px 9px !important;
      font-size: 12px !important;
      font-weight: 600 !important;
      width: 100% !important;
      transition: filter 0.12s;
    }
    #jsm-pro-root .jsmp-btn:hover, #jsm-pro-modal .jsmp-btn:hover { filter: brightness(1.12); }
    #jsm-pro-root .jsmp-btn:disabled { opacity: 0.55 !important; cursor: not-allowed !important; }
    #jsm-pro-root .jsmp-btn.primary, #jsm-pro-modal .jsmp-btn.primary { background: #0284c7 !important; border-color: #0ea5e9 !important; }
    #jsm-pro-root .jsmp-btn.success, #jsm-pro-modal .jsmp-btn.success { background: #16a34a !important; border-color: #22c55e !important; }
    #jsm-pro-root .jsmp-btn.warn, #jsm-pro-modal .jsmp-btn.warn { background: #d97706 !important; border-color: #f59e0b !important; }
    #jsm-pro-root .jsmp-btn.danger, #jsm-pro-modal .jsmp-btn.danger { background: #dc2626 !important; border-color: #ef4444 !important; }
    #jsm-pro-root .jsmp-btn.sm { padding: 4px 8px !important; font-size: 11px !important; width: auto !important; flex-shrink: 0 !important; }
    #jsm-pro-root .jsmp-grid-4 .jsmp-btn.sm { width: 100% !important; padding: 4px 2px !important; }
    #jsm-pro-root .jsmp-btn.active { background: #0284c7 !important; border-color: #38bdf8 !important; color: #fff !important; }

    #jsm-pro-root .jsmp-select, #jsm-pro-root .jsmp-input {
      background: #0f172a !important;
      color: #f8fafc !important;
      border: 1px solid #334155 !important;
      border-radius: 6px !important;
      padding: 5px 7px !important;
      font-size: 12px !important;
    }

    #jsm-pro-root .jsmp-pill-bar {
      display: grid !important; grid-template-columns: repeat(5, minmax(0, 1fr)) !important;
      gap: 3px !important; background: #0f172a !important; padding: 3px !important;
      border-radius: 8px !important; border: 1px solid #263348 !important; width: 100% !important;
    }
    #jsm-pro-root .jsmp-pill {
      width: 100% !important; background: transparent !important; border: none !important; color: #94a3b8 !important;
      padding: 5px 2px !important; border-radius: 6px !important; font-size: 11px !important; font-weight: 600 !important;
    }
    #jsm-pro-root .jsmp-pill.active { background: #0284c7 !important; color: #fff !important; }

    #jsm-pro-root .jsmp-table-wrap { max-height: 150px; overflow-y: auto; border: 1px solid #263348; border-radius: 6px; }
    #jsm-pro-root .jsmp-table { width: 100%; border-collapse: collapse; font-size: 11px; }
    #jsm-pro-root .jsmp-table th { position: sticky; top: 0; background: #0b1220; color: #94a3b8; padding: 5px 4px; text-align: center; }
    #jsm-pro-root .jsmp-table td { padding: 4px; text-align: center; border-top: 1px solid #1e293b; }
    #jsm-pro-root .jsmp-win { color: #4ade80; font-weight: 700; }
    #jsm-pro-root .jsmp-loss { color: #f87171; font-weight: 700; }

    #jsmp-toast {
      position: fixed !important;
      bottom: 18px !important;
      right: 435px !important;
      z-index: 100005 !important;
      background: #020617 !important;
      color: #f8fafc !important;
      border: 1px solid #38bdf8 !important;
      padding: 9px 14px !important;
      border-radius: 9px !important;
      font: 12.5px/1.35 "Segoe UI", "Microsoft JhengHei", system-ui, sans-serif !important;
      box-shadow: 0 8px 28px rgba(0,0,0,0.5) !important;
      opacity: 0;
      pointer-events: none;
      transition: opacity 0.2s;
      max-width: 380px;
    }
    #jsmp-toast.show { opacity: 1; }

    #jsm-pro-modal {
      position: fixed !important;
      inset: 0 !important;
      z-index: 100010 !important;
      background: rgba(2, 6, 23, 0.75) !important;
      display: none;
      align-items: center;
      justify-content: center;
      font-family: "Segoe UI", "Microsoft JhengHei", system-ui, sans-serif !important;
    }
    #jsm-pro-modal.open { display: flex !important; }
    .jsmp-modal-box {
      width: 390px;
      max-width: 92vw;
      background: #0f172a;
      border: 1px solid #38bdf8;
      border-radius: 12px;
      padding: 18px;
      color: #e2e8f0;
      box-shadow: 0 16px 48px rgba(0,0,0,0.65);
    }
    .jsmp-modal-box h3 { margin: 0 0 8px; font-size: 15px; color: #38bdf8; }
    .jsmp-modal-box p { margin: 0 0 14px; font-size: 12.5px; color: #cbd5e1; line-height: 1.5; }
    .jsmp-modal-actions { display: flex; flex-direction: column; gap: 8px; }

    #jsm-pro-root .jsmp-cap-wrap { position: relative; background: #020617; border: 1px solid #334155; border-radius: 8px; overflow: hidden; }
    #jsmp-cap-canvas { width: 100%; height: auto; display: block; cursor: crosshair; }
    #jsm-pro-root .jsmp-note { font-size: 11px !important; color: #94a3b8 !important; line-height: 1.45 !important; }
    #jsm-pro-root .jsmp-chk { display: inline-flex !important; align-items: center !important; gap: 4px !important; font-size: 11px !important; color: #cbd5e1 !important; cursor: pointer !important; }
  `;

  const UI = {
    toastTimer: null,

    init() {
      const styleEl = document.createElement("style");
      styleEl.textContent = STYLES;
      document.head.appendChild(styleEl);

      const toggleBtn = document.createElement("button");
      toggleBtn.id = "jsm-pro-toggle";
      toggleBtn.className = "jsmp-hidden";
      toggleBtn.innerHTML = "⚡ JSM Pro Suite";
      toggleBtn.onclick = () => {
        State.collapsed = false;
        document.getElementById("jsm-pro-root").classList.remove("jsmp-hidden");
        toggleBtn.classList.add("jsmp-hidden");
      };
      document.body.appendChild(toggleBtn);

      const toast = document.createElement("div");
      toast.id = "jsmp-toast";
      document.body.appendChild(toast);

      const modal = document.createElement("div");
      modal.id = "jsm-pro-modal";
      modal.innerHTML = `
        <div class="jsmp-modal-box">
          <h3>⏹ 停止跑盤並復歸</h3>
          <p id="jsmp-modal-desc">跑盤已停止。請選擇本次跑盤數據的處理方式：</p>
          <div class="jsmp-modal-actions">
            <button class="jsmp-btn success" id="jsmp-m-keep">✅ 保留本次跑盤數據並復歸</button>
            <button class="jsmp-btn warn" id="jsmp-m-del-sess">🗑️ 刪除本次跑盤數據（保留先前歷史）</button>
            <button class="jsmp-btn danger" id="jsmp-m-del-all">💥 清空全部歷史統計紀錄</button>
            <button class="jsmp-btn" id="jsmp-m-cancel">取消</button>
          </div>
        </div>
      `;
      document.body.appendChild(modal);

      document.getElementById("jsmp-m-keep").onclick = () => {
        State.sessionId = "S_" + Date.now();
        modal.classList.remove("open");
        this.toast("✅ 已保留本次數據並完成復歸。");
        this.renderAll();
      };
      document.getElementById("jsmp-m-del-sess").onclick = () => {
        const before = State.records.length;
        State.records = State.records.filter((r) => r.sessionId !== State.sessionId);
        const removed = before - State.records.length;
        saveRecords();
        State.sessionId = "S_" + Date.now();
        modal.classList.remove("open");
        this.toast(`🗑️ 已刪除本次跑盤 ${removed} 筆數據，先前歷史已保留。`);
        this.renderAll();
      };
      document.getElementById("jsmp-m-del-all").onclick = () => {
        State.records = [];
        saveRecords();
        State.sessionId = "S_" + Date.now();
        modal.classList.remove("open");
        this.toast("💥 已清空全部歷史統計紀錄。");
        this.renderAll();
      };
      document.getElementById("jsmp-m-cancel").onclick = () => modal.classList.remove("open");

      const root = document.createElement("div");
      root.id = "jsm-pro-root";
      root.innerHTML = `
        <div class="jsmp-header">
          <div class="jsmp-title">⚡ JSM Pro <span style="font-size:10.5px;color:#94a3b8;font-weight:500;">v2.0</span></div>
          <div class="jsmp-row" style="flex-wrap:nowrap;">
            <span id="jsmp-conn-badge" class="jsmp-badge">偵測原版中…</span>
            <button class="jsmp-btn sm" id="jsmp-btn-collapse" title="收合面板">✕</button>
          </div>
        </div>
        <div class="jsmp-tabs">
          <button class="jsmp-tab active" data-tab="runner">🚀 跑盤</button>
          <button class="jsmp-tab" data-tab="capture">📺 擷取</button>
          <button class="jsmp-tab" data-tab="controls">⚡ 控制</button>
          <button class="jsmp-tab" data-tab="diag">🔧 診斷</button>
        </div>
        <div class="jsmp-body" id="jsmp-tab-runner"></div>
        <div class="jsmp-body" id="jsmp-tab-capture" style="display:none;"></div>
        <div class="jsmp-body" id="jsmp-tab-controls" style="display:none;"></div>
        <div class="jsmp-body" id="jsmp-tab-diag" style="display:none;"></div>
      `;
      document.body.appendChild(root);

      document.getElementById("jsmp-btn-collapse").onclick = () => {
        State.collapsed = true;
        root.classList.add("jsmp-hidden");
        toggleBtn.classList.remove("jsmp-hidden");
      };

      root.querySelectorAll(".jsmp-tab").forEach((btn) => {
        btn.onclick = () => {
          State.activeTab = btn.dataset.tab;
          root.querySelectorAll(".jsmp-tab").forEach((b) => b.classList.toggle("active", b === btn));
          ["runner", "capture", "controls", "diag"].forEach((t) => {
            document.getElementById("jsmp-tab-" + t).style.display = t === State.activeTab ? "flex" : "none";
          });
          if (State.activeTab === "diag") this.renderDiagnostics();
          if (State.activeTab === "controls") this.renderControlsTab();
          if (State.activeTab === "runner") this.renderStatsAndChart();
        };
      });

      this.buildRunnerTab();
      this.buildCaptureTab();
      this.buildControlsTab();
      this.buildDiagTab();

      setTimeout(() => {
        JSMBridge.discover();
        this.renderAll();
      }, 450);

      setInterval(() => {
        if (!State.running) {
          const snap = JSMBridge.getBoardSnapshot();
          this.updateLiveHUD(snap);
        }
      }, 350);
    },

    toast(msg) {
      const el = document.getElementById("jsmp-toast");
      if (!el) return;
      el.textContent = msg;
      el.classList.add("show");
      if (this.toastTimer) clearTimeout(this.toastTimer);
      this.toastTimer = setTimeout(() => el.classList.remove("show"), 3600);
    },

    showResetModal() {
      const sessCount = State.records.filter((r) => r.sessionId === State.sessionId).length;
      const totalCount = State.records.length;
      const desc = document.getElementById("jsmp-modal-desc");
      if (desc) {
        desc.textContent = `本次跑盤共累積 ${sessCount} 場（全部歷史共 ${totalCount} 場）。請選擇要保留或刪除本次數據：`;
      }
      document.getElementById("jsm-pro-modal").classList.add("open");
    },

    buildRunnerTab() {
      const box = document.getElementById("jsmp-tab-runner");
      box.innerHTML = `
        <div class="jsmp-card">
          <div class="jsmp-card-title">
            <span>🎮 原版 JSM 全自動無限跑盤</span>
            <span id="jsmp-run-status" class="jsmp-badge">待命中</span>
          </div>
          <div class="jsmp-grid-2" style="margin-bottom:8px;">
            <div>
              <div class="jsmp-note" style="margin-bottom:3px;">求解風格（連動原版 JSM）</div>
              <select id="jsmp-sel-style" class="jsmp-select" style="width:100%;">
                <option value="eff">⚡ 最高效率 (Efficiency)</option>
                <option value="nfeff">⚡ 盲掃效率 (NF Efficiency)</option>
                <option value="flag">🚩 標準插旗 (Flagging)</option>
                <option value="noflag">🚫 純盲掃 (No Flagging)</option>
              </select>
            </div>
            <div>
              <div class="jsmp-note" style="margin-bottom:3px;">局間間隔 (ms)</div>
              <input id="jsmp-inp-delay" type="number" class="jsmp-input" min="20" max="2000" step="10" value="60" style="width:100%;" />
            </div>
          </div>
          <div class="jsmp-grid-3">
            <button class="jsmp-btn success" id="jsmp-btn-start">▶ 開始跑盤</button>
            <button class="jsmp-btn warn" id="jsmp-btn-pause">⏸ 暫停</button>
            <button class="jsmp-btn danger" id="jsmp-btn-stop">⏹ 停止復歸</button>
          </div>
        </div>

        <div class="jsmp-card">
          <div class="jsmp-card-title">
            <span>📊 當局即時效率（Solved 3BV ÷ Clicks）</span>
            <span id="jsmp-live-state" class="jsmp-badge">-</span>
          </div>
          <div class="jsmp-grid-4">
            <div class="jsmp-kpi"><div class="jsmp-kpi-lbl">已解/總 3BV</div><div class="jsmp-kpi-val" id="jsmp-live-3bv">0/0</div></div>
            <div class="jsmp-kpi"><div class="jsmp-kpi-lbl">總點擊數</div><div class="jsmp-kpi-val" id="jsmp-live-clicks">0</div></div>
            <div class="jsmp-kpi"><div class="jsmp-kpi-lbl">即時效率</div><div class="jsmp-kpi-val green" id="jsmp-live-eff">0%</div></div>
            <div class="jsmp-kpi"><div class="jsmp-kpi-lbl">本局耗時</div><div class="jsmp-kpi-val blue" id="jsmp-live-time">0.0s</div></div>
          </div>
        </div>

        <div class="jsmp-card">
          <div class="jsmp-card-title">
            <span>📈 統計區間與表現指標</span>
            <button class="jsmp-btn sm" id="jsmp-btn-csv">⬇ 匯出 CSV</button>
          </div>
          <div class="jsmp-pill-bar" id="jsmp-filter-bar" style="margin-bottom:8px;">
            <button class="jsmp-pill" data-win="session">本次</button>
            <button class="jsmp-pill" data-win="10">近 10 場</button>
            <button class="jsmp-pill" data-win="50">近 50 場</button>
            <button class="jsmp-pill" data-win="100">近 100 場</button>
            <button class="jsmp-pill active" data-win="all">全部</button>
          </div>
          <div class="jsmp-grid-3" style="margin-bottom:6px;">
            <div class="jsmp-kpi"><div class="jsmp-kpi-lbl">勝率 (勝/總)</div><div class="jsmp-kpi-val blue" id="jsmp-st-wr">0.0%</div></div>
            <div class="jsmp-kpi"><div class="jsmp-kpi-lbl">平均效率</div><div class="jsmp-kpi-val green" id="jsmp-st-eff">0.0%</div></div>
            <div class="jsmp-kpi"><div class="jsmp-kpi-lbl">最高效率</div><div class="jsmp-kpi-val amber" id="jsmp-st-maxeff">0.0%</div></div>
          </div>
          <div class="jsmp-grid-3">
            <div class="jsmp-kpi"><div class="jsmp-kpi-lbl">平均耗時</div><div class="jsmp-kpi-val" id="jsmp-st-time">0.00s</div></div>
            <div class="jsmp-kpi"><div class="jsmp-kpi-lbl">最快通關</div><div class="jsmp-kpi-val" id="jsmp-st-best">-</div></div>
            <div class="jsmp-kpi"><div class="jsmp-kpi-lbl">累計時間 / 連勝</div><div class="jsmp-kpi-val" id="jsmp-st-total">00:00</div></div>
          </div>
        </div>

        <div class="jsmp-card">
          <div class="jsmp-card-title"><span>📉 滾動勝率（藍）與單局效率（綠）趨勢圖</span></div>
          <canvas id="jsmp-trend-chart" width="380" height="120" style="width:100%;height:120px;background:#020617;border-radius:6px;"></canvas>
        </div>

        <div class="jsmp-card">
          <div class="jsmp-card-title"><span>🧾 最近對局明細</span><span id="jsmp-rec-count" class="jsmp-note">0 場</span></div>
          <div class="jsmp-table-wrap">
            <table class="jsmp-table">
              <thead><tr><th>#</th><th>結果</th><th>耗時</th><th>3BV</th><th>點擊</th><th>效率</th></tr></thead>
              <tbody id="jsmp-rec-tbody"></tbody>
            </table>
          </div>
        </div>
      `;

      document.getElementById("jsmp-sel-style").onchange = (e) => {
        State.playStyle = e.target.value;
        JSMBridge.applyPlayStyle(State.playStyle);
      };
      document.getElementById("jsmp-inp-delay").onchange = (e) => {
        State.loopDelayMs = Math.max(20, parseInt(e.target.value, 10) || 60);
      };
      document.getElementById("jsmp-btn-start").onclick = () => AutoRunner.start();
      document.getElementById("jsmp-btn-pause").onclick = () => AutoRunner.pause();
      document.getElementById("jsmp-btn-stop").onclick = () => AutoRunner.openStopResetModal();
      document.getElementById("jsmp-btn-csv").onclick = () => this.exportCSV();

      document.getElementById("jsmp-filter-bar").querySelectorAll(".jsmp-pill").forEach((p) => {
        p.onclick = () => {
          State.windowFilter = p.dataset.win;
          document.querySelectorAll("#jsmp-filter-bar .jsmp-pill").forEach((x) => x.classList.toggle("active", x === p));
          this.renderStatsAndChart();
        };
      });
    },

    buildCaptureTab() {
      const box = document.getElementById("jsmp-tab-capture");
      box.innerHTML = `
        <div class="jsmp-card">
          <div class="jsmp-card-title"><span>📺 自動抓格即時擷取 → 送入 100% 原版 JSM 求解</span></div>
          <div class="jsmp-grid-2" style="margin-bottom:6px;">
            <button class="jsmp-btn primary" id="jsmp-cap-start">📡 開始分享螢幕/視窗</button>
            <button class="jsmp-btn danger" id="jsmp-cap-stop">⏹ 停止分享</button>
          </div>
          <div class="jsmp-grid-2" style="margin-bottom:8px;">
            <button class="jsmp-btn success" id="jsmp-cap-autodetect">🤖 全畫面自動偵測格線</button>
            <button class="jsmp-btn" id="jsmp-cap-snap">🎯 框內亞像素鎖定</button>
          </div>
          <div class="jsmp-cap-wrap" style="margin-bottom:6px;">
            <canvas id="jsmp-cap-canvas" width="380" height="220"></canvas>
          </div>
          <div class="jsmp-row" style="margin-bottom:6px;">
            <label class="jsmp-chk"><input type="checkbox" id="jsmp-chk-zoom">🔎 裁切放大盤面</label>
            <label class="jsmp-chk"><input type="checkbox" id="jsmp-chk-tol" checked>🛡 局部容錯</label>
            <label class="jsmp-chk"><input type="checkbox" id="jsmp-chk-lbl" checked>疊字除錯</label>
            <label class="jsmp-chk"><input type="checkbox" id="jsmp-chk-adim" checked>自動判格數</label>
          </div>
          <div id="jsmp-cap-status" class="jsmp-note" style="color:#38bdf8;margin-bottom:6px;">尚未開始擷取。</div>
          <div class="jsmp-grid-2">
            <button class="jsmp-btn success" id="jsmp-cap-once">📸 單次送入原版 JSM</button>
            <button class="jsmp-btn" id="jsmp-cap-auto">🔄 開啟即時自動同步</button>
          </div>
        </div>

        <div class="jsmp-card">
          <div class="jsmp-card-title"><span>📐 外部盤面規格與框線微調</span></div>
          <div class="jsmp-row" style="margin-bottom:6px;">
            <button class="jsmp-btn sm" data-grid="30,16,99">高級 30×16/99</button>
            <button class="jsmp-btn sm" data-grid="16,16,40">中級 16×16/40</button>
            <button class="jsmp-btn sm" data-grid="9,9,10">初級 9×9/10</button>
          </div>
          <div class="jsmp-grid-3" style="margin-bottom:8px;">
            <label class="jsmp-note">寬 <input id="jsmp-cap-cols" class="jsmp-input" type="number" value="30" style="width:100%;"/></label>
            <label class="jsmp-note">高 <input id="jsmp-cap-rows" class="jsmp-input" type="number" value="16" style="width:100%;"/></label>
            <label class="jsmp-note">總雷 <input id="jsmp-cap-mines" class="jsmp-input" type="number" value="99" style="width:100%;"/></label>
          </div>
          <div class="jsmp-grid-4">
            <button class="jsmp-btn sm" data-nudge="x,-1">X -1</button>
            <button class="jsmp-btn sm" data-nudge="x,1">X +1</button>
            <button class="jsmp-btn sm" data-nudge="y,-1">Y -1</button>
            <button class="jsmp-btn sm" data-nudge="y,1">Y +1</button>
            <button class="jsmp-btn sm" data-nudge="w,-1">寬 -1</button>
            <button class="jsmp-btn sm" data-nudge="w,1">寬 +1</button>
            <button class="jsmp-btn sm" data-nudge="h,-1">高 -1</button>
            <button class="jsmp-btn sm" data-nudge="h,1">高 +1</button>
          </div>
        </div>

        <div class="jsmp-card">
          <div class="jsmp-card-title">
            <span>🧪 配色主題與吸管修正校準</span>
            <button class="jsmp-btn sm" id="jsmp-calib-clear">清除校準</button>
          </div>
          <select id="jsmp-cap-preset" class="jsmp-select" style="width:100%;margin-bottom:8px;">
            <option value="auto">🤖 全自動智慧辨識（支援亮/暗/Google/經典）</option>
            <option value="classic">經典 3D 立體風格（WoM / WinXP / Arbiter）</option>
            <option value="google">Google 踩地雷扁平風格</option>
          </select>
          <div class="jsmp-note" style="margin-bottom:6px;">若個別數字有誤判，先點下方標籤再點上方預覽框內對應格子即可學習：</div>
          <div class="jsmp-row" id="jsmp-calib-btns">
            ${["H","0","1","2","3","4","5","6","7","8","F"].map((k) =>
              `<button class="jsmp-btn sm" data-cal="${k}">${k === "H" ? "未開" : k === "F" ? "旗子" : k}</button>`
            ).join("")}
          </div>
        </div>
      `;

      document.getElementById("jsmp-cap-start").onclick = () => ScreenCapture.startShare();
      document.getElementById("jsmp-cap-stop").onclick = () => ScreenCapture.stopShare();
      document.getElementById("jsmp-cap-autodetect").onclick = () => ScreenCapture.autoDetectBoard(false);
      document.getElementById("jsmp-cap-snap").onclick = () => ScreenCapture.autoDetectBoard(true);
      document.getElementById("jsmp-cap-once").onclick = () => ScreenCapture.captureAndSync(true);
      document.getElementById("jsmp-cap-auto").onclick = () => {
        if (!State.capVideo) { UI.toast("⚠️ 請先開始分享螢幕/視窗。"); return; }
        State.capAutoSync = !State.capAutoSync;
        this.renderCaptureControls();
        if (State.capAutoSync) ScreenCapture.captureAndSync(true);
      };

      document.getElementById("jsmp-chk-zoom").onchange = (e) => { State.capZoomROI = e.target.checked; ScreenCapture.drawPreview(); };
      document.getElementById("jsmp-chk-tol").onchange = (e) => { State.capTolerant = e.target.checked; };
      document.getElementById("jsmp-chk-lbl").onchange = (e) => { State.capShowLabels = e.target.checked; ScreenCapture.drawPreview(); };
      document.getElementById("jsmp-chk-adim").onchange = (e) => { State.capAutoDim = e.target.checked; };

      box.querySelectorAll("[data-grid]").forEach((btn) => {
        btn.onclick = () => {
          const [c, r, m] = btn.dataset.grid.split(",").map(Number);
          State.capCols = c; State.capRows = r; State.capMines = m;
          document.getElementById("jsmp-cap-cols").value = c;
          document.getElementById("jsmp-cap-rows").value = r;
          document.getElementById("jsmp-cap-mines").value = m;
          ScreenCapture.drawPreview();
        };
      });

      ["cols", "rows", "mines"].forEach((k) => {
        document.getElementById("jsmp-cap-" + k).onchange = (e) => {
          const v = Math.max(1, parseInt(e.target.value, 10) || 1);
          if (k === "cols") State.capCols = v;
          if (k === "rows") State.capRows = v;
          if (k === "mines") State.capMines = v;
          ScreenCapture.drawPreview();
        };
      });

      box.querySelectorAll("[data-nudge]").forEach((btn) => {
        btn.onclick = () => {
          const [prop, delta] = btn.dataset.nudge.split(",");
          State.capROI[prop] = Math.max(0, Math.round((State.capROI[prop] + Number(delta)) * 10) / 10);
          ScreenCapture.drawPreview();
        };
      });

      document.getElementById("jsmp-cap-preset").onchange = (e) => {
        State.capPreset = e.target.value;
        this.renderCaptureControls();
      };

      document.getElementById("jsmp-calib-clear").onclick = () => {
        delete State.capCalibData[State.capPreset];
        localStorage.setItem(STORAGE_CALIB, JSON.stringify(State.capCalibData));
        UI.toast("已清除目前模式的自訂校準資料。");
        this.renderCaptureControls();
      };

      box.querySelectorAll("[data-cal]").forEach((btn) => {
        btn.onclick = () => {
          State.capCalibTarget = State.capCalibTarget === btn.dataset.cal ? null : btn.dataset.cal;
          this.renderCaptureControls();
          if (State.capCalibTarget) {
            UI.toast(`🧪 請點擊預覽畫面盤面內對應「${btn.textContent}」的格子完成學習`);
          }
        };
      });

      const cv = document.getElementById("jsmp-cap-canvas");
      cv.addEventListener("mousedown", (e) => {
        if (!State.capVideo) return;
        const rect = cv.getBoundingClientRect();
        const nx = (e.clientX - rect.left) / rect.width;
        const ny = (e.clientY - rect.top) / rect.height;
        if (State.capCalibTarget) {
          ScreenCapture.calibrateAtPreviewPoint(nx, ny);
          return;
        }
        if (State.capZoomROI) {
          UI.toast("提示：取消勾選「🔎 裁切放大盤面」即可重新在全畫面拖曳框選。");
          return;
        }
        State.capDragging = true;
        State.capDragStart = { nx, ny };
      });
      window.addEventListener("mousemove", (e) => {
        if (!State.capDragging || !State.capVideo) return;
        const rect = cv.getBoundingClientRect();
        const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
        const vw = State.capVideo.videoWidth;
        const vh = State.capVideo.videoHeight;
        const x1 = Math.min(State.capDragStart.nx, nx) * vw;
        const y1 = Math.min(State.capDragStart.ny, ny) * vh;
        const x2 = Math.max(State.capDragStart.nx, nx) * vw;
        const y2 = Math.max(State.capDragStart.ny, ny) * vh;
        State.capROI = { x: Math.round(x1), y: Math.round(y1), w: Math.round(x2 - x1), h: Math.round(y2 - y1) };
        ScreenCapture.drawPreview();
      });
      window.addEventListener("mouseup", () => {
        if (State.capDragging) {
          State.capDragging = false;
          ScreenCapture.drawPreview();
        }
      });
    },

    buildControlsTab() {
      const box = document.getElementById("jsmp-tab-controls");
      box.innerHTML = `
        <div class="jsmp-card">
          <div class="jsmp-card-title"><span>⚡ 原版 JSM 最高效率與求解風格快捷切換</span></div>
          <div class="jsmp-note" style="margin-bottom:8px;">
            效率定義：<b>Efficiency = Solved 3BV ÷ Total Clicks × 100%</b><br/>
            點擊數越少效率越高；原版 <b>Efficiency</b> 模式會評估全域共享雷插旗與雙擊組合以最小化點擊數。
          </div>
          <div class="jsmp-grid-2" style="margin-bottom:8px;">
            <button class="jsmp-btn primary" data-qstyle="eff">⚡ Efficiency (最高效率)</button>
            <button class="jsmp-btn" data-qstyle="nfeff">⚡ NF Efficiency (盲掃效率)</button>
            <button class="jsmp-btn" data-qstyle="flag">🚩 Flagging (標準插旗)</button>
            <button class="jsmp-btn" data-qstyle="noflag">🚫 No Flagging (純盲掃)</button>
          </div>
          <div class="jsmp-grid-2">
            <button class="jsmp-btn" id="jsmp-q-player">🎮 切換至遊玩模式</button>
            <button class="jsmp-btn" id="jsmp-q-analyser">🔬 切換至分析器模式</button>
          </div>
        </div>

        <div class="jsmp-card">
          <div class="jsmp-card-title"><span>🎛️ 原版 JSM 常用開關（繁中對照）</span></div>
          <div id="jsmp-q-toggles" class="jsmp-row" style="flex-direction:column;align-items:stretch;"></div>
        </div>

        <div class="jsmp-card">
          <div class="jsmp-card-title"><span>🎯 單局快速指令</span></div>
          <div class="jsmp-grid-3">
            <button class="jsmp-btn success" id="jsmp-q-new">🆕 開新局</button>
            <button class="jsmp-btn primary" id="jsmp-q-analyse">🧠 立即分析</button>
            <button class="jsmp-btn" id="jsmp-q-replay">🔁 重玩同盤</button>
          </div>
        </div>
      `;

      box.querySelectorAll("[data-qstyle]").forEach((btn) => {
        btn.onclick = () => {
          State.playStyle = btn.dataset.qstyle;
          document.getElementById("jsmp-sel-style").value = State.playStyle;
          const ok = JSMBridge.applyPlayStyle(State.playStyle);
          UI.toast(ok ? `✅ 已切換原版 JSM 風格為：${btn.textContent}` : "⚠️ 未偵測到風格選項，請到「🔧 診斷」綁定。");
        };
      });
      document.getElementById("jsmp-q-player").onclick = () => JSMBridge.ensureMode("player");
      document.getElementById("jsmp-q-analyser").onclick = () => JSMBridge.ensureMode("analysis");
      document.getElementById("jsmp-q-new").onclick = () => JSMBridge.startNewGame();
      document.getElementById("jsmp-q-analyse").onclick = () => JSMBridge.triggerAnalyse();
      document.getElementById("jsmp-q-replay").onclick = () => fireClick(JSMBridge.controls.btnPlayAgain);
    },

    buildDiagTab() {
      const box = document.getElementById("jsmp-tab-diag");
      box.innerHTML = `
        <div class="jsmp-card">
          <div class="jsmp-card-title">
            <span>🧪 一鍵自動驗收測試</span>
            <span id="jsmp-selftest-badge" class="jsmp-badge">尚未測試</span>
          </div>
          <div class="jsmp-note" style="margin-bottom:8px;">
            自動依序驗證：原版 Board/API 連線 ➔ 合成盤面注入與重繪 ➔ 原版求解輸出 ➔ 讀色引擎準確率 ➔ 2 局自動跑盤與效率計算。
          </div>
          <div class="jsmp-row" style="margin-bottom:8px;justify-content:space-between;">
            <label class="jsmp-chk"><input type="checkbox" id="jsmp-chk-st-run" checked>含 2 局自動跑盤驗收（測完自動清除暫存）</label>
          </div>
          <div class="jsmp-grid-2" style="margin-bottom:8px;">
            <button class="jsmp-btn success" id="jsmp-btn-selftest">🧪 開始一鍵自動驗收</button>
            <button class="jsmp-btn primary" id="jsmp-btn-st-copy">📋 複製測試報告</button>
          </div>
          <textarea id="jsmp-selftest-out" readonly rows="8" style="width:100%;background:#020617;color:#cbd5e1;border:1px solid #334155;border-radius:6px;padding:7px;font:11px/1.45 monospace;resize:vertical;" placeholder="點擊「開始一鍵自動驗收」後，測試結果與除錯診斷將顯示於此..."></textarea>
        </div>

        <div class="jsmp-card">
          <div class="jsmp-card-title">
            <span>🔧 原版 JSM 物件與按鈕綁定狀態</span>
            <button class="jsmp-btn sm primary" id="jsmp-diag-rescan">🔄 重新掃描</button>
          </div>
          <div class="jsmp-note" style="margin-bottom:8px;">
            若未來原版 GitHub 更新改了按鈕 ID 導致某項顯示「待綁定」，點擊右側「🎯 綁定」再去點左側原版頁面對應按鈕即可永久記憶。
          </div>
          <div id="jsmp-diag-list" style="display:flex;flex-direction:column;gap:5px;"></div>
          <div style="margin-top:10px;display:flex;justify-content:flex-end;">
            <button class="jsmp-btn sm danger" id="jsmp-diag-reset">清除所有手動綁定</button>
          </div>
        </div>
      `;

      document.getElementById("jsmp-btn-selftest").onclick = () => {
        const incRun = !!document.getElementById("jsmp-chk-st-run")?.checked;
        SelfTest.runAll(incRun);
      };
      document.getElementById("jsmp-btn-st-copy").onclick = async () => {
        const txt = document.getElementById("jsmp-selftest-out")?.value || "";
        if (!txt.trim()) { UI.toast("目前還沒有測試報告可複製。"); return; }
        try {
          await navigator.clipboard.writeText(txt);
          UI.toast("📋 已複製測試報告，直接貼給我就好！");
        } catch (_) {
          const ta = document.getElementById("jsmp-selftest-out");
          ta.select();
          document.execCommand("copy");
          UI.toast("📋 已複製測試報告！");
        }
      };

      document.getElementById("jsmp-diag-rescan").onclick = () => {
        JSMBridge.discover();
        this.renderDiagnostics();
        UI.toast("🔄 已重新掃描原版 JSM 頁面元素。");
      };
      document.getElementById("jsmp-diag-reset").onclick = () => {
        JSMBridge.customSelectors = {};
        JSMBridge.saveBindings();
        JSMBridge.discover();
        this.renderDiagnostics();
        UI.toast("已重置手動綁定設定。");
      };
    },

    renderControlsTab() {
      const wrap = document.getElementById("jsmp-q-toggles");
      if (!wrap) return;
      const items = [
        ["chkOpening", "Opening on start（首擊保證開空 3,3）"],
        ["chkNoGuess", "No Guess（生成無猜盤面）"],
        ["chkFastMode", "Fast Mode（極速略過基礎步）"],
        ["chkShowHints", "Show Hints（即時顯示原版提示）"],
        ["chkAutoPlay", "Auto Play（自動解 100% 安全格）"],
        ["chkAcceptGuesses", "Accept Guesses（自動執行猜測至終局）"],
      ];
      wrap.innerHTML = "";
      for (const [key, label] of items) {
        const el = JSMBridge.controls[key];
        const row = document.createElement("label");
        row.style.cssText = "display:flex;align-items:center;justify-content:space-between;background:#0f172a;padding:6px 9px;border-radius:6px;border:1px solid #263348;cursor:pointer;";
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = !!(el && el.checked);
        cb.disabled = !el;
        cb.onchange = () => { if (el) setCheckboxState(el, cb.checked); };
        const sp = document.createElement("span");
        sp.textContent = label + (el ? "" : " (未偵測)");
        sp.style.color = el ? "#e2e8f0" : "#64748b";
        row.appendChild(sp);
        row.appendChild(cb);
        wrap.appendChild(row);
      }
    },

    renderDiagnostics() {
      const list = document.getElementById("jsmp-diag-list");
      if (!list) return;
      const b = JSMBridge.getBoardObject();
      const d = JSMBridge.getBoardDims(b);
      const hasRender = typeof probeGlobal("renderTiles") === "function";
      const hasDoAnalysis = typeof probeGlobal("doAnalysis") === "function";
      const hasUpdateMine = typeof probeGlobal("updateMineCount") === "function";
      const rows = [
        { key: "_board", label: "原版 Board 核心物件", ok: !!(b && d.width && d.height), info: b && d.width ? `${d.width}×${d.height} / ${d.mines} 雷` : "未連線（請點上方「一鍵自動驗收」查看全域掃描）", pickable: false },
        { key: "_api", label: "原版繪圖與分析 API", ok: hasRender && hasDoAnalysis, info: `renderTiles:${hasRender ? "OK" : "無"} · doAnalysis:${hasDoAnalysis ? "OK" : "無"} · updateMineCount:${hasUpdateMine ? "OK" : "無"}`, pickable: false },
        { key: "boardCanvas", label: "主棋盤 Canvas", ok: !!JSMBridge.controls.boardCanvas, pickable: true },
        { key: "btnNewGame", label: "New Game 按鈕", ok: !!JSMBridge.controls.btnNewGame, pickable: true },
        { key: "btnAnalyse", label: "Analyse 分析按鈕", ok: !!JSMBridge.controls.btnAnalyse, pickable: true },
        { key: "btnSwitchMode", label: "切換 Player/Analyser 按鈕", ok: !!JSMBridge.controls.btnSwitchMode, pickable: true },
        { key: "chkAutoPlay", label: "Auto play 開關", ok: !!JSMBridge.controls.chkAutoPlay, pickable: true },
        { key: "chkAcceptGuesses", label: "Accept guesses 開關", ok: !!JSMBridge.controls.chkAcceptGuesses, pickable: true },
        { key: "radioStyleEff", label: "Efficiency 最高效率選項", ok: !!(JSMBridge.controls.radioStyleEff || JSMBridge.controls.styleSelect), pickable: true },
      ];

      list.innerHTML = "";
      for (const r of rows) {
        const div = document.createElement("div");
        div.style.cssText = "display:flex;align-items:center;justify-content:space-between;background:#0f172a;padding:6px 8px;border-radius:6px;border:1px solid #263348;";
        const left = document.createElement("div");
        left.innerHTML = `<div style="font-weight:600;">${r.label}</div><div style="font-size:10.5px;color:#94a3b8;">${r.info || (r.ok ? "已自動綁定" : "未偵測")}</div>`;
        const right = document.createElement("div");
        right.className = "jsmp-row";
        const badge = document.createElement("span");
        badge.className = "jsmp-badge " + (r.ok ? "ok" : "warn");
        badge.textContent = r.ok ? "已連線" : "待綁定";
        right.appendChild(badge);
        if (r.pickable) {
          const btn = document.createElement("button");
          btn.className = "jsmp-btn sm";
          btn.textContent = "🎯 綁定";
          btn.onclick = () => Picker.start(r.key, r.label);
          right.appendChild(btn);
        }
        div.appendChild(left);
        div.appendChild(right);
        list.appendChild(div);
      }
    },

    renderCaptureControls() {
      const autoBtn = document.getElementById("jsmp-cap-auto");
      if (autoBtn) {
        autoBtn.textContent = State.capAutoSync ? "⏸ 停止即時自動同步" : "🔄 開啟即時自動同步";
        autoBtn.className = "jsmp-btn " + (State.capAutoSync ? "warn" : "");
      }
      const chkZoom = document.getElementById("jsmp-chk-zoom");
      if (chkZoom) chkZoom.checked = State.capZoomROI;

      const calib = State.capCalibData[State.capPreset] || {};
      document.querySelectorAll("#jsmp-calib-btns [data-cal]").forEach((btn) => {
        const k = btn.dataset.cal;
        btn.classList.toggle("active", State.capCalibTarget === k);
        btn.style.borderColor = calib[k] ? "#22c55e" : "";
      });
    },

    updateCaptureStatus(syncRes, ov) {
      const el = document.getElementById("jsmp-cap-status");
      if (!el) return;
      if (!syncRes.ok) {
        el.textContent = "⚠️ " + syncRes.reason;
        el.style.color = "#fbbf24";
        return;
      }
      const anomTxt = syncRes.anomalies && syncRes.anomalies.size > 0
        ? `（容錯修正 ${syncRes.anomalies.size} 格異常）`
        : "";
      if (ov.safe.size > 0) {
        el.textContent = `✅ 已送入原版 JSM！安全 ${ov.safe.size} 格 · 確定雷 ${ov.mines.size} 格 ${anomTxt}`;
        el.style.color = "#4ade80";
      } else if (ov.bestGuess) {
        const tag = ov.bestGuess.isOpening ? "開局建議" : "最佳建議";
        el.textContent = `🎯 已送入原版 JSM！${tag} (${ov.bestGuess.y + 1}, ${ov.bestGuess.x + 1})（完整原版機率見左側）${anomTxt}`;
        el.style.color = "#fbbf24";
      } else {
        el.textContent = `✅ 已同步盤面至左側原版 JSM Analyser ${anomTxt}`;
        el.style.color = "#38bdf8";
      }
    },

    updateLiveHUD(snap) {
      const conn = document.getElementById("jsmp-conn-badge");
      if (conn) {
        conn.textContent = snap.connected ? `原版已連線 (${snap.width}×${snap.height})` : "未偵測 Board";
        conn.className = "jsmp-badge " + (snap.connected ? "ok" : "warn");
      }
      const setTxt = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = v; };
      setTxt("jsmp-live-3bv", `${snap.solved3BV}/${snap.total3BV}`);
      setTxt("jsmp-live-clicks", String(snap.clicks));
      setTxt("jsmp-live-eff", snap.clicks > 0 ? snap.efficiency.toFixed(1) + "%" : "0.0%");
      const tSec = State.running && State.gameStartMs > 0 ? (performance.now() - State.gameStartMs) / 1000 : 0;
      setTxt("jsmp-live-time", tSec.toFixed(1) + "s");

      const elSt = document.getElementById("jsmp-live-state");
      if (elSt) {
        const map = { ready: "就緒", playing: "進行中", won: "通關", lost: "踩雷", unknown: "待連線" };
        elSt.textContent = map[snap.state] || snap.state;
        elSt.className = "jsmp-badge " + (snap.state === "won" ? "ok" : snap.state === "lost" ? "warn" : "");
      }
    },

    renderStatsAndChart() {
      const list = getFilteredRecords();
      const st = computeStats(list);

      const runBadge = document.getElementById("jsmp-run-status");
      if (runBadge) {
        runBadge.textContent = State.running ? (State.paused ? "已暫停" : "全自動跑盤中…") : "待命中";
        runBadge.className = "jsmp-badge " + (State.running && !State.paused ? "ok" : State.paused ? "warn" : "");
      }
      const pauseBtn = document.getElementById("jsmp-btn-pause");
      if (pauseBtn) pauseBtn.textContent = State.paused ? "▶ 繼續" : "⏸ 暫停";

      const setTxt = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = v; };
      setTxt("jsmp-st-wr", `${st.winRate.toFixed(1)}% (${st.wins}/${st.total})`);
      setTxt("jsmp-st-eff", `${st.avgEff.toFixed(1)}%`);
      setTxt("jsmp-st-maxeff", `${st.maxEff.toFixed(1)}%`);
      setTxt("jsmp-st-time", formatDuration(st.avgTime));
      setTxt("jsmp-st-best", st.bestWinTime > 0 ? formatDuration(st.bestWinTime) : "-");
      setTxt("jsmp-st-total", `${formatHMS(st.totalTime)} / ${st.maxStreak}連勝`);
      setTxt("jsmp-rec-count", `${list.length} 場`);

      const tbody = document.getElementById("jsmp-rec-tbody");
      if (tbody) {
        const recent = list.slice(-80).reverse();
        const startIdx = list.length;
        tbody.innerHTML = recent.map((r, i) => `
          <tr>
            <td>${startIdx - i}</td>
            <td class="${r.won ? "jsmp-win" : "jsmp-loss"}">${r.won ? "勝" : "敗"}</td>
            <td>${(r.durationMs / 1000).toFixed(2)}s</td>
            <td>${r.solved3BV}/${r.total3BV}</td>
            <td>${r.clicks}</td>
            <td style="color:${r.efficiency >= 100 ? "#4ade80" : "#e2e8f0"};font-weight:600;">${r.efficiency.toFixed(1)}%</td>
          </tr>
        `).join("");
      }

      this.drawTrendChart(list);
    },

    drawTrendChart(list) {
      const cv = document.getElementById("jsmp-trend-chart");
      if (!cv) return;
      const ctx = cv.getContext("2d");
      const W = cv.width, H = cv.height;
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = "#020617";
      ctx.fillRect(0, 0, W, H);

      if (list.length < 2) {
        ctx.fillStyle = "#64748b";
        ctx.font = "11.5px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("跑盤滿 2 場後將即時繪製滾動勝率與效率雙曲線圖", W / 2, H / 2);
        return;
      }

      const pad = { l: 28, r: 10, t: 12, b: 16 };
      const cw = W - pad.l - pad.r;
      const ch = H - pad.t - pad.b;

      const maxY = Math.max(140, ...list.map((r) => r.efficiency || 0));
      const yOf = (val) => pad.t + ch * (1 - Math.min(maxY, Math.max(0, val)) / maxY);

      ctx.strokeStyle = "#1e293b";
      ctx.lineWidth = 1;
      for (const lv of [50, 100]) {
        const y = yOf(lv);
        ctx.setLineDash(lv === 100 ? [4, 3] : []);
        ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(W - pad.r, y); ctx.stroke();
        ctx.fillStyle = "#64748b";
        ctx.font = "9.5px monospace";
        ctx.textAlign = "right";
        ctx.fillText(lv + "%", pad.l - 4, y + 3);
      }
      ctx.setLineDash([]);

      const pts = list.slice(-120);
      const xOf = (idx) => pad.l + (idx / (pts.length - 1)) * cw;

      ctx.strokeStyle = "#22c55e";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      pts.forEach((r, i) => {
        const x = xOf(i), y = yOf(r.efficiency || 0);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.stroke();

      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 2;
      ctx.beginPath();
      let wins = 0;
      pts.forEach((r, i) => {
        if (r.won) wins++;
        const wr = (wins / (i + 1)) * 100;
        const x = xOf(i), y = yOf(wr);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.stroke();
    },

    exportCSV() {
      const list = getFilteredRecords();
      if (!list.length) { UI.toast("目前區間沒有紀錄可匯出。"); return; }
      const header = ["場次", "時間", "盤面規格", "求解風格", "勝負", "耗時(秒)", "Solved_3BV", "Total_3BV", "總點擊數", "效率_Efficiency(%)"];
      const lines = [header.join(",")];
      list.forEach((r, i) => {
        lines.push([
          i + 1,
          r.ts,
          r.size || "30x16/99",
          r.style || "eff",
          r.won ? "勝" : "敗",
          (r.durationMs / 1000).toFixed(3),
          r.solved3BV,
          r.total3BV,
          r.clicks,
          r.efficiency.toFixed(2),
        ].join(","));
      });
      const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `JSM_Pro_Stats_${State.windowFilter}_${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },

    renderAll() {
      this.renderStatsAndChart();
      this.renderCaptureControls();
      this.renderControlsTab();
      this.renderDiagnostics();
    },
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => UI.init());
  } else {
    UI.init();
  }
})();
