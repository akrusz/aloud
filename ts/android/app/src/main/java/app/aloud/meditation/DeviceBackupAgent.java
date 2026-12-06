package app.aloud.meditation;

import android.app.backup.BackupAgent;
import android.app.backup.BackupDataInput;
import android.app.backup.BackupDataOutput;
import android.app.backup.FullBackupDataOutput;
import android.content.SharedPreferences;
import android.os.ParcelFileDescriptor;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.OutputStreamWriter;
import java.io.Reader;
import java.io.Writer;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;
import java.util.zip.GZIPInputStream;
import java.util.zip.GZIPOutputStream;

/**
 * What Android's backup carries, to Google's cloud backup and in a
 * device-to-device transfer alike: nothing of the person's unless they turned
 * backup on under Settings → Session History (AppSettings.deviceBackup), and
 * then only an allowlist of the Capacitor Preferences entries:
 * saved sessions, settings and the tips already seen. The sign-in token, own
 * API keys, the store age tier and every other file (the WebView's storage
 * included) never go. dev-docs/mobile.md, "Device backup".
 */
public class DeviceBackupAgent extends BackupAgent {
    private static final String TAG = "DeviceBackup";

    /** @capacitor/preferences' default group, and CapacitorKv's key prefix. */
    private static final String PREFS = "CapacitorStorage";
    private static final String PREFIX = "aloud:";

    static final String SETTINGS_KEY = "app:settings";
    static final String FLAG_FIELD = "deviceBackup";
    static final String SESSION_INDEX = "session:index";
    static final String SESSION_PREFIX = "session:";
    /** Beside the sessions the index lists: settings, and the tips already seen
     *  (so a restored history doesn't come with a first-run tour). */
    static final Set<String> CARRIED = new HashSet<>(Arrays.asList(
            SETTINGS_KEY,
            "preview:setup",
            "aloud-setup-yours",
            "model-picks-off-shortlist",
            "aloud-client-id",
            "aloud-index-guide-done",
            "aloud-tour-dismissed",
            "aloud-tour-quiet",
            "aloud-narrator-notice-seen",
            "aloud-setup-voice-hints",
            "aloud-easy-setup-seen"));

    private static final String STAGED = "device-backup.json.gz";

    // Key/value backup: never called, since the manifest sets fullBackupOnly.
    @Override
    public void onBackup(ParcelFileDescriptor oldState, BackupDataOutput data, ParcelFileDescriptor newState) {}

    @Override
    public void onRestore(BackupDataInput data, int appVersionCode, ParcelFileDescriptor newState) {}

    @Override
    public void onFullBackup(FullBackupDataOutput data) throws IOException {
        File staged = new File(getFilesDir(), STAGED);
        try {
            Map<String, ?> all = prefs().getAll();
            JSONObject entries = isOn(stringAt(all, SETTINGS_KEY)) ? select(all) : new JSONObject();
            // Sent even when off, empty: a transport declines a zero-byte
            // backup and keeps the one it already holds, which for anyone
            // updated from a build before this agent is every file the app
            // had, the sign-in token included.
            try (Writer out = new OutputStreamWriter(new GZIPOutputStream(new FileOutputStream(staged)), StandardCharsets.UTF_8)) {
                out.write(entries.toString());
            }
            fullBackupFile(staged, data);
        } catch (JSONException e) {
            throw new IOException(e);
        } finally {
            staged.delete();
        }
    }

    @Override
    public void onRestoreFile(ParcelFileDescriptor data, long size, File destination, int type, long mode, long mtime)
            throws IOException {
        boolean ours = type == TYPE_FILE
                && destination.getCanonicalPath().equals(new File(getFilesDir(), STAGED).getCanonicalPath());
        if (!ours) {
            // A backup from before this agent holds every file the app had,
            // the sign-in among them, and none of it is restored. The bytes
            // are read anyway: the restore stalls until they are.
            pipe(data, size, null);
            return;
        }
        ByteArrayOutputStream bytes = new ByteArrayOutputStream((int) Math.min(size, Integer.MAX_VALUE));
        pipe(data, size, bytes);
        try {
            SharedPreferences prefs = prefs();
            SharedPreferences.Editor edit = prefs.edit();
            for (Map.Entry<String, String> e : merge(prefs.getAll(), parse(bytes.toByteArray())).entrySet()) {
                edit.putString(PREFIX + e.getKey(), e.getValue());
            }
            edit.commit();
        } catch (JSONException e) {
            Log.w(TAG, "backup not restored: unreadable", e);
        }
    }

