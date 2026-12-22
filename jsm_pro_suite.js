(function () {
  "use strict";

  // JSMinesweeper Pro Suite (GitHub Pages) | Version: 2026.12.23-0010
  const SUITE_VERSION = "2026.12.23-0010";

  if (window.__JSM_PRO_SUITE_V2__) return;
  window.__JSM_PRO_SUITE_V2__ = true;
  window.__JSM_PRO_SUITE_VERSION__ = SUITE_VERSION;
  console.info(`[JSM Pro Suite] Loaded v${SUITE_VERSION}`);

  const STORAGE_RECORDS = "jsm_pro_records_v2";
  const STORAGE_CALIB = "jsm_pro_calib_v2";

  // ==========================================================================
  // 1. 通用工具函式
  // ==========================================================================
  const Util = {
    sleep(ms) {
      return new Promise((resolve) => setTimeout(resolve, ms));
    },
    clamp(val, lo, hi) {
      return Math.max(lo, Math.min(hi, val));
    },
    fmtPct(ratio) {
      if (!Number.isFinite(ratio)) return "0.0%";
      return `${(ratio * 100).toFixed(1)}%`;
    },
    fmtSec(ms) {
      if (!Number.isFinite(ms) || ms < 0) return "0.00s";
      return `${(ms / 1000).toFixed(2)}s`;
    },
    fmtDuration(ms) {
      const totalSec = Math.max(0, Math.floor(ms / 1000));
      const m = Math.floor(totalSec / 60);
      const s = totalSec % 60;
      return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    },
    escapeHtml(str) {
      return String(str)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    },
    loadJson(key, fallback) {
      try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
      } catch (_) {
        return fallback;
      }
    },
    saveJson(key, value) {
      try {
        localStorage.setItem(key, JSON.stringify(value));
      } catch (_) {
        // 忽略容量或無痕模式限制
      }
    },
    dispatchInputChange(el) {
      if (!el) return;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    },
    nowTag() {
      const d = new Date();
      const pad = (n) => String(n).padStart(2, "0");
      return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    }
  };

  // ==========================================================================
  // 2. 原版 JSMinesweeper 橋接層（支援 ES6 頂層 let/const 與 DOM 自動探測）
  // ==========================================================================
  const JSMBridge = {
    getBoard() {
      // 優先直接讀取頂層詞法變數（ES6 top-level let board 不會掛在 window 上）
      try {
        if (typeof board !== "undefined" && board && typeof board === "object") {
          return board;
        }
      } catch (_) {
        // 忽略未定義
      }
      const candidates = [
        window.board,
        window.gameBoard,
        window.currentBoard,
        window.activeBoard
      ];
      for (const c of candidates) {
        if (c && typeof c === "object" && (Array.isArray(c.tiles) || typeof c.getTileXY === "function")) {
          return c;
        }
      }
      // 備援掃描 window 屬性
      try {
        for (const k of Object.keys(window)) {
          if (k.startsWith("__JSM_")) continue;
          const v = window[k];
          if (
            v &&
            typeof v === "object" &&
            Array.isArray(v.tiles) &&
            (typeof v.width === "number" || typeof v.getWidth === "function")
          ) {
            return v;
          }
        }
      } catch (_) {
        // 忽略跨來源存取錯誤
      }
      return null;
    },

    getBoardDims(b) {
      if (!b) return { width: 0, height: 0, mines: 0 };
      const width = Number(typeof b.getWidth === "function" ? b.getWidth() : b.width) || 0;
      const height = Number(typeof b.getHeight === "function" ? b.getHeight() : b.height) || 0;
      const mines =
        Number(
          typeof b.getNumBombs === "function"
            ? b.getNumBombs()
            : b.num_bombs ?? b.mines ?? b.numBombs ?? b.mineCount
        ) || 0;
      return { width, height, mines };
    },

    getTileAt(b, x, y) {
      if (!b) return null;
      if (typeof b.getTileXY === "function") {
        try {
          return b.getTileXY(x, y);
        } catch (_) {
          // 繼續備援
        }
      }
      const { width } = this.getBoardDims(b);
      if (Array.isArray(b.tiles) && width > 0) {
        return b.tiles[y * width + x] || null;
      }
      if (typeof b.getTile === "function" && width > 0) {
        try {
          return b.getTile(y * width + x);
        } catch (_) {
          return null;
        }
      }
      return null;
    },

    readTileState(t) {
      if (!t) return "H";
      const flagged = typeof t.isFlagged === "function" ? t.isFlagged() : Boolean(t.is_flagged || t.flagged);
      if (flagged) return "F";
      const covered = typeof t.isCovered === "function" ? t.isCovered() : Boolean(t.is_covered ?? t.covered);
      if (covered) return "H";
      const val = typeof t.getValue === "function" ? t.getValue() : Number(t.value);
      return Number.isFinite(val) ? Util.clamp(Math.round(val), 0, 8) : 0;
    },

    writeTileState(t, state) {
      if (!t) return false;
      const getFlag = () =>
        typeof t.isFlagged === "function" ? t.isFlagged() : Boolean(t.is_flagged || t.flagged);

      // 1. 先清除舊的旗幟狀態
      if (state !== "F" && getFlag()) {
        if (typeof t.toggleFlag === "function") t.toggleFlag();
        if ("is_flagged" in t) t.is_flagged = false;
        if ("flagged" in t) t.flagged = false;
      }

      if (state === "H") {
        if (typeof t.setCovered === "function") t.setCovered(true);
        if ("is_covered" in t) t.is_covered = true;
        if ("covered" in t) t.covered = true;
        if ("is_flagged" in t) t.is_flagged = false;
        if ("foundBomb" in t) t.foundBomb = false;
        return true;
      }

      if (state === "F") {
        if (typeof t.setCovered === "function") t.setCovered(true);
        if ("is_covered" in t) t.is_covered = true;
        if ("covered" in t) t.covered = true;
        if (!getFlag()) {
          if (typeof t.toggleFlag === "function") t.toggleFlag();
          else if ("is_flagged" in t) t.is_flagged = true;
          else if ("flagged" in t) t.flagged = true;
        }
        return true;
      }

      const num = Number(state);
      if (Number.isFinite(num) && num >= 0 && num <= 8) {
        if (typeof t.setValue === "function") {
          t.setValue(num);
        } else if (typeof t.setValueOnly === "function") {
          t.setValueOnly(num);
          if (typeof t.setCovered === "function") t.setCovered(false);
        } else {
          t.value = num;
        }
        if ("is_covered" in t) t.is_covered = false;
        if ("covered" in t) t.covered = false;
        if ("value" in t) t.value = num;
        return true;
      }
      return false;
    },

    getApiHandles() {
      const getFn = (name) => {
        try {
          if (typeof window[name] === "function") return window[name];
        } catch (_) {
          // 忽略
        }
        return null;
      };

      let fnRenderTiles = getFn("renderTiles");
      let fnDoAnalysis = getFn("doAnalysis");
      let fnUpdateMineCount = getFn("updateMineCount");
      let fnNewGame = getFn("newGame");
      let fnPlayAgain = getFn("playAgain");
      let fnSwitchMode = getFn("switchMode") || getFn("switchToAnalyser");

      try {
        if (!fnRenderTiles && typeof renderTiles === "function") fnRenderTiles = renderTiles;
      } catch (_) {}
      try {
        if (!fnDoAnalysis && typeof doAnalysis === "function") fnDoAnalysis = doAnalysis;
      } catch (_) {}
      try {
        if (!fnUpdateMineCount && typeof updateMineCount === "function") fnUpdateMineCount = updateMineCount;
      } catch (_) {}
      try {
        if (!fnNewGame && typeof newGame === "function") fnNewGame = newGame;
      } catch (_) {}
      try {
        if (!fnPlayAgain && typeof playAgain === "function") fnPlayAgain = playAgain;
      } catch (_) {}
      try {
        if (!fnSwitchMode && typeof switchMode === "function") fnSwitchMode = switchMode;
      } catch (_) {}

      return {
        renderTiles: fnRenderTiles,
        doAnalysis: fnDoAnalysis,
        updateMineCount: fnUpdateMineCount,
        newGame: fnNewGame,
        playAgain: fnPlayAgain,
        switchMode: fnSwitchMode
      };
    },

    findControls() {
      const root = document.getElementById("jsm-pro-root");
      const notOurs = (el) => el && (!root || !root.contains(el));

      const allButtons = Array.from(document.querySelectorAll("button, input[type='button'], a")).filter(notOurs);
      const allInputs = Array.from(document.querySelectorAll("input")).filter(notOurs);
      const allSelects = Array.from(document.querySelectorAll("select")).filter(notOurs);

      const findBtn = (patterns) => {
        for (const p of patterns) {
          const hit = allButtons.find((el) => {
            const txt = (el.textContent || el.value || el.id || "").trim().toLowerCase();
            return p.test(txt);
          });
          if (hit) return hit;
        }
        return null;
      };

      const findCheckboxByLabel = (pattern) => {
        for (const inp of allInputs) {
          if (inp.type !== "checkbox" && inp.type !== "radio") continue;
          const id = inp.id || "";
          const lbl = id ? document.querySelector(`label[for="${CSS.escape(id)}"]`) : null;
          const parentTxt = inp.parentElement ? inp.parentElement.textContent : "";
          const combined = `${id} ${lbl ? lbl.textContent : ""} ${parentTxt}`.toLowerCase();
          if (pattern.test(combined)) return inp;
        }
        return null;
      };

      const findNumberInput = (pattern) => {
        for (const inp of allInputs) {
          if (inp.type === "checkbox" || inp.type === "radio" || inp.type === "button") continue;
          const id = (inp.id || "").toLowerCase();
          const name = (inp.name || "").toLowerCase();
          const prevTxt = inp.previousSibling ? String(inp.previousSibling.textContent || "").toLowerCase() : "";
          const parentTxt = inp.parentElement ? String(inp.parentElement.textContent || "").toLowerCase() : "";
          if (pattern.test(`${id} ${name}`) || pattern.test(prevTxt) || (inp.type === "number" && pattern.test(parentTxt))) {
            return inp;
          }
        }
        return null;
      };

      const styleSelect =
        allSelects.find((s) =>
          Array.from(s.options).some((o) => /efficiency|flagging/i.test(o.textContent || o.value))
        ) || null;

      const overlaySelect =
        allSelects.find((s) =>
          Array.from(s.options).some((o) => /safety\s*%|mine\s*%/i.test(o.textContent || o.value))
        ) || null;

      const messageEl =
        document.getElementById("messageLine") ||
        document.getElementById("message") ||
        document.getElementById("status") ||
        Array.from(document.querySelectorAll("div, p, span"))
          .filter(notOurs)
          .find((el) => /welcome to minesweeper|win|lost|safe|probability|efficiency/i.test(el.textContent || "")) ||
        null;

      const canvasEl =
        Array.from(document.querySelectorAll("canvas"))
          .filter(notOurs)
          .sort((a, b) => b.width * b.height - a.width * a.height)[0] || null;

      return {
        newGameBtn: findBtn([/^new\s*game$/i, /new\s*game/i]),
        playAgainBtn: findBtn([/^play\s*again$/i, /play\s*again/i]),
        switchAnalyserBtn: findBtn([/switch\s*to\s*analyser/i, /^analyser$/i]),
        switchPlayerBtn: findBtn([/switch\s*to\s*player/i, /^player$/i]),
        buildHiddenBtn: findBtn([/build\s*all\s*hidden/i]),
        buildZeroBtn: findBtn([/build\s*all\s*zero/i]),
        analyseBtn: findBtn([/^analyse$/i, /analy[sz]e/i]),
        analyserRadio: findCheckboxByLabel(/\banalyser\b/i),
        playerRadio: findCheckboxByLabel(/\bplayer\b/i),
        autoPlayChk: findCheckboxByLabel(/auto\s*play/i),
        acceptGuessesChk: findCheckboxByLabel(/accept\s*guess/i),
        showHintsChk: findCheckboxByLabel(/show\s*hint/i),
        lockMineChk: findCheckboxByLabel(/lock\s*mine/i),
        widthInput: findNumberInput(/\bwidth\b/i),
        heightInput: findNumberInput(/\bheight\b/i),
        minesInput: findNumberInput(/\bmines?\b/i),
        styleSelect,
        overlaySelect,
        messageEl,
        canvasEl
      };
    },

    isAnalyserMode() {
      try {
        if (typeof analysisMode !== "undefined") return Boolean(analysisMode);
      } catch (_) {}
      const c = this.findControls();
      if (c.analyserRadio && c.analyserRadio.type === "radio") {
        return Boolean(c.analyserRadio.checked);
      }
      if (c.switchAnalyserBtn && /switch\s*to\s*player/i.test(c.switchAnalyserBtn.textContent || "")) {
        return true;
      }
      return Boolean(c.analyseBtn && c.analyseBtn.offsetParent !== null);
    },

    async ensureAnalyserMode() {
      if (this.isAnalyserMode()) return true;
      const c = this.findControls();
      if (c.analyserRadio && !c.analyserRadio.checked) {
        c.analyserRadio.click();
        await Util.sleep(220);
        if (this.isAnalyserMode()) return true;
      }
      if (c.switchAnalyserBtn) {
        c.switchAnalyserBtn.click();
        await Util.sleep(240);
        if (this.isAnalyserMode()) return true;
      }
      const api = this.getApiHandles();
      if (api.switchMode) {
        try {
          api.switchMode();
          await Util.sleep(240);
        } catch (_) {}
      }
      return this.isAnalyserMode();
    },

    async ensurePlayerMode() {
      if (!this.isAnalyserMode()) return true;
      const c = this.findControls();
      if (c.playerRadio && !c.playerRadio.checked) {
        c.playerRadio.click();
        await Util.sleep(220);
        return !this.isAnalyserMode();
      }
      if (c.switchPlayerBtn) {
        c.switchPlayerBtn.click();
        await Util.sleep(240);
        return !this.isAnalyserMode();
      }
      return !this.isAnalyserMode();
    },

    setStyle(styleKey) {
      const c = this.findControls();
      if (!c.styleSelect) return false;
      const matcherMap = {
        efficiency: /safe\s*efficiency|^efficiency$/i,
        nf_efficiency: /nf\s*efficiency/i,
        flagging: /^flagging$/i,
        no_flagging: /no\s*flagging/i
      };
      const regex = matcherMap[styleKey] || /safe\s*efficiency/i;
      const opt = Array.from(c.styleSelect.options).find((o) =>
        regex.test((o.textContent || o.value || "").trim())
      );
      if (!opt) return false;
      c.styleSelect.value = opt.value;
      Util.dispatchInputChange(c.styleSelect);
      return true;
    },

    setOverlay(mode) {
      const c = this.findControls();
      if (!c.overlaySelect) return false;
      const regexMap = {
        none: /none/i,
        safety: /safety/i,
        mine: /mine/i,
        zero: /zero/i
      };
      const regex = regexMap[mode] || /safety/i;
      const opt = Array.from(c.overlaySelect.options).find((o) =>
        regex.test((o.textContent || o.value || "").trim())
      );
      if (!opt) return false;
      c.overlaySelect.value = opt.value;
      Util.dispatchInputChange(c.overlaySelect);
      return true;
    },

    computeLocalAnomalies(grid) {
      const rows = grid.length;
      const cols = rows > 0 ? grid[0].length : 0;
      const anomalies = [];
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const v = grid[r][c];
          if (typeof v !== "number") continue;
          let flags = 0;
          let hidden = 0;
          for (let dr = -1; dr <= 1; dr++) {
            for (let dc = -1; dc <= 1; dc++) {
              if (dr === 0 && dc === 0) continue;
              const nr = r + dr;
              const nc = c + dc;
              if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
              const nv = grid[nr][nc];
              if (nv === "F") flags++;
              else if (nv === "H") hidden++;
            }
          }
          if (flags > v || flags + hidden < v) {
            anomalies.push({ r, c, v, flags, hidden });
          }
        }
      }
      return anomalies;
    },

    async syncGridToAnalyser(grid, totalMines, opts = {}) {
      const tolerant = opts.tolerant !== false;
      const rows = Array.isArray(grid) ? grid.length : 0;
      const cols = rows > 0 && Array.isArray(grid[0]) ? grid[0].length : 0;
      if (rows <= 0 || cols <= 0) {
        return { ok: false, message: "無效的盤面資料（列或欄為 0）", written: 0, anomalies: 0 };
      }

      try {
        await this.ensureAnalyserMode();
        let b = this.getBoard();
        const c = this.findControls();
        const api = this.getApiHandles();

        if (!b) {
          return { ok: false, message: "找不到原版 board 物件，無法寫入", written: 0, anomalies: 0 };
        }

        // 若尺寸不一致，嘗試調整原版寬高雷數並建立空白隱藏盤面
        const dims = this.getBoardDims(b);
        if (dims.width !== cols || dims.height !== rows) {
          if (c.widthInput) {
            c.widthInput.value = String(cols);
            Util.dispatchInputChange(c.widthInput);
          }
          if (c.heightInput) {
            c.heightInput.value = String(rows);
            Util.dispatchInputChange(c.heightInput);
          }
          if (c.minesInput && totalMines > 0) {
            c.minesInput.value = String(totalMines);
            Util.dispatchInputChange(c.minesInput);
          }
          if (c.buildHiddenBtn) {
            c.buildHiddenBtn.click();
            await Util.sleep(240);
          } else if (c.newGameBtn) {
            c.newGameBtn.click();
            await Util.sleep(240);
          }
          b = this.getBoard();
        }

        const workGrid = grid.map((row) => row.slice());
        const anomalies = this.computeLocalAnomalies(workGrid);
        if (tolerant && anomalies.length > 0) {
          for (const a of anomalies) {
            workGrid[a.r][a.c] = "H";
          }
        }

        const curDims = this.getBoardDims(b);
        const maxR = Math.min(rows, curDims.height);
        const maxC = Math.min(cols, curDims.width);
        let written = 0;

        for (let r = 0; r < maxR; r++) {
          for (let col = 0; col < maxC; col++) {
            const tile = this.getTileAt(b, col, r);
            if (tile && this.writeTileState(tile, workGrid[r][col])) {
              written++;
            }
          }
        }

        if (totalMines > 0) {
          if ("num_bombs" in b) b.num_bombs = totalMines;
          if ("mines" in b) b.mines = totalMines;
          if (c.minesInput) {
            c.minesInput.value = String(totalMines);
            Util.dispatchInputChange(c.minesInput);
          }
        }

        if (api.updateMineCount) {
          try {
            api.updateMineCount();
          } catch (_) {}
        }

        if (api.renderTiles) {
          try {
            if (Array.isArray(b.tiles)) api.renderTiles(b.tiles);
            else api.renderTiles();
          } catch (err) {
            console.warn("[JSM Pro Suite] renderTiles 警告:", err);
          }
        }

        let analysed = false;
        if (api.doAnalysis) {
          try {
            api.doAnalysis();
            analysed = true;
          } catch (err) {
            console.warn("[JSM Pro Suite] doAnalysis 警告:", err);
          }
        }
        if (!analysed && c.analyseBtn) {
          c.analyseBtn.click();
          analysed = true;
        }

        return {
          ok: true,
          message: `已同步 ${maxC}×${maxR}（寫入 ${written} 格${anomalies.length ? ` · 容錯略過 ${anomalies.length} 格` : ""}）`,
          written,
          anomalies: anomalies.length,
          analysed
        };
      } catch (err) {
        return {
          ok: false,
          message: `同步發生例外: ${err && err.message ? err.message : String(err)}`,
          written: 0,
          anomalies: 0
        };
      }
    },

    computeObserved3BV(b) {
      if (!b) return { solved3BV: 0, openCount: 0, flagCount: 0 };
      const { width, height } = this.getBoardDims(b);
      if (width <= 0 || height <= 0) return { solved3BV: 0, openCount: 0, flagCount: 0 };

      const grid = [];
      let openCount = 0;
      let flagCount = 0;
      for (let y = 0; y < height; y++) {
        const row = [];
        for (let x = 0; x < width; x++) {
          const st = this.readTileState(this.getTileAt(b, x, y));
          row.push(st);
          if (typeof st === "number") openCount++;
          else if (st === "F") flagCount++;
        }
        grid.push(row);
      }

      const visited = Array.from({ length: height }, () => new Uint8Array(width));
      const inOpening = Array.from({ length: height }, () => new Uint8Array(width));
      let openings = 0;

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          if (grid[y][x] === 0 && !visited[y][x]) {
            openings++;
            const q = [[x, y]];
            visited[y][x] = 1;
            inOpening[y][x] = 1;
            while (q.length) {
              const [cx, cy] = q.pop();
              for (let dy = -1; dy <= 1; dy++) {
                for (let dx = -1; dx <= 1; dx++) {
                  const nx = cx + dx;
                  const ny = cy + dy;
                  if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
                  inOpening[ny][nx] = 1;
                  if (grid[ny][nx] === 0 && !visited[ny][nx]) {
                    visited[ny][nx] = 1;
                    q.push([nx, ny]);
                  }
                }
              }
            }
          }
        }
      }

      let nonOpeningNums = 0;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          if (typeof grid[y][x] === "number" && grid[y][x] > 0 && !inOpening[y][x]) {
            nonOpeningNums++;
          }
        }
      }

      return { solved3BV: openings + nonOpeningNums, openCount, flagCount };
    },

    readGameOutcome() {
      const b = this.getBoard();
      const c = this.findControls();
      const msg = c.messageEl ? String(c.messageEl.textContent || "").trim() : "";

      let isGameOver = false;
      let won = false;
      let lost = false;

      if (b) {
        if (typeof b.isGameLost === "function" && b.isGameLost()) {
          isGameOver = true;
          lost = true;
        } else if (typeof b.isGameWon === "function" && b.isGameWon()) {
          isGameOver = true;
          won = true;
        } else if (b.gameover || b.gameOver) {
          isGameOver = true;
        }
      }

      if (!isGameOver && msg) {
        if (/\bwon\b|\bvictory\b|board\s*solved|congratulations/i.test(msg)) {
          isGameOver = true;
          won = true;
        } else if (/\blost\b|exploded|hit\s*a\s*mine|game\s*over/i.test(msg)) {
          isGameOver = true;
          lost = true;
        }
      }

      // 嘗試從原版訊息解析 3BV 與 clicks
      const m3bv = msg.match(/3bv\s*[:=]\s*(\d+)/i);
      const mClicks = msg.match(/clicks?\s*[:=]\s*(\d+)/i);
      const mEff = msg.match(/eff(?:iciency)?\s*[:=]\s*([\d.]+)\s*%/i);

      return {
        isGameOver,
        won,
        lost,
        msg,
        parsed3BV: m3bv ? Number(m3bv[1]) : null,
        parsedClicks: mClicks ? Number(mClicks[1]) : null,
        parsedEff: mEff ? Number(mEff[1]) : null
      };
    },

    scanGlobalsForDebug() {
      const found = [];
      const checkLex = [
        ["board", () => (typeof board !== "undefined" ? board : undefined)],
        ["analysisMode", () => (typeof analysisMode !== "undefined" ? analysisMode : undefined)],
        ["renderTiles", () => (typeof renderTiles !== "undefined" ? renderTiles : undefined)],
        ["doAnalysis", () => (typeof doAnalysis !== "undefined" ? doAnalysis : undefined)],
        ["updateMineCount", () => (typeof updateMineCount !== "undefined" ? updateMineCount : undefined)],
        ["newGame", () => (typeof newGame !== "undefined" ? newGame : undefined)]
      ];
      for (const [name, getter] of checkLex) {
        try {
          const v = getter();
          if (v !== undefined) found.push(`${name}:${typeof v}`);
        } catch (_) {}
      }
      return found;
    }
  };

  // ==========================================================================
  // 3. 全自動跑盤與 Efficiency 統計引擎
  // ==========================================================================
  const AutoRunner = {
    running: false,
    paused: false,
    timer: null,
    style: "efficiency",
    delayMs: 80,
    gameStartAt: 0,
    runStartAt: 0,
    sessionCount: 0,
    lastOpenCount: 0,
    lastFlagCount: 0,
    estClicks: 0,
    filterRange: "all",
    records: Util.loadJson(STORAGE_RECORDS, []),

    async start() {
      if (this.running && !this.paused) return;
      if (this.running && this.paused) {
        this.paused = false;
        UI.updateRunStatus();
        return;
      }

      await JSMBridge.ensurePlayerMode();
      JSMBridge.setStyle(this.style);

      const c = JSMBridge.findControls();
      if (c.autoPlayChk && !c.autoPlayChk.checked) c.autoPlayChk.click();
      if (c.acceptGuessesChk && !c.acceptGuessesChk.checked) c.acceptGuessesChk.click();

      this.running = true;
      this.paused = false;
      this.runStartAt = Date.now();
      this.sessionCount = 0;
      this.triggerNewGame();
      UI.updateRunStatus();

      clearInterval(this.timer);
      this.timer = setInterval(() => this.tick(), 120);
    },

    pause() {
      if (!this.running) return;
      this.paused = !this.paused;
      UI.updateRunStatus();
    },

    stop() {
      this.running = false;
      this.paused = false;
      clearInterval(this.timer);
      this.timer = null;
      const c = JSMBridge.findControls();
      if (c.autoPlayChk && c.autoPlayChk.checked) c.autoPlayChk.click();
      UI.updateRunStatus();
    },

    clearRecords() {
      this.records = [];
      this.sessionCount = 0;
      Util.saveJson(STORAGE_RECORDS, this.records);
      UI.renderStats();
    },

    triggerNewGame() {
      const c = JSMBridge.findControls();
      const api = JSMBridge.getApiHandles();
      if (c.newGameBtn) c.newGameBtn.click();
      else if (api.newGame) {
        try {
          api.newGame();
        } catch (_) {}
      }
      this.gameStartAt = Date.now();
      this.lastOpenCount = 0;
      this.lastFlagCount = 0;
      this.estClicks = 0;
    },

    tick() {
      if (!this.running || this.paused) return;
      const b = JSMBridge.getBoard();
      if (!b) return;

      const obs = JSMBridge.computeObserved3BV(b);
      if (obs.openCount > this.lastOpenCount || obs.flagCount !== this.lastFlagCount) {
        const delta = Math.abs(obs.flagCount - this.lastFlagCount) + (obs.openCount > this.lastOpenCount ? 1 : 0);
        this.estClicks += Math.max(1, delta);
        this.lastOpenCount = obs.openCount;
        this.lastFlagCount = obs.flagCount;
      }

      const out = JSMBridge.readGameOutcome();
      const elapsed = Date.now() - this.gameStartAt;
      const effNow = this.estClicks > 0 ? obs.solved3BV / this.estClicks : 0;
      UI.updateLiveGameMetrics(obs.solved3BV, this.estClicks, effNow, elapsed);

      if (out.isGameOver && elapsed > 120) {
        const solved3BV = out.parsed3BV ?? obs.solved3BV;
        const clicks = Math.max(1, out.parsedClicks ?? this.estClicks);
        const eff = out.parsedEff !== null ? out.parsedEff / 100 : solved3BV / clicks;
        const dims = JSMBridge.getBoardDims(b);

        this.records.push({
          ts: Date.now(),
          won: Boolean(out.won && !out.lost),
          durationMs: elapsed,
          solved3BV,
          clicks,
          eff,
          style: this.style,
          dims: `${dims.width}x${dims.height}x${dims.mines}`
        });
        if (this.records.length > 2000) this.records.shift();
        this.sessionCount++;
        Util.saveJson(STORAGE_RECORDS, this.records);
        UI.renderStats();

        const waitMs = Util.clamp(Number(this.delayMs) || 80, 20, 3000);
        this.paused = true;
        setTimeout(() => {
          if (!this.running) return;
          this.paused = false;
          this.triggerNewGame();
          UI.updateRunStatus();
        }, waitMs);
      }
    },

    getFilteredRecords() {
      const list = this.records;
      if (this.filterRange === "session") return list.slice(-this.sessionCount);
      if (this.filterRange === "10") return list.slice(-10);
      if (this.filterRange === "50") return list.slice(-50);
      if (this.filterRange === "100") return list.slice(-100);
      return list;
    },

    exportCsv() {
      const rows = [["#", "Time", "Result", "Dims", "Style", "Duration(s)", "Solved3BV", "Clicks", "Efficiency(%)"]];
      this.records.forEach((r, idx) => {
        rows.push([
          idx + 1,
          new Date(r.ts).toISOString(),
          r.won ? "WIN" : "LOSS",
          r.dims || "",
          r.style || "",
          (r.durationMs / 1000).toFixed(2),
          r.solved3BV,
          r.clicks,
          (r.eff * 100).toFixed(2)
        ]);
      });
      const csv = rows.map((row) => row.join(",")).join("\n");
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `jsm_pro_records_${Date.now()}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    }
  };

  // ==========================================================================
  // 4. 外部螢幕擷取、自動偵測盤面格線與即時送入原版 JSM
  // ==========================================================================
  const ScreenCapture = {
    stream: null,
    video: document.createElement("video"),
    offCanvas: document.createElement("canvas"),
    offCtx: null,
    autoSync: false,
    syncTimer: null,
    fps: 3,
    tolerant: true,
    rows: 16,
    cols: 30,
    mines: 99,
    roi: Util.loadJson(STORAGE_CALIB, { x: 0.1, y: 0.15, w: 0.7, h: 0.65 }),
    dragging: false,
    dragStart: null,
    lastStableSig: "",
    pendingSig: "",
    pendingCount: 0,
    lastGrid: null,

    init() {
      this.video.muted = true;
      this.video.playsInline = true;
      this.offCtx = this.offCanvas.getContext("2d", { willReadFrequently: true });
    },

    async startShare() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
        UI.setCapStatus("此瀏覽器環境不支援螢幕擷取（請使用 Chrome/Edge 開啟 HTTPS 網址）", "#f87171");
        return;
      }
      try {
        this.stopShare();
        this.stream = await navigator.mediaDevices.getDisplayMedia({
          video: { cursor: "never", frameRate: { ideal: 10, max: 15 } },
          audio: false
        });
        this.video.srcObject = this.stream;
        await this.video.play();

        const track = this.stream.getVideoTracks()[0];
        if (track) {
          track.addEventListener("ended", () => this.stopShare());
        }

        UI.setCapStatus("已連線外部畫面！請按「🤖 自動偵測」或在預覽區框選盤面", "#4ade80");
        this.drawPreviewLoop();
      } catch (err) {
        UI.setCapStatus(`取消或無法分享螢幕: ${err.message || err}`, "#fbbf24");
      }
    },

    stopShare() {
      this.autoSync = false;
      clearInterval(this.syncTimer);
      this.syncTimer = null;
      if (this.stream) {
        this.stream.getTracks().forEach((t) => t.stop());
        this.stream = null;
      }
      this.video.srcObject = null;
      UI.updateCapButtons();
      UI.setCapStatus("已停止螢幕分享", "#94a3b8");
    },

    toggleAutoSync() {
      if (!this.stream) {
        UI.setCapStatus("請先按「📡 開始分享螢幕/視窗」", "#fbbf24");
        return;
      }
      this.autoSync = !this.autoSync;
      clearInterval(this.syncTimer);
      this.syncTimer = null;
      if (this.autoSync) {
        const interval = Math.max(150, Math.round(1000 / Util.clamp(this.fps, 1, 6)));
        this.syncTimer = setInterval(() => this.captureAndSync(false), interval);
        this.captureAndSync(true);
      }
      UI.updateCapButtons();
    },

    grabFrame() {
      const vw = this.video.videoWidth;
      const vh = this.video.videoHeight;
      if (!vw || !vh) return null;
      if (this.offCanvas.width !== vw || this.offCanvas.height !== vh) {
        this.offCanvas.width = vw;
        this.offCanvas.height = vh;
      }
      this.offCtx.drawImage(this.video, 0, 0, vw, vh);
      return { vw, vh, ctx: this.offCtx };
    },

    autoDetectGrid() {
      const frame = this.grabFrame();
      if (!frame) {
        UI.setCapStatus("尚未取得視訊畫面，請先分享外部視窗", "#fbbf24");
        return;
      }
      const { vw, vh, ctx } = frame;
      const img = ctx.getImageData(0, 0, vw, vh).data;

      // 掃描水平與垂直邊緣能量找出規則網格區域
      const rowEnergy = new Float32Array(vh);
      const colEnergy = new Float32Array(vw);
      const step = 2;
      for (let y = 1; y < vh - 1; y += step) {
        for (let x = 1; x < vw - 1; x += step) {
          const i = (y * vw + x) * 4;
          const il = (y * vw + (x - 1)) * 4;
          const it = ((y - 1) * vw + x) * 4;
          const gx = Math.abs(img[i] - img[il]) + Math.abs(img[i + 1] - img[il + 1]) + Math.abs(img[i + 2] - img[il + 2]);
          const gy = Math.abs(img[i] - img[it]) + Math.abs(img[i + 1] - img[it + 1]) + Math.abs(img[i + 2] - img[it + 2]);
          if (gx > 30 && gx < 280) colEnergy[x] += gx;
          if (gy > 30 && gy < 280) rowEnergy[y] += gy;
        }
      }

      const findBounds = (arr, len) => {
        let maxV = 0;
        for (let i = 0; i < len; i++) if (arr[i] > maxV) maxV = arr[i];
        const thr = maxV * 0.25;
        let lo = -1;
        let hi = -1;
        for (let i = 0; i < len; i++) {
          if (arr[i] >= thr) {
            if (lo < 0) lo = i;
            hi = i;
          }
        }
        return lo >= 0 && hi - lo > 80 ? [lo, hi] : [Math.round(len * 0.1), Math.round(len * 0.9)];
      };

      const [x0, x1] = findBounds(colEnergy, vw);
      const [y0, y1] = findBounds(rowEnergy, vh);
      this.roi = {
        x: Util.clamp(x0 / vw, 0, 0.95),
        y: Util.clamp(y0 / vh, 0, 0.95),
        w: Util.clamp((x1 - x0) / vw, 0.05, 1),
        h: Util.clamp((y1 - y0) / vh, 0.05, 1)
      };
      Util.saveJson(STORAGE_CALIB, this.roi);
      this.drawPreviewOnce();
      UI.setCapStatus("已自動框出候選盤面！若邊框有偏差，請在下方預覽圖直接拖曳紅框微調", "#38bdf8");
    },

    classifyTile(data, width, x0, y0, cw, ch) {
      // 取中央核心像素與左上/右下立體邊緣，區分未開格(H)、旗子(F)與 0~8
      const px = (x, y) => {
        const ix = Util.clamp(Math.floor(x), 0, width - 1);
        const iy = Math.max(0, Math.floor(y));
        const idx = (iy * width + ix) * 4;
        return [data[idx], data[idx + 1], data[idx + 2]];
      };

      // 立體突起邊緣（未翻開格左上偏白亮、右下偏暗灰）
      const [tlR, tlG, tlB] = px(x0 + cw * 0.1, y0 + ch * 0.1);
      const [brR, brG, brB] = px(x0 + cw * 0.9, y0 + ch * 0.9);
      const tlLum = (tlR + tlG + tlB) / 3;
      const brLum = (brR + brG + brB) / 3;
      const isRaised = tlLum - brLum > 28;

      let redCnt = 0;
      let blueCnt = 0;
      let greenCnt = 0;
      let darkBlueCnt = 0;
      let maroonCnt = 0;
      let tealCnt = 0;
      let blackCnt = 0;
      let grayCnt = 0;
      let total = 0;

      const xStart = x0 + cw * 0.22;
      const xEnd = x0 + cw * 0.78;
      const yStart = y0 + ch * 0.18;
      const yEnd = y0 + ch * 0.82;
      const stepX = Math.max(1, (xEnd - xStart) / 8);
      const stepY = Math.max(1, (yEnd - yStart) / 8);

      for (let y = yStart; y <= yEnd; y += stepY) {
        for (let x = xStart; x <= xEnd; x += stepX) {
          const [r, g, b] = px(x, y);
          total++;
          const maxC = Math.max(r, g, b);
          const minC = Math.min(r, g, b);
          const sat = maxC - minC;
          const lum = (r + g + b) / 3;

          if (r > 165 && g < 75 && b < 75) redCnt++;
          else if (b > 155 && r < 85 && g < 95) blueCnt++;
          else if (g > 95 && r < 70 && b < 75) greenCnt++;
          else if (b > 90 && b <= 155 && r < 60 && g < 65) darkBlueCnt++;
          else if (r > 90 && r <= 165 && g < 55 && b < 55) maroonCnt++;
          else if (g > 90 && b > 90 && r < 65) tealCnt++;
          else if (lum < 65 && sat < 35) blackCnt++;
          else if (lum >= 85 && lum <= 145 && sat < 25) grayCnt++;
        }
      }

      if (total === 0) return "H";
      const ratio = (n) => n / total;

      if (isRaised) {
        // 未翻開格內有明顯紅旗 + 黑桿 -> 旗幟 F
        if (ratio(redCnt) > 0.045 && (ratio(blackCnt) > 0.02 || ratio(redCnt) > 0.08)) {
          return "F";
        }
        return "H";
      }

      // 已翻開格數字色分類
      if (ratio(blueCnt) > 0.05) return 1;
      if (ratio(greenCnt) > 0.05) return 2;
      if (ratio(redCnt) > 0.05) return 3;
      if (ratio(darkBlueCnt) > 0.05) return 4;
      if (ratio(maroonCnt) > 0.05) return 5;
      if (ratio(tealCnt) > 0.05) return 6;
      if (ratio(blackCnt) > 0.07) return 7;
      if (ratio(grayCnt) > 0.12 && ratio(blackCnt) < 0.04) return 8;
      return 0;
    },

    extractGridFromFrame() {
      const frame = this.grabFrame();
      if (!frame) return null;
      const { vw, vh, ctx } = frame;
      const rx = Math.round(this.roi.x * vw);
      const ry = Math.round(this.roi.y * vh);
      const rw = Math.max(16, Math.round(this.roi.w * vw));
      const rh = Math.max(16, Math.round(this.roi.h * vh));
      const cw = rw / this.cols;
      const ch = rh / this.rows;
      const img = ctx.getImageData(rx, ry, rw, rh);
      const grid = [];

      for (let r = 0; r < this.rows; r++) {
        const row = [];
        for (let c = 0; c < this.cols; c++) {
          row.push(this.classifyTile(img.data, rw, c * cw, r * ch, cw, ch));
        }
        grid.push(row);
      }
      return grid;
    },

    async captureAndSync(force = false) {
      const grid = this.extractGridFromFrame();
      if (!grid) {
        if (force) UI.setCapStatus("無法讀取外部影像幀", "#f87171");
        return;
      }
      this.lastGrid = grid;
      this.drawPreviewOnce();

      const sig = grid.map((r) => r.join("")).join("|");
      if (!force) {
        if (sig === this.lastStableSig) return;
        // 連續 2 幀一致防抖，避免游標劃過造成誤判同步
        if (sig === this.pendingSig) {
          this.pendingCount++;
        } else {
          this.pendingSig = sig;
          this.pendingCount = 1;
          return;
        }
        if (this.pendingCount < 2) return;
      }

      this.lastStableSig = sig;
      const res = await JSMBridge.syncGridToAnalyser(grid, this.mines, { tolerant: this.tolerant });
      UI.setCapStatus(
        `[${Util.nowTag()}] ${res.message}`,
        res.ok ? (res.anomalies > 0 ? "#fbbf24" : "#4ade80") : "#f87171"
      );
    },

    drawPreviewOnce() {
      const canvas = document.getElementById("jsm-cap-preview");
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      const cw = canvas.width;
      const ch = canvas.height;
      ctx.fillStyle = "#0b1120";
      ctx.fillRect(0, 0, cw, ch);

      if (this.video.videoWidth > 0 && this.video.videoHeight > 0) {
        ctx.drawImage(this.video, 0, 0, cw, ch);
        const rx = this.roi.x * cw;
        const ry = this.roi.y * ch;
        const rw = this.roi.w * cw;
        const rh = this.roi.h * ch;

        // 繪製格線與紅框
        ctx.strokeStyle = "rgba(56, 189, 248, 0.45)";
        ctx.lineWidth = 0.7;
        for (let r = 1; r < this.rows; r++) {
          const y = ry + (rh * r) / this.rows;
          ctx.beginPath();
          ctx.moveTo(rx, y);
          ctx.lineTo(rx + rw, y);
          ctx.stroke();
        }
        for (let c = 1; c < this.cols; c++) {
          const x = rx + (rw * c) / this.cols;
          ctx.beginPath();
          ctx.moveTo(x, ry);
          ctx.lineTo(x, ry + rh);
          ctx.stroke();
        }
        ctx.strokeStyle = "#f43f5e";
        ctx.lineWidth = 2;
        ctx.strokeRect(rx, ry, rw, rh);
      } else {
        ctx.fillStyle = "#64748b";
        ctx.font = "12px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("尚未分享畫面（點擊上方「開始分享螢幕/視窗」）", cw / 2, ch / 2);
      }
    },

    drawPreviewLoop() {
      if (!this.stream) return;
      this.drawPreviewOnce();
      requestAnimationFrame(() => {
        if (this.stream) setTimeout(() => this.drawPreviewLoop(), 250);
      });
    }
  };

  // ==========================================================================
  // 5. 一鍵自動驗收測試（SelfTest）
  // ==========================================================================
  const SelfTest = {
    lastReport: "",

    async runAll() {
      const lines = [];
      const log = (tag, msg) => {
        lines.push(`[${tag}] ${msg}`);
        UI.setTestOutput(lines.join("\n"));
      };

      log("INFO", `=== JSM Pro Suite 一鍵自動驗收 (${SUITE_VERSION}) ===`);
      log("INFO", `URL: ${location.href}`);

      // 測試 1: 偵測原版 Board、Tile 與 API
      const b = JSMBridge.getBoard();
      const api = JSMBridge.getApiHandles();
      const ctrl = JSMBridge.findControls();

      if (b) {
        const dims = JSMBridge.getBoardDims(b);
        log("PASS", `測試1-原版Board: 已連線 (${dims.width}×${dims.height}, ${dims.mines} 雷)`);
        const t0 = JSMBridge.getTileAt(b, 0, 0);
        if (t0) {
          const ownKeys = Object.keys(t0).slice(0, 12).join(", ");
          const protoKeys = Object.getOwnPropertyNames(Object.getPrototypeOf(t0) || {})
            .filter((k) => k !== "constructor")
            .slice(0, 14)
            .join(", ");
          log("INFO", `Tile 屬性: ${ownKeys || "(無)"}`);
          log("INFO", `Tile 方法: ${protoKeys || "(無)"}`);
        }
      } else {
        log("FAIL", "測試1-原版Board: 找不到原版 board 物件！");
        log("INFO", `詞法全域探測: ${JSMBridge.scanGlobalsForDebug().join(" | ") || "(無)"}`);
      }

      log(
        api.renderTiles && api.doAnalysis ? "PASS" : "WARN",
        `測試1-原版API: renderTiles=${api.renderTiles ? "OK" : "無"}, doAnalysis=${api.doAnalysis ? "OK" : "無"}, updateMineCount=${api.updateMineCount ? "OK" : "無"}`
      );
      log(
        "INFO",
        `測試1-DOM按鈕: NewGame=${!!ctrl.newGameBtn}, Analyser=${!!(ctrl.analyserRadio || ctrl.switchAnalyserBtn)}, Analyse=${!!ctrl.analyseBtn}, Style=${!!ctrl.styleSelect}`
      );

      // 測試 2 & 3: 寫入測試盤面進原版 Analyser 並驗證讀回與分析
      if (b) {
        const dims = JSMBridge.getBoardDims(b);
        const testGrid = Array.from({ length: dims.height }, () => Array(dims.width).fill("H"));
        if (dims.height >= 3 && dims.width >= 3) {
          testGrid[0][0] = 0;
          testGrid[0][1] = 1;
          testGrid[1][0] = 1;
          testGrid[1][1] = 1;
          testGrid[2][2] = "F";
        }
        const syncRes = await JSMBridge.syncGridToAnalyser(testGrid, dims.mines || 99, { tolerant: true });
        await Util.sleep(250);

        const bAfter = JSMBridge.getBoard();
        const st00 = JSMBridge.readTileState(JSMBridge.getTileAt(bAfter, 0, 0));
        const st01 = JSMBridge.readTileState(JSMBridge.getTileAt(bAfter, 1, 0));
        const st22 = JSMBridge.readTileState(JSMBridge.getTileAt(bAfter, 2, 2));
        const readbackOk = st00 === 0 && st01 === 1 && st22 === "F";

        log(
          syncRes.ok && readbackOk ? "PASS" : "FAIL",
          `測試2-Analyser寫入讀回: ${syncRes.message} | 讀回 (0,0)=${st00}, (1,0)=${st01}, (2,2)=${st22}`
        );

        const out = JSMBridge.readGameOutcome();
        log(
          syncRes.analysed ? "PASS" : "WARN",
          `測試3-原版分析觸發: analysed=${syncRes.analysed} | 訊息="${out.msg.slice(0, 80)}"`
        );
      } else {
        log("FAIL", "測試2/3 已略過（無 board 物件）");
      }

      // 測試 4: 合成圖卡讀色分類驗證
      const c = document.createElement("canvas");
      c.width = 24;
      c.height = 24;
      const g = c.getContext("2d", { willReadFrequently: true });
      const drawFlat = (color) => {
        g.fillStyle = "#c0c0c0";
        g.fillRect(0, 0, 24, 24);
        if (color) {
          g.fillStyle = color;
          g.fillRect(8, 6, 8, 12);
        }
        return g.getImageData(0, 0, 24, 24).data;
      };
      const r1 = ScreenCapture.classifyTile(drawFlat("#0000ff"), 24, 0, 0, 24, 24);
      const r2 = ScreenCapture.classifyTile(drawFlat("#008000"), 24, 0, 0, 24, 24);
      const r3 = ScreenCapture.classifyTile(drawFlat("#ff0000"), 24, 0, 0, 24, 24);
      const r0 = ScreenCapture.classifyTile(drawFlat(null), 24, 0, 0, 24, 24);
      const colorOk = r0 === 0 && r1 === 1 && r2 === 2 && r3 === 3;
      log(colorOk ? "PASS" : "FAIL", `測試4-讀色分類: 0->${r0}, 1->${r1}, 2->${r2}, 3->${r3}`);

      // 測試 5: Style 下拉選單切換驗證
      const styleOk = JSMBridge.setStyle("efficiency");
      log(styleOk ? "PASS" : "WARN", `測試5-原版Style切換(Safe efficiency): ${styleOk ? "成功" : "找不到下拉選單"}`);

      log("INFO", "=== 驗收完成 ===");
      this.lastReport = lines.join("\n");
      UI.setTestOutput(this.lastReport);
      UI.refreshConnectionBadge();
    }
  };

  // ==========================================================================
  // 6. 樣式完全隔離之右側增強面板 UI
  // ==========================================================================
  const UI = {
    activeTab: "run",
    collapsed: false,

    injectStyles() {
      if (document.getElementById("jsm-pro-styles")) return;
      const style = document.createElement("style");
      style.id = "jsm-pro-styles";
      style.textContent = `
        #jsm-pro-toggle {
          position: fixed !important;
          top: 12px !important;
          right: 12px !important;
          z-index: 999999 !important;
          background: linear-gradient(135deg, #0284c7, #2563eb) !important;
          color: #ffffff !important;
          border: 1px solid rgba(255,255,255,0.25) !important;
          border-radius: 999px !important;
          padding: 8px 14px !important;
          min-width: 0 !important;
          width: auto !important;
          height: auto !important;
          font: 700 13px/1.2 system-ui, -apple-system, sans-serif !important;
          cursor: pointer !important;
          box-shadow: 0 6px 20px rgba(2, 132, 199, 0.45) !important;
        }
        #jsm-pro-root {
          position: fixed !important;
          top: 0 !important;
          right: 0 !important;
          width: 390px !important;
          max-width: 96vw !important;
          height: 100vh !important;
          z-index: 999998 !important;
          background: #0b1120 !important;
          color: #e2e8f0 !important;
          border-left: 1px solid #1e293b !important;
          box-shadow: -8px 0 30px rgba(0, 0, 0, 0.55) !important;
          font-family: system-ui, -apple-system, "Segoe UI", sans-serif !important;
          font-size: 12px !important;
          line-height: 1.4 !important;
          display: flex !important;
          flex-direction: column !important;
          box-sizing: border-box !important;
        }
        #jsm-pro-root *, #jsm-pro-root *::before, #jsm-pro-root *::after {
          box-sizing: border-box !important;
        }
        #jsm-pro-root button {
          all: unset;
          box-sizing: border-box !important;
          display: inline-flex !important;
          align-items: center !important;
          justify-content: center !important;
          gap: 4px !important;
          padding: 7px 10px !important;
          border-radius: 7px !important;
          font-size: 12px !important;
          font-weight: 600 !important;
          cursor: pointer !important;
          color: #f8fafc !important;
          background: #1e293b !important;
          border: 1px solid #334155 !important;
          min-width: 0 !important;
          width: auto !important;
          height: auto !important;
          white-space: nowrap !important;
          overflow: hidden !important;
          text-overflow: ellipsis !important;
        }
        #jsm-pro-root button:hover { filter: brightness(1.12); }
        #jsm-pro-root input, #jsm-pro-root select, #jsm-pro-root textarea {
          background: #0f172a !important;
          color: #f8fafc !important;
          border: 1px solid #334155 !important;
          border-radius: 6px !important;
          padding: 5px 8px !important;
          font-size: 12px !important;
          min-width: 0 !important;
        }
        .jp-header {
          display: flex !important;
          align-items: center !important;
          justify-content: space-between !important;
          gap: 6px !important;
          padding: 10px 12px !important;
          background: #0f172a !important;
          border-bottom: 1px solid #1e293b !important;
        }
        .jp-title {
          font-size: 13px !important;
          font-weight: 800 !important;
          color: #38bdf8 !important;
          white-space: nowrap !important;
        }
        .jp-ver {
          font-size: 10px !important;
          color: #94a3b8 !important;
          font-family: ui-monospace, monospace !important;
        }
        .jp-pill {
          padding: 2px 7px !important;
          border-radius: 999px !important;
          font-size: 10px !important;
          font-weight: 700 !important;
          border: 1px solid #334155 !important;
          white-space: nowrap !important;
        }
        .jp-tabs {
          display: grid !important;
          grid-template-columns: repeat(4, minmax(0, 1fr)) !important;
          gap: 4px !important;
          padding: 6px 8px !important;
          background: #0f172a !important;
          border-bottom: 1px solid #1e293b !important;
        }
        .jp-tab-btn.active {
          background: #0284c7 !important;
          border-color: #38bdf8 !important;
          color: #ffffff !important;
        }
        .jp-body {
          flex: 1 !important;
          overflow-y: auto !important;
          padding: 10px !important;
          display: flex !important;
          flex-direction: column !important;
          gap: 10px !important;
        }
        .jp-card {
          background: #111827 !important;
          border: 1px solid #1f2937 !important;
          border-radius: 10px !important;
          padding: 10px !important;
          display: flex !important;
          flex-direction: column !important;
          gap: 8px !important;
        }
        .jp-card-title {
          font-size: 12px !important;
          font-weight: 700 !important;
          color: #e2e8f0 !important;
          display: flex !important;
          align-items: center !important;
          justify-content: space-between !important;
        }
        .jp-grid-2 { display: grid !important; grid-template-columns: repeat(2, minmax(0, 1fr)) !important; gap: 6px !important; }
        .jp-grid-3 { display: grid !important; grid-template-columns: repeat(3, minmax(0, 1fr)) !important; gap: 6px !important; }
        .jp-grid-4 { display: grid !important; grid-template-columns: repeat(4, minmax(0, 1fr)) !important; gap: 6px !important; }
        .jp-stat {
          background: #0b1120 !important;
          border: 1px solid #1e293b !important;
          border-radius: 7px !important;
          padding: 6px !important;
          text-align: center !important;
        }
        .jp-stat-lbl { font-size: 10px !important; color: #94a3b8 !important; }
        .jp-stat-val { font-size: 13px !important; font-weight: 800 !important; color: #f8fafc !important; margin-top: 2px !important; }
        .jp-btn-green { background: #16a34a !important; border-color: #22c55e !important; }
        .jp-btn-amber { background: #d97706 !important; border-color: #f59e0b !important; }
        .jp-btn-red { background: #dc2626 !important; border-color: #ef4444 !important; }
        .jp-btn-blue { background: #0284c7 !important; border-color: #38bdf8 !important; }
        .jp-pre {
          background: #020617 !important;
          border: 1px solid #1e293b !important;
          border-radius: 7px !important;
          padding: 8px !important;
          font: 11px/1.45 ui-monospace, SFMono-Regular, monospace !important;
          color: #cbd5e1 !important;
          white-space: pre-wrap !important;
          word-break: break-all !important;
          max-height: 280px !important;
          overflow-y: auto !important;
          margin: 0 !important;
        }
        .jp-hidden { display: none !important; }
      `;
      document.head.appendChild(style);
    },

    init() {
      this.injectStyles();
      ScreenCapture.init();

      const toggleBtn = document.createElement("button");
      toggleBtn.id = "jsm-pro-toggle";
      toggleBtn.textContent = "⚡ JSM Pro";
      toggleBtn.style.display = "none";
      toggleBtn.addEventListener("click", () => this.setCollapsed(false));
      document.body.appendChild(toggleBtn);

      const root = document.createElement("div");
      root.id = "jsm-pro-root";
      root.innerHTML = `
        <div class="jp-header">
          <div>
            <div class="jp-title">⚡ JSM Pro Suite</div>
            <div class="jp-ver">v${SUITE_VERSION}</div>
          </div>
          <div style="display:flex;align-items:center;gap:6px;">
            <span id="jp-conn-badge" class="jp-pill" style="background:#451a03;color:#fbbf24;">偵測中...</span>
            <button id="jp-close-btn" title="收合面板" style="padding:4px 8px !important;">✕</button>
          </div>
        </div>
        <div class="jp-tabs">
          <button class="jp-tab-btn active" data-tab="run">🚀 跑盤</button>
          <button class="jp-tab-btn" data-tab="cap">📺 擷取</button>
          <button class="jp-tab-btn" data-tab="ctrl">⚡ 控制</button>
          <button class="jp-tab-btn" data-tab="diag">🔧 診斷</button>
        </div>
        <div class="jp-body">
          <!-- 分頁 1：全自動跑盤 -->
          <div id="jp-pane-run" class="jp-pane" style="display:flex;flex-direction:column;gap:10px;">
            <div class="jp-card">
              <div class="jp-card-title">
                <span>🎮 原版全自動無限跑盤</span>
                <span id="jp-run-state" class="jp-pill" style="background:#1e293b;color:#94a3b8;">待命中</span>
              </div>
              <div class="jp-grid-2">
                <div>
                  <div class="jp-stat-lbl">求解風格（連動原版）</div>
                  <select id="jp-style-sel" style="width:100%;margin-top:3px;">
                    <option value="efficiency">⚡ 最高效率 (Safe Efficiency)</option>
                    <option value="nf_efficiency">🎯 盲掃效率 (NF Efficiency)</option>
                    <option value="flagging">🚩 標準插旗 (Flagging)</option>
                    <option value="no_flagging">🛡 純盲掃 (No Flagging)</option>
                  </select>
                </div>
                <div>
                  <div class="jp-stat-lbl">局間間隔 (ms)</div>
                  <input id="jp-delay-inp" type="number" min="20" max="3000" value="80" style="width:100%;margin-top:3px;">
                </div>
              </div>
              <div class="jp-grid-3">
                <button id="jp-btn-start" class="jp-btn-green">▶ 開始</button>
                <button id="jp-btn-pause" class="jp-btn-amber">⏸ 暫停</button>
                <button id="jp-btn-stop" class="jp-btn-red">■ 停止</button>
              </div>
            </div>

            <div class="jp-card">
              <div class="jp-card-title"><span>📊 當局即時效率 (Solved 3BV ÷ Clicks)</span></div>
              <div class="jp-grid-4">
                <div class="jp-stat"><div class="jp-stat-lbl">已解3BV</div><div id="jp-live-3bv" class="jp-stat-val">0</div></div>
                <div class="jp-stat"><div class="jp-stat-lbl">點擊數</div><div id="jp-live-clk" class="jp-stat-val">0</div></div>
                <div class="jp-stat"><div class="jp-stat-lbl">效率</div><div id="jp-live-eff" class="jp-stat-val" style="color:#4ade80;">0.0%</div></div>
                <div class="jp-stat"><div class="jp-stat-lbl">耗時</div><div id="jp-live-sec" class="jp-stat-val" style="color:#38bdf8;">0.0s</div></div>
              </div>
            </div>

            <div class="jp-card">
              <div class="jp-card-title">
                <span>📈 歷史統計表現</span>
                <div style="display:flex;gap:4px;">
                  <button id="jp-btn-csv" style="padding:3px 7px !important;font-size:11px !important;">⬇ CSV</button>
                  <button id="jp-btn-clear" style="padding:3px 7px !important;font-size:11px !important;">🗑 清空</button>
                </div>
              </div>
              <div class="jp-grid-4">
                <button class="jp-rng-btn" data-rng="session">本次</button>
                <button class="jp-rng-btn" data-rng="10">近10</button>
                <button class="jp-rng-btn" data-rng="50">近50</button>
                <button class="jp-rng-btn jp-btn-blue" data-rng="all">全部</button>
              </div>
              <div class="jp-grid-3">
                <div class="jp-stat"><div class="jp-stat-lbl">勝率</div><div id="jp-st-win" class="jp-stat-val">0.0%</div></div>
                <div class="jp-stat"><div class="jp-stat-lbl">平均效率</div><div id="jp-st-eff" class="jp-stat-val" style="color:#4ade80;">0.0%</div></div>
                <div class="jp-stat"><div class="jp-stat-lbl">場數</div><div id="jp-st-cnt" class="jp-stat-val">0</div></div>
              </div>
            </div>
          </div>

          <!-- 分頁 2：即時螢幕擷取 -->
          <div id="jp-pane-cap" class="jp-pane jp-hidden" style="display:flex;flex-direction:column;gap:10px;">
            <div class="jp-card">
              <div class="jp-card-title"><span>📺 外部盤面擷取 ➔ 送入原版 JSM</span></div>
              <div class="jp-grid-2">
                <button id="jp-cap-share" class="jp-btn-blue">📡 開始分享螢幕</button>
                <button id="jp-cap-stop" class="jp-btn-red">⏹ 停止分享</button>
              </div>
              <div class="jp-grid-2">
                <button id="jp-cap-auto">🤖 自動偵測框線</button>
                <button id="jp-cap-once" class="jp-btn-green">📸 單次送入 JSM</button>
              </div>
              <button id="jp-cap-loop" style="width:100% !important;">🔄 開啟即時自動同步（關）</button>
              <div class="jp-grid-3">
                <div><div class="jp-stat-lbl">欄(寬)</div><input id="jp-cap-cols" type="number" value="30" min="5" max="50" style="width:100%;"></div>
                <div><div class="jp-stat-lbl">列(高)</div><input id="jp-cap-rows" type="number" value="16" min="5" max="40" style="width:100%;"></div>
                <div><div class="jp-stat-lbl">雷數</div><input id="jp-cap-mines" type="number" value="99" min="1" max="500" style="width:100%;"></div>
              </div>
              <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                <input id="jp-cap-tol" type="checkbox" checked> 啟用局部矛盾容錯（自動忽略游標誤判格）
              </label>
              <canvas id="jsm-cap-preview" width="348" height="200" style="width:100%;height:auto;border:1px solid #334155;border-radius:7px;cursor:crosshair;"></canvas>
              <div id="jp-cap-status" style="font-size:11px;color:#38bdf8;word-break:break-word;">待命：點「開始分享螢幕」選擇外部遊戲視窗；可在上方預覽圖拖曳紅框微調範圍。</div>
            </div>
          </div>

          <!-- 分頁 3：原版快速控制 -->
          <div id="jp-pane-ctrl" class="jp-pane jp-hidden" style="display:flex;flex-direction:column;gap:10px;">
            <div class="jp-card">
              <div class="jp-card-title"><span>⚡ 原版 JSMinesweeper 快捷同步</span></div>
              <div class="jp-grid-2">
                <button id="jp-ctrl-player">🎮 切至 Player</button>
                <button id="jp-ctrl-analyser">🔬 切至 Analyser</button>
              </div>
              <div class="jp-grid-2">
                <button id="jp-ctrl-analyse" class="jp-btn-blue">🧠 立即執行 Analyse</button>
                <button id="jp-ctrl-new" class="jp-btn-green">🔄 開啟新局</button>
              </div>
              <div class="jp-card-title" style="margin-top:4px;"><span>🎨 機率疊加圖層 (Overlay)</span></div>
              <div class="jp-grid-4">
                <button class="jp-ov-btn" data-ov="safety">安全%</button>
                <button class="jp-ov-btn" data-ov="mine">地雷%</button>
                <button class="jp-ov-btn" data-ov="zero">開空%</button>
                <button class="jp-ov-btn" data-ov="none">關閉</button>
              </div>
            </div>
          </div>

          <!-- 分頁 4：診斷與一鍵自動驗收 -->
          <div id="jp-pane-diag" class="jp-pane jp-hidden" style="display:flex;flex-direction:column;gap:10px;">
            <div class="jp-card">
              <div class="jp-card-title"><span>🧪 一鍵自動驗收測試</span></div>
              <div class="jp-grid-2">
                <button id="jp-test-run" class="jp-btn-green">🧪 開始一鍵自動驗收</button>
                <button id="jp-test-copy" class="jp-btn-blue">📋 複製測試報告</button>
              </div>
              <pre id="jp-test-out" class="jp-pre">點擊「🧪 開始一鍵自動驗收」即可自動檢查原版 Board 連線、Analyser 寫入重繪、求解觸發與讀色分類。</pre>
            </div>
          </div>
        </div>
      `;
      document.body.appendChild(root);

      this.bindEvents();
      this.renderStats();
      this.refreshConnectionBadge();
      setInterval(() => this.refreshConnectionBadge(), 1500);
    },

    bindEvents() {
      const $ = (id) => document.getElementById(id);

      $("jp-close-btn").addEventListener("click", () => this.setCollapsed(true));

      document.querySelectorAll("#jsm-pro-root .jp-tab-btn").forEach((btn) => {
        btn.addEventListener("click", () => this.switchTab(btn.dataset.tab));
      });

      // 跑盤事件
      $("jp-style-sel").addEventListener("change", (e) => {
        AutoRunner.style = e.target.value;
        JSMBridge.setStyle(AutoRunner.style);
      });
      $("jp-delay-inp").addEventListener("change", (e) => {
        AutoRunner.delayMs = Util.clamp(Number(e.target.value) || 80, 20, 3000);
      });
      $("jp-btn-start").addEventListener("click", () => AutoRunner.start());
      $("jp-btn-pause").addEventListener("click", () => AutoRunner.pause());
      $("jp-btn-stop").addEventListener("click", () => AutoRunner.stop());
      $("jp-btn-csv").addEventListener("click", () => AutoRunner.exportCsv());
      $("jp-btn-clear").addEventListener("click", () => AutoRunner.clearRecords());

      document.querySelectorAll("#jsm-pro-root .jp-rng-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          AutoRunner.filterRange = btn.dataset.rng;
          document.querySelectorAll("#jsm-pro-root .jp-rng-btn").forEach((b) => b.classList.remove("jp-btn-blue"));
          btn.classList.add("jp-btn-blue");
          this.renderStats();
        });
      });

      // 擷取事件
      $("jp-cap-share").addEventListener("click", () => ScreenCapture.startShare());
      $("jp-cap-stop").addEventListener("click", () => ScreenCapture.stopShare());
      $("jp-cap-auto").addEventListener("click", () => ScreenCapture.autoDetectGrid());
      $("jp-cap-once").addEventListener("click", () => ScreenCapture.captureAndSync(true));
      $("jp-cap-loop").addEventListener("click", () => ScreenCapture.toggleAutoSync());
      $("jp-cap-cols").addEventListener("change", (e) => {
        ScreenCapture.cols = Util.clamp(Number(e.target.value) || 30, 5, 50);
        ScreenCapture.drawPreviewOnce();
      });
      $("jp-cap-rows").addEventListener("change", (e) => {
        ScreenCapture.rows = Util.clamp(Number(e.target.value) || 16, 5, 40);
        ScreenCapture.drawPreviewOnce();
      });
      $("jp-cap-mines").addEventListener("change", (e) => {
        ScreenCapture.mines = Util.clamp(Number(e.target.value) || 99, 1, 500);
      });
      $("jp-cap-tol").addEventListener("change", (e) => {
        ScreenCapture.tolerant = Boolean(e.target.checked);
      });

      // 預覽畫布手動框選 ROI
      const prev = $("jsm-cap-preview");
      const relPos = (ev) => {
        const rect = prev.getBoundingClientRect();
        return {
          x: Util.clamp((ev.clientX - rect.left) / rect.width, 0, 1),
          y: Util.clamp((ev.clientY - rect.top) / rect.height, 0, 1)
        };
      };
      prev.addEventListener("mousedown", (ev) => {
        ScreenCapture.dragging = true;
        ScreenCapture.dragStart = relPos(ev);
      });
      window.addEventListener("mousemove", (ev) => {
        if (!ScreenCapture.dragging || !ScreenCapture.dragStart) return;
        const p = relPos(ev);
        const s = ScreenCapture.dragStart;
        ScreenCapture.roi = {
          x: Math.min(s.x, p.x),
          y: Math.min(s.y, p.y),
          w: Math.max(0.03, Math.abs(p.x - s.x)),
          h: Math.max(0.03, Math.abs(p.y - s.y))
        };
        ScreenCapture.drawPreviewOnce();
      });
      window.addEventListener("mouseup", () => {
        if (!ScreenCapture.dragging) return;
        ScreenCapture.dragging = false;
        Util.saveJson(STORAGE_CALIB, ScreenCapture.roi);
      });

      // 原版控制事件
      $("jp-ctrl-player").addEventListener("click", () => JSMBridge.ensurePlayerMode());
      $("jp-ctrl-analyser").addEventListener("click", () => JSMBridge.ensureAnalyserMode());
      $("jp-ctrl-analyse").addEventListener("click", () => {
        const api = JSMBridge.getApiHandles();
        if (api.doAnalysis) api.doAnalysis();
        else {
          const c = JSMBridge.findControls();
          if (c.analyseBtn) c.analyseBtn.click();
        }
      });
      $("jp-ctrl-new").addEventListener("click", () => AutoRunner.triggerNewGame());
      document.querySelectorAll("#jsm-pro-root .jp-ov-btn").forEach((btn) => {
        btn.addEventListener("click", () => JSMBridge.setOverlay(btn.dataset.ov));
      });

      // 診斷事件
      $("jp-test-run").addEventListener("click", () => SelfTest.runAll());
      $("jp-test-copy").addEventListener("click", async () => {
        const text = SelfTest.lastReport || $("jp-test-out").textContent || "";
        try {
          await navigator.clipboard.writeText(text);
          $("jp-test-copy").textContent = "✅ 已複製報告";
          setTimeout(() => {
            $("jp-test-copy").textContent = "📋 複製測試報告";
          }, 1500);
        } catch (_) {
          $("jp-test-copy").textContent = "請手動全選複製";
        }
      });
    },

    setCollapsed(flag) {
      this.collapsed = Boolean(flag);
      const root = document.getElementById("jsm-pro-root");
      const toggle = document.getElementById("jsm-pro-toggle");
      if (root) root.style.display = this.collapsed ? "none" : "flex";
      if (toggle) toggle.style.display = this.collapsed ? "inline-flex" : "none";
    },

    switchTab(tab) {
      this.activeTab = tab;
      document.querySelectorAll("#jsm-pro-root .jp-tab-btn").forEach((b) => {
        b.classList.toggle("active", b.dataset.tab === tab);
      });
      ["run", "cap", "ctrl", "diag"].forEach((k) => {
        const el = document.getElementById(`jp-pane-${k}`);
        if (el) el.classList.toggle("jp-hidden", k !== tab);
      });
      if (tab === "cap") ScreenCapture.drawPreviewOnce();
    },

    refreshConnectionBadge() {
      const badge = document.getElementById("jp-conn-badge");
      if (!badge) return;
      const b = JSMBridge.getBoard();
      if (b) {
        const d = JSMBridge.getBoardDims(b);
        badge.textContent = `已連線 ${d.width}×${d.height}`;
        badge.style.background = "#052e16";
        badge.style.color = "#4ade80";
      } else {
        badge.textContent = "未偵測 Board";
        badge.style.background = "#451a03";
        badge.style.color = "#fbbf24";
      }
    },

    updateRunStatus() {
      const el = document.getElementById("jp-run-state");
      if (!el) return;
      if (!AutoRunner.running) {
        el.textContent = "待命中";
        el.style.color = "#94a3b8";
      } else if (AutoRunner.paused) {
        el.textContent = "已暫停";
        el.style.color = "#fbbf24";
      } else {
        el.textContent = "跑盤中";
        el.style.color = "#4ade80";
      }
    },

    updateLiveGameMetrics(solved3BV, clicks, eff, elapsedMs) {
      const s = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.textContent = val;
      };
      s("jp-live-3bv", String(solved3BV));
      s("jp-live-clk", String(clicks));
      s("jp-live-eff", Util.fmtPct(eff));
      s("jp-live-sec", Util.fmtSec(elapsedMs));
    },

    renderStats() {
      const list = AutoRunner.getFilteredRecords();
      const total = list.length;
      const wins = list.filter((r) => r.won).length;
      const avgEff = total > 0 ? list.reduce((acc, r) => acc + (r.eff || 0), 0) / total : 0;
      const s = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.textContent = val;
      };
      s("jp-st-win", total > 0 ? `${Util.fmtPct(wins / total)} (${wins}/${total})` : "0.0%");
      s("jp-st-eff", Util.fmtPct(avgEff));
      s("jp-st-cnt", String(total));
    },

    updateCapButtons() {
      const btn = document.getElementById("jp-cap-loop");
      if (!btn) return;
      btn.textContent = ScreenCapture.autoSync ? "🔄 即時自動同步（運作中）" : "🔄 開啟即時自動同步（關）";
      btn.classList.toggle("jp-btn-green", ScreenCapture.autoSync);
    },

    setCapStatus(msg, color = "#38bdf8") {
      const el = document.getElementById("jp-cap-status");
      if (!el) return;
      el.textContent = msg;
      el.style.color = color;
    },

    setTestOutput(text) {
      const el = document.getElementById("jp-test-out");
      if (el) el.textContent = text;
    }
  };

  // ==========================================================================
  // 7. 安全啟動入口
  // ==========================================================================
  const safeInit = () => {
    try {
      UI.init();
    } catch (err) {
      console.error("[JSM Pro Suite] 初始化失敗:", err);
    }
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", safeInit);
  } else {
    safeInit();
  }
})();
