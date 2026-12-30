package app.mjmusic.nativeapp

import android.content.Intent
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.sqrt

@Composable
fun MiniPlayer(app: AppState) {
    val p = LocalPalette.current
    val track = app.player.current ?: return
    Box(
        Modifier.fillMaxWidth().padding(horizontal = 21.dp)
            .height(52.dp).glass(999)
            .clickable { app.showPlayer = true }
            .pointerInput(track.id) {
                var total = 0f
                detectHorizontalDragGestures(
                    onDragStart = { total = 0f },
                    onHorizontalDrag = { _, amount -> total += amount },
                    onDragEnd = {
                        if (total < -60) app.player.controller?.seekToNextMediaItem()
                        else if (total > 60) app.player.controller?.seekToPreviousMediaItem()
                    },
                )
            }
            .padding(horizontal = 8.dp),
    ) {
        Row(Modifier.fillMaxSize(), verticalAlignment = Alignment.CenterVertically) {
            ArtworkImg(track.artwork, 36, 6)
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(track.title, color = p.label, fontSize = 15.sp, lineHeight = 19.sp,
                        fontWeight = FontWeight.SemiBold, maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false))
                    if (track.verified) { Spacer(Modifier.width(3.dp)); VerifiedBadge(12) }
                }
                Text(track.artist, color = p.label2, fontSize = 13.sp, lineHeight = 17.sp,
                    maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            IconButton(onClick = { app.player.toggle() }, modifier = Modifier.size(44.dp)) {
                Icon(if (app.player.playing) Icons.Filled.Pause else Icons.Filled.PlayArrow,
                    "play/pause", tint = p.label, modifier = Modifier.size(30.dp))
            }
            IconButton(onClick = { app.player.controller?.seekToNextMediaItem() },
                modifier = Modifier.size(44.dp)) {
                Icon(Icons.Filled.SkipNext, "next", tint = p.label,
                    modifier = Modifier.size(30.dp))
            }
        }
        val frac = if (app.player.durationMs > 0)
            (app.player.positionMs.toFloat() / app.player.durationMs).coerceIn(0f, 1f) else 0f
        Box(Modifier.align(Alignment.BottomStart).fillMaxWidth(frac).height(2.5.dp)
            .clip(RoundedCornerShape(999.dp)).background(Accent))
    }
}

