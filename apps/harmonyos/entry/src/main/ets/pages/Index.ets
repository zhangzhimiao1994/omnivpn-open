import { webview } from '@kit.ArkWeb';
import { common } from '@kit.AbilityKit';
import { HarmonyBridge } from '../bridge/HarmonyBridge';

/**
 * HarmonyOS NEXT 主页面：通过 ArkWeb 加载六端共享 @omnivpn/ui 并注入 omniHarmonyBridge
 */
@Entry
@Component
struct Index {
  private controller: webview.WebviewController = new webview.WebviewController();
  private bridge: HarmonyBridge = new HarmonyBridge(getContext(this) as common.UIAbilityContext);

  build() {
    Column() {
      Web({ src: $rawfile('web/index.html'), controller: this.controller })
        .javaScriptAccess(true)
        .domStorageAccess(true)
        .fileAccess(true)
        .javaScriptProxy({
          object: this.bridge,
          name: 'omniHarmonyBridge',
          methodList: ['invoke'],
          controller: this.controller,
        })
        .width('100%')
        .height('100%')
        .backgroundColor('#020617')
    }
    .width('100%')
    .height('100%')
    .backgroundColor('#020617')
  }
}