    private SharedPreferences prefs() {
        return getSharedPreferences(PREFS, MODE_PRIVATE);
    }

    /** Whether the stored settings (JSON, or null when none) turn backup on.
     *  Missing means off, the default, as TS's DEFAULT_APP_SETTINGS has it. */
    static boolean isOn(String settingsJson) {
        if (settingsJson == null) return false;
        try {
            return new JSONObject(settingsJson).optBoolean(FLAG_FIELD, false);
        } catch (JSONException e) {
            return false;
        }
    }

    /** The carried entries of the Preferences map, keys without the prefix. */
    static JSONObject select(Map<String, ?> all) throws JSONException {
        JSONObject out = new JSONObject();
        for (String key : CARRIED) {
            String value = stringAt(all, key);
            if (value != null) out.put(key, value);
        }
        String index = stringAt(all, SESSION_INDEX);
        if (index != null) {
            out.put(SESSION_INDEX, index);
            JSONArray ids = new JSONArray(index);
            for (int i = 0; i < ids.length(); i++) {
                String key = SESSION_PREFIX + ids.getString(i);
                String value = stringAt(all, key);
                if (value != null) out.put(key, value);
            }
        }
        return out;
    }

    /**
     * What a restore writes over the Preferences already there (keys without
     * the prefix): each carried entry that is missing, and the session index
     * as the union of both. The allowlist is applied again, so a backup only
     * ever restores what this build would have sent.
     */
    static Map<String, String> merge(Map<String, ?> existing, JSONObject restored) throws JSONException {
        Map<String, String> out = new HashMap<>();
        Set<String> restoredIds = ids(restored.optString(SESSION_INDEX, null));
        Iterator<String> keys = restored.keys();
        while (keys.hasNext()) {
            String key = keys.next();
            if (key.equals(SESSION_INDEX)) continue;
            boolean carried = CARRIED.contains(key)
                    || (key.startsWith(SESSION_PREFIX) && restoredIds.contains(key.substring(SESSION_PREFIX.length())));
            if (carried && stringAt(existing, key) == null) out.put(key, restored.getString(key));
        }
        Set<String> index = ids(stringAt(existing, SESSION_INDEX));
        boolean grew = false;
        for (String id : restoredIds) {
            String key = SESSION_PREFIX + id;
            if (stringAt(existing, key) != null || out.containsKey(key)) grew |= index.add(id);
        }
        if (grew) out.put(SESSION_INDEX, new JSONArray(index).toString());
        return out;
    }

    private static Set<String> ids(String indexJson) throws JSONException {
        Set<String> out = new LinkedHashSet<>();
        if (indexJson == null) return out;
        JSONArray ids = new JSONArray(indexJson);
        for (int i = 0; i < ids.length(); i++) out.add(ids.getString(i));
        return out;
    }

    private static String stringAt(Map<String, ?> all, String key) {
        Object value = all.get(PREFIX + key);
        return value instanceof String ? (String) value : null;
    }

    private static JSONObject parse(byte[] gzipped) throws IOException, JSONException {
        StringBuilder text = new StringBuilder();
        try (Reader in = new InputStreamReader(new GZIPInputStream(new ByteArrayInputStream(gzipped)), StandardCharsets.UTF_8)) {
            char[] buf = new char[8192];
            for (int n; (n = in.read(buf)) > 0; ) text.append(buf, 0, n);
        }
        return new JSONObject(text.toString());
    }

    /** Read exactly {@code size} bytes of a restored file, into {@code out} or nowhere. */
    private static void pipe(ParcelFileDescriptor data, long size, OutputStream out) throws IOException {
        InputStream in = new FileInputStream(data.getFileDescriptor());
        byte[] buf = new byte[64 * 1024];
        while (size > 0) {
            int n = in.read(buf, 0, (int) Math.min(buf.length, size));
            if (n < 0) throw new IOException("restore data ended early");
            if (out != null) out.write(buf, 0, n);
            size -= n;
        }
    }
}