@Composable
fun PlayerScreen(app: AppState) {
    val track = app.player.current ?: return
    val strings = LocalStrings.current
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var mode by remember { mutableIntStateOf(0) } // 0 artwork 1 lyrics 2 queue
    var lyrics by remember(track.id) { mutableStateOf<List<MusicApi.LyricLine>>(emptyList()) }
    var lyricsLoading by remember(track.id) { mutableStateOf(false) }
    var lyricsTried by remember(track.id) { mutableStateOf(false) }
    var scrubbing by remember { mutableStateOf<Float?>(null) }
    var fav by remember(track.id, app.refresh) { mutableStateOf(app.store.isFavorite(track)) }
    val listState = rememberLazyListState()

    // Fast clock while lyrics open (word-by-word), slow otherwise.
    var fastPos by remember(track.id) { mutableStateOf(app.player.positionMs) }
    LaunchedEffect(mode, track.id) {
        while (true) {
            fastPos = app.player.controller?.currentPosition ?: app.player.positionMs
            delay(if (mode == 1) 50 else 400)
        }
    }
    val offset = app.prefs.lyricsOffsetMs.toLong()
    val activeLine = lyrics.indexOfLast { it.timeMs <= fastPos + offset }
    LaunchedEffect(activeLine, mode) {
        if (mode == 1 && activeLine >= 0) {
            runCatching { listState.animateScrollToItem(maxOf(0, activeLine - 1)) }
        }
    }
    fun loadLyrics() {
        if (lyricsTried || lyricsLoading) return
        lyricsLoading = true; lyricsTried = true
        scope.launch {
            lyrics = runCatching { MusicApi.lyrics(track) }.getOrDefault(emptyList())
            lyricsLoading = false
        }
    }

    var backdrop by remember(track.artwork) { mutableStateOf<android.graphics.Bitmap?>(null) }
    LaunchedEffect(track.artwork) { backdrop = Artwork.load(track.artwork) }
    val artScale by animateFloatAsState(
        targetValue = if (app.player.playing) 1f else 0.93f,
        animationSpec = spring(dampingRatio = 0.72f, stiffness = 220f),
        label = "artScale")

    Box(Modifier.fillMaxSize().background(Color.Black)
        .pointerInput(Unit) {
            var total = 0f
            detectVerticalDragGestures(
                onDragStart = { total = 0f },
                onVerticalDrag = { _, amount -> total += amount },
                onDragEnd = { if (total > 120) app.showPlayer = false },
            )
        }) {
        val b = backdrop
        if (b != null) {
            androidx.compose.foundation.Image(
                b.asImageBitmap(), null,
                Modifier.fillMaxSize().scale(1.25f).blur(64.dp),
                contentScale = ContentScale.Crop)
        } else {
            Box(Modifier.fillMaxSize().background(genreGradient(track.title.hashCode())))
        }
        Box(Modifier.fillMaxSize().background(
            Brush.verticalGradient(listOf(
                Color.Black.copy(alpha = 0.35f),
                Color.Black.copy(alpha = 0.55f),
                Color.Black.copy(alpha = 0.82f)))))

        Column(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding()
            .padding(horizontal = 24.dp)) {
            Row(Modifier.fillMaxWidth().padding(top = 6.dp),
                verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = { app.showPlayer = false }) {
                    Icon(Icons.Filled.KeyboardArrowDown, "close", tint = Color.White,
                        modifier = Modifier.size(32.dp))
                }
                Spacer(Modifier.weight(1f))
                Text(track.album.ifEmpty { "MJ Music" },
                    color = Color.White.copy(alpha = 0.7f), fontSize = 14.sp,
                    maxLines = 1, overflow = TextOverflow.Ellipsis)
                Spacer(Modifier.weight(1f))
                IconButton(onClick = { app.menuTrack = track }) {
                    Icon(Icons.Filled.MoreHoriz, "more", tint = Color.White)
                }
            }

            when (mode) {
                1 -> {
                    Row(Modifier.fillMaxWidth().padding(vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically) {
                        ArtworkImg(track.artwork, 44, 8)
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f)) {
                            Text(track.title, color = Color.White, fontSize = 16.sp,
                                fontWeight = FontWeight.SemiBold, maxLines = 1,
                                overflow = TextOverflow.Ellipsis)
                            Text(track.artist, color = Color.White.copy(alpha = 0.7f),
                                fontSize = 14.sp, maxLines = 1,
                                overflow = TextOverflow.Ellipsis)
                        }
                    }
                    Box(Modifier.weight(1f).fillMaxWidth()) {
                        when {
                            lyricsLoading -> CircularProgressIndicator(color = Accent,
                                modifier = Modifier.align(Alignment.Center))
                            lyrics.isEmpty() -> Text(strings["noLyrics"],
                                color = Color.White.copy(alpha = 0.7f), fontSize = 17.sp,
                                modifier = Modifier.align(Alignment.Center))
                            else -> LazyColumn(state = listState,
                                modifier = Modifier.fillMaxSize(),
                                contentPadding = PaddingValues(vertical = 140.dp)) {
                                itemsIndexed(lyrics) { i, line ->
                                    val nextMs = lyrics.getOrNull(i + 1)?.timeMs
                                        ?: (line.timeMs + 5000)
                                    LyricLineView(
                                        line = line, nextMs = nextMs,
                                        active = i == activeLine,
                                        past = i < activeLine,
                                        positionMs = fastPos + offset,
                                        scale = app.prefs.lyricsScale,
                                        onTap = {
                                            app.player.controller?.seekTo(
                                                (line.timeMs - offset).coerceAtLeast(0))
                                        })
                                }
                            }
                        }
                    }
                }
                2 -> {
                    Text(strings["queue"], color = Color.White, fontSize = 20.sp,
                        fontWeight = FontWeight.Bold,
                        modifier = Modifier.padding(vertical = 10.dp))
                    LazyColumn(Modifier.weight(1f)) {
                        itemsIndexed(app.player.queue) { i, qt ->
                            Row(
                                Modifier.fillMaxWidth()
                                    .clip(RoundedCornerShape(12.dp))
                                    .background(if (i == app.player.index)
                                        Color.White.copy(alpha = 0.14f) else Color.Transparent)
                                    .clickable { app.player.jumpTo(i) }
                                    .padding(horizontal = 10.dp, vertical = 7.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                if (i == app.player.index) {
                                    Icon(Icons.Filled.GraphicEq, null, tint = Accent,
                                        modifier = Modifier.size(20.dp))
                                    Spacer(Modifier.width(8.dp))
                                }
                                ArtworkImg(qt.artwork, 44, 8)
                                Spacer(Modifier.width(12.dp))
                                Column(Modifier.weight(1f)) {
                                    Text(qt.title,
                                        color = if (i == app.player.index) Accent else Color.White,
                                        fontSize = 16.sp, maxLines = 1,
                                        overflow = TextOverflow.Ellipsis)
                                    Text(qt.artist, color = Color.White.copy(alpha = 0.65f),
                                        fontSize = 14.sp, maxLines = 1,
                                        overflow = TextOverflow.Ellipsis)
                                }
                                if (i != app.player.index) {
                                    IconButton(onClick = { app.player.removeAt(i) }) {
                                        Icon(Icons.Filled.Close, "remove",
                                            tint = Color.White.copy(alpha = 0.6f))
                                    }
                                }
                            }
                        }
                    }
                }
                else -> {
                    Spacer(Modifier.height(14.dp))
                    Box(Modifier.fillMaxWidth().weight(1f),
                        contentAlignment = Alignment.Center) {
                        Box(Modifier.scale(artScale)
                            .pointerInput(track.id) {
                                var total = 0f
                                detectHorizontalDragGestures(
                                    onDragStart = { total = 0f },
                                    onHorizontalDrag = { _, amount -> total += amount },
                                    onDragEnd = {
                                        if (total < -70)
                                            app.player.controller?.seekToNextMediaItem()
                                        else if (total > 70)
                                            app.player.controller?.seekToPreviousMediaItem()
                                    },
                                )
                            }) {
                            ArtworkImg(track.artwork, 340, 16)
                        }
                    }
                }
            }

            if (mode != 1) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(track.title, color = Color.White, fontSize = 18.sp,
                                lineHeight = 22.sp, fontWeight = FontWeight.SemiBold,
                                maxLines = 1, overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f, fill = false))
                            if (track.verified) {
                                Spacer(Modifier.width(5.dp)); VerifiedBadge(16)
                            }
                        }
                        Text(track.artist, color = Color.White.copy(alpha = 0.7f),
                            fontSize = 15.sp, lineHeight = 20.sp, maxLines = 1,
                            overflow = TextOverflow.Ellipsis)
                    }
                    IconButton(onClick = {
                        fav = app.store.toggleFavorite(track)
                        app.bump(); app.syncLibrary(scope)
                    }, modifier = Modifier.size(44.dp)) {
                        Icon(if (fav) Icons.Filled.Favorite else Icons.Filled.FavoriteBorder,
                            strings["favorite"],
                            tint = if (fav) Accent else Color.White,
                            modifier = Modifier.size(26.dp))
                    }
                }
            }

            Spacer(Modifier.height(12.dp))
            val dur = app.player.durationMs.coerceAtLeast(1)
            val shownPos = scrubbing ?: app.player.positionMs.toFloat()
            Slider(
                value = shownPos.coerceIn(0f, dur.toFloat()),
                onValueChange = { scrubbing = it },
                onValueChangeFinished = {
                    scrubbing?.let { app.player.controller?.seekTo(it.toLong()) }
                    scrubbing = null
                },
                valueRange = 0f..dur.toFloat(),
                colors = SliderDefaults.colors(
                    thumbColor = Color.White, activeTrackColor = Color.White,
                    inactiveTrackColor = Color.White.copy(alpha = 0.32f)),
                modifier = Modifier.fillMaxWidth().height(28.dp),
            )
            Row(Modifier.fillMaxWidth()) {
                Text(fmtTime(shownPos.toLong()),
                    color = Color.White.copy(alpha = 0.62f), fontSize = 12.sp)
                Spacer(Modifier.weight(1f))
                Text("MJ · ${app.prefs.quality}kbps",
                    color = Color.White.copy(alpha = 0.45f), fontSize = 11.sp,
                    fontWeight = FontWeight.SemiBold)
                Spacer(Modifier.weight(1f))
                Text("-" + fmtTime((app.player.durationMs - shownPos.toLong())
                    .coerceAtLeast(0)),
                    color = Color.White.copy(alpha = 0.62f), fontSize = 12.sp)
            }

            Spacer(Modifier.height(6.dp))
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = { app.player.updateShuffle(!app.player.shuffle) },
                    modifier = Modifier.size(44.dp)) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        Icon(Icons.Filled.Shuffle, strings["shuffle"],
                            tint = if (app.player.shuffle) Accent
                                else Color.White.copy(alpha = 0.66f),
                            modifier = Modifier.size(22.dp))
                        if (app.player.shuffle) Box(Modifier.size(4.dp)
                            .clip(CircleShape).background(Accent))
                    }
                }
                Spacer(Modifier.weight(1f))
                IconButton(onClick = { app.player.controller?.seekToPreviousMediaItem() },
                    modifier = Modifier.size(56.dp)) {
                    Icon(Icons.Filled.SkipPrevious, "previous", tint = Color.White,
                        modifier = Modifier.size(38.dp))
                }
                IconButton(onClick = { app.player.toggle() },
                    modifier = Modifier.size(76.dp)) {
                    Icon(if (app.player.playing) Icons.Filled.Pause else Icons.Filled.PlayArrow,
                        "play/pause", tint = Color.White, modifier = Modifier.size(54.dp))
                }
                IconButton(onClick = { app.player.controller?.seekToNextMediaItem() },
                    modifier = Modifier.size(56.dp)) {
                    Icon(Icons.Filled.SkipNext, "next", tint = Color.White,
                        modifier = Modifier.size(38.dp))
                }
                Spacer(Modifier.weight(1f))
                IconButton(onClick = { app.player.cycleRepeat() },
                    modifier = Modifier.size(44.dp)) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        Icon(if (app.player.repeat == 2) Icons.Filled.RepeatOne
                            else Icons.Filled.Repeat, "repeat",
                            tint = if (app.player.repeat > 0) Accent
                                else Color.White.copy(alpha = 0.66f),
                            modifier = Modifier.size(22.dp))
                        if (app.player.repeat > 0) Box(Modifier.size(4.dp)
                            .clip(CircleShape).background(Accent))
                    }
                }
            }

            Spacer(Modifier.height(12.dp))
            // Labeled glass toolbar (DESIGN.md Now Playing)
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(26.dp))
                    .background(Color.White.copy(alpha = 0.14f))
                    .padding(horizontal = 8.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.SpaceEvenly,
            ) {
                ToolbarAction(Icons.Filled.Lyrics, strings["lyrics"], mode == 1) {
                    mode = if (mode == 1) 0 else 1
                    if (mode == 1) loadLyrics()
                }
                ToolbarAction(Icons.Filled.QueueMusic, strings["queue"], mode == 2) {
                    mode = if (mode == 2) 0 else 2
                }
                ToolbarAction(Icons.Filled.Radio, strings.radio, false) {
                    scope.launch {
                        val s = MusicApi.suggestions(track)
                        if (s.isNotEmpty()) {
                            app.player.addMany(s, app)
                            app.toast = strings.radio + " ✓"
                        } else app.toast = strings["noResults"]
                    }
                }
                ToolbarAction(Icons.Filled.Share, strings["share"], false) {
                    val send = Intent(Intent.ACTION_SEND).setType("text/plain")
                        .putExtra(Intent.EXTRA_TEXT,
                            "${track.title} — ${track.artist}\nhttps://mj-music-zeta.vercel.app")
                    ctx.startActivity(Intent.createChooser(send, strings["share"]))
                }
                ToolbarAction(
                    if (app.store.isDownloaded(track)) Icons.Filled.DownloadDone
                    else Icons.Filled.Download,
                    strings["download"], app.store.isDownloaded(track)) {
                    app.downloadTrack(scope, ctx, track)
                }
            }
            Spacer(Modifier.height(16.dp))
        }
    }
}

