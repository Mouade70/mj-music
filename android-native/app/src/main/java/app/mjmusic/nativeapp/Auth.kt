package app.mjmusic.nativeapp

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch

@Composable
fun AuthField(value: String, onChange: (String) -> Unit, label: String,
              password: Boolean = false, keyboardType: KeyboardType = KeyboardType.Text) {
    val p = LocalPalette.current
    var visible by remember { mutableStateOf(false) }
    OutlinedTextField(
        value = value, onValueChange = onChange,
        placeholder = { Text(label, color = p.label2) },
        singleLine = true,
        visualTransformation = if (password && !visible)
            PasswordVisualTransformation() else VisualTransformation.None,
        keyboardOptions = KeyboardOptions(keyboardType = keyboardType),
        trailingIcon = if (password) {
            {
                IconButton(onClick = { visible = !visible }) {
                    Icon(if (visible) Icons.Filled.VisibilityOff else Icons.Filled.Visibility,
                        null, tint = p.label2)
                }
            }
        } else null,
        colors = OutlinedTextFieldDefaults.colors(
            focusedBorderColor = Accent, unfocusedBorderColor = Color.Transparent,
            focusedContainerColor = p.grouped, unfocusedContainerColor = p.grouped,
            focusedTextColor = p.label, unfocusedTextColor = p.label,
            cursorColor = Accent),
        shape = RoundedCornerShape(14.dp),
        modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp),
    )
}

@Composable
fun MJLogo(size: Int = 88) {
    Box(Modifier.size(size.dp).clip(RoundedCornerShape((size / 4).dp))
        .background(genreGradient(0)), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Icon(Icons.Filled.GraphicEq, null, tint = Color.White,
                modifier = Modifier.size((size / 2.6).dp))
            Text("MJ", color = Color.White, fontWeight = FontWeight.ExtraBold,
                fontSize = (size / 4.4).sp)
        }
    }
}

