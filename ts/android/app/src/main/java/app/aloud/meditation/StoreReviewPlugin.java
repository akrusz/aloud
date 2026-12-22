package app.aloud.meditation;

import android.app.Activity;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.play.core.review.ReviewManager;
import com.google.android.play.core.review.ReviewManagerFactory;

/**
 * The native half of ui/src/store-review.ts: Play's in-app review sheet.
 * `launched` says the flow ran, not that the sheet showed (Play's quota decides
 * that and never says). Always resolves.
 */
@CapacitorPlugin(name = "StoreReview")
public class StoreReviewPlugin extends Plugin {
    @PluginMethod
    public void request(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            resolve(call, false, "no activity");
            return;
        }
        try {
            ReviewManager manager = ReviewManagerFactory.create(activity);
            manager.requestReviewFlow().addOnCompleteListener(request -> {
                if (!request.isSuccessful()) {
                    Exception e = request.getException();
                    resolve(call, false, e == null ? "request failed" : e.toString());
                    return;
                }
                manager.launchReviewFlow(activity, request.getResult())
                    .addOnCompleteListener(flow -> resolve(call, true, null));
            });
        } catch (Exception e) {
            resolve(call, false, e.toString());
        }
    }

    private static void resolve(PluginCall call, boolean launched, String detail) {
        JSObject out = new JSObject();
        out.put("launched", launched);
        if (detail != null) out.put("detail", detail);
        call.resolve(out);
    }
}
