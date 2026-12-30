package app.mjmusic.nativeapp

import android.Manifest
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.OpenableColumns
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.Player
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import com.google.common.util.concurrent.MoreExecutors
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.io.File

val Red = Color(0xFFFA2D48)
val Bg = Color(0xFF000000)
val Surface = Color(0xFF1C1C1E)
val Label2 = Color(0xB3FFFFFF)

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
            != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
        }
        setContent { App() }
    }
}

class PlayerState {
    var controller by mutableStateOf<MediaController?>(null)
    var queue by mutableStateOf<List<Track>>(emptyList())
    var index by mutableIntStateOf(-1)
    var playing by mutableStateOf(false)
    var positionMs by mutableLongStateOf(0)
    var durationMs by mutableLongStateOf(0)
    val current: Track? get() = queue.getOrNull(index)

    fun play(tracks: List<Track>, start: Int, store: Store) {
        val c = controller ?: return
        queue = tracks; index = start
        val items = tracks.map { t ->
            MediaItem.Builder().setUri(t.stream).setMediaId(t.id)
                .setMediaMetadata(MediaMetadata.Builder().setTitle(t.title)
                    .setArtist(t.artist).setAlbumTitle(t.album)
                    .setArtworkUri(if (t.artwork.isNotEmpty()) Uri.parse(t.artwork) else null)
                    .build()).build()
        }
        c.setMediaItems(items, start, 0); c.prepare(); c.play()
        tracks.getOrNull(start)?.let { store.addHistory(it) }
    }
}

