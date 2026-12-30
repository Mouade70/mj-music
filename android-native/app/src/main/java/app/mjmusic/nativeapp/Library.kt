package app.mjmusic.nativeapp

import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.QueueMusic
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import java.io.File

@Composable
fun LibraryScreen(app: AppState) {
    val p = LocalPalette.current
    val t = LocalStrings.current
    val key = app.refresh
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 170.dp)) {
        item {
            LargeTitle(t.library, app, showBell = true)
            // Pin card (DESIGN.md library pattern)
            Row(
                Modifier.padding(horizontal = 20.dp, vertical = 8.dp).fillMaxWidth()
                    .clip(RoundedCornerShape(24.dp)).background(p.grouped)
                    .clickable {
                        if (app.store.pinned.isNotEmpty())
                            app.push(Route.TrackListPage(t["pinTitle"], app.store.pinned.toList()))
                    }
                    .padding(20.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(Icons.Filled.PushPin, null, tint = Accent,
                    modifier = Modifier.size(30.dp))
                Spacer(Modifier.width(14.dp))
                Column(Modifier.weight(1f)) {
                    Text(t["pinTitle"], color = p.label, fontSize = 20.sp,
                        fontWeight = FontWeight.Bold)
                    Text(
                        if (app.store.pinned.isEmpty()) t["pinSub"]
                        else "${app.store.pinned.size} " + t["songs"],
                        color = p.label2, fontSize = 15.sp)
                }
                Icon(Icons.Filled.ChevronRight, null, tint = p.label3)
            }
            if (app.store.pinned.isNotEmpty()) {
                Spacer(Modifier.height(6.dp))
                TrackShelf(app.store.pinned.take(10), app, 140)
            }
            Spacer(Modifier.height(10.dp))
        }
        item {
            LibraryNavRow(Icons.AutoMirrored.Filled.QueueMusic, t["playlists"],
                app.store.playlists.size) {
                app.push(Route.SettingsPage("library-playlists"))
            }
            LibraryNavRow(Icons.Filled.Favorite, t["favorites"], app.store.favorites.size) {
                app.push(Route.TrackListPage(t["favorites"], app.store.favorites.toList()))
            }
            LibraryNavRow(Icons.Filled.Download, t["downloads"], app.store.downloads.size) {
                app.push(Route.SettingsPage("library-downloads"))
            }
            LibraryNavRow(Icons.Filled.Folder, t["localFiles"], app.store.localFiles.size) {
                app.push(Route.SettingsPage("library-local"))
            }
            LibraryNavRow(Icons.Filled.History, t["history"], app.store.history.size) {
                app.push(Route.SettingsPage("library-history"))
            }
            LibraryNavRow(Icons.Filled.Group, t["collab"], -1) {
                app.push(Route.SettingsPage("library-collab"))
            }
            LibraryNavRow(Icons.Filled.CloudDownload, t["importLib"], -1) {
                app.push(Route.SettingsPage("library-import"))
            }
        }
        if (app.store.history.isNotEmpty()) {
            item {
                // Replay hero
                Box(
                    Modifier.padding(horizontal = 20.dp, vertical = 16.dp).fillMaxWidth()
                        .height(200.dp).clip(RoundedCornerShape(16.dp))
                        .background(genreGradient(0))
                        .clickable {
                            app.push(Route.TrackListPage(t["replay"], app.store.history.toList()))
                        }
                        .padding(20.dp),
                ) {
                    Text(java.util.Calendar.getInstance().get(java.util.Calendar.YEAR).toString(),
                        color = Color.White.copy(alpha = 0.34f), fontSize = 84.sp,
                        fontWeight = FontWeight.ExtraBold,
                        modifier = Modifier.align(Alignment.TopEnd))
                    Column(Modifier.align(Alignment.BottomStart)) {
                        Text(t["replay"], color = Color.White, fontSize = 24.sp,
                            fontWeight = FontWeight.Bold)
                        Text("${app.store.totalMinutes()} " + t["minutes"] +
                            " · ${app.store.history.size} " + t["songs"],
                            color = Color.White.copy(alpha = 0.85f), fontSize = 16.sp)
                    }
                }
            }
            val topArtists = app.store.tasteArtists(6)
            if (topArtists.isNotEmpty()) {
                item { SectionHeader(t["topArtists"]) }
                item {
                    androidx.compose.foundation.lazy.LazyRow(
                        contentPadding = PaddingValues(horizontal = 20.dp),
                        horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                        items(topArtists) { artist ->
                            val cover = app.store.history.firstOrNull {
                                it.artist.split(",").first().trim() == artist
                            }?.artwork ?: app.store.favorites.firstOrNull {
                                it.artist.split(",").first().trim() == artist
                            }?.artwork ?: ""
                            val plays = app.store.playCounts[artist] ?: 0
                            Box(Modifier.width(180.dp).height(240.dp)
                                .clip(RoundedCornerShape(16.dp))
                                .clickable { app.searchSeed = artist; app.tab = 4 }) {
                                ArtworkImg(cover, 180, 16, fill = true)
                                Box(Modifier.fillMaxSize().background(
                                    androidx.compose.ui.graphics.Brush.verticalGradient(
                                        listOf(Color.Transparent,
                                            Color.Black.copy(alpha = 0.7f)), startY = 120f)))
                                Text((topArtists.indexOf(artist) + 1).toString(),
                                    color = Color.White, fontSize = 36.sp,
                                    fontWeight = FontWeight.ExtraBold,
                                    modifier = Modifier.align(Alignment.TopStart)
                                        .padding(14.dp))
                                Column(Modifier.align(Alignment.BottomCenter)
                                    .padding(bottom = 16.dp),
                                    horizontalAlignment = Alignment.CenterHorizontally) {
                                    Text(artist, color = Color.White, fontSize = 16.sp,
                                        fontWeight = FontWeight.SemiBold, maxLines = 1,
                                        overflow = TextOverflow.Ellipsis)
                                    if (plays > 0) Text("$plays ×",
                                        color = Color.White.copy(alpha = 0.78f),
                                        fontSize = 13.sp)
                                }
                            }
                        }
                    }
                }
            }
            item { SectionHeader(t["recentlyAdded"]) }
            item {
                val recent = MusicApi.dedupe(
                    app.store.favorites.take(6) + app.store.downloads.take(6) +
                        app.store.history.take(6)).take(12)
                TrackShelf(recent, app)
            }
        }
        item { Spacer(Modifier.height(16.dp)) }
    }
    @Suppress("UNUSED_EXPRESSION") key
}

