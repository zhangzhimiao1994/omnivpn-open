/**
 * 原生系统托盘（内置极简矢量 PNG 图标，零外部图片缺失风险）
 */
import fs from 'node:fs';
import { Menu, Tray, nativeImage } from 'electron';
import type { ProxyMode } from '@omnivpn/core';

// 回退 16x16 青色圆盾 PNG Base64
const FALLBACK_ICON_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAWUlEQVR42mP8z8DwnwECWBgY/jNAAdMABv4zMDD8x2EAIzEa/jMwMPzHYQAjMRr+MzAw/MdhACMxGv4zMDD8x2EAIzEa/jMwMPzHYQAjMRr+MzAw/MdhACMRGgAqhB8R9d57kQAAAABJRU5ErkJggg==';

export interface TrayCallbacks {
  onShowWindow: () => void;
  onToggleConnect: () => void;
  onSetMode: (mode: ProxyMode) => void;
  onToggleSystemProxy: () => void;
  onQuit: () => void;
}

export class OmniTray {
  private tray: Tray;

  constructor(private readonly cbs: TrayCallbacks, iconPath?: string) {
    const icon =
      iconPath && fs.existsSync(iconPath)
        ? nativeImage.createFromPath(iconPath).resize({ width: 20, height: 20 })
        : nativeImage.createFromDataURL(FALLBACK_ICON_DATA_URL);
    this.tray = new Tray(icon);
    this.tray.setToolTip('OmniVPN');
    if (process.platform === 'win32') {
      this.tray.on('click', () => this.cbs.onShowWindow());
    }
    this.tray.on('double-click', () => this.cbs.onShowWindow());
    this.refresh({ connected: false, proxyMode: 'rule', systemProxy: false });
  }

  refresh(state: { connected: boolean; proxyMode: ProxyMode; systemProxy: boolean }): void {
    const menu = Menu.buildFromTemplate([
      { label: '打开 OmniVPN 主界面', click: () => this.cbs.onShowWindow() },
      { type: 'separator' },
      {
        label: state.connected ? '● 断开智能代理' : '○ 一键智能连接',
        click: () => this.cbs.onToggleConnect(),
      },
      {
        label: '代理模式',
        submenu: [
          { label: '智能分流', type: 'radio', checked: state.proxyMode === 'rule', click: () => this.cbs.onSetMode('rule') },
          { label: '全局代理', type: 'radio', checked: state.proxyMode === 'global', click: () => this.cbs.onSetMode('global') },
          { label: '全直连', type: 'radio', checked: state.proxyMode === 'direct', click: () => this.cbs.onSetMode('direct') },
        ],
      },
      {
        label: '系统代理接管',
        type: 'checkbox',
        checked: state.systemProxy,
        click: () => this.cbs.onToggleSystemProxy(),
      },
      { type: 'separator' },
      { label: '彻底退出 OmniVPN', click: () => this.cbs.onQuit() },
    ]);
    this.tray.setContextMenu(menu);
  }

  destroy(): void {
    this.tray.destroy();
  }
}
