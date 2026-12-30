package app.mjmusic.nativeapp

import android.Manifest
import android.content.ComponentName
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import com.google.common.util.concurrent.MoreExecutors
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        appContextHolder = applicationContext
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
            != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
        }
        setContent { App() }
    }
}

@Composable
fun App() {
    val ctx = LocalContext.current
    val store = remember { Store(ctx) }
    val prefs = remember { Prefs(ctx) }
    val app = remember { AppState(store, prefs) }
    val scope = rememberCoroutineScope()

    DisposableEffect(Unit) {
        Supabase.restore(ctx)
        val token = SessionToken(ctx, ComponentName(ctx, PlaybackService::class.java))
        val future = MediaController.Builder(ctx, token).buildAsync()
        future.addListener({
            runCatching {
                val c = future.get()
                app.player.controller = c
                app.player.shuffle = c.shuffleModeEnabled
                app.player.repeat = when (c.repeatMode) {
                    Player.REPEAT_MODE_ALL -> 1
                    Player.REPEAT_MODE_ONE -> 2
                    else -> 0
                }
                c.addListener(object : Player.Listener {
                    override fun onIsPlayingChanged(isPlaying: Boolean) {
                        app.player.playing = isPlaying
                    }
                    override fun onMediaItemTransition(item: MediaItem?, reason: Int) {
                        app.player.index = c.currentMediaItemIndex
                        app.player.current?.let { store.addHistory(it); app.bump() }
                    }
                    override fun onPlaybackStateChanged(state: Int) {
                        if (c.duration > 0) app.player.durationMs = c.duration
                        if (state == Player.STATE_ENDED && prefs.autoplayRadio) {
                            val last = app.player.current
                            if (last != null && app.player.repeat == 0) {
                                scope.launch {
                                    val s = MusicApi.suggestions(last)
                                    if (s.isNotEmpty()) {
                                        app.player.addMany(s, app)
                                        c.seekToNextMediaItem(); c.play()
                                    }
                                }
                            }
                        }
                    }
                    override fun onPlayerError(error: androidx.media3.common.PlaybackException) {
                        // Skip a dead stream instead of stalling.
                        if (c.hasNextMediaItem()) {
                            c.seekToNextMediaItem(); c.prepare(); c.play()
                        } else {
                            app.toast = app.strings["error"]
                        }
                    }
                })
            }
        }, MoreExecutors.directExecutor())
        onDispose { MediaController.releaseFuture(future) }
    }

    LaunchedEffect(Unit) {
        app.announcement = Supabase.announcement()
        if (Supabase.signedIn) {
            val ok = Supabase.fetchProfile()
            if (!ok) {
                if (Supabase.refresh(ctx)) Supabase.fetchProfile()
            }
            // App open: device row + last use / platform / IP country.
            if (!Supabase.banned) Supabase.recordPresence(ctx)
            when {
                Supabase.banned -> app.gate = "banned"
                !prefs.onboarded -> app.gate = "onboarding"
                else -> {
                    app.gate = "main"
                    app.syncLibrary(scope)
                }
            }
        } else if (prefs.guest) {
            app.gate = if (prefs.onboarded) "main" else "onboarding"
        } else {
            app.gate = "auth"
        }
    }

    LaunchedEffect(app.player.controller) {
        while (true) {
            app.player.controller?.let {
                app.player.positionMs = it.currentPosition
                if (it.duration > 0) app.player.durationMs = it.duration
                app.player.playing = it.isPlaying
                if (it.currentMediaItemIndex != app.player.index &&
                    app.player.queue.isNotEmpty()) {
                    app.player.index = it.currentMediaItemIndex
                }
            }
            delay(400)
        }
    }
    LaunchedEffect(app.toast) {
        if (app.toast.isNotEmpty()) { delay(2600); app.toast = "" }
    }

    MJTheme(prefs) {
        val p = LocalPalette.current
        val rtl = app.lang == "ar"
        CompositionLocalProvider(
            LocalLayoutDirection provides
                if (rtl) LayoutDirection.Rtl else LayoutDirection.Ltr,
        ) {
            Box(Modifier.fillMaxSize().background(p.bg)) {
                when (app.gate) {
                    "loading" -> Box(Modifier.fillMaxSize(), Alignment.Center) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            MJLogo(88)
                            Spacer(Modifier.height(24.dp))
                            CircularProgressIndicator(color = Accent)
                        }
                    }
                    "auth" -> AuthScreen(app) {
                        app.gate = if (prefs.onboarded) "main" else "onboarding"
                    }
                    "onboarding" -> OnboardingScreen(app) { app.gate = "main" }
                    "banned" -> BannedScreen(app)
                    else -> MainShell(app)
                }
                if (app.toast.isNotEmpty() && app.gate == "main") {
                    Box(Modifier.fillMaxWidth().align(Alignment.BottomCenter)
                        .padding(bottom = 190.dp, start = 24.dp, end = 24.dp),
                        contentAlignment = Alignment.Center) {
                        Text(app.toast, color = Color.White, fontSize = 14.sp,
                            modifier = Modifier.clip(RoundedCornerShape(20.dp))
                                .background(Color(0xE62C2C2E))
                                .padding(horizontal = 16.dp, vertical = 10.dp))
                    }
                }
            }
            if (app.gate == "main") TrackMenuSheet(app)
        }
    }
}

