import AVFoundation
import Foundation
import Network
import SwiftUI
import UIKit
import WebKit

/// 深度链接路由器：处理从系统或浏览器点击配置链接唤起 App
final class DeepLinkRouter {
    static let shared = DeepLinkRouter()
    private var pendingText: String?
    var onDispatch: ((String) -> Void)?

    func enqueue(_ text: String) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        if let onDispatch {
            onDispatch(trimmed)
        } else {
            pendingText = trimmed
        }
    }

    func consumePending() -> String? {
        defer { pendingText = nil }
        return pendingText
    }
}

/// 自定义 WKURLSchemeHandler，将 Resources/web 以 omnivpn-app://app/ 协议加载，彻底避免 iOS WKWebView 下 file:// 加载 ES Module 的 CORS 限制
final class OmniAppSchemeHandler: NSObject, WKURLSchemeHandler {
    private let webRoot: URL? = Bundle.main.resourceURL?.appendingPathComponent("web", isDirectory: true)

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url, let root = webRoot else {
            urlSchemeTask.didFailWithError(NSError(domain: "OmniVPN", code: 404, userInfo: nil))
            return
        }

        var relPath = url.path
        if relPath.isEmpty || relPath == "/" {
            relPath = "/index.html"
        }
        if relPath.hasPrefix("/") {
            relPath.removeFirst()
        }

        var fileUrl = root.appendingPathComponent(relPath)
        if !FileManager.default.fileExists(atPath: fileUrl.path) {
            // SPA 回退到 index.html
            fileUrl = root.appendingPathComponent("index.html")
        }

        guard let data = try? Data(contentsOf: fileUrl) else {
            urlSchemeTask.didFailWithError(NSError(domain: "OmniVPN", code: 404, userInfo: nil))
            return
        }

        let mime = Self.mimeType(for: fileUrl.pathExtension.lowercased())
        let headers: [String: String] = [
            "Content-Type": mime,
            "Content-Length": "\(data.count)",
            "Access-Control-Allow-Origin": "*",
            "Cache-Control": "no-cache",
        ]
        if let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers) {
            urlSchemeTask.didReceive(response)
            urlSchemeTask.didReceive(data)
            urlSchemeTask.didFinish()
        } else {
            urlSchemeTask.didFailWithError(NSError(domain: "OmniVPN", code: 500, userInfo: nil))
        }
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {}

    private static func mimeType(for ext: String) -> String {
        switch ext {
        case "html", "htm": return "text/html; charset=utf-8"
        case "js", "mjs": return "application/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "json": return "application/json; charset=utf-8"
        case "svg": return "image/svg+xml"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "ico": return "image/x-icon"
        case "woff": return "font/woff"
        case "woff2": return "font/woff2"
        default: return "application/octet-stream"
        }
    }
}

/// 加载六端共享 @omnivpn/ui 并通过 WKScriptMessageHandler 完整桥接 NetworkExtension / URLSession / NWConnection / 剪贴板
struct WebBridgeView: UIViewRepresentable {
    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let controller = WKUserContentController()
        controller.add(context.coordinator, name: "omniIosBridge")

        let config = WKWebViewConfiguration()
        config.userContentController = controller
        config.allowsInlineMediaPlayback = true
        config.setURLSchemeHandler(OmniAppSchemeHandler(), forURLScheme: "omnivpn-app")

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.isOpaque = false
        webView.backgroundColor = UIColor(red: 2 / 255, green: 6 / 255, blue: 23 / 255, alpha: 1)
        webView.scrollView.backgroundColor = UIColor(red: 2 / 255, green: 6 / 255, blue: 23 / 255, alpha: 1)
        webView.scrollView.bounces = false
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.allowsBackForwardNavigationGestures = false

        context.coordinator.attach(webView: webView)