@Composable
fun LibraryNavRow(icon: ImageVector, label: String, count: Int, onClick: () -> Unit) {
    val p = LocalPalette.current
    Column {
        Row(Modifier.fillMaxWidth().height(60.dp).clickable { onClick() }
            .padding(horizontal = 20.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(icon, null, tint = Accent, modifier = Modifier.size(26.dp))
            Spacer(Modifier.width(16.dp))
            Text(label, color = p.label, fontSize = 20.sp, modifier = Modifier.weight(1f))
            if (count > 0) Text(count.toString(), color = p.label2, fontSize = 16.sp)
            Spacer(Modifier.width(6.dp))
            Icon(Icons.Filled.ChevronRight, null, tint = p.label3)
        }
        HorizontalDivider(color = p.separator, thickness = 0.5.dp,
            modifier = Modifier.padding(start = 62.dp))
    }
}

/* ---------- playlists ---------- */

@Composable
fun PlaylistsScreen(app: AppState) {
    val p = LocalPalette.current
    val t = LocalStrings.current
    var newName by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 170.dp)) {
        item {
            DetailTopBar(app)
            Text(t["playlists"], fontSize = 34.sp, fontWeight = FontWeight.Bold,
                color = p.label, modifier = Modifier.padding(horizontal = 20.dp))
            Spacer(Modifier.height(14.dp))
            Row(Modifier.padding(horizontal = 20.dp),
                verticalAlignment = Alignment.CenterVertically) {
                OutlinedTextField(
                    value = newName, onValueChange = { newName = it },
                    placeholder = { Text(t["newPlaylist"], color = p.label2) },
                    singleLine = true,
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = Accent, unfocusedBorderColor = Color.Transparent,
                        focusedContainerColor = p.grouped, unfocusedContainerColor = p.grouped,
                        focusedTextColor = p.label, unfocusedTextColor = p.label),
                    shape = RoundedCornerShape(12.dp), modifier = Modifier.weight(1f))
                Spacer(Modifier.width(10.dp))
                Button(onClick = {
                    app.store.createPlaylist(newName); newName = ""
                    app.bump(); app.syncLibrary(scope)
                }, colors = ButtonDefaults.buttonColors(containerColor = Accent),
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.height(52.dp)) { Text(t["create"]) }
            }
            Spacer(Modifier.height(10.dp))
            if (app.store.playlists.isEmpty())
                EmptyState(Icons.AutoMirrored.Filled.QueueMusic, t["emptyPl"])
        }
        items(app.store.playlists, key = { it.name }) { pl ->
            PlaylistRow(app, pl)
        }
    }
}

