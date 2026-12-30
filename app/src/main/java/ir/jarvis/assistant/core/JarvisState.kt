package ir.jarvis.assistant.core

import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/** Process-wide observable state shared by the foreground service and the Compose UI. */
object JarvisState {
    lateinit var prefs: Prefs
        private set
    lateinit var appContext: Context
        private set

    fun init(context: Context) {
        if (::prefs.isInitialized) return
        appContext = context.applicationContext
        prefs = Prefs(appContext)
        _history.value = prefs.history
    }

    private val _phase = MutableStateFlow(Phase.STOPPED)
    val phase: StateFlow<Phase> = _phase.asStateFlow()
    fun setPhase(p: Phase) { _phase.value = p }

    private val _partial = MutableStateFlow("")
    val partial: StateFlow<String> = _partial.asStateFlow()
    fun setPartial(t: String) { _partial.value = t }

    private val _lastHeard = MutableStateFlow("")
    val lastHeard: StateFlow<String> = _lastHeard.asStateFlow()

    private val _lastReply = MutableStateFlow("")
    val lastReply: StateFlow<String> = _lastReply.asStateFlow()

    private val _history = MutableStateFlow<List<HistoryItem>>(emptyList())
    val history: StateFlow<List<HistoryItem>> = _history.asStateFlow()

    /** Non-null when the microphone could not be used or speech recognition is unavailable. */
    private val _notice = MutableStateFlow<String?>(null)
    val notice: StateFlow<String?> = _notice.asStateFlow()
    fun setNotice(msg: String?) { _notice.value = msg }

    private val _rms = MutableStateFlow(0f)
    val rms: StateFlow<Float> = _rms.asStateFlow()
    fun setRms(v: Float) { _rms.value = v }

    /** Bumped when the activity should jump back to the home tab (e.g. woken up by voice). */
    private val _homeRequests = MutableStateFlow(0)
    val homeRequests: StateFlow<Int> = _homeRequests.asStateFlow()
    fun requestHome() { _homeRequests.value = _homeRequests.value + 1 }

    fun pushHistory(item: HistoryItem) {
        _history.value = prefs.addHistory(item)
    }

    fun record(heard: String, reply: String, ok: Boolean, source: String = "voice") {
        _lastHeard.value = heard
        _lastReply.value = reply
        pushHistory(HistoryItem(System.currentTimeMillis(), heard, reply, ok, source))
    }

    fun clearHistory() {
        prefs.clearHistory()
        _history.value = emptyList()
    }
}
