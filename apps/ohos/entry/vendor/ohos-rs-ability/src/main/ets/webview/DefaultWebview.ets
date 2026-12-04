import { UIContext } from "@ohos.arkui.UIContext";
import web_webview from "@ohos.web.webview";
import { NodeController, BuilderNode, FrameNode } from "@ohos.arkui.node";
import {
  getPermissionStatus,
  PERMISSION_STATUS_GRANTED,
  PERMISSION_STATUS_INVALID,
  randomString,
} from "../helper";
import { OnDownloadStartResult } from "../ability/type";
import { getCookies, JsHelper } from "./Utils";
import { WebHeader } from "@kit.ArkUI";
import hilog from "@ohos.hilog";

/** WebView 权限回调的日志标签：真机用 `hilog | grep TessloWebPerm` 过滤。 */
const PERMISSION_LOG_TAG = "TessloWebPerm";

/** 放行的受保护资源类型：只放行麦克风采集，相机 / 传感器 / MIDI 一律拒绝。 */
const ALLOWED_RESOURCE_TYPES: string[] = [ProtectedResourceType.AUDIO_CAPTURE];

/** 麦克风采集对应的系统权限名。 */
const MICROPHONE_PERMISSION = "ohos.permission.MICROPHONE";

/** 是否拒绝空 origin。 */
const DENY_EMPTY_ORIGIN: boolean = true;

/** 允许发起权限请求的 origin 前缀白名单；空数组表示不按 origin 过滤。 */
const ALLOWED_ORIGIN_PREFIXES: string[] = [];

/** 明确不属于本应用的 origin 前缀黑名单；命中即拒绝。 */
const DENIED_ORIGIN_PREFIXES: string[] = [];

/**
 * 取 origin 的主机部分（去掉协议、端口与路径）。
 *
 * @param origin 原始 origin 文本。
 * @returns 主机名；解析不出时为空串。
 */
function hostOf(origin: string): string {
  const schemeEnd = origin.indexOf("://");
  if (schemeEnd < 0) {
    return "";
  }
  const rest = origin.substring(schemeEnd + 3);
  const slash = rest.indexOf("/");
  const authority = slash < 0 ? rest : rest.substring(0, slash);
  const at = authority.lastIndexOf("@");
  const hostPort = at < 0 ? authority : authority.substring(at + 1);
  const colon = hostPort.lastIndexOf(":");
  return colon < 0 ? hostPort : hostPort.substring(0, colon);
}

/**
 * 判断主机是否回环地址。
 *
 * @param host 主机名。
 * @returns 是回环地址时为 true。
 */
function isLoopbackHost(host: string): boolean {
  const lower = host.toLowerCase();
  if (lower.length === 0) {
    return false;
  }
  if (lower === "localhost" || lower.endsWith(".localhost")) {
    return true;
  }
  if (lower === "::1" || lower === "[::1]") {
    return true;
  }
  return lower.startsWith("127.");
}

/**
 * 判断 origin 是否明显不属于本应用。
 *
 * 本应用页面走自定义协议（tauri://），素材走本机静态服务（127.0.0.1）；因此
 * http/https 且主机非回环时才算「明显不属于本应用」。自定义协议等未知形态一律
 * 放行，交由系统权限状态决定——ArkWeb 在自定义协议下给出的 origin 形态未经验证，
 * 不能因形态未知就全拒。
 *
 * @param origin 原始 origin 文本。
 * @returns 明显不属于本应用时为 true。
 */
function isForeignOrigin(origin: string): boolean {
  const lower = origin.toLowerCase();
  if (!lower.startsWith("http://") && !lower.startsWith("https://")) {
    return false;
  }
  return !isLoopbackHost(hostOf(lower));
}

/**
 * 处理 WebView 的受保护资源请求（麦克风 / 相机等）。
 *
 * 判定完全同步完成：先看 origin，再看资源类型，最后查系统权限状态——已授权才放行，
 * 其余一律拒绝。不做延后授权：回调返回前不表态会被 ArkWeb 判为超时拒绝。
 *
 * @param request ArkWeb 交回的权限请求对象。
 */
