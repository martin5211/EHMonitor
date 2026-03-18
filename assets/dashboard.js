(function () {
  const vscode = acquireVsCodeApi();
  const MAX_RAW_POINTS = 3600;
  var MAX_DISPLAY_POINTS = 60;

  const cacheSelect = document.getElementById('cacheSelect');
  const intervalSelect = document.getElementById('intervalSelect');
  const refreshBtn = document.getElementById('refreshBtn');
  const clearBtn = document.getElementById('clearBtn');
  const statusEl = document.getElementById('status');
  const summaryBody = document.getElementById('summaryBody');
  const hitRatioValue = document.getElementById('hitRatioValue');
  const alertBanner = document.getElementById('alertBanner');
  const alertsToggle = document.getElementById('alertsToggle');

  let buffers = {};
  var activeAlerts = [];
  var alertsDismissed = false;
  var lastAlertSignature = '';
  var dashboardReadyTime = Date.now();
  var ALERT_WARMUP_MS = 5000;
  var alertsEnabled = true;

  function getIntervalMs() {
    if (!intervalSelect) { return 1000; }
    return parseInt(intervalSelect.value, 10) || 1000;
  }

  function ensureBuffer(cacheName) {
    if (!buffers[cacheName]) {
      buffers[cacheName] = {
        timestamps: [],
        labels: [],
        hits: [],
        misses: [],
        size: [],
        latency: [],
        hitRatio: []
      };
    }
    return buffers[cacheName];
  }

  function pushPoint(buf, metrics) {
    buf.timestamps.push(metrics.timestamp);
    buf.labels.push(new Date(metrics.timestamp).toLocaleTimeString());
    buf.hits.push(metrics.hitCount);
    buf.misses.push(metrics.missCount);
    buf.size.push(metrics.size);
    buf.latency.push(metrics.averageGetTime);
    buf.hitRatio.push(metrics.hitRatio);

    if (buf.timestamps.length > MAX_RAW_POINTS) {
      buf.timestamps.shift();
      buf.labels.shift();
      buf.hits.shift();
      buf.misses.shift();
      buf.size.shift();
      buf.latency.shift();
      buf.hitRatio.shift();
    }
  }

  // Trim a buffer (with labels) to the last MAX_DISPLAY_POINTS
  function trimForDisplay(buf) {
    var len = buf.labels.length;
    if (len <= MAX_DISPLAY_POINTS) { return buf; }
    var start = len - MAX_DISPLAY_POINTS;
    return {
      labels: buf.labels.slice(start),
      hits: buf.hits.slice(start),
      misses: buf.misses.slice(start),
      size: buf.size.slice(start),
      latency: buf.latency.slice(start),
      hitRatio: buf.hitRatio.slice(start)
    };
  }

  function downsample(buf, intervalMs) {
    var result = { labels: [], hits: [], misses: [], size: [], latency: [], hitRatio: [] };
    var timestamps = buf.timestamps;
    if (!timestamps || timestamps.length === 0) { return result; }
    var len = timestamps.length;

    var currentBucket = -1;
    var bHits, bMisses, bSize, bLatSum, bLatCnt, bHitRatio, bTime;

    for (var i = 0; i < len; i++) {
      var bucket = Math.floor(timestamps[i] / intervalMs);
      if (bucket !== currentBucket) {
        if (currentBucket !== -1) {
          result.labels.push(new Date(bTime).toLocaleTimeString());
          result.hits.push(bHits);
          result.misses.push(bMisses);
          result.size.push(bSize);
          result.latency.push(bLatCnt > 0 ? bLatSum / bLatCnt : 0);
          result.hitRatio.push(bHitRatio);
        }
        currentBucket = bucket;
        bHits = buf.hits[i];
        bMisses = buf.misses[i];
        bSize = buf.size[i];
        bLatSum = buf.latency[i];
        bLatCnt = 1;
        bHitRatio = buf.hitRatio[i];
        bTime = timestamps[i];
      } else {
        bHits = buf.hits[i];
        bMisses = buf.misses[i];
        bSize = buf.size[i];
        bLatSum += buf.latency[i];
        bLatCnt++;
        bHitRatio = buf.hitRatio[i];
        bTime = timestamps[i];
      }
    }
    if (currentBucket !== -1) {
      result.labels.push(new Date(bTime).toLocaleTimeString());
      result.hits.push(bHits);
      result.misses.push(bMisses);
      result.size.push(bSize);
      result.latency.push(bLatCnt > 0 ? bLatSum / bLatCnt : 0);
      result.hitRatio.push(bHitRatio);
    }

    if (result.labels.length > MAX_DISPLAY_POINTS) {
      var start = result.labels.length - MAX_DISPLAY_POINTS;
      result.labels = result.labels.slice(start);
      result.hits = result.hits.slice(start);
      result.misses = result.misses.slice(start);
      result.size = result.size.slice(start);
      result.latency = result.latency.slice(start);
      result.hitRatio = result.hitRatio.slice(start);
    }

    return result;
  }

  const chartDefaults = {
    responsive: true,
    animation: false,
    scales: {
      x: { ticks: { maxTicksToShow: 10, color: '#888' }, grid: { color: '#333' } },
      y: { beginAtZero: true, ticks: { color: '#888' }, grid: { color: '#333' } }
    },
    plugins: { legend: { display: true, labels: { color: '#ccc', boxWidth: 10, boxHeight: 3 } } }
  };

  var initBuf = padBuffer({ labels: [], hits: [], misses: [], size: [], latency: [], hitRatio: [] }, getIntervalMs());

  var hitMissChart = null;
  var hitRatioChart = null;
  var sizeChart = null;
  var latencyChart = null;

  try {
    hitMissChart = new Chart(document.getElementById('hitMissChart'), {
      type: 'line',
      data: {
        labels: initBuf.labels,
        datasets: [
          { label: 'Hits', data: initBuf.hits.slice(), borderColor: '#4caf50', backgroundColor: 'rgba(76,175,80,0.1)', fill: true },
          { label: 'Misses', data: initBuf.misses.slice(), borderColor: '#f44336', backgroundColor: 'rgba(244,67,54,0.1)', fill: true }
        ]
      },
      options: chartDefaults
    });
  } catch (e) { vscode.postMessage({ command: 'log', text: 'Chart init failed: hitMissChart: ' + e }); }

  try {
    hitRatioChart = new Chart(document.getElementById('hitRatioChart'), {
      type: 'doughnut',
      data: {
        labels: ['Hit', 'Miss'],
        datasets: [{ data: [0, 100], backgroundColor: ['#4caf50', '#f44336'] }]
      },
      options: { responsive: true, animation: false, plugins: { legend: { display: true, labels: { color: '#ccc', boxWidth: 10, boxHeight: 3 } } } }
    });
  } catch (e) { vscode.postMessage({ command: 'log', text: 'Chart init failed: hitRatioChart: ' + e }); }

  try {
    sizeChart = new Chart(document.getElementById('sizeChart'), {
      type: 'line',
      data: {
        labels: initBuf.labels,
        datasets: [{ label: 'Size', data: initBuf.size.slice(), borderColor: '#2196f3', backgroundColor: 'rgba(33,150,243,0.1)', fill: true }]
      },
      options: chartDefaults
    });
  } catch (e) { vscode.postMessage({ command: 'log', text: 'Chart init failed: sizeChart: ' + e }); }

  try {
    latencyChart = new Chart(document.getElementById('latencyChart'), {
      type: 'line',
      data: {
        labels: initBuf.labels,
        datasets: [{ label: 'Avg Get Time', data: initBuf.latency.slice(), borderColor: '#ff9800', backgroundColor: 'rgba(255,152,0,0.1)', fill: true }]
      },
      options: chartDefaults
    });
  } catch (e) { vscode.postMessage({ command: 'log', text: 'Chart init failed: latencyChart: ' + e }); }

  function getSelectedCache() {
    return cacheSelect.value;
  }

  function buildAggregateBuffer() {
    var names = Object.keys(buffers);
    if (names.length === 0) { return { timestamps: [], labels: [], hits: [], misses: [], size: [], latency: [], hitRatio: [] }; }
    var ref = buffers[names[0]];
    var len = ref.labels.length;
    var agg = {
      timestamps: ref.timestamps ? ref.timestamps.slice() : [],
      labels: ref.labels.slice(),
      hits: [], misses: [], size: [], latency: [], hitRatio: []
    };
    for (var i = 0; i < len; i++) {
      var totalHits = 0, totalMisses = 0, totalSize = 0, totalLatency = 0, count = 0;
      for (var n = 0; n < names.length; n++) {
        var b = buffers[names[n]];
        if (i < b.hits.length) {
          totalHits += b.hits[i] || 0;
          totalMisses += b.misses[i] || 0;
          totalSize += b.size[i] || 0;
          totalLatency += b.latency[i] || 0;
          count++;
        }
      }
      agg.hits.push(totalHits);
      agg.misses.push(totalMisses);
      agg.size.push(totalSize);
      agg.latency.push(count > 0 ? totalLatency / count : 0);
      var total = totalHits + totalMisses;
      agg.hitRatio.push(total > 0 ? totalHits / total : 0);
    }
    return agg;
  }

  function padBuffer(buf, intervalMs) {
    var count = buf.labels.length;
    if (count >= MAX_DISPLAY_POINTS) { return buf; }
    var pad = MAX_DISPLAY_POINTS - count;
    // Generate future time labels after the last data point
    var lastTs;
    if (buf.timestamps && buf.timestamps.length > 0) {
      lastTs = buf.timestamps[buf.timestamps.length - 1];
    } else {
      lastTs = Date.now();
    }
    var padLabels = [];
    for (var i = 1; i <= pad; i++) {
      padLabels.push(new Date(lastTs + i * intervalMs).toLocaleTimeString());
    }
    var nulls = new Array(pad);
    for (var j = 0; j < pad; j++) { nulls[j] = null; }
    return {
      labels: buf.labels.concat(padLabels),
      hits: buf.hits.concat(nulls),
      misses: buf.misses.concat(nulls),
      size: buf.size.concat(nulls),
      latency: buf.latency.concat(nulls),
      hitRatio: buf.hitRatio.concat(nulls)
    };
  }

  function getDisplayBuffer() {
    var selected = getSelectedCache();
    var raw;
    if (selected === '__all__') {
      raw = buildAggregateBuffer();
    } else if (buffers[selected]) {
      raw = buffers[selected];
    } else {
      raw = { timestamps: [], labels: [], hits: [], misses: [], size: [], latency: [], hitRatio: [] };
    }

    var intervalMs = getIntervalMs();
    var result;
    if (intervalMs <= 1000) {
      result = trimForDisplay(raw);
    } else {
      result = downsample(raw, intervalMs);
    }
    return padBuffer(result, intervalMs);
  }

  function updateCharts(buf) {
    var labels = buf.labels;
    var hits = buf.hits;
    var misses = buf.misses;
    var size = buf.size;
    var latency = buf.latency;

    if (hitMissChart) {
      hitMissChart.data.labels = labels;
      hitMissChart.data.datasets[0].data = hits;
      hitMissChart.data.datasets[1].data = misses;
      hitMissChart.update();
    }

    var lastRatio = buf.hitRatio.length > 0 ? buf.hitRatio[buf.hitRatio.length - 1] : 0;
    var pct = (lastRatio * 100).toFixed(1);
    if (hitRatioValue) { hitRatioValue.textContent = pct + '%'; }
    if (hitRatioChart) {
      hitRatioChart.data.datasets[0].data = [lastRatio * 100, (1 - lastRatio) * 100];
      hitRatioChart.update();
    }

    if (sizeChart) {
      sizeChart.data.labels = labels;
      sizeChart.data.datasets[0].data = size;
      sizeChart.update();
    }

    if (latencyChart) {
      latencyChart.data.labels = labels;
      latencyChart.data.datasets[0].data = latency;
      latencyChart.update();
    }
  }

  function refreshDisplay() {
    updateCharts(getDisplayBuffer());
  }

  function updateSummaryTable(caches) {
    summaryBody.innerHTML = '';
    for (const c of caches) {
      const tr = document.createElement('tr');
      tr.innerHTML =
        '<td>' + c.cacheName + '</td>' +
        '<td>' + c.hitCount + '</td>' +
        '<td>' + c.missCount + '</td>' +
        '<td>' + (c.hitRatio * 100).toFixed(1) + '%</td>' +
        '<td>' + c.putCount + '</td>' +
        '<td>' + c.evictionCount + '</td>' +
        '<td>' + c.size + '</td>' +
        '<td>' + c.averageGetTime.toFixed(2) + '</td>';
      summaryBody.appendChild(tr);
    }
  }

  function updateDropdown(caches) {
    const current = cacheSelect.value;
    const names = caches.map(function (c) { return c.cacheName; });
    for (const name of names) {
      let found = false;
      for (let i = 0; i < cacheSelect.options.length; i++) {
        if (cacheSelect.options[i].value === name) { found = true; break; }
      }
      if (!found) {
        const opt = document.createElement('option');
        opt.value = name;
        opt.textContent = name;
        cacheSelect.appendChild(opt);
      }
    }
    if (current) { cacheSelect.value = current; }
  }

  function saveHistory() {
    vscode.postMessage({ command: 'saveHistory', data: buffers });
  }

  function clearAllBuffers() {
    buffers = {};
    cacheSelect.innerHTML = '<option value="__all__">All Caches</option>';
    var empty = padBuffer({ labels: [], hits: [], misses: [], size: [], latency: [], hitRatio: [] }, getIntervalMs());
    if (hitMissChart) {
      hitMissChart.data.labels = empty.labels;
      hitMissChart.data.datasets[0].data = empty.hits;
      hitMissChart.data.datasets[1].data = empty.misses;
      hitMissChart.update();
    }
    if (sizeChart) {
      sizeChart.data.labels = empty.labels;
      sizeChart.data.datasets[0].data = empty.size;
      sizeChart.update();
    }
    if (latencyChart) {
      latencyChart.data.labels = empty.labels;
      latencyChart.data.datasets[0].data = empty.latency;
      latencyChart.update();
    }
    if (hitRatioChart) {
      hitRatioChart.data.datasets[0].data = [0, 100];
      hitRatioChart.update();
    }
    if (hitRatioValue) { hitRatioValue.textContent = '--%'; }
    summaryBody.innerHTML = '';
    statusEl.textContent = 'History cleared.';
    dashboardReadyTime = Date.now();
    activeAlerts = [];
    alertsDismissed = false;
    lastAlertSignature = '';
    hideAlertBanner();
    vscode.postMessage({ command: 'clearHistory' });
  }

  function showAlertBanner(alerts) {
    if (!alertBanner || !alerts || alerts.length === 0) {
      hideAlertBanner();
      return;
    }
    var sig = alerts.map(function (a) { return a.type + ':' + a.cacheName; }).sort().join('|');
    if (alertsDismissed && sig === lastAlertSignature) return;
    alertsDismissed = false;
    lastAlertSignature = sig;

    alertBanner.innerHTML = '';
    var dismissBtn = document.createElement('button');
    dismissBtn.className = 'dismiss-btn';
    dismissBtn.textContent = 'x';
    dismissBtn.addEventListener('click', function () {
      alertBanner.innerHTML = '';
      alertsDismissed = true;
    });
    alertBanner.appendChild(dismissBtn);
    for (var i = 0; i < alerts.length; i++) {
      var item = document.createElement('div');
      item.className = 'alert-item';
      item.textContent = alerts[i].message;
      alertBanner.appendChild(item);
    }
    // CSS :not(:empty) handles visibility
  }

  function hideAlertBanner() {
    if (alertBanner) {
      alertBanner.innerHTML = '';
    }
  }

  function highlightTableRows(alerts) {
    var alertedCaches = {};
    for (var i = 0; i < alerts.length; i++) {
      alertedCaches[alerts[i].cacheName] = true;
    }
    var rows = summaryBody.getElementsByTagName('tr');
    for (var r = 0; r < rows.length; r++) {
      var firstCell = rows[r].getElementsByTagName('td')[0];
      if (firstCell && alertedCaches[firstCell.textContent]) {
        rows[r].classList.add('alert-row');
      } else {
        rows[r].classList.remove('alert-row');
      }
    }
  }

  function restoreBuffers(saved) {
    buffers = saved;
    // Ensure all buffers have timestamps (backwards compat with old saved data)
    var names = Object.keys(buffers);
    for (var i = 0; i < names.length; i++) {
      var b = buffers[names[i]];
      if (!b.timestamps) {
        b.timestamps = [];
        // Generate synthetic timestamps from labels if possible
        for (var j = 0; j < b.labels.length; j++) {
          b.timestamps.push(Date.now() - (b.labels.length - j) * 2000);
        }
      }
      if (!b.labels && b.timestamps) {
        b.labels = b.timestamps.map(function (t) { return new Date(t).toLocaleTimeString(); });
      }
      var opt = document.createElement('option');
      opt.value = names[i];
      opt.textContent = names[i];
      cacheSelect.appendChild(opt);
    }
    if (names.length > 0) {
      refreshDisplay();
      statusEl.textContent = 'History restored (' + names.length + ' cache(s)).';
    }
  }

  window.addEventListener('message', function (event) {
    try {
    const message = event.data;
    if (message.type === 'configUpdate') {
      if (message.chartDisplayPoints && message.chartDisplayPoints >= 10) {
        MAX_DISPLAY_POINTS = message.chartDisplayPoints;
        refreshDisplay();
      }
    } else if (message.type === 'alertsState') {
      alertsEnabled = message.enabled;
      alertsToggle.classList.toggle('on', alertsEnabled);
      if (!alertsEnabled) {
        activeAlerts = [];
        hideAlertBanner();
        highlightTableRows([]);
      }
    } else if (message.type === 'restoreHistory') {
      restoreBuffers(message.data);
    } else if (message.type === 'snapshot') {
      const snapshot = message.data;
      const caches = snapshot.caches;

      var providerLabel = '';
      if (snapshot.cacheProvider === 'caffeine') {
        providerLabel = ' | Caffeine';
      } else if (snapshot.ehcacheVersion) {
        providerLabel = ' | EHCache ' + snapshot.ehcacheVersion;
      }
      statusEl.textContent = 'Last update: ' + new Date(snapshot.collectedAt).toLocaleTimeString() +
        ' | Mode: ' + snapshot.mode + providerLabel +
        ' | ' + caches.length + ' cache(s)';

      updateDropdown(caches);
      updateSummaryTable(caches);

      for (const c of caches) {
        const buf = ensureBuffer(c.cacheName);
        pushPoint(buf, c);
      }

      saveHistory();
      refreshDisplay();

      // Handle alerts — skip when disabled, during warmup, or when empty
      var incomingAlerts = message.alerts || [];
      if (!alertsEnabled || Date.now() - dashboardReadyTime < ALERT_WARMUP_MS || incomingAlerts.length === 0) {
        activeAlerts = [];
        hideAlertBanner();
        highlightTableRows([]);
      } else {
        activeAlerts = incomingAlerts;
        showAlertBanner(activeAlerts);
        highlightTableRows(activeAlerts);
      }
    }
    } catch (err) {
      vscode.postMessage({ command: 'log', text: 'Message handler error: ' + (err.message || err) });
    }
  });

  if (refreshBtn) {
    refreshBtn.addEventListener('click', function () {
      vscode.postMessage({ command: 'refresh' });
    });
  }

  if (clearBtn) {
    clearBtn.addEventListener('click', function () {
      clearAllBuffers();
    });
  }

  if (alertsToggle) {
    alertsToggle.addEventListener('click', function () {
    alertsEnabled = !alertsEnabled;
    alertsToggle.classList.toggle('on', alertsEnabled);
    vscode.postMessage({ command: 'toggleAlerts', enabled: alertsEnabled });
    if (!alertsEnabled) {
      activeAlerts = [];
      hideAlertBanner();
      highlightTableRows([]);
    }
    });
  }

  if (cacheSelect) {
    cacheSelect.addEventListener('change', function () {
      refreshDisplay();
    });
  }

  if (intervalSelect) {
    intervalSelect.addEventListener('change', function () {
      refreshDisplay();
    });
  }
})();
