package app.mjmusic.nativeapp

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

@Composable
fun SearchScreen(app: AppState) {
    val p = LocalPalette.current
    val t = LocalStrings.current
    var query by remember { mutableStateOf(app.searchSeed) }
    var songs by remember { mutableStateOf<List<Track>>(emptyList()) }
    var artists by remember { mutableStateOf<List<ArtistInfo>>(emptyList()) }
    var albums by remember { mutableStateOf<List<AlbumInfo>>(emptyList()) }
    var playlists by remember { mutableStateOf<List<PlaylistHit>>(emptyList()) }
    var suggestions by remember { mutableStateOf<List<String>>(emptyList()) }
    var filter by remember { mutableIntStateOf(0) } // 0 all 1 songs 2 artists 3 albums 4 playlists
    var loading by remember { mutableStateOf(false) }
    var searched by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    var job by remember { mutableStateOf<Job?>(null) }

    fun run(q: String) {
        if (q.isBlank()) return
        job?.cancel()
        loading = true; error = ""; searched = true; suggestions = emptyList()
        job = scope.launch {
            runCatching {
                coroutineScope {
                    val s = async { MusicApi.search(q, 30) }
                    val ar = async { runCatching { MusicApi.searchArtists(q, 12) }.getOrDefault(emptyList()) }
                    val al = async { runCatching { MusicApi.searchAlbums(q, 12) }.getOrDefault(emptyList()) }
                    val pl = async { runCatching { MusicApi.searchPlaylists(q, 12) }.getOrDefault(emptyList()) }
                    songs = s.await(); artists = ar.await(); albums = al.await(); playlists = pl.await()
                }
            }.onFailure { error = it.message ?: "search failed"; songs = emptyList() }
            loading = false
        }
    }

    LaunchedEffect(app.searchSeed) {
        if (app.searchSeed.isNotEmpty()) {
            query = app.searchSeed
            run(app.searchSeed)
            app.searchSeed = ""
        }
    }

    // Instant suggestions (debounced) from artist/song search.
    LaunchedEffect(query) {
        if (query.length < 2 || searched && songs.isNotEmpty()) {
            if (query.length < 2) suggestions = emptyList()
            return@LaunchedEffect
        }
        delay(350)
        val found = coroutineScope {
            val a = async { runCatching { MusicApi.searchArtists(query, 5) }.getOrDefault(emptyList()) }
            val s = async { runCatching { MusicApi.searchRaw(query, 8) }.getOrDefault(emptyList()) }
            a.await().map { it.name } + s.await().map { it.title }
        }
        suggestions = found.distinctBy { normKey(it) }.take(6)
    }

    Column(Modifier.fillMaxSize()) {
        LargeTitle(t.search, app, showBell = false)
        Row(
            Modifier.padding(horizontal = 20.dp).fillMaxWidth().height(44.dp)
                .clip(RoundedCornerShape(12.dp)).background(p.searchFill)
                .padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Icons.Filled.Search, null, tint = p.label2, modifier = Modifier.size(20.dp))
            Spacer(Modifier.width(8.dp))
            TextField(
                value = query,
                onValueChange = { query = it; searched = false },
                placeholder = { Text(t["searchPh"], color = p.label2, fontSize = 17.sp) },
                singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                keyboardActions = KeyboardActions(onSearch = { run(query) }),
                colors = TextFieldDefaults.colors(
                    focusedContainerColor = Color.Transparent,
                    unfocusedContainerColor = Color.Transparent,
                    focusedIndicatorColor = Color.Transparent,
                    unfocusedIndicatorColor = Color.Transparent,
                    focusedTextColor = p.label, unfocusedTextColor = p.label,
                    cursorColor = Accent),
                modifier = Modifier.weight(1f),
            )
            if (query.isNotEmpty()) {
                Icon(Icons.Filled.Cancel, "clear", tint = p.label3,
                    modifier = Modifier.size(22.dp).clickable {
                        query = ""; songs = emptyList(); artists = emptyList()
                        albums = emptyList(); playlists = emptyList(); searched = false
                    })
            }
        }
        Spacer(Modifier.height(12.dp))
        ChipRow(
            listOf(t["all"], t["songs"], t["artists"], t["albums"], t["playlists"]),
            filter) { filter = it }
        Spacer(Modifier.height(8.dp))

        when {
            loading -> LoadingBox()
            error.isNotEmpty() -> Column(Modifier.padding(20.dp)) {
                Text(t["error"], color = p.label2)
                Spacer(Modifier.height(8.dp))
                Text(t["retry"], color = Accent, fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.clickable { run(query) }.padding(vertical = 8.dp))
            }
            !searched && suggestions.isNotEmpty() -> LazyColumn(
                contentPadding = PaddingValues(bottom = 170.dp)) {
                items(suggestions) { s ->
                    Row(Modifier.fillMaxWidth().clickable { query = s; run(s) }
                        .padding(horizontal = 20.dp, vertical = 13.dp),
                        verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Filled.Search, null, tint = p.label3,
                            modifier = Modifier.size(20.dp))
                        Spacer(Modifier.width(14.dp))
                        Text(s, color = p.label, fontSize = 17.sp, maxLines = 1,
                            overflow = TextOverflow.Ellipsis)
                    }
                    HorizontalDivider(color = p.separator, thickness = 0.5.dp,
                        modifier = Modifier.padding(start = 54.dp))
                }
            }
            !searched -> BrowseGrid(app) { q -> query = q; run(q) }
            songs.isEmpty() && artists.isEmpty() && albums.isEmpty() && playlists.isEmpty() ->
                EmptyState(Icons.Filled.SearchOff, t["noResults"])
            else -> LazyColumn(contentPadding = PaddingValues(bottom = 170.dp)) {
                if ((filter == 0 || filter == 2) && artists.isNotEmpty()) {
                    if (filter == 0) item { SectionHeader(t["artists"]) }
                    items(artists.take(if (filter == 0) 4 else 20), key = { it.id + it.name }) { a ->
                        ArtistRow(a, app)
                    }
                }
                if ((filter == 0 || filter == 1) && songs.isNotEmpty()) {
                    if (filter == 0) item { SectionHeader(t["songs"]) }
                    items(songs, key = { it.id }) { track ->
                        TrackRow(track, app,
                            { app.player.play(songs, songs.indexOf(track), app) },
                            showAlbum = true)
                    }
                }
                if ((filter == 0 || filter == 3) && albums.isNotEmpty()) {
                    if (filter == 0) item { SectionHeader(t["albums"]) }
                    items(albums, key = { it.id + it.name }) { album -> AlbumRow(album, app) }
                }
                if ((filter == 0 || filter == 4) && playlists.isNotEmpty()) {
                    if (filter == 0) item { SectionHeader(t["playlists"]) }
                    items(playlists, key = { it.id }) { pl ->
                        PlaylistHitRow(pl, app)
                    }
                }
            }
        }
    }
}

