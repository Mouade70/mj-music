package app.mjmusic.nativeapp

import android.content.Intent
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import java.io.File

@Composable
fun SettingsGroup(content: @Composable ColumnScope.() -> Unit) {
    val p = LocalPalette.current
    Column(
        Modifier.padding(horizontal = 20.dp).fillMaxWidth()
            .clip(RoundedCornerShape(16.dp)).background(p.grouped),
        content = content,
    )
}

@Composable
fun SettingsRow(icon: ImageVector?, label: String, value: String = "",
                showChevron: Boolean = true, danger: Boolean = false,
                onClick: (() -> Unit)? = null) {
    val p = LocalPalette.current
    Column {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 52.dp)
                .then(if (onClick != null) Modifier.clickable { onClick() } else Modifier)
                .padding(horizontal = 16.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (icon != null) {
                Box(Modifier.size(30.dp).clip(RoundedCornerShape(8.dp))
                    .background(Accent), contentAlignment = Alignment.Center) {
                    Icon(icon, null, tint = Color.White, modifier = Modifier.size(18.dp))
                }
                Spacer(Modifier.width(12.dp))
            }
            Text(label, color = if (danger) Accent else p.label, fontSize = 17.sp,
                modifier = Modifier.weight(1f), maxLines = 1,
                overflow = TextOverflow.Ellipsis)
            if (value.isNotEmpty()) {
                Text(value, color = p.label2, fontSize = 16.sp, maxLines = 1,
                    overflow = TextOverflow.Ellipsis)
                Spacer(Modifier.width(4.dp))
            }
            if (showChevron && onClick != null)
                Icon(Icons.Filled.ChevronRight, null, tint = p.label3)
        }
    }
}

@Composable
fun SettingsDivider(indent: Int = 58) {
    val p = LocalPalette.current
    HorizontalDivider(color = p.separator, thickness = 0.5.dp,
        modifier = Modifier.padding(start = indent.dp))
}

