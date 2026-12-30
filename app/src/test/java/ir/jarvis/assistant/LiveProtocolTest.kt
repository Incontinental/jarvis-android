package ir.jarvis.assistant

import ir.jarvis.assistant.core.LiveProtocol
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LiveProtocolTest {

    @Test fun wakeWordAcceptsPersianAndLatinSpellings() {
        val yes = listOf("جارویس", "جارویس، ساعت چنده؟", "Jarvis open chrome", "Jorvis ساعت چند", "hey جارویس", "چارویس", "jarvis", "JARVIS")
        for (t in yes) assertTrue("expected addressed: " + t, LiveProtocol.wakeAddressed(t))
        val no = listOf("امروز هوا خیلی خوبه، نه؟", "ساعت چنده", "", "سلام خوبی", "open the window")
        for (t in no) assertFalse("expected ignored: " + t, LiveProtocol.wakeAddressed(t))
        assertFalse(LiveProtocol.wakeAddressed(null))
    }

    @Test fun keySanitizerTrimsAndRejectsJunk() {
        assertEquals("FIRSTLINE-1234567890abcdef", LiveProtocol.sanitizeKey("FIRSTLINE-1234567890abcdef\nsecond line"))
        assertEquals("QUOTED-1234567890abcdef", LiveProtocol.sanitizeKey("  \"QUOTED-1234567890abcdef\"  "))
        assertEquals("", LiveProtocol.sanitizeKey("short"))
        assertEquals("", LiveProtocol.sanitizeKey("has space 1234567890abcdef"))
        assertEquals("", LiveProtocol.sanitizeKey(null))
    }

    @Test fun modelAndVoiceAreNormalized() {
        assertEquals(LiveProtocol.DEFAULT_MODEL, LiveProtocol.normalizeModel(""))
        assertEquals(LiveProtocol.DEFAULT_MODEL, LiveProtocol.normalizeModel("bad model name!"))
        assertEquals("models/gemini-4-live", LiveProtocol.normalizeModel("gemini-4-live"))
        assertEquals("models/gemini-3.1-flash-live-preview", LiveProtocol.normalizeModel("models/gemini-3.1-flash-live-preview"))
        assertEquals("Puck", LiveProtocol.normalizeVoice("puck"))
        assertEquals("Kore", LiveProtocol.normalizeVoice("KORE"))
        assertEquals(LiveProtocol.DEFAULT_VOICE, LiveProtocol.normalizeVoice("nope"))
    }

    @Test fun setupPayloadMatchesTheLiveApiShape() {
        val setup = LiveProtocol.buildSetup("gemini-3.8-live", "kore")
        assertEquals("models/gemini-3.8-live", setup.getString("model"))
        val gen = setup.getJSONObject("generationConfig")
        assertEquals("AUDIO", gen.getJSONArray("responseModalities").getString(0))
        val speech = gen.getJSONObject("speechConfig")
        assertEquals("fa-IR", speech.getString("languageCode"))
        assertEquals("Kore", speech.getJSONObject("voiceConfig").getJSONObject("prebuiltVoiceConfig").getString("voiceName"))
        assertTrue(setup.getJSONObject("realtimeInputConfig").getJSONObject("automaticActivityDetection").getBoolean("disabled"))
        assertTrue(setup.has("inputAudioTranscription"))
        assertTrue(setup.has("outputAudioTranscription"))
        val decl = setup.getJSONArray("tools").getJSONObject(0).getJSONArray("functionDeclarations").getJSONObject(0)
        assertEquals("run_command", decl.getString("name"))
        assertEquals("command", decl.getJSONObject("parameters").getJSONArray("required").getString(0))
        val prompt = setup.getJSONObject("systemInstruction").getJSONArray("parts").getJSONObject(0).getString("text")
        assertTrue(prompt.contains("جارویس"))
        assertTrue(prompt.contains("run_command"))
        // the serialized payload must be valid JSON
        assertTrue(JSONObject(setup.toString()).has("tools"))
    }

    @Test fun errorsAreClassified() {
        assertEquals("quota", LiveProtocol.classifyError(429, "RESOURCE_EXHAUSTED", ""))
        assertEquals("quota", LiveProtocol.classifyError(0, "", "Quota exceeded"))
        assertEquals("auth", LiveProtocol.classifyError(403, "PERMISSION_DENIED", ""))
        assertEquals("auth", LiveProtocol.classifyError(0, "", "API key not valid"))
        assertEquals("model", LiveProtocol.classifyError(404, "NOT_FOUND", ""))
        assertEquals("api", LiveProtocol.classifyError(500, "INTERNAL", ""))
        for (c in listOf("no-key", "auth", "quota", "model", "network", "mic", "api")) {
            assertTrue(LiveProtocol.errorText(c).isNotBlank())
        }
    }
}
