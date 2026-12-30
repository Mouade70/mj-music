package app.mjmusic.nativeapp

import android.content.Intent
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.PlaylistAdd
import androidx.compose.material.icons.automirrored.filled.QueueMusic
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch

@Composable
fun ArtworkImg(url: String, size: Int, radius: Int = 8, circle: Boolean = false,
               fill: Boolean = false) {
    var bmp by remember(url) { mutableStateOf<android.graphics.Bitmap?>(null) }
    LaunchedEffect(url) { bmp = Artwork.load(url) }
    val shape = if (circle) CircleShape else RoundedCornerShape(radius.dp)
    Box(
        (if (fill) Modifier.fillMaxSize() else Modifier.size(size.dp))
            .clip(shape).background(genreGradient(url.hashCode())),
        contentAlignment = Alignment.Center,
    ) {
        val b = bmp
        if (b != null) Image(b.asImageBitmap(), null, Modifier.fillMaxSize(),
            contentScale = ContentScale.Crop)
        else Icon(Icons.Filled.MusicNote, null,
            tint = Color.White.copy(alpha = 0.85f),
            modifier = Modifier.size((size / 2.4).dp))
    }
}

@Composable
fun VerifiedBadge(size: Int = 15) {
    Icon(Icons.Filled.Verified, "verified", tint = VerifiedBlue,
        modifier = Modifier.size(size.dp))
}

@Composable
fun LargeTitle(title: String, app: AppState, showProfile: Boolean = true,
               showBell: Boolean = false) {
    val p = LocalPalette.current
    Row(
        Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, top = 10.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(title, fontSize = 34.sp, lineHeight = 41.sp, fontWeight = FontWeight.Bold,
            color = p.label, maxLines = 1, overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f))
        if (showBell) {
            Box(Modifier.size(44.dp).glass(999)
                .clickable { app.push(Route.Notifications) },
                contentAlignment = Alignment.Center) {
                Icon(Icons.Filled.Notifications, "notifications", tint = p.label,
                    modifier = Modifier.size(22.dp))
                if (app.announcement.isNotEmpty() && app.prefs.notifications) {
                    Box(Modifier.align(Alignment.TopEnd).padding(10.dp)
                        .size(8.dp).clip(CircleShape).background(Accent))
                }
            }
            Spacer(Modifier.width(10.dp))
        }
        if (showProfile) ProfileButton(app)
    }
}

@Composable
fun ProfileButton(app: AppState) {
    val p = LocalPalette.current
    val name = Supabase.name.ifEmpty { app.prefs.displayName }
    Box(
        Modifier.size(44.dp).clickable { app.push(Route.SettingsRoot) },
        contentAlignment = Alignment.Center,
    ) {
        val avatar = app.prefs.avatarPath
        var bmp by remember(avatar) { mutableStateOf<android.graphics.Bitmap?>(null) }
        LaunchedEffect(avatar) { bmp = Artwork.loadFile(avatar) }
        val b = bmp
        if (b != null) {
            Image(b.asImageBitmap(), null,
                Modifier.size(36.dp).clip(CircleShape), contentScale = ContentScale.Crop)
        } else {
            Box(Modifier.size(36.dp).clip(CircleShape).background(genreGradient(0)),
                contentAlignment = Alignment.Center) {
                if (name.isNotEmpty()) Text(name.take(1).uppercase(), color = Color.White,
                    fontWeight = FontWeight.Bold, fontSize = 16.sp)
                else Icon(Icons.Filled.Person, null, tint = Color.White,
                    modifier = Modifier.size(20.dp))
            }
        }
        if (Supabase.isAdmin) {
            Box(Modifier.align(Alignment.BottomEnd).size(14.dp).clip(CircleShape)
                .background(Accent), contentAlignment = Alignment.Center) {
                Icon(Icons.Filled.Star, null, tint = Color.White, modifier = Modifier.size(9.dp))
            }
        }
    }
}