@Composable
fun SettingsSwitchRow(icon: ImageVector?, label: String, checked: Boolean,
                      onChange: (Boolean) -> Unit) {
    val p = LocalPalette.current
    Row(Modifier.fillMaxWidth().heightIn(min = 52.dp)
        .padding(horizontal = 16.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically) {
        if (icon != null) {
            Box(Modifier.size(30.dp).clip(RoundedCornerShape(8.dp)).background(Accent),
                contentAlignment = Alignment.Center) {
                Icon(icon, null, tint = Color.White, modifier = Modifier.size(18.dp))
            }
            Spacer(Modifier.width(12.dp))
        }
        Text(label, color = p.label, fontSize = 17.sp, modifier = Modifier.weight(1f))
        Switch(checked = checked, onCheckedChange = onChange,
            colors = SwitchDefaults.colors(
                checkedTrackColor = Color(0xFF34C759),
                checkedThumbColor = Color.White,
                uncheckedTrackColor = p.fill,
                uncheckedThumbColor = Color.White,
                uncheckedBorderColor = Color.Transparent))
    }
}

@Composable
fun SettingsHeader(app: AppState, title: String) {
    val p = LocalPalette.current
    DetailTopBar(app)
    Text(title, fontSize = 34.sp, fontWeight = FontWeight.Bold, color = p.label,
        modifier = Modifier.padding(horizontal = 20.dp))
    Spacer(Modifier.height(16.dp))
}

@Composable
fun SettingsRootScreen(app: AppState) {
    val p = LocalPalette.current
    val t = LocalStrings.current
    val name = Supabase.name.ifEmpty { app.prefs.displayName }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 170.dp)) {
        item {
            SettingsHeader(app, t.settings)
            // Profile card
            Row(
                Modifier.padding(horizontal = 20.dp).fillMaxWidth()
                    .clip(RoundedCornerShape(16.dp)).background(p.grouped)
                    .clickable { app.push(Route.SettingsPage("account")) }
                    .padding(16.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                val avatar = app.prefs.avatarPath
                var bmp by remember(avatar) { mutableStateOf<android.graphics.Bitmap?>(null) }
                LaunchedEffect(avatar) { bmp = Artwork.loadFile(avatar) }
                val b = bmp
                if (b != null) Image(b.asImageBitmap(), null,
                    Modifier.size(60.dp).clip(CircleShape), contentScale = ContentScale.Crop)
                else Box(Modifier.size(60.dp).clip(CircleShape).background(genreGradient(0)),
                    contentAlignment = Alignment.Center) {
                    if (name.isNotEmpty()) Text(name.take(1).uppercase(), color = Color.White,
                        fontSize = 26.sp, fontWeight = FontWeight.Bold)
                    else Icon(Icons.Filled.Person, null, tint = Color.White,
                        modifier = Modifier.size(32.dp))
                }
                Spacer(Modifier.width(14.dp))
                Column(Modifier.weight(1f)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(name.ifEmpty { "MJ Music" }, color = p.label, fontSize = 20.sp,
                            fontWeight = FontWeight.SemiBold, maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f, fill = false))
                        if (Supabase.isAdmin) {
                            Spacer(Modifier.width(8.dp))
                            Box(Modifier.clip(RoundedCornerShape(999.dp)).background(Accent)
                                .padding(horizontal = 8.dp, vertical = 2.dp)) {
                                Text(t["admin"], color = Color.White, fontSize = 12.sp,
                                    fontWeight = FontWeight.Bold)
                            }
                        }
                    }
                    Text(
                        when {
                            Supabase.signedIn -> Supabase.email
                            app.prefs.guest -> t["guest"]
                            else -> t["signIn"]
                        },
                        color = p.label2, fontSize = 15.sp, maxLines = 1,
                        overflow = TextOverflow.Ellipsis)
                    val country = Supabase.country.ifEmpty { app.prefs.country }
                    if (country.isNotEmpty()) Text(
                        flagEmoji(country) + " " + countryName(country),
                        color = p.label2, fontSize = 14.sp)
                }
                Icon(Icons.Filled.ChevronRight, null, tint = p.label3)
            }
            Spacer(Modifier.height(22.dp))
            SettingsGroup {
                SettingsRow(Icons.Filled.Person, t["account"]) {
                    app.push(Route.SettingsPage("account"))
                }
                SettingsDivider()
                SettingsRow(Icons.Filled.DarkMode, t["appearance"],
                    value = when (app.prefs.theme) {
                        "light" -> t["light"]; "dark" -> t["dark"]; else -> t["system"]
                    }) { app.push(Route.SettingsPage("appearance")) }
                SettingsDivider()
                SettingsRow(Icons.Filled.Language, t["language"],
                    value = LANGUAGES.firstOrNull { it.code == app.lang }?.native ?: "") {
                    app.push(Route.SettingsPage("language"))
                }
                SettingsDivider()
                SettingsRow(Icons.Filled.Notifications, t["notifications"]) {
                    app.push(Route.SettingsPage("notifications"))
                }
            }
            Spacer(Modifier.height(22.dp))
            SettingsGroup {
                SettingsRow(Icons.Filled.PlayCircle, t["playback"],
                    value = app.prefs.quality + "kbps") {
                    app.push(Route.SettingsPage("playback"))
                }
                SettingsDivider()
                SettingsRow(Icons.Filled.Lyrics, t["lyrics"]) {
                    app.push(Route.SettingsPage("lyrics"))
                }
                SettingsDivider()
                SettingsRow(Icons.Filled.Storage, t["storage"]) {
                    app.push(Route.SettingsPage("storage"))
                }
            }
            Spacer(Modifier.height(22.dp))
            SettingsGroup {
                SettingsRow(Icons.Filled.Backup, t["backup"]) {
                    app.push(Route.SettingsPage("backup"))
                }
                SettingsDivider()
                SettingsRow(Icons.Filled.CloudDownload, t["importLib"]) {
                    app.push(Route.SettingsPage("library-import"))
                }
                if (Supabase.isAdmin) {
                    SettingsDivider()
                    SettingsRow(Icons.Filled.AdminPanelSettings, t["admin"]) {
                        app.push(Route.SettingsPage("admin"))
                    }
                }
            }
            Spacer(Modifier.height(22.dp))
            SettingsGroup {
                SettingsRow(Icons.Filled.Info, t["about"], value = "4.2.0") {
                    app.push(Route.SettingsPage("about"))
                }
            }
            Spacer(Modifier.height(28.dp))
            Text("MJ Music 4.2.0", color = p.label3, fontSize = 13.sp,
                modifier = Modifier.fillMaxWidth().wrapContentWidth(Alignment.CenterHorizontally))
        }
    }
}

