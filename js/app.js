/**
 * js/app.js
 * Main PWA entry point: Tab navigation, Service Worker registration,
 * iOS "Add to Home Screen" guide banner, and cross-module coordination.
 */

import { openDB } from './db.js';
import { WardrobeController } from './wardrobe.js';
import { TryOnController } from './tryon.js';
import { StatsController } from './stats.js';

let toastTimer = null;

function showToast(message) {
  const el = document.getElementById('appToast');
  if (!el) return;
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.remove('show');
  }, 2400);
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register('./sw.js', { scope: './' })
        .catch((err) => console.warn('SW registration skipped:', err));
    });
  }
}

function setupIOSInstallBanner() {
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  const dismissed = sessionStorage.getItem('iosBannerDismissed') === '1';

  const banner = document.getElementById('iosInstallBanner');
  if (!banner) return;

  if (isIOS && !isStandalone && !dismissed) {
    banner.classList.add('visible');
  }

  document.getElementById('dismissIosBanner')?.addEventListener('click', () => {
    banner.classList.remove('visible');
    sessionStorage.setItem('iosBannerDismissed', '1');
  });
}

async function bootstrap() {
  registerServiceWorker();
  setupIOSInstallBanner();

  try {
    await openDB();
  } catch (err) {
    console.error(err);
    showToast('本地数据库初始化失败，请关闭 Safari 无痕浏览模式');
  }

  let wardrobeCtrl;
  let tryOnCtrl;
  let statsCtrl;

  const switchTab = (tabName) => {
    document.querySelectorAll('.tab-view').forEach((v) => {
      v.classList.toggle('active', v.dataset.tabView === tabName);
    });
    document.querySelectorAll('.tab-bar-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === tabName);
    });
    // Trigger chart resize/refresh when entering stats, or 3D canvas resize on tryon
    if (tabName === 'stats' && statsCtrl) {
      statsCtrl.refresh();
    } else if (tabName === 'tryon' && tryOnCtrl) {
      tryOnCtrl.onTabActivated();
    }
  };

  const handleDataChanged = async () => {
    await Promise.all([
      wardrobeCtrl?.refresh(),
      tryOnCtrl?.refreshItems(),
      statsCtrl?.refresh(),
    ]);
  };

  wardrobeCtrl = new WardrobeController({
    onToast: showToast,
    onDataChanged: handleDataChanged,
    onTryItem: (itemId) => {
      switchTab('tryon');
      tryOnCtrl.applyOutfitItems([itemId], null);
      showToast('已将该单品穿到模特身上 ✨');
    },
  });

  tryOnCtrl = new TryOnController({
    onToast: showToast,
    onDataChanged: handleDataChanged,
  });

  statsCtrl = new StatsController({
    onToast: showToast,
    onDataChanged: handleDataChanged,
    onReplayOutfit: (itemIds, savedLayers) => {
      switchTab('tryon');
      tryOnCtrl.applyOutfitItems(itemIds, savedLayers);
      showToast('已在试穿台还原搭配方案 ✨');
    },
  });

  document.querySelectorAll('.tab-bar-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Close modal when tapping backdrop
  document.querySelectorAll('.modal-backdrop').forEach((modal) => {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) modal.classList.remove('open');
    });
  });

  await Promise.all([wardrobeCtrl.init(), tryOnCtrl.init(), statsCtrl.init()]);
}

bootstrap();
