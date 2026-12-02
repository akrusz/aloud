import Capacitor
import Foundation
import Security

/// The native half of ui/src/adapters/ios-kv.ts: where the iOS app keeps what
/// it stores, so a backup or a new-iPhone transfer carries only what Settings
/// → Session History lets it (dev-docs/mobile.md, "Device backup"). Three
/// areas, the JS side choosing one per key:
///
/// - `secret`: the Keychain, `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`.
///   Such items never move to another device, by backup or transfer.
/// - `backup`: files in `Application Support/aloud-backup`, excluded from
///   backup unless the switch is on (`setBackedUp`).
/// - `device`: files in `Application Support/aloud-device`, always excluded.
@objc(DeviceStorePlugin)
public class DeviceStorePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "DeviceStorePlugin"
    public let jsName = "DeviceStore"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "get", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "set", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "keys", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setBackedUp", returnType: CAPPluginReturnPromise),
    ]

    private let store = DeviceStore()
    private var openError: Error?

    override public func load() {
        do {
            try store.open()
        } catch {
            openError = error
        }
    }

    @objc func get(_ call: CAPPluginCall) {
        run(call) { area, key in
            let value: Any = try self.store.get(area, key) ?? NSNull()
            call.resolve(["value": value])
        }
    }

    @objc func set(_ call: CAPPluginCall) {
        guard let value = call.getString("value") else {
            call.reject("value is required")
            return
        }
        run(call) { area, key in
            try self.store.set(area, key, value)
            call.resolve()
        }
    }

    @objc func remove(_ call: CAPPluginCall) {
        run(call) { area, key in
            try self.store.remove(area, key)
            call.resolve()
        }
    }

    @objc func keys(_ call: CAPPluginCall) {
        run(call, needsKey: false) { area, _ in
            call.resolve(["keys": try self.store.keys(area)])
        }
    }

    @objc func setBackedUp(_ call: CAPPluginCall) {
        guard let on = call.getBool("on") else {
            call.reject("on is required")
            return
        }
        do {
            if let openError { throw openError }
            try store.setBackedUp(on)
            call.resolve()
        } catch {
            call.reject("Could not set the backup flag", nil, error)
        }
    }

    private func run(_ call: CAPPluginCall, needsKey: Bool = true, _ body: (DeviceStore.Area, String) throws -> Void) {
        guard let area = call.getString("area").flatMap(DeviceStore.Area.init(rawValue:)) else {
            call.reject("area must be secret, backup or device")
            return
        }
        let key = call.getString("key") ?? ""
        if needsKey && key.isEmpty {
            call.reject("key is required")
            return
        }
        do {
            if let openError { throw openError }
            try body(area, key)
        } catch {
            call.reject("DeviceStore \(area.rawValue) failed", nil, error)
        }
    }
}

final class DeviceStore {
    enum Area: String {
        case secret, backup, device
    }

    struct StoreError: LocalizedError {
        let errorDescription: String?
    }

    private let fm = FileManager.default
    private let backupDir: URL
    private let deviceDir: URL
    private let webKitDir: URL

    init() {
        let library = fm.urls(for: .libraryDirectory, in: .userDomainMask)[0]
        let support = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        // Siblings, not one inside the other: excluding a directory excludes
        // everything under it, whatever the inner one's own flag says.
        backupDir = support.appendingPathComponent("aloud-backup", isDirectory: true)
        deviceDir = support.appendingPathComponent("aloud-device", isDirectory: true)
        webKitDir = library.appendingPathComponent("WebKit", isDirectory: true)
    }

    /// Every launch, before the first call. The backup flags are set on the
    /// directories, never on the files in them: an atomic write replaces a
    /// file, and the replacement doesn't keep the old file's flag. They are
    /// set again here because Apple notes some file operations reset them.
    func open() throws {
        let fresh = !fm.fileExists(atPath: deviceDir.path)
        if fresh {
            // Keychain items outlive the app: an uninstall leaves them, and a
            // backup restored to this same iPhone brings them back. The device
            // directory never goes into a backup, so finding it missing means
            // any secret here is from before, and none of it is kept.
            try Keychain.removeAll()
        }
        let newBackupDir = !fm.fileExists(atPath: backupDir.path)
        try fm.createDirectory(at: backupDir, withIntermediateDirectories: true)
        // Off until the stored settings say otherwise (ios-kv.ts sets it as
        // it opens); a restored directory keeps the flag it came back with.
        if newBackupDir { try exclude(backupDir, true) }
        try fm.createDirectory(at: deviceDir, withIntermediateDirectories: true)
        try exclude(deviceDir, true)
        // The WebView's own storage (localStorage, IndexedDB), which Android's
        // backup leaves out as well. Made here if WebKit hasn't yet, so it is
        // excluded before the page first writes to it.
        try fm.createDirectory(at: webKitDir, withIntermediateDirectories: true)
        try exclude(webKitDir, true)
    }