@Composable
fun AccountSettingsScreen(app: AppState) {
    val p = LocalPalette.current
    val t = LocalStrings.current
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var name by remember { mutableStateOf(Supabase.name.ifEmpty { app.prefs.displayName }) }
    var country by remember { mutableStateOf(Supabase.country.ifEmpty { app.prefs.country }) }
    var showCountries by remember { mutableStateOf(false) }
    var confirmDelete by remember { mutableStateOf(false) }
    val photoPicker = rememberLauncherForActivityResult(
        ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) {
            scope.launch {
                runCatching {
                    val bytes = ctx.contentResolver.openInputStream(uri)?.readBytes()
                    if (bytes != null) {
                        val f = File(ctx.filesDir, "avatar.jpg")
                        f.writeBytes(bytes)
                        app.prefs.updateAvatarPath(f.absolutePath)
                        app.bump()
                    }
                }
            }
        }
    }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 170.dp)) {
        item {
            SettingsHeader(app, t["account"])
            Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
                val avatar = app.prefs.avatarPath
                var bmp by remember(avatar) { mutableStateOf<android.graphics.Bitmap?>(null) }
                LaunchedEffect(avatar) { bmp = Artwork.loadFile(avatar) }
                val b = bmp
                Box(Modifier.size(96.dp).clickable { photoPicker.launch(arrayOf("image/*")) },
                    contentAlignment = Alignment.Center) {
                    if (b != null) Image(b.asImageBitmap(), null,
                        Modifier.size(96.dp).clip(CircleShape), contentScale = ContentScale.Crop)
                    else Box(Modifier.size(96.dp).clip(CircleShape).background(genreGradient(0)),
                        contentAlignment = Alignment.Center) {
                        Text(name.take(1).uppercase().ifEmpty { "M" }, color = Color.White,
                            fontSize = 40.sp, fontWeight = FontWeight.Bold)
                    }
                    Box(Modifier.align(Alignment.BottomEnd).size(30.dp).clip(CircleShape)
                        .background(Accent), contentAlignment = Alignment.Center) {
                        Icon(Icons.Filled.PhotoCamera, null, tint = Color.White,
                            modifier = Modifier.size(16.dp))
                    }
                }
                Spacer(Modifier.height(8.dp))
                Text(t["changePhoto"], color = Accent, fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.clickable { photoPicker.launch(arrayOf("image/*")) }
                        .padding(8.dp))
            }
            Spacer(Modifier.height(14.dp))
            SettingsGroup {
                Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically) {
                    Text(t["name"], color = p.label, fontSize = 17.sp,
                        modifier = Modifier.width(90.dp))
                    TextField(value = name, onValueChange = { name = it }, singleLine = true,
                        colors = TextFieldDefaults.colors(
                            focusedContainerColor = Color.Transparent,
                            unfocusedContainerColor = Color.Transparent,
                            focusedIndicatorColor = Color.Transparent,
                            unfocusedIndicatorColor = Color.Transparent,
                            focusedTextColor = p.label, unfocusedTextColor = p.label,
                            cursorColor = Accent),
                        modifier = Modifier.weight(1f))
                }
                SettingsDivider(16)
                SettingsRow(null, t["country"],
                    value = flagEmoji(country) + " " + countryName(country)) {
                    showCountries = true
                }
                if (Supabase.signedIn) {
                    SettingsDivider(16)
                    SettingsRow(null, t["email"], value = Supabase.email,
                        showChevron = false)
                }
            }
            Spacer(Modifier.height(16.dp))
            Button(onClick = {
                app.prefs.updateDisplayName(name.trim())
                app.prefs.updateCountry(country)
                scope.launch {
                    if (Supabase.signedIn) Supabase.updateProfile(name.trim(), country)
                    app.toast = t["done"] + " ✓"; app.bump()
                }
            }, colors = ButtonDefaults.buttonColors(containerColor = Accent),
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp).height(52.dp)) {
                Text(t["done"], fontWeight = FontWeight.SemiBold, fontSize = 16.sp)
            }
            Spacer(Modifier.height(22.dp))
            if (Supabase.signedIn) {
                SettingsGroup {
                    SettingsRow(Icons.Filled.Sync, t["syncNow"]) {
                        app.syncLibrary(scope, quiet = false)
                    }
                    SettingsDivider()
                    SettingsRow(Icons.Filled.Logout, t["signOut"], danger = true) {
                        Supabase.signOut(ctx)
                        app.prefs.updateGuest(false)
                        app.stack.clear()
                        app.gate = "auth"
                    }
                }
                Spacer(Modifier.height(22.dp))
                SettingsGroup {
                    SettingsRow(Icons.Filled.DeleteForever, t["deleteAccount"],
                        danger = true) { confirmDelete = true }
                }
            } else {
                Button(onClick = { app.stack.clear(); app.gate = "auth" },
                    colors = ButtonDefaults.buttonColors(containerColor = Accent),
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp)
                        .height(52.dp)) {
                    Text(t["signIn"], fontWeight = FontWeight.SemiBold, fontSize = 16.sp)
                }
            }
        }
    }
    if (showCountries) {
        CountryPicker(country, onPick = { country = it; showCountries = false },
            onDismiss = { showCountries = false })
    }
    if (confirmDelete) {
        AlertDialog(
            onDismissRequest = { confirmDelete = false },
            title = { Text(t["deleteAccount"]) },
            text = {
                Text("A confirmation link will be sent to " + Supabase.email + ".",
                    color = p.label2)
            },
            confirmButton = {
                TextButton(onClick = {
                    confirmDelete = false
                    scope.launch {
                        runCatching { Supabase.requestAccountDeletion() }
                            .onSuccess { app.toast = t["resetSent"] }
                            .onFailure { app.toast = it.message ?: "failed" }
                    }
                }) { Text(t["delete"], color = Accent) }
            },
            dismissButton = {
                TextButton(onClick = { confirmDelete = false }) { Text(t["cancel"]) }
            },
            containerColor = p.elevated,
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CountryPicker(selected: String, onPick: (String) -> Unit, onDismiss: () -> Unit) {
    val p = LocalPalette.current
    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = p.elevated,
        shape = RoundedCornerShape(topStart = 36.dp, topEnd = 36.dp)) {
        LazyColumn(Modifier.padding(bottom = 28.dp)) {
            items(COUNTRIES) { c ->
                Row(Modifier.fillMaxWidth().clickable { onPick(c.code) }
                    .padding(horizontal = 24.dp, vertical = 13.dp),
                    verticalAlignment = Alignment.CenterVertically) {
                    Text(flagEmoji(c.code), fontSize = 22.sp)
                    Spacer(Modifier.width(14.dp))
                    Text(c.name, color = p.label, fontSize = 17.sp,
                        modifier = Modifier.weight(1f))
                    if (c.code == selected)
                        Icon(Icons.Filled.Check, null, tint = Accent)
                }
            }
        }
    }
}

@Composable
fun AppearanceScreen(app: AppState) {
    val t = LocalStrings.current
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 170.dp)) {
        item {
            SettingsHeader(app, t["appearance"])
            SettingsGroup {
                listOf("system" to t["system"], "light" to t["light"], "dark" to t["dark"])
                    .forEachIndexed { i, (value, label) ->
                        if (i > 0) SettingsDivider(16)
                        Row(Modifier.fillMaxWidth().heightIn(min = 52.dp)
                            .clickable { app.prefs.updateTheme(value) }
                            .padding(horizontal = 16.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically) {
                            Icon(when (value) {
                                "light" -> Icons.Filled.LightMode
                                "dark" -> Icons.Filled.DarkMode
                                else -> Icons.Filled.PhoneAndroid
                            }, null, tint = Accent)
                            Spacer(Modifier.width(14.dp))
                            Text(label, color = LocalPalette.current.label, fontSize = 17.sp,
                                modifier = Modifier.weight(1f))
                            if (app.prefs.theme == value)
                                Icon(Icons.Filled.Check, null, tint = Accent)
                        }
                    }
            }
        }
    }
}