@Composable
fun ArtworkImg(url: String, size: Int, radius: Int = 8) {
    var bmp by remember(url) { mutableStateOf<android.graphics.Bitmap?>(null) }
    LaunchedEffect(url) { bmp = Artwork.load(url) }
    Box(Modifier.size(size.dp).clip(RoundedCornerShape(radius.dp))
        .background(Brush.linearGradient(listOf(Red, Color(0xFF3A0A12)))),
        contentAlignment = Alignment.Center) {
        val b = bmp
        if (b != null) Image(b.asImageBitmap(), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        else Icon(Icons.Filled.MusicNote, null, tint = Color.White.copy(alpha = 0.8f))
    }
}

@Composable
fun TrackRow(t: Track, store: Store, onPlay: () -> Unit, onMenu: (Track) -> Unit) {
    Row(Modifier.fillMaxWidth().clickable { onPlay() }.padding(horizontal = 20.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically) {
        ArtworkImg(t.artwork, 48)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(t.title, color = Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis, fontSize = 16.sp)
            Text(t.artist, color = Label2, maxLines = 1, overflow = TextOverflow.Ellipsis, fontSize = 14.sp)
        }
        IconButton(onClick = { onMenu(t) }) {
            Icon(Icons.Filled.MoreVert, "options", tint = Label2)
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun App() {
    val ctx = LocalContext.current
    val store = remember { Store(ctx) }
    val player = remember { PlayerState() }
    val scope = rememberCoroutineScope()
    var tab by remember { mutableIntStateOf(0) }
    var showPlayer by remember { mutableStateOf(false) }
    var menuTrack by remember { mutableStateOf<Track?>(null) }
    var toast by remember { mutableStateOf("") }
    var refresh by remember { mutableIntStateOf(0) }

    DisposableEffect(Unit) {
        Supabase.restore(ctx)
        val token = SessionToken(ctx, ComponentName(ctx, PlaybackService::class.java))
        val future = MediaController.Builder(ctx, token).buildAsync()
        future.addListener({
            val c = future.get(); player.controller = c
            c.addListener(object : Player.Listener {
                override fun onIsPlayingChanged(isPlaying: Boolean) { player.playing = isPlaying }
                override fun onMediaItemTransition(item: MediaItem?, reason: Int) {
                    player.index = c.currentMediaItemIndex
                    player.current?.let { store.addHistory(it) }
                }
                override fun onPlaybackStateChanged(state: Int) {
                    player.durationMs = c.duration.coerceAtLeast(0)
                }
            })
        }, MoreExecutors.directExecutor())
        onDispose { MediaController.releaseFuture(future) }
    }
    LaunchedEffect(player.controller) {
        while (true) {
            player.controller?.let {
                player.positionMs = it.currentPosition
                if (it.duration > 0) player.durationMs = it.duration
                player.playing = it.isPlaying
            }
            delay(500)
        }
    }
    LaunchedEffect(toast) { if (toast.isNotEmpty()) { delay(2500); toast = "" } }

    MaterialTheme(colorScheme = darkColorScheme(
        primary = Red, background = Bg, surface = Surface, onBackground = Color.White,
        onSurface = Color.White, surfaceVariant = Surface)) {
        Box(Modifier.fillMaxSize().background(Bg)) {
            Column(Modifier.fillMaxSize()) {
                Box(Modifier.weight(1f)) {
                    when (tab) {
                        0 -> HomeScreen(store, player) { menuTrack = it }
                        1 -> SearchScreen(store, player) { menuTrack = it }
                        2 -> LibraryScreen(store, player, refresh, { menuTrack = it },
                            { toast = it; refresh++ })
                        else -> AccountScreen(store, { toast = it; refresh++ })
                    }
                }
                if (player.current != null && !showPlayer) {
                    MiniPlayer(player, store, onOpen = { showPlayer = true })
                }
                NavigationBar(containerColor = Color(0xF21C1C1E)) {
                    val items = listOf(
                        Triple(Icons.Filled.Home, "Home", 0),
                        Triple(Icons.Filled.Search, "Search", 1),
                        Triple(Icons.Filled.LibraryMusic, "Library", 2),
                        Triple(Icons.Filled.Person, "Account", 3),
                    )
                    items.forEach { (icon, label, i) ->
                        NavigationBarItem(selected = tab == i, onClick = { tab = i },
                            icon = { Icon(icon, label) }, label = { Text(label) },
                            colors = NavigationBarItemDefaults.colors(
                                selectedIconColor = Red, selectedTextColor = Red,
                                indicatorColor = Color.Transparent, unselectedIconColor = Label2,
                                unselectedTextColor = Label2))
                    }
                }
            }
            if (showPlayer && player.current != null) {
                PlayerScreen(player, store, onClose = { showPlayer = false },
                    onToast = { toast = it })
            }
            if (toast.isNotEmpty()) {
                Box(Modifier.fillMaxWidth().align(Alignment.BottomCenter).padding(bottom = 140.dp),
                    contentAlignment = Alignment.Center) {
                    Text(toast, color = Color.White, fontSize = 14.sp,
                        modifier = Modifier.clip(RoundedCornerShape(20.dp))
                            .background(Color(0xE62C2C2E)).padding(horizontal = 16.dp, vertical = 10.dp))
                }
            }
        }
        menuTrack?.let { t ->
            TrackMenu(t, store, player,
                onClose = { menuTrack = null },
                onToast = { toast = it; refresh++ })
        }
    }
}

@Composable
fun MiniPlayer(player: PlayerState, store: Store, onOpen: () -> Unit) {
    val t = player.current ?: return
    Column(Modifier.padding(horizontal = 12.dp, vertical = 6.dp)
        .clip(RoundedCornerShape(16.dp)).background(Color(0xF22C2C2E))) {
        Row(Modifier.fillMaxWidth().clickable { onOpen() }.padding(8.dp),
            verticalAlignment = Alignment.CenterVertically) {
            ArtworkImg(t.artwork, 44)
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f)) {
                Text(t.title, color = Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(t.artist, color = Label2, maxLines = 1, overflow = TextOverflow.Ellipsis, fontSize = 13.sp)
            }
            IconButton(onClick = {
                val c = player.controller ?: return@IconButton
                if (c.isPlaying) c.pause() else c.play()
            }) {
                Icon(if (player.playing) Icons.Filled.Pause else Icons.Filled.PlayArrow,
                    "play/pause", tint = Color.White, modifier = Modifier.size(32.dp))
            }
            IconButton(onClick = { player.controller?.seekToNextMediaItem() }) {
                Icon(Icons.Filled.SkipNext, "next", tint = Color.White, modifier = Modifier.size(32.dp))
            }
        }
        val frac = if (player.durationMs > 0)
            (player.positionMs.toFloat() / player.durationMs).coerceIn(0f, 1f) else 0f
        LinearProgressIndicator(progress = { frac }, color = Red,
            trackColor = Color.White.copy(alpha = 0.15f),
            modifier = Modifier.fillMaxWidth().height(2.dp))
    }
}

@Composable
fun HomeScreen(store: Store, player: PlayerState, onMenu: (Track) -> Unit) {
    var trending by remember { mutableStateOf<List<Track>>(emptyList()) }
    var arabic by remember { mutableStateOf<List<Track>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf("") }
    var announcement by remember { mutableStateOf("") }
    LaunchedEffect(Unit) {
        announcement = Supabase.announcement()
        runCatching {
            trending = MusicApi.search("top hits 2026", 20)
            arabic = MusicApi.search("Amr Diab", 15)
        }.onFailure { error = it.message ?: "network error" }
        loading = false
    }
    LazyColumn(Modifier.fillMaxSize()) {
        item {
            Column(Modifier.padding(20.dp)) {
                Text("MJ Music", fontSize = 34.sp, fontWeight = FontWeight.Bold, color = Color.White)
                Text(if (Supabase.name.isNotEmpty()) "Hello, ${Supabase.name}" else "Full songs only",
                    color = Label2, fontSize = 15.sp)
                if (announcement.isNotEmpty()) {
                    Spacer(Modifier.height(10.dp))
                    Text(announcement, color = Color.White, fontSize = 14.sp,
                        modifier = Modifier.clip(RoundedCornerShape(12.dp)).background(Surface)
                            .padding(12.dp))
                }
            }
        }
        if (loading) item { Box(Modifier.fillMaxWidth().padding(40.dp), Alignment.Center) {
            CircularProgressIndicator(color = Red) } }
        if (error.isNotEmpty()) item {
            Text("Could not load: $error", color = Label2, modifier = Modifier.padding(20.dp)) }
        if (store.history.isNotEmpty()) {
            item { SectionTitle("Recently played") }
            items(store.history.take(10)) { t ->
                TrackRow(t, store, { player.play(store.history, store.history.indexOf(t), store) }, onMenu)
            }
        }
        if (trending.isNotEmpty()) {
            item { SectionTitle("Trending now") }
            item {
                LazyRow(contentPadding = PaddingValues(horizontal = 20.dp),
                    horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    items(trending.take(10)) { t ->
                        Column(Modifier.width(150.dp).clickable {
                            player.play(trending, trending.indexOf(t), store) }) {
                            ArtworkImg(t.artwork, 150, 12)
                            Spacer(Modifier.height(6.dp))
                            Text(t.title, color = Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(t.artist, color = Label2, maxLines = 1, overflow = TextOverflow.Ellipsis, fontSize = 13.sp)
                        }
                    }
                }
            }
            items(trending.drop(10)) { t ->
                TrackRow(t, store, { player.play(trending, trending.indexOf(t), store) }, onMenu)
            }
        }
        if (arabic.isNotEmpty()) {
            item { SectionTitle("Arabic picks") }
            items(arabic) { t ->
                TrackRow(t, store, { player.play(arabic, arabic.indexOf(t), store) }, onMenu)
            }
        }
        item { Spacer(Modifier.height(24.dp)) }
    }
}

@Composable
fun SectionTitle(s: String) {
    Text(s, fontSize = 22.sp, fontWeight = FontWeight.Bold, color = Color.White,
        modifier = Modifier.padding(start = 20.dp, top = 22.dp, bottom = 8.dp))
}

@Composable
fun SearchScreen(store: Store, player: PlayerState, onMenu: (Track) -> Unit) {
    var query by remember { mutableStateOf("") }
    var results by remember { mutableStateOf<List<Track>>(emptyList()) }
    var loading by remember { mutableStateOf(false) }
    var searched by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    fun run() {
        if (query.isBlank()) return
        loading = true; error = ""; searched = true
        scope.launch {
            runCatching { results = MusicApi.search(query) }
                .onFailure { error = it.message ?: "search failed"; results = emptyList() }
            loading = false
        }
    }
    Column(Modifier.fillMaxSize().padding(top = 16.dp)) {
        Text("Search", fontSize = 34.sp, fontWeight = FontWeight.Bold, color = Color.White,
            modifier = Modifier.padding(horizontal = 20.dp))
        Spacer(Modifier.height(12.dp))
        OutlinedTextField(value = query, onValueChange = { query = it },
            placeholder = { Text("Songs, artists…", color = Label2) },
            leadingIcon = { Icon(Icons.Filled.Search, null, tint = Label2) },
            singleLine = true,
            keyboardActions = androidx.compose.foundation.text.KeyboardActions(onSearch = { run() }),
            keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(
                imeAction = androidx.compose.ui.text.input.ImeAction.Search),
            colors = OutlinedTextFieldDefaults.colors(
                focusedBorderColor = Red, unfocusedBorderColor = Color.Transparent,
                focusedContainerColor = Surface, unfocusedContainerColor = Surface,
                focusedTextColor = Color.White, unfocusedTextColor = Color.White),
            shape = RoundedCornerShape(12.dp),
            modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp))
        Spacer(Modifier.height(8.dp))
        when {
            loading -> Box(Modifier.fillMaxWidth().padding(40.dp), Alignment.Center) {
                CircularProgressIndicator(color = Red) }
            error.isNotEmpty() -> Column(Modifier.padding(20.dp)) {
                Text("Search failed: $error", color = Label2)
                Button(onClick = { run() }, colors = ButtonDefaults.buttonColors(containerColor = Red)) {
                    Text("Retry") }
            }
            searched && results.isEmpty() ->
                Text("No results for \"$query\"", color = Label2, modifier = Modifier.padding(20.dp))
            else -> LazyColumn {
                items(results) { t ->
                    TrackRow(t, store, { player.play(results, results.indexOf(t), store) }, onMenu)
                }
            }
        }
    }
}

@Composable
fun LibraryScreen(store: Store, player: PlayerState, refresh: Int,
                  onMenu: (Track) -> Unit, onToast: (String) -> Unit) {
    val ctx = LocalContext.current
    var section by remember { mutableIntStateOf(0) }
    var newName by remember { mutableStateOf("") }
    var openPlaylist by remember { mutableStateOf<Playlist?>(null) }
    val picker = rememberLauncherForActivityResult(
        ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        uris.forEach { uri ->
            runCatching {
                ctx.contentResolver.takePersistableUriPermission(
                    uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            var name = "Local file"
            ctx.contentResolver.query(uri, null, null, null, null)?.use { c ->
                if (c.moveToFirst()) {
                    val i = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (i >= 0) name = c.getString(i) ?: name
                }
            }
            val t = Track(id = "local:$uri", title = name.substringBeforeLast('.'),
                artist = "Local file", stream = uri.toString(), source = "local")
            if (store.localFiles.none { it.id == t.id }) store.localFiles.add(0, t)
        }
        store.save(); onToast("Added ${uris.size} local file(s)")
    }
    key(refresh) {
        Column(Modifier.fillMaxSize().padding(top = 16.dp)) {
            Text("Library", fontSize = 34.sp, fontWeight = FontWeight.Bold, color = Color.White,
                modifier = Modifier.padding(horizontal = 20.dp))
            Spacer(Modifier.height(10.dp))
            LazyRow(contentPadding = PaddingValues(horizontal = 20.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf("Favorites", "Playlists", "Downloads", "Local files", "History")
                    .forEachIndexed { i, label ->
                        item {
                            FilterChip(selected = section == i, onClick = { section = i; openPlaylist = null },
                                label = { Text(label) },
                                colors = FilterChipDefaults.filterChipColors(
                                    selectedContainerColor = Red, selectedLabelColor = Color.White,
                                    containerColor = Surface, labelColor = Label2))
                        }
                    }
            }
            Spacer(Modifier.height(8.dp))
            when (section) {
                0 -> TrackList(store.favorites, store, player, onMenu, "No favorites yet. Tap the heart on a song.")
                1 -> {
                    val p = openPlaylist
                    if (p != null) {
                        Row(Modifier.padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                            IconButton(onClick = { openPlaylist = null }) {
                                Icon(Icons.Filled.ArrowBack, "back", tint = Color.White) }
                            Text(p.name, fontSize = 20.sp, fontWeight = FontWeight.Bold, color = Color.White)
                            Spacer(Modifier.weight(1f))
                            if (p.tracks.isNotEmpty()) IconButton(onClick = {
                                player.play(p.tracks.toList(), 0, store) }) {
                                Icon(Icons.Filled.PlayArrow, "play all", tint = Red) }
                        }
                        TrackList(p.tracks, store, player, onMenu, "Empty playlist.")
                    } else {
                        Row(Modifier.padding(horizontal = 20.dp), verticalAlignment = Alignment.CenterVertically) {
                            OutlinedTextField(value = newName, onValueChange = { newName = it },
                                placeholder = { Text("New playlist name", color = Label2) }, singleLine = true,
                                colors = OutlinedTextFieldDefaults.colors(
                                    focusedBorderColor = Red, unfocusedBorderColor = Color.Transparent,
                                    focusedContainerColor = Surface, unfocusedContainerColor = Surface,
                                    focusedTextColor = Color.White, unfocusedTextColor = Color.White),
                                shape = RoundedCornerShape(12.dp), modifier = Modifier.weight(1f))
                            Spacer(Modifier.width(8.dp))
                            Button(onClick = {
                                store.createPlaylist(newName); newName = ""; onToast("Playlist created")
                            }, colors = ButtonDefaults.buttonColors(containerColor = Red)) { Text("Create") }
                        }
                        if (store.playlists.isEmpty())
                            Text("No playlists yet.", color = Label2, modifier = Modifier.padding(20.dp))
                        LazyColumn {
                            items(store.playlists) { pl ->
                                Row(Modifier.fillMaxWidth().clickable { openPlaylist = pl }
                                    .padding(horizontal = 20.dp, vertical = 10.dp),
                                    verticalAlignment = Alignment.CenterVertically) {
                                    ArtworkImg(pl.tracks.firstOrNull()?.artwork ?: "", 48)
                                    Spacer(Modifier.width(12.dp))
                                    Column(Modifier.weight(1f)) {
                                        Text(pl.name, color = Color.White)
                                        Text("${pl.tracks.size} songs", color = Label2, fontSize = 13.sp)
                                    }
                                    IconButton(onClick = {
                                        store.playlists.remove(pl); store.save(); onToast("Playlist deleted")
                                    }) { Icon(Icons.Filled.Delete, "delete", tint = Label2) }
                                }
                            }
                        }
                    }
                }
                2 -> TrackList(store.downloads, store, player, onMenu,
                    "No downloads. Use the song menu to download for offline.")
                3 -> Column {
                    Button(onClick = { picker.launch(arrayOf("audio/*")) },
                        colors = ButtonDefaults.buttonColors(containerColor = Red),
                        modifier = Modifier.padding(horizontal = 20.dp)) {
                        Icon(Icons.Filled.Add, null); Spacer(Modifier.width(6.dp)); Text("Add audio files") }
                    TrackList(store.localFiles, store, player, onMenu, "No local files yet.")
                }
                else -> TrackList(store.history, store, player, onMenu, "Nothing played yet.")
            }
        }
    }
}

@Composable
fun TrackList(tracks: List<Track>, store: Store, player: PlayerState,
              onMenu: (Track) -> Unit, emptyText: String) {
    if (tracks.isEmpty()) {
        Text(emptyText, color = Label2, modifier = Modifier.padding(20.dp)); return
    }
    LazyColumn {
        items(tracks) { t -> TrackRow(t, store, { player.play(tracks, tracks.indexOf(t), store) }, onMenu) }
    }
}

@Composable
fun AccountScreen(store: Store, onToast: (String) -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var name by remember { mutableStateOf("") }
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    var mode by remember { mutableIntStateOf(0) } // 0 sign in, 1 sign up, 2 code
    var busy by remember { mutableStateOf(false) }
    var status by remember { mutableStateOf("") }
    var tick by remember { mutableIntStateOf(0) }

    LaunchedEffect(Unit) {
        if (Supabase.signedIn) { Supabase.fetchProfile(); tick++ }
    }
    fun afterAuth() {
        scope.launch {
            Supabase.fetchProfile()
            if (Supabase.banned) { status = "This account is banned."; tick++; return@launch }
            val cloud = Supabase.pullLibrary()
            if (cloud != null) store.mergeCloud(cloud)
            runCatching {
                Supabase.pushLibrary(store.playlistsJson(), tracksToJson(store.favorites),
                    tracksToJson(store.history))
            }
            status = "Signed in and library synced."
            tick++
        }
    }
    LazyColumn(Modifier.fillMaxSize().padding(20.dp)) {
        item {
            Text("Account", fontSize = 34.sp, fontWeight = FontWeight.Bold, color = Color.White)
            Spacer(Modifier.height(16.dp))
            key(tick) {
                if (Supabase.signedIn) {
                    Column(Modifier.clip(RoundedCornerShape(16.dp)).background(Surface).padding(16.dp)) {
                        Text(Supabase.name.ifEmpty { "MJ Music user" }, color = Color.White,
                            fontSize = 18.sp, fontWeight = FontWeight.Bold)
                        Text(Supabase.email, color = Label2)
                        if (Supabase.role == "admin") Text("Admin", color = Red, fontWeight = FontWeight.Bold)
                        if (Supabase.banned) Text("Banned account", color = Red, fontWeight = FontWeight.Bold)
                    }
                    Spacer(Modifier.height(14.dp))
                    Button(onClick = {
                        busy = true
                        scope.launch {
                            runCatching {
                                val cloud = Supabase.pullLibrary()
                                if (cloud != null) store.mergeCloud(cloud)
                                Supabase.pushLibrary(store.playlistsJson(),
                                    tracksToJson(store.favorites), tracksToJson(store.history))
                                status = "Library synced with your account."
                            }.onFailure { status = "Sync failed: ${it.message}" }
                            busy = false; tick++
                        }
                    }, enabled = !busy, colors = ButtonDefaults.buttonColors(containerColor = Red),
                        modifier = Modifier.fillMaxWidth()) { Text("Sync library now") }
                    Spacer(Modifier.height(8.dp))
                    OutlinedButton(onClick = { Supabase.signOut(ctx); status = "Signed out."; tick++ },
                        modifier = Modifier.fillMaxWidth()) { Text("Sign out", color = Color.White) }
                } else {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        FilterChip(selected = mode == 0, onClick = { mode = 0 },
                            label = { Text("Sign in") },
                            colors = FilterChipDefaults.filterChipColors(
                                selectedContainerColor = Red, selectedLabelColor = Color.White,
                                containerColor = Surface, labelColor = Label2))
                        FilterChip(selected = mode == 1, onClick = { mode = 1 },
                            label = { Text("Create account") },
                            colors = FilterChipDefaults.filterChipColors(
                                selectedContainerColor = Red, selectedLabelColor = Color.White,
                                containerColor = Surface, labelColor = Label2))
                    }
                    Spacer(Modifier.height(12.dp))
                    if (mode == 1) {
                        AuthField(name, { name = it }, "Name")
                        Spacer(Modifier.height(10.dp))
                    }
                    if (mode == 2) {
                        Text("Enter the code sent to $email", color = Label2)
                        Spacer(Modifier.height(10.dp))
                        AuthField(code, { code = it }, "Email code")
                    } else {
                        AuthField(email, { email = it }, "Email")
                        Spacer(Modifier.height(10.dp))
                        AuthField(password, { password = it }, "Password", password = true)
                    }
                    Spacer(Modifier.height(14.dp))
                    Button(onClick = {
                        busy = true; status = ""
                        scope.launch {
                            runCatching {
                                when (mode) {
                                    0 -> { Supabase.signIn(ctx, email, password); afterAuth() }
                                    1 -> {
                                        val r = Supabase.signUp(ctx, name, email, password)
                                        if (r == "confirm") { mode = 2; status = "Code sent to your email." }
                                        else afterAuth()
                                    }
                                    else -> { Supabase.verifyCode(ctx, email, code); afterAuth() }
                                }
                            }.onFailure { status = it.message ?: "failed" }
                            busy = false; tick++
                        }
                    }, enabled = !busy, colors = ButtonDefaults.buttonColors(containerColor = Red),
                        modifier = Modifier.fillMaxWidth().height(52.dp)) {
                        Text(when (mode) { 0 -> "Sign in"; 1 -> "Create account"; else -> "Verify code" })
                    }
                }
            }
            if (status.isNotEmpty()) {
                Spacer(Modifier.height(12.dp)); Text(status, color = Label2)
            }
            Spacer(Modifier.height(24.dp))
            Text("Database", fontSize = 20.sp, fontWeight = FontWeight.Bold, color = Color.White)
            Spacer(Modifier.height(6.dp))
            Text("Your account, playlists, favorites and history sync to the MJ Music " +
                "Supabase database (tables: profiles, libraries). Downloads and local " +
                "files stay on this device. Row-level security means only you can read " +
                "or write your library; the app only holds the public key.",
                color = Label2, fontSize = 14.sp)
            Spacer(Modifier.height(16.dp))
            Text("MJ Music Native 4.0.0 — Kotlin + Jetpack Compose + Media3. No WebView.",
                color = Label2, fontSize = 13.sp)
        }
    }
}

@Composable
fun AuthField(value: String, onChange: (String) -> Unit, label: String, password: Boolean = false) {
    OutlinedTextField(value = value, onValueChange = onChange, label = { Text(label, color = Label2) },
        singleLine = true,
        visualTransformation = if (password)
            androidx.compose.ui.text.input.PasswordVisualTransformation()
            else androidx.compose.ui.text.input.VisualTransformation.None,
        colors = OutlinedTextFieldDefaults.colors(
            focusedBorderColor = Red, unfocusedBorderColor = Color.Transparent,
            focusedContainerColor = Surface, unfocusedContainerColor = Surface,
            focusedTextColor = Color.White, unfocusedTextColor = Color.White),
        shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth())
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TrackMenu(t: Track, store: Store, player: PlayerState,
              onClose: () -> Unit, onToast: (String) -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var showPlaylists by remember { mutableStateOf(false) }
    ModalBottomSheet(onDismissRequest = onClose, containerColor = Surface) {
        Column(Modifier.padding(bottom = 28.dp)) {
            Row(Modifier.padding(horizontal = 20.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically) {
                ArtworkImg(t.artwork, 48); Spacer(Modifier.width(12.dp))
                Column {
                    Text(t.title, color = Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(t.artist, color = Label2, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
            MenuItem(Icons.Filled.PlayArrow, "Play") {
                player.play(listOf(t), 0, store); onClose() }
            MenuItem(if (store.isFavorite(t)) Icons.Filled.Favorite else Icons.Filled.FavoriteBorder,
                if (store.isFavorite(t)) "Remove from favorites" else "Add to favorites") {
                val added = store.toggleFavorite(t)
                onToast(if (added) "Added to favorites" else "Removed from favorites"); onClose() }
            MenuItem(Icons.Filled.PlaylistAdd, "Add to playlist") { showPlaylists = !showPlaylists }
            if (showPlaylists) {
                if (store.playlists.isEmpty())
                    Text("No playlists — create one in Library.", color = Label2,
                        modifier = Modifier.padding(horizontal = 56.dp, vertical = 6.dp))
                store.playlists.forEach { p ->
                    MenuItem(Icons.Filled.QueueMusic, p.name) {
                        val added = store.addToPlaylist(p, t)
                        onToast(if (added) "Added to ${p.name}" else "Already in ${p.name}")
                        onClose() }
                }
            }
            if (t.source == "saavn") MenuItem(Icons.Filled.Download, "Download for offline") {
                onToast("Downloading…"); onClose()
                scope.launch {
                    runCatching {
                        val f = MusicApi.download(t, File(ctx.filesDir, "downloads")) {}
                        val local = t.copy(stream = f.absolutePath, source = "download")
                        store.downloads.removeAll { it.id == t.id }; store.downloads.add(0, local)
                        store.save(); onToast("Downloaded: ${t.title}")
                    }.onFailure { onToast("Download failed: ${it.message}") }
                }
            }
            MenuItem(Icons.Filled.Share, "Share") {
                val send = Intent(Intent.ACTION_SEND).setType("text/plain")
                    .putExtra(Intent.EXTRA_TEXT, "${t.title} — ${t.artist}\nhttps://mj-music-zeta.vercel.app")
                ctx.startActivity(Intent.createChooser(send, "Share song")); onClose() }
        }
    }
}

@Composable
fun MenuItem(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable { onClick() }.padding(horizontal = 20.dp, vertical = 14.dp),
        verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, null, tint = Color.White); Spacer(Modifier.width(16.dp))
        Text(label, color = Color.White, fontSize = 16.sp)
    }
}

@Composable
fun PlayerScreen(player: PlayerState, store: Store, onClose: () -> Unit, onToast: (String) -> Unit) {
    val t = player.current ?: return
    var showLyrics by remember { mutableStateOf(false) }
    var lyrics by remember(t.id) { mutableStateOf<List<MusicApi.LyricLine>>(emptyList()) }
    var lyricsLoading by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    var fav by remember(t.id) { mutableStateOf(store.isFavorite(t)) }
    var shuffle by remember { mutableStateOf(false) }
    var repeat by remember { mutableIntStateOf(0) }
    val listState = rememberLazyListState()
    val activeLine = lyrics.indexOfLast { it.timeMs <= player.positionMs + 300 }
    LaunchedEffect(activeLine, showLyrics) {
        if (showLyrics && activeLine >= 0) listState.animateScrollToItem(activeLine)
    }
    Column(Modifier.fillMaxSize().background(Bg).padding(horizontal = 24.dp)
        .statusBarsPadding().navigationBarsPadding()) {
        Row(Modifier.fillMaxWidth().padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onClose) {
                Icon(Icons.Filled.KeyboardArrowDown, "close", tint = Color.White, modifier = Modifier.size(32.dp)) }
            Spacer(Modifier.weight(1f))
            Text(t.album.ifEmpty { "MJ Music" }, color = Label2, maxLines = 1,
                overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(2f))
            Spacer(Modifier.weight(1f))
            IconButton(onClick = { fav = store.toggleFavorite(t) }) {
                Icon(if (fav) Icons.Filled.Favorite else Icons.Filled.FavoriteBorder,
                    "favorite", tint = if (fav) Red else Color.White) }
        }
        if (showLyrics) {
            Box(Modifier.weight(1f).fillMaxWidth()) {
                when {
                    lyricsLoading -> CircularProgressIndicator(color = Red,
                        modifier = Modifier.align(Alignment.Center))
                    lyrics.isEmpty() -> Text("No lyrics found for this song.", color = Label2,
                        modifier = Modifier.align(Alignment.Center))
                    else -> LazyColumn(state = listState, modifier = Modifier.fillMaxSize(),
                        contentPadding = PaddingValues(vertical = 120.dp)) {
                        items(lyrics.size) { i ->
                            val line = lyrics[i]
                            Text(line.text,
                                color = if (i == activeLine) Color.White else Color.White.copy(alpha = 0.35f),
                                fontSize = if (i == activeLine) 28.sp else 24.sp,
                                fontWeight = FontWeight.Bold,
                                modifier = Modifier.fillMaxWidth().clickable {
                                    player.controller?.seekTo(line.timeMs)
                                }.padding(vertical = 8.dp))
                        }
                    }
                }
            }
        } else {
            Spacer(Modifier.height(16.dp))
            Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                ArtworkImg(t.artwork, 320, 16)
            }
            Spacer(Modifier.weight(1f))
        }
        Text(t.title, color = Color.White, fontSize = 22.sp, fontWeight = FontWeight.Bold,
            maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(t.artist, color = Label2, fontSize = 17.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Spacer(Modifier.height(14.dp))
        val dur = player.durationMs.coerceAtLeast(1)
        Slider(value = player.positionMs.toFloat().coerceIn(0f, dur.toFloat()),
            onValueChange = { player.controller?.seekTo(it.toLong()) },
            valueRange = 0f..dur.toFloat(),
            colors = SliderDefaults.colors(thumbColor = Color.White, activeTrackColor = Color.White,
                inactiveTrackColor = Color.White.copy(alpha = 0.25f)))
        Row(Modifier.fillMaxWidth()) {
            Text(fmtTime(player.positionMs), color = Label2, fontSize = 12.sp)
            Spacer(Modifier.weight(1f))
            Text("-" + fmtTime((player.durationMs - player.positionMs).coerceAtLeast(0)),
                color = Label2, fontSize = 12.sp)
        }
        Spacer(Modifier.height(8.dp))
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center,
            verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = { player.controller?.seekToPreviousMediaItem() }) {
                Icon(Icons.Filled.SkipPrevious, "previous", tint = Color.White, modifier = Modifier.size(44.dp)) }
            Spacer(Modifier.width(24.dp))
            IconButton(onClick = {
                val c = player.controller ?: return@IconButton
                if (c.isPlaying) c.pause() else c.play()
            }, modifier = Modifier.size(76.dp)) {
                Icon(if (player.playing) Icons.Filled.PauseCircleFilled else Icons.Filled.PlayCircleFilled,
                    "play/pause", tint = Color.White, modifier = Modifier.size(76.dp)) }
            Spacer(Modifier.width(24.dp))
            IconButton(onClick = { player.controller?.seekToNextMediaItem() }) {
                Icon(Icons.Filled.SkipNext, "next", tint = Color.White, modifier = Modifier.size(44.dp)) }
        }
        Spacer(Modifier.height(10.dp))
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
            IconButton(onClick = {
                showLyrics = !showLyrics
                if (showLyrics && lyrics.isEmpty()) {
                    lyricsLoading = true
                    scope.launch { lyrics = MusicApi.lyrics(t); lyricsLoading = false }
                }
            }) { Icon(Icons.Filled.Lyrics, "lyrics", tint = if (showLyrics) Red else Label2) }
            IconButton(onClick = {
                shuffle = !shuffle; player.controller?.shuffleModeEnabled = shuffle
            }) { Icon(Icons.Filled.Shuffle, "shuffle", tint = if (shuffle) Red else Label2) }
            IconButton(onClick = {
                repeat = (repeat + 1) % 3
                player.controller?.repeatMode = when (repeat) {
                    1 -> Player.REPEAT_MODE_ALL; 2 -> Player.REPEAT_MODE_ONE; else -> Player.REPEAT_MODE_OFF }
            }) { Icon(if (repeat == 2) Icons.Filled.RepeatOne else Icons.Filled.Repeat,
                "repeat", tint = if (repeat > 0) Red else Label2) }
            IconButton(onClick = {
                scope.launch {
                    val s = MusicApi.suggestions(t)
                    if (s.isNotEmpty()) {
                        val c = player.controller
                        val items = s.map { st ->
                            MediaItem.Builder().setUri(st.stream).setMediaId(st.id)
                                .setMediaMetadata(MediaMetadata.Builder().setTitle(st.title)
                                    .setArtist(st.artist).build()).build() }
                        c?.addMediaItems(items)
                        player.queue = player.queue + s
                        onToast("Radio: ${s.size} songs added to queue")
                    } else onToast("No radio suggestions")
                }
            }) { Icon(Icons.Filled.Radio, "radio", tint = Label2) }
        }
        Spacer(Modifier.height(18.dp))
    }
}