@Composable
fun MainShell(app: AppState) {
    val p = LocalPalette.current
    BackHandler(enabled = app.showPlayer || app.stack.isNotEmpty() || app.tab == 4) {
        when {
            app.showPlayer -> app.showPlayer = false
            app.stack.isNotEmpty() -> app.pop()
            app.tab == 4 -> app.tab = 0
        }
    }
    Box(Modifier.fillMaxSize().background(p.bg)) {
        Column(Modifier.fillMaxSize().statusBarsPadding()) {
            Box(Modifier.weight(1f)) {
                val route = app.stack.lastOrNull()
                if (route != null) {
                    RouteScreen(app, route)
                } else {
                    when (app.tab) {
                        0 -> HomeScreen(app)
                        1 -> NewScreen(app)
                        2 -> RadioScreen(app)
                        3 -> LibraryScreen(app)
                        else -> SearchScreen(app)
                    }
                }
            }
        }
        // Floating glass dock + mini player (iOS 26 geometry)
        Column(
            Modifier.align(Alignment.BottomCenter).fillMaxWidth()
                .navigationBarsPadding().padding(bottom = 14.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            AnimatedVisibility(
                visible = app.player.current != null && !app.showPlayer,
                enter = slideInVertically { it } + fadeIn(),
                exit = slideOutVertically { it } + fadeOut(),
            ) {
                MiniPlayer(app)
            }
            Dock(app)
        }
        AnimatedVisibility(
            visible = app.showPlayer && app.player.current != null,
            enter = slideInVertically { it } + fadeIn(),
            exit = slideOutVertically { it } + fadeOut(),
        ) {
            PlayerScreen(app)
        }
    }
}

@Composable
fun Dock(app: AppState) {
    val p = LocalPalette.current
    val t = LocalStrings.current
    val tabs = listOf(
        Triple(Icons.Filled.Home, t.home, 0),
        Triple(Icons.Filled.NewReleases, t.newTab, 1),
        Triple(Icons.Filled.Radio, t.radio, 2),
        Triple(Icons.Filled.LibraryMusic, t.library, 3),
    )
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 21.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(
            Modifier.weight(1f).height(62.dp).glass(999).padding(4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            tabs.forEach { (icon, label, i) ->
                val selected = app.tab == i && app.stack.isEmpty()
                Column(
                    Modifier.weight(1f).fillMaxHeight()
                        .clip(RoundedCornerShape(999.dp))
                        .background(if (selected) p.lens else Color.Transparent)
                        .clickable {
                            app.stack.clear()
                            app.tab = i
                        },
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center,
                ) {
                    Icon(icon, label,
                        tint = if (selected) Accent else p.tabInactive,
                        modifier = Modifier.size(24.dp))
                    Text(label,
                        color = if (selected) Accent else p.tabInactive,
                        fontSize = 10.sp, lineHeight = 12.sp,
                        fontWeight = FontWeight.Medium, maxLines = 1)
                }
            }
        }
        val searchSelected = app.tab == 4 && app.stack.isEmpty()
        Box(
            Modifier.size(62.dp).glass(999)
                .clickable {
                    app.stack.clear()
                    app.tab = 4
                },
            contentAlignment = Alignment.Center,
        ) {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Icon(Icons.Filled.Search, t.search,
                    tint = if (searchSelected) Accent else p.tabInactive,
                    modifier = Modifier.size(24.dp))
                Text(t.search,
                    color = if (searchSelected) Accent else p.tabInactive,
                    fontSize = 10.sp, lineHeight = 12.sp,
                    fontWeight = FontWeight.Medium, maxLines = 1)
            }
        }
    }
}

@Composable
fun RouteScreen(app: AppState, route: Route) {
    when (route) {
        is Route.Artist -> ArtistScreen(app, route.id, route.name)
        is Route.Album -> AlbumScreen(app, route.id, route.name, route.artist, route.artwork)
        is Route.PlaylistDetail -> PlaylistDetailScreen(app, route.name)
        is Route.CollabDetail -> CollabDetailScreen(
            app, route.id, route.name, route.code, route.owner)
        is Route.TrackListPage -> TrackListPageContent(app, route.title, route.tracks)
        is Route.GenrePage -> GenrePageScreen(app, route.title, route.query)
        Route.Notifications -> NotificationsScreen(app)
        Route.SettingsRoot -> SettingsRootScreen(app)
        is Route.SettingsPage -> when (route.page) {
            "account" -> AccountSettingsScreen(app)
            "appearance" -> AppearanceScreen(app)
            "language" -> LanguageScreen(app)
            "notifications" -> NotificationsSettingsScreen(app)
            "playback" -> PlaybackSettingsScreen(app)
            "lyrics" -> LyricsSettingsScreen(app)
            "storage" -> StorageSettingsScreen(app)
            "backup" -> BackupSettingsScreen(app)
            "about" -> AboutScreen(app)
            "admin" -> AdminScreen(app)
            "library-playlists" -> PlaylistsScreen(app)
            "library-downloads" -> DownloadsScreen(app)
            "library-local" -> LocalFilesScreen(app)
            "library-history" -> HistoryScreen(app)
            "library-collab" -> CollabScreen(app)
            "library-import" -> ImportScreen(app)
            else -> SettingsRootScreen(app)
        }
    }
}