@Composable
fun PlaylistCover(pl: Playlist, size: Int = 56) {
    val arts = pl.tracks.map { it.artwork }.filter { it.isNotEmpty() }.distinct().take(4)
    if (arts.size < 4) {
        ArtworkImg(arts.firstOrNull() ?: "", size, 8)
    } else {
        Column(Modifier.size(size.dp).clip(RoundedCornerShape(8.dp))) {
            Row(Modifier.weight(1f)) {
                Box(Modifier.weight(1f)) { ArtworkImg(arts[0], size / 2, 0, fill = true) }
                Box(Modifier.weight(1f)) { ArtworkImg(arts[1], size / 2, 0, fill = true) }
            }
            Row(Modifier.weight(1f)) {
                Box(Modifier.weight(1f)) { ArtworkImg(arts[2], size / 2, 0, fill = true) }
                Box(Modifier.weight(1f)) { ArtworkImg(arts[3], size / 2, 0, fill = true) }
            }
        }
    }
}

@Composable
fun PlaylistRow(app: AppState, pl: Playlist) {
    val p = LocalPalette.current
    val t = LocalStrings.current
    Column {
        Row(Modifier.fillMaxWidth().heightIn(min = 68.dp)
            .clickable { app.push(Route.PlaylistDetail(pl.name)) }
            .padding(horizontal = 20.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically) {
            PlaylistCover(pl, 56)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(pl.name, color = p.label, fontSize = 17.sp, maxLines = 1,
                    overflow = TextOverflow.Ellipsis)
                Text("${pl.tracks.size} " + t["songs"], color = p.label2, fontSize = 15.sp)
            }
            Icon(Icons.Filled.ChevronRight, null, tint = p.label3)
        }
        HorizontalDivider(color = p.separator, thickness = 0.5.dp,
            modifier = Modifier.padding(start = 88.dp))
    }
}

@Composable
fun PlaylistDetailScreen(app: AppState, name: String) {
    val p = LocalPalette.current
    val t = LocalStrings.current
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val clipboard = LocalClipboardManager.current
    val pl = app.store.playlists.firstOrNull { it.name == name }
    var renaming by remember { mutableStateOf(false) }
    var renameText by remember(name) { mutableStateOf(name) }
    var confirmDelete by remember { mutableStateOf(false) }
    var tmmBusy by remember { mutableStateOf(false) }

    if (pl == null) {
        Column(Modifier.fillMaxSize()) {
            DetailTopBar(app)
            EmptyState(Icons.AutoMirrored.Filled.QueueMusic, t["emptyPl"])
        }
        return
    }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 170.dp)) {
        item {
            DetailTopBar(app)
            Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp),
                horizontalAlignment = Alignment.CenterHorizontally) {
                PlaylistCover(pl, 220)
                Spacer(Modifier.height(16.dp))
                Text(pl.name, color = p.label, fontSize = 22.sp,
                    fontWeight = FontWeight.Bold, maxLines = 2,
                    overflow = TextOverflow.Ellipsis)
                Text("${pl.tracks.size} " + t["songs"], color = p.label2, fontSize = 15.sp)
            }
            Spacer(Modifier.height(18.dp))
            if (pl.tracks.isNotEmpty()) {
                PlayShuffleButtons(
                    onPlay = { app.player.play(pl.tracks.toList(), 0, app) },
                    onShuffle = {
                        app.player.updateShuffle(true)
                        app.player.play(pl.tracks.shuffled(), 0, app)
                    })
                Spacer(Modifier.height(14.dp))
            }
            Row(Modifier.padding(horizontal = 20.dp),
                horizontalArrangement = Arrangement.spacedBy(18.dp)) {
                Text(t["rename"], color = Accent, fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.clickable { renaming = true }.padding(vertical = 8.dp))
                Text(t["downloadAll"], color = Accent, fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.clickable {
                        pl.tracks.forEach { app.downloadTrack(scope, ctx, it) }
                    }.padding(vertical = 8.dp))
                Text(t["tmmSend"], color = Accent, fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.clickable {
                        if (!tmmBusy && pl.tracks.isNotEmpty()) {
                            tmmBusy = true
                            app.toast = t["importing"]
                            scope.launch {
                                runCatching { MusicApi.tuneMyMusicLink(pl.name, pl.tracks) }
                                    .onSuccess { url ->
                                        clipboard.setText(AnnotatedString(url))
                                        app.toast = "TuneMyMusic ✓"
                                        ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                                    }
                                    .onFailure { app.toast = it.message ?: "TuneMyMusic failed" }
                                tmmBusy = false
                            }
                        }
                    }.padding(vertical = 8.dp))
                Text(t["delete"], color = Accent, fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.clickable { confirmDelete = true }
                        .padding(vertical = 8.dp))
            }
            Spacer(Modifier.height(8.dp))
            if (pl.tracks.isEmpty()) EmptyState(Icons.Filled.MusicNote, t["emptyPl"])
        }
        items(pl.tracks, key = { it.id }) { track ->
            TrackRow(track, app, { app.player.play(pl.tracks.toList(), pl.tracks.indexOf(track), app) },
                trailing = {
                    IconButton(onClick = {
                        app.store.removeFromPlaylist(pl, track)
                        app.bump(); app.syncLibrary(scope)
                    }, modifier = Modifier.size(44.dp)) {
                        Icon(Icons.Filled.RemoveCircleOutline, t["remove"], tint = p.label3)
                    }
                })
        }
    }
    if (renaming) {
        AlertDialog(
            onDismissRequest = { renaming = false },
            title = { Text(t["rename"]) },
            text = {
                OutlinedTextField(value = renameText, onValueChange = { renameText = it },
                    singleLine = true)
            },
            confirmButton = {
                TextButton(onClick = {
                    app.store.renamePlaylist(pl, renameText)
                    renaming = false; app.bump(); app.syncLibrary(scope)
                    app.pop(); app.push(Route.PlaylistDetail(pl.name))
                }) { Text(t["done"], color = Accent) }
            },
            dismissButton = {
                TextButton(onClick = { renaming = false }) { Text(t["cancel"]) }
            },
            containerColor = p.elevated,
        )
    }
    if (confirmDelete) {
        AlertDialog(
            onDismissRequest = { confirmDelete = false },
            title = { Text(t["delete"] + " · " + pl.name) },
            confirmButton = {
                TextButton(onClick = {
                    app.store.deletePlaylist(pl)
                    confirmDelete = false; app.bump(); app.syncLibrary(scope); app.pop()
                }) { Text(t["delete"], color = Accent) }
            },
            dismissButton = {
                TextButton(onClick = { confirmDelete = false }) { Text(t["cancel"]) }
            },
            containerColor = p.elevated,
        )
    }
}

