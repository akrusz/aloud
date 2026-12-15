import UIKit
import Capacitor

/// The storyboard's bridge view controller, subclassed to register the plugins
/// that live in this app rather than in a package, and to keep the launch
/// screen's background until the page paints.
class MainViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(DeviceStorePlugin())
        bridge?.registerPluginInstance(FileExportPlugin())
        bridge?.registerPluginInstance(AudioRoutePlugin())
        bridge?.registerPluginInstance(OutputVolumePlugin())
        bridge?.registerPluginInstance(AppSettingsPlugin())
        bridge?.registerPluginInstance(AgeSignalsPlugin())
        bridge?.registerPluginInstance(StoreBillingPlugin())
        // Otherwise white or black, for a moment, between the two.
        let ground = UIColor(named: "LaunchBackground")
        webView?.backgroundColor = ground
        webView?.scrollView.backgroundColor = ground
    }
}
