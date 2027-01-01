import Capacitor
import UIKit

/// The native half of ui/src/screen-dim.ts: whether the phone runs on battery,
/// which WebKit won't tell the page, and the screen's brightness down while the
/// page shows its black cover.
@objc(ScreenDimPlugin)
public class ScreenDimPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "ScreenDimPlugin"
    public let jsName = "ScreenDim"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setDimmed", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "battery", returnType: CAPPluginReturnPromise),
    ]

    /// Low, but the hint on the cover still has to be read.
    private static let dimmed: CGFloat = 0.03
    /// What the person had, while we hold it down. iOS brightness is the whole
    /// phone's, not this window's as on Android, so it has to be put back.
    private var before: CGFloat?

    public override func load() {
        let center = NotificationCenter.default
        center.addObserver(
            self, selector: #selector(batteryChanged), name: UIDevice.batteryStateDidChangeNotification, object: nil)
        // Control Center, a call or another app: none of them should be dark.
        center.addObserver(
            self, selector: #selector(restore), name: UIApplication.willResignActiveNotification, object: nil)
        center.addObserver(
            self, selector: #selector(restore), name: UIApplication.willTerminateNotification, object: nil)
    }

    @objc func setDimmed(_ call: CAPPluginCall) {
        let on = call.getBool("dimmed", false)
        DispatchQueue.main.async {
            if on { self.dim() } else { self.restore() }
            call.resolve()
        }
    }

    /// `charging` is left out where iOS can't say (the simulator).
    @objc func battery(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            UIDevice.current.isBatteryMonitoringEnabled = true
            call.resolve(Self.reading())
        }
    }

    private var screen: UIScreen? { bridge?.viewController?.view.window?.windowScene?.screen }

    private func dim() {
        guard before == nil, UIApplication.shared.applicationState == .active, let screen else { return }
        before = screen.brightness
        screen.brightness = min(screen.brightness, Self.dimmed)
    }

    @objc private func restore() {
        guard let before, let screen else { return }
        self.before = nil
        screen.brightness = before
    }

    @objc private func batteryChanged() {
        notifyListeners("batteryChange", data: Self.reading())
    }

    private static func reading() -> [String: Any] {
        switch UIDevice.current.batteryState {
        case .unplugged: return ["charging": false]
        case .charging, .full: return ["charging": true]
        default: return [:]
        }
    }
}
