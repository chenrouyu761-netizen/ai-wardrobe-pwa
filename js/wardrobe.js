/**
 * js/wardrobe.js
 * Tab 1: My Wardrobe - filterable garment grid, camera/album upload with AI cutout,
 * K-Means color recognition, item edit/wear-count modal, JSON backup export/import,
 * and one-click sample wardrobe generator for instant testing.
 */

import {
  getAllItems,
  saveItem,
  updateItem,
  incrementWearCount,
  deleteItem,
  exportBackupJSON,
  importBackupJSON,
  getStorageStats,
} from './db.js';
import { processGarmentImage, COLOR_FAMILIES } from './imageProcessor.js';

export const CATEGORIES = ['上衣', '外套', '裤装', '半身裙', '鞋履', '配饰'];
export const SEASONS = ['春', '夏', '秋', '冬'];

export class WardrobeController {
  constructor({ onToast, onDataChanged, onTryItem }) {
    this.onToast = onToast;
    this.onDataChanged = onDataChanged;
    this.onTryItem = onTryItem;

    this.items = [];
    this.objectUrls = new Map();

    // Active filters
    this.filterCategory = '全部';
    this.filterSeason = '全部';
    this.filterColor = '全部';

    // Add-item draft state
    this.draft = {
      blob: null,
      baseCanvas: null,
      previewUrl: null,
      width: 0,
      height: 0,
      colorHex: '#52525B',
      colorFamily: '黑白灰',
      palette: [],
      category: '上衣',
      seasons: ['春', '秋'],
    };
    this.reprocessTimer = null;

    this.editingItemId = null;
  }

  async init() {
    this.renderFilterPills();
    this.renderAddModalButtons();
    this.bindEvents();
    await this.refresh();
  }

  async refresh() {
    this.items = await getAllItems();
    const validIds = new Set();
    for (const item of this.items) {
      validIds.add(item.id);
      if (item.imageBlob && !this.objectUrls.has(item.id)) {
        this.objectUrls.set(item.id, URL.createObjectURL(item.imageBlob));
      }
    }
    for (const [id, url] of this.objectUrls.entries()) {
      if (!validIds.has(id)) {
        URL.revokeObjectURL(url);
        this.objectUrls.delete(id);
      }
    }
    this.renderGrid();
    this.updateHeaderCount();
  }

  updateHeaderCount() {
    const el = document.getElementById('wardrobeCountBadge');
    if (el) el.textContent = `${this.items.length} 件单品`;
  }

