/**
 * ============================================================================
 * JSMinesweeper Pro Suite (GitHub Pages 專用最終版)
 * 版本號：2026.12.22-2346
// ... existing code ...
(function () {
  "use strict";

  const SUITE_VERSION = "2026.12.22-2346";

  if (window.__JSM_PRO_SUITE_V2__) return;
  window.__JSM_PRO_SUITE_V2__ = true;
  window.__JSM_PRO_SUITE_VERSION__ = SUITE_VERSION;
  console.info(`[JSM Pro Suite] Loaded v${SUITE_VERSION}`);

  const STORAGE_RECORDS = "jsm_pro_records_v2";
  const STORAGE_BINDINGS = "jsm_pro_bindings_v2";
  const STORAGE_CALIB = "jsm_pro_calib_v2";

  // ==========================================================================
  // 1. 通用工具函式
// ... existing code ...
            log("INFO", `Tile 方法: ${protoKeys || "(無 prototype 方法)"}`);
          }
        } else {
          log("FAIL", "測試1-原版Board: 找不到全域 board 物件！請確認 index.html 已正確載入原版腳本。");
          const dbg = JSMBridge.scanGlobalsForDebug();
          log("INFO", `全域掃描結果: ${dbg.length ? dbg.join(" | ") : "(無相符全域變數)"}`);
          const scripts = Array.from(document.querySelectorAll("script[src]")).map((s) => s.getAttribute("src")).join(", ");
          log("INFO", `已載入 script: ${scripts || "(無)"}`);
        }

        if (apiState.renderTiles && apiState.doAnalysis) {
// ... existing code ...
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
