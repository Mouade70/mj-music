package app.mjmusic.nativeapp

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp

/**
 * DESIGN.md tokens. Light: white canvas. Dark: true black.
 * Accent #FA2D48 both. Glass = functional layer only.
 */
class Palette(val dark: Boolean) {
    val bg = if (dark) Color(0xFF000000) else Color(0xFFFFFFFF)
    val label = if (dark) Color(0xFFFFFFFF) else Color(0xFF000000)
    val label2 = if (dark) Color(0x99EBEBF5) else Color(0xBD3C3C43)
    val label3 = if (dark) Color(0x4DEBEBF5) else Color(0x4D3C3C43)
    val separator = if (dark) Color(0xFF38383A) else Color(0x4A3C3C43)
    val grouped = if (dark) Color(0xFF1C1C1E) else Color(0xFFF2F2F7)
    val surface = if (dark) Color(0xFF1C1C1E) else Color(0xFFFFFFFF)
    val elevated = if (dark) Color(0xFF2C2C2E) else Color(0xFFFFFFFF)
    val fill = if (dark) Color(0x5C787880) else Color(0x33787880)
    val fill2 = if (dark) Color(0x3D787880) else Color(0x1F787880)
    val fill3 = if (dark) Color(0x2E787880) else Color(0x14787880)
    val searchFill = if (dark) Color(0xFF1C1C1E) else Color(0xFFE5E5EA)
    val glass = if (dark) Color(0x8C1C1C1E) else Color(0x94FFFFFF)
    val glassBorder = if (dark) Color(0x29FFFFFF) else Color(0x14000000)
    val tabInactive = if (dark) Color(0xFF98989F) else Color(0xFF8E8E93)
    val lens = if (dark) Color(0x33FFFFFF) else Color(0x1A000000)
}

val Accent = Color(0xFFFA2D48)
val AccentBright = Color(0xFFFF5C73)
val VerifiedBlue = Color(0xFF1D9BF0)

val LocalPalette = staticCompositionLocalOf { Palette(true) }
val LocalStrings = staticCompositionLocalOf { stringsFor("en") }

@Composable
fun MJTheme(prefs: Prefs, content: @Composable () -> Unit) {
    val systemDark = isSystemInDarkTheme()
    val dark = when (prefs.theme) {
        "light" -> false
        "dark" -> true
        else -> systemDark
    }
    val palette = Palette(dark)
    val lang = detectLang(prefs.lang)
    val scheme = if (dark) darkColorScheme(
        primary = Accent, background = palette.bg, surface = palette.surface,
        onBackground = palette.label, onSurface = palette.label,
        surfaceVariant = palette.elevated, onSurfaceVariant = palette.label2,
        outline = palette.separator,
    ) else lightColorScheme(
        primary = Accent, background = palette.bg, surface = palette.surface,
        onBackground = palette.label, onSurface = palette.label,
        surfaceVariant = palette.grouped, onSurfaceVariant = palette.label2,
        outline = palette.separator,
    )
    CompositionLocalProvider(
        LocalPalette provides palette,
        LocalStrings provides stringsFor(lang),
    ) {
        MaterialTheme(colorScheme = scheme, content = content)
    }
}

/** Liquid Glass surface: translucent fill, hairline edge, soft float shadow. */
@Composable
fun Modifier.glass(radius: Int = 999): Modifier {
    val p = LocalPalette.current
    val shape = RoundedCornerShape(radius.dp)
    return this
        .shadow(18.dp, shape, clip = false,
            ambientColor = Color.Black.copy(alpha = 0.18f),
            spotColor = Color.Black.copy(alpha = 0.18f))
        .clip(shape)
        .background(p.glass)
        .border(0.5.dp, p.glassBorder, shape)
}

fun genreGradient(seed: Int): Brush {
    val pairs = listOf(
        Color(0xFFFA2D48) to Color(0xFF8E0E24),
        Color(0xFFFF9500) to Color(0xFFB25E00),
        Color(0xFF00C7BE) to Color(0xFF00665F),
        Color(0xFF34C759) to Color(0xFF14632B),
        Color(0xFF0A84FF) to Color(0xFF003A75),
        Color(0xFFAC8E68) to Color(0xFF5C4630),
        Color(0xFFFF375F) to Color(0xFF7A1030),
        Color(0xFF64D2FF) to Color(0xFF0B4F6E),
    )
    val (a, b) = pairs[((seed % pairs.size) + pairs.size) % pairs.size]
    return Brush.linearGradient(listOf(a, b))
}
