/**
 * js/stats.js
 * Tab 3: OOTD Calendar Wall, City Weather Dressing Recommender (default Guangzhou),
 * Chart.js Wardrobe Analytics (Category & Color), Lowest CPW Top 5, and >180d Idle Alert.
 */

import { getAllItems, getAllOOTDs, deleteOOTD, incrementWearCount } from './db.js';
import { COLOR_FAMILIES } from './imageProcessor.js';

const CITY_WEATHER_PRESETS = {
  广州: { defaultTemp: '25-30°C', hint: '广州湿热多雨，优先透气棉麻/薄外套防空调冷气' },
  深圳: { defaultTemp: '25-30°C', hint: '深圳海风与室内冷气并存，推荐短袖+轻薄叠穿' },
  上海: { defaultTemp: '18-25°C', hint: '上海早晚温差明显，风衣/针织开衫最实用' },
  北京: { defaultTemp: '10-18°C', hint: '北京干燥偏凉，建议防风外套与长裤' },
  杭州: { defaultTemp: '18-25°C', hint: '杭州微风舒适，适合衬衫叠穿与轻便鞋履' },
  成都: { defaultTemp: '18-25°C', hint: '成都阴润微凉，推荐温柔大地色系叠穿' },
};

const TEMP_RULES = {
  '<10°C': {
    seasons: ['冬'],
    needOuter: true,
    advice: '寒冷天气：保暖内搭 + 厚外套 + 长裤，注意防风保暖。',
  },
  '10-18°C': {
    seasons: ['秋', '春', '冬'],
    needOuter: true,
    advice: '微凉天气：长袖上衣 + 风衣/西装外套 + 长裤或长裙。',
  },
  '18-25°C': {
    seasons: ['春', '秋'],
    needOuter: false,
    advice: '体感最舒适：单穿衬衫/薄针织，早晚可备一件轻外套。',
  },
  '25-30°C': {
    seasons: ['夏', '春'],
    needOuter: false,
    advice: '温暖偏热：透气短袖/T恤 + 轻薄下装，室内空调房可备薄外搭。',
  },
  '>30°C': {
    seasons: ['夏'],
    needOuter: false,
    advice: '炎热酷暑：浅色系透气上衣 + 清爽半身裙/轻薄裤装 + 轻便鞋。',
  },
};

export class StatsController {
  constructor({ onToast, onDataChanged, onReplayOutfit }) {
    this.onToast = onToast;
    this.onDataChanged = onDataChanged;
    this.onReplayOutfit = onReplayOutfit;

    this.items = [];
    this.ootds = [];
    this.objectUrls = new Map();

    this.selectedCity = '广州';
    this.selectedTemp = '25-30°C';

    this.catChart = null;
    this.colorChart = null;
  }

  async init() {
    this.bindEvents();
    await this.refresh();
  }

  bindEvents() {
    const citySel = document.getElementById('weatherCitySelect');
    const tempSel = document.getElementById('weatherTempSelect');

    citySel?.addEventListener('change', () => {
      this.selectedCity = citySel.value;
      const preset = CITY_WEATHER_PRESETS[this.selectedCity];
      if (preset && tempSel) {
        this.selectedTemp = preset.defaultTemp;
        tempSel.value = preset.defaultTemp;
      }
      this.renderWeatherRecommendation();
    });

    tempSel?.addEventListener('change', () => {
      this.selectedTemp = tempSel.value;
      this.renderWeatherRecommendation();
    });

    document.getElementById('btnRefreshWeatherRec')?.addEventListener('click', () => {
      this.renderWeatherRecommendation(true);
    });
  }

  async refresh() {
    [this.items, this.ootds] = await Promise.all([getAllItems(), getAllOOTDs()]);

    const validKeys = new Set();
    for (const item of this.items) {
      const k = `item:${item.id}`;
      validKeys.add(k);
      if (item.imageBlob && !this.objectUrls.has(k)) {
        this.objectUrls.set(k, URL.createObjectURL(item.imageBlob));
      }
    }
    for (const o of this.ootds) {
      const k = `ootd:${o.id}`;
      validKeys.add(k);
      if (o.snapshotBlob && !this.objectUrls.has(k)) {
        this.objectUrls.set(k, URL.createObjectURL(o.snapshotBlob));
      }
    }
    for (const [k, url] of this.objectUrls.entries()) {
      if (!validKeys.has(k)) {
        URL.revokeObjectURL(url);
        this.objectUrls.delete(k);
      }
    }

    this.renderOOTDWall();
    this.renderWeatherRecommendation();
    this.renderSummaryKPIs();
    this.renderCharts();
    this.renderTopCPW();
    this.renderIdleItems();
  }