@Composable
fun SectionHeader(title: String, onSeeAll: (() -> Unit)? = null) {
    val p = LocalPalette.current
    val t = LocalStrings.current
    Row(
        Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, top = 24.dp, bottom = 10.dp),
        verticalAlignment = Alignment.Bottom,
    ) {
        Text(title, fontSize = 20.sp, lineHeight = 25.sp, fontWeight = FontWeight.SemiBold,
            color = p.label, modifier = Modifier.weight(1f), maxLines = 1,
            overflow = TextOverflow.Ellipsis)
        if (onSeeAll != null) Text(t["seeAll"], color = Accent, fontSize = 15.sp,
            modifier = Modifier.clickable { onSeeAll() }.padding(start = 8.dp))
    }
}

/** 56dp row, 44 artwork radius 8, hairline inset past artwork. */
@Composable
fun TrackRow(t: Track, app: AppState, onPlay: () -> Unit, rank: Int = 0,
             showAlbum: Boolean = false, trailing: (@Composable () -> Unit)? = null) {
    val p = LocalPalette.current
    val haptic = LocalHapticFeedback.current
    val isCurrent = app.player.current?.id == t.id
    Column(Modifier.fillMaxWidth()) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 56.dp)
                .clickable { haptic.performHapticFeedback(HapticFeedbackType.LongPress); onPlay() }
                .padding(horizontal = 20.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (rank > 0) {
                Text(rank.toString(), color = p.label2, fontSize = 15.sp,
                    modifier = Modifier.width(28.dp))
            }
            ArtworkImg(t.artwork, 44, 8)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(t.title, color = if (isCurrent) Accent else p.label,
                        maxLines = 1, overflow = TextOverflow.Ellipsis, fontSize = 17.sp,
                        lineHeight = 22.sp, modifier = Modifier.weight(1f, fill = false))
                    if (t.verified) {
                        Spacer(Modifier.width(4.dp)); VerifiedBadge()
                    }
                    if (isCurrent && app.player.playing) {
                        Spacer(Modifier.width(6.dp))
                        Icon(Icons.Filled.GraphicEq, null, tint = Accent,
                            modifier = Modifier.size(16.dp))
                    }
                }
                val sub = if (showAlbum && t.album.isNotEmpty()) "${t.artist} · ${t.album}"
                    else t.artist
                Text(sub, color = p.label2, maxLines = 1,
                    overflow = TextOverflow.Ellipsis, fontSize = 15.sp, lineHeight = 20.sp)
            }
            if (app.store.isDownloaded(t) && t.source != "download") {
                Icon(Icons.Filled.DownloadDone, null, tint = p.label3,
                    modifier = Modifier.size(18.dp))
            }
            if (trailing != null) trailing()
            else IconButton(onClick = { app.menuTrack = t }, modifier = Modifier.size(44.dp)) {
                Icon(Icons.Filled.MoreHoriz, "options", tint = p.label2)
            }
        }
        HorizontalDivider(
            color = p.separator, thickness = 0.5.dp,
            modifier = Modifier.padding(start = if (rank > 0) 92.dp else 76.dp, end = 0.dp))
    }
}

@Composable
fun ShelfCard(t: Track, app: AppState, onPlay: () -> Unit, width: Int = 160) {
    val p = LocalPalette.current
    Column(Modifier.width(width.dp).clickable { onPlay() }) {
        ArtworkImg(t.artwork, width, 12)
        Spacer(Modifier.height(6.dp))
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(t.title, color = p.label, fontSize = 15.sp, lineHeight = 19.sp,
                fontWeight = FontWeight.Medium, maxLines = 1,
                overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
            if (t.verified) { Spacer(Modifier.width(3.dp)); VerifiedBadge(13) }
        }
        Text(t.artist, color = p.label2, fontSize = 13.sp, maxLines = 1,
            overflow = TextOverflow.Ellipsis)
    }
}

