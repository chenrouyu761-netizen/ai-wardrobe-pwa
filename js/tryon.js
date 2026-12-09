/**
 * js/tryon.js
 * Tab 2: Front-Facing 3D Fashion Avatar Stage (Three.js WebGL) + Layered Outfit Drawer.
 * Supports real-time 3D body morphing, 3D curved garment wrapping, tap raycasting,
 * single-finger drag, two-finger pinch zoom, scale slider, random outfit, and 3D OOTD snapshots.
 */

import {
  getAllItems,
  getSetting,
  setSetting,
  saveOOTD,
  incrementWearCount,
} from './db.js';
import {
  SKIN_TONES,
  DEFAULT_MANNEQUIN_CONFIG,
  Mannequin3DStage,
} from './mannequin3d.js';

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
    this.activeLayers = {};

    this.stage3D = null;
    this.stageReady = false;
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
    await this.init3DStage();
  }

  async init3DStage() {
    const host = document.getElementById('mannequin3DHost');
    const loadingEl = document.getElementById('stage3DLoading');
    if (!host) return;

    try {
      this.stage3D = new Mannequin3DStage(host);
      this.stage3D.config = { ...this.config };
      await this.stage3D.init();
      this.stageReady = true;
      if (loadingEl) loadingEl.style.display = 'none';
      this.bind3DStageGestures(host);
      await this.sync3DGarments();
    } catch (err) {
      console.error('3D stage init failed:', err);
      if (loadingEl) {
        loadingEl.textContent = '3D 模特引擎加载失败，请检查网络后刷新页面';
      }
    }
  }

  onTabActivated() {
    if (this.stage3D && this.stageReady) {
      requestAnimationFrame(() => this.stage3D.handleResize());
    }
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

    await this.sync3DGarments();
    this.renderDrawer();
  }

  async sync3DGarments() {
    if (!this.stage3D || !this.stageReady) return;
    await this.stage3D.syncGarments(this.activeLayers, this.itemsById, this.selectedLayerSlot);
    this.updateSelectionUI();
  }

  bindStaticEvents() {
    document.querySelectorAll('[data-gender-btn]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const gender = btn.dataset.genderBtn;
        if (this.config.gender === gender) return;
        this.config.gender = gender;
        this.syncBodyControlsUI();
        this.rebuild3DAvatar();
        this.scheduleSaveConfig();
      });
    });

    const toggleBtn = document.getElementById('toggleBodyPanelBtn');
    const bodyPanel = document.getElementById('bodyParamsPanel');
    toggleBtn?.addEventListener('click', () => {
      this.bodyPanelOpen = !this.bodyPanelOpen;
      bodyPanel.classList.toggle('open', this.bodyPanelOpen);
      toggleBtn.classList.toggle('active', this.bodyPanelOpen);
      setTimeout(() => this.stage3D?.handleResize(), 60);
    });

    const bindSlider = (id, key, parseFn = Number) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('input', () => {
        this.config[key] = parseFn(el.value);
        this.syncBodyControlsUI();
        this.rebuild3DAvatar();
        this.scheduleSaveConfig();
      });
    };
    bindSlider('sliderHeight', 'height', Number);
    bindSlider('sliderWeight', 'weight', Number);
    bindSlider('sliderShoulder', 'shoulderRatio', (v) => Number(v) / 100);

    document.getElementById('btnRandomOutfit')?.addEventListener('click', () => this.randomizeOutfit());
    document.getElementById('btnSaveOOTD')?.addEventListener('click', () => this.openSaveOOTDModal());
    document.getElementById('btnClearOutfit')?.addEventListener('click', async () => {
      this.activeLayers = {};
      this.selectedLayerSlot = null;
      await this.sync3DGarments();
      this.renderDrawer();
      this.onToast('已清空 3D 模特穿搭');
    });

    const layerScaleInput = document.getElementById('layerScaleSlider');
    layerScaleInput?.addEventListener('input', async () => {
      if (!this.selectedLayerSlot || !this.activeLayers[this.selectedLayerSlot]) return;
      this.activeLayers[this.selectedLayerSlot].scale = Number(layerScaleInput.value) / 100;
      document.getElementById('layerScaleVal').textContent = `${layerScaleInput.value}%`;
      await this.sync3DGarments();
    });

    document.getElementById('btnResetLayer')?.addEventListener('click', async () => {
      if (!this.selectedLayerSlot || !this.activeLayers[this.selectedLayerSlot]) return;
      this.activeLayers[this.selectedLayerSlot].offsetX = 0;
      this.activeLayers[this.selectedLayerSlot].offsetY = 0;
      this.activeLayers[this.selectedLayerSlot].scale = 1;
      await this.sync3DGarments();
    });

    document.getElementById('btnRemoveLayer')?.addEventListener('click', async () => {
      if (!this.selectedLayerSlot) return;
      delete this.activeLayers[this.selectedLayerSlot];
      this.selectedLayerSlot = null;
      await this.sync3DGarments();
      this.renderDrawer();
    });

    document.querySelectorAll('[data-tryon-slot]').forEach((tab) => {
      tab.addEventListener('click', () => {
        this.activeSlotTab = tab.dataset.tryonSlot;
        document.querySelectorAll('[data-tryon-slot]').forEach((t) => {
          t.classList.toggle('active', t.dataset.tryonSlot === this.activeSlotTab);
        });
        this.renderDrawer();
      });
    });

    document.getElementById('confirmSaveOotdBtn')?.addEventListener('click', () => this.confirmSaveOOTD());
    document.getElementById('closeOotdModalBtn')?.addEventListener('click', () => {
      document.getElementById('saveOotdModal')?.classList.remove('open');
    });
  }

  rebuild3DAvatar() {
    if (!this.stage3D || !this.stageReady) return;
    this.stage3D.rebuildAvatar(this.config);
    this.sync3DGarments();
  }

  bind3DStageGestures(host) {
    // Touch drag & pinch on 3D garment shells
    host.addEventListener(
      'touchstart',
      (e) => {
        if (!this.stage3D) return;
        const hitSlot = this.stage3D.pickGarmentAtClientPoint(
          e.touches[0].clientX,
          e.touches[0].clientY
        );
        if (hitSlot) {
          this.selectedLayerSlot = hitSlot;
          this.sync3DGarments();
        } else if (e.touches.length === 1 && !this.selectedLayerSlot) {
          return;
        }

        const slot = hitSlot || this.selectedLayerSlot;
        const layer = slot ? this.activeLayers[slot] : null;
        if (!layer) return;

        if (e.touches.length === 1) {
          this.gesture = {
            mode: 'drag',
            slot,
            startX: e.touches[0].clientX,
            startY: e.touches[0].clientY,
            origX: layer.offsetX || 0,
            origY: layer.offsetY || 0,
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

    host.addEventListener(
      'touchmove',
      (e) => {
        if (!this.gesture) return;
        const layer = this.activeLayers[this.gesture.slot];
        if (!layer) return;
        e.preventDefault();

        if (this.gesture.mode === 'drag' && e.touches.length === 1) {
          const dx = e.touches[0].clientX - this.gesture.startX;
          const dy = e.touches[0].clientY - this.gesture.startY;
          layer.offsetX = Math.max(-90, Math.min(90, this.gesture.origX + dx * 0.65));
          layer.offsetY = Math.max(-120, Math.min(120, this.gesture.origY + dy * 0.65));
          this.sync3DGarments();
        } else if (e.touches.length === 2) {
          const dist = Math.hypot(
            e.touches[0].clientX - e.touches[1].clientX,
            e.touches[0].clientY - e.touches[1].clientY
          );
          if (this.gesture.mode !== 'pinch') {
            this.gesture = {
              mode: 'pinch',
              slot: this.gesture.slot,
              startDist: Math.max(10, dist),
              origScale: layer.scale || 1,
            };
          } else {
            layer.scale = Math.max(0.55, Math.min(1.85, this.gesture.origScale * (dist / this.gesture.startDist)));
            this.sync3DGarments();
          }
        }
      },
      { passive: false }
    );

    host.addEventListener('touchend', () => {
      this.gesture = null;
    });

    // Mouse fallback for desktop preview
    host.addEventListener('mousedown', (e) => {
      if (!this.stage3D) return;
      const hitSlot = this.stage3D.pickGarmentAtClientPoint(e.clientX, e.clientY);
      if (!hitSlot) {
        if (this.selectedLayerSlot) {
          this.selectedLayerSlot = null;
          this.sync3DGarments();
        }
        return;
      }
      this.selectedLayerSlot = hitSlot;
      this.sync3DGarments();
      const layer = this.activeLayers[hitSlot];
      if (!layer) return;

      const startX = e.clientX;
      const startY = e.clientY;
      const origX = layer.offsetX || 0;
      const origY = layer.offsetY || 0;

      const onMove = (me) => {
        layer.offsetX = Math.max(-90, Math.min(90, origX + (me.clientX - startX) * 0.65));
        layer.offsetY = Math.max(-120, Math.min(120, origY + (me.clientY - startY) * 0.65));
        this.sync3DGarments();
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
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
        style="background:${tone.fill}; border-color:${tone.shade}">
        <span class="sr-only">${tone.name}</span>
      </button>
    `
    ).join('');

    container.querySelectorAll('.skin-swatch').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.config.skinTone = btn.dataset.skin;
        this.renderSkinSwatches();
        this.rebuild3DAvatar();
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
    if (summary) summary.textContent = `${this.config.height}cm · ${this.config.weight}kg`;
  }

  scheduleSaveConfig() {
    clearTimeout(this.saveConfigTimer);
    this.saveConfigTimer = setTimeout(() => {
      setSetting('mannequinConfig', this.config).catch(() => {});
    }, 300);
  }

  updateSelectionUI() {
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

  renderDrawer() {
    const grid = document.getElementById('tryonDrawerGrid');
    if (!grid) return;

    const slotMeta = TRYON_SLOTS.find((s) => s.key === this.activeSlotTab) || TRYON_SLOTS[0];
    const matching = this.items.filter((item) => slotMeta.categories.includes(item.category));

    if (matching.length === 0) {
      grid.innerHTML = `
        <div class="drawer-empty">
          <p>暂无「${slotMeta.label}」单品</p>
          <span>去「我的衣橱」拍照入库或加载示例衣橱即可 3D 试穿</span>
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
              ${isWorn ? '<span class="worn-badge">3D穿戴中</span>' : ''}
            </div>
            <div class="drawer-item-name">${escapeHtml(item.name)}</div>
          </button>
        `;
      })
      .join('');

    grid.querySelectorAll('.drawer-item-card').forEach((card) => {
      card.addEventListener('click', () => {
        this.toggleGarment(card.dataset.wearSlot, card.dataset.wearId);
      });
    });
  }

  async toggleGarment(slot, itemId) {
    if (this.activeLayers[slot]?.itemId === itemId) {
      delete this.activeLayers[slot];
      if (this.selectedLayerSlot === slot) this.selectedLayerSlot = null;
    } else {
      this.activeLayers[slot] = { itemId, offsetX: 0, offsetY: 0, scale: 1 };
      this.selectedLayerSlot = slot;
    }
    await this.sync3DGarments();
    this.renderDrawer();
  }

  async applyOutfitItems(itemIds, savedLayers = null) {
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

    await this.sync3DGarments();
    this.renderDrawer();
  }

  async randomizeOutfit() {
    if (this.items.length === 0) {
      this.onToast('衣橱还是空的，先去添加衣物吧');
      return;
    }
    const pick = (cats) => {
      const pool = this.items.filter((i) => cats.includes(i.category));
      return pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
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

    this.activeLayers = nextLayers;
    this.selectedLayerSlot = null;
    await this.sync3DGarments();
    this.renderDrawer();
    this.onToast('已为你生成一套 3D 随机搭配 ✨');
  }

  openSaveOOTDModal() {
    if (Object.keys(this.activeLayers).length === 0) {
      this.onToast('请先为 3D 模特穿上一件衣物再保存');
      return;
    }
    const dateInput = document.getElementById('ootdDateInput');
    const nameInput = document.getElementById('ootdNameInput');
    if (dateInput) dateInput.value = new Date().toISOString().slice(0, 10);
    if (nameInput) nameInput.value = '';
    document.getElementById('saveOotdModal')?.classList.add('open');
  }

  async confirmSaveOOTD() {
    const btn = document.getElementById('confirmSaveOotdBtn');
    if (btn) {
      btn.disabled = true;
      btn.textContent = '渲染 3D 穿搭图中...';
    }
    try {
      const name = document.getElementById('ootdNameInput')?.value.trim() || '今日 3D OOTD';
      const date = document.getElementById('ootdDateInput')?.value || new Date().toISOString().slice(0, 10);
      const tempRange = document.getElementById('ootdTempSelect')?.value || '18-25°C';
      const city = document.getElementById('ootdCitySelect')?.value || '广州';
      const markWorn = document.getElementById('ootdMarkWornCheck')?.checked ?? true;

      // Temporarily clear selection border for clean snapshot
      const prevSel = this.selectedLayerSlot;
      this.selectedLayerSlot = null;
      await this.sync3DGarments();
      const snapshotBlob = await this.stage3D.captureSnapshotBlob();
      this.selectedLayerSlot = prevSel;
      await this.sync3DGarments();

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
      this.onToast('已保存为今日 3D 穿搭 (OOTD) 🎉');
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