@Composable
fun LanguageScreen(app: AppState) {
    val p = LocalPalette.current
    val t = LocalStrings.current
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 170.dp)) {
        item {
            SettingsHeader(app, t["language"])
            SettingsGroup {
                LANGUAGES.forEachIndexed { i, lang ->
                    if (i > 0) SettingsDivider(16)
                    Row(Modifier.fillMaxWidth().heightIn(min = 52.dp)
                        .clickable { app.prefs.updateLang(lang.code); app.bump() }
                        .padding(horizontal = 16.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically) {
                        Text(lang.native, color = p.label, fontSize = 17.sp,
                            modifier = Modifier.weight(1f))
                        if (app.lang == lang.code)
                            Icon(Icons.Filled.Check, null, tint = Accent)
                    }
                }
            }
        }
    }
}

@Composable
fun NotificationsSettingsScreen(app: AppState) {
    val t = LocalStrings.current
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 170.dp)) {
        item {
            SettingsHeader(app, t["notifications"])
            SettingsGroup {
                SettingsSwitchRow(Icons.Filled.Campaign, t["announcement"],
                    app.prefs.notifications) { app.prefs.updateNotifications(it) }
                SettingsDivider()
                SettingsRow(Icons.Filled.Notifications, t["notifications"]) {
                    app.push(Route.Notifications)
                }
            }
        }
    }
}