@Composable
fun TrackShelf(tracks: List<Track>, app: AppState, width: Int = 160) {
    LazyRow(contentPadding = PaddingValues(horizontal = 20.dp),
        horizontalArrangement = Arrangement.spacedBy(16.dp)) {
        items(tracks, key = { it.id }) { t ->
            ShelfCard(t, app, { app.player.play(tracks, tracks.indexOf(t), app) }, width)
        }
    }
}

@Composable
fun ArtistShelf(artists: List<ArtistInfo>, app: AppState) {
    val p = LocalPalette.current
    LazyRow(contentPadding = PaddingValues(horizontal = 20.dp),
        horizontalArrangement = Arrangement.spacedBy(16.dp)) {
        items(artists, key = { it.id + it.name }) { a ->
            Column(Modifier.width(120.dp).clickable {
                if (a.id.isNotEmpty()) app.push(Route.Artist(a.id, a.name))
            }, horizontalAlignment = Alignment.CenterHorizontally) {
                ArtworkImg(a.artwork, 120, circle = true)
                Spacer(Modifier.height(6.dp))
                Row(verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.Center) {
                    Text(a.name, color = p.label, fontSize = 15.sp,
                        fontWeight = FontWeight.Medium, maxLines = 1,
                        overflow = TextOverflow.Ellipsis)
                    if (a.verified) { Spacer(Modifier.width(3.dp)); VerifiedBadge(13) }
                }
            }
        }
    }
}