/* ---------- downloads / local / history ---------- */

@Composable
fun DownloadsScreen(app: AppState) {
    val p = LocalPalette.current
    val t = LocalStrings.current
    val ctx = LocalContext.current
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 170.dp)) {
        item {
            DetailTopBar(app)
            Text(t["downloads"], fontSize = 34.sp, fontWeight = FontWeight.Bold,
                color = p.label, modifier = Modifier.padding(horizontal = 20.dp))
            Spacer(Modifier.height(10.dp))
            if (app.store.downloads.isNotEmpty()) {
                PlayShuffleButtons(
                    onPlay = { app.player.play(app.store.downloads.toList(), 0, app) },
                    onShuffle = { app.player.play(app.store.downloads.shuffled(), 0, app) })
                Spacer(Modifier.height(10.dp))
            }
            if (app.store.downloads.isEmpty())
                EmptyState(Icons.Filled.Download, t["emptyDownloads"])
        }
        items(app.store.downloads, key = { it.id }) { track ->
            TrackRow(track, app,
                { app.player.play(app.store.downloads.toList(),
                    app.store.downloads.indexOf(track), app) },
                trailing = {
                    IconButton(onClick = {
                        runCatching { File(track.stream).delete() }
                        app.store.downloads.removeAll { it.id == track.id }
                        app.store.save(); app.bump()
                    }, modifier = Modifier.size(44.dp)) {
                        Icon(Icons.Filled.Delete, t["delete"], tint = p.label3)
                    }
                })
        }
    }
    @Suppress("UNUSED_EXPRESSION") ctx
}