@Composable
fun PlaybackSettingsScreen(app: AppState) {
    val p = LocalPalette.current
    val t = LocalStrings.current
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 170.dp)) {
        item {
            SettingsHeader(app, t["playback"])
            Text(t["quality"], color = p.label2, fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.padding(start = 36.dp, bottom = 8.dp))
            SettingsGroup {
                listOf("96", "160", "320").forEachIndexed { i, q ->
                    if (i > 0) SettingsDivider(16)
                    Row(Modifier.fillMaxWidth().heightIn(min = 52.dp)
                        .clickable { app.prefs.updateQuality(q) }
                        .padding(horizontal = 16.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically) {
                        Text(q + " kbps", color = p.label, fontSize = 17.sp,
                            modifier = Modifier.weight(1f))
                        if (app.prefs.quality == q)
                            Icon(Icons.Filled.Check, null, tint = Accent)
                    }
                }
            }
            Spacer(Modifier.height(22.dp))
            SettingsGroup {
                SettingsSwitchRow(Icons.Filled.Radio, t["autoplayRadio"],
                    app.prefs.autoplayRadio) { app.prefs.updateAutoplayRadio(it) }
            }
            Spacer(Modifier.height(22.dp))
            Text(t["equalizer"], color = p.label2, fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.padding(start = 36.dp, bottom = 8.dp))
            SettingsGroup {
                val presets = listOf(
                    "flat" to listOf(0f, 0f, 0f, 0f, 0f),
                    "bass" to listOf(6f, 4f, 0f, -1f, 0f),
                    "vocal" to listOf(-2f, 1f, 5f, 3f, 0f),
                    "treble" to listOf(0f, -1f, 1f, 4f, 6f),
                )
                presets.forEachIndexed { i, (name, bands) ->
                    if (i > 0) SettingsDivider(16)
                    Row(Modifier.fillMaxWidth().heightIn(min = 52.dp)
                        .clickable {
                            app.prefs.updateEqPreset(name)
                            app.prefs.updateEqBands(bands)
                        }
                        .padding(horizontal = 16.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically) {
                        Text(name.replaceFirstChar { it.uppercase() }, color = p.label,
                            fontSize = 17.sp, modifier = Modifier.weight(1f))
                        if (app.prefs.eqPreset == name)
                            Icon(Icons.Filled.Check, null, tint = Accent)
                    }
                }
                SettingsDivider(16)
                Column(Modifier.padding(horizontal = 16.dp, vertical = 12.dp)) {
                    val labels = listOf("60Hz", "230Hz", "910Hz", "3.6kHz", "14kHz")
                    labels.forEachIndexed { i, label ->
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(label, color = p.label2, fontSize = 13.sp,
                                modifier = Modifier.width(52.dp))
                            Slider(
                                value = app.prefs.eqBands.getOrElse(i) { 0f },
                                onValueChange = { v ->
                                    val bands = app.prefs.eqBands.toMutableList()
                                    while (bands.size < 5) bands.add(0f)
                                    bands[i] = v
                                    app.prefs.updateEqPreset("custom")
                                    app.prefs.updateEqBands(bands)
                                },
                                valueRange = -12f..12f,
                                colors = SliderDefaults.colors(
                                    thumbColor = Color.White, activeTrackColor = Accent,
                                    inactiveTrackColor = p.fill),
                                modifier = Modifier.weight(1f))
                            Text("%+.0f".format(app.prefs.eqBands.getOrElse(i) { 0f }),
                                color = p.label2, fontSize = 13.sp,
                                modifier = Modifier.width(36.dp))
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun LyricsSettingsScreen(app: AppState) {
    val p = LocalPalette.current
    val t = LocalStrings.current
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 170.dp)) {
        item {
            SettingsHeader(app, t["lyrics"])
            SettingsGroup {
                Column(Modifier.padding(horizontal = 16.dp, vertical = 14.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(t["lyricsSize"], color = p.label, fontSize = 17.sp,
                            modifier = Modifier.weight(1f))
                        Text("%.0f%%".format(app.prefs.lyricsScale * 100),
                            color = p.label2, fontSize = 15.sp)
                    }
                    Slider(value = app.prefs.lyricsScale,
                        onValueChange = { app.prefs.updateLyricsScale(it) },
                        valueRange = 0.7f..1.5f,
                        colors = SliderDefaults.colors(
                            thumbColor = Color.White, activeTrackColor = Accent,
                            inactiveTrackColor = p.fill))
                    Text("MJ Music", color = p.label,
                        fontSize = (28 * app.prefs.lyricsScale).sp,
                        fontWeight = FontWeight.Bold)
                }
                SettingsDivider(16)
                Column(Modifier.padding(horizontal = 16.dp, vertical = 14.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(t["lyricsSync"], color = p.label, fontSize = 17.sp,
                            modifier = Modifier.weight(1f))
                        Text("%+dms".format(app.prefs.lyricsOffsetMs),
                            color = p.label2, fontSize = 15.sp)
                    }
                    Slider(value = app.prefs.lyricsOffsetMs.toFloat(),
                        onValueChange = { app.prefs.updateLyricsOffset(it.toInt()) },
                        valueRange = -2000f..2000f, steps = 39,
                        colors = SliderDefaults.colors(
                            thumbColor = Color.White, activeTrackColor = Accent,
                            inactiveTrackColor = p.fill))
                }
            }
        }
    }
}

fun dirSize(f: File): Long =
    if (!f.exists()) 0 else if (f.isFile) f.length()
    else f.listFiles()?.sumOf { dirSize(it) } ?: 0
fun fmtSize(bytes: Long): String = when {
    bytes >= 1024L * 1024 * 1024 -> "%.1f GB".format(bytes / 1073741824.0)
    bytes >= 1024L * 1024 -> "%.0f MB".format(bytes / 1048576.0)
    bytes >= 1024 -> "%.0f KB".format(bytes / 1024.0)
    else -> "$bytes B"
}

@Composable
fun StorageSettingsScreen(app: AppState) {
    val p = LocalPalette.current
    val t = LocalStrings.current
    val ctx = LocalContext.current
    var tick by remember { mutableIntStateOf(0) }
    val downloadsDir = File(ctx.filesDir, "downloads")
    val cacheDir = File(ctx.cacheDir, "media-cache")
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 170.dp)) {
        item {
            SettingsHeader(app, t["storage"])
            key(tick) {
                SettingsGroup {
                    SettingsRow(Icons.Filled.Download, t["downloadsSize"],
                        value = fmtSize(dirSize(downloadsDir)), showChevron = false)
                    SettingsDivider()
                    SettingsRow(Icons.Filled.Cached, t["cacheSize"],
                        value = fmtSize(dirSize(cacheDir)), showChevron = false)
                }
                Spacer(Modifier.height(22.dp))
                SettingsGroup {
                    SettingsRow(Icons.Filled.DeleteSweep, t["clearCache"], danger = true) {
                        cacheDir.deleteRecursively()
                        tick++
                        app.toast = t["done"] + " ✓"
                    }
                }
            }
            @Suppress("UNUSED_EXPRESSION") p
        }
    }
}

@Composable
fun BackupSettingsScreen(app: AppState) {
    val p = LocalPalette.current
    val t = LocalStrings.current
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val exporter = rememberLauncherForActivityResult(
        ActivityResultContracts.CreateDocument("application/json")) { uri ->
        if (uri != null) {
            runCatching {
                ctx.contentResolver.openOutputStream(uri)?.use {
                    it.write(app.store.backupJson().toByteArray())
                }
                app.toast = t["done"] + " ✓"
            }.onFailure { app.toast = it.message ?: "failed" }
        }
    }
    val importer = rememberLauncherForActivityResult(
        ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) {
            scope.launch {
                runCatching {
                    val text = ctx.contentResolver.openInputStream(uri)
                        ?.bufferedReader()?.readText() ?: ""
                    val added = app.store.importBackup(text)
                    app.toast = "+$added " + t["songs"]
                    app.bump(); app.syncLibrary(scope)
                }.onFailure { app.toast = it.message ?: "failed" }
            }
        }
    }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 170.dp)) {
        item {
            SettingsHeader(app, t["backup"])
            SettingsGroup {
                SettingsRow(Icons.Filled.Upload, t["exportBackup"]) {
                    exporter.launch("mj-music-backup.json")
                }
                SettingsDivider()
                SettingsRow(Icons.Filled.Download, t["importBackup"]) {
                    importer.launch(arrayOf("application/json", "*/*"))
                }
            }
            Spacer(Modifier.height(16.dp))
            Text("${app.store.favorites.size} " + t["favorites"] +
                " · ${app.store.playlists.size} " + t["playlists"] +
                " · ${app.store.history.size} " + t["history"],
                color = p.label2, fontSize = 15.sp,
                modifier = Modifier.padding(horizontal = 36.dp))
        }
    }
}

