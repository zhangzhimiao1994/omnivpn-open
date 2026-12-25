/**
 * 跨平台系统代理接管控制器
 * - Windows：安全通过 reg.exe 修改 HKCU Internet Settings 并调用 WinINet 立即刷新生效
 * - macOS：通过 networksetup 设置 Wi-Fi/以太网代理
 * - Linux：通过 gsettings 设置 GNOME 系统代理
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const WIN_REG_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
const DEFAULT_BYPASS = 'localhost;127.*;10.*;172.16.*;172.17.*;172.18.*;172.19.*;172.20.*;172.31.*;192.168.*;<local>';

async function refreshWindowsInternetOptions(): Promise<void> {
  const psScript = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class WinInet {
  [DllImport("wininet.dll", SetLastError = true)]
  public static extern bool InternetSetOption(IntPtr hInternet, int dwOption, IntPtr lpBuffer, int dwBufferLength);
}
"@
[WinInet]::InternetSetOption([IntPtr]::Zero, 39, [IntPtr]::Zero, 0) | Out-Null
[WinInet]::InternetSetOption([IntPtr]::Zero, 37, [IntPtr]::Zero, 0) | Out-Null
`;
  try {
    await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], { timeout: 5000 });
  } catch {
    // 刷新失败不影响注册表已写入
  }
}

export async function setSystemProxy(enabled: boolean, port: number): Promise<void> {
  const safePort = Number.isFinite(port) && port > 0 && port < 65536 ? Math.floor(port) : 7890;

  if (process.platform === 'win32') {
    await execFileAsync('reg.exe', ['add', WIN_REG_KEY, '/v', 'ProxyEnable', '/t', 'REG_DWORD', '/d', enabled ? '1' : '0', '/f']);
    if (enabled) {
      await execFileAsync('reg.exe', ['add', WIN_REG_KEY, '/v', 'ProxyServer', '/t', 'REG_SZ', '/d', `127.0.0.1:${safePort}`, '/f']);
      await execFileAsync('reg.exe', ['add', WIN_REG_KEY, '/v', 'ProxyOverride', '/t', 'REG_SZ', '/d', DEFAULT_BYPASS, '/f']);
    }
    await refreshWindowsInternetOptions();
    return;
  }

  if (process.platform === 'darwin') {
    const macBypass = ['127.0.0.1', 'localhost', '*.local', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', 'timestamp.apple.com'];
    let services: string[] = ['Wi-Fi'];
    try {
      const { stdout } = await execFileAsync('networksetup', ['-listallnetworkservices'], { timeout: 4000 });
      const parsed = stdout
        .split(/\r?\n/)
        .slice(1)
        .map((line) => line.trim())
        .filter((line) => line.length > 0 && !line.startsWith('*'));
      if (parsed.length > 0) services = parsed;
    } catch {
      // 回退默认 Wi-Fi
    }

    for (const svc of services) {
      try {
        if (enabled) {
          await execFileAsync('networksetup', ['-setwebproxy', svc, '127.0.0.1', String(safePort)]);
          await execFileAsync('networksetup', ['-setsecurewebproxy', svc, '127.0.0.1', String(safePort)]);
          await execFileAsync('networksetup', ['-setsocksfirewallproxy', svc, '127.0.0.1', String(safePort)]);
          await execFileAsync('networksetup', ['-setwebproxystate', svc, 'on']);
          await execFileAsync('networksetup', ['-setsecurewebproxystate', svc, 'on']);
          await execFileAsync('networksetup', ['-setsocksfirewallproxystate', svc, 'on']);
          await execFileAsync('networksetup', ['-setproxybypassdomains', svc, ...macBypass]);
        } else {
          await execFileAsync('networksetup', ['-setwebproxystate', svc, 'off']);
          await execFileAsync('networksetup', ['-setsecurewebproxystate', svc, 'off']);
          await execFileAsync('networksetup', ['-setsocksfirewallproxystate', svc, 'off']);
        }
      } catch {
        // 跳过未连接或虚拟网卡，确保当前活跃网络接口正常生效
      }
    }
    return;
  }

  // Linux GNOME
  try {
    await execFileAsync('gsettings', ['set', 'org.gnome.system.proxy', 'mode', enabled ? 'manual' : 'none']);
    if (enabled) {
      await execFileAsync('gsettings', ['set', 'org.gnome.system.proxy.http', 'host', '127.0.0.1']);
      await execFileAsync('gsettings', ['set', 'org.gnome.system.proxy.http', 'port', String(safePort)]);
      await execFileAsync('gsettings', ['set', 'org.gnome.system.proxy.https', 'host', '127.0.0.1']);
      await execFileAsync('gsettings', ['set', 'org.gnome.system.proxy.https', 'port', String(safePort)]);
    }
  } catch {
    // 非 GNOME 桌面环境静默跳过
  }
}