        if let appUrl = URL(string: "omnivpn-app://app/index.html") {
            webView.load(URLRequest(url: appUrl))
        }
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}

    final class Coordinator: NSObject, WKScriptMessageHandler {
        weak var webView: WKWebView?

        func attach(webView: WKWebView) {
            self.webView = webView
            TunnelManager.shared.onStatusChange = { [weak self] connected, nodeName in
                self?.dispatchCustomEvent(
                    connected ? "omni-vpn-started" : "omni-vpn-stopped",
                    detail: ["connected": connected, "nodeName": nodeName]
                )
                self?.dispatchCustomEvent(
                    "omni-vpn-sync",
                    detail: ["connected": connected, "nodeName": nodeName]
                )
            }
            DeepLinkRouter.shared.onDispatch = { [weak self] text in
                self?.dispatchStringEvent("omni-incoming-import", detail: text)
            }
        }

        func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
            guard let body = message.body as? [String: Any],
                  let method = body["method"] as? String else { return }
            let payload = body["payload"] as? [String: Any] ?? [:]
            let reqId = payload["reqId"] as? String ?? ""

            switch method {
            case "startVpn":
                let core = payload["core"] as? String ?? "sing-box"
                let cfg = payload["config"] as? String ?? "{}"
                let nodeName = payload["nodeName"] as? String ?? core
                let mixedPort = (payload["mixedPort"] as? NSNumber)?.intValue ?? 7890
                let apiPort = (payload["apiPort"] as? NSNumber)?.intValue ?? 9090
                TunnelManager.shared.startTunnel(
                    core: core,
                    configContent: cfg,
                    nodeName: nodeName,
                    mixedPort: mixedPort,
                    apiPort: apiPort
                )

            case "stopVpn":
                TunnelManager.shared.stopTunnel()

            case "getTrafficStatsAsync":
                let apiPort = (payload["apiPort"] as? NSNumber)?.intValue ?? 9090
                TunnelManager.shared.getStatusAndTraffic(apiPort: apiPort) { [weak self] result in
                    self?.resolveAsync(reqId: reqId, data: result)
                }

            case "getCoreLogsAsync":
                let lines = TunnelManager.shared.readLogs()
                resolveAsync(reqId: reqId, data: ["ok": true, "logs": lines])

            case "clearCoreLogs":
                TunnelManager.shared.clearLogs()

            case "writeClipboard":
                if let text = payload["text"] as? String {
                    UIPasteboard.general.string = text
                }

            case "readClipboardAsync":
                resolveAsync(reqId: reqId, data: ["ok": true, "text": UIPasteboard.general.string ?? ""])

            case "getAppVersionAsync":
                let ver = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1.0.10"
                resolveAsync(reqId: reqId, data: ["ok": true, "version": ver, "abi": "arm64"])

            case "openExternalUrl":
                if let urlStr = payload["url"] as? String, let url = URL(string: urlStr) {
                    DispatchQueue.main.async {
                        UIApplication.shared.open(url)
                    }
                }

            case "consumePendingIncoming":
                if let pending = DeepLinkRouter.shared.consumePending() {
                    dispatchStringEvent("omni-incoming-import", detail: pending)
                }

            case "scanQrCode":
                presentQrScanner()

            case "setOnDemand":
                let enabled = (payload["enabled"] as? NSNumber)?.boolValue ?? false
                TunnelManager.shared.setOnDemandPreferred(enabled)

            case "getOnDemandAsync":
                resolveAsync(reqId: reqId, data: ["ok": true, "enabled": TunnelManager.shared.isOnDemandPreferred])

            case "httpFetchAsync":
                handleHttpFetch(payload: payload, reqId: reqId)

            case "httpRequestAsync":
                handleHttpRequest(payload: payload, reqId: reqId)

            case "httpProbeAsync":
                handleHttpProbe(payload: payload, reqId: reqId)

            case "httpDownloadSpeedAsync":
                handleHttpDownloadSpeed(payload: payload, reqId: reqId)

            case "tcpPingAsync":
                handleTcpPing(payload: payload, reqId: reqId)

            default:
                if !reqId.isEmpty {
                    resolveAsync(reqId: reqId, data: ["ok": false, "error": "Unsupported method: \(method)"])
                }
            }
        }

        private func presentQrScanner() {
            DispatchQueue.main.async { [weak self] in
                guard let self else { return }
                let rootVc = UIApplication.shared.connectedScenes
                    .compactMap { $0 as? UIWindowScene }
                    .flatMap { $0.windows }
                    .first { $0.isKeyWindow }?
                    .rootViewController
                var topVc = rootVc
                while let presented = topVc?.presentedViewController {
                    topVc = presented
                }
                guard let presenter = topVc else { return }
                let scanner = QrScannerViewController()
                scanner.modalPresentationStyle = .fullScreen
                scanner.onScanned = { [weak self] code in
                    self?.dispatchStringEvent("omni-incoming-import", detail: code)
                }
                presenter.present(scanner, animated: true)
            }
        }

        private func makeSession(useLocalProxy: Bool, proxyPort: Int, timeoutSec: TimeInterval) -> URLSession {
            let config = URLSessionConfiguration.ephemeral
            config.timeoutIntervalForRequest = timeoutSec
            config.timeoutIntervalForResource = max(timeoutSec + 4, 15)
            config.waitsForConnectivity = false
            if useLocalProxy {
                // 使用字符串常量，避免 iOS SDK 下 kCFNetworkProxiesHTTPSEnable 未定义导致的编译错误
                config.connectionProxyDictionary = [
                    "HTTPEnable": 1,
                    "HTTPProxy": "127.0.0.1",
                    "HTTPPort": proxyPort,
                    "HTTPSEnable": 1,
                    "HTTPSProxy": "127.0.0.1",
                    "HTTPSPort": proxyPort,
                ]
            }
            return URLSession(configuration: config)
        }

        private func handleHttpFetch(payload: [String: Any], reqId: String) {
            guard let urlStr = payload["url"] as? String, let url = URL(string: urlStr) else {
                resolveAsync(reqId: reqId, data: ["ok": false, "status": 0, "error": "无效 URL"])
                return
            }
            let timeoutMs = (payload["connectTimeoutMs"] as? NSNumber)?.doubleValue ?? 8000
            let useLocalProxy = (payload["useLocalProxy"] as? NSNumber)?.boolValue ?? false
            let proxyPort = (payload["proxyPort"] as? NSNumber)?.intValue ?? 7890
            let ua = payload["userAgent"] as? String ?? "clash-verge/v2.2.3"
            let authToken = (payload["authToken"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""

            var req = URLRequest(url: url, timeoutInterval: max(2.0, timeoutMs / 1000.0))
            req.httpMethod = "GET"
            req.setValue(ua, forHTTPHeaderField: "User-Agent")
            if !authToken.isEmpty {
                req.setValue("Bearer \(authToken)", forHTTPHeaderField: "Authorization")
            }

            let session = makeSession(useLocalProxy: useLocalProxy, proxyPort: proxyPort, timeoutSec: max(2.0, timeoutMs / 1000.0))
            session.dataTask(with: req) { [weak self] data, resp, err in
                defer { session.finishTasksAndInvalidate() }
                let httpResp = resp as? HTTPURLResponse
                let status = httpResp?.statusCode ?? 0
                let text = data.flatMap { String(data: $0, encoding: .utf8) } ?? ""
                let userInfo = httpResp?.value(forHTTPHeaderField: "subscription-userinfo") ?? ""
                let originatingUrl = httpResp?.value(forHTTPHeaderField: "x-originating-url") ?? ""
                self?.resolveAsync(reqId: reqId, data: [
                    "ok": err == nil && (200...399).contains(status),
                    "status": status,
                    "body": text,
                    "finalUrl": httpResp?.url?.absoluteString ?? urlStr,
                    "userInfo": userInfo,
                    "originatingUrl": originatingUrl,
                    "error": err?.localizedDescription ?? "",
                ])
            }.resume()
        }

        private func handleHttpRequest(payload: [String: Any], reqId: String) {
            guard let urlStr = payload["url"] as? String, let url = URL(string: urlStr) else {
                resolveAsync(reqId: reqId, data: ["ok": false, "status": 0, "text": "", "error": "无效 URL"])
                return
            }
            let method = (payload["method"] as? String ?? "GET").uppercased()
            let headers = payload["headers"] as? [String: String] ?? [:]
            let bodyStr = payload["body"] as? String
            let timeoutMs = (payload["connectTimeoutMs"] as? NSNumber)?.doubleValue ?? 12000
            let useLocalProxy = (payload["useLocalProxy"] as? NSNumber)?.boolValue ?? false
            let proxyPort = (payload["proxyPort"] as? NSNumber)?.intValue ?? 7890

            var req = URLRequest(url: url, timeoutInterval: max(2.0, timeoutMs / 1000.0))
            req.httpMethod = method
            for (k, v) in headers {
                req.setValue(v, forHTTPHeaderField: k)
            }
            if let bodyStr, !bodyStr.isEmpty, method != "GET" && method != "HEAD" {
                req.httpBody = bodyStr.data(using: .utf8)
            }

            let session = makeSession(useLocalProxy: useLocalProxy, proxyPort: proxyPort, timeoutSec: max(2.0, timeoutMs / 1000.0))
            session.dataTask(with: req) { [weak self] data, resp, err in
                defer { session.finishTasksAndInvalidate() }
                let status = (resp as? HTTPURLResponse)?.statusCode ?? 0
                let text = data.flatMap { String(data: $0, encoding: .utf8) } ?? ""
                self?.resolveAsync(reqId: reqId, data: [
                    "ok": err == nil && (200...299).contains(status),
                    "status": status,
                    "text": text,
                    "error": err?.localizedDescription ?? "",
                ])
            }.resume()
        }

        private func handleHttpProbe(payload: [String: Any], reqId: String) {
            guard let urlStr = payload["url"] as? String, let url = URL(string: urlStr) else {
                resolveAsync(reqId: reqId, data: ["ok": false, "status": 0, "latencyMs": -1, "error": "无效 URL"])
                return
            }
            let timeoutMs = (payload["timeoutMs"] as? NSNumber)?.doubleValue ?? 6000
            let useLocalProxy = (payload["useLocalProxy"] as? NSNumber)?.boolValue ?? TunnelManager.shared.isConnected
            let proxyPort = (payload["proxyPort"] as? NSNumber)?.intValue ?? 7890

            let appVer = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1.0.10"
            var req = URLRequest(url: url, timeoutInterval: max(2.0, timeoutMs / 1000.0))
            req.httpMethod = "GET"
            req.setValue("OmniVPN-iOS/\(appVer)", forHTTPHeaderField: "User-Agent")

            let start = Date()
            let session = makeSession(useLocalProxy: useLocalProxy, proxyPort: proxyPort, timeoutSec: max(2.0, timeoutMs / 1000.0))
            session.dataTask(with: req) { [weak self] _, resp, err in
                defer { session.finishTasksAndInvalidate() }
                let elapsed = max(1, Int(Date().timeIntervalSince(start) * 1000))
                let status = (resp as? HTTPURLResponse)?.statusCode ?? 0
                let ok = err == nil && status >= 200 && status < 500
                self?.resolveAsync(reqId: reqId, data: [
                    "ok": ok,
                    "status": status,
                    "latencyMs": ok ? elapsed : -1,
                    "error": err?.localizedDescription ?? "",
                ])
            }.resume()
        }

        private func handleHttpDownloadSpeed(payload: [String: Any], reqId: String) {
            guard let urlStr = payload["url"] as? String, let url = URL(string: urlStr) else {
                resolveAsync(reqId: reqId, data: ["ok": false, "mbps": -1, "error": "无效 URL"])
                return
            }
            let timeoutMs = (payload["timeoutMs"] as? NSNumber)?.doubleValue ?? 10000
            let useLocalProxy = (payload["useLocalProxy"] as? NSNumber)?.boolValue ?? false
            let proxyPort = (payload["proxyPort"] as? NSNumber)?.intValue ?? 7890

            let appVer = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1.0.10"
            var req = URLRequest(url: url, timeoutInterval: max(3.0, timeoutMs / 1000.0))
            req.httpMethod = "GET"
            req.setValue("OmniVPN-iOS/\(appVer)", forHTTPHeaderField: "User-Agent")

            let start = Date()
            let session = makeSession(useLocalProxy: useLocalProxy, proxyPort: proxyPort, timeoutSec: max(3.0, timeoutMs / 1000.0))
            session.dataTask(with: req) { [weak self] data, resp, err in
                defer { session.finishTasksAndInvalidate() }
                let status = (resp as? HTTPURLResponse)?.statusCode ?? 0
                let elapsedSec = max(0.05, Date().timeIntervalSince(start))
                if err == nil, (200...299).contains(status), let bytes = data?.count, bytes > 0 {
                    let mbps = (Double(bytes) * 8.0 / elapsedSec / 1_000_000.0 * 10.0).rounded() / 10.0
                    self?.resolveAsync(reqId: reqId, data: [
                        "ok": true,
                        "mbps": mbps,
                        "viaProxy": useLocalProxy,
                    ])
                } else {
                    self?.resolveAsync(reqId: reqId, data: [
                        "ok": false,
                        "mbps": -1,
                        "viaProxy": useLocalProxy,
                        "error": err?.localizedDescription ?? "HTTP \(status)",
                    ])
                }
            }.resume()
        }

        private func handleTcpPing(payload: [String: Any], reqId: String) {
            guard let host = payload["host"] as? String,
                  !host.isEmpty,
                  let portVal = (payload["port"] as? NSNumber)?.uint16Value,
                  let nwPort = NWEndpoint.Port(rawValue: portVal) else {
                resolveAsync(reqId: reqId, data: ["ok": false, "latencyMs": -1])
                return
            }
            let timeoutMs = (payload["timeoutMs"] as? NSNumber)?.doubleValue ?? 4000
            let conn = NWConnection(host: NWEndpoint.Host(host), port: nwPort, using: .tcp)
            let start = Date()
            let lock = NSLock()
            var finished = false

            let finish: (Int) -> Void = { [weak self] ms in
                lock.lock()
                if finished {
                    lock.unlock()
                    return
                }
                finished = true
                lock.unlock()
                conn.cancel()
                self?.resolveAsync(reqId: reqId, data: ["ok": ms > 0, "latencyMs": ms])
            }

            conn.stateUpdateHandler = { state in
                switch state {
                case .ready:
                    let ms = max(1, Int(Date().timeIntervalSince(start) * 1000))
                    finish(ms)
                case .failed, .cancelled:
                    finish(-1)
                default:
                    break
                }
            }
            let queue = DispatchQueue.global(qos: .utility)
            conn.start(queue: queue)
            queue.asyncAfter(deadline: .now() + max(1.0, timeoutMs / 1000.0)) {
                finish(-1)
            }
        }

        private func resolveAsync(reqId: String, data: [String: Any]) {
            guard !reqId.isEmpty else { return }
            dispatchCustomEvent("omni-native-resp", detail: ["reqId": reqId, "data": data])
        }

        private func dispatchCustomEvent(_ name: String, detail: [String: Any]) {
            guard let jsonData = try? JSONSerialization.data(withJSONObject: detail),
                  let jsonStr = String(data: jsonData, encoding: .utf8) else { return }
            DispatchQueue.main.async {
                self.webView?.evaluateJavaScript(
                    "window.dispatchEvent(new CustomEvent('\(name)', { detail: \(jsonStr) }));"
                )
            }
        }

        private func dispatchStringEvent(_ name: String, detail: String) {
            guard let jsonData = try? JSONSerialization.data(withJSONObject: detail, options: .fragmentsAllowed),
                  let jsonStr = String(data: jsonData, encoding: .utf8) else { return }
            DispatchQueue.main.async {
                self.webView?.evaluateJavaScript(
                    "window.dispatchEvent(new CustomEvent('\(name)', { detail: \(jsonStr) }));"
                )
            }
        }
    }
}