@Composable
fun AboutScreen(app: AppState) {
    val p = LocalPalette.current
    val t = LocalStrings.current
    val ctx = LocalContext.current
    var showLegal by remember { mutableStateOf("") }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 170.dp)) {
        item {
            SettingsHeader(app, t["about"])
            Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
                Box(Modifier.size(88.dp).clip(RoundedCornerShape(22.dp))
                    .background(genreGradient(0)), contentAlignment = Alignment.Center) {
                    Text("MJ", color = Color.White, fontSize = 36.sp,
                        fontWeight = FontWeight.ExtraBold)
                }
                Spacer(Modifier.height(12.dp))
                Text("MJ Music", color = p.label, fontSize = 22.sp,
                    fontWeight = FontWeight.Bold)
                Text(t["version"] + " 4.2.0", color = p.label2, fontSize = 15.sp)
            }
            Spacer(Modifier.height(24.dp))
            SettingsGroup {
                SettingsRow(Icons.Filled.Description, t["terms"]) { showLegal = "terms" }
                SettingsDivider()
                SettingsRow(Icons.Filled.PrivacyTip, t["privacy"]) { showLegal = "privacy" }
                SettingsDivider()
                SettingsRow(Icons.Filled.Language, "mj-music-zeta.vercel.app") {
                    ctx.startActivity(Intent(Intent.ACTION_VIEW,
                        Uri.parse("https://mj-music-zeta.vercel.app")))
                }
                SettingsDivider()
                SettingsRow(Icons.Filled.Mail, Supabase.SUPPORT_EMAIL) {
                    ctx.startActivity(Intent(Intent.ACTION_SENDTO,
                        Uri.parse("mailto:" + Supabase.SUPPORT_EMAIL)))
                }
            }
        }
    }
    if (showLegal.isNotEmpty()) {
        AlertDialog(
            onDismissRequest = { showLegal = "" },
            title = { Text(if (showLegal == "terms") t["terms"] else t["privacy"]) },
            text = {
                LazyColumn(Modifier.heightIn(max = 420.dp)) {
                    item {
                        Text(if (showLegal == "terms") TERMS_TEXT else PRIVACY_TEXT,
                            color = p.label2, fontSize = 14.sp, lineHeight = 20.sp)
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { showLegal = "" }) { Text(t["done"], color = Accent) }
            },
            containerColor = p.elevated,
        )
    }
}

