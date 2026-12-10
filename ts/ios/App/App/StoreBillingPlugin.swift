import Capacitor
import StoreKit
import UIKit

/// The native half of ui/src/store-billing.ts: App Store credit packs through
/// StoreKit 2 (meditation-pal-6g32). Thin on purpose: aloud cloud verifies
/// each transaction and credits it, and the page finishes the transaction only
/// once the server has answered for it. Nothing here finishes a transaction on
/// its own, so a purchase whose credit never landed comes back from
/// `pending()` and `Transaction.updates` until it does.
@objc(StoreBillingPlugin)
public class StoreBillingPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "StoreBillingPlugin"
    public let jsName = "StoreBilling"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "products", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "purchase", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pending", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "finish", returnType: CAPPluginReturnPromise)
    ]

    private var updates: Task<Void, Never>?

    override public func load() {
        // Transactions that complete outside a purchase() call: Ask to Buy
        // approved later, a purchase made on another device, one left
        // unfinished last launch. Retained, so the page gets the ones that
        // arrive before it listens.
        updates = Task { [weak self] in
            for await result in Transaction.updates {
                self?.notifyListeners("transaction", data: Self.describe(result), retainUntilConsumed: true)
            }
        }
    }

    deinit {
        updates?.cancel()
    }

    /// `{ ids: [String] }` → `{ products: [{ id, displayName, displayPrice }] }`,
    /// the store's localized price. An id the store doesn't know is left out.
    @objc func products(_ call: CAPPluginCall) {
        let ids = call.getArray("ids", String.self) ?? []
        Task {
            do {
                let products = try await Product.products(for: ids)
                call.resolve([
                    "products": products.map { product -> [String: Any] in
                        ["id": product.id, "displayName": product.displayName, "displayPrice": product.displayPrice]
                    }
                ])
            } catch {
                call.reject("products unavailable", nil, error)
            }
        }
    }

    /// `{ id, accountToken }` → `{ status: "purchased", transaction }`, or
    /// `{ status: "cancelled" }`, or `{ status: "pending" }` (Ask to Buy, or a
    /// payment the bank must approve; it arrives later as a "transaction"
    /// event). `accountToken` is the aloud account id, which the server credits.
    @objc func purchase(_ call: CAPPluginCall) {
        guard let id = call.getString("id"),
              let tokenString = call.getString("accountToken"),
              let token = UUID(uuidString: tokenString) else {
            call.reject("id and a UUID accountToken are required")
            return
        }
        Task { @MainActor in
            do {
                guard let product = try await Product.products(for: [id]).first else {
                    call.reject("unknown product")
                    return
                }
                let options: Set<Product.PurchaseOption> = [.appAccountToken(token)]
                let result: Product.PurchaseResult
                if #available(iOS 18.2, *), let viewController = self.bridge?.viewController {
                    result = try await product.purchase(confirmIn: viewController, options: options)
                } else {
                    result = try await product.purchase(options: options)
                }
                switch result {
                case .success(let verification):
                    call.resolve(["status": "purchased", "transaction": Self.describe(verification)])
                case .pending:
                    call.resolve(["status": "pending"])
                case .userCancelled:
                    call.resolve(["status": "cancelled"])
                @unknown default:
                    call.resolve(["status": "cancelled"])
                }
            } catch {
                call.reject("purchase failed", nil, error)
            }
        }
    }

    /// → `{ transactions: [...] }`: every transaction not yet finished.
    @objc func pending(_ call: CAPPluginCall) {
        Task {
            var out: [[String: Any]] = []
            for await result in Transaction.unfinished {
                out.append(Self.describe(result))
            }
            call.resolve(["transactions": out])
        }
    }

    /// `{ id }` → `{ finished: Bool }`. Call only once aloud cloud has answered
    /// for the transaction (credited it, or refused it for good).
    @objc func finish(_ call: CAPPluginCall) {
        guard let idString = call.getString("id"), let id = UInt64(idString) else {
            call.reject("id is required")
            return
        }
        Task {
            for await result in Transaction.unfinished {
                let transaction = result.unsafePayloadValue
                if transaction.id == id {
                    await transaction.finish()
                    call.resolve(["finished": true])
                    return
                }
            }
            call.resolve(["finished": false])
        }
    }

    /// The JWS goes to the server whether or not the device could verify it:
    /// the server's check is the one that credits, and it refuses a bad one.
    /// Ids as strings, since a transaction id can outgrow a JS number.
    private static func describe(_ result: VerificationResult<Transaction>) -> [String: Any] {
        let transaction = result.unsafePayloadValue
        return [
            "id": String(transaction.id),
            "productId": transaction.productID,
            "jws": result.jwsRepresentation
        ]
    }
}
