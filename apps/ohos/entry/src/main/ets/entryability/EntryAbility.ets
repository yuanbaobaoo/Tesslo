import { RustAbility } from '@ohos-rs/ability'
import Want from '@ohos.app.ability.Want'
import { AbilityConstant } from '@kit.AbilityKit';
import window from '@ohos.window';
import { deviceInfo } from '@kit.BasicServicesKit';

import { startTessloBleBridge, stopTessloBleBridge } from '../ble/BleTcpBridge';
import { startTessloFileBridge, stopTessloFileBridge } from '../file/FileBridge';

export default class EntryAbility extends RustAbility {
  // change to dynamic library name
  public moduleName: string = "tesslo_desktop_lib"
  public defaultPage: boolean = true;
  public mode: 'xcomponent' | 'webview' = 'webview'

  async onCreate(want: Want, launchParam: AbilityConstant.LaunchParam): Promise<void> {
    super.onCreate(want, launchParam);
    // 模拟器没有蓝牙硬件，桥切到内置模拟外设；真机走真实 BLE。
    const simulate = deviceInfo.productModel === 'emulator';
    try {
      await startTessloBleBridge(20113, simulate, this.context);
    } catch (error) {
      console.error(`[ble] bridge start failed: ${String(error)}`);
    }
    // 文件桥：给 Rust 宿主提供系统保存位置选择与按 URI 落盘（20114）。
    try {
      await startTessloFileBridge(20114, this.context);
    } catch (error) {
      console.error(`[file] bridge start failed: ${String(error)}`);
    }
  }

  async onDestroy(): Promise<void> {
    await stopTessloFileBridge();
    await stopTessloBleBridge();
    super.onDestroy();
  }

  async onWindowStageCreate(windowStage: window.WindowStage): Promise<void> {
    const window = windowStage.getMainWindowSync();
    await window.setWindowLayoutFullScreen(false);
    super.onWindowStageCreate(windowStage);
  }
}
