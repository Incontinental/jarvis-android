package ir.jarvis.assistant.core

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

enum class Phase { IDLE, WAKE_LISTENING, COMMAND_LISTENING, PROCESSING, SPEAKING, PAUSED, STOPPED, MEDIA_WAIT }

data class HistoryItem(val time: Long, val heard: String, val reply: String, val ok: Boolean, val source: String = "voice")