@Composable
fun LocalFilesScreen(app: AppState) {
    val p = LocalPalette.current
    val t = LocalStrings.current
    val ctx = LocalContext.current
    val picker = rememberLauncherForActivityResult(
        ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        uris.forEach { uri ->
            runCatching {
                ctx.contentResolver.takePersistableUriPermission(
                    uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            var name = "Local file"
            var size = 0L
            ctx.contentResolver.query(uri, null, null, null, null)?.use { c ->
                if (c.moveToFirst()) {
                    val ni = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (ni >= 0) name = c.getString(ni) ?: name
                    val si = c.getColumnIndex(OpenableColumns.SIZE)
                    if (si >= 0) size = c.getLong(si)
                }
            }
            val title = name.substringBeforeLast('.')
            val parts = title.split(" - ", limit = 2)
            val track = Track(
                id = "local:$uri",
                title = if (parts.size == 2) parts[1].trim() else title,
                artist = if (parts.size == 2) parts[0].trim() else t["localFiles"],
                album = name.substringAfterLast('.', "").uppercase(),
                stream = uri.toString(), source = "local")
            if (app.store.localFiles.none { it.id == track.id })
                app.store.localFiles.add(0, track)
            @Suppress("UNUSED_EXPRESSION") size
        }
        app.store.save(); app.bump()
        if (uris.isNotEmpty()) app.toast = "+${uris.size} " + t["localFiles"]
    }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 170.dp)) {
        item {
            DetailTopBar(app)
            Text(t["localFiles"], fontSize = 34.sp, fontWeight = FontWeight.Bold,
                color = p.label, modifier = Modifier.padding(horizontal = 20.dp))
            Spacer(Modifier.height(14.dp))
            Button(
                onClick = { picker.launch(arrayOf("audio/*", "audio/flac", "*/*")) },
                colors = ButtonDefaults.buttonColors(containerColor = Accent),
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.padding(horizontal = 20.dp).height(48.dp),
            ) {
                Icon(Icons.Filled.Add, null); Spacer(Modifier.width(6.dp))
                Text(t["addFiles"], fontWeight = FontWeight.SemiBold)
            }
            Spacer(Modifier.height(12.dp))
            if (app.store.localFiles.isNotEmpty()) {
                PlayShuffleButtons(
                    onPlay = { app.player.play(app.store.localFiles.toList(), 0, app) },
                    onShuffle = { app.player.play(app.store.localFiles.shuffled(), 0, app) })
                Spacer(Modifier.height(10.dp))
            }
            if (app.store.localFiles.isEmpty())
                EmptyState(Icons.Filled.Folder, t["emptyLocal"])
        }
        items(app.store.localFiles, key = { it.id }) { track ->
            TrackRow(track, app,
                { app.player.play(app.store.localFiles.toList(),
                    app.store.localFiles.indexOf(track), app) },
                trailing = {
                    IconButton(onClick = {
                        app.store.localFiles.removeAll { it.id == track.id }
                        app.store.save(); app.bump()
                    }, modifier = Modifier.size(44.dp)) {
                        Icon(Icons.Filled.Delete, t["delete"], tint = p.label3)
                    }
                })
        }
    }
}

@Composable
fun HistoryScreen(app: AppState) {
    val p = LocalPalette.current
    val t = LocalStrings.current
    val scope = rememberCoroutineScope()
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 170.dp)) {
        item {
            DetailTopBar(app)
            Row(Modifier.padding(horizontal = 20.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(t["history"], fontSize = 34.sp, fontWeight = FontWeight.Bold,
                    color = p.label, modifier = Modifier.weight(1f))
                if (app.store.history.isNotEmpty()) {
                    Text(t["delete"], color = Accent, fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.clickable {
                            app.store.history.clear(); app.store.save()
                            app.bump(); app.syncLibrary(scope)
                        }.padding(8.dp))
                }
            }
            Spacer(Modifier.height(10.dp))
            if (app.store.history.isEmpty())
                EmptyState(Icons.Filled.History, t["emptyHist"])
        }
        items(app.store.history, key = { it.id }) { track ->
            TrackRow(track, app,
                { app.player.play(app.store.history.toList(),
                    app.store.history.indexOf(track), app) })
        }
    }
}

/* ---------- import ---------- */