@Composable
fun BrowseGrid(app: AppState, onQuery: (String) -> Unit) {
    val t = LocalStrings.current
    val p = LocalPalette.current
    LazyColumn(contentPadding = PaddingValues(bottom = 170.dp)) {
        item { SectionHeader(t["genres"]) }
        items(GENRES.chunked(2)) { pair ->
            Row(Modifier.padding(horizontal = 20.dp, vertical = 6.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                pair.forEach { (label, query) ->
                    Box(
                        Modifier.weight(1f).height(96.dp).clip(RoundedCornerShape(16.dp))
                            .background(genreGradient(label.hashCode()))
                            .clickable { app.push(Route.GenrePage(label, query)) }
                            .padding(14.dp),
                    ) {
                        Text(label, color = Color.White, fontSize = 18.sp,
                            fontWeight = FontWeight.Bold,
                            modifier = Modifier.align(Alignment.BottomStart))
                    }
                }
                if (pair.size == 1) Spacer(Modifier.weight(1f))
            }
        }
        if (app.store.history.isNotEmpty()) {
            item { SectionHeader(t["recently"]) }
            items(app.store.history.take(8).map { it.artist.split(",").first().trim() }
                .distinct()) { name ->
                Row(Modifier.fillMaxWidth().clickable { onQuery(name) }
                    .padding(horizontal = 20.dp, vertical = 13.dp),
                    verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Filled.History, null, tint = p.label3)
                    Spacer(Modifier.width(14.dp))
                    Text(name, color = p.label, fontSize = 17.sp)
                }
            }
        }
    }
}