/** Auth gate: first screen. Sign in / create account, code only after signup. */
@Composable
fun AuthScreen(app: AppState, onDone: () -> Unit) {
    val p = LocalPalette.current
    val t = LocalStrings.current
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var mode by remember { mutableIntStateOf(0) } // 0 sign in 1 create 2 code 3 forgot
    var name by remember { mutableStateOf("") }
    // No default: the country must be chosen explicitly at signup.
    var country by remember { mutableStateOf("") }
    var showCountries by remember { mutableStateOf(false) }
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var status by remember { mutableStateOf("") }
    var isError by remember { mutableStateOf(false) }

    fun afterAuth() {
        scope.launch {
            Supabase.fetchProfile()
            if (Supabase.banned) { app.gate = "banned"; return@launch }
            // Signup/code path: make sure the mandatory full name and
            // chosen country landed on the profile row.
            val fullName = name.trim().replace(Regex("\\s+"), " ")
            if (fullName.split(" ").size >= 2 && country.isNotEmpty() &&
                (Supabase.name != fullName || Supabase.country != country)) {
                Supabase.updateProfile(fullName, country)
            }
            app.prefs.updateGuest(false)
            if (Supabase.name.isNotEmpty()) app.prefs.updateDisplayName(Supabase.name)
            if (Supabase.country.isNotEmpty()) app.prefs.updateCountry(Supabase.country)
            app.syncLibrary(scope)
            onDone()
        }
    }

    LazyColumn(
        Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding()
            .padding(horizontal = 28.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        contentPadding = PaddingValues(vertical = 40.dp),
    ) {
        item {
            MJLogo(92)
            Spacer(Modifier.height(20.dp))
            Text("MJ Music", color = p.label, fontSize = 32.sp,
                fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(28.dp))

            if (mode == 0 || mode == 1) {
                Row(
                    Modifier.fillMaxWidth().clip(RoundedCornerShape(999.dp))
                        .background(p.fill2).padding(4.dp),
                ) {
                    listOf(0 to t["signIn"], 1 to t["createAccount"]).forEach { (m, label) ->
                        Box(
                            Modifier.weight(1f).height(42.dp)
                                .clip(RoundedCornerShape(999.dp))
                                .background(if (mode == m) p.surface else Color.Transparent)
                                .clickable { mode = m; status = "" },
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(label,
                                color = if (mode == m) p.label else p.label2,
                                fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
                        }
                    }
                }
                Spacer(Modifier.height(22.dp))
            }

            when (mode) {
                2 -> {
                    Text(t["codeSent"] + " " + email, color = p.label2, fontSize = 15.sp,
                        textAlign = TextAlign.Center)
                    Spacer(Modifier.height(16.dp))
                    AuthField(code, { code = it.filter { c -> c.isDigit() }.take(8) },
                        "123456", keyboardType = KeyboardType.NumberPassword)
                }
                3 -> {
                    Text(t["forgot"], color = p.label, fontSize = 20.sp,
                        fontWeight = FontWeight.Bold)
                    Spacer(Modifier.height(16.dp))
                    AuthField(email, { email = it }, t["email"],
                        keyboardType = KeyboardType.Email)
                }
                else -> {
                    if (mode == 1) {
                        AuthField(name, { name = it }, t["fullName"])
                        Spacer(Modifier.height(12.dp))
                        Row(
                            Modifier.fillMaxWidth().heightIn(min = 56.dp)
                                .clip(RoundedCornerShape(14.dp))
                                .background(p.grouped)
                                .clickable { showCountries = true }
                                .padding(horizontal = 16.dp, vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            if (country.isEmpty()) {
                                Icon(Icons.Filled.Public, null, tint = p.label2)
                                Spacer(Modifier.width(12.dp))
                                Text(t["chooseCountry"], color = p.label2,
                                    fontSize = 17.sp, modifier = Modifier.weight(1f))
                            } else {
                                Text(flagEmoji(country), fontSize = 22.sp)
                                Spacer(Modifier.width(12.dp))
                                Text(countryName(country), color = p.label,
                                    fontSize = 17.sp, modifier = Modifier.weight(1f))
                            }
                            Icon(Icons.Filled.ExpandMore, null, tint = p.label3)
                        }
                        Spacer(Modifier.height(12.dp))
                    }
                    AuthField(email, { email = it }, t["email"],
                        keyboardType = KeyboardType.Email)
                    Spacer(Modifier.height(12.dp))
                    AuthField(password, { password = it }, t["password"], password = true)
                }
            }

            Spacer(Modifier.height(20.dp))
            Button(
                onClick = {
                    if (busy) return@Button
                    if (mode == 1) {
                        val fullName = name.trim().replace(Regex("\\s+"), " ")
                        when {
                            fullName.split(" ").size < 2 -> {
                                status = t["fullNameRequired"]; isError = true
                                return@Button
                            }
                            country.isEmpty() -> {
                                status = t["countryRequired"]; isError = true
                                return@Button
                            }
                        }
                    }
                    busy = true; status = ""; isError = false
                    scope.launch {
                        runCatching {
                            when (mode) {
                                0 -> { Supabase.signIn(ctx, email, password); afterAuth() }
                                1 -> {
                                    val r = Supabase.signUp(ctx, name, email, password, country)
                                    app.prefs.updateDisplayName(
                                        name.trim().replace(Regex("\\s+"), " "))
                                    app.prefs.updateCountry(country)
                                    if (r == "confirm") mode = 2 else afterAuth()
                                }
                                2 -> { Supabase.verifyCode(ctx, email, code); afterAuth() }
                                else -> {
                                    Supabase.forgotPassword(email)
                                    status = t["resetSent"]; mode = 0
                                }
                            }
                        }.onFailure {
                            status = it.message ?: "failed"; isError = true
                        }
                        busy = false
                    }
                },
                enabled = !busy,
                colors = ButtonDefaults.buttonColors(containerColor = Accent),
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth().height(54.dp),
            ) {
                if (busy) CircularProgressIndicator(color = Color.White,
                    modifier = Modifier.size(22.dp), strokeWidth = 2.5.dp)
                else Text(
                    when (mode) {
                        0 -> t["signIn"]; 1 -> t["createAccount"]
                        2 -> t["verifyCode"]; else -> t["sendReset"]
                    },
                    fontWeight = FontWeight.SemiBold, fontSize = 17.sp)
            }

            if (status.isNotEmpty()) {
                Spacer(Modifier.height(14.dp))
                Text(status, color = if (isError) Accent else p.label2,
                    fontSize = 14.sp, textAlign = TextAlign.Center)
            }

            Spacer(Modifier.height(18.dp))
            when (mode) {
                0 -> Text(t["forgot"], color = Accent, fontWeight = FontWeight.Medium,
                    modifier = Modifier.clickable { mode = 3; status = "" }.padding(8.dp))
                2 -> Row {
                    Text(t["retry"], color = Accent, fontWeight = FontWeight.Medium,
                        modifier = Modifier.clickable {
                            scope.launch { Supabase.resendCode(email) }
                            status = t["codeSent"] + " " + email; isError = false
                        }.padding(8.dp))
                    Spacer(Modifier.width(16.dp))
                    Text(t["cancel"], color = p.label2,
                        modifier = Modifier.clickable { mode = 1 }.padding(8.dp))
                }
                3 -> Text(t["cancel"], color = p.label2,
                    modifier = Modifier.clickable { mode = 0 }.padding(8.dp))
            }

            Spacer(Modifier.height(26.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                HorizontalDivider(color = p.separator, modifier = Modifier.weight(1f))
                Text("  " + t["all"] + "  ", color = p.label3, fontSize = 13.sp)
                HorizontalDivider(color = p.separator, modifier = Modifier.weight(1f))
            }
            Spacer(Modifier.height(18.dp))
            OutlinedButton(
                onClick = {
                    app.prefs.updateGuest(true)
                    onDone()
                },
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth().height(54.dp),
            ) {
                Icon(Icons.Filled.PersonOutline, null, tint = p.label)
                Spacer(Modifier.width(8.dp))
                Text(t["guest"], color = p.label, fontWeight = FontWeight.SemiBold,
                    fontSize = 16.sp)
            }
        }
    }
    if (showCountries) {
        CountryPicker(country, onPick = { country = it; showCountries = false },
            onDismiss = { showCountries = false })
    }
}

@Composable
fun OnboardingScreen(app: AppState, onDone: () -> Unit) {
    val p = LocalPalette.current
    val t = LocalStrings.current
    val scope = rememberCoroutineScope()
    var name by remember { mutableStateOf(Supabase.name.ifEmpty { app.prefs.displayName }) }
    var country by remember {
        mutableStateOf(Supabase.country.ifEmpty { app.prefs.country })
    }
    var lang by remember { mutableStateOf(app.lang) }
    var showCountries by remember { mutableStateOf(false) }
    var status by remember { mutableStateOf("") }

    LazyColumn(
        Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding()
            .padding(horizontal = 28.dp),
        contentPadding = PaddingValues(vertical = 40.dp),
    ) {
        item {
            MJLogo(76)
            Spacer(Modifier.height(18.dp))
            Text(t["welcome"], color = p.label, fontSize = 28.sp,
                fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(28.dp))
            Text(t["fullName"], color = p.label2, fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold)
            Spacer(Modifier.height(8.dp))
            AuthField(name, { name = it }, t["fullName"])
            Spacer(Modifier.height(20.dp))
            Text(t["country"], color = p.label2, fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold)
            Spacer(Modifier.height(8.dp))
            Row(
                Modifier.fillMaxWidth().height(56.dp).clip(RoundedCornerShape(14.dp))
                    .background(p.grouped).clickable { showCountries = true }
                    .padding(horizontal = 16.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(flagEmoji(country), fontSize = 22.sp)
                Spacer(Modifier.width(12.dp))
                Text(countryName(country), color = p.label, fontSize = 17.sp,
                    modifier = Modifier.weight(1f))
                Icon(Icons.Filled.ExpandMore, null, tint = p.label3)
            }
            Spacer(Modifier.height(20.dp))
            Text(t["language"], color = p.label2, fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold)
            Spacer(Modifier.height(8.dp))
            SettingsGroup {
                LANGUAGES.forEachIndexed { i, l ->
                    if (i > 0) SettingsDivider(16)
                    Row(Modifier.fillMaxWidth().heightIn(min = 50.dp)
                        .clickable {
                            lang = l.code
                            app.prefs.updateLang(l.code)
                        }
                        .padding(horizontal = 16.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically) {
                        Text(l.native, color = p.label, fontSize = 17.sp,
                            modifier = Modifier.weight(1f))
                        if (lang == l.code) Icon(Icons.Filled.Check, null, tint = Accent)
                    }
                }
            }
            Spacer(Modifier.height(28.dp))
            Button(
                onClick = {
                    val fullName = name.trim().replace(Regex("\\s+"), " ")
                    // Signed-in accounts must carry a full name + country;
                    // guests may skip the name.
                    if (Supabase.signedIn && fullName.split(" ").size < 2) {
                        status = t["fullNameRequired"]; return@Button
                    }
                    if (country.isEmpty()) {
                        status = t["countryRequired"]; return@Button
                    }
                    status = ""
                    app.prefs.updateDisplayName(fullName)
                    app.prefs.updateCountry(country)
                    app.prefs.updateLang(lang)
                    app.prefs.updateOnboarded(true)
                    scope.launch {
                        if (Supabase.signedIn)
                            Supabase.updateProfile(fullName, country)
                    }
                    onDone()
                },
                colors = ButtonDefaults.buttonColors(containerColor = Accent),
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth().height(54.dp),
            ) {
                Text(t["continue"], fontWeight = FontWeight.SemiBold, fontSize = 17.sp)
            }
            if (status.isNotEmpty()) {
                Spacer(Modifier.height(14.dp))
                Text(status, color = Accent, fontSize = 14.sp,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.fillMaxWidth())
            }
        }
    }
    if (showCountries) {
        CountryPicker(country, onPick = { country = it; showCountries = false },
            onDismiss = { showCountries = false })
    }
}

@Composable
fun BannedScreen(app: AppState) {
    val p = LocalPalette.current
    val t = LocalStrings.current
    val ctx = LocalContext.current
    Column(
        Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding()
            .padding(horizontal = 32.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Box(Modifier.size(88.dp).clip(CircleShape).background(Accent.copy(alpha = 0.14f)),
            contentAlignment = Alignment.Center) {
            Icon(Icons.Filled.Block, null, tint = Accent, modifier = Modifier.size(44.dp))
        }
        Spacer(Modifier.height(22.dp))
        Text(t["bannedTitle"], color = p.label, fontSize = 28.sp,
            fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
        Spacer(Modifier.height(10.dp))
        Text(t["bannedBody"], color = p.label2, fontSize = 16.sp,
            textAlign = TextAlign.Center, lineHeight = 22.sp)
        if (Supabase.email.isNotEmpty()) {
            Spacer(Modifier.height(8.dp))
            Text(Supabase.email, color = p.label2, fontSize = 14.sp)
        }
        Spacer(Modifier.height(28.dp))
        Button(
            onClick = {
                val intent = Intent(Intent.ACTION_SENDTO,
                    Uri.parse("mailto:" + Supabase.SUPPORT_EMAIL +
                        "?subject=" + Uri.encode("MJ Music ban appeal")))
                runCatching { ctx.startActivity(intent) }
            },
            colors = ButtonDefaults.buttonColors(containerColor = Accent),
            shape = RoundedCornerShape(14.dp),
            modifier = Modifier.fillMaxWidth().height(54.dp),
        ) {
            Icon(Icons.Filled.Mail, null)
            Spacer(Modifier.width(8.dp))
            Text(t["contactSupport"], fontWeight = FontWeight.SemiBold, fontSize = 16.sp)
        }
        Spacer(Modifier.height(10.dp))
        Text(Supabase.SUPPORT_EMAIL, color = p.label2, fontSize = 14.sp)
        Spacer(Modifier.height(22.dp))
        Text(t["signOut"], color = Accent, fontWeight = FontWeight.SemiBold,
            modifier = Modifier.clickable {
                Supabase.signOut(ctx)
                app.prefs.updateGuest(false)
                app.gate = "auth"
            }.padding(10.dp))
    }
}
