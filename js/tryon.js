/**
 * js/tryon.js
 * Tab 2: Parametric Mannequin Try-On Stage & Layered Outfit Drawer.
 * Supports real-time body sliders, single-finger drag, two-finger pinch zoom,
 * fine-tune scale slider, random outfit generation, and OOTD saving.
 */

import {
  getAllItems,
  getSetting,
  setSetting,
  saveOOTD,
  incrementWearCount,
} from './db.js';
import {
  STAGE_W,
  STAGE_H,
  SKIN_TONES,
  DEFAULT_MANNEQUIN_CONFIG,
  computeBodyMetrics,
  renderMannequinSVG,
  getLayerAnchor,
  composeOutfitSnapshot,
} from './mannequin.js';

export const TRYON_SLOTS = [
  { key: 'top', label: '内搭/上衣', categories: ['上衣'] },
  { key: 'outerwear', label: '外套', categories: ['外套'] },
  { key: 'bottom', label: '下装', categories: ['裤装', '半身裙'] },
  { key: 'shoes', label: '鞋子', categories: ['鞋履'] },
  { key: 'accessory', label: '配饰', categories: ['配饰'] },
];

export class TryOnController {
  constructor({ onToast, onDataChanged }) {
    this.onToast = onToast;
    this.onDataChanged = onDataChanged;

    this.items = [];
    this.itemsById = new Map();
    this.objectUrls = new Map();

    this.config = { ...DEFAULT_MANNEQUIN_CONFIG };
    this.activeSlotTab = 'top';
    this.selectedLayerSlot = null;

    // { top: { itemId, offsetX, offsetY, scale }, ... }
    this.activeLayers = {};

    // Gesture state
    this.gesture = null;
    this.saveConfigTimer = null;
    this.bodyPanelOpen = false;
  }

  async init() {
    const savedCfg = await getSetting('mannequinConfig', null);
    if (savedCfg) {
      this.config = { ...DEFAULT_MANNEQUIN_CONFIG, ...savedCfg };
    }
    this.bindStaticEvents();
    this.renderSkinSwatches();
    this.syncBodyControlsUI();
    await this.refreshItems();
    this.renderStage();
    this.renderDrawer();
  }

  async refreshItems() {
    this.items = await getAllItems();
    this.itemsById.clear();

    const validIds = new Set();
    for (const item of this.items) {
      this.itemsById.set(item.id, item);
      validIds.add(item.id);
      if (item.imageBlob && !this.objectUrls.has(item.id)) {
        this.objectUrls.set(item.id, URL.createObjectURL(item.imageBlob));
      }
    }

    // Cleanup deleted items from cache & active layers
    for (const [id, url] of this.objectUrls.entries()) {
      if (!validIds.has(id)) {
        URL.revokeObjectURL(url);
        this.objectUrls.delete(id);
      }
    }
    for (const slot of Object.keys(this.activeLayers)) {
      if (!validIds.has(this.activeLayers[slot]?.itemId)) {
        delete this.activeLayers[slot];
        if (this.selectedLayerSlot === slot) this.selectedLayerSlot = null;
      }
    }

    this.renderStage();
    this.renderDrawer();
  }