@Composable
fun ArtistRow(a: ArtistInfo, app: AppState) {
    val p = LocalPalette.current
    val t = LocalStrings.current
    Column {
        Row(Modifier.fillMaxWidth().heightIn(min = 64.dp)
            .clickable { if (a.id.isNotEmpty()) app.push(Route.Artist(a.id, a.name)) }
            .padding(horizontal = 20.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically) {
            ArtworkImg(a.artwork, 52, circle = true)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(a.name, color = p.label, fontSize = 17.sp, maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false))
                    if (a.verified) { Spacer(Modifier.width(4.dp)); VerifiedBadge() }
                }
                Text(
                    if (a.followers > 0) fmtCount(a.followers) + " " + t["followers"]
                    else t["artists"],
                    color = p.label2, fontSize = 15.sp)
            }
            Icon(Icons.Filled.ChevronRight, null, tint = p.label3)
        }
        HorizontalDivider(color = p.separator, thickness = 0.5.dp,
            modifier = Modifier.padding(start = 84.dp))
    }
}

@Composable
fun PlaylistHitRow(pl: PlaylistHit, app: AppState) {
    val p = LocalPalette.current
    val t = LocalStrings.current
    val scope = rememberCoroutineScope()
    Column {
        Row(Modifier.fillMaxWidth().heightIn(min = 56.dp)
            .clickable {
                scope.launch {
                    val tracks = runCatching { MusicApi.playlistTracks(pl.id) }
                        .getOrDefault(emptyList())
                    if (tracks.isNotEmpty())
                        app.push(Route.TrackListPage(pl.name, tracks))
                    else app.toast = t["noResults"]
                }
            }
            .padding(horizontal = 20.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically) {
            ArtworkImg(pl.artwork, 44, 8)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(pl.name, color = p.label, fontSize = 17.sp, maxLines = 1,
                    overflow = TextOverflow.Ellipsis)
                Text("${pl.songCount} " + t["songs"], color = p.label2, fontSize = 15.sp)
            }
            Icon(Icons.Filled.ChevronRight, null, tint = p.label3)
        }
        HorizontalDivider(color = p.separator, thickness = 0.5.dp,
            modifier = Modifier.padding(start = 76.dp))
    }
}

/* ---------- artist page ---------- */

