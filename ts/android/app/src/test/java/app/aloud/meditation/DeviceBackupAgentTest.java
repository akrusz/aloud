package app.aloud.meditation;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;
import java.util.TreeMap;

import org.json.JSONObject;
import org.junit.Test;

public class DeviceBackupAgentTest {
    /** The Preferences file as CapacitorKv leaves it: every key under "aloud:". */
    private static Map<String, Object> prefs(String... keyValues) {
        Map<String, Object> out = new HashMap<>();
        for (int i = 0; i < keyValues.length; i += 2) out.put("aloud:" + keyValues[i], keyValues[i + 1]);
        return out;
    }

    private static Map<String, Object> keys(JSONObject json) throws Exception {
        Map<String, Object> out = new TreeMap<>();
        for (Iterator<String> it = json.keys(); it.hasNext(); ) {
            String key = it.next();
            out.put(key, json.get(key));
        }
        return out;
    }

    @Test
    public void offUnlessTheSettingSaysOn() {
        assertFalse(DeviceBackupAgent.isOn(null));
        assertFalse(DeviceBackupAgent.isOn("{}"));
        assertFalse(DeviceBackupAgent.isOn("{\"deviceBackup\":false}"));
        assertFalse(DeviceBackupAgent.isOn("not json"));
        assertTrue(DeviceBackupAgent.isOn("{\"theme\":\"dark\",\"deviceBackup\":true}"));
    }

    @Test
    public void carriesSessionsSettingsAndTipsOnly() throws Exception {
        Map<String, Object> all = prefs(
                "server:token", "tok",
                "apikey:openai", "sk-mine",
                "ageTier", "teen",
                "storeVerifyNoticeShown", "1",
                "session:active", "a",
                "aloud-first-sit-follow-up", "1",
                "session:index", "[\"a\",\"b\"]",
                "session:a", "{\"sessionId\":\"a\"}",
                "session:b", "{\"sessionId\":\"b\"}",
                "session:stray", "{\"sessionId\":\"stray\"}",
                "app:settings", "{\"deviceBackup\":true}",
                "preview:setup", "{}",
                "aloud-client-id", "1");
        all.put("not-ours", "x");

        Map<String, Object> expected = new TreeMap<>();
        expected.put("session:index", "[\"a\",\"b\"]");
        expected.put("session:a", "{\"sessionId\":\"a\"}");
        expected.put("session:b", "{\"sessionId\":\"b\"}");
        expected.put("app:settings", "{\"deviceBackup\":true}");
        expected.put("preview:setup", "{}");
        expected.put("aloud-client-id", "1");
        assertEquals(expected, keys(DeviceBackupAgent.select(all)));
    }

    @Test
    public void restoresEverythingIntoAFreshInstall() throws Exception {
        JSONObject backup = DeviceBackupAgent.select(prefs(
                "session:index", "[\"a\"]",
                "session:a", "{}",
                "app:settings", "{\"deviceBackup\":true}"));
        Map<String, String> writes = DeviceBackupAgent.merge(new HashMap<>(), backup);
        assertEquals(keys(backup), new TreeMap<String, Object>(writes));
    }

    @Test
    public void keepsWhatIsAlreadyThereAndJoinsTheIndexes() throws Exception {
        Map<String, Object> existing = prefs(
                "session:index", "[\"c\"]",
                "session:c", "{\"sessionId\":\"c\"}",
                "app:settings", "{\"themeMode\":\"dark\"}");
        JSONObject backup = new JSONObject()
                .put("session:index", "[\"a\",\"c\"]")
                .put("session:a", "{\"sessionId\":\"a\"}")
                .put("session:c", "{\"sessionId\":\"old c\"}")
                .put("app:settings", "{\"deviceBackup\":true}")
                .put("session:unlisted", "{}")
                .put("server:token", "tok")
                .put("apikey:openai", "sk-mine");

        Map<String, String> expected = new HashMap<>();
        expected.put("session:a", "{\"sessionId\":\"a\"}");
        expected.put("session:index", "[\"c\",\"a\"]");
        assertEquals(expected, DeviceBackupAgent.merge(existing, backup));
    }

    @Test
    public void anEmptyBackupWritesNothing() throws Exception {
        assertEquals(new HashMap<String, String>(), DeviceBackupAgent.merge(prefs("session:index", "[\"c\"]"), new JSONObject()));
    }
}
