import UIKit
import Capacitor

/// The storyboard's bridge view controller, subclassed to register the plugins
/// that live in this app rather than in a package, and to keep the launch
/// screen's background until the page paints.
class MainViewController: CAPBridgeViewController {
    private var pageLoad: NSKeyValueObservation?

    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(DeviceStorePlugin())
        bridge?.registerPluginInstance(FileExportPlugin())
        bridge?.registerPluginInstance(AudioRoutePlugin())
        bridge?.registerPluginInstance(OutputVolumePlugin())
        bridge?.registerPluginInstance(ScreenDimPlugin())
        bridge?.registerPluginInstance(AppSettingsPlugin())
        bridge?.registerPluginInstance(AgeSignalsPlugin())
        bridge?.registerPluginInstance(StoreBillingPlugin())
        bridge?.registerPluginInstance(StoreReviewPlugin())
        // Otherwise white or black, for a moment, between the two.
        let ground = UIColor(named: "LaunchBackground")
        webView?.backgroundColor = ground
        webView?.scrollView.backgroundColor = ground
        holdLaunchScreen(ground)
    }

    /// A copy of the launch screen over the page until the page has its own
    /// copy of the mark up (#boot-mark) and has been told the safe area, which
    /// moves its top bar; or for three seconds if that never comes.
    private func holdLaunchScreen(_ ground: UIColor?) {
        guard let webView else { return }
        let cover = UIView(frame: webView.bounds)
        cover.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        cover.backgroundColor = ground
        cover.isUserInteractionEnabled = false
        let mark = UIImageView(image: UIImage(named: "LaunchMark"))
        mark.translatesAutoresizingMaskIntoConstraints = false
        cover.addSubview(mark)
        webView.addSubview(cover)
        NSLayoutConstraint.activate([
            mark.centerXAnchor.constraint(equalTo: cover.centerXAnchor),
            mark.centerYAnchor.constraint(equalTo: cover.centerYAnchor),
        ])
        let drop = { [weak self, weak cover] in
            self?.pageLoad = nil
            UIView.animate(withDuration: 0.15, animations: { cover?.alpha = 0 }) { _ in cover?.removeFromSuperview() }
        }
        pageLoad = webView.observe(\.estimatedProgress) { webView, _ in
            if webView.estimatedProgress >= 1 { DispatchQueue.main.asyncAfter(deadline: .now() + 0.3, execute: drop) }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 3, execute: drop)
    }
}