@Composable
fun ArtistScreen(app: AppState, id: String, name: String) {
    val p = LocalPalette.current
    val t = LocalStrings.current
    var page by remember(id) { mutableStateOf<MusicApi.ArtistPage?>(null) }
    var loading by remember(id) { mutableStateOf(true) }
    var error by remember(id) { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    LaunchedEffect(id) {
        runCatching { page = MusicApi.artistPage(id, name) }
            .onFailure { error = it.message ?: "failed" }
        loading = false
    }
    val pg = page
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 170.dp)) {
        item {
            Box(Modifier.fillMaxWidth().height(420.dp)) {
                if (pg != null) ArtworkImg(pg.artist.artwork, 400, 0, fill = true)
                else Box(Modifier.fillMaxSize().background(genreGradient(name.hashCode())))
                Box(Modifier.fillMaxSize().background(Brush.verticalGradient(
                    listOf(Color.Black.copy(alpha = 0.25f), Color.Transparent,
                        Color.Black.copy(alpha = 0.78f)))))
                Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp)) {
                    Box(Modifier.size(44.dp).clip(CircleShape)
                        .background(Color.White.copy(alpha = 0.18f))
                        .clickable { app.pop() }, contentAlignment = Alignment.Center) {
                        Icon(Icons.Filled.ChevronLeft, "back", tint = Color.White,
                            modifier = Modifier.size(26.dp))
                    }
                    Spacer(Modifier.weight(1f))
                    Box(Modifier.size(44.dp).clip(CircleShape)
                        .background(Color.White.copy(alpha = 0.18f))
                        .clickable {
                            val ctx = appContextHolder
                            if (ctx != null) {
                                val send = android.content.Intent(
                                    android.content.Intent.ACTION_SEND).setType("text/plain")
                                    .putExtra(android.content.Intent.EXTRA_TEXT,
                                        "$name\nhttps://mj-music-zeta.vercel.app")
                                ctx.startActivity(android.content.Intent.createChooser(
                                    send, t["share"]))
                            }
                        }, contentAlignment = Alignment.Center) {
                        Icon(Icons.Filled.Share, "share", tint = Color.White,
                            modifier = Modifier.size(20.dp))
                    }
                }
                Column(Modifier.align(Alignment.BottomCenter).padding(bottom = 22.dp),
                    horizontalAlignment = Alignment.CenterHorizontally) {
                    if (pg != null && pg.artist.followers > 0) {
                        Box(Modifier.clip(RoundedCornerShape(999.dp))
                            .background(Color.White.copy(alpha = 0.2f))
                            .padding(horizontal = 12.dp, vertical = 5.dp)) {
                            Text(fmtCount(pg.artist.followers) + " " + t["followers"],
                                color = Color.White, fontSize = 13.sp,
                                fontWeight = FontWeight.SemiBold)
                        }
                        Spacer(Modifier.height(10.dp))
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(pg?.artist?.name ?: name, color = Color.White, fontSize = 30.sp,
                            fontWeight = FontWeight.Bold, maxLines = 1,
                            overflow = TextOverflow.Ellipsis)
                        if (pg?.artist?.verified == true) {
                            Spacer(Modifier.width(6.dp)); VerifiedBadge(20)
                        }
                    }
                    Spacer(Modifier.height(14.dp))
                    Row(verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(18.dp)) {
                        Box(Modifier.size(44.dp).clip(CircleShape)
                            .background(Color.White.copy(alpha = 0.2f))
                            .clickable {
                                scope.launch {
                                    val tracks = runCatching { MusicApi.search(name, 20) }
                                        .getOrDefault(emptyList())
                                    if (tracks.isNotEmpty()) {
                                        app.player.play(tracks, 0, app)
                                        val s = MusicApi.suggestions(tracks.first())
                                        app.player.addMany(s, app)
                                    }
                                }
                            }, contentAlignment = Alignment.Center) {
                            Icon(Icons.Filled.Radio, null, tint = Color.White)
                        }
                        Box(Modifier.size(58.dp).clip(CircleShape).background(Color.White)
                            .clickable {
                                val songs = pg?.topSongs ?: emptyList()
                                if (songs.isNotEmpty()) app.player.play(songs, 0, app)
                            }, contentAlignment = Alignment.Center) {
                            Icon(Icons.Filled.PlayArrow, null, tint = Color.Black,
                                modifier = Modifier.size(32.dp))
                        }
                        Box(Modifier.size(44.dp).clip(CircleShape)
                            .background(Color.White.copy(alpha = 0.2f))
                            .clickable {
                                val songs = pg?.topSongs ?: emptyList()
                                if (songs.isNotEmpty()) {
                                    app.player.updateShuffle(true)
                                    app.player.play(songs.shuffled(), 0, app)
                                }
                            }, contentAlignment = Alignment.Center) {
                            Icon(Icons.Filled.Shuffle, null, tint = Color.White)
                        }
                    }
                }
            }
        }
        if (loading) item { LoadingBox() }
        if (error.isNotEmpty() && !loading) item {
            Text(t["error"], color = p.label2, modifier = Modifier.padding(20.dp))
        }
        if (pg != null) {
            pg.latest?.let { latest ->
                item { SectionHeader(t["latestRelease"]) }
                item { AlbumRow(latest, app) }
            }
            if (pg.topSongs.isNotEmpty()) {
                item { SectionHeader(t["topSongs"]) }
                items(pg.topSongs.take(10), key = { it.id }) { track ->
                    TrackRow(track, app,
                        { app.player.play(pg.topSongs, pg.topSongs.indexOf(track), app) },
                        rank = pg.topSongs.indexOf(track) + 1)
                }
            }
            if (pg.albums.isNotEmpty()) {
                item { SectionHeader(t["discography"]) }
                item { AlbumShelf(pg.albums, app) }
            }
            if (pg.singles.isNotEmpty()) {
                item { SectionHeader(t["singles"]) }
                item { AlbumShelf(pg.singles, app) }
            }
            if (pg.similar.isNotEmpty()) {
                item { SectionHeader(t["similar"]) }
                item { ArtistShelf(pg.similar, app) }
            }
        }
    }
}

