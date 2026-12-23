(function () {
  "use strict";

  // JSMinesweeper Pro Suite (GitHub Pages) | Version: 2026.12.23-0641
  const SUITE_VERSION = "2026.12.23-0641";

  // 支援熱更新：若頁面已載入舊版面板，先清理舊 DOM 與計時器再掛載新版
  try {
    if (typeof window.__JSM_PRO_CLEANUP__ === "function") {
      window.__JSM_PRO_CLEANUP__();
    }
    ["jsm-pro-root", "jsm-pro-toggle", "jsm-cap-modal", "jsm-pro-styles"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.remove();
    });
  } catch (_) {}

  window.__JSM_PRO_SUITE_V2__ = true;
  window.__JSM_PRO_SUITE_VERSION__ = SUITE_VERSION;
  console.info(`[JSM Pro Suite] Loaded v${SUITE_VERSION}`);

  const STORAGE_RECORDS = "jsm_pro_records_v2";
  const STORAGE_CALIB = "jsm_pro_calib_v2";
  const STORAGE_PROFILES = "jsm_pro_color_profiles_v2";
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
  // 2. 原版 JSMinesweeper 橋接層（支援頂層 let board、控制項與 Analyser 同步）
  // ==========================================================================
  const JSMBridge = {
    getBoard() {
      try {
        // 原版 main.js 使用頂層 let board（不在 window 上）
        if (typeof board !== "undefined" && board && typeof board === "object") {
          return board;
        }
      } catch (_) {}
      try {
        if (window.board && typeof window.board === "object") return window.board;
      } catch (_) {}
      return null;
    },

    getBoardDims(b) {
      if (!b) return { width: 0, height: 0, mines: 0 };
      const width = typeof b.getWidth === "function" ? b.getWidth() : Number(b.width || 0);
      const height = typeof b.getHeight === "function" ? b.getHeight() : Number(b.height || 0);
      const mines = typeof b.getNumBombs === "function"
        ? b.getNumBombs()
        : Number(b.num_bombs || b.mines || 0);
      return { width, height, mines };
    },

    getTile(b, x, y) {
      if (!b) return null;
      if (typeof b.getTileXY === "function") return b.getTileXY(x, y);
      if (typeof b.getTile === "function") return b.getTile(y * (b.width || 0) + x);
      if (Array.isArray(b.tiles)) return b.tiles[y * (b.width || 0) + x] || null;
      return null;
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
        doAnalysis: pick("doAnalysis", () => (typeof doAnalysis !== "undefined" ? doAnalysis : null)),
        updateMineCount: pick("updateMineCount", () => (typeof updateMineCount !== "undefined" ? updateMineCount : null)),
        newGame: pick("newGame", () => (typeof newGame !== "undefined" ? newGame : null)),
        doNewGame: pick("doNewGame", () => (typeof doNewGame !== "undefined" ? doNewGame : null))
      };
    },

    findControls() {
      const qAll = (sel) => Array.from(document.querySelectorAll(sel));
      const findByText = (tags, regex) =>
        qAll(tags).find((el) => regex.test((el.textContent || el.value || "").trim())) || null;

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
        document.getElementById("autoPlay") ||
        qAll("input[type='checkbox']").find((el) => {
          const lbl = el.closest("label") || document.querySelector(`label[for="${el.id}"]`);
          return lbl && /auto\s*play/i.test(lbl.textContent || "");
        }) || null;

      return {
        styleSel,
        overlaySel,
        autoPlayChk,
        newGameBtn: document.getElementById("newGame") || findByText("button,input[type='button']", /^new game$/i),
        analyseBtn: document.getElementById("analyseButton") || findByText("button,input[type='button']", /^analyse$/i),
        switchToAnalyserBtn: findByText("button,a,input[type='button'],label", /switch to analyser|^analyser$/i),
        switchToPlayerBtn: findByText("button,a,input[type='button'],label", /switch to player|^player$/i),
        buildAllHiddenBtn: findByText("button,input[type='button']", /build all hidden/i),
        widthInp: document.getElementById("width") || document.querySelector("input[name='width']"),
        heightInp: document.getElementById("height") || document.querySelector("input[name='height']"),
        minesInp: document.getElementById("mines") || document.querySelector("input[name='mines']")
      };
    },

    isAnalyserMode() {
      try {
        if (typeof analysisMode !== "undefined") return Boolean(analysisMode);
      } catch (_) {}
      const c = this.findControls();
      return Boolean(c.analyseBtn && c.analyseBtn.offsetParent !== null);
    },

    async ensureAnalyserMode() {
      if (this.isAnalyserMode()) return true;
      const c = this.findControls();
      if (c.switchToAnalyserBtn) {
        c.switchToAnalyserBtn.click();
        await Util.sleep(160);
        return true;
      }
      return false;
    },

    async ensurePlayerMode() {
      if (!this.isAnalyserMode()) return true;
      const c = this.findControls();
      if (c.switchToPlayerBtn) {
        c.switchToPlayerBtn.click();
        await Util.sleep(160);
        return true;
      }
      return false;
    },

    setStyle(styleKey) {
      const c = this.findControls();
      if (!c.styleSel) return false;
      const map = {
        efficiency: /safe\s*efficiency/i,
        nf_efficiency: /nf\s*efficiency/i,
        flagging: /^flagging$/i,
        no_flagging: /no\s*flagging/i
      };
      const rx = map[styleKey] || /safe\s*efficiency/i;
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
      const map = {
        safety: /safety/i,
        mine: /mine/i,
        zero: /zero/i,
        none: /none/i
      };
      const rx = map[ovKey] || /none/i;
      const idx = Array.from(c.overlaySel.options).findIndex((o) => rx.test((o.textContent || o.value || "").trim()));
      if (idx >= 0) {
        c.overlaySel.selectedIndex = idx;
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

    // 安全寫入單一原版 Tile 狀態（避免對未開格誤叫 setValue 導致翻開）
    writeTileState(tile, state) {
      if (!tile) return;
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
        return;
      }

      const num = Util.clamp(Number(state) || 0, 0, 8);
      if (currentlyFlagged) {
        if (typeof tile.toggleFlag === "function") tile.toggleFlag();
        else tile.is_flagged = false;
      }
      if (typeof tile.setValueOnly === "function") {
        tile.setValueOnly(num);
      } else if (typeof tile.setValue === "function") {
        tile.setValue(num);
      } else {
        tile.is_covered = false;
        tile.value = num;
      }
    },

    async syncGridToAnalyser(grid, mines, opts = {}) {
      const tolerant = opts.tolerant !== false;
      if (!Array.isArray(grid) || grid.length === 0 || !Array.isArray(grid[0])) {
        return { ok: false, message: "無效的盤面陣列", anomalies: 0 };
      }

      const rows = grid.length;
      const cols = grid[0].length;
      await this.ensureAnalyserMode();

      let b = this.getBoard();
      if (!b) {
        return { ok: false, message: "未偵測到原版 Board 物件（請確認於 JSMinesweeper 頁面執行）", anomalies: 0 };
      }

      // 若原版棋盤尺寸與擷取尺寸不符，先同步尺寸並重建全未開盤面
      const dims = this.getBoardDims(b);
      const ctrl = this.findControls();
      if (dims.width !== cols || dims.height !== rows || (mines > 0 && dims.mines !== mines)) {
        if (ctrl.widthInp) ctrl.widthInp.value = String(cols);
        if (ctrl.heightInp) ctrl.heightInp.value = String(rows);
        if (ctrl.minesInp && mines > 0) ctrl.minesInp.value = String(mines);
        if (ctrl.buildAllHiddenBtn) {
          ctrl.buildAllHiddenBtn.click();
          await Util.sleep(120);
          b = this.getBoard();
        }
      }

      if (!b) return { ok: false, message: "重建尺寸後無法取得 Board 物件", anomalies: 0 };

      const anomalies = this.computeLocalAnomalies(grid);
      const anomSet = new Set(anomalies.map((a) => `${a.r},${a.c}`));

      let written = 0;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const tile = this.getTile(b, c, r);
          if (!tile) continue;
          const cellVal = tolerant && anomSet.has(`${r},${c}`) ? "H" : grid[r][c];
          this.writeTileState(tile, cellVal);
          written++;
        }
      }

      const api = this.getApiHandles();
      try {
        if (api.updateMineCount) api.updateMineCount();
      } catch (_) {}
      try {
        if (api.renderTiles && Array.isArray(b.tiles)) api.renderTiles(b.tiles);
      } catch (err) {
        return { ok: false, message: `renderTiles 繪製失敗: ${err.message || err}`, anomalies: anomalies.length };
      }

      try {
        if (api.doAnalysis) api.doAnalysis();
        else if (ctrl.analyseBtn) ctrl.analyseBtn.click();
      } catch (err) {
        return { ok: false, message: `已寫入 ${written} 格但分析失敗: ${err.message || err}`, anomalies: anomalies.length };
      }

      const warnTxt = anomalies.length > 0 ? `（容錯略過 ${anomalies.length} 格異常）` : "";
      return {
        ok: true,
        message: `已同步 ${cols}×${rows}（寫入 ${written} 格）並觸發原版分析${warnTxt}`,
        anomalies: anomalies.length
      };
    }
  };

  // ==========================================================================
  // 3. 原版 JSM 全自動無限跑盤與 Solved 3BV / Clicks 統計
  // ==========================================================================
  const AutoRunner = {
    running: false,
    paused: false,
    style: "efficiency",
    delayMs: 80,
    filterRange: "all",
    records: Util.loadJson(STORAGE_RECORDS, []),
    sessionStartIdx: 0,
    pollTimer: null,
    gameStartTs: 0,
    lastClicks: 0,
    gameFinishedHandled: false,

    async start() {
      if (this.running && !this.paused) return;
      await JSMBridge.ensurePlayerMode();
      JSMBridge.setStyle(this.style);

      const ctrl = JSMBridge.findControls();
      if (ctrl.autoPlayChk && !ctrl.autoPlayChk.checked) {
        ctrl.autoPlayChk.click();
      }

      if (!this.running) {
        this.sessionStartIdx = this.records.length;
        this.running = true;
        this.gameStartTs = performance.now();
        this.gameFinishedHandled = false;
        this.triggerNewGame();
      }
      this.paused = false;
      UI.updateRunStatus();

      clearInterval(this.pollTimer);
      this.pollTimer = setInterval(() => this.tick(), 120);
    },

    pause() {
      if (!this.running) return;
      this.paused = !this.paused;
      const ctrl = JSMBridge.findControls();
      if (ctrl.autoPlayChk && ctrl.autoPlayChk.checked === this.paused) {
        ctrl.autoPlayChk.click();
      }
      UI.updateRunStatus();
    },

    stop() {
      this.running = false;
      this.paused = false;
      clearInterval(this.pollTimer);
      this.pollTimer = null;
      const ctrl = JSMBridge.findControls();
      if (ctrl.autoPlayChk && ctrl.autoPlayChk.checked) {
        ctrl.autoPlayChk.click();
      }
      UI.updateRunStatus();
    },

    triggerNewGame() {
      const api = JSMBridge.getApiHandles();
      const ctrl = JSMBridge.findControls();
      this.gameStartTs = performance.now();
      this.gameFinishedHandled = false;
      try {
        if (ctrl.newGameBtn) ctrl.newGameBtn.click();
        else if (api.doNewGame) api.doNewGame();
        else if (api.newGame) api.newGame();
      } catch (_) {}
    },

    readLiveMetrics(b) {
      if (!b) return { solved3BV: 0, clicks: 0, eff: 0, won: false, lost: false };
      const won = typeof b.isGameWon === "function" ? b.isGameWon() : Boolean(b.won || b.gameWon);
      const lost = typeof b.isGameLost === "function" ? b.isGameLost() : Boolean(b.lost || b.gameLost || b.exploded);
      const solved3BV = Number(b.solved3BV || b.value3BV || (typeof b.get3BV === "function" ? b.get3BV() : 0) || 0);
      const clicks = Number(b.clicks || b.leftClicks || b.actions || 0);
      const eff = clicks > 0 ? solved3BV / clicks : 0;
      return { solved3BV, clicks, eff, won, lost };
    },

    tick() {
      if (!this.running || this.paused) return;
      const b = JSMBridge.getBoard();
      if (!b) return;

      const m = this.readLiveMetrics(b);
      const elapsed = performance.now() - this.gameStartTs;
      UI.updateLiveGameMetrics(m.solved3BV, m.clicks, m.eff, elapsed);

      if ((m.won || m.lost) && !this.gameFinishedHandled) {
        this.gameFinishedHandled = true;
        this.records.push({
          ts: Date.now(),
          won: m.won,
          solved3BV: m.solved3BV,
          clicks: m.clicks,
          eff: m.eff,
          ms: Math.round(elapsed),
          style: this.style
        });
        if (this.records.length > 2000) this.records.splice(0, this.records.length - 2000);
        Util.saveJson(STORAGE_RECORDS, this.records);
        UI.renderStats();

        setTimeout(() => {
          if (this.running && !this.paused) this.triggerNewGame();
        }, Util.clamp(this.delayMs, 20, 3000));
      }
    },

    getFilteredRecords() {
      if (this.filterRange === "session") return this.records.slice(this.sessionStartIdx);
      if (this.filterRange === "10") return this.records.slice(-10);
      if (this.filterRange === "50") return this.records.slice(-50);
      return this.records;
    },

    clearRecords() {
      this.records = [];
      this.sessionStartIdx = 0;
      Util.saveJson(STORAGE_RECORDS, this.records);
      UI.renderStats();
    },

    exportCsv() {
      const rows = [["timestamp", "won", "solved3BV", "clicks", "efficiency", "ms", "style"]];
      for (const r of this.records) {
        rows.push([new Date(r.ts).toISOString(), r.won ? 1 : 0, r.solved3BV, r.clicks, (r.eff || 0).toFixed(4), r.ms, r.style]);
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
  // 3.5 一鍵自動驗收診斷模組
  // ==========================================================================
  const SelfTest = {
    lastReport: "",

    async runAll() {
      const lines = [];
      const log = (tag, msg) => {
        lines.push(`[${tag}] ${msg}`);
        UI.setTestOutput(lines.join("\n"));
      };

      log("INFO", `JSM Pro Suite v${SUITE_VERSION} 一鍵自動驗收開始`);

      // 1. 檢查原版 Board 與 API
      const b = JSMBridge.getBoard();
      const api = JSMBridge.getApiHandles();
      const ctrl = JSMBridge.findControls();

      if (b) {
        const d = JSMBridge.getBoardDims(b);
        const sampleTile = JSMBridge.getTile(b, 0, 0);
        const tileKeys = sampleTile ? Object.keys(sampleTile).slice(0, 10).join(",") : "none";
        log("PASS", `偵測到原版 Board (${d.width}×${d.height}, 雷=${d.mines}) | Tile欄位: ${tileKeys}`);
      } else {
        log("FAIL", "未偵測到原版 Board 物件（確認目前在 JSMinesweeper 網站內）");
      }

      log(
        api.renderTiles && api.doAnalysis ? "PASS" : "WARN",
        `API 偵測: renderTiles=${!!api.renderTiles}, doAnalysis=${!!api.doAnalysis}, updateMineCount=${!!api.updateMineCount}, analyseBtn=${!!ctrl.analyseBtn}`
      );

      // 2. 測試寫入 9x9 無矛盾測試盤面至 Analyser
      if (b) {
        const testGrid = Array.from({ length: 9 }, () => Array(9).fill("H"));
        testGrid[0][0] = 0;
        testGrid[0][1] = 1;
        testGrid[1][0] = 0;
        testGrid[1][1] = 1;
        const syncRes = await JSMBridge.syncGridToAnalyser(testGrid, 10, { tolerant: true });
        log(syncRes.ok ? "PASS" : "FAIL", `Analyser 寫入與分析測試: ${syncRes.message}`);
      }

      // 3. 合成圖卡驗證 HSV 分類準確度
      const c = document.createElement("canvas");
      c.width = 24;
      c.height = 24;
      const ctx = c.getContext("2d", { willReadFrequently: true });
      const drawSample = (bg, fg, txt, raised) => {
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, 24, 24);
        if (raised) {
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, 24, 3);
          ctx.fillRect(0, 0, 3, 24);
          ctx.fillStyle = "#666666";
          ctx.fillRect(0, 21, 24, 3);
          ctx.fillRect(21, 0, 3, 24);
        }
        if (txt) {
          ctx.fillStyle = fg;
          ctx.font = "bold 16px sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(txt, 12, 13);
        }
        const img = ctx.getImageData(0, 0, 24, 24);
        return ScreenCapture.classifyTile(img.data, 24, 0, 0, 24, 24, 24);
      };

      const cases = [
        ["H", drawSample("#c0c0c0", "", "", true)],
        [0, drawSample("#bdbdbd", "", "", false)],
        [1, drawSample("#bdbdbd", "#0000ff", "1", false)],
        [2, drawSample("#bdbdbd", "#008000", "2", false)],
        [3, drawSample("#bdbdbd", "#ff0000", "3", false)]
      ];
      const okCnt = cases.filter(([exp, got]) => exp === got).length;
      log(okCnt === cases.length ? "PASS" : "WARN", `合成讀色分類驗收: ${okCnt}/${cases.length} (${cases.map(([e, g]) => `${e}->${g}`).join(", ")})`);

      log("DONE", "驗收完成！若仍有異常請點「📋 複製測試報告」貼回對話。");
      this.lastReport = lines.join("\n");
    }
  };

  // ==========================================================================
  // 4. 外部螢幕擷取、週期格線自動偵測、大視窗對齊編輯與色樣學習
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
    lastGrid: null,
    lastAnomalies: new Set(),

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

        UI.setCapStatus("已連線外部畫面！建議點紫色「🔍 開啟放大對齊與盤面編輯視窗」精準框選或按「🤖 自動偵測」", "#4ade80");
        UI.syncRoiInputs();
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

    getRoiPixels() {
      const vw = this.video.videoWidth || 1920;
      const vh = this.video.videoHeight || 1080;
      return {
        vw,
        vh,
        x: Math.round(this.roi.x * vw),
        y: Math.round(this.roi.y * vh),
        w: Math.max(16, Math.round(this.roi.w * vw)),
        h: Math.max(16, Math.round(this.roi.h * vh))
      };
    },

    setRoiPixels(x, y, w, h) {
      const vw = this.video.videoWidth || 1920;
      const vh = this.video.videoHeight || 1080;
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

    // 週期性正方形網格全畫面自動偵測（不受瀏覽器標題列與側邊欄干擾）
    autoDetectGrid() {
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

    // 在目前紅框附近 ±12px 內精準吸附到真實像素格線
    snapRoiToGrid(silent = false) {
      const frame = this.grabFrame();
      if (!frame) {
        if (!silent) UI.setCapStatus("尚未取得視訊畫面，無法吸附對齊", "#fbbf24");
        return;
      }
      const { vw, vh, ctx } = frame;
      const p = this.getRoiPixels();
      const pad = 14;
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
        let line = 0;
        let mid = 0;
        let lc = 0;
        let mc = 0;
        for (let k = 0; k <= cols; k++) {
          const lx = Math.round(rx + k * cw);
          for (let y = Math.max(1, Math.round(curY)); y < Math.min(ph - 1, Math.round(curY + curH)); y += yStep) {
            line += gx[y * pw + lx];
            lc++;
          }
        }
        for (let k = 0; k < cols; k++) {
          const mx = Math.round(rx + (k + 0.5) * cw);
          for (let y = Math.max(1, Math.round(curY)); y < Math.min(ph - 1, Math.round(curY + curH)); y += yStep) {
            mid += gx[y * pw + mx];
            mc++;
          }
        }
        return line / Math.max(1, lc) - (mid / Math.max(1, mc)) * 0.7;
      };

      const scoreY = (ry, rh) => {
        if (ry < 1 || ry + rh >= ph - 1 || rh < rows * 6) return -1e9;
        const ch = rh / rows;
        const xStep = Math.max(2, Math.floor(curW / 48));
        let line = 0;
        let mid = 0;
        let lc = 0;
        let mc = 0;
        for (let k = 0; k <= rows; k++) {
          const ly = Math.round(ry + k * ch);
          for (let x = Math.max(1, Math.round(curX)); x < Math.min(pw - 1, Math.round(curX + curW)); x += xStep) {
            line += gy[ly * pw + x];
            lc++;
          }
        }
        for (let k = 0; k < rows; k++) {
          const my = Math.round(ry + (k + 0.5) * ch);
          for (let x = Math.max(1, Math.round(curX)); x < Math.min(pw - 1, Math.round(curX + curW)); x += xStep) {
            mid += gy[my * pw + x];
            mc++;
          }
        }
        return line / Math.max(1, lc) - (mid / Math.max(1, mc)) * 0.7;
      };

      for (let round = 0; round < 2; round++) {
        let bestX = curX;
        let bestSX = scoreX(curX, curW);
        for (let dx = -10; dx <= 10; dx++) {
          const sc = scoreX(curX + dx, curW);
          if (sc > bestSX) {
            bestSX = sc;
            bestX = curX + dx;
          }
        }
        curX = bestX;

        let bestW = curW;
        let bestSW = scoreX(curX, curW);
        for (let dw = -10; dw <= 10; dw++) {
          const sc = scoreX(curX, curW + dw);
          if (sc > bestSW) {
            bestSW = sc;
            bestW = curW + dw;
          }
        }
        curW = bestW;

        let bestY = curY;
        let bestSY = scoreY(curY, curH);
        for (let dy = -10; dy <= 10; dy++) {
          const sc = scoreY(curY + dy, curH);
          if (sc > bestSY) {
            bestSY = sc;
            bestY = curY + dy;
          }
        }
        curY = bestY;

        let bestH = curH;
        let bestSH = scoreY(curY, curH);
        for (let dh = -10; dh <= 10; dh++) {
          const sc = scoreY(curY, curH + dh);
          if (sc > bestSH) {
            bestSH = sc;
            bestH = curH + dh;
          }
        }
        curH = bestH;
      }

      this.setRoiPixels(px0 + curX, py0 + curY, curW, curH);
      if (!silent) {
        UI.setCapStatus("已完成框內 1px 格線吸附對齊！", "#4ade80");
      }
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

    extractCellFeature(data, width, height, x0, y0, cw, ch) {
      const px = (x, y) => {
        const ix = Util.clamp(Math.floor(x), 0, width - 1);
        const iy = Util.clamp(Math.floor(y), 0, height - 1);
        const idx = (iy * width + ix) * 4;
        return [data[idx], data[idx + 1], data[idx + 2]];
      };

      let tlSum = 0;
      let brSum = 0;
      const pts = [0.1, 0.14, 0.18];
      for (const t of pts) {
        const [r1, g1, b1] = px(x0 + cw * t, y0 + ch * 0.12);
        const [r2, g2, b2] = px(x0 + cw * 0.12, y0 + ch * t);
        const [r3, g3, b3] = px(x0 + cw * (1 - t), y0 + ch * 0.88);
        const [r4, g4, b4] = px(x0 + cw * 0.88, y0 + ch * (1 - t));
        tlSum += (r1 + g1 + b1 + r2 + g2 + b2) / 6;
        brSum += (r3 + g3 + b3 + r4 + g4 + b4) / 6;
      }
      const tlLum = tlSum / pts.length;
      const brLum = brSum / pts.length;
      const bevel = tlLum - brLum;

      let redCnt = 0;
      let blueCnt = 0;
      let greenCnt = 0;
      let darkBlueCnt = 0;
      let maroonCnt = 0;
      let tealCnt = 0;
      let blackCnt = 0;
      let grayCnt = 0;
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumSat = 0;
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
          total++;
          sumR += r;
          sumG += g;
          sumB += b;
          sumSat += s;

          if ((h < 20 || h > 340) && s > 0.42 && v > 0.52) redCnt++;
          else if ((h < 22 || h > 338) && s > 0.36 && v > 0.2 && v <= 0.52) maroonCnt++;
          else if (h >= 198 && h <= 258 && s > 0.42 && v > 0.52) blueCnt++;
          else if (h >= 205 && h <= 268 && s > 0.38 && v > 0.18 && v <= 0.52) darkBlueCnt++;
          else if (h >= 82 && h <= 158 && s > 0.32 && v > 0.22) greenCnt++;
          else if (h >= 159 && h <= 197 && s > 0.32 && v > 0.24) tealCnt++;
          else if (v < 0.24 && s < 0.38) blackCnt++;
          else if (v >= 0.32 && v <= 0.58 && s < 0.2) grayCnt++;
        }
      }

      const t = Math.max(1, total);
      const rRed = redCnt / t;
      const rBlue = blueCnt / t;
      const rGreen = greenCnt / t;
      const rDarkBlue = darkBlueCnt / t;
      const rMaroon = maroonCnt / t;
      const rTeal = tealCnt / t;
      const rBlack = blackCnt / t;
      const rGray = grayCnt / t;
      const meanR = sumR / t / 255;
      const meanG = sumG / t / 255;
      const meanB = sumB / t / 255;
      const avgSat = sumSat / t;

      return {
        bevel,
        rRed,
        rBlue,
        rGreen,
        rDarkBlue,
        rMaroon,
        rTeal,
        rBlack,
        rGray,
        vec: [
          bevel / 120,
          meanR,
          meanG,
          meanB,
          avgSat * 2,
          rBlue * 3,
          rGreen * 3,
          rRed * 3,
          rDarkBlue * 3,
          rMaroon * 3,
          rTeal * 3,
          rBlack * 3,
          rGray * 2
        ]
      };
    },

    classifyTile(data, width, x0, y0, cw, ch, heightOverride) {
      const height = heightOverride || Math.max(1, Math.floor(data.length / 4 / width));
      const f = this.extractCellFeature(data, width, height, x0, y0, cw, ch);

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
        if (bestLbl !== null && bestDist < 0.36) {
          return bestLbl === "H" || bestLbl === "F" ? bestLbl : Number(bestLbl);
        }
      }

      const isRaised = f.bevel > 24;
      if (isRaised) {
        if (f.rRed > 0.04 && (f.rBlack > 0.015 || f.rRed > 0.075)) return "F";
        return "H";
      }

      if (f.rBlue > 0.045) return 1;
      if (f.rGreen > 0.045) return 2;
      if (f.rRed > 0.045) return 3;
      if (f.rDarkBlue > 0.045) return 4;
      if (f.rMaroon > 0.045) return 5;
      if (f.rTeal > 0.045) return 6;
      if (f.rBlack > 0.065) return 7;
      if (f.rGray > 0.11 && f.rBlack < 0.04) return 8;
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
      const cw = p.w / this.cols;
      const ch = p.h / this.rows;
      const img = frame.ctx.getImageData(p.x, p.y, p.w, p.h);
      const grid = [];

      for (let r = 0; r < this.rows; r++) {
        const row = [];
        for (let c = 0; c < this.cols; c++) {
          row.push(this.classifyTile(img.data, p.w, c * cw, r * ch, cw, ch, p.h));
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

    async captureAndSync(force = false) {
      const grid = this.extractGridFromFrame();
      if (!grid) {
        if (force) UI.setCapStatus("無法讀取外部影像幀", "#f87171");
        return;
      }
      this.lastGrid = grid;
      const anoms = JSMBridge.computeLocalAnomalies(grid);
      this.lastAnomalies = new Set(anoms.map((a) => `${a.r},${a.c}`));
      this.drawAllPreviews();

      const sig = grid.map((r) => r.join("")).join("|");
      if (!force) {
        if (sig === this.lastStableSig) return;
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

    drawCanvas(canvas, isModal = false) {
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      const cw = canvas.width;
      const ch = canvas.height;
      ctx.fillStyle = "#0b1120";
      ctx.fillRect(0, 0, cw, ch);

      const vw = this.video.videoWidth;
      const vh = this.video.videoHeight;
      if (!vw || !vh) {
        ctx.fillStyle = "#64748b";
        ctx.font = `${isModal ? 16 : 12}px sans-serif`;
        ctx.textAlign = "center";
        ctx.fillText("尚未分享畫面（請先點擊「📡 開始分享螢幕」）", cw / 2, ch / 2);
        return;
      }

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
        ctx.drawImage(this.video, sx, sy, sw, sh, 0, 0, cw, ch);
        rx = ((p.x - sx) / sw) * cw;
        ry = ((p.y - sy) / sh) * ch;
        rw = (p.w / sw) * cw;
        rh = (p.h / sh) * ch;
      } else {
        ctx.drawImage(this.video, 0, 0, cw, ch);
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
      if (!this.stream) return;
      this.drawAllPreviews();
      requestAnimationFrame(() => {
        if (this.stream) setTimeout(() => this.drawPreviewLoop(), 250);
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
  // 5. 一鍵自動驗收測試模組
  // ==========================================================================
  const SelfTest = {
    lastReport: "",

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

      // Test 1: 偵測原版 Board、Tile 方法與 API
      const b = JSMBridge.getBoard();
      const api = JSMBridge.getApiHandles();
      const ctrl = JSMBridge.findControls();
      if (b) {
        const d = JSMBridge.getBoardDims(b);
        const t0 = JSMBridge.getTile(b, 0, 0);
        const tProto = t0 ? Object.getOwnPropertyNames(Object.getPrototypeOf(t0)).slice(0, 14).join(",") : "null";
        log(`[PASS] 測試1 Board連線: ${d.width}x${d.height} (雷=${d.mines})`);
        log(`       Tile原型方法: ${tProto}`);
      } else {
        log(`[FAIL] 測試1 Board連線: 未偵測到原版 Board 物件`);
      }
      log(
        `       API狀態: renderTiles=${api.renderTiles ? "OK" : "無"} | doAnalysis=${api.doAnalysis ? "OK" : "無"} | updateMineCount=${api.updateMineCount ? "OK" : "無"}`
      );
      log(
        `       按鈕綁定: NewGame=${ctrl.newGameBtn ? "OK" : "無"} | Analyse=${ctrl.analyseBtn ? "OK" : "無"} | Style=${ctrl.styleSelect ? "OK" : "無"} | Overlay=${ctrl.overlaySelect ? "OK" : "無"}`
      );

      // Test 2: 合成 11 種標準 3D 格子圖卡驗證 HSV 讀色準確率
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
        ScreenCapture.colorProfiles = savedProf;
        log(
          `[${okCnt >= 10 ? "PASS" : "WARN"}] 測試2 預設HSV讀色分類: ${okCnt}/11 正確${fails.length ? " (誤差: " + fails.join(", ") + ")" : ""}`
        );
      } catch (err) {
        log(`[FAIL] 測試2 HSV讀色異常: ${err.message || err}`);
      }

      // Test 3: 測試 Analyser 同步寫入與觸發分析
      if (b) {
        const d = JSMBridge.getBoardDims(b);
        const testGrid = Array.from({ length: d.height }, () => Array(d.width).fill("H"));
        testGrid[0][0] = 0;
        testGrid[0][1] = 1;
        testGrid[1][0] = 1;
        testGrid[1][1] = 1;
        const syncRes = await JSMBridge.syncGridToAnalyser(testGrid, d.mines || 99, { tolerant: true });
        log(`[${syncRes.ok ? "PASS" : "FAIL"}] 測試3 Analyser同步寫入: ${syncRes.message}`);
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
    activeTab: "run",
    collapsed: false,
    layout: Util.loadJson(STORAGE_LAYOUT, { floating: false, width: 420, height: 760, left: null, top: 24 }),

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
          width: 420px;
          max-width: 96vw !important;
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
        #jsm-pro-resize-left {
          position: absolute !important;
          left: -4px !important;
          top: 0 !important;
          bottom: 0 !important;
          width: 8px !important;
          cursor: ew-resize !important;
          z-index: 10 !important;
        }
        #jsm-pro-resize-br {
          position: absolute !important;
          right: 0 !important;
          bottom: 0 !important;
          width: 16px !important;
          height: 16px !important;
          cursor: nwse-resize !important;
          z-index: 12 !important;
          background: linear-gradient(135deg, transparent 50%, #38bdf8 50%) !important;
          opacity: 0.85 !important;
          display: none;
        }
        #jsm-pro-root.jp-floating #jsm-pro-resize-br { display: block !important; }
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
        #jsm-pro-root input, #jsm-pro-root select, #jsm-pro-root textarea,
        #jsm-cap-modal input, #jsm-cap-modal select {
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
        .jp-btn-purple { background: #7c3aed !important; border-color: #a78bfa !important; }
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

        #jsm-cap-modal {
          position: fixed !important;
          inset: 0 !important;
          z-index: 1000000 !important;
          background: rgba(2, 6, 23, 0.84) !important;
          backdrop-filter: blur(4px) !important;
          display: flex !important;
          align-items: center !important;
          justify-content: center !important;
          padding: 16px !important;
          font-family: system-ui, -apple-system, "Segoe UI", sans-serif !important;
          color: #e2e8f0 !important;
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
        <div id="jsm-pro-resize-left" title="左右拖曳調整面板寬度"></div>
        <div id="jsm-pro-resize-br" title="拖曳縮放視窗大小"></div>
        <div id="jp-drag-header" class="jp-header">
          <div>
            <div class="jp-title">⚡ JSM Pro Suite</div>
            <div class="jp-ver">v${SUITE_VERSION}</div>
          </div>
          <div style="display:flex;align-items:center;gap:4px;">
            <span id="jp-conn-badge" class="jp-pill" style="background:#451a03;color:#fbbf24;">偵測中...</span>
            <button id="jp-float-btn" title="切換浮動可移動視窗 / 右側停靠" style="padding:4px 7px !important;font-size:11px !important;">🗗 浮動</button>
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

          <div id="jp-pane-cap" class="jp-pane jp-hidden" style="display:flex;flex-direction:column;gap:10px;">
            <div class="jp-card">
              <div class="jp-card-title"><span>📺 外部盤面擷取 ➔ 送入原版 JSM</span></div>
              <div class="jp-grid-2">
                <button id="jp-cap-share" class="jp-btn-blue">📡 開始分享螢幕</button>
                <button id="jp-cap-stop" class="jp-btn-red">⏹ 停止分享</button>
              </div>
              <button id="jp-cap-open-modal" class="jp-btn-purple" style="width:100% !important;">🔍 開啟放大對齊與盤面編輯視窗（拖框 / 1px微調 / 學習色樣）</button>
              <div class="jp-grid-2">
                <button id="jp-cap-auto">🤖 自動偵測格線</button>
                <button id="jp-cap-snap">🧲 框內吸附對齊</button>
              </div>
              <div class="jp-grid-2">
                <button id="jp-cap-once" class="jp-btn-green">📸 單次送入 JSM</button>
                <button id="jp-cap-loop">🔄 即時同步（關）</button>
              </div>
              <div class="jp-grid-3">
                <div><div class="jp-stat-lbl">欄(寬)</div><input id="jp-cap-cols" type="number" value="30" min="5" max="50" style="width:100%;"></div>
                <div><div class="jp-stat-lbl">列(高)</div><input id="jp-cap-rows" type="number" value="16" min="5" max="40" style="width:100%;"></div>
                <div><div class="jp-stat-lbl">雷數</div><input id="jp-cap-mines" type="number" value="99" min="1" max="500" style="width:100%;"></div>
              </div>
              <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                <input id="jp-cap-tol" type="checkbox" checked> 啟用局部矛盾容錯（自動忽略游標誤判格）
              </label>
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
              <button id="jp-m-auto">🤖 自動偵測格線</button>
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

      this.applyPanelLayout();
      this.bindEvents();
      this.renderStats();
      this.refreshConnectionBadge();
      const badgeTimer = setInterval(() => this.refreshConnectionBadge(), 1500);
      window.__JSM_PRO_CLEANUP__ = () => {
        clearInterval(badgeTimer);
        AutoRunner.stop();
        ScreenCapture.stopShare();
      };
    },

    applyPanelLayout() {
      const root = document.getElementById("jsm-pro-root");
      const floatBtn = document.getElementById("jp-float-btn");
      if (!root) return;
      const lay = this.layout;
      if (lay.floating) {
        root.classList.add("jp-floating");
        const w = Util.clamp(Number(lay.width) || 440, 340, Math.min(920, window.innerWidth - 20));
        const h = Util.clamp(Number(lay.height) || 720, 380, window.innerHeight - 20);
        const left =
          lay.left !== null
            ? Util.clamp(lay.left, 8, Math.max(8, window.innerWidth - w - 8))
            : Math.max(8, window.innerWidth - w - 16);
        const top = Util.clamp(Number(lay.top) || 20, 8, Math.max(8, window.innerHeight - h - 8));
        root.style.width = `${w}px`;
        root.style.height = `${h}px`;
        root.style.left = `${left}px`;
        root.style.top = `${top}px`;
        root.style.right = "auto";
        if (floatBtn) floatBtn.textContent = "📌 停靠";
      } else {
        root.classList.remove("jp-floating");
        const w = Util.clamp(Number(lay.width) || 420, 340, Math.min(860, window.innerWidth - 40));
        root.style.width = `${w}px`;
        root.style.height = "100vh";
        root.style.left = "auto";
        root.style.top = "0px";
        root.style.right = "0px";
        if (floatBtn) floatBtn.textContent = "🗗 浮動";
      }
      Util.saveJson(STORAGE_LAYOUT, lay);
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

      $("jp-close-btn").addEventListener("click", () => this.setCollapsed(true));
      $("jp-float-btn").addEventListener("click", () => {
        this.layout.floating = !this.layout.floating;
        this.applyPanelLayout();
      });

      let panelDrag = null;
      $("jp-drag-header").addEventListener("mousedown", (ev) => {
        if (!this.layout.floating || ev.target.closest("button")) return;
        const rect = $("jsm-pro-root").getBoundingClientRect();
        panelDrag = { mode: "move", sx: ev.clientX, sy: ev.clientY, origL: rect.left, origT: rect.top };
      });
      $("jsm-pro-resize-left").addEventListener("mousedown", (ev) => {
        const rect = $("jsm-pro-root").getBoundingClientRect();
        panelDrag = { mode: "left", sx: ev.clientX, origW: rect.width, origL: rect.left };
        ev.preventDefault();
      });
      $("jsm-pro-resize-br").addEventListener("mousedown", (ev) => {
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

      document.querySelectorAll("#jsm-pro-root .jp-tab-btn").forEach((btn) => {
        btn.addEventListener("click", () => this.switchTab(btn.dataset.tab));
      });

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

      $("jp-cap-share").addEventListener("click", () => ScreenCapture.startShare());
      $("jp-cap-stop").addEventListener("click", () => ScreenCapture.stopShare());
      $("jp-cap-open-modal").addEventListener("click", () => this.openCaptureModal(true));
      $("jp-cap-auto").addEventListener("click", () => ScreenCapture.autoDetectGrid());
      $("jp-cap-snap").addEventListener("click", () => ScreenCapture.snapRoiToGrid(false));
      $("jp-cap-once").addEventListener("click", () => ScreenCapture.captureAndSync(true));
      $("jp-cap-loop").addEventListener("click", () => ScreenCapture.toggleAutoSync());
      $("jp-cap-cols").addEventListener("change", (e) => {
        ScreenCapture.cols = Util.clamp(Number(e.target.value) || 30, 5, 50);
        ScreenCapture.refreshPreviewOnly();
      });
      $("jp-cap-rows").addEventListener("change", (e) => {
        ScreenCapture.rows = Util.clamp(Number(e.target.value) || 16, 5, 40);
        ScreenCapture.refreshPreviewOnly();
      });
      $("jp-cap-mines").addEventListener("change", (e) => {
        ScreenCapture.mines = Util.clamp(Number(e.target.value) || 99, 1, 500);
      });
      $("jp-cap-tol").addEventListener("change", (e) => {
        ScreenCapture.tolerant = Boolean(e.target.checked);
      });

      ScreenCapture.attachCanvasInteraction($("jsm-cap-preview"), false);
      ScreenCapture.attachCanvasInteraction($("jsm-cap-modal-canvas"), true);

      $("jp-m-close").addEventListener("click", () => this.openCaptureModal(false));
      $("jp-m-auto").addEventListener("click", () => ScreenCapture.autoDetectGrid());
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

      window.addEventListener(
        "keydown",
        (ev) => {
          if (!ScreenCapture.modalOpen) return;
          if (ev.target && /input|textarea|select/i.test(ev.target.tagName)) return;
          if (ev.key === "Escape") {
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
        listenerOpts
      );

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
      btn.textContent = ScreenCapture.autoSync ? "🔄 即時同步（運作中）" : "🔄 即時同步（關）";
      btn.classList.toggle("jp-btn-green", ScreenCapture.autoSync);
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
  window.__JSM_PRO_SUITE_CLEANUP__ = () => {
    AutoRunner.stop();
    ScreenCapture.stopShare();
    activeIntervals.forEach((id) => clearInterval(id));
    activeIntervals.clear();
    if (cleanupAC) cleanupAC.abort();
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
