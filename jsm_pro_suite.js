(function () {
  "use strict";

  // JSMinesweeper Pro Suite (GitHub Pages) | Version: 2026.12.26-2200
  const SUITE_VERSION = "2026.12.26-2200";
  const IS_STANDALONE = Boolean(window.__JSM_PRO_STANDALONE__);
  const IS_EMBED = Boolean(window.__JSM_PRO_EMBED__);
  const notifyParentSync = (reason) => {
    try {
      if (IS_EMBED && window.parent && window.parent !== window) {
        window.parent.postMessage({
          type: "jsm-ws-sync",
          reason,
          ruleMode: typeof AutoRunner !== "undefined" ? AutoRunner.ruleMode : "classic",
          mode: typeof LiveAdvisor !== "undefined" ? LiveAdvisor.mode : "winrate",
          bfdaLimit: typeof AutoRunner !== "undefined" ? AutoRunner.bfdaLimit : 1000
        }, "*");
      }
    } catch (_) {}
  };

  // 支援熱更新：若頁面已載入舊版面板，先清理舊 DOM、事件與計時器再掛載新版
  try {
    if (typeof window.__JSM_PRO_CLEANUP__ === "function") {
      window.__JSM_PRO_CLEANUP__();
    } else if (typeof window.__JSM_PRO_SUITE_CLEANUP__ === "function") {
      window.__JSM_PRO_SUITE_CLEANUP__();
    }
    ["jsm-pro-root", "jsm-pro-toggle", "jsm-cap-modal", "jsm-pro-styles"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.remove();
    });
  } catch (_) {}

  // 統一管理所有計時器與全域事件監聽，方便熱更新時徹底釋放
  let isDestroyed = false;
  const activeIntervals = new Set();
  const addInterval = (fn, ms) => {
    const id = setInterval(fn, ms);
    activeIntervals.add(id);
    return id;
  };
  const dropInterval = (id) => {
    if (id !== null && id !== undefined) {
      clearInterval(id);
      activeIntervals.delete(id);
    }
  };
  const cleanupAC = typeof AbortController === "function" ? new AbortController() : null;
  const listenerOpts = cleanupAC ? { signal: cleanupAC.signal } : false;
  const captureListenerOpts = cleanupAC ? { capture: true, signal: cleanupAC.signal } : true;

  window.__JSM_PRO_SUITE_V2__ = true;
  window.__JSM_PRO_SUITE_VERSION__ = SUITE_VERSION;
  console.info(`[JSM Pro Suite] Loaded v${SUITE_VERSION}`);

  const STORAGE_RECORDS = "jsm_pro_records_v2";
  const STORAGE_ANALYSIS_HIST = "jsm_pro_analysis_history_v1";
  const STORAGE_RULE_MODE = "jsm_pro_rule_mode_v1";
  const STORAGE_BFDA_LIMIT = "jsm_pro_bfda_limit_v1";
  const STORAGE_CALIB = "jsm_pro_calib_v2";
  const STORAGE_PROFILES = "jsm_pro_color_profiles_v3";
  const STORAGE_LAYOUT = "jsm_pro_win_layout_v2";

  // ==========================================================================
  // 1. 通用工具函式
  // ==========================================================================
  const Util = {
    clamp(val, min, max) {
      const n = Number(val);
      if (!Number.isFinite(n)) return min;
      return Math.min(max, Math.max(min, n));
    },

    sleep(ms) {
      return new Promise((resolve) => setTimeout(resolve, ms));
    },

    nextFrame() {
      return new Promise((resolve) => requestAnimationFrame(() => resolve()));
    },

    loadJson(key, fallback) {
      try {
        const raw = localStorage.getItem(key);
        if (!raw) return fallback;
        const parsed = JSON.parse(raw);
        return parsed !== null && parsed !== undefined ? parsed : fallback;
      } catch (_) {
        return fallback;
      }
    },

    saveJson(key, val) {
      try {
        localStorage.setItem(key, JSON.stringify(val));
      } catch (_) {}
    },

    fmtPct(ratio) {
      if (!Number.isFinite(ratio)) return "0.0%";
      return `${(ratio * 100).toFixed(1)}%`;
    },

    fmtSec(ms) {
      if (!Number.isFinite(ms) || ms < 0) return "0.0s";
      return `${(ms / 1000).toFixed(1)}s`;
    },

    nowTag() {
      const d = new Date();
      const pad = (n) => String(n).padStart(2, "0");
      return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    }
  };

  // ==========================================================================
  // 2. 原版 JSMinesweeper 橋接層（精準對齊 main.js / Board.js / Tile.js / MinesweeperGame.js）
  // ==========================================================================
  const JSMBridge = {
    isValidBoardObj(obj) {
      return Boolean(obj && typeof obj === "object" && Array.isArray(obj.tiles) && typeof obj.width === "number" && obj.width > 0);
    },

    getBoard() {
      try {
        // 原版 main.js 使用頂層 let board（不在 window 上；須避開 DOM <div id="board">）
        if (typeof board !== "undefined" && this.isValidBoardObj(board)) {
          return board;
        }
      } catch (_) {}
      try {
        if (this.isValidBoardObj(window.board)) return window.board;
      } catch (_) {}
      return null;
    },

    getServerGame(b) {
      const target = b || this.getBoard();
      if (!target) return null;
      const id = typeof target.getID === "function" ? target.getID() : target.id;
      if (id === null || id === undefined) return null;
      try {
        if (typeof getGame === "function") return getGame(id) || null;
      } catch (_) {}
      try {
        if (typeof serverGames !== "undefined" && serverGames && typeof serverGames.get === "function") {
          return serverGames.get(id) || null;
        }
      } catch (_) {}
      return null;
    },

    getBoardDims(b) {
      if (!b) return { width: 0, height: 0, mines: 0, bombsLeft: 0 };
      const width = Number(b.width || 0);
      const height = Number(b.height || 0);
      const mines = Number(b.num_bombs !== undefined ? b.num_bombs : b.mines || 0);
      const bombsLeft = Number(b.bombs_left !== undefined ? b.bombs_left : mines);
      return { width, height, mines, bombsLeft };
    },

    getTile(b, x, y) {
      if (!b) return null;
      if (typeof b.getTileXY === "function") return b.getTileXY(x, y);
      if (typeof b.getTile === "function") return b.getTile(y * (b.width || 0) + x);
      if (Array.isArray(b.tiles)) return b.tiles[y * (b.width || 0) + x] || null;
      return null;
    },

    isCanvasLocked() {
      try {
        if (typeof canvasLocked !== "undefined") return Boolean(canvasLocked);
      } catch (_) {}
      return false;
    },

    async waitCanvasUnlocked(timeoutMs = 2500) {
      const deadline = performance.now() + timeoutMs;
      while (this.isCanvasLocked() && performance.now() < deadline) {
        await Util.sleep(30);
      }
      return !this.isCanvasLocked();
    },

    syncPreviousBoardHash(b) {
      if (!b || typeof b.getHashValue !== "function") return;
      try {
        const h = b.getHashValue();
        if (typeof previousBoardHash !== "undefined") {
          // 防止 main.js 每秒執行的 checkBoard() 誤將剛算好的提示與機率覆蓋清掉
          previousBoardHash = h;
        }
      } catch (_) {}
    },

    syncAnalysisBoardRef(b) {
      if (!b) return;
      try {
        if (typeof analysisBoard !== "undefined") {
          analysisBoard = b;
        }
      } catch (_) {}
    },

    getApiHandles() {
      const pick = (name, directGetter) => {
        try {
          const fn = directGetter();
          if (typeof fn === "function") return fn;
        } catch (_) {}
        try {
          if (typeof window[name] === "function") return window[name];
        } catch (_) {}
        return null;
      };
      return {
        renderTiles: pick("renderTiles", () => (typeof renderTiles !== "undefined" ? renderTiles : null)),
        renderHints: pick("renderHints", () => (typeof renderHints !== "undefined" ? renderHints : null)),
        doAnalysis: pick("doAnalysis", () => (typeof doAnalysis !== "undefined" ? doAnalysis : null)),
        updateMineCount: pick("updateMineCount", () => (typeof updateMineCount !== "undefined" ? updateMineCount : null)),
        changeTileSize: pick("changeTileSize", () => (typeof changeTileSize !== "undefined" ? changeTileSize : null)),
        switchToAnalysis: pick("switchToAnalysis", () => (typeof switchToAnalysis !== "undefined" ? switchToAnalysis : null)),
        newBoardFromString: pick("newBoardFromString", () => (typeof newBoardFromString !== "undefined" ? newBoardFromString : null)),
        newGame: pick("newGame", () => (typeof newGame !== "undefined" ? newGame : null)),
        doNewGame: pick("doNewGame", () => (typeof doNewGame !== "undefined" ? doNewGame : null)),
        apply: pick("apply", () => (typeof apply !== "undefined" ? apply : null)),
        startSolver: pick("startSolver", () => (typeof startSolver !== "undefined" ? startSolver : null)),
        sendActionsMessage: pick("sendActionsMessage", () => (typeof sendActionsMessage !== "undefined" ? sendActionsMessage : null)),
        applyResults: pick("applyResults", () => (typeof applyResults !== "undefined" ? applyResults : null)),
        solver: pick("solver", () => (typeof solver !== "undefined" ? solver : null)),
        updateHints: pick("updateHints", () => (typeof updateHints !== "undefined" ? updateHints : null)),
        getGame: pick("getGame", () => (typeof getGame !== "undefined" ? getGame : null))
      };
    },

    getSelectedBoardSpec() {
      const b = this.getBoard();
      if (document.getElementById("beginner")?.checked) return { width: 9, height: 9, mines: 10 };
      if (document.getElementById("intermediate")?.checked) return { width: 16, height: 16, mines: 40 };
      if (document.getElementById("expert")?.checked) return { width: 30, height: 16, mines: 99 };
      const w = Util.clamp(Number(document.getElementById("width")?.value) || (b ? b.width : 30), 1, 250);
      const h = Util.clamp(Number(document.getElementById("height")?.value) || (b ? b.height : 16), 1, 250);
      const m = Util.clamp(Number(document.getElementById("mines")?.value) || (b ? b.num_bombs : 99), 1, Math.max(1, w * h - 1));
      return { width: w, height: h, mines: m };
    },

    resolveOpeningCoord(mode, width, height, customX = 3, customY = 3) {
      const w = Math.max(1, width || 30);
      const h = Math.max(1, height || 16);
      const clampXY = (x, y) => ({ x: Util.clamp(Math.round(x), 0, w - 1), y: Util.clamp(Math.round(y), 0, h - 1) });
      switch (mode) {
        case "pos_0_0": return clampXY(0, 0);
        case "pos_1_1": return clampXY(1, 1);
        case "pos_2_2": return clampXY(Math.min(2, Math.floor((w - 1) / 2)), Math.min(2, Math.floor((h - 1) / 2)));
        case "pos_3_3": return clampXY(Math.min(3, Math.floor((w - 1) / 2)), Math.min(3, Math.floor((h - 1) / 2)));
        case "pos_4_4": return clampXY(Math.min(4, Math.floor((w - 1) / 2)), Math.min(4, Math.floor((h - 1) / 2)));
        case "pos_7_4": return clampXY(Math.round((w - 1) / 4), Math.round((h - 1) / 4));
        case "center": return clampXY(Math.floor(w / 2), Math.floor(h / 2));
        case "custom": return clampXY(customX, customY);
        default: return null; // "auto" => 交給原版求解器決定
      }
    },

    async clickOpeningTile(x, y) {
      const b = this.getBoard();
      const api = this.getApiHandles();
      if (!b || !api.sendActionsMessage || this.isAnalyserMode()) return false;
      const cx = Util.clamp(Math.round(x), 0, b.width - 1);
      const cy = Util.clamp(Math.round(y), 0, b.height - 1);
      await this.waitCanvasUnlocked(2500);
      if (typeof b.isStarted === "function" && !b.isStarted()) b.setStarted();
      try {
        if (typeof canvasLocked !== "undefined") canvasLocked = true;
        if (typeof justPressedAnalyse !== "undefined") justPressedAnalyse = false;
      } catch (_) {}
      const msg = {
        header: b.getMessageHeader(),
        actions: [{ index: b.xy_to_index(cx, cy), action: 1 }]
      };
      // 不阻塞等待整局結束，交給原版 sendActionsMessage -> handleSolver 接續跑盤
      api.sendActionsMessage(msg);
      return true;
    },

    findControls() {
      const qAll = (sel) => Array.from(document.querySelectorAll(sel));
      const findByText = (tags, regex) =>
        qAll(tags).find((el) => !el.classList.contains("hidden") && regex.test((el.textContent || el.value || "").trim())) || null;

      const styleSel =
        document.getElementById("playstyle") ||
        qAll("select").find((s) =>
          Array.from(s.options).some((o) => /efficiency|flagging/i.test(o.textContent || o.value))
        ) || null;

      const overlaySel =
        document.getElementById("overlay") ||
        qAll("select").find((s) =>
          Array.from(s.options).some((o) => /safety\s*%|mine\s*%/i.test(o.textContent || o.value))
        ) || null;

      const autoPlayChk =
        document.getElementById("autoplay") ||
        document.getElementById("autoPlay") ||
        qAll("input[type='checkbox']").find((el) => {
          const lbl = el.closest("label") || document.querySelector(`label[for="${el.id}"]`);
          return lbl && /auto\s*play/i.test(lbl.textContent || "");
        }) || null;

      const acceptGuessesChk =
        document.getElementById("acceptguesses") ||
        qAll("input[type='checkbox']").find((el) => {
          const lbl = el.closest("label") || document.querySelector(`label[for="${el.id}"]`);
          return lbl && /accept\s*guesses/i.test(lbl.textContent || "");
        }) || null;

      return {
        styleSel,
        overlaySel,
        autoPlayChk,
        acceptGuessesChk,
        fastPlayChk: document.getElementById("fastPlay"),
        gameTypeZeroChk: document.getElementById("gameTypeZero"),
        showHintsChk: document.getElementById("showhints"),
        early5050Chk: document.getElementById("early5050"),
        useLtrChk: document.getElementById("useLTR"),
        newGameBtn:
          document.getElementById("NewGame") ||
          document.getElementById("newGame") ||
          findByText("button,input[type='button']", /^(new game|reset board)$/i),
        analyseBtn:
          document.getElementById("AnalysisButton") ||
          document.getElementById("analyseButton") ||
          findByText("button,input[type='button']", /^analyse$/i),
        switchToAnalyserBtn:
          document.getElementById("selectAnalyser") ||
          findByText("button,a,input[type='button']", /^analyser$/i),
        switchToPlayerBtn:
          document.getElementById("selectPlayer") ||
          findByText("button,a,input[type='button']", /^player$/i),
        buildHiddenRadio: document.getElementById("buildHidden"),
        buildZeroRadio: document.getElementById("buildZero"),
        flagIsMineChk: document.getElementById("flagIsMine"),
        lockMineCountChk: document.getElementById("lockMineCount"),
        buildModeChk: document.getElementById("buildMode"),
        widthInp: document.getElementById("width") || document.querySelector("input[name='width']"),
        heightInp: document.getElementById("height") || document.querySelector("input[name='height']"),
        minesInp: document.getElementById("mines") || document.querySelector("input[name='mines']"),
        customRadio: document.getElementById("custom"),
        messageLine: document.getElementById("messageLine") || document.getElementById("messageLineBottom")
      };
    },

    isAnalyserMode() {
      try {
        if (typeof analysisMode !== "undefined") return Boolean(analysisMode);
      } catch (_) {}
      const btn = document.getElementById("selectAnalyser");
      return Boolean(btn && btn.classList.contains("selected"));
    },

    async ensureAnalyserMode() {
      if (this.isAnalyserMode()) return true;
      await this.waitCanvasUnlocked(2500);
      const api = this.getApiHandles();
      if (api.switchToAnalysis) {
        await api.switchToAnalysis(true);
        return this.isAnalyserMode();
      }
      const c = this.findControls();
      if (c.switchToAnalyserBtn) {
        c.switchToAnalyserBtn.click();
        await Util.sleep(180);
        return this.isAnalyserMode();
      }
      return false;
    },

    async ensurePlayerMode() {
      if (!this.isAnalyserMode()) return true;
      await this.waitCanvasUnlocked(2500);
      const api = this.getApiHandles();
      if (api.switchToAnalysis) {
        await api.switchToAnalysis(false);
        return !this.isAnalyserMode();
      }
      const c = this.findControls();
      if (c.switchToPlayerBtn) {
        c.switchToPlayerBtn.click();
        await Util.sleep(180);
        return !this.isAnalyserMode();
      }
      return false;
    },

    setStyle(styleKey) {
      const c = this.findControls();
      if (!c.styleSel) return false;
      const valMap = {
        efficiency: "eff",
        nf_efficiency: "nfeff",
        flagging: "flag",
        no_flagging: "noflag"
      };
      const targetVal = valMap[styleKey] || "eff";
      const hasVal = Array.from(c.styleSel.options).some((o) => o.value === targetVal);
      if (hasVal) {
        c.styleSel.value = targetVal;
        c.styleSel.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      }
      const rxMap = {
        efficiency: /safe\s*efficiency/i,
        nf_efficiency: /nf\s*efficiency/i,
        flagging: /^flagging$/i,
        no_flagging: /no\s*flagging/i
      };
      const rx = rxMap[styleKey] || /safe\s*efficiency/i;
      const idx = Array.from(c.styleSel.options).findIndex((o) => rx.test((o.textContent || o.value || "").trim()));
      if (idx >= 0) {
        c.styleSel.selectedIndex = idx;
        c.styleSel.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      }
      return false;
    },

    setOverlay(ovKey) {
      const c = this.findControls();
      if (!c.overlaySel) return false;
      const targetVal = ["safety", "mine", "zero", "none"].includes(ovKey) ? ovKey : "none";
      if (Array.from(c.overlaySel.options).some((o) => o.value === targetVal)) {
        c.overlaySel.value = targetVal;
        c.overlaySel.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      }
      return false;
    },

    // 偵測明顯局部矛盾的數字格（鄰近旗子大於數字，或鄰近未開+旗子小於數字）
    computeLocalAnomalies(grid) {
      const anomalies = [];
      if (!Array.isArray(grid) || grid.length === 0) return anomalies;
      const rows = grid.length;
      const cols = grid[0].length;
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
            anomalies.push({ r, c, value: v, flags, hidden });
          }
        }
      }
      return anomalies;
    },

    // 精準寫入原版 Tile 狀態（對照 Tile.js：setValue 同時設 value 與 is_covered=false；setValueOnly 不會翻開！）
    writeTileState(tile, state, flagIsMine = true) {
      if (!tile) return;

      // 先清除殘留的終局/分析狀態，避免舊旗標干擾繪製與求解
      if ("analysisBomb" in tile) tile.analysisBomb = false;
      if ("is_bomb" in tile) tile.is_bomb = null;
      if ("exploded" in tile) tile.exploded = false;
      if ("skull" in tile) tile.skull = false;
      if ("is_start" in tile) tile.is_start = false;
      if ("foundBomb" in tile) tile.foundBomb = false;
      if (typeof tile.clearHint === "function") tile.clearHint();

      const currentlyFlagged = typeof tile.isFlagged === "function" ? tile.isFlagged() : Boolean(tile.is_flagged);

      if (state === "H" || state === "F") {
        if (typeof tile.setCovered === "function") tile.setCovered(true);
        else tile.is_covered = true;

        if ("value" in tile) tile.value = 0;
        const wantFlag = state === "F";
        if (currentlyFlagged !== wantFlag) {
          if (typeof tile.toggleFlag === "function") tile.toggleFlag();
          else tile.is_flagged = wantFlag;
        }
        if (wantFlag && "foundBomb" in tile) {
          tile.foundBomb = Boolean(flagIsMine);
        }
        return;
      }

      // 已開數字格 (0~8)：必須先取消旗子，再呼叫 tile.setValue(num) 才能將 is_covered 設為 false
      const num = Util.clamp(Number(state) || 0, 0, 8);
      if (currentlyFlagged) {
        if (typeof tile.toggleFlag === "function") tile.toggleFlag();
        else tile.is_flagged = false;
      }
      if (typeof tile.setValue === "function") {
        tile.setValue(num);
      } else {
        tile.value = num;
        tile.is_covered = false;
      }
    },

    async syncGridToAnalyser(grid, mines, opts = {}) {
      const tolerant = opts.tolerant !== false;
      if (!Array.isArray(grid) || grid.length === 0 || !Array.isArray(grid[0])) {
        return { ok: false, valid: false, message: "無效的盤面陣列", anomalies: 0 };
      }

      const rows = grid.length;
      const cols = grid[0].length;
      const switched = await this.ensureAnalyserMode();
      if (!switched && !this.isAnalyserMode()) {
        return { ok: false, valid: false, message: "無法切換至原版 Analyser 模式", anomalies: 0 };
      }
      await this.waitCanvasUnlocked(2500);

      let b = this.getBoard();
      const api = this.getApiHandles();
      const ctrl = this.findControls();

      if (!b) {
        return { ok: false, valid: false, message: "未偵測到原版 Board 物件（請確認於 JSMinesweeper 頁面執行）", anomalies: 0 };
      }

      const anomalies = this.computeLocalAnomalies(grid);
      const anomSet = new Set(anomalies.map((a) => `${a.r},${a.c}`));
      const targetMines = mines > 0 ? Math.round(mines) : (this.getBoardDims(b).mines || 99);
      const flagIsMine = ctrl.flagIsMineChk ? Boolean(ctrl.flagIsMineChk.checked) : true;

      // 關閉 replay 狀態並鎖定雷數計數器（與原版 newBoardFromString 一致）
      try {
        if (typeof replayMode !== "undefined") replayMode = false;
        if (typeof replayData !== "undefined") replayData = null;
      } catch (_) {}
      if (ctrl.lockMineCountChk) ctrl.lockMineCountChk.checked = true;
      if (ctrl.buildModeChk) ctrl.buildModeChk.checked = false;

      // 若原版 Analyser 棋盤尺寸與目標尺寸不符，建立新尺寸的 Board 並重設畫布大小
      const dims = this.getBoardDims(b);
      let resized = false;
      if (dims.width !== cols || dims.height !== rows) {
        if (typeof Board === "function") {
          const fresh = new Board(1, cols, rows, targetMines, "", "safe");
          try {
            board = fresh;
            this.syncAnalysisBoardRef(fresh);
          } catch (_) {}
          b = fresh;
          resized = true;
        } else if (api.newBoardFromString) {
          const lines = [`${cols}x${rows}x${targetMines}`];
          for (let r = 0; r < rows; r++) {
            let rowStr = "";
            for (let c = 0; c < cols; c++) {
              const cellVal = tolerant && anomSet.has(`${r},${c}`) ? "H" : grid[r][c];
              rowStr += cellVal === "H" || cellVal === "F" ? cellVal : String(Util.clamp(Number(cellVal) || 0, 0, 8));
            }
            lines.push(rowStr);
          }
          await api.newBoardFromString(lines.join("\n"), false, false);
          b = this.getBoard();
          this.syncAnalysisBoardRef(b);
          resized = true;
        }
      }

      if (!b) {
        return { ok: false, valid: false, message: "重建尺寸後無法取得 Board 物件", anomalies: anomalies.length };
      }

      // 寫入全部格子的狀態並統計旗幟數
      let written = 0;
      let flagCount = 0;
      let revealedCount = 0;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const tile = this.getTile(b, c, r);
          if (!tile) continue;
          const cellVal = tolerant && anomSet.has(`${r},${c}`) ? "H" : grid[r][c];
          if (cellVal === "F") flagCount++;
          else if (cellVal !== "H") revealedCount++;
          this.writeTileState(tile, cellVal, flagIsMine);
          written++;
        }
      }

      // 同步 Board 總雷數與剩餘雷數（原版預設 analysisBoard 的 num_bombs 為 0，必須更新！）
      b.num_bombs = targetMines;
      b.bombs_left = targetMines - flagCount;
      b.gameover = false;
      b.won = false;
      if (typeof b.reset === "function") b.reset();
      this.syncAnalysisBoardRef(b);

      // 同步原版左側 LED 雷數顯示與棋盤 Canvas 重繪
      try {
        if (api.updateMineCount) api.updateMineCount(b.bombs_left);
      } catch (_) {}

      try {
        if (resized && api.changeTileSize) {
          await api.changeTileSize(false);
        } else if (api.renderTiles && Array.isArray(b.tiles)) {
          api.renderTiles(b.tiles);
        }
      } catch (err) {
        return { ok: false, valid: false, message: `renderTiles 繪製失敗: ${err.message || err}`, anomalies: anomalies.length };
      }

      // 重要：先將 main.js 的 previousBoardHash 同步為當前盤面雜湊，避免 1 秒後的 checkBoard() 把剛畫好的機率提示清空！
      this.syncPreviousBoardHash(b);
      if (ctrl.analyseBtn) ctrl.analyseBtn.disabled = false;

      // 觸發原版完整分析（傳入 true = fullBFDA，確保繪製推薦格與機率覆蓋）
      try {
        if (api.doAnalysis) {
          await api.doAnalysis(true);
        } else if (ctrl.analyseBtn) {
          ctrl.analyseBtn.click();
          await Util.sleep(220);
        }
      } catch (err) {
        return { ok: false, valid: false, message: `已寫入 ${written} 格但分析失敗: ${err.message || err}`, anomalies: anomalies.length };
      }

      // 分析完成後再次同步 hash，並等一個繪製幀確保 myHints 已上屏
      this.syncPreviousBoardHash(b);
      await Util.nextFrame();
      await Util.nextFrame();

      // 若為全未開（第 0 步）盤面，將原版左側 myHints 上原本只框 (0,0) 的開局提示改畫成目前優先級的真正最佳開局（如 (3,3)/(2,2)/(15,8)）
      let step0Top1 = null;
      if (revealedCount === 0 && typeof LiveAdvisor !== "undefined") {
        LiveAdvisor.clearExternalBoard();
        const openRes = LiveAdvisor.analyze(true);
        if (openRes && openRes.top10 && openRes.top10.length > 0) {
          step0Top1 = openRes.top10[0];
          LiveAdvisor.scheduleNativeStep0Highlight();
        }
      }

      const solverMsg = (ctrl.messageLine ? ctrl.messageLine.textContent || "" : "").trim();
      const isInvalid = /invalid state/i.test(solverMsg);
      const safeCount = Array.isArray(b.safeTiles) ? b.safeTiles.length : 0;
      const nextMoves = Array.isArray(b.nextMoves) ? b.nextMoves.length : 0;
      const warnTxt = anomalies.length > 0 ? `（容錯略過 ${anomalies.length} 格異常）` : "";

      if (isInvalid) {
        return {
          ok: false,
          valid: false,
          written,
          flags: flagCount,
          bombsLeft: b.bombs_left,
          safeCount,
          nextMoves,
          solverMessage: solverMsg,
          anomalies: anomalies.length,
          message: `已寫入 ${cols}×${rows}（剩雷 ${b.bombs_left}），但原版判定盤面矛盾：${solverMsg}${warnTxt}`
        };
      }

      const step0Msg = step0Top1
        ? `（全未開開局第 1 步 ➔ #1 (${step0Top1.x},${step0Top1.y}) ${step0Top1.tag || ""}）`
        : `並完成分析（安全格 ${safeCount}、建議步 ${nextMoves}）`;

      return {
        ok: true,
        valid: true,
        written,
        flags: flagCount,
        bombsLeft: b.bombs_left,
        safeCount,
        nextMoves,
        solverMessage: solverMsg,
        anomalies: anomalies.length,
        message: `已同步 ${cols}×${rows}（寫入 ${written} 格、旗 ${flagCount}、剩雷 ${b.bombs_left}）${step0Msg}${warnTxt}`
      };
    }
  };

  // ==========================================================================
  // 3. 原版 JSM 全自動無限跑盤、三大目標最佳預設與 Solved 3BV / Clicks 統計
  // ==========================================================================
  const STRATEGY_PRESETS = {
    winrate: {
      label: "🏆 最高勝率",
      openingMode: "pos_3_3",
      openingZero: true,
      style: "no_flagging",
      fastPlay: false,
      delayMs: 60,
      note: "30×16 實測勝率最高 (~55.7%)：(3,3) 黃金點 ＋ 首手必開空 ＋ 純盲掃（關閉 Fast mode 保留完整 50/50 與長遠風險評估）"
    },
    efficiency: {
      label: "⚡ 最高效率",
      openingMode: "pos_2_2",
      openingZero: true,
      style: "efficiency",
      fastPlay: false,
      delayMs: 60,
      note: "30×16 實測效率最高 (~117.2%、平均僅 147 點擊)：(2,2) 內縮2 ＋ 首手必開空 ＋ Safe Efficiency（兼具高效率與 ~49% 勝率）"
    },
    speed: {
      label: "⏱ 最短用時",
      openingMode: "center",
      openingZero: true,
      style: "no_flagging",
      fastPlay: false,
      delayMs: 30,
      note: "30×16 實測用時最短／回合最少（~21 回合、首開 39 格）：正中央 (15,8) ＋ 首手必開空 ＋ 純盲掃批次全清（比 Safe Eff 快約 5 倍）"
    }
  };

  const AutoRunner = {
    running: false,
    paused: false,
    goal: "winrate",
    style: "no_flagging",
    openingMode: "pos_3_3",
    customOpenX: 3,
    customOpenY: 3,
    ruleMode: Util.loadJson(STORAGE_RULE_MODE, "classic"),
    openingZero: Util.loadJson(STORAGE_RULE_MODE, "classic") !== "classic",
    bfdaLimit: Util.clamp(Util.loadJson(STORAGE_BFDA_LIMIT, 1000), 0, 10000),
    delayMs: 60,
    acceptGuesses: true,
    fastPlay: false,
    filterRange: "all",
    records: Util.loadJson(STORAGE_RECORDS, []),
    sessionStartIdx: 0,
    pollTimer: null,
    gameStartTs: 0,
    activeBoardId: null,
    activeOpeningTag: "3,3",
    lastRecordedBoardId: null,
    lastProgressTs: 0,
    lastClicksSeen: -1,
    nextGameTimer: null,

    applyGoalPreset(goalKey, opts = {}) {
      const p = STRATEGY_PRESETS[goalKey];
      if (!p) {
        this.goal = "custom";
        UI.syncStrategyControls();
        return;
      }
      this.goal = goalKey;
      // 保留使用者選定的 Modern/Classic 開局規則（若明確傳入 forceZero 才覆寫）
      if (typeof opts.forceZero === "boolean") {
        this.openingZero = opts.forceZero;
      }
      // Classic 規則下最高勝率改用 (0,0) 角落，Modern 規則下用各目標實測冠軍 (3,3) / (2,2) / center
      this.openingMode = !this.openingZero && goalKey === "winrate" ? "pos_0_0" : p.openingMode;
      this.style = p.style;
      this.fastPlay = p.fastPlay;
      this.delayMs = p.delayMs;

      // 同步推薦分頁的排序模式（全站統一優先級，開局前與遊戲進行中皆即時生效！）
      if (typeof LiveAdvisor !== "undefined") {
        LiveAdvisor.mode = goalKey;
      }
      notifyParentSync("goal");

      // 連動原版控制項與進階設定（中局切換時會立即透過 onchange 觸發 updateHints(true) 更新左側提示！）
      JSMBridge.setStyle(this.style);
      const ctrl = JSMBridge.findControls();
      if (ctrl.gameTypeZeroChk) ctrl.gameTypeZeroChk.checked = this.openingZero;
      if (ctrl.fastPlayChk) ctrl.fastPlayChk.checked = this.fastPlay;
      if (goalKey === "winrate") {
        if (ctrl.early5050Chk) ctrl.early5050Chk.checked = true;
        if (ctrl.useLtrChk) ctrl.useLtrChk.checked = true;
        try {
          if (typeof SolverGlobal !== "undefined") {
            SolverGlobal.EARLY_FIFTY_FIFTY_CHECKING = true;
            SolverGlobal.CALCULATE_LONG_TERM_SAFETY = true;
          }
        } catch (_) {}
      }
      UI.syncStrategyControls();
      if (typeof LiveAdvisor !== "undefined" && !opts.skipAdvisor) {
        const res = LiveAdvisor.analyze(true);
        if (res && res.isOpening && res.source === "native") {
          LiveAdvisor.scheduleNativeStep0Highlight();
        } else if (res && !res.isOpening && res.source === "native" && JSMBridge.isAnalyserMode()) {
          // 在 Analyser 模式中局切換優先級時，updateHints(true) 會把左側提示清空，主動補跑 doAnalysis(true) 讓左側畫布也即時套用新策略！
          const api = JSMBridge.getApiHandles();
          if (api.doAnalysis && !JSMBridge.isCanvasLocked()) {
            Promise.resolve()
              .then(() => api.doAnalysis(true))
              .then(() => {
                const nb = JSMBridge.getBoard();
                if (nb) JSMBridge.syncPreviousBoardHash(nb);
              })
              .catch(() => {});
          }
        }
        if (res && res.top10 && res.top10.length > 0) {
          const t1 = res.top10[0];
          const phase = res.isOpening ? "開局第1步" : "局中即時重排";
          LiveAdvisor.setAdvNotice(
            `已切換優先級：${p.label}（${phase} ➔ #1 (${t1.x},${t1.y}) ${t1.actionText}，無需重開盤面）`,
            goalKey === "efficiency" ? "#4ade80" : goalKey === "speed" ? "#c084fc" : "#38bdf8"
          );
        }
      }
    },

    setOpeningZeroRule(isZero) {
      this.setRuleMode(isZero ? "modern" : "classic");
    },

    setRuleMode(rm) {
      const prevRule = this.ruleMode;
      const valid = rm === "modern" || rm === "ng" ? rm : "classic";
      this.ruleMode = valid;
      Util.saveJson(STORAGE_RULE_MODE, valid);
      this.openingZero = valid !== "classic";
      const ctrl = JSMBridge.findControls();
      if (ctrl.gameTypeZeroChk) ctrl.gameTypeZeroChk.checked = this.openingZero;
      if (this.goal === "winrate") {
        this.openingMode = this.openingZero ? "pos_3_3" : "pos_0_0";
      }
      if (typeof LiveAdvisor !== "undefined") {
        const e50 = document.getElementById("jp-adv-early5050");
        if (valid === "ng") {
          LiveAdvisor.early5050 = false;
          if (e50) e50.checked = false;
        } else if (prevRule === "ng") {
          LiveAdvisor.early5050 = true;
          if (e50) e50.checked = true;
        }
      }
      if (typeof LiveAdvisor !== "undefined" && LiveAdvisor.externalBoard) {
        LiveAdvisor.externalBoard.gameType = this.openingZero ? "zero" : "safe";
      }
      UI.syncStrategyControls();
      if (typeof AnalysisStats !== "undefined") AnalysisStats.render();
      notifyParentSync("rule");
      if (typeof LiveAdvisor !== "undefined") {
        const res = LiveAdvisor.analyze(true);
        if (res && res.isOpening && res.source === "native") {
          LiveAdvisor.scheduleNativeStep0Highlight();
        }
        if (res && res.isOpening && res.top10 && res.top10.length > 0) {
          const t1 = res.top10[0];
          const rLbl = valid === "ng" ? "無猜 NG（100%純邏輯）" : valid === "modern" ? "Modern（首手必開空）" : "Classic 標準盤（minesweeper.online）";
          LiveAdvisor.setAdvNotice(
            `規則已切為 ${rLbl} ➔ #1 推薦 (${t1.x},${t1.y}) ${t1.tag || ""}`,
            "#38bdf8"
          );
        }
      }
    },

    setBfdaLimit(val) {
      const lim = Util.clamp(Math.round(Number(val) || 0), 0, 10000);
      this.bfdaLimit = lim;
      Util.saveJson(STORAGE_BFDA_LIMIT, lim);
      if (typeof BruteForceGlobal !== "undefined") {
        BruteForceGlobal.PLAY_BFDA_THRESHOLD = lim;
        BruteForceGlobal.ANALYSIS_BFDA_THRESHOLD = Math.max(5000, lim);
      }
      UI.syncStrategyControls();
      notifyParentSync("bfda");
      if (typeof LiveAdvisor !== "undefined") LiveAdvisor.analyze(true);
    },

    syncNativeRunFlags(enablePlay) {
      const ctrl = JSMBridge.findControls();
      if (ctrl.gameTypeZeroChk) {
        ctrl.gameTypeZeroChk.checked = Boolean(this.openingZero);
      }
      if (ctrl.acceptGuessesChk) {
        ctrl.acceptGuessesChk.checked = enablePlay ? Boolean(this.acceptGuesses) : false;
      }
      if (ctrl.fastPlayChk) {
        ctrl.fastPlayChk.checked = Boolean(this.fastPlay);
      }
      if (ctrl.autoPlayChk) {
        ctrl.autoPlayChk.checked = Boolean(enablePlay);
      }
    },

    async start() {
      if (this.running && !this.paused) return;
      await JSMBridge.ensurePlayerMode();
      JSMBridge.setStyle(this.style);
      this.syncNativeRunFlags(true);

      const wasRunning = this.running;
      if (!wasRunning) {
        this.sessionStartIdx = this.records.length;
        this.running = true;
        this.paused = false;
        this.lastRecordedBoardId = null;
        await this.triggerNewGame();
      } else {
        this.paused = false;
        const b = JSMBridge.getBoard();
        if (!b || (typeof b.isGameover === "function" ? b.isGameover() : Boolean(b.gameover))) {
          await this.triggerNewGame();
        } else {
          this.kickSolverIfIdle();
        }
      }

      UI.updateRunStatus();
      dropInterval(this.pollTimer);
      this.pollTimer = addInterval(() => this.tick(), 100);
    },

    pause() {
      if (!this.running) return;
      this.paused = !this.paused;
      if (this.nextGameTimer) {
        clearTimeout(this.nextGameTimer);
        this.nextGameTimer = null;
      }
      this.syncNativeRunFlags(!this.paused);
      if (!this.paused) {
        const b = JSMBridge.getBoard();
        if (!b || (typeof b.isGameover === "function" ? b.isGameover() : Boolean(b.gameover))) {
          this.triggerNewGame();
        } else {
          this.kickSolverIfIdle();
        }
      }
      UI.updateRunStatus();
    },

    stop() {
      this.running = false;
      this.paused = false;
      if (this.nextGameTimer) {
        clearTimeout(this.nextGameTimer);
        this.nextGameTimer = null;
      }
      dropInterval(this.pollTimer);
      this.pollTimer = null;
      this.syncNativeRunFlags(false);
      UI.updateRunStatus();
    },

    kickSolverIfIdle() {
      const api = JSMBridge.getApiHandles();
      const b = JSMBridge.getBoard();
      if (!b || JSMBridge.isAnalyserMode() || JSMBridge.isCanvasLocked()) return;
      const over = typeof b.isGameover === "function" ? b.isGameover() : Boolean(b.gameover);
      if (!over && api.startSolver) {
        try {
          api.startSolver();
        } catch (_) {}
      }
    },

    async triggerNewGame() {
      const api = JSMBridge.getApiHandles();
      const ctrl = JSMBridge.findControls();
      this.gameStartTs = performance.now();
      this.lastProgressTs = performance.now();
      this.lastClicksSeen = -1;

      if (ctrl.gameTypeZeroChk) ctrl.gameTypeZeroChk.checked = Boolean(this.openingZero);

      const spec = JSMBridge.getSelectedBoardSpec();
      const openCoord = JSMBridge.resolveOpeningCoord(
        this.openingMode,
        spec.width,
        spec.height,
        this.customOpenX,
        this.customOpenY
      );
      this.activeOpeningTag = openCoord ? `${openCoord.x},${openCoord.y}` : "auto(0,0)";

      const useSeed = document.getElementById("useSeed")?.checked;
      const seedVal = useSeed ? document.getElementById("seed")?.value || 0 : 0;

      if (openCoord && api.newGame && api.sendActionsMessage && !JSMBridge.isAnalyserMode()) {
        // 先建立乾淨新局（analyse=false，避免原版搶先點 (0,0)），再精準點擊指定開局座標
        if (this.running && !this.paused) this.syncNativeRunFlags(true);
        try {
          await api.newGame(spec.width, spec.height, spec.mines, seedVal, false);
        } catch (_) {}
        const b = JSMBridge.getBoard();
        if (b) this.activeBoardId = typeof b.getID === "function" ? b.getID() : b.id;
        await JSMBridge.clickOpeningTile(openCoord.x, openCoord.y);
        return;
      }

      if (this.running && !this.paused) {
        this.syncNativeRunFlags(true);
      }

      try {
        if (api.apply) api.apply();
        else if (ctrl.newGameBtn) ctrl.newGameBtn.click();
        else if (api.doNewGame) api.doNewGame(spec.width, spec.height, spec.mines);
        else if (api.newGame) await api.newGame(spec.width, spec.height, spec.mines, seedVal, true);
      } catch (_) {}

      await Util.sleep(60);
      const b = JSMBridge.getBoard();
      if (b) this.activeBoardId = typeof b.getID === "function" ? b.getID() : b.id;

      // 若未自動啟動（例如 acceptGuesses 為關或首步未自動開局），主動啟動求解器
      if (this.running && !this.paused) {
        this.kickSolverIfIdle();
      }
    },

    // 精準對齊 Board.js（gameover / won）與 MinesweeperGame.js ServerGame（cleared3BV / value3BV / actions）
    readLiveMetrics(b) {
      if (!b) {
        return { boardId: null, solved3BV: 0, total3BV: 0, clicks: 0, eff: 0, won: false, lost: false, gameover: false };
      }

      const boardId = typeof b.getID === "function" ? b.getID() : b.id;
      const gameover = typeof b.isGameover === "function" ? b.isGameover() : Boolean(b.gameover);
      const won = gameover && Boolean(b.won);
      const lost = gameover && !b.won;

      let solved3BV = 0;
      let total3BV = 0;
      let clicks = 0;

      const game = JSMBridge.getServerGame(b);
      if (game) {
        total3BV = Number(game.value3BV || 0);
        solved3BV = won ? total3BV : Number(game.cleared3BV || 0);
        clicks = Number(game.actions || 0);
      } else if (gameover) {
        // 備援：解析原版終局訊息列 "3BV: 132/132,  Actions: 118,  Efficiency: 111.86%"
        const ctrl = JSMBridge.findControls();
        const txt = ctrl.messageLine ? ctrl.messageLine.textContent || "" : "";
        const m = txt.match(/3BV:\s*(\d+)\s*\/\s*(\d+),\s*Actions:\s*(\d+)/i);
        if (m) {
          solved3BV = Number(m[1]) || 0;
          total3BV = Number(m[2]) || 0;
          clicks = Number(m[3]) || 0;
          if (won && total3BV > 0) solved3BV = total3BV;
        }
      }

      const eff = clicks > 0 ? solved3BV / clicks : 0;
      return { boardId, solved3BV, total3BV, clicks, eff, won, lost, gameover };
    },

    tick() {
      if (!this.running || this.paused) return;
      if (JSMBridge.isAnalyserMode()) return;

      const b = JSMBridge.getBoard();
      if (!b) return;

      const m = this.readLiveMetrics(b);
      const now = performance.now();

      if (m.boardId !== null && m.boardId !== this.activeBoardId) {
        this.activeBoardId = m.boardId;
        this.gameStartTs = now;
        this.lastProgressTs = now;
        this.lastClicksSeen = m.clicks;
      } else if (m.clicks !== this.lastClicksSeen) {
        this.lastClicksSeen = m.clicks;
        this.lastProgressTs = now;
      }

      const elapsed = now - this.gameStartTs;
      UI.updateLiveGameMetrics(m.solved3BV, m.total3BV, m.clicks, m.eff, elapsed);

      if (m.gameover && m.boardId !== this.lastRecordedBoardId) {
        this.lastRecordedBoardId = m.boardId;
        this.records.push({
          ts: Date.now(),
          won: m.won,
          solved3BV: m.solved3BV,
          total3BV: m.total3BV,
          clicks: m.clicks,
          eff: m.eff,
          ms: Math.round(elapsed),
          style: this.style,
          opening: this.activeOpeningTag,
          gameType: this.openingZero ? "zero" : "safe",
          goal: this.goal
        });
        if (this.records.length > 2000) this.records.splice(0, this.records.length - 2000);
        Util.saveJson(STORAGE_RECORDS, this.records);
        UI.renderStats();

        if (this.nextGameTimer) clearTimeout(this.nextGameTimer);
        this.nextGameTimer = setTimeout(() => {
          this.nextGameTimer = null;
          if (this.running && !this.paused) this.triggerNewGame();
        }, Util.clamp(this.delayMs, 20, 3000));
        return;
      }

      // 防呆看門狗：若非終局且閒置超過 1.5 秒（例如猜測停住），重新觸發原版求解器
      if (!m.gameover && !JSMBridge.isCanvasLocked() && now - this.lastProgressTs > 1500) {
        this.lastProgressTs = now;
        this.syncNativeRunFlags(true);
        this.kickSolverIfIdle();
      }
    },

    getFilteredRecords() {
      if (this.filterRange === "session") return this.records.slice(this.sessionStartIdx);
      if (this.filterRange === "10") return this.records.slice(-10);
      if (this.filterRange === "50") return this.records.slice(-50);
      if (this.filterRange === "100") return this.records.slice(-100);
      return this.records;
    },

    clearRecords() {
      this.records = [];
      this.sessionStartIdx = 0;
      Util.saveJson(STORAGE_RECORDS, this.records);
      UI.renderStats();
    },

    exportCsv() {
      const rows = [["timestamp", "won", "solved3BV", "total3BV", "clicks", "efficiency", "ms", "style", "opening", "gameType", "goal"]];
      for (const r of this.records) {
        rows.push([
          new Date(r.ts).toISOString(),
          r.won ? 1 : 0,
          r.solved3BV,
          r.total3BV || 0,
          r.clicks,
          (r.eff || 0).toFixed(4),
          r.ms,
          r.style || "",
          r.opening || "",
          r.gameType || "",
          r.goal || ""
        ]);
      }
      const blob = new Blob([rows.map((x) => x.join(",")).join("\n")], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `jsm_pro_stats_${Date.now()}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  };

  // ==========================================================================
  // 3.5 開局座標內建實測基準對比模組（直接呼叫原版 ServerGame + solver 同種子公平對比）
  // ==========================================================================
  const OpeningBench = {
    running: false,
    abortFlag: false,
    lastBest: null,

    stop() {
      this.abortFlag = true;
    },

    async run({ gamesPerCoord = 20, gameType = "zero", styleKey = "no_flagging" } = {}) {
      if (this.running) return;
      const api = JSMBridge.getApiHandles();
      if (typeof ServerGame !== "function" || typeof Board !== "function" || !api.solver || !api.applyResults) {
        UI.setBenchOutput("錯誤：找不到原版 ServerGame / Board / solver 物件。");
        return;
      }

      const spec = JSMBridge.getSelectedBoardSpec();
      const W = spec.width;
      const H = spec.height;
      const M = spec.mines;
      const playStyle =
        styleKey === "efficiency"
          ? PLAY_STYLE_EFFICIENCY
          : styleKey === "flagging"
            ? PLAY_STYLE_FLAGS
            : PLAY_STYLE_NOFLAGS;

      const candidateDefs = [
        { mode: "pos_0_0", label: "(0,0) 角落" },
        { mode: "pos_2_2", label: "(2,2) 內縮2" },
        { mode: "pos_3_3", label: "(3,3) 黃金點" },
        { mode: "pos_4_4", label: "(4,4) 深內縮" },
        { mode: "center", label: "正中央" }
      ];
      // 去除小盤重疊座標
      const seen = new Set();
      const coords = [];
      for (const d of candidateDefs) {
        const pt = JSMBridge.resolveOpeningCoord(d.mode, W, H);
        const key = `${pt.x},${pt.y}`;
        if (!seen.has(key)) {
          seen.add(key);
          coords.push({ mode: d.mode, label: `(${pt.x},${pt.y})`, fullLabel: `${d.label}(${pt.x},${pt.y})`, x: pt.x, y: pt.y });
        }
      }

      this.running = true;
      this.abortFlag = false;
      this.lastBest = null;
      UI.updateBenchButtons();

      const n = Util.clamp(Number(gamesPerCoord) || 20, 5, 200);
      const rng = typeof JSF === "function" ? JSF(Date.now() % 10000000) : Math.random;
      const seeds = Array.from({ length: n }, () => Math.floor(rng() * Number.MAX_SAFE_INTEGER));
      const origLog = console.log;

      const rows = [];
      const header = `=== 開局座標同種子實測 (${W}×${H}×${M} | ${gameType === "zero" ? "Modern 首手開空" : "Classic 首手安全"} | ${styleKey} | 各 ${n} 局) ===`;
      UI.setBenchOutput(`${header}\n準備開始測試 ${coords.length} 個開局位置...`);

      try {
        for (let ci = 0; ci < coords.length; ci++) {
          if (this.abortFlag) break;
          const c = coords[ci];
          let wins = 0;
          let sumEffWon = 0;
          let sumClicksWon = 0;
          let sumTurnsWon = 0;
          let sumMsWon = 0;
          let sumReveal = 0;

          for (let gi = 0; gi < n; gi++) {
            if (this.abortFlag) break;
            const startIndex = c.y * W + c.x;
            const game = new ServerGame(0, W, H, M, startIndex, seeds[gi], gameType);
            const b = new Board(0, W, H, M, seeds[gi], gameType);
            const opts = {
              playStyle,
              verbose: false,
              advancedGuessing: true,
              fullProbability: true,
              hardcore: false,
              guessPruning: true
            };

            console.log = () => {};
            const t0 = performance.now();
            let rev = game.clickTile(game.getTile(startIndex));
            sumReveal += rev.tiles.length;
            api.applyResults(b, rev);

            let turns = 0;
            while (rev.header.status === IN_PLAY && turns < 600) {
              turns++;
              const rep = await api.solver(b, opts);
              const acts = rep.actions;
              if (!acts || acts.length === 0) break;
              for (let i = 0; i < acts.length; i++) {
                const act = acts[i];
                const idx = b.xy_to_index(act.x, act.y);
                const gt = game.getTile(idx);
                const bt = b.getTile(idx);
                if (act.action === ACTION_FLAG) {
                  if (!bt.isFlagged()) {
                    game.flag(gt);
                    bt.toggleFlag();
                    b.bombs_left--;
                  }
                } else if (act.action === ACTION_CHORD) {
                  rev = game.chordTile(gt);
                  if (rev.header.status !== IN_PLAY) break;
                  api.applyResults(b, rev);
                } else {
                  if (i === 0 || act.prob === 1) {
                    rev = game.clickTile(gt);
                    if (rev.header.status !== IN_PLAY) break;
                    api.applyResults(b, rev);
                  }
                  if (act.prob !== 1) break;
                }
              }
            }
            const ms = performance.now() - t0;
            console.log = origLog;

            if (rev.header.status === WON) {
              wins++;
              sumEffWon += game.actions > 0 ? game.value3BV / game.actions : 0;
              sumClicksWon += game.actions;
              sumTurnsWon += turns;
              sumMsWon += ms;
            }

            if ((gi + 1) % 5 === 0 || gi === n - 1) {
              UI.setBenchOutput(
                `${header}\n進度：${c.label} (${gi + 1}/${n}) | 目前勝率 ${((wins / (gi + 1)) * 100).toFixed(1)}%` +
                  (rows.length ? "\n\n" + this.formatTable(rows) : "")
              );
              await Util.sleep(0);
            }
          }

          if (!this.abortFlag) {
            rows.push({
              mode: c.mode,
              label: c.label,
              fullLabel: c.fullLabel,
              x: c.x,
              y: c.y,
              winPct: (wins / n) * 100,
              effWonPct: wins > 0 ? (sumEffWon / wins) * 100 : 0,
              clicksWon: wins > 0 ? sumClicksWon / wins : Infinity,
              turnsWon: wins > 0 ? sumTurnsWon / wins : Infinity,
              msWon: wins > 0 ? sumMsWon / wins : Infinity,
              firstReveal: sumReveal / n
            });
          }
        }
      } finally {
        console.log = origLog;
        this.running = false;
        UI.updateBenchButtons();
      }

      if (rows.length === 0) {
        UI.setBenchOutput(`${header}\n已中止測試。`);
        return;
      }

      const bestWin = [...rows].sort((a, b) => b.winPct - a.winPct || a.turnsWon - b.turnsWon)[0];
      const bestEff = [...rows].sort((a, b) => b.effWonPct - a.effWonPct)[0];
      const bestSpd = [...rows].sort((a, b) => a.turnsWon - b.turnsWon || a.clicksWon - b.clicksWon)[0];
      this.lastBest = { bestWin, bestEff, bestSpd, gameType, styleKey };

      const summary = [
        header,
        this.formatTable(rows),
        "",
        `🏆 勝率王：${bestWin.fullLabel}（${bestWin.winPct.toFixed(1)}%）`,
        `⚡ 效率王：${bestEff.fullLabel}（${bestEff.effWonPct.toFixed(1)}%）`,
        `⏱ 最快王：${bestSpd.fullLabel}（均 ${Number.isFinite(bestSpd.turnsWon) ? bestSpd.turnsWon.toFixed(1) : "-"} 回合 / 首開 ${bestSpd.firstReveal.toFixed(1)} 格）`,
        this.abortFlag ? "（測試已手動提前中止）" : "=== 實測完成（可按上方按鈕一鍵套用） ==="
      ].join("\n");
      UI.setBenchOutput(summary);
    },

    formatTable(rows) {
      const lines = ["座標   | 勝率  | 效率  | 點擊 | 回合 | 首開"];
      lines.push("-------|-------|-------|------|------|-----");
      for (const r of rows) {
        const name = r.label.padEnd(7, " ");
        const wp = `${r.winPct.toFixed(1)}%`.padStart(5, " ");
        const ef = `${r.effWonPct.toFixed(1)}%`.padStart(5, " ");
        const cl = (Number.isFinite(r.clicksWon) ? r.clicksWon.toFixed(1) : "-").padStart(4, " ");
        const tn = (Number.isFinite(r.turnsWon) ? r.turnsWon.toFixed(1) : "-").padStart(4, " ");
        const rv = r.firstReveal.toFixed(1).padStart(4, " ");
        lines.push(`${name}| ${wp} | ${ef} | ${cl} | ${tn} | ${rv}`);
      }
      return lines.join("\n");
    }
  };

  // ==========================================================================
  // 4. 外部螢幕擷取、週期格線自動偵測、大視窗對齊編輯與色樣學習
  // ==========================================================================
  const ScreenCapture = {
    stream: null,
    video: document.createElement("video"),
    stillSource: null,
    offCanvas: document.createElement("canvas"),
    offCtx: null,
    autoSync: false,
    syncTimer: null,
    fps: 3,
    tolerant: true,
    mirrorOnly: IS_STANDALONE,
    autoDetectDims: true,
    rows: 16,
    cols: 30,
    mines: 99,
    roi: Util.loadJson(STORAGE_CALIB, { x: 0.1, y: 0.15, w: 0.7, h: 0.65 }),
    colorProfiles: Util.loadJson(STORAGE_PROFILES, {}),
    zoomRoi: false,
    showLabels: true,
    pickCellMode: false,
    selectedCell: null,
    modalOpen: false,
    dragState: null,
    lastStableSig: "",
    pendingSig: "",
    pendingCount: 0,
    mouseShield: true,
    stableValidGrid: null,
    pendingGrid: null,
    pendingResetCount: 0,
    invalidStreak: 0,
    lastGrid: null,
    lastAnomalies: new Set(),

    resetTemporalState() {
      this.stableValidGrid = null;
      this.pendingGrid = null;
      this.pendingResetCount = 0;
      this.invalidStreak = 0;
      this.lastStableSig = "";
      this.pendingSig = "";
      this.pendingCount = 0;
    },

    init() {
      this.video.muted = true;
      this.video.playsInline = true;
      this.offCtx = this.offCanvas.getContext("2d", { willReadFrequently: true });
    },

    async startShare() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
        UI.setCapStatus("此瀏覽器環境不支援螢幕擷取（請使用 Chrome/Edge 開啟 HTTPS 或 localhost 網址）", "#f87171");
        return;
      }
      try {
        this.stopShare();
        this.resetTemporalState();
        this.stream = await navigator.mediaDevices.getDisplayMedia({
          video: { displaySurface: "window", cursor: "never", frameRate: { ideal: 10, max: 15 } },
          audio: false,
          surfaceSwitching: "include",
          selfBrowserSurface: "exclude"
        });
        this.video.srcObject = this.stream;
        await this.video.play();

        const track = this.stream.getVideoTracks()[0];
        if (track) {
          track.addEventListener("ended", () => this.stopShare());
        }

        UI.setCapStatus("已連線外部畫面！建議點紫色「🔍 開啟放大對齊與盤面編輯視窗」精準框選或按「🤖 自動偵測」", "#4ade80");
        UI.syncRoiInputs();
        UI.updateCapButtons();
        this.drawPreviewLoop();
      } catch (err) {
        UI.setCapStatus(`取消或無法分享螢幕: ${err.message || err}`, "#fbbf24");
      }
    },

    stopShare() {
      this.autoSync = false;
      dropInterval(this.syncTimer);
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
        UI.setCapStatus("請先按「📡 開始分享螢幕」", "#fbbf24");
        return;
      }
      this.autoSync = !this.autoSync;
      dropInterval(this.syncTimer);
      this.syncTimer = null;
      if (this.autoSync) {
        const interval = Math.max(150, Math.round(1000 / Util.clamp(this.fps, 1, 6)));
        this.syncTimer = addInterval(() => this.captureAndSync(false), interval);
        this.captureAndSync(true);
      }
      UI.updateCapButtons();
    },

    getMediaSource() {
      if (this.video.videoWidth && this.video.videoHeight) {
        return { el: this.video, w: this.video.videoWidth, h: this.video.videoHeight };
      }
      if (this.stillSource && this.stillSource.width && this.stillSource.height) {
        return { el: this.stillSource, w: this.stillSource.width, h: this.stillSource.height };
      }
      return null;
    },

    async loadImageBlob(blob, label = "截圖") {
      if (!blob) return;
      try {
        const url = URL.createObjectURL(blob);
        const img = new Image();
        await new Promise((resolve, reject) => {
          img.onload = resolve;
          img.onerror = reject;
          img.src = url;
        });
        URL.revokeObjectURL(url);
        const c = document.createElement("canvas");
        c.width = img.naturalWidth || img.width;
        c.height = img.naturalHeight || img.height;
        c.getContext("2d").drawImage(img, 0, 0);
        this.stillSource = c;
        this.resetTemporalState();
        UI.setCapStatus(`已載入${label}（${c.width}×${c.height}），正在自動偵測盤面...`, "#38bdf8");
        UI.syncRoiInputs();
        UI.updateCapButtons();
        this.autoDetectGrid();
        await this.captureAndSync(true);
        if (UI.activeTab === "adv") {
          LiveAdvisor.setAdvNotice(`🖼️ 已載入${label}（${this.cols}×${this.rows}），獨立盤面與 Top-10 已同步更新！`, "#4ade80");
        }
      } catch (err) {
        UI.setCapStatus(`載入${label}失敗: ${err.message || err}`, "#f87171");
      }
    },

    grabFrame() {
      const src = this.getMediaSource();
      if (!src) return null;
      const vw = src.w;
      const vh = src.h;
      if (this.offCanvas.width !== vw || this.offCanvas.height !== vh) {
        this.offCanvas.width = vw;
        this.offCanvas.height = vh;
      }
      this.offCtx.drawImage(src.el, 0, 0, vw, vh);
      return { vw, vh, ctx: this.offCtx };
    },

    getRoiPixels() {
      const src = this.getMediaSource();
      const vw = src ? src.w : 1920;
      const vh = src ? src.h : 1080;
      const fx = Util.clamp(this.roi.x * vw, 0, Math.max(0, vw - 16));
      const fy = Util.clamp(this.roi.y * vh, 0, Math.max(0, vh - 16));
      const fw = Util.clamp(this.roi.w * vw, 16, vw - fx);
      const fh = Util.clamp(this.roi.h * vh, 16, vh - fy);
      const x = Math.floor(fx);
      const y = Math.floor(fy);
      const w = Math.max(16, Math.min(vw - x, Math.ceil(fx + fw) - x));
      const h = Math.max(16, Math.min(vh - y, Math.ceil(fy + fh) - y));
      return { vw, vh, x, y, w, h, fx, fy, fw, fh };
    },

    setRoiPixels(x, y, w, h) {
      const src = this.getMediaSource();
      const vw = src ? src.w : 1920;
      const vh = src ? src.h : 1080;
      const cw = Util.clamp(w, 20, vw);
      const ch = Util.clamp(h, 20, vh);
      const cx = Util.clamp(x, 0, Math.max(0, vw - cw));
      const cy = Util.clamp(y, 0, Math.max(0, vh - ch));
      this.roi = {
        x: cx / vw,
        y: cy / vh,
        w: cw / vw,
        h: ch / vh
      };
      Util.saveJson(STORAGE_CALIB, this.roi);
      UI.syncRoiInputs();
      this.refreshPreviewOnly();
    },

    nudgeRoi(dx, dy, dw, dh) {
      const p = this.getRoiPixels();
      this.setRoiPixels(p.x + dx, p.y + dy, p.w + dw, p.h + dh);
    },

    applyDetectedDims(cols, rows, pitchPx, sourceLabel = "自動偵測") {
      const prevCols = this.cols;
      const prevRows = this.rows;
      const nc = Util.clamp(Math.round(cols), 5, 120);
      const nr = Util.clamp(Math.round(rows), 5, 120);
      this.cols = nc;
      this.rows = nr;

      // 依常見標準盤面自動帶入對應雷數；若是自訂尺寸且原雷數不合或剛從標準尺寸切換過來，則以專家密度(~20.6%)合理預估並提示核對
      const presetKey = `${nc}x${nr}`;
      const presetMines = { "9x9": 10, "16x16": 40, "30x16": 99, "16x30": 99 };
      let minesNote = "";
      if (presetMines[presetKey]) {
        this.mines = presetMines[presetKey];
        minesNote = `（標準雷數 ${this.mines}）`;
      } else {
        const wasPreset = Boolean(presetMines[`${prevCols}x${prevRows}`]) && (prevCols !== nc || prevRows !== nr);
        const maxAllowedMines = Math.min(9999, Math.max(1, nc * nr - 9));
        if (wasPreset || this.mines > maxAllowedMines || this.mines < 1) {
          this.mines = Util.clamp(Math.round(nc * nr * 0.206), 1, maxAllowedMines);
          minesNote = `（自訂盤面預估 ${this.mines} 雷，請確認雷數！）`;
        } else {
          minesNote = `（沿用自訂 ${this.mines} 雷）`;
        }
      }

      const setInp = (id, v) => {
        const el = document.getElementById(id);
        if (el) el.value = String(v);
      };
      setInp("jp-cap-cols", this.cols);
      setInp("jp-cap-rows", this.rows);
      setInp("jp-cap-mines", this.mines);
      return `${sourceLabel}：${nc}×${nr}${minesNote}，單格約 ${Math.round(pitchPx)}px`;
    },

    // 在目前紅框 ROI 內部自動量測週期格距並推算精確「自訂欄×列數」（5×5～60×45 皆支援）
    detectDimsInRoi(silent = false) {
      const frame = this.grabFrame();
      if (!frame) {
        if (!silent) UI.setCapStatus("尚未取得視訊畫面，請先分享外部視窗", "#fbbf24");
        return null;
      }
      const p = this.getRoiPixels();
      if (p.w < 40 || p.h < 40) {
        if (!silent) UI.setCapStatus("目前紅框太小，請先框選完整盤面", "#fbbf24");
        return null;
      }
      const data = frame.ctx.getImageData(p.x, p.y, p.w, p.h).data;
      const rw = p.w;
      const rh = p.h;
      const gray = new Uint8Array(rw * rh);
      for (let i = 0, j = 0; i < gray.length; i++, j += 4) {
        gray[i] = (data[j] * 30 + data[j + 1] * 59 + data[j + 2] * 11) / 100;
      }

      const colE = new Float32Array(rw);
      const rowE = new Float32Array(rh);
      const yStep = Math.max(1, Math.floor(rh / 120));
      const xStep = Math.max(1, Math.floor(rw / 120));
      let ySamples = 0;
      for (let y = 1; y < rh - 1; y += yStep) {
        const off = y * rw;
        ySamples++;
        for (let x = 1; x < rw - 1; x++) {
          const d = Math.min(60, Math.abs(gray[off + x] - gray[off + x - 1]));
          if (d >= 7) colE[x] += d;
        }
      }
      let xSamples = 0;
      for (let x = 1; x < rw - 1; x += xStep) {
        xSamples++;
        for (let y = 1; y < rh - 1; y++) {
          const d = Math.min(60, Math.abs(gray[y * rw + x] - gray[(y - 1) * rw + x]));
          if (d >= 7) rowE[y] += d;
        }
      }
      for (let x = 0; x < rw; x++) colE[x] /= Math.max(1, ySamples);
      for (let y = 0; y < rh; y++) rowE[y] /= Math.max(1, xSamples);

      const peakWin = (arr, pos, len, wide) => {
        const idx = Util.clamp(Math.round(pos), 1, len - 2);
        return wide ? Math.max(arr[idx], arr[idx - 1], arr[idx + 1]) : arr[idx];
      };

      const scoreAxis = (arr, len, count) => {
        const step = len / count;
        // 單格 < 14px（如 100×100 超大盤面）採 1px 精準點測，避免 3px 寬窗把 32px 大格的斜角內緣誤當成小格線！
        const useWide = step >= 14;
        const maxShift = Math.min(4, Math.floor(step * 0.25));
        let bestRes = { lineAvg: 0, p25Line: 0, midAvg: 0, contrast: -1e9 };
        for (let sh = -maxShift; sh <= maxShift; sh++) {
          const lineVals = [];
          let lineSum = 0;
          let midSum = 0;
          for (let k = 1; k < count; k++) {
            const v = peakWin(arr, k * step + sh, len, useWide);
            lineVals.push(v);
            lineSum += v;
          }
          lineVals.sort((a, b) => a - b);
          const p25Line = lineVals.length > 0 ? lineVals[Math.floor(lineVals.length * 0.25)] : 0;
          for (let k = 0; k < count; k++) midSum += arr[Util.clamp(Math.round((k + 0.5) * step + sh), 1, len - 2)];
          const lineAvg = lineSum / Math.max(1, count - 1);
          const midAvg = midSum / Math.max(1, count);
          const consistentLine = lineAvg * 0.45 + p25Line * 0.55;
          const contrast = consistentLine - midAvg * 0.95;
          if (contrast > bestRes.contrast) {
            bestRes = { lineAvg, p25Line, midAvg, contrast };
          }
        }
        return bestRes;
      };

      let best = { score: -1e9, cols: this.cols, rows: this.rows, pitch: rw / this.cols };
      const minCols = Math.max(5, Math.ceil(rw / 96));
      // 支援至 120×120（含 100×100 超大盤面，最低單格 8px；搭配 1px 精準點測與 p25 一致性保護不誤判 9×9）
      const maxCols = Math.min(120, Math.floor(rw / 8));
      const minRows = Math.max(5, Math.ceil(rh / 96));
      const maxRows = Math.min(120, Math.floor(rh / 8));

      const colCache = new Map();
      const rowCache = new Map();
      for (let c = minCols; c <= maxCols; c++) colCache.set(c, scoreAxis(colE, rw, c));
      for (let r = minRows; r <= maxRows; r++) rowCache.set(r, scoreAxis(rowE, rh, r));

      for (let c = minCols; c <= maxCols; c++) {
        const cw = rw / c;
        const sc = colCache.get(c);
        if (sc.contrast <= 0.4) continue;
        for (let r = minRows; r <= maxRows; r++) {
          const ch = rh / r;
          const aspectDiff = Math.abs(cw - ch) / Math.max(cw, ch);
          if (aspectDiff > 0.16) continue;
          const sr = rowCache.get(r);
          if (sr.contrast <= 0.4) continue;

          // 防範所有整數倍諧波（2×、3×、4×、5×、6×...，例如 100×100 的 5 倍奇諧波 20×20 也會剛好避開中心！）
          let harmonicPenalty = 1.0;
          for (let m = 2; c * m <= maxCols && r * m <= maxRows; m++) {
            const cm = colCache.get(c * m);
            const rm = rowCache.get(r * m);
            if (cm && rm && cm.contrast > sc.contrast * 0.55 && rm.contrast > sr.contrast * 0.55) {
              harmonicPenalty = 0.2;
              break;
            }
          }
          const squareBonus = 1 - aspectDiff * 0.9;
          const totalScore = (sc.contrast + sr.contrast) * squareBonus * harmonicPenalty;
          if (totalScore > best.score) {
            best = { score: totalScore, cols: c, rows: r, pitch: (cw + ch) * 0.5 };
          }
        }
      }

      if (best.score <= -1e8) {
        if (!silent) UI.setCapStatus("無法從目前紅框內辨識清楚格線，請確認紅框四邊已貼齊棋盤外緣", "#fbbf24");
        return null;
      }

      const msg = this.applyDetectedDims(best.cols, best.rows, best.pitch, "紅框自動辨識自訂盤面");
      this.snapRoiToGrid(true);
      this.refreshPreviewOnly();
      if (!silent) UI.setCapStatus(`✅ ${msg}`, "#4ade80");
      return best;
    },

    // 全畫面「自訂盤面位置＋欄×列數」無先驗自動偵測（不需事先輸入欄列，自動找出 5×5～60×45 棋盤）
    autoDetectCustomBoard() {
      const frame = this.grabFrame();
      if (!frame) {
        UI.setCapStatus("尚未取得視訊畫面，請先分享外部視窗", "#fbbf24");
        return;
      }
      const { vw, vh, ctx } = frame;
      const fullData = ctx.getImageData(0, 0, vw, vh).data;
      const step = vw > 1100 ? 2 : 1;
      const sw = Math.floor(vw / step);
      const sh = Math.floor(vh / step);

      const gray = new Uint8Array(sw * sh);
      for (let y = 0; y < sh; y++) {
        const sy = y * step;
        for (let x = 0; x < sw; x++) {
          const idx = (sy * vw + x * step) * 4;
          gray[y * sw + x] = (fullData[idx] * 30 + fullData[idx + 1] * 59 + fullData[idx + 2] * 11) / 100;
        }
      }

      const gx = new Uint8Array(sw * sh);
      const gy = new Uint8Array(sw * sh);
      const colProf = new Float32Array(sw);
      const rowProf = new Float32Array(sh);
      for (let y = 1; y < sh - 1; y++) {
        const rowOff = y * sw;
        for (let x = 1; x < sw - 1; x++) {
          const i = rowOff + x;
          const dx = Math.min(60, Math.abs(gray[i] - gray[i - 1]));
          const dy = Math.min(60, Math.abs(gray[i] - gray[i - sw]));
          gx[i] = dx;
          gy[i] = dy;
          if (dx >= 8) colProf[x] += dx;
          if (dy >= 8) rowProf[y] += dy;
        }
      }

      const pMin = Math.max(4, Math.floor(Math.min(sw, sh) / 125));
      const pMax = Math.min(64, Math.floor(Math.min(sw, sh) / 5));
      if (pMax <= pMin) {
        UI.setCapStatus("畫面解析度過小，請放大遊戲視窗後再試", "#fbbf24");
        return;
      }

      // 1. 以 1D 邊緣自相關挑選候選格距，同時納入 d/2、d/3 防止 2 倍諧波
      const pitchScores = [];
      for (let d = pMin; d <= pMax; d++) {
        let ax = 0;
        let ay = 0;
        for (let x = 2; x + d < sw - 2; x++) ax += colProf[x] * colProf[x + d];
        for (let y = 2; y + d < sh - 2; y++) ay += rowProf[y] * rowProf[y + d];
        pitchScores.push({ d, score: (ax / Math.max(1, sw - d)) * (ay / Math.max(1, sh - d)) });
      }
      pitchScores.sort((a, b) => b.score - a.score);

      const candPitches = new Set();
      // 常見單格像素（降採樣 6~36px，涵蓋原圖 12px~72px）逐格完整掃描，絕不錯過真實基頻格距
      for (let d = pMin; d <= Math.min(36, pMax); d++) candPitches.add(d);
      for (let i = 0; i < Math.min(8, pitchScores.length); i++) {
        const d = pitchScores[i].d;
        candPitches.add(d);
        if (Math.round(d / 2) >= pMin) candPitches.add(Math.round(d / 2));
        if (Math.round(d / 3) >= pMin) candPitches.add(Math.round(d / 3));
      }

      let best = { score: -1e9, x0: 0, y0: 0, cols: this.cols, rows: this.rows, pitch: 24 / step };

      for (const pitch of candPitches) {
        // 找此格距下的最佳水平/垂直格線相位 (ox, oy)
        let bestOx = 0;
        let bestOxS = -1e9;
        for (let ox = 1; ox < pitch + 1 && ox < sw - 2; ox++) {
          let s = 0;
          let cnt = 0;
          for (let x = ox; x < sw - 2; x += pitch) {
            s += Math.max(colProf[x], colProf[x - 1], colProf[x + 1]);
            const mx = x + Math.round(pitch * 0.5);
            if (mx < sw - 1) s -= colProf[mx] * 0.85;
            cnt++;
          }
          if (cnt > 0 && s / cnt > bestOxS) {
            bestOxS = s / cnt;
            bestOx = ox;
          }
        }
        let bestOy = 0;
        let bestOyS = -1e9;
        for (let oy = 1; oy < pitch + 1 && oy < sh - 2; oy++) {
          let s = 0;
          let cnt = 0;
          for (let y = oy; y < sh - 2; y += pitch) {
            s += Math.max(rowProf[y], rowProf[y - 1], rowProf[y + 1]);
            const my = y + Math.round(pitch * 0.5);
            if (my < sh - 1) s -= rowProf[my] * 0.85;
            cnt++;
          }
          if (cnt > 0 && s / cnt > bestOyS) {
            bestOyS = s / cnt;
            bestOy = oy;
          }
        }

        const maxC = Math.floor((sw - 2 - bestOx) / pitch);
        const maxR = Math.floor((sh - 2 - bestOy) / pitch);
        if (maxC < 5 || maxR < 5) continue;

        // 2. 計算格網中每個候選單格 (r,c) 的「四邊框線 vs 格內中心」對比值
        const cellScores = new Float32Array(maxR * maxC);
        const posVals = [];
        const sStep = Math.max(1, Math.floor(pitch / 4));
        const tightBorder = pitch <= 6;
        for (let r = 0; r < maxR; r++) {
          const y0 = bestOy + r * pitch;
          const y1 = y0 + pitch;
          const ym = y0 + (pitch >> 1);
          for (let c = 0; c < maxC; c++) {
            const x0 = bestOx + c * pitch;
            const x1 = x0 + pitch;
            const xm = x0 + (pitch >> 1);
            let vB = 0;
            let vM = 0;
            let hB = 0;
            let hM = 0;
            let vc = 0;
            let hc = 0;
            for (let dy = 1; dy < pitch; dy += sStep) {
              const yy = (y0 + dy) * sw;
              vB += tightBorder
                ? gx[yy + x0] + gx[yy + x1]
                : Math.max(gx[yy + x0], gx[yy + x0 + 1]) + Math.max(gx[yy + x1], gx[yy + x1 - 1]);
              vM += gx[yy + xm] * 2;
              vc++;
            }
            for (let dx = 1; dx < pitch; dx += sStep) {
              const xx = x0 + dx;
              hB += tightBorder
                ? gy[y0 * sw + xx] + gy[y1 * sw + xx]
                : Math.max(gy[y0 * sw + xx], gy[(y0 + 1) * sw + xx]) + Math.max(gy[y1 * sw + xx], gy[(y1 - 1) * sw + xx]);
              hM += gy[ym * sw + xx] * 2;
              hc++;
            }
            const vSc = (vB - vM * 0.9) / Math.max(1, vc * 2);
            const hSc = (hB - hM * 0.9) / Math.max(1, hc * 2);
            // 取水平與垂直邊框之較弱側加權：確保四條邊都真的是棋盤格線（杜絕半頻過切）
            const sc = Math.min(vSc, hSc) * 0.65 + (vSc + hSc) * 0.175;
            cellScores[r * maxC + c] = sc;
            if (sc > 1.5) posVals.push(sc);
          }
        }
        if (posVals.length < 25) continue;
        posVals.sort((a, b) => a - b);
        const p75 = posVals[Math.floor(posVals.length * 0.75)];
        const tau = Math.max(2.2, p75 * 0.42);

        // 3. 2D Kadane 最大子矩形：自動框出任意尺寸 (5×5～120×120) 的連續棋盤矩形！
        let rectBest = { sum: 0, c0: 0, c1: 0, r0: 0, r1: 0 };
        const colSum = new Float32Array(maxC);
        for (let r0 = 0; r0 < maxR; r0++) {
          colSum.fill(0);
          for (let r1 = r0; r1 < Math.min(maxR, r0 + 120); r1++) {
            const rowBase = r1 * maxC;
            for (let c = 0; c < maxC; c++) colSum[c] += cellScores[rowBase + c] - tau;
            if (r1 - r0 + 1 < 5) continue;
            // 1D Kadane along columns with width <= 120
            let cur = 0;
            let startC = 0;
            for (let c = 0; c < maxC; c++) {
              if (cur <= 0) {
                cur = colSum[c];
                startC = c;
              } else {
                cur += colSum[c];
              }
              const wCols = c - startC + 1;
              if (wCols >= 5 && wCols <= 120 && cur > rectBest.sum) {
                rectBest = { sum: cur, c0: startC, c1: c, r0, r1 };
              }
            }
          }
        }

        if (rectBest.sum <= 0) continue;
        const cols = rectBest.c1 - rectBest.c0 + 1;
        const rows = rectBest.r1 - rectBest.r0 + 1;
        // 計算該矩形內平均單格對比與格數規模，並防 2 倍諧波
        let avgCell = 0;
        let goodCells = 0;
        for (let r = rectBest.r0; r <= rectBest.r1; r++) {
          for (let c = rectBest.c0; c <= rectBest.c1; c++) {
            const v = cellScores[r * maxC + c];
            avgCell += v;
            if (v > tau * 0.7) goodCells++;
          }
        }
        const totalCells = cols * rows;
        avgCell /= totalCells;
        const fillRatio = goodCells / totalCells;
        if (fillRatio < 0.65) continue;

        // 以實際棋盤像素面積（而非格數）作為規模權重，避免 0.5× 過切假格因格數較多而勝出！
        const pixelArea = cols * pitch * (rows * pitch);
        const totalScore = avgCell * fillRatio * Math.pow(pixelArea, 0.22);
        if (totalScore > best.score) {
          best = {
            score: totalScore,
            x0: bestOx + rectBest.c0 * pitch,
            y0: bestOy + rectBest.r0 * pitch,
            cols,
            rows,
            pitch
          };
        }
      }

      if (best.score <= -1e8) {
        UI.setCapStatus("全畫面未偵測到明顯方格棋盤，請開啟大視窗手動拉紅框後按「📐 依紅框算格數」", "#fbbf24");
        return;
      }

      // 進入 1:1 原始解析度「亞像素格距＋3D斜角有號鎖縫＋開空邊緣補齊」精修階段，徹底消除長距離累積錯位與開空邊緣截斷！
      const prevColsSaved = this.cols;
      const prevRowsSaved = this.rows;
      const prevMinesSaved = this.mines;
      const roughX = best.x0 * step;
      const roughY = best.y0 * step;
      const roughW = best.pitch * best.cols * step;
      const roughH = best.pitch * best.rows * step;
      const subRef = this.refineSubPixelBoard(frame, roughX, roughY, roughW, roughH, best.pitch * step, false);

      let finalCols = best.cols;
      let finalRows = best.rows;
      let finalPitch = best.pitch * step;
      let fitPct = 0;

      if (subRef) {
        this.setRoiPixels(subRef.x, subRef.y, subRef.w, subRef.h);
        finalCols = subRef.cols;
        finalRows = subRef.rows;
        finalPitch = (subRef.pitchX + subRef.pitchY) * 0.5;
        fitPct = subRef.fitPct;
        this.lastFitScore = fitPct;
      } else {
        this.setRoiPixels(roughX, roughY, Math.round(roughW), Math.round(roughH));
        const refined = this.detectDimsInRoi(true);
        if (refined) {
          finalCols = refined.cols;
          finalRows = refined.rows;
          finalPitch = refined.pitch;
        }
        this.snapRoiToGrid(true);
        fitPct = this.lastFitScore || 0;
      }

      this.cols = prevColsSaved;
      this.rows = prevRowsSaved;
      this.mines = prevMinesSaved;
      const statusMsg = this.applyDetectedDims(finalCols, finalRows, finalPitch, "亞像素自動辨識");
      this.refreshPreviewOnly();
      const fitTxt = fitPct > 0 ? `｜貼合度 ${fitPct}%` : "";
      UI.setCapStatus(`✅ ${statusMsg}${fitTxt}！`, fitPct >= 75 || fitPct === 0 ? "#4ade80" : "#fbbf24");
    },

    // =========================================================================
    // 1:1 亞像素梳狀濾波＋3D斜角有號鎖縫＋開空邊緣補齊精修器（解決縮放累積誤差／2~3px斜角誤鎖／開空邊界漏切）
    // =========================================================================
    refineSubPixelBoard(frame, roughX, roughY, roughW, roughH, pitchHint, lockDims = false) {
      const { vw, vh, ctx } = frame;
      const pHint = Util.clamp(pitchHint || Math.min(roughW / Math.max(5, this.cols), roughH / Math.max(5, this.rows)), 7.5, 100);
      const pad = lockDims ? Math.round(Util.clamp(pHint * 1.15, 28, 48)) : Math.round(Util.clamp(pHint * 14, 120, Math.max(vw, vh)));
      const px0 = Math.max(0, Math.floor(roughX - pad));
      const py0 = Math.max(0, Math.floor(roughY - pad));
      const px1 = Math.min(vw, Math.ceil(roughX + roughW + pad));
      const py1 = Math.min(vh, Math.ceil(roughY + roughH + pad));
      const pw = px1 - px0;
      const ph = py1 - py0;
      if (pw < 40 || ph < 40) return null;

      const data = ctx.getImageData(px0, py0, pw, ph).data;
      const gray = new Float32Array(pw * ph);
      for (let i = 0, j = 0; i < gray.length; i++, j += 4) {
        gray[i] = data[j] * 0.299 + data[j + 1] * 0.587 + data[j + 2] * 0.114;
      }

      const gx = new Float32Array(pw * ph);
      const gy = new Float32Array(pw * ph);
      for (let y = 1; y < ph - 1; y++) {
        const off = y * pw;
        for (let x = 1; x < pw - 1; x++) {
          const i = off + x;
          gx[i] = Math.min(64, Math.abs(gray[i] - gray[i - 1]));
          gy[i] = Math.min(64, Math.abs(gray[i] - gray[i - pw]));
        }
      }

      const rx0 = Util.clamp(roughX - px0, 2, pw - 4);
      const ry0 = Util.clamp(roughY - py0, 2, ph - 4);
      const rx1 = Util.clamp(roughX + roughW - px0, rx0 + 16, pw - 2);
      const ry1 = Util.clamp(roughY + roughH - py0, ry0 + 16, ph - 2);

      // 沿粗略核心區計算 1D 無號邊緣剖面與「暗→亮有號跳變剖面」（3D 磚塊真正接縫處呈唯一正峰值！）
      const colE = new Float32Array(pw);
      const colSigned = new Float32Array(pw);
      const yStep = Math.max(1, Math.floor((ry1 - ry0) / 140));
      let yCnt = 0;
      for (let y = Math.floor(ry0 + 2); y < Math.ceil(ry1 - 2); y += yStep) {
        const off = y * pw;
        yCnt++;
        for (let x = 2; x < pw - 2; x++) {
          const d = gx[off + x];
          if (d >= 6) colE[x] += d;
          colSigned[x] += gray[off + x + 1] - gray[off + x - 1];
        }
      }
      for (let x = 0; x < pw; x++) {
        colE[x] /= Math.max(1, yCnt);
        colSigned[x] /= Math.max(1, yCnt);
      }

      const rowE = new Float32Array(ph);
      const rowSigned = new Float32Array(ph);
      const xStep = Math.max(1, Math.floor((rx1 - rx0) / 140));
      let xCnt = 0;
      for (let x = Math.floor(rx0 + 2); x < Math.ceil(rx1 - 2); x += xStep) {
        xCnt++;
        for (let y = 2; y < ph - 2; y++) {
          const i = y * pw + x;
          const d = gy[i];
          if (d >= 6) rowE[y] += d;
          rowSigned[y] += gray[i + pw] - gray[i - pw];
        }
      }
      for (let y = 0; y < ph; y++) {
        rowE[y] /= Math.max(1, xCnt);
        rowSigned[y] /= Math.max(1, xCnt);
      }

      const sampleLin = (arr, pos, len) => {
        const p = Util.clamp(pos, 1, len - 2.001);
        const i0 = Math.floor(p);
        const f = p - i0;
        return arr[i0] * (1 - f) + arr[i0 + 1] * f;
      };

      const scoreComb = (edgeArr, len, span0, span1, p, phi) => {
        const kStart = Math.ceil((span0 - phi - 1) / p);
        const kEnd = Math.floor((span1 - phi + 1) / p);
        const nLines = kEnd - kStart + 1;
        if (nLines < 4) return -1e9;
        const vals = [];
        let lSum = 0;
        let mSum = 0;
        let mCnt = 0;
        const useWide = p >= 14;
        for (let k = kStart; k <= kEnd; k++) {
          const x = phi + k * p;
          let v = sampleLin(edgeArr, x, len);
          if (useWide) {
            v = Math.max(v, sampleLin(edgeArr, x - 0.6, len), sampleLin(edgeArr, x + 0.6, len));
          }
          vals.push(v);
          lSum += v;
          if (k < kEnd) {
            mSum += sampleLin(edgeArr, x + p * 0.5, len);
            mCnt++;
          }
        }
        vals.sort((a, b) => a - b);
        const p25 = vals[Math.floor(vals.length * 0.25)] || 0;
        return (lSum / nLines) * 0.45 + p25 * 0.55 - (mSum / Math.max(1, mCnt)) * 0.95;
      };

      const fitSubPixelAxis = (edgeArr, signedArr, len, span0, span1, hint) => {
        const candP = [];
        const lo = Math.max(7.5, hint * 0.86);
        const hi = Math.min(100, hint * 1.14);
        for (let p = lo; p <= hi; p += 0.25) candP.push(p);
        // 同步檢查 1/2 與 1/3 基頻，避免粗檢誤中諧波
        if (hint / 2 >= 7.5) {
          for (let p = Math.max(7.5, hint / 2 - 0.8); p <= hint / 2 + 0.8; p += 0.25) candP.push(p);
        }

        let best = { score: -1e9, p: hint, phi: span0 % hint };
        const pScores = [];
        for (const p of candP) {
          const phiStep = Math.max(0.45, p / 44);
          let bPhi = 0;
          let bSc = -1e9;
          for (let phi = 0; phi < p; phi += phiStep) {
            const sc = scoreComb(edgeArr, len, span0, span1, p, phi);
            if (sc > bSc) {
              bSc = sc;
              bPhi = phi;
            }
          }
          pScores.push({ p, phi: bPhi, score: bSc });
        }

        // 對候選格距套用整數倍諧波抑制（若存在一半格距且對比度 >= 58%，優先選更細的真實格距）
        for (const item of pScores) {
          let pen = 1.0;
          for (let m = 2; m <= 5; m++) {
            const halfP = item.p / m;
            if (halfP < 7.5) break;
            const sub = pScores.find((q) => Math.abs(q.p - halfP) <= 0.35);
            if (sub && sub.score > item.score * 0.58 && sub.score > 1.2) {
              pen = 0.25;
              break;
            }
          }
          const adj = item.score * pen;
          if (adj > best.score) best = { score: adj, rawScore: item.score, p: item.p, phi: item.phi };
        }
        if (best.score <= -1e8) return null;

        // 精細亞像素掃描（0.04px 格距 × 0.15px 相位）
        let fineP = best.p;
        let finePhi = best.phi;
        let fineSc = scoreComb(edgeArr, len, span0, span1, fineP, finePhi);
        for (let dp = -0.36; dp <= 0.36; dp += 0.04) {
          const p = best.p + dp;
          if (p < 7.5) continue;
          for (let dphi = -0.75; dphi <= 0.75; dphi += 0.15) {
            const phi = ((best.phi + dphi) % p + p) % p;
            const sc = scoreComb(edgeArr, len, span0, span1, p, phi);
            if (sc > fineSc) {
              fineSc = sc;
              fineP = p;
              finePhi = phi;
            }
          }
        }

        // 3D 斜角「有號接縫鎖定」：在 ±min(3.5px, 0.22p) 內找 暗→亮 正跳變唯一峰值，消除 2~3px 斜角誤鎖！
        const maxShift = Math.min(3.5, fineP * 0.22);
        const kStart = Math.ceil((span0 - finePhi - 1) / fineP);
        const kEnd = Math.floor((span1 - finePhi + 1) / fineP);
        const nL = Math.max(1, kEnd - kStart + 1);
        let bestSigned = -1e9;
        let bestSignedDelta = 0;
        let bestEdgeAtSigned = 0;
        for (let d = -maxShift; d <= maxShift + 1e-6; d += 0.25) {
          let sSum = 0;
          let eSum = 0;
          for (let k = kStart; k <= kEnd; k++) {
            const x = finePhi + d + k * fineP;
            sSum += sampleLin(signedArr, x, len);
            eSum += sampleLin(edgeArr, x, len);
          }
          const sAvg = sSum / nL;
          const eAvg = eSum / nL;
          const combVal = sAvg * 1.1 + eAvg * 0.35;
          if (sAvg > 10 && combVal > bestSigned) {
            bestSigned = combVal;
            bestSignedDelta = d;
            bestEdgeAtSigned = sAvg;
          }
        }
        if (bestEdgeAtSigned > 10) {
          finePhi = ((finePhi + bestSignedDelta) % fineP + fineP) % fineP;
        }

        return { p: fineP, phi: finePhi, score: fineSc };
      };

      const fitX = fitSubPixelAxis(colE, colSigned, pw, rx0, rx1, pHint);
      const fitY = fitSubPixelAxis(rowE, rowSigned, ph, ry0, ry1, pHint);
      if (!fitX || !fitY) return null;

      // 正方形格網一致性檢查：若兩軸格距差距 > 5%，以分數較強側為基準重校另一軸
      let pitchX = fitX.p;
      let phiX = fitX.phi;
      let pitchY = fitY.p;
      let phiY = fitY.phi;
      if (Math.abs(pitchX - pitchY) / Math.max(pitchX, pitchY) > 0.05) {
        if (fitX.score >= fitY.score) {
          const refitY = fitSubPixelAxis(rowE, rowSigned, ph, ry0, ry1, pitchX);
          if (refitY && Math.abs(refitY.p - pitchX) / pitchX <= 0.08) {
            pitchY = refitY.p;
            phiY = refitY.phi;
          }
        } else {
          const refitX = fitSubPixelAxis(colE, colSigned, pw, rx0, rx1, pitchY);
          if (refitX && Math.abs(refitX.p - pitchY) / pitchY <= 0.08) {
            pitchX = refitX.p;
            phiX = refitX.phi;
          }
        }
      }

      // 定位粗框對應的格網起訖索引
      let c0 = Math.round((rx0 - phiX) / pitchX);
      let c1 = Math.round((rx1 - phiX) / pitchX) - 1;
      let r0 = Math.round((ry0 - phiY) / pitchY);
      let r1 = Math.round((ry1 - phiY) / pitchY) - 1;

      if (lockDims) {
        // 鎖定欄列數模式：精準貼齊最接近當前粗框之 (cols, rows) 格線
        c1 = c0 + this.cols - 1;
        r1 = r0 + this.rows - 1;
      } else {
        // 學習核心區棋盤格特徵（包含未開凸起格 與 已開空白0格 兩類底色＋邊緣強度），供外擴還原開空邊緣並剔除外框！
        const sampleCellStats = (r, c) => {
          const x0 = phiX + c * pitchX;
          const y0 = phiY + r * pitchY;
          const x1 = x0 + pitchX;
          const y1 = y0 + pitchY;
          if (x0 < 2 || y0 < 2 || x1 >= pw - 2 || y1 >= ph - 2) return null;

          // 四條格線邊緣強度
          const sStep = Math.max(1, Math.floor(Math.min(pitchX, pitchY) / 4));
          let eL = 0, eR = 0, eT = 0, eB = 0, vc = 0, hc = 0;
          const ix0 = Math.round(x0), ix1 = Math.round(x1), iy0 = Math.round(y0), iy1 = Math.round(y1);
          for (let dy = 2; dy < pitchY - 2; dy += sStep) {
            const yy = Math.round(y0 + dy) * pw;
            eL += Math.max(gx[yy + ix0 - 1], gx[yy + ix0], gx[yy + ix0 + 1]);
            eR += Math.max(gx[yy + ix1 - 1], gx[yy + ix1], gx[yy + ix1 + 1]);
            vc++;
          }
          for (let dx = 2; dx < pitchX - 2; dx += sStep) {
            const xx = Math.round(x0 + dx);
            eT += Math.max(gy[(iy0 - 1) * pw + xx], gy[iy0 * pw + xx], gy[(iy0 + 1) * pw + xx]);
            eB += Math.max(gy[(iy1 - 1) * pw + xx], gy[iy1 * pw + xx], gy[(iy1 + 1) * pw + xx]);
            hc++;
          }
          eL /= Math.max(1, vc); eR /= Math.max(1, vc);
          eT /= Math.max(1, hc); eB /= Math.max(1, hc);
          const edges = [eL, eR, eT, eB];
          const strongEdges = edges.filter((v) => v >= 3.2).length;
          const e4 = (eL + eR + eT + eB) * 0.25;

          // 格內四角背景平均 RGB（避開中央數字）
          let sr = 0, sg = 0, sb = 0;
          const pts = [[0.24, 0.24], [0.76, 0.24], [0.24, 0.76], [0.76, 0.76]];
          for (const [fx, fy] of pts) {
            const idx = (Math.round(y0 + pitchY * fy) * pw + Math.round(x0 + pitchX * fx)) * 4;
            sr += data[idx]; sg += data[idx + 1]; sb += data[idx + 2];
          }
          return { e4, strongEdges, r: sr * 0.25, g: sg * 0.25, b: sb * 0.25 };
        };

        const coreEdges = [];
        const coreColors = [];
        const rStride = Math.max(1, Math.floor((r1 - r0 + 1) / 10));
        const cStride = Math.max(1, Math.floor((c1 - c0 + 1) / 10));
        for (let r = r0; r <= r1; r += rStride) {
          for (let c = c0; c <= c1; c += cStride) {
            const st = sampleCellStats(r, c);
            if (!st) continue;
            coreEdges.push(st.e4);
            coreColors.push([st.r, st.g, st.b]);
          }
        }
        coreEdges.sort((a, b) => a - b);
        const coreEdgeMed = coreEdges.length ? coreEdges[Math.floor(coreEdges.length * 0.5)] : 12;

        // 取出核心區具代表性的背景色樣本（最多 18 個），容納淺色/深色與未開/已開底色
        const palette = [];
        for (const col of coreColors) {
          if (palette.every((p) => Math.hypot(p[0] - col[0], p[1] - col[1], p[2] - col[2]) > 14)) {
            palette.push(col);
            if (palette.length >= 18) break;
          }
        }

        const isBoardCell = (r, c) => {
          const st = sampleCellStats(r, c);
          if (!st) return false;
          let minDist = 999;
          for (const pc of palette) {
            const d = Math.hypot(pc[0] - st.r, pc[1] - st.g, pc[2] - st.b);
            if (d < minDist) minDist = d;
          }
          // 條件 1：具有明確 4 邊格線結構；條件 2：格內底色符合已知棋盤底色且至少 3 邊有真實格線（可完美救回開空 0 邊緣，同時拒絕無格線外框！）
          if (st.e4 >= Math.max(5.5, coreEdgeMed * 0.30) && st.strongEdges >= 3 && minDist < 90) return true;
          if (minDist < 28 && st.strongEdges >= 3 && st.e4 >= 3.2) return true;
          return false;
        };

        const colPass = (c) => {
          let pass = 0, tot = 0;
          const stepR = Math.max(1, Math.floor((r1 - r0 + 1) / 24));
          for (let r = r0; r <= r1; r += stepR) {
            tot++;
            if (isBoardCell(r, c)) pass++;
          }
          return pass / Math.max(1, tot);
        };
        const rowPass = (r) => {
          let pass = 0, tot = 0;
          const stepC = Math.max(1, Math.floor((c1 - c0 + 1) / 24));
          for (let c = c0; c <= c1; c += stepC) {
            tot++;
            if (isBoardCell(r, c)) pass++;
          }
          return pass / Math.max(1, tot);
        };

        // 向外補齊被大片開空 0 吃掉的邊緣欄/列（最多各擴 16 格），並剔除誤包進來的無格線外框
        for (let k = 0; k < 16; k++) {
          if (colPass(c0 - 1) >= 0.52) c0--; else break;
        }
        for (let k = 0; k < 16; k++) {
          if (colPass(c1 + 1) >= 0.52) c1++; else break;
        }
        for (let k = 0; k < 16; k++) {
          if (rowPass(r0 - 1) >= 0.52) r0--; else break;
        }
        for (let k = 0; k < 16; k++) {
          if (rowPass(r1 + 1) >= 0.52) r1++; else break;
        }
        while (c1 - c0 + 1 > 5 && colPass(c0) < 0.45) c0++;
        while (c1 - c0 + 1 > 5 && colPass(c1) < 0.45) c1--;
        while (r1 - r0 + 1 > 5 && rowPass(r0) < 0.45) r0++;
        while (r1 - r0 + 1 > 5 && rowPass(r1) < 0.45) r1--;
      }

      const finalCols = Util.clamp(c1 - c0 + 1, 5, 120);
      const finalRows = Util.clamp(r1 - r0 + 1, 5, 120);
      const finalX = px0 + phiX + c0 * pitchX;
      const finalY = py0 + phiY + r0 * pitchY;
      const finalW = finalCols * pitchX;
      const finalH = finalRows * pitchY;
      if (finalX < 0 || finalY < 0 || finalX + finalW > vw + 1 || finalY + finalH > vh + 1) return null;

      // 計算全盤真實貼合度 (0~100%)
      let goodSeams = 0;
      let totalSeams = 0;
      for (let k = 0; k <= finalCols; k++) {
        const x = phiX + (c0 + k) * pitchX;
        const lv = sampleLin(colE, x, pw);
        const mv = k < finalCols ? sampleLin(colE, x + pitchX * 0.5, pw) : 0;
        totalSeams++;
        if (lv > 2.5 && lv > mv * 1.12) goodSeams++;
      }
      for (let k = 0; k <= finalRows; k++) {
        const y = phiY + (r0 + k) * pitchY;
        const lv = sampleLin(rowE, y, ph);
        const mv = k < finalRows ? sampleLin(rowE, y + pitchY * 0.5, ph) : 0;
        totalSeams++;
        if (lv > 2.5 && lv > mv * 1.12) goodSeams++;
      }
      const fitPct = Math.round((goodSeams / Math.max(1, totalSeams)) * 100);

      return { x: finalX, y: finalY, w: finalW, h: finalH, cols: finalCols, rows: finalRows, pitchX, pitchY, fitPct };
    },

    // 週期性正方形網格全畫面自動偵測（依開關支援「自動辨識自訂格數」或「鎖定手動欄×列數」）
    autoDetectGrid() {
      if (this.autoDetectDims) {
        return this.autoDetectCustomBoard();
      }
      const frame = this.grabFrame();
      if (!frame) {
        UI.setCapStatus("尚未取得視訊畫面，請先分享外部視窗", "#fbbf24");
        return;
      }
      const { vw, vh, ctx } = frame;
      const fullData = ctx.getImageData(0, 0, vw, vh).data;
      const step = vw > 1100 ? 2 : 1;
      const sw = Math.floor(vw / step);
      const sh = Math.floor(vh / step);

      const gray = new Uint8Array(sw * sh);
      for (let y = 0; y < sh; y++) {
        const sy = y * step;
        for (let x = 0; x < sw; x++) {
          const idx = (sy * vw + x * step) * 4;
          gray[y * sw + x] = (fullData[idx] * 30 + fullData[idx + 1] * 59 + fullData[idx + 2] * 11) / 100;
        }
      }

      const gx = new Uint8Array(sw * sh);
      const gy = new Uint8Array(sw * sh);
      const colProf = new Float32Array(sw);
      const rowProf = new Float32Array(sh);

      for (let y = 1; y < sh - 1; y++) {
        const rowOff = y * sw;
        for (let x = 1; x < sw - 1; x++) {
          const i = rowOff + x;
          const dx = Math.min(60, Math.abs(gray[i] - gray[i - 1]));
          const dy = Math.min(60, Math.abs(gray[i] - gray[i - sw]));
          gx[i] = dx;
          gy[i] = dy;
          if (dx >= 10) colProf[x] += dx;
          if (dy >= 10) rowProf[y] += dy;
        }
      }

      const cols = this.cols;
      const rows = this.rows;
      const sMin = Math.max(6, Math.floor(Math.min(sw / cols, sh / rows) * 0.22));
      const sMax = Math.floor(Math.min((sw - 4) / cols, (sh - 4) / rows));
      if (sMax <= sMin) {
        UI.setCapStatus("畫面解析度與設定格數比例不符，請先確認欄×列數", "#fbbf24");
        return;
      }

      const pitchScores = [];
      for (let d = sMin; d <= sMax; d++) {
        let ax = 0;
        let ay = 0;
        for (let x = 2; x + d < sw - 2; x++) ax += colProf[x] * colProf[x + d];
        for (let y = 2; y + d < sh - 2; y++) ay += rowProf[y] * rowProf[y + d];
        const normX = ax / Math.max(1, sw - d);
        const normY = ay / Math.max(1, sh - d);
        pitchScores.push({ d, score: normX * normY });
      }
      pitchScores.sort((a, b) => b.score - a.score);

      const candidatePitches = new Set();
      for (let i = 0; i < Math.min(10, pitchScores.length); i++) {
        const d = pitchScores[i].d;
        candidatePitches.add(d);
        if (d > sMin * 2) candidatePitches.add(Math.round(d / 2));
      }
      const spanStep = Math.max(1, Math.floor((sMax - sMin) / 10));
      for (let d = sMin; d <= sMax; d += spanStep) candidatePitches.add(d);

      const eval2DGrid = (x0, y0, pitch) => {
        const bw = Math.round(pitch * cols);
        const bh = Math.round(pitch * rows);
        if (x0 < 1 || y0 < 1 || x0 + bw >= sw - 1 || y0 + bh >= sh - 1) return -1e9;

        let vLine = 0;
        let vMid = 0;
        let vCnt = 0;
        const yStep = Math.max(2, Math.floor(pitch / 3));
        for (let k = 0; k <= cols; k++) {
          const lx = x0 + Math.round(k * pitch);
          for (let y = y0 + 1; y < y0 + bh; y += yStep) {
            const i = y * sw + lx;
            vLine += Math.max(gx[i], gx[i - 1], gx[i + 1]);
            vCnt++;
          }
        }
        let vMidCnt = 0;
        for (let k = 0; k < cols; k++) {
          const mx = x0 + Math.round((k + 0.5) * pitch);
          for (let y = y0 + 1; y < y0 + bh; y += yStep) {
            vMid += gx[y * sw + mx];
            vMidCnt++;
          }
        }

        let hLine = 0;
        let hMid = 0;
        let hCnt = 0;
        const xStep = Math.max(2, Math.floor(pitch / 3));
        for (let k = 0; k <= rows; k++) {
          const ly = y0 + Math.round(k * pitch);
          for (let x = x0 + 1; x < x0 + bw; x += xStep) {
            const i = ly * sw + x;
            hLine += Math.max(gy[i], gy[i - sw], gy[i + sw]);
            hCnt++;
          }
        }
        let hMidCnt = 0;
        for (let k = 0; k < rows; k++) {
          const my = y0 + Math.round((k + 0.5) * pitch);
          for (let x = x0 + 1; x < x0 + bw; x += xStep) {
            hMid += gy[my * sw + x];
            hMidCnt++;
          }
        }

        const vContrast = vLine / Math.max(1, vCnt) - (vMid / Math.max(1, vMidCnt)) * 0.85;
        const hContrast = hLine / Math.max(1, hCnt) - (hMid / Math.max(1, hMidCnt)) * 0.85;
        return vContrast + hContrast;
      };

      let best = { score: -1e9, x0: Math.round(sw * 0.1), y0: Math.round(sh * 0.15), pitch: sMin };

      for (const pitch of candidatePitches) {
        const bw = Math.round(pitch * cols);
        const bh = Math.round(pitch * rows);
        if (bw >= sw - 2 || bh >= sh - 2) continue;

        const topX = [];
        for (let x0 = 1; x0 + bw < sw - 1; x0++) {
          let s = 0;
          for (let k = 0; k <= cols; k++) s += colProf[x0 + Math.round(k * pitch)];
          for (let k = 0; k < cols; k++) s -= colProf[x0 + Math.round((k + 0.5) * pitch)] * 0.6;
          if (topX.length < 3 || s > topX[topX.length - 1].s) {
            topX.push({ x0, s });
            topX.sort((a, b) => b.s - a.s);
            if (topX.length > 3) topX.pop();
          }
        }
        const topY = [];
        for (let y0 = 1; y0 + bh < sh - 1; y0++) {
          let s = 0;
          for (let k = 0; k <= rows; k++) s += rowProf[y0 + Math.round(k * pitch)];
          for (let k = 0; k < rows; k++) s -= rowProf[y0 + Math.round((k + 0.5) * pitch)] * 0.6;
          if (topY.length < 3 || s > topY[topY.length - 1].s) {
            topY.push({ y0, s });
            topY.sort((a, b) => b.s - a.s);
            if (topY.length > 3) topY.pop();
          }
        }

        for (const cx of topX) {
          for (const cy of topY) {
            const sc = eval2DGrid(cx.x0, cy.y0, pitch);
            if (sc > best.score) {
              best = { score: sc, x0: cx.x0, y0: cy.y0, pitch };
            }
          }
        }
      }

      this.setRoiPixels(
        best.x0 * step,
        best.y0 * step,
        Math.round(best.pitch * cols * step),
        Math.round(best.pitch * rows * step)
      );
      this.snapRoiToGrid(true);
      UI.setCapStatus(
        `已完成週期格網自動偵測（單格約 ${Math.round(best.pitch * step)}px）！若仍有 1~2px 偏差請按「🔍 放大對齊視窗」微調`,
        "#38bdf8"
      );
    },

    // 在目前紅框附近做 1:1 亞像素格線＋3D斜角有號鎖縫精準吸附
    snapRoiToGrid(silent = false) {
      const frame = this.grabFrame();
      if (!frame) {
        if (!silent) UI.setCapStatus("尚未取得視訊畫面，無法吸附對齊", "#fbbf24");
        return;
      }
      const p = this.getRoiPixels();
      const hint = Math.min(p.fw / Math.max(5, this.cols), p.fh / Math.max(5, this.rows));
      const subRef = this.refineSubPixelBoard(frame, p.fx, p.fy, p.fw, p.fh, hint, true);
      if (subRef) {
        this.lastFitScore = subRef.fitPct;
        this.setRoiPixels(subRef.x, subRef.y, subRef.w, subRef.h);
        if (!silent) {
          UI.setCapStatus(`✅ 已完成亞像素格線＋斜角鎖縫吸附（貼合度 ${subRef.fitPct}%）！`, subRef.fitPct >= 75 ? "#4ade80" : "#fbbf24");
        }
        return;
      }

      const { vw, vh, ctx } = frame;
      const pad = 16;
      const px0 = Math.max(0, p.x - pad);
      const py0 = Math.max(0, p.y - pad);
      const px1 = Math.min(vw, p.x + p.w + pad);
      const py1 = Math.min(vh, p.y + p.h + pad);
      const pw = px1 - px0;
      const ph = py1 - py0;
      if (pw < 32 || ph < 32) return;

      const data = ctx.getImageData(px0, py0, pw, ph).data;
      const gray = new Uint8Array(pw * ph);
      for (let i = 0, j = 0; i < gray.length; i++, j += 4) {
        gray[i] = (data[j] * 30 + data[j + 1] * 59 + data[j + 2] * 11) / 100;
      }
      const gx = new Uint8Array(pw * ph);
      const gy = new Uint8Array(pw * ph);
      for (let y = 1; y < ph - 1; y++) {
        const off = y * pw;
        for (let x = 1; x < pw - 1; x++) {
          const i = off + x;
          gx[i] = Math.min(60, Math.abs(gray[i] - gray[i - 1]));
          gy[i] = Math.min(60, Math.abs(gray[i] - gray[i - pw]));
        }
      }
      let curX = p.x - px0;
      let curY = p.y - py0;
      let curW = p.w;
      let curH = p.h;
      const cols = this.cols;
      const rows = this.rows;
      const scoreX = (rx, rw) => {
        if (rx < 1 || rx + rw >= pw - 1 || rw < cols * 6) return -1e9;
        const cw = rw / cols;
        const yStep = Math.max(2, Math.floor(curH / 48));
        let line = 0, mid = 0, lc = 0, mc = 0;
        for (let k = 0; k <= cols; k++) {
          const lx = Math.round(rx + k * cw);
          for (let y = Math.max(1, Math.round(curY)); y < Math.min(ph - 1, Math.round(curY + curH)); y += yStep) { line += gx[y * pw + lx]; lc++; }
        }
        for (let k = 0; k < cols; k++) {
          const mx = Math.round(rx + (k + 0.5) * cw);
          for (let y = Math.max(1, Math.round(curY)); y < Math.min(ph - 1, Math.round(curY + curH)); y += yStep) { mid += gx[y * pw + mx]; mc++; }
        }
        return line / Math.max(1, lc) - (mid / Math.max(1, mc)) * 0.7;
      };
      const scoreY = (ry, rh) => {
        if (ry < 1 || ry + rh >= ph - 1 || rh < rows * 6) return -1e9;
        const ch = rh / rows;
        const xStep = Math.max(2, Math.floor(curW / 48));
        let line = 0, mid = 0, lc = 0, mc = 0;
        for (let k = 0; k <= rows; k++) {
          const ly = Math.round(ry + k * ch);
          for (let x = Math.max(1, Math.round(curX)); x < Math.min(pw - 1, Math.round(curX + curW)); x += xStep) { line += gy[ly * pw + x]; lc++; }
        }
        for (let k = 0; k < rows; k++) {
          const my = Math.round(ry + (k + 0.5) * ch);
          for (let x = Math.max(1, Math.round(curX)); x < Math.min(pw - 1, Math.round(curX + curW)); x += xStep) { mid += gy[my * pw + x]; mc++; }
        }
        return line / Math.max(1, lc) - (mid / Math.max(1, mc)) * 0.7;
      };
      for (let round = 0; round < 2; round++) {
        let bestX = curX, bestSX = scoreX(curX, curW);
        for (let dx = -12; dx <= 12; dx++) { const sc = scoreX(curX + dx, curW); if (sc > bestSX) { bestSX = sc; bestX = curX + dx; } }
        curX = bestX;
        let bestW = curW, bestSW = scoreX(curX, curW);
        for (let dw = -12; dw <= 12; dw++) { const sc = scoreX(curX, curW + dw); if (sc > bestSW) { bestSW = sc; bestW = curW + dw; } }
        curW = bestW;
        let bestY = curY, bestSY = scoreY(curY, curH);
        for (let dy = -12; dy <= 12; dy++) { const sc = scoreY(curY + dy, curH); if (sc > bestSY) { bestSY = sc; bestY = curY + dy; } }
        curY = bestY;
        let bestH = curH, bestSH = scoreY(curY, curH);
        for (let dh = -12; dh <= 12; dh++) { const sc = scoreY(curY, curH + dh); if (sc > bestSH) { bestSH = sc; bestH = curH + dh; } }
        curH = bestH;
      }
      this.setRoiPixels(px0 + curX, py0 + curY, curW, curH);
      if (!silent) UI.setCapStatus("已完成框內 1px 格線吸附對齊！", "#4ade80");
    },

    rgbToHsv(r, g, b) {
      const rn = r / 255;
      const gn = g / 255;
      const bn = b / 255;
      const max = Math.max(rn, gn, bn);
      const min = Math.min(rn, gn, bn);
      const d = max - min;
      let h = 0;
      if (d > 1e-5) {
        if (max === rn) h = ((gn - bn) / d) % 6;
        else if (max === gn) h = (bn - rn) / d + 2;
        else h = (rn - gn) / d + 4;
        h *= 60;
        if (h < 0) h += 360;
      }
      const s = max > 1e-5 ? d / max : 0;
      return [h, s, max];
    },

    // 強化特徵提取：支援多尺寸 3D 斜角（1px~3px）、相對背景灰階對比（適配淺/深色主題的 0/7/8）與多風格色彩
    extractCellFeature(data, width, height, x0, y0, cw, ch) {
      const px = (x, y) => {
        const ix = Util.clamp(Math.floor(x), 0, width - 1);
        const iy = Util.clamp(Math.floor(y), 0, height - 1);
        const idx = (iy * width + ix) * 4;
        return [data[idx], data[idx + 1], data[idx + 2]];
      };
      const lumOf = (r, g, b) => r * 0.299 + g * 0.587 + b * 0.114;

      // 分軸計算垂直(上-下)與水平(左-右)斜角亮度差，防止 1~2px 偏移時鄰格單邊高光滲入把已開格誤判成未開 H
      const measureBevelAxes = (edgeOffset) => {
        let tSum = 0, bSum = 0, lSum = 0, rSum = 0;
        const pts = [0.18, 0.35, 0.52, 0.68];
        for (const t of pts) {
          const [r1, g1, b1] = px(x0 + cw * t, y0 + ch * edgeOffset);
          const [r2, g2, b2] = px(x0 + cw * edgeOffset, y0 + ch * t);
          const [r3, g3, b3] = px(x0 + cw * (1 - t), y0 + ch * (1 - edgeOffset));
          const [r4, g4, b4] = px(x0 + cw * (1 - edgeOffset), y0 + ch * (1 - t));
          tSum += lumOf(r1, g1, b1);
          lSum += lumOf(r2, g2, b2);
          bSum += lumOf(r3, g3, b3);
          rSum += lumOf(r4, g4, b4);
        }
        const v = (tSum - bSum) / pts.length;
        const h = (lSum - rSum) / pts.length;
        return { v, h, avg: (v + h) * 0.5 };
      };
      const bevelOuter = measureBevelAxes(0.06);
      const bevelInner = measureBevelAxes(0.11);
      const bevelV = Math.max(bevelOuter.v, bevelInner.v);
      const bevelH = Math.max(bevelOuter.h, bevelInner.h);
      const bevel = Math.max(bevelOuter.avg, bevelInner.avg);

      // 估計格內背景亮度（取格內四角中位數，避開中央數字筆畫）
      const bgCoords = [
        [0.22, 0.22],
        [0.78, 0.22],
        [0.22, 0.78],
        [0.78, 0.78]
      ];
      const bgLums = bgCoords
        .map(([fx, fy]) => {
          const [r, g, b] = px(x0 + cw * fx, y0 + ch * fy);
          return lumOf(r, g, b);
        })
        .sort((a, b) => a - b);
      const bgLum = (bgLums[1] + bgLums[2]) * 0.5;

      let redCnt = 0;
      let blueCnt = 0;
      let greenCnt = 0;
      let darkBlueCnt = 0;
      let maroonCnt = 0;
      let tealCnt = 0;
      let purpleCnt = 0;
      let blackCnt = 0;
      let neutralHighCnt = 0;
      let neutralMidCnt = 0;
      let pureWhiteCnt = 0;
      let pureBlackCnt = 0;
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumSat = 0;
      let sumLum = 0;
      let sumLum2 = 0;
      let total = 0;

      const xStart = x0 + cw * 0.2;
      const xEnd = x0 + cw * 0.8;
      const yStart = y0 + ch * 0.16;
      const yEnd = y0 + ch * 0.84;
      const stepX = Math.max(1, (xEnd - xStart) / 9);
      const stepY = Math.max(1, (yEnd - yStart) / 9);

      for (let y = yStart; y <= yEnd; y += stepY) {
        for (let x = xStart; x <= xEnd; x += stepX) {
          const [r, g, b] = px(x, y);
          const [h, s, v] = this.rgbToHsv(r, g, b);
          const lum = lumOf(r, g, b);
          const lumDiff = Math.abs(lum - bgLum);
          total++;
          sumR += r;
          sumG += g;
          sumB += b;
          sumSat += s;
          sumLum += lum;
          sumLum2 += lum * lum;
          if (r >= 240 && g >= 240 && b >= 240 && s < 0.12) pureWhiteCnt++;
          if (r <= 36 && g <= 36 && b <= 36) pureBlackCnt++;

          if ((h < 22 || h > 338) && s > 0.38 && v > 0.66) redCnt++;
          else if ((h < 24 || h > 336) && s > 0.34 && v >= 0.16 && v <= 0.66) maroonCnt++;
          else if (h >= 195 && h <= 258 && s > 0.36 && v > 0.66) blueCnt++;
          else if (h >= 200 && h <= 272 && s > 0.32 && v >= 0.16 && v <= 0.66) darkBlueCnt++;
          else if (h >= 273 && h <= 335 && s > 0.3 && v >= 0.16 && v <= 0.72) purpleCnt++;
          else if (h >= 78 && h <= 162 && s > 0.28 && v >= 0.2) greenCnt++;
          else if (h >= 163 && h <= 197 && s > 0.28 && v >= 0.22) tealCnt++;
          else {
            if (v < 0.24 && s < 0.38) blackCnt++;
            if (s < 0.28 && lumDiff >= 92) neutralHighCnt++;
            else if (s < 0.22 && lumDiff >= 24 && lumDiff < 92) neutralMidCnt++;
          }
        }
      }

      const t = Math.max(1, total);
      const rRed = redCnt / t;
      const rBlue = blueCnt / t;
      const rGreen = greenCnt / t;
      const rDarkBlue = darkBlueCnt / t;
      const rMaroon = maroonCnt / t;
      const rTeal = tealCnt / t;
      const rPurple = purpleCnt / t;
      const rBlack = blackCnt / t;
      const rNeutralHigh = neutralHighCnt / t;
      const rNeutralMid = neutralMidCnt / t;
      const meanR = sumR / t / 255;
      const meanG = sumG / t / 255;
      const meanB = sumB / t / 255;
      const avgSat = sumSat / t;
      const meanLum = sumLum / t;
      const lumStd = Math.sqrt(Math.max(0, sumLum2 / t - meanLum * meanLum));
      const cursorLike = pureWhiteCnt / t >= 0.035 && pureBlackCnt / t >= 0.025 && rRed < 0.03 && bgLum < 236;

      return {
        bevel,
        bevelV,
        bevelH,
        bgLum,
        lumStd,
        cursorLike,
        rRed,
        rBlue,
        rGreen,
        rDarkBlue,
        rMaroon,
        rTeal,
        rPurple,
        rBlack,
        rNeutralHigh,
        rNeutralMid,
        vec: [
          bevel / 120,
          meanR,
          meanG,
          meanB,
          avgSat * 2,
          lumStd / 64,
          rBlue * 3,
          rGreen * 3,
          rRed * 3,
          rDarkBlue * 3,
          rMaroon * 3,
          rTeal * 3,
          rPurple * 3,
          rBlack * 3,
          rNeutralHigh * 3,
          rNeutralMid * 2.5
        ]
      };
    },

    classifyTile(data, width, x0, y0, cw, ch, heightOverride) {
      const height = heightOverride || Math.max(1, Math.floor(data.length / 4 / width));
      const f = this.extractCellFeature(data, width, height, x0, y0, cw, ch);
      if (this.mouseShield && f.cursorLike) return "C";

      // 優先比對使用者點擊學習過的色樣向量
      const profKeys = Object.keys(this.colorProfiles || {});
      if (profKeys.length > 0) {
        let bestLbl = null;
        let bestDist = Infinity;
        for (const lbl of profKeys) {
          const pv = this.colorProfiles[lbl];
          if (!Array.isArray(pv) || pv.length !== f.vec.length) continue;
          let d2 = 0;
          for (let i = 0; i < pv.length; i++) {
            const diff = f.vec[i] - pv[i];
            d2 += diff * diff;
          }
          const dist = Math.sqrt(d2);
          if (dist < bestDist) {
            bestDist = dist;
            bestLbl = lbl;
          }
        }
        if (bestLbl !== null && bestDist < 0.38) {
          return bestLbl === "H" || bestLbl === "F" ? bestLbl : Number(bestLbl);
        }
      }

      // 雙軸 3D 凸起判斷：先檢查明確非紅數字色（1/2/4/5/6/7），杜絕鄰格單邊高光滲入誤判未開 H
      const isRaised = f.bevel > 18 && Math.min(f.bevelV, f.bevelH) > 8;
      const nonRedBest = [
        { num: 1, score: f.rBlue },
        { num: 2, score: f.rGreen },
        { num: 4, score: f.rDarkBlue },
        { num: 5, score: f.rMaroon },
        { num: 6, score: f.rTeal },
        { num: 7, score: f.rPurple }
      ].sort((a, b) => b.score - a.score)[0];
      if (nonRedBest.score > 0.055 && !(isRaised && f.rRed > 0.035)) {
        return nonRedBest.num;
      }
      if (isRaised) {
        if (f.rRed > 0.035 && (f.rBlack > 0.012 || f.rRed > 0.065)) return "F";
        return "H";
      }

      // 扁平主題備援：同時有紅旗面與黑旗桿者判為旗子 F（避免誤判為 3）
      if (f.rRed > 0.035 && f.rBlack > 0.025) return "F";

      // 彩色數字 1~6 與紫色系 7（取占比最高且達門檻的色系，減少反鋸齒邊緣色干擾）
      const colorCandidates = [
        { num: 1, score: f.rBlue },
        { num: 2, score: f.rGreen },
        { num: 3, score: f.rRed },
        { num: 4, score: f.rDarkBlue },
        { num: 5, score: f.rMaroon },
        { num: 6, score: f.rTeal },
        { num: 7, score: f.rPurple }
      ];
      colorCandidates.sort((a, b) => b.score - a.score);
      if (colorCandidates[0].score > 0.04) {
        return colorCandidates[0].num;
      }

      // 中性色數字 7 / 8（以相對格內背景亮度差判定，同時相容淺色與深色主題）
      if (f.rNeutralHigh > 0.055 || (f.rBlack > 0.06 && f.bgLum > 110)) return 7;
      if (f.rNeutralMid > 0.075 && f.lumStd > 10) return 8;
      return 0;
    },

    learnCell(r, c, label) {
      const frame = this.grabFrame();
      if (!frame) return;
      const p = this.getRoiPixels();
      const cw = p.w / this.cols;
      const ch = p.h / this.rows;
      const img = frame.ctx.getImageData(p.x, p.y, p.w, p.h);
      const feat = this.extractCellFeature(img.data, p.w, p.h, c * cw, r * ch, cw, ch);
      const key = String(label);
      const prev = this.colorProfiles[key];
      if (Array.isArray(prev) && prev.length === feat.vec.length) {
        this.colorProfiles[key] = prev.map((v, i) => v * 0.55 + feat.vec[i] * 0.45);
      } else {
        this.colorProfiles[key] = feat.vec;
      }
      Util.saveJson(STORAGE_PROFILES, this.colorProfiles);
      this.refreshPreviewOnly();
      UI.setCapStatus(`已學習 (${r + 1},${c + 1}) = ${key}（累計已學習 ${Object.keys(this.colorProfiles).length} 種色樣）`, "#4ade80");
    },

    resetColorProfiles() {
      this.colorProfiles = {};
      Util.saveJson(STORAGE_PROFILES, this.colorProfiles);
      this.refreshPreviewOnly();
      UI.setCapStatus("已重設所有自訂色樣學習紀錄，恢復預設 HSV 辨識", "#fbbf24");
    },

    extractGridFromFrame() {
      const frame = this.grabFrame();
      if (!frame) return null;
      const p = this.getRoiPixels();
      const ox = p.fx - p.x;
      const oy = p.fy - p.y;
      const cw = p.fw / this.cols;
      const ch = p.fh / this.rows;
      const img = frame.ctx.getImageData(p.x, p.y, p.w, p.h);
      const grid = [];

      for (let r = 0; r < this.rows; r++) {
        const row = [];
        for (let c = 0; c < this.cols; c++) {
          row.push(this.classifyTile(img.data, p.w, ox + c * cw, oy + r * ch, cw, ch, p.h));
        }
        grid.push(row);
      }
      return grid;
    },

    refreshPreviewOnly() {
      const grid = this.extractGridFromFrame();
      if (grid) {
        this.lastGrid = grid;
        const anoms = JSMBridge.computeLocalAnomalies(grid);
        this.lastAnomalies = new Set(anoms.map((a) => `${a.r},${a.c}`));
      }
      this.drawAllPreviews();
    },

    healMouseInterference(rawGrid, force = false) {
      const rows = rawGrid.length;
      const cols = rawGrid[0].length;
      const grid = rawGrid.map((r) => r.slice());
      let healed = 0;

      const prev =
        this.stableValidGrid &&
        this.stableValidGrid.length === rows &&
        this.stableValidGrid[0].length === cols
          ? this.stableValidGrid
          : null;

      let isReset = false;
      if (prev) {
        let prevRev = 0, reverted = 0, curRev = 0;
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            if (typeof prev[r][c] === "number") {
              prevRev++;
              if (grid[r][c] === "H") reverted++;
            }
            if (typeof grid[r][c] === "number") curRev++;
          }
        }
        if (
          prevRev > 0 &&
          (
            (curRev === 0 && reverted === prevRev) ||
            (reverted >= 2 && reverted / prevRev > 0.55) ||
            (reverted >= 6 && reverted / prevRev > 0.45) ||
            (prevRev <= 2 && reverted === prevRev && curRev > 0)
          )
        ) {
          if (force || ++this.pendingResetCount >= 2) {
            isReset = true;
            this.stableValidGrid = null;
            this.pendingGrid = null;
            this.pendingResetCount = 0;
          } else {
            return { grid: prev.map((r) => r.slice()), healed: reverted };
          }
        } else {
          this.pendingResetCount = 0;
        }
      }

      const refPrev = isReset ? null : prev;

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          if (grid[r][c] === "C") {
            grid[r][c] = refPrev ? refPrev[r][c] : "H";
            healed++;
          }
        }
      }

      if (force) {
        this.pendingGrid = null;
        return { grid, healed };
      }

      if (refPrev) {
        let revConflict = 0;
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            if (typeof refPrev[r][c] === "number" && grid[r][c] !== refPrev[r][c]) revConflict++;
          }
        }
        if (revConflict > 0 && revConflict <= 18) {
          for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
              if (typeof refPrev[r][c] === "number" && grid[r][c] !== refPrev[r][c]) {
                grid[r][c] = refPrev[r][c];
                healed++;
              }
            }
          }
        }
      }

      const fakeZeros = [];
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          if (grid[r][c] !== 0) continue;
          if (refPrev && refPrev[r][c] === 0) continue;
          let adjH = 0, adjF = 0, adjRev = 0;
          for (let dr = -1; dr <= 1; dr++) {
            for (let dc = -1; dc <= 1; dc++) {
              if (!dr && !dc) continue;
              const nr = r + dr, nc = c + dc;
              if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
              const nv = grid[nr][nc];
              if (nv === "H") adjH++;
              else if (nv === "F") adjF++;
              else if (typeof nv === "number") adjRev++;
            }
          }
          if ((adjRev === 0 && (adjH >= 2 || adjF >= 1)) || (adjRev <= 1 && adjH >= 3)) fakeZeros.push([r, c]);
        }
      }
      for (const [r, c] of fakeZeros) {
        grid[r][c] = refPrev ? refPrev[r][c] : "H";
        healed++;
      }

      if (!force && refPrev && this.autoSync) {
        const pGrid =
          this.pendingGrid && this.pendingGrid.length === rows && this.pendingGrid[0].length === cols
            ? this.pendingGrid
            : null;
        const nextPending = grid.map((r) => r.slice());
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            if (grid[r][c] !== refPrev[r][c]) {
              if (!pGrid || pGrid[r][c] !== grid[r][c]) {
                grid[r][c] = refPrev[r][c];
                healed++;
              }
            }
          }
        }
        this.pendingGrid = nextPending;
      } else {
        this.pendingGrid = null;
      }

      return { grid, healed };
    },

    async captureAndSync(force = false) {
      const rawGrid = this.extractGridFromFrame();
      if (!rawGrid) {
        if (force) UI.setCapStatus("無法讀取外部影像幀", "#f87171");
        return;
      }
      let grid = rawGrid;
      let healed = 0;
      if (this.mouseShield) {
        const hRes = this.healMouseInterference(rawGrid, force);
        grid = hRes.grid;
        healed = hRes.healed;
      } else {
        for (let r = 0; r < grid.length; r++) {
          for (let c = 0; c < grid[0].length; c++) if (grid[r][c] === "C") grid[r][c] = "H";
        }
      }
      this.lastGrid = grid;
      const anoms = JSMBridge.computeLocalAnomalies(grid);
      this.lastAnomalies = new Set(anoms.map((a) => `${a.r},${a.c}`));
      this.drawAllPreviews();

      const sig = grid.map((r) => r.join("")).join("|");
      if (!force && sig === this.lastStableSig) {
        if (healed > 0) UI.setCapStatus(`[${Util.nowTag()}] 🛡 已自動過濾滑鼠干擾（${healed} 格），盤面穩定保持`, "#fbbf24");
        return;
      }

      if (this.mirrorOnly) {
        const prevBoard = LiveAdvisor.externalBoard;
        const prevRes = LiveAdvisor.lastResult;
        const mRes = await LiveAdvisor.ingestExternalGrid(grid, this.mines, { tolerant: this.tolerant });
        if (!mRes.ok && this.mouseShield && !force && prevBoard && prevRes && prevRes.valid && this.invalidStreak < 14) {
          this.invalidStreak++;
          LiveAdvisor.externalBoard = prevBoard;
          LiveAdvisor.lastResult = prevRes;
          UI.renderAdvisor(prevRes);
          UI.setCapStatus(`[${Util.nowTag()}] 🛡 已攔截滑鼠／按壓干擾，保持原合法投影`, "#fbbf24");
          return;
        }
        if (mRes.ok) {
          this.invalidStreak = 0;
          this.stableValidGrid = grid.map((r) => r.slice());
          this.lastStableSig = sig;
        }
        const hNote = healed > 0 ? `（🛡 濾除滑鼠 ${healed} 格）` : "";
        UI.setCapStatus(
          `[${Util.nowTag()}] 獨立盤面已更新：${mRes.message}${hNote}`,
          mRes.ok ? (mRes.anomalies > 0 || healed > 0 ? "#fbbf24" : "#4ade80") : "#f87171"
        );
        return;
      }

      const res = await JSMBridge.syncGridToAnalyser(grid, this.mines, { tolerant: this.tolerant });
      if (res.ok) {
        this.invalidStreak = 0;
        this.stableValidGrid = grid.map((r) => r.slice());
        this.lastStableSig = sig;
      }
      LiveAdvisor.clearExternalBoard();
      LiveAdvisor.analyze(true);
      UI.setCapStatus(
        `[${Util.nowTag()}] ${res.message}`,
        res.ok ? (res.anomalies > 0 ? "#fbbf24" : "#4ade80") : "#f87171"
      );
    },

    drawCanvas(canvas, isModal = false) {
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      const cw = canvas.width;
      const ch = canvas.height;
      ctx.fillStyle = "#0b1120";
      ctx.fillRect(0, 0, cw, ch);

      const src = this.getMediaSource();
      if (!src) {
        ctx.fillStyle = "#64748b";
        ctx.font = `${isModal ? 16 : 12}px sans-serif`;
        ctx.textAlign = "center";
        ctx.fillText("尚未分享畫面（請點「📡 開始分享螢幕」或 Ctrl+V 貼上截圖）", cw / 2, ch / 2);
        return;
      }
      const vw = src.w;
      const vh = src.h;

      const useZoom = isModal && this.zoomRoi;
      let rx = 0;
      let ry = 0;
      let rw = cw;
      let rh = ch;

      if (useZoom) {
        const p = this.getRoiPixels();
        const padX = Math.round(p.w * 0.04);
        const padY = Math.round(p.h * 0.04);
        const sx = Math.max(0, p.x - padX);
        const sy = Math.max(0, p.y - padY);
        const sw = Math.min(vw - sx, p.w + padX * 2);
        const sh = Math.min(vh - sy, p.h + padY * 2);
        ctx.drawImage(src.el, sx, sy, sw, sh, 0, 0, cw, ch);
        rx = ((p.x - sx) / sw) * cw;
        ry = ((p.y - sy) / sh) * ch;
        rw = (p.w / sw) * cw;
        rh = (p.h / sh) * ch;
      } else {
        ctx.drawImage(src.el, 0, 0, cw, ch);
        rx = this.roi.x * cw;
        ry = this.roi.y * ch;
        rw = this.roi.w * cw;
        rh = this.roi.h * ch;
      }

      ctx.strokeStyle = isModal ? "rgba(56, 189, 248, 0.72)" : "rgba(56, 189, 248, 0.45)";
      ctx.lineWidth = isModal ? 1 : 0.7;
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

      if (this.showLabels && this.lastGrid && this.lastGrid.length === this.rows && this.lastGrid[0].length === this.cols) {
        const cellW = rw / this.cols;
        const cellH = rh / this.rows;
        const fontSize = Math.max(9, Math.min(18, Math.floor(Math.min(cellW, cellH) * 0.56)));
        ctx.font = `700 ${fontSize}px ui-monospace, monospace`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";

        const colorMap = {
          0: "#94a3b8",
          1: "#60a5fa",
          2: "#4ade80",
          3: "#f87171",
          4: "#818cf8",
          5: "#fb7185",
          6: "#2dd4bf",
          7: "#e2e8f0",
          8: "#cbd5e1",
          F: "#fb923c"
        };

        for (let r = 0; r < this.rows; r++) {
          for (let c = 0; c < this.cols; c++) {
            const v = this.lastGrid[r][c];
            const cx = rx + c * cellW;
            const cy = ry + r * cellH;
            const key = `${r},${c}`;
            const isAnom = this.lastAnomalies.has(key);
            const isSel = this.selectedCell && this.selectedCell.r === r && this.selectedCell.c === c;

            if (isAnom) {
              ctx.fillStyle = "rgba(239, 68, 68, 0.35)";
              ctx.fillRect(cx, cy, cellW, cellH);
              ctx.strokeStyle = "#ef4444";
              ctx.lineWidth = 1.6;
              ctx.strokeRect(cx + 0.8, cy + 0.8, cellW - 1.6, cellH - 1.6);
            }
            if (isSel) {
              ctx.strokeStyle = "#facc15";
              ctx.lineWidth = 2.4;
              ctx.strokeRect(cx + 1, cy + 1, cellW - 2, cellH - 2);
            }
            if (v !== "H" && (isModal || cellW >= 11)) {
              const txt = v === "F" ? "F" : String(v);
              ctx.fillStyle = "rgba(2, 6, 23, 0.72)";
              ctx.fillRect(cx + cellW * 0.18, cy + cellH * 0.18, cellW * 0.64, cellH * 0.64);
              ctx.fillStyle = colorMap[v] || "#ffffff";
              ctx.fillText(txt, cx + cellW / 2, cy + cellH / 2 + 0.5);
            }
          }
        }
      }

      ctx.strokeStyle = "#f43f5e";
      ctx.lineWidth = isModal ? 2.5 : 2;
      ctx.strokeRect(rx, ry, rw, rh);

      if (!useZoom) {
        const hs = isModal ? 7 : 4;
        const handles = [
          [rx, ry], [rx + rw / 2, ry], [rx + rw, ry],
          [rx, ry + rh / 2], [rx + rw, ry + rh / 2],
          [rx, ry + rh], [rx + rw / 2, ry + rh], [rx + rw, ry + rh]
        ];
        ctx.fillStyle = "#facc15";
        ctx.strokeStyle = "#0f172a";
        ctx.lineWidth = 1.2;
        for (const [hx, hy] of handles) {
          ctx.fillRect(hx - hs, hy - hs, hs * 2, hs * 2);
          ctx.strokeRect(hx - hs, hy - hs, hs * 2, hs * 2);
        }
      }
    },

    drawAllPreviews() {
      this.drawCanvas(document.getElementById("jsm-cap-preview"), false);
      if (this.modalOpen) {
        this.drawCanvas(document.getElementById("jsm-cap-modal-canvas"), true);
      }
    },

    drawPreviewOnce() {
      this.drawAllPreviews();
    },

    drawPreviewLoop() {
      if (isDestroyed || !this.stream) return;
      this.drawAllPreviews();
      requestAnimationFrame(() => {
        if (!isDestroyed && this.stream) setTimeout(() => this.drawPreviewLoop(), 250);
      });
    },

    attachCanvasInteraction(canvas, isModal) {
      if (!canvas) return;
      const getRel = (ev) => {
        const rect = canvas.getBoundingClientRect();
        return {
          x: Util.clamp((ev.clientX - rect.left) / rect.width, 0, 1),
          y: Util.clamp((ev.clientY - rect.top) / rect.height, 0, 1)
        };
      };

      const hitTest = (p) => {
        const r = this.roi;
        const tol = isModal ? 0.018 : 0.032;
        const nearL = Math.abs(p.x - r.x) < tol;
        const nearR = Math.abs(p.x - (r.x + r.w)) < tol;
        const nearT = Math.abs(p.y - r.y) < tol;
        const nearB = Math.abs(p.y - (r.y + r.h)) < tol;
        const inX = p.x >= r.x - tol && p.x <= r.x + r.w + tol;
        const inY = p.y >= r.y - tol && p.y <= r.y + r.h + tol;

        if (nearL && nearT) return "nw";
        if (nearR && nearT) return "ne";
        if (nearL && nearB) return "sw";
        if (nearR && nearB) return "se";
        if (nearT && inX) return "n";
        if (nearB && inX) return "s";
        if (nearL && inY) return "w";
        if (nearR && inY) return "e";
        if (p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h) return "move";
        return "new";
      };

      canvas.addEventListener("mousedown", (ev) => {
        const p = getRel(ev);

        if (isModal && (this.pickCellMode || this.zoomRoi || ev.altKey)) {
          let cellCol = -1;
          let cellRow = -1;
          if (this.zoomRoi) {
            const px = this.getRoiPixels();
            const padX = Math.round(px.w * 0.04);
            const padY = Math.round(px.h * 0.04);
            const sx = Math.max(0, px.x - padX);
            const sy = Math.max(0, px.y - padY);
            const sw = Math.min(px.vw - sx, px.w + padX * 2);
            const sh = Math.min(px.vh - sy, px.h + padY * 2);
            const vx = sx + p.x * sw;
            const vy = sy + p.y * sh;
            cellCol = Math.floor(((vx - px.x) / px.w) * this.cols);
            cellRow = Math.floor(((vy - px.y) / px.h) * this.rows);
          } else {
            cellCol = Math.floor(((p.x - this.roi.x) / this.roi.w) * this.cols);
            cellRow = Math.floor(((p.y - this.roi.y) / this.roi.h) * this.rows);
          }
          if (cellRow >= 0 && cellRow < this.rows && cellCol >= 0 && cellCol < this.cols) {
            this.selectedCell = { r: cellRow, c: cellCol };
            const curV = this.lastGrid && this.lastGrid[cellRow] ? this.lastGrid[cellRow][cellCol] : "?";
            UI.setModalCellInfo(
              `已選取第 ${cellRow + 1} 列、第 ${cellCol + 1} 欄（目前辨識：${curV}）— 請按下方按鈕或鍵盤 0~8 / F / H 學習正確值`
            );
            this.drawAllPreviews();
          }
          return;
        }

        const mode = hitTest(p);
        this.dragState = {
          mode,
          start: p,
          orig: { ...this.roi },
          canvas
        };
      });

      canvas.addEventListener("mousemove", (ev) => {
        if (this.dragState) return;
        if (isModal && (this.pickCellMode || this.zoomRoi)) {
          canvas.style.cursor = "pointer";
          return;
        }
        const m = hitTest(getRel(ev));
        const curMap = {
          nw: "nwse-resize", se: "nwse-resize",
          ne: "nesw-resize", sw: "nesw-resize",
          n: "ns-resize", s: "ns-resize",
          w: "ew-resize", e: "ew-resize",
          move: "move", new: "crosshair"
        };
        canvas.style.cursor = curMap[m] || "crosshair";
      });

      window.addEventListener(
        "mousemove",
        (ev) => {
          if (!this.dragState || this.dragState.canvas !== canvas) return;
          const p = getRel(ev);
          const { mode, start, orig } = this.dragState;
          const dx = p.x - start.x;
          const dy = p.y - start.y;
          let x1 = orig.x;
          let y1 = orig.y;
          let x2 = orig.x + orig.w;
          let y2 = orig.y + orig.h;

          if (mode === "new") {
            x1 = Math.min(start.x, p.x);
            y1 = Math.min(start.y, p.y);
            x2 = Math.max(start.x, p.x);
            y2 = Math.max(start.y, p.y);
          } else if (mode === "move") {
            const nx = Util.clamp(orig.x + dx, 0, 1 - orig.w);
            const ny = Util.clamp(orig.y + dy, 0, 1 - orig.h);
            x1 = nx;
            y1 = ny;
            x2 = nx + orig.w;
            y2 = ny + orig.h;
          } else {
            if (mode.includes("w")) x1 = Util.clamp(orig.x + dx, 0, x2 - 0.03);
            if (mode.includes("e")) x2 = Util.clamp(orig.x + orig.w + dx, x1 + 0.03, 1);
            if (mode.includes("n")) y1 = Util.clamp(orig.y + dy, 0, y2 - 0.03);
            if (mode.includes("s")) y2 = Util.clamp(orig.y + orig.h + dy, y1 + 0.03, 1);
          }

          this.roi = {
            x: x1,
            y: y1,
            w: Math.max(0.03, x2 - x1),
            h: Math.max(0.03, y2 - y1)
          };
          UI.syncRoiInputs();
          this.drawAllPreviews();
        },
        listenerOpts
      );

      window.addEventListener(
        "mouseup",
        () => {
          if (!this.dragState || this.dragState.canvas !== canvas) return;
          this.dragState = null;
          Util.saveJson(STORAGE_CALIB, this.roi);
          this.refreshPreviewOnly();
        },
        listenerOpts
      );
    }
  };

  // ==========================================================================
  // 4.5 即時策略顧問：獨立顯示盤面 ＋ 雙模式 2步前瞻 Top-10 推薦 ＋ 即時效率/勝率/剩餘組合數
  // ==========================================================================
  const LiveAdvisor = {
    mode: "winrate", // "winrate" | "efficiency" | "speed"
    autoTrack: true,
    early5050: true, // 偵測到孤立／必然 50/50 時優先排入 #1 並顯示省時提醒（先賭不影響總勝率但省大量時間）
    externalBoard: null,
    externalInfo: null,
    lastSig: "",
    lastResult: null,
    hoverRank: -1,
    selectedCell: null,
    mirrorZoom: 0, // 0 = 自動適應分析視窗大小；>0 = 手動單格像素 (14~56px)
    mirrorGeom: null,
    pollTimer: null,
    busy: false,
    step0PaintSeq: 0,

    formatBigIntSci(val) {
      if (val === null || val === undefined) return "--";
      let bi;
      try {
        bi = typeof val === "bigint" ? val : BigInt(val);
      } catch (_) {
        return String(val);
      }
      if (bi <= 0n) return "0";
      if (bi < 1000000n) return bi.toLocaleString();
      const s = bi.toString();
      const exp = s.length - 1;
      const lead = `${s[0]}.${s.slice(1, 3)}`;
      const supMap = { "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹" };
      const expSup = String(exp).split("").map((ch) => supMap[ch] || ch).join("");
      return `${lead}×10${expSup}`;
    },

    clearExternalBoard() {
      this.externalBoard = null;
      this.externalInfo = null;
      this.lastSig = "";
    },

    async ingestExternalGrid(grid, mines, opts = {}) {
      const tolerant = opts.tolerant !== false;
      if (!Array.isArray(grid) || grid.length === 0 || !Array.isArray(grid[0]) || typeof Board !== "function") {
        return { ok: false, message: "無效的盤面陣列或原版 Board 尚未就緒", anomalies: 0 };
      }
      const rows = grid.length;
      const cols = grid[0].length;
      const targetMines = mines > 0 ? Math.round(mines) : 99;
      const anomalies = JSMBridge.computeLocalAnomalies(grid);
      const anomSet = new Set(anomalies.map((a) => `${a.r},${a.c}`));

      const b = new Board(0, cols, rows, targetMines, "", AutoRunner.openingZero ? "zero" : "safe");
      let flagCount = 0;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const tile = b.getTileXY(c, r);
          const cellVal = tolerant && anomSet.has(`${r},${c}`) ? "H" : grid[r][c];
          if (cellVal === "F") flagCount++;
          JSMBridge.writeTileState(tile, cellVal, true);
        }
      }
      b.num_bombs = targetMines;
      b.bombs_left = targetMines - flagCount;
      this.externalBoard = b;
      this.externalInfo = { cols, rows, mines: targetMines, flags: flagCount, anomalies: anomalies.length };
      this.lastSig = "";
      const res = this.analyze(true);
      const warnTxt = anomalies.length > 0 ? `（容錯略過 ${anomalies.length} 格異常）` : "";
      if (!res || !res.valid) {
        return { ok: false, anomalies: anomalies.length, message: `獨立盤面矛盾（${res ? res.statusText : "無解"}）${warnTxt}` };
      }
      return {
        ok: true,
        anomalies: anomalies.length,
        message: `${cols}×${rows}（剩雷 ${b.bombs_left}、組合 ${res.solutionsText}、安全格 ${res.safeCount}）${warnTxt}`
      };
    },

    cloneBoardReadOnly(src) {
      if (!src || typeof Board !== "function") return null;
      const b = new Board(src.id || 0, src.width, src.height, src.num_bombs, src.seed || 0, src.gameType || "safe");
      b.bombs_left = src.bombs_left;
      b.gameover = Boolean(src.gameover);
      b.won = Boolean(src.won);
      b.started = Boolean(src.started);
      for (let i = 0; i < src.tiles.length; i++) {
        const st = src.tiles[i];
        const dt = b.tiles[i];
        dt.is_covered = st.is_covered;
        dt.value = st.value;
        dt.is_flagged = st.is_flagged;
        dt.foundBomb = st.foundBomb;
        dt.is_bomb = st.is_bomb;
        dt.exploded = st.exploded;
        dt.analysisBomb = st.analysisBomb;
        dt.skull = st.skull;
      }
      return b;
    },

    getActiveBoard() {
      if (this.externalBoard) return { board: this.externalBoard, source: "mirror" };
      const native = JSMBridge.getBoard();
      return native ? { board: native, source: "native" } : { board: null, source: "none" };
    },

    buildSignature(b, source) {
      if (!b) return "";
      const hash = typeof b.getHashValue === "function" ? b.getHashValue() : 0;
      const g = source === "native" ? JSMBridge.getServerGame(b) : null;
      const clk = g ? g.actions : 0;
      const s3 = g ? g.cleared3BV : 0;
      const zeroChk = Boolean(AutoRunner.openingZero);
      return `${source}|${this.mode}|${zeroChk}|${this.early5050}|${b.id}|${b.width}x${b.height}x${b.num_bombs}|${hash}|${b.gameover}|${b.won}|${clk}|${s3}`;
    },

    startPolling() {
      dropInterval(this.pollTimer);
      this.pollTimer = addInterval(() => this.poll(), 300);
      this.poll();
    },

    poll() {
      if (isDestroyed || !this.autoTrack || this.busy) return;
      if (UI.activeTab !== "adv") return;
      const { board: b, source } = this.getActiveBoard();
      if (!b) return;
      const sig = this.buildSignature(b, source);
      if (sig === this.lastSig) return;
      this.analyze(false);
    },

    calcClassicZeroProb(totalCells, mines, adjCount) {
      // P(tile is 0 | first click is safe) = C(N - 1 - adj, M) / C(N - 1, M)
      const nSafePool = totalCells - 1;
      if (mines <= 0) return 1;
      if (nSafePool - adjCount < mines) return 0;
      let p = 1;
      for (let i = 0; i < adjCount; i++) {
        p *= (nSafePool - mines - i) / Math.max(1, nSafePool - i);
      }
      return Util.clamp(p, 0, 1);
    },

    // 2,500 局（22,910 盤面）5 折交叉驗證校準勝率模型權重（Factorized 2-Step Survival Logistic，Expert ECE = 1.27%）
    CALIBRATED_WR_WEIGHTS: [
      3.69369,  // bias
      0.27633,  // hazArea26 = remSafe * Math.pow(remDensity, 2.6)
      -1.67971, // sqrtHaz = Math.sqrt(remSafe) * remDensity
      -5.46275, // remDensity
      0.53872,  // logSolsNorm = Math.log1p(Math.max(0, log10(solutions)))
      -0.62261, // frontierFrac = frontierCount / Math.max(1, covered)
      0.02483,  // deadLog = Math.log1p(deadCount)
      0.07769,  // isGuess
      0.15684,  // has5050
      -0.3206,  // gap12 = bestSafe - secSafe
      1.23507   // remSafeLow = remSafe <= 15 ? (15 - remSafe) / 15 : 0
    ],

    bigIntLog10(bi) {
      if (!bi || bi <= 0n) return 0;
      const s = bi.toString();
      if (s.length <= 15) return Math.log10(Number(s));
      const lead = Number(s.slice(0, 12)) / 1e11;
      return s.length - 1 + Math.log10(lead);
    },

    estimateCalibratedWinRate(f) {
      const remSafe = Math.max(0, f.remSafe || 0);
      const covered = Math.max(1, f.covered || 1);
      const minesRem = Math.max(0, f.minesRem || 0);
      if (minesRem <= 0 || covered <= minesRem) return 1.0;
      const remDensity = Util.clamp(minesRem / covered, 0.001, 0.999);
      const bestSafe = Util.clamp(f.bestSafe || 0.5, 0.05, 1.0);
      const secSafe = Util.clamp(f.secSafe || bestSafe, 0.05, bestSafe);
      const has5050 = f.has5050 ? 1 : 0;
      const cap = Util.clamp(secSafe * (has5050 && bestSafe > 0.99 ? 0.5 : 1.0), 0.05, 1.0);
      // 超過校準訓練域（標準專家級 381 安全格／密度 ~22%）的超大高密度盤面（如 100×100×3000），
      // 改用獨立區塊存活乘積平滑外推，避免線性回歸在 remSafe >> 500 時發散高估！
      if (remSafe > 460 || remDensity > 0.28) {
        const refDensity = Util.clamp(remDensity, 0.08, 0.45);
        const unitBlockWR = Util.clamp(0.985 - Math.pow(refDensity / 0.20625, 2.3) * 0.43, 0.03, 0.99);
        const blocks = Math.max(0.1, remSafe / 381);
        const tailProb = Math.pow(unitBlockWR, Math.pow(blocks, 0.85));
        return Util.clamp(cap * tailProb, 0.001, 0.999);
      }
      const logSols = this.bigIntLog10(f.totalSols);
      const x = [
        1.0,
        remSafe * Math.pow(remDensity, 2.6),
        Math.sqrt(remSafe) * remDensity,
        remDensity,
        Math.log1p(Math.max(0, logSols)),
        (f.frontierCount || 0) / covered,
        Math.log1p(Math.max(0, f.deadCount || 0)),
        f.isGuess ? 1.0 : 0.0,
        has5050,
        Math.max(0, bestSafe - secSafe),
        remSafe <= 15 ? (15 - remSafe) / 15 : 0
      ];
      let z = 0;
      for (let i = 0; i < this.CALIBRATED_WR_WEIGHTS.length; i++) {
        z += this.CALIBRATED_WR_WEIGHTS[i] * x[i];
      }
      const q = z > 30 ? 1 : z < -30 ? 0 : 1 / (1 + Math.exp(-z));
      return Util.clamp(cap * q, 0.005, 0.999);
    },

    estimateBaseWinRate(density, isModern) {
      // 以 Expert (99/480 = 0.20625) 為基準平滑估計各密度盤面之勝率：Modern ~55.7%、Classic ~41.5%
      const d = Util.clamp(density, 0.05, 0.35);
      if (isModern) {
        return Util.clamp(0.99 - Math.pow(d / 0.20625, 2.2) * 0.433, 0.08, 0.995);
      }
      return Util.clamp(0.97 - Math.pow(d / 0.20625, 2.0) * 0.555, 0.05, 0.985);
    },

    paintNativeStep0Highlight(top1) {
      if (!top1) return;
      const c = document.getElementById("myHints");
      if (!c || !c.width || !c.height) return;
      const b = JSMBridge.getBoard();
      if (!b || b.tiles.some((t) => !t.isCovered())) return;
      try {
        const ts = typeof TILE_SIZE !== "undefined" ? TILE_SIZE : Math.round(c.width / b.width);
        const hctx = c.getContext("2d");
        // 先清空原版預設在 (0,0) 的提示與舊的 #1 標記，確保切換優先級時不殘留舊框且不再誤導點擊 (0,0)
        hctx.clearRect(0, 0, c.width, c.height);
        hctx.save();
        hctx.fillStyle = "rgba(34, 197, 94, 0.55)";
        hctx.fillRect(top1.x * ts, top1.y * ts, ts, ts);
        hctx.strokeStyle = "#facc15";
        hctx.lineWidth = Math.max(2, Math.round(ts * 0.12));
        hctx.strokeRect(top1.x * ts + 1.5, top1.y * ts + 1.5, ts - 3, ts - 3);
        hctx.fillStyle = "#fef08a";
        hctx.font = `900 ${Math.max(9, Math.floor(ts * 0.48))}px sans-serif`;
        hctx.textAlign = "center";
        hctx.textBaseline = "middle";
        hctx.fillText("#1", (top1.x + 0.5) * ts, (top1.y + 0.5) * ts);
        hctx.restore();
        const ruleLbl = AutoRunner.openingZero ? "Modern 開空" : "Classic 安全";
        const presetLbl = (STRATEGY_PRESETS[LiveAdvisor.mode] && STRATEGY_PRESETS[LiveAdvisor.mode].label) || LiveAdvisor.mode;
        const step0Tip = `Pro Suite ${presetLbl} 開局建議：(${top1.x},${top1.y}) ${top1.tag || ""}（${ruleLbl}；原版僅評角落，右側可隨時切換優先級）`;
        ["messageLine", "messageLineBottom"].forEach((id) => {
          const el = document.getElementById(id);
          if (el && !/invalid state/i.test(el.textContent || "")) el.textContent = step0Tip;
        });
      } catch (_) {}
    },

    scheduleNativeStep0Highlight() {
      const seq = ++this.step0PaintSeq;
      const tryPaint = () => {
        if (isDestroyed || seq !== this.step0PaintSeq) return;
        const r = this.lastResult;
        if (!r || !r.isOpening || r.source !== "native" || !r.top10 || r.top10.length === 0) return;
        this.paintNativeStep0Highlight(r.top10[0]);
      };
      if (!JSMBridge.isCanvasLocked()) tryPaint();
      Promise.resolve()
        .then(() => JSMBridge.waitCanvasUnlocked(1500))
        .then(() => Util.nextFrame())
        .then(() => {
          tryPaint();
          setTimeout(tryPaint, 160);
        })
        .catch(() => {});
    },

    // 開局第 0 步（全未開盤面）即時分析：未點擊前就產生完整 Top-10 開局推薦！
    analyzeOpeningStep(b, source) {
      const W = b.width;
      const H = b.height;
      const M = b.num_bombs;
      const N = W * H;
      const density = N > 0 ? M / N : 0.2;
      const isModern = Boolean(AutoRunner.openingZero);

      let totalSols = null;
      try {
        if (typeof combination === "function") totalSols = combination(M, N);
      } catch (_) {}

      const rawSpecs = [
        { x: Math.min(3, Math.floor((W - 1) / 2)), y: Math.min(3, Math.floor((H - 1) / 2)), tag: "黃金點", wrBoost: 1.0, effBoost: 0.96, speedBoost: 0.94, revealEst: 32.4 },
        { x: Math.min(2, Math.floor((W - 1) / 2)), y: Math.min(2, Math.floor((H - 1) / 2)), tag: "內縮2", wrBoost: 0.975, effBoost: 1.0, speedBoost: 0.91, revealEst: 29.4 },
        { x: 0, y: 0, tag: "左上角", wrBoost: 0.995, effBoost: 0.89, speedBoost: 0.82, revealEst: 14.3 },
        { x: W - 1, y: 0, tag: "右上角", wrBoost: 0.994, effBoost: 0.888, speedBoost: 0.818, revealEst: 14.3 },
        { x: 0, y: H - 1, tag: "左下角", wrBoost: 0.993, effBoost: 0.886, speedBoost: 0.816, revealEst: 14.3 },
        { x: W - 1, y: H - 1, tag: "右下角", wrBoost: 0.992, effBoost: 0.884, speedBoost: 0.814, revealEst: 14.3 },
        { x: Math.max(0, W - 4), y: Math.min(3, Math.floor((H - 1) / 2)), tag: "右黃金點", wrBoost: 0.998, effBoost: 0.958, speedBoost: 0.938, revealEst: 32.4 },
        { x: Math.min(3, Math.floor((W - 1) / 2)), y: Math.max(0, H - 4), tag: "下黃金點", wrBoost: 0.997, effBoost: 0.956, speedBoost: 0.936, revealEst: 32.4 },
        { x: Math.max(0, W - 3), y: Math.min(2, Math.floor((H - 1) / 2)), tag: "右內縮2", wrBoost: 0.974, effBoost: 0.998, speedBoost: 0.908, revealEst: 29.4 },
        { x: 1, y: 1, tag: "次角落", wrBoost: 0.945, effBoost: 0.965, speedBoost: 0.87, revealEst: 23.3 },
        { x: Math.min(4, Math.floor((W - 1) / 2)), y: Math.min(4, Math.floor((H - 1) / 2)), tag: "深內縮", wrBoost: 0.86, effBoost: 0.995, speedBoost: 0.93, revealEst: 35.4 },
        { x: Math.round((W - 1) / 4), y: Math.round((H - 1) / 4), tag: "象限點", wrBoost: 0.85, effBoost: 0.985, speedBoost: 0.96, revealEst: 40.5 },
        { x: Math.floor(W / 2), y: Math.floor(H / 2), tag: "正中央", wrBoost: 0.915, effBoost: 0.955, speedBoost: 1.0, revealEst: 39.3 },
        { x: Math.floor(W / 2), y: 0, tag: "上邊中", wrBoost: 0.935, effBoost: 0.94, speedBoost: 0.89, revealEst: 24.5 }
      ];

      const seen = new Set();
      const baseWR = this.estimateBaseWinRate(density, isModern);
      const scaleReveal = Math.min(1, N / 480);
      const items = [];

      for (const sp of rawSpecs) {
        const x = Util.clamp(sp.x, 0, W - 1);
        const y = Util.clamp(sp.y, 0, H - 1);
        const key = `${x},${y}`;
        if (seen.has(key)) continue;
        seen.add(key);

        const isCorner = (x === 0 || x === W - 1) && (y === 0 || y === H - 1);
        const isEdge = !isCorner && (x === 0 || x === W - 1 || y === 0 || y === H - 1);
        const adj = isCorner ? 3 : isEdge ? 5 : 8;
        const classicZeroP = this.calcClassicZeroProb(N, M, adj);

        let score = 0;
        let step2Desc = "";
        let estWin = baseWR;
        if (isModern) {
          const revealN = (sp.revealEst * scaleReveal).toFixed(0);
          estWin = Util.clamp(baseWR * sp.wrBoost, 0.05, 0.995);
          if (this.mode === "efficiency") {
            const estEffPct = 114.5 + (sp.effBoost - 0.88) * 25;
            score = sp.effBoost * 100;
            step2Desc = `必開0(~${revealN}格) | 預估效${estEffPct.toFixed(1)}%`;
          } else if (this.mode === "speed") {
            score = sp.speedBoost * 100;
            step2Desc = `首開~${revealN}格 | 實測回合最少`;
          } else {
            score = sp.wrBoost * 100;
            step2Desc = `必開0(~${revealN}格) | 估勝${(estWin * 100).toFixed(1)}%`;
          }
        } else {
          // Classic：第一手安全但不保證開0，角落開0機率最高 (50.2% vs 內格 15.8%)
          const cornerBonus = isCorner ? 1.0 : isEdge ? 0.96 : 0.92;
          estWin = Util.clamp(baseWR * cornerBonus * (0.94 + classicZeroP * 0.14), 0.05, 0.985);
          if (this.mode === "efficiency") {
            score = classicZeroP * 75 + sp.effBoost * 25;
            step2Desc = `開0率${(classicZeroP * 100).toFixed(1)}% | 鄰格${adj}`;
          } else if (this.mode === "speed") {
            score = classicZeroP * 90 + sp.revealEst * 0.5;
            step2Desc = `開0率${(classicZeroP * 100).toFixed(1)}% | 快速展開`;
          } else {
            score = classicZeroP * 100 + (isCorner ? 12 : isEdge ? 4 : 0);
            step2Desc = `開0率${(classicZeroP * 100).toFixed(1)}% | 估勝${(estWin * 100).toFixed(1)}%`;
          }
        }

        items.push({
          rank: 0,
          action: "open",
          actionText: "開局",
          x,
          y,
          tag: sp.tag,
          safety1: 1, // 原版首手保證安全
          progressProb: isModern ? 1 : classicZeroP,
          expNextSafe: isModern ? sp.revealEst * scaleReveal : classicZeroP * 14 * scaleReveal,
          effGain: isModern ? (sp.effBoost - 0.85) * 10 : classicZeroP * 4,
          score,
          step2Desc,
          dead: false
        });
      }

      items.sort((a, b2) => b2.score - a.score);
      const top10 = items.slice(0, 10).map((it, idx) => ({ ...it, rank: idx + 1 }));

      return {
        valid: true,
        isOpening: true,
        source,
        mode: this.mode,
        width: W,
        height: H,
        mines: M,
        bombsLeft: b.bombs_left,
        revealedCount: 0,
        safeCount: 0,
        effText: "開局待命",
        effSub: "0/0 3BV",
        winRateText: `~${(baseWR * 100).toFixed(1)}%`,
        winRateExact: false,
        solutionsCount: totalSols,
        solutionsText: this.formatBigIntSci(totalSols),
        statusText: isModern ? "開局第1步 (Modern 開空)" : "開局第1步 (Classic 安全)",
        top10,
        tileProbs: null,
        boardSnapshot: this.cloneBoardReadOnly(b)
      };
    },

    // 統一偵測所有「無法靠其他格解開」的孤立／必然 50/50（即使盤面別處還有安全格也會提早發現，早猜省時間！）
    detectUnavoidableForcedGuess(clone, pe, liveB, source, deadSet, ltr) {
      const pickBestFromList = (list) => {
        const clean = [];
        const seen = new Set();
        for (const t of list || []) {
          if (!t || seen.has(t.index)) continue;
          const p = pe.getProbability(t);
          if (p > 0 && p < 1) {
            seen.add(t.index);
            clean.push({ tile: t, prob: p, dead: deadSet.has(t.index) });
          }
        }
        if (clean.length === 0) return null;
        // 若原版求解器剛針對此孤立區域選過最佳步，直接沿用該格
        let nativePick = null;
        if (source === "native" && liveB && Array.isArray(liveB.nextMoves) && liveB.nextMoves.length > 0) {
          const nm = liveB.nextMoves[0];
          nativePick = clean.find((c) => c.tile.x === nm.x && c.tile.y === nm.y) || null;
        }
        // 一律優先選最高單步安全率，僅在安全率幾乎相等時避開死格（絕不拿低安全率覆蓋高安全率！）
        clean.sort((a, b2) => {
          if (Math.abs(b2.prob - a.prob) > 0.002) return b2.prob - a.prob;
          if (a.dead !== b2.dead) return a.dead ? 1 : -1;
          return 0;
        });
        const primary = nativePick || clean[0];
        return {
          primary: { x: primary.tile.x, y: primary.tile.y, index: primary.tile.index, prob: primary.prob },
          tiles: clean.map((c) => ({ x: c.tile.x, y: c.tile.y, index: c.tile.index, prob: c.prob })),
          prob: primary.prob,
          allDead: clean.every((c) => c.dead)
        };
      };

      const hasSafeIn = (list) => (list || []).some((t) => t && pe.getProbability(t) >= 0.999999);

      // (1) 孤立邊界僅在「純 2 格孤立必然 50/50（雙死格且無任何安全格）」時提早觸發！
      if (pe.isolatedEdgeBruteForce && pe.isolatedEdgeBruteForce.iterator && Array.isArray(pe.isolatedEdgeBruteForce.iterator.tiles)) {
        const isoTiles = pe.isolatedEdgeBruteForce.iterator.tiles;
        if (!hasSafeIn(isoTiles)) {
          const picked = pickBestFromList(isoTiles);
          if (picked && picked.tiles.length === 2 && picked.allDead && Math.abs(picked.prob - 0.5) < 0.02) {
            picked.kind = "孤立必然50/50";
            return picked;
          }
        }
      }

      // (2) 原版機率引擎偵測之必然 50/50 或偽 50/50（高效／極速模式僅檢查純必然 50/50）
      const pureOnly = this.mode === "efficiency" || this.mode === "speed";
      if (pureOnly && typeof pe.checkForUnavoidable5050 === "function") {
        try {
          const u = pe.checkForUnavoidable5050();
          const uArr = Array.isArray(u) ? u : u ? [u] : [];
          if (!hasSafeIn(uArr)) {
            const picked = pickBestFromList(uArr);
            if (picked) {
              picked.kind = "必然50/50";
              return picked;
            }
          }
        } catch (_) {}
      } else if (typeof pe.checkForUnavoidable5050OrPseudo === "function") {
        try {
          const u = pe.checkForUnavoidable5050OrPseudo();
          const uArr = Array.isArray(u) ? u : u ? [u] : [];
          if (!hasSafeIn(uArr)) {
            const picked = pickBestFromList(uArr);
            if (picked) {
              picked.kind = picked.prob > 0.501 ? "必然偽50/50" : "必然50/50";
              return picked;
            }
          }
        } catch (_) {}
      }

      // (3) LongTermRiskHelper 2x1 / 2x2 必然 50/50 陷阱（僅穩贏模式）
      if (this.mode === "winrate" && ltr && Array.isArray(ltr.pseudos) && ltr.pseudos.length > 0 && !hasSafeIn(ltr.pseudos)) {
        const picked = pickBestFromList(ltr.pseudos);
        if (picked) {
          picked.kind = picked.prob > 0.501 ? "必然偽50/50" : "必然50/50";
          return picked;
        }
      }

      return null;
    },

    // 中局／殘局即時分析：2 步前瞻（每步揭示值 × 下一步安全解鎖數／連鎖 Chord／解空間壓縮）
    analyze(force = false) {
      if (this.busy) return this.lastResult;
      const { board: liveB, source } = this.getActiveBoard();
      if (!liveB) return null;

      const sig = this.buildSignature(liveB, source);
      if (!force && sig === this.lastSig && this.lastResult) return this.lastResult;

      this.busy = true;
      const origLog = console.log;
      try {
        this.lastSig = sig;
        const revealedCount = liveB.tiles.reduce((acc, t) => acc + (!t.isCovered() ? 1 : 0), 0);

        // 第 0 步（尚未點下任何格）立刻產生開局推薦！
        if (revealedCount === 0 && !liveB.isGameover()) {
          const openRes = this.analyzeOpeningStep(liveB, source);
          this.lastResult = openRes;
          UI.renderAdvisor(openRes);
          return openRes;
        }

        // 終局狀態
        if (liveB.isGameover()) {
          const m = AutoRunner.readLiveMetrics(liveB);
          if (source === "native" && typeof AnalysisStats !== "undefined") {
            AnalysisStats.maybeRecordFinishedNative(liveB, m);
          }
          const overRes = {
            valid: true,
            isOpening: false,
            source,
            mode: this.mode,
            width: liveB.width,
            height: liveB.height,
            mines: liveB.num_bombs,
            bombsLeft: liveB.bombs_left,
            revealedCount,
            safeCount: 0,
            effText: Util.fmtPct(m.eff),
            effSub: m.total3BV > 0 ? `${m.solved3BV}/${m.total3BV} (${m.clicks}點)` : `${m.clicks}點`,
            winRateText: liveB.won ? "100.0%" : "0.0%",
            winRateExact: true,
            solutionsCount: 1n,
            solutionsText: liveB.won ? "1 (完成)" : "終局",
            statusText: liveB.won ? "🏆 本局獲勝" : "💥 本局踩雷",
            top10: [],
            tileProbs: null,
            boardSnapshot: this.cloneBoardReadOnly(liveB)
          };
          this.lastResult = overRes;
          UI.renderAdvisor(overRes);
          return overRes;
        }

        const api = JSMBridge.getApiHandles();
        if (!api.solver || typeof api.solver.runProbabilityEngine !== "function" || typeof api.solver.countSolutions !== "function") {
          return null;
        }

        const clone = this.cloneBoardReadOnly(liveB);
        if (!clone) return null;

        console.log = () => {};
        const flagIsMine = source === "mirror" || (JSMBridge.isAnalyserMode() && Boolean(document.getElementById("flagIsMine")?.checked));
        const badTile = clone.resetForAnalysis(flagIsMine, true);
        if (badTile) {
          console.log = origLog;
          const badRes = {
            valid: false,
            isOpening: false,
            source,
            mode: this.mode,
            width: clone.width,
            height: clone.height,
            mines: clone.num_bombs,
            bombsLeft: clone.bombs_left,
            revealedCount,
            safeCount: 0,
            effText: "--",
            effSub: "",
            winRateText: "--",
            winRateExact: false,
            solutionsCount: 0n,
            solutionsText: "0 (矛盾)",
            statusText: `格 ${badTile.asText()} 數值矛盾`,
            top10: [],
            tileProbs: null,
            boardSnapshot: clone
          };
          this.lastResult = badRes;
          UI.renderAdvisor(badRes);
          return badRes;
        }

        const pe = api.solver.runProbabilityEngine(clone, [], true);
        if (!pe || pe.finalSolutionsCount === 0n) {
          console.log = origLog;
          const invRes = {
            valid: false,
            isOpening: false,
            source,
            mode: this.mode,
            width: clone.width,
            height: clone.height,
            mines: clone.num_bombs,
            bombsLeft: clone.bombs_left,
            revealedCount,
            safeCount: 0,
            effText: "--",
            effSub: "",
            winRateText: "--",
            winRateExact: false,
            solutionsCount: 0n,
            solutionsText: "0 (無解)",
            statusText: "盤面無合法解（請檢查旗幟或數字）",
            top10: [],
            tileProbs: null,
            boardSnapshot: clone
          };
          this.lastResult = invRes;
          UI.renderAdvisor(invRes);
          return invRes;
        }

        // 標記已確定的地雷，讓後續 Chording / 2步 countSolutions 評估準確
        for (const mt of pe.minesFound || []) {
          mt.setFoundBomb();
        }

        const totalSols = pe.finalSolutionsCount;
        const tileProbs = new Float32Array(clone.tiles.length);
        tileProbs.fill(-1);

        const safeFrontier = [];
        const safeInterior = [];
        const guessList = [];
        const deadSet = new Set((pe.deadTiles || []).map((t) => t.index));
        let coveredCount = 0;
        let minesRemaining = clone.num_bombs;

        for (const t of clone.tiles) {
          if (t.isSolverFoundBomb()) {
            tileProbs[t.index] = 0;
            minesRemaining--;
            continue;
          }
          if (!t.isCovered()) continue;
          coveredCount++;
          const p = pe.getProbability(t);
          tileProbs[t.index] = p;
          if (p === 1) {
            if (t.isOnEdge()) safeFrontier.push(t);
            else safeInterior.push(t);
          } else if (p > 0) {
            if (t.isOnEdge()) {
              guessList.push({ tile: t, p, isEdge: true });
            }
          }
        }

        // 加入具代表性的非邊界候選（角落 / 浮動格）
        if (pe.offEdgeProbability > 0 && pe.offEdgeProbability < 1) {
          const offCand = [];
          for (const t of clone.tiles) {
            if (!t.isCovered() || t.isSolverFoundBomb() || t.isOnEdge()) continue;
            const adjCov = clone.adjacentCoveredCount(t);
            if (adjCov <= 3 || offCand.length < 3) {
              offCand.push({ tile: t, p: pe.offEdgeProbability, adjCov, isEdge: false });
              if (offCand.length >= 4) break;
            }
          }
          for (const oc of offCand) guessList.push(oc);
        }

        const allSafeCount = safeFrontier.length + safeInterior.length;
        const baseCounter = api.solver.countSolutions(clone);
        const baseClears = baseCounter ? baseCounter.clearCount : allSafeCount;

        // 篩選要進行「2 步前瞻推演」的候選池（嚴格控管耗時 <= 180ms）
        const evalStart = performance.now();
        const TIME_BUDGET_MS = 180;
        const ranked = [];

        // (A) 效率／最快模式先評估所有可執行的雙鍵 Chord 動作（明確列出每一顆要插旗的座標與連鎖收益）
        if (this.mode === "efficiency" || this.mode === "speed") {
          for (const w of clone.tiles) {
            if (w.isCovered() || w.isSolverFoundBomb() || w.getValue() <= 0) continue;
            const adjMines = clone.adjacentFoundMineCount(w);
            if (w.getValue() !== adjMines) continue;
            const adjTiles = clone.getAdjacent(w);
            const safeToOpen = [];
            const flagTargets = [];
            let flagsPlaced = 0;
            for (const at of adjTiles) {
              if (at.isFlagged()) {
                flagsPlaced++;
              } else if (at.isCovered() && at.isSolverFoundBomb()) {
                flagTargets.push({ x: at.x, y: at.y });
              }
              if (at.isCovered() && !at.isSolverFoundBomb()) safeToOpen.push(at);
            }
            if (safeToOpen.length === 0) continue;
            const flagsNeeded = flagTargets.length;
            const cost = flagsNeeded + 1; // 補旗 + 1 次雙鍵 Chord
            const netGain1 = safeToOpen.length - cost;
            // 只推薦至少打平或省點擊的 Chord（與原版 EfficiencyHelper 的 benefit >= cost 一致）
            if (netGain1 < 0) continue;

            // 下一步連鎖估計：被雙鍵打開的格中，有哪些高機率為 0 或可立刻再 Chord
            let comboBonus2 = 0;
            if (performance.now() - evalStart < TIME_BUDGET_MS * 0.45) {
              for (let k = 0; k < Math.min(safeToOpen.length, 3); k++) {
                const st = safeToOpen[k];
                const stMines = clone.adjacentFoundMineCount(st);
                const stCov = clone.adjacentCoveredCount(st);
                if (stCov <= 0) continue;
                st.setValue(stMines);
                const c2 = api.solver.countSolutions(clone);
                st.setCovered(true);
                if (c2 && c2.finalSolutionsCount > 0n) {
                  const p2 = divideBigInt(c2.finalSolutionsCount, totalSols, 5);
                  const gain2 = stMines === 0 ? 2.2 : Math.max(0, stCov - 1);
                  comboBonus2 += p2 * gain2 * 0.7;
                }
              }
            }

            const expEffGain = netGain1 + comboBonus2;
            const flagCoordStr = flagTargets.map((ft) => `(${ft.x},${ft.y})`).join("");
            const descPrefix = flagsNeeded > 0 ? `先插旗${flagCoordStr}➔` : "免插旗➔";
            ranked.push({
              action: "chord",
              actionText: flagsNeeded > 0 ? `插${flagsNeeded}旗+雙鍵` : "直接雙鍵",
              x: w.x,
              y: w.y,
              flagTargets,
              openTargets: safeToOpen.map((st) => ({ x: st.x, y: st.y })),
              tag: `開${safeToOpen.length}格`,
              safety1: 1,
              progressProb: 1,
              expNextSafe: safeToOpen.length + comboBonus2,
              zeroProb: 0,
              effGain: expEffGain,
              score:
                this.mode === "speed"
                  ? 1000 + safeToOpen.length * 40 - flagsNeeded * 28 + comboBonus2 * 35
                  : 1000 + expEffGain * 100,
              step2Desc: `${descPrefix}開${safeToOpen.length}格(省+${netGain1}${comboBonus2 > 0.1 ? `/連+${comboBonus2.toFixed(1)}` : ""})`,
              dead: false
            });
          }
        }

        // (B) 挑選要深入 2 步前瞻的單格候選：
        // - 有安全格時：優先評估安全格（快速 countSolutions 2步前瞻，不拖慢流暢度）
        // - 需猜測時（allSafeCount === 0）：採用與原版 solver_main.js 完全同款的精確 secondarySafetyAnalysis
        //   （完整 ProbabilityEngine + LongTermRiskHelper 50/50 拆解 + linkedTiles/dominatingTile 支配檢查）
        const isGuessState = allSafeCount === 0;
        const singleCandidates = [];
        const pickedIdx = new Set();
        const pushCand = (t, p) => {
          if (!t || !t.isCovered() || t.isSolverFoundBomb() || !(p > 0.0001) || pickedIdx.has(t.index)) return;
          pickedIdx.add(t.index);
          singleCandidates.push({ tile: t, p });
        };

        let ltr = null;
        let unavoidable5050Set = new Set();
        if (typeof LongTermRiskHelper === "function" && minesRemaining > 0 && (isGuessState || pe.isolatedEdgeBruteForce == null)) {
          // 猜測局面必跑完整 LongTermRiskHelper（同時供拆 50/50 權重與必然 50/50 偵測）；安全局面僅在未由快速檢查抓到時才輕量呼叫
          try {
            if (isGuessState) {
              ltr = new LongTermRiskHelper(clone, pe, minesRemaining, { verbose: false });
              ltr.findInfluence();
            }
          } catch (_) {
            ltr = null;
          }
        }
        const forced5050 = this.detectUnavoidableForcedGuess(clone, pe, liveB, source, deadSet, ltr);
        if (forced5050) {
          for (const ft of forced5050.tiles) unavoidable5050Set.add(ft.index);
        }

        if (isGuessState) {
          // 1. 對齊原版候選池：pe.getBestCandidates(0.10, 0.20) + 場外候選 + LongTermRiskHelper 50/50 影響格
          if (typeof pe.getBestCandidates === "function") {
            const devCands = pe.getBestCandidates(0.1, 0.2) || [];
            for (const act of devCands) {
              const dt = clone.getTileXY(act.x, act.y);
              if (dt) pushCand(dt, pe.getProbability(dt));
            }
          }
          if (ltr) {
            try {
              const extraLtr = ltr.getInfluencedTiles(pe.bestProbability - 0.1) || [];
              for (const lt of extraLtr) pushCand(lt, pe.getProbability(lt));
            } catch (_) {}
          }
          // 補滿其餘最高單步安全猜測格（確保 Top-10 完整列出）
          guessList.sort((a, b2) => b2.p - a.p);
          for (const g of guessList) {
            if (singleCandidates.length >= 16) break;
            pushCand(g.tile, g.p);
          }
          singleCandidates.sort((a, b2) => b2.p - a.p);
        } else {
          for (const t of safeFrontier.slice(0, 12)) pushCand(t, 1);
          for (const t of safeInterior.slice(0, Math.max(0, 12 - safeFrontier.length))) pushCand(t, 1);
          guessList.sort((a, b2) => b2.p - a.p);
          const guessQuota = singleCandidates.length >= 10 ? 2 : 12;
          for (const g of guessList.slice(0, guessQuota)) pushCand(g.tile, g.p);
        }

        // 讀取原版盤面上已算好的 BFDA 精確勝率（若有）
        const nativeBfdaMap = new Map();
        if (source === "native" && Array.isArray(liveB.tiles)) {
          for (const nt of liveB.tiles) {
            if (nt.winRate && nt.winRate > 0) nativeBfdaMap.set(nt.index, nt.winRate);
          }
        }

        const EXACT_BUDGET_MS = isGuessState ? 280 : TIME_BUDGET_MS;
        const offSafety = Math.max(0.45, pe.offEdgeProbability || 0.75);

        for (let ci = 0; ci < singleCandidates.length; ci++) {
          const { tile: t, p: safety1 } = singleCandidates[ci];
          const adjMines = clone.adjacentFoundMineCount(t);
          const adjFlags = clone.adjacentFlagsPlaced(t);
          const adjCov = clone.adjacentCoveredCount(t);
          const isDead = deadSet.has(t.index);
          const bfdaWin = nativeBfdaMap.get(t.index) || 0;
          const isUnav5050 = unavoidable5050Set.has(t.index);

          let progressProb = 0;
          let expNextSafe = 0;
          let zeroProb = 0;
          let chordableProb = 0;
          let sumSqRatio = 0;
          let validValues = 0;
          let exactSecSafety = -1;
          let blendedSafety = -1;
          let fiftyFiftyInfluence = 1;
          let dominated = false;
          let dominatingTile = null;
          let commonClears = null;

          const withinBudget = performance.now() - evalStart < EXACT_BUDGET_MS;

          if (isGuessState && withinBudget && ci < 14) {
            // 精確對齊原版 solver_main.js secondarySafetyAnalysis()！
            const safePe = api.solver.runProbabilityEngine(clone, [t], false);
            let linkedTilesCount = 0;
            for (const box of (safePe && safePe.emptyBoxes) || []) {
              if (box.contains(t)) continue;
              if (box.tiles.length > 1) {
                for (const bt of box.tiles) {
                  if (pe.getProbability(bt) !== 1) {
                    dominated = true;
                    break;
                  }
                }
              } else {
                const tgt = box.tiles[0];
                if (!deadSet.has(tgt.index)) linkedTilesCount++;
              }
            }

            if (dominated) {
              exactSecSafety = safety1;
              blendedSafety = safety1;
              progressProb = safety1;
              validValues = 2;
              commonClears = safePe ? safePe.localClears || [] : [];
            } else {
              const tileBox = typeof pe.getBox === "function" ? pe.getBox(t) : null;
              const safetyTally = tileBox == null ? totalSols - pe.offEdgeMineTally : totalSols - tileBox.mineTally;
              let tileInflTally = 0n;
              if (ltr) {
                try {
                  tileInflTally = ltr.findTileInfluence(t) || 0n;
                } catch (_) {
                  tileInflTally = 0n;
                }
              }
              fiftyFiftyInfluence = 1 + (safetyTally > 0n ? divideBigInt(tileInflTally, safetyTally, 6) * 0.9 : 0);

              let secSum = 0;
              let blendSum = 0;
              let solsWithProg = 0n;
              let singleSafest = null;
              let sameSingle = true;

              for (let v = adjMines; v <= adjMines + adjCov; v++) {
                t.setValue(v);
                const work = api.solver.runProbabilityEngine(clone, null, false);
                t.setCovered(true);
                if (!work || work.finalSolutionsCount <= 0n) continue;
                validValues++;
                const pv = Util.clamp(divideBigInt(work.finalSolutionsCount, totalSols, 6), 0, 1);
                sumSqRatio += pv * pv;
                if (v === 0) zeroProb = pv;
                if (v === adjMines) chordableProb = pv;

                if (commonClears === null) {
                  commonClears = work.localClears ? work.localClears.slice() : [];
                } else if (commonClears.length > 0 && Array.isArray(work.localClears)) {
                  const nextSet = new Set(work.localClears.map((ct) => ct.index));
                  commonClears = commonClears.filter((ct) => nextSet.has(ct.index));
                }

                secSum += pv * Util.clamp(work.bestLivingSafety, 0, 1);
                blendSum += pv * Util.clamp(work.blendedSafety, 0, 1) * fiftyFiftyInfluence;

                if (work.singleSafestTile == null) {
                  sameSingle = false;
                } else if (singleSafest == null) {
                  singleSafest = work.singleSafestTile;
                } else if (!singleSafest.isEqual(work.singleSafestTile)) {
                  sameSingle = false;
                }

                const livingClears = work.livingClearTile || 0;
                if (livingClears > 0) {
                  expNextSafe += pv * livingClears;
                  if (livingClears > linkedTilesCount) {
                    solsWithProg += work.finalSolutionsCount;
                  }
                }
              }

              exactSecSafety = Math.min(safety1, secSum);
              blendedSafety = Math.min(safety1 * fiftyFiftyInfluence, blendSum);
              progressProb = Util.clamp(divideBigInt(solsWithProg, totalSols, 6), 0, safety1);
              if (sameSingle && singleSafest && pe.getProbability(singleSafest) > safety1) {
                dominatingTile = singleSafest;
              }
            }
          } else if (withinBudget && ci < 14) {
            for (let v = adjMines; v <= adjMines + adjCov; v++) {
              t.setValue(v);
              const w = api.solver.countSolutions(clone);
              t.setCovered(true);
              if (!w || w.finalSolutionsCount <= 0n) continue;
              validValues++;
              const pv = Util.clamp(divideBigInt(w.finalSolutionsCount, totalSols, 6), 0, 1);
              sumSqRatio += pv * pv;
              if (v === 0) zeroProb = pv;
              if (v === adjMines) chordableProb = pv;
              const deltaClears = Math.max(0, w.clearCount - (safety1 === 1 ? Math.max(0, baseClears - 1) : baseClears));
              if (deltaClears > 0 || v === 0) {
                progressProb += pv;
                expNextSafe += pv * (deltaClears + (v === 0 ? Math.max(1, adjCov) : 0));
              }
            }
          } else {
            // 超時預算保護：保留精確 1 步機率，用快速鄰格估計
            validValues = 2;
            progressProb = safety1 === 1 ? 0.5 : safety1 * 0.4;
            expNextSafe = safety1 === 1 ? 0.5 : 0;
          }

          const infoGain = Util.clamp(1 - sumSqRatio / Math.max(0.0001, safety1), 0, 1);
          const effectiveDead = isDead || validValues === 1;
          const chordReward2 = adjCov - (adjMines - adjFlags) - (adjMines > 0 ? 1 : 0);

          // 判斷是否為 3BV 安全格（周圍所有未開格都確定鄰近已知雷，不會浪費點擊）
          let is3BVSafe = true;
          for (const at of clone.getAdjacent(t)) {
            if (at.isCovered() && !at.isSolverFoundBomb()) {
              let nearMine = false;
              for (const a2 of clone.getAdjacent(at)) {
                if (a2.isSolverFoundBomb() || tileProbs[a2.index] === 0) {
                  nearMine = true;
                  break;
                }
              }
              if (!nearMine) {
                is3BVSafe = false;
                break;
              }
            }
          }

          const safety2 =
            exactSecSafety >= 0
              ? exactSecSafety
              : safety1 === 1
                ? 1
                : safety1 * (Util.clamp(progressProb / Math.max(0.0001, safety1), 0, 1) + (1 - Util.clamp(progressProb / Math.max(0.0001, safety1), 0, 1)) * offSafety);
          const isExact2nd = exactSecSafety >= 0;

          let score = 0;
          let step2Desc = "";
          let effGain = 0;

          if (this.mode === "efficiency") {
            effGain = zeroProb * 2.5 + (chordReward2 > 0 ? chordableProb * chordReward2 : 0) + (is3BVSafe ? 0.35 : 0) + expNextSafe * 0.1;
            if (safety1 === 1) {
              score = 1000 + effGain * 100;
              step2Desc =
                zeroProb > 0.05
                  ? `開0率${(zeroProb * 100).toFixed(0)}% | 下步+${expNextSafe.toFixed(1)}格`
                  : chordReward2 > 0 && chordableProb > 0.05
                    ? `下步Chord率${(chordableProb * 100).toFixed(0)}% (+${chordReward2})`
                    : `${is3BVSafe ? "3BV安全 | " : ""}下步+${expNextSafe.toFixed(1)}格`;
            } else if (bfdaWin > 0) {
              score = 900 + bfdaWin * 100 - (effectiveDead ? 300 : 0) + Util.clamp(effGain, 0, 4) * 0.12;
              step2Desc = `BFDA精確最優 ${(bfdaWin * 100).toFixed(2)}% | 開0 ${(zeroProb * 100).toFixed(0)}%`;
            } else {
              const devWeight = (blendedSafety >= 0 ? blendedSafety : safety2) * (1 + progressProb * 0.001);
              score = (effectiveDead ? -500 : 0) + devWeight * 100 + Util.clamp(effGain, 0, 4) * 0.15;
              step2Desc = `${effectiveDead ? "死格 | " : ""}2步${(safety2 * 100).toFixed(1)}% | 開0 ${(zeroProb * 100).toFixed(0)}%`;
            }
          } else if (this.mode === "speed") {
            // 最短用時模式：安全格時追求最大展開；需猜測時同樣以最高存活率優先，展開效率作平手加權
            const expExpand = zeroProb * 5 + expNextSafe * 1.4;
            if (safety1 === 1) {
              score = 1000 + expExpand * 30 + progressProb * 20;
              step2Desc = `快速展開+${expNextSafe.toFixed(1)}格${zeroProb > 0.04 ? ` | 開0率${(zeroProb * 100).toFixed(0)}%` : ""}`;
            } else if (bfdaWin > 0) {
              score = 900 + bfdaWin * 100 - (effectiveDead ? 300 : 0) + Util.clamp(expExpand, 0, 6) * 0.1;
              step2Desc = `BFDA精確最優 ${(bfdaWin * 100).toFixed(2)}% | 開0 ${(zeroProb * 100).toFixed(0)}%`;
            } else {
              const devWeight = (blendedSafety >= 0 ? blendedSafety : safety2) * (1 + progressProb * 0.001);
              score = (effectiveDead ? -500 : 0) + devWeight * 100 + Util.clamp(expExpand, 0, 6) * 0.12;
              step2Desc = `${effectiveDead ? "死格 | " : ""}2步${(safety2 * 100).toFixed(1)}% | 開0 ${(zeroProb * 100).toFixed(0)}%`;
            }
          } else {
            // 最高勝率模式：完全對齊原版 solver_main.js（BFDA 精確勝率 ＞ 必然 50/50 提早拆解 ＞ blendedSafety * (1 + progress * 0.001)）
            if (safety1 === 1) {
              score = 1000 + expNextSafe * 18 + zeroProb * 35 + infoGain * 20;
              step2Desc = `下步進度${(progressProb * 100).toFixed(0)}% (+${expNextSafe.toFixed(1)}格${zeroProb > 0.05 ? ` / 開0:${(zeroProb * 100).toFixed(0)}%` : ""})`;
            } else if (bfdaWin > 0) {
              score = 900 + bfdaWin * 100 - (effectiveDead ? 300 : 0);
              step2Desc = `BFDA精確勝率 ${(bfdaWin * 100).toFixed(2)}%${isExact2nd ? ` | 2步${(safety2 * 100).toFixed(2)}%` : ""}`;
            } else {
              const devWeight = (blendedSafety >= 0 ? blendedSafety : safety2) * (1 + progressProb * 0.001);
              score = (effectiveDead ? -500 : 0) + devWeight * 100 + expNextSafe * 0.0001;
              const inflPct = Math.round((fiftyFiftyInfluence - 1) * 100);
              const inflTag = isUnav5050 ? " | 必然50/50" : inflPct >= 1 ? ` | 拆50/50+${inflPct}%` : "";
              step2Desc = `${effectiveDead ? "死格 | " : ""}2步存活${isExact2nd ? "" : "~"}${(safety2 * 100).toFixed(2)}% | 進展${(progressProb * 100).toFixed(1)}%${inflTag}`;
            }
          }

          ranked.push({
            action: "clear",
            actionText: safety1 === 1 ? "安全左鍵" : isUnav5050 ? "拆50/50" : "猜測左鍵",
            x: t.x,
            y: t.y,
            tileIndex: t.index,
            tag: safety1 === 1 ? "100%安全" : `${(safety1 * 100).toFixed(1)}%`,
            safety1,
            safety2,
            blendedSafety: blendedSafety >= 0 ? blendedSafety : safety2,
            progressProb,
            expNextSafe,
            zeroProb,
            effGain,
            score,
            step2Desc,
            dead: effectiveDead,
            bfdaWin,
            dominatingTile,
            commonClears: commonClears || []
          });
        }

        ranked.sort((a, b2) => b2.score - a.score);

        // 對齊原版 solver_main.js 的支配格替換（findAlternativeMove + dominatingTile），全模式猜測一律避開被支配劣解！
        if (isGuessState && ranked.length > 1 && !ranked[0].bfdaWin && !unavoidable5050Set.size) {
          const top0 = ranked[0];
          // (1) findAlternativeMove: 若存在比 top0 更安全且在 top0.commonClears 內的格，直接換成該格
          for (let i = 1; i < ranked.length; i++) {
            const alt = ranked[i];
            if (alt.safety1 - top0.safety1 > 0.001 && top0.commonClears.some((ct) => ct.x === alt.x && ct.y === alt.y)) {
              ranked[0] = alt;
              ranked[i] = top0;
              break;
            }
          }
          // (2) dominatingTile: 若無論揭出何值，同一格始終是最安全活格且比 top0 更安全，直接換成該格
          const dom = ranked[0].dominatingTile;
          if (dom) {
            const domIdx = ranked.findIndex((it) => it.x === dom.x && it.y === dom.y);
            if (domIdx > 0) {
              const [domItem] = ranked.splice(domIdx, 1);
              ranked.unshift(domItem);
            }
          }
        }

        // 若開啟「必然50/50先猜省時」且偵測到無法靠其他格解開的必然 50/50／孤立死猜：
        // 直接置頂為 #1 省時推薦，原本的最優策略步（如 #2 拆陷阱格或安全格）仍完整保留於 #2～#10！
        const strategicTop = ranked.length > 0 ? ranked[0] : null;
        if (forced5050 && forced5050.primary && this.early5050 && !(isGuessState && strategicTop && strategicTop.bfdaWin > 0)) {
          const p50 = forced5050.primary;
          const existIdx = ranked.findIndex((it) => it.action !== "chord" && it.x === p50.x && it.y === p50.y);
          if (existIdx >= 0) ranked.splice(existIdx, 1);
          const pairTxt = forced5050.tiles.slice(0, 3).map((ft) => `(${ft.x},${ft.y})`).join("/");
          ranked.unshift({
            action: "clear",
            actionText: "⚡ 先猜省時",
            x: p50.x,
            y: p50.y,
            tileIndex: p50.index,
            tag: `${(forced5050.prob * 100).toFixed(1)}%`,
            safety1: forced5050.prob,
            safety2: forced5050.prob,
            progressProb: 0,
            expNextSafe: 0,
            zeroProb: 0,
            effGain: 0,
            score: 9999,
            step2Desc: `${forced5050.kind} ${pairTxt} | 早賭省時(總勝率不變)`,
            dead: forced5050.allDead,
            isForced5050: true
          });
        }

        const top10 = ranked.slice(0, 10).map((it, idx) => ({ ...it, rank: idx + 1 }));

        // 計算即時效率、勝率估算與局勢狀態
        const liveM = source === "native" ? AutoRunner.readLiveMetrics(liveB) : null;
        let effText = "--";
        let effSub = "";
        if (liveM && liveM.clicks > 0) {
          effText = Util.fmtPct(liveM.eff);
          effSub = liveM.total3BV > 0 ? `${liveM.solved3BV}/${liveM.total3BV} (${liveM.clicks}點)` : `${liveM.clicks}點`;
        } else {
          const totalSafeAll = Math.max(1, clone.width * clone.height - clone.num_bombs);
          const pctDone = ((revealedCount / totalSafeAll) * 100).toFixed(0);
          effText = `進度 ${pctDone}%`;
          effSub = `已開 ${revealedCount}/${totalSafeAll}`;
        }

        // 勝率估算：優先採用原版 BFDA 精確勝率，否則使用 2,500 局 5 折交叉驗證校準模型（Expert ECE 1.27%）
        let winRateText = "--";
        let winRateExact = false;
        let bestBfWin = 0;
        for (const t of liveB.tiles) {
          if (t.winRate && t.winRate > bestBfWin) bestBfWin = t.winRate;
        }
        if (bestBfWin > 0) {
          winRateText = `${(bestBfWin * 100).toFixed(1)}%`;
          winRateExact = true;
        } else if (minesRemaining <= 0 || coveredCount <= minesRemaining) {
          winRateText = "100.0%";
          winRateExact = true;
        } else {
          const totalSafeAll = Math.max(1, clone.width * clone.height - clone.num_bombs);
          const remSafe = Math.max(0, totalSafeAll - revealedCount);
          const bestSafeNow = isGuessState ? (strategicTop ? strategicTop.safety1 : pe.bestProbability || 0.5) : 1.0;
          const secSafeNow = isGuessState ? (strategicTop && strategicTop.safety2 > 0 ? strategicTop.safety2 : bestSafeNow) : 1.0;
          const hasUnavoidable5050 = Boolean(forced5050) || (typeof pe.checkForUnavoidable5050 === "function" && Boolean(pe.checkForUnavoidable5050()));
          const estWR = this.estimateCalibratedWinRate({
            remSafe,
            covered: coveredCount,
            minesRem: minesRemaining,
            totalSols,
            frontierCount: pe.witnessed ? pe.witnessed.length : 0,
            deadCount: deadSet.size,
            isGuess: isGuessState,
            has5050: hasUnavoidable5050,
            bestSafe: bestSafeNow,
            secSafe: secSafeNow
          });
          // 若同時在猜測局面且另存獨立必然 50/50（例如左上待猜＋右上孤立50/50），總勝率再乘上該孤立50/50存活率
          const finalWR = forced5050 && isGuessState ? Util.clamp(estWR * forced5050.prob, 0.005, 0.999) : estWR;
          winRateText = `~${(finalWR * 100).toFixed(1)}%`;
        }

        const statusText = forced5050
          ? `⚡ ${forced5050.kind} (${forced5050.primary.x},${forced5050.primary.y})`
          : allSafeCount > 0
            ? `安全 ${allSafeCount} 格${source === "mirror" ? " (獨立盤面)" : ""}`
            : `需猜測 (最高 ${((strategicTop?.safety1 || 0) * 100).toFixed(1)}%)`;

        const res = {
          valid: true,
          isOpening: false,
          source,
          mode: this.mode,
          width: clone.width,
          height: clone.height,
          mines: clone.num_bombs,
          bombsLeft: clone.bombs_left,
          revealedCount,
          safeCount: allSafeCount,
          effText,
          effSub,
          winRateText,
          winRateExact,
          solutionsCount: totalSols,
          solutionsText: this.formatBigIntSci(totalSols),
          statusText,
          forced5050,
          top10,
          tileProbs,
          boardSnapshot: clone
        };
        this.lastResult = res;
        UI.renderAdvisor(res);

        // 殘局精確 BFDA 同步（與原版 solver_main.js PLAY_BFDA_THRESHOLD = 1000 完全一致！獨立盤面／pro.html 亦可算精確勝率）
        if (
          isGuessState &&
          !winRateExact &&
          totalSols > 0n &&
          totalSols <= 1000n &&
          coveredCount <= 28 &&
          typeof WitnessWebIterator === "function" &&
          typeof Cruncher === "function" &&
          typeof BruteForceAnalysis === "function"
        ) {
          this.refineWithBFDA(clone, pe, sig);
        }
        return res;
      } catch (err) {
        console.error("[JSM Pro Suite] LiveAdvisor 分析失敗:", err);
        return null;
      } finally {
        console.log = origLog;
        this.busy = false;
      }
    },

    async refineWithBFDA(clone, pe, expectedSig) {
      const origLog = console.log;
      try {
        console.log = () => {};
        const allCovered = clone.tiles.filter((t) => t.isCovered() && !t.isSolverFoundBomb());
        if (allCovered.length === 0 || allCovered.length > 28) return;
        pe.generateIndependentWitnesses();
        const iterator = new WitnessWebIterator(pe, allCovered, -1);
        if (iterator.cycles > BruteForceGlobal.BRUTE_FORCE_CYCLES_THRESHOLD) return;
        const bruteForce = new Cruncher(clone, iterator);
        bruteForce.crunch();
        const bfda = new BruteForceAnalysis(bruteForce.allSolutions, iterator.tiles, 1000, false);
        await bfda.process();
        console.log = origLog;

        if (!bfda.completed || !bfda.bestTile || this.lastSig !== expectedSig || !this.lastResult) return;
        const res = this.lastResult;
        const winMap = new Map();
        for (const t of iterator.tiles) {
          if (t.winRate && t.winRate > 0) winMap.set(t.index, t.winRate);
        }
        if (bfda.winChance > 0) winMap.set(bfda.bestTile.index, bfda.winChance);
        for (const ot of bfda.allOtherBestTiles || []) {
          if (bfda.winChance > 0) winMap.set(ot.index, bfda.winChance);
        }

        res.winRateText = `${(bfda.winChance * 100).toFixed(1)}%`;
        res.winRateExact = true;

        // 在最高勝率模式下將 BFDA 精確最優格置頂並顯示精確勝率（除非已開啟必然 50/50 省時置頂）
        if (this.mode === "winrate" && Array.isArray(res.top10)) {
          for (const it of res.top10) {
            const w = winMap.get(it.tileIndex);
            if (w > 0) {
              it.bfdaWin = w;
              it.step2Desc = `BFDA精確勝率 ${(w * 100).toFixed(2)}%${it.safety2 ? ` | 2步${(it.safety2 * 100).toFixed(1)}%` : ""}`;
            }
          }
          const bestIdx = res.top10.findIndex((it) => it.x === bfda.bestTile.x && it.y === bfda.bestTile.y);
          const hasPin50 = res.top10[0] && res.top10[0].isForced5050;
          const insertPos = hasPin50 ? 1 : 0;
          if (bestIdx > insertPos) {
            const [item] = res.top10.splice(bestIdx, 1);
            res.top10.splice(insertPos, 0, item);
            res.top10.forEach((it, idx) => (it.rank = idx + 1));
          } else if (bestIdx < 0) {
            const p1 = pe.getProbability(bfda.bestTile);
            res.top10.splice(insertPos, 0, {
              rank: insertPos + 1,
              action: "clear",
              actionText: "BFDA精確",
              x: bfda.bestTile.x,
              y: bfda.bestTile.y,
              tileIndex: bfda.bestTile.index,
              tag: `${(p1 * 100).toFixed(1)}%`,
              safety1: p1,
              safety2: p1,
              bfdaWin: bfda.winChance,
              step2Desc: `BFDA精確勝率 ${(bfda.winChance * 100).toFixed(2)}%`,
              dead: bfda.allDead
            });
            res.top10 = res.top10.slice(0, 10).map((it, idx) => ({ ...it, rank: idx + 1 }));
          }
        }
        UI.renderAdvisor(res);
      } catch (_) {
        console.log = origLog;
      }
    },

    drawMirrorBoard(canvasId = "jsm-mirror-canvas") {
      const canvas = document.getElementById(canvasId);
      const res = this.lastResult;
      if (!canvas || !res || !res.boardSnapshot) return;
      const b = res.boardSnapshot;
      const W = b.width;
      const H = b.height;
      const isLarge = canvasId === "jsm-mirror-modal-canvas";
      const rootEl = document.getElementById("jsm-pro-root");
      const isWide = Boolean(rootEl && (rootEl.classList.contains("jp-wide-mode") || rootEl.classList.contains("jp-fullscreen")));
      const wrap = canvas.parentElement;
      const availW = wrap ? Math.max(280, wrap.clientWidth - 16) : 360;
      const availH = wrap && isWide ? Math.max(320, wrap.clientHeight - 16) : Math.max(240, Math.round(availW * 0.65));

      const showRuler = isWide || this.mirrorZoom >= 18 || availW >= 540;
      const padLeft = showRuler ? (H >= 100 ? 26 : 22) : 0;
      const padTop = showRuler ? 18 : 0;

      let ts;
      if (this.mirrorZoom > 0 && !isLarge) {
        ts = Util.clamp(Math.round(this.mirrorZoom), 6, 56);
      } else {
        const minTile = W > 50 || H > 50 ? 7 : 11;
        const maxTile = isLarge ? 40 : isWide ? 52 : 34;
        const fitW = Math.floor((availW - padLeft) / W);
        const fitH = Math.floor((availH - padTop) / H);
        ts = Util.clamp(Math.min(fitW, fitH), minTile, maxTile);
      }

      const cssW = padLeft + W * ts;
      const cssH = padTop + H * ts;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const bufW = Math.round(cssW * dpr);
      const bufH = Math.round(cssH * dpr);
      if (canvas.width !== bufW || canvas.height !== bufH) {
        canvas.width = bufW;
        canvas.height = bufH;
      }
      canvas.style.width = `${cssW}px`;
      canvas.style.height = `${cssH}px`;
      this.mirrorGeom = { padLeft, padTop, ts, W, H, cssW, cssH };

      const zoomLbl = document.getElementById("jp-adv-zoom-lbl");
      if (zoomLbl && !isLarge) {
        zoomLbl.textContent = this.mirrorZoom > 0 ? `${ts}px` : `自動(${ts}px)`;
      }

      const ctx = canvas.getContext("2d");
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);

      const numColors = {
        1: "#2563eb",
        2: "#16a34a",
        3: "#dc2626",
        4: "#312e81",
        5: "#991b1b",
        6: "#0d9488",
        7: "#7e22ce",
        8: "#475569"
      };

      // 建立 Top-10 查表與目前聚焦的動作（優先滑鼠懸停，其次點擊鎖定，最後為 Top #1）
      const rankMap = new Map();
      for (const item of res.top10 || []) {
        const key = `${item.x},${item.y}`;
        if (!rankMap.has(key)) rankMap.set(key, item);
      }
      const activeItem =
        (this.hoverRank > 0 ? (res.top10 || []).find((it) => it.rank === this.hoverRank) : null) ||
        (this.selectedCell ? (res.top10 || []).find((it) => it.x === this.selectedCell.x && it.y === this.selectedCell.y) : null) ||
        (res.top10 && res.top10.length > 0 ? res.top10[0] : null);

      // 在寬螢幕／放大模式下繪製清晰 X / Y 座標標尺，對照座標一目了然
      if (showRuler) {
        ctx.save();
        ctx.fillStyle = "#0f172a";
        ctx.fillRect(0, 0, cssW, padTop);
        ctx.fillRect(0, 0, padLeft, cssH);
        const focusX = this.selectedCell ? this.selectedCell.x : activeItem ? activeItem.x : -1;
        const focusY = this.selectedCell ? this.selectedCell.y : activeItem ? activeItem.y : -1;
        ctx.font = `700 ${Math.min(11, Math.max(8, Math.floor(ts * 0.42)))}px ui-monospace, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const xStep = ts < 10 ? 5 : ts < 16 ? 2 : 1;
        const yStep = ts < 10 ? 5 : ts < 16 ? 2 : 1;
        for (let x = 0; x < W; x++) {
          if (x !== focusX && x % xStep !== 0) continue;
          ctx.fillStyle = x === focusX ? "#facc15" : "#94a3b8";
          ctx.fillText(String(x), padLeft + (x + 0.5) * ts, padTop * 0.52);
        }
        for (let y = 0; y < H; y++) {
          if (y !== focusY && y % yStep !== 0) continue;
          ctx.fillStyle = y === focusY ? "#facc15" : "#94a3b8";
          ctx.fillText(String(y), padLeft * 0.5, padTop + (y + 0.5) * ts);
        }
        ctx.restore();
      }

      const flagTargetSet = new Set();
      const openTargetSet = new Set();
      const forced5050Set = new Set();
      if (res.forced5050 && Array.isArray(res.forced5050.tiles)) {
        for (const ft of res.forced5050.tiles) forced5050Set.add(`${ft.x},${ft.y}`);
      }
      if (activeItem && activeItem.action === "chord") {
        for (const ft of activeItem.flagTargets || []) flagTargetSet.add(`${ft.x},${ft.y}`);
        for (const ot of activeItem.openTargets || []) openTargetSet.add(`${ot.x},${ot.y}`);
      }

      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const tile = b.getTileXY(x, y);
          const px = padLeft + x * ts;
          const py = padTop + y * ts;
          const prob = res.tileProbs ? res.tileProbs[tile.index] : -1;

          if (tile.isCovered()) {
            ctx.fillStyle = tile.isFlagged() ? "#334155" : "#475569";
            ctx.fillRect(px, py, ts, ts);
            ctx.fillStyle = "rgba(255,255,255,0.22)";
            ctx.fillRect(px, py, ts, 1.5);
            ctx.fillRect(px, py, 1.5, ts);
            ctx.fillStyle = "rgba(2,6,23,0.45)";
            ctx.fillRect(px, py + ts - 1.5, ts, 1.5);
            ctx.fillRect(px + ts - 1.5, py, 1.5, ts);

            if (!tile.isFlagged() && prob === 1) {
              ctx.fillStyle = "rgba(34, 197, 94, 0.32)";
              ctx.fillRect(px + 1.5, py + 1.5, ts - 3, ts - 3);
            } else if (!tile.isFlagged() && prob === 0) {
              ctx.fillStyle = "rgba(239, 68, 68, 0.34)";
              ctx.fillRect(px + 1.5, py + 1.5, ts - 3, ts - 3);
            }

            if (tile.isFlagged()) {
              ctx.fillStyle = "#f8fafc";
              ctx.fillRect(px + ts * 0.48, py + ts * 0.22, Math.max(1.2, ts * 0.1), ts * 0.56);
              ctx.fillStyle = "#ef4444";
              ctx.beginPath();
              ctx.moveTo(px + ts * 0.52, py + ts * 0.2);
              ctx.lineTo(px + ts * 0.2, py + ts * 0.36);
              ctx.lineTo(px + ts * 0.52, py + ts * 0.5);
              ctx.closePath();
              ctx.fill();
            }
          } else {
            ctx.fillStyle = "#e2e8f0";
            ctx.fillRect(px, py, ts, ts);
            ctx.strokeStyle = "#cbd5e1";
            ctx.lineWidth = 0.8;
            ctx.strokeRect(px + 0.4, py + 0.4, ts - 0.8, ts - 0.8);

            const v = tile.getValue();
            if (v > 0 && ts >= 9) {
              ctx.fillStyle = numColors[v] || "#0f172a";
              ctx.font = `800 ${Math.max(7, Math.floor(ts * 0.68))}px ui-monospace, sans-serif`;
              ctx.textAlign = "center";
              ctx.textBaseline = "middle";
              ctx.fillText(String(v), px + ts / 2, py + ts / 2 + 0.5);
            }
          }

          // 若目前聚焦為「插旗+雙鍵 Chord」，清楚標出：紅框+旗子=要先插旗、綠框=會被一次開出
          const cellKey = `${x},${y}`;
          if (forced5050Set.has(cellKey)) {
            ctx.save();
            ctx.fillStyle = "rgba(244, 63, 94, 0.34)";
            ctx.fillRect(px + 1, py + 1, ts - 2, ts - 2);
            ctx.strokeStyle = "#f43f5e";
            ctx.lineWidth = 2;
            ctx.setLineDash([3, 2]);
            ctx.strokeRect(px + 1, py + 1, ts - 2, ts - 2);
            ctx.restore();
          }
          if (openTargetSet.has(cellKey)) {
            ctx.save();
            ctx.strokeStyle = "#22c55e";
            ctx.lineWidth = 2;
            ctx.strokeRect(px + 1, py + 1, ts - 2, ts - 2);
            ctx.restore();
          }
          if (flagTargetSet.has(cellKey)) {
            ctx.save();
            ctx.fillStyle = "rgba(239, 68, 68, 0.55)";
            ctx.fillRect(px + 1, py + 1, ts - 2, ts - 2);
            ctx.strokeStyle = "#fb923c";
            ctx.lineWidth = 2.2;
            ctx.strokeRect(px + 1, py + 1, ts - 2, ts - 2);
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(px + ts * 0.52, py + ts * 0.16, Math.max(1.4, ts * 0.12), ts * 0.68);
            ctx.fillStyle = "#fde047";
            ctx.beginPath();
            ctx.moveTo(px + ts * 0.56, py + ts * 0.16);
            ctx.lineTo(px + ts * 0.16, py + ts * 0.35);
            ctx.lineTo(px + ts * 0.56, py + ts * 0.52);
            ctx.closePath();
            ctx.fill();
            ctx.restore();
          }

          // 疊加 Top-10 推薦排名標記
          const rec = rankMap.get(cellKey);
          if (rec) {
            const isHover = this.hoverRank === rec.rank;
            const isTop1 = rec.rank === 1;
            const isTop3 = rec.rank <= 3;

            ctx.save();
            if (rec.action === "chord") {
              ctx.strokeStyle = isHover || isTop1 ? "#facc15" : "#38bdf8";
              ctx.lineWidth = isHover || isTop1 ? 2.4 : 1.6;
              ctx.strokeRect(px + 1, py + 1, ts - 2, ts - 2);
              ctx.fillStyle = isHover || isTop1 ? "#facc15" : "#38bdf8";
              const bw = Math.max(8, ts * 0.56);
              const bh = Math.max(8, ts * 0.5);
              ctx.fillRect(px + ts - bw, py, bw, bh);
              ctx.fillStyle = "#020617";
              ctx.font = `900 ${Math.max(7, Math.floor(ts * 0.42))}px sans-serif`;
              ctx.textAlign = "center";
              ctx.textBaseline = "middle";
              ctx.fillText(String(rec.rank), px + ts - bw / 2, py + bh / 2);
            } else {
              ctx.fillStyle = isTop1
                ? "rgba(250, 204, 21, 0.9)"
                : isTop3
                  ? "rgba(56, 189, 248, 0.88)"
                  : "rgba(15, 23, 42, 0.84)";
              const r = Math.max(4.5, ts * 0.42);
              ctx.beginPath();
              ctx.arc(px + ts / 2, py + ts / 2, r, 0, Math.PI * 2);
              ctx.fill();
              if (isHover || isTop1) {
                ctx.strokeStyle = isHover ? "#ffffff" : "#fef08a";
                ctx.lineWidth = 1.8;
                ctx.stroke();
              }
              ctx.fillStyle = isTop1 || isTop3 ? "#020617" : "#f8fafc";
              ctx.font = `900 ${Math.max(7, Math.floor(ts * 0.54))}px sans-serif`;
              ctx.textAlign = "center";
              ctx.textBaseline = "middle";
              ctx.fillText(String(rec.rank), px + ts / 2, py + ts / 2 + 0.5);
            }
            ctx.restore();
          }

          if (this.selectedCell && this.selectedCell.x === x && this.selectedCell.y === y) {
            ctx.strokeStyle = "#f43f5e";
            ctx.lineWidth = 2;
            ctx.strokeRect(px + 1, py + 1, ts - 2, ts - 2);
          }
        }
      }

      // 若目前聚焦項目是「插旗+雙鍵」，從雙鍵中心畫虛線連向待插旗目標
      if (activeItem && activeItem.action === "chord" && (activeItem.flagTargets || []).length > 0) {
        ctx.save();
        ctx.strokeStyle = "rgba(250, 204, 21, 0.92)";
        ctx.lineWidth = Math.max(1.6, ts * 0.08);
        ctx.setLineDash([4, 3]);
        const cx0 = padLeft + (activeItem.x + 0.5) * ts;
        const cy0 = padTop + (activeItem.y + 0.5) * ts;
        for (const ft of activeItem.flagTargets) {
          ctx.beginPath();
          ctx.moveTo(cx0, cy0);
          ctx.lineTo(padLeft + (ft.x + 0.5) * ts, padTop + (ft.y + 0.5) * ts);
          ctx.stroke();
        }
        ctx.restore();
      }
    },

    setAdvNotice(msg, color = "#94a3b8") {
      const el = document.getElementById("jp-adv-cell-tip");
      if (el) {
        el.textContent = msg;
        el.style.color = color;
      }
    },

    async executeRecommendation(item) {
      if (!item) {
        this.setAdvNotice("目前沒有可執行的推薦項目。", "#fbbf24");
        return false;
      }
      if (this.externalBoard) {
        this.setAdvNotice("目前為「外部獨立盤面」模式（唯讀），無法自動點擊外部視窗；請依獨立盤面標示（紅框插旗➔黃框點擊）操作，或按上方切回原版。", "#fbbf24");
        return false;
      }
      if (JSMBridge.isAnalyserMode()) {
        this.setAdvNotice("目前原版處於 Analyser 分析模式，無法直接遊玩點擊！請先至「⚡ 控制 ➔ 切至 Player」後再執行。", "#fbbf24");
        return false;
      }
      const b = JSMBridge.getBoard();
      const api = JSMBridge.getApiHandles();
      if (!b || !api.sendActionsMessage) {
        this.setAdvNotice("尚未連線到原版 Board 或 sendActionsMessage。", "#f87171");
        return false;
      }
      if (b.isGameover()) {
        this.setAdvNotice("本局已結束，請先開新局再點擊推薦格。", "#fbbf24");
        return false;
      }

      const unlocked = await JSMBridge.waitCanvasUnlocked(2500);
      if (!unlocked) {
        this.setAdvNotice("原版求解器忙碌中，請稍候再點。", "#fbbf24");
        return false;
      }

      if (item.action === "chord") {
        const w = b.getTileXY(item.x, item.y);
        if (!w || w.isCovered()) {
          this.setAdvNotice(`(${item.x},${item.y}) 尚未翻開，無法執行雙鍵，已自動重新分析。`, "#fbbf24");
          this.analyze(true);
          return false;
        }
        const actions = [];
        const targets = Array.isArray(item.flagTargets) ? item.flagTargets : [];
        let flagsWillBe = b.adjacentFlagsPlaced(w);
        for (const ft of targets) {
          const lt = b.getTileXY(ft.x, ft.y);
          if (lt && lt.isCovered() && !lt.isFlagged()) {
            actions.push({ index: lt.index, action: 2 });
            flagsWillBe++;
          }
        }
        if (flagsWillBe !== w.getValue()) {
          this.setAdvNotice(`(${item.x},${item.y}) 鄰近旗幟數不符（需 ${w.getValue()} 旗，目前預計 ${flagsWillBe} 旗），已重新分析避免誤觸。`, "#fbbf24");
          this.analyze(true);
          return false;
        }
        actions.push({ index: w.index, action: 3 });
        try {
          if (typeof canvasLocked !== "undefined") canvasLocked = true;
          if (typeof justPressedAnalyse !== "undefined") justPressedAnalyse = false;
        } catch (_) {}
        const fDesc = targets.length > 0 ? `已自動插旗 ${targets.map((t) => `(${t.x},${t.y})`).join("")} 並` : "";
        this.setAdvNotice(`✅ ${fDesc}雙鍵點擊 (${item.x},${item.y})！`, "#4ade80");
        await api.sendActionsMessage({ header: b.getMessageHeader(), actions });
        setTimeout(() => this.analyze(true), 120);
        return true;
      }

      const lt = b.getTileXY(item.x, item.y);
      if (!lt) return false;
      if (!lt.isCovered()) {
        this.setAdvNotice(`(${item.x},${item.y}) 已經翻開，已自動更新最新推薦。`, "#38bdf8");
        this.analyze(true);
        return false;
      }
      if (lt.isFlagged()) {
        this.setAdvNotice(`(${item.x},${item.y}) 目前插著旗子，請先取消旗幟再點擊。`, "#fbbf24");
        return false;
      }

      if (typeof b.isStarted === "function" && !b.isStarted()) b.setStarted();
      try {
        if (typeof canvasLocked !== "undefined") canvasLocked = true;
        if (typeof justPressedAnalyse !== "undefined") justPressedAnalyse = false;
      } catch (_) {}
      this.setAdvNotice(`✅ 已於本機 Player 點擊 #${item.rank || 1} (${item.x},${item.y})！`, "#4ade80");
      await api.sendActionsMessage({
        header: b.getMessageHeader(),
        actions: [{ index: lt.index, action: 1 }]
      });
      setTimeout(() => this.analyze(true), 120);
      return true;
    }
  };

  // ==========================================================================
  // 4.6 分析模式最近 100 場統計 vs 理想跑盤基準對比（與 ar_test.html 共用紀錄）
  // ==========================================================================
  const AnalysisStats = {
    range: "100",
    lastRecordedBoardId: null,

    IDEAL_BENCHMARKS: {
      "30x16x99_zero_winrate": { wr: 56.1, prog: 85.1, effWon: 81.5, clicksWon: 213.1, note: "2,170 局實測 (3,3) 純盲掃" },
      "30x16x99_zero_efficiency": { wr: 53.6, prog: 85.2, effWon: 116.5, clicksWon: 147.8, note: "500 局實測 (2,2) Safe Eff" },
      "30x16x99_zero_speed": { wr: 50.5, prog: 82.0, effWon: 81.9, clicksWon: 209.5, note: "正中央快速推進實測" },
      "30x16x99_safe_winrate": { wr: 41.5, prog: 71.0, effWon: 81.5, clicksWon: 214.0, note: "Classic (0,0) 純盲掃" },
      "30x16x99_safe_efficiency": { wr: 39.5, prog: 70.5, effWon: 114.5, clicksWon: 151.0, note: "Classic Safe Eff" },
      "30x16x99_safe_speed": { wr: 37.0, prog: 68.0, effWon: 81.5, clicksWon: 210.0, note: "Classic 快速推進" },
      "16x16x40_zero_winrate": { wr: 91.2, prog: 98.1, effWon: 80.5, clicksWon: 80.0, note: "330 局中級 Modern 實測" },
      "16x16x40_zero_efficiency": { wr: 89.1, prog: 98.0, effWon: 112.5, clicksWon: 56.4, note: "330 局中級 Modern Safe Eff" },
      "16x16x40_zero_speed": { wr: 88.0, prog: 97.5, effWon: 107.8, clicksWon: 59.2, note: "中級 Modern 極速推進" },
      "16x16x40_safe_winrate": { wr: 77.0, prog: 87.0, effWon: 84.7, clicksWon: 77.7, note: "400 局中級 Classic (0,0) 實測" },
      "16x16x40_safe_efficiency": { wr: 77.0, prog: 87.5, effWon: 111.9, clicksWon: 60.0, note: "400 局中級 Classic Safe Eff" },
      "16x16x40_safe_speed": { wr: 75.5, prog: 86.2, effWon: 106.5, clicksWon: 62.5, note: "中級 Classic 極速推進" },
      "9x9x10_zero_winrate": { wr: 97.0, prog: 99.7, effWon: 78.6, clicksWon: 18.8, note: "200 局初級 Modern 實測" },
      "9x9x10_zero_efficiency": { wr: 97.0, prog: 99.4, effWon: 108.3, clicksWon: 13.4, note: "200 局初級 Modern Safe Eff" },
      "9x9x10_zero_speed": { wr: 96.0, prog: 99.0, effWon: 79.0, clicksWon: 18.0, note: "初級 Modern 極速推進" },
      "9x9x10_safe_winrate": { wr: 92.0, prog: 93.6, effWon: 91.6, clicksWon: 17.3, note: "400 局初級 Classic (0,0) 實測" },
      "9x9x10_safe_efficiency": { wr: 92.0, prog: 94.5, effWon: 101.8, clicksWon: 15.3, note: "400 局初級 Classic Safe Eff" },
      "9x9x10_safe_speed": { wr: 91.0, prog: 93.2, effWon: 96.0, clicksWon: 16.5, note: "初級 Classic 極速推進" }
    },

    getIdealBaseline(w, h, m, isZero, mode) {
      if (AutoRunner.ruleMode === "ng") {
        const base = this.IDEAL_BENCHMARKS[`${w}x${h}x${m}_zero_${mode}`] || { effWon: mode === "efficiency" ? 114.0 : 80.0, clicksWon: 60.0 };
        return { wr: 100.0, prog: 100.0, effWon: base.effWon, clicksWon: base.clicksWon, note: "NG 無猜模式（100% 純邏輯）" };
      }
      const k = `${w}x${h}x${m}_${isZero ? "zero" : "safe"}_${mode}`;
      if (this.IDEAL_BENCHMARKS[k]) return this.IDEAL_BENCHMARKS[k];
      const N = Math.max(25, w * h);
      const d = Util.clamp(m / N, 0.05, 0.38);
      const safeN = Math.max(1, N - m);
      const baseWr = isZero
        ? Util.clamp(0.99 - Math.pow(d / 0.20625, 2.2) * 0.433, 0.05, 0.995)
        : Util.clamp(0.97 - Math.pow(d / 0.20625, 2.0) * 0.555, 0.03, 0.985);
      const wrScale = safeN > 460 ? Math.pow(baseWr, Math.pow(safeN / 381, 0.85)) : baseWr;
      const modeAdj = mode === "efficiency" ? 0.96 : mode === "speed" ? 0.92 : 1.0;
      const wr = +(Util.clamp(wrScale * modeAdj, 0.01, 0.995) * 100).toFixed(1);
      const prog = +(Util.clamp(wr / 100 + (1 - wr / 100) * 0.62, 0.1, 0.998) * 100).toFixed(1);
      const effWon = mode === "efficiency" ? 114.0 : 80.0;
      const clicksWon = +(Math.max(5, Math.round(safeN * 0.45)) / (effWon / 100)).toFixed(1);
      return { wr, prog, effWon, clicksWon, note: `自訂 ${w}×${h} (${m}雷) 基準` };
    },

    load() {
      return Util.loadJson(STORAGE_ANALYSIS_HIST, []);
    },

    record(entry) {
      const list = this.load();
      list.push({
        ts: Date.now(),
        source: entry.source || "pro",
        boardKey: `${entry.width}x${entry.height}x${entry.mines}`,
        width: entry.width,
        height: entry.height,
        mines: entry.mines,
        openingZero: Boolean(entry.openingZero),
        mode: entry.mode || LiveAdvisor.mode || "winrate",
        won: Boolean(entry.won),
        progress: Util.clamp(entry.progress || 0, 0, 1),
        solved3BV: Number(entry.solved3BV || 0),
        total3BV: Number(entry.total3BV || 0),
        actions: Math.max(1, Number(entry.actions || 1)),
        eff: Number(entry.eff || 0),
        ms: Math.max(0, Math.round(entry.ms || 0))
      });
      if (list.length > 500) list.splice(0, list.length - 500);
      Util.saveJson(STORAGE_ANALYSIS_HIST, list);
      this.render();
      notifyParentSync("history");
    },

    maybeRecordFinishedNative(b, m) {
      if (!b || !m || !m.gameover || AutoRunner.running) return;
      if (m.boardId !== null && m.boardId === this.lastRecordedBoardId) return;
      this.lastRecordedBoardId = m.boardId;
      const totalSafe = Math.max(1, b.width * b.height - b.num_bombs);
      const rev = b.tiles.reduce((acc, t) => acc + (!t.isCovered() ? 1 : 0), 0);
      this.record({
        source: IS_STANDALONE ? "pro" : "native",
        width: b.width,
        height: b.height,
        mines: b.num_bombs,
        openingZero: AutoRunner.openingZero,
        mode: LiveAdvisor.mode,
        won: Boolean(m.won),
        progress: m.won ? 1 : Util.clamp(rev / totalSafe, 0, 1),
        solved3BV: m.solved3BV,
        total3BV: m.total3BV,
        actions: Math.max(1, m.clicks),
        eff: m.eff,
        ms: 0
      });
    },

    render() {
      const tbody = document.getElementById("jp-an-cmp-body");
      if (!tbody) return;
      const b = JSMBridge.getBoard();
      const w = b ? b.width : 30;
      const h = b ? b.height : 16;
      const m = b ? b.num_bombs : 99;
      const curKey = `${w}x${h}x${m}`;
      const all = this.load().filter((r) => r.boardKey === curKey);
      const lim = this.range === "all" ? all.length : Number(this.range) || 100;
      const list = all.slice(-lim);
      const ideal = this.getIdealBaseline(w, h, m, AutoRunner.openingZero, LiveAdvisor.mode);

      const subEl = document.getElementById("jp-an-cmp-sub");
      if (subEl) {
        subEl.textContent = `${w}×${h} (${m}雷) ・ ${list.length}/${this.range === "all" ? all.length : lim} 場 ・ 對比 ${ideal.note}`;
      }

      const n = list.length;
      const wonList = list.filter((r) => r.won);
      const wins = wonList.length;
      const wr = n ? (wins / n) * 100 : NaN;
      const effWon = wins ? (wonList.reduce((a, r) => a + (r.eff || 0), 0) / wins) * 100 : NaN;
      const prog = n ? (list.reduce((a, r) => a + (r.progress || 0), 0) / n) * 100 : NaN;
      const clkWon = wins ? wonList.reduce((a, r) => a + (r.actions || 0), 0) / wins : NaN;

      let maxStreak = 0, curStreak = 0;
      for (const r of list) {
        if (r.won) { curStreak++; if (curStreak > maxStreak) maxStreak = curStreak; }
        else curStreak = 0;
      }

      const fmtDelta = (val, idVal, unit, invert = false) => {
        if (!Number.isFinite(val)) return `<span style="color:#64748b;">--</span>`;
        const d = val - idVal;
        const good = invert ? d <= 0.5 : d >= -0.5;
        const bad = invert ? d >= 5 : d <= -5;
        const col = good ? "#4ade80" : bad ? "#f87171" : "#38bdf8";
        return `<span style="color:${col};font-weight:700;">${d >= 0 ? "+" : ""}${d.toFixed(1)}${unit}</span>`;
      };

      const rows = [
        ["🏆 勝率", n ? `${wr.toFixed(1)}%` : "--", `${ideal.wr.toFixed(1)}%`, fmtDelta(wr, ideal.wr, "%")],
        ["⚡ 勝局效率", wins ? `${effWon.toFixed(1)}%` : "--", `${ideal.effWon.toFixed(1)}%`, fmtDelta(effWon, ideal.effWon, "%")],
        ["📈 場均進度", n ? `${prog.toFixed(1)}%` : "--", `${ideal.prog.toFixed(1)}%`, fmtDelta(prog, ideal.prog, "%")],
        ["🖱 勝局步數", wins ? `${clkWon.toFixed(1)}步` : "--", `${ideal.clicksWon.toFixed(1)}步`, fmtDelta(clkWon, ideal.clicksWon, "步", true)]
      ];
      tbody.innerHTML = rows
        .map(([lbl, act, idv, del]) => `<tr><td>${lbl}</td><td style="font-weight:800;color:#f8fafc;">${act}</td><td style="color:#94a3b8;">${idv}</td><td>${del}</td></tr>`)
        .join("");

      const footEl = document.getElementById("jp-an-cmp-foot");
      if (footEl) {
        footEl.textContent = n
          ? `實績：${wins}勝 ${n - wins}負（最長 ${maxStreak} 連勝 / 目前 ${curStreak} 連勝）｜與 AR 投影頁自動共用紀錄`
          : `尚無 ${curKey} 分析紀錄；在推薦頁完成對局或於 AR 投影頁遊玩即自動累計（也可手動點上方記勝/負）`;
      }
    },

    exportCsv() {
      const list = this.load();
      const rows = [["timestamp", "source", "board", "opening", "mode", "won", "progress", "solved3BV", "total3BV", "actions", "efficiency", "ms"]];
      for (const r of list) {
        rows.push([
          new Date(r.ts).toISOString(), r.source || "pro", r.boardKey,
          r.openingZero ? "zero" : "safe", r.mode || "winrate", r.won ? 1 : 0,
          (r.progress || 0).toFixed(4), r.solved3BV || 0, r.total3BV || 0,
          r.actions || 0, (r.eff || 0).toFixed(4), r.ms || 0
        ]);
      }
      const blob = new Blob([rows.map((x) => x.join(",")).join("\n")], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `jsm_analysis_100stats_${Date.now()}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  };

  // ==========================================================================
  // 5. 一鍵自動驗收測試模組
  // ==========================================================================
  const SelfTest = {
    lastReport: "",

    hasCanvasNonEmptyPixels(canvasId) {
      const c = document.getElementById(canvasId);
      if (!c || !c.width || !c.height) return false;
      const ctx = c.getContext("2d");
      const data = ctx.getImageData(0, 0, Math.min(c.width, 320), Math.min(c.height, 240)).data;
      for (let i = 3; i < data.length; i += 4) {
        if (data[i] > 0) return true;
      }
      return false;
    },

    async runAll() {
      const lines = [];
      const log = (s) => {
        lines.push(s);
        this.lastReport = lines.join("\n");
        UI.setTestOutput(this.lastReport);
      };

      log(`=== JSM Pro Suite 自動驗收測試 (v${SUITE_VERSION}) ===`);
      log(`時間: ${new Date().toLocaleString()}`);
      log(`網址: ${location.href}`);

      // Test 1: 偵測原版 Board、Tile 方法、API 與控制項綁定
      const b = JSMBridge.getBoard();
      const api = JSMBridge.getApiHandles();
      const ctrl = JSMBridge.findControls();
      const apiReady = Boolean(api.renderTiles && api.doAnalysis && api.updateMineCount && api.switchToAnalysis && api.getGame);
      const ctrlReady = Boolean(
        ctrl.newGameBtn && ctrl.analyseBtn && ctrl.switchToAnalyserBtn && ctrl.switchToPlayerBtn &&
        ctrl.styleSel && ctrl.overlaySel && ctrl.autoPlayChk && ctrl.acceptGuessesChk
      );

      if (b && apiReady && ctrlReady) {
        const d = JSMBridge.getBoardDims(b);
        const t0 = JSMBridge.getTile(b, 0, 0);
        const tProto = t0 ? Object.getOwnPropertyNames(Object.getPrototypeOf(t0)).slice(0, 14).join(",") : "null";
        log(`[PASS] 測試1 Board與原版API綁定: ${d.width}x${d.height} (雷=${d.mines})`);
        log(`       Tile原型方法: ${tProto}`);
      } else {
        log(`[FAIL] 測試1 Board與原版API綁定: board=${Boolean(b)} apiReady=${apiReady} ctrlReady=${ctrlReady}`);
      }
      log(
        `       API狀態: renderTiles=${api.renderTiles ? "OK" : "無"} | doAnalysis=${api.doAnalysis ? "OK" : "無"} | updateMineCount=${api.updateMineCount ? "OK" : "無"} | switchToAnalysis=${api.switchToAnalysis ? "OK" : "無"} | getGame=${api.getGame ? "OK" : "無"}`
      );
      log(
        `       控制項: NewGame=${ctrl.newGameBtn ? "OK" : "無"} | Analyse=${ctrl.analyseBtn ? "OK" : "無"} | AutoPlay=${ctrl.autoPlayChk ? "OK" : "無"} | AcceptGuess=${ctrl.acceptGuessesChk ? "OK" : "無"} | Style=${ctrl.styleSel ? "OK" : "無"} | Overlay=${ctrl.overlaySel ? "OK" : "無"}`
      );

      // Test 2: 驗證合成 11 種 3D 磚塊 + 原版實際貼圖 (resources/images/*.png) 讀色分類準確率
      try {
        const c = document.createElement("canvas");
        c.width = 330;
        c.height = 30;
        const ctx = c.getContext("2d", { willReadFrequently: true });
        const samples = [
          { lbl: "H", raised: true, fg: null },
          { lbl: "F", raised: true, fg: "#ff1010", pole: true },
          { lbl: 0, raised: false, fg: null },
          { lbl: 1, raised: false, fg: "#0000ff" },
          { lbl: 2, raised: false, fg: "#008000" },
          { lbl: 3, raised: false, fg: "#ff0000" },
          { lbl: 4, raised: false, fg: "#000080" },
          { lbl: 5, raised: false, fg: "#800000" },
          { lbl: 6, raised: false, fg: "#008080" },
          { lbl: 7, raised: false, fg: "#000000" },
          { lbl: 8, raised: false, fg: "#787878" }
        ];
        samples.forEach((s, i) => {
          const x = i * 30;
          ctx.fillStyle = "#c0c0c0";
          ctx.fillRect(x, 0, 30, 30);
          if (s.raised) {
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(x, 0, 30, 3);
            ctx.fillRect(x, 0, 3, 30);
            ctx.fillStyle = "#7b7b7b";
            ctx.fillRect(x, 27, 30, 3);
            ctx.fillRect(x + 27, 0, 3, 30);
          } else {
            ctx.strokeStyle = "#808080";
            ctx.strokeRect(x + 0.5, 0.5, 29, 29);
          }
          if (s.pole) {
            ctx.fillStyle = "#000000";
            ctx.fillRect(x + 14, 8, 3, 14);
            ctx.fillStyle = s.fg;
            ctx.fillRect(x + 8, 7, 10, 8);
          } else if (s.fg) {
            ctx.fillStyle = s.fg;
            ctx.font = "bold 20px sans-serif";
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillText(String(s.lbl), x + 15, 16);
          }
        });
        const img = ctx.getImageData(0, 0, 330, 30);
        const savedProf = ScreenCapture.colorProfiles;
        ScreenCapture.colorProfiles = {};
        let okCnt = 0;
        const fails = [];
        samples.forEach((s, i) => {
          const got = ScreenCapture.classifyTile(img.data, 330, i * 30, 0, 30, 30, 30);
          if (got === s.lbl) okCnt++;
          else fails.push(`${s.lbl}->${got}`);
        });

        // 額外用原版實際圖片貼圖 (images[0..8], HIDDEN=10, FLAGGED=11) 交叉驗證
        let spriteOk = 11;
        let spriteReport = "";
        try {
          if (typeof images !== "undefined" && Array.isArray(images) && images.length >= 12) {
            const sc = document.createElement("canvas");
            sc.width = 11 * 24;
            sc.height = 24;
            const sctx = sc.getContext("2d", { willReadFrequently: true });
            const spriteCases = [
              { lbl: "H", idx: 10 },
              { lbl: "F", idx: 11 },
              { lbl: 0, idx: 0 },
              { lbl: 1, idx: 1 },
              { lbl: 2, idx: 2 },
              { lbl: 3, idx: 3 },
              { lbl: 4, idx: 4 },
              { lbl: 5, idx: 5 },
              { lbl: 6, idx: 6 },
              { lbl: 7, idx: 7 },
              { lbl: 8, idx: 8 }
            ];
            spriteCases.forEach((scItem, i) => sctx.drawImage(images[scItem.idx], i * 24, 0, 24, 24));
            const simg = sctx.getImageData(0, 0, sc.width, sc.height);
            let sOk = 0;
            const sFails = [];
            spriteCases.forEach((scItem, i) => {
              const got = ScreenCapture.classifyTile(simg.data, sc.width, i * 24, 0, 24, 24, 24);
              if (got === scItem.lbl) sOk++;
              else sFails.push(`${scItem.lbl}->${got}`);
            });
            spriteOk = sOk;
            spriteReport = ` | 原版貼圖: ${sOk}/11${sFails.length ? " (" + sFails.join(", ") + ")" : ""}`;
          }
        } catch (_) {}

        ScreenCapture.colorProfiles = savedProf;
        const pass2 = okCnt === 11 && spriteOk === 11;
        log(
          `[${pass2 ? "PASS" : "WARN"}] 測試2 預設HSV+對比讀色分類: 合成3D ${okCnt}/11${fails.length ? " (誤差: " + fails.join(", ") + ")" : ""}${spriteReport}`
        );
      } catch (err) {
        log(`[FAIL] 測試2 HSV讀色異常: ${err.message || err}`);
      }

      // Test 3: 注入 100% 合法且含安全格推導與邊界機率的測試盤面至 Analyser，驗證重繪、求解與防清除
      if (b) {
        const d = JSMBridge.getBoardDims(b);
        const rows = Math.max(4, d.height || 16);
        const cols = Math.max(4, d.width || 30);
        const mines = d.mines > 5 ? d.mines : 99;

        // 合法測試盤面：
        // row0: 0 0 1 H ...
        // row1: 0 1 2 H ...
        // row2: 1 2 F H ...
        // (2,2)=F，(2,0)=1 => {(3,0),(3,1)} 有1雷，搭配 (2,1)=2 與 (2,2)=F => (3,2) 必為100%安全！同理 (2,3) 必為100%安全！
        const testGrid = Array.from({ length: rows }, () => Array(cols).fill("H"));
        testGrid[0][0] = 0; testGrid[0][1] = 0; testGrid[0][2] = 1;
        testGrid[1][0] = 0; testGrid[1][1] = 1; testGrid[1][2] = 2;
        testGrid[2][0] = 1; testGrid[2][1] = 2; testGrid[2][2] = "F";

        const syncRes = await JSMBridge.syncGridToAnalyser(testGrid, mines, { tolerant: true });
        const curB = JSMBridge.getBoard();
        const t00 = JSMBridge.getTile(curB, 0, 0);
        const t22 = JSMBridge.getTile(curB, 2, 2);
        const t32 = JSMBridge.getTile(curB, 3, 2);
        const t30 = JSMBridge.getTile(curB, 3, 0);

        const stateOk = Boolean(
          t00 && !t00.isCovered() && t00.getValue() === 0 &&
          t22 && t22.isCovered() && t22.isFlagged() &&
          curB && curB.bombs_left === mines - 1
        );
        const solverOk = Boolean(
          t32 && t32.probability === 1 &&
          t30 && t30.probability > 0 && t30.probability < 1
        );
        const hintsCanvasId = IS_STANDALONE ? "jsm-mirror-canvas" : "myHints";
        if (IS_STANDALONE) LiveAdvisor.analyze(true);
        const hintsPainted = this.hasCanvasNonEmptyPixels(hintsCanvasId);

        // 等待 1.2 秒確認定時器不會清空提示層
        await Util.sleep(1200);
        const hintsPersisted = this.hasCanvasNonEmptyPixels(hintsCanvasId);

        const allPass = Boolean(syncRes.ok && syncRes.valid && stateOk && solverOk && hintsPainted && hintsPersisted);
        log(`[${allPass ? "PASS" : "FAIL"}] 測試3 Analyser同步、重繪與求解驗收: ${syncRes.message}`);
        log(
          `       驗證細節: 格狀態=${stateOk ? "OK" : "FAIL"} | 機率推導((3,2)安全=${t32 ? t32.probability : "?"} / (3,0)=${t30 ? Number(t30.probability).toFixed(2) : "?"})=${solverOk ? "OK" : "FAIL"} | 畫布著色=${hintsPainted ? "OK" : "FAIL"} | 1.2s後提示留存=${hintsPersisted ? "OK" : "FAIL"}`
        );
      } else {
        log(`[SKIP] 測試3 Analyser同步寫入: 因未偵測到 Board 略過`);
      }

      log(`=== 驗收完成 ===`);
    }
  };

  // ==========================================================================
  // 6. 可拖曳位置／縮放面板 ＋ 高清放大對齊編輯視窗 UI
  // ==========================================================================
  const UI = {
    activeTab: "adv",
    collapsed: false,
    layout: Util.loadJson(STORAGE_LAYOUT, { floating: false, fullscreen: false, width: 420, height: 760, left: null, top: 24 }),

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
          margin: 0 !important;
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
          width: 420px;
          max-width: 100vw !important;
          height: 100vh;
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
        #jsm-pro-root.jp-floating {
          border: 1px solid #38bdf8 !important;
          border-radius: 12px !important;
          box-shadow: 0 18px 48px rgba(0, 0, 0, 0.72) !important;
          overflow: hidden !important;
        }
        #jsm-pro-root.jp-fullscreen {
          top: 0 !important;
          left: 0 !important;
          right: 0 !important;
          bottom: 0 !important;
          width: 100vw !important;
          height: 100vh !important;
          border: none !important;
          border-radius: 0 !important;
          box-shadow: none !important;
        }
        #jsm-pro-resize-left {
          position: absolute !important;
          left: -4px !important;
          top: 0 !important;
          bottom: 0 !important;
          width: 8px !important;
          cursor: ew-resize !important;
          z-index: 10 !important;
        }
        #jsm-pro-resize-right {
          position: absolute !important;
          right: -4px !important;
          top: 0 !important;
          bottom: 16px !important;
          width: 8px !important;
          cursor: ew-resize !important;
          z-index: 10 !important;
          display: none;
        }
        #jsm-pro-resize-bottom {
          position: absolute !important;
          left: 0 !important;
          right: 16px !important;
          bottom: -4px !important;
          height: 8px !important;
          cursor: ns-resize !important;
          z-index: 10 !important;
          display: none;
        }
        #jsm-pro-resize-br {
          position: absolute !important;
          right: 0 !important;
          bottom: 0 !important;
          width: 18px !important;
          height: 18px !important;
          cursor: nwse-resize !important;
          z-index: 12 !important;
          background: linear-gradient(135deg, transparent 50%, #38bdf8 50%) !important;
          opacity: 0.9 !important;
          display: none;
        }
        #jsm-pro-root.jp-floating:not(.jp-fullscreen) #jsm-pro-resize-right,
        #jsm-pro-root.jp-floating:not(.jp-fullscreen) #jsm-pro-resize-bottom,
        #jsm-pro-root.jp-floating:not(.jp-fullscreen) #jsm-pro-resize-br { display: block !important; }
        #jsm-pro-root.jp-fullscreen #jsm-pro-resize-left { display: none !important; }
        /* 寬視窗／全螢幕雙欄分析工作區：左側大盤面高清顯示，右側儀表板＋完整 Top-10 */
        #jsm-pro-root.jp-wide-mode #jp-pane-adv:not(.jp-hidden) {
          display: grid !important;
          grid-template-columns: minmax(0, 1fr) minmax(335px, 410px) !important;
          grid-template-rows: auto minmax(0, 1fr) !important;
          grid-template-areas:
            "board dash"
            "board top10" !important;
          gap: 10px !important;
          min-height: 100% !important;
          height: 100% !important;
        }
        #jsm-pro-root.jp-wide-mode #jp-adv-dash-card { grid-area: dash !important; }
        #jsm-pro-root.jp-wide-mode #jp-adv-board-card {
          grid-area: board !important;
          height: 100% !important;
          min-height: 0 !important;
        }
        #jsm-pro-root.jp-wide-mode #jp-adv-board-stage {
          flex: 1 !important;
          min-height: 0 !important;
          overflow: auto !important;
          align-items: center !important;
        }
        #jsm-pro-root.jp-wide-mode #jp-adv-top10-card {
          grid-area: top10 !important;
          min-height: 0 !important;
        }
        #jsm-pro-root.jp-wide-mode #jp-adv-table-wrap {
          max-height: none !important;
          flex: 1 !important;
        }
        #jsm-pro-root *, #jsm-pro-root *::before, #jsm-pro-root *::after,
        #jsm-cap-modal *, #jsm-cap-modal *::before, #jsm-cap-modal *::after {
          box-sizing: border-box !important;
        }
        #jsm-pro-root button, #jsm-cap-modal button {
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
        #jsm-pro-root button:hover, #jsm-cap-modal button:hover { filter: brightness(1.14); }
        #jsm-pro-root input:not([type="checkbox"]), #jsm-pro-root select, #jsm-pro-root textarea,
        #jsm-cap-modal input:not([type="checkbox"]), #jsm-cap-modal select {
          background: #0f172a !important;
          color: #f8fafc !important;
          border: 1px solid #334155 !important;
          border-radius: 6px !important;
          padding: 5px 8px !important;
          font-size: 12px !important;
          min-width: 0 !important;
        }
        #jsm-pro-root input[type="checkbox"], #jsm-cap-modal input[type="checkbox"] {
          width: 15px !important;
          height: 15px !important;
          margin: 0 !important;
          accent-color: #38bdf8 !important;
          cursor: pointer !important;
        }
        .jp-header {
          display: flex !important;
          align-items: center !important;
          justify-content: space-between !important;
          gap: 6px !important;
          padding: 10px 12px !important;
          background: #0f172a !important;
          border-bottom: 1px solid #1e293b !important;
          user-select: none !important;
        }
        #jsm-pro-root.jp-floating .jp-header { cursor: move !important; }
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
          grid-template-columns: repeat(5, minmax(0, 1fr)) !important;
          gap: 3px !important;
          padding: 6px 6px !important;
          background: #0f172a !important;
          border-bottom: 1px solid #1e293b !important;
        }
        #jsm-pro-root button.jp-tab-btn {
          padding: 6px 4px !important;
          font-size: 11px !important;
        }
        #jsm-pro-root button.jp-tab-btn.active {
          background: #0284c7 !important;
          border-color: #38bdf8 !important;
          color: #ffffff !important;
        }
        .jp-adv-table {
          width: 100% !important;
          border-collapse: collapse !important;
          font-size: 11px !important;
          background: #0b1120 !important;
        }
        #jsm-pro-root .jp-adv-table tr,
        #jsm-pro-root .jp-adv-table tr:nth-child(even),
        #jsm-pro-root .jp-adv-table tr:nth-child(odd) {
          background-color: #0b1120 !important;
        }
        #jsm-pro-root .jp-adv-table th {
          text-align: left !important;
          color: #94a3b8 !important;
          font-weight: 700 !important;
          padding: 4px 5px !important;
          border: none !important;
          border-bottom: 1px solid #1e293b !important;
          background: #0f172a !important;
        }
        #jsm-pro-root .jp-adv-table td {
          padding: 4px 5px !important;
          border: none !important;
          border-bottom: 1px solid #1e293b !important;
          color: #e2e8f0 !important;
          background: transparent !important;
          text-align: left !important;
        }
        #jsm-pro-root .jp-adv-row { cursor: pointer !important; }
        #jsm-pro-root .jp-adv-row:hover td { background: rgba(56, 189, 248, 0.16) !important; }
        #jsm-pro-root .jp-adv-row.jp-rank-1 td { background: rgba(250, 204, 21, 0.12) !important; }
        .jp-rank-badge {
          display: inline-flex !important;
          align-items: center !important;
          justify-content: center !important;
          width: 18px !important;
          height: 18px !important;
          border-radius: 999px !important;
          font-size: 10px !important;
          font-weight: 800 !important;
          background: #1e293b !important;
          color: #f8fafc !important;
        }
        .jp-rank-badge.r1 { background: #facc15 !important; color: #020617 !important; }
        .jp-rank-badge.r2, .jp-rank-badge.r3 { background: #38bdf8 !important; color: #020617 !important; }
        .jp-rank-badge.r50 { background: #f43f5e !important; color: #ffffff !important; }
        #jsm-pro-root .jp-adv-row.jp-row-5050 td { background: rgba(244, 63, 94, 0.16) !important; }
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
        #jsm-pro-root button.jp-btn-green, #jsm-cap-modal button.jp-btn-green { background: #16a34a !important; border-color: #22c55e !important; }
        #jsm-pro-root button.jp-btn-amber, #jsm-cap-modal button.jp-btn-amber { background: #d97706 !important; border-color: #f59e0b !important; }
        #jsm-pro-root button.jp-btn-red, #jsm-cap-modal button.jp-btn-red { background: #dc2626 !important; border-color: #ef4444 !important; }
        #jsm-pro-root button.jp-btn-blue, #jsm-cap-modal button.jp-btn-blue { background: #0284c7 !important; border-color: #38bdf8 !important; }
        #jsm-pro-root button.jp-btn-purple, #jsm-cap-modal button.jp-btn-purple { background: #7c3aed !important; border-color: #a78bfa !important; }
        .jp-pre {
          background: #020617 !important;
          border: 1px solid #1e293b !important;
          border-radius: 7px !important;
          padding: 8px !important;
          font: 11px/1.45 ui-monospace, SFMono-Regular, monospace !important;
          color: #cbd5e1 !important;
          white-space: pre-wrap !important;
          word-break: break-all !important;
          max-height: 300px !important;
          overflow-y: auto !important;
          margin: 0 !important;
        }
        #jsm-cap-modal {
          position: fixed !important;
          inset: 0 !important;
          z-index: 1000000 !important;
          background: rgba(2, 6, 23, 0.84) !important;
          backdrop-filter: blur(4px) !important;
          display: flex;
          align-items: center !important;
          justify-content: center !important;
          padding: 16px !important;
          font-family: system-ui, -apple-system, "Segoe UI", sans-serif !important;
          color: #e2e8f0 !important;
        }
        #jsm-cap-modal.jp-hidden,
        #jsm-pro-root .jp-hidden,
        .jp-hidden {
          display: none !important;
        }
        #jsm-cap-modal-box {
          width: 94vw !important;
          max-width: 1320px !important;
          height: 92vh !important;
          background: #0b1120 !important;
          border: 1px solid #38bdf8 !important;
          border-radius: 14px !important;
          box-shadow: 0 24px 64px rgba(0, 0, 0, 0.8) !important;
          display: flex !important;
          flex-direction: column !important;
          overflow: hidden !important;
        }
        .jp-modal-bar {
          display: flex !important;
          flex-wrap: wrap !important;
          align-items: center !important;
          justify-content: space-between !important;
          gap: 8px !important;
          padding: 10px 14px !important;
          background: #0f172a !important;
          border-bottom: 1px solid #1e293b !important;
        }
        .jp-modal-main {
          flex: 1 !important;
          min-height: 0 !important;
          display: grid !important;
          grid-template-columns: minmax(0, 1fr) 270px !important;
          gap: 10px !important;
          padding: 10px !important;
          overflow: hidden !important;
        }
        .jp-modal-stage {
          background: #020617 !important;
          border: 1px solid #1e293b !important;
          border-radius: 10px !important;
          display: flex !important;
          align-items: center !important;
          justify-content: center !important;
          overflow: hidden !important;
          position: relative !important;
        }
        #jsm-cap-modal-canvas {
          max-width: 100% !important;
          max-height: 100% !important;
          width: auto !important;
          height: auto !important;
          display: block !important;
        }
        .jp-modal-side {
          display: flex !important;
          flex-direction: column !important;
          gap: 8px !important;
          overflow-y: auto !important;
        }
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
        <div id="jsm-pro-resize-left" title="拖曳左緣調整寬度"></div>
        <div id="jsm-pro-resize-right" title="拖曳右緣調整寬度"></div>
        <div id="jsm-pro-resize-bottom" title="拖曳底緣調整高度"></div>
        <div id="jsm-pro-resize-br" title="拖曳右下角自由放大縮小"></div>
        <div id="jp-drag-header" class="jp-header" style="${IS_EMBED ? "padding:6px 12px !important;min-height:36px !important;" : ""}">
          <div style="${IS_EMBED ? "display:flex;align-items:center;gap:8px;" : ""}">
            <div class="jp-title" style="${IS_EMBED ? "font-size:13px !important;" : ""}">${IS_EMBED ? "🧭 工作站引擎" : "⚡ JSM Pro Suite"}</div>
            <div class="jp-ver">v${SUITE_VERSION}</div>
          </div>
          <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap;">
            <span id="jp-conn-badge" class="jp-pill" style="background:#451a03;color:#fbbf24;">偵測中...</span>
            ${
              IS_STANDALONE
                ? `<select id="jp-sa-board-preset" title="快速切換練習盤面尺寸" style="padding:3px 6px !important;font-size:11px !important;">
                     <option value="30x16x99">30×16 (99雷)</option>
                     <option value="16x16x40">16×16 (40雷)</option>
                     <option value="9x9x10">9×9 (10雷)</option>
                     <option value="100x100x3000">100×100 (3000雷)</option>
                   </select>`
                : ""
            }
            <button id="jp-open-ar-btn" class="jp-btn-purple ${IS_EMBED ? "jp-hidden" : ""}" title="開啟方案A：實景AR疊加投影＋永遠置頂懸浮小窗(PiP)測試頁" style="padding:4px 7px !important;font-size:11px !important;">🎯 AR投影頁</button>
            ${
              IS_STANDALONE
                ? `<button id="jp-open-orig-btn" class="${IS_EMBED ? "jp-hidden" : ""}" title="開啟原版 JSMinesweeper 頁面" style="padding:4px 7px !important;font-size:11px !important;">原版</button>`
                : `<button id="jp-open-pro-btn" title="開啟乾淨獨立全螢幕工作站 (pro.html)" style="padding:4px 7px !important;font-size:11px !important;">獨立頁</button>`
            }
            <button id="jp-float-btn" class="${IS_STANDALONE ? "jp-hidden" : ""}" title="切換浮動可移動／自由縮放視窗" style="padding:4px 7px !important;font-size:11px !important;">🗗 浮動</button>
            <button id="jp-full-btn" class="${IS_STANDALONE ? "jp-hidden" : ""}" title="一鍵放大至全螢幕雙欄高清分析（按 ESC 還原）" style="padding:4px 7px !important;font-size:11px !important;">⛶ 全螢幕</button>
            <button id="jp-close-btn" class="${IS_STANDALONE ? "jp-hidden" : ""}" title="收合面板" style="padding:4px 8px !important;">✕</button>
          </div>
        </div>
        <div class="jp-tabs ${IS_EMBED ? "jp-hidden" : ""}">
          <button class="jp-tab-btn active" data-tab="adv">🧭 推薦</button>
          <button class="jp-tab-btn" data-tab="run">🚀 跑盤</button>
          <button class="jp-tab-btn" data-tab="cap">📺 擷取</button>
          <button class="jp-tab-btn" data-tab="ctrl">⚡ 控制</button>
          <button class="jp-tab-btn" data-tab="diag">🔧 診斷</button>
        </div>
        <div class="jp-body">
          <div id="jp-pane-adv" class="jp-pane" style="display:flex;flex-direction:column;gap:8px;">
            <div id="jp-adv-dash-card" class="jp-card">
              <div class="jp-card-title">
                <span>📊 即時局勢儀表板（含第 1 步開局）</span>
                <span id="jp-adv-status" class="jp-pill" style="background:#0f172a;color:#38bdf8;">分析中...</span>
              </div>
              <div class="jp-grid-4">
                <div class="jp-stat">
                  <div class="jp-stat-lbl">即時效率</div>
                  <div id="jp-adv-eff" class="jp-stat-val" style="color:#4ade80;">--</div>
                </div>
                <div class="jp-stat">
                  <div class="jp-stat-lbl">即時勝率</div>
                  <div id="jp-adv-win" class="jp-stat-val" style="color:#fbbf24;">--</div>
                </div>
                <div class="jp-stat">
                  <div class="jp-stat-lbl">剩餘組合數</div>
                  <div id="jp-adv-sols" class="jp-stat-val" style="color:#38bdf8;font-size:12px !important;">--</div>
                </div>
                <div class="jp-stat">
                  <div class="jp-stat-lbl">剩雷 / 安全</div>
                  <div id="jp-adv-safe" class="jp-stat-val" style="color:#e2e8f0;font-size:12px !important;">--</div>
                </div>
              </div>
              <div class="jp-grid-3" id="jp-rule-grid" style="margin-bottom:4px;">
                <button class="jp-rule-btn jp-btn-blue" data-rule="classic" title="minesweeper.online 標準盤（首手僅安全、建議角落 (0,0) 開局）">🌐 標準盤 (Classic)</button>
                <button class="jp-rule-btn" data-rule="modern" title="Modern 首手必開空（建議 (3,3) 或 (2,2) 開局）">✨ 開空盤 (Modern)</button>
                <button class="jp-rule-btn" data-rule="ng" title="無猜模式 NG（100% 純邏輯、自動關閉 50/50 早猜）">🧩 無猜 (NG)</button>
              </div>
              <div class="jp-grid-3">
                <button class="jp-adv-mode-btn jp-btn-blue" data-advmode="winrate" title="穩贏優先（最高勝率）：開局依規則自動選最佳點，中局以2步存活與殘局BFDA最優為主">🏆 穩贏優先</button>
                <button class="jp-adv-mode-btn" data-advmode="efficiency" title="省步高效（最高效率）：中局優先高收益插旗雙鍵與開空白，猜測仍以安全率與BFDA優先">⚡ 省步高效</button>
                <button class="jp-adv-mode-btn" data-advmode="speed" title="極速推進（最短用時）：中局追求最快大面積展開">⏱ 極速推進</button>
              </div>
              <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;background:#0b1120;border:1px solid #1e293b;border-radius:6px;padding:5px 8px;">
                <input id="jp-adv-zero" type="checkbox" style="display:none;">
                <label style="display:flex;align-items:center;gap:5px;cursor:pointer;font-size:11px;color:#fda4af;" title="當盤面出現無法靠其他格解開的孤立／必然 50/50 時，主動排至 #1 並提示先賭以節省時間（不影響最終勝率）">
                  <input id="jp-adv-early5050" type="checkbox" checked> ⚡ 必然50/50先猜省時
                </label>
                <div style="display:inline-flex;align-items:center;gap:4px;" title="BFDA 殘局暴力展開上限（預設 1,000 最順；自訂安全上限 10,000）">
                  <span style="font-size:11px;color:#93c5fd;font-weight:700;">🧠 BFDA</span>
                  <select id="jp-bfda-preset" style="padding:2px 4px;font-size:11px;">
                    <option value="1000" selected>1,000 (推薦)</option>
                    <option value="3000">3,000 (深度)</option>
                    <option value="5000">5,000 (極限)</option>
                    <option value="0">關閉</option>
                    <option value="custom">自訂</option>
                  </select>
                  <input id="jp-bfda-custom" type="number" min="0" max="10000" step="500" value="1000" class="jp-hidden" style="width:58px;padding:2px 4px;font-size:11px;">
                </div>
              </div>
              <div id="jp-adv-5050-bar" class="jp-hidden" style="background:rgba(136,19,55,0.45);border:1px solid #f43f5e;border-radius:7px;padding:6px 8px;display:flex;align-items:center;justify-content:space-between;gap:6px;">
                <div id="jp-adv-5050-txt" style="font-size:11px;color:#fecdd3;line-height:1.35;"></div>
                <button id="jp-adv-5050-go" class="jp-btn-red" style="padding:4px 8px !important;font-size:11px !important;white-space:nowrap !important;">🎲 先猜省時</button>
              </div>
              <div id="jp-adv-capbar" class="jp-hidden" style="background:#0f172a;border:1px solid #38bdf8;border-radius:7px;padding:6px;display:flex;flex-direction:column;gap:5px;">
                <div style="display:flex;align-items:center;justify-content:space-between;font-size:11px;color:#38bdf8;">
                  <span>📡 外部螢幕擷取連動中</span>
                  <span id="jp-adv-cap-mode" style="color:#4ade80;">同步原版+獨立盤面</span>
                </div>
                <div class="jp-grid-4">
                  <button id="jp-adv-cap-once" class="jp-btn-green" style="padding:4px 5px !important;font-size:10px !important;">📸 擷取</button>
                  <button id="jp-adv-cap-loop" style="padding:4px 5px !important;font-size:10px !important;">🔄 即時(關)</button>
                  <button id="jp-adv-cap-mirror" style="padding:4px 5px !important;font-size:10px !important;">🪞 僅獨立</button>
                  <button id="jp-adv-cap-modal" style="padding:4px 5px !important;font-size:10px !important;">🔍 調框</button>
                </div>
              </div>
            </div>

            <div id="jp-adv-board-card" class="jp-card">
              <div class="jp-card-title" style="flex-wrap:wrap;gap:4px;">
                <span>🪞 獨立顯示盤面（①推薦 / 🚩紅框待插旗）</span>
                <div style="display:flex;align-items:center;gap:3px;flex-wrap:wrap;">
                  <button id="jp-adv-zout" title="縮小盤面格子" style="padding:2px 6px !important;font-size:10px !important;">－</button>
                  <button id="jp-adv-zfit" title="重置為自動適應視窗大小" style="padding:2px 6px !important;font-size:10px !important;"><span id="jp-adv-zoom-lbl">自動</span></button>
                  <button id="jp-adv-zin" title="放大盤面格子（最高 56px/格）" style="padding:2px 6px !important;font-size:10px !important;">＋</button>
                  <button id="jp-adv-full-btn" class="jp-btn-purple ${IS_STANDALONE ? "jp-hidden" : ""}" title="切換全螢幕高清雙欄分析" style="padding:2px 7px !important;font-size:10px !important;">⛶ 全螢幕</button>
                  <button id="jp-adv-refresh" style="padding:2px 7px !important;font-size:10px !important;">🔄 重算</button>
                  <button id="jp-adv-source" style="padding:2px 7px !important;font-size:10px !important;">原版盤面</button>
                </div>
              </div>
              <div id="jp-adv-board-stage" style="background:#020617;border:1px solid #1e293b;border-radius:7px;padding:6px;display:flex;justify-content:center;overflow:auto;">
                <canvas id="jsm-mirror-canvas" width="360" height="192" style="display:block;cursor:pointer;"></canvas>
              </div>
              <div id="jp-adv-cell-tip" style="font-size:11.5px;color:#cbd5e1;background:#091020;border:1px solid #1e293b;border-radius:7px;padding:6px 8px;">${
                IS_STANDALONE
                  ? "💡 提示：雙擊盤面格子可直接翻開／雙鍵、右鍵插旗；也可直接按 Ctrl+V 貼上外部遊戲截圖，或點右上角「🎯 AR投影頁」開啟實景置頂小窗！"
                  : "滑鼠移至排行可預覽位置與插旗箭頭；點「⛶ 全螢幕」或「🗗 浮動」可自由放大檢視（附座標尺）。"
              }</div>
            </div>

            <div id="jp-adv-top10-card" class="jp-card">
              <div class="jp-card-title">
                <span>🏅 2步前瞻推薦點擊 Top 10</span>
                <div style="display:flex;gap:4px;">
                  <button id="jp-adv-newgame" class="jp-btn-blue" style="padding:2px 7px !important;font-size:10px !important;" title="依目前優先級與開局規則開啟新局">🔄 依優先級開新局</button>
                  <button id="jp-adv-play1" class="jp-btn-green" style="padding:2px 8px !important;font-size:10px !important;">▶ 在本機點 #1</button>
                </div>
              </div>
              <div id="jp-adv-table-wrap" style="max-height:245px;overflow-y:auto;border:1px solid #1e293b;border-radius:7px;">
                <table class="jp-adv-table">
                  <thead>
                    <tr>
                      <th style="width:24px;">#</th>
                      <th style="width:74px;">動作/座標</th>
                      <th style="width:42px;">安全</th>
                      <th>下一步進度與插旗指引</th>
                      <th style="width:30px;">執行</th>
                    </tr>
                  </thead>
                  <tbody id="jp-adv-tbody">
                    <tr><td colspan="5" style="text-align:center !important;color:#64748b !important;">等待盤面載入...</td></tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <div id="jp-pane-run" class="jp-pane jp-hidden" style="display:flex;flex-direction:column;gap:10px;">
            <div class="jp-card">
              <div class="jp-card-title">
                <span>🎯 一鍵最佳開局與策略目標</span>
                <span id="jp-run-state" class="jp-pill" style="background:#1e293b;color:#94a3b8;">待命中</span>
              </div>
              <div class="jp-grid-3">
                <button class="jp-goal-btn jp-btn-blue" data-goal="winrate" title="最高勝率：(3,3)+首手開空+純盲掃">🏆 最高勝率</button>
                <button class="jp-goal-btn" data-goal="efficiency" title="最高效率：(2,2)+首手開空+Safe Eff">⚡ 最高效率</button>
                <button class="jp-goal-btn" data-goal="speed" title="最短用時：正中央+首手開空+批次全清">⏱ 最短用時</button>
              </div>
              <div id="jp-goal-note" style="font-size:11px;color:#38bdf8;background:#0b1120;border:1px solid #1e293b;border-radius:6px;padding:6px 8px;">
                30×16 實測勝率最高 (~55.7%)：(3,3) 黃金點 ＋ 首手必開空 ＋ 純盲掃（關閉 Fast mode 保留完整 50/50 與長遠風險評估）
              </div>
              <div class="jp-grid-2">
                <div>
                  <div class="jp-stat-lbl">開局起手座標</div>
                  <select id="jp-open-sel" style="width:100%;margin-top:3px;">
                    <option value="pos_3_3" selected>🏆 (3,3) 黃金點（最高勝率）</option>
                    <option value="pos_2_2">⚡ (2,2) 內縮2（最高效率）</option>
                    <option value="center">⏱ 正中央（用時最短/最大首開）</option>
                    <option value="pos_0_0">📐 (0,0) 角落（Classic首選）</option>
                    <option value="pos_1_1">📍 (1,1) 次角落</option>
                    <option value="pos_4_4">📍 (4,4) 深內縮</option>
                    <option value="pos_7_4">📍 (7,4) 象限點</option>
                    <option value="auto">🤖 原版自動（預設角落）</option>
                    <option value="custom">✏️ 自訂 (X, Y)</option>
                  </select>
                </div>
                <div>
                  <div class="jp-stat-lbl">求解風格（連動原版）</div>
                  <select id="jp-style-sel" style="width:100%;margin-top:3px;">
                    <option value="no_flagging" selected>🛡 純盲掃 (No Flagging)</option>
                    <option value="efficiency">⚡ 最高效率 (Safe Eff)</option>
                    <option value="nf_efficiency">🎯 盲掃效率 (NF Eff)</option>
                    <option value="flagging">🚩 標準插旗 (Flagging)</option>
                  </select>
                </div>
              </div>
              <div id="jp-custom-open-row" class="jp-grid-2 jp-hidden">
                <div><div class="jp-stat-lbl">自訂起手 X (欄, 0起)</div><input id="jp-open-x" type="number" min="0" max="249" value="3" style="width:100%;margin-top:2px;"></div>
                <div><div class="jp-stat-lbl">自訂起手 Y (列, 0起)</div><input id="jp-open-y" type="number" min="0" max="249" value="3" style="width:100%;margin-top:2px;"></div>
              </div>
              <div class="jp-grid-2">
                <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                  <input id="jp-run-zero" type="checkbox" checked> 首手必開空 (Modern)
                </label>
                <div>
                  <div class="jp-stat-lbl">局間間隔 (ms)</div>
                  <input id="jp-delay-inp" type="number" min="20" max="3000" value="60" style="width:100%;margin-top:2px;">
                </div>
              </div>
              <div class="jp-grid-2">
                <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                  <input id="jp-run-guess" type="checkbox" checked> 接受猜測 (Accept guesses)
                </label>
                <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                  <input id="jp-run-fast" type="checkbox"> 快速模式 (Fast mode)
                </label>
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
              <div style="display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:4px;">
                <button class="jp-rng-btn" data-rng="session">本次</button>
                <button class="jp-rng-btn" data-rng="10">近10</button>
                <button class="jp-rng-btn" data-rng="50">近50</button>
                <button class="jp-rng-btn" data-rng="100">近100</button>
                <button class="jp-rng-btn jp-btn-blue" data-rng="all">全部</button>
              </div>
              <div class="jp-grid-4">
                <div class="jp-stat"><div class="jp-stat-lbl">勝率</div><div id="jp-st-win" class="jp-stat-val">0.0%</div></div>
                <div class="jp-stat"><div class="jp-stat-lbl">平均效率</div><div id="jp-st-eff" class="jp-stat-val" style="color:#4ade80;">0.0%</div></div>
                <div class="jp-stat"><div class="jp-stat-lbl">勝局均時</div><div id="jp-st-sec" class="jp-stat-val" style="color:#38bdf8;">0.0s</div></div>
                <div class="jp-stat"><div class="jp-stat-lbl">場數</div><div id="jp-st-cnt" class="jp-stat-val">0</div></div>
              </div>
            </div>

            <div class="jp-card" style="border-color:#0284c7;">
              <div class="jp-card-title" style="flex-wrap:wrap;gap:4px;">
                <span>📊 分析模式近 100 場 vs 理想跑盤對比</span>
                <div style="display:flex;gap:3px;">
                  <button id="jp-an-win" class="jp-btn-green" style="padding:2px 6px !important;font-size:10px !important;">✅ 記勝</button>
                  <button id="jp-an-loss" class="jp-btn-red" style="padding:2px 6px !important;font-size:10px !important;">💥 記負</button>
                  <button id="jp-an-csv" style="padding:2px 6px !important;font-size:10px !important;">⬇ CSV</button>
                  <button id="jp-an-clr" style="padding:2px 6px !important;font-size:10px !important;">🗑</button>
                </div>
              </div>
              <div id="jp-an-cmp-sub" style="font-size:10.5px;color:#38bdf8;">30×16 (99雷) ・ 0/100 場</div>
              <table class="jp-adv-table">
                <thead>
                  <tr>
                    <th>項目</th>
                    <th>近100場實績</th>
                    <th>理想跑盤</th>
                    <th>差距 Δ</th>
                  </tr>
                </thead>
                <tbody id="jp-an-cmp-body">
                  <tr><td colspan="4" style="text-align:center !important;color:#64748b !important;">載入中...</td></tr>
                </tbody>
              </table>
              <div id="jp-an-cmp-foot" style="font-size:10.5px;color:#94a3b8;">與 AR 投影頁自動共用紀錄</div>
            </div>
          </div>

          <div id="jp-pane-cap" class="jp-pane jp-hidden" style="display:flex;flex-direction:column;gap:10px;">
            <div class="jp-card">
              <div class="jp-card-title"><span>📺 外部盤面擷取 ➔ 送入原版 JSM</span></div>
              <div class="jp-grid-3">
                <button id="jp-cap-share" class="jp-btn-blue">📡 分享螢幕</button>
                <button id="jp-cap-img-btn" class="jp-btn-purple" title="選擇截圖檔或直接按 Ctrl+V 貼上截圖">🖼️ 匯入截圖</button>
                <button id="jp-cap-stop" class="jp-btn-red">⏹ 停止分享</button>
              </div>
              <input id="jp-cap-img-file" type="file" accept="image/*" class="jp-hidden">
              <button id="jp-cap-open-modal" class="jp-btn-purple" style="width:100% !important;">🔍 開啟放大對齊與盤面編輯視窗（拖框 / 1px微調 / 學習色樣）</button>
              <div class="jp-grid-3">
                <button id="jp-cap-auto" title="自動掃描全畫面找出棋盤位置與自訂欄×列數">🤖 自動辨識盤面</button>
                <button id="jp-cap-autodim-roi" title="根據目前已框好的紅框自動計算自訂欄×列數">📐 紅框算格數</button>
                <button id="jp-cap-snap" title="在紅框附近 1px 精準吸附格線">🧲 框內吸附</button>
              </div>
              <div class="jp-grid-2">
                <button id="jp-cap-once" class="jp-btn-green">📸 單次送入 JSM</button>
                <button id="jp-cap-loop">🔄 即時同步（關）</button>
              </div>
              <div class="jp-grid-3">
                <div><div class="jp-stat-lbl">欄(寬 5~120)</div><input id="jp-cap-cols" type="number" value="30" min="5" max="120" style="width:100%;"></div>
                <div><div class="jp-stat-lbl">列(高 5~120)</div><input id="jp-cap-rows" type="number" value="16" min="5" max="120" style="width:100%;"></div>
                <div><div class="jp-stat-lbl">雷數(1~9999)</div><input id="jp-cap-mines" type="number" value="99" min="1" max="9999" style="width:100%;"></div>
              </div>
              <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                <input id="jp-cap-autodim" type="checkbox" checked> 🤖 自動偵測自訂盤面格數（支援 5×5～120×120、最高 9999 雷）
              </label>
              <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                <input id="jp-cap-tol" type="checkbox" checked> 啟用局部矛盾容錯（自動忽略游標誤判格）
              </label>
              <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                <input id="jp-cap-mirror-only" type="checkbox" ${IS_STANDALONE ? "checked" : ""}> 🪞 僅顯示於「獨立盤面＋Top10推薦」（不覆蓋原版左側）
              </label>
              <button id="jp-cap-goto-adv" class="jp-btn-blue" style="width:100% !important;">🧭 切至「推薦」分頁看即時獨立盤面與 Top-10 排行</button>
              <canvas id="jsm-cap-preview" width="380" height="220" style="width:100%;height:auto;border:1px solid #334155;border-radius:7px;cursor:crosshair;"></canvas>
              <div id="jp-cap-status" style="font-size:11px;color:#38bdf8;word-break:break-word;">待命：分享畫面後建議按紫色「🔍 開啟放大對齊與盤面編輯視窗」，可精準拖拉 8 個角點與微調 1px 格線。</div>
            </div>
          </div>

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

          <div id="jp-pane-diag" class="jp-pane jp-hidden" style="display:flex;flex-direction:column;gap:10px;">
            <div class="jp-card">
              <div class="jp-card-title"><span>🧪 一鍵自動驗收測試</span></div>
              <div class="jp-grid-2">
                <button id="jp-test-run" class="jp-btn-green">🧪 開始一鍵自動驗收</button>
                <button id="jp-test-copy" class="jp-btn-blue">📋 複製測試報告</button>
              </div>
              <pre id="jp-test-out" class="jp-pre">點擊「🧪 開始一鍵自動驗收」即可自動檢查原版 Board 連線、Analyser 寫入重繪、求解觸發與讀色分類。</pre>
            </div>

            <div class="jp-card">
              <div class="jp-card-title"><span>🔬 開局座標同種子實測對比</span></div>
              <div class="jp-grid-3">
                <div>
                  <div class="jp-stat-lbl">每點局數</div>
                  <select id="jp-bench-n" style="width:100%;margin-top:2px;">
                    <option value="10">10 局</option>
                    <option value="20" selected>20 局</option>
                    <option value="50">50 局</option>
                    <option value="100">100 局</option>
                  </select>
                </div>
                <div>
                  <div class="jp-stat-lbl">首手規則</div>
                  <select id="jp-bench-rule" style="width:100%;margin-top:2px;">
                    <option value="zero" selected>Modern 開空</option>
                    <option value="safe">Classic 安全</option>
                  </select>
                </div>
                <div>
                  <div class="jp-stat-lbl">求解風格</div>
                  <select id="jp-bench-style" style="width:100%;margin-top:2px;">
                    <option value="no_flagging" selected>純盲掃</option>
                    <option value="efficiency">Safe Eff</option>
                    <option value="flagging">標準插旗</option>
                  </select>
                </div>
              </div>
              <div class="jp-grid-2">
                <button id="jp-bench-run" class="jp-btn-purple">▶ 開始實測 5 個開局</button>
                <button id="jp-bench-stop" class="jp-btn-red">⏹ 停止實測</button>
              </div>
              <div class="jp-grid-3">
                <button id="jp-bench-apply-win" style="font-size:11px !important;">套用🏆勝率王</button>
                <button id="jp-bench-apply-eff" style="font-size:11px !important;">套用⚡效率王</button>
                <button id="jp-bench-apply-spd" style="font-size:11px !important;">套用⏱最快王</button>
              </div>
              <pre id="jp-bench-out" class="jp-pre">可即時在目前盤面尺寸下用同種子比較 (0,0)、(2,2)、(3,3)、(4,4)、正中央的勝率、效率、點擊數與回合數。</pre>
            </div>
          </div>
        </div>
      `;
      document.body.appendChild(root);

      const modal = document.createElement("div");
      modal.id = "jsm-cap-modal";
      modal.className = "jp-hidden";
      modal.innerHTML = `
        <div id="jsm-cap-modal-box">
          <div class="jp-modal-bar">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <strong style="color:#38bdf8;font-size:14px;">🔍 高清盤面框線對齊與色樣編輯器</strong>
              <button id="jp-m-auto">🤖 自動辨識盤面</button>
              <button id="jp-m-autodim-roi">📐 依紅框算格數</button>
              <button id="jp-m-snap">🧲 框內吸附對齊</button>
              <button id="jp-m-zoom">🔎 放大紅框內部（關）</button>
              <button id="jp-m-labels" class="jp-btn-blue">🏷 辨識標籤（開）</button>
              <button id="jp-m-pick">🎯 點格學習色樣（關）</button>
              <button id="jp-m-sync" class="jp-btn-green">📸 立即送入原版 JSM</button>
            </div>
            <button id="jp-m-close" class="jp-btn-red">✕ 關閉編輯視窗</button>
          </div>
          <div class="jp-modal-main">
            <div class="jp-modal-stage">
              <canvas id="jsm-cap-modal-canvas" width="1024" height="600"></canvas>
            </div>
            <div class="jp-modal-side">
              <div class="jp-card">
                <div class="jp-card-title"><span>📐 紅框像素精準座標</span></div>
                <div class="jp-grid-2">
                  <div><div class="jp-stat-lbl">左 X (px)</div><input id="jp-roi-x" type="number" style="width:100%;"></div>
                  <div><div class="jp-stat-lbl">上 Y (px)</div><input id="jp-roi-y" type="number" style="width:100%;"></div>
                  <div><div class="jp-stat-lbl">寬 W (px)</div><input id="jp-roi-w" type="number" style="width:100%;"></div>
                  <div><div class="jp-stat-lbl">高 H (px)</div><input id="jp-roi-h" type="number" style="width:100%;"></div>
                </div>
                <div class="jp-stat-lbl" style="margin-top:4px;">移動位置（1px / 鍵盤方向鍵）</div>
                <div class="jp-grid-4">
                  <button data-nudge="0,-1,0,0">↑</button>
                  <button data-nudge="0,1,0,0">↓</button>
                  <button data-nudge="-1,0,0,0">←</button>
                  <button data-nudge="1,0,0,0">→</button>
                </div>
                <div class="jp-stat-lbl">調整寬高（±1px / Shift+方向鍵）</div>
                <div class="jp-grid-4">
                  <button data-nudge="0,0,-1,0">寬-1</button>
                  <button data-nudge="0,0,1,0">寬+1</button>
                  <button data-nudge="0,0,0,-1">高-1</button>
                  <button data-nudge="0,0,0,1">高+1</button>
                </div>
                <div class="jp-grid-4">
                  <button data-nudge="0,0,-5,0">寬-5</button>
                  <button data-nudge="0,0,5,0">寬+5</button>
                  <button data-nudge="0,0,0,-5">高-5</button>
                  <button data-nudge="0,0,0,5">高+5</button>
                </div>
              </div>

              <div class="jp-card">
                <div class="jp-card-title">
                  <span>🎨 點格修正與色樣學習</span>
                  <button id="jp-m-reset-prof" style="padding:2px 6px !important;font-size:10px !important;">重置色樣</button>
                </div>
                <div id="jp-m-cell-info" style="font-size:11px;color:#fbbf24;">開啟「🎯 點格學習色樣」或「🔎 放大紅框內部」後，點畫布中任一辨識錯的格子再按下方正確值即可學會配色！</div>
                <div class="jp-grid-4">
                  <button class="jp-learn-btn" data-val="H">H 未開</button>
                  <button class="jp-learn-btn" data-val="F">F 旗子</button>
                  <button class="jp-learn-btn" data-val="0">0 空白</button>
                  <button class="jp-learn-btn" data-val="1">1</button>
                  <button class="jp-learn-btn" data-val="2">2</button>
                  <button class="jp-learn-btn" data-val="3">3</button>
                  <button class="jp-learn-btn" data-val="4">4</button>
                  <button class="jp-learn-btn" data-val="5">5</button>
                  <button class="jp-learn-btn" data-val="6">6</button>
                  <button class="jp-learn-btn" data-val="7">7</button>
                  <button class="jp-learn-btn" data-val="8">8</button>
                </div>
              </div>
              <div style="font-size:11px;color:#94a3b8;padding:0 2px;">
                操作秘訣：先在完整畫面拖動 8 個黃色角點貼齊盤面四邊 ➔ 點「🧲 框內吸附對齊」➔ 切「🔎 放大紅框內部」檢查每格辨識標籤是否準確！
              </div>
            </div>
          </div>
        </div>
      `;
      document.body.appendChild(modal);

      if (IS_STANDALONE) {
        this.layout.fullscreen = true;
        this.layout.floating = false;
        const saPreset = document.getElementById("jp-sa-board-preset");
        const initB = JSMBridge.getBoard();
        if (saPreset && initB) {
          const k = `${initB.width}x${initB.height}x${initB.num_bombs}`;
          if (Array.from(saPreset.options).some((o) => o.value === k)) saPreset.value = k;
        }
      }
      this.applyPanelLayout();
      this.bindEvents();
      this.updateCapButtons();
      // 預設同步 Modern 首手必開空至原版 #gameTypeZero，確保外部擷取與開局第1步皆採最佳現代開局
      const nativeZero = document.getElementById("gameTypeZero");
      if (nativeZero) nativeZero.checked = Boolean(AutoRunner.openingZero);
      this.syncStrategyControls();
      this.renderStats();
      this.refreshConnectionBadge();
      LiveAdvisor.startPolling();
      // 啟動初期較密集輪詢，直到原版圖片載入完畢建立 board 後自然銜接
      addInterval(() => this.refreshConnectionBadge(), 600);
    },

    renderAdvisor(res) {
      if (!res) return;
      const $ = (id) => document.getElementById(id);
      if ($("jp-adv-status")) $("jp-adv-status").textContent = res.statusText || "--";
      if ($("jp-adv-eff")) {
        $("jp-adv-eff").textContent = res.effText || "--";
        $("jp-adv-eff").title = res.effSub || "";
      }
      if ($("jp-adv-win")) {
        $("jp-adv-win").textContent = res.winRateText || "--";
        $("jp-adv-win").title = res.winRateExact
          ? "原版 BFDA 暴力樹精確勝率（或終局）"
          : "2,500 局 5 折交叉驗證校準模型（Expert 校準誤差 ±1.3%，含精確 2 步存活率）";
      }
      if ($("jp-adv-sols")) {
        $("jp-adv-sols").textContent = res.solutionsText || "--";
        $("jp-adv-sols").title = res.solutionsCount !== null ? `精確值：${String(res.solutionsCount)}` : "";
      }
      if ($("jp-adv-safe")) {
        $("jp-adv-safe").textContent = `雷${res.bombsLeft} / 安${res.safeCount}`;
      }
      if ($("jp-adv-source")) {
        $("jp-adv-source").textContent = res.source === "mirror" ? "外部獨立盤面 (切回原版)" : "原版盤面";
        $("jp-adv-source").classList.toggle("jp-btn-purple", res.source === "mirror");
      }

      document.querySelectorAll("#jsm-pro-root .jp-adv-mode-btn").forEach((btn) => {
        btn.classList.remove("jp-btn-blue", "jp-btn-green", "jp-btn-purple");
        if (btn.dataset.advmode === LiveAdvisor.mode) {
          btn.classList.add(LiveAdvisor.mode === "winrate" ? "jp-btn-blue" : LiveAdvisor.mode === "efficiency" ? "jp-btn-green" : "jp-btn-purple");
        }
      });

      const canExecLocal = res.source !== "mirror" && !JSMBridge.isAnalyserMode();
      if ($("jp-adv-play1")) {
        $("jp-adv-play1").textContent = canExecLocal ? "▶ 在本機點 #1" : "👁 僅供預覽";
        $("jp-adv-play1").classList.toggle("jp-btn-green", canExecLocal);
      }

      const f50Bar = $("jp-adv-5050-bar");
      if (f50Bar) {
        if (res.forced5050 && res.forced5050.primary) {
          const p50 = res.forced5050.primary;
          const pairStr = (res.forced5050.tiles || []).slice(0, 4).map((ft) => `(${ft.x},${ft.y})`).join(" / ");
          f50Bar.classList.remove("jp-hidden");
          if ($("jp-adv-5050-txt")) {
            $("jp-adv-5050-txt").textContent = `⚡ ${res.forced5050.kind}：${pairStr}（存活 ${(res.forced5050.prob * 100).toFixed(1)}%，無法靠別格解開 ➔ 早猜可省時間！）`;
          }
          if ($("jp-adv-5050-go")) {
            $("jp-adv-5050-go").textContent = canExecLocal ? `🎲 先猜 (${p50.x},${p50.y})` : `👁 標記 (${p50.x},${p50.y})`;
          }
        } else {
          f50Bar.classList.add("jp-hidden");
        }
      }

      const top1 = res.top10 && res.top10.length > 0 ? res.top10[0] : null;
      if (top1 && top1.action === "chord" && (top1.flagTargets || []).length > 0) {
        const fCoords = top1.flagTargets.map((ft) => `(${ft.x},${ft.y})`).join("、");
        LiveAdvisor.setAdvNotice(`🚩 #1 操作指引：先在紅框 ${fCoords} 插旗 ➔ 再雙鍵點擊 (${top1.x},${top1.y}) 開出 ${(top1.openTargets || []).length} 格！`, "#fbbf24");
      }

      const tbody = $("jp-adv-tbody");
      if (tbody) {
        if (!res.top10 || res.top10.length === 0) {
          tbody.innerHTML = `<tr><td colspan="5" style="text-align:center !important;color:#94a3b8 !important;">${res.valid ? "無可執行推薦格" : res.statusText}</td></tr>`;
        } else {
          tbody.innerHTML = res.top10
            .map((it) => {
              const badgeCls = it.isForced5050 ? "r50" : it.rank === 1 ? "r1" : it.rank === 2 ? "r2" : it.rank === 3 ? "r3" : "";
              const rowCls = it.isForced5050 ? "jp-row-5050" : it.rank === 1 ? "jp-rank-1" : "";
              const safeColor = it.safety1 === 1 ? "#4ade80" : it.safety1 >= 0.8 ? "#38bdf8" : it.safety1 >= 0.6 ? "#fbbf24" : "#f87171";
              return `<tr class="jp-adv-row ${rowCls}" data-rank="${it.rank}" data-x="${it.x}" data-y="${it.y}">
                <td><span class="jp-rank-badge ${badgeCls}">${it.rank}</span></td>
                <td><strong style="color:#f8fafc;">(${it.x},${it.y})</strong><div style="font-size:9px;color:#94a3b8;">${it.actionText}</div></td>
                <td style="color:${safeColor} !important;font-weight:700;">${(it.safety1 * 100).toFixed(it.safety1 === 1 ? 0 : 1)}%</td>
                <td style="font-size:10px;color:#cbd5e1 !important;">${it.step2Desc}</td>
                <td><button class="jp-adv-exec-btn ${canExecLocal ? "jp-btn-green" : ""}" data-rank="${it.rank}" title="在本機 Player 執行此步" style="padding:2px 6px !important;font-size:10px !important;">▶</button></td>
              </tr>`;
            })
            .join("");

          tbody.querySelectorAll(".jp-adv-row").forEach((tr) => {
            const rank = Number(tr.dataset.rank);
            const item = res.top10.find((x) => x.rank === rank);
            tr.addEventListener("mouseenter", () => {
              LiveAdvisor.hoverRank = rank;
              LiveAdvisor.drawMirrorBoard();
              if (!item) return;
              if (item.action === "chord" && (item.flagTargets || []).length > 0) {
                const fCoords = item.flagTargets.map((ft) => `(${ft.x},${ft.y})`).join("、");
                LiveAdvisor.setAdvNotice(`🚩 #${item.rank} 操作指引：先在紅框 ${fCoords} 插旗 ➔ 再雙鍵 (${item.x},${item.y}) 開 ${(item.openTargets || []).length} 格`, "#fbbf24");
              } else {
                LiveAdvisor.setAdvNotice(`#${item.rank} (${item.x},${item.y}) ${item.actionText}｜1步安全 ${(item.safety1 * 100).toFixed(1)}%｜${item.step2Desc}`, "#38bdf8");
              }
            });
            tr.addEventListener("mouseleave", () => {
              LiveAdvisor.hoverRank = -1;
              LiveAdvisor.drawMirrorBoard();
            });
            tr.addEventListener("click", (ev) => {
              if (ev.target && ev.target.closest(".jp-adv-exec-btn")) return;
              if (!item) return;
              LiveAdvisor.selectedCell = { x: item.x, y: item.y };
              LiveAdvisor.drawMirrorBoard();
              if (item.action === "chord" && (item.flagTargets || []).length > 0) {
                const fCoords = item.flagTargets.map((ft) => `(${ft.x},${ft.y})`).join("、");
                LiveAdvisor.setAdvNotice(`已鎖定 #${item.rank}：🚩 先插旗 ${fCoords} ➔ 雙鍵 (${item.x},${item.y})（按右側 ▶ 可在本機自動執行）`, "#fbbf24");
              } else {
                LiveAdvisor.setAdvNotice(`已鎖定 #${item.rank} (${item.x},${item.y})｜按右側 ▶ 或雙擊此列可在本機 Player 執行`, "#38bdf8");
              }
            });
            tr.addEventListener("dblclick", () => {
              if (item) LiveAdvisor.executeRecommendation(item);
            });
          });

          tbody.querySelectorAll(".jp-adv-exec-btn").forEach((btn) => {
            btn.addEventListener("click", (ev) => {
              ev.stopPropagation();
              const rank = Number(btn.dataset.rank);
              const item = res.top10.find((x) => x.rank === rank);
              if (item) LiveAdvisor.executeRecommendation(item);
            });
          });
        }
      }

      LiveAdvisor.drawMirrorBoard();
      if (res.isOpening && res.source === "native" && res.top10 && res.top10.length > 0) {
        LiveAdvisor.scheduleNativeStep0Highlight();
      }
    },

    syncStrategyControls() {
      const $ = (id) => document.getElementById(id);
      document.querySelectorAll("#jsm-pro-root .jp-goal-btn").forEach((btn) => {
        const g = btn.dataset.goal;
        btn.classList.remove("jp-btn-blue", "jp-btn-green", "jp-btn-amber", "jp-btn-purple");
        if (g === AutoRunner.goal) {
          btn.classList.add(g === "winrate" ? "jp-btn-blue" : g === "efficiency" ? "jp-btn-green" : "jp-btn-purple");
        }
      });
      document.querySelectorAll("#jsm-pro-root .jp-adv-mode-btn").forEach((btn) => {
        btn.classList.remove("jp-btn-blue", "jp-btn-green", "jp-btn-purple");
        if (btn.dataset.advmode === LiveAdvisor.mode) {
          btn.classList.add(LiveAdvisor.mode === "winrate" ? "jp-btn-blue" : LiveAdvisor.mode === "efficiency" ? "jp-btn-green" : "jp-btn-purple");
        }
      });
      if ($("jp-open-sel")) $("jp-open-sel").value = AutoRunner.openingMode;
      if ($("jp-style-sel")) $("jp-style-sel").value = AutoRunner.style;
      if ($("jp-run-zero")) $("jp-run-zero").checked = Boolean(AutoRunner.openingZero);
      if ($("jp-adv-zero")) $("jp-adv-zero").checked = Boolean(AutoRunner.openingZero);
      document.querySelectorAll("#jsm-pro-root .jp-rule-btn").forEach((btn) => {
        btn.classList.remove("jp-btn-blue", "jp-btn-green", "jp-btn-purple");
        if (btn.dataset.rule === AutoRunner.ruleMode) {
          btn.classList.add(AutoRunner.ruleMode === "classic" ? "jp-btn-blue" : AutoRunner.ruleMode === "modern" ? "jp-btn-green" : "jp-btn-purple");
        }
      });
      if ($("jp-bfda-preset") && $("jp-bfda-custom")) {
        const lim = AutoRunner.bfdaLimit;
        if ([0, 1000, 3000, 5000].includes(lim)) {
          $("jp-bfda-preset").value = String(lim);
          $("jp-bfda-custom").classList.add("jp-hidden");
        } else {
          $("jp-bfda-preset").value = "custom";
          $("jp-bfda-custom").classList.remove("jp-hidden");
        }
        $("jp-bfda-custom").value = String(lim);
      }
      if ($("jp-run-fast")) $("jp-run-fast").checked = Boolean(AutoRunner.fastPlay);
      if ($("jp-delay-inp")) $("jp-delay-inp").value = String(AutoRunner.delayMs);
      if ($("jp-custom-open-row")) $("jp-custom-open-row").classList.toggle("jp-hidden", AutoRunner.openingMode !== "custom");
      if ($("jp-goal-note")) {
        const p = STRATEGY_PRESETS[AutoRunner.goal];
        $("jp-goal-note").textContent = p
          ? p.note
          : `自訂模式：開局 ${AutoRunner.openingMode === "custom" ? `(${AutoRunner.customOpenX},${AutoRunner.customOpenY})` : AutoRunner.openingMode} ｜ ${AutoRunner.openingZero ? "Modern 開空" : "Classic 安全"} ｜ ${AutoRunner.style}`;
      }
    },

    setBenchOutput(text) {
      const el = document.getElementById("jp-bench-out");
      if (el) el.textContent = text;
    },

    updateBenchButtons() {
      const btn = document.getElementById("jp-bench-run");
      if (btn) btn.textContent = OpeningBench.running ? "⏳ 實測運算中..." : "▶ 開始實測 5 個開局";
    },

    applyPanelLayout() {
      const root = document.getElementById("jsm-pro-root");
      const floatBtn = document.getElementById("jp-float-btn");
      const fullBtn = document.getElementById("jp-full-btn");
      const advFullBtn = document.getElementById("jp-adv-full-btn");
      if (!root) return;
      const lay = this.layout;
      const isFull = IS_STANDALONE || Boolean(lay.fullscreen);
      let effectiveW = 420;

      root.classList.toggle("jp-fullscreen", isFull);
      if (isFull) {
        root.classList.remove("jp-floating");
        root.style.width = "100vw";
        root.style.height = "100vh";
        root.style.left = "0px";
        root.style.top = "0px";
        root.style.right = "0px";
        effectiveW = window.innerWidth;
      } else if (lay.floating) {
        root.classList.add("jp-floating");
        const maxW = Math.max(360, window.innerWidth - 16);
        const maxH = Math.max(380, window.innerHeight - 16);
        const w = Util.clamp(Number(lay.width) || 560, 360, maxW);
        const h = Util.clamp(Number(lay.height) || 740, 380, maxH);
        const left =
          lay.left !== null
            ? Util.clamp(lay.left, 8, Math.max(8, window.innerWidth - w - 8))
            : Math.max(8, window.innerWidth - w - 16);
        const top = Util.clamp(Number(lay.top) || 16, 8, Math.max(8, window.innerHeight - h - 8));
        root.style.width = `${w}px`;
        root.style.height = `${h}px`;
        root.style.left = `${left}px`;
        root.style.top = `${top}px`;
        root.style.right = "auto";
        effectiveW = w;
      } else {
        root.classList.remove("jp-floating");
        const w = Util.clamp(Number(lay.width) || 420, 340, Math.max(360, window.innerWidth - 40));
        root.style.width = `${w}px`;
        root.style.height = "100vh";
        root.style.left = "auto";
        root.style.top = "0px";
        root.style.right = "0px";
        effectiveW = w;
      }

      // 寬度 >= 840px（寬浮動／寬停靠／全螢幕）自動啟用高清雙欄分析工作區！
      root.classList.toggle("jp-wide-mode", isFull || effectiveW >= 840);
      if (floatBtn) floatBtn.textContent = lay.floating && !isFull ? "📌 停靠" : "🗗 浮動";
      if (fullBtn) {
        fullBtn.textContent = isFull ? "↙ 還原" : "⛶ 全螢幕";
        fullBtn.classList.toggle("jp-btn-purple", isFull);
      }
      if (advFullBtn) {
        advFullBtn.textContent = isFull ? "↙ 還原視窗" : "⛶ 全螢幕";
      }

      Util.saveJson(STORAGE_LAYOUT, lay);
      if (typeof LiveAdvisor !== "undefined" && LiveAdvisor.lastResult) {
        requestAnimationFrame(() => LiveAdvisor.drawMirrorBoard());
      }
    },

    openCaptureModal(open) {
      ScreenCapture.modalOpen = Boolean(open);
      const modal = document.getElementById("jsm-cap-modal");
      if (modal) modal.classList.toggle("jp-hidden", !open);
      if (open) {
        this.syncRoiInputs();
        ScreenCapture.refreshPreviewOnly();
      }
    },

    syncRoiInputs() {
      const p = ScreenCapture.getRoiPixels();
      const setV = (id, v) => {
        const el = document.getElementById(id);
        if (el) el.value = String(v);
      };
      setV("jp-roi-x", p.x);
      setV("jp-roi-y", p.y);
      setV("jp-roi-w", p.w);
      setV("jp-roi-h", p.h);
    },

    setModalCellInfo(msg) {
      const el = document.getElementById("jp-m-cell-info");
      if (el) el.textContent = msg;
    },

    bindEvents() {
      const $ = (id) => document.getElementById(id);

      if ($("jp-open-ar-btn")) {
        $("jp-open-ar-btn").addEventListener("click", () => {
          window.open("ar_test.html", "_blank");
        });
      }
      if ($("jp-open-pro-btn")) {
        $("jp-open-pro-btn").addEventListener("click", () => {
          window.open("pro.html", "_blank");
        });
      }
      if ($("jp-open-orig-btn")) {
        $("jp-open-orig-btn").addEventListener("click", () => {
          window.open("index.html?board=30x16x99", "_blank");
        });
      }
      if ($("jp-sa-board-preset")) {
        $("jp-sa-board-preset").addEventListener("change", async (e) => {
          const [w, h, m] = String(e.target.value || "30x16x99").split("x").map(Number);
          if (w && h && m && typeof window.__JSM_SA_SET_BOARD__ === "function") {
            LiveAdvisor.clearExternalBoard();
            await window.__JSM_SA_SET_BOARD__(w, h, m);
            LiveAdvisor.analyze(true);
          }
        });
      }
      $("jp-close-btn").addEventListener("click", () => {
        if (this.layout.fullscreen) {
          this.layout.fullscreen = false;
          this.applyPanelLayout();
        }
        this.setCollapsed(true);
      });
      $("jp-float-btn").addEventListener("click", () => {
        if (this.layout.fullscreen) {
          this.layout.fullscreen = false;
          this.layout.floating = true;
        } else {
          this.layout.floating = !this.layout.floating;
          if (this.layout.floating && (!this.layout.width || this.layout.width < 540)) {
            this.layout.width = Math.min(980, Math.max(580, Math.round(window.innerWidth * 0.65)));
            this.layout.height = Math.min(820, Math.max(540, Math.round(window.innerHeight * 0.82)));
          }
        }
        this.applyPanelLayout();
      });
      const toggleFullscreen = () => {
        this.layout.fullscreen = !this.layout.fullscreen;
        this.applyPanelLayout();
      };
      $("jp-full-btn").addEventListener("click", toggleFullscreen);
      $("jp-adv-full-btn").addEventListener("click", toggleFullscreen);
      $("jp-adv-zin").addEventListener("click", () => {
        const cur = LiveAdvisor.mirrorZoom > 0 ? LiveAdvisor.mirrorZoom : LiveAdvisor.mirrorGeom ? LiveAdvisor.mirrorGeom.ts : 20;
        LiveAdvisor.mirrorZoom = Util.clamp(cur + 4, 6, 56);
        LiveAdvisor.drawMirrorBoard();
      });
      $("jp-adv-zout").addEventListener("click", () => {
        const cur = LiveAdvisor.mirrorZoom > 0 ? LiveAdvisor.mirrorZoom : LiveAdvisor.mirrorGeom ? LiveAdvisor.mirrorGeom.ts : 20;
        LiveAdvisor.mirrorZoom = Util.clamp(cur - 4, 6, 56);
        LiveAdvisor.drawMirrorBoard();
      });
      $("jp-adv-zfit").addEventListener("click", () => {
        LiveAdvisor.mirrorZoom = 0;
        LiveAdvisor.drawMirrorBoard();
      });

      let panelDrag = null;
      $("jp-drag-header").addEventListener("mousedown", (ev) => {
        if (this.layout.fullscreen || !this.layout.floating || ev.target.closest("button")) return;
        const rect = $("jsm-pro-root").getBoundingClientRect();
        panelDrag = { mode: "move", sx: ev.clientX, sy: ev.clientY, origL: rect.left, origT: rect.top };
      });
      $("jp-drag-header").addEventListener("dblclick", (ev) => {
        if (ev.target.closest("button")) return;
        toggleFullscreen();
      });
      $("jsm-pro-resize-left").addEventListener("mousedown", (ev) => {
        if (this.layout.fullscreen) return;
        const rect = $("jsm-pro-root").getBoundingClientRect();
        panelDrag = { mode: "left", sx: ev.clientX, origW: rect.width, origL: rect.left };
        ev.preventDefault();
      });
      $("jsm-pro-resize-right").addEventListener("mousedown", (ev) => {
        if (this.layout.fullscreen || !this.layout.floating) return;
        const rect = $("jsm-pro-root").getBoundingClientRect();
        panelDrag = { mode: "right", sx: ev.clientX, origW: rect.width };
        ev.preventDefault();
      });
      $("jsm-pro-resize-bottom").addEventListener("mousedown", (ev) => {
        if (this.layout.fullscreen || !this.layout.floating) return;
        const rect = $("jsm-pro-root").getBoundingClientRect();
        panelDrag = { mode: "bottom", sy: ev.clientY, origH: rect.height };
        ev.preventDefault();
      });
      $("jsm-pro-resize-br").addEventListener("mousedown", (ev) => {
        if (this.layout.fullscreen || !this.layout.floating) return;
        const rect = $("jsm-pro-root").getBoundingClientRect();
        panelDrag = { mode: "br", sx: ev.clientX, sy: ev.clientY, origW: rect.width, origH: rect.height };
        ev.preventDefault();
      });
      window.addEventListener(
        "mousemove",
        (ev) => {
          if (!panelDrag) return;
          if (panelDrag.mode === "move") {
            this.layout.left = panelDrag.origL + (ev.clientX - panelDrag.sx);
            this.layout.top = panelDrag.origT + (ev.clientY - panelDrag.sy);
          } else if (panelDrag.mode === "left") {
            const dx = ev.clientX - panelDrag.sx;
            this.layout.width = panelDrag.origW - dx;
            if (this.layout.floating) this.layout.left = panelDrag.origL + dx;
          } else if (panelDrag.mode === "right") {
            this.layout.width = panelDrag.origW + (ev.clientX - panelDrag.sx);
          } else if (panelDrag.mode === "bottom") {
            this.layout.height = panelDrag.origH + (ev.clientY - panelDrag.sy);
          } else if (panelDrag.mode === "br") {
            this.layout.width = panelDrag.origW + (ev.clientX - panelDrag.sx);
            this.layout.height = panelDrag.origH + (ev.clientY - panelDrag.sy);
          }
          this.applyPanelLayout();
        },
        listenerOpts
      );
      window.addEventListener(
        "mouseup",
        () => {
          panelDrag = null;
        },
        listenerOpts
      );
      window.addEventListener(
        "resize",
        () => {
          this.applyPanelLayout();
        },
        listenerOpts
      );

      document.querySelectorAll("#jsm-pro-root .jp-tab-btn").forEach((btn) => {
        btn.addEventListener("click", () => this.switchTab(btn.dataset.tab));
      });

      document.querySelectorAll("#jsm-pro-root .jp-adv-mode-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          // 切換優先級同步更新推薦模式、跑盤目標與原版 Style，開局前與局中皆立即生效！
          AutoRunner.applyGoalPreset(btn.dataset.advmode);
        });
      });
      document.querySelectorAll("#jsm-pro-root .jp-rule-btn").forEach((btn) => {
        btn.addEventListener("click", () => AutoRunner.setRuleMode(btn.dataset.rule));
      });
      if ($("jp-bfda-preset")) {
        $("jp-bfda-preset").addEventListener("change", (e) => {
          if (e.target.value === "custom") {
            $("jp-bfda-custom").classList.remove("jp-hidden");
            $("jp-bfda-custom").focus();
          } else {
            $("jp-bfda-custom").classList.add("jp-hidden");
            AutoRunner.setBfdaLimit(Number(e.target.value));
          }
        });
      }
      if ($("jp-bfda-custom")) {
        $("jp-bfda-custom").addEventListener("change", (e) => AutoRunner.setBfdaLimit(Number(e.target.value)));
      }
      if (typeof BruteForceGlobal !== "undefined") {
        BruteForceGlobal.PLAY_BFDA_THRESHOLD = AutoRunner.bfdaLimit;
      }
      $("jp-adv-zero").addEventListener("change", (e) => {
        AutoRunner.setOpeningZeroRule(Boolean(e.target.checked));
      });
      $("jp-adv-early5050").addEventListener("change", (e) => {
        LiveAdvisor.early5050 = Boolean(e.target.checked);
        LiveAdvisor.analyze(true);
      });
      $("jp-adv-5050-go").addEventListener("click", () => {
        const f50 = LiveAdvisor.lastResult && LiveAdvisor.lastResult.forced5050;
        if (!f50 || !f50.primary) return;
        const p50 = f50.primary;
        if (LiveAdvisor.lastResult.source === "mirror" || JSMBridge.isAnalyserMode()) {
          LiveAdvisor.selectedCell = { x: p50.x, y: p50.y };
          LiveAdvisor.drawMirrorBoard();
          LiveAdvisor.setAdvNotice(`⚡ 已在獨立盤面鎖定必然 50/50 目標 (${p50.x},${p50.y})，請於原遊戲視窗搶先點開節省時間！`, "#fda4af");
        } else {
          LiveAdvisor.executeRecommendation({ action: "clear", rank: 1, x: p50.x, y: p50.y });
        }
      });
      const nativeZeroEl = document.getElementById("gameTypeZero");
      if (nativeZeroEl) {
        nativeZeroEl.addEventListener(
          "change",
          (e) => {
            if (Boolean(e.target.checked) !== Boolean(AutoRunner.openingZero)) {
              AutoRunner.setOpeningZeroRule(Boolean(e.target.checked));
            }
          },
          listenerOpts
        );
      }
      $("jp-adv-refresh").addEventListener("click", () => LiveAdvisor.analyze(true));
      $("jp-adv-source").addEventListener("click", () => {
        if (LiveAdvisor.externalBoard) {
          LiveAdvisor.clearExternalBoard();
        }
        LiveAdvisor.analyze(true);
      });
      $("jp-adv-newgame").addEventListener("click", async () => {
        LiveAdvisor.clearExternalBoard();
        await JSMBridge.ensurePlayerMode();
        await AutoRunner.triggerNewGame();
        setTimeout(() => LiveAdvisor.analyze(true), 220);
      });
      $("jp-adv-play1").addEventListener("click", () => {
        const top1 = LiveAdvisor.lastResult && LiveAdvisor.lastResult.top10 ? LiveAdvisor.lastResult.top10[0] : null;
        LiveAdvisor.executeRecommendation(top1);
      });
      $("jp-adv-cap-once").addEventListener("click", () => ScreenCapture.captureAndSync(true));
      $("jp-adv-cap-loop").addEventListener("click", () => ScreenCapture.toggleAutoSync());
      $("jp-adv-cap-mirror").addEventListener("click", () => {
        ScreenCapture.mirrorOnly = !ScreenCapture.mirrorOnly;
        const chk = $("jp-cap-mirror-only");
        if (chk) chk.checked = ScreenCapture.mirrorOnly;
        if (!ScreenCapture.mirrorOnly) {
          LiveAdvisor.clearExternalBoard();
          LiveAdvisor.analyze(true);
        }
        this.updateCapButtons();
      });
      $("jp-adv-cap-modal").addEventListener("click", () => this.openCaptureModal(true));
      const mirrorCanvasToXY = (ev, res) => {
        const c = $("jsm-mirror-canvas");
        const rect = c.getBoundingClientRect();
        const g = LiveAdvisor.mirrorGeom;
        if (g && g.ts > 0) {
          const rx = ((ev.clientX - rect.left) / rect.width) * g.cssW - g.padLeft;
          const ry = ((ev.clientY - rect.top) / rect.height) * g.cssH - g.padTop;
          return {
            x: Util.clamp(Math.floor(rx / g.ts), 0, res.width - 1),
            y: Util.clamp(Math.floor(ry / g.ts), 0, res.height - 1)
          };
        }
        return {
          x: Util.clamp(Math.floor(((ev.clientX - rect.left) / rect.width) * res.width), 0, res.width - 1),
          y: Util.clamp(Math.floor(((ev.clientY - rect.top) / rect.height) * res.height), 0, res.height - 1)
        };
      };
      $("jsm-mirror-canvas").addEventListener("click", (ev) => {
        const res = LiveAdvisor.lastResult;
        if (!res || !res.boardSnapshot) return;
        const { x, y } = mirrorCanvasToXY(ev, res);
        LiveAdvisor.selectedCell = { x, y };
        LiveAdvisor.drawMirrorBoard();
        const t = res.boardSnapshot.getTileXY(x, y);
        const p = res.tileProbs ? res.tileProbs[t.index] : -1;
        const rec = (res.top10 || []).find((it) => it.x === x && it.y === y);
        const playHint = !LiveAdvisor.externalBoard && !JSMBridge.isAnalyserMode() ? "（雙擊翻開／右鍵插旗）" : "";
        const tip = rec
          ? `選取 (${x},${y})：Top #${rec.rank} ${rec.actionText}｜安全 ${(rec.safety1 * 100).toFixed(1)}%｜${rec.step2Desc}`
          : t.isCovered()
            ? `選取 (${x},${y})：${t.isFlagged() ? "已插旗" : "未開格"}${p >= 0 ? `｜安全率 ${(p * 100).toFixed(2)}%（雷率 ${((1 - p) * 100).toFixed(2)}%）` : ""}${playHint}`
            : `選取 (${x},${y})：已開數字 ${t.getValue()}${playHint}`;
        if ($("jp-adv-cell-tip")) $("jp-adv-cell-tip").textContent = tip;
      });
      $("jsm-mirror-canvas").addEventListener("dblclick", async (ev) => {
        const res = LiveAdvisor.lastResult;
        if (!res || !res.boardSnapshot || LiveAdvisor.externalBoard || JSMBridge.isAnalyserMode()) return;
        const { x, y } = mirrorCanvasToXY(ev, res);
        const b = JSMBridge.getBoard();
        const api = JSMBridge.getApiHandles();
        if (!b || !api.sendActionsMessage || b.isGameover()) return;
        const lt = b.getTileXY(x, y);
        if (!lt) return;
        if (lt.isCovered()) {
          if (lt.isFlagged()) return;
          if (typeof b.isStarted === "function" && !b.isStarted()) b.setStarted();
          try { if (typeof canvasLocked !== "undefined") canvasLocked = true; } catch (_) {}
          await api.sendActionsMessage({ header: b.getMessageHeader(), actions: [{ index: lt.index, action: 1 }] });
          setTimeout(() => LiveAdvisor.analyze(true), 80);
        } else if (lt.getValue() > 0 && b.adjacentFlagsPlaced(lt) === lt.getValue()) {
          try { if (typeof canvasLocked !== "undefined") canvasLocked = true; } catch (_) {}
          await api.sendActionsMessage({ header: b.getMessageHeader(), actions: [{ index: lt.index, action: 3 }] });
          setTimeout(() => LiveAdvisor.analyze(true), 80);
        }
      });
      $("jsm-mirror-canvas").addEventListener("contextmenu", async (ev) => {
        const res = LiveAdvisor.lastResult;
        if (!res || !res.boardSnapshot || LiveAdvisor.externalBoard || JSMBridge.isAnalyserMode()) return;
        ev.preventDefault();
        const { x, y } = mirrorCanvasToXY(ev, res);
        const b = JSMBridge.getBoard();
        const api = JSMBridge.getApiHandles();
        if (!b || !api.sendActionsMessage || b.isGameover()) return;
        const lt = b.getTileXY(x, y);
        if (!lt || !lt.isCovered()) return;
        try { if (typeof canvasLocked !== "undefined") canvasLocked = true; } catch (_) {}
        await api.sendActionsMessage({ header: b.getMessageHeader(), actions: [{ index: lt.index, action: 2 }] });
        setTimeout(() => LiveAdvisor.analyze(true), 80);
      });

      document.querySelectorAll("#jsm-pro-root .jp-goal-btn").forEach((btn) => {
        btn.addEventListener("click", () => AutoRunner.applyGoalPreset(btn.dataset.goal));
      });

      $("jp-open-sel").addEventListener("change", (e) => {
        AutoRunner.openingMode = e.target.value;
        AutoRunner.goal = "custom";
        this.syncStrategyControls();
      });
      $("jp-open-x").addEventListener("change", (e) => {
        AutoRunner.customOpenX = Util.clamp(Number(e.target.value) || 0, 0, 249);
        AutoRunner.goal = "custom";
        this.syncStrategyControls();
      });
      $("jp-open-y").addEventListener("change", (e) => {
        AutoRunner.customOpenY = Util.clamp(Number(e.target.value) || 0, 0, 249);
        AutoRunner.goal = "custom";
        this.syncStrategyControls();
      });
      $("jp-run-zero").addEventListener("change", (e) => {
        AutoRunner.setOpeningZeroRule(Boolean(e.target.checked));
      });
      $("jp-style-sel").addEventListener("change", (e) => {
        AutoRunner.style = e.target.value;
        AutoRunner.goal = "custom";
        JSMBridge.setStyle(AutoRunner.style);
        this.syncStrategyControls();
      });
      $("jp-delay-inp").addEventListener("change", (e) => {
        AutoRunner.delayMs = Util.clamp(Number(e.target.value) || 60, 20, 3000);
      });
      $("jp-run-guess").addEventListener("change", (e) => {
        AutoRunner.acceptGuesses = Boolean(e.target.checked);
        const ctrl = JSMBridge.findControls();
        if (ctrl.acceptGuessesChk) ctrl.acceptGuessesChk.checked = AutoRunner.acceptGuesses;
      });
      $("jp-run-fast").addEventListener("change", (e) => {
        AutoRunner.fastPlay = Boolean(e.target.checked);
        AutoRunner.goal = "custom";
        const ctrl = JSMBridge.findControls();
        if (ctrl.fastPlayChk) ctrl.fastPlayChk.checked = AutoRunner.fastPlay;
        this.syncStrategyControls();
      });
      $("jp-btn-start").addEventListener("click", () => AutoRunner.start());
      $("jp-btn-pause").addEventListener("click", () => AutoRunner.pause());
      $("jp-btn-stop").addEventListener("click", () => AutoRunner.stop());
      $("jp-btn-csv").addEventListener("click", () => AutoRunner.exportCsv());
      $("jp-btn-clear").addEventListener("click", () => AutoRunner.clearRecords());

      const manualAnRec = (won) => {
        const b = JSMBridge.getBoard();
        const m = b ? AutoRunner.readLiveMetrics(b) : null;
        const w = b ? b.width : 30, h = b ? b.height : 16, mines = b ? b.num_bombs : 99;
        const rev = b ? b.tiles.reduce((acc, t) => acc + (!t.isCovered() ? 1 : 0), 0) : 0;
        AnalysisStats.record({
          source: IS_STANDALONE ? "pro" : "native",
          width: w, height: h, mines,
          openingZero: AutoRunner.openingZero, mode: LiveAdvisor.mode,
          won,
          progress: won ? 1 : Util.clamp(rev / Math.max(1, w * h - mines), 0, 1),
          solved3BV: m ? m.solved3BV : 0,
          total3BV: m ? m.total3BV : 0,
          actions: m && m.clicks > 0 ? m.clicks : 1,
          eff: m ? m.eff : 0,
          ms: 0
        });
      };
      if ($("jp-an-win")) $("jp-an-win").addEventListener("click", () => manualAnRec(true));
      if ($("jp-an-loss")) $("jp-an-loss").addEventListener("click", () => manualAnRec(false));
      if ($("jp-an-csv")) $("jp-an-csv").addEventListener("click", () => AnalysisStats.exportCsv());
      if ($("jp-an-clr")) $("jp-an-clr").addEventListener("click", () => { Util.saveJson(STORAGE_ANALYSIS_HIST, []); AnalysisStats.render(); });

      document.querySelectorAll("#jsm-pro-root .jp-rng-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          AutoRunner.filterRange = btn.dataset.rng;
          document.querySelectorAll("#jsm-pro-root .jp-rng-btn").forEach((b) => b.classList.remove("jp-btn-blue"));
          btn.classList.add("jp-btn-blue");
          this.renderStats();
        });
      });

      $("jp-cap-share").addEventListener("click", () => ScreenCapture.startShare());
      $("jp-cap-img-btn").addEventListener("click", () => $("jp-cap-img-file").click());
      $("jp-cap-img-file").addEventListener("change", (e) => {
        const f = e.target.files && e.target.files[0];
        if (f) ScreenCapture.loadImageBlob(f, `圖片 ${f.name}`);
        e.target.value = "";
      });
      window.addEventListener(
        "paste",
        (ev) => {
          const items = ev.clipboardData && ev.clipboardData.items;
          if (!items) return;
          for (const it of items) {
            if (it.type && it.type.startsWith("image/")) {
              const blob = it.getAsFile();
              if (blob) {
                ev.preventDefault();
                ScreenCapture.loadImageBlob(blob, "剪貼簿截圖");
              }
              break;
            }
          }
        },
        listenerOpts
      );
      $("jp-cap-stop").addEventListener("click", () => ScreenCapture.stopShare());
      $("jp-cap-open-modal").addEventListener("click", () => this.openCaptureModal(true));
      $("jp-cap-auto").addEventListener("click", () => ScreenCapture.autoDetectGrid());
      $("jp-cap-autodim-roi").addEventListener("click", () => ScreenCapture.detectDimsInRoi(false));
      $("jp-cap-snap").addEventListener("click", () => ScreenCapture.snapRoiToGrid(false));
      $("jp-cap-once").addEventListener("click", () => ScreenCapture.captureAndSync(true));
      $("jp-cap-loop").addEventListener("click", () => ScreenCapture.toggleAutoSync());
      $("jp-cap-cols").addEventListener("change", (e) => {
        ScreenCapture.cols = Util.clamp(Number(e.target.value) || 30, 5, 120);
        ScreenCapture.refreshPreviewOnly();
      });
      $("jp-cap-rows").addEventListener("change", (e) => {
        ScreenCapture.rows = Util.clamp(Number(e.target.value) || 16, 5, 120);
        ScreenCapture.refreshPreviewOnly();
      });
      $("jp-cap-mines").addEventListener("change", (e) => {
        ScreenCapture.mines = Util.clamp(Number(e.target.value) || 99, 1, 9999);
      });
      $("jp-cap-autodim").addEventListener("change", (e) => {
        ScreenCapture.autoDetectDims = Boolean(e.target.checked);
      });
      $("jp-cap-tol").addEventListener("change", (e) => {
        ScreenCapture.tolerant = Boolean(e.target.checked);
      });
      $("jp-cap-mirror-only").addEventListener("change", (e) => {
        ScreenCapture.mirrorOnly = Boolean(e.target.checked);
        if (!ScreenCapture.mirrorOnly) {
          LiveAdvisor.clearExternalBoard();
          LiveAdvisor.analyze(true);
        }
        this.updateCapButtons();
      });
      $("jp-cap-goto-adv").addEventListener("click", () => this.switchTab("adv"));

      ScreenCapture.attachCanvasInteraction($("jsm-cap-preview"), false);
      ScreenCapture.attachCanvasInteraction($("jsm-cap-modal-canvas"), true);

      $("jp-m-close").addEventListener("click", () => this.openCaptureModal(false));
      $("jp-m-auto").addEventListener("click", () => ScreenCapture.autoDetectGrid());
      $("jp-m-autodim-roi").addEventListener("click", () => ScreenCapture.detectDimsInRoi(false));
      $("jp-m-snap").addEventListener("click", () => ScreenCapture.snapRoiToGrid(false));
      $("jp-m-sync").addEventListener("click", () => ScreenCapture.captureAndSync(true));
      $("jp-m-reset-prof").addEventListener("click", () => ScreenCapture.resetColorProfiles());

      $("jp-m-zoom").addEventListener("click", () => {
        ScreenCapture.zoomRoi = !ScreenCapture.zoomRoi;
        $("jp-m-zoom").textContent = ScreenCapture.zoomRoi ? "🔎 放大紅框內部（開）" : "🔎 放大紅框內部（關）";
        $("jp-m-zoom").classList.toggle("jp-btn-blue", ScreenCapture.zoomRoi);
        ScreenCapture.drawAllPreviews();
      });
      $("jp-m-labels").addEventListener("click", () => {
        ScreenCapture.showLabels = !ScreenCapture.showLabels;
        $("jp-m-labels").textContent = ScreenCapture.showLabels ? "🏷 辨識標籤（開）" : "🏷 辨識標籤（關）";
        $("jp-m-labels").classList.toggle("jp-btn-blue", ScreenCapture.showLabels);
        ScreenCapture.drawAllPreviews();
      });
      $("jp-m-pick").addEventListener("click", () => {
        ScreenCapture.pickCellMode = !ScreenCapture.pickCellMode;
        $("jp-m-pick").textContent = ScreenCapture.pickCellMode ? "🎯 點格學習色樣（開）" : "🎯 點格學習色樣（關）";
        $("jp-m-pick").classList.toggle("jp-btn-amber", ScreenCapture.pickCellMode);
      });

      const applyRoiFromInputs = () => {
        const x = Number($("jp-roi-x").value) || 0;
        const y = Number($("jp-roi-y").value) || 0;
        const w = Number($("jp-roi-w").value) || 100;
        const h = Number($("jp-roi-h").value) || 100;
        ScreenCapture.setRoiPixels(x, y, w, h);
      };
      ["jp-roi-x", "jp-roi-y", "jp-roi-w", "jp-roi-h"].forEach((id) => {
        $(id).addEventListener("change", applyRoiFromInputs);
      });

      document.querySelectorAll("#jsm-cap-modal button[data-nudge]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const [dx, dy, dw, dh] = btn.dataset.nudge.split(",").map(Number);
          ScreenCapture.nudgeRoi(dx, dy, dw, dh);
        });
      });

      document.querySelectorAll("#jsm-cap-modal .jp-learn-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          if (!ScreenCapture.selectedCell) {
            this.setModalCellInfo("請先點選左側大畫布中的一個格子，再按這裡的正確值！");
            return;
          }
          ScreenCapture.learnCell(ScreenCapture.selectedCell.r, ScreenCapture.selectedCell.c, btn.dataset.val);
        });
      });

      // 使用 capture 階段攔截按鍵：在面板輸入或開啟編輯 Modal 時，阻止原版 main.js 的全域 onKeyDownEvent 誤觸或報錯
      window.addEventListener(
        "keydown",
        (ev) => {
          const targetEl = ev.target && typeof ev.target.closest === "function" ? ev.target : null;
          const inPanel = Boolean(targetEl && (targetEl.closest("#jsm-pro-root") || targetEl.closest("#jsm-cap-modal")));
          const isInput = Boolean(targetEl && /input|textarea|select/i.test(targetEl.tagName));

          if (inPanel && isInput) {
            ev.stopPropagation();
            return;
          }

          if (!IS_STANDALONE && !ScreenCapture.modalOpen && ev.key === "Escape" && this.layout.fullscreen) {
            ev.preventDefault();
            ev.stopPropagation();
            this.layout.fullscreen = false;
            this.applyPanelLayout();
            return;
          }

          if (!ScreenCapture.modalOpen) return;

          // Modal 開啟期間一律隔離原版鍵盤快捷鍵（避免原版按 H/F 在 hoverTile=null 時拋出 TypeError）
          ev.stopPropagation();

          if (ev.key === "Escape") {
            ev.preventDefault();
            this.openCaptureModal(false);
            return;
          }
          const step = ev.ctrlKey ? 5 : 1;
          if (ev.key === "ArrowUp") {
            ev.preventDefault();
            ScreenCapture.nudgeRoi(0, ev.shiftKey ? 0 : -step, 0, ev.shiftKey ? -step : 0);
          } else if (ev.key === "ArrowDown") {
            ev.preventDefault();
            ScreenCapture.nudgeRoi(0, ev.shiftKey ? 0 : step, 0, ev.shiftKey ? step : 0);
          } else if (ev.key === "ArrowLeft") {
            ev.preventDefault();
            ScreenCapture.nudgeRoi(ev.shiftKey ? 0 : -step, 0, ev.shiftKey ? -step : 0, 0);
          } else if (ev.key === "ArrowRight") {
            ev.preventDefault();
            ScreenCapture.nudgeRoi(ev.shiftKey ? 0 : step, 0, ev.shiftKey ? step : 0, 0);
          } else if (ScreenCapture.selectedCell) {
            const k = ev.key.toUpperCase();
            if (/^[0-8FH]$/.test(k)) {
              ev.preventDefault();
              ScreenCapture.learnCell(ScreenCapture.selectedCell.r, ScreenCapture.selectedCell.c, k);
            }
          }
        },
        captureListenerOpts
      );

      $("jp-ctrl-player").addEventListener("click", () => JSMBridge.ensurePlayerMode());
      $("jp-ctrl-analyser").addEventListener("click", () => JSMBridge.ensureAnalyserMode());
      $("jp-ctrl-analyse").addEventListener("click", async () => {
        await JSMBridge.waitCanvasUnlocked(2500);
        const api = JSMBridge.getApiHandles();
        if (api.doAnalysis) {
          const b = JSMBridge.getBoard();
          JSMBridge.syncPreviousBoardHash(b);
          await api.doAnalysis(true);
          JSMBridge.syncPreviousBoardHash(b);
        } else {
          const c = JSMBridge.findControls();
          if (c.analyseBtn) c.analyseBtn.click();
        }
      });
      $("jp-ctrl-new").addEventListener("click", () => AutoRunner.triggerNewGame());
      document.querySelectorAll("#jsm-pro-root .jp-ov-btn").forEach((btn) => {
        btn.addEventListener("click", () => JSMBridge.setOverlay(btn.dataset.ov));
      });

      $("jp-test-run").addEventListener("click", () => SelfTest.runAll());
      $("jp-bench-run").addEventListener("click", () => {
        OpeningBench.run({
          gamesPerCoord: Number($("jp-bench-n").value) || 20,
          gameType: $("jp-bench-rule").value || "zero",
          styleKey: $("jp-bench-style").value || "no_flagging"
        });
      });
      $("jp-bench-stop").addEventListener("click", () => OpeningBench.stop());
      const applyBenchWinner = (pick) => {
        if (!OpeningBench.lastBest) {
          this.setBenchOutput("請先點擊「▶ 開始實測 5 個開局」取得實測結果後再套用。");
          return;
        }
        const winner = OpeningBench.lastBest[pick];
        if (!winner) return;
        AutoRunner.openingMode = winner.mode;
        AutoRunner.openingZero = OpeningBench.lastBest.gameType === "zero";
        AutoRunner.style = OpeningBench.lastBest.styleKey;
        AutoRunner.goal = "custom";
        JSMBridge.setStyle(AutoRunner.style);
        const ctrl = JSMBridge.findControls();
        if (ctrl.gameTypeZeroChk) ctrl.gameTypeZeroChk.checked = AutoRunner.openingZero;
        this.syncStrategyControls();
        this.switchTab("run");
      };
      $("jp-bench-apply-win").addEventListener("click", () => applyBenchWinner("bestWin"));
      $("jp-bench-apply-eff").addEventListener("click", () => applyBenchWinner("bestEff"));
      $("jp-bench-apply-spd").addEventListener("click", () => applyBenchWinner("bestSpd"));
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
      ["adv", "run", "cap", "ctrl", "diag"].forEach((k) => {
        const el = document.getElementById(`jp-pane-${k}`);
        if (el) el.classList.toggle("jp-hidden", k !== tab);
      });
      if (tab === "cap") ScreenCapture.drawPreviewOnce();
      if (tab === "adv") LiveAdvisor.analyze(true);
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

    updateLiveGameMetrics(solved3BV, total3BV, clicks, eff, elapsedMs) {
      const s = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.textContent = val;
      };
      s("jp-live-3bv", total3BV > 0 ? `${solved3BV}/${total3BV}` : String(solved3BV));
      s("jp-live-clk", String(clicks));
      s("jp-live-eff", Util.fmtPct(eff));
      s("jp-live-sec", Util.fmtSec(elapsedMs));
    },

    renderStats() {
      const list = AutoRunner.getFilteredRecords();
      const total = list.length;
      const wonList = list.filter((r) => r.won);
      const wins = wonList.length;
      const avgEff = total > 0 ? list.reduce((acc, r) => acc + (r.eff || 0), 0) / total : 0;
      const avgWinMs = wins > 0 ? wonList.reduce((acc, r) => acc + (r.ms || 0), 0) / wins : 0;
      const s = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.textContent = val;
      };
      s("jp-st-win", total > 0 ? `${Util.fmtPct(wins / total)} (${wins}/${total})` : "0.0%");
      s("jp-st-eff", Util.fmtPct(avgEff));
      s("jp-st-sec", wins > 0 ? Util.fmtSec(avgWinMs) : "0.0s");
      s("jp-st-cnt", String(total));
      if (typeof AnalysisStats !== "undefined") AnalysisStats.render();
    },

    updateCapButtons() {
      const btn = document.getElementById("jp-cap-loop");
      if (btn) {
        btn.textContent = ScreenCapture.autoSync ? "🔄 即時同步（運作中）" : "🔄 即時同步（關）";
        btn.classList.toggle("jp-btn-green", ScreenCapture.autoSync);
      }
      const advBar = document.getElementById("jp-adv-capbar");
      if (advBar) advBar.classList.toggle("jp-hidden", !ScreenCapture.stream && !ScreenCapture.stillSource);
      const advLoop = document.getElementById("jp-adv-cap-loop");
      if (advLoop) {
        advLoop.textContent = ScreenCapture.autoSync ? "🔄 即時(開)" : "🔄 即時(關)";
        advLoop.classList.toggle("jp-btn-green", ScreenCapture.autoSync);
      }
      const advMirror = document.getElementById("jp-adv-cap-mirror");
      if (advMirror) {
        advMirror.textContent = ScreenCapture.mirrorOnly ? "🪞 僅獨立(開)" : "🪞 僅獨立(關)";
        advMirror.classList.toggle("jp-btn-purple", ScreenCapture.mirrorOnly);
      }
      const advModeTxt = document.getElementById("jp-adv-cap-mode");
      if (advModeTxt) {
        advModeTxt.textContent = ScreenCapture.mirrorOnly ? "僅更新右側獨立盤面" : "同步原版+獨立盤面";
      }
    },

    setCapStatus(msg, color = "#38bdf8") {
      const el = document.getElementById("jp-cap-status");
      if (el) {
        el.textContent = msg;
        el.style.color = color;
      }
    },

    setTestOutput(text) {
      const el = document.getElementById("jp-test-out");
      if (el) el.textContent = text;
    }
  };

  // 註冊清理函式，供下次直接貼入新版時自動卸載舊實例
  const cleanupAll = () => {
    isDestroyed = true;
    AutoRunner.stop();
    OpeningBench.stop();
    ScreenCapture.stopShare();
    activeIntervals.forEach((id) => clearInterval(id));
    activeIntervals.clear();
    if (cleanupAC) cleanupAC.abort();
  };
  window.__JSM_PRO_CLEANUP__ = cleanupAll;
  window.__JSM_PRO_SUITE_CLEANUP__ = cleanupAll;
  window.__JSM_PRO_API__ = { ScreenCapture, LiveAdvisor, JSMBridge, AutoRunner, AnalysisStats, UI, Util };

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