private const val TERMS_TEXT = """MJ Music is a personal music player. Songs stream in full from public music catalogues; MJ Music does not host audio files.

Your account stores only your profile, playlists, favorites and listening history so they can sync across devices. Downloads and local files stay on your device.

Do not use MJ Music to infringe copyright, abuse the service, or access other users' accounts. Accounts used for suspicious activity may be banned; contact support to appeal.

The service is provided as-is, without warranty. Catalogue availability depends on third-party sources and may change."""

private const val PRIVACY_TEXT = """What MJ Music stores: your full name, email, the country you chose at signup and profile photo choice, plus your playlists, favorites and history when you sign in. For account security and moderation it also records your device model, operating system, the country your IP address is in (never the IP address itself) and when you last used the app; only an admin can see device records. This data lives in the MJ Music database with row-level security — only you (and an admin for moderation) can read it.

Searching and playing sends your search text and the track you play to the music sources that answer the request. Streaming contacts the source hosting the stream, which sees your IP address like any website.

MJ Music does not sell personal data and does not use advertising trackers. You can export your library at any time and request account deletion from Settings."""

/** "android-native" -> "Android app", "web" -> "Web", … (raw otherwise). */
private fun platformLabel(platform: String): String = when (platform.trim().lowercase()) {
    "android-native" -> "Android app"
    "android" -> "Android"
    "web", "pwa" -> "Web"
    "ios" -> "iOS"
    "desktop" -> "Desktop"
    else -> platform.trim()
}

/** ISO timestamp -> "30 Dec 2026, 12:04 · 5 min ago" in local time. */
private fun formatSeen(iso: String): String {
    val instant = runCatching { java.time.Instant.parse(iso) }.getOrNull()
        ?: runCatching { java.time.OffsetDateTime.parse(iso).toInstant() }.getOrNull()
        ?: return iso
    val zone = java.time.ZoneId.systemDefault()
    val absolute = java.time.format.DateTimeFormatter
        .ofPattern("d MMM yyyy, HH:mm", java.util.Locale.ENGLISH)
        .withZone(zone).format(instant)
    val mins = java.time.Duration.between(instant, java.time.Instant.now()).toMinutes()
    val relative = when {
        mins < 1 -> "just now"
        mins < 60 -> "$mins min ago"
        mins < 60 * 24 -> "${mins / 60} h ago"
        mins < 60 * 24 * 30 -> "${mins / (60 * 24)} d ago"
        else -> ""
    }
    return if (relative.isEmpty()) absolute else "$absolute · $relative"
}

@Composable
private fun AdminDetailLine(label: String, value: String) {
    val p = LocalPalette.current
    Row(Modifier.fillMaxWidth().padding(top = 3.dp)) {
        Text(label, color = p.label3, fontSize = 13.sp,
            modifier = Modifier.width(118.dp))
        Text(value, color = p.label2, fontSize = 13.sp,
            modifier = Modifier.weight(1f))
    }
}

