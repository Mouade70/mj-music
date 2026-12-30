package app.mjmusic.nativeapp

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import java.util.Calendar

private fun greetingKey(): String = when (Calendar.getInstance().get(Calendar.HOUR_OF_DAY)) {
    in 5..11 -> "goodMorning"
    in 12..17 -> "goodAfternoon"
    else -> "goodEvening"
}

@Composable
fun HomeScreen(app: AppState) {
    val p = LocalPalette.current
    val t = LocalStrings.current
    var trending by remember { mutableStateOf<List<Track>>(emptyList()) }
    var arabic by remember { mutableStateOf<List<Track>>(emptyList()) }
    var maghrebi by remember { mutableStateOf<List<Track>>(emptyList()) }
    var newAlbums by remember { mutableStateOf<List<AlbumInfo>>(emptyList()) }
    var dailyMix by remember { mutableStateOf<List<Track>>(emptyList()) }
    var becauseArtist by remember { mutableStateOf("") }
    var because by remember { mutableStateOf<List<Track>>(emptyList()) }
    var popularArtists by remember { mutableStateOf<List<ArtistInfo>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    val refreshKey = app.refresh

    fun load() {
        loading = true; error = ""
        scope.launch {
            runCatching {
                coroutineScope {
                    val chart = async { runCatching { MusicApi.globalChart(18) }.getOrDefault(emptyList()) }
                    val ar = async {
                        runCatching { MusicApi.search("Amr Diab OR Sherine OR Nancy Ajram", 15) }
                            .getOrDefault(emptyList())
                            .ifEmpty { runCatching { MusicApi.search("Amr Diab", 15) }.getOrDefault(emptyList()) }
                    }
                    val mg = async {
                        runCatching { MusicApi.search("Soolking", 10) }.getOrDefault(emptyList()) +
                            runCatching { MusicApi.search("Cheb Khaled", 10) }.getOrDefault(emptyList())
                    }
                    val albums = async { runCatching { MusicApi.newReleaseAlbums(16) }.getOrDefault(emptyList()) }
                    val taste = app.store.tasteArtists(3)
                    val mix = async {
                        if (taste.isEmpty()) emptyList()
                        else taste.map { a ->
                            async { runCatching { MusicApi.searchRaw(a, 12) }.getOrDefault(emptyList()) }
                        }.awaitAll().flatten()
                            .let { MusicApi.dedupe(it).shuffled().take(20) }
                    }
                    val artists = async {
                        listOf("The Weeknd", "Adele", "Ed Sheeran", "Billie Eilish",
                            "Amr Diab", "Soolking", "Dua Lipa", "Bruno Mars").map { name ->
                            async {
                                runCatching { MusicApi.searchArtists(name, 3) }.getOrDefault(emptyList())
                                    .firstOrNull { primaryArtist(it.name) == primaryArtist(name) }
                            }
                        }.awaitAll().filterNotNull()
                    }
                    trending = chart.await()
                    arabic = ar.await()
                    maghrebi = MusicApi.dedupe(mg.await())
                    newAlbums = albums.await()
                    dailyMix = mix.await()
                    popularArtists = artists.await()
                    val favArtist = app.store.tasteArtists(1).firstOrNull()
                    if (!favArtist.isNullOrEmpty()) {
                        becauseArtist = favArtist
                        val similar = MusicApi.similarArtists(favArtist).take(2)
                        because = if (similar.isNotEmpty()) {
                            similar.map { s ->
                                async { runCatching { MusicApi.searchRaw(s, 10) }.getOrDefault(emptyList()) }
                            }.awaitAll().flatten().let { MusicApi.dedupe(it).take(15) }
                        } else {
                            runCatching { MusicApi.suggestions(
                                app.store.history.firstOrNull() ?: app.store.favorites.first(), 15) }
                                .getOrDefault(emptyList())
                        }
                    }
                }
                if (trending.isEmpty() && arabic.isEmpty()) error = "network"
            }.onFailure { error = it.message ?: "network" }
            loading = false
        }
    }
    LaunchedEffect(Unit) { load() }

    val name = Supabase.name.ifEmpty { app.prefs.displayName }
    val topPicks = remember(trending, refreshKey) {
        val pool = (app.store.history.take(4) + app.store.favorites.take(4) + trending)
        MusicApi.dedupe(pool).take(8)
    }

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 170.dp)) {
        item {
            LargeTitle(t.home, app, showBell = true)
            Text(
                t[greetingKey()] + if (name.isNotEmpty()) ", $name" else "",
                color = p.label2, fontSize = 17.sp,
                modifier = Modifier.padding(horizontal = 20.dp, vertical = 2.dp))
            if (app.announcement.isNotEmpty()) {
                Spacer(Modifier.height(10.dp))
                Row(
                    Modifier.padding(horizontal = 20.dp).fillMaxWidth()
                        .clip(RoundedCornerShape(16.dp)).background(p.grouped)
                        .clickable { app.push(Route.Notifications) }.padding(14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.Filled.Campaign, null, tint = Accent)
                    Spacer(Modifier.width(10.dp))
                    Text(app.announcement, color = p.label, fontSize = 15.sp,
                        maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
            }
        }
        if (loading && trending.isEmpty()) item { LoadingBox() }
        if (error.isNotEmpty() && !loading) item {
            Column(Modifier.padding(20.dp)) {
                Text(t["error"], color = p.label2)
                Spacer(Modifier.height(8.dp))
                Text(t["retry"], color = Accent, fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.clickable { load() }.padding(vertical = 8.dp))
            }
        }
        if (topPicks.isNotEmpty()) {
            item { SectionHeader(t["topPicks"]) }
            item {
                LazyRow(contentPadding = PaddingValues(horizontal = 20.dp),
                    horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    items(topPicks, key = { it.id }) { track ->
                        TopPickCard(track, app,
                            kicker = if (app.store.history.any { it.id == track.id })
                                t["recently"] else t["madeForYou"]) {
                            app.player.play(topPicks, topPicks.indexOf(track), app)
                        }
                    }
                }
            }
        }
        if (app.store.history.isNotEmpty()) {
            item {
                SectionHeader(t["recently"]) {
                    app.push(Route.TrackListPage(t["recently"], app.store.history.toList()))
                }
            }
            item { TrackShelf(app.store.history.take(12), app) }
        }
        if (dailyMix.isNotEmpty()) {
            item {
                SectionHeader(t["dailyMix"]) {
                    app.push(Route.TrackListPage(t["dailyMix"], dailyMix))
                }
            }
            item { TrackShelf(dailyMix.take(12), app) }
        }
        if (trending.isNotEmpty()) {
            item {
                SectionHeader(t["topCharts"]) {
                    app.push(Route.TrackListPage(t["topCharts"], trending))
                }
            }
            items(trending.take(8), key = { it.id }) { track ->
                TrackRow(track, app,
                    { app.player.play(trending, trending.indexOf(track), app) },
                    rank = trending.indexOf(track) + 1)
            }
        }
        if (because.isNotEmpty()) {
            item { SectionHeader(t["because"] + " " + becauseArtist) }
            item { TrackShelf(because.take(12), app) }
        }
        if (arabic.isNotEmpty()) {
            item {
                SectionHeader(t["arabic"]) {
                    app.push(Route.TrackListPage(t["arabic"], arabic))
                }
            }
            item { TrackShelf(arabic.take(12), app) }
        }
        if (maghrebi.isNotEmpty()) {
            item { SectionHeader("Maghreb") }
            items(maghrebi.take(6), key = { it.id }) { track ->
                TrackRow(track, app, { app.player.play(maghrebi, maghrebi.indexOf(track), app) })
            }
        }
        if (newAlbums.isNotEmpty()) {
            item { SectionHeader(t["newReleases"]) }
            item { AlbumShelf(newAlbums, app) }
        }
        if (popularArtists.isNotEmpty()) {
            item { SectionHeader(t["popularArtists"]) }
            item { ArtistShelf(popularArtists, app) }
        }
        item { Spacer(Modifier.height(20.dp)) }
    }
}

@Composable
fun TopPickCard(track: Track, app: AppState, kicker: String, onPlay: () -> Unit) {
    Box(
        Modifier.width(320.dp).height(380.dp).clip(RoundedCornerShape(16.dp))
            .clickable { onPlay() },
    ) {
        ArtworkImg(track.artwork, 320, 16, fill = true)
        Box(Modifier.fillMaxSize().background(
            Brush.verticalGradient(listOf(Color.Transparent, Color.Black.copy(alpha = 0.72f)),
                startY = 180f)))
        Column(Modifier.align(Alignment.BottomStart).padding(18.dp)) {
            Text(kicker, color = Color.White.copy(alpha = 0.78f), fontSize = 15.sp,
                fontWeight = FontWeight.Medium)
            Spacer(Modifier.height(2.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(track.title, color = Color.White, fontSize = 19.sp,
                    fontWeight = FontWeight.Bold, maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false))
                if (track.verified) { Spacer(Modifier.width(5.dp)); VerifiedBadge(16) }
            }
            Text(track.artist, color = Color.White.copy(alpha = 0.88f), fontSize = 16.sp,
                maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Box(
            Modifier.align(Alignment.BottomEnd).padding(16.dp).size(48.dp)
                .clip(androidx.compose.foundation.shape.CircleShape)
                .background(Color.White.copy(alpha = 0.22f)),
            contentAlignment = Alignment.Center,
        ) {
            Icon(Icons.Filled.PlayArrow, null, tint = Color.White,
                modifier = Modifier.size(28.dp))
        }
    }
}

@Composable
fun NewScreen(app: AppState) {
    val t = LocalStrings.current
    var albums by remember { mutableStateOf<List<AlbumInfo>>(emptyList()) }
    var trending by remember { mutableStateOf<List<Track>>(emptyList()) }
    var arabicNew by remember { mutableStateOf<List<Track>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    LaunchedEffect(Unit) {
        coroutineScope {
            val a = async { runCatching { MusicApi.newReleaseAlbums(24) }.getOrDefault(emptyList()) }
            val c = async { runCatching { MusicApi.globalChart(20) }.getOrDefault(emptyList()) }
            val ar = async {
                runCatching { MusicApi.search("Mohamed Ramadan", 10) }.getOrDefault(emptyList()) +
                    runCatching { MusicApi.search("Tamer Hosny", 10) }.getOrDefault(emptyList())
            }
            albums = a.await(); trending = c.await()
            arabicNew = MusicApi.dedupe(ar.await())
        }
        loading = false
    }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 170.dp)) {
        item { LargeTitle(t.newTab, app, showBell = true) }
        if (loading) item { LoadingBox() }
        if (albums.isNotEmpty()) {
            item { SectionHeader(t["newReleases"]) }
            item { AlbumShelf(albums.take(12), app, 176) }
            items(albums.drop(12), key = { it.id + it.name }) { album ->
                AlbumRow(album, app)
            }
        }
        if (trending.isNotEmpty()) {
            item { SectionHeader(t["trending"]) }
            items(trending.take(10), key = { it.id }) { track ->
                TrackRow(track, app,
                    { app.player.play(trending, trending.indexOf(track), app) },
                    rank = trending.indexOf(track) + 1)
            }
        }
        if (arabicNew.isNotEmpty()) {
            item { SectionHeader(t["arabic"]) }
            item { TrackShelf(arabicNew.take(12), app) }
        }
    }
}

@Composable
fun AlbumRow(album: AlbumInfo, app: AppState) {
    val p = LocalPalette.current
    Column {
        Row(Modifier.fillMaxWidth().heightIn(min = 56.dp)
            .clickable { openAlbumInfo(app, album) }
            .padding(horizontal = 20.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically) {
            ArtworkImg(album.artwork, 44, 8)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(album.name, color = p.label, fontSize = 17.sp, maxLines = 1,
                    overflow = TextOverflow.Ellipsis)
                Text(listOf(album.artist, album.year).filter { it.isNotEmpty() }
                    .joinToString(" · "), color = p.label2, fontSize = 15.sp,
                    maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Icon(Icons.Filled.ChevronRight, null, tint = p.label3)
        }
        androidx.compose.material3.HorizontalDivider(color = p.separator, thickness = 0.5.dp,
            modifier = Modifier.padding(start = 76.dp))
    }
}

val GENRES = listOf(
    "Pop" to "pop hits", "Hip-Hop" to "hip hop", "R&B" to "rnb soul",
    "Rock" to "rock classics", "Electronic" to "electronic dance",
    "Jazz" to "jazz", "Classical" to "classical piano",
    "Raï" to "rai cheb", "Chaabi" to "chaabi algerien",
    "Arabic Pop" to "arabic pop", "Latin" to "latin pop",
    "Afrobeats" to "afrobeats", "K-Pop" to "kpop", "Indie" to "indie",
    "Metal" to "metal", "Country" to "country",
)

@Composable
fun RadioScreen(app: AppState) {
    val p = LocalPalette.current
    val t = LocalStrings.current
    val scope = rememberCoroutineScope()
    var stationTracks by remember { mutableStateOf<List<Track>>(emptyList()) }
    LaunchedEffect(Unit) {
        val taste = app.store.tasteArtists(2)
        stationTracks = if (taste.isNotEmpty()) {
            taste.map { a ->
                async { runCatching { MusicApi.searchRaw(a, 12) }.getOrDefault(emptyList()) }
            }.let { jobs -> coroutineScope { jobs.awaitAll() } }
                .flatten().let { MusicApi.dedupe(it).shuffled().take(20) }
        } else runCatching { MusicApi.globalChart(15) }.getOrDefault(emptyList())
    }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 170.dp)) {
        item { LargeTitle(t.radio, app, showBell = true) }
        item {
            Box(
                Modifier.padding(horizontal = 20.dp, vertical = 8.dp).fillMaxWidth()
                    .height(180.dp).clip(RoundedCornerShape(16.dp))
                    .background(genreGradient(0))
                    .clickable {
                        if (stationTracks.isNotEmpty())
                            app.player.play(stationTracks.shuffled(), 0, app)
                    }
                    .padding(20.dp),
            ) {
                Column(Modifier.align(Alignment.BottomStart)) {
                    Icon(Icons.Filled.Radio, null, tint = Color.White,
                        modifier = Modifier.size(36.dp))
                    Spacer(Modifier.height(8.dp))
                    Text(t["yourStation"], color = Color.White, fontSize = 24.sp,
                        fontWeight = FontWeight.Bold)
                    val taste = app.store.tasteArtists(3)
                    if (taste.isNotEmpty()) Text(taste.joinToString(" · "),
                        color = Color.White.copy(alpha = 0.85f), fontSize = 15.sp,
                        maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                Box(Modifier.align(Alignment.BottomEnd).size(52.dp)
                    .clip(androidx.compose.foundation.shape.CircleShape)
                    .background(Color.White), contentAlignment = Alignment.Center) {
                    Icon(Icons.Filled.PlayArrow, null, tint = Color.Black,
                        modifier = Modifier.size(30.dp))
                }
            }
        }
        if (stationTracks.isNotEmpty()) {
            item { SectionHeader(t["stations"]) }
            items(stationTracks.take(6), key = { it.id }) { track ->
                TrackRow(track, app,
                    { app.player.play(stationTracks, stationTracks.indexOf(track), app) })
            }
        }
        item { SectionHeader(t["genres"]) }
        items(GENRES.chunked(2)) { pair ->
            Row(Modifier.padding(horizontal = 20.dp, vertical = 6.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                pair.forEachIndexed { i, (label, query) ->
                    Box(
                        Modifier.weight(1f).height(96.dp).clip(RoundedCornerShape(16.dp))
                            .background(genreGradient(GENRES.indexOf(pair[i]) + i))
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
        item { Spacer(Modifier.height(12.dp)) }
        item {
            Text(t["arabic"], color = p.label2, fontSize = 13.sp,
                modifier = Modifier.padding(horizontal = 20.dp))
        }
        items(listOf("Cheb Khaled", "Soolking", "Amr Diab", "Sherine", "Saad Lamjarred")) { name ->
            Row(Modifier.fillMaxWidth().clickable {
                scope.launch {
                    val tracks = runCatching { MusicApi.search(name, 20) }.getOrDefault(emptyList())
                    if (tracks.isNotEmpty()) app.player.play(tracks, 0, app)
                }
            }.padding(horizontal = 20.dp, vertical = 14.dp),
                verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Filled.Radio, null, tint = Accent)
                Spacer(Modifier.width(14.dp))
                Text(name + " " + t.radio, color = p.label, fontSize = 17.sp)
            }
        }
    }
}

@Composable
fun GenrePageScreen(app: AppState, title: String, query: String) {
    var tracks by remember(query) { mutableStateOf<List<Track>>(emptyList()) }
    var loading by remember(query) { mutableStateOf(true) }
    LaunchedEffect(query) {
        tracks = runCatching { MusicApi.search(query, 30) }.getOrDefault(emptyList())
        loading = false
    }
    TrackListPageContent(app, title, tracks, loading)
}

@Composable
fun TrackListPageContent(app: AppState, title: String, tracks: List<Track>,
                         loading: Boolean = false) {
    val p = LocalPalette.current
    val t = LocalStrings.current
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 170.dp)) {
        item {
            DetailTopBar(app, title)
            Text(title, fontSize = 28.sp, fontWeight = FontWeight.Bold, color = p.label,
                modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp))
            Text("${tracks.size} " + t["songs"], color = p.label2, fontSize = 15.sp,
                modifier = Modifier.padding(horizontal = 20.dp))
            Spacer(Modifier.height(14.dp))
            if (tracks.isNotEmpty()) PlayShuffleButtons(
                onPlay = { app.player.play(tracks, 0, app) },
                onShuffle = {
                    app.player.updateShuffle(true)
                    app.player.play(tracks.shuffled(), 0, app)
                })
            Spacer(Modifier.height(10.dp))
        }
        if (loading) item { LoadingBox() }
        if (!loading && tracks.isEmpty()) item { EmptyState(Icons.Filled.MusicOff, t["noResults"]) }
        items(tracks, key = { it.id }) { track ->
            TrackRow(track, app, { app.player.play(tracks, tracks.indexOf(track), app) })
        }
    }
}

@Composable
fun DetailTopBar(app: AppState, title: String = "") {
    val p = LocalPalette.current
    Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(44.dp).glass(999).clickable { app.pop() },
            contentAlignment = Alignment.Center) {
            Icon(Icons.Filled.ChevronLeft, "back", tint = p.label,
                modifier = Modifier.size(26.dp))
        }
        Spacer(Modifier.weight(1f))
        if (title.isNotEmpty()) Text(title, color = p.label, fontWeight = FontWeight.SemiBold,
            fontSize = 16.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Spacer(Modifier.weight(1f))
        Spacer(Modifier.width(44.dp))
    }
}

@Composable
fun NotificationsScreen(app: AppState) {
    val p = LocalPalette.current
    val t = LocalStrings.current
    var fresh by remember { mutableStateOf<List<Track>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    LaunchedEffect(Unit) {
        val artists = app.store.tasteArtists(4)
        fresh = if (artists.isEmpty()) emptyList() else coroutineScope {
            artists.map { a ->
                async {
                    runCatching { MusicApi.searchRaw(a, 10) }.getOrDefault(emptyList())
                        .filter { primaryArtist(it.artist) == primaryArtist(a) }
                        .sortedByDescending { it.year.toIntOrNull() ?: 0 }.take(2)
                }
            }.awaitAll().flatten()
        }.let { MusicApi.dedupe(it) }
        loading = false
    }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 170.dp)) {
        item {
            DetailTopBar(app)
            Text(t["notifications"], fontSize = 34.sp, fontWeight = FontWeight.Bold,
                color = p.label, modifier = Modifier.padding(horizontal = 20.dp))
            Spacer(Modifier.height(12.dp))
        }
        if (app.announcement.isNotEmpty()) item {
            Row(Modifier.padding(horizontal = 20.dp).fillMaxWidth()
                .clip(RoundedCornerShape(16.dp)).background(p.grouped).padding(16.dp),
                verticalAlignment = Alignment.Top) {
                Icon(Icons.Filled.Campaign, null, tint = Accent)
                Spacer(Modifier.width(12.dp))
                Column {
                    Text(t["announcement"], color = p.label,
                        fontWeight = FontWeight.SemiBold, fontSize = 16.sp)
                    Spacer(Modifier.height(4.dp))
                    Text(app.announcement, color = p.label2, fontSize = 15.sp)
                }
            }
            Spacer(Modifier.height(8.dp))
        }
        if (loading) item { LoadingBox() }
        if (!loading && fresh.isEmpty() && app.announcement.isEmpty()) item {
            EmptyState(Icons.Filled.NotificationsOff, t["notifications"])
        }
        if (fresh.isNotEmpty()) {
            item { SectionHeader(t["latestRelease"]) }
            items(fresh, key = { it.id }) { track ->
                TrackRow(track, app, { app.player.play(fresh, fresh.indexOf(track), app) },
                    showAlbum = true)
            }
        }
    }
}
