import { getSharedBgmManager } from './audio/BgmManager.ts';
import { HERO_LIST } from './config/constants.ts';
import { loadPersistedSettings } from './config/settings.ts';

const root = document.getElementById('app')!;
const title = document.getElementById('screen-title')!;
const menu = document.querySelector<HTMLElement>('.menu-buttons')!;
const status = document.getElementById('boot-status')!;
const params = new URLSearchParams(location.search);

function showLoadError(error: unknown): void {
  console.error('[Warlock Brawl] 启动失败', error);
  title.classList.remove('hidden');
  menu.inert = true;
  status.textContent = '加载失败，请检查网络及 WebGL 2 支持。';
  const retry = document.createElement('button');
  retry.className = 'btn secondary';
  retry.textContent = '重新加载';
  retry.onclick = () => location.reload();
  status.append(' ', retry);
}

async function boot(): Promise<void> {
  const preview = params.get('preview');
  if (preview === 'turnaround' || preview === 'sfx' || preview === 'bgm') {
    title.classList.add('hidden');
    if (preview === 'turnaround') {
      const { mountTurnaroundPreview } = await import('./preview/TurnaroundPreview.ts');
      mountTurnaroundPreview(root);
    } else if (preview === 'sfx') {
      const { mountSfxPreview } = await import('./preview/SfxPreview.ts');
      mountSfxPreview(root);
    } else {
      const { mountBgmPreview } = await import('./preview/BgmPreview.ts');
      mountBgmPreview(root);
    }
    return;
  }

  const autostart = params.get('autostart') === '1';
  title.classList.toggle('hidden', autostart);
  const gallery = document.querySelector('.menu-gallery')!;
  for (const hero of HERO_LIST) {
    const banner = document.createElement('div');
    banner.className = 'hero-banner';
    banner.style.setProperty('--accent', hero.tagColor);
    const image = document.createElement('img');
    image.loading = autostart ? 'lazy' : 'eager';
    image.src = hero.portraitUrl;
    image.alt = '';
    const name = document.createElement('span');
    name.textContent = hero.name.split(' ')[0];
    banner.append(image, name);
    gallery.appendChild(banner);
  }
  if (autostart) {
    const { mountGame } = await import('./main.ts');
    mountGame(root);
    return;
  }

  // Start title screen BGM (random 2-track medieval pool) on first user interaction or autoplay.
  const initialSettings = loadPersistedSettings();
  const titleBgm = getSharedBgmManager();
  titleBgm.setVolume(initialSettings.bgmVolume);
  titleBgm.setMuted(initialSettings.muted);
  titleBgm.setPlayInBackground(initialSettings.bgmPlayInBackground);
  void titleBgm.playScene('title', 0.45);
  const unlockTitleBgm = () => {
    titleBgm.resumePendingScene();
    if (titleBgm.isPlaying()) {
      window.removeEventListener('pointerdown', unlockTitleBgm);
      window.removeEventListener('keydown', unlockTitleBgm);
    }
  };
  window.addEventListener('pointerdown', unlockTitleBgm);
  window.addEventListener('keydown', unlockTitleBgm);

  // Hybrid boot: render the lightweight static title immediately with zero WebGL/RAF,
  // then prefetch the combat bundle during browser idle so the first menu click feels instant.
  let mainModulePromise: Promise<typeof import('./main.ts')> | null = null;
  const loadMainModule = (): Promise<typeof import('./main.ts')> => {
    if (!mainModulePromise) {
      mainModulePromise = import('./main.ts').catch((err) => {
        mainModulePromise = null;
        throw err;
      });
    }
    return mainModulePromise;
  };

  const scheduleIdlePreload = (): void => {
    const startPreload = () => {
      void loadMainModule().catch(() => {
        // Silently ignore background prefetch error; click handler surfaces retry UI if needed.
      });
    };
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    };
    if (typeof w.requestIdleCallback === 'function') {
      w.requestIdleCallback(startPreload, { timeout: 600 });
    } else {
      window.setTimeout(startPreload, 320);
    }
  };
  scheduleIdlePreload();

  menu.addEventListener('click', async function enter(event) {
    const button = (event.target as Element).closest('button');
    if (!button || menu.inert) return;
    menu.removeEventListener('click', enter);
    menu.inert = true;
    status.textContent = '正在准备竞技场…';
    try {
      const { mountGame } = await loadMainModule();
      mountGame(root);
      menu.inert = false;
      status.textContent = '';
      button.click();
    } catch (error) {
      showLoadError(error);
    }
  });
}

void boot().catch(showLoadError);