  renderFilterPills() {
    const catHost = document.getElementById('filterCategoryRow');
    if (catHost) {
      catHost.innerHTML = ['全部', ...CATEGORIES]
        .map(
          (c) => `<button type="button" class="pill-btn ${this.filterCategory === c ? 'active' : ''}" data-fcat="${c}">${c}</button>`
        )
        .join('');
      catHost.querySelectorAll('[data-fcat]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.filterCategory = btn.dataset.fcat;
          this.renderFilterPills();
          this.renderGrid();
        });
      });
    }

    const seasonHost = document.getElementById('filterSeasonRow');
    if (seasonHost) {
      seasonHost.innerHTML = ['全部', ...SEASONS]
        .map(
          (s) => `<button type="button" class="pill-btn small ${this.filterSeason === s ? 'active' : ''}" data-fseason="${s}">${s === '全部' ? '全季' : s + '季'}</button>`
        )
        .join('');
      seasonHost.querySelectorAll('[data-fseason]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.filterSeason = btn.dataset.fseason;
          this.renderFilterPills();
          this.renderGrid();
        });
      });
    }

    const colorHost = document.getElementById('filterColorRow');
    if (colorHost) {
      colorHost.innerHTML = [
        { name: '全部', swatch: 'conic-gradient(#ef4444,#eab308,#22c55e,#3b82f6,#ec4899,#ef4444)' },
        ...COLOR_FAMILIES,
      ]
        .map(
          (c) => `
          <button type="button" class="pill-btn small color-pill ${this.filterColor === c.name ? 'active' : ''}" data-fcolor="${c.name}">
            <span class="color-dot" style="background:${c.swatch}"></span>${c.name}
          </button>`
        )
        .join('');
      colorHost.querySelectorAll('[data-fcolor]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.filterColor = btn.dataset.fcolor;
          this.renderFilterPills();
          this.renderGrid();
        });
      });
    }
  }

  renderAddModalButtons() {
    const catHost = document.getElementById('addCategoryBtns');
    if (catHost) {
      catHost.innerHTML = CATEGORIES.map(
        (c) => `<button type="button" class="choice-btn ${this.draft.category === c ? 'active' : ''}" data-add-cat="${c}">${c}</button>`
      ).join('');
      catHost.querySelectorAll('[data-add-cat]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.draft.category = btn.dataset.addCat;
          this.renderAddModalButtons();
        });
      });
    }

    const seasonHost = document.getElementById('addSeasonBtns');
    if (seasonHost) {
      seasonHost.innerHTML = SEASONS.map(
        (s) => `<button type="button" class="choice-btn ${this.draft.seasons.includes(s) ? 'active' : ''}" data-add-season="${s}">${s}季</button>`
      ).join('');
      seasonHost.querySelectorAll('[data-add-season]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const s = btn.dataset.addSeason;
          if (this.draft.seasons.includes(s)) {
            if (this.draft.seasons.length > 1) {
              this.draft.seasons = this.draft.seasons.filter((x) => x !== s);
            }
          } else {
            this.draft.seasons = [...this.draft.seasons, s];
          }
          this.renderAddModalButtons();
        });
      });
    }

    const colorHost = document.getElementById('addColorBtns');
    if (colorHost) {
      colorHost.innerHTML = COLOR_FAMILIES.map(
        (c) => `
          <button type="button" class="choice-btn color-choice ${this.draft.colorFamily === c.name ? 'active' : ''}" data-add-color="${c.name}">
            <span class="color-dot" style="background:${c.swatch}"></span>${c.name}
          </button>`
      ).join('');
      colorHost.querySelectorAll('[data-add-color]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.draft.colorFamily = btn.dataset.addColor;
          this.renderAddModalButtons();
        });
      });
    }
  }

  bindEvents() {
    // Open Add Item modal
    document.getElementById('fabAddGarment')?.addEventListener('click', () => this.openAddModal());
    document.getElementById('topAddGarmentBtn')?.addEventListener('click', () => this.openAddModal());
    document.getElementById('closeAddModalBtn')?.addEventListener('click', () => this.closeAddModal());

    // Camera & Album file inputs
    const cameraInput = document.getElementById('cameraFileInput');
    const albumInput = document.getElementById('albumFileInput');
    document.getElementById('btnTriggerCamera')?.addEventListener('click', () => cameraInput?.click());
    document.getElementById('btnTriggerAlbum')?.addEventListener('click', () => albumInput?.click());

    const handleFile = (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (file) this.processSelectedFile(file);
    };
    cameraInput?.addEventListener('change', handleFile);
    albumInput?.addEventListener('change', handleFile);

    // Live cutout tuning controls (mode, sensitivity slider, wrinkle smoothing)
    const triggerReprocess = () => {
      if (!this.draft.baseCanvas) return;
      clearTimeout(this.reprocessTimer);
      this.reprocessTimer = setTimeout(() => {
        this.processSelectedFile(this.draft.baseCanvas, true);
      }, 90);
    };
    document.getElementById('cutoutModeSelect')?.addEventListener('change', () => {
      const mode = document.getElementById('cutoutModeSelect')?.value || 'smart';
      const tuneRow = document.getElementById('cutoutSensitivityWrap');
      if (tuneRow) tuneRow.style.display = mode === 'smart' ? 'flex' : 'none';
      triggerReprocess();
    });
    document.getElementById('cutoutSensitivitySlider')?.addEventListener('input', (e) => {
      const valEl = document.getElementById('cutoutSensitivityVal');
      if (valEl) valEl.textContent = e.target.value;
      triggerReprocess();
    });
    document.getElementById('smoothWrinklesToggle')?.addEventListener('change', triggerReprocess);

    // Save new garment
    document.getElementById('saveGarmentBtn')?.addEventListener('click', () => this.saveDraftGarment());

    // Backup modal
    document.getElementById('openBackupBtn')?.addEventListener('click', () => this.openBackupModal());
    document.getElementById('closeBackupModalBtn')?.addEventListener('click', () => {
      document.getElementById('backupModal')?.classList.remove('open');
    });
    document.getElementById('btnExportJson')?.addEventListener('click', () => this.handleExportBackup());

    const importInput = document.getElementById('importJsonInput');
    document.getElementById('btnImportJson')?.addEventListener('click', () => importInput?.click());
    importInput?.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (file) this.handleImportBackup(file);
    });

    // Item Detail / Edit modal
    document.getElementById('closeEditModalBtn')?.addEventListener('click', () => {
      document.getElementById('editItemModal')?.classList.remove('open');
    });
    document.getElementById('btnEditWearPlus')?.addEventListener('click', async () => {
      if (!this.editingItemId) return;
      const updated = await incrementWearCount(this.editingItemId);
      if (updated) {
        document.getElementById('editWearCountVal').textContent = `${updated.wearCount} 次`;
        this.onToast('已记录今日穿过 (+1) 👕');
        await this.onDataChanged();
      }
    });
    document.getElementById('btnSaveEditItem')?.addEventListener('click', () => this.saveEditedItem());
    document.getElementById('btnDeleteEditItem')?.addEventListener('click', () => this.deleteEditingItem());
    document.getElementById('btnTryEditItem')?.addEventListener('click', () => {
      if (!this.editingItemId) return;
      const id = this.editingItemId;
      document.getElementById('editItemModal')?.classList.remove('open');
      this.onTryItem(id);
    });
  }

  openAddModal() {
    this.resetDraft();
    document.getElementById('addGarmentModal')?.classList.add('open');
  }

  closeAddModal() {
    document.getElementById('addGarmentModal')?.classList.remove('open');
  }

  resetDraft() {
    if (this.draft.previewUrl) URL.revokeObjectURL(this.draft.previewUrl);
    this.draft = {
      blob: null,
      baseCanvas: null,
      previewUrl: null,
      width: 0,
      height: 0,
      colorHex: '#52525B',
      colorFamily: '黑白灰',
      palette: [],
      category: '上衣',
      seasons: ['春', '秋'],
    };

    const previewImg = document.getElementById('addPreviewImg');
    const placeholder = document.getElementById('addPreviewPlaceholder');
    if (previewImg) {
      previewImg.src = '';
      previewImg.style.display = 'none';
    }
    if (placeholder) placeholder.style.display = 'flex';

    const nameEl = document.getElementById('addNameInput');
    const priceEl = document.getElementById('addPriceInput');
    if (nameEl) nameEl.value = '';
    if (priceEl) priceEl.value = '';

    document.getElementById('processProgressWrap')?.classList.remove('visible');
    document.getElementById('detectedColorBadge')?.classList.remove('visible');
    this.renderAddModalButtons();
  }

  async processSelectedFile(fileOrCanvas, isLiveTune = false) {
    const mode = document.getElementById('cutoutModeSelect')?.value || 'smart';
    const sensitivity = Number(document.getElementById('cutoutSensitivitySlider')?.value) || 38;
    const smoothWrinkles = document.getElementById('smoothWrinklesToggle')?.checked ?? true;
    const progressWrap = document.getElementById('processProgressWrap');
    const progressBar = document.getElementById('processProgressBar');
    const progressText = document.getElementById('processProgressText');
    const saveBtn = document.getElementById('saveGarmentBtn');

    if (!isLiveTune) progressWrap?.classList.add('visible');
    if (saveBtn) saveBtn.disabled = true;

    try {
      const result = await processGarmentImage(fileOrCanvas, {
        mode,
        sensitivity,
        smoothWrinkles,
        onProgress: (pct, msg) => {
          if (progressBar) progressBar.style.width = `${pct}%`;
          if (progressText) progressText.textContent = `${msg} (${pct}%)`;
        },
      });

      if (this.draft.previewUrl) URL.revokeObjectURL(this.draft.previewUrl);
      this.draft.blob = result.blob;
      this.draft.baseCanvas = result.baseCanvas;
      this.draft.previewUrl = URL.createObjectURL(result.blob);
      this.draft.width = result.width;
      this.draft.height = result.height;
      this.draft.colorHex = result.colorHex;
      this.draft.colorFamily = result.colorFamily;
      this.draft.palette = result.palette || [];

      const previewImg = document.getElementById('addPreviewImg');
      const placeholder = document.getElementById('addPreviewPlaceholder');
      if (previewImg) {
        previewImg.src = this.draft.previewUrl;
        previewImg.style.display = 'block';
      }
      if (placeholder) placeholder.style.display = 'none';

      const colorBadge = document.getElementById('detectedColorBadge');
      const swatch = document.getElementById('detectedColorSwatch');
      const label = document.getElementById('detectedColorLabel');
      if (swatch) swatch.style.background = result.colorHex;
      if (label) label.textContent = `K-Means 自动识色：${result.colorFamily} (${result.colorHex})`;
      colorBadge?.classList.add('visible');

      this.renderAddModalButtons();
      if (!isLiveTune && result.statusNote) {
        this.onToast(result.statusNote);
      }
    } catch (err) {
      console.error(err);
      this.onToast('图片处理失败，请重试');
    } finally {
      if (saveBtn) saveBtn.disabled = false;
      if (!isLiveTune) setTimeout(() => progressWrap?.classList.remove('visible'), 700);
    }
  }

  async saveDraftGarment() {
    if (!this.draft.blob) {
      this.onToast('请先拍照或从相册选择一张衣物照片');
      return;
    }
    const nameInput = document.getElementById('addNameInput')?.value.trim();
    const priceInput = Number(document.getElementById('addPriceInput')?.value) || 0;
    const defaultName = `${this.draft.colorFamily}${this.draft.category}`;

    await saveItem({
      name: nameInput || defaultName,
      category: this.draft.category,
      seasons: this.draft.seasons,
      colorFamily: this.draft.colorFamily,
      colorHex: this.draft.colorHex,
      price: priceInput,
      wearCount: 0,
      lastWornAt: null,
      imageBlob: this.draft.blob,
      width: this.draft.width,
      height: this.draft.height,
    });

    this.closeAddModal();
    this.onToast('衣物已入库到 IndexedDB 🎉');
    await this.onDataChanged();
  }

  renderGrid() {
    const grid = document.getElementById('wardrobeGrid');
    if (!grid) return;

    const filtered = this.items.filter((item) => {
      if (this.filterCategory !== '全部' && item.category !== this.filterCategory) return false;
      if (this.filterSeason !== '全部' && !(item.seasons || []).includes(this.filterSeason)) return false;
      if (this.filterColor !== '全部' && item.colorFamily !== this.filterColor) return false;
      return true;
    });

    if (this.items.length === 0) {
      grid.innerHTML = `
        <div class="empty-state-card">
          <div class="empty-icon">👗</div>
          <h3>你的智能衣橱还是空的</h3>
          <p>点击右下角「拍照入库」自动 AI 抠图建档，或先加载一套内置示例衣物体验虚拟试穿与统计图表。</p>
          <div class="empty-actions">
            <button type="button" class="btn-primary" id="emptyAddBtn">拍照 / 选图入库</button>
            <button type="button" class="btn-secondary" id="loadSampleWardrobeBtn">✨ 一键加载示例衣橱</button>
          </div>
        </div>
      `;
      document.getElementById('emptyAddBtn')?.addEventListener('click', () => this.openAddModal());
      document.getElementById('loadSampleWardrobeBtn')?.addEventListener('click', () => this.seedSampleWardrobe());
      return;
    }

    if (filtered.length === 0) {
      grid.innerHTML = `
        <div class="empty-state-card compact">
          <div class="empty-icon">🔍</div>
          <h3>没有符合筛选条件的单品</h3>
          <button type="button" class="btn-secondary" id="resetFiltersBtn">重置筛选条件</button>
        </div>
      `;
      document.getElementById('resetFiltersBtn')?.addEventListener('click', () => {
        this.filterCategory = '全部';
        this.filterSeason = '全部';
        this.filterColor = '全部';
        this.renderFilterPills();
        this.renderGrid();
      });
      return;
    }

    grid.innerHTML = filtered
      .map((item) => {
        const url = this.objectUrls.get(item.id) || '';
        const cpw =
          item.price > 0 && item.wearCount > 0
            ? `¥${(item.price / item.wearCount).toFixed(0)}/次`
            : item.price > 0
            ? `¥${item.price}`
            : '未填价格';

        return `
          <article class="garment-card" data-item-id="${item.id}">
            <div class="garment-thumb-wrap">
              <img src="${url}" alt="${escapeHtml(item.name)}" loading="lazy"/>
              <span class="cat-tag">${escapeHtml(item.category)}</span>
              <span class="color-chip" style="background:${item.colorHex || '#8E8E93'}" title="${escapeHtml(item.colorFamily)}"></span>
            </div>
            <div class="garment-meta">
              <div class="garment-title">${escapeHtml(item.name)}</div>
              <div class="garment-sub">
                <span>${cpw}</span>
                <span>穿 ${item.wearCount || 0} 次</span>
              </div>
              <button type="button" class="wear-plus-btn" data-quick-wear="${item.id}">+1 今日穿过</button>
            </div>
          </article>
        `;
      })
      .join('');

    grid.querySelectorAll('.garment-card').forEach((card) => {
      card.addEventListener('click', (e) => {
        if (e.target.closest('[data-quick-wear]')) return;
        const id = card.dataset.itemId;
        this.openEditModal(id);
      });
    });

    grid.querySelectorAll('[data-quick-wear]').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const id = btn.dataset.quickWear;
        await incrementWearCount(id);
        this.onToast('已记录今日穿过 (+1) 👕');
        await this.onDataChanged();
      });
    });
  }

  openEditModal(id) {
    const item = this.items.find((i) => i.id === id);
    if (!item) return;
    this.editingItemId = id;

    document.getElementById('editItemImg').src = this.objectUrls.get(id) || '';
    document.getElementById('editNameInput').value = item.name || '';
    document.getElementById('editPriceInput').value = item.price || '';
    document.getElementById('editCategorySelect').value = item.category || '上衣';
    document.getElementById('editColorSelect').value = item.colorFamily || '黑白灰';
    document.getElementById('editWearCountVal').textContent = `${item.wearCount || 0} 次`;

    const lastWornText = item.lastWornAt
      ? new Date(item.lastWornAt).toLocaleDateString('zh-CN')
      : '尚未穿过';
    document.getElementById('editLastWornVal').textContent = lastWornText;

    // Season checkboxes
    document.querySelectorAll('[data-edit-season]').forEach((cb) => {
      cb.checked = (item.seasons || []).includes(cb.dataset.editSeason);
    });

    document.getElementById('editItemModal')?.classList.add('open');
  }

  async saveEditedItem() {
    if (!this.editingItemId) return;
    const seasons = [];
    document.querySelectorAll('[data-edit-season]').forEach((cb) => {
      if (cb.checked) seasons.push(cb.dataset.editSeason);
    });

    await updateItem(this.editingItemId, {
      name: document.getElementById('editNameInput')?.value.trim() || '未命名单品',
      price: Number(document.getElementById('editPriceInput')?.value) || 0,
      category: document.getElementById('editCategorySelect')?.value || '上衣',
      colorFamily: document.getElementById('editColorSelect')?.value || '黑白灰',
      seasons: seasons.length ? seasons : ['春', '秋'],
    });

    document.getElementById('editItemModal')?.classList.remove('open');
    this.onToast('单品信息已更新');
    await this.onDataChanged();
  }

  async deleteEditingItem() {
    if (!this.editingItemId) return;
    if (!window.confirm('确定要删除这件衣物吗？此操作无法撤销。')) return;
    await deleteItem(this.editingItemId);
    this.editingItemId = null;
    document.getElementById('editItemModal')?.classList.remove('open');
    this.onToast('已删除单品');
    await this.onDataChanged();
  }

  async openBackupModal() {
    const stats = await getStorageStats();
    const mb = (stats.blobBytes / (1024 * 1024)).toFixed(2);
    const el = document.getElementById('backupStorageInfo');
    if (el) {
      el.textContent = `当前已存 ${stats.itemCount} 件衣物、${stats.ootdCount} 套 OOTD（图片占用约 ${mb} MB，IndexedDB 存储）`;
    }
    document.getElementById('backupModal')?.classList.add('open');
  }

  async handleExportBackup() {
    try {
      this.onToast('正在打包 JSON 备份文件...');
      const payload = await exportBackupJSON();
      const jsonStr = JSON.stringify(payload);
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const dateStr = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `ai-wardrobe-backup-${dateStr}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      this.onToast('备份已导出，请妥善保存至 iCloud 文件 📂');
    } catch (err) {
      console.error(err);
      this.onToast('导出失败，请重试');
    }
  }

  async handleImportBackup(file) {
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      const res = await importBackupJSON(data, { merge: true });
      document.getElementById('backupModal')?.classList.remove('open');
      this.onToast(`恢复成功：导入 ${res.importedItems} 件衣物、${res.importedOOTDs} 套穿搭 🎉`);
      await this.onDataChanged();
    } catch (err) {
      console.error(err);
      this.onToast(err.message || '导入失败：请检查 JSON 文件格式');
    }
  }

  /**
   * Generate crisp, transparent-background vector-rendered sample garments
   * so users can test Try-On, OOTD, CPW & Idle alerts right away.
   */
  async seedSampleWardrobe() {
    const now = Date.now();
    const dayMs = 86400000;
    const samples = [
      {
        name: '极简白棉 T 恤',
        category: '上衣',
        seasons: ['春', '夏', '秋'],
        colorFamily: '黑白灰',
        colorHex: '#F3F4F6',
        price: 129,
        wearCount: 18,
        lastWornAt: now - 2 * dayMs,
        shape: 'tshirt',
        fill: '#F8F8F8',
        stroke: '#D1D5DB',
      },
      {
        name: '雾霾蓝牛津衬衫',
        category: '上衣',
        seasons: ['春', '秋'],
        colorFamily: '蓝色系',
        colorHex: '#6B8EAE',
        price: 299,
        wearCount: 11,
        lastWornAt: now - 6 * dayMs,
        shape: 'shirt',
        fill: '#7498B8',
        stroke: '#517391',
      },
      {
        name: '卡其双排扣风衣',
        category: '外套',
        seasons: ['春', '秋', '冬'],
        colorFamily: '大地色',
        colorHex: '#C2A382',
        price: 899,
        wearCount: 9,
        lastWornAt: now - 15 * dayMs,
        shape: 'coat',
        fill: '#C6A684',
        stroke: '#9B7C5C',
      },
      {
        name: '炭黑西装外套',
        category: '外套',
        seasons: ['春', '秋', '冬'],
        colorFamily: '黑白灰',
        colorHex: '#2C2C2E',
        price: 699,
        wearCount: 4,
        lastWornAt: now - 205 * dayMs, // >180 days idle!
        shape: 'blazer',
        fill: '#2E2E32',
        stroke: '#161618',
      },
      {
        name: '水洗直筒牛仔裤',
        category: '裤装',
        seasons: ['春', '夏', '秋', '冬'],
        colorFamily: '蓝色系',
        colorHex: '#4A6FA5',
        price: 359,
        wearCount: 26,
        lastWornAt: now - 1 * dayMs,
        shape: 'pants',
        fill: '#4C70A3',
        stroke: '#334F78',
      },
      {
        name: '燕麦百褶半身裙',
        category: '半身裙',
        seasons: ['春', '夏', '秋'],
        colorFamily: '大地色',
        colorHex: '#D9C7B2',
        price: 269,
        wearCount: 7,
        lastWornAt: now - 192 * dayMs, // >180 days idle!
        shape: 'skirt',
        fill: '#D8C5AF',
        stroke: '#B39B82',
      },
      {
        name: '经典小白德训鞋',
        category: '鞋履',
        seasons: ['春', '夏', '秋', '冬'],
        colorFamily: '黑白灰',
        colorHex: '#ECECE8',
        price: 499,
        wearCount: 34,
        lastWornAt: now - 1 * dayMs,
        shape: 'shoes',
        fill: '#F2F1ED',
        stroke: '#B5B0A6',
      },
      {
        name: '焦糖托特通勤包',
        category: '配饰',
        seasons: ['春', '夏', '秋', '冬'],
        colorFamily: '大地色',
        colorHex: '#9E6240',
        price: 580,
        wearCount: 15,
        lastWornAt: now - 3 * dayMs,
        shape: 'bag',
        fill: '#9F6240',
        stroke: '#704127',
      },
    ];

    for (const s of samples) {
      const blob = await renderSampleGarmentBlob(s.shape, s.fill, s.stroke);
      await saveItem({
        name: s.name,
        category: s.category,
        seasons: s.seasons,
        colorFamily: s.colorFamily,
        colorHex: s.colorHex,
        price: s.price,
        wearCount: s.wearCount,
        lastWornAt: s.lastWornAt,
        imageBlob: blob,
        width: 320,
        height: 360,
      });
    }

    this.onToast('已加载 8 件示例透明底衣物，快去试穿台体验吧 ✨');
    await this.onDataChanged();
  }
}

function renderSampleGarmentBlob(shape, fill, stroke) {
  const c = document.createElement('canvas');
  c.width = 320;
  c.height = 360;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, c.width, c.height);

  ctx.fillStyle = fill;
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 4;
  ctx.lineJoin = 'round';

  ctx.beginPath();
  if (shape === 'tshirt') {
    ctx.moveTo(118, 42);
    ctx.quadraticCurveTo(160, 68, 202, 42);
    ctx.lineTo(255, 62);
    ctx.lineTo(290, 128);
    ctx.lineTo(242, 152);
    ctx.lineTo(226, 118);
    ctx.lineTo(228, 308);
    ctx.lineTo(92, 308);
    ctx.lineTo(94, 118);
    ctx.lineTo(78, 152);
    ctx.lineTo(30, 128);
    ctx.lineTo(65, 62);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (shape === 'shirt') {
    ctx.moveTo(122, 34);
    ctx.lineTo(160, 56);
    ctx.lineTo(198, 34);
    ctx.lineTo(246, 56);
    ctx.lineTo(286, 232);
    ctx.lineTo(244, 240);
    ctx.lineTo(224, 126);
    ctx.lineTo(226, 316);
    ctx.lineTo(94, 316);
    ctx.lineTo(96, 126);
    ctx.lineTo(76, 240);
    ctx.lineTo(34, 232);
    ctx.lineTo(74, 56);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Placket
    ctx.beginPath();
    ctx.moveTo(160, 56);
    ctx.lineTo(160, 314);
    ctx.stroke();
  } else if (shape === 'coat' || shape === 'blazer') {
    const bottomY = shape === 'coat' ? 338 : 284;
    ctx.moveTo(114, 34);
    ctx.lineTo(160, 118);
    ctx.lineTo(206, 34);
    ctx.lineTo(252, 54);
    ctx.lineTo(292, 236);
    ctx.lineTo(248, 244);
    ctx.lineTo(228, 128);
    ctx.lineTo(238, bottomY);
    ctx.lineTo(82, bottomY);
    ctx.lineTo(92, 128);
    ctx.lineTo(72, 244);
    ctx.lineTo(28, 236);
    ctx.lineTo(68, 54);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Lapel lines
    ctx.beginPath();
    ctx.moveTo(114, 34);
    ctx.lineTo(148, 122);
    ctx.lineTo(148, bottomY - 4);
    ctx.moveTo(206, 34);
    ctx.lineTo(172, 122);
    ctx.lineTo(172, bottomY - 4);
    ctx.stroke();
  } else if (shape === 'pants') {
    ctx.moveTo(86, 28);
    ctx.lineTo(234, 28);
    ctx.lineTo(246, 336);
    ctx.lineTo(178, 336);
    ctx.lineTo(160, 134);
    ctx.lineTo(142, 336);
    ctx.lineTo(74, 336);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (shape === 'skirt') {
    ctx.moveTo(96, 48);
    ctx.lineTo(224, 48);
    ctx.lineTo(268, 304);
    ctx.quadraticCurveTo(160, 322, 52, 304);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Pleats
    for (const x of [118, 146, 174, 202]) {
      ctx.beginPath();
      ctx.moveTo(x, 54);
      ctx.lineTo(x + (x - 160) * 0.45, 308);
      ctx.globalAlpha = 0.35;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  } else if (shape === 'shoes') {
    // Left shoe
    drawRoundedBox(ctx, 38, 175, 102, 54, 18);
    ctx.fill();
    ctx.stroke();
    // Right shoe
    drawRoundedBox(ctx, 180, 175, 102, 54, 18);
    ctx.fill();
    ctx.stroke();
  } else if (shape === 'bag') {
    // Handle
    ctx.beginPath();
    ctx.arc(160, 128, 42, Math.PI, 0);
    ctx.lineWidth = 8;
    ctx.stroke();
    ctx.lineWidth = 4;
    // Bag body
    drawRoundedBox(ctx, 74, 128, 172, 168, 18);
    ctx.fill();
    ctx.stroke();
  }

  return new Promise((resolve) => c.toBlob((blob) => resolve(blob), 'image/png'));
}

function drawRoundedBox(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