@Composable
fun ToolbarAction(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String,
                  active: Boolean, onClick: () -> Unit) {
    Column(
        Modifier.width(64.dp).clip(RoundedCornerShape(18.dp))
            .clickable { onClick() }.padding(vertical = 6.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Icon(icon, label, tint = if (active) AccentBright else Color.White,
            modifier = Modifier.size(24.dp))
        Spacer(Modifier.height(3.dp))
        Text(label, color = if (active) AccentBright else Color.White.copy(alpha = 0.85f),
            fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** Word-by-word estimate: sqrt-weighted word spans inside the line window. */
@Composable
fun LyricLineView(line: MusicApi.LyricLine, nextMs: Long, active: Boolean,
                  past: Boolean, positionMs: Long, scale: Float, onTap: () -> Unit) {
    val words = remember(line.text) { line.text.split(Regex("\\s+")).filter { it.isNotEmpty() } }
    val baseSize = (if (active) 28f else 22f) * scale
    val alpha = when { active -> 1f; past -> 0.6f; else -> 0.3f }
    if (!active || words.isEmpty()) {
        Text(line.text, color = Color.White.copy(alpha = alpha),
            fontSize = baseSize.sp, lineHeight = (baseSize * 1.28f).sp,
            fontWeight = if (active) FontWeight.Bold else FontWeight.SemiBold,
            modifier = Modifier.fillMaxWidth().clickable { onTap() }
                .padding(vertical = 9.dp))
        return
    }
    val weights = remember(words) { words.map { sqrt(it.length.toDouble()).coerceAtLeast(1.0) } }
    val totalWeight = weights.sum()
    val span = (nextMs - line.timeMs).coerceAtLeast(600)
    val elapsed = (positionMs - line.timeMs).coerceIn(0, span)
    val progress = elapsed.toDouble() / span
    // FlowRow of words, sung words full white, current word bright, rest dim.
    androidx.compose.foundation.layout.FlowRow(
        Modifier.fillMaxWidth().clickable { onTap() }.padding(vertical = 9.dp),
        horizontalArrangement = Arrangement.spacedBy(7.dp),
    ) {
        var acc = 0.0
        words.forEachIndexed { i, word ->
            val start = acc / totalWeight
            acc += weights[i]
            val end = acc / totalWeight
            val wordAlpha = when {
                progress >= end -> 1f
                progress >= start -> {
                    val local = (progress - start) / (end - start).coerceAtLeast(0.001)
                    0.35f + 0.65f * local.toFloat()
                }
                else -> 0.32f
            }
            Text(word, color = Color.White.copy(alpha = wordAlpha),
                fontSize = baseSize.sp, lineHeight = (baseSize * 1.28f).sp,
                fontWeight = FontWeight.Bold)
        }
    }
}
