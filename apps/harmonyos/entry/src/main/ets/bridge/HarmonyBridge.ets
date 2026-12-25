import { vpnExtension } from '@kit.NetworkKit';
import { common } from '@kit.AbilityKit';
import { pasteboard } from '@kit.BasicServicesKit';

/**
 * 鸿蒙 ArkWeb JavaScriptProxy 桥接器，严格对齐 @omnivpn/core PlatformBridge 契约
 */
export class HarmonyBridge {
  private context: common.UIAbilityContext;

  constructor(context: common.UIAbilityContext) {
    this.context = context;
  }

  invoke(method: string, payloadJson: string): string {
    let payload: Record<string, Object> = {};
    try {
      payload = JSON.parse(payloadJson) as Record<string, Object>;
    } catch {
      payload = {};
    }

    if (method === 'startVpn') {
      vpnExtension.startVpnExtensionAbility({
        bundleName: 'com.omnivpn.harmonyos',
        abilityName: 'OmniVpnExtAbility',
        parameters: {
          core: (payload['core'] as string) ?? 'sing-box',
          config: (payload['config'] as string) ?? '{}',
          perAppMode: (payload['perAppMode'] as string) ?? 'off',
          perAppList: (payload['perAppList'] as string[]) ?? [],
        },
      });
      return '{"ok":true}';
    }

    if (method === 'stopVpn') {
      vpnExtension.stopVpnExtensionAbility({
        bundleName: 'com.omnivpn.harmonyos',
        abilityName: 'OmniVpnExtAbility',
      });
      return '{"ok":true}';
    }

    if (method === 'writeClipboard') {
      const text = (payload['text'] as string) ?? '';
      const data = pasteboard.createData(pasteboard.MIMETYPE_TEXT_PLAIN, text);
      pasteboard.getSystemPasteboard().setData(data);
      return '{"ok":true}';
    }

    if (method === 'getAppVersion') {
      return '{"ok":true,"version":"1.0.26"}';
    }

    return '{"ok":true}';
  }
}