function handlePermissionRequest(request: PermissionRequest): void {
  const origin = request.getOrigin();
  const resources = request.getAccessibleResource();
  hilog.info(
    0x0000,
    PERMISSION_LOG_TAG,
    "onPermissionRequest: origin=%{public}s resources=%{public}s",
    origin,
    JSON.stringify(resources),
  );

  if (DENY_EMPTY_ORIGIN && origin.length === 0) {
    hilog.warn(0x0000, PERMISSION_LOG_TAG, "onPermissionRequest: deny reason=empty_origin");
    request.deny();
    return;
  }
  if (DENIED_ORIGIN_PREFIXES.some((prefix) => origin.startsWith(prefix))) {
    hilog.warn(0x0000, PERMISSION_LOG_TAG, "onPermissionRequest: deny reason=denied_origin");
    request.deny();
    return;
  }
  if (
    ALLOWED_ORIGIN_PREFIXES.length > 0 &&
    !ALLOWED_ORIGIN_PREFIXES.some((prefix) => origin.startsWith(prefix))
  ) {
    hilog.warn(
      0x0000,
      PERMISSION_LOG_TAG,
      "onPermissionRequest: deny reason=origin_not_allowed",
    );
    request.deny();
    return;
  }
  if (isForeignOrigin(origin)) {
    hilog.warn(0x0000, PERMISSION_LOG_TAG, "onPermissionRequest: deny reason=foreign_origin");
    request.deny();
    return;
  }

  const unsupported: string[] = resources.filter(
    (item) => !ALLOWED_RESOURCE_TYPES.includes(item),
  );
  if (resources.length === 0 || unsupported.length > 0) {
    hilog.warn(
      0x0000,
      PERMISSION_LOG_TAG,
      "onPermissionRequest: deny reason=unsupported_resource resources=%{public}s",
      JSON.stringify(resources),
    );
    request.deny();
    return;
  }

  let status: number = PERMISSION_STATUS_INVALID;
  try {
    status = getPermissionStatus(MICROPHONE_PERMISSION);
  } catch (error) {
    hilog.error(
      0x0000,
      PERMISSION_LOG_TAG,
      "onPermissionRequest: deny reason=status_error message=%{public}s",
      (error as BusinessError).message,
    );
    request.deny();
    return;
  }
  hilog.info(
    0x0000,
    PERMISSION_LOG_TAG,
    "onPermissionRequest: permission=%{public}s status=%{public}d",
    MICROPHONE_PERMISSION,
    status,
  );
  if (status !== PERMISSION_STATUS_GRANTED) {
    hilog.warn(0x0000, PERMISSION_LOG_TAG, "onPermissionRequest: deny reason=not_granted");
    request.deny();
    return;
  }

  hilog.info(
    0x0000,
    PERMISSION_LOG_TAG,
    "onPermissionRequest: grant resources=%{public}s",
    JSON.stringify(resources),
  );
  request.grant(resources);
}

export interface WebviewStyle {
  x?: number | string;
  y?: number | string;
  backgroundColor?: string | Color;
  visible?: string;
}

export interface WebviewInitData {
  webTag?: string;
  url: string;
  style?: WebviewStyle;
  controller?: WebviewController;
  javascriptEnable?: boolean;
  devtools?: boolean;
  autoplay?: boolean;
  userAgent?: string;
  initializationScripts?: ScriptItem[];
  headers?: Record<string, string>;
  html?: string;
  onDragAndDrop?: (event: string) => void;
  onDownloadStart?: (url: string, tempPath: string | undefined) => OnDownloadStartResult;
  onDownloadEnd?: (url: string, tempPath: string | undefined, success: boolean) => void;
  onNavigationRequest?: (url: string) => boolean;
  onTitleChange?: (title: string) => void;
}

interface WebviewNodeData extends WebviewInitData {
  controller: WebviewController;
}

@Builder
function WebBuilder(data: WebviewNodeData) {
  // init with empty url and reload with loadUrl or loadData with onControllerAttach
  Web({ src: "", controller: data.controller as web_webview.WebviewController })
    .width("100%")
    .height("100%")
    .position({
      x: data.style?.x || 0,
      y: data.style?.y || 0,
    })
    .backgroundColor(data?.style?.backgroundColor)
    .visibility(data?.style?.visible === "hidden" ? Visibility.Hidden : Visibility.Visible)
    .javaScriptAccess(data?.javascriptEnable)
    .mediaPlayGestureAccess(
      typeof data?.autoplay === "boolean" && data.autoplay === true ? false : true,
    )
    .javaScriptOnDocumentStart(data?.initializationScripts)
    .onControllerAttached(() => {
      const ctrl = data.controller;
      // load url or html string
      if (data?.url) {
        const header: WebHeader[] = Object.keys(
          (data?.headers || {}) as Record<string, string>,
        ).reduce((t: WebHeader[], i) => {
          t.push({ headerKey: i, headerValue: data.headers![i] } as WebHeader);
          return t;
        }, []);
        ctrl.loadUrl(data.url, header);
      } else {
        ctrl.loadData(data!.html, "text/html", "UTF-8", " ", " ");
      }
    })
    .onLoadIntercept((event) => {
      if (typeof data?.onNavigationRequest === "function") {
        const url = event.data.getRequestUrl();
        const ret = data.onNavigationRequest(url);
        return ret;
      }
      return false;
    })
    .onTitleReceive((e) => {
      if (typeof data?.onTitleChange === "function") {
        data.onTitleChange(e.title);
      }
    })
    .onPermissionRequest((event: OnPermissionRequestEvent) => {
      handlePermissionRequest(event.request);
    });
}