@Composable
fun ImportScreen(app: AppState) {
    val p = LocalPalette.current
    val t = LocalStrings.current
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var link by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var status by remember { mutableStateOf("") }

    fun finishImport(name: String, items: List<Pair<String, String>>) {
        busy = true; status = t["importing"]
        scope.launch {
            val resolved = MusicApi.resolveAll(items)
            if (resolved.isEmpty()) {
                status = t["noResults"]
            } else {
                val pl = app.store.createPlaylist(name)
                resolved.forEach { app.store.addToPlaylist(pl, it) }
                status = "${resolved.size}/${items.size} " + t["matched"] + " · " + pl.name
                app.bump(); app.syncLibrary(scope)
            }
            busy = false
        }
    }

    val filePicker = rememberLauncherForActivityResult(
        ActivityResultContracts.OpenDocument()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            val text = runCatching {
                ctx.contentResolver.openInputStream(uri)?.bufferedReader()?.readText() ?: ""
            }.getOrDefault("")
            val items = parseImportFile(text)
            if (items.isEmpty()) status = t["noResults"]
            else finishImport(t["importLib"], items)
        }
    }

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 170.dp)) {
        item {
            DetailTopBar(app)
            Text(t["importLib"], fontSize = 34.sp, fontWeight = FontWeight.Bold,
                color = p.label, modifier = Modifier.padding(horizontal = 20.dp))
            Spacer(Modifier.height(8.dp))
            Text("Spotify · Apple Music · YouTube Music · Deezer · TuneMyMusic",
                color = p.label2, fontSize = 15.sp,
                modifier = Modifier.padding(horizontal = 20.dp))
            Spacer(Modifier.height(18.dp))
            OutlinedTextField(
                value = link, onValueChange = { link = it },
                placeholder = { Text(t["importLink"], color = p.label2) },
                singleLine = false, minLines = 2,
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = Accent, unfocusedBorderColor = Color.Transparent,
                    focusedContainerColor = p.grouped, unfocusedContainerColor = p.grouped,
                    focusedTextColor = p.label, unfocusedTextColor = p.label),
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp))
            Spacer(Modifier.height(12.dp))
            Button(
                onClick = {
                    if (link.isBlank() || busy) return@Button
                    busy = true; status = t["importing"]
                    scope.launch {
                        runCatching { MusicApi.importLink(link) }
                            .onSuccess { result ->
                                busy = false
                                finishImport(result.name, result.items)
                            }
                            .onFailure {
                                status = it.message ?: t["error"]; busy = false
                            }
                    }
                },
                enabled = !busy,
                colors = ButtonDefaults.buttonColors(containerColor = Accent),
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp).height(52.dp),
            ) { Text(t["importLib"], fontWeight = FontWeight.SemiBold, fontSize = 16.sp) }
            Spacer(Modifier.height(12.dp))
            OutlinedButton(
                onClick = { filePicker.launch(arrayOf("*/*")) },
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp).height(52.dp),
            ) {
                Icon(Icons.Filled.UploadFile, null, tint = Accent)
                Spacer(Modifier.width(8.dp))
                Text(t["importFile"] + " (CSV · JSON · M3U)", color = Accent,
                    fontWeight = FontWeight.SemiBold)
            }
            if (busy) { Spacer(Modifier.height(16.dp)); LoadingBox() }
            if (status.isNotEmpty()) {
                Spacer(Modifier.height(16.dp))
                Text(status, color = p.label2, fontSize = 15.sp,
                    modifier = Modifier.padding(horizontal = 20.dp))
            }
        }
    }
}

/** CSV (title,artist / artist - title), JSON [{title,artist}], M3U #EXTINF. */
fun parseImportFile(text: String): List<Pair<String, String>> {
    val out = mutableListOf<Pair<String, String>>()
    val trimmed = text.trim()
    if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
        runCatching {
            val arr = if (trimmed.startsWith("["))
                org.json.JSONArray(trimmed)
            else org.json.JSONObject(trimmed).optJSONArray("tracks")
                ?: org.json.JSONObject(trimmed).optJSONArray("items")
                ?: org.json.JSONArray()
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                val title = o.optString("title").ifEmpty { o.optString("name") }
                    .ifEmpty { o.optString("track") }
                val artist = o.optString("artist").ifEmpty { o.optString("artistName") }
                if (title.isNotEmpty()) out.add(title to artist)
            }
        }
        if (out.isNotEmpty()) return out
    }
    trimmed.lines().forEach { raw ->
        val line = raw.trim()
        when {
            line.startsWith("#EXTINF") -> {
                val meta = line.substringAfter(",", "")
                val parts = meta.split(" - ", limit = 2)
                if (parts.size == 2) out.add(parts[1].trim() to parts[0].trim())
                else if (meta.isNotBlank()) out.add(meta.trim() to "")
            }
            line.isEmpty() || line.startsWith("#") || line.startsWith("http") -> Unit
            line.contains(",") -> {
                val cols = line.split(",").map { it.trim().trim('"') }
                if (cols.size >= 2 && cols[0].lowercase() !in listOf("title", "name", "track")) {
                    // Heuristic: longer column is usually the title.
                    out.add(cols[0] to cols[1])
                }
            }
            line.contains(" - ") -> {
                val parts = line.split(" - ", limit = 2)
                out.add(parts[1].trim() to parts[0].trim())
            }
        }
    }
    return out.distinctBy { normKey(it.first) + "|" + normKey(it.second) }
}

