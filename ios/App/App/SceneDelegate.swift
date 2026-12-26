import UIKit
import WebKit
import EventKit
import CoreLocation
import Photos
import Capacitor

@_silgen_name("geuttae_apply_visible_frame")
private func geuttaeApplyVisibleFrame()

@_silgen_name("geuttae_visible_system_frame")
private func geuttaeVisibleSystemFrame() -> CGRect

@_silgen_name("geuttae_request_system_frame")
private func geuttaeRequestSystemFrame(_ scene: UIWindowScene, _ x: Double, _ y: Double, _ width: Double, _ height: Double)

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = GeuttaeBridgeViewController()
        if ProcessInfo.processInfo.isiOSAppOnMac, let restrictions = windowScene.sizeRestrictions {
            restrictions.minimumSize = CGSize(width: 960, height: 640)
            restrictions.maximumSize = CGSize(width: 8000, height: 8000)
        }
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        guard let windowScene = scene as? UIWindowScene else { return }
        guard window != nil else { return }
        fillMacWindow(windowScene)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }

    /// 맥에서 아이폰 앱으로 열릴 때만, 창이 생긴 뒤에 크기를 맞춥니다.
    private func fillMacWindow(_ windowScene: UIWindowScene) {
        guard ProcessInfo.processInfo.isiOSAppOnMac else { return }
        guard window != nil else { return }
        MacHostedWindow.fill(windowScene)
        guard !didScheduleMacFill else { return }
        didScheduleMacFill = true
        for delay in [0.6, 1.6, 3.0] {
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self, weak windowScene] in
                guard let self, let windowScene, self.window != nil else { return }
                MacHostedWindow.fill(windowScene)
            }
        }
    }

    private var didScheduleMacFill = false

}

/// 맥의 메뉴 막대와 독 사이로 아이폰 앱 창을 맞춥니다. 화면 정보를 못 읽으면 그냥 둡니다.
private enum MacHostedWindow {
    static func fill(_ windowScene: UIWindowScene) {
        guard ProcessInfo.processInfo.isiOSAppOnMac else { return }
        guard windowScene.windows.isEmpty == false else { return }
        let systemFrame = geuttaeVisibleSystemFrame()
        guard systemFrame.width > 2, systemFrame.height > 2 else { return }
        if let restrictions = windowScene.sizeRestrictions {
            restrictions.minimumSize = systemFrame.size
            restrictions.maximumSize = CGSize(width: max(systemFrame.width, 8000), height: max(systemFrame.height, 8000))
        }
        if #available(iOS 16.0, *) {
            geuttaeRequestSystemFrame(windowScene, systemFrame.origin.x, systemFrame.origin.y, systemFrame.width, systemFrame.height)
        }
        geuttaeApplyVisibleFrame()
    }
}

/// 웹사이트 주소는 그대로 두고, 카메라 요청만 이 앱이 허용합니다.
class GeuttaeBridgeViewController: CAPBridgeViewController {
    private var cameraDelegate: CameraCaptureUIDelegate?

    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        // 앱 안 플러그인은 capacitor.config.json의 packageClassList로 자동 등록되지 않습니다(`cap sync`가 npm 플러그인만 적습니다). 그래서 여기서 직접 등록합니다.
        bridge?.registerPluginInstance(WhenToolsPlugin())
        bridge?.registerPluginInstance(ReferenceThumbPlugin())
        bridge?.registerPluginInstance(PointsStorePlugin())
        if ProcessInfo.processInfo.isiOSAppOnMac {
            // 맥에서 도는 아이패드 앱은 웹에서 터치 기기처럼 보여서, 「언제야」 카메라를 숨기도록 알려 줍니다.
            let flag = WKUserScript(source: "window.__geuttaeHost = 'ios-on-mac';", injectionTime: .atDocumentStart, forMainFrameOnly: true)
            webView?.configuration.userContentController.addUserScript(flag)
        }
        guard let webView, let current = webView.uiDelegate else { return }
        let cameraDelegate = CameraCaptureUIDelegate(next: current)
        self.cameraDelegate = cameraDelegate
        webView.uiDelegate = cameraDelegate
    }
}

/// 웹뷰가 카메라를 물을 때 허용합니다. 그 밖의 웹뷰 동작은 기존 대리자에게 넘깁니다.
final class CameraCaptureUIDelegate: NSObject, WKUIDelegate {
    private weak var next: (NSObject & WKUIDelegate)?

    init(next: WKUIDelegate) {
        self.next = next as? NSObject & WKUIDelegate
        super.init()
    }

    override func responds(to aSelector: Selector!) -> Bool {
        if super.responds(to: aSelector) {
            return true
        }
        return next?.responds(to: aSelector) ?? false
    }

    override func forwardingTarget(for aSelector: Selector!) -> Any? {
        if let next, next.responds(to: aSelector) {
            return next
        }
        return super.forwardingTarget(for: aSelector)
    }

    func webView(
        _ webView: WKWebView,
        requestMediaCapturePermissionFor origin: WKSecurityOrigin,
        initiatedByFrame frame: WKFrameInfo,
        type: WKMediaCaptureType,
        decisionHandler: @escaping (WKPermissionDecision) -> Void
    ) {
        switch type {
        case .camera, .cameraAndMicrophone:
            decisionHandler(.grant)
        case .microphone:
            decisionHandler(.deny)
        @unknown default:
            decisionHandler(.deny)
        }
    }

