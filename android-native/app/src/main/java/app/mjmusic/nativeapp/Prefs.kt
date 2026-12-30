package app.mjmusic.nativeapp

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

/** User settings, persisted. Read by PlaybackService too (EQ bands). */
class Prefs(private val ctx: Context) {
    private val p = ctx.getSharedPreferences("mj-prefs", Context.MODE_PRIVATE)

    var theme by mutableStateOf(p.getString("theme", "system") ?: "system") // system|light|dark
        private set
    var lang by mutableStateOf(p.getString("lang", "") ?: "")
        private set
    var quality by mutableStateOf(p.getString("quality", "320") ?: "320") // 96|160|320
        private set
    var lyricsScale by mutableStateOf(p.getFloat("lyricsScale", 1f))
        private set
    var lyricsOffsetMs by mutableStateOf(p.getInt("lyricsOffset", 0))
        private set
    var country by mutableStateOf(p.getString("country", "DZ") ?: "DZ")
        private set
    var displayName by mutableStateOf(p.getString("displayName", "") ?: "")
        private set
    var onboarded by mutableStateOf(p.getBoolean("onboarded", false))
        private set
    var guest by mutableStateOf(p.getBoolean("guest", false))
        private set
    var notifications by mutableStateOf(p.getBoolean("notifications", true))
        private set
    var autoplayRadio by mutableStateOf(p.getBoolean("autoplayRadio", true))
        private set
    var eqPreset by mutableStateOf(p.getString("eqPreset", "flat") ?: "flat")
        private set
    var eqBands by mutableStateOf(
        (p.getString("eqBands", "0,0,0,0,0") ?: "0,0,0,0,0")
            .split(",").mapNotNull { it.toFloatOrNull() }.let {
                if (it.size == 5) it else listOf(0f, 0f, 0f, 0f, 0f)
            })
        private set
    var avatarPath by mutableStateOf(p.getString("avatarPath", "") ?: "")
        private set

    private fun put(block: android.content.SharedPreferences.Editor.() -> Unit) {
        p.edit().apply(block).apply()
    }
    fun updateTheme(v: String) { theme = v; put { putString("theme", v) } }
    fun updateLang(v: String) { lang = v; put { putString("lang", v) } }
    fun updateQuality(v: String) { quality = v; put { putString("quality", v) } }
    fun updateLyricsScale(v: Float) { lyricsScale = v; put { putFloat("lyricsScale", v) } }
    fun updateLyricsOffset(v: Int) { lyricsOffsetMs = v; put { putInt("lyricsOffset", v) } }
    fun updateCountry(v: String) { country = v; put { putString("country", v) } }
    fun updateDisplayName(v: String) { displayName = v; put { putString("displayName", v) } }
    fun updateOnboarded(v: Boolean) { onboarded = v; put { putBoolean("onboarded", v) } }
    fun updateGuest(v: Boolean) { guest = v; put { putBoolean("guest", v) } }
    fun updateNotifications(v: Boolean) { notifications = v; put { putBoolean("notifications", v) } }
    fun updateAutoplayRadio(v: Boolean) { autoplayRadio = v; put { putBoolean("autoplayRadio", v) } }
    fun updateEqPreset(v: String) { eqPreset = v; put { putString("eqPreset", v) } }
    fun updateEqBands(v: List<Float>) {
        eqBands = v; put { putString("eqBands", v.joinToString(",")) }
    }
    fun updateAvatarPath(v: String) { avatarPath = v; put { putString("avatarPath", v) } }
}

data class Country(val code: String, val name: String)
val COUNTRIES = listOf(
    Country("DZ", "Algeria"), Country("MA", "Morocco"), Country("TN", "Tunisia"),
    Country("EG", "Egypt"), Country("LY", "Libya"), Country("SA", "Saudi Arabia"),
    Country("AE", "UAE"), Country("QA", "Qatar"), Country("KW", "Kuwait"),
    Country("JO", "Jordan"), Country("LB", "Lebanon"), Country("IQ", "Iraq"),
    Country("PS", "Palestine"), Country("SY", "Syria"), Country("YE", "Yemen"),
    Country("FR", "France"), Country("BE", "Belgium"), Country("CH", "Switzerland"),
    Country("DE", "Germany"), Country("ES", "Spain"), Country("IT", "Italy"),
    Country("GB", "United Kingdom"), Country("US", "United States"),
    Country("CA", "Canada"), Country("TR", "Türkiye"), Country("RU", "Russia"),
    Country("UA", "Ukraine"), Country("CN", "China"), Country("JP", "Japan"),
    Country("IN", "India"), Country("BR", "Brazil"), Country("NG", "Nigeria"),
    Country("SN", "Senegal"), Country("ML", "Mali"), Country("MR", "Mauritania"),
    Country("SD", "Sudan"), Country("OM", "Oman"), Country("BH", "Bahrain"),
    Country("NL", "Netherlands"), Country("PT", "Portugal"), Country("AT", "Austria"),
    Country("SE", "Sweden"), Country("NO", "Norway"), Country("DK", "Denmark"),
    Country("FI", "Finland"), Country("IE", "Ireland"), Country("GR", "Greece"),
    Country("PL", "Poland"), Country("RO", "Romania"), Country("HU", "Hungary"),
    Country("MX", "Mexico"), Country("AR", "Argentina"), Country("CL", "Chile"),
    Country("CO", "Colombia"), Country("ZA", "South Africa"), Country("KE", "Kenya"),
    Country("GH", "Ghana"), Country("CI", "Côte d'Ivoire"), Country("CM", "Cameroon"),
    Country("PK", "Pakistan"), Country("BD", "Bangladesh"), Country("ID", "Indonesia"),
    Country("MY", "Malaysia"), Country("PH", "Philippines"), Country("VN", "Vietnam"),
    Country("TH", "Thailand"), Country("KR", "South Korea"), Country("AU", "Australia"),
    Country("NZ", "New Zealand"),
)
fun flagEmoji(code: String): String {
    val c = code.trim().uppercase()
    if (c.length != 2 || !c.all { it in 'A'..'Z' }) return ""
    val a = 0x1F1E6 + (c[0] - 'A')
    val b = 0x1F1E6 + (c[1] - 'A')
    return String(Character.toChars(a)) + String(Character.toChars(b))
}

/** Display name for any ISO code (IP countries may be outside COUNTRIES). */
fun countryName(code: String): String {
    val c = code.trim().uppercase()
    if (c.isEmpty() || c == "GLOBAL") return c
    COUNTRIES.firstOrNull { it.code == c }?.let { return it.name }
    val name = runCatching {
        java.util.Locale("", c).getDisplayCountry(java.util.Locale.ENGLISH)
    }.getOrDefault("")
    return name.ifEmpty { c }
}

/** "🇩🇿 Algeria (DZ)", or "" when unknown. */
fun countryLabel(code: String): String {
    val c = code.trim().uppercase()
    if (c.length != 2) return ""
    return "${flagEmoji(c)} ${countryName(c)} ($c)".trim()
}