  renderOOTDWall() {
    const host = document.getElementById('ootdWall');
    if (!host) return;

    if (this.ootds.length === 0) {
      host.innerHTML = `
        <div class="mini-empty">
          还没有保存过 OOTD 穿搭，去「试穿台」搭配并点击“保存为今日穿搭”吧！
        </div>
      `;
      return;
    }

    host.innerHTML = this.ootds
      .map((o) => {
        const url = this.objectUrls.get(`ootd:${o.id}`) || '';
        return `
          <article class="ootd-card" data-ootd-id="${o.id}">
            <div class="ootd-thumb">
              ${url ? `<img src="${url}" alt="${escapeHtml(o.name)}" loading="lazy"/>` : '<div class="no-img">无预览</div>'}
              <span class="ootd-date-badge">${escapeHtml(o.date)}</span>
            </div>
            <div class="ootd-info">
              <div class="ootd-name">${escapeHtml(o.name)}</div>
              <div class="ootd-sub">${escapeHtml(o.city || '广州')} · ${escapeHtml(o.tempRange || '')}</div>
              <div class="ootd-actions">
                <button type="button" class="link-btn" data-replay-ootd="${o.id}">重新试穿</button>
                <button type="button" class="link-btn danger" data-del-ootd="${o.id}">删除</button>
              </div>
            </div>
          </article>
        `;
      })
      .join('');

    host.querySelectorAll('[data-replay-ootd]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const ootd = this.ootds.find((x) => x.id === btn.dataset.replayOotd);
        if (ootd) {
          this.onReplayOutfit(ootd.itemIds || [], ootd.layers || null);
        }
      });
    });

    host.querySelectorAll('[data-del-ootd]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!window.confirm('删除这条 OOTD 穿搭记录？')) return;
        await deleteOOTD(btn.dataset.delOotd);
        this.onToast('已删除 OOTD 记录');
        await this.onDataChanged();
      });
    });
  }

  renderWeatherRecommendation(shuffle = false) {
    const cityInfo = CITY_WEATHER_PRESETS[this.selectedCity] || CITY_WEATHER_PRESETS['广州'];
    const rule = TEMP_RULES[this.selectedTemp] || TEMP_RULES['18-25°C'];

    const adviceEl = document.getElementById('weatherAdviceText');
    if (adviceEl) {
      adviceEl.textContent = `${cityInfo.hint}。${rule.advice}`;
    }

    const host = document.getElementById('weatherRecItems');
    if (!host) return;

    const matchSeason = (item) => (item.seasons || []).some((s) => rule.seasons.includes(s));
    const pick = (cats) => {
      let pool = this.items.filter((i) => cats.includes(i.category) && matchSeason(i));
      if (pool.length === 0) pool = this.items.filter((i) => cats.includes(i.category));
      if (pool.length === 0) return null;
      return shuffle ? pool[Math.floor(Math.random() * pool.length)] : pool[0];
    };

    const rec = [];
    const top = pick(['上衣']);
    const outer = rule.needOuter ? pick(['外套']) : null;
    const bottom = pick(['裤装', '半身裙']);
    const shoes = pick(['鞋履']);

    if (top) rec.push(top);
    if (outer) rec.push(outer);
    if (bottom) rec.push(bottom);
    if (shoes) rec.push(shoes);

    if (rec.length === 0) {
      host.innerHTML = `<div class="mini-empty">衣橱暂无可推荐单品，先去入库几件衣物吧。</div>`;
      return;
    }

    host.innerHTML = `
      <div class="rec-strip">
        ${rec
          .map((item) => {
            const url = this.objectUrls.get(`item:${item.id}`) || '';
            return `
              <div class="rec-chip">
                <img src="${url}" alt="${escapeHtml(item.name)}"/>
                <span>${escapeHtml(item.name)}</span>
              </div>
            `;
          })
          .join('')}
      </div>
      <button type="button" class="btn-primary full-width" id="btnTryWeatherRec">一键将此推荐穿上模特</button>
    `;

    document.getElementById('btnTryWeatherRec')?.addEventListener('click', () => {
      this.onReplayOutfit(
        rec.map((i) => i.id),
        null
      );
    });
  }

  renderSummaryKPIs() {
    const totalValue = this.items.reduce((sum, i) => sum + (Number(i.price) || 0), 0);
    const totalWears = this.items.reduce((sum, i) => sum + (Number(i.wearCount) || 0), 0);

    const elCount = document.getElementById('kpiTotalItems');
    const elVal = document.getElementById('kpiTotalValue');
    const elWears = document.getElementById('kpiTotalWears');
    if (elCount) elCount.textContent = String(this.items.length);
    if (elVal) elVal.textContent = `¥${Math.round(totalValue).toLocaleString()}`;
    if (elWears) elWears.textContent = String(totalWears);
  }

  renderCharts() {
    const ChartLib = window.Chart;
    const fallbackEl = document.getElementById('chartOfflineHint');
    if (!ChartLib) {
      if (fallbackEl) fallbackEl.style.display = 'block';
      return;
    }
    if (fallbackEl) fallbackEl.style.display = 'none';

    // 1. Category Doughnut
    const catCounts = {};
    for (const item of this.items) {
      catCounts[item.category] = (catCounts[item.category] || 0) + 1;
    }
    const catLabels = Object.keys(catCounts);
    const catValues = Object.values(catCounts);

    const catCanvas = document.getElementById('categoryChart');
    if (catCanvas) {
      if (this.catChart) this.catChart.destroy();
      this.catChart = new ChartLib(catCanvas, {
        type: 'doughnut',
        data: {
          labels: catLabels.length ? catLabels : ['暂无数据'],
          datasets: [
            {
              data: catValues.length ? catValues : [1],
              backgroundColor: ['#1C1C1E', '#D4A373', '#6B8EAE', '#A3B18A', '#C97C5D', '#9B89B3'],
              borderWidth: 2,
              borderColor: '#FFFFFF',
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          cutout: '62%',
          plugins: {
            legend: {
              position: 'bottom',
              labels: { boxWidth: 10, padding: 10, font: { size: 11 } },
            },
          },
        },
      });
    }

    // 2. Color Distribution Bar
    const colorCounts = new Map(COLOR_FAMILIES.map((c) => [c.name, 0]));
    for (const item of this.items) {
      const cf = item.colorFamily || '黑白灰';
      colorCounts.set(cf, (colorCounts.get(cf) || 0) + 1);
    }

    const colorLabels = Array.from(colorCounts.keys());
    const colorValues = Array.from(colorCounts.values());
    const colorSwatches = colorLabels.map(
      (name) => COLOR_FAMILIES.find((c) => c.name === name)?.swatch || '#8E8E93'
    );

    const colorCanvas = document.getElementById('colorChart');
    if (colorCanvas) {
      if (this.colorChart) this.colorChart.destroy();
      this.colorChart = new ChartLib(colorCanvas, {
        type: 'bar',
        data: {
          labels: colorLabels,
          datasets: [
            {
              label: '件数',
              data: colorValues,
              backgroundColor: colorSwatches,
              borderRadius: 6,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          scales: {
            y: { beginAtZero: true, ticks: { stepSize: 1, precision: 0 }, grid: { color: 'rgba(0,0,0,0.05)' } },
            x: { grid: { display: false }, ticks: { font: { size: 10 } } },
          },
        },
      });
    }
  }

  renderTopCPW() {
    const host = document.getElementById('cpwTopList');
    if (!host) return;

    const ranked = this.items
      .filter((i) => Number(i.price) > 0 && Number(i.wearCount) > 0)
      .map((i) => ({ ...i, cpw: Number(i.price) / Number(i.wearCount) }))
      .sort((a, b) => a.cpw - b.cpw)
      .slice(0, 5);

    if (ranked.length === 0) {
      host.innerHTML = `<div class="mini-empty">为单品填写价格并标记“今日穿过”后，将自动计算单次穿着成本 (CPW) 排行榜。</div>`;
      return;
    }

    host.innerHTML = ranked
      .map((item, idx) => {
        const url = this.objectUrls.get(`item:${item.id}`) || '';
        return `
          <div class="stat-row">
            <span class="rank-badge">${idx + 1}</span>
            <img class="stat-thumb" src="${url}" alt="${escapeHtml(item.name)}"/>
            <div class="stat-row-info">
              <div class="stat-row-title">${escapeHtml(item.name)}</div>
              <div class="stat-row-sub">原价 ¥${item.price} · 已穿 ${item.wearCount} 次</div>
            </div>
            <div class="cpw-pill">¥${item.cpw.toFixed(1)}/次</div>
          </div>
        `;
      })
      .join('');
  }

  renderIdleItems() {
    const host = document.getElementById('idleItemsList');
    const badge = document.getElementById('idleCountBadge');
    if (!host) return;

    const now = Date.now();
    const thresholdMs = 180 * 86400000;

    const idle = this.items.filter((item) => {
      const refTime = item.lastWornAt || item.createdAt || now;
      return now - refTime >= thresholdMs;
    });

    if (badge) {
      badge.textContent = `${idle.length} 件`;
      badge.classList.toggle('warn', idle.length > 0);
    }

    if (idle.length === 0) {
      host.innerHTML = `<div class="mini-empty">太棒了！衣橱里没有超过 180 天未穿的闲置衣物 🎉</div>`;
      return;
    }

    host.innerHTML = idle
      .map((item) => {
        const url = this.objectUrls.get(`item:${item.id}`) || '';
        const days = Math.floor((now - (item.lastWornAt || item.createdAt)) / 86400000);
        return `
          <div class="stat-row">
            <img class="stat-thumb" src="${url}" alt="${escapeHtml(item.name)}"/>
            <div class="stat-row-info">
              <div class="stat-row-title">${escapeHtml(item.name)}</div>
              <div class="stat-row-sub">已闲置 ${days} 天 · 考虑重新搭配或断舍离</div>
            </div>
            <button type="button" class="mini-action-btn" data-idle-wear="${item.id}">今日穿它</button>
          </div>
        `;
      })
      .join('');

    host.querySelectorAll('[data-idle-wear]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await incrementWearCount(btn.dataset.idleWear);
        this.onToast('成功唤醒闲置衣物 (+1) ✨');
        await this.onDataChanged();
      });
    });
  }
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