    func webView(
        _ webView: WKWebView,
        requestDeviceOrientationAndMotionPermissionFor origin: WKSecurityOrigin,
        initiatedByFrame frame: WKFrameInfo,
        decisionHandler: @escaping (WKPermissionDecision) -> Void
    ) {
        decisionHandler(.grant)
    }
}

// MARK: - 언제야

/// 「언제야」 결과를 기기 달력(알림 포함)과 사진 앨범에 저장합니다.
/// 달력 권한이 없으면 웹이 .ics를 넘겨 미리보기(「모두 추가」)로 엽니다.
@objc(WhenToolsPlugin)
public class WhenToolsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "WhenToolsPlugin"
    public let jsName = "WhenTools"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "saveEvent", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "savePhoto", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openIcs", returnType: CAPPluginReturnPromise),
    ]

    private let store = EKEventStore()
    private var preview: UIDocumentInteractionController?
    private var previewDelegate: IcsPreviewDelegate?

    @objc func saveEvent(_ call: CAPPluginCall) {
        guard let title = call.getString("title"),
              let startMs = call.getDouble("startMs"),
              let endMs = call.getDouble("endMs") else {
            call.reject("일정 값이 비었습니다.")
            return
        }
        let notes = call.getString("notes") ?? ""
        let location = call.getString("location") ?? ""
        let lat = call.getDouble("lat")
        let lng = call.getDouble("lng")
        let alarms = (call.getArray("alarmMinutes") ?? []).compactMap { ($0 as? NSNumber)?.doubleValue }

        requestCalendarAccess { [weak self] granted in
            guard let self else { return }
            guard granted else {
                call.resolve(["saved": false, "reason": "denied"])
                return
            }
            guard let calendar = self.store.defaultCalendarForNewEvents else {
                call.resolve(["saved": false, "reason": "error", "detail": "기본 달력이 없습니다."])
                return
            }
            let event = EKEvent(eventStore: self.store)
            event.calendar = calendar
            event.title = title
            event.startDate = Date(timeIntervalSince1970: startMs / 1000)
            event.endDate = Date(timeIntervalSince1970: endMs / 1000)
            event.notes = notes
            event.location = location
            if let lat, let lng {
                let place = EKStructuredLocation(title: location)
                place.geoLocation = CLLocation(latitude: lat, longitude: lng)
                event.structuredLocation = place
            }
            for minutes in alarms where minutes >= 0 {
                event.addAlarm(EKAlarm(relativeOffset: -minutes * 60))
            }
            do {
                try self.store.save(event, span: .thisEvent, commit: true)
                call.resolve(["saved": true])
            } catch {
                call.resolve(["saved": false, "reason": "error", "detail": error.localizedDescription])
            }
        }
    }

    @objc func savePhoto(_ call: CAPPluginCall) {
        guard let base64 = call.getString("imageBase64"),
              let data = Data(base64Encoded: base64),
              let image = UIImage(data: data) else {
            call.reject("사진 데이터가 올바르지 않습니다.")
            return
        }
        PHPhotoLibrary.requestAuthorization(for: .addOnly) { status in
            guard status == .authorized || status == .limited else {
                call.resolve(["saved": false, "reason": "denied"])
                return
            }
            PHPhotoLibrary.shared().performChanges({
                PHAssetChangeRequest.creationRequestForAsset(from: image)
            }) { ok, error in
                if ok {
                    call.resolve(["saved": true])
                } else {
                    call.resolve(["saved": false, "reason": "error", "detail": error?.localizedDescription ?? ""])
                }
            }
        }
    }

    @objc func openIcs(_ call: CAPPluginCall) {
        guard let text = call.getString("text") else {
            call.reject("일정 파일 내용이 비었습니다.")
            return
        }
        let name = (call.getString("fileName") ?? "when.ics").replacingOccurrences(of: "/", with: "_")
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(name)
        do {
            try text.write(to: url, atomically: true, encoding: .utf8)
        } catch {
            call.resolve(["opened": false])
            return
        }
        DispatchQueue.main.async { [weak self] in
            guard let self, let presenter = self.bridge?.viewController else {
                call.resolve(["opened": false])
                return
            }
            let delegate = IcsPreviewDelegate(presenter: presenter)
            let controller = UIDocumentInteractionController(url: url)
            controller.uti = "public.calendar-event"
            controller.delegate = delegate
            self.preview = controller
            self.previewDelegate = delegate
            var opened = controller.presentPreview(animated: true)
            if !opened {
                opened = controller.presentOptionsMenu(from: presenter.view.bounds, in: presenter.view, animated: true)
            }
            call.resolve(["opened": opened])
        }
    }

    /// iOS 17부터는 쓰기 전용 권한만 묻습니다. 그 전에는 전체 달력 권한을 묻습니다.
    private func requestCalendarAccess(_ done: @escaping (Bool) -> Void) {
        if #available(iOS 17.0, *) {
            let status = EKEventStore.authorizationStatus(for: .event)
            if status == .writeOnly || status == .fullAccess {
                done(true)
                return
            }
            store.requestWriteOnlyAccessToEvents { granted, _ in done(granted) }
        } else {
            if EKEventStore.authorizationStatus(for: .event) == .authorized {
                done(true)
                return
            }
            store.requestAccess(to: .event) { granted, _ in done(granted) }
        }
    }
}

private final class IcsPreviewDelegate: NSObject, UIDocumentInteractionControllerDelegate {
    private weak var presenter: UIViewController?

    init(presenter: UIViewController) {
        self.presenter = presenter
        super.init()
    }

    func documentInteractionControllerViewControllerForPreview(_ controller: UIDocumentInteractionController) -> UIViewController {
        presenter ?? UIViewController()
    }
}