@Composable
fun AdminScreen(app: AppState) {
    val p = LocalPalette.current
    val t = LocalStrings.current
    val scope = rememberCoroutineScope()
    var users by remember { mutableStateOf<List<Supabase.AdminUser>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var announcement by remember { mutableStateOf(app.announcement) }
    var error by remember { mutableStateOf("") }
    fun reload() {
        loading = true; error = ""
        scope.launch {
            runCatching { users = Supabase.adminUsers() }
                .onFailure { error = it.message ?: "failed" }
            loading = false
        }
    }
    LaunchedEffect(Unit) { reload() }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 170.dp)) {
        item {
            SettingsHeader(app, t["admin"])
            Text(t["announcement"], color = p.label2, fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.padding(start = 36.dp, bottom = 8.dp))
            OutlinedTextField(
                value = announcement, onValueChange = { announcement = it },
                minLines = 2,
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = Accent, unfocusedBorderColor = Color.Transparent,
                    focusedContainerColor = p.grouped, unfocusedContainerColor = p.grouped,
                    focusedTextColor = p.label, unfocusedTextColor = p.label),
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp))
            Spacer(Modifier.height(10.dp))
            Button(onClick = {
                scope.launch {
                    runCatching { Supabase.adminSetAnnouncement(announcement.trim()) }
                        .onSuccess {
                            app.announcement = announcement.trim()
                            app.toast = t["done"] + " ✓"
                        }
                        .onFailure { app.toast = it.message ?: "failed" }
                }
            }, colors = ButtonDefaults.buttonColors(containerColor = Accent),
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp).height(48.dp)) {
                Text(t["announcement"], fontWeight = FontWeight.SemiBold)
            }
            Spacer(Modifier.height(24.dp))
            Row(Modifier.fillMaxWidth().padding(start = 36.dp, end = 20.dp, bottom = 8.dp),
                verticalAlignment = Alignment.CenterVertically) {
                Text(t["users"] + " (${users.size})", color = p.label2, fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                IconButton(onClick = { reload() }, modifier = Modifier.size(36.dp)) {
                    Icon(Icons.Filled.Refresh, t["retry"], tint = Accent,
                        modifier = Modifier.size(20.dp))
                }
            }
            if (loading) LoadingBox()
            if (error.isNotEmpty()) Text(error, color = Accent,
                modifier = Modifier.padding(horizontal = 20.dp))
        }
        items(users, key = { it.id }) { user ->
            Column(Modifier.padding(horizontal = 20.dp)) {
                Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp))
                    .background(p.grouped).padding(14.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.size(44.dp).clip(CircleShape)
                            .background(genreGradient(user.email.hashCode())),
                            contentAlignment = Alignment.Center) {
                            Text(user.name.take(1).uppercase()
                                .ifEmpty { user.email.take(1).uppercase() },
                                color = Color.White, fontWeight = FontWeight.Bold)
                        }
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text(user.name.ifEmpty { t["unknown"] }, color = p.label,
                                    fontWeight = FontWeight.SemiBold, maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.weight(1f, fill = false))
                                if (user.role == "admin") {
                                    Spacer(Modifier.width(6.dp))
                                    Box(Modifier.clip(RoundedCornerShape(999.dp))
                                        .background(Accent)
                                        .padding(horizontal = 7.dp, vertical = 1.dp)) {
                                        Text(t["admin"], color = Color.White, fontSize = 11.sp,
                                            fontWeight = FontWeight.Bold)
                                    }
                                }
                                if (user.banned) {
                                    Spacer(Modifier.width(6.dp))
                                    Text(t["banned"], color = Accent, fontSize = 12.sp,
                                        fontWeight = FontWeight.Bold)
                                }
                            }
                            Text(user.email, color = p.label2, fontSize = 13.sp, maxLines = 1,
                                overflow = TextOverflow.Ellipsis)
                        }
                        if (user.id != Supabase.userId) {
                            TextButton(onClick = {
                                scope.launch {
                                    runCatching {
                                        Supabase.adminSetBanned(user.id, !user.banned)
                                    }.onSuccess { reload() }
                                        .onFailure { app.toast = it.message ?: "failed" }
                                }
                            }) {
                                Text(if (user.banned) t["unban"] else t["ban"],
                                    color = Accent, fontWeight = FontWeight.SemiBold)
                            }
                        }
                    }
                    Spacer(Modifier.height(8.dp))
                    AdminDetailLine(t["chosenCountry"],
                        countryLabel(user.country).ifEmpty { "—" })
                    AdminDetailLine(t["ipCountry"],
                        countryLabel(user.ipCountry).ifEmpty { "—" })
                    AdminDetailLine(t["lastSeen"],
                        if (user.lastSeenAt.isEmpty()) t["never"]
                        else formatSeen(user.lastSeenAt) +
                            platformLabel(user.lastPlatform)
                                .let { if (it.isEmpty()) "" else " · $it" })
                    if (user.createdAt.isNotEmpty())
                        AdminDetailLine(t["joined"], formatSeen(user.createdAt))
                    if (user.devices.isNotEmpty()) {
                        Spacer(Modifier.height(8.dp))
                        Text(t["devices"] + " (${user.devices.size})",
                            color = p.label3, fontSize = 13.sp,
                            fontWeight = FontWeight.SemiBold)
                        user.devices.forEach { device ->
                            Row(Modifier.fillMaxWidth().padding(top = 6.dp),
                                verticalAlignment = Alignment.Top) {
                                Icon(
                                    when (device.deviceType) {
                                        "tablet" -> Icons.Filled.TabletAndroid
                                        "laptop" -> Icons.Filled.Laptop
                                        "desktop" -> Icons.Filled.Computer
                                        else -> Icons.Filled.PhoneAndroid
                                    },
                                    null, tint = p.label2,
                                    modifier = Modifier.size(18.dp).padding(top = 1.dp))
                                Spacer(Modifier.width(8.dp))
                                Column(Modifier.weight(1f)) {
                                    Text(
                                        listOf(device.model, device.os)
                                            .filter { it.isNotEmpty() }
                                            .joinToString(" · ")
                                            .ifEmpty { t["device"] },
                                        color = p.label, fontSize = 13.sp)
                                    val sub = listOf(
                                        platformLabel(device.platform)
                                            .ifEmpty { device.browser },
                                        countryLabel(device.ipCountry),
                                        if (device.lastSeenAt.isEmpty()) ""
                                        else formatSeen(device.lastSeenAt),
                                    ).filter { it.isNotEmpty() }.joinToString(" · ")
                                    if (sub.isNotEmpty())
                                        Text(sub, color = p.label2, fontSize = 12.sp)
                                }
                            }
                        }
                    }
                }
                Spacer(Modifier.height(10.dp))
            }
        }
    }
}