const webViewWrap = wrapBuilder<WebviewNodeData[]>(WebBuilder);

interface AddWebviewMethod {
  webTag: string;
  controller: JsHelper;
}

export class RustWebviewNodeController extends NodeController {
  private rootNode: FrameNode | null = null;
  private webviewList: Map<string, BuilderNode<WebviewNodeData[]>> = new Map();
  private webviewData: Map<string, JsHelper> = new Map();
  private uiContext: UIContext | null = null;

  constructor(uiContext: UIContext) {
    super();
    this.uiContext = uiContext;
  }

  private buildData(controller: WebviewController) {
    const getUrl = () => {
      return controller.getUrl();
    };
    const getCookiesHelper = (url: string) => {
      return getCookies(url) as string;
    };
    const loadUrl = (url: string, header?: Record<string, string>) => {
      const headers = Object.keys((header || {}) as Record<string, string>).reduce(
        (t, i) => {
          if (!!header![i]) {
            t.push({ headerKey: i, headerValue: header![i] });
          }
          return t;
        },
        [] as Array<WebHeader>,
      );
      controller.loadUrl(url, headers);
    };

    const loadHtml = (html: string) => {
      controller.loadData(html, "text/html", "UTF-8", " ", " ");
    };

    const zoom = (scale: number) => {
      controller.zoom(scale);
    };

    const refresh = () => {
      controller.refresh();
    };

    const requestFocus = () => {
      controller.requestFocus();
    };

    // clear browsing data
    const clearAllBrowsingData = () => {
      web_webview.WebStorage.deleteAllData(true);
      web_webview.WebDataBase.deleteHttpAuthCredentials();
      controller.removeCache(true);
      controller.clearHistory();
    };

    const runJavaScript = (code: string, cb: (result?: string) => void) => {
      controller.runJavaScript(code).then((ret) => {
        cb(ret);
      });
    };

    const data: JsHelper = {
      getUrl,
      getCookies: getCookiesHelper,
      loadUrl,
      loadHtml,
      zoom,
      refresh,
      requestFocus,
      clearAllBrowsingData,
      runJavaScript,
    } as JsHelper;
    return data;
  }

  makeNode(uiContext: UIContext): FrameNode {
    if (this.rootNode === null) {
      this.rootNode = new FrameNode(uiContext);
    }
    return this.rootNode;
  }

  addWebview(data: WebviewInitData): AddWebviewMethod {
    if (!data.webTag) {
      data.webTag = randomString();
    }
    if (!data.controller) {
      data.controller = new web_webview.WebviewController(data.webTag) as WebviewController;
    }

    if (this.rootNode === null) {
      this.rootNode = new FrameNode(this.uiContext!);
    }

    // Enabled devtools
    data?.devtools && web_webview.WebviewController.setWebDebuggingAccess(true);

    const node: BuilderNode<WebviewNodeData[]> = new BuilderNode(this.uiContext!);
    node.build(webViewWrap, data);
    this.webviewList.set(data.webTag, node);

    const controller = this.buildData(data.controller);
    // intercept download task
    if (typeof data?.onDownloadStart === "function" || typeof data?.onDownloadEnd === "function") {
      const download = new web_webview.WebDownloadDelegate();

      if (typeof data?.onDownloadStart === "function") {
        download.onBeforeDownload((e) => {
          const url = e.getUrl();
          const tempPath = e.getFullPath();
          const ret = data.onDownloadStart!(url, tempPath);

          if (ret.allow) {
            e.start(ret.tempPath || tempPath);
          } else {
            e.cancel();
          }
        });
      }

      if (typeof data?.onDownloadEnd === "function") {
        download.onDownloadFinish((e) => {
          const url = e.getUrl();
          const tempPath = e.getFullPath();
          data.onDownloadEnd!(url, tempPath, true);
        });
        download.onDownloadFailed((e) => {
          const url = e.getUrl();
          data.onDownloadEnd!(url, undefined, false);
        });
      }

      data.controller.setDownloadDelegate(download);
    }
    this.webviewData.set(data.webTag, controller);

    this.rootNode?.appendChild(node.getFrameNode());
    return {
      webTag: data.webTag,
      controller,
    };
  }

  getWebviewNode(webTag: string) {
    return this.webviewList.get(webTag);
  }
}

// extend WebviewController method
declare class WebviewController extends web_webview.WebviewController {
  getCookies: (url: string) => string;
  setBackgroundColor: (color: string) => void;
  setVisible: (visible: boolean) => void;
  clearAllBrowsingData: () => void;
}
