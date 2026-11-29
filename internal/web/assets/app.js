/* live2motion 面板前端：SSE 实时日志 + 状态徽章 + 表格列宽 + 轻量交互 */
(function () {
  'use strict';

  var state = { level: 'all', autoscroll: true };

  /* ---------- 主题 ---------- */
  // 具体逻辑在 theme.js（<head> 里同步加载，负责首帧配色）。
  function applyTheme() {
    if (window.l2mTheme) window.l2mTheme.apply();
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function pad(n) { return n < 10 ? '0' + n : '' + n; }

  function fmtTime(ts) {
    if (!ts) return '-';
    var d = new Date(ts * 1000);
    return pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' +
      pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }

  /* ---------- toast ---------- */
  function scheduleToasts(root) {
    (root || document).querySelectorAll('.toast').forEach(function (el) {
      if (el.dataset.timer) return;
      el.dataset.timer = '1';
      setTimeout(function () {
        el.style.opacity = '0';
        el.style.transform = 'translate3d(10px, 0, 0)';
        setTimeout(function () { el.remove(); }, 260);
      }, 3600);
    });
  }

  /* ---------- 日志：跟随最新 ---------- */
  var logBox = document.getElementById('log-box');
  var autoBox = document.getElementById('autoscroll');
  var jumpBtn = document.getElementById('log-jump');
  var BOTTOM_GAP = 24;

  function atBottom() {
    if (!logBox) return true;
    return logBox.scrollHeight - logBox.scrollTop - logBox.clientHeight <= BOTTOM_GAP;
  }

  function showJump(show) {
    if (jumpBtn) jumpBtn.classList.toggle('is-hidden', !show);
  }

  function follow(on) {
    state.autoscroll = !!on;
    if (autoBox) autoBox.checked = state.autoscroll;
    showJump(!state.autoscroll);
  }

  // 直接跳到末行：跟着日志输出时不做平滑动画，否则会「追不上」
  function scrollToEnd() {
    if (!logBox) return;
    logBox.scrollTop = logBox.scrollHeight;
  }

  function initLogs() {
    logBox = document.getElementById('log-box');
    autoBox = document.getElementById('autoscroll');
    jumpBtn = document.getElementById('log-jump');
    if (!logBox) return;

    state.autoscroll = autoBox ? autoBox.checked : true;

    if (autoBox) {
      autoBox.addEventListener('change', function () {
        follow(autoBox.checked);
        if (autoBox.checked) scrollToEnd();
      });
    }

    // 用户手动滚动：到底自动勾选，离开底部自动取消（点「回到最新」也算到底）
    logBox.addEventListener('scroll', function () {
      var bottom = atBottom();
      if (bottom) {
        if (autoBox && !autoBox.checked) follow(true);
        else showJump(false);
      } else if (state.autoscroll) {
        follow(false);
      }
    }, { passive: true });

    if (jumpBtn) {
      jumpBtn.addEventListener('click', function () {
        follow(true);
        scrollToEnd();
      });
    }

    // 进页面直接停在最新一条
    if (state.autoscroll) scrollToEnd();
  }

  /* ---------- 任务表：拖动表头调整列宽 ---------- */
  // v3：默认列宽改由 CSS 提供（可按视口宽度分级），换 key 让老缓存失效
  var COLS_KEY = 'l2m.jobs.cols.v3';

  // --cols 里的 minmax(210px, 1fr) 含空格，不能直接 split
  function colTokens(table) {
    var raw = (getComputedStyle(table).getPropertyValue('--cols') || '').trim();
    return raw.match(/minmax\([^)]*\)|\S+/g) || [];
  }

  function readWidths(table) {
    var out = [];
    var handles = table.querySelectorAll('.col-resizer');
    var toks = colTokens(table);
    for (var i = 0; i < handles.length && i < toks.length; i++) {
      var m = /^([0-9.]+)px$/.exec(toks[i]);
      if (!m) break;
      out.push(parseFloat(m[1]));
    }
    return out;
  }

  function loadWidths(key, count) {
    try {
      var raw = JSON.parse(localStorage.getItem(COLS_KEY) || '{}');
      var v = raw[key];
      if (!v || v.length !== count) return null;
      for (var i = 0; i < v.length; i++) {
        if (typeof v[i] !== 'number' || !isFinite(v[i])) return null;
      }
      return v;
    } catch (e) {
      return null;
    }
  }

  function saveWidths(key, widths) {
    try {
      var raw = JSON.parse(localStorage.getItem(COLS_KEY) || '{}');
      raw[key] = widths;
      localStorage.setItem(COLS_KEY, JSON.stringify(raw));
    } catch (e) { /* 隐私模式忽略 */ }
  }

  function applyWidths(table, widths) {
    // 只替换被拖动的列，尾部（弹性错误列 + 固定操作列）保持 CSS 里的定义
    var toks = colTokens(table);
    var sum = 0;
    for (var i = 0; i < toks.length; i++) {
      if (i < widths.length) toks[i] = Math.round(widths[i]) + 'px';
      var px = /([0-9.]+)px/.exec(toks[i]);
      if (px) sum += parseFloat(px[1]);
    }
    table.style.setProperty('--cols', toks.join(' '));

    // 固定列宽之和决定表格最小宽度：拖宽了就出现横向滚动，
    // 而不是把其它列一起挤回容器里（grid 的 1fr 会吃掉剩余空间）。
    table.style.minWidth = Math.round(sum) + 'px';
  }

  function initCols(root) {
    (root || document).querySelectorAll('[data-resizable-table]').forEach(function (table) {
      if (table.dataset.colsReady === '1') return;
      table.dataset.colsReady = '1';

      var key = table.getAttribute('data-resizable-table') || 'table';
      var widths = readWidths(table);
      if (!widths.length) return;

      var saved = loadWidths(key, widths.length);
      if (saved) {
        widths = saved.slice();
        applyWidths(table, widths);
      }

      table.querySelectorAll('.col-resizer').forEach(function (handle) {
        handle.addEventListener('pointerdown', function (ev) {
          ev.preventDefault();
          ev.stopPropagation();
          var idx = parseInt(handle.getAttribute('data-col'), 10);
          if (!(idx >= 0 && idx < widths.length)) return;

          var startX = ev.clientX;
          var startW = widths[idx];
          handle.classList.add('is-dragging');
          document.body.classList.add('col-dragging');

          function onMove(e) {
            var next = Math.max(72, Math.min(720, startW + (e.clientX - startX)));
            widths[idx] = next;
            applyWidths(table, widths);
          }
          function onUp() {
            handle.classList.remove('is-dragging');
            document.body.classList.remove('col-dragging');
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
            saveWidths(key, widths);
          }
          window.addEventListener('pointermove', onMove);
          window.addEventListener('pointerup', onUp);
        });
      });
    });
  }

  function reloadLogs() {
    if (!window.htmx || !document.getElementById('log-box')) return;
    window.htmx.ajax('GET', '/partials/logs?level=' + encodeURIComponent(state.level), {
      target: '#log-box',
      swap: 'innerHTML'
    });
  }

  /* ---------- 启动 ---------- */
  document.addEventListener('DOMContentLoaded', function () {
    applyTheme();
    scheduleToasts(document);
    initLogs();
    initCols(document);
    openSSE();
  });

  document.body.addEventListener('htmx:afterSwap', function (e) {
    scheduleToasts(document);
    initCols(document);
    var box = document.getElementById('log-box');
    if (box && (box === e.target || box.contains(e.target))) {
      applyFilter();
      // 换过内容（切换级别）后，跟随状态下仍然停在最后一行
      if (state.autoscroll) scrollToEnd();
      else showJump(!atBottom());
    }
  });

  document.body.addEventListener('htmx:afterRequest', function (e) {
    if (!e.detail || !e.detail.pathInfo) return;
    if (e.detail.pathInfo.requestPath === '/api/actions/clear-logs' && e.detail.successful) {
      reloadLogs();
    }
  });

  /* ---------- 设置页：有改动才滑出保存条 ---------- */
  var settingsForm = document.querySelector('form[hx-post="/api/settings"]');
  if (settingsForm) {
    var saveBar = document.querySelector('.save-bar');
    var markDirty = function () {
      if (saveBar) saveBar.classList.add('is-visible');
    };
    settingsForm.addEventListener('input', markDirty);
    settingsForm.addEventListener('change', markDirty);
    document.body.addEventListener('htmx:afterRequest', function (e) {
      if (!saveBar || !e.detail || e.detail.elt !== settingsForm) return;
      if (e.detail.successful) saveBar.classList.remove('is-visible');
    });
  }

  /* ---------- 日志过滤 ---------- */
  // 级别匹配：选 warn 时 error 也要显示（错误比警告更严重，过滤掉反而漏信息）
  function matchLevel(lv) {
    if (state.level === 'all') return true;
    if (state.level === 'warn') return lv === 'warn' || lv === 'error';
    if (state.level === 'error') return lv === 'error';
    if (state.level === 'info') return lv === 'info';
    return true;
  }

  function applyFilter() {
    document.querySelectorAll('.log-row').forEach(function (el) {
      el.style.display = matchLevel(el.dataset.level) ? '' : 'none';
    });
  }

  document.addEventListener('click', function (e) {
    var btn = e.target.closest && e.target.closest('#level-filter .seg');
    if (!btn) return;
    document.querySelectorAll('#level-filter .seg').forEach(function (b) {
      b.classList.remove('seg-active');
    });
    btn.classList.add('seg-active');
    state.level = btn.dataset.level || 'all';
  });

  function appendLog(entry) {
    var box = document.getElementById('log-box');
    if (!box) return;
    // 不符合当前筛选的日志直接丢弃，不在 DOM 里堆不可见的行
    if (!matchLevel(entry.level)) return;

    var empty = document.getElementById('log-empty');
    if (empty) empty.remove();

    var row = document.createElement('div');
    row.className = 'log-row log-' + (entry.level || 'info');
    row.dataset.level = entry.level;
    row.innerHTML =
      '<span class="log-time">' + esc(fmtTime(entry.ts)) + '</span>' +
      '<span class="log-level">' + esc(entry.level) + '</span>' +
      '<span class="log-scope">' + esc(entry.scope || '') + '</span>' +
      '<span class="log-msg">' + esc(entry.message) + '</span>';
    box.appendChild(row);

    if (state.autoscroll) scrollToEnd();
    else showJump(true);

    var lines = box.querySelectorAll('.log-row');
    if (lines.length > 2000) {
      for (var i = 0; i < lines.length - 2000; i++) lines[i].remove();
    }
  }

  /* ---------- 状态徽章 ---------- */
  function toggleBadge(id, on) {
    var el = document.getElementById(id);
    if (!el) return;
    el.classList.toggle('hidden', !on);
  }

  function applySnapshot(d) {
    if (!d) return;
    toggleBadge('hdr-paused', !!d.paused);
    toggleBadge('hdr-dry', !!d.dry_run);
    toggleBadge('hdr-running', !!(d.running && d.running.length));
    toggleBadge('hdr-scan', !!d.scanning);
  }

  /* ---------- SSE ---------- */
  var dashTimer = null;
  // delay 默认 600ms：SSE 事件很密时靠它合并成一次局部刷新。
  // 扫描进度事件更频繁，调用方传更大的值（1.2s），避免一边扫描一边频繁查库。
  function refreshDashboard(delay) {
    if (dashTimer) return;
    var wait = typeof delay === 'number' ? delay : 600;
    dashTimer = setTimeout(function () {
      dashTimer = null;
      var el = document.getElementById('dashboard-body');
      if (el && window.htmx) window.htmx.trigger(el, 'refresh');
    }, wait);
  }

  function setSSE(online) {
    var dot = document.getElementById('sse-dot');
    var txt = document.getElementById('sse-text');
    if (!dot || !txt) return;
    dot.className = 'dot ' + (online ? 'dot-live bg-emerald-400' : 'bg-rose-500');
    txt.textContent = online ? '实时连接已建立' : '连接断开，重试中…';
  }

  /* 一条 SSE 就是一条永不结束的响应，会长期占用浏览器对同一源的连接名额。
     而 HTTP/1.1 下这个名额只有 6 个：同时开 5~6 个面板标签，名额被占满，
     之后所有请求都在排队，看起来就是「接口突然特别慢」，但服务端其实毫秒级响应。
     所以标签页切到后台就断开，回到前台再连上并补一次数据。 */
  var es = null;

  function openSSE() {
    if (es || !window.EventSource || document.visibilityState === 'hidden') return;
    es = new EventSource('/api/events');

    es.addEventListener('open', function () { setSSE(true); });
    es.addEventListener('error', function () { setSSE(false); });

    es.addEventListener('snapshot', function (e) {
      try { applySnapshot(JSON.parse(e.data)); } catch (_) {}
    });
    es.addEventListener('stats', function () { refreshDashboard(); });
    es.addEventListener('job', function (e) {
      refreshDashboard();
      try { applySnapshot({ running: [JSON.parse(e.data)] }); } catch (_) {}
    });
    es.addEventListener('scan', function (e) {
      var st = null;
      try { st = JSON.parse(e.data); } catch (_) {}
      // start / progress 表示扫描进行中，done / error 表示结束；
      // active 字段优先，避免「扫描结束」那一帧因为 state 仍是 progress 而留下徽章。
      var active = st ? (st.active !== false && (st.state === 'start' || st.state === 'progress')) : false;
      toggleBadge('hdr-scan', active);
      refreshDashboard(st && st.state === 'progress' ? 1200 : 0);
    });
    es.addEventListener('log', function (e) {
      try { appendLog(JSON.parse(e.data)); } catch (_) {}
    });
  }

  function closeSSE() {
    if (!es) return;
    es.close();
    es = null;
  }

  // 回到前台：把后台期间漏掉的内容补上（日志重新拉一段，仪表盘刷一次）
  function resync() {
    if (document.getElementById('log-box')) reloadLogs();
    else refreshDashboard(0);
  }

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') {
      closeSSE();
      return;
    }
    openSSE();
    resync();
  });
  // 关标签 / 进 bfcache 时立刻释放连接，别等服务端 20s 心跳才发现
  window.addEventListener('pagehide', closeSSE);
  window.addEventListener('pageshow', function (e) {
    if (e.persisted) { openSSE(); resync(); }
  });
})();
