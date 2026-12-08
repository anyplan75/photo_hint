import Foundation
import UIKit
import PhotosUI
import LinkPresentation
import Capacitor

/// 참고 도감 링크 미리보기(LPMetadata)와 앨범 썸네일(PHPicker)을 웹뷰에 넘깁니다.
/// 이미지는 앱 캐시에 저장한 뒤 base64로 돌려 주어 핫링크 없이 표시합니다.
@objc(ReferenceThumbPlugin)
public class ReferenceThumbPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "ReferenceThumbPlugin"
    public let jsName = "ReferenceThumb"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "fetchPreview", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "readCache", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pickThumbnail", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "saveManual", returnType: CAPPluginReturnPromise),
    ]

    private var pickerCall: CAPPluginCall?
    private var pickerDelegate: ThumbPickerDelegate?

    @objc func fetchPreview(_ call: CAPPluginCall) {
        guard let raw = call.getString("url"), let url = URL(string: raw), url.scheme == "http" || url.scheme == "https" else {
            call.reject("페이지 주소가 올바르지 않습니다.")
            return
        }
        let cacheKey = call.getString("cacheKey") ?? Self.cacheKey(for: raw)
        if let cached = Self.loadCache(key: cacheKey) {
            call.resolve(cached)
            return
        }
        let provider = LPMetadataProvider()
        provider.timeout = 12
        provider.startFetchingMetadata(for: url) { [weak self] metadata, error in
            guard self != nil else { return }
            if let error {
                call.resolve(["cacheKey": cacheKey, "ok": false, "detail": error.localizedDescription])
                return
            }
            guard let metadata else {
                call.resolve(["cacheKey": cacheKey, "ok": false, "detail": "미리보기가 없습니다."])
                return
            }
            let title = metadata.title
            guard let imageProvider = metadata.imageProvider else {
                let payload = Self.persist(key: cacheKey, title: title, imageData: nil, mime: nil)
                call.resolve(payload)
                return
            }
            imageProvider.loadObject(ofClass: UIImage.self) { object, _ in
                var data: Data?
                var mime = "image/jpeg"
                if let image = object as? UIImage {
                    let resized = Self.resize(image, maxSide: 720)
                    data = resized.jpegData(compressionQuality: 0.72)
                }
                let payload = Self.persist(key: cacheKey, title: title, imageData: data, mime: mime)
                call.resolve(payload)
            }
        }
    }

    @objc func readCache(_ call: CAPPluginCall) {
        guard let cacheKey = call.getString("cacheKey"), !cacheKey.isEmpty else {
            call.reject("캐시 키가 없습니다.")
            return
        }
        if let cached = Self.loadCache(key: cacheKey) {
            call.resolve(cached)
        } else {
            call.resolve(["cacheKey": cacheKey, "ok": false])
        }
    }

    @objc func saveManual(_ call: CAPPluginCall) {
        guard let cacheKey = call.getString("cacheKey"), !cacheKey.isEmpty else {
            call.reject("캐시 키가 없습니다.")
            return
        }
        guard let base64 = call.getString("imageBase64"), !base64.isEmpty else {
            call.reject("이미지 자료가 없습니다.")
            return
        }
        let mime = call.getString("mimeType") ?? "image/jpeg"
        let title = call.getString("title")
        let stripped = Self.stripDataUrl(base64)
        guard let data = Data(base64Encoded: stripped) else {
            call.reject("이미지를 읽지 못했습니다.")
            return
        }
        call.resolve(Self.persist(key: cacheKey, title: title, imageData: data, mime: mime))
    }

    @objc func pickThumbnail(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let presenter = self.bridge?.viewController else {
                call.reject("앨범을 열 화면이 없습니다.")
                return
            }
            if self.pickerCall != nil {
                call.reject("이미 앨범을 고르는 중입니다.")
                return
            }
            var config = PHPickerConfiguration(photoLibrary: .shared())
            config.filter = .images
            config.selectionLimit = 1
            let picker = PHPickerViewController(configuration: config)
            let delegate = ThumbPickerDelegate { [weak self] result in
                guard let self else { return }
                self.pickerDelegate = nil
                let pending = self.pickerCall
                self.pickerCall = nil
                guard let pending else { return }
                switch result {
                case .cancel:
                    pending.reject("앨범 선택을 취소했습니다.", "USER_CANCELLED")
                case .fail(let message):
                    pending.reject(message)
                case .ok(let data, let mime):
                    let cacheKey = call.getString("cacheKey") ?? "manual-\(UUID().uuidString)"
                    pending.resolve(Self.persist(key: cacheKey, title: call.getString("title"), imageData: data, mime: mime))
                }
            }
            self.pickerCall = call
            self.pickerDelegate = delegate
            picker.delegate = delegate
            presenter.present(picker, animated: true)
        }
    }

    // MARK: - Cache

    private static func cacheDirectory() -> URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
        let dir = base.appendingPathComponent("ReferenceThumbs", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    private static func metaURL(key: String) -> URL {
        cacheDirectory().appendingPathComponent("\(safeFile(key)).json")
    }

    private static func imageURL(key: String, ext: String) -> URL {
        cacheDirectory().appendingPathComponent("\(safeFile(key)).\(ext)")
    }

    private static func safeFile(_ key: String) -> String {
        key.replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: ":", with: "_")
            .replacingOccurrences(of: "?", with: "_")
            .replacingOccurrences(of: "&", with: "_")
            .replacingOccurrences(of: "=", with: "_")
    }

    static func cacheKey(for url: String) -> String {
        url.data(using: .utf8)?.base64EncodedString() ?? url
    }

    static func persist(key: String, title: String?, imageData: Data?, mime: String?) -> [String: Any] {
        var meta: [String: Any] = ["cacheKey": key, "ok": true]
        if let title, !title.isEmpty { meta["title"] = title }
        var imageBase64: String?
        if let imageData, !imageData.isEmpty {
            let ext = (mime?.contains("png") == true) ? "png" : "jpg"
            let file = imageURL(key: key, ext: ext)
            try? imageData.write(to: file, options: .atomic)
            meta["imagePath"] = file.path
            meta["mimeType"] = mime ?? (ext == "png" ? "image/png" : "image/jpeg")
            imageBase64 = imageData.base64EncodedString()
            meta["imageBase64"] = imageBase64!
            meta["hasImage"] = true
        } else {
            meta["hasImage"] = false
        }
        var metaDisk: [String: Any] = [
            "hasImage": meta["hasImage"] as? Bool ?? false,
            "ext": (mime?.contains("png") == true) ? "png" : "jpg",
        ]
        if let title, !title.isEmpty { metaDisk["title"] = title }
        if let mimeType = meta["mimeType"] { metaDisk["mimeType"] = mimeType }
        if let data = try? JSONSerialization.data(withJSONObject: metaDisk) {
            try? data.write(to: metaURL(key: key), options: .atomic)
        }
        return meta
    }

    static func loadCache(key: String) -> [String: Any]? {
        let metaFile = metaURL(key: key)
        guard let data = try? Data(contentsOf: metaFile),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return nil
        }
        var payload: [String: Any] = ["cacheKey": key, "ok": true]
        if let title = json["title"] as? String { payload["title"] = title }
        let hasImage = (json["hasImage"] as? Bool) ?? false
        payload["hasImage"] = hasImage
        if hasImage {
            let ext = (json["ext"] as? String) ?? "jpg"
            let mime = (json["mimeType"] as? String) ?? (ext == "png" ? "image/png" : "image/jpeg")
            payload["mimeType"] = mime
            if let imageData = try? Data(contentsOf: imageURL(key: key, ext: ext)) {
                payload["imageBase64"] = imageData.base64EncodedString()
                payload["imagePath"] = imageURL(key: key, ext: ext).path
            } else {
                payload["hasImage"] = false
            }
        }
        return payload
    }

    static func stripDataUrl(_ value: String) -> String {
        if let range = value.range(of: "base64,") {
            return String(value[range.upperBound...])
        }
        return value
    }

    static func resize(_ image: UIImage, maxSide: CGFloat) -> UIImage {
        let size = image.size
        let longest = max(size.width, size.height)
        guard longest > maxSide else { return image }
        let scale = maxSide / longest
        let next = CGSize(width: size.width * scale, height: size.height * scale)
        let renderer = UIGraphicsImageRenderer(size: next)
        return renderer.image { _ in image.draw(in: CGRect(origin: .zero, size: next)) }
    }
}

private enum ThumbPickResult {
    case cancel
    case fail(String)
    case ok(Data, String)
}

private final class ThumbPickerDelegate: NSObject, PHPickerViewControllerDelegate {
    private let finish: (ThumbPickResult) -> Void

    init(finish: @escaping (ThumbPickResult) -> Void) {
        self.finish = finish
    }

    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        guard let result = results.first else {
            finish(.cancel)
            return
        }
        let provider = result.itemProvider
        if provider.canLoadObject(ofClass: UIImage.self) {
            provider.loadObject(ofClass: UIImage.self) { object, error in
                if let error {
                    self.finish(.fail(error.localizedDescription))
                    return
                }
                guard let image = object as? UIImage else {
                    self.finish(.fail("이미지를 읽지 못했습니다."))
                    return
                }
                let resized = ReferenceThumbPlugin.resize(image, maxSide: 720)
                if let data = resized.jpegData(compressionQuality: 0.72) {
                    self.finish(.ok(data, "image/jpeg"))
                } else {
                    self.finish(.fail("이미지를 저장하지 못했습니다."))
                }
            }
            return
        }
        finish(.fail("고를 수 있는 이미지가 아닙니다."))
    }
}