/// iOS 原生摄像头二维码扫描器（用于导入节点、订阅链接及六端同步配对码）
final class QrScannerViewController: UIViewController, AVCaptureMetadataOutputObjectsDelegate {
    var onScanned: ((String) -> Void)?

    private var captureSession: AVCaptureSession?
    private var previewLayer: AVCaptureVideoPreviewLayer?
    private var didEmit = false

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        setupCamera()
        setupOverlay()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        previewLayer?.frame = view.bounds
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        if captureSession?.isRunning == true {
            captureSession?.stopRunning()
        }
    }

    private func setupCamera() {
        let session = AVCaptureSession()
        guard let device = AVCaptureDevice.default(for: .video),
              let input = try? AVCaptureDeviceInput(device: device),
              session.canAddInput(input) else {
            return
        }
        session.addInput(input)

        let output = AVCaptureMetadataOutput()
        if session.canAddOutput(output) {
            session.addOutput(output)
            output.setMetadataObjectsDelegate(self, queue: DispatchQueue.main)
            output.metadataObjectTypes = [.qr]
        }

        let layer = AVCaptureVideoPreviewLayer(session: session)
        layer.frame = view.bounds
        layer.videoGravity = .resizeAspectFill
        view.layer.addSublayer(layer)

        self.captureSession = session
        self.previewLayer = layer
        DispatchQueue.global(qos: .userInitiated).async {
            session.startRunning()
        }
    }

    private func setupOverlay() {
        let titleLabel = UILabel()
        titleLabel.text = "对准节点 / 订阅 / 同步二维码"
        titleLabel.textColor = .white
        titleLabel.font = .systemFont(ofSize: 16, weight: .semibold)
        titleLabel.textAlignment = .center
        titleLabel.backgroundColor = UIColor.black.withAlphaComponent(0.55)
        titleLabel.layer.cornerRadius = 12
        titleLabel.clipsToBounds = true
        titleLabel.translatesAutoresizingMaskIntoConstraints = false

        let closeBtn = UIButton(type: .system)
        closeBtn.setTitle("关闭", for: .normal)
        closeBtn.setTitleColor(.white, for: .normal)
        closeBtn.titleLabel?.font = .systemFont(ofSize: 15, weight: .semibold)
        closeBtn.backgroundColor = UIColor.black.withAlphaComponent(0.6)
        closeBtn.layer.cornerRadius = 18
        closeBtn.contentEdgeInsets = UIEdgeInsets(top: 8, left: 18, bottom: 8, right: 18)
        closeBtn.addTarget(self, action: #selector(handleClose), for: .touchUpInside)
        closeBtn.translatesAutoresizingMaskIntoConstraints = false

        view.addSubview(titleLabel)
        view.addSubview(closeBtn)
        NSLayoutConstraint.activate([
            titleLabel.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 20),
            titleLabel.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            titleLabel.widthAnchor.constraint(greaterThanOrEqualToConstant: 240),
            titleLabel.heightAnchor.constraint(equalToConstant: 36),
            closeBtn.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -28),
            closeBtn.centerXAnchor.constraint(equalTo: view.centerXAnchor),
        ])
    }

    @objc private func handleClose() {
        captureSession?.stopRunning()
        dismiss(animated: true)
    }

    func metadataOutput(
        _ output: AVCaptureMetadataOutput,
        didOutput metadataObjects: [AVMetadataObject],
        from connection: AVCaptureConnection
    ) {
        guard !didEmit,
              let obj = metadataObjects.first as? AVMetadataMachineReadableCodeObject,
              let value = obj.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines),
              !value.isEmpty else { return }
        didEmit = true
        captureSession?.stopRunning()
        dismiss(animated: true) { [weak self] in
            self?.onScanned?(value)
        }
    }
}