/* ---------- collaborative ---------- */

@Composable
fun CollabScreen(app: AppState) {
    val p = LocalPalette.current
    val t = LocalStrings.current
    val scope = rememberCoroutineScope()
    var list by remember { mutableStateOf<List<Supabase.SharedPlaylist>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var newName by remember { mutableStateOf("") }
    var joinCode by remember { mutableStateOf("") }
    var error by remember { mutableStateOf("") }

    fun reload() {
        loading = true
        scope.launch {
            list = runCatching { Supabase.collabList() }
                .onFailure { error = it.message ?: "" }
                .getOrDefault(emptyList())
            loading = false
        }
    }
    LaunchedEffect(Unit) { if (Supabase.signedIn) reload() else loading = false }

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 170.dp)) {
        item {
            DetailTopBar(app)
            Text(t["collab"], fontSize = 30.sp, fontWeight = FontWeight.Bold,
                color = p.label, modifier = Modifier.padding(horizontal = 20.dp))
            Spacer(Modifier.height(16.dp))
            if (!Supabase.signedIn) {
                EmptyState(Icons.Filled.Group, t["signIn"])
                Button(onClick = { app.gate = "auth" },
                    colors = ButtonDefaults.buttonColors(containerColor = Accent),
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp)
                        .height(52.dp)) {
                    Text(t["signIn"], fontWeight = FontWeight.SemiBold)
                }
            } else {
                Row(Modifier.padding(horizontal = 20.dp),
                    verticalAlignment = Alignment.CenterVertically) {
                    OutlinedTextField(
                        value = newName, onValueChange = { newName = it },
                        placeholder = { Text(t["newPlaylist"], color = p.label2) },
                        singleLine = true,
                        colors = OutlinedTextFieldDefaults.colors(
                            focusedBorderColor = Accent,
                            unfocusedBorderColor = Color.Transparent,
                            focusedContainerColor = p.grouped,
                            unfocusedContainerColor = p.grouped,
                            focusedTextColor = p.label, unfocusedTextColor = p.label),
                        shape = RoundedCornerShape(12.dp), modifier = Modifier.weight(1f))
                    Spacer(Modifier.width(10.dp))
                    Button(onClick = {
                        scope.launch {
                            runCatching { Supabase.collabCreate(newName) }
                                .onSuccess { newName = ""; reload() }
                                .onFailure { error = it.message ?: "failed" }
                        }
                    }, colors = ButtonDefaults.buttonColors(containerColor = Accent),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.height(52.dp)) { Text(t["create"]) }
                }
                Spacer(Modifier.height(12.dp))
                Row(Modifier.padding(horizontal = 20.dp),
                    verticalAlignment = Alignment.CenterVertically) {
                    OutlinedTextField(
                        value = joinCode, onValueChange = { joinCode = it.uppercase() },
                        placeholder = { Text(t["inviteCode"], color = p.label2) },
                        singleLine = true,
                        colors = OutlinedTextFieldDefaults.colors(
                            focusedBorderColor = Accent,
                            unfocusedBorderColor = Color.Transparent,
                            focusedContainerColor = p.grouped,
                            unfocusedContainerColor = p.grouped,
                            focusedTextColor = p.label, unfocusedTextColor = p.label),
                        shape = RoundedCornerShape(12.dp), modifier = Modifier.weight(1f))
                    Spacer(Modifier.width(10.dp))
                    Button(onClick = {
                        scope.launch {
                            runCatching { Supabase.collabJoin(joinCode) }
                                .onSuccess { joinCode = ""; reload() }
                                .onFailure { error = it.message ?: "failed" }
                        }
                    }, colors = ButtonDefaults.buttonColors(containerColor = Accent),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.height(52.dp)) { Text(t["joinCode"]) }
                }
                if (error.isNotEmpty()) {
                    Spacer(Modifier.height(10.dp))
                    Text(error, color = Accent, fontSize = 14.sp,
                        modifier = Modifier.padding(horizontal = 20.dp))
                }
                Spacer(Modifier.height(14.dp))
                if (loading) LoadingBox()
                if (!loading && list.isEmpty()) EmptyState(Icons.Filled.Group, t["emptyPl"])
            }
        }
        items(list, key = { it.id }) { cp ->
            Column {
                Row(Modifier.fillMaxWidth().heightIn(min = 64.dp)
                    .clickable {
                        app.push(Route.CollabDetail(cp.id, cp.name, cp.inviteCode,
                            cp.ownerId == Supabase.userId))
                    }
                    .padding(horizontal = 20.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(52.dp).clip(RoundedCornerShape(8.dp))
                        .background(genreGradient(cp.name.hashCode())),
                        contentAlignment = Alignment.Center) {
                        Icon(Icons.Filled.Group, null, tint = Color.White)
                    }
                    Spacer(Modifier.width(12.dp))
                    Column(Modifier.weight(1f)) {
                        Text(cp.name, color = p.label, fontSize = 17.sp, maxLines = 1,
                            overflow = TextOverflow.Ellipsis)
                        Text(t["inviteCode"] + ": " + cp.inviteCode, color = p.label2,
                            fontSize = 14.sp)
                    }
                    Icon(Icons.Filled.ChevronRight, null, tint = p.label3)
                }
                HorizontalDivider(color = p.separator, thickness = 0.5.dp,
                    modifier = Modifier.padding(start = 84.dp))
            }
        }
    }
}

