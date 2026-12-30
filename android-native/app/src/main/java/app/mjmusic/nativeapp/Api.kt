package app.mjmusic.nativeapp

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

object Http {
    fun get(url: String, headers: Map<String, String> = emptyMap(), timeoutMs: Int = 9000): String {
        val c = URL(url).openConnection() as HttpURLConnection
        c.connectTimeout = timeoutMs; c.readTimeout = timeoutMs
        c.setRequestProperty("User-Agent", "MJMusic-Android/4.0")
        headers.forEach { (k, v) -> c.setRequestProperty(k, v) }
        val code = c.responseCode
        val stream = if (code in 200..299) c.inputStream else c.errorStream
        val body = stream?.bufferedReader()?.readText() ?: ""
        if (code !in 200..299) throw RuntimeException("HTTP $code: ${body.take(200)}")
        return body
    }
    fun post(url: String, json: String, headers: Map<String, String> = emptyMap()): String {
        val c = URL(url).openConnection() as HttpURLConnection
        c.requestMethod = "POST"; c.doOutput = true
        c.connectTimeout = 12000; c.readTimeout = 12000
        c.setRequestProperty("Content-Type", "application/json")
        headers.forEach { (k, v) -> c.setRequestProperty(k, v) }
        c.outputStream.use { it.write(json.toByteArray()) }
        val code = c.responseCode
        val stream = if (code in 200..299) c.inputStream else c.errorStream
        val body = stream?.bufferedReader()?.readText() ?: ""
        if (code !in 200..299) throw RuntimeException("HTTP $code: ${body.take(300)}")
        return body
    }
    fun patch(url: String, json: String, headers: Map<String, String> = emptyMap()): String {
        val c = URL(url).openConnection() as HttpURLConnection
        c.requestMethod = "PATCH"; c.doOutput = true
        c.connectTimeout = 12000; c.readTimeout = 12000
        c.setRequestProperty("Content-Type", "application/json")
        headers.forEach { (k, v) -> c.setRequestProperty(k, v) }
        c.outputStream.use { it.write(json.toByteArray()) }
        val code = c.responseCode
        val stream = if (code in 200..299) c.inputStream else c.errorStream
        val body = stream?.bufferedReader()?.readText() ?: ""
        if (code !in 200..299) throw RuntimeException("HTTP $code: ${body.take(300)}")
        return body
    }
}

object MusicApi {
    private val instances = listOf(
        "https://saavn.vercel.app",
        "https://saavnx.vercel.app",
        "https://jiosaavnsearch-up.vercel.app",
    )
    private var lastGood = 0

    private fun api(path: String): JSONObject {
        var err: Exception? = null
        for (i in instances.indices) {
            val base = instances[(lastGood + i) % instances.size]
            try {
                val j = JSONObject(Http.get(base + path))
                if (!j.optBoolean("success")) throw RuntimeException("bad payload")
                lastGood = (lastGood + i) % instances.size
                return j
            } catch (e: Exception) { err = e }
        }
        throw err ?: RuntimeException("unreachable")
    }

    private fun clean(s: String) = s.replace("&quot;", "\"").replace("&amp;", "&")
        .replace("&#039;", "'").replace("&apos;", "'").trim()

    private fun mapSong(r: JSONObject): Track? {
        val id = r.optString("id"); val name = clean(r.optString("name"))
        if (id.isEmpty() || name.isEmpty()) return null
        val artists = r.optJSONObject("artists")?.optJSONArray("primary")
        val artist = if (artists != null && artists.length() > 0)
            clean(artists.getJSONObject(0).optString("name")) else "Unknown"
        val images = r.optJSONArray("image")
        val art = if (images != null && images.length() > 0)
            images.getJSONObject(images.length() - 1).optString("url") else ""
        val dl = r.optJSONArray("downloadUrl")
        var stream = ""
        if (dl != null) {
            // prefer 320, then highest available
            var best = -1
            for (i in 0 until dl.length()) {
                val q = dl.getJSONObject(i).optString("quality").replace("kbps", "").toIntOrNull() ?: 0
                if (q > best) { best = q; stream = dl.getJSONObject(i).optString("url") }
            }
        }
        if (stream.isEmpty()) return null
        return Track(
            id = "saavn:$id", title = name, artist = artist,
            album = clean(r.optJSONObject("album")?.optString("name") ?: ""),
            artwork = art, stream = stream, durationSec = r.optInt("duration"),
        )
    }