    func setBackedUp(_ on: Bool) throws {
        try exclude(backupDir, !on)
    }

    func get(_ area: Area, _ key: String) throws -> String? {
        guard let dir = directory(area) else { return try Keychain.get(key) }
        let url = file(dir, key)
        guard fm.fileExists(atPath: url.path) else { return nil }
        guard let value = String(data: try Data(contentsOf: url), encoding: .utf8) else {
            throw StoreError(errorDescription: "\(key) is not UTF-8")
        }
        return value
    }

    func set(_ area: Area, _ key: String, _ value: String) throws {
        guard let dir = directory(area) else { return try Keychain.set(key, value) }
        try Data(value.utf8).write(to: file(dir, key), options: .atomic)
    }

    func remove(_ area: Area, _ key: String) throws {
        guard let dir = directory(area) else { return try Keychain.remove(key) }
        let url = file(dir, key)
        if fm.fileExists(atPath: url.path) { try fm.removeItem(at: url) }
    }

    func keys(_ area: Area) throws -> [String] {
        guard let dir = directory(area) else { return try Keychain.accounts() }
        return try fm.contentsOfDirectory(atPath: dir.path).compactMap(Self.key(fromFileName:))
    }

    private func directory(_ area: Area) -> URL? {
        switch area {
        case .secret: return nil
        case .backup: return backupDir
        case .device: return deviceDir
        }
    }

    private func exclude(_ dir: URL, _ excluded: Bool) throws {
        var url = dir
        var values = URLResourceValues()
        values.isExcludedFromBackup = excluded
        try url.setResourceValues(values)
    }

    private func file(_ dir: URL, _ key: String) -> URL {
        dir.appendingPathComponent(Self.fileName(key), isDirectory: false)
    }

    /// Every byte outside a-z, 0-9, "_" and "-" as %XX: no "/" or leading ".",
    /// and no two keys that differ only in case collide on a case-insensitive
    /// disk (the Simulator's).
    static func fileName(_ key: String) -> String {
        var out = ""
        for byte in key.utf8 {
            switch byte {
            case UInt8(ascii: "a")...UInt8(ascii: "z"), UInt8(ascii: "0")...UInt8(ascii: "9"),
                 UInt8(ascii: "_"), UInt8(ascii: "-"):
                out.append(Character(Unicode.Scalar(byte)))
            default:
                out += String(format: "%%%02X", byte)
            }
        }
        return out
    }

    /// Nil for a file that isn't one of ours, such as an atomic write's
    /// leftover temporary file after a kill.
    static func key(fromFileName name: String) -> String? {
        guard let key = name.removingPercentEncoding, fileName(key) == name else { return nil }
        return key
    }
}

/// Generic passwords under one service, the store key as the account.
private enum Keychain {
    static let service = "app.aloud.meditation.store"

    private static func query(_ account: String?) -> [String: Any] {
        var q: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
        ]
        if let account { q[kSecAttrAccount as String] = account }
        return q
    }

    private static func failure(_ status: OSStatus, _ what: String) -> Error {
        let message = SecCopyErrorMessageString(status, nil) as String? ?? "OSStatus \(status)"
        return DeviceStore.StoreError(errorDescription: "Keychain \(what): \(message)")
    }

    static func get(_ account: String) throws -> String? {
        var q = query(account)
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        let status = SecItemCopyMatching(q as CFDictionary, &out)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = out as? Data else { throw failure(status, "read") }
        return String(data: data, encoding: .utf8)
    }

    static func set(_ account: String, _ value: String) throws {
        let attributes: [String: Any] = [
            kSecValueData as String: Data(value.utf8),
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]
        var status = SecItemUpdate(query(account) as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            status = SecItemAdd(query(account).merging(attributes) { $1 } as CFDictionary, nil)
        }
        guard status == errSecSuccess else { throw failure(status, "write") }
    }

    static func remove(_ account: String) throws {
        let status = SecItemDelete(query(account) as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw failure(status, "delete") }
    }

    static func removeAll() throws {
        let status = SecItemDelete(query(nil) as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw failure(status, "delete") }
    }

    static func accounts() throws -> [String] {
        var q = query(nil)
        q[kSecReturnAttributes as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitAll
        var out: CFTypeRef?
        let status = SecItemCopyMatching(q as CFDictionary, &out)
        if status == errSecItemNotFound { return [] }
        guard status == errSecSuccess, let items = out as? [[String: Any]] else { throw failure(status, "list") }
        return items.compactMap { $0[kSecAttrAccount as String] as? String }
    }
}