/* ---------- album page ---------- */

@Composable
fun AlbumScreen(app: AppState, id: String, name: String, artist: String, artwork: String) {
    val p = LocalPalette.current
    val t = LocalStrings.current
    var page by remember(id) { mutableStateOf<MusicApi.AlbumPage?>(null) }
    var loading by remember(id) { mutableStateOf(true) }
    val scope = rememberCoroutineScope()
    LaunchedEffect(id) {
        page = runCatching { MusicApi.albumPage(id) }.getOrNull()
        loading = false
    }
    val album = page?.album
    val songs = page?.songs ?: emptyList()
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 170.dp)) {
        item {
            DetailTopBar(app)
            Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp),
                horizontalAlignment = Alignment.CenterHorizontally) {
                ArtworkImg(album?.artwork?.ifEmpty { artwork } ?: artwork, 260, 16)
                Spacer(Modifier.height(16.dp))
                Text(album?.name ?: name, color = p.label, fontSize = 22.sp,
                    fontWeight = FontWeight.Bold, maxLines = 2,
                    overflow = TextOverflow.Ellipsis)
                Spacer(Modifier.height(4.dp))
                Text(album?.artist?.ifEmpty { artist } ?: artist, color = Accent,
                    fontSize = 17.sp, fontWeight = FontWeight.Medium,
                    modifier = Modifier.clickable {
                        val aid = album?.artistId ?: ""
                        if (aid.isNotEmpty()) app.push(Route.Artist(aid, artist))
                        else { app.searchSeed = artist; app.tab = 4 }
                    })
                val meta = listOfNotNull(
                    album?.year?.ifEmpty { null },
                    if (songs.isNotEmpty()) "${songs.size} " + t["songs"] else null,
                ).joinToString(" · ")
                if (meta.isNotEmpty()) {
                    Spacer(Modifier.height(4.dp))
                    Text(meta, color = p.label2, fontSize = 14.sp)
                }
            }
            Spacer(Modifier.height(18.dp))
            if (songs.isNotEmpty()) {
                PlayShuffleButtons(
                    onPlay = { app.player.play(songs, 0, app) },
                    onShuffle = {
                        app.player.updateShuffle(true)
                        app.player.play(songs.shuffled(), 0, app)
                    })
                Spacer(Modifier.height(12.dp))
                Row(Modifier.padding(horizontal = 20.dp)) {
                    Text(t["downloadAll"], color = Accent, fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.clickable {
                            val ctx = appContextHolder ?: return@clickable
                            songs.forEach { track -> app.downloadTrack(scope, ctx, track) }
                        }.padding(vertical = 8.dp))
                }
            }
        }
        if (loading) item { LoadingBox() }
        if (!loading && songs.isEmpty()) item { EmptyState(Icons.Filled.Album, t["noResults"]) }
        items(songs, key = { it.id }) { track ->
            TrackRow(track, app, { app.player.play(songs, songs.indexOf(track), app) },
                rank = songs.indexOf(track) + 1)
        }
    }
}

/** Set by MainActivity so sheets/pages can start intents. */
var appContextHolder: android.content.Context? = null
