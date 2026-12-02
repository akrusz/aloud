import AVFoundation
import Capacitor
import UIKit

/// The native half of ui/src/output-volume.ts: how loud the phone is set, so a
/// session can say when its voice would go unheard. The page can't read it.
/// The ring/silent switch can't be read by anyone. Also opens this app's page
/// in Settings, the one way back to a denied mic.
@objc(OutputVolumePlugin)
public class OutputVolumePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "OutputVolumePlugin"
    public let jsName = "OutputVolume"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "level", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openAppSettings", returnType: CAPPluginReturnPromise),
    ]

    @objc func openAppSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let url = URL(string: UIApplication.openSettingsURLString) else {
                call.reject("No settings URL")
                return
            }
            UIApplication.shared.open(url) { opened in
                if opened { call.resolve() } else { call.reject("Could not open Settings") }
            }
        }
    }

    @objc func level(_ call: CAPPluginCall) {
        let level = AVAudioSession.sharedInstance().outputVolume
        call.resolve([
            "level": level,
            "muted": level <= 0,
            "headphones": AudioRoutePlugin.connected(),
        ])
    }
}