@Composable
fun AlbumShelf(albums: List<AlbumInfo>, app: AppState, width: Int = 160) {
    val p = LocalPalette.current
    LazyRow(contentPadding = PaddingValues(horizontal = 20.dp),
        horizontalArrangement = Arrangement.spacedBy(16.dp)) {
        items(albums, key = { it.id + it.name }) { a ->
            Column(Modifier.width(width.dp).clickable { openAlbumInfo(app, a) }) {
                ArtworkImg(a.artwork, width, 12)
                Spacer(Modifier.height(6.dp))
                Text(a.name, color = p.label, fontSize = 15.sp, lineHeight = 19.sp,
                    fontWeight = FontWeight.Medium, maxLines = 1,
                    overflow = TextOverflow.Ellipsis)
                Text(listOf(a.artist, a.year).filter { it.isNotEmpty() }.joinToString(" · "),
                    color = p.label2, fontSize = 13.sp, maxLines = 1,
                    overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

fun openAlbumInfo(app: AppState, a: AlbumInfo) {
    if (a.id.startsWith("search:")) {
        app.searchSeed = "${a.name} ${a.artist}"; app.tab = 4
    } else if (a.id.isNotEmpty()) {
        app.push(Route.Album(a.id, a.name, a.artist, a.artwork))
    }
}

@Composable
fun ChipRow(options: List<String>, selected: Int, onSelect: (Int) -> Unit) {
    val p = LocalPalette.current
    LazyRow(contentPadding = PaddingValues(horizontal = 20.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        items(options.indices.toList()) { i ->
            val active = i == selected
            Box(
                Modifier.height(38.dp).clip(RoundedCornerShape(999.dp))
                    .background(if (active) p.label else p.fill2)
                    .clickable { onSelect(i) }
                    .padding(horizontal = 16.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(options[i], color = if (active) p.bg else p.label,
                    fontSize = 15.sp, fontWeight = FontWeight.Medium)
            }
        }
    }
}

@Composable
fun EmptyState(icon: ImageVector, text: String) {
    val p = LocalPalette.current
    Column(Modifier.fillMaxWidth().padding(40.dp),
        horizontalAlignment = Alignment.CenterHorizontally) {
        Icon(icon, null, tint = p.label3, modifier = Modifier.size(48.dp))
        Spacer(Modifier.height(12.dp))
        Text(text, color = p.label2, fontSize = 15.sp)
    }
}

@Composable
fun LoadingBox() {
    Box(Modifier.fillMaxWidth().padding(40.dp), Alignment.Center) {
        CircularProgressIndicator(color = Accent)
    }
}

@Composable
fun PlayShuffleButtons(onPlay: () -> Unit, onShuffle: () -> Unit) {
    val p = LocalPalette.current
    val t = LocalStrings.current
    Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Button(onClick = onPlay, modifier = Modifier.weight(1f).height(48.dp),
            shape = RoundedCornerShape(12.dp),
            colors = ButtonDefaults.buttonColors(containerColor = p.fill2, contentColor = Accent)) {
            Icon(Icons.Filled.PlayArrow, null); Spacer(Modifier.width(6.dp))
            Text(t.play, fontWeight = FontWeight.SemiBold, fontSize = 16.sp)
        }
        Button(onClick = onShuffle, modifier = Modifier.weight(1f).height(48.dp),
            shape = RoundedCornerShape(12.dp),
            colors = ButtonDefaults.buttonColors(containerColor = p.fill2, contentColor = Accent)) {
            Icon(Icons.Filled.Shuffle, null); Spacer(Modifier.width(6.dp))
            Text(t.shuffle, fontWeight = FontWeight.SemiBold, fontSize = 16.sp)
        }
    }
}

/* ---------- track menu sheet ---------- */

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TrackMenuSheet(app: AppState) {
    val t = app.menuTrack ?: return
    val p = LocalPalette.current
    val strings = LocalStrings.current
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var showPlaylists by remember(t.id) { mutableStateOf(false) }
    var collabList by remember(t.id) { mutableStateOf<List<Supabase.SharedPlaylist>>(emptyList()) }
    var showCollab by remember(t.id) { mutableStateOf(false) }
    val haptic = LocalHapticFeedback.current

    ModalBottomSheet(onDismissRequest = { app.menuTrack = null },
        containerColor = p.elevated, shape = RoundedCornerShape(topStart = 36.dp, topEnd = 36.dp)) {
        Column(Modifier.padding(bottom = 32.dp)) {
            Row(Modifier.padding(horizontal = 20.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically) {
                ArtworkImg(t.artwork, 48, 8); Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(t.title, color = p.label, maxLines = 1,
                            overflow = TextOverflow.Ellipsis, fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.weight(1f, fill = false))
                        if (t.verified) { Spacer(Modifier.width(4.dp)); VerifiedBadge() }
                    }
                    Text(t.artist, color = p.label2, maxLines = 1,
                        overflow = TextOverflow.Ellipsis, fontSize = 14.sp)
                }
            }
            HorizontalDivider(color = p.separator, thickness = 0.5.dp)
            MenuRow(Icons.Filled.PlayArrow, strings.play) {
                app.player.play(listOf(t), 0, app); app.menuTrack = null
            }
            MenuRow(Icons.Filled.SkipNext, strings["playNext"]) {
                app.player.playNext(t, app); app.menuTrack = null
            }
            MenuRow(Icons.AutoMirrored.Filled.QueueMusic, strings["addQueue"]) {
                app.player.addToQueue(t, app); app.menuTrack = null
            }
            MenuRow(
                if (app.store.isFavorite(t)) Icons.Filled.Favorite else Icons.Filled.FavoriteBorder,
                strings["favorite"]) {
                val added = app.store.toggleFavorite(t)
                haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                app.toast = if (added) strings["favorite"] + " ✓" else strings["remove"]
                app.bump(); app.syncLibrary(scope); app.menuTrack = null
            }
            MenuRow(Icons.AutoMirrored.Filled.PlaylistAdd, strings["addPlaylist"]) {
                showPlaylists = !showPlaylists
            }
            if (showPlaylists) {
                if (app.store.playlists.isEmpty())
                    Text(strings["emptyPl"], color = p.label2,
                        modifier = Modifier.padding(start = 64.dp, top = 4.dp, bottom = 8.dp))
                app.store.playlists.forEach { pl ->
                    MenuRow(Icons.AutoMirrored.Filled.QueueMusic, pl.name, indent = true) {
                        val added = app.store.addToPlaylist(pl, t)
                        app.toast = if (added) pl.name + " ✓" else pl.name
                        app.bump(); app.syncLibrary(scope); app.menuTrack = null
                    }
                }
                MenuRow(Icons.Filled.Add, strings["newPlaylist"], indent = true) {
                    val pl = app.store.createPlaylist("")
                    app.store.addToPlaylist(pl, t)
                    app.toast = pl.name + " ✓"; app.bump(); app.syncLibrary(scope)
                    app.menuTrack = null
                }
            }
            if (Supabase.signedIn) {
                MenuRow(Icons.Filled.Group, strings["collab"]) {
                    showCollab = !showCollab
                    if (showCollab && collabList.isEmpty()) scope.launch {
                        collabList = runCatching { Supabase.collabList() }
                            .getOrDefault(emptyList())
                    }
                }
                if (showCollab) {
                    if (collabList.isEmpty())
                        Text(strings["loading"], color = p.label2,
                            modifier = Modifier.padding(start = 64.dp, top = 4.dp, bottom = 8.dp))
                    collabList.forEach { cp ->
                        MenuRow(Icons.Filled.Group, cp.name, indent = true) {
                            scope.launch {
                                runCatching { Supabase.collabAdd(cp.id, t) }
                                    .onSuccess { app.toast = cp.name + " ✓" }
                                    .onFailure { app.toast = it.message ?: "Failed" }
                            }
                            app.menuTrack = null
                        }
                    }
                }
            }
            if (t.source != "local" && t.source != "download") {
                MenuRow(
                    if (app.store.isDownloaded(t)) Icons.Filled.DownloadDone else Icons.Filled.Download,
                    if (app.store.isDownloaded(t)) strings["downloaded"] else strings["download"]) {
                    app.downloadTrack(scope, ctx, t); app.menuTrack = null
                }
            }
            MenuRow(Icons.Filled.PushPin,
                if (app.store.isPinned(t)) strings["remove"] + " · " + strings["pinTitle"]
                else strings["pinTitle"]) {
                app.store.togglePin(t); app.bump(); app.menuTrack = null
            }
            if (t.artistId.isNotEmpty() || t.artist.isNotEmpty()) {
                MenuRow(Icons.Filled.Person, strings["goArtist"]) {
                    app.openArtist(t); app.menuTrack = null
                }
            }
            if (t.album.isNotEmpty()) {
                MenuRow(Icons.Filled.Album, strings["goAlbum"]) {
                    app.openAlbum(t); app.menuTrack = null
                }
            }
            MenuRow(Icons.Filled.Radio, strings["startRadio"]) {
                app.menuTrack = null
                app.player.play(listOf(t), 0, app)
                scope.launch {
                    val s = MusicApi.suggestions(t)
                    if (s.isNotEmpty()) {
                        app.player.addMany(s, app)
                        app.toast = strings.radio + " ✓"
                    }
                }
            }
            MenuRow(Icons.Filled.Share, strings["share"]) {
                val send = Intent(Intent.ACTION_SEND).setType("text/plain")
                    .putExtra(Intent.EXTRA_TEXT,
                        "${t.title} — ${t.artist}\nhttps://mj-music-zeta.vercel.app")
                ctx.startActivity(Intent.createChooser(send, strings["share"]))
                app.menuTrack = null
            }
        }
    }
}

@Composable
fun MenuRow(icon: ImageVector, label: String, indent: Boolean = false, onClick: () -> Unit) {
    val p = LocalPalette.current
    Row(
        Modifier.fillMaxWidth().heightIn(min = 50.dp).clickable { onClick() }
            .padding(start = if (indent) 64.dp else 20.dp, end = 20.dp, top = 10.dp, bottom = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (!indent) {
            Icon(icon, null, tint = Accent, modifier = Modifier.size(24.dp))
            Spacer(Modifier.width(16.dp))
        }
        Text(label, color = p.label, fontSize = 16.sp, maxLines = 1,
            overflow = TextOverflow.Ellipsis)
    }
}
