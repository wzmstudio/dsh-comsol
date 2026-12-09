window.__ModuleLoader__.load({
  id: '@albertwang08/dsh-comsol',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef, useCallback, useMemo } = React

    const API = (typeof window !== 'undefined' && window.__DSH_COMSOL_API__) || '/dsh-comsol'

    /* =====================================================================
     * dsh-comsol sidebar workbench — "calibrated console".
     *
     * Design position (Operate mode):
     *   1. Chrome is achromatic. Colour is reserved for state (live / done /
     *      caution / failed) and for data (field colour maps, solver traces).
     *      Hierarchy comes from hairlines, luminance steps and type weight,
     *      never from gradients or glows.
     *   2. Every quantity is a measurement: monospace, tabular figures, and a
     *      calibrated scale (tick marks, decade labels, units) where the value
     *      is a range rather than a point.
     *   3. Sections are console rails (full-bleed, hairline separated), not
     *      floating cards; the workbench reads as one instrument panel.
     * ===================================================================== */

    // ---------------------------------------------------------------- styles
    const CSS = `
      /* Theme contract: every colour below resolves from the DSH alias tokens, so
         the workbench follows the host light/dark theme instead of assuming one.
         Fallbacks are the previous dark-console values and are only used when the
         host does not define the token. */
      .dc-root {
        --dc-bg: var(--dsw-alias-bg-base, #0C0E10);
        --dc-layer1: var(--dsw-alias-bg-layer-1, #101315);
        --dc-layer2: var(--dsw-alias-bg-layer-2, #15191C);
        --dc-overlay: var(--dsw-alias-bg-overlay, #1A1F24);
        --dc-side: var(--dsw-specific-sidebar-fill, var(--dc-bg));
        --dc-line: var(--dsw-alias-border-l1, rgba(233,238,242,.085));
        --dc-line2: var(--dsw-alias-border-l2, rgba(233,238,242,.145));
        --dc-t1: var(--dsw-alias-label-primary, #E6EAED);
        --dc-t2: var(--dsw-alias-label-secondary, #A6AFB7);
        --dc-t3: var(--dsw-alias-label-secondary, #7D868E);
        --dc-live: var(--dsw-alias-brand-primary, #7FB0E0);
        --dc-ok: var(--dsw-alias-state-success-primary, #63BD8E);
        --dc-warn: var(--dsw-alias-state-warn-primary, #DBAA4A);
        --dc-err: var(--dsw-alias-state-error-primary, #E8766B);
        --dc-idle: var(--dsw-alias-state-idle-primary, #7D868E);
        --dc-paper: var(--dsw-alias-label-primary, #E7EBEE);
        --dc-ink: var(--dsw-alias-bg-base, #0B0D0F);
        --dc-panel: var(--dsw-alias-bg-layer-1, rgba(255,255,255,.022));
        --dc-panel2: var(--dsw-alias-bg-layer-2, rgba(255,255,255,.045));
        --dc-hover: var(--dsw-alias-bg-layer-2, rgba(255,255,255,.045));
        --dc-input: var(--dsw-alias-bg-layer-2, rgba(0,0,0,.24));
        --dc-canvas: var(--dsw-alias-bg-layer-1, #07090B);
        --dc-mono: ui-monospace, SFMono-Regular, "Cascadia Mono", Menlo, Consolas, monospace;
        --dc-pad: 12px;
        position: relative;
        display: flex; flex-direction: column;
        height: 100%; min-height: 0; overflow: hidden;
        background: var(--dc-side);
        color: var(--dc-t1);
        color-scheme: light dark;
        font: 400 12px/1.45 system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif;
        -webkit-font-smoothing: antialiased;
        container-type: inline-size;
        container-name: dcw;
        accent-color: var(--dc-live);
      }
      .dc-root *, .dc-root *::before, .dc-root *::after { box-sizing: border-box; }
      .dc-root button { font-family: inherit; font-size: inherit; }
      .dc-root :focus-visible { outline: 2px solid var(--dc-live); outline-offset: 1px; }
      .dc-mono { font-family: var(--dc-mono); font-variant-numeric: tabular-nums; }
      .dc-hide { display: none !important; }

      /* ---------------------------------------------------------- header */
      .dc-head { flex: 0 0 auto; padding: 9px var(--dc-pad) 8px; border-bottom: 1px solid var(--dc-line);
        background: var(--dc-panel); }
      .dc-head-top { display: flex; align-items: center; gap: 8px; min-width: 0; }
      .dc-mark { width: 22px; height: 22px; flex: 0 0 auto; display: grid; place-items: center;
        border: 1px solid var(--dc-line2); border-radius: 3px; color: var(--dc-live);
        background: transparent; }
      .dc-brand { min-width: 0; }
      .dc-brand-name { font-size: 13px; font-weight: 600; letter-spacing: .01em; line-height: 1.1; }
      .dc-brand-sub { font-size: 10px; letter-spacing: .1em; text-transform: uppercase;
        color: var(--dc-t3); line-height: 1.2; margin-top: 2px; white-space: nowrap; }
      .dc-conn { margin-left: auto; display: inline-flex; align-items: center; gap: 5px;
        font-size: 10px; color: var(--dc-t2); white-space: nowrap; letter-spacing: .02em; }
      .dc-conn.ok { color: var(--dc-ok); }
      .dc-conn.warn { color: var(--dc-warn); }
      .dc-conn.err { color: var(--dc-err); }
      .dc-dot { width: 5px; height: 5px; border-radius: 50%; background: currentColor; flex: 0 0 auto; }
      .dc-dot.pulse { animation: dc-pulse 1.6s ease-in-out infinite; }
      @keyframes dc-pulse { 0%,100% { opacity: 1 } 50% { opacity: .3 } }
      .dc-head-actions { display: flex; align-items: center; gap: 6px; margin-top: 8px; min-width: 0; flex-wrap: nowrap; overflow: hidden; }
      .dc-spacer { flex: 1 1 auto; min-width: 2px; }

      /* ----------------------------------------------------------- buttons */
      .dc-btn { display: inline-flex; align-items: center; justify-content: center; gap: 5px;
        height: 26px; padding: 0 9px; border: 1px solid transparent; border-radius: 3px;
        background: transparent; color: var(--dc-t1); font-size: 11.5px; line-height: 1;
        white-space: nowrap; cursor: pointer;
        transition: background .12s, border-color .12s, color .12s, opacity .12s; }
      .dc-btn:hover { background: var(--dc-hover); }
      .dc-btn:active { transform: translateY(.5px); }
      .dc-btn[disabled] { opacity: .36; cursor: not-allowed; transform: none; }
      .dc-btn svg { flex: 0 0 auto; }
      .dc-btn--ghost { border-color: var(--dc-line); background: var(--dc-layer1); }
      .dc-btn--ghost:hover { border-color: var(--dc-line2); background: var(--dc-layer2); }
      /* Primary key: filled with label-primary and lettered with bg-base, so the
         fill/text pair inverts with the host theme (dark text on light in dark
         mode, light text on dark in light mode). Specificity + !important guard
         the pair against host-wide button color rules inside the sidebar. */
      .dc-root .dc-btn--primary,
      .dc-root .dc-btn--primary:hover,
      .dc-root .dc-btn--primary:focus { color: var(--dc-ink) !important;
        -webkit-text-fill-color: var(--dc-ink) !important; }
      .dc-root .dc-btn--primary { background: var(--dc-paper); border-color: var(--dc-paper);
        font-weight: 600; }
      .dc-root .dc-btn--primary:hover { filter: brightness(1.08); }
      .dc-root .dc-btn--primary[disabled] { background: var(--dc-line2); border-color: transparent;
        opacity: .75; }
      .dc-root .dc-btn--primary[disabled] { color: var(--dc-ink) !important; }
      .dc-root .dc-btn--danger,
      .dc-root .dc-btn--danger:hover { color: var(--dc-err) !important; }
      .dc-root .dc-btn--quiet,
      .dc-root .dc-btn--quiet:hover { color: var(--dc-t2); }
      .dc-btn--danger { border-color: var(--dc-err); color: var(--dc-err);
        background: transparent; }
      .dc-btn--danger:hover { background: var(--dc-hover); }
      .dc-btn--quiet { color: var(--dc-t2); padding: 0 6px; }
      .dc-btn--quiet:hover { color: var(--dc-t1); }
      .dc-btn--only { width: 26px; padding: 0; }
      .dc-btn--sm { height: 22px; font-size: 10.5px; padding: 0 7px; }
      .dc-btn--sm.dc-btn--only { width: 22px; }
      .dc-grp { display: inline-flex; align-items: stretch; border: 1px solid var(--dc-line);
        border-radius: 3px; overflow: hidden; background: var(--dc-layer1); flex: 0 0 auto; }
      .dc-grp > .dc-btn { border-radius: 0; height: 26px; }
      .dc-grp > .dc-btn + .dc-btn { border-left: 1px solid var(--dc-line); }
      .dc-grp > .dc-btn:hover { background: var(--dc-hover); }
      .dc-spin { animation: dc-spin 1s linear infinite; display: inline-flex; }
      @keyframes dc-spin { to { transform: rotate(360deg); } }

      /* ------------------------------------------------------------- chip */
      .dc-chip { display: inline-flex; align-items: center; gap: 5px; height: 20px; padding: 0 6px;
        border: 1px solid var(--dc-line); border-radius: 2px; background: var(--dc-layer1);
        color: var(--dc-t2); font-size: 10.5px; font-family: var(--dc-mono); white-space: nowrap;
        max-width: 100%; overflow: hidden; }
      .dc-chip .s { color: var(--dc-t3); }
      button.dc-chip { cursor: pointer; transition: border-color .12s, color .12s, background .12s; }
      button.dc-chip:hover { border-color: var(--dc-line2); color: var(--dc-t1); }
      button.dc-chip[aria-pressed="true"] { color: var(--dc-t1); border-color: var(--dc-live);
        background: transparent; }
      button.dc-chip[aria-pressed="true"] .s { color: var(--dc-live); }
      .dc-chip.warn { color: var(--dc-warn); border-color: var(--dc-warn); background: transparent; }

      /* ------------------------------------------------------------- pill */
      .dc-pill { display: inline-flex; align-items: center; gap: 4px; height: 16px; padding: 0 5px;
        border: 1px solid var(--dc-line); border-radius: 2px; font-size: 10px; line-height: 1;
        color: var(--dc-t2); white-space: nowrap; letter-spacing: .02em; }
      .dc-pill.ok { color: var(--dc-ok); border-color: var(--dc-ok); background: transparent; }
      .dc-pill.run { color: var(--dc-live); border-color: var(--dc-live); background: transparent; }
      .dc-pill.warn { color: var(--dc-warn); border-color: var(--dc-warn); background: transparent; }
      .dc-pill.err { color: var(--dc-err); border-color: var(--dc-err); background: transparent; }
      .dc-pill.quiet { color: var(--dc-t3); }

      /* ----------------------------------------------------- pipeline bus */
      .dc-bus { flex: 0 0 auto; display: grid; grid-template-columns: repeat(4, minmax(0,1fr));
        border-bottom: 1px solid var(--dc-line); background: var(--dc-panel); }
      .dc-bus-cell { display: flex; flex-direction: column; gap: 2px; padding: 6px var(--dc-pad) 7px;
        border: 0; background: none; text-align: left; cursor: pointer; min-width: 0; color: inherit; }
      .dc-bus-cell:first-child { padding-left: var(--dc-pad); }
      .dc-bus-cell + .dc-bus-cell { border-left: 1px solid var(--dc-line); }
      .dc-bus-cell:hover { background: var(--dc-hover); }
      .dc-bus-cell:focus-visible { outline-offset: -2px; }
      .dc-bus-k { font-size: 10px; line-height: 1.2; letter-spacing: .09em; text-transform: uppercase;
        color: var(--dc-t3); white-space: nowrap; }
      .dc-bus-v { font-family: var(--dc-mono); font-variant-numeric: tabular-nums; font-size: 12.5px;
        line-height: 1.25; font-weight: 600; color: var(--dc-t1); white-space: nowrap;
        overflow: hidden; text-overflow: ellipsis; }
      .dc-bus-v.mute { color: var(--dc-t3); font-weight: 400; }
      .dc-bus-v.warn { color: var(--dc-warn); }
      .dc-bus-v.live { color: var(--dc-live); }

      /* -------------------------------------------------------- live job */
      .dc-live { flex: 0 0 auto; padding: 8px var(--dc-pad) 9px; border-bottom: 1px solid var(--dc-line);
        background: var(--dc-layer1); }
      .dc-live-top { display: flex; align-items: center; gap: 7px; font-size: 11px; min-width: 0; }
      .dc-live-phase { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis;
        white-space: nowrap; color: var(--dc-t1); }
      .dc-live-num { font-family: var(--dc-mono); font-variant-numeric: tabular-nums; font-size: 11.5px;
        color: var(--dc-t1); flex: 0 0 auto; }
      .dc-live-sep { color: var(--dc-t3); flex: 0 0 auto; }
      .dc-meter { position: relative; height: 4px; margin-top: 7px; border-radius: 1px;
        background: var(--dc-line2); overflow: hidden; }
      .dc-meter > i { position: absolute; top: 0; bottom: 0; left: 0; background: var(--dc-live);
        border-radius: 1px; transition: width .35s ease; }
      .dc-meter.indet > i { width: 30%; animation: dc-indet 1.5s ease-in-out infinite; }
      .dc-meter::after { content: ""; position: absolute; inset: 0; pointer-events: none;
        background: repeating-linear-gradient(90deg, transparent 0 calc(25% - 1px),
          var(--dc-bg) calc(25% - 1px) 25%); }
      @keyframes dc-indet { 0% { left: -32% } 100% { left: 102% } }
      .dc-meter--ok > i { background: var(--dc-ok); }
      .dc-meter--err > i { background: var(--dc-err); }
      .dc-meter--warn > i { background: var(--dc-warn); }
      .dc-meter--strip { margin-top: 7px; }
      .dc-meter--detail { margin-top: 6px; }
      .dc-root a.dc-btn { text-decoration: none; }

      /* ------------------------------------------------------------ tabs */
      .dc-tabs { flex: 0 0 auto; display: flex; align-items: stretch; padding: 0 var(--dc-pad);
        border-bottom: 1px solid var(--dc-line); background: var(--dc-panel); }
      .dc-tab { position: relative; display: inline-flex; align-items: center; gap: 6px;
        padding: 9px 9px 8px; margin-bottom: -1px; border: 0; border-bottom: 2px solid transparent;
        background: none; color: var(--dc-t2); font-size: 11.5px; cursor: pointer; white-space: nowrap; }
      .dc-tab:first-child { padding-left: 0; }
      .dc-tab:last-child { padding-right: 0; }
      .dc-tab:hover { color: var(--dc-t1); }
      .dc-tab[aria-selected="true"] { color: var(--dc-t1); font-weight: 600; border-bottom-color: var(--dc-t1); }
      .dc-tab-count { font-family: var(--dc-mono); font-size: 10px; line-height: 1.4; padding: 0 3px;
        border: 1px solid var(--dc-line); border-radius: 2px; color: var(--dc-t3); }
      .dc-tab[aria-selected="true"] .dc-tab-count { color: var(--dc-t1); border-color: var(--dc-line2); }
      .dc-tab-count.live { color: var(--dc-live); border-color: var(--dc-live); }

      /* --------------------------------------------------------- errors */
      .dc-errbar { flex: 0 0 auto; display: flex; align-items: flex-start; gap: 8px;
        padding: 7px var(--dc-pad); border-bottom: 1px solid var(--dc-line);
        border-left: 2px solid var(--dc-err); background: transparent; color: var(--dc-err);
        font-size: 11px; line-height: 1.45; }
      .dc-errbar .m { flex: 1 1 auto; min-width: 0; word-break: break-word; }
      .dc-errbar .m b { color: var(--dc-t1); font-weight: 600; }

      /* ----------------------------------------------------------- body */
      .dc-body { flex: 1 1 auto; min-height: 0; overflow-y: auto; overflow-x: hidden;
        overscroll-behavior: contain; scrollbar-width: thin;
        scrollbar-color: var(--dc-line2) transparent; }
      .dc-body::-webkit-scrollbar { width: 10px; }
      .dc-body::-webkit-scrollbar-track { background: transparent; }
      .dc-body::-webkit-scrollbar-thumb { background: var(--dc-line2); border-radius: 99px;
        border: 2px solid var(--dc-bg); background-clip: content-box; }
      .dc-body::-webkit-scrollbar-thumb:hover { background: var(--dc-line2); background-clip: content-box; }
      .dc-pane { min-width: 0; }
      .dc-pane[hidden] { display: none; }
      .dc-split { display: grid; grid-template-columns: minmax(0,1fr); align-items: stretch; }
      .dc-col { display: flex; flex-direction: column; min-width: 0; }
      .dc-model { display: grid; grid-template-columns: minmax(0,1fr); align-items: stretch; }
      .dc-results { display: grid; grid-template-columns: minmax(0,1fr); }
      .dc-results > div { min-width: 0; }
      .dc-model > .dc-col { display: flex; flex-direction: column; min-width: 0; }

      /* -------------------------------------------------------- section */
      .dc-sec { border-bottom: 1px solid var(--dc-line); min-width: 0; }
      .dc-sec-h { display: flex; align-items: center; gap: 8px; min-height: 28px;
        padding: 4px var(--dc-pad); background: var(--dc-panel); min-width: 0; }
      .dc-sec-t { font-size: 11.5px; font-weight: 600; letter-spacing: .01em; flex: 0 0 auto; }
      .dc-sec-meta { font-size: 10px; color: var(--dc-t3); font-family: var(--dc-mono);
        font-variant-numeric: tabular-nums; flex: 1 1 auto; min-width: 0; overflow: hidden;
        text-overflow: ellipsis; white-space: nowrap; }
      .dc-sec-act { display: flex; align-items: center; gap: 4px; flex: 0 0 auto; }
      .dc-sec-b { padding: 8px var(--dc-pad) 10px; min-width: 0; }
      .dc-sec-b.flush { padding: 0; }

      /* ---------------------------------------------------------- inputs */
      .dc-in, .dc-sel { height: 24px; padding: 0 6px; border: 1px solid var(--dc-line);
        border-radius: 3px; background: var(--dc-input); color: var(--dc-t1);
        font-size: 11px; font-family: inherit; min-width: 0; }
      .dc-in:focus, .dc-sel:focus { outline: none; border-color: var(--dc-live);
        box-shadow: 0 0 0 2px var(--dc-line2); }
      .dc-in:disabled, .dc-sel:disabled { opacity: .45; }
      .dc-in.mono { font-family: var(--dc-mono); font-variant-numeric: tabular-nums; }
      .dc-sel { padding-right: 2px; }
      .dc-sel option { background: var(--dc-layer2); color: var(--dc-t1); }
      .dc-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; min-width: 0; }
      .dc-row.tight { gap: 4px; }
      .dc-lbl { font-size: 10px; color: var(--dc-t3); letter-spacing: .04em; text-transform: uppercase;
        white-space: nowrap; flex: 0 0 auto; }
      .dc-hint { font-size: 10.5px; line-height: 1.5; color: var(--dc-t3); }
      .dc-hint + .dc-hint { margin-top: 4px; }
      .dc-hint b { color: var(--dc-t2); font-weight: 600; }
      .dc-note { border-left: 2px solid var(--dc-line2); padding: 1px 0 1px 8px; }

      /* ---------------------------------------------------- segmented */
      .dc-seg { display: inline-flex; align-items: stretch; border: 1px solid var(--dc-line);
        border-radius: 3px; overflow: hidden; background: var(--dc-layer1); }
      .dc-seg > button { height: 24px; padding: 0 8px; border: 0; background: none;
        color: var(--dc-t2); font-size: 10.5px; font-family: inherit; cursor: pointer;
        letter-spacing: .03em; }
      .dc-seg > button + button { border-left: 1px solid var(--dc-line); }
      .dc-seg > button:hover { background: var(--dc-hover); color: var(--dc-t1); }
      .dc-seg > button[aria-pressed="true"] { background: var(--dc-line2); color: var(--dc-t1); font-weight: 600; }

      /* --------------------------------------------------------- slider */
      .dc-slider { -webkit-appearance: none; appearance: none; width: 100%; height: 16px;
        background: transparent; cursor: pointer; margin: 0; }
      .dc-slider::-webkit-slider-runnable-track { height: 3px; border-radius: 2px;
        background: var(--dc-line2); }
      .dc-slider::-webkit-slider-thumb { -webkit-appearance: none; width: 11px; height: 11px;
        border-radius: 50%; background: var(--dc-paper); margin-top: -4px;
        box-shadow: 0 0 0 1px rgba(0,0,0,.4); }
      .dc-slider:focus-visible { outline: none; }
      .dc-slider:focus-visible::-webkit-slider-thumb { box-shadow: 0 0 0 2px var(--dc-live); }
      .dc-slider:focus-visible::-webkit-slider-runnable-track { box-shadow: 0 0 0 1px var(--dc-live); }
      .dc-scale { height: 5px; margin-top: 1px; border-right: 1px solid var(--dc-line2);
        background: repeating-linear-gradient(90deg, var(--dc-line2) 0 1px, transparent 1px 25%); }
      .dc-scale-lbl { display: flex; justify-content: space-between; gap: 8px; margin-top: 3px;
        font-family: var(--dc-mono); font-size: 10px; color: var(--dc-t3);
        font-variant-numeric: tabular-nums; }

      /* --------------------------------------------------------- tables */
      .dc-tbl { width: 100%; border-collapse: collapse; table-layout: fixed; }
      .dc-tbl th { font-size: 10px; font-weight: 500; color: var(--dc-t3); text-align: left;
        letter-spacing: .05em; text-transform: uppercase; padding: 0 5px 5px;
        border-bottom: 1px solid var(--dc-line); white-space: nowrap; overflow: hidden;
        text-overflow: ellipsis; }
      .dc-tbl td { font-size: 11px; padding: 4px 5px; border-bottom: 1px solid var(--dc-line);
        vertical-align: middle; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .dc-tbl tr:last-child td { border-bottom: 0; }
      .dc-tbl tbody tr:hover td { background: var(--dc-hover); }
      .dc-tbl .num { text-align: right; font-family: var(--dc-mono); font-variant-numeric: tabular-nums; }
      .dc-tbl .numh { text-align: right; }
      .dc-tbl .inp { width: 100%; height: 22px; font-size: 10.5px; }
      .dc-tblwrap { max-height: 172px; overflow: auto; border: 1px solid var(--dc-line);
        border-radius: 2px; background: var(--dc-layer1); }
      .dc-tblwrap .dc-tbl th { position: sticky; top: 0; z-index: 1; background: var(--dc-layer2);
        padding-top: 5px; }
      .dc-tblwrap .dc-tbl td { padding: 3px 5px; }
      .dc-tbl.iter { table-layout: auto; }
      @container dcw (max-width: 400px) {
        .dc-tbl .opt { display: none; }
      }
      .dc-tr-changed td { background: var(--dc-hover); }
      .dc-tr-changed td:first-child { box-shadow: inset 2px 0 0 var(--dc-live); }

      /* ------------------------------------------------------- kv / stats */
      .dc-kv { display: grid; grid-template-columns: 68px minmax(0,1fr); gap: 4px 8px;
        margin: 0; font-size: 11px; align-items: baseline; }
      .dc-kv dt { margin: 0; font-size: 10px; letter-spacing: .04em; text-transform: uppercase;
        color: var(--dc-t3); white-space: nowrap; }
      .dc-kv dd { margin: 0; min-width: 0; color: var(--dc-t1); overflow: hidden;
        text-overflow: ellipsis; white-space: nowrap; }
      .dc-kv dd.mono { font-family: var(--dc-mono); font-variant-numeric: tabular-nums; }
      .dc-kv dd.dim { color: var(--dc-t2); }
      .dc-stats { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 1px;
        background: var(--dc-line); border: 1px solid var(--dc-line); border-radius: 2px;
        overflow: hidden; }
      .dc-stats > div { background: var(--dc-bg); padding: 5px 7px; min-width: 0; }
      .dc-stats .l { font-size: 10px; letter-spacing: .05em; text-transform: uppercase; color: var(--dc-t3); }
      .dc-stats .v { font-family: var(--dc-mono); font-variant-numeric: tabular-nums; font-size: 12.5px;
        color: var(--dc-t1); margin-top: 1px; overflow: hidden; text-overflow: ellipsis;
        white-space: nowrap; }

      /* ------------------------------------------------------------ tree */
      .dc-tree { max-height: 320px; overflow: auto; font-size: 11px; margin: 0 -4px; }

      .dc-tnode { display: flex; align-items: center; gap: 3px; min-height: 20px; border-radius: 2px; }
      .dc-tnode:hover { background: var(--dc-hover); }
      .dc-tchev { width: 14px; height: 16px; flex: 0 0 auto; display: grid; place-items: center;
        padding: 0; border: 0; background: none; color: var(--dc-t3); cursor: pointer; }
      .dc-tchev svg { transition: transform .12s ease; }
      .dc-tchev[aria-expanded="true"] svg { transform: rotate(90deg); }
      .dc-tnode.sel { background: var(--dc-hover); box-shadow: inset 2px 0 0 var(--dc-live); }
      .dc-tnode { cursor: pointer; }
      .dc-tchev[disabled] { opacity: .25; cursor: default; }
      .dc-tlabel { flex: 0 1 auto; min-width: 0; max-width: 76%; overflow: hidden;
        text-overflow: ellipsis; white-space: nowrap; color: var(--dc-t1); }
      .dc-ttag { flex: 0 0 auto; margin-left: 8px; font-family: var(--dc-mono); font-size: 10px; color: var(--dc-t3); }
      .dc-ttype { flex: 0 0 auto; font-size: 10px; color: var(--dc-t3); margin-left: 6px; }

      /* ------------------------------------------------------------ jobs */
      .dc-joblist { display: flex; flex-direction: column; }
      .dc-job { display: grid; grid-template-columns: 2px minmax(0,1fr) auto; gap: 0 8px;
        align-items: center; width: 100%; padding: 6px var(--dc-pad) 6px 9px;
        border: 0; border-bottom: 1px solid var(--dc-line); background: none; color: inherit;
        font: inherit; text-align: left; cursor: pointer; }
      .dc-job:last-child { border-bottom: 0; }
      .dc-job:hover { background: var(--dc-hover); }
      .dc-job[aria-current="true"] { background: var(--dc-hover); }
      .dc-job-rail { width: 2px; align-self: stretch; min-height: 20px; border-radius: 1px;
        background: var(--dc-line2); }
      .dc-job--run .dc-job-rail { background: var(--dc-live); }
      .dc-job--ok .dc-job-rail { background: var(--dc-ok); }
      .dc-job--err .dc-job-rail { background: var(--dc-err); }
      .dc-job--warn .dc-job-rail { background: var(--dc-warn); }
      .dc-job-main { min-width: 0; }
      .dc-job-id { font-family: var(--dc-mono); font-size: 11px; color: var(--dc-t1);
        display: flex; align-items: center; gap: 5px; min-width: 0; }
      .dc-job-sub { font-size: 10px; color: var(--dc-t3); margin-top: 1px; display: flex; gap: 6px;
        min-width: 0; overflow: hidden; white-space: nowrap; }
      .dc-job-sub span { overflow: hidden; text-overflow: ellipsis; }
      .dc-job-r { display: flex; flex-direction: column; align-items: flex-end; gap: 2px;
        flex: 0 0 auto; }
      .dc-job-pct { font-family: var(--dc-mono); font-variant-numeric: tabular-nums; font-size: 11px;
        color: var(--dc-t1); }

      /* --------------------------------------------------------- results */
      .dc-img { position: relative; border: 1px solid var(--dc-line); background: var(--dc-canvas);
        display: grid; place-items: center; min-height: 84px; border-radius: 2px; overflow: hidden;
        padding: 6px; }
      .dc-img img { display: block; width: 100%; height: auto; }
      .dc-img-ph { padding: 26px 10px; font-size: 10.5px; color: var(--dc-t3); text-align: center; }
      .dc-canvas { position: relative; height: 260px; border: 1px solid var(--dc-line);
        background: var(--dc-canvas); border-radius: 2px; overflow: hidden; }
      .dc-canvas canvas { display: block; width: 100%; height: 100%; cursor: grab; touch-action: none; }
      .dc-canvas canvas.flat { cursor: default; }
      .dc-canvas-hint { position: absolute; left: 6px; bottom: 5px; font-size: 10px; color: var(--dc-t3);
        background: var(--dc-overlay); padding: 1px 5px; border-radius: 2px; pointer-events: none; }
      .dc-canvas-act { position: absolute; top: 5px; right: 5px; display: flex; gap: 3px; z-index: 2; }
      .dc-vplay { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding: 6px 8px;
        border: 1px solid var(--dc-line); border-radius: 3px; background: var(--dc-layer1); }
      .dc-vplay-range { flex: 1 1 90px; min-width: 70px; }
      .dc-vplay-num { font-size: 10.5px; color: var(--dc-t2); white-space: nowrap; }
      .dc-stale { display: flex; align-items: center; gap: 8px; padding: 6px 12px;
        border-bottom: 1px solid var(--dc-line); border-left: 2px solid var(--dc-warn);
        background: var(--dc-layer1); font-size: 11px; color: var(--dc-t1); }
      .dc-stale .m { flex: 1 1 auto; min-width: 0; }
      .dc-node-prop { display: grid; grid-template-columns: 96px minmax(0,1fr); gap: 4px 8px;
        align-items: center; }
      .dc-node-prop label { font-family: var(--dc-mono); font-size: 10px; color: var(--dc-t3);
        overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .dc-node-prop input[type=text], .dc-node-prop input[type=number] { height: 22px; font-size: 10.5px; }
      .dc-node-prop textarea { min-height: 46px; width: 100%; resize: vertical; font-family: var(--dc-mono);
        font-size: 10px; background: var(--dc-input); color: var(--dc-t1); border: 1px solid var(--dc-line);
        border-radius: 3px; padding: 3px 5px; }
      .dc-badge-stale { margin-left: 6px; color: var(--dc-warn); border-color: var(--dc-warn); }

      /* ----------------------------------------------------------- empty */
      .dc-empty { display: flex; flex-direction: column; align-items: center; gap: 7px;
        padding: 20px 10px 22px; text-align: center; }
      .dc-empty-ico { color: var(--dc-t3); opacity: .85; }
      .dc-empty-t { font-size: 12px; font-weight: 600; color: var(--dc-t1); }
      .dc-empty-b { font-size: 11px; line-height: 1.5; color: var(--dc-t2); max-width: 36ch; }

      /* --------------------------------------------------------- log/pre */
      .dc-log { margin: 0; border: 1px solid var(--dc-line); border-radius: 2px;
        background: var(--dc-canvas); max-height: 220px; overflow: auto; padding: 7px 8px; }
      .dc-log-line { font-family: var(--dc-mono); font-size: 10px; line-height: 1.55;
        color: var(--dc-t2); white-space: pre-wrap; word-break: break-word; }
      .dc-log-line.e { color: var(--dc-err); }
      .dc-log-line.w { color: var(--dc-warn); }
      .dc-pre { margin: 0; padding: 7px 8px; border: 1px solid var(--dc-line); border-radius: 2px;
        background: var(--dc-canvas); color: var(--dc-err); font-family: var(--dc-mono); font-size: 10px;
        line-height: 1.5; max-height: 160px; overflow: auto; white-space: pre-wrap;
        word-break: break-word; }
      .dc-note-list { display: flex; flex-direction: column; gap: 0; }
      .dc-note-item { display: flex; gap: 6px; padding: 3px 0; font-size: 10.5px; color: var(--dc-t2);
        border-bottom: 1px solid var(--dc-hover); line-height: 1.45; }
      .dc-note-item:last-child { border-bottom: 0; }
      .dc-note-item .i { flex: 0 0 auto; font-family: var(--dc-mono); font-size: 10px; color: var(--dc-t3);
        min-width: 14px; text-align: right; }

      /* -------------------------------------------------------- toast/dlg */
      .dc-toast { position: absolute; left: var(--dc-pad); right: var(--dc-pad); bottom: 10px;
        z-index: 30; display: flex; align-items: flex-start; gap: 7px; padding: 8px 9px;
        border: 1px solid var(--dc-line2); border-left: 2px solid var(--dc-ok);
        border-radius: 3px; background: var(--dc-overlay); color: var(--dc-t1); font-size: 11px;
        line-height: 1.45; box-shadow: 0 10px 26px rgba(0,0,0,.42); }
      .dc-toast.warn { border-left-color: var(--dc-warn); }
      .dc-toast.err { border-left-color: var(--dc-err); }
      .dc-toast .m { flex: 1 1 auto; min-width: 0; word-break: break-word; }
      .dc-over { position: absolute; inset: 0; z-index: 40; display: grid; place-items: center;
        padding: 16px; background: rgba(0,0,0,.42); }
      .dc-dlg { width: 100%; max-width: 340px; border: 1px solid var(--dc-line2); border-radius: 4px;
        background: var(--dc-layer2); box-shadow: 0 18px 50px rgba(0,0,0,.45); }
      .dc-dlg-h { display: flex; align-items: center; gap: 8px; padding: 9px 10px 8px 12px;
        border-bottom: 1px solid var(--dc-line); }
      .dc-dlg-t { font-size: 12px; font-weight: 600; flex: 1 1 auto; min-width: 0; }
      .dc-dlg-b { padding: 10px 12px 12px; }
      .dc-dlg-b p { margin: 0 0 9px; font-size: 11px; line-height: 1.5; color: var(--dc-t2); }
      .dc-dlg-b p:last-child { margin-bottom: 0; }
      .dc-dlg-f { display: flex; align-items: center; justify-content: flex-end; gap: 6px;
        padding: 9px 12px; border-top: 1px solid var(--dc-line); }
      .dc-warnbox { display: flex; gap: 6px; align-items: flex-start; margin: 0 0 9px;
        padding: 6px 8px; border: 1px solid var(--dc-warn); border-radius: 3px;
        background: transparent; color: var(--dc-warn); font-size: 10.5px; line-height: 1.45; }
      .dc-fb-path { font-family: var(--dc-mono); font-size: 10px; line-height: 1.45;
        color: var(--dc-t2); word-break: break-all; padding: 5px 6px; margin: 6px 0;
        background: var(--dc-layer1); border: 1px solid var(--dc-line); border-radius: 2px; }
      .dc-fb-list { max-height: 300px; overflow: auto; border: 1px solid var(--dc-line);
        border-radius: 2px; background: var(--dc-layer1); }
      .dc-fb-row { display: flex; align-items: center; gap: 6px; width: 100%; min-height: 28px;
        padding: 3px 7px; border: 0; border-bottom: 1px solid var(--dc-line); background: transparent;
        color: var(--dc-t1); text-align: left; cursor: pointer; font: inherit; }
      .dc-fb-row:last-child { border-bottom: 0; }
      .dc-fb-row:hover { background: var(--dc-hover); }
      .dc-fb-row.sel { background: var(--dc-hover); color: var(--dc-live); }
      .dc-fb-ico { flex: 0 0 auto; opacity: .75; display: inline-flex; }
      .dc-fb-name { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis;
        white-space: nowrap; font-size: 11px; }
      .dc-fb-meta { flex: 0 0 auto; font-family: var(--dc-mono); font-size: 9.5px; color: var(--dc-t3); }
      .dc-fb-empty { padding: 18px 10px; text-align: center; font-size: 10.5px; color: var(--dc-t3); }
      .dc-fb-drives { display: flex; flex-wrap: wrap; gap: 3px; margin: 0 0 5px; }

      /* -------------------------------------------------------- wide mode */
      @container dcw (min-width: 640px) {
        .dc-split { grid-template-columns: minmax(0,1fr) minmax(0,1fr); gap: 0 1px;
          background: var(--dc-line); }
        .dc-model { grid-template-columns: minmax(0,1fr) minmax(0,1fr); gap: 0 1px;
          background: var(--dc-line); }
        .dc-model > .dc-col { background: var(--dc-bg); }
        .dc-model-tree { grid-column: 1 / -1; border-top: 1px solid var(--dc-line); }
        .dc-split.jobs { grid-template-columns: minmax(0,320px) minmax(0,1fr); }
        .dc-split.results { grid-template-columns: minmax(0,360px) minmax(0,1fr); }
        .dc-results { display: grid; grid-template-columns: minmax(0,380px) minmax(0,1fr);
          gap: 0 1px; background: var(--dc-line); align-items: stretch; }
        .dc-results > div { background: var(--dc-bg); min-width: 0; }
        .dc-results .r-query { grid-column: 1; grid-row: 1; }
        .dc-results .r-stats { grid-column: 1; grid-row: 2; align-self: start; }
        .dc-results .r-image { grid-column: 2; grid-row: 1; }
        .dc-results .r-field { grid-column: 2; grid-row: 2; }
        /* Before a PNG is rendered the right-hand image cell would be an empty
           grey hole.  Collapse to one column so the 3D view is the first thing
           the user sees (the image section appears only after rendering). */
        .dc-results.no-image { grid-template-columns: minmax(0,1fr); }
        .dc-results.no-image .r-query { grid-column: 1; grid-row: 1; }
        .dc-results.no-image .r-field { grid-column: 1; grid-row: 2; }
        .dc-results.no-image .r-stats { grid-column: 1; grid-row: 3; align-self: start; }
        .dc-col { background: var(--dc-bg); }
        .dc-stats.four { grid-template-columns: repeat(4, minmax(0,1fr)); }
        .dc-tree { max-height: 440px; }
        .dc-canvas { height: 360px; }
        .dc-head-actions { flex-wrap: nowrap; }
      }
      @container dcw (min-width: 1000px) {
        .dc-split.results { grid-template-columns: minmax(0,380px) minmax(0,1fr); }
        .dc-canvas { height: 400px; }
      }

      /* ------------------------------------------------------- field panel */
      .dc-fp { display: flex; flex-direction: column; gap: 8px; }
      .dc-vbtn-row { display: flex; flex-wrap: wrap; gap: 4px; }
      .dc-vbtn { height: 22px; padding: 0 8px; border: 1px solid var(--dc-line);
        border-radius: 3px; background: transparent; color: var(--dc-t2); font-size: 10.5px;
        font-family: inherit; cursor: pointer; }
      .dc-vbtn:hover { color: var(--dc-t1); border-color: var(--dc-line2); background: var(--dc-hover); }
      .dc-scene-badge { position: absolute; left: 8px; top: 6px; font-size: 10px;
        color: var(--dc-t3); background: var(--dc-overlay); border: 1px solid var(--dc-line);
        padding: 1px 5px; border-radius: 2px; pointer-events: none; }
      .dc-gbox { border: 1px solid var(--dc-line); border-radius: 3px; overflow: hidden; }
      .dc-gbox-h { display: flex; align-items: center; gap: 6px; width: 100%; padding: 5px 8px;
        border: 0; background: var(--dc-layer1); color: var(--dc-t1); cursor: pointer;
        font-family: inherit; font-size: 11px; text-align: left; }
      .dc-gbox-h:hover { background: var(--dc-hover); }
      .dc-gbox-t { font-weight: 600; }
      .dc-gbox-m { margin-left: auto; font-size: 10px; color: var(--dc-t3); font-family: var(--dc-mono); }
      .dc-gbox-chev { display: flex; color: var(--dc-t3); transition: transform .12s ease; }
      .dc-gbox-h[aria-expanded="true"] .dc-gbox-chev { transform: rotate(90deg); }
      .dc-gbox-b { padding: 8px 9px 9px; border-top: 1px solid var(--dc-line); }
      /* ---------------------------------------------------------- multi view */
      .dc-mv-grid { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 6px; }
      .dc-mv-item { border: 1px solid var(--dc-line); border-radius: 3px; overflow: hidden;
        background: var(--dc-canvas); }
      .dc-mv-item img { display: block; width: 100%; height: auto; }
      .dc-mv-cap { display: flex; align-items: center; gap: 3px; padding: 2px 4px;
        font-size: 10px; color: var(--dc-t2); flex-wrap: wrap; }
      .dc-mv-cap > span:first-child { width: 100%; overflow: hidden; text-overflow: ellipsis;
        white-space: nowrap; font-family: var(--dc-mono); }
      .dc-mv-cap .dc-btn--sm { height: 18px; padding: 0 4px; font-size: 10px; }
      .dc-mv-err { padding: 12px 6px; font-size: 10px; color: var(--dc-err); text-align: center; }
      /* -------------------------------------------------------------- params */
      .dc-param { padding: 7px 0; border-bottom: 1px solid var(--dc-line); }
      .dc-param.deleted { opacity: .45; }
      .dc-param.deleted .dc-param-name { text-decoration: line-through; }
      .dc-param:last-child { border-bottom: 0; }
      .dc-param-h { display: flex; align-items: center; gap: 6px; margin-bottom: 4px; }
      .dc-param-name { font-family: var(--dc-mono); font-size: 11px; flex: 1 1 auto; min-width: 0;
        overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .dc-param-r { display: flex; align-items: center; gap: 6px; }
      .dc-param-r input[type=range] { flex: 1 1 auto; min-width: 40px; }
      .dc-param-num { width: 88px; }
      .dc-param-unit { font-family: var(--dc-mono); font-size: 10.5px; color: var(--dc-t3); }
      .dc-param-range { display: flex; align-items: center; gap: 4px; margin-top: 4px; flex-wrap: wrap; }
      .dc-param-range input { width: 62px; height: 20px; font-size: 10.5px; }
      .dc-param-note { font-size: 10px; color: var(--dc-t3); margin-top: 3px; }
      /* ----------------------------------------------------------- motion */
      @media (prefers-reduced-motion: reduce) {
        .dc-root *, .dc-root *::before, .dc-root *::after {
          animation: none !important; transition: none !important; scroll-behavior: auto !important;
        }
      }
    `

    // ---------------------------------------------------------------- helpers
    function injectStyle() {
      if (typeof document === 'undefined') return
      const old = document.getElementById('dsh-comsol-css')
      if (old && old.parentNode) old.parentNode.removeChild(old)
      const tag = document.createElement('style')
      tag.id = 'dsh-comsol-css'
      tag.textContent = CSS
      document.head.appendChild(tag)
    }

    const cx = (...parts) => parts.filter(Boolean).join(' ')

    const fmt = (v, digits) => {
      if (v === null || v === undefined || v === '') return '—'
      if (typeof v !== 'number') return String(v)
      if (!isFinite(v)) return String(v)
      if (v !== 0 && (Math.abs(v) >= 1e5 || Math.abs(v) < 1e-3)) return v.toExponential(2)
      return v.toFixed(digits === undefined ? 3 : digits)
    }
    const fmtInt = (v) => (typeof v === 'number' ? v.toLocaleString('en-US') : (v == null ? '—' : String(v)))
    function staleReasonZh(reason) {
      if (!reason) return '模型或参数已修改，请重新求解。'
      const s = String(reason)
      if (/parameters changed/i.test(s)) return '参数已修改'
      if (/geometry\/mesh rebuilt/i.test(s)) return '几何/网格已重建'
      if (/property.*changed/i.test(s)) return '节点属性已修改'
      if (/selection.*changed/i.test(s)) return '选择集已修改'
      if (/python model edit/i.test(s)) return '模型脚本已修改'
      if (/job failed/i.test(s)) return '任务失败，已恢复求解前快照'
      return s
    }
    const basename = (p) => String(p || '').replace(/\\/g, '/').split('/').pop()
    const secs = (v) => {
      if (v == null || v === '') return '—'
      if (!isFinite(v)) return '—'
      if (v >= 3600) return Math.floor(v / 3600) + 'h ' + Math.round((v % 3600) / 60) + 'm'
      if (v >= 60) return Math.floor(v / 60) + 'm ' + Math.round(v % 60) + 's'
      return (v < 10 ? v.toFixed(1) : Math.round(v)) + 's'
    }
    const ago = (ts) => {
      if (!ts) return ''
      const d = Date.now() / 1000 - ts
      if (d < 5) return 'just now'
      if (d < 60) return Math.round(d) + 's ago'
      if (d < 3600) return Math.round(d / 60) + 'm ago'
      if (d < 86400) return Math.round(d / 3600) + 'h ago'
      return Math.round(d / 86400) + 'd ago'
    }
    const formatIds = (arr, max) => {
      const list = Array.isArray(arr) ? arr : []
      const shown = list.slice(0, max || 6)
      return '[' + shown.join(', ') + ']' + (list.length > shown.length ? ' +' + (list.length - shown.length) : '')
    }
    const ids = (arr) => (Array.isArray(arr) ? arr : [])
    const pctText = (job) => (job && job.percent != null ? Math.max(0, Math.min(100, job.percent)) + '%' : '—')
    const isRunning = (job) => !!(job && (job.status === 'running' || job.status === 'queued'))
    const stateBusy = (s) => !!(s && (s.busy || isRunning(s.active_job)))

    async function api(path, options) {
      const res = await fetch(API + path, Object.assign({
        headers: { 'content-type': 'application/json' },
      }, options || {}))
      const text = await res.text()
      let data = {}
      if (text) {
        try { data = JSON.parse(text) } catch (e) { data = { error: text.slice(0, 500) } }
      }
      if (!res.ok) {
        const message = data.error || data.detail || ('HTTP ' + res.status)
        throw new Error(typeof message === 'string' ? message : JSON.stringify(message))
      }
      return data
    }
    const get = (p) => api(p)
    const post = (p, body, opts) => api(p, Object.assign({ method: 'POST', body: JSON.stringify(body || {}) }, opts || {}))

    function copyText(text, notify) {
      const done = () => notify && notify('已复制到剪贴板')
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(done, () => {})
          return
        }
      } catch (e) { /* fall through */ }
      try {
        const area = document.createElement('textarea')
        area.value = text
        area.style.position = 'fixed'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        document.execCommand('copy')
        document.body.removeChild(area)
        done()
      } catch (e) { /* ignore */ }
    }

    // --------------------------------------------------------------- status
    const STATUS = {
      queued: { label: '排队中', tone: 'warn', cls: 'warn', rail: 'warn' },
      running: { label: '运行中', tone: 'run', cls: 'run', rail: 'run' },
      succeeded: { label: '完成', tone: 'ok', cls: 'ok', rail: 'ok' },
      failed: { label: '失败', tone: 'err', cls: 'err', rail: 'err' },
      cancelled: { label: '已取消', tone: 'quiet', cls: 'quiet', rail: '' },
    }
    const statusOf = (job) => STATUS[(job && job.status) || 'queued'] || STATUS.queued

    const STAGE = {
      requires_rebuild: { label: '重建', tone: 'warn', hint: '几何或网格变更' },
      requires_solve: { label: '重解', tone: 'run', hint: '物理场或研究变更' },
      view_only: { label: '仅视图', tone: 'quiet', hint: '仅影响结果' },
      unknown: { label: '未引用', tone: 'quiet', hint: '未被模型引用' },
      other: { label: '其他', tone: 'quiet', hint: '其他分区' },
    }

    const COUNT_LABEL = { domains: '域', boundaries: '边界', edges: '边', vertices: '顶点', faces: '面', finite_voids: '空腔', elements: '单元', nodes: '节点' }
    const DIR_LABEL = { left: '左', right: '右', front: '前', back: '后', bottom: '下', top: '上' }
    const countLabel = (k) => COUNT_LABEL[k] || k
    const dirLabel = (k) => DIR_LABEL[k] || k

    const DATASET_KIND = {
      stationary: { label: '稳态', tone: 'quiet' },
      eigen: { label: '模态', tone: 'run' },
      transient: { label: '瞬态', tone: 'warn' },
      unknown: { label: '?', tone: 'quiet' },
    }
    const kindOf = (dataset) => DATASET_KIND[(dataset && dataset.kind) || '未知'] || DATASET_KIND.unknown

    // ---------------------------------------------------------------- icons
    const STK = { stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' }
    const P = (d, extra) => h('path', Object.assign({ d: d }, STK, extra || {}))
    const svg = (children, size) => {
      const list = (Array.isArray(children) ? children : [children])
        .filter(Boolean)
        .map((child, i) => (React.isValidElement(child) ? React.cloneElement(child, { key: i }) : child))
      return h('svg', {
        width: size || 14, height: size || 14, viewBox: '0 0 16 16', fill: 'none',
        'aria-hidden': 'true', focusable: 'false',
      }, list)
    }

    const I = {
      play: () => svg([h('path', { d: 'M4.8 3.2v9.6c0 .5.55.8.96.52l7.2-4.8a.63.63 0 0 0 0-1.04L5.76 2.68a.63.63 0 0 0-.96.52Z', fill: 'currentColor' })], 12),
      stop: () => svg([h('rect', { x: 4.2, y: 4.2, width: 7.6, height: 7.6, rx: 1, fill: 'currentColor' })], 12),
      plus: () => svg([P('M8 3.4v9.2M3.4 8h9.2')]),
      folder: () => svg([P('M2.2 4.6c0-.7.6-1.3 1.3-1.3h2.8l1.4 1.6h4.9c.7 0 1.3.6 1.3 1.3v5.5c0 .7-.6 1.3-1.3 1.3H3.5c-.7 0-1.3-.6-1.3-1.3V4.6Z')]),
      save: () => svg([P('M3 3h7.6l2.4 2.4V13H3V3Z'), P('M5.4 3v3h5V3'), P('M5.2 11.2h5.6')]),
      monitor: () => svg([P('M2.4 3.4h11.2v6.9H2.4z'), P('M6.1 12.6h3.8M8 10.3v2.3')]),
      refresh: () => svg([P('M13 7.2A5 5 0 1 0 13.2 9.6'), P('M13.2 3.6v3.7H9.6')]),
      copy: () => svg([h('rect', { x: 5.4, y: 5.4, width: 7.2, height: 7.2, rx: 1, stroke: 'currentColor', strokeWidth: 1.3 }), P('M3.4 10.6V3.9c0-.5.4-.9.9-.9h6.3', { strokeWidth: 1.3 })]),
      close: () => svg([P('M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6')]),
      chevron: () => svg([P('M6.2 3.8 10.4 8l-4.2 4.2', { strokeWidth: 1.4 })], 12),
      check: () => svg([P('M3 8.4 6.3 11.6 13 4.8', { strokeWidth: 1.6 })], 12),
      alert: () => svg([P('M8 3v6.4'), h('circle', { cx: 8, cy: 12.2, r: 1, fill: 'currentColor' })], 12),
      expand: () => svg([P('M4.4 5.2 8 8.8l3.6-3.6')], 12),
      fit: () => svg([P('M2.6 6V2.8h3.2M13.4 6V2.8H10.2M2.6 10v3.2h3.2M13.4 10v3.2H10.2')], 12),
      axes: () => svg([P('M2.8 2.6v10.2h10.2', { opacity: .55 }), P('M4.6 10.1c1.3 0 1.9-1.2 2.7-2.5.8-1.4 1.5-2.8 2.9-2.8', { strokeWidth: 1.4 }), h('circle', { cx: 12.1, cy: 5.6, r: 1.1, fill: 'currentColor' })], 26),
      wave: () => svg([P('M2.4 10.4c1.4 0 1.6-2.2 2.6-3.4.9-1.1 1.6-1.7 2.5-.6.8 1 1.2 2.6 2.3 3.4.7.5 1.4.6 2.6.2', { strokeWidth: 1.4 })], 26),
      box: () => svg([P('M8 2.4 13.2 5v6L8 13.6 2.8 11V5L8 2.4Z'), P('M2.8 5 8 7.6 13.2 5M8 7.6v6', { opacity: .6 })], 26),
      doc: () => svg([P('M4 2.6h5.2L12 5.4v8H4v-10.8Z'), P('M6 8h4M6 10.2h4', { opacity: .6 })], 26),
    }

    // ---------------------------------------------------------------- hooks
    function useDaemon() {
      const [state, setState] = useState(null)
      const [error, setError] = useState('')
      const [rev, setRev] = useState(0)
      const bump = useCallback(() => setRev((n) => n + 1), [])
      useEffect(() => {
        let alive = true
        let timer = null
        let last = null
        let fails = 0
        const tick = async () => {
          try {
            const data = await get('/api/state')
            if (!alive) return
            fails = 0
            last = data
            setState(data)
            setError('')
          } catch (exc) {
            if (!alive) return
            fails += 1
            setError(String(exc.message || exc))
          } finally {
            if (alive) {
              const delay = stateBusy(last) ? 900 : (fails ? Math.min(6000, 1500 * fails) : 2000)
              timer = setTimeout(tick, delay)
            }
          }
        }
        tick()
        return () => { alive = false; if (timer) clearTimeout(timer) }
      }, [rev])
      return { state, error, rev, bump }
    }

    function useJson(path, deps, enabled) {
      const [data, setData] = useState(null)
      const [error, setError] = useState('')
      const [loading, setLoading] = useState(false)
      const [tick, setTick] = useState(0)
      const reload = useCallback(() => setTick((n) => n + 1), [])
      const keys = (deps || []).slice()
      useEffect(() => {
        if (enabled === false) return undefined
        let alive = true
        setLoading(true)
        get(path)
          .then((d) => { if (alive) { setData(d); setError('') } })
          .catch((e) => { if (alive) setError(String(e.message || e)) })
          .finally(() => { if (alive) setLoading(false) })
        return () => { alive = false }
      }, keys.concat([enabled === false ? 0 : 1, tick]))
      return { data, error, loading, reload }
    }

    // ----------------------------------------------------------- primitives
    function Btn(props) {
      const kind = props.kind ? 'dc-btn--' + props.kind : ''
      const size = props.size === 'sm' ? 'dc-btn--sm' : ''
      const only = props.only ? 'dc-btn--only' : ''
      const title = props.title || (typeof props.children === 'string' ? props.children : undefined)
      return h('button', {
        type: 'button',
        className: cx('dc-btn', kind, size, only, props.className),
        title, 'aria-label': props.label || (props.only ? title : undefined),
        'aria-pressed': props.pressed,
        'data-t': props['data-t'],
        onClick: props.onClick,
        disabled: props.disabled || false,
        style: props.style,
      }, props.icon || null, props.children != null && props.children !== '' ? props.children : null)
    }

    function Pill(props) {
      return h('span', { className: cx('dc-pill', props.tone), title: props.title }, props.children)
    }

    function Sec(props) {
      return h('section', { className: 'dc-sec', 'aria-busy': props.busy ? 'true' : undefined },
        h('div', { className: 'dc-sec-h' },
          h('span', { className: 'dc-sec-t' }, props.title),
          props.meta ? h('span', { className: 'dc-sec-meta', title: typeof props.meta === 'string' ? props.meta : undefined }, props.meta) : null,
          props.actions ? h('div', { className: 'dc-sec-act' }, props.actions) : null),
        h('div', { className: cx('dc-sec-b', props.flush && 'flush') }, props.children))
    }

    function KV(props) {
      return h('dl', { className: 'dc-kv' }, props.rows.filter(Boolean).map((row, i) => h(React.Fragment, { key: i },
        h('dt', null, row[0]),
        h('dd', { className: row[2] === 'mono' ? 'mono' : (row[2] === 'dim' ? 'dim' : '') }, row[1]))))
    }

    function Stats(props) {
      return h('div', { className: cx('dc-stats', props.four && 'four') },
        props.items.map((it, i) => h('div', { key: i },
          h('div', { className: 'l' }, it[0]),
          h('div', { className: 'v', title: it[2] || String(it[1]) }, it[1]))))
    }

    function Empty(props) {
      return h('div', { className: 'dc-empty' },
        h('div', { className: 'dc-empty-ico' }, props.icon || I.wave()),
        h('div', { className: 'dc-empty-t' }, props.title),
        props.body ? h('div', { className: 'dc-empty-b' }, props.body) : null,
        props.action || null)
    }

    function Hint(props) {
      return h('div', { className: cx('dc-hint', props.className), style: props.style }, props.children)
    }

    function Modal(props) {
      const boxRef = useRef(null)
      const onClose = props.onClose
      // Keep the latest callback without re-running the focus/key effect on every
      // parent poll.  Re-running it stole focus from the path input every second.
      const closeRef = useRef(onClose)
      closeRef.current = onClose
      useEffect(() => {
        const onKey = (e) => {
          if (e.key === 'Escape') { e.stopPropagation(); closeRef.current() }
          if (e.key === 'Tab' && boxRef.current) {
            const list = boxRef.current.querySelectorAll('button, input, select, textarea, [tabindex]:not([tabindex="-1"])')
            if (!list.length) return
            const first = list[0]
            const last = list[list.length - 1]
            if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
            else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
          }
        }
        document.addEventListener('keydown', onKey, true)
        const timer = setTimeout(() => {
          const box = boxRef.current
          if (!box) return
          // Never steal focus from an input the user already clicked.
          if (box.contains(document.activeElement)) return
          const el = box.querySelector('input, select, textarea') || box.querySelector('button')
          if (el) el.focus()
        }, 30)
        return () => { document.removeEventListener('keydown', onKey, true); clearTimeout(timer) }
      }, [])
      return h('div', { className: 'dc-over', onMouseDown: (e) => { if (e.target === e.currentTarget) props.onClose() } },
        h('div', {
          className: 'dc-dlg', role: 'dialog', 'aria-modal': 'true',
          'aria-label': props.title, ref: boxRef,
        },
          h('div', { className: 'dc-dlg-h' },
            h('span', { className: 'dc-dlg-t' }, props.title),
            h(Btn, { kind: 'quiet', only: true, label: '关闭对话框', onClick: props.onClose }, I.close())),
          h('div', { className: 'dc-dlg-b' }, props.children),
          props.footer ? h('div', { className: 'dc-dlg-f' }, props.footer) : null))
    }

    function Toast(props) {
      const toast = props.toast
      const dismiss = props.onDismiss
      useEffect(() => {
        // Errors stay until dismissed: they carry the recovery path.
        if (!toast || toast.tone === 'err') return undefined
        const timer = setTimeout(dismiss, 4600)
        return () => clearTimeout(timer)
      }, [toast && toast.id])
      if (!toast) return null
      const ico = toast.tone === 'err' ? I.alert() : (toast.tone === 'warn' ? I.alert() : I.check())
      return h('div', { className: cx('dc-toast', toast.tone), role: 'status', 'aria-live': 'polite' },
        h('span', { style: { color: toast.tone === 'err' ? 'var(--dc-err)' : (toast.tone === 'warn' ? 'var(--dc-warn)' : 'var(--dc-ok)'), paddingTop: 1, flex: '0 0 auto' } }, ico),
        h('span', { className: 'm' }, toast.message),
        h(Btn, { kind: 'quiet', only: true, size: 'sm', label: '关闭', onClick: dismiss }, I.close()))
    }

    // ------------------------------------------------------------ brand mark
    function BrandMark() {
      return h('svg', { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'M2.6 2.6v10.8h10.8', stroke: 'currentColor', strokeWidth: 1.1, strokeLinecap: 'round', opacity: .5 }),
        h('path', {
          d: 'M4.2 10.9c1.3 0 2-1.2 2.7-2.6.8-1.6 1.5-3.2 3-3.2 1 0 1.6.6 2 1.4',
          stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round',
        }),
        h('circle', { cx: 11.6, cy: 6.5, r: 1.15, fill: 'currentColor' }))
    }

    // ------------------------------------------------------------ field canvas
    // =========================================================================
    // Visualization kernel: geometry, camera, colour ramps, rasteriser.
    // One projection + draw path is shared by the interactive canvas and the
    // offscreen exports, so what you see is exactly what gets downloaded.
    // =========================================================================
    const RAMPS = {
      viridis: [[68, 1, 84], [59, 82, 139], [33, 145, 140], [94, 201, 98], [253, 231, 37]],
      plasma: [[13, 8, 135], [106, 0, 168], [204, 71, 120], [248, 149, 64], [240, 249, 33]],
      coolwarm: [[59, 76, 192], [221, 221, 221], [180, 4, 38]],
      turbo: [[48, 18, 59], [70, 107, 227], [62, 188, 120], [249, 207, 44], [245, 110, 32], [180, 4, 38]],
      grayscale: [[24, 24, 24], [242, 242, 242]],
    }
    const RAMP_KEYS = ['viridis', 'plasma', 'coolwarm', 'turbo', 'grayscale']
    const RAMP_LABEL = { viridis: 'viridis', plasma: 'plasma', coolwarm: 'coolwarm', turbo: 'turbo', grayscale: '灰度' }

    function rampRGB(name, t, reverse) {
      const stops = RAMPS[name] || RAMPS.viridis
      let x = Math.max(0, Math.min(0.999999, Number(t) || 0))
      if (reverse) x = 1 - x
      x = x * (stops.length - 1)
      const i = Math.floor(x)
      const f = x - i
      const a = stops[i]
      const b = stops[Math.min(stops.length - 1, i + 1)]
      return [
        Math.round(a[0] + (b[0] - a[0]) * f),
        Math.round(a[1] + (b[1] - a[1]) * f),
        Math.round(a[2] + (b[2] - a[2]) * f),
      ]
    }
    function rampCss(name, t, reverse) {
      const c = rampRGB(name, t, reverse)
      return 'rgb(' + c[0] + ',' + c[1] + ',' + c[2] + ')'
    }

    const VIEWS = {
      iso: { yaw: 0.62, pitch: 0.42, label: '等轴' },
      front: { yaw: 0, pitch: 0, label: '前' },
      back: { yaw: Math.PI, pitch: 0, label: '后' },
      left: { yaw: -Math.PI / 2, pitch: 0, label: '左' },
      right: { yaw: Math.PI / 2, pitch: 0, label: '右' },
      top: { yaw: 0, pitch: 1.2, label: '上' },
      bottom: { yaw: 0, pitch: -1.2, label: '下' },
    }
    const VIEW_KEYS = ['iso', 'front', 'back', 'left', 'right', 'top', 'bottom']
    const DEFAULT_CAMERA = () => ({ yaw: 0.62, pitch: 0.42, zoom: 1, panX: 0, panY: 0 })
    const ATOM = { r: '128,136,146' }

    // --------------------------------------------------------------- geometry
    function fieldGeometry(field) {
      if (!field || !field.points || !field.points.length) return null
      const pts = field.points
      const vals = field.values || []
      const dim = (pts[0] || []).length
      const flat = dim < 3
      const min = [Infinity, Infinity, Infinity]
      const max = [-Infinity, -Infinity, -Infinity]
      let vMin = Infinity
      let vMax = -Infinity
      const n = pts.length
      const coords = new Float64Array(n * 3)
      const values = new Float64Array(n)
      for (let i = 0; i < n; i++) {
        const p = pts[i] || []
        for (let d = 0; d < 3; d++) {
          const v = flat && d === 2 ? 0 : (Number(p[d]) || 0)
          coords[i * 3 + d] = v
          if (v < min[d]) min[d] = v
          if (v > max[d]) max[d] = v
        }
        const val = Number(vals[i])
        values[i] = isFinite(val) ? val : 0
        if (values[i] < vMin) vMin = values[i]
        if (values[i] > vMax) vMax = values[i]
      }
      if (!isFinite(vMin)) { vMin = 0; vMax = 1 }
      if (vMax - vMin < 1e-12) vMax = vMin + 1e-12
      if (field.stats && typeof field.stats.min === 'number') vMin = field.stats.min
      if (field.stats && typeof field.stats.max === 'number') vMax = field.stats.max
      const bbox = field.bbox || null
      const protocolMin = bbox && bbox.min && bbox.min.length ? bbox.min : min
      const protocolMax = bbox && bbox.max && bbox.max.length ? bbox.max : max
      const center = [
        (protocolMin[0] + protocolMax[0]) / 2,
        (protocolMin[1] + protocolMax[1]) / 2,
        flat ? 0 : (protocolMin[2] + protocolMax[2]) / 2,
      ]
      let radius = 0
      for (let d = 0; d < (flat ? 2 : 3); d++) {
        radius = Math.max(radius, (protocolMax[d] - protocolMin[d]) / 2)
      }
      const triangles = Array.isArray(field.triangles) && field.triangles.length
        ? field.triangles.map((t) => [t[0], t[1], t[2]])
        : null
      return {
        expr: field.expr,
        dim,
        flat,
        n,
        coords,
        values,
        vMin,
        vMax,
        center,
        radius: Math.max(radius, 1e-9),
        bbox: { min: protocolMin, max: protocolMax },
        triangles,
        unit: field.value_unit || field.unit || '',
        decimated: !!field.decimated,
      }
    }

    // Real surface mesh from COMSOL (/api/results/mesh). Values are mapped from
    // the sampled field points onto the mesh vertices by rounded coordinate
    // lookup, so the surface is the model's own boundary triangulation rather
    // than a screen-space approximation.
    function meshGeometry(mesh, field) {
      if (!mesh || !Array.isArray(mesh.vertices) || !mesh.vertices.length) return null
      if (!Array.isArray(mesh.triangles) || !mesh.triangles.length) return null
      const verts = mesh.vertices
      const n = verts.length
      const dim = Number(mesh.dimension) || 3
      const flat = dim < 3
      const coords = new Float64Array(n * 3)
      const min = [Infinity, Infinity, Infinity]
      const max = [-Infinity, -Infinity, -Infinity]
      for (let i = 0; i < n; i++) {
        const p = verts[i] || []
        for (let d = 0; d < 3; d++) {
          const v = flat && d === 2 ? 0 : (Number(p[d]) || 0)
          coords[i * 3 + d] = v
          if (v < min[d]) min[d] = v
          if (v > max[d]) max[d] = v
        }
      }
      // multi-precision coordinate index for the field -> vertex mapping
      const precisions = [6, 5, 4]
      const maps = precisions.map(() => new Map())
      const points = (field && field.points) || []
      const vals = (field && field.values) || []
      let haveField = false
      for (let i = 0; i < points.length; i++) {
        const p = points[i] || []
        const val = Number(vals[i])
        if (!isFinite(val)) continue
        haveField = true
        for (let k = 0; k < precisions.length; k++) {
          const f = Math.pow(10, precisions[k])
          const key = Math.round((Number(p[0]) || 0) * f) + ',' +
            Math.round((Number(p[1]) || 0) * f) + ',' +
            Math.round((flat ? 0 : (Number(p[2]) || 0)) * f)
          maps[k].set(key, val)
        }
      }
      if (!haveField) return null
      const values = new Float64Array(n)
      let matched = 0
      let sumMatched = 0
      for (let i = 0; i < n; i++) {
        let hit = undefined
        for (let k = 0; k < precisions.length && hit === undefined; k++) {
          const f = Math.pow(10, precisions[k])
          const key = Math.round(coords[i * 3] * f) + ',' +
            Math.round(coords[i * 3 + 1] * f) + ',' +
            Math.round(coords[i * 3 + 2] * f)
          if (maps[k].has(key)) hit = maps[k].get(key)
        }
        if (hit !== undefined) {
          values[i] = hit
          matched += 1
          sumMatched += hit
        } else {
          values[i] = NaN
        }
      }
      if (!matched) return null
      const fallback = sumMatched / matched
      let vMin = Infinity
      let vMax = -Infinity
      for (let i = 0; i < n; i++) {
        if (!isFinite(values[i])) values[i] = fallback
        if (values[i] < vMin) vMin = values[i]
        if (values[i] > vMax) vMax = values[i]
      }
      if (field && field.stats && typeof field.stats.min === 'number') vMin = field.stats.min
      if (field && field.stats && typeof field.stats.max === 'number') vMax = field.stats.max
      if (!(vMax > vMin)) vMax = vMin + 1e-12
      const triangles = []
      for (let t = 0; t < mesh.triangles.length; t++) {
        const tri = mesh.triangles[t]
        if (!tri || tri.length < 3) continue
        const a = Number(tri[0])
        const b = Number(tri[1])
        const c = Number(tri[2])
        if (a >= 0 && b >= 0 && c >= 0 && a < n && b < n && c < n) triangles.push([a, b, c])
      }
      if (!triangles.length) return null
      const trianglesTotal = triangles.length
      let trisDrawn = triangles
      let meshStride = 1
      if (trianglesTotal > 24000) {
        meshStride = Math.ceil(trianglesTotal / 24000)
        trisDrawn = []
        for (let i = 0; i < triangles.length; i += meshStride) trisDrawn.push(triangles[i])
      }
      const center = [
        (min[0] + max[0]) / 2,
        (min[1] + max[1]) / 2,
        flat ? 0 : (min[2] + max[2]) / 2,
      ]
      let radius = 0
      for (let d = 0; d < (flat ? 2 : 3); d++) radius = Math.max(radius, (max[d] - min[d]) / 2)
      return {
        expr: (field && field.expr) || mesh.expr,
        source: 'mesh',
        dim,
        flat,
        n,
        coords,
        values,
        vMin,
        vMax,
        center,
        radius: Math.max(radius, 1e-9),
        bbox: { min, max },
        triangles: trisDrawn,
        trianglesTotal,
        meshStride,
        unit: (field && (field.value_unit || field.unit)) || mesh.value_unit || '',
        decimated: false,
        matched,
        partial: matched / n < 0.98,
      }
    }

    function cameraMatrix(cam, geom, w, h) {
      const cy = Math.cos(cam.yaw)
      const sy = Math.sin(cam.yaw)
      const cp = Math.cos(cam.pitch)
      const sp = Math.sin(cam.pitch)
      const c = geom.center
      const perspective = (cam.projection || 'persp') !== 'ortho'
      // camera distance in radius units; larger distance = flatter perspective
      const dist = 3.1
      const k = (Math.min(w, h) * 0.42 * cam.zoom) / geom.radius
      const rotate = (x, y, z) => {
        const dx = x - c[0]
        const dy = y - c[1]
        const dz = geom.flat ? 0 : z - c[2]
        const x1 = dx * cy - dy * sy
        const y1 = dx * sy + dy * cy
        const y2 = y1 * cp - dz * sp
        const z2 = y1 * sp + dz * cp
        return [x1, y2, z2]
      }
      const projectRot = (r) => {
        let s = 1
        if (perspective) {
          const zr = r[2] / geom.radius
          s = dist / Math.max(0.35, dist - zr)
        }
        return [w / 2 + cam.panX + r[0] * k * s, h / 2 + cam.panY - r[1] * k * s, r[2]]
      }
      const projectXYZ = (x, y, z) => projectRot(rotate(x, y, z))
      return { rotate, projectRot, projectXYZ, k, w, h, perspective }
    }

    function cropGeometry(geom, crop) {
      if (!crop || !crop.on) return geom
      const ai = crop.axis === 'y' ? 1 : (crop.axis === 'z' ? 2 : 0)
      if (ai >= (geom.flat ? 2 : 3)) return geom
      const loW = geom.bbox.min[ai] + (geom.bbox.max[ai] - geom.bbox.min[ai]) * (Math.min(crop.lo, crop.hi) / 100)
      const hiW = geom.bbox.min[ai] + (geom.bbox.max[ai] - geom.bbox.min[ai]) * (Math.max(crop.lo, crop.hi) / 100)
      const keep = []
      for (let i = 0; i < geom.n; i++) {
        const v = geom.coords[i * 3 + ai]
        if (v >= loW && v <= hiW) keep.push(i)
      }
      if (!keep.length || keep.length === geom.n) return geom
      const n = keep.length
      const coords = new Float64Array(n * 3)
      const values = new Float64Array(n)
      const remap = new Int32Array(geom.n).fill(-1)
      for (let i = 0; i < n; i++) {
        const src = keep[i]
        remap[src] = i
        coords[i * 3] = geom.coords[src * 3]
        coords[i * 3 + 1] = geom.coords[src * 3 + 1]
        coords[i * 3 + 2] = geom.coords[src * 3 + 2]
        values[i] = geom.values[src]
      }
      let triangles = null
      if (geom.triangles) {
        triangles = []
        for (let t = 0; t < geom.triangles.length; t++) {
          const tri = geom.triangles[t]
          const a = remap[tri[0]]
          const b = remap[tri[1]]
          const c = remap[tri[2]]
          if (a >= 0 && b >= 0 && c >= 0) triangles.push([a, b, c])
        }
        if (!triangles.length) triangles = null
      }
      return Object.assign({}, geom, { n, coords, values, triangles })
    }

    // Bowyer-Watson Delaunay in screen space, used only for the surface
    // approximation of unstructured 3D point clouds (never for real 2D meshes,
    // which arrive with triangles from COMSOL).
    function delaunay2d(pts) {
      const n = pts.length
      if (n < 3) return []
      let minX = Infinity
      let minY = Infinity
      let maxX = -Infinity
      let maxY = -Infinity
      for (let i = 0; i < n; i++) {
        if (pts[i].x < minX) minX = pts[i].x
        if (pts[i].y < minY) minY = pts[i].y
        if (pts[i].x > maxX) maxX = pts[i].x
        if (pts[i].y > maxY) maxY = pts[i].y
      }
      const dx = Math.max(1e-6, maxX - minX)
      const dy = Math.max(1e-6, maxY - minY)
      const dm = Math.max(dx, dy)
      const mx = (minX + maxX) / 2
      const my = (minY + maxY) / 2
      const xs = new Float64Array(n + 3)
      const ys = new Float64Array(n + 3)
      for (let i = 0; i < n; i++) { xs[i] = pts[i].x; ys[i] = pts[i].y }
      xs[n] = mx - 20 * dm; ys[n] = my - dm
      xs[n + 1] = mx; ys[n + 1] = my + 20 * dm
      xs[n + 2] = mx + 20 * dm; ys[n + 2] = my - dm
      const tris = [[n, n + 1, n + 2]]
      const cc = new Array(1)
      const circum = (a, b, c) => {
        const ax = xs[a], ay = ys[a], bx = xs[b], by = ys[b], cx = xs[c], cy = ys[c]
        const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by))
        if (Math.abs(d) < 1e-12) return { x: 1e18, y: 1e18, r2: -1 }
        const a2 = ax * ax + ay * ay
        const b2 = bx * bx + by * by
        const c2 = cx * cx + cy * cy
        const ux = (a2 * (by - cy) + b2 * (cy - ay) + c2 * (ay - by)) / d
        const uy = (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / d
        const r2 = (ax - ux) * (ax - ux) + (ay - uy) * (ay - uy)
        return { x: ux, y: uy, r2 }
      }
      for (let t = 0; t < tris.length; t++) cc[t] = circum(tris[t][0], tris[t][1], tris[t][2])
      for (let i = 0; i < n; i++) {
        const px = xs[i]
        const py = ys[i]
        const bad = []
        for (let t = 0; t < tris.length; t++) {
          const c = cc[t]
          if (c.r2 < 0) continue
          if ((px - c.x) * (px - c.x) + (py - c.y) * (py - c.y) < c.r2) bad.push(t)
        }
        if (!bad.length) continue
        const edges = new Map()
        for (let b = 0; b < bad.length; b++) {
          const tri = tris[bad[b]]
          const pairs = [[tri[0], tri[1]], [tri[1], tri[2]], [tri[2], tri[0]]]
          for (let e = 0; e < 3; e++) {
            const key = Math.min(pairs[e][0], pairs[e][1]) + ':' + Math.max(pairs[e][0], pairs[e][1])
            edges.set(key, edges.has(key) ? null : pairs[e])
          }
        }
        const marked = new Set(bad)
        const nextTris = []
        const nextCC = []
        for (let t = 0; t < tris.length; t++) {
          if (marked.has(t)) continue
          nextTris.push(tris[t]); nextCC.push(cc[t])
        }
        edges.forEach((edge) => {
          if (!edge) return
          const tri = [edge[0], edge[1], i]
          nextTris.push(tri)
          nextCC.push(circum(tri[0], tri[1], tri[2]))
        })
        tris.length = 0; cc.length = 0
        for (let t = 0; t < nextTris.length; t++) { tris.push(nextTris[t]); cc.push(nextCC[t]) }
      }
      const out = []
      for (let t = 0; t < tris.length; t++) {
        const tri = tris[t]
        if (tri[0] < n && tri[1] < n && tri[2] < n) out.push(tri)
      }
      // Screen-space approximation: drop triangles that bridge across holes or
      // sparse regions. A triangle whose longest edge dwarfs the median edge is
      // a hull artefact, not surface.
      const edge = (a, b) => Math.hypot(xs[a] - xs[b], ys[a] - ys[b])
      const lens = []
      for (let t = 0; t < out.length; t++) {
        const tri = out[t]
        lens.push(Math.max(edge(tri[0], tri[1]), edge(tri[1], tri[2]), edge(tri[2], tri[0])))
      }
      if (!lens.length) return out
      lens.sort((a, b) => a - b)
      const median = lens[Math.floor(lens.length / 2)]
      const cap = median * 3.2
      const kept = []
      for (let t = 0; t < out.length; t++) if (lens[t] <= cap) kept.push(out[t])
      return kept.length ? kept : out
    }

    // ------------------------------------------------------------- rasteriser
    function renderField(ctx, geom, camera, style, opts) {
      const st = style || {}
      const o = opts || {}
      const w = o.width || 320
      const h = o.height || 240
      const flat = geom.flat
      const cam = cameraMatrix(camera, geom, w, h)
      const g = cropGeometry(geom, st.crop)
      const n = g.n
      const lo = st.range && isFinite(st.range.min) ? st.range.min : geom.vMin
      const hi = st.range && isFinite(st.range.max) ? st.range.max : geom.vMax
      const span = Math.max(1e-12, hi - lo)
      const ramp = st.ramp || 'viridis'
      const reverse = !!st.reverse
      const mode = st.mode || 'points'
      ctx.save()
      ctx.clearRect(0, 0, w, h)
      if (o.background) { ctx.fillStyle = o.background; ctx.fillRect(0, 0, w, h) }
      const proj = new Float64Array(n * 3)
      const rot = new Float64Array(n * 3)
      for (let i = 0; i < n; i++) {
        const r = cam.rotate(g.coords[i * 3], g.coords[i * 3 + 1], g.coords[i * 3 + 2])
        rot[i * 3] = r[0]; rot[i * 3 + 1] = r[1]; rot[i * 3 + 2] = r[2]
        const p = cam.projectRot(r)
        proj[i * 3] = p[0]; proj[i * 3 + 1] = p[1]; proj[i * 3 + 2] = p[2]
      }
      const tOf = (v) => rampCss(ramp, (v - lo) / span, reverse)
      // directional light in camera space, slightly from the upper-left front
      const light = [0.38, 0.52, 0.76]
      const llen = Math.sqrt(light[0] * light[0] + light[1] * light[1] + light[2] * light[2])
      light[0] /= llen; light[1] /= llen; light[2] /= llen
      const shade = (nx, ny, nz) => {
        const d = nx * light[0] + ny * light[1] + nz * light[2]
        return 0.42 + 0.58 * Math.max(0, Math.abs(d))
      }
      const tris = st.surfaceTris || g.triangles || null
      if (mode !== 'points' && tris && tris.length) {
        // depth sort + backface culling with automatic winding detection so a
        // mirrored COMSOL mesh never renders inside-out
        const order = []
        let facing = 0
        for (let t = 0; t < tris.length; t++) {
          const tri = tris[t]
          const ax = rot[tri[0] * 3], ay = rot[tri[0] * 3 + 1], az = rot[tri[0] * 3 + 2]
          const bx = rot[tri[1] * 3], by = rot[tri[1] * 3 + 1], bz = rot[tri[1] * 3 + 2]
          const cx = rot[tri[2] * 3], cy = rot[tri[2] * 3 + 1], cz = rot[tri[2] * 3 + 2]
          const ux = bx - ax, uy = by - ay, uz = bz - az
          const vx = cx - ax, vy = cy - ay, vz = cz - az
          const nx = uy * vz - uz * vy
          const ny = uz * vx - ux * vz
          const nz = ux * vy - uy * vx
          const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1
          const s = shade(nx / len, ny / len, nz / len)
          if (nz > 0) facing += 1
          order.push({ z: (az + bz + cz) / 3, t, s, nzSign: nz >= 0 ? 1 : -1 })
        }
        order.sort((a, b) => a.z - b.z)
        const ratio = order.length ? facing / order.length : 0.5
        const cullSign = ratio > 0.52 ? 1 : (ratio < 0.48 ? -1 : 0)
        const drawWire = mode === 'wire'
        const showMesh = !!st.showMesh
        for (let k = 0; k < order.length; k++) {
          const item = order[k]
          const tri = tris[item.t]
          const x1 = proj[tri[0] * 3], y1 = proj[tri[0] * 3 + 1]
          const x2 = proj[tri[1] * 3], y2 = proj[tri[1] * 3 + 1]
          const x3 = proj[tri[2] * 3], y3 = proj[tri[2] * 3 + 1]
          if (drawWire) {
            ctx.beginPath()
            ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.lineTo(x3, y3); ctx.closePath()
            ctx.strokeStyle = tOf((g.values[tri[0]] + g.values[tri[1]] + g.values[tri[2]]) / 3)
            ctx.globalAlpha = .5
            ctx.lineWidth = .6
            ctx.stroke()
            ctx.globalAlpha = 1
            continue
          }
          if (cullSign && item.nzSign !== cullSign) continue
          const v = (g.values[tri[0]] + g.values[tri[1]] + g.values[tri[2]]) / 3
          const rgb = rampRGB(ramp, (v - lo) / span, reverse)
          const c = 'rgb(' + Math.round(rgb[0] * item.s) + ',' +
            Math.round(rgb[1] * item.s) + ',' + Math.round(rgb[2] * item.s) + ')'
          ctx.beginPath()
          ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.lineTo(x3, y3); ctx.closePath()
          ctx.fillStyle = c
          ctx.fill()
          ctx.strokeStyle = c
          ctx.lineWidth = 0.8
          ctx.stroke()
        }
        if (showMesh && !drawWire) {
          ctx.beginPath()
          for (let t = 0; t < tris.length; t++) {
            const tri = tris[t]
            const x1 = proj[tri[0] * 3], y1 = proj[tri[0] * 3 + 1]
            const x2 = proj[tri[1] * 3], y2 = proj[tri[1] * 3 + 1]
            const x3 = proj[tri[2] * 3], y3 = proj[tri[2] * 3 + 1]
            ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.lineTo(x3, y3)
          }
          ctx.strokeStyle = 'rgba(28,32,38,.35)'
          ctx.lineWidth = 0.45
          ctx.stroke()
        }
      } else if (mode !== 'points') {
        const idx = []
        for (let i = 0; i < n; i++) idx.push(i)
        idx.sort((a, b) => proj[a * 3 + 2] - proj[b * 3 + 2])
        const size = Math.max(1.2, Math.min(4.5, (Math.min(w, h) * 0.42 * camera.zoom) / Math.sqrt(n) * 0.95))
        for (let k = 0; k < idx.length; k++) {
          const i = idx[k]
          ctx.fillStyle = tOf(g.values[i])
          ctx.fillRect(proj[i * 3] - size / 2, proj[i * 3 + 1] - size / 2, size, size)
        }
      } else {
        const order = []
        for (let i = 0; i < n; i++) order.push(i)
        order.sort((a, b) => proj[a * 3 + 2] - proj[b * 3 + 2])
        const size = Math.max(1.5, Math.min(5, (Math.min(w, h) * 0.42 * camera.zoom) / Math.sqrt(n) * 0.95))
        for (let k = 0; k < order.length; k++) {
          const i = order[k]
          ctx.fillStyle = tOf(g.values[i])
          ctx.fillRect(proj[i * 3] - size / 2, proj[i * 3 + 1] - size / 2, size, size)
        }
      }
      // orientation triad
      if (!flat && st.showAxes !== false) {
        const gx = 20
        const gy = h - 20
        const legs = [[1, 0, 0, 'x'], [0, 1, 0, 'y'], [0, 0, 1, 'z']]
        ctx.font = '10px ui-monospace, monospace'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        for (let i = 0; i < legs.length; i++) {
          const r = cam.rotate(legs[i][0], legs[i][1], legs[i][2])
          const ex = gx + r[0] * 14
          const ey = gy - r[1] * 14
          ctx.strokeStyle = 'rgba(' + ATOM.r + ',.55)'
          ctx.lineWidth = 1
          ctx.beginPath(); ctx.moveTo(gx, gy); ctx.lineTo(ex, ey); ctx.stroke()
          ctx.fillStyle = '#8B939C'
          ctx.fillText(legs[i][3], gx + r[0] * 21, gy - r[1] * 21)
        }
      }
      // colour bar with calibrated ticks and unit
      if (st.showBar !== false) {
        const barX = w - 15
        const barTop = 36
        const barH = Math.max(40, h - 62)
        const grad = ctx.createLinearGradient(0, barTop, 0, barTop + barH)
        for (let s = 0; s <= 8; s++) grad.addColorStop(s / 8, rampCss(ramp, 1 - s / 8, reverse))
        ctx.fillStyle = grad
        ctx.fillRect(barX, barTop, 6, barH)
        ctx.strokeStyle = 'rgba(' + ATOM.r + ',.45)'
        ctx.lineWidth = 1
        ctx.strokeRect(barX + 0.5, barTop + 0.5, 5, barH)
        ctx.font = '10px ui-monospace, monospace'
        ctx.textAlign = 'right'
        ctx.textBaseline = 'middle'
        const ticks = [hi, lo + (hi - lo) * 0.5, lo]
        for (let i = 0; i < ticks.length; i++) {
          const ty = barTop + (barH * i) / (ticks.length - 1)
          ctx.strokeStyle = 'rgba(' + ATOM.r + ',.5)'
          ctx.beginPath(); ctx.moveTo(barX - 2, ty); ctx.lineTo(barX, ty); ctx.stroke()
          ctx.fillStyle = '#8B939C'
          ctx.fillText(fmt(ticks[i], 3), barX - 5, ty)
        }
        if (geom.unit) {
          ctx.textAlign = 'right'
          ctx.textBaseline = 'bottom'
          ctx.fillText(geom.unit, barX + 6, barTop - 9)
        }
      }
      if (st.crop && st.crop.on) {
        ctx.fillStyle = '#8B939C'
        ctx.font = '10px ui-monospace, monospace'
        ctx.textAlign = 'left'
        ctx.textBaseline = 'top'
        ctx.fillText('裁剪 ' + st.crop.axis.toUpperCase() + ' ' + Math.round(st.crop.lo) + '–' + Math.round(st.crop.hi) + '% · ' + g.n + ' 点', 8, 6)
      }
      ctx.restore()
      return { n: g.n, w, h }
    }

    function renderOffscreen(geom, camera, style, width, height) {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      renderField(ctx, geom, camera, style, { width, height })
      return canvas
    }

    function approxTriangles(geom, camera, width, height, cap) {
      const g = geom
      if (g.triangles && g.triangles.length) return { tris: g.triangles, sampled: false }
      const limit = cap || SURFACE_CAP
      const step = Math.max(1, Math.ceil(g.n / limit))
      const ids = []
      for (let i = 0; i < g.n; i += step) ids.push(i)
      const cam = cameraMatrix(camera, g, width, height)
      const pts = []
      for (let k = 0; k < ids.length; k++) {
        const i = ids[k]
        const p = cam.projectXYZ(g.coords[i * 3], g.coords[i * 3 + 1], g.coords[i * 3 + 2])
        pts.push({ x: p[0], y: p[1] })
      }
      const raw = delaunay2d(pts)
      const tris = []
      for (let t = 0; t < raw.length; t++) {
        tris.push([ids[raw[t][0]], ids[raw[t][1]], ids[raw[t][2]]])
      }
      return { tris, sampled: step > 1, step }
    }

    function surfaceTrisFor(geom, camera, width, height, crop) {
      const g = cropGeometry(geom, crop)
      return approxTriangles(g, camera, width, height).tris
    }

    function styledForExport(baseStyle, geom, camera, width, height) {
      if (!baseStyle || baseStyle.mode === 'points') return Object.assign({}, baseStyle, { surfaceTris: null })
      return Object.assign({}, baseStyle, { surfaceTris: surfaceTrisFor(geom, camera, width, height, baseStyle.crop) })
    }

    function downloadCanvas(canvas, name) {
      try {
        const url = canvas.toDataURL('image/png')
        const a = document.createElement('a')
        a.href = url
        a.download = name
        a.click()
        return true
      } catch (e) { return false }
    }
    function downloadUrl(url, name) {
      const a = document.createElement('a')
      a.href = url
      a.download = name
      a.target = '_blank'
      a.rel = 'noopener'
      a.click()
    }

    // ------------------------------------------------------------ collapsible
    function Group(props) {
      const [open, setOpen] = useState(props.defaultOpen !== false)
      return h('section', { className: 'dc-gbox' },
        h('button', {
          type: 'button', className: 'dc-gbox-h', 'aria-expanded': open ? 'true' : 'false',
          onClick: () => setOpen(!open), 'data-t': props.testId || undefined,
        },
          h('span', { className: 'dc-gbox-t' }, props.title),
          h('span', { className: 'dc-gbox-m' }, props.meta || ''),
          h('span', { className: 'dc-gbox-chev' }, I.chevron())),
        open ? h('div', { className: 'dc-gbox-b' }, props.children) : null)
    }

    // ------------------------------------------------------------- field panel
    const SURFACE_CAP = 2500
    const MODES = [['points', '点云'], ['wire', '线框'], ['surface', '面']]

    function FieldPanel(props) {
      const field = props.field
      const geom = props.geom
      const canvasRef = useRef(null)
      const camRef = useRef(DEFAULT_CAMERA())
      const draggingRef = useRef(null)
      const rafRef = useRef(0)
      const surfaceTimerRef = useRef(null)
      const [camTick, setCamTick] = useState(0)
      const [mode, setMode] = useState('points')
      const [ramp, setRamp] = useState('viridis')
      const [reverse, setReverse] = useState(false)
      const [rangeMode, setRangeMode] = useState('auto')
      const [manualMin, setManualMin] = useState('')
      const [manualMax, setManualMax] = useState('')
      const [cropOn, setCropOn] = useState(false)
      const [cropAxis, setCropAxis] = useState('x')
      const [cropLo, setCropLo] = useState(0)
      const [cropHi, setCropHi] = useState(100)
      const [surfaceTris, setSurfaceTris] = useState(null)
      const [surfaceBusy, setSurfaceBusy] = useState(false)
      const [multiOpen, setMultiOpen] = useState(false)
      const [playing, setPlaying] = useState(false)
      const [fps, setFps] = useState(2)
      const [loop, setLoop] = useState(true)
      useEffect(() => {
        if (props.openMultiToken) setMultiOpen(true)
      }, [props.openMultiToken])
      useEffect(() => {
        if (props.onPlayback) props.onPlayback(playing)
      }, [playing])
      useEffect(() => { setPlaying(false) }, [props.fieldKey])
      const axisChoices = (geom && geom.flat) ? ['x', 'y'] : ['x', 'y', 'z']
      const transient = !!props.transient
      const times = props.times || []
      const timeIdx = props.timeIdx
      const meshGeom = props.meshGeom || null
      const [projection, setProjection] = useState('persp')
      const [showMesh, setShowMesh] = useState(false)
      const realMesh = !!(mode !== 'points' && meshGeom)
      const activeGeom = realMesh ? meshGeom : geom

      const range = (() => {
        if (!geom) return { min: 0, max: 1 }
        if (rangeMode === 'manual') {
          const a = Number(manualMin)
          const b = Number(manualMax)
          if (isFinite(a) && isFinite(b) && b > a) return { min: a, max: b, manual: true }
        }
        return { min: geom.vMin, max: geom.vMax }
      })()

      const style = {
        mode, ramp, reverse, range, projection, showMesh,
        crop: cropOn ? { on: true, axis: cropAxis, lo: cropLo, hi: cropHi } : null,
        surfaceTris: realMesh ? null : (surfaceTris && surfaceTris.key === surfaceKey() ? surfaceTris.tris : null),
      }

      function surfaceKey() {
        if (!geom) return ''
        return [mode, camRef.current.yaw.toFixed(3), camRef.current.pitch.toFixed(3),
          camRef.current.zoom.toFixed(3), camRef.current.panX.toFixed(1), camRef.current.panY.toFixed(1),
          cropOn ? cropAxis + cropLo + '-' + cropHi : '0', geom.n, geom.expr].join('|')
      }

      const drawNow = useCallback(() => {
        const canvas = canvasRef.current
        if (!canvas || !activeGeom) return
        const ctx2d = canvas.getContext('2d')
        if (!ctx2d) return
        const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1
        const w = canvas.clientWidth || 320
        const h = canvas.clientHeight || 260
        canvas.width = Math.max(1, Math.round(w * dpr))
        canvas.height = Math.max(1, Math.round(h * dpr))
        ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0)
        renderField(ctx2d, activeGeom, camRef.current, style, { width: w, height: h })
        // Small, stable state hooks for the browser regression test and for
        // screen-reader/debug inspection; they never affect rendering.
        canvas.dataset.yaw = camRef.current.yaw.toFixed(4)
        canvas.dataset.pitch = camRef.current.pitch.toFixed(4)
        canvas.dataset.zoom = camRef.current.zoom.toFixed(4)
      }, [activeGeom, mode, ramp, reverse, range.min, range.max, cropOn, cropAxis, cropLo, cropHi,
        projection, showMesh, surfaceTris && surfaceTris.key])

      const scheduleDraw = useCallback(() => {
        const raf = (typeof window !== 'undefined' && window.requestAnimationFrame) || null
        if (rafRef.current) return
        if (raf) {
          rafRef.current = raf(() => { rafRef.current = 0; drawNow() })
        } else {
          drawNow()
        }
      }, [drawNow])

      useEffect(() => {
        scheduleDraw()
      }, [geom, mode, ramp, reverse, range.min, range.max, cropOn, cropAxis, cropLo, cropHi, camTick,
        surfaceTris && surfaceTris.key])

      // Keep the current geometry in a ref: the listener effect must not be torn
      // down merely because a polling refresh produced a new object identity.
      const geomRef = useRef(geom)
      geomRef.current = geom

      useEffect(() => {
        const canvas = canvasRef.current
        if (!canvas) return undefined
        const finish = (event) => {
          const d = draggingRef.current
          if (!d) return
          if (event && event.pointerId !== undefined && d.pointerId !== undefined &&
              event.pointerId !== d.pointerId) return
          draggingRef.current = null
          try { if (canvas.releasePointerCapture && d.pointerId !== undefined) canvas.releasePointerCapture(d.pointerId) } catch (e) { /* already released */ }
          window.removeEventListener('pointermove', onMove)
          window.removeEventListener('pointerup', onUp)
          window.removeEventListener('pointercancel', onUp)
          window.removeEventListener('blur', onUp)
          if (d.moved && mode !== 'points') scheduleSurface()
        }
        const onMove = (event) => {
          const d = draggingRef.current
          if (!d) return
          if (d.pointerId !== undefined && event.pointerId !== d.pointerId) return
          const dx = event.clientX - d.x
          const dy = event.clientY - d.y
          if (Math.abs(dx) + Math.abs(dy) > 0) d.moved = true
          if (d.pan) {
            camRef.current.panX += dx
            camRef.current.panY += dy
          } else if (!(geomRef.current && geomRef.current.flat)) {
            camRef.current.yaw += dx * 0.01
            camRef.current.pitch = Math.max(-1.45, Math.min(1.45, camRef.current.pitch + dy * 0.01))
          }
          draggingRef.current = { x: event.clientX, y: event.clientY, pan: d.pan, moved: true, pointerId: d.pointerId }
          setCamTick((n) => n + 1)
        }
        const onUp = (event) => finish(event)
        const onDown = (event) => {
          if (event.pointerType === 'mouse' && event.button !== 0 && event.button !== 2) return
          const target = event.target
          if (target && target.closest && target.closest('button, a, input, select, textarea')) return
          const pan = event.shiftKey || event.button === 2
          if (draggingRef.current) finish(event)
          draggingRef.current = { x: event.clientX, y: event.clientY, pan, moved: false, pointerId: event.pointerId }
          try { if (canvas.setPointerCapture) canvas.setPointerCapture(event.pointerId) } catch (e) { /* synthetic pointer */ }
          // Window-level move/up: a drag that leaves the (small) canvas must keep
          // rotating, even when pointer capture is unavailable in an embedding.
          window.addEventListener('pointermove', onMove)
          window.addEventListener('pointerup', onUp)
          window.addEventListener('pointercancel', onUp)
          window.addEventListener('blur', onUp)
          if (mode !== 'points') setSurfaceTris(null)
          event.preventDefault()
        }
        const onWheel = (event) => {
          event.preventDefault()
          camRef.current.zoom = Math.max(0.35, Math.min(4, camRef.current.zoom * (event.deltaY > 0 ? 0.92 : 1.08)))
          setCamTick((n) => n + 1)
          if (mode !== 'points') scheduleSurface()
        }
        const onDouble = () => {
          camRef.current = DEFAULT_CAMERA()
          setCamTick((n) => n + 1)
          if (mode !== 'points') scheduleSurface()
        }
        const onContext = (e) => e.preventDefault()
        canvas.addEventListener('pointerdown', onDown)
        canvas.addEventListener('wheel', onWheel, { passive: false })
        canvas.addEventListener('dblclick', onDouble)
        canvas.addEventListener('contextmenu', onContext)
        return () => {
          window.removeEventListener('pointermove', onMove)
          window.removeEventListener('pointerup', onUp)
          window.removeEventListener('pointercancel', onUp)
          window.removeEventListener('blur', onUp)
          canvas.removeEventListener('pointerdown', onDown)
          canvas.removeEventListener('wheel', onWheel)
          canvas.removeEventListener('dblclick', onDouble)
          canvas.removeEventListener('contextmenu', onContext)
          draggingRef.current = null
        }
      }, [mode])

      // Redraw when the panel becomes visible or the sidebar is resized; a hidden
      // canvas has zero client size and would otherwise stay blank after a tab switch.
      useEffect(() => {
        const canvas = canvasRef.current
        if (!canvas || typeof ResizeObserver === 'undefined') return undefined
        const observer = new ResizeObserver(() => scheduleDraw())
        observer.observe(canvas)
        return () => observer.disconnect()
      }, [scheduleDraw])

      const setView = (key) => {
        const v = VIEWS[key]
        if (!v) return
        camRef.current.yaw = v.yaw
        camRef.current.pitch = v.pitch
        camRef.current.zoom = 1
        camRef.current.panX = 0
        camRef.current.panY = 0
        setCamTick((n) => n + 1)
        if (mode !== 'points') scheduleSurface()
      }
      const resetCamera = () => {
        camRef.current = DEFAULT_CAMERA()
        setCamTick((n) => n + 1)
        if (mode !== 'points') scheduleSurface()
      }

      function scheduleSurface() {
        if (surfaceTimerRef.current) clearTimeout(surfaceTimerRef.current)
        surfaceTimerRef.current = setTimeout(buildSurface, 250)
      }

      function buildSurface() {
        const canvas = canvasRef.current
        if (!canvas || !activeGeom) return
        const g = cropGeometry(activeGeom, cropOn ? { on: true, axis: cropAxis, lo: cropLo, hi: cropHi } : null)
        if (g.triangles && g.triangles.length) {
          setSurfaceTris({ key: surfaceKey(), tris: g.triangles, approx: false })
          return
        }
        setSurfaceBusy(true)
        setTimeout(() => {
          try {
            const w = canvas.clientWidth || 320
            const h = canvas.clientHeight || 240
            const out = approxTriangles(g, camRef.current, w, h)
            setSurfaceTris({ key: surfaceKey(), tris: out.tris.length ? out.tris : null, approx: true, sampled: out.sampled, step: out.step })
          } finally { setSurfaceBusy(false) }
        }, 0)
      }

      useEffect(() => {
        if (mode === 'points' || realMesh) { setSurfaceTris(null); return }
        scheduleSurface()
        return () => { if (surfaceTimerRef.current) clearTimeout(surfaceTimerRef.current) }
      }, [mode, realMesh, cropOn, cropAxis, cropLo, cropHi, geom && geom.expr, geom && geom.n])
      const autoModeRef = useRef('')
      useEffect(() => {
        if (!geom) return
        const key = String(geom.expr) + '|' + geom.n
        if (autoModeRef.current === key) return
        autoModeRef.current = key
        if (geom.flat && geom.triangles && geom.triangles.length) setMode('surface')
      }, [geom && geom.expr, geom && geom.n])

      useEffect(() => () => {
        if (rafRef.current && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafRef.current)
        if (surfaceTimerRef.current) clearTimeout(surfaceTimerRef.current)
      }, [])

      // ---- transient playback -------------------------------------------
      const frameCount = times.length || 1
      useEffect(() => {
        if (!playing || !transient) return undefined
        const id = setInterval(() => {
          const cur = props.timeIdx == null ? 0 : props.timeIdx
          let next = cur + 1
          if (next >= frameCount) {
            if (!loop) { setPlaying(false); return }
            next = 0
          }
          props.onFrame(next)
        }, Math.max(120, Math.round(1000 / fps)))
        return () => clearInterval(id)
      }, [playing, fps, loop, transient, props.timeIdx, frameCount])
      useEffect(() => { if (!transient) setPlaying(false) }, [transient])

      const capture = () => {
        const canvas = canvasRef.current
        if (!canvas) return
        const w = canvas.width || 800
        const h = canvas.height || 600
        const out = document.createElement('canvas')
        out.width = w
        out.height = h
        out.getContext('2d').drawImage(canvas, 0, 0)
        downloadCanvas(out, 'comsol_view_' + (activeGeom ? activeGeom.expr : 'field').replace(/[^\w.-]+/g, '_') + '.png')
        if (props.notify) props.notify('已导出当前视图 PNG')
      }

      if (!geom) return null

      const viewRow = h('div', { className: 'dc-vbtn-row' },
        VIEW_KEYS.map((key) => h('button', {
          key, type: 'button', className: 'dc-vbtn', 'data-t': 'view-' + key,
          'aria-pressed': 'false', title: '预设视角：' + VIEWS[key].label,
          onClick: () => setView(key),
        }, VIEWS[key].label)),
        h('button', {
          type: 'button', className: 'dc-vbtn', 'data-t': 'view-reset',
          title: '重置视角（双击画布同效）', onClick: resetCamera,
        }, '重置'))

      return h('div', { className: 'dc-fp' },
        h('div', { className: 'dc-canvas' },
          h('canvas', {
            ref: canvasRef, role: 'img', 'data-t': 'field-canvas',
            'aria-label': '场图：' + (activeGeom.expr || '') + '（按数值着色）',
          }),
          h('div', { className: 'dc-canvas-act' },
            h(Btn, { kind: 'ghost', size: 'sm', only: true, label: '放大', title: '放大', 'data-t': 'zoom-in',
              onClick: () => { camRef.current.zoom = Math.min(6, camRef.current.zoom * 1.18); setCamTick((n) => n + 1) } }, '+'),
            h(Btn, { kind: 'ghost', size: 'sm', only: true, label: '缩小', title: '缩小', 'data-t': 'zoom-out',
              onClick: () => { camRef.current.zoom = Math.max(0.25, camRef.current.zoom / 1.18); setCamTick((n) => n + 1) } }, '−'),
            h(Btn, { kind: 'ghost', size: 'sm', only: true, label: '重置视角', title: '重置视角（双击同效）',
              onClick: resetCamera }, I.fit())),
          h('span', { className: 'dc-canvas-hint' },
            activeGeom.flat ? '2D 场 · 右侧为色标' : '拖动旋转 · Shift/右键拖动平移 · 滚轮缩放 · 双击重置'),
          h('span', { className: 'dc-scene-badge' },
            realMesh
              ? '真实网格 ' + fmtInt(activeGeom.n) + ' 点 / ' + fmtInt(activeGeom.trianglesTotal || activeGeom.triangles.length) + ' 面' +
                (activeGeom.meshStride > 1 ? '（抽稀 1/' + activeGeom.meshStride + '）' : '')
              : (meshGeom ? '点云采样' : (props.meshUnavailable ? '网格不可用 · 近似曲面' : '点云采样')),
            realMesh && activeGeom.partial ? ' · 部分顶点用均值' : ''),
          surfaceBusy ? h('span', { className: 'dc-scene-badge', style: { left: 'auto', right: 26 } }, '表面近似计算中…') : null),
        transient
          ? h('div', { className: 'dc-vplay', role: 'group', 'aria-label': '播放控制' },
            h(Btn, {
              kind: 'primary', size: 'sm', icon: playing ? I.stop() : I.play(), 'data-t': 'play',
              onClick: () => {
                setPlaying(!playing)
                if (!playing) props.onFrame(props.timeIdx == null ? 0 : props.timeIdx)
              },
              disabled: props.frameBusy,
            }, playing ? '暂停' : '播放'),
            h('div', { className: 'dc-seg', role: 'group', 'aria-label': '播放速度' },
              [1, 2, 4].map((s) => h('button', {
                key: s, type: 'button', 'data-t': 'fps-' + s,
                'aria-pressed': fps === s ? 'true' : 'false',
                onClick: () => setFps(s),
              }, s + ' fps')),
            ),
            h(Btn, { kind: 'ghost', size: 'sm', 'data-t': 'loop', onClick: () => setLoop(!loop) },
              loop ? '循环：开' : '循环：关'),
            h('input', {
              type: 'range', className: 'dc-slider dc-vplay-range',
              min: 0, max: Math.max(0, frameCount - 1),
              value: timeIdx == null ? 0 : timeIdx, 'data-t': 'frame-slider',
              'aria-label': '时间帧', onChange: (e) => props.onFrame(Number(e.target.value)),
            }),
            h('span', { className: 'dc-mono dc-vplay-num' },
              '第 ' + ((timeIdx == null ? 0 : timeIdx) + 1) + ' / ' + frameCount + ' 帧'),
            h('span', { className: 'dc-mono dc-vplay-num' },
              props.frameTime != null ? fmt(props.frameTime, 3) + ' s' : '—'),
            props.frameBusy ? h('span', { className: 'dc-hint' }, '读取中…') : null)
          : null,
        viewRow,
        h(Group, { title: '显示', meta: MODES.filter((m) => m[0] === mode)[0][1], defaultOpen: true },
          h('div', { className: 'dc-row', style: { marginBottom: 6 } },
            h('div', { className: 'dc-seg', role: 'group', 'aria-label': '显示模式' },
              MODES.map(([k, label]) => h('button', {
                key: k, type: 'button', 'data-t': 'mode-' + k,
                'aria-pressed': mode === k ? 'true' : 'false',
                onClick: () => setMode(k),
              }, label)),
            ),
            activeGeom.flat ? null : h('span', { className: 'dc-hint' },
              mode === 'points' ? '点云最稳' : (mode === 'wire' ? '线框' : (realMesh ? '真实三角面' : '屏幕空间近似'))),
          ),
          h('div', { className: 'dc-row', style: { marginBottom: 6 } },
            h('span', { className: 'dc-lbl' }, '投影'),
            h('div', { className: 'dc-seg', role: 'group', 'aria-label': '投影方式' },
              h('button', { type: 'button', 'data-t': 'projection-persp',
                'aria-pressed': projection === 'persp' ? 'true' : 'false', onClick: () => setProjection('persp') }, '透视'),
              h('button', { type: 'button', 'data-t': 'projection-ortho',
                'aria-pressed': projection === 'ortho' ? 'true' : 'false', onClick: () => setProjection('ortho') }, '正交')),
            h(Btn, { kind: 'ghost', size: 'sm', 'data-t': 'mesh-lines',
              onClick: () => setShowMesh(!showMesh), title: '叠加三角网格线' },
              showMesh ? '网格：开' : '网格：关')),
          h('div', { className: 'dc-row' },
            h('span', { className: 'dc-lbl' }, '色带'),
            h('select', {
              className: 'dc-sel', 'data-t': 'ramp', 'aria-label': '色带',
              value: ramp, onChange: (e) => setRamp(e.target.value),
            }, RAMP_KEYS.map((k) => h('option', { key: k, value: k }, RAMP_LABEL[k]))),
            h(Btn, {
              kind: 'ghost', size: 'sm', 'data-t': 'ramp-reverse',
              onClick: () => setReverse(!reverse), title: '反色',
            }, reverse ? '反色：开' : '反色：关'),
            h(Btn, {
              kind: 'ghost', size: 'sm', 'data-t': 'range-auto',
              onClick: () => {
                if (rangeMode === 'manual') {
                  setRangeMode('auto'); setManualMin(''); setManualMax('')
                } else {
                  setRangeMode('manual')
                  setManualMin(String(+activeGeom.vMin.toPrecision(4)))
                  setManualMax(String(+activeGeom.vMax.toPrecision(4)))
                }
              },
              title: '自动 / 手动色标范围',
            }, rangeMode === 'manual' ? '手动范围' : '自动范围'),
          ),
          rangeMode === 'manual'
            ? h('div', { className: 'dc-row', style: { marginTop: 6 } },
              h('span', { className: 'dc-lbl' }, '范围'),
              h('input', {
                className: 'dc-in mono', style: { width: 64 }, value: manualMin, 'data-t': 'range-min',
                'aria-label': '色标下限', onChange: (e) => setManualMin(e.target.value),
              }),
              h('input', {
                className: 'dc-in mono', style: { width: 64 }, value: manualMax, 'data-t': 'range-max',
                'aria-label': '色标上限', onChange: (e) => setManualMax(e.target.value),
              }),
            )
            : null,
          h('div', { className: 'dc-hint', style: { marginTop: 4 } },
            '色标 ' + fmt(range.min) + ' … ' + fmt(range.max) + (activeGeom.unit ? ' ' + activeGeom.unit : '') +
            ' · ' + fmtInt(activeGeom.n) + (realMesh ? ' 顶点' : ' 点') +
            (realMesh ? ' / ' + fmtInt(activeGeom.triangles.length) + ' 面' : '')),
        ),
        h(Group, {
          title: '裁剪',
          meta: cropOn ? cropAxis.toUpperCase() + ' ' + Math.round(cropLo) + '–' + Math.round(cropHi) + '%' : '关闭',
          testId: 'crop-toggle', defaultOpen: false,
        },
          h('div', { className: 'dc-row' },
            h('div', { className: 'dc-seg', role: 'group', 'aria-label': '裁剪轴' },
              axisChoices.map((ax) => h('button', {
                key: ax, type: 'button', 'data-t': 'crop-axis-' + ax,
                'aria-pressed': cropAxis === ax ? 'true' : 'false',
                onClick: () => { setCropAxis(ax); setCropOn(true) },
              }, ax.toUpperCase())),
            ),
            h(Btn, {
              kind: 'ghost', size: 'sm', 'data-t': 'crop-on',
              onClick: () => setCropOn(!cropOn),
            }, cropOn ? '裁剪：开' : '裁剪：关'),
            h(Btn, {
              kind: 'quiet', size: 'sm', 'data-t': 'crop-reset',
              onClick: () => { setCropOn(false); setCropLo(0); setCropHi(100) },
            }, '重置'),
          ),
          h('div', { className: 'dc-row', style: { marginTop: 8 } },
            h('span', { className: 'dc-lbl' }, '下限'),
            h('input', {
              type: 'range', className: 'dc-slider', min: 0, max: 100, value: cropLo,
              'data-t': 'crop-lo', 'aria-label': '裁剪下限百分比',
              onChange: (e) => { setCropLo(Number(e.target.value)); setCropOn(true) },
            }),
            h('span', { className: 'dc-mono', style: { fontSize: 11 } }, Math.round(cropLo) + '%'),
          ),
          h('div', { className: 'dc-row', style: { marginTop: 6 } },
            h('span', { className: 'dc-lbl' }, '上限'),
            h('input', {
              type: 'range', className: 'dc-slider', min: 0, max: 100, value: cropHi,
              'data-t': 'crop-hi', 'aria-label': '裁剪上限百分比',
              onChange: (e) => { setCropHi(Number(e.target.value)); setCropOn(true) },
            }),
            h('span', { className: 'dc-mono', style: { fontSize: 11 } }, Math.round(cropHi) + '%'),
          ),
        ),
        h(Group, { title: '导出', defaultOpen: false },
          h('div', { className: 'dc-row' },
            h(Btn, { kind: 'ghost', size: 'sm', 'data-t': 'multiview', onClick: () => setMultiOpen(true) }, '多视角…'),
            h(Btn, { kind: 'ghost', size: 'sm', 'data-t': 'snapshot', onClick: capture }, '当前视图截图'),
            h(Btn, {
              kind: 'ghost', size: 'sm', 'data-t': 'download-view',
              onClick: () => {
                const cv = renderOffscreen(activeGeom, camRef.current,
                  styledForExport(style, activeGeom, camRef.current, 1200, 900), 1200, 900)
                downloadCanvas(cv, 'comsol_' + String(activeGeom.expr || 'field').replace(/[^\w.-]+/g, '_') + '.png')
              },
            }, '下载 1200×900'),
          ),
        ),
        multiOpen
          ? h(MultiViewDialog, {
            geom: activeGeom, baseCamera: camRef.current, baseStyle: style,
            expr: activeGeom.expr, dataset: props.dataset, timeIdx: props.timeIdx,
            flat: activeGeom.flat, notify: props.notify, onClose: () => setMultiOpen(false),
          })
          : null,
      )
    }

    function sceneBadge(geom, mode, busy, surfaceTris) {
      let text = ''
      if (mode === 'surface' || mode === 'wire') {
        if (busy) text = '表面近似计算中…'
        else if (surfaceTris && surfaceTris.approx) text = surfaceTris.sampled ? '屏幕空间近似（抽稀 1/' + surfaceTris.step + '）' : '屏幕空间近似'
        else if (geom.flat) text = '网格三角面'
      }
      return text ? h('span', { className: 'dc-scene-badge' }, text) : null
    }

    // ------------------------------------------------------------- multi view
    const MV_RES = [['800x600', 800, 600], ['1200x900', 1200, 900]]
    const MV_LABEL = { iso: '等轴', front: '前视', back: '后视', left: '左视', right: '右视', top: '俯视', bottom: '仰视' }

    function MultiViewDialog(props) {
      const geom = props.geom
      const [tab, setTab] = useState('local')
      const [picked, setPicked] = useState(['iso', 'front', 'top', 'right'])
      const [resKey, setResKey] = useState('800x600')
      const [customYaw, setCustomYaw] = useState('0.7')
      const [customPitch, setCustomPitch] = useState('0.4')
      const [useCustom, setUseCustom] = useState(false)
      const [localItems, setLocalItems] = useState([])
      const [localBusy, setLocalBusy] = useState(false)
      const [nativeItems, setNativeItems] = useState([])
      const [nativeBusy, setNativeBusy] = useState(false)
      const [nativeError, setNativeError] = useState('')
      const [nativeProgress, setNativeProgress] = useState({ done: 0, total: 0 })
      const abortRef = useRef(null)
      const res = MV_RES.filter((r) => r[0] === resKey)[0] || MV_RES[0]
      const selected = picked.length ? picked : ['iso']
      const togglePick = (k) => setPicked(picked.indexOf(k) >= 0 ? picked.filter((x) => x !== k) : picked.concat([k]))


      const generateLocal = () => {
        if (!geom || localBusy) return
        setLocalBusy(true)
        setTimeout(() => {
          const views = useCustom
            ? selected.concat(['custom'])
            : selected
          const items = []
          for (let i = 0; i < views.length; i++) {
            const key = views[i]
            const cam = key === 'custom'
              ? { yaw: Number(customYaw) || 0, pitch: Number(customPitch) || 0, zoom: 1, panX: 0, panY: 0 }
              : { yaw: VIEWS[key].yaw, pitch: VIEWS[key].pitch, zoom: 1, panX: 0, panY: 0 }
            const canvas = renderOffscreen(geom, cam, styledForExport(props.baseStyle, geom, cam, res[1], res[2]), res[1], res[2])
            items.push({
              key,
              label: key === 'custom' ? '自定义' : MV_LABEL[key],
              canvas,
              url: canvas.toDataURL('image/png'),
            })
          }
          setLocalItems(items)
          setLocalBusy(false)
        }, 20)
      }

      const buildSheet = () => {
        if (!localItems.length) return null
        const cols = 2
        const rows = Math.ceil(localItems.length / cols)
        const pad = 12
        const sheet = document.createElement('canvas')
        sheet.width = cols * res[1] + pad * (cols + 1)
        sheet.height = rows * (res[2] + 26) + pad * (rows + 1)
        const ctx = sheet.getContext('2d')
        ctx.fillStyle = '#0C0E10'
        ctx.fillRect(0, 0, sheet.width, sheet.height)
        ctx.fillStyle = '#E6EAED'
        ctx.font = '16px system-ui, sans-serif'
        ctx.textBaseline = 'top'
        for (let i = 0; i < localItems.length; i++) {
          const col = i % cols
          const row = Math.floor(i / cols)
          const x = pad + col * (res[1] + pad)
          const y = pad + row * (res[2] + 26 + pad)
          ctx.drawImage(localItems[i].canvas, x, y)
          ctx.fillStyle = '#E6EAED'
          ctx.fillText(localItems[i].label, x, y + res[2] + 4)
        }
        return sheet
      }

      const downloadAllLocal = () => {
        const base = String(props.expr || 'field').replace(/[^\w.-]+/g, '_')
        localItems.forEach((it) => downloadCanvas(it.canvas, 'comsol_' + base + '_' + it.key + '.png'))
        const sheet = buildSheet()
        if (sheet) downloadCanvas(sheet, 'comsol_' + base + '_sheet.png')
      }

      const runNative = async () => {
        if (nativeBusy || props.flat) return
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
        abortRef.current = controller
        setNativeBusy(true)
        setNativeError('')
        setNativeItems([])
        const views = selected
        setNativeProgress({ done: 0, total: views.length })
        const payload = { expr: props.expr, views, width: res[1], height: res[2], plot_type: 'surface' }
        if (props.dataset) payload.dataset = props.dataset
        if (props.timeIdx != null) payload.time_index = props.timeIdx
        const toItem = (v) => ({
          key: v.name || v.key,
          label: MV_LABEL[v.name] || v.name || '',
          url: v.url ? (String(v.url).charAt(0) === '/' ? API + v.url : v.url)
            : (v.path ? API + '/api/results/file?name=' + encodeURIComponent(basename(v.path)) : ''),
          usedView: v.used_view,
          bytes: v.bytes,
          error: v.error || null,
        })
        try {
          const data = await post('/api/results/views', payload, controller ? { signal: controller.signal } : undefined)
          if (data && data.supported === false) {
            setNativeError('当前模型为 2D，COMSOL 原生多视角不可用；请使用“快速（本地）”。')
          } else {
            const items = (data.views || []).map(toItem)
            setNativeItems(items)
            setNativeProgress({ done: items.length, total: views.length })
            const failed = (data.failed_views || []).length
            if (failed) setNativeError(failed + ' 个视角失败，已保留其余结果。')
          }
        } catch (exc) {
          const aborted = String(exc.name || '') === 'AbortError' || String(exc.message || '').indexOf('abort') >= 0
          if (!aborted) {
            // 旧版守护进程没有 /api/results/views：退回逐视角 image 调用。
            const fallback = []
            for (let i = 0; i < views.length; i++) {
              const key = views[i]
              const one = { expr: props.expr, view: key, width: res[1], height: res[2] }
              if (props.dataset) one.dataset = props.dataset
              if (props.timeIdx != null) one.time_index = props.timeIdx
              try {
                const data = await post('/api/results/image', one, controller ? { signal: controller.signal } : undefined)
                fallback.push(toItem({ name: key, url: data.url, path: data.path, used_view: data.used_view, bytes: data.bytes }))
              } catch (e2) {
                fallback.push({ key, label: MV_LABEL[key], error: String(e2.message || e2) })
              }
              setNativeItems(fallback.slice())
              setNativeProgress({ done: i + 1, total: views.length })
            }
          }
        } finally {
          setNativeBusy(false)
          abortRef.current = null
        }
      }

      const cancelNative = () => {
        if (abortRef.current) { try { abortRef.current.abort() } catch (e) {} }
        abortRef.current = null
        setNativeBusy(false)
      }

      const openItem = (it) => {
        if (!it.url) return
        if (typeof window !== 'undefined') window.open(it.url, '_blank', 'noopener')
      }

      return h(Modal, {
        title: '多视角', onClose: props.onClose,
        footer: [
          h(Btn, { key: 'c', kind: 'ghost', onClick: props.onClose }, '关闭'),
        ],
      },
        h('div', { className: 'dc-row', style: { marginBottom: 8 } },
          h('div', { className: 'dc-seg', role: 'tablist', 'aria-label': '多视角来源' },
            h('button', {
              type: 'button', role: 'tab', 'aria-selected': tab === 'local' ? 'true' : 'false',
              'data-t': 'mv-tab-local', onClick: () => setTab('local'),
            }, '快速（本地）'),
            h('button', {
              type: 'button', role: 'tab', 'aria-selected': tab === 'native' ? 'true' : 'false',
              'data-t': 'mv-tab-native', onClick: () => setTab('native'),
            }, 'COMSOL 原生'))),
        tab === 'local' ? h('div', null,
          h('div', { className: 'dc-hint', style: { marginBottom: 6 } },
            '用已加载的 ' + fmtInt(geom.n) + ' 个点本地渲染，不调用 COMSOL；角度可自定义。'),
          h('div', { className: 'dc-row tight', style: { marginBottom: 8 } },
            VIEW_KEYS.map((k) => h('button', {
              key: k, type: 'button', className: 'dc-chip',
              'aria-pressed': picked.indexOf(k) >= 0 ? 'true' : 'false',
              'data-t': 'mv-pick-' + k, onClick: () => togglePick(k),
            }, MV_LABEL[k]))),
          h('div', { className: 'dc-row', style: { marginBottom: 8 } },
            h('span', { className: 'dc-lbl' }, '分辨率'),
            h('div', { className: 'dc-seg', role: 'group', 'aria-label': '分辨率' },
              MV_RES.map((r) => h('button', {
                key: r[0], type: 'button', 'data-t': 'mv-res-' + r[0],
                'aria-pressed': resKey === r[0] ? 'true' : 'false', onClick: () => setResKey(r[0]),
              }, r[0]))),
            h(Btn, { kind: 'ghost', size: 'sm', 'data-t': 'mv-custom-toggle', onClick: () => setUseCustom(!useCustom) },
              useCustom ? '自定义：开' : '自定义视角'),
            useCustom ? h('input', {
              className: 'dc-in mono', style: { width: 54 }, value: customYaw, 'data-t': 'mv-yaw',
              'aria-label': '自定义 yaw', onChange: (e) => setCustomYaw(e.target.value),
            }) : null,
            useCustom ? h('input', {
              className: 'dc-in mono', style: { width: 54 }, value: customPitch, 'data-t': 'mv-pitch',
              'aria-label': '自定义 pitch', onChange: (e) => setCustomPitch(e.target.value),
            }) : null),
          h('div', { className: 'dc-row', style: { marginBottom: 8 } },
            h(Btn, { kind: 'primary', size: 'sm', 'data-t': 'mv-generate', onClick: generateLocal, disabled: localBusy },
              localBusy ? '渲染中…' : '生成本地视图'),
            localItems.length ? h(Btn, { kind: 'ghost', size: 'sm', 'data-t': 'mv-download-all', onClick: downloadAllLocal }, '逐张 + 拼图下载') : null),
          localItems.length ? h('div', { className: 'dc-mv-grid' },
            localItems.map((it) => h('div', { key: it.key, className: 'dc-mv-item' },
              h('img', { src: it.url, alt: it.label }),
              h('div', { className: 'dc-mv-cap' },
                h('span', null, it.label),
                h(Btn, {
                  kind: 'quiet', size: 'sm', 'data-t': 'mv-dl-' + it.key,
                  onClick: () => downloadCanvas(it.canvas, 'comsol_' + it.key + '.png'),
                }, '下载')),
            ))) : h(Hint, null, '选择视角后点击“生成本地视图”。'))
          : h('div', null,
            props.flat
              ? h('div', { className: 'dc-warnbox', style: { marginBottom: 8 } },
                h('span', { style: { flex: '0 0 auto' } }, I.alert()),
                h('span', null, '当前是 2D 场，COMSOL 原生多视角仅适用于 3D 模型。'))
              : null,
            h('div', { className: 'dc-hint', style: { marginBottom: 6 } },
              '调用 /api/results/views 一次性渲染全部视角（失败项保留已完成结果，可中途取消）；COMSOL 会临时改机位并在结束后还原。'),
            h('div', { className: 'dc-row', style: { marginBottom: 8 } },
              VIEW_KEYS.map((k) => h('button', {
                key: k, type: 'button', className: 'dc-chip',
                'aria-pressed': picked.indexOf(k) >= 0 ? 'true' : 'false',
                'data-t': 'mv-npick-' + k, onClick: () => togglePick(k),
              }, MV_LABEL[k]))),
            h('div', { className: 'dc-row', style: { marginBottom: 8 } },
              h(Btn, {
                kind: 'primary', size: 'sm', 'data-t': 'mv-native-run', onClick: runNative,
                disabled: nativeBusy || props.flat,
              }, nativeBusy ? '渲染中…' : '调用 COMSOL 渲染'),
              nativeBusy ? h(Btn, { kind: 'danger', size: 'sm', 'data-t': 'mv-native-cancel', onClick: cancelNative }, '取消') : null,
              nativeProgress.total ? h('span', { className: 'dc-hint' }, nativeProgress.done + ' / ' + nativeProgress.total + ' 视角') : null),
            nativeError ? h('div', { className: 'dc-hint', style: { color: 'var(--dc-err)' } }, nativeError) : null,
            nativeItems.length ? h('div', { className: 'dc-mv-grid' },
              nativeItems.map((it) => h('div', { key: it.key, className: 'dc-mv-item' },
                it.error
                  ? h('div', { className: 'dc-mv-err' }, it.label + '：' + it.error)
                  : h('img', { src: it.url, alt: it.label }),
                h('div', { className: 'dc-mv-cap' },
                  h('span', null, it.label + (it.usedView ? ' · ' + it.usedView : '')),
                  it.url ? h(Btn, { kind: 'quiet', size: 'sm', onClick: () => openItem(it) }, '打开') : null,
                  it.url ? h(Btn, { kind: 'quiet', size: 'sm', onClick: () => downloadUrl(it.url, 'comsol_view_' + it.key + '.png') }, '下载') : null),
              ))) : null))
    }

    // ---------------------------------------------------------- residual chart
    function ResidualChart(props) {
      const rows = (props.series || []).filter((p) => p && p.kind !== 'event' &&
        (typeof p.res === 'number' || typeof p.linres === 'number'))
      if (rows.length < 1) {
        return h(Hint, null, '尚未报告求解器迭代。批处理运行时会在这里实时输出残差。')
      }
      const vals = []
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i]
        vals.push(Math.max(1e-16, typeof r.res === 'number' ? r.res : r.linres))
      }
      const lo = Math.log10(Math.min.apply(null, vals))
      const hi = Math.log10(Math.max.apply(null, vals))
      const span = Math.max(1e-9, hi - lo)
      const W = 320
      const H = 96
      const padL = 30
      const padR = 6
      const padT = 6
      const padB = 14
      const x = (i) => padL + (W - padL - padR) * (rows.length === 1 ? 0 : i / (rows.length - 1))
      const y = (v) => H - padB - (H - padT - padB) * ((Math.log10(Math.max(1e-16, v)) - lo) / span)
      const line = vals.map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1)).join(' ')
      const decades = []
      for (let e = Math.ceil(hi); e >= Math.floor(lo); e--) decades.push(e)
      const last = vals[vals.length - 1]
      return h('div', null,
        h('svg', { viewBox: '0 0 ' + W + ' ' + H, style: { width: '100%', height: 'auto', display: 'block' }, role: 'img',
          'aria-label': '残差收敛，最终残差 ' + fmt(last) },
          decades.map((e, i) => {
            const yy = y(Math.pow(10, e))
            return h('g', { key: 'd' + i },
              h('line', { x1: padL, x2: W - padR, y1: yy, y2: yy, stroke: 'rgba(139,147,156,.28)', strokeWidth: 1 }),
              h('text', { x: 2, y: yy + 3, fill: '#8B939C', fontSize: 10,
                fontFamily: 'ui-monospace, monospace' }, '1e' + e))
          }),
          [0.25, 0.5, 0.75].map((f) => h('line', {
            key: 'v' + f, x1: padL + (W - padL - padR) * f, x2: padL + (W - padL - padR) * f,
            y1: padT, y2: H - padB, stroke: 'rgba(139,147,156,.18)', strokeWidth: 1,
          })),
          h('line', { x1: padL, x2: W - padR, y1: H - padB, y2: H - padB, stroke: 'rgba(139,147,156,.6)', strokeWidth: 1 }),
          h('path', { d: line, fill: 'none', stroke: '#4A90D9', strokeWidth: 1.5, strokeLinejoin: 'round', strokeLinecap: 'round', vectorEffect: 'non-scaling-stroke' }),
          h('circle', { cx: x(rows.length - 1), cy: y(last), r: 2.6, fill: '#4A90D9' }),
          h('text', { x: padL, y: H - 3, fill: '#8B939C', fontSize: 10, fontFamily: 'ui-monospace, monospace' }, '1'),
          h('text', { x: W - padR, y: H - 3, fill: '#8B939C', fontSize: 10, textAnchor: 'end', fontFamily: 'ui-monospace, monospace' }, String(rows.length))),
        h('div', { className: 'dc-scale-lbl', style: { marginTop: 2 } },
          h('span', null, 'iteration 1 → ' + rows.length),
          h('span', { style: { color: 'var(--dc-t2)' } }, 'final ' + fmt(last))))
    }

    // ---------------------------------------------------------------- header
    function Head(props) {
      const state = props.state
      const model = (state && state.model) || {}
      const session = (state && state.session) || {}
      const conn = !state
        ? ['warn', '连接中', '等待本地守护进程响应 /api/state。']
        : (session.started
          ? ['ok', '已连接', session.note || ('COMSOL ' + (session.comsol_version || '') + ' session ready')]
          : ['warn', '启动中', 'COMSOL 在首次请求时启动，冷启动需要几秒。'])
      return h('header', { className: 'dc-head' },
        h('div', { className: 'dc-head-top' },
          h('div', { className: 'dc-mark', 'aria-hidden': 'true' }, h(BrandMark)),
          h('div', { className: 'dc-brand' },
            h('div', { className: 'dc-brand-name' }, 'COMSOL'),
            h('div', { className: 'dc-brand-sub' }, 'multiphysics 6.1')),
          model.open && model.dirty
            ? h('span', { className: 'dc-chip warn', title: '有未保存修改 — 保存后可保留' }, 'unsaved')
            : null,
          h('div', { className: cx('dc-conn', conn[0]), title: conn[2] },
            h('i', { className: cx('dc-dot', props.running && 'pulse') }),
            conn[1])),
        h('div', { className: 'dc-head-actions' },
          h('div', { className: 'dc-grp', role: 'group', 'aria-label': '模型文件' },
            h(Btn, { only: true, label: '新建模型', title: '新建模型', icon: I.plus(), onClick: props.onNew }),
            h(Btn, { only: true, label: '打开 .mph', title: '打开 .mph 模型', icon: I.folder(), onClick: props.onOpen }),
            h(Btn, { only: true, label: '保存模型', title: model.path ? '保存 ' + basename(model.path) : '保存模型（需选择路径）',
              icon: I.save(), disabled: !model.open, onClick: props.onSave })),
          h('div', { className: 'dc-spacer' }),
          h(Btn, {
            kind: 'primary', onClick: props.onSolve, disabled: !model.open || props.running,
            title: !model.open ? '请先打开模型'
              : (props.running ? '已有求解在运行'
                : '以 ' + (props.solveMode === 'inline' ? '内联' : '批处理') + ' 运行 ' + (props.solveTitle || '所选研究') + '（在模型页选择）'),
          }, props.running
            ? h('span', { className: 'dc-spin' }, I.refresh())
            : I.play(), props.running ? '求解中' : '求解'),
          h(Btn, { kind: 'ghost', icon: I.monitor(), disabled: !model.open,
            title: model.open ? 'Open this model in the COMSOL Desktop window' : '请先打开模型',
            onClick: props.onDesktop }, '桌面'),
          h(Btn, { only: true, kind: 'quiet', label: '刷新', title: '刷新守护进程状态', icon: I.refresh(), onClick: props.onRefresh })))
    }

    // ------------------------------------------------------------ pipeline bus
    function Bus(props) {
      const state = props.state
      const model = (state && state.model) || {}
      const studies = ids(model.study_tags)
      const datasets = ids(model.dataset_info)
      const solutions = model.solution_count || 0
      const running = !!(state && (state.busy || isRunning(state.active_job)))
      const cells = [
        {
          k: '模型',
          v: model.open ? ((model.name || 'untitled') + (model.dirty ? ' *' : '')) : 'none',
          tone: !model.open ? 'mute' : (model.dirty ? 'warn' : ''),
          to: 'model',
          title: model.open
            ? (model.path || 'unsaved model') + (model.dirty ? ' · unsaved changes' : ' · saved')
            : 'No model open — use New or Open',
        },
        {
          k: '研究',
          v: String(studies.length),
          tone: studies.length ? '' : 'mute',
          to: 'model',
          title: studies.length ? 'Study tags: ' + studies.join(', ') : 'This model has no study yet',
        },
        {
          k: '求解',
          v: running ? 'live' : String(solutions),
          tone: running ? 'live' : (solutions ? '' : 'mute'),
          to: 'jobs',
          title: running ? 'A solve is running — open Jobs for progress'
            : (solutions + ' solution(s) in the model'),
        },
        {
          k: '数据',
          v: String(datasets.length),
          tone: model.has_results ? '' : 'mute',
          to: 'results',
          title: datasets.length
            ? 'Datasets: ' + datasets.map((d) => d.tag + ' (' + (d.kind || '?') + ')').join(', ')
            : 'No dataset yet — solve first',
        },
      ]
      return h('nav', { className: 'dc-bus', 'aria-label': '模型流程' },
        cells.map((c) => h('button', {
          key: c.k, type: 'button', className: 'dc-bus-cell', title: c.title,
          onClick: () => props.go(c.to),
        },
          h('span', { className: 'dc-bus-k' }, c.k),
          h('span', { className: cx('dc-bus-v', c.tone) }, c.v))))
    }

    // ------------------------------------------------------------------ tabs
    function Tabs(props) {
      const items = [
        { id: 'model', label: '模型' },
        { id: 'jobs', label: '任务', count: props.jobs || null, live: props.running },
        { id: 'results', label: '结果' },
        { id: 'log', label: '日志' },
      ]
      const onKeyDown = (e) => {
        const at = items.findIndex((t) => t.id === props.tab)
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault()
          const next = (at + (e.key === 'ArrowRight' ? 1 : items.length - 1)) % items.length
          props.setTab(items[next].id)
          const el = document.getElementById('dc-tab-' + items[next].id)
          if (el) el.focus()
        } else if (e.key === 'Home' || e.key === 'End') {
          e.preventDefault()
          const next = e.key === 'Home' ? 0 : items.length - 1
          props.setTab(items[next].id)
          const el = document.getElementById('dc-tab-' + items[next].id)
          if (el) el.focus()
        }
      }
      return h('div', { className: 'dc-tabs', role: 'tablist', 'aria-label': '工作台分区' },
        items.map((t) => h('button', {
          key: t.id, type: 'button', role: 'tab', id: 'dc-tab-' + t.id,
          'data-tab': t.id, 'aria-selected': props.tab === t.id ? 'true' : 'false',
          'aria-controls': 'dc-pane-' + t.id, tabIndex: props.tab === t.id ? 0 : -1,
          className: 'dc-tab', onKeyDown, onClick: () => props.setTab(t.id),
        },
          t.label,
          t.count ? h('span', { className: cx('dc-tab-count', t.live && 'live') }, t.count) : null)))
    }

    // -------------------------------------------------------- job progress
    function meterState(job) {
      const status = (job && job.status) || 'queued'
      const known = job && job.percent != null
      if (status === 'succeeded') return { mode: 'full', pct: 100, tone: 'ok', running: false }
      if (status === 'failed') return { mode: 'full', pct: 100, tone: 'err', running: false }
      if (status === 'cancelled') return { mode: 'full', pct: 100, tone: 'warn', running: false }
      if (status === 'queued') return { mode: 'indet', pct: null, tone: 'warn', running: true }
      if (known) return { mode: 'pct', pct: Math.max(0, Math.min(100, job.percent)), tone: 'live', running: true }
      return { mode: 'indet', pct: null, tone: 'live', running: true }
    }

    function progressText(job) {
      if (!job) return '—'
      const m = meterState(job)
      if (job.status === 'failed' || job.status === 'cancelled') return '—'
      if (job.status === 'queued') return '—'
      if (job.status === 'succeeded') return '100%'
      if (m.mode === 'pct') return m.pct + '%'
      // No real percentage: show elapsed time instead of inventing a number.
      return job.mode === 'inline' ? secs(job.elapsed) : '—'
    }

    function ProgressMeter(props) {
      const job = props.job
      const m = meterState(job)
      const tone = m.tone === 'live' ? '' : ' dc-meter--' + m.tone
      const width = m.mode === 'full' ? 100 : (m.mode === 'indet' ? 30 : Math.max(2, m.pct))
      return h('div', {
        className: cx('dc-meter', m.mode === 'indet' && 'indet', tone, props.className),
        role: 'progressbar', 'aria-label': props.label || '任务进度',
        'aria-valuemin': 0, 'aria-valuemax': 100,
        'aria-valuenow': m.mode === 'pct' ? m.pct : (m.mode === 'full' ? 100 : undefined),
        'aria-valuetext': m.mode === 'indet' ? (job.phase || job.status) : progressText(job),
      }, h('i', { style: { width: width + '%' } }))
    }

    // -------------------------------------------------------------- live strip
    function LiveJob(props) {
      const job = props.job
      return h('div', { className: 'dc-live', 'aria-live': 'polite' },
        h('div', { className: 'dc-live-top' },
          h('i', { className: cx('dc-dot', 'pulse'), style: { color: 'var(--dc-live)' } }),
          h('span', { className: 'dc-live-phase', title: job.phase || job.status }, job.phase || job.status),
          h('span', { className: 'dc-live-num' }, progressText(job)),
          h('span', { className: 'dc-live-sep' }, '·'),
          h('span', { className: 'dc-live-num' }, secs(job.elapsed)),
          h(Btn, { kind: 'danger', size: 'sm', icon: I.stop(), onClick: () => props.onCancel(job) }, '取消')),
        h(ProgressMeter, { job, label: '求解进度', className: 'dc-meter--strip' }))
    }

    // --------------------------------------------------------------- dialogs
    function FileBrowserDialog(props) {
      const [path, setPath] = useState(props.startPath || '')
      const [data, setData] = useState(null)
      const [error, setError] = useState('')
      const [loading, setLoading] = useState(false)
      const [selected, setSelected] = useState(null)
      const seq = useRef(0)
      const load = useCallback(async (target) => {
        const id = ++seq.current
        setLoading(true)
        setError('')
        try {
          const res = await get('/api/files/list?path=' + encodeURIComponent(target || ''))
          if (id === seq.current) { setData(res); setSelected(null) }
        } catch (exc) {
          // Keep the previous folder visible on a bad path; replacing the whole
          // list with an error made every navigation flash.
          if (id === seq.current) setError(String(exc.message || exc))
        } finally {
          if (id === seq.current) setLoading(false)
        }
      }, [])
      useEffect(() => { load(path) }, [path, load])
      const go = (next) => { if (next && next !== path) { setPath(next); setSelected(null) } }
      const sizeText = (n) => {
        if (n == null) return ''
        if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB'
        if (n >= 1024) return (n / 1024).toFixed(1) + ' KB'
        return n + ' B'
      }
      const dateText = (t) => {
        if (!t) return ''
        try { return new Date(t * 1000).toLocaleDateString() } catch (e) { return '' }
      }
      const entries = (data && data.entries) || []
      const choose = (entry) => {
        if (entry.is_dir) { go(entry.path); return }
        setSelected(entry)
      }
      const confirm = () => {
        if (selected) { props.onPick(selected.path); return }
        setError('请选择一个 .mph 模型文件。')
      }
      const body = h('div', null,
        h('div', { className: 'dc-fb-drives', 'aria-label': '磁盘' },
          (data && data.drives || []).map((drive) => h(Btn, {
            key: drive, kind: 'quiet', size: 'sm', 'data-t': 'fb-drive',
            onClick: () => go(drive),
          }, drive)),
          data && data.home ? h(Btn, { kind: 'quiet', size: 'sm', 'data-t': 'fb-home', onClick: () => go(data.home) }, '主目录') : null),
        h('div', { className: 'dc-row', style: { gap: 5 } },
          h(Btn, {
            kind: 'ghost', size: 'sm', 'data-t': 'fb-up', disabled: !data || !data.parent,
            onClick: () => data && data.parent && go(data.parent),
          }, '上一级'),
          h('span', { className: 'dc-fb-path', style: { flex: '1 1 auto', margin: 0 } },
            (data && data.path) || path || '…'),
          loading ? h('span', { className: 'dc-hint', style: { flex: '0 0 auto' } }, '读取中…') : null),
        error ? h('div', { className: 'dc-hint', style: { color: 'var(--dc-err)', margin: '0 0 5px' } }, error) : null,
        h('div', { className: 'dc-fb-list', role: 'listbox', 'aria-label': '文件夹与 .mph 文件', 'data-t': 'fb-list', 'aria-busy': loading ? 'true' : undefined },
          !data && loading ? h('div', { className: 'dc-fb-empty' }, '正在读取…')
            : !data ? h('div', { className: 'dc-fb-empty', style: { color: 'var(--dc-err)' } }, error || '无法读取文件夹。')
              : !entries.length ? h('div', { className: 'dc-fb-empty' }, '此文件夹中没有子文件夹或 .mph 文件。')
                : entries.map((entry) => h('button', {
                  key: entry.path, type: 'button', role: 'option',
                  'aria-selected': selected && selected.path === entry.path ? 'true' : 'false',
                  'data-t': entry.is_dir ? 'fb-dir' : 'fb-file',
                  className: cx('dc-fb-row', selected && selected.path === entry.path && 'sel'),
                  title: entry.path,
                  onClick: () => choose(entry),
                  onDoubleClick: () => { if (!entry.is_dir && !props.busy && !loading) props.onPick(entry.path) },
                },
                  h('span', { className: 'dc-fb-ico' }, entry.is_dir ? I.folder() : I.doc()),
                  h('span', { className: 'dc-fb-name' }, entry.name),
                  h('span', { className: 'dc-fb-meta' },
                    entry.is_dir ? '文件夹' : [sizeText(entry.size), dateText(entry.modified)].filter(Boolean).join(' · '))))),
        selected ? h('div', { className: 'dc-fb-path', style: { marginBottom: 0 } }, '已选择：' + selected.path) : null,
        data && data.truncated ? h(Hint, { style: { marginTop: 6 } }, '条目过多，仅显示前 2000 项；请进入更具体的文件夹。') : null)
      return h(Modal, {
        title: '浏览模型文件', onClose: props.onClose,
        footer: [
          h(Btn, { key: 'c', kind: 'ghost', onClick: props.onClose }, '取消'),
          h(Btn, { key: 'o', kind: 'primary', onClick: confirm, disabled: !selected || props.busy || loading, 'data-t': 'fb-open' },
            selected ? '打开 ' + selected.name : '打开'),
        ],
      }, body)
    }

    function TextDialog(props) {
      const [value, setValue] = useState(props.defaultValue || '')
      const [error, setError] = useState('')
      const submit = (e) => {
        if (e) e.preventDefault()
        const trimmed = String(value || '').trim()
        if (props.required && !trimmed) { setError(props.requiredMessage || 'A value is required.'); return }
        props.onConfirm(trimmed)
      }
      return h(Modal, {
        title: props.title, onClose: props.onClose,
        footer: [
          props.onSaveFirst
            ? h(Btn, { key: 's', kind: 'ghost', onClick: () => props.onSaveFirst(String(value || '').trim()), disabled: props.busy }, '先保存')
            : null,
          props.onBrowse
            ? h(Btn, { key: 'b', kind: 'ghost', 'data-t': 'browse-files-footer', disabled: props.busy, onClick: props.onBrowse }, '在文件夹中打开')
            : null,
          h(Btn, { key: 'c', kind: 'ghost', onClick: props.onClose }, '取消'),
          h(Btn, { key: 'o', kind: 'primary', onClick: submit, disabled: props.busy },
            props.busy ? '处理中…' : (props.confirmLabel || 'OK')),
        ].filter(Boolean),
      },
        h('form', { onSubmit: submit },
          props.warning ? h('div', { className: 'dc-warnbox' }, h('span', { style: { flex: '0 0 auto' } }, I.alert()), h('span', null, props.warning)) : null,
          h('p', null, props.body),
          h('div', { className: 'dc-row', style: { gap: 5, flexWrap: 'nowrap' } },
            h('input', {
              className: 'dc-in mono', style: { flex: '1 1 auto', minWidth: 0 }, value,
              'aria-label': props.title, placeholder: props.placeholder,
              onChange: (e) => { setValue(e.target.value); if (error) setError('') },
            }),
            props.onBrowse
              ? h(Btn, { kind: 'ghost', size: 'sm', 'data-t': 'browse-files', title: '在文件夹中浏览并选择 .mph', disabled: props.busy, onClick: props.onBrowse }, '浏览…')
              : null),
          error ? h('div', { className: 'dc-hint', style: { color: 'var(--dc-err)', marginTop: 6 } }, error) : null,
          props.hint ? h(Hint, { style: { marginTop: 6 } }, props.hint) : null))
    }

    function ConfirmDialog(props) {
      return h(Modal, {
        title: props.title, onClose: props.onClose,
        footer: [
          h(Btn, { key: 'c', kind: 'ghost', onClick: props.onClose }, '继续运行'),
          h(Btn, { key: 'o', kind: 'danger', onClick: props.onConfirm, disabled: props.busy },
            props.busy ? '处理中…' : (props.confirmLabel || '确认')),
        ],
      }, h('p', null, props.body), props.hint ? h(Hint, null, props.hint) : null)
    }

    // ------------------------------------------------------------- model tab
    function InlineError(props) {
      return h('div', { className: 'dc-row', style: { alignItems: 'flex-start' } },
        h('span', { className: 'dc-hint', style: { color: 'var(--dc-err)', flex: '1 1 auto', minWidth: 0 } }, props.children),
        props.onRetry ? h(Btn, { kind: 'ghost', size: 'sm', onClick: props.onRetry }, '重试') : null)
    }

    function ModelSec(props) {
      const model = props.model
      const datasets = ids(model.dataset_info)
      const studies = ids(model.study_tags)
      const times = ids(model.times)
      const preferred = model.result_dataset || {}
      const preferredInfo = datasets.filter((d) => d.tag === preferred.tag)[0] || null
      const preferredKind = (preferredInfo && preferredInfo.kind) || preferred.kind || '未知'
      const modeCount = (preferredInfo && preferredInfo.inner) || times.length || 0
      const timesText = preferredKind === 'eigen'
        ? (modeCount || '?') + ' 阶模态'
        : (preferredKind === 'stationary' || !times.length ? '稳态'
          : (times.length === 1 ? '1 步 · ' + fmt(times[0], 3) + ' s'
            : (times.every((t) => t === times[0])
              ? times.length + ' 步 @ ' + fmt(times[0], 3) + ' s'
              : fmt(times[0], 3) + ' … ' + fmt(times[times.length - 1], 3) + ' s')))
      return h(Sec, {
        title: '模型',
        meta: model.dirty ? '未保存' : '已保存',
        actions: h(Btn, {
          kind: 'quiet', size: 'sm', only: true, label: '复制模型路径',
          title: model.path ? '复制路径：' + model.path : '尚无路径',
          icon: I.copy(), disabled: !model.path,
          onClick: () => copyText(model.path, props.notify),
        }),
      },
        h(KV, {
          rows: [
            ['名称', h('span', { className: 'dc-mono' }, model.name || '—')],
            ['路径', h('span', { className: 'dc-mono', title: model.path || '' }, model.path ? basename(model.path) : '尚未保存')],
            ['解', h('span', { className: 'dc-mono' }, fmtInt(model.solution_count || 0))],
            ['数据集', datasets.length
              ? h('span', { className: 'dc-row tight' }, datasets.map((d) => h(Pill, {
                  key: d.tag, tone: kindOf(d).tone, title: d.label + ' · ' + (d.kind || '?') + (d.inner ? ' · ' + d.inner + ' 步' : ''),
                }, d.tag, ' ', h('span', { style: { opacity: .7 } }, kindOf(d).label))))
              : h('span', { className: 'dc-t3' }, '暂无')],
            ['首选', h('span', { className: 'dc-mono' }, (model.result_dataset && (model.result_dataset.label || model.result_dataset.tag)) || '—')],
            ['时间步', h('span', { className: 'dc-mono' }, timesText)],
            ['研究', studies.length
              ? h('span', { className: 'dc-row tight' }, studies.map((t) => h(Pill, { key: t, tone: 'run' }, t)))
              : h('span', { className: 'dc-t3' }, '暂无 — 请用 MCP 工具创建研究')],
          ],
        }))
    }

    const SIMPLE_EXPR = /^\s*(-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*(\[[^\]]*\])?\s*$/
    function parseSimpleExpr(expr) {
      const m = SIMPLE_EXPR.exec(String(expr == null ? '' : expr))
      if (!m) return null
      const value = Number(m[1])
      if (!isFinite(value)) return null
      return { value, unit: m[2] || '' }
    }
    function fmtParam(v) {
      const num = Number(v)
      if (!isFinite(num)) return '0'
      const fixed = +num.toPrecision(6)
      return String(fixed)
    }
    function defaultRange(value) {
      if (value > 0) return { min: 0, max: value * 2, step: value / 20 || 0.01 }
      if (value < 0) return { min: value * 2, max: 0, step: Math.abs(value) / 20 || 0.01 }
      return { min: -1, max: 1, step: 0.05 }
    }
    function rangeKey(model, name) { return 'dsh-comsol:range:' + model + ':' + name }
    function loadRange(model, name, fallback) {
      try {
        const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(rangeKey(model, name)) : null
        if (raw) {
          const o = JSON.parse(raw)
          if (isFinite(o.min) && isFinite(o.max) && isFinite(o.step) && o.max > o.min && o.step > 0) return o
        }
      } catch (e) { /* storage unavailable */ }
      return fallback
    }
    function saveRange(model, name, range) {
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(rangeKey(model, name), JSON.stringify(range))
        }
      } catch (e) { /* storage unavailable */ }
    }

    function ParamsSec(props) {
      const [draft, setDraft] = useState({})
      const [busyKind, setBusyKind] = useState('')
      const [ranges, setRanges] = useState({})
      const [rangeOpen, setRangeOpen] = useState({})
      const [newName, setNewName] = useState('')
      const [newExpr, setNewExpr] = useState('')
      const [deleted, setDeleted] = useState({})
      const [createError, setCreateError] = useState('')
      const { data, error, loading, reload } = useJson('/api/model/params', [props.rev, props.modelName], !!props.modelName)
      const params = (data && data.parameters) || []
      useEffect(() => { setDraft({}) }, [props.modelName])
      useEffect(() => {
        if (!params.length) return
        setRanges((current) => {
          const next = Object.assign({}, current)
          let touched = false
          params.forEach((p) => {
            if (next[p.name]) return
            const simple = parseSimpleExpr(p.expression)
            if (!simple) return
            next[p.name] = loadRange(props.modelName, p.name, defaultRange(simple.value))
            touched = true
          })
          return touched ? next : current
        })
      }, [params.map((p) => p.name + '=' + p.expression).join('|')])
      const changed = Object.keys(draft).filter((k) => {
        const p = params.filter((x) => x.name === k)[0]
        return p && draft[k] !== p.expression && !deleted[k]
      })
      const pendingDelete = Object.keys(deleted).filter((k) => deleted[k])
      const pendingCreate = []
      if (newName.trim() && newExpr.trim()) pendingCreate.push({ name: newName.trim(), expression: newExpr.trim() })
      const rebuildNeeded = params.some((p) => changed.indexOf(p.name) >= 0 &&
        p.usage && p.usage.stage === 'requires_rebuild')
      const updateDraft = (name, value) => setDraft(Object.assign({}, draft, { [name]: value }))
      const updateRange = (name, patch) => {
        setRanges((current) => {
          const base = current[name] || { min: 0, max: 1, step: 0.05 }
          const next = Object.assign({}, base, patch)
          if (!(next.max > next.min)) next.max = next.min + Math.max(1e-9, Math.abs(next.min) * 0.1 + 0.01)
          if (!(next.step > 0)) next.step = Math.max(1e-9, Math.abs(next.max - next.min) / 100)
          saveRange(props.modelName, name, next)
          return Object.assign({}, current, { [name]: next })
        })
      }
      const applyAll = async (kind) => {
        if ((!changed.length && !pendingDelete.length && !pendingCreate.length) || busyKind) return
        setBusyKind(kind)
        try {
          const updates = {}
          changed.forEach((k) => { updates[k] = draft[k] })
          const body = { updates }
          if (pendingCreate.length) body.create = pendingCreate
          if (pendingDelete.length) body.delete = pendingDelete
          let res = null
          try {
            res = await post('/api/model/params', body)
          } catch (exc) {
            const msg = String(exc.message || exc)
            const onlyUpdates = !pendingCreate.length && !pendingDelete.length
            if (onlyUpdates) {
              res = await post('/api/model/params', { updates })
            } else {
              throw new Error('后端尚未支持新增/删除参数（POST /api/model/params 需要 create/delete 契约）：' + msg)
            }
          }
          const errors = (res && res.errors) || []
          if (errors.length) {
            props.notify('参数未完全应用：' + errors.map((e) => (typeof e === 'string' ? e : JSON.stringify(e))).join('；'), 'err')
            return
          }
          if (res && res.warning) props.notify(res.warning, 'warn')
          if (res && res.results_stale) props.notify('参数已修改，结果可能已过期', 'warn')
          if (kind === 'rebuild') {
            const rb = await post('/api/model/rebuild', { geometry: true, mesh: true })
            const ok = !rb || rb.ok !== false
            const failed = (rb && rb.failed_steps) || []
            if (!ok || failed.length) {
              props.notify('重建失败：' + (failed.length ? failed.map(String).join('；') : '后端返回 ok=false'), 'err')
              return
            }
            props.notify('已应用并重建 · ' + fmt(rb && rb.total_seconds, 2) + ' s')
          } else if (kind === 'resolve') {
            const study = (props.studyTags || [])[0]
            if (!study) {
              props.notify('已应用参数；但该模型没有研究，无法重新求解。', 'warn')
            } else {
              const r = await post('/api/jobs/solve', { study, mode: 'batch' })
              props.notify('已应用并开始求解：' + r.job.id)
            }
          } else {
            props.notify('已应用 ' + changed.length + ' 个参数')
          }
          setDraft({})
          setDeleted({})
          setNewName('')
          setNewExpr('')
          if (props.onChanged) props.onChanged()
        } catch (exc) {
          // COMSOL 的原始错误直接展示；draft 保留，方便修正后重试。
          props.notify(String(exc.message || exc), 'err')
        } finally { setBusyKind('') }
      }
      const dirtyCount = changed.length + pendingDelete.length + pendingCreate.length
      const actions = dirtyCount
        ? [
          h(Btn, { key: 'r', kind: 'ghost', size: 'sm', onClick: () => setDraft({}), disabled: !!busyKind }, '重置'),
          h(Btn, { key: 'a', kind: 'primary', size: 'sm', 'data-t': 'param-apply', onClick: () => applyAll('apply'), disabled: !!busyKind },
            busyKind === 'apply' ? '应用中…' : '应用 ' + dirtyCount),
        ]
        : null
      const footer = (kind, label, hintText) => h(Btn, {
        kind: 'ghost', size: 'sm', 'data-t': 'param-' + kind,
        onClick: () => applyAll(kind), disabled: !!busyKind,
      }, busyKind === kind ? '处理中…' : label)
      const body = () => {
        if (error) return h(InlineError, { onRetry: reload }, '参数不可用：' + error)
        if (loading && !data) return h(Hint, null, '正在读取全局参数…')
        if (!params.length) {
          return h(Empty, {
            icon: I.doc(),
            title: '暂无全局参数',
            body: '模型定义了全局参数后会显示在这里。可用 comsol_parameterize MCP 工具添加，然后刷新。',
            action: h(Btn, { kind: 'ghost', size: 'sm', icon: I.refresh(), onClick: reload }, '刷新'),
          })
        }
        return [
          h('div', { key: 'list', className: 'dc-params' }, params.map((p) => {
            const stage = STAGE[(p.usage && p.usage.stage) || '未知'] || STAGE.unknown
            const value = draft[p.name] !== undefined ? draft[p.name] : p.expression
            const isChanged = changed.indexOf(p.name) >= 0
            const isDeleted = !!deleted[p.name]
            const simple = parseSimpleExpr(value)
            const range = ranges[p.name] || (simple ? defaultRange(simple.value) : null)
            const sliderValue = simple ? Math.max(range ? range.min : 0, Math.min(range ? range.max : 1, simple.value)) : 0
            return h('div', { key: p.name, className: cx('dc-param', isChanged && 'changed') },
              h('div', { className: 'dc-param-h' },
                h('span', { className: 'dc-param-name', title: p.name + (p.description ? ' — ' + p.description : '') }, p.name),
                h(Pill, { tone: stage.tone, title: stage.hint + (p.usage ? ' · ' + JSON.stringify(p.usage) : '') }, stage.label),
                h(Btn, {
                  kind: 'quiet', size: 'sm', only: true,
                  label: isDeleted ? '撤销删除参数' : '删除参数',
                  title: isDeleted ? '撤销删除' : '删除该参数（应用后生效）',
                  'data-t': 'param-delete',
                  onClick: () => setDeleted(Object.assign({}, deleted, { [p.name]: !isDeleted })),
                }, I.close()),
                simple
                  ? h(Btn, {
                    kind: 'quiet', size: 'sm', 'data-t': 'param-range-toggle',
                    onClick: () => setRangeOpen(Object.assign({}, rangeOpen, { [p.name]: !rangeOpen[p.name] })),
                  }, rangeOpen[p.name] ? '收起范围' : '范围')
                  : null),
              simple
                ? h('div', { className: 'dc-param-r' },
                  h('input', {
                    type: 'range', className: 'dc-slider', 'data-t': 'param-slider',
                    min: range ? range.min : 0, max: range ? range.max : 1,
                    step: range ? range.step : 0.05, value: sliderValue,
                    'aria-label': p.name + ' 滑条',
                    disabled: isDeleted,
                    onChange: (e) => updateDraft(p.name, fmtParam(Number(e.target.value)) + (simple.unit || '')),
                    onInput: (e) => updateDraft(p.name, fmtParam(Number(e.target.value)) + (simple.unit || '')),
                  }),
                  h('input', {
                    className: 'dc-in mono dc-param-num', 'data-t': 'param-num',
                    value: simple.value, 'aria-label': p.name + ' 数值',
                    onChange: (e) => {
                      const v = e.target.value
                      updateDraft(p.name, v === '' ? '' : v + (simple.unit || ''))
                    },
                    onInput: (e) => {
                      const v = e.target.value
                      updateDraft(p.name, v === '' ? '' : v + (simple.unit || ''))
                    },
                  }),
                  h('span', { className: 'dc-param-unit' }, simple.unit || '—'))
                : h('input', {
                  className: 'dc-in mono', style: { width: '100%' }, 'data-t': 'param-text',
                  value, 'aria-label': p.name + ' 表达式',
                  title: p.value != null ? '计算结果：' + fmt(p.value) : '',
                  onChange: (e) => updateDraft(p.name, e.target.value),
                }),
              !simple
                ? h('div', { className: 'dc-param-note' },
                  '复合表达式：仅支持文本编辑（含运算、变量引用或函数时不做滑条）。')
                : null,
              simple && rangeOpen[p.name]
                ? h('div', { className: 'dc-param-range' },
                  h('span', { className: 'dc-lbl' }, '最小'),
                  h('input', {
                    className: 'dc-in mono', 'data-t': 'param-range-min', value: range ? range.min : '',
                    'aria-label': p.name + ' 最小', onChange: (e) => updateRange(p.name, { min: Number(e.target.value) }),
                  }),
                  h('span', { className: 'dc-lbl' }, '最大'),
                  h('input', {
                    className: 'dc-in mono', 'data-t': 'param-range-max', value: range ? range.max : '',
                    'aria-label': p.name + ' 最大', onChange: (e) => updateRange(p.name, { max: Number(e.target.value) }),
                  }),
                  h('span', { className: 'dc-lbl' }, '步长'),
                  h('input', {
                    className: 'dc-in mono', 'data-t': 'param-range-step', value: range ? range.step : '',
                    'aria-label': p.name + ' 步长', onChange: (e) => updateRange(p.name, { step: Number(e.target.value) }),
                  }),
                  h(Btn, {
                    kind: 'quiet', size: 'sm',
                    onClick: () => updateRange(p.name, defaultRange(simple.value)),
                  }, '默认'))
                : null)
          })),
          h('div', { key: 'create', className: 'dc-row', style: { marginTop: 9 } },
            h('span', { className: 'dc-lbl' }, '新增'),
            h('input', {
              className: 'dc-in mono', style: { width: 84 }, placeholder: '名称', value: newName,
              'data-t': 'param-new-name', 'aria-label': '新参数名称',
              onChange: (e) => { setNewName(e.target.value); setCreateError('') },
            }),
            h('input', {
              className: 'dc-in mono', style: { flex: '1 1 90px' }, placeholder: '表达式，如 2[mm]', value: newExpr,
              'data-t': 'param-new-expr', 'aria-label': '新参数表达式',
              onChange: (e) => { setNewExpr(e.target.value); setCreateError('') },
            }),
            newName.trim() && newExpr.trim()
              ? h('span', { className: 'dc-hint' }, '待创建')
              : null),
          createError ? h('div', { key: 'cerr', className: 'dc-hint', style: { color: 'var(--dc-err)' } }, createError) : null,
          dirtyCount
            ? h('div', { key: 'actions', className: 'dc-row', style: { marginTop: 9 } },
              footer('apply', '应用'),
              footer('rebuild', '应用并重建'),
              footer('resolve', '应用并求解'),
              pendingDelete.length ? h(Btn, { kind: 'quiet', size: 'sm', onClick: () => setDeleted({}) }, '撤销删除') : null,
              rebuildNeeded
                ? h('span', { className: 'dc-hint' }, '有参数影响几何/网格，建议重建')
                : null)
            : null,
          h(Hint, { key: 'hint', style: { marginTop: 7 } },
            '阶段由参数被引用的位置推断：', h('b', null, '重建'), ' 几何/网格 · ',
            h('b', null, '重解'), ' 物理场/研究 · ', h('b', null, '仅视图'), ' 仅结果。',
            '滑条范围按模型与参数记忆在本机。'),
        ]
      }
      return h(Sec, {
        title: '参数',
        meta: params.length + ' 项' + (changed.length ? ' · ' + changed.length + ' 项已改' : ''),
        actions,
      }, body())
    }
    function GeometrySec(props) {
      const { data, error, loading, reload } = useJson('/api/model/entities', [props.rev, props.modelName], !!props.modelName)
      const bbox = (data && data.bbox) || {}
      const axes = Object.keys(bbox)
      const counts = (data && data.counts) || {}
      const dirs = (data && data.directional_boundaries) || {}
      const dirNames = Object.keys(dirs)
      const body = () => {
        if (error) return h(InlineError, { onRetry: reload }, '几何不可用：' + error)
        if (loading && !data) return h(Hint, null, '正在读取几何…')
        if (!axes.length && !Object.keys(counts).length) {
          return h(Hint, null, '该模型尚未报告几何实体。可用 MCP 工具构建几何后刷新。')
        }
        return [
          axes.length ? h('table', { className: 'dc-tbl', key: 'bb' },
            h('colgroup', { key: 'g' }, h('col', { style: { width: 30 } }), h('col', null), h('col', null), h('col', null)),
            h('thead', { key: 'h' }, h('tr', null,
              h('th', null, ''), h('th', { className: 'numh' }, '最小'), h('th', { className: 'numh' }, '最大'),
              h('th', { className: 'numh' }, '跨度'))),
            h('tbody', { key: 'b' }, axes.map((axis) => {
              const pair = bbox[axis] || []
              const lo = pair[0]
              const hi = pair[1]
              return h('tr', { key: axis },
                h('td', { className: 'dc-mono' }, axis),
                h('td', { className: 'num' }, fmt(lo, 4)),
                h('td', { className: 'num' }, fmt(hi, 4)),
                h('td', { className: 'num', style: { color: 'var(--dc-t2)' } },
                  typeof lo === 'number' && typeof hi === 'number' ? fmt(Math.abs(hi - lo), 4) : '—'))
            }))) : null,
          Object.keys(counts).length ? h('div', { key: 'c', className: 'dc-row tight', style: { marginTop: 8 } },
            Object.keys(counts).map((k) => h('span', { key: k, className: 'dc-chip', title: k + ': ' + counts[k] },
              h('span', null, countLabel(k)), h('span', { className: 's' }, counts[k])))) : null,
          dirNames.length ? h('div', { key: 'd', className: 'dc-row tight', style: { marginTop: 8 } },
            dirNames.map((dir) => h('span', {
              key: dir, className: 'dc-chip',
              title: dir + ': ' + formatIds(dirs[dir], 24),
            }, h('span', null, dirLabel(dir)), formatIds(dirs[dir], 6)))) : null,
          h(Hint, { key: 'h', style: { marginTop: 8 } },
            '边界索引来自最终几何上的 COMSOL Box 选区。'),
        ]
      }
      return h(Sec, {
        title: '几何',
        meta: data ? ('dim ' + (data.dimension == null ? '—' : data.dimension) + (data.geometry ? ' · ' + data.geometry : '')) : '…',
        actions: h(Btn, { kind: 'quiet', size: 'sm', only: true, label: '刷新几何', title: '刷新几何', icon: I.refresh(), onClick: reload }),
      }, body())
    }

    function SolveSec(props) {
      const model = props.model
      const studies = ids(model.study_tags)
      const study = props.study && studies.indexOf(props.study) >= 0 ? props.study : (studies[0] || '')
      const mode = props.mode === 'inline' ? 'inline' : 'batch'
      const run = () => {
        if (!studies.length) return
        props.onRun(study || studies[0], mode)
      }
      if (!studies.length) {
        return h(Sec, { title: '研究', meta: '无研究标签' },
          h(Empty, {
            icon: I.play(),
            title: '模型中没有研究',
            body: '守护进程只能求解模型中已有的研究。可用 MCP 工具（comsol_python）创建后刷新。',
            action: h(Btn, { kind: 'ghost', size: 'sm', icon: I.refresh(), onClick: props.onRefresh }, '刷新'),
          }))
      }
      return h(Sec, { title: '研究', meta: mode === 'batch' ? '批处理 · 有进度可取消' : '内联 · 无进度' },
        h('div', { className: 'dc-row' },
          h('select', {
            className: 'dc-sel', value: study, style: { flex: '1 1 90px', minWidth: 0 },
            'aria-label': '研究', onChange: (e) => props.onStudy(e.target.value),
          }, studies.map((t) => {
            const title = (model.studies || [])[studies.indexOf(t)]
            return h('option', { key: t, value: t }, title ? t + ' · ' + title : t)
          })),
          h('div', { className: 'dc-seg', role: 'group', 'aria-label': '求解模式' },
            h('button', { type: 'button', 'aria-pressed': mode === 'batch' ? 'true' : 'false', onClick: () => props.onMode('batch') }, '批处理'),
            h('button', { type: 'button', 'aria-pressed': mode === 'inline' ? 'true' : 'false', onClick: () => props.onMode('inline') }, '内联')),
          h(Btn, { kind: 'primary', size: 'sm', onClick: run, disabled: props.running }, I.play(), '运行研究')),
        h(Hint, { style: { marginTop: 7 } },
          mode === 'batch'
            ? '批处理在独立进程中运行 COMSOL：有真实百分比与阶段、可取消，冷启动约 20 秒。会用求解结果替换当前工作模型。'
            : '内联在守护进程内求解：热模型更快，但没有进度、不可取消。需要观察求解过程时请用批处理。'))
    }

    function TreeSec(props) {
      const { data, error, loading, reload } = useJson('/api/model/tree?depth=6', [props.rev, props.modelName], !!props.modelName)
      const [filter, setFilter] = useState('')
      const [open, setOpen] = useState(null)
      const tree = data
      useEffect(() => {
        if (!tree || !tree.root) return
        const next = new Set()
        const first = ids(tree.root.children)
        for (let i = 0; i < first.length; i++) next.add('/' + (first[i].path || first[i].label))
        setOpen(next)
      }, [tree])
      // Tags and types sit directly after the label instead of being pushed to the
      // far edge: on a wide pane the row stays a readable tree line, not a table.
      useEffect(() => () => {}, [])
      const q = filter.trim().toLowerCase()
      const textOf = (node) => (String(node.label || '') + ' ' + String(node.tag || '') + ' ' + String(node.type || '')).toLowerCase()
      const matches = (node) => {
        if (!q) return true
        if (textOf(node).indexOf(q) >= 0) return true
        const kids = ids(node.children)
        for (let i = 0; i < kids.length; i++) if (matches(kids[i])) return true
        return false
      }
      const countMatches = (node) => {
        let n = q && textOf(node).indexOf(q) >= 0 ? 1 : 0
        const kids = ids(node.children)
        for (let i = 0; i < kids.length; i++) n += countMatches(kids[i])
        return n
      }
      const openSet = open || new Set()
      const toggle = (path) => {
        const next = new Set(openSet)
        if (next.has(path)) next.delete(path); else next.add(path)
        setOpen(next)
      }
      const rowFor = (node, depth, path, kids, isOpen) => h('div', {
        key: path, className: cx('dc-tnode', props.selected === path && 'sel'),
        style: { paddingLeft: 2 + depth * 10 },
        role: 'treeitem', tabIndex: 0, 'data-t': 'tree-node',
        'aria-selected': props.selected === path ? 'true' : 'false',
        title: '选中以查看/编辑节点属性',
        onClick: () => { if (path && props.onSelect) props.onSelect(path) },
        onKeyDown: (e) => {
          if ((e.key === 'Enter' || e.key === ' ') && path) { e.preventDefault(); if (props.onSelect) props.onSelect(path) }
        },
      },
        h('button', {
          type: 'button', className: 'dc-tchev', tabIndex: kids.length ? 0 : -1,
          disabled: !kids.length, 'aria-expanded': kids.length ? (isOpen ? 'true' : 'false') : undefined,
          'aria-label': (isOpen ? '折叠 ' : '展开 ') + (node.label || node.path || '节点'),
          onClick: () => toggle(path),
        }, kids.length ? I.chevron() : null),
        h('span', { className: 'dc-tlabel', title: (node.label || '') + (node.path ? '  /' + node.path : '') }, node.label || node.path || ''),
        node.tag ? h('span', { className: 'dc-ttag' }, node.tag) : null,
        node.type ? h('span', { className: 'dc-ttype' }, node.type) : null)
      const branchRows = (node, depth, path) => {
        if (!matches(node)) return []
        const kids = ids(node.children).filter(matches)
        const rowPath = depth === 0 ? '' : (node.path ? '/' + String(node.path).replace(/^\/+/, '') : path)
        const isOpen = q ? true : (openSet.has(rowPath) || depth === 0)
        // Backend node paths are absolute ("parameters/参数 1").  Concatenating
        // them onto the parent path duplicated the first segment and made the
        // node inspector request /parameters/parameters/... (a real bug).
        let out = [rowFor(node, depth, rowPath, kids, isOpen)]
        if (isOpen) {
          for (let i = 0; i < kids.length; i++) {
            out = out.concat(branchRows(kids[i], depth + 1, rowPath))
          }
        }
        return out
      }
      const hits = tree && tree.root && q ? countMatches(tree.root) : 0

      const body = () => {
        if (error) return h(InlineError, { onRetry: reload }, '模型树不可用：' + error)
        if (loading && !data) return h(Hint, null, '正在读取模型树…')
        if (!tree || !tree.root) return h(Hint, null, '该模型未报告模型树。')
        if (q && !hits) {
          return h(Empty, {
            icon: I.doc(),
            title: '没有匹配“' + filter.trim() + '”',
            body: '可尝试标签（std1、ht、mesh1）或节点类型（Study、Material）。',
            action: h(Btn, { kind: 'ghost', size: 'sm', onClick: () => setFilter('') }, '清除过滤'),
          })
        }
        return h('div', { className: 'dc-tree', role: 'tree', 'aria-label': 'COMSOL model tree' },
          branchRows(tree.root, 0, ''))
      }
      return h(Sec, {
        title: '模型树',
        meta: (data ? (data.nodes || 0) + ' 个节点' : '…') + (q ? ' · ' + hits + ' 匹配' + (hits === 1 ? '' : 's') : ''),
        actions: [
          h('input', {
            key: 'f', className: 'dc-in', style: { width: 96, height: 22 }, placeholder: '过滤…',
            'aria-label': '过滤模型树', value: filter,
            onChange: (e) => setFilter(e.target.value),
          }),
          h(Btn, {
            key: 'c', kind: 'quiet', size: 'sm', only: true, label: '全部折叠', title: '全部折叠',
            icon: I.expand(), onClick: () => setOpen(new Set()),
          }),
        ],
      }, body())
    }

    function StartPane(props) {
      const steps = [
        ['01', '模型', '新建或打开 .mph。参数、几何与模型树会显示在这里。'],
        ['02', '研究', '模型中已有的研究（std1、eig…）即为求解目标。'],
        ['03', '求解', '批处理任务会实时输出百分比、残差表与原始 COMSOL 日志。'],
        ['04', '结果', '渲染 PNG、采样 3D 场，并导出同一表达式的 CSV。'],
      ]
      return h('div', null,
        h(Sec, { title: '开始' },
          h(Empty, {
            icon: I.axes(),
            title: '未打开模型',
            body: '新建模型或打开已有的 .mph。MCP 工具也可以不经过侧栏构建模型——工作台会显示守护进程报告的状态。',
            action: h('div', { className: 'dc-row', style: { justifyContent: 'center', marginTop: 2 } },
              h(Btn, { kind: 'primary', icon: I.plus(), onClick: props.onNew }, '新建模型'),
              h(Btn, { kind: 'ghost', icon: I.folder(), onClick: props.onOpen }, '打开 .mph')),
          })),
        h(Sec, { title: '流程', meta: '工作台能做什么' },
          h('div', null, steps.map((s) => h('div', { key: s[0], className: 'dc-row', style: { alignItems: 'flex-start', padding: '5px 0', borderTop: s[0] === '01' ? 0 : '1px solid var(--dc-line)' } },
            h('span', { className: 'dc-mono', style: { fontSize: 10, color: 'var(--dc-t3)', paddingTop: 1, width: 18, flex: '0 0 auto' } }, s[0]),
            h('div', { style: { minWidth: 0 } },
              h('div', { style: { fontSize: 11.5, fontWeight: 600 } }, s[1]),
              h('div', { className: 'dc-hint' }, s[2])))))),
      )
    }

    const READONLY_PROPS = /^(isnew|locked|readonly|class|tag|type)$/i

    function nodePropKind(value) {
      if (typeof value === 'boolean') return 'bool'
      if (typeof value === 'number') return 'num'
      if (Array.isArray(value) || (value && typeof value === 'object')) return 'json'
      return 'str'
    }

    function NodeSec(props) {
      // Tree rows carry an absolute display path ("/parameters/参数 1"); the
      // daemon API expects the relative form without the leading slash.
      const path = String(props.path || '').replace(/^\/+/, '')
      const { data, error, loading, reload } = useJson(
        path ? '/api/model/node?path=' + encodeURIComponent(path) : '',
        [path, props.rev], !!path,
      )
      const [draft, setDraft] = useState({})
      const [busy, setBusy] = useState('')
      const node = data && !error ? data : null
      useEffect(() => { setDraft({}) }, [path, node && node.tag])
      const properties = (node && node.properties) || {}
      const keys = Object.keys(properties)
      const isReadonly = (k) => READONLY_PROPS.test(k)
      const changed = Object.keys(draft).filter((k) => {
        if (!(k in properties)) return false
        const a = properties[k]
        const b = draft[k]
        if (typeof b === 'string' && nodePropKind(a) !== 'str') return b !== '' && b !== JSON.stringify(a)
        return JSON.stringify(a) !== JSON.stringify(b)
      })
      const setValue = (k, value) => setDraft(Object.assign({}, draft, { [k]: value }))
      const applyProps = async () => {
        if (!changed.length || busy) return
        setBusy('apply')
        try {
          const values = {}
          changed.forEach((k) => { values[k] = draft[k] })
          const res = await post('/api/model/node/set', { path, values })
          const errors = (res && res.errors) || []
          if (errors.length) {
            props.notify('节点属性未完全应用：' + errors.map((e) => (typeof e === 'string' ? e : JSON.stringify(e))).join('；'), 'err')
          } else {
            props.notify('已应用 ' + changed.length + ' 个属性')
            setDraft({})
          }
          if (props.onChanged) props.onChanged()
        } catch (exc) {
          props.notify('应用失败：' + String(exc.message || exc), 'err')
        } finally { setBusy('') }
      }
      const runNode = async () => {
        if (busy) return
        setBusy('run')
        try {
          const res = await post('/api/model/node/run', { path })
          const errors = (res && res.errors) || []
          if (errors.length) props.notify('运行节点返回错误：' + errors.map(String).join('；'), 'err')
          else props.notify('已运行节点 ' + (node && (node.label || node.tag) || path))
          if (props.onChanged) props.onChanged()
        } catch (exc) {
          props.notify('运行失败：' + String(exc.message || exc), 'err')
        } finally { setBusy('') }
      }
      const body = () => {
        if (!path) return h(Hint, null, '在模型树中选中一个节点，即可查看并编辑其属性。')
        if (error) return h(InlineError, { onRetry: reload }, '节点不可用：' + error)
        if (loading && !node) return h(Hint, null, '正在读取节点属性…')
        if (!node) return h(Hint, null, '该节点没有返回属性。')
        return [
          h(KV, {
            key: 'kv',
            rows: [
              ['路径', h('span', { className: 'dc-mono', title: path }, path)],
              node.label ? ['名称', h('span', null, String(node.label))] : null,
              node.tag ? ['Tag', h('span', { className: 'dc-mono' }, String(node.tag))] : null,
              node.type ? ['类型', h('span', { className: 'dc-mono' }, String(node.type))] : null,
            ].filter(Boolean),
          }),
          (node.problems || []).length
            ? h('div', { key: 'p', className: 'dc-warnbox', style: { marginTop: 8, marginBottom: 0 } },
              h('span', { style: { flex: '0 0 auto' } }, I.alert()),
              h('span', null, (node.problems || []).map(String).join('；')))
            : null,
          keys.length
            ? h('div', { key: 'props', className: 'dc-node-prop', style: { marginTop: 9 } },
              keys.map((k) => {
                const value = draft[k] !== undefined ? draft[k] : properties[k]
                const kind = nodePropKind(properties[k])
                const ro = isReadonly(k)
                if (kind === 'bool') {
                  return [h('label', { key: k + 'l', title: k }, k),
                    h('input', {
                      key: k, type: 'checkbox', checked: !!value, disabled: ro, 'data-t': 'node-prop-' + k,
                      onChange: (e) => setValue(k, e.target.checked),
                    })]
                }
                if (kind === 'json') {
                  return [h('label', { key: k + 'l', title: k }, k),
                    h('textarea', {
                      key: k, value: typeof value === 'string' ? value : JSON.stringify(value),
                      disabled: ro, 'data-t': 'node-prop-' + k,
                      onChange: (e) => {
                        const raw = e.target.value
                        try { setValue(k, JSON.parse(raw)) } catch (err) { setValue(k, raw) }
                      },
                    })]
                }
                return [h('label', { key: k + 'l', title: k }, k),
                  h('input', {
                    key: k, className: 'dc-in mono', type: kind === 'num' ? 'number' : 'text',
                    value: value == null ? '' : String(value), disabled: ro,
                    'data-t': 'node-prop-' + k,
                    onChange: (e) => {
                      const raw = e.target.value
                      if (kind === 'num') setValue(k, raw === '' ? null : Number(raw))
                      else setValue(k, raw)
                    },
                  })]
              }))
            : h('div', { key: 'empty', className: 'dc-hint', style: { marginTop: 8 } },
              '该节点没有可编辑属性（部分容器节点只在会话中暴露几何/网格摘要）。'),
          h('div', { key: 'act', className: 'dc-row', style: { marginTop: 9 } },
            h(Btn, {
              kind: 'primary', size: 'sm', 'data-t': 'node-apply',
              onClick: applyProps, disabled: !changed.length || !!busy,
            }, busy === 'apply' ? '应用中…' : '应用属性'),
            h(Btn, { kind: 'ghost', size: 'sm', 'data-t': 'node-run', onClick: runNode, disabled: !!busy },
              busy === 'run' ? '运行中…' : '运行节点'),
            h(Btn, { kind: 'ghost', size: 'sm', 'data-t': 'node-refresh', icon: I.refresh(), onClick: reload }, '刷新'),
            changed.length ? h('span', { className: 'dc-hint' }, changed.length + ' 项已改') : null),
        ]
      }
      return h(Sec, {
        title: '节点属性',
        meta: node ? (node.type || node.tag || '') + ' · ' + keys.length + ' 项' : (path ? '…' : '未选中'),
      }, body())
    }

    function MeshSec(props) {
      const { data, error, loading, reload } = useJson('/api/mesh/stats', [props.rev, props.modelName], !!props.modelName)
      const [busy, setBusy] = useState('')
      const [msg, setMsg] = useState('')
      const build = async (background) => {
        setBusy(background ? 'bg' : 'inline')
        setMsg('')
        try {
          if (background) {
            const res = await post('/api/code/jobs', { kind: 'mesh' })
            setMsg('后台网格任务已提交：' + ((res && res.job && res.job.id) || '') + '，可在“任务”页查看进度')
            props.notify && props.notify('已提交后台网格任务')
          } else {
            const res = await post('/api/mesh/build', {})
            setMsg('网格已构建：' + fmtInt(res && res.stats && res.stats.elements) + ' 单元 · ' +
              fmt(res && res.seconds, 2) + ' s')
            props.notify && props.notify('网格已构建')
            if (reload) reload()
            props.onChanged && props.onChanged()
          }
        } catch (exc) {
          setMsg(String(exc.message || exc))
          props.notify && props.notify(String(exc.message || exc), 'err')
        } finally { setBusy('') }
      }
      const stats = data && data.stats ? data.stats : data
      const has = !!(stats && (stats.elements || stats.vertices))
      const body = () => {
        if (loading && !data) return h(Hint, null, '正在读取网格…')
        if (!data) {
          return h('div', null,
            h(Hint, null, error ? '尚未构建网格，或网格不可用。' : '该模型还没有网格。'),
            h('div', { className: 'dc-row', style: { marginTop: 7 } },
              h(Btn, { kind: 'primary', size: 'sm', 'data-t': 'mesh-build', onClick: () => build(false), disabled: !!busy }, busy === 'inline' ? '构建中…' : '构建网格'),
              h(Btn, { kind: 'ghost', size: 'sm', 'data-t': 'mesh-build-bg', onClick: () => build(true), disabled: !!busy }, busy === 'bg' ? '提交中…' : '后台构建'),
              h(Btn, { kind: 'ghost', size: 'sm', only: true, label: '刷新网格', icon: I.refresh(), onClick: reload })))
        }
        return h('div', null,
          h('div', { className: 'dc-stats', 'data-t': 'mesh-stats' },
            [['单元', fmtInt(stats.elements), ''],
             ['顶点', fmtInt(stats.vertices), ''],
             ['最小质量', stats.min_quality == null ? '—' : fmt(stats.min_quality, 4), ''],
             ['平均质量', stats.mean_quality == null ? '—' : fmt(stats.mean_quality, 4), '']]
              .map(([label, value], i) => h('div', { key: i, className: 'dc-stat' },
                h('div', { className: 'dc-stat-l' }, label),
                h('div', { className: 'dc-stat-v mono' }, value)))),
          stats.element_types ? h(Hint, { style: { marginTop: 6 } },
            '单元类型：' + Object.keys(stats.element_types).map((k) => k + ' ' + fmtInt(stats.element_types[k])).join(' · ')) : null,
          h('div', { className: 'dc-row', style: { marginTop: 7 } },
            h(Btn, { kind: 'primary', size: 'sm', 'data-t': 'mesh-build', onClick: () => build(false), disabled: !!busy }, busy === 'inline' ? '构建中…' : '重新构建'),
            h(Btn, { kind: 'ghost', size: 'sm', 'data-t': 'mesh-build-bg', onClick: () => build(true), disabled: !!busy }, busy === 'bg' ? '提交中…' : '后台构建'),
            h(Btn, { kind: 'ghost', size: 'sm', only: true, label: '刷新网格', icon: I.refresh(), onClick: reload })),
          msg ? h(Hint, { style: { marginTop: 6 } }, msg) : null)
      }
      return h(Sec, {
        title: '网格',
        meta: has ? ('mesh ' + (stats.mesh || '') + ' · ' + (stats.elements ? fmtInt(stats.elements) + ' 单元' : '') ) : '未构建',
      }, body())
    }

    function ModelPane(props) {
      const state = props.state
      const model = (state && state.model) || {}
      const [nodePath, setNodePath] = useState(null)
      if (!model.open) {
        return h(StartPane, {
          onNew: props.onNew, onOpen: props.onOpen,
        })
      }
      return h('div', { className: 'dc-model' },
        h('div', { className: 'dc-col' },
          h(ModelSec, { model, notify: props.notify }),
          h(ParamsSec, { rev: props.rev, modelName: model.name, onChanged: props.onChanged, notify: props.notify, studyTags: model.study_tags || [] })),
        h('div', { className: 'dc-col' },
          h(GeometrySec, { rev: props.rev, modelName: model.name }),
          h(MeshSec, { rev: props.rev, modelName: model.name, onChanged: props.onChanged, notify: props.notify }),
          h(SolveSec, {
            model, running: props.running, onRun: props.onRun, onRefresh: props.onChanged,
            study: props.solveStudy, mode: props.solveMode,
            onStudy: props.onSolveStudy, onMode: props.onSolveMode,
          })),
        h('div', { className: 'dc-col dc-model-tree' },
          h(TreeSec, {
            rev: props.rev, modelName: model.name,
            selected: nodePath, onSelect: setNodePath,
          }),
          nodePath != null
            ? h(NodeSec, {
              path: nodePath || '/', rev: props.rev, notify: props.notify,
              onChanged: props.onChanged,
            })
            : null))
    }

    // -------------------------------------------------------------- jobs tab
    const jobsSorted = (jobs) => (jobs || []).slice().sort((a, b) => (b.created || 0) - (a.created || 0))

    function LogBlock(props) {
      const ref = useRef(null)
      const stick = useRef(true)
      const lines = props.lines || []
      useEffect(() => {
        const el = ref.current
        if (!el) return
        if (stick.current) el.scrollTop = el.scrollHeight
      }, [lines.length])
      return h('div', {
        className: 'dc-log', ref,
        onScroll: (e) => {
          const el = e.currentTarget
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 28
        },
        role: 'log', 'aria-label': props.label || 'COMSOL 日志尾部',
      }, lines.length
        ? lines.map((line, i) => {
          const text = String(line)
          const bad = /(^|\W)(error|failed|exception|traceback|aborted)(\W|$)/i.test(text)
          const warn = /(^|\W)(warning|warn|stalled)(\W|$)/i.test(text)
          return h('div', { key: i, className: cx('dc-log-line', bad && 'e', !bad && warn && 'w') }, text || ' ')
        })
        : h('div', { className: 'dc-log-line', style: { color: 'var(--dc-t3)' } }, props.emptyText || '等待日志…'))
    }

    function IterTable(props) {
      const rows = props.rows || []
      const stationary = props.stationary
      const shown = rows.slice(-40)
      const heads = stationary
        ? [['iter', 'num'], ['SolEst', 'numh', 1], ['#Res', 'numh'], ['LinErr', 'numh'], ['LinRes', 'numh', 1], ['step', 'numh']]
        : [['瞬态', 'numh'], ['step', 'numh'], ['Res', 'numh'], ['Jac', 'numh', 1], ['LinErr', 'numh']]
      return h('div', null,
        h('div', { className: 'dc-row', style: { justifyContent: 'space-between', marginBottom: 4 } },
          h('span', { className: 'dc-lbl' }, '求解器迭代'),
          h('span', { className: 'dc-hint' }, (rows.length > shown.length ? 'last ' + shown.length + ' of ' : '') + rows.length + ' 行')),
        h('div', { className: 'dc-tblwrap' },
          h('table', { className: 'dc-tbl iter' },
            h('thead', null, h('tr', null, heads.map((hd) => h('th', { key: hd[0], className: cx(hd[1], hd[2] && 'opt') }, hd[0])))),
            h('tbody', null, shown.map((r, i) => h('tr', { key: i },
              stationary
                ? [r.iter, r.soloest, r.res, r.linerr, r.linres, r.stepsize].map((v, j) => h('td', { key: j, className: cx('num', heads[j][2] && 'opt') }, fmt(v)))
                : [r.t, r.stepsize, r.res, r.jac, r.linerr].map((v, j) => h('td', { key: j, className: cx('num', heads[j][2] && 'opt') }, fmt(v)))))))))
    }

    function SweepTable(props) {
      const result = props.result || {}
      const sweep = result.sweep_result || {}
      const cases = sweep.cases || []
      if (!cases.length) return null
      return h('div', { style: { marginTop: 10 } },
        h('div', { className: 'dc-lbl', style: { marginBottom: 4 } },
          '参数扫描 · ' + (sweep.param || '—') + ' · ' + (sweep.expr || '—')),
        h('div', { className: 'dc-tblwrap', style: { maxHeight: 190 } },
          h('table', { className: 'dc-tbl' },
            h('colgroup', null, [0, 1, 2, 3, 4].map((i) => h('col', { key: i }))),
            h('thead', null, h('tr', null, ['case', 'value', '最小', '最大', '平均'].map((c, i) => h('th', { key: c, className: i ? 'numh' : '' }, c)))),
            h('tbody', null, cases.map((c) => h('tr', { key: c.case },
              h('td', { className: 'mono' }, fmtInt(c.case)),
              h('td', { className: 'num' }, fmt(c.parameter_value, 4)),
              h('td', { className: 'num' }, c.stats ? fmt(c.stats.min) : '—'),
              h('td', { className: 'num' }, c.stats ? fmt(c.stats.max) : '—'),
              h('td', { className: 'num' }, c.stats ? fmt(c.stats.mean) : '—')))))),
        h(Hint, { style: { marginTop: 6 } },
          '参数扫描会逐个求解各工况，结束后恢复扫描前的模型；表中为全部工况的结果。'))
    }

    function JobDetailHead(props) {
      const job = props.job
      const status = statusOf(job)
      return h('div', { className: 'dc-sec-h' },
        h('span', { className: 'dc-sec-t' }, '任务'),
        h('span', { className: 'dc-sec-meta dc-mono', title: job.id }, job.id),
        h('div', { className: 'dc-sec-act' },
          h(Pill, { tone: status.tone }, status.label),
          job.status === 'failed'
            ? h(Btn, { kind: 'ghost', size: 'sm', onClick: () => props.onRetry(job.id) }, '重试')
            : null,
          isRunning(job)
            ? h(Btn, { kind: 'danger', size: 'sm', onClick: () => props.onCancel(job) }, '取消')
            : null,
          h(Btn, { kind: 'quiet', size: 'sm', only: true, label: '复制任务 ID', title: '复制任务 ID', icon: I.copy(),
            onClick: () => copyText(job.id, props.notify) })))
    }

    function JobDetail(props) {
      const job = props.job
      if (!job) {
        return h(Sec, { title: '任务详情', meta: '未选择' },
          h(Empty, {
            icon: I.wave(),
            title: '未选择任务',
            body: '运行研究后，这里会显示进度、迭代、残差与 COMSOL 日志。',
            action: h(Btn, { kind: 'primary', size: 'sm', icon: I.play(), onClick: props.onSolve, disabled: props.running }, '立即求解'),
          }))
      }
      const status = statusOf(job)
      const result = job.result || {}
      const timing = result.timing || {}
      const rows = job.series || []
      const solverRows = rows.filter((r) => r && (r.kind === 'stationary' || r.kind === 'transient'))
      const stationary = solverRows.some((r) => r && r.iter != null)
      const running = isRunning(job)
      const log = job.log_tail || []
      return h('div', null,
        h('section', { className: 'dc-sec' },
          h(JobDetailHead, { job, onCancel: props.onCancel, onRetry: props.onRetry, notify: props.notify }),
          h('div', { className: 'dc-sec-b' },
            h('div', { className: 'dc-row', style: { justifyContent: 'space-between', marginBottom: 6 } },
              h('span', { className: 'dc-row tight', style: { minWidth: 0 } },
                h('span', { className: 'dc-lbl' }, (job.mode || 'batch')),
                job.study ? h('span', { className: 'dc-mono', style: { fontSize: 10.5, color: 'var(--dc-t2)' } }, job.study) : null,
                h('span', { className: 'dc-hint' }, job.phase || status.label)),
              h('span', { className: 'dc-mono', style: { fontSize: 12, color: 'var(--dc-t1)' } }, progressText(job))),
            h(ProgressMeter, { job, label: '任务进度', className: 'dc-meter--detail' }),
            h('div', { style: { marginTop: running ? 9 : 2 } },
              h(Stats, {
                four: true,
                items: [
                  ['耗时', secs(job.elapsed), '总耗时'],
                  ['COMSOL', secs(timing.comsol_total_s != null ? timing.comsol_total_s : result.total_seconds), 'COMSOL 总耗时'],
                  ['solve', secs(timing.solve_s != null ? timing.solve_s : result.solve_seconds), '求解耗时'],
                  ['load', secs(timing.load_s != null ? timing.load_s : result.load_seconds), '模型加载耗时'],
                ],
              })),
            (function () {
              const artRows = []
              if (result.output_mb != null || job.output_path) {
                artRows.push(['输出', h('span', { className: 'dc-mono', title: job.output_path || '' },
                  (job.output_path ? basename(job.output_path) : '—') + (result.output_mb != null ? ' · ' + fmt(result.output_mb, 1) + ' MB' : ''))])
              }
              if (job.backup_path) artRows.push(['备份', h('span', { className: 'dc-mono', title: job.backup_path }, basename(job.backup_path))])
              if (job.model_name) artRows.push(['模型', h('span', { className: 'dc-mono' }, job.model_name)])
              if (job.study) artRows.push(['研究', h('span', { className: 'dc-mono' }, job.study)])
              return artRows.length ? h('div', { style: { marginTop: 8 } }, h(KV, { rows: artRows })) : null
            })(),
            job.stalled ? h('div', { className: 'dc-warnbox', style: { marginTop: 9, marginBottom: 0 } },
              h('span', { style: { flex: '0 0 auto' } }, I.alert()),
              h('span', null, 'No new output for a while — the solver may be in a long linear step, or the batch process died. Cancel and retry if it stays like this.')) : null,
            job.cancel_requested && running ? h(Hint, { style: { marginTop: 6, color: 'var(--dc-warn)' } }, '已请求取消 — 正在等待批处理停止。') : null,
            job.error ? h('div', { style: { marginTop: 9 } },
              h('div', { className: 'dc-row', style: { justifyContent: 'space-between', marginBottom: 4 } },
                h('span', { className: 'dc-lbl', style: { color: 'var(--dc-err)' } }, '任务错误'),
                h(Btn, { kind: 'quiet', size: 'sm', only: true, label: '复制错误', title: '复制错误', icon: I.copy(),
                  onClick: () => copyText(String(job.error), props.notify) })),
              h('pre', { className: 'dc-pre' }, String(job.error).slice(0, 3000)),
              h(Hint, { style: { marginTop: 5 } }, 'Retry re-runs the same study and mode. If it fails the same way, open the COMSOL log below for the underlying message.')) : null,
            solverRows.length
              ? h('div', { style: { marginTop: 10 } },
                h(IterTable, { rows: solverRows, stationary }),
                solverRows.length > 1
                  ? h('div', { style: { marginTop: 8 } }, h(ResidualChart, { series: solverRows }))
                  : h(Hint, { style: { marginTop: 6 } }, '仅报告 1 次迭代——收敛曲线至少需要两次。'))
              : h(Hint, { style: { marginTop: 9 } },
                running ? '等待首次求解器迭代…' : 'This run reported no solver iteration rows (sweep/eigen batches often only report a summary).'),
            h(SweepTable, { result })),
        ),
        h(Sec, {
          title: 'COMSOL 日志',
          meta: log.length + ' lines',
          actions: [
            h(Btn, { key: 'c', kind: 'quiet', size: 'sm', only: true, label: '复制日志', title: '复制日志', icon: I.copy(),
              onClick: () => copyText(log.join('\n'), props.notify), disabled: !log.length }),
          ],
        },
          h(LogBlock, { lines: log.slice(-200), emptyText: '等待日志…', label: 'COMSOL 日志尾部' })))
    }

    function JobRow(props) {
      const job = props.job
      const status = statusOf(job)
      return h('button', {
        type: 'button', className: cx('dc-job', status.rail ? 'dc-job--' + status.rail : ''),
        'aria-current': props.selected ? 'true' : undefined,
        onClick: props.onSelect,
        title: job.id + ' · ' + (job.phase || status.label),
      },
        h('span', { className: 'dc-job-rail' }),
        h('div', { className: 'dc-job-main' },
          h('div', { className: 'dc-job-id' }, job.id,
            h(Pill, { tone: status.tone }, status.label),
            h('span', { className: 'dc-hint', style: { fontSize: 10, marginLeft: 'auto' } }, job.mode === 'inline' ? 'inline' : 'batch')),
          h('div', { className: 'dc-job-sub' },
            h('span', null, job.phase || '—'),
            h('span', null, '·'),
            h('span', null, secs(job.elapsed)),
            h('span', null, '·'),
            h('span', null, ago(job.created)))),
        h('div', { className: 'dc-job-r' },
          h('span', { className: 'dc-job-pct' }, progressText(job))))
    }

    function JobsPane(props) {
      const state = props.state
      const jobs = jobsSorted(state && state.jobs)
      const active = (state && state.active_job) || null
      const [showAll, setShowAll] = useState(false)
      const chosen = props.selection || (active && active.id) || (jobs[0] && jobs[0].id) || null
      const liveJob = active && active.id === chosen ? active : null
      // While a job runs, the polled /api/state object changes every ~900 ms;
      // fold those fields into the fetch key so detail + log keep following it.
      const pulse = liveJob
        ? [liveJob.phase, liveJob.percent, liveJob.log_lines, liveJob.series_points, Math.round(liveJob.elapsed || 0)].join('|')
        : ''
      const detail = useJson('/api/jobs/' + chosen, [chosen, props.rev, pulse], !!chosen)
      const fresh = detail.data && detail.data.id === chosen ? detail.data : null
      const job = fresh || (chosen && jobs.filter((x) => x.id === chosen)[0]) || liveJob
      const limit = showAll ? jobs.length : 6
      const list = jobs.length
        ? h('div', { className: 'dc-joblist' },
          jobs.slice(0, limit).map((j) => h(JobRow, {
            key: j.id, job: j, selected: j.id === chosen,
            onSelect: () => props.onSelect(j.id),
          })),
          jobs.length > 6 ? h('div', { style: { padding: '6px 12px 8px' } },
            h(Btn, { kind: 'quiet', size: 'sm', onClick: () => setShowAll(!showAll) },
              showAll ? '只看最新 6 条' : '显示全部 ' + jobs.length)) : null)
        : h(Empty, {
          icon: I.wave(),
          title: '暂无任务',
          body: 'Press Solve (or Run study on the Model tab) to start a batch job. Progress, iterations and the COMSOL log stream in here.',
          action: h(Btn, { kind: 'primary', size: 'sm', icon: I.play(), onClick: props.onSolve }, '立即求解'),
        })
      const running = jobs.filter(isRunning).length
      return h('div', { className: 'dc-split jobs' },
        h('div', { className: 'dc-col' },
          h(Sec, {
            title: '任务',
            meta: jobs.length + ' 项' + (running ? ' · ' + running + ' running' : ''),
            flush: true,
          }, list)),
        h('div', { className: 'dc-col' },
          detail.error
            ? h(Sec, { title: '任务详情' }, h(InlineError, { onRetry: detail.reload }, 'Could not read this job: ' + detail.error))
            : h(JobDetail, {
              job, running: !!(state && state.busy),
              onCancel: props.onCancel, onRetry: props.onRetry, onSolve: props.onSolve, notify: props.notify,
            })))
    }

    // ----------------------------------------------------------- results tab
    function ResultsPane(props) {
      const state = props.state
      const model = (state && state.model) || {}
      const datasets = ids(model.dataset_info).filter((d) => d && d.tag)
      const vars = useJson('/api/results/variables', [props.rev, model.name], !!model.open)
      const variables = (vars.data && vars.data.expressions) || []
      const [expr, setExpr] = useState('T')
      const [datasetTag, setDatasetTag] = useState(null)
      const [timeIndex, setTimeIndex] = useState(null)
      const [image, setImage] = useState(null)
      const [imageError, setImageError] = useState(false)
      const [field, setField] = useState(null)
      const [stats, setStats] = useState(null)
      const [statsFor, setStatsFor] = useState('')
      const [rangeMin, setRangeMin] = useState('')
      const [rangeMax, setRangeMax] = useState('')
      const [busy, setBusy] = useState('')
      const [actionError, setActionError] = useState('')
      const meshCache = useRef(new Map())
      const [mesh, setMesh] = useState(null)
      const [meshUnavailable, setMeshUnavailable] = useState(false)
      const notify = props.notify
      const resultRev = (state && (state.result_rev != null ? state.result_rev
        : (state.model && state.model.result_rev))) || (model && model.last_solved) || null
      const stale = !!(state && (state.results_stale || (state.model && state.model.results_stale)))
      const staleReason = (state && (state.stale_reason || (state.model && state.model.stale_reason))) || ''
      const withRev = (payload) => {
        if (resultRev != null) payload.result_rev = resultRev
        return payload
      }
      const revFresh = (res) => {
        if (!res || res.result_rev == null || resultRev == null) return true
        return String(res.result_rev) === String(resultRev)
      }

      useEffect(() => {
        const preferred = (model.result_dataset && model.result_dataset.tag) || (datasets[0] && datasets[0].tag) || null
        setDatasetTag(datasets.length > 1 ? preferred : null)
      }, [model.name, model.last_solved, datasets.map((d) => d.tag).join(',')])

      useEffect(() => {
        if (!variables.length) return
        setExpr((current) => {
          if (variables.some((v) => v.expr === current)) return current
          if (variables.some((v) => v.expr === 'T')) return 'T'
          if (variables.some((v) => v.expr === 'solid.mises')) return 'solid.mises'
          return variables[0].expr
        })
      }, [vars.data && vars.data.expressions && vars.data.expressions.length, model.name])

      useEffect(() => {
        if (!model.open) return undefined
        let alive = true
        const key = [model.name, expr, datasetTag || '', model.last_solved || ''].join('|')
        if (meshCache.current.has(key)) {
          const hit = meshCache.current.get(key)
          setMesh(hit)
          setMeshUnavailable(hit === null)
          return undefined
        }
        const payload = withRev({ expr })
        if (datasetTag) payload.dataset = datasetTag
        post('/api/results/mesh', payload).then((data) => {
          if (!alive) return
          const ok = data && Array.isArray(data.vertices) && data.vertices.length &&
            Array.isArray(data.triangles) && data.triangles.length
          const value = ok ? data : null
          meshCache.current.set(key, value)
          setMesh(value)
          setMeshUnavailable(!ok)
        }).catch(() => {
          if (!alive) return
          meshCache.current.set(key, null)
          setMesh(null)
          setMeshUnavailable(true)
        })
        return () => { alive = false }
      }, [model.open, model.name, expr, datasetTag, model.last_solved])

      const selectedDataset = datasets.filter((d) => d.tag === datasetTag)[0] || null
      const datasetTimes = selectedDataset && ids(selectedDataset.times).length ? ids(selectedDataset.times) : ids(model.times)
      const times = datasetTimes
      const eigen = !!(selectedDataset && selectedDataset.kind === 'eigen')
      const distinctTimes = new Set(times.map((t) => Number(t).toFixed(6))).size
      const showSlider = !eigen && times.length > 1 && distinctTimes > 1

      useEffect(() => {
        setTimeIndex(times.length > 1 && distinctTimes > 1 ? times.length - 1 : null)
      }, [datasetTag, times.length, distinctTimes, model.name, model.last_solved])

      const timeIdx = timeIndex === null ? (times.length > 1 ? times.length - 1 : null) : timeIndex
      const timeValue = timeIdx == null ? null : times[timeIdx]

      const applyRange = (payload) => {
        if (rangeMin === '' || rangeMax === '') return payload
        const lo = Number(rangeMin)
        const hi = Number(rangeMax)
        if (isFinite(lo) && isFinite(hi) && hi > lo) payload.fixed_range = [lo, hi]
        return payload
      }

      const renderImage = async () => {
        if (busy) return
        setBusy('image')
        setActionError('')
        try {
          const payload = withRev(applyRange({ expr, width: 1100, height: 700 }))
          if (timeIdx != null) payload.time_index = timeIdx
          if (datasetTag) payload.dataset = datasetTag
          const res = await post('/api/results/image', payload)
          if (!revFresh(res)) { notify('响应与当前结果版本不一致，已丢弃；请重新求解。', 'warn'); return }
          setImageError(false)
          setImage({
            url: API + '/api/results/file?name=' + encodeURIComponent(basename(res.path)),
            expr,
            usedTime: res.used_time == null ? null : res.used_time,
            title: res.title || '',
          })
          if (res.stats) { setStats(res.stats); setStatsFor(expr + (datasetTag ? ' · ' + datasetTag : '')) }
          if (res.color_range_clipped) {
            notify('Colour range clips the data; the daemon suggests ' + JSON.stringify(res.suggested_range), 'warn')
          }
        } catch (exc) {
          setActionError(String(exc.message || exc))
          notify(String(exc.message || exc), 'err')
        } finally { setBusy('') }
      }

      const loadField = async () => {
        if (busy) return
        setBusy('field')
        setActionError('')
        try {
          clearFrames()
          const payload = withRev({ expr, max_points: 12000 })
          if (timeIdx != null) payload.time_index = timeIdx
          if (datasetTag) payload.dataset = datasetTag
          const res = await post('/api/results/field', payload)
          if (!revFresh(res)) { notify('响应与当前结果版本不一致，已丢弃；请重新求解。', 'warn'); return }
          setField(res)
          if (res.stats) { setStats(res.stats); setStatsFor(expr + (datasetTag ? ' · ' + datasetTag : '')) }
        } catch (exc) {
          setActionError(String(exc.message || exc))
          notify(String(exc.message || exc), 'err')
        } finally { setBusy('') }
      }

      const openMultiView = async () => {
        if (!field) {
          await loadField()
          setTimeout(() => setMultiToken((n) => n + 1), 80)
        } else {
          setMultiToken((n) => n + 1)
        }
      }

      // ---- transient frames ------------------------------------------------
      const frameCache = useRef(new Map())
      const frameSeq = useRef(0)
      const [frameBusy, setFrameBusy] = useState(false)
      const [multiToken, setMultiToken] = useState(0)
      const fieldKey = expr + '|' + (datasetTag || '')

      const fetchFrame = async (idx, silent) => {
        const key = fieldKey + '|' + idx
        const cached = frameCache.current.get(key)
        if (cached) return cached
        const payload = withRev({ expr, max_points: 6000 })
        if (idx != null) payload.time_index = idx
        if (datasetTag) payload.dataset = datasetTag
        const res = await post('/api/results/field', payload)
        if (!revFresh(res)) throw new Error('结果版本已变化，丢弃该帧')
        frameCache.current.set(key, res)
        return res
      }
      const requestFrame = async (idx) => {
        const seq = ++frameSeq.current
        setFrameBusy(true)
        try {
          const res = await fetchFrame(idx)
          if (seq !== frameSeq.current) return
          setField(res)
          setTimeIndex(idx)
          if (res.stats) setStats(res.stats)
          const next = idx + 1
          if (times.length > 1 && next < times.length && !frameCache.current.has(fieldKey + '|' + next)) {
            fetchFrame(next).catch(() => {})
          }
        } catch (exc) {
          notify(String(exc.message || exc), 'err')
        } finally {
          if (seq === frameSeq.current) setFrameBusy(false)
        }
      }
      const clearFrames = () => { frameCache.current.clear() }

      const exportCsv = async () => {
        if (busy) return
        setBusy('csv')
        setActionError('')
        try {
          const payload = { exprs: [expr] }
          if (timeIdx != null) payload.time_index = timeIdx
          if (datasetTag) payload.dataset = datasetTag
          const res = await post('/api/results/table', payload)
          const lines = [res.columns].concat(res.rows || [])
          const blob = new Blob([lines.map((r) => r.join(',')).join('\n')], { type: 'text/csv' })
          const url = URL.createObjectURL(blob)
          const a = document.createElement('a')
          a.href = url
          a.download = 'comsol_' + expr.replace(/[^\w.-]+/g, '_') + '.csv'
          a.click()
          setTimeout(() => URL.revokeObjectURL(url), 2000)
          notify('已导出 CSV · ' + fmtInt(res.count) + ' 行')
        } catch (exc) {
          setActionError(String(exc.message || exc))
          notify(String(exc.message || exc), 'err')
        } finally { setBusy('') }
      }

      // Hooks must run before the empty-state early returns below.  Memoising the
      // geometries also keeps FieldPanel's listener effect from being re-created
      // on every polling refresh (which used to interrupt an in-progress drag).
      const fieldGeom = useMemo(() => fieldGeometry(field), [field])
      const meshGeom = useMemo(() => meshGeometry(mesh, field), [mesh, field])

      if (!model.open) {
        return h(Sec, { title: '结果' },
          h(Empty, { icon: I.box(), title: '未打开模型', body: 'Open a model to read its datasets, then render field plots and export tables.' }))
      }
      if (!model.has_results) {
        return h(Sec, { title: '结果', meta: 'no solution yet' },
          h(Empty, {
            icon: I.box(),
            title: '尚无求解结果',
            body: 'Solve the model first; images, 3D fields and CSV tables read from the solution datasets that the solve produces.',
            action: h(Btn, { kind: 'primary', size: 'sm', icon: I.play(), onClick: props.onSolve, disabled: props.running }, '立即求解'),
          }))
      }

      const datasetLabel = selectedDataset
        ? (selectedDataset.tag + ' · ' + kindOf(selectedDataset).label + (selectedDataset.inner ? ' · ' + selectedDataset.inner + ' 步' : ''))
        : (model.result_dataset ? model.result_dataset.tag : 'preferred')

      const querySec = h(Sec, {
        title: '场与绘图',
        meta: (selectedDataset ? kindOf(selectedDataset).label : '默认数据集') +
          (eigen
            ? ' · ' + ((selectedDataset && selectedDataset.inner) || times.length) + ' 阶模态'
            : (times.length > 1 ? ' · ' + times.length + ' 步' : '')),
      },
        h('div', { className: 'dc-row' },
          h('span', { className: 'dc-lbl' }, '表达式'),
          h('input', {
            className: 'dc-in mono', style: { flex: '1 1 90px' }, value: expr,
            'aria-label': '要绘图的表达式',
            onChange: (e) => setExpr(e.target.value),
            onKeyDown: (e) => { if (e.key === 'Enter') renderImage() },
          }),
          h(Btn, {
            kind: 'quiet', size: 'sm', only: true, label: '刷新表达式列表',
            title: '刷新可用表达式', icon: I.refresh(),
            onClick: vars.reload,
          })),
        variables.length
          ? h('div', { className: 'dc-row tight', style: { marginTop: 6 } },
            variables.slice(0, 10).map((v) => h('button', {
              key: v.expr, type: 'button', className: 'dc-chip',
              'aria-pressed': v.expr === expr ? 'true' : 'false',
              title: v.expr + (v.sample != null ? ' · sample ' + fmt(v.sample) : ''),
              onClick: () => setExpr(v.expr),
            }, v.expr, v.sample != null ? h('span', { className: 's' }, fmt(v.sample)) : null)))
          : h(Hint, { style: { marginTop: 6 } },
            vars.error ? '表达式列表不可用：' + vars.error
              : (vars.loading ? '正在读取表达式…' : '该模型未报告可用表达式；也可以直接手输。')),

        datasets.length > 1
          ? h('div', { className: 'dc-row', style: { marginTop: 9 } },
            h('span', { className: 'dc-lbl' }, '解数据集'),
            h('select', {
              className: 'dc-sel mono', style: { flex: '1 1 120px', minWidth: 0 },
              value: datasetTag || '', 'aria-label': '解数据集',
              onChange: (e) => setDatasetTag(e.target.value || null),
            }, datasets.map((d) => h('option', { key: d.tag, value: d.tag },
              d.tag + ' · ' + kindOf(d).label + (d.inner ? ' · ' + d.inner + (d.kind === 'eigen' ? ' 阶模态' : (d.inner === 1 ? ' 步' : ' 步')) : '')))),
            h(Pill, { tone: selectedDataset ? kindOf(selectedDataset).tone : 'quiet' }, selectedDataset ? kindOf(selectedDataset).label : '?'))
          : null,

        eigen
          ? h('div', { className: 'dc-note', style: { marginTop: 9 } },
            h(Hint, null,
              '模态解：', h('b', null, (selectedDataset.inner || times.length) + ' 阶模态'),
              '。本视图聚合各阶模态——守护进程在此无法选择单阶模态。逐阶频率请用 ',
              h('code', { style: { fontFamily: 'var(--dc-mono)', color: 'var(--dc-t2)' } }, 'comsol_eval(["freq"], dataset=...)'),
              '。'))
          : null,

        showSlider
          ? h('div', { style: { marginTop: 9 } },
            h('div', { className: 'dc-row', style: { justifyContent: 'space-between' } },
              h('span', { className: 'dc-lbl' }, eigen ? '模态' : '时间'),
              h('span', { className: 'dc-mono', style: { fontSize: 11 } }, fmt(timeValue, 3) + ' s')),
            h('input', {
              type: 'range', className: 'dc-slider', min: 0, max: Math.max(0, times.length - 1),
              value: timeIdx == null ? times.length - 1 : timeIdx,
              'aria-label': '时间步', onChange: (e) => setTimeIndex(Number(e.target.value)),
            }),
            h('div', { className: 'dc-scale' }),
            h('div', { className: 'dc-scale-lbl' },
              h('span', null, fmt(times[0], 3) + ' s'),
              h('span', null, '第 ' + ((timeIdx == null ? times.length - 1 : timeIdx) + 1) + ' / ' + times.length),
              h('span', null, fmt(times[times.length - 1], 3) + ' s')))
          : (!eigen && times.length > 1
            ? h(Hint, { style: { marginTop: 9 } }, times.length + ' 个时间步取值相同——该数据集只有一帧稳态结果。')
            : null),

        h('div', { className: 'dc-row', style: { marginTop: 9 } },
          h('span', { className: 'dc-lbl' }, '范围'),
          h('input', {
            className: 'dc-in mono', style: { width: 72 }, placeholder: '最小', value: rangeMin,
            'aria-label': '颜色范围下限', inputMode: 'decimal',
            onChange: (e) => setRangeMin(e.target.value),
          }),
          h('input', {
            className: 'dc-in mono', style: { width: 72 }, placeholder: '最大', value: rangeMax,
            'aria-label': '颜色范围上限', inputMode: 'decimal',
            onChange: (e) => setRangeMax(e.target.value),
          }),
          stats && stats.min != null && stats.max != null
            ? h(Btn, {
              kind: 'quiet', size: 'sm',
              onClick: () => { setRangeMin(String(+Number(stats.min).toPrecision(4))); setRangeMax(String(+Number(stats.max).toPrecision(4))) },
              title: '填入当前数据范围',
            }, '数据范围')
            : null,
          rangeMin !== '' || rangeMax !== ''
            ? h(Btn, { kind: 'quiet', size: 'sm', onClick: () => { setRangeMin(''); setRangeMax('') }, title: 'Clear fixed range' }, '自动')
            : null),

        h('div', { className: 'dc-row', style: { marginTop: 9 } },
          h(Btn, { kind: 'primary', size: 'sm', onClick: renderImage, disabled: !!busy, icon: busy === 'image' ? h('span', { className: 'dc-spin' }, I.refresh()) : null },
            busy === 'image' ? '渲染中…' : '渲染 PNG'),
          h(Btn, { kind: 'ghost', size: 'sm', onClick: loadField, disabled: !!busy, icon: busy === 'field' ? h('span', { className: 'dc-spin' }, I.refresh()) : null },
            busy === 'field' ? '采样中…' : '3D 场'),
          h(Btn, { kind: 'ghost', size: 'sm', onClick: exportCsv, disabled: !!busy },
            busy === 'csv' ? '导出中…' : '导出 CSV'),
          h(Btn, { kind: 'ghost', size: 'sm', 'data-t': 'multiview-auto', onClick: openMultiView, disabled: !!busy }, '多视角…')),

        actionError
          ? h('div', { className: 'dc-row', style: { marginTop: 8 } },
            h('span', { className: 'dc-hint', style: { color: 'var(--dc-err)', flex: '1 1 auto', minWidth: 0 } }, actionError),
            h(Btn, { kind: 'ghost', size: 'sm', onClick: renderImage }, '重试'))
          : null,

        h(Hint, { style: { marginTop: 8 } },
          '颜色按每张图自动缩放；同时填写上下限可在同一色标下比较多次运行。当前读取：',
          h('b', null, selectedDataset ? selectedDataset.tag : datasetLabel), '。'))

      const imageSec = image ? h(Sec, {
        title: '图像',
        meta: image ? (image.expr + (image.usedTime != null ? ' · t=' + fmt(image.usedTime, 3) : '') + (rangeMin !== '' && rangeMax !== '' ? ' · fixed range' : '')) : '未渲染',
        actions: image && !imageError
          ? [h('a', {
            key: 'open', className: 'dc-btn dc-btn--quiet dc-btn--sm', href: image.url,
            target: '_blank', rel: 'noopener noreferrer', title: '在新标签打开原图',
          }, '打开原图')]
          : null,
      },
        h('div', { className: 'dc-img' },
          imageError
            ? h('div', { className: 'dc-img-ph' }, '守护进程写出了 ', basename(image.url), '，但文件无法读取。请重新渲染以刷新。')
            : h('img', {
              src: image.url, alt: image.expr + ' field plot',
              onError: () => setImageError(true),
            })))
        : null

      const fieldSec = fieldGeom
        ? h(Sec, {
          title: '3D 场',
          meta: fmtInt(fieldGeom.n) + ' 点' + (fieldGeom.decimated ? ' · 已抽稀' : '') +
            (field.used_time != null ? ' · t=' + fmt(field.used_time, 3) : ''),
          actions: [
            stale ? h(Pill, { key: 's', tone: 'warn', className: 'dc-badge-stale', title: staleReason || '结果可能已过期' }, '结果过期') : null,
            h(Btn, { key: 'm', kind: 'ghost', size: 'sm', 'data-t': 'multiview-cta', onClick: openMultiView }, '多视角…'),
          ].filter(Boolean),
        },
          h(FieldPanel, {
            field, geom: fieldGeom, meshGeom,
            meshUnavailable, dataset: datasetTag || undefined,
            transient: showSlider, times, timeIdx: timeIdx == null ? 0 : timeIdx,
            frameTime: timeValue, frameBusy,
            onFrame: requestFrame,
            openMultiToken: multiToken,
            fieldKey,
            onPlayback: (playing) => { if (!playing) clearFrames() },
            notify,
          }),
          field.warnings ? h(Hint, { style: { marginTop: 6, color: 'var(--dc-warn)' } }, ids(field.warnings).join('; ')) : null)
        : null

      const statsSec = stats
        ? h(Sec, { title: '统计', meta: statsFor },
          h(Stats, {
            items: [
              ['最小', fmt(stats.min), String(stats.min)],
              ['最大', fmt(stats.max), String(stats.max)],
              ['平均', fmt(stats.mean), String(stats.mean)],
              ['点数', fmtInt(stats.n), String(stats.n)],
            ],
          }),
          h(Hint, { style: { marginTop: 7 } },
            '统计值来自最近一次图像或场请求。CSV 导出使用同一表达式，但覆盖全部网格点，而非采样点云。'))
        : null

      return h('div', { className: cx('dc-results', !image && 'no-image') },
        h('div', { className: 'r-query' }, querySec),
        imageSec ? h('div', { className: 'r-image' }, imageSec) : null,
        fieldSec ? h('div', { className: 'r-field' }, fieldSec) : null,
        statsSec ? h('div', { className: 'r-stats' }, statsSec) : null)
    }

    // --------------------------------------------------------------- log tab
    function LogPane(props) {
      const state = props.state
      const session = (state && state.session) || {}
      const model = (state && state.model) || {}
      const notes = ids(state && state.notes)
      const jobs = jobsSorted(state && state.jobs)
      const active = (state && state.active_job) || null
      const target = active || jobs[0] || null
      const pulse = active
        ? [active.phase, active.percent, active.log_lines, Math.round(active.elapsed || 0)].join('|')
        : ''
      const detail = useJson('/api/jobs/' + (target ? target.id : ''), [target && target.id, props.rev, pulse], !!target)
      const fresh = detail.data && target && detail.data.id === target.id ? detail.data : null
      const log = (fresh && fresh.log_tail) || []
      return h('div', { className: 'dc-split' },
        h('div', { className: 'dc-col' },
          h(Sec, { title: '会话' },
            h(KV, {
              rows: [
                ['COMSOL', h('span', { className: 'dc-mono' }, session.comsol_version || '—')],
                ['State', session.started
                  ? h('span', { className: 'dc-row tight' }, h(Pill, { tone: 'ok' }, '已连接'), h('span', { className: 'dc-hint' }, '独立进程会话'))
                  : h('span', { className: 'dc-row tight' }, h(Pill, { tone: 'warn' }, '冷启动'), h('span', { className: 'dc-hint' }, '首次请求时启动'))],
                session.uptime_s != null ? ['运行时长', h('span', { className: 'dc-mono' }, secs(session.uptime_s))] : null,
                session.server_port != null ? ['端口', h('span', { className: 'dc-mono' }, String(session.server_port))] : null,
                session.cores != null ? ['核数', h('span', { className: 'dc-mono' }, String(session.cores))] : null,
                ['状态', state && state.busy ? h(Pill, { tone: 'run' }, '忙碌') : h(Pill, { tone: 'ok' }, '空闲')],
                ['模型', h('span', { className: 'dc-mono', title: model.path || '' }, model.name || '—')],
                ['数据', h('span', { className: 'dc-mono', title: state && state.data_dir }, state && state.data_dir ? basename(state.data_dir) : '—')],
                ['磁盘', h('span', { className: 'dc-mono' }, (state && state.disk_mb != null) ? fmt(state.disk_mb, 1) + ' MB' : '—')],
                ['修订', h('span', { className: 'dc-mono' }, state && state.rev != null ? String(state.rev) : '—')],
              ],
            }),
            h(Hint, { style: { marginTop: 8 } },
              '会话数据来自 /api/state；运行时长是 COMSOL 进程的生命周期，而非守护进程。')),
          h(Sec, { title: '备注', meta: notes.length + ' entries' },
            notes.length
              ? h('div', { className: 'dc-note-list' }, notes.slice(-14).map((n, i) => h('div', { key: i, className: 'dc-note-item' },
                h('span', { className: 'i' }, String(notes.length - Math.min(14, notes.length) + i + 1).padStart(2, '0')),
                h('span', null, String(n)))))
              : h(Hint, null, '守护进程尚未写入备注。'))),
        h('div', { className: 'dc-col' },
          h(Sec, {
            title: '任务日志',
            meta: target ? (active ? '实时 · ' + target.id : '上次运行 · ' + target.id) : '暂无任务',
            actions: [
              h(Btn, { key: 'c', kind: 'quiet', size: 'sm', only: true, label: '复制日志', title: '复制日志', icon: I.copy(),
                onClick: () => copyText(log.join('\n'), props.notify), disabled: !log.length }),
            ],
          },
            target
              ? h(LogBlock, { lines: log.slice(-200), emptyText: '等待日志…', label: 'COMSOL 批处理日志' })
              : h(Empty, {
                icon: I.doc(),
                title: '暂无批处理日志',
                body: '批处理求解会把 COMSOL 输出写到这里（内联求解不会）。启动一个批处理即可实时查看原始日志。',
                action: h(Btn, { kind: 'primary', size: 'sm', icon: I.play(), onClick: props.onSolve, disabled: props.running }, '立即求解'),
              }),
            target && !log.length && !detail.loading
              ? h(Hint, { style: { marginTop: 6 } }, detail.error ? '日志不可用：' + detail.error : '该任务尚未写入日志行。')
              : null)))
    }

    // -------------------------------------------------------------------- app
    function Workbench(props) {
      const visible = props ? props.visible : true
      const daemon = useDaemon()
      const state = daemon.state
      const error = daemon.error
      const bump = daemon.bump
      const [tab, setTab] = useState(function () {
        if (typeof window === 'undefined') return 'model'
        const initial = window.__DSH_INITIAL_TAB__
        return ['model', 'jobs', 'results', 'log'].indexOf(initial) >= 0 ? initial : 'model'
      })
      const [selection, setSelection] = useState(null)
      const [modal, setModal] = useState(null)
      const [browse, setBrowse] = useState(null)
      const [busy, setBusy] = useState(false)
      const [notice, setNotice] = useState(null)
      const [dismissedError, setDismissedError] = useState(null)
      const [solveStudy, setSolveStudy] = useState('')
      const [solveMode, setSolveMode] = useState('batch')
      const bodyRef = useRef(null)
      const scrollMemo = useRef({})
      const noticeSeq = useRef(0)

      useEffect(() => { injectStyle() }, [])

      const model = (state && state.model) || {}
      const jobs = (state && state.jobs) || []
      const running = stateBusy(state)
      const activeJob = (state && state.active_job) || null
      const dataDir = (state && state.data_dir) || ''

      const notify = useCallback((message, tone) => {
        if (!message) return
        noticeSeq.current += 1
        setNotice({ id: noticeSeq.current, message: String(message), tone: tone || 'ok' })
      }, [])
      const refresh = useCallback(() => { daemon.bump() }, [daemon.bump])

      const switchTab = useCallback((id) => {
        const el = bodyRef.current
        if (el) scrollMemo.current[tab] = el.scrollTop
        setTab(id)
      }, [tab])

      useEffect(() => {
        const el = bodyRef.current
        if (!el) return
        el.scrollTop = scrollMemo.current[tab] || 0
      }, [tab])

      const doNew = async (name) => {
        setBusy(true)
        try {
          await post('/api/model/new', { name })
          setModal(null)
          notify('已创建模型 ' + name)
          bump()
        } catch (exc) { notify(String(exc.message || exc), 'err') } finally { setBusy(false) }
      }
      const doOpen = async (path) => {
        setBusy(true)
        try {
          await post('/api/model/open', { path })
          setModal(null)
          setBrowse(null)
          notify('已打开 ' + basename(path))
          bump()
        } catch (exc) { notify(String(exc.message || exc), 'err') } finally { setBusy(false) }
      }
      const doSaveAs = async (path) => {
        if (!path) { notify('需要 .mph 路径', 'err'); return }
        setBusy(true)
        try {
          await post('/api/model/save', { path })
          setModal(null)
          notify('已保存 ' + basename(path))
          bump()
        } catch (exc) { notify(String(exc.message || exc), 'err') } finally { setBusy(false) }
      }
      const requestSave = () => {
        if (!model.open) return
        if (!model.path) { setModal({ type: 'save' }); return }
        post('/api/model/save', { path: model.path })
          .then(() => { notify('已保存 ' + basename(model.path)); bump() })
          .catch((exc) => notify(String(exc.message || exc), 'err'))
      }
      const doSolve = async (study, mode) => {
        if (running) return
        try {
          const res = await post('/api/jobs/solve', { study: study || null, mode: mode || 'batch' })
          notify('已开始求解：' + res.job.id)
          setSelection(res.job.id)
          setTab('jobs')
          bump()
        } catch (exc) { notify(String(exc.message || exc), 'err') }
      }
      // Header Solve and the Study card share one choice, so the two entry
      // points can never disagree about which study runs.
      const quickSolve = () => {
        const tags = model.study_tags || []
        const chosen = tags.indexOf(solveStudy) >= 0 ? solveStudy : (tags[0] || null)
        doSolve(chosen, solveMode)
      }
      const saveFirstThen = async (kind, nextValue) => {
        if (!model.path) {
          notify('该模型尚未保存路径——请先“保存”后再继续。', 'warn')
          return
        }
        setBusy(true)
        try {
          await post('/api/model/save', { path: model.path })
          notify('已保存 ' + basename(model.path))
          if (kind === 'new') await doNew(nextValue || 'model')
          else await doOpen(nextValue)
        } catch (exc) { notify(String(exc.message || exc), 'err') } finally { setBusy(false) }
      }
      const doDesktop = async () => {
        try {
          const res = await post('/api/desktop/open', {})
          notify('已启动桌面 · ' + basename(res.file || ''))
        } catch (exc) { notify(String(exc.message || exc), 'err') }
      }
      const doCancel = async (id) => {
        try {
          await post('/api/jobs/' + id + '/cancel', {})
          setModal(null)
          notify('已请求取消 ' + id)
          bump()
        } catch (exc) { notify(String(exc.message || exc), 'err') }
      }
      const doRetry = async (id) => {
        try {
          await post('/api/jobs/' + id + '/retry', {})
          notify('已重新排队 ' + id)
          bump()
        } catch (exc) { notify(String(exc.message || exc), 'err') }
      }

      const dirtyWarning = model.open && model.dirty
        ? 'Model “' + (model.name || 'untitled') + '” has unsaved changes. Continue to discard them, or use Save first.'
        : ''

      const dialogs = []
      if (modal && modal.type === 'new') {
        dialogs.push(h(TextDialog, {
          key: 'new', title: '新建模型', confirmLabel: '创建', required: true,
          requiredMessage: '请为新模型命名。',
          defaultValue: 'model', placeholder: '模型名称',
          body: '在 COMSOL 中创建空模型。几何、物理场与研究通过 MCP 工具添加。',
          warning: dirtyWarning || '新模型会替换 COMSOL 中的当前工作模型。',
          hint: '这里只是 COMSOL 模型名；之后需另存为 .mph 路径。',
          busy, onClose: () => setModal(null), onConfirm: doNew,
          onSaveFirst: model.dirty ? ((v) => saveFirstThen('new', v)) : null,
        }))
      } else if (modal && modal.type === 'open') {
        dialogs.push(h(TextDialog, {
          key: 'open', title: '打开模型', confirmLabel: '打开', required: true,
          requiredMessage: '需要 .mph 路径。',
          defaultValue: dataDir ? dataDir + '\\models\\' : '', placeholder: 'C:\\path\\model.mph',
          body: '已有 COMSOL 模型文件的绝对路径。工作台读取守护进程当前打开的模型。',
          warning: dirtyWarning,
          hint: '此前会话创建的模型通常位于 ' + dataDir + '\\models\\.',
          busy, onClose: () => setModal(null), onConfirm: doOpen,
          onBrowse: () => {
            setModal(null)
            setBrowse({ startPath: dataDir ? dataDir + '\\models' : '' })
          },
          onSaveFirst: model.dirty ? ((v) => saveFirstThen('open', v)) : null,
        }))
      } else if (modal && modal.type === 'save') {
        dialogs.push(h(TextDialog, {
          key: 'save', title: '另存模型', confirmLabel: '保存', required: true,
          requiredMessage: '需要 .mph 路径。',
          defaultValue: dataDir + '\\models\\' + (model.name || 'model') + '.mph',
          placeholder: 'C:\\path\\model.mph',
          body: '把当前工作模型写入该 .mph 文件。COMSOL 会话保持打开，模型的“未保存”标记清除。',
          hint: '保存不会求解；需要随后运行研究来刷新结果数据集。',
          busy, onClose: () => setModal(null), onConfirm: doSaveAs,
        }))
      } else if (modal && modal.type === 'cancel') {
        const job = modal.job || {}
        dialogs.push(h(ConfirmDialog, {
          key: 'cancel', title: '取消任务？', confirmLabel: '取消任务',
          body: '任务 ' + (job.id || '') + ' is ' + (job.phase || job.status || '运行中') + ' 当前 ' + progressText(job) +
            '。取消会停止批处理进程并丢弃本次运行的部分结果。',
          hint: '模型会恢复到求解前状态；该任务会以“已取消”留在列表中。',
          busy, onClose: () => setModal(null), onConfirm: () => doCancel(job.id),
        }))
      }

      const errorVisible = error && error !== dismissedError
      return h('div', { className: 'dc-root', style: { display: visible === false ? 'none' : 'flex' } },
        h(Head, {
          state, running,
          onNew: () => setModal({ type: 'new' }),
          onOpen: () => setModal({ type: 'open' }),
          onSave: requestSave,
          onSolve: quickSolve,
          solveTitle: solveStudy || (model.study_tags || [])[0] || '',
          onDesktop: doDesktop,
          onRefresh: refresh,
        }),
        h(Bus, { state, go: switchTab }),
        activeJob && isRunning(activeJob)
          ? h(LiveJob, { job: activeJob, onCancel: (job) => setModal({ type: 'cancel', job }) })
          : null,
        errorVisible
          ? h('div', { className: 'dc-errbar', role: 'alert' },
            h('span', { className: 'm' },
              h('b', null, '无法连接本地守护进程。'), error,
              state ? ' 当前显示最后一次已知状态；在恢复前操作会失败。' : ''),
            h(Btn, { kind: 'quiet', size: 'sm', onClick: () => { setDismissedError(null); refresh() } }, '重试'),
            h(Btn, { kind: 'quiet', size: 'sm', only: true, label: '关闭错误', onClick: () => setDismissedError(error) }, I.close()))
          : null,
        (state && (state.results_stale || (state.model && state.model.results_stale)))
          ? h('div', { className: 'dc-stale', role: 'status', 'data-t': 'stale-banner' },
            h('span', { className: 'm' },
              '结果可能已过期：' + staleReasonZh(state && (state.stale_reason || (state.model && state.model.stale_reason)))),
            h(Btn, {
              kind: 'primary', size: 'sm', 'data-t': 'stale-resolve',
              onClick: () => doSolve((model.study_tags || [])[0], 'batch'), disabled: running,
            }, running ? '求解中…' : '重新求解'))
          : null,
        h(Tabs, { tab, setTab: switchTab, jobs: jobs.length, running }),
        h('div', { className: 'dc-body', ref: bodyRef },
          h('div', {
            className: 'dc-pane', id: 'dc-pane-model', role: 'tabpanel',
            'aria-labelledby': 'dc-tab-model', hidden: tab !== 'model',
          }, h(ModelPane, {
              state, rev: daemon.rev, notify, running,
              onNew: () => setModal({ type: 'new' }),
              onOpen: () => setModal({ type: 'open' }),
              onChanged: refresh,
              onRun: doSolve,
              solveStudy, solveMode,
              onSolveStudy: setSolveStudy, onSolveMode: setSolveMode,
            })),
          h('div', {
            className: 'dc-pane', id: 'dc-pane-jobs', role: 'tabpanel',
            'aria-labelledby': 'dc-tab-jobs', hidden: tab !== 'jobs',
          }, h(JobsPane, {
            state, rev: daemon.rev, selection, notify, running,
            onSelect: setSelection,
            onCancel: (job) => setModal({ type: 'cancel', job }),
            onRetry: doRetry,
            onSolve: quickSolve,
          })),
          h('div', {
            className: 'dc-pane', id: 'dc-pane-results', role: 'tabpanel',
            'aria-labelledby': 'dc-tab-results', hidden: tab !== 'results',
          }, h(ResultsPane, {
            state, rev: daemon.rev, notify, running,
            onSolve: quickSolve,
          })),
          h('div', {
            className: 'dc-pane', id: 'dc-pane-log', role: 'tabpanel',
            'aria-labelledby': 'dc-tab-log', hidden: tab !== 'log',
          }, h(LogPane, {
            state, rev: daemon.rev, notify, running,
            onSolve: quickSolve,
          }))),
        h(Toast, { toast: notice, onDismiss: () => setNotice(null) }),
        dialogs,
        browse ? h(FileBrowserDialog, {
          startPath: browse.startPath,
          busy,
          onClose: () => { setBrowse(null); setModal({ type: 'open' }) },
          onPick: doOpen,
        }) : null)

    }

    // ---------------------------------------------------------------- register

    // Module-scope side effect: the client module loader materializes a factory
    // once and owns the <style> tags it injected at that point (claimStyles), so
    // CSS injection belongs here or in a component effect — never in apply().
    injectStyle()

    // Sidebar guide icon. The registry takes a React component.
    const TAB_ICON = h('svg', {
      width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none',
      'aria-hidden': 'true', focusable: 'false',
    },
      h('rect', {
        x: 1.9, y: 1.9, width: 12.2, height: 12.2, rx: 1.6,
        stroke: 'currentColor', strokeWidth: 1.3,
      }),
      h('path', {
        d: 'M1.9 8h12.2M8 1.9v12.2M1.9 5.05h12.2M1.9 10.95h12.2M5.05 1.9v12.2M10.95 1.9v12.2',
        stroke: 'currentColor', strokeWidth: 0.55, opacity: 0.6,
      }))

    function apply(ctx) {
      // Keep the same tab identity when users switch from the GitHub package.
      const id = '@wzmstudio/dsh-comsol'
      const slot = 'sidebar.right.pane.tab'
      ctx.effect(() => ctx.sidebarRightTabs.register({
        id,
        kind: 'comsol',
        title: () => 'COMSOL',
        guide: [{
          id: 'workbench',
          title: () => 'COMSOL',
          description: () => 'Model tree, batch solves and results',
          icon: () => TAB_ICON,
          order: 35,
        }],
      }))
      ctx.effect(() => ctx.slots.inject(slot, () => ctx.slots.register({ name: slot, key: id }, Workbench)))
    }

    const inject = ['sidebarRightTabs', 'slots']

    return { apply, Workbench, inject, __viz: { fieldGeometry, meshGeometry, renderField, cameraMatrix, delaunay2d, rampCss, VIEWS } }
  },
})