  bindStaticEvents() {
    // Gender segmented toggle
    document.querySelectorAll('[data-gender-btn]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const gender = btn.dataset.genderBtn;
        if (this.config.gender === gender) return;
        this.config.gender = gender;
        // Adjust sensible default height/weight subtly if user hasn't customized heavily
        this.syncBodyControlsUI();
        this.renderStage();
        this.scheduleSaveConfig();
      });
    });

    // Body tuning drawer toggle
    const toggleBtn = document.getElementById('toggleBodyPanelBtn');
    const bodyPanel = document.getElementById('bodyParamsPanel');
    toggleBtn?.addEventListener('click', () => {
      this.bodyPanelOpen = !this.bodyPanelOpen;
      bodyPanel.classList.toggle('open', this.bodyPanelOpen);
      toggleBtn.classList.toggle('active', this.bodyPanelOpen);
    });

    // Sliders
    const bindSlider = (id, key, parseFn = Number) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('input', () => {
        this.config[key] = parseFn(el.value);
        this.syncBodyControlsUI();
        this.renderStage();
        this.scheduleSaveConfig();
      });
    };
    bindSlider('sliderHeight', 'height', Number);
    bindSlider('sliderWeight', 'weight', Number);
    bindSlider('sliderShoulder', 'shoulderRatio', (v) => Number(v) / 100);

    // Random outfit & Save OOTD & Clear
    document.getElementById('btnRandomOutfit')?.addEventListener('click', () => this.randomizeOutfit());
    document.getElementById('btnSaveOOTD')?.addEventListener('click', () => this.openSaveOOTDModal());
    document.getElementById('btnClearOutfit')?.addEventListener('click', () => {
      this.activeLayers = {};
      this.selectedLayerSlot = null;
      this.renderStage();
      this.renderDrawer();
      this.onToast('已清空模特穿搭');
    });

    // Layer micro-adjust bar
    const layerScaleInput = document.getElementById('layerScaleSlider');
    layerScaleInput?.addEventListener('input', () => {
      if (!this.selectedLayerSlot || !this.activeLayers[this.selectedLayerSlot]) return;
      this.activeLayers[this.selectedLayerSlot].scale = Number(layerScaleInput.value) / 100;
      document.getElementById('layerScaleVal').textContent = `${layerScaleInput.value}%`;
      this.updateGarmentLayerDOM(this.selectedLayerSlot);
    });

    document.getElementById('btnResetLayer')?.addEventListener('click', () => {
      if (!this.selectedLayerSlot || !this.activeLayers[this.selectedLayerSlot]) return;
      this.activeLayers[this.selectedLayerSlot].offsetX = 0;
      this.activeLayers[this.selectedLayerSlot].offsetY = 0;
      this.activeLayers[this.selectedLayerSlot].scale = 1;
      this.renderStage();
    });

    document.getElementById('btnRemoveLayer')?.addEventListener('click', () => {
      if (!this.selectedLayerSlot) return;
      delete this.activeLayers[this.selectedLayerSlot];
      this.selectedLayerSlot = null;
      this.renderStage();
      this.renderDrawer();
    });

    // Click empty stage area to deselect layer
    const stageEl = document.getElementById('mannequinStage');
    stageEl?.addEventListener('click', (e) => {
      if (!e.target.closest('.garment-layer')) {
        if (this.selectedLayerSlot) {
          this.selectedLayerSlot = null;
          this.updateSelectionUI();
        }
      }
    });

    // Slot tabs in lower drawer
    document.querySelectorAll('[data-tryon-slot]').forEach((tab) => {
      tab.addEventListener('click', () => {
        this.activeSlotTab = tab.dataset.tryonSlot;
        document.querySelectorAll('[data-tryon-slot]').forEach((t) => {
          t.classList.toggle('active', t.dataset.tryonSlot === this.activeSlotTab);
        });
        this.renderDrawer();
      });
    });

    // Save OOTD modal confirm
    document.getElementById('confirmSaveOotdBtn')?.addEventListener('click', () => this.confirmSaveOOTD());
    document.getElementById('closeOotdModalBtn')?.addEventListener('click', () => {
      document.getElementById('saveOotdModal')?.classList.remove('open');
    });
  }

  renderSkinSwatches() {
    const container = document.getElementById('skinToneSwatches');
    if (!container) return;
    container.innerHTML = SKIN_TONES.map(
      (tone) => `
      <button type="button"
        class="skin-swatch ${this.config.skinTone === tone.id ? 'active' : ''}"
        data-skin="${tone.id}"
        title="${tone.name}"
        style="background:${tone.fill}; border-color:${tone.stroke}">
        <span class="sr-only">${tone.name}</span>
      </button>
    `
    ).join('');

    container.querySelectorAll('.skin-swatch').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.config.skinTone = btn.dataset.skin;
        this.renderSkinSwatches();
        this.renderStage();
        this.scheduleSaveConfig();
      });
    });
  }

  syncBodyControlsUI() {
    document.querySelectorAll('[data-gender-btn]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.genderBtn === this.config.gender);
    });

    const hEl = document.getElementById('sliderHeight');
    const wEl = document.getElementById('sliderWeight');
    const sEl = document.getElementById('sliderShoulder');
    if (hEl) hEl.value = String(this.config.height);
    if (wEl) wEl.value = String(this.config.weight);
    if (sEl) sEl.value = String(Math.round(this.config.shoulderRatio * 100));

    const hVal = document.getElementById('valHeight');
    const wVal = document.getElementById('valWeight');
    const sVal = document.getElementById('valShoulder');
    const summary = document.getElementById('bodySummaryLabel');
    if (hVal) hVal.textContent = `${this.config.height} cm`;
    if (wVal) wVal.textContent = `${this.config.weight} kg`;
    if (sVal) sVal.textContent = `${Math.round(this.config.shoulderRatio * 100)}%`;
    if (summary) {
      summary.textContent = `${this.config.height}cm · ${this.config.weight}kg`;
    }
  }

  scheduleSaveConfig() {
    clearTimeout(this.saveConfigTimer);
    this.saveConfigTimer = setTimeout(() => {
      setSetting('mannequinConfig', this.config).catch(() => {});
    }, 300);
  }

  renderStage() {
    const svgHost = document.getElementById('mannequinSvgHost');
    const layersHost = document.getElementById('garmentLayersHost');
    if (!svgHost || !layersHost) return;

    svgHost.innerHTML = renderMannequinSVG(this.config);

    // Render active garment layers
    layersHost.innerHTML = '';
    const metrics = computeBodyMetrics(this.config);

    for (const slot of ['shoes', 'bottom', 'top', 'outerwear', 'accessory']) {
      const layer = this.activeLayers[slot];
      if (!layer || !layer.itemId) continue;
      const item = this.itemsById.get(layer.itemId);
      if (!item) continue;

      const url = this.objectUrls.get(item.id);
      if (!url) continue;

      const anchor = getLayerAnchor(slot, metrics, item.category);
      const el = document.createElement('div');
      el.className = `garment-layer ${this.selectedLayerSlot === slot ? 'selected' : ''}`;
      el.dataset.slot = slot;
      el.style.zIndex = String(anchor.zIndex);

      const img = document.createElement('img');
      img.src = url;
      img.alt = item.name;
      img.draggable = false;
      el.appendChild(img);

      layersHost.appendChild(el);
      this.applyLayerTransform(el, anchor, layer);
      this.bindLayerGestures(el, slot);
    }

    this.updateSelectionUI();
  }

  applyLayerTransform(el, anchor, layer) {
    const userScale = layer.scale || 1;
    const cx = anchor.cx + (layer.offsetX || 0);
    const cy = anchor.cy + (layer.offsetY || 0);
    const w = anchor.width * userScale;
    const h = anchor.height * userScale;

    el.style.left = `${(cx / STAGE_W) * 100}%`;
    el.style.top = `${(cy / STAGE_H) * 100}%`;
    el.style.width = `${(w / STAGE_W) * 100}%`;
    el.style.maxHeight = `${((h * 1.28) / STAGE_H) * 100}%`;
  }

  updateGarmentLayerDOM(slot) {
    const el = document.querySelector(`.garment-layer[data-slot="${slot}"]`);
    const layer = this.activeLayers[slot];
    if (!el || !layer) return;
    const item = this.itemsById.get(layer.itemId);
    if (!item) return;
    const metrics = computeBodyMetrics(this.config);
    const anchor = getLayerAnchor(slot, metrics, item.category);
    this.applyLayerTransform(el, anchor, layer);
  }

  updateSelectionUI() {
    document.querySelectorAll('.garment-layer').forEach((el) => {
      el.classList.toggle('selected', el.dataset.slot === this.selectedLayerSlot);
    });

    const bar = document.getElementById('layerAdjustBar');
    if (!bar) return;

    if (this.selectedLayerSlot && this.activeLayers[this.selectedLayerSlot]) {
      const layer = this.activeLayers[this.selectedLayerSlot];
      const slotMeta = TRYON_SLOTS.find((s) => s.key === this.selectedLayerSlot);
      const pct = Math.round((layer.scale || 1) * 100);
      document.getElementById('activeLayerName').textContent = slotMeta ? slotMeta.label : '已选衣物';
      const slider = document.getElementById('layerScaleSlider');
      if (slider) slider.value = String(pct);
      const val = document.getElementById('layerScaleVal');
      if (val) val.textContent = `${pct}%`;
      bar.classList.add('visible');
    } else {
      bar.classList.remove('visible');
    }
  }

  bindLayerGestures(el, slot) {
    const stageEl = document.getElementById('mannequinStage');

    const getStageScale = () => {
      const rect = stageEl.getBoundingClientRect();
      return {
        sx: STAGE_W / Math.max(1, rect.width),
        sy: STAGE_H / Math.max(1, rect.height),
      };
    };

    // Touch events (iPhone Safari native single-finger drag + two-finger pinch zoom)
    el.addEventListener(
      'touchstart',
      (e) => {
        e.stopPropagation();
        this.selectedLayerSlot = slot;
        this.updateSelectionUI();

        const layer = this.activeLayers[slot];
        if (!layer) return;

        if (e.touches.length === 1) {
          this.gesture = {
            mode: 'drag',
            slot,
            startX: e.touches[0].clientX,
            startY: e.touches[0].clientY,
            origOffsetX: layer.offsetX || 0,
            origOffsetY: layer.offsetY || 0,
          };
        } else if (e.touches.length === 2) {
          const dist = Math.hypot(
            e.touches[0].clientX - e.touches[1].clientX,
            e.touches[0].clientY - e.touches[1].clientY
          );
          this.gesture = {
            mode: 'pinch',
            slot,
            startDist: Math.max(10, dist),
            origScale: layer.scale || 1,
          };
        }
      },
      { passive: true }
    );

    el.addEventListener(
      'touchmove',
      (e) => {
        if (!this.gesture || this.gesture.slot !== slot) return;
        e.preventDefault();
        const layer = this.activeLayers[slot];
        if (!layer) return;

        if (this.gesture.mode === 'drag' && e.touches.length === 1) {
          const { sx, sy } = getStageScale();
          const dx = (e.touches[0].clientX - this.gesture.startX) * sx;
          const dy = (e.touches[0].clientY - this.gesture.startY) * sy;
          layer.offsetX = Math.max(-90, Math.min(90, this.gesture.origOffsetX + dx));
          layer.offsetY = Math.max(-120, Math.min(120, this.gesture.origOffsetY + dy));
          this.updateGarmentLayerDOM(slot);
        } else if (e.touches.length === 2) {
          const dist = Math.hypot(
            e.touches[0].clientX - e.touches[1].clientX,
            e.touches[0].clientY - e.touches[1].clientY
          );
          if (this.gesture.mode !== 'pinch') {
            this.gesture = {
              mode: 'pinch',
              slot,
              startDist: Math.max(10, dist),
              origScale: layer.scale || 1,
            };
          } else {
            const nextScale = Math.max(0.55, Math.min(1.85, this.gesture.origScale * (dist / this.gesture.startDist)));
            layer.scale = nextScale;
            this.updateGarmentLayerDOM(slot);
            this.updateSelectionUI();
          }
        }
      },
      { passive: false }
    );

    el.addEventListener('touchend', () => {
      this.gesture = null;
    });

    // Mouse / Pointer drag fallback for desktop testing
    el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.selectedLayerSlot = slot;
      this.updateSelectionUI();
      const layer = this.activeLayers[slot];
      if (!layer) return;

      const startX = e.clientX;
      const startY = e.clientY;
      const origX = layer.offsetX || 0;
      const origY = layer.offsetY || 0;
      const { sx, sy } = getStageScale();

      const onMove = (me) => {
        layer.offsetX = Math.max(-90, Math.min(90, origX + (me.clientX - startX) * sx));
        layer.offsetY = Math.max(-120, Math.min(120, origY + (me.clientY - startY) * sy));
        this.updateGarmentLayerDOM(slot);
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
  }

  renderDrawer() {
    const grid = document.getElementById('tryonDrawerGrid');
    if (!grid) return;

    const slotMeta = TRYON_SLOTS.find((s) => s.key === this.activeSlotTab) || TRYON_SLOTS[0];
    const matching = this.items.filter((item) => slotMeta.categories.includes(item.category));

    if (matching.length === 0) {
      grid.innerHTML = `
        <div class="drawer-empty">
          <p>暂无「${slotMeta.label}」单品</p>
          <span>去「我的衣橱」拍照入库或加载示例衣橱即可试穿</span>
        </div>
      `;
      return;
    }

    const currentWornId = this.activeLayers[slotMeta.key]?.itemId || null;

    grid.innerHTML = matching
      .map((item) => {
        const url = this.objectUrls.get(item.id) || '';
        const isWorn = currentWornId === item.id;
        return `
          <button type="button" class="drawer-item-card ${isWorn ? 'worn' : ''}" data-wear-id="${item.id}" data-wear-slot="${slotMeta.key}">
            <div class="drawer-item-thumb">
              <img src="${url}" alt="${escapeHtml(item.name)}" loading="lazy"/>
              ${isWorn ? '<span class="worn-badge">试穿中</span>' : ''}
            </div>
            <div class="drawer-item-name">${escapeHtml(item.name)}</div>
          </button>
        `;
      })
      .join('');

    grid.querySelectorAll('.drawer-item-card').forEach((card) => {
      card.addEventListener('click', () => {
        const itemId = card.dataset.wearId;
        const slot = card.dataset.wearSlot;
        this.toggleGarment(slot, itemId);
      });
    });
  }

  toggleGarment(slot, itemId) {
    if (this.activeLayers[slot]?.itemId === itemId) {
      delete this.activeLayers[slot];
      if (this.selectedLayerSlot === slot) this.selectedLayerSlot = null;
    } else {
      this.activeLayers[slot] = {
        itemId,
        offsetX: 0,
        offsetY: 0,
        scale: 1,
      };
      this.selectedLayerSlot = slot;
    }
    this.renderStage();
    this.renderDrawer();
  }

  /**
   * Apply a list of item IDs onto the mannequin (used by Stats recommendations or OOTD replay).
   */
  applyOutfitItems(itemIds, savedLayers = null) {
    this.activeLayers = {};
    this.selectedLayerSlot = null;

    if (savedLayers && Object.keys(savedLayers).length > 0) {
      for (const [slot, layer] of Object.entries(savedLayers)) {
        if (this.itemsById.has(layer.itemId)) {
          this.activeLayers[slot] = { ...layer };
        }
      }
    } else {
      for (const id of itemIds) {
        const item = this.itemsById.get(id);
        if (!item) continue;
        const slotObj = TRYON_SLOTS.find((s) => s.categories.includes(item.category));
        if (slotObj) {
          this.activeLayers[slotObj.key] = { itemId: item.id, offsetX: 0, offsetY: 0, scale: 1 };
        }
      }
    }

    this.renderStage();
    this.renderDrawer();
  }

  randomizeOutfit() {
    if (this.items.length === 0) {
      this.onToast('衣橱还是空的，先去添加衣物吧');
      return;
    }

    const pick = (cats) => {
      const pool = this.items.filter((i) => cats.includes(i.category));
      if (pool.length === 0) return null;
      return pool[Math.floor(Math.random() * pool.length)];
    };

    const nextLayers = {};
    const top = pick(['上衣']);
    const bottom = pick(['裤装', '半身裙']);
    const outer = Math.random() > 0.35 ? pick(['外套']) : null;
    const shoes = pick(['鞋履']);
    const acc = Math.random() > 0.5 ? pick(['配饰']) : null;

    if (top) nextLayers.top = { itemId: top.id, offsetX: 0, offsetY: 0, scale: 1 };
    if (bottom) nextLayers.bottom = { itemId: bottom.id, offsetX: 0, offsetY: 0, scale: 1 };
    if (outer) nextLayers.outerwear = { itemId: outer.id, offsetX: 0, offsetY: 0, scale: 1 };
    if (shoes) nextLayers.shoes = { itemId: shoes.id, offsetX: 0, offsetY: 0, scale: 1 };
    if (acc) nextLayers.accessory = { itemId: acc.id, offsetX: 0, offsetY: 0, scale: 1 };

    if (Object.keys(nextLayers).length === 0) {
      this.onToast('请先添加至少一件衣物');
      return;
    }

    this.activeLayers = nextLayers;
    this.selectedLayerSlot = null;
    this.renderStage();
    this.renderDrawer();
    this.onToast('已为你生成一套随机搭配 ✨');
  }

  openSaveOOTDModal() {
    const wornCount = Object.keys(this.activeLayers).length;
    if (wornCount === 0) {
      this.onToast('请先为模特穿上一件衣物再保存');
      return;
    }
    const modal = document.getElementById('saveOotdModal');
    const dateInput = document.getElementById('ootdDateInput');
    const nameInput = document.getElementById('ootdNameInput');
    if (dateInput) dateInput.value = new Date().toISOString().slice(0, 10);
    if (nameInput) nameInput.value = '';
    modal?.classList.add('open');
  }

  async confirmSaveOOTD() {
    const btn = document.getElementById('confirmSaveOotdBtn');
    if (btn) {
      btn.disabled = true;
      btn.textContent = '生成穿搭卡片中...';
    }
    try {
      const name = document.getElementById('ootdNameInput')?.value.trim() || '今日 OOTD';
      const date = document.getElementById('ootdDateInput')?.value || new Date().toISOString().slice(0, 10);
      const tempRange = document.getElementById('ootdTempSelect')?.value || '18-25°C';
      const city = document.getElementById('ootdCitySelect')?.value || '广州';
      const markWorn = document.getElementById('ootdMarkWornCheck')?.checked ?? true;

      const snapshotBlob = await composeOutfitSnapshot(this.config, this.activeLayers, this.itemsById);
      const itemIds = Object.values(this.activeLayers).map((l) => l.itemId);

      await saveOOTD({
        name,
        date,
        city,
        tempRange,
        itemIds,
        layers: JSON.parse(JSON.stringify(this.activeLayers)),
        mannequinConfig: { ...this.config },
        snapshotBlob,
      });

      if (markWorn) {
        await Promise.all(itemIds.map((id) => incrementWearCount(id)));
      }

      document.getElementById('saveOotdModal')?.classList.remove('open');
      this.onToast('已保存为今日穿搭 (OOTD) 🎉');
      await this.onDataChanged();
    } catch (err) {
      console.error(err);
      this.onToast('保存失败，请重试');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '确认保存 OOTD';
      }
    }
  }
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
