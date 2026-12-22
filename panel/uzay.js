// 3B Müşteri Uzayı & Etkileşimli Korelasyon Ağ Haritası
(function () {
  const CLUSTER_STYLE = {
    0: {
      name: 'Premium',
      label: 'Sadık Müşteri Kümesi',
      core: '#fff8d4',
      mid: '#f7cf64',
      glow: 'rgba(246, 189, 66, 0.28)',
      edge: 'rgba(247, 207, 100, 0.88)',
      halo: 'rgba(247, 207, 100, 0.28)',
    },
    1: {
      name: 'Yeni',
      label: 'Yeni Müşteri Kümesi',
      core: '#e8faff',
      mid: '#54c6ff',
      glow: 'rgba(66, 178, 255, 0.26)',
      edge: 'rgba(92, 204, 255, 0.86)',
      halo: 'rgba(84, 198, 255, 0.25)',
    },
    2: {
      name: 'Standart',
      label: 'Standart Müşteri Kümesi',
      core: '#ffffff',
      mid: '#d7e5f7',
      glow: 'rgba(195, 218, 248, 0.22)',
      edge: 'rgba(216, 232, 252, 0.82)',
      halo: 'rgba(215, 230, 248, 0.22)',
    },
  };

  const CLUSTER_CENTERS = {
    0: [-0.52, 0.24, 0.30],
    1: [0.58, -0.14, 0.24],
    2: [-0.06, -0.48, -0.34],
  };

  const CLUSTER_FILTERS = [
    { key: '', label: 'Tümü' },
    { key: '0', label: 'Premium (Sarı)' },
    { key: '1', label: 'Yeni (Mavi)' },
    { key: '2', label: 'Standart (Beyaz)' },
  ];

  const BEHAVIOR_FILTERS = [
    { key: '', label: 'Tümü' },
    { key: '0', label: 'Küme 1 (Sarı)' },
    { key: '1', label: 'Küme 2 (Mavi)' },
    { key: '2', label: 'Küme 3 (Beyaz)' },
  ];

  const CORR_STEPS = [
    { value: 0.60, label: '0,60' },
    { value: 0.70, label: '0,70' },
    { value: 0.80, label: '0,80' },
    { value: 0.85, label: '0,85' },
    { value: 0.0, label: 'yok' },
  ];

  const POINT_STEP = 10;
  const MAX_POINTS = 1500;
  const trainingNumber = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 2 });

  function makeGlowSprite(core, mid, glow) {
    const size = 96;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const g = c.getContext('2d');
    const half = size / 2;
    const grad = g.createRadialGradient(half, half, 0.5, half, half, half);
    grad.addColorStop(0.0, '#ffffff');
    grad.addColorStop(0.14, core);
    grad.addColorStop(0.28, mid);
    grad.addColorStop(0.54, glow);
    grad.addColorStop(1.0, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
    return c;
  }

  function uniquenessTier(score) {
    if (score >= 0.80) return 'Yüksek';
    if (score >= 0.55) return 'Orta';
    return 'Düşük';
  }

  function formatNumber(n) {
    return Number(n || 0).toLocaleString('tr-TR');
  }

  function createCustomerSpace({ onSelect, onDeselect, onSubtitle }) {
    const stage = document.getElementById('space-stage');
    const canvas = document.getElementById('space-canvas');
    if (!stage || !canvas) return null;
    const ctx = canvas.getContext('2d');

    const elFps = document.getElementById('space-fps');
    const elChip = document.getElementById('space-cluster-chip');
    const elBehavior = document.getElementById('space-behavior-btn');
    const elDemoStatus = document.getElementById('space-demo-status');
    const elTraining = document.getElementById('space-training-status');
    const elTrainingDetails = document.getElementById('space-training-details');
    const elTrainingShift = document.getElementById('space-training-shift');
    const elTrainingClusters = document.getElementById('space-training-clusters');
    const elColorLegend = document.getElementById('space-color-legend');
    const elSizeLegend = document.getElementById('space-size-legend');
    const elAutoRotate = document.getElementById('space-autorotate-btn');
    const elZoomMain = document.getElementById('space-zoom-label');
    const elZoomIn = document.getElementById('space-zoom-in-btn');
    const elZoomPlus = document.getElementById('space-zoom-plus');
    const elZoomMinus = document.getElementById('space-zoom-minus');
    const elReset = document.getElementById('space-reset-btn');
    const elCorrBtn = document.getElementById('space-corr-btn');
    const elCorrLabel = document.getElementById('space-corr-label');
    const elGroupBtn = document.getElementById('space-group-btn');
    const elLoadMore = document.getElementById('space-load-more');
    const elLoadLess = document.getElementById('space-load-less');
    const elLoadForm = document.getElementById('space-load-form');
    const elLoadCount = document.getElementById('space-load-count');
    const elLoadApply = document.getElementById('space-load-apply');
    const label = node => node.ad || node.id;
    const elLoadSummary = document.getElementById('space-load-summary');
    const elCallout = document.getElementById('space-callout');
    const elCalloutTitle = document.getElementById('callout-title');
    const elCalloutId = document.getElementById('callout-id');
    const elCalloutSegment = document.getElementById('callout-segment');
    const elCalloutUniqueness = document.getElementById('callout-uniqueness');
    const elCalloutEdges = document.getElementById('callout-edges');
    const elCalloutStrongest = document.getElementById('callout-strongest');
    const elCalloutNeighbors = document.getElementById('callout-neighbors');
    const elHoverTip = document.getElementById('space-hover-tip');
    const elEmpty = document.getElementById('space-empty');

    const sprites = {
      0: makeGlowSprite(CLUSTER_STYLE[0].core, CLUSTER_STYLE[0].mid, CLUSTER_STYLE[0].glow),
      1: makeGlowSprite(CLUSTER_STYLE[1].core, CLUSTER_STYLE[1].mid, CLUSTER_STYLE[1].glow),
      2: makeGlowSprite(CLUSTER_STYLE[2].core, CLUSTER_STYLE[2].mid, CLUSTER_STYLE[2].glow),
    };

    // Derin uzay yıldız tozu (deterministik)
    const stars = [];
    for (let i = 0; i < 190; i++) {
      const a = (i * 137.508) % 360;
      const r = Math.sqrt((i + 1) / 190);
      stars.push({
        x: Math.cos(a) * r * 1.15,
        y: Math.sin(a * 1.3) * r * 1.15,
        size: 0.6 + (i % 5) * 0.28,
        alpha: 0.12 + (i % 7) * 0.055,
        phase: i * 0.43,
        tint: i % 9 === 0 ? '#9ed4ff' : i % 13 === 0 ? '#ffe6a3' : '#d8e6f8',
      });
    }

    const state = {
      visible: true,
      width: 960,
      height: 540,
      dpr: Math.min(window.devicePixelRatio || 1, 2),
      limit: 300,
      clusterIdx: 0,
      behavior: false,
      training: null,
      corrIdx: 0,
      groupMode: false,
      groupFactor: 0,
      autoRotate: true,
      search: '',
      selectedId: 'demo-musteri-001',
      hoveredId: null,
      loading: false,
      fetchVersion: 0,
      pendingSearchFocus: false,

      // Veri
      totalCustomers: 0,
      spaceTotal: 0,
      filterTotal: 0,
      nodes: [],
      nodeMap: new Map(),
      displayOffsets: new Map(),
      duplicateNames: new Set(),
      edges: [],
      adjacency: new Map(),

      // 3B Kamera
      rotY: -0.42,
      rotX: 0.24,
      targetRotY: -0.42,
      targetRotX: 0.24,
      velY: 0,
      velX: 0,
      zoom: 1.28,
      targetZoom: 1.28,
      panX: 0,
      panY: 0,
      targetPanX: 0,
      targetPanY: 0,

      // Etkileşim
      dragging: false,
      panning: false,
      moved: false,
      lastX: 0,
      lastY: 0,

      // Ekran koordinatları
      projected: [],
      projectedMap: new Map(),

      // FPS ölçümü
      frames: 0,
      fpsTime: performance.now(),
      rafId: 0,
    };

    function resize() {
      const rect = stage.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      state.width = rect.width;
      state.height = rect.height;
      state.dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(rect.width * state.dpr);
      canvas.height = Math.round(rect.height * state.dpr);
    }

    const ro = new ResizeObserver(resize);
    ro.observe(stage);
    resize();

    function currentCluster() {
      return (state.behavior ? BEHAVIOR_FILTERS : CLUSTER_FILTERS)[state.clusterIdx];
    }

    function clusterCenter(id) {
      return state.behavior ? state.training?.harita_merkezleri[id] : CLUSTER_CENTERS[id];
    }

    function currentCorr() {
      return CORR_STEPS[state.corrIdx];
    }

    function pointLimit() {
      return Math.min(MAX_POINTS, state.filterTotal);
    }

    function updateControlsUI() {
      if (elChip) {
        elChip.replaceChildren('Küme: ', Object.assign(document.createElement('b'), { textContent: currentCluster().label }));
      }
      if (elCorrLabel) {
        elCorrLabel.textContent = 'Bağ eşiği: ' + currentCorr().label;
      }
      if (elAutoRotate) {
        elAutoRotate.setAttribute('aria-pressed', String(state.autoRotate));
      }
      if (elGroupBtn) {
        elGroupBtn.setAttribute('aria-pressed', String(state.groupMode));
      }
      const shown = state.nodes.length;
      const max = pointLimit();
      elLoadLess.disabled = state.loading || shown <= 1;
      elLoadMore.disabled = state.loading || shown >= max;
      elLoadCount.disabled = elLoadApply.disabled = state.loading || max === 0;
      if (!state.loading) {
        elLoadCount.max = String(max);
        if (document.activeElement !== elLoadCount) elLoadCount.value = shown ? String(shown) : '';
        const cap = max < state.filterTotal ? ` · En çok ${formatNumber(max)} gösterilebilir` : '';
        elLoadSummary.textContent = `${formatNumber(shown)} / ${formatNumber(state.filterTotal)} nokta${cap}`;
      }
      if (onSubtitle) {
        onSubtitle(state.totalCustomers);
      }
    }

    function updateTrainingUI(clusters) {
      elDemoStatus.hidden = state.behavior;
      elTraining.hidden = !state.behavior;
      elTrainingDetails.hidden = !state.training;
      if (!state.behavior) {
        elDemoStatus.textContent = `Demo haritasında ${formatNumber(state.spaceTotal)} konum var. Müşteri listesinde ${formatNumber(state.totalCustomers)} kayıt var.`;
        return;
      }
      if (!state.training) {
        elTraining.textContent = 'İlk eğitim bekleniyor. Eğitim için en az üç farklı müşteri davranış profili gerekli.';
        return;
      }
      const { algoritma, kosu_id, egitim_zamani, musteri_sayisi, merkezler, onceki_kosu_id, ortalama_merkez_kaymasi } = state.training;
      const date = new Date(egitim_zamani).toLocaleString('tr-TR');
      elTraining.textContent = `${algoritma} koşusu #${kosu_id} · ${date} · Eğitim kapsamı ${formatNumber(musteri_sayisi)} / ${formatNumber(state.totalCustomers)} kayıtlı müşteri`;
      elTrainingShift.textContent = onceki_kosu_id === undefined
        ? 'Önceki koşuyla karşılaştırma, bir sonraki eğitim tamamlandığında görünür.'
        : `#${onceki_kosu_id} numaralı koşuya göre ortalama merkez kayması ${trainingNumber.format(ortalama_merkez_kaymasi)} (log ölçeği).`;
      elTrainingClusters.replaceChildren(...clusters.map(({ id, ad, sayi }) => {
        const row = document.createElement('tr');
        const header = document.createElement('th');
        header.scope = 'row';
        header.textContent = ad;
        row.append(header);
        for (const value of [sayi, ...merkezler[id].map(center => Math.max(0, Math.expm1(center)))]) {
          row.insertCell().textContent = trainingNumber.format(value);
        }
        return row;
      }));
    }

    function displayLabel(node) {
      if (!node) return '';
      if (!node.ad) return node.id;
      return state.duplicateNames.has(node.ad) ? `${node.ad} (${node.id})` : node.ad;
    }

    function neighborLabel(id, ad) {
      const node = state.nodeMap.get(id);
      if (node) return displayLabel(node);
      if (!ad) return id;
      return state.duplicateNames.has(ad) ? `${ad} (${id})` : ad;
    }

    function computeDisplayLayout() {
      state.displayOffsets.clear();
      state.duplicateNames.clear();

      const nameCounts = new Map();
      const buckets = new Map();
      for (const node of state.nodes) {
        if (node.ad) {
          nameCounts.set(node.ad, (nameCounts.get(node.ad) || 0) + 1);
        }
        const key = `${node.x.toFixed(4)}|${node.y.toFixed(4)}|${node.z.toFixed(4)}`;
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(node);
      }
      for (const [name, count] of nameCounts) {
        if (count > 1) state.duplicateNames.add(name);
      }

      // Aynı davranış koordinatına düşen müşterileri deterministik 3B küre üzerinde ayrıştır.
      const goldenAngle = Math.PI * (3 - Math.sqrt(5));
      for (const group of buckets.values()) {
        if (group.length <= 1) continue;
        group.sort((a, b) => a.id.localeCompare(b.id));
        const radius = Math.min(0.24, 0.075 + 0.028 * Math.sqrt(group.length));
        for (let i = 0; i < group.length; i++) {
          const yOff = 1 - ((i + 0.5) / group.length) * 2;
          const r = Math.sqrt(Math.max(0, 1 - yOff * yOff));
          const theta = goldenAngle * i;
          state.displayOffsets.set(group[i].id, [
            Math.cos(theta) * r * radius,
            yOff * radius,
            Math.sin(theta) * r * radius,
          ]);
        }
      }
    }

    function updateCallout(node, sx, sy) {
      if (!node || !state.visible) {
        elCallout.hidden = true;
        return;
      }
      elCallout.hidden = false;
      elCalloutTitle.textContent = label(node) + ' · seçili';
      if (elCalloutId) {
        elCalloutId.textContent = 'Müşteri no: ' + node.id;
      }
      elCalloutSegment.textContent = state.behavior ? node.segment_etiketi : 'Segment: ' + node.segment_etiketi;
      const pct = Math.round(node.uniqueness_score * 100);
      elCalloutUniqueness.textContent = state.behavior
        ? 'Küme merkezinden uzaklık: ' + uniquenessTier(node.uniqueness_score)
        : 'Veri özgünlüğü: %' + pct + ' (' + uniquenessTier(node.uniqueness_score) + ')';
      const visibleRels = (state.adjacency.get(node.id) || [])
        .map(edge => {
          const otherId = edge.kaynak === node.id ? edge.hedef : edge.kaynak;
          return { id: otherId, name: neighborLabel(otherId, null), weight: edge.weight };
        })
        .sort((a, b) => b.weight - a.weight || a.name.localeCompare(b.name, 'tr'));

      elCalloutEdges.textContent = visibleRels.length && visibleRels.length !== node.bag_sayisi
        ? `Bağlı müşteri: ${formatNumber(visibleRels.length)} (toplam ${formatNumber(node.bag_sayisi)})`
        : 'Bağlı müşteri: ' + formatNumber(node.bag_sayisi);
      if (node.en_guclu_bag) {
        const bestName = neighborLabel(node.en_guclu_bag.hedef, node.en_guclu_bag.ad);
        elCalloutStrongest.textContent =
          'En güçlü bağ: ' + bestName + ' (' + node.en_guclu_bag.weight.toFixed(2) + ')';
      } else {
        elCalloutStrongest.textContent = 'En güçlü bağ: bu eşikte yok';
      }

      if (elCalloutNeighbors) {
        const shownRels = visibleRels.slice(0, 8);
        if (shownRels.length) {
          const head = document.createElement('div');
          head.className = 'space-callout-neighbors-head';
          head.textContent = visibleRels.length > shownRels.length
            ? `İlişkili müşteriler (ilk ${shownRels.length} / ${visibleRels.length}):`
            : `İlişkili müşteriler (${shownRels.length}):`;
          const list = document.createElement('ul');
          for (const rel of shownRels) {
            const li = document.createElement('li');
            const nameSpan = document.createElement('span');
            nameSpan.textContent = rel.name;
            const scoreSpan = document.createElement('span');
            scoreSpan.className = 'rel-score';
            scoreSpan.textContent = rel.weight.toFixed(2);
            li.append(nameSpan, scoreSpan);
            list.append(li);
          }
          elCalloutNeighbors.replaceChildren(head, list);
          elCalloutNeighbors.hidden = false;
        } else {
          elCalloutNeighbors.hidden = true;
          elCalloutNeighbors.replaceChildren();
        }
      }

      const cardW = elCallout.offsetWidth || 268;
      const cardH = elCallout.offsetHeight || 118;
      const pad = 16;
      const leftSafe = state.width >= 760 ? 228 : pad;
      const rightLimit = state.width - cardW - pad;
      const preferRight = sx + 26 + cardW <= state.width - pad || sx - cardW - 26 < leftSafe;
      let left = preferRight ? sx + 26 : sx - cardW - 26;
      left = Math.max(leftSafe, Math.min(Math.max(leftSafe, rightLimit), left));
      let top = sy - cardH * 0.45;
      top = Math.max(60, Math.min(state.height - cardH - 90, top));

      elCallout.style.left = Math.round(left) + 'px';
      elCallout.style.top = Math.round(top) + 'px';

      const anchorRightSide = left >= sx;
      return {
        anchorX: anchorRightSide ? left : left + cardW,
        anchorY: top + cardH * 0.45,
      };
    }

    function buildAdjacency() {
      state.adjacency.clear();
      for (const edge of state.edges) {
        if (!state.adjacency.has(edge.kaynak)) state.adjacency.set(edge.kaynak, []);
        if (!state.adjacency.has(edge.hedef)) state.adjacency.set(edge.hedef, []);
        state.adjacency.get(edge.kaynak).push(edge);
        state.adjacency.get(edge.hedef).push(edge);
      }
    }

    async function fetchSpace() {
      const version = ++state.fetchVersion;
      state.loading = true;
      updateControlsUI();
      if (!state.nodes.length) {
        elEmpty.hidden = false;
        elEmpty.textContent = 'Harita yükleniyor…';
      }
      try {
        const params = new URLSearchParams({
          limit: String(state.limit),
          min_weight: String(currentCorr().value),
          kume: currentCluster().key,
          ara: state.search,
          secili: state.selectedId || '',
          gorunum: state.behavior ? 'davranis' : 'demo',
        });
        const response = await fetch('/musteri-uzayi?' + params.toString());
        const data = await response.json();
        if (version !== state.fetchVersion) return;
        if (!response.ok) throw new Error(data.mesaj || 'Uzay verisi alınamadı');

        state.totalCustomers = data.toplam_musteri || 0;
        state.spaceTotal = data.uzay_toplam || 0;
        state.filterTotal = data.filtre_toplam || 0;
        state.training = data.egitim || null;
        updateTrainingUI(data.kumeler || []);
        state.nodes = data.dugumler || [];
        state.edges = data.baglar || [];
        state.nodeMap = new Map(state.nodes.map(n => [n.id, n]));
        computeDisplayLayout();
        buildAdjacency();
        if (!state.nodes.length) {
          elEmpty.hidden = false;
          elEmpty.textContent = state.behavior && !state.training
            ? 'Henüz eğitilmiş bir davranış haritası yok.'
            : 'Haritada gösterilecek müşteri konumu yok.';
        } else {
          elEmpty.hidden = true;
        }
        if (state.pendingSearchFocus && state.visible) {
          state.pendingSearchFocus = false;
          focusSearchMatch();
        } else if (state.selectedId && state.nodeMap.has(state.selectedId) && state.focusAfterLoad) {
          state.focusAfterLoad = false;
          focusNode(state.selectedId);
        }
      } catch {
        if (version === state.fetchVersion && !state.nodes.length) {
          if (state.behavior) elTraining.textContent = 'Eğitim durumu alınamadı.';
          elEmpty.hidden = false;
          elEmpty.textContent = 'Harita verisi alınamadı. Sayfayı yenileyip tekrar deneyin.';
        }
      } finally {
        if (version === state.fetchVersion) {
          state.loading = false;
          updateControlsUI();
        }
      }
    }

    function worldPos(node) {
      const offset = state.displayOffsets.get(node.id);
      const bx = offset ? node.x + offset[0] : node.x;
      const by = offset ? node.y + offset[1] : node.y;
      const bz = offset ? node.z + offset[2] : node.z;
      if (state.groupFactor <= 0.001) {
        return [bx, by, bz];
      }
      const center = clusterCenter(node.cluster_id) || [0, 0, 0];
      const push = 0.56 * state.groupFactor;
      return [
        bx + center[0] * push,
        by + center[1] * push,
        bz + center[2] * push,
      ];
    }

    function projectPoint(x, y, z, cosY, sinY, cosX, sinX, cx, cy, scale) {
      // Y ekseni etrafında dönme
      const x1 = x * cosY - z * sinY;
      const z1 = x * sinY + z * cosY;
      // X ekseni etrafında dönme
      const y2 = y * cosX - z1 * sinX;
      const z2 = y * sinX + z1 * cosX;

      const cameraDist = 3.65;
      const depth = cameraDist + z2;
      if (depth <= 0.25) return null;
      const p = scale / depth;
      return {
        sx: cx + x1 * p,
        sy: cy - y2 * p,
        z: z2,
        scale: p,
      };
    }

    function drawArrowAxis(ctx, origin, tip, label1, label2, alignRight) {
      if (!origin || !tip) return;
      ctx.save();
      ctx.strokeStyle = 'rgba(148, 178, 214, 0.34)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(origin.sx, origin.sy);
      ctx.lineTo(tip.sx, tip.sy);
      ctx.stroke();

      const dx = tip.sx - origin.sx;
      const dy = tip.sy - origin.sy;
      const len = Math.hypot(dx, dy) || 1;
      const ux = dx / len;
      const uy = dy / len;
      const ah = 7;
      ctx.fillStyle = 'rgba(170, 200, 235, 0.52)';
      ctx.beginPath();
      ctx.moveTo(tip.sx, tip.sy);
      ctx.lineTo(tip.sx - ux * ah - uy * 3.5, tip.sy - uy * ah + ux * 3.5);
      ctx.lineTo(tip.sx - ux * ah + uy * 3.5, tip.sy - uy * ah - ux * 3.5);
      ctx.closePath();
      ctx.fill();

      ctx.font = '500 12px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = 'rgba(182, 206, 234, 0.72)';
      const lx = tip.sx + ux * 12;
      const ly = tip.sy + uy * 12;
      ctx.textAlign = alignRight ? 'right' : 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label1, lx, ly);
      if (label2) {
        ctx.font = '400 11px system-ui, -apple-system, sans-serif';
        ctx.fillStyle = 'rgba(150, 178, 210, 0.62)';
        ctx.fillText(label2, lx, ly + 15);
      }
      ctx.restore();
    }

    function drawScene(now) {
      state.rafId = requestAnimationFrame(drawScene);
      if (!state.visible) return;

      // FPS güncelle
      state.frames++;
      if (now - state.fpsTime >= 500) {
        const fps = Math.min(60, Math.round((state.frames * 1000) / (now - state.fpsTime)));
        if (elFps) elFps.textContent = String(fps);
        state.frames = 0;
        state.fpsTime = now;
      }

      // Yumuşak animasyonlar
      const targetGroup = state.groupMode ? 1 : 0;
      state.groupFactor += (targetGroup - state.groupFactor) * 0.08;

      if (state.autoRotate && !state.dragging) {
        state.targetRotY += 0.0022;
      }
      if (!state.dragging) {
        state.targetRotY += state.velY;
        state.targetRotX += state.velX;
        state.velY *= 0.92;
        state.velX *= 0.92;
      }
      state.targetRotX = Math.max(-1.25, Math.min(1.25, state.targetRotX));
      state.rotY += (state.targetRotY - state.rotY) * 0.14;
      state.rotX += (state.targetRotX - state.rotX) * 0.14;
      state.zoom += (state.targetZoom - state.zoom) * 0.14;
      state.panX += (state.targetPanX - state.panX) * 0.14;
      state.panY += (state.targetPanY - state.panY) * 0.14;

      const w = state.width;
      const h = state.height;
      ctx.save();
      ctx.scale(state.dpr, state.dpr);
      ctx.clearRect(0, 0, w, h);

      // Arka plan yumuşak nebula ışıltısı
      const cx = w * 0.5 + state.panX;
      const cy = h * 0.52 + state.panY;
      const nebula = ctx.createRadialGradient(cx, cy, 12, cx, cy, Math.max(w, h) * 0.58);
      nebula.addColorStop(0, 'rgba(30, 68, 112, 0.24)');
      nebula.addColorStop(0.45, 'rgba(13, 30, 56, 0.14)');
      nebula.addColorStop(1, 'rgba(4, 9, 18, 0)');
      ctx.fillStyle = nebula;
      ctx.fillRect(0, 0, w, h);

      // Arka plan yıldız tozu (hafif paralaks)
      for (const s of stars) {
        const sx = w * 0.5 + (s.x * w * 0.48) + Math.sin(state.rotY * 0.6 + s.phase) * 14;
        const sy = h * 0.5 + (s.y * h * 0.48) + Math.cos(state.rotX * 0.6 + s.phase) * 10;
        const twinkle = 0.72 + 0.28 * Math.sin(now * 0.0018 + s.phase);
        ctx.globalAlpha = s.alpha * twinkle;
        ctx.fillStyle = s.tint;
        ctx.beginPath();
        ctx.arc(sx, sy, s.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      const cosY = Math.cos(state.rotY);
      const sinY = Math.sin(state.rotY);
      const cosX = Math.cos(state.rotX);
      const sinX = Math.sin(state.rotX);
      const baseScale = Math.min(w, h) * 0.70 * state.zoom;

      // 3B Koordinat Eksenleri
      const origin = projectPoint(0, 0, 0, cosY, sinY, cosX, sinX, cx, cy, baseScale);
      const axisLen = 1.32;
      const tipZ = projectPoint(0, axisLen, 0, cosY, sinY, cosX, sinX, cx, cy, baseScale);
      const negZ = projectPoint(0, -axisLen * 0.85, 0, cosY, sinY, cosX, sinX, cx, cy, baseScale);
      const tipX = projectPoint(axisLen, -0.18, 0.12, cosY, sinY, cosX, sinX, cx, cy, baseScale);
      const negX = projectPoint(-axisLen * 0.85, 0.14, -0.1, cosY, sinY, cosX, sinX, cx, cy, baseScale);
      const tipY = projectPoint(-0.22, -0.25, axisLen, cosY, sinY, cosX, sinX, cx, cy, baseScale);
      const negY = projectPoint(0.18, 0.2, -axisLen * 0.85, cosY, sinY, cosX, sinX, cx, cy, baseScale);

      // Eksenlerin negatif uzantıları (ince kesik çizgi)
      ctx.save();
      ctx.strokeStyle = 'rgba(130, 162, 200, 0.18)';
      ctx.lineWidth = 1;
      for (const neg of [negZ, negX, negY]) {
        if (origin && neg) {
          ctx.beginPath();
          ctx.moveTo(origin.sx, origin.sy);
          ctx.lineTo(neg.sx, neg.sy);
          ctx.stroke();
        }
      }
      ctx.restore();

      drawArrowAxis(ctx, origin, tipZ, state.behavior ? 'Y: Sepete ekleme' : 'Z: Veri Özgünlüğü', state.behavior ? '(log ölçeği)' : '(Eksen 3)', false);
      drawArrowAxis(ctx, origin, tipX, state.behavior ? 'X: Ürün görüntüleme' : 'X: Davranışsal Benzerlik', state.behavior ? '(log ölçeği)' : '(Eksen 1)', false);
      drawArrowAxis(ctx, origin, tipY, state.behavior ? 'Z: Sipariş' : 'Y: Alışveriş Sıklığı', state.behavior ? '(log ölçeği)' : '(Eksen 2)', true);

      // Kümelere göre gruplama modunda hafif küme haleleri
      if (state.groupFactor > 0.04) {
        ctx.save();
        for (const cid of [0, 1, 2]) {
          const c = clusterCenter(cid);
          if (!c) continue;
          const push = 1 + 0.56 * state.groupFactor;
          const p = projectPoint(c[0] * push, c[1] * push, c[2] * push, cosY, sinY, cosX, sinX, cx, cy, baseScale);
          if (!p) continue;
          const style = CLUSTER_STYLE[cid];
          const rad = 64 * (p.scale / 160);
          ctx.strokeStyle = style.halo;
          ctx.lineWidth = 1.2;
          ctx.setLineDash([4, 5]);
          ctx.globalAlpha = state.groupFactor * 0.85;
          ctx.beginPath();
          ctx.arc(p.sx, p.sy, Math.max(24, rad), 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.font = '600 11.5px system-ui, sans-serif';
          ctx.fillStyle = style.mid;
          ctx.textAlign = 'center';
          ctx.fillText(state.behavior ? `Küme ${cid + 1}` : style.name, p.sx, p.sy - Math.max(24, rad) - 8);
        }
        ctx.restore();
      }

      // Tüm düğümleri projekte et
      state.projected.length = 0;
      state.projectedMap.clear();
      const query = state.search.toLowerCase();

      for (const node of state.nodes) {
        const [wx, wy, wz] = worldPos(node);
        const p = projectPoint(wx, wy, wz, cosY, sinY, cosX, sinX, cx, cy, baseScale);
        if (!p) continue;
        const depthFade = Math.max(0.26, Math.min(1.0, (2.2 - p.z) / 3.0));
        const densityScale = state.nodes.length > 450 ? 0.82 : 1.0;
        const baseRadius = (1.6 + node.uniqueness_score * 3.4) * (p.scale / 138) * densityScale;
        const isSelected = node.id === state.selectedId;
        const isHovered = node.id === state.hoveredId;
        const isMatch = query ? node.id.toLocaleLowerCase('tr').includes(query.toLocaleLowerCase('tr'))
          || (node.ad || '').toLocaleLowerCase('tr').includes(query.toLocaleLowerCase('tr')) : false;

        const item = {
          node,
          sx: p.sx,
          sy: p.sy,
          z: p.z,
          scale: p.scale,
          depthFade,
          radius: isSelected
            ? Math.max(6.2, Math.min(11.5, baseRadius * 1.45))
            : Math.max(1.6, Math.min(7.2, baseRadius)),
          isSelected,
          isHovered,
          isMatch,
        };
        state.projected.push(item);
        state.projectedMap.set(node.id, item);
      }

      const activeId = state.hoveredId || state.selectedId;
      const connectedToSelected = new Set();
      if (state.selectedId) {
        const list = state.adjacency.get(state.selectedId) || [];
        for (const e of list) {
          connectedToSelected.add(e.kaynak === state.selectedId ? e.hedef : e.kaynak);
        }
      }

      // 1) Arka plan korelasyon çizgileri
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const edge of state.edges) {
        const a = state.projectedMap.get(edge.kaynak);
        const b = state.projectedMap.get(edge.hedef);
        if (!a || !b) continue;
        const touchesSelected =
          edge.kaynak === state.selectedId || edge.hedef === state.selectedId;
        const touchesHovered =
          state.hoveredId && (edge.kaynak === state.hoveredId || edge.hedef === state.hoveredId);
        if (touchesSelected || touchesHovered) continue;

        const strength = Math.max(0, (edge.weight - 0.55) / 0.45);
        const depthAlpha = Math.min(a.depthFade, b.depthFade);
        const dimForSearch = query && !(a.isMatch || b.isMatch) ? 0.25 : 1;
        const alpha = (0.13 + strength * 0.28) * depthAlpha * dimForSearch;
        const styleA = CLUSTER_STYLE[a.node.cluster_id] || CLUSTER_STYLE[2];
        const styleB = CLUSTER_STYLE[b.node.cluster_id] || CLUSTER_STYLE[2];

        ctx.lineWidth = 0.7 + strength * 1.25;
        if (a.node.cluster_id === b.node.cluster_id) {
          ctx.strokeStyle = styleA.mid;
          ctx.globalAlpha = alpha;
        } else {
          const grad = ctx.createLinearGradient(a.sx, a.sy, b.sx, b.sy);
          grad.addColorStop(0, styleA.mid);
          grad.addColorStop(1, styleB.mid);
          ctx.strokeStyle = grad;
          ctx.globalAlpha = alpha * 0.9;
        }
        ctx.beginPath();
        ctx.moveTo(a.sx, a.sy);
        ctx.lineTo(b.sx, b.sy);
        ctx.stroke();
      }

      // 2) Seçili ve üzerine gelinen düğümün parlak korelasyon ışınları
      const pulseT = (now * 0.00075) % 1;
      for (const edge of state.edges) {
        const isSelEdge = edge.kaynak === state.selectedId || edge.hedef === state.selectedId;
        const isHovEdge =
          state.hoveredId &&
          state.hoveredId !== state.selectedId &&
          (edge.kaynak === state.hoveredId || edge.hedef === state.hoveredId);
        if (!isSelEdge && !isHovEdge) continue;

        const a = state.projectedMap.get(edge.kaynak);
        const b = state.projectedMap.get(edge.hedef);
        if (!a || !b) continue;

        const strength = Math.max(0.15, (edge.weight - 0.58) / 0.42);
        const focusNode = isSelEdge ? state.projectedMap.get(state.selectedId) : state.projectedMap.get(state.hoveredId);
        const otherNode = focusNode === a ? b : a;
        const focusStyle = CLUSTER_STYLE[focusNode.node.cluster_id] || CLUSTER_STYLE[0];
        const otherStyle = CLUSTER_STYLE[otherNode.node.cluster_id] || CLUSTER_STYLE[1];

        const grad = ctx.createLinearGradient(focusNode.sx, focusNode.sy, otherNode.sx, otherNode.sy);
        grad.addColorStop(0, focusStyle.core);
        grad.addColorStop(0.55, focusStyle.mid);
        grad.addColorStop(1, otherStyle.mid);

        // Dış parlama
        ctx.strokeStyle = grad;
        ctx.globalAlpha = (isSelEdge ? 0.28 : 0.20) + strength * 0.22;
        ctx.lineWidth = (isSelEdge ? 3.2 : 2.2) + strength * 3.2;
        ctx.beginPath();
        ctx.moveTo(focusNode.sx, focusNode.sy);
        ctx.lineTo(otherNode.sx, otherNode.sy);
        ctx.stroke();

        // Parlak çekirdek çizgi
        ctx.globalAlpha = (isSelEdge ? 0.62 : 0.48) + strength * 0.34;
        ctx.lineWidth = (isSelEdge ? 1.15 : 0.9) + strength * 1.45;
        ctx.beginPath();
        ctx.moveTo(focusNode.sx, focusNode.sy);
        ctx.lineTo(otherNode.sx, otherNode.sy);
        ctx.stroke();

        // En güçlü seçili bağlarda akan ışık kıvılcımı
        if (isSelEdge && edge.weight >= 0.72) {
          const px = focusNode.sx + (otherNode.sx - focusNode.sx) * pulseT;
          const py = focusNode.sy + (otherNode.sy - focusNode.sy) * pulseT;
          ctx.globalAlpha = 0.85 * Math.sin(pulseT * Math.PI);
          ctx.fillStyle = '#fff9de';
          ctx.beginPath();
          ctx.arc(px, py, 2.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();

      // 3) Düğümleri derinliğe göre sırala (arkadan öne) ve çiz
      state.projected.sort((a, b) => b.z - a.z);

      for (const item of state.projected) {
        const sprite = sprites[item.node.cluster_id] || sprites[2];
        const isNeighbor = connectedToSelected.has(item.node.id);
        let alpha = item.depthFade;
        if (query) {
          alpha = item.isMatch || item.isSelected ? 1 : alpha * 0.22;
        } else if (activeId && !item.isSelected && !item.isHovered && !isNeighbor) {
          alpha *= 0.82;
        }

        const glowSize = item.radius * (item.isSelected ? 6.2 : item.isHovered ? 4.8 : isNeighbor ? 4.2 : 3.1);

        ctx.save();
        ctx.globalCompositeOperation = item.isSelected || item.isHovered || isNeighbor ? 'lighter' : 'screen';
        const glowOpacity = item.isSelected ? 0.96 : item.isHovered ? 0.88 : isNeighbor ? 0.78 : 0.52;
        ctx.globalAlpha = Math.min(1, alpha * glowOpacity);
        ctx.drawImage(sprite, item.sx - glowSize / 2, item.sy - glowSize / 2, glowSize, glowSize);

        // Parlak çekirdek
        const style = CLUSTER_STYLE[item.node.cluster_id] || CLUSTER_STYLE[2];
        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = item.isSelected ? '#fff9d6' : style.core;
        ctx.globalAlpha = Math.min(1, alpha * (item.isSelected ? 1 : 0.88));
        ctx.beginPath();
        ctx.arc(item.sx, item.sy, item.isSelected ? item.radius * 0.72 : item.radius * 0.48, 0, Math.PI * 2);
        ctx.fill();

        // Seçili düğüm halkaları (nefes alan konsantrik çemberler)
        if (item.isSelected) {
          const breath = 1 + 0.14 * Math.sin(now * 0.004);
          ctx.strokeStyle = style.mid;
          ctx.lineWidth = 2.0;
          ctx.globalAlpha = 0.9;
          ctx.beginPath();
          ctx.arc(item.sx, item.sy, item.radius * 1.75 * breath, 0, Math.PI * 2);
          ctx.stroke();

          ctx.lineWidth = 1.2;
          ctx.globalAlpha = 0.42;
          ctx.beginPath();
          ctx.arc(item.sx, item.sy, item.radius * 2.75 * breath, 0, Math.PI * 2);
          ctx.stroke();
        } else if (item.isMatch) {
          ctx.strokeStyle = '#7bf5b8';
          ctx.lineWidth = 1.6;
          ctx.globalAlpha = 0.9;
          ctx.beginPath();
          ctx.arc(item.sx, item.sy, item.radius * 1.9, 0, Math.PI * 2);
          ctx.stroke();
        } else if (item.isHovered) {
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.5;
          ctx.globalAlpha = 0.85;
          ctx.beginPath();
          ctx.arc(item.sx, item.sy, item.radius * 1.8, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }

      // 3.5) Düğüm isim etiketleri ve aktif bağ skorları (çakışmasız)
      const activeFocusId = state.hoveredId || state.selectedId;
      const neighborWeightMap = new Map();
      if (activeFocusId) {
        for (const edge of state.adjacency.get(activeFocusId) || []) {
          const otherId = edge.kaynak === activeFocusId ? edge.hedef : edge.kaynak;
          const prev = neighborWeightMap.get(otherId);
          if (prev === undefined || edge.weight > prev) {
            neighborWeightMap.set(otherId, edge.weight);
          }
        }
      }

      const placedBoxes = [];
      function canPlaceBox(x, y, bw, bh) {
        if (x < 6 || y < 6 || x + bw > w - 6 || y + bh > h - 6) return false;
        for (const box of placedBoxes) {
          if (x < box.x + box.w + 4 && x + bw + 4 > box.x && y < box.y + box.h + 2 && y + bh + 2 > box.y) {
            return false;
          }
        }
        placedBoxes.push({ x, y, w: bw, h: bh });
        return true;
      }

      function drawTag(text, x, y, options) {
        ctx.font = options.font;
        const padX = options.padX || 6;
        const bh = options.height || 18;
        const tw = ctx.measureText(text).width;
        const bw = tw + padX * 2;
        const bx = options.centered ? x - bw / 2 : x;
        const by = y - bh / 2;
        if (!options.force && !canPlaceBox(bx, by, bw, bh)) return;
        if (options.force) placedBoxes.push({ x: bx, y: by, w: bw, h: bh });
        ctx.save();
        ctx.fillStyle = options.bg;
        ctx.beginPath();
        ctx.roundRect(bx, by, bw, bh, 4);
        ctx.fill();
        if (options.border) {
          ctx.strokeStyle = options.border;
          ctx.lineWidth = 1;
          ctx.stroke();
        }
        ctx.fillStyle = options.color;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, bx + padX, y + 0.5);
        ctx.restore();
      }

      // Aktif düğümün bağ çizgileri üzerinde ilişki skorları
      if (activeFocusId) {
        const activeEdges = (state.adjacency.get(activeFocusId) || [])
          .slice()
          .sort((a, b) => b.weight - a.weight)
          .slice(0, 8);
        for (const edge of activeEdges) {
          const a = state.projectedMap.get(edge.kaynak);
          const b = state.projectedMap.get(edge.hedef);
          if (!a || !b) continue;
          if (Math.hypot(b.sx - a.sx, b.sy - a.sy) < 38) continue;
          drawTag(edge.weight.toFixed(2), (a.sx + b.sx) / 2, (a.sy + b.sy) / 2, {
            font: '600 10.5px system-ui, -apple-system, sans-serif',
            bg: 'rgba(10, 20, 36, 0.84)',
            border: 'rgba(247, 207, 100, 0.45)',
            color: '#fff6d6',
            padX: 5,
            height: 16,
            centered: true,
          });
        }
      }

      // Öncelik sırası: seçili/hover -> ilişkili komşular -> öndeki diğer müşteriler
      const labelCandidates = [];
      for (let i = state.projected.length - 1; i >= 0; i--) {
        const item = state.projected[i];
        const relWeight = neighborWeightMap.get(item.node.id);
        let priority = 3;
        if (item.isSelected) priority = 0;
        else if (item.isHovered) priority = 1;
        else if (relWeight !== undefined) priority = 2;
        labelCandidates.push({ item, priority, relWeight });
      }
      labelCandidates.sort((a, b) => {
        if (a.priority !== b.priority) return a.priority - b.priority;
        if (a.priority === 2) return (b.relWeight || 0) - (a.relWeight || 0);
        return a.item.z - b.item.z;
      });

      const maxAmbientLabels = state.nodes.length <= 120 ? state.nodes.length : 28;
      let ambientCount = 0;
      for (const { item, priority, relWeight } of labelCandidates) {
        if (priority === 3 && ambientCount >= maxAmbientLabels) continue;
        const nameText = displayLabel(item.node);
        const shortName = nameText.length > 26 ? nameText.slice(0, 25) + '…' : nameText;
        const tagText = priority === 2 && relWeight !== undefined
          ? `${shortName} (${relWeight.toFixed(2)})`
          : shortName;
        const tx = item.sx + item.radius + 7;
        const ty = item.sy;
        if (priority === 0 || priority === 1) {
          drawTag(tagText, tx, ty, {
            font: '600 11.5px system-ui, -apple-system, sans-serif',
            bg: 'rgba(14, 26, 46, 0.90)',
            border: 'rgba(247, 207, 100, 0.62)',
            color: '#fff8dc',
            padX: 6,
            height: 19,
            force: priority === 0,
          });
        } else if (priority === 2) {
          drawTag(tagText, tx, ty, {
            font: '500 11px system-ui, -apple-system, sans-serif',
            bg: 'rgba(12, 24, 42, 0.86)',
            border: 'rgba(120, 205, 255, 0.45)',
            color: '#e5f3ff',
            padX: 6,
            height: 18,
          });
        } else {
          const before = placedBoxes.length;
          drawTag(tagText, tx, ty, {
            font: '400 10.5px system-ui, -apple-system, sans-serif',
            bg: 'rgba(8, 17, 30, 0.62)',
            color: 'rgba(216, 232, 250, 0.86)',
            padX: 5,
            height: 16,
          });
          if (placedBoxes.length > before) ambientCount++;
        }
      }

      // 4) Seçili müşteri bilgi kartı ve bağlantı çizgisi
      const selectedProj = state.selectedId ? state.projectedMap.get(state.selectedId) : null;
      if (selectedProj) {
        const anchor = updateCallout(selectedProj.node, selectedProj.sx, selectedProj.sy);
        if (anchor) {
          ctx.save();
          ctx.strokeStyle = 'rgba(247, 207, 100, 0.55)';
          ctx.lineWidth = 1.15;
          ctx.beginPath();
          ctx.moveTo(selectedProj.sx, selectedProj.sy);
          ctx.lineTo(anchor.anchorX, anchor.anchorY);
          ctx.stroke();
          ctx.restore();
        }
      } else {
        elCallout.hidden = true;
      }

      ctx.restore();
    }

    function hitTest(clientX, clientY) {
      const rect = canvas.getBoundingClientRect();
      const mx = clientX - rect.left;
      const my = clientY - rect.top;
      let best = null;
      let bestDist = Infinity;
      // Önden arkaya kontrol et
      for (let i = state.projected.length - 1; i >= 0; i--) {
        const item = state.projected[i];
        const d = Math.hypot(mx - item.sx, my - item.sy);
        const hitRadius = Math.max(12, item.radius * 1.9);
        if (d <= hitRadius && d < bestDist) {
          best = item;
          bestDist = d;
        }
      }
      return best;
    }

    function updateHoverTooltip(hit) {
      if (!hit || hit.node.id === state.selectedId) {
        elHoverTip.hidden = true;
        return;
      }
      elHoverTip.hidden = false;
      const pct = Math.round(hit.node.uniqueness_score * 100);
      const best = hit.node.en_guclu_bag
        ? ' · En güçlü bağ: ' + neighborLabel(hit.node.en_guclu_bag.hedef, hit.node.en_guclu_bag.ad) + ' (' + hit.node.en_guclu_bag.weight.toFixed(2) + ')'
        : '';
      elHoverTip.textContent =
        displayLabel(hit.node) + ' · ' + hit.node.segment + ' · ' +
        (state.behavior ? 'Merkeze uzaklık: ' + uniquenessTier(hit.node.uniqueness_score) : 'Özgünlük %' + pct) +
        ' · ' + hit.node.bag_sayisi + ' bağ' + best;
      const tipW = elHoverTip.offsetWidth || 220;
      const left = Math.max(12, Math.min(state.width - tipW - 12, hit.sx + 14));
      const top = Math.max(12, hit.sy - 34);
      elHoverTip.style.left = Math.round(left) + 'px';
      elHoverTip.style.top = Math.round(top) + 'px';
    }

    // Fare & dokunmatik kamera kontrolü
    canvas.addEventListener('pointerdown', event => {
      if (event.button === 2 || event.shiftKey) {
        state.panning = true;
      } else if (event.button === 0) {
        state.dragging = true;
      } else {
        return;
      }
      state.moved = false;
      state.lastX = event.clientX;
      state.lastY = event.clientY;
      canvas.setPointerCapture(event.pointerId);
      canvas.classList.add('dragging');
    });

    canvas.addEventListener('pointermove', event => {
      if (state.dragging || state.panning) {
        const dx = event.clientX - state.lastX;
        const dy = event.clientY - state.lastY;
        if (Math.hypot(dx, dy) > 3) {
          state.moved = true;
          if (state.autoRotate && state.dragging) {
            state.autoRotate = false;
            updateControlsUI();
          }
        }
        state.lastX = event.clientX;
        state.lastY = event.clientY;
        if (state.panning) {
          state.targetPanX = Math.max(-240, Math.min(240, state.targetPanX + dx));
          state.targetPanY = Math.max(-180, Math.min(180, state.targetPanY + dy));
        } else {
          state.targetRotY += dx * 0.0068;
          state.targetRotX += dy * 0.0068;
          state.velY = dx * 0.0018;
          state.velX = dy * 0.0018;
        }
        elHoverTip.hidden = true;
        return;
      }

      const hit = hitTest(event.clientX, event.clientY);
      state.hoveredId = hit ? hit.node.id : null;
      canvas.classList.toggle('hovering', Boolean(hit));
      updateHoverTooltip(hit);
    });

    function endPointer(event) {
      if (!state.dragging && !state.panning) return;
      const wasClick = state.dragging && !state.moved;
      state.dragging = false;
      state.panning = false;
      canvas.classList.remove('dragging');
      if (canvas.hasPointerCapture(event.pointerId)) {
        canvas.releasePointerCapture(event.pointerId);
      }
      if (wasClick) {
        const hit = hitTest(event.clientX, event.clientY);
        if (!hit || hit.node.id === state.selectedId) {
          // Boş alana ya da seçili müşteriye yeniden tıklamak seçimi kaldırır.
          if (state.selectedId) {
            state.selectedId = null;
            elCallout.hidden = true;
            if (onDeselect) onDeselect();
          }
        } else {
          state.selectedId = hit.node.id;
          elHoverTip.hidden = true;
          if (onSelect) onSelect(hit.node.id);
        }
      }
    }

    canvas.addEventListener('pointerup', endPointer);
    canvas.addEventListener('pointercancel', endPointer);
    canvas.addEventListener('pointerleave', () => {
      if (!state.dragging && !state.panning) {
        state.hoveredId = null;
        canvas.classList.remove('hovering');
        elHoverTip.hidden = true;
      }
    });
    canvas.addEventListener('contextmenu', event => event.preventDefault());

    canvas.addEventListener(
      'wheel',
      event => {
        event.preventDefault();
        const factor = event.deltaY < 0 ? 1.1 : 0.91;
        state.targetZoom = Math.max(0.58, Math.min(2.6, state.targetZoom * factor));
      },
      { passive: false }
    );

    canvas.addEventListener('dblclick', () => resetCamera());

    function resetCamera() {
      state.targetRotY = -0.42;
      state.targetRotX = 0.24;
      state.targetZoom = 1.28;
      state.targetPanX = 0;
      state.targetPanY = 0;
      state.velX = 0;
      state.velY = 0;
    }

    function stepZoom(multiplier) {
      state.targetZoom = Math.max(0.58, Math.min(2.6, state.targetZoom * multiplier));
    }

    // HUD buton olayları
    if (elChip) {
      elChip.onclick = () => {
        state.clusterIdx = (state.clusterIdx + 1) % CLUSTER_FILTERS.length;
        updateControlsUI();
        fetchSpace();
      };
    }
    elBehavior.onclick = () => {
      state.behavior = !state.behavior;
      state.training = null;
      state.clusterIdx = 0;
      state.spaceTotal = 0;
      state.filterTotal = 0;
      state.nodes = [];
      state.edges = [];
      state.nodeMap.clear();
      state.displayOffsets.clear();
      state.duplicateNames.clear();
      state.adjacency.clear();
      state.projected = [];
      state.projectedMap.clear();
      state.hoveredId = null;
      elCallout.hidden = true;
      elHoverTip.hidden = true;
      elBehavior.setAttribute('aria-pressed', String(state.behavior));
      elDemoStatus.hidden = state.behavior;
      elDemoStatus.textContent = '';
      elTraining.hidden = !state.behavior;
      elTrainingDetails.hidden = true;
      elTraining.textContent = 'Eğitim durumu yükleniyor…';
      elColorLegend.textContent = state.behavior
        ? 'Sarı: Küme 1 · Mavi: Küme 2 · Beyaz: Küme 3'
        : 'Mavi: Yeni · Sarı: Premium · Beyaz: Standart';
      elSizeLegend.lastChild.textContent = state.behavior ? ' merkeze uzaklık' : ' veri özgünlüğü';
      fetchSpace();
    };
    if (elAutoRotate) {
      elAutoRotate.onclick = () => {
        state.autoRotate = !state.autoRotate;
        updateControlsUI();
      };
    }
    if (elZoomMain) elZoomMain.onclick = () => stepZoom(1.18);
    if (elZoomIn) elZoomIn.onclick = () => stepZoom(1.22);
    if (elZoomPlus) elZoomPlus.onclick = () => stepZoom(1.18);
    if (elZoomMinus) elZoomMinus.onclick = () => stepZoom(0.84);
    if (elReset) elReset.onclick = () => resetCamera();

    if (elCorrBtn) {
      elCorrBtn.onclick = () => {
        state.corrIdx = (state.corrIdx + 1) % CORR_STEPS.length;
        updateControlsUI();
        fetchSpace();
      };
    }
    if (elGroupBtn) {
      elGroupBtn.onclick = () => {
        state.groupMode = !state.groupMode;
        updateControlsUI();
      };
    }
    function setPointCount(count) {
      if (state.loading || !pointLimit() || !Number.isInteger(count)) return;
      state.limit = Math.min(pointLimit(), Math.max(1, count));
      fetchSpace();
    }

    elLoadMore.onclick = () => setPointCount(state.nodes.length + POINT_STEP);
    elLoadLess.onclick = () => setPointCount(state.nodes.length - POINT_STEP);
    elLoadForm.onsubmit = event => {
      event.preventDefault();
      setPointCount(elLoadCount.valueAsNumber);
    };

    function focusNode(id) {
      const node = state.nodeMap.get(id);
      if (!node) return;
      state.autoRotate = false;
      updateControlsUI();
      state.targetPanX = 0;
      state.targetPanY = 0;
      state.targetZoom = Math.max(state.targetZoom, 1.24);
      state.targetRotY = -Math.atan2(node.x, node.z + 0.001) * 0.45;
      const [x, y, z] = worldPos(node);
      const p = projectPoint(x, y, z, Math.cos(state.targetRotY), Math.sin(state.targetRotY),
        Math.cos(state.targetRotX), Math.sin(state.targetRotX), 0, 0,
        Math.min(state.width, state.height) * 0.70 * state.targetZoom);
      if (p) {
        state.targetPanX = -p.sx;
        state.targetPanY = -p.sy;
      }
    }

    function focusSearchMatch() {
      const q = state.search.toLocaleLowerCase('tr');
      if (!q) return;
      const matches = n => n.id.toLocaleLowerCase('tr').includes(q)
        || (n.ad || '').toLocaleLowerCase('tr').includes(q);
      const exact = state.nodes.find(n => n.id.toLocaleLowerCase('tr') === q || (n.ad || '').toLocaleLowerCase('tr') === q);
      const match = exact || state.nodes.find(matches);
      if (match) {
        state.selectedId = match.id;
        focusNode(match.id);
        if (onSelect) onSelect(match.id);
        elEmpty.hidden = true;
      } else {
        state.selectedId = null;
        elEmpty.hidden = false;
        elEmpty.textContent = 'Aramayla eşleşen harita konumu bulunamadı. Konumu olmayan müşterileri listede görebilirsiniz.';
      }
    }

    // Başlat
    updateControlsUI();
    state.rafId = requestAnimationFrame(drawScene);
    fetchSpace();
    window.setInterval(() => {
      if (state.visible && state.behavior && !state.loading && !document.hidden &&
          document.activeElement !== elLoadCount) fetchSpace();
    }, 30_000);

    return {
      setSelected(id) {
        if (!id) {
          state.selectedId = null;
          elCallout.hidden = true;
          return;
        }
        const changed = state.selectedId !== id;
        state.selectedId = id;
        if (state.nodeMap.has(id)) {
          if (changed) focusNode(id);
        } else if (changed || !state.loading) {
          state.focusAfterLoad = true;
          fetchSpace();
        }
      },
      setSearch(query) {
        const clean = (query || '').trim();
        if (clean === state.search) return;
        state.search = clean;
        state.pendingSearchFocus = Boolean(clean) && state.visible;
        if (!clean) elEmpty.hidden = true;
        fetchSpace();
      },
      focusSearchMatch() {
        if (state.loading) state.pendingSearchFocus = true;
        else focusSearchMatch();
      },
      setVisible(visible) {
        state.visible = Boolean(visible);
        if (state.visible) {
          state.frames = 0;
          state.fpsTime = performance.now();
          resize();
          if (state.search) {
            if (state.loading) state.pendingSearchFocus = true;
            else focusSearchMatch();
          }
        } else {
          elCallout.hidden = true;
          elHoverTip.hidden = true;
        }
      },
      refresh: fetchSpace,
    };
  }

  window.CustomerSpace = { create: createCustomerSpace };
})();
