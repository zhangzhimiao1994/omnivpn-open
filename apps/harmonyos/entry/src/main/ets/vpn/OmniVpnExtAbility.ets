import { VpnExtensionAbility, vpnExtension } from '@kit.NetworkKit';
import { Want } from '@kit.AbilityKit';
import { fileIo as fs } from '@kit.CoreFileKit';
import { hilog } from '@kit.PerformanceAnalysisKit';

const DOMAIN = 0x0001;
const TAG = 'OmniVpnExtAbility';
const SELF_BUNDLE = 'com.omnivpn.harmonyos';

/**
 * HarmonyOS NEXT 原生 VpnExtensionAbility 实现
 * 建立鸿蒙系统级 TUN 虚拟网卡，配置分应用防回环，并写出编译配置供 NAPI Native 核心 (libomnivpn_core.so) 启动转发
 */
export default class OmniVpnExtAbility extends VpnExtensionAbility {
  private vpnConn: vpnExtension.VpnConnection | undefined = undefined;
  private tunFd: number = -1;

  onCreate(want: Want): void {
    hilog.info(DOMAIN, TAG, 'OmniVPN 鸿蒙 VpnExtensionAbility 启动');
    const core = (want.parameters?.['core'] as string) ?? 'sing-box';
    const configContent = (want.parameters?.['config'] as string) ?? '{}';
    const perAppMode = (want.parameters?.['perAppMode'] as string) ?? 'off';
    const perAppList = (want.parameters?.['perAppList'] as string[]) ?? [];
    this.setupTunnel(core, configContent, perAppMode, perAppList);
  }

  private async setupTunnel(
    core: string,
    configContent: string,
    perAppMode: string,
    perAppList: string[],
  ): Promise<void> {
    try {
      const cfgPath = `${this.context.filesDir}/active-sing-box.json`;
      const file = fs.openSync(cfgPath, fs.OpenMode.CREATE | fs.OpenMode.TRUNC | fs.OpenMode.WRITE_ONLY);
      fs.writeSync(file.fd, configContent);
      fs.closeSync(file);

      const trusted = perAppMode === 'whitelist' ? perAppList.filter((p) => p !== SELF_BUNDLE) : [];
      const blocked = perAppMode === 'blacklist'
        ? Array.from(new Set([...perAppList, SELF_BUNDLE]))
        : [SELF_BUNDLE];

      this.vpnConn = vpnExtension.createVpnConnection(this.context);
      const config: vpnExtension.VpnConfig = {
        addresses: [
          {
            address: { address: '172.19.0.1', family: 1 },
            prefixLength: 30,
          },
        ],
        dnsAddresses: ['1.1.1.1', '8.8.8.8'],
        mtu: 8500,
        isIPv4Accepted: true,
        isIPv6Accepted: false,
        isInternal: false,
        isBlocking: false,
        trustedApplications: trusted,
        blockedApplications: blocked,
      };
      this.tunFd = await this.vpnConn.create(config);
      hilog.info(DOMAIN, TAG, `鸿蒙 TUN 网卡创建成功: core=${core}, tunFd=${this.tunFd}, cfg=${cfgPath}`);
    } catch (err) {
      hilog.error(DOMAIN, TAG, `创建鸿蒙 VPN 隧道失败: ${JSON.stringify(err)}`);
    }
  }

  onDestroy(): void {
    if (this.vpnConn) {
      this.vpnConn.destroy();
      this.vpnConn = undefined;
    }
    this.tunFd = -1;
    hilog.info(DOMAIN, TAG, 'OmniVPN 鸿蒙 VpnExtensionAbility 已销毁');
  }
}
