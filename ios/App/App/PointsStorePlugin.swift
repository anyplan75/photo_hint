import Foundation
import Capacitor
import StoreKit

/// StoreKit 2 소모성 포인트 팩. 웹뷰에서 getProducts / purchase / restore 를 호출합니다.
@objc(PointsStorePlugin)
public class PointsStorePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "PointsStorePlugin"
    public let jsName = "PointsStore"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getProducts", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "purchase", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "restore", returnType: CAPPluginReturnPromise),
    ]

    @objc func getProducts(_ call: CAPPluginCall) {
        guard let productIds = call.getArray("productIds", String.self), !productIds.isEmpty else {
            call.reject("상품 아이디가 없습니다.")
            return
        }
        Task {
            do {
                let products = try await Product.products(for: Set(productIds))
                let payload: [[String: Any]] = products.map { product in
                    [
                        "productId": product.id,
                        "title": product.displayName,
                        "description": product.description,
                        "priceLabel": product.displayPrice,
                        "price": NSDecimalNumber(decimal: product.price).doubleValue,
                    ]
                }
                call.resolve(["products": payload])
            } catch {
                call.reject("상품을 불러오지 못했습니다: \(error.localizedDescription)")
            }
        }
    }

    @objc func purchase(_ call: CAPPluginCall) {
        guard let productId = call.getString("productId"), !productId.isEmpty else {
            call.reject("상품 아이디가 없습니다.")
            return
        }
        Task {
            do {
                let products = try await Product.products(for: [productId])
                guard let product = products.first else {
                    call.reject("스토어에서 이 상품을 찾지 못했습니다.")
                    return
                }
                let result = try await product.purchase()
                switch result {
                case .success(let verification):
                    let transaction = try checkVerified(verification)
                    let signed = verification.jwsRepresentation
                    await transaction.finish()
                    call.resolve([
                        "productId": transaction.productID,
                        "transactionId": String(transaction.id),
                        "signedTransaction": signed,
                    ])
                case .userCancelled:
                    call.reject("구매를 취소했습니다.", "USER_CANCELLED")
                case .pending:
                    call.reject("구매가 보류 중입니다. 나중에 다시 확인해 주세요.", "PENDING")
                @unknown default:
                    call.reject("알 수 없는 구매 결과입니다.")
                }
            } catch {
                call.reject("구매에 실패했습니다: \(error.localizedDescription)")
            }
        }
    }

    @objc func restore(_ call: CAPPluginCall) {
        Task {
            do {
                try await AppStore.sync()
                var purchases: [[String: Any]] = []
                for await result in Transaction.currentEntitlements {
                    guard case .verified(let transaction) = result else { continue }
                    // 소모성은 보통 currentEntitlements에 남지 않지만, 미완료 분을 위해 unfinished도 봅니다.
                    purchases.append([
                        "productId": transaction.productID,
                        "transactionId": String(transaction.id),
                        "signedTransaction": result.jwsRepresentation,
                    ])
                }
                for await result in Transaction.unfinished {
                    guard case .verified(let transaction) = result else { continue }
                    purchases.append([
                        "productId": transaction.productID,
                        "transactionId": String(transaction.id),
                        "signedTransaction": result.jwsRepresentation,
                    ])
                    await transaction.finish()
                }
                call.resolve(["purchases": purchases])
            } catch {
                call.reject("구매 복원에 실패했습니다: \(error.localizedDescription)")
            }
        }
    }

    private func checkVerified<T>(_ result: VerificationResult<T>) throws -> T {
        switch result {
        case .unverified(_, let error):
            throw error
        case .verified(let safe):
            return safe
        }
    }
}