    suspend fun search(query: String, limit: Int = 30): List<Track> = withContext(Dispatchers.IO) {
        val q = URLEncoder.encode(query, "UTF-8")
        val data = api("/api/search/songs?query=$q&page=0&limit=$limit").optJSONObject("data")
        val results = data?.optJSONArray("results") ?: JSONArray()
        val out = mutableListOf<Track>()
        val seen = mutableSetOf<String>()
        for (i in 0 until results.length()) {
            val t = mapSong(results.getJSONObject(i)) ?: continue
            val key = (t.title + "|" + t.artist).lowercase()
            if (seen.add(key)) out.add(t)
        }
        out
    }

    suspend fun suggestions(track: Track): List<Track> = withContext(Dispatchers.IO) {
        val sid = track.id.removePrefix("saavn:")
        runCatching {
            val data = api("/api/songs/${URLEncoder.encode(sid, "UTF-8")}/suggestions?limit=20")
                .optJSONArray("data") ?: JSONArray()
            (0 until data.length()).mapNotNull { mapSong(data.getJSONObject(it)) }
        }.getOrDefault(emptyList())
    }

    data class LyricLine(val timeMs: Long, val text: String)

    suspend fun lyrics(track: Track): List<LyricLine> = withContext(Dispatchers.IO) {
        val q = "track_name=${URLEncoder.encode(track.title, "UTF-8")}" +
            "&artist_name=${URLEncoder.encode(track.artist, "UTF-8")}" +
            if (track.durationSec > 0) "&duration=${track.durationSec}" else ""
        val body = runCatching { Http.get("https://lrclib.net/api/get?$q") }.getOrNull()
            ?: runCatching {
                val arr = JSONArray(Http.get(
                    "https://lrclib.net/api/search?track_name=${URLEncoder.encode(track.title, "UTF-8")}" +
                        "&artist_name=${URLEncoder.encode(track.artist, "UTF-8")}"))
                if (arr.length() > 0) arr.getJSONObject(0).toString() else null
            }.getOrNull() ?: return@withContext emptyList()
        val synced = JSONObject(body).optString("syncedLyrics")
        if (synced.isBlank()) {
            val plain = JSONObject(body).optString("plainLyrics")
            return@withContext plain.lines().filter { it.isNotBlank() }
                .mapIndexed { i, l -> LyricLine(i * 4000L, l) }
        }
        val re = Regex("""\[(\d+):(\d+)(?:\.(\d+))?](.*)""")
        synced.lines().mapNotNull { line ->
            val m = re.find(line) ?: return@mapNotNull null
            val min = m.groupValues[1].toLong(); val sec = m.groupValues[2].toLong()
            val frac = m.groupValues[3].padEnd(3, '0').take(3).toLongOrNull() ?: 0
            val text = m.groupValues[4].trim()
            if (text.isEmpty()) null else LyricLine(min * 60000 + sec * 1000 + frac, text)
        }
    }

    suspend fun download(track: Track, dir: File, onProgress: (Int) -> Unit): File =
        withContext(Dispatchers.IO) {
            dir.mkdirs()
            val safe = (track.artist + " - " + track.title).replace(Regex("[^A-Za-z0-9 ._-]"), "_")
            val out = File(dir, "$safe.m4a")
            val c = URL(track.stream).openConnection() as HttpURLConnection
            c.connectTimeout = 15000; c.readTimeout = 30000
            val total = c.contentLengthLong
            c.inputStream.use { input ->
                out.outputStream().use { output ->
                    val buf = ByteArray(64 * 1024); var done = 0L
                    while (true) {
                        val n = input.read(buf); if (n < 0) break
                        output.write(buf, 0, n); done += n
                        if (total > 0) onProgress((done * 100 / total).toInt())
                    }
                }
            }
            out
        }
}

object Artwork {
    private val cache = mutableMapOf<String, Bitmap>()
    suspend fun load(url: String): Bitmap? {
        if (url.isEmpty()) return null
        cache[url]?.let { return it }
        return withContext(Dispatchers.IO) {
            runCatching {
                val c = URL(url).openConnection() as HttpURLConnection
                c.connectTimeout = 8000; c.readTimeout = 8000
                c.inputStream.use { BitmapFactory.decodeStream(it) }
            }.getOrNull()?.also { if (cache.size > 80) cache.clear(); cache[url] = it }
        }
    }
}