@Composable
fun CollabDetailScreen(app: AppState, id: String, name: String, code: String, owner: Boolean) {
    val p = LocalPalette.current
    val t = LocalStrings.current
    val scope = rememberCoroutineScope()
    val clipboard = LocalClipboardManager.current
    var tracks by remember(id) { mutableStateOf<List<Supabase.SharedTrack>>(emptyList()) }
    var loading by remember(id) { mutableStateOf(true) }
    fun reload() {
        scope.launch {
            tracks = runCatching { Supabase.collabTracks(id) }.getOrDefault(emptyList())
            loading = false
        }
    }
    LaunchedEffect(id) { reload() }
    val plain = tracks.map { it.track }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 170.dp)) {
        item {
            DetailTopBar(app)
            Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp),
                horizontalAlignment = Alignment.CenterHorizontally) {
                Box(Modifier.size(180.dp).clip(RoundedCornerShape(16.dp))
                    .background(genreGradient(name.hashCode())),
                    contentAlignment = Alignment.Center) {
                    Icon(Icons.Filled.Group, null, tint = Color.White,
                        modifier = Modifier.size(72.dp))
                }
                Spacer(Modifier.height(14.dp))
                Text(name, color = p.label, fontSize = 22.sp, fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(6.dp))
                Box(Modifier.clip(RoundedCornerShape(999.dp)).background(p.fill2)
                    .clickable {
                        clipboard.setText(AnnotatedString(code))
                        app.toast = code + " ✓"
                    }
                    .padding(horizontal = 16.dp, vertical = 8.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Filled.ContentCopy, null, tint = Accent,
                            modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(8.dp))
                        Text(t["inviteCode"] + ": " + code, color = p.label,
                            fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
                    }
                }
            }
            Spacer(Modifier.height(18.dp))
            if (plain.isNotEmpty()) {
                PlayShuffleButtons(
                    onPlay = { app.playResolved(scope, plain, 0) },
                    onShuffle = { app.playResolved(scope, plain.shuffled(), 0) })
                Spacer(Modifier.height(12.dp))
            }
            Row(Modifier.padding(horizontal = 20.dp),
                horizontalArrangement = Arrangement.spacedBy(18.dp)) {
                Text(t["retry"], color = Accent, fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.clickable { loading = true; reload() }
                        .padding(vertical = 8.dp))
                Text(if (owner) t["delete"] else t["remove"], color = Accent,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.clickable {
                        scope.launch {
                            runCatching {
                                if (owner) Supabase.collabDelete(id)
                                else Supabase.collabLeave(id)
                            }
                            app.pop()
                        }
                    }.padding(vertical = 8.dp))
            }
            Spacer(Modifier.height(6.dp))
            if (loading) LoadingBox()
            if (!loading && tracks.isEmpty()) EmptyState(Icons.Filled.MusicNote, t["emptyPl"])
        }
        items(tracks, key = { it.rowId }) { st ->
            TrackRow(st.track, app,
                { app.playResolved(scope, plain, plain.indexOf(st.track)) },
                trailing = {
                    if (owner || st.addedBy == Supabase.userId) {
                        IconButton(onClick = {
                            scope.launch {
                                runCatching { Supabase.collabRemove(st.rowId) }
                                reload()
                            }
                        }, modifier = Modifier.size(44.dp)) {
                            Icon(Icons.Filled.RemoveCircleOutline, t["remove"],
                                tint = p.label3)
                        }
                    }
                })
        }
    }
}
