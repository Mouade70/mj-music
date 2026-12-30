package app.mjmusic.nativeapp

import android.content.Context
import android.os.Build
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.util.UUID

/**
 * Supabase (same project/database as the web app).
 * Tables: profiles, libraries, app_config, shared_playlists(+members/tracks).
 * Only the public publishable key ships in the client; RLS enforces access.
 */
object Supabase {
    private const val URL = "https://eahgoyorawuynpzlblhu.supabase.co"
    private const val KEY = "sb_publishable_rFO3PycJHQmKkZ_f7e9HeA_EeR-z14-"
    const val SUPPORT_EMAIL = "djallelmouade06@gmail.com"

    var accessToken: String? = null
    var refreshToken: String? = null
    var userId: String? = null
    var email: String = ""
    /** Full name (profiles.name, fed from signup metadata name/full_name). */
    var name: String = ""
    /** Country the user chose at signup (profiles.country, ISO code). */
    var country: String = ""
    /** Country detected from the IP address (profiles.ip_country). */
    var ipCountry: String = ""
    var lastSeenAt: String = ""
    var lastPlatform: String = ""
    var avatarUrl: String = ""
    var role: String = "user"
    var banned: Boolean = false
    var banReason: String = ""
    val signedIn get() = accessToken != null && userId != null
    val isAdmin get() = signedIn && role == "admin" && !banned

    fun restore(ctx: Context) {
        val p = ctx.getSharedPreferences("mj-auth", Context.MODE_PRIVATE)
        accessToken = p.getString("at", null); refreshToken = p.getString("rt", null)
        userId = p.getString("uid", null); email = p.getString("email", "") ?: ""
    }
    private fun persist(ctx: Context) {
        ctx.getSharedPreferences("mj-auth", Context.MODE_PRIVATE).edit()
            .putString("at", accessToken).putString("rt", refreshToken)
            .putString("uid", userId).putString("email", email).apply()
    }
    fun signOut(ctx: Context) {
        accessToken = null; refreshToken = null; userId = null
        email = ""; name = ""; country = ""; ipCountry = ""
        lastSeenAt = ""; lastPlatform = ""; banned = false; role = "user"
        presenceUserId = null; presenceRecordedAt = 0L
        // Keep the stable device_id so this phone stays one device row
        // across sign-outs; clear only the session.
        ctx.getSharedPreferences("mj-auth", Context.MODE_PRIVATE).edit()
            .remove("at").remove("rt").remove("uid").remove("email").apply()
    }

    private fun headers(auth: Boolean = true): Map<String, String> = buildMap {
        put("apikey", KEY)
        if (auth && accessToken != null) put("Authorization", "Bearer $accessToken")
    }

    private fun applySession(ctx: Context, j: JSONObject) {
        accessToken = j.optString("access_token").ifEmpty { accessToken }
        refreshToken = j.optString("refresh_token").ifEmpty { refreshToken }
        j.optJSONObject("user")?.let { user ->
            userId = user.optString("id").ifEmpty { userId }
            email = user.optString("email", email)
        }
        persist(ctx)
    }

    private fun friendly(e: Exception): String {
        val m = e.message ?: "failed"
        return when {
            m.contains("Invalid login credentials") -> "Wrong email or password."
            m.contains("already registered") || m.contains("already exists") ->
                "This email already has an account. Sign in instead."
            m.contains("Password should be") -> "Password is too short (6+ characters)."
            m.contains("Token has expired") || m.contains("invalid") && m.contains("otp") ->
                "That code is wrong or expired."
            m.contains("rate limit", true) || m.contains("429") ->
                "Too many attempts. Wait a minute and try again."
            else -> m.substringAfter(": ").take(160)
        }
    }

    suspend fun signIn(ctx: Context, emailIn: String, password: String): String =
        withContext(Dispatchers.IO) {
            try {
                val body = JSONObject().put("email", emailIn.trim()).put("password", password).toString()
                val j = JSONObject(Http.post("$URL/auth/v1/token?grant_type=password", body, headers(false)))
                applySession(ctx, j); fetchProfile(); recordPresence(ctx, force = true); "ok"
            } catch (e: Exception) { throw RuntimeException(friendly(e)) }
        }

    /**
     * Full name + chosen country are mandatory at signup (enforced in the
     * UI and re-checked here). Both ride in auth metadata so the
     * handle_new_user trigger writes profiles.name / profiles.country,
     * including on the email-code path. Returns "confirm" when an email
     * code must be entered, else "ok".
     */
    suspend fun signUp(ctx: Context, nameIn: String, emailIn: String, password: String,
                       countryIn: String): String =
        withContext(Dispatchers.IO) {
            val fullName = nameIn.trim().replace(Regex("\\s+"), " ")
            val chosen = countryIn.trim().uppercase()
            if (fullName.split(" ").size < 2)
                throw RuntimeException("Enter your full name (first and last).")
            if (!Regex("[A-Z]{2}").matches(chosen))
                throw RuntimeException("Choose your country.")
            try {
                val meta = JSONObject().put("name", fullName)
                    .put("full_name", fullName).put("country", chosen)
                val body = JSONObject().put("email", emailIn.trim()).put("password", password)
                    .put("data", meta).toString()
                val j = JSONObject(Http.post("$URL/auth/v1/signup", body, headers(false)))
                if (j.optString("access_token").isNotEmpty()) {
                    applySession(ctx, j); fetchProfile()
                    // Repair the row if the trigger stored anything else.
                    if (name != fullName || country != chosen)
                        updateProfile(fullName, chosen)
                    recordPresence(ctx, force = true); "ok"
                } else "confirm"
            } catch (e: Exception) { throw RuntimeException(friendly(e)) }
        }

    suspend fun verifyCode(ctx: Context, emailIn: String, code: String): String =
        withContext(Dispatchers.IO) {
            try {
                val body = JSONObject().put("type", "signup")
                    .put("email", emailIn.trim()).put("token", code.trim()).toString()
                val j = JSONObject(Http.post("$URL/auth/v1/verify", body, headers(false)))
                applySession(ctx, j); fetchProfile(); recordPresence(ctx, force = true); "ok"
            } catch (e: Exception) { throw RuntimeException(friendly(e)) }
        }

    suspend fun resendCode(emailIn: String) = withContext(Dispatchers.IO) {
        runCatching {
            Http.post("$URL/auth/v1/resend",
                JSONObject().put("type", "signup").put("email", emailIn.trim()).toString(),
                headers(false))
        }
        Unit
    }

    suspend fun forgotPassword(emailIn: String) = withContext(Dispatchers.IO) {
        try {
            Http.post("$URL/auth/v1/recover",
                JSONObject().put("email", emailIn.trim()).toString(), headers(false))
        } catch (e: Exception) { throw RuntimeException(friendly(e)) }
        Unit
    }

    suspend fun refresh(ctx: Context): Boolean = withContext(Dispatchers.IO) {
        val rt = refreshToken ?: return@withContext false
        runCatching {
            val j = JSONObject(Http.post("$URL/auth/v1/token?grant_type=refresh_token",
                JSONObject().put("refresh_token", rt).toString(), headers(false)))
            applySession(ctx, j); true
        }.getOrDefault(false)
    }

    suspend fun fetchProfile(): Boolean = withContext(Dispatchers.IO) {
        val uid = userId ?: return@withContext false
        // New presence columns first; fall back to the pre-migration
        // select so an older database never breaks sign-in.
        val selects = listOf(
            "name,role,banned,ban_reason,email,country,avatar_url," +
                "ip_country,last_seen_at,last_platform",
            "name,role,banned,ban_reason,email,country,avatar_url",
        )
        for (select in selects) {
            val arr = runCatching {
                JSONArray(Http.get(
                    "$URL/rest/v1/profiles?id=eq.$uid&select=$select", headers()))
            }.getOrNull() ?: continue
            if (arr.length() == 0) return@withContext false
            val p = arr.getJSONObject(0)
            name = p.optString("name"); role = p.optString("role", "user")
            banned = p.optBoolean("banned"); banReason = p.optString("ban_reason")
            country = p.optString("country"); avatarUrl = p.optString("avatar_url")
            ipCountry = p.optString("ip_country")
            lastSeenAt = p.optString("last_seen_at")
            lastPlatform = p.optString("last_platform")
            if (email.isEmpty()) email = p.optString("email")
            return@withContext true
        }
        false
    }

    /* ---------- presence: device row + last use (Admin-visible) ---------- */

    const val PLATFORM = "android-native"
    @Volatile private var presenceInFlight = false
    @Volatile private var presenceRecordedAt = 0L
    @Volatile private var presenceUserId: String? = null

    /**
     * Record this phone as a signed-in device and stamp the own profile
     * (ip_country / last_seen_at / last_platform) on sign-in and app
     * open. Fire-and-forget: never blocks or fails auth. Only the IP
     * *country code* is stored, never the IP address itself. RLS keeps
     * device rows Admin-readable only. Throttled to once per 5 minutes
     * per user unless [force] (fresh sign-in / signup / code verify).
     */
    fun recordPresence(ctx: Context, force: Boolean = false) {
        val uid = userId ?: return
        if (banned || presenceInFlight) return
        val now = System.currentTimeMillis()
        if (!force && presenceUserId == uid && now - presenceRecordedAt < 5 * 60_000L)
            return
        presenceInFlight = true
        val appCtx = ctx.applicationContext
        CoroutineScope(Dispatchers.IO).launch {
            try {
                if (userId != uid || banned) return@launch
                val ip = detectIpCountry()
                val seenAt = Instant.now().toString()
                upsertDevice(appCtx, uid, ip, seenAt)
                patchOwnPresence(uid, ip, seenAt)
                presenceUserId = uid; presenceRecordedAt = System.currentTimeMillis()
                if (ip.isNotEmpty()) ipCountry = ip
                lastSeenAt = seenAt; lastPlatform = PLATFORM
            } catch (_: Exception) {
                // Presence is best-effort (offline, migration pending…).
            } finally {
                presenceInFlight = false
            }
        }
    }

    /** Country code only, from ipapi.co with ipwho.is as fallback. */
    private fun detectIpCountry(): String {
        runCatching {
            val code = Http.get("https://ipapi.co/country/", timeoutMs = 4000)
                .trim().uppercase()
            if (Regex("[A-Z]{2}").matches(code)) return code
        }
        runCatching {
            val j = JSONObject(Http.get("https://ipwho.is/", timeoutMs = 4000))
            val code = j.optString("country_code").trim().uppercase()
            if (Regex("[A-Z]{2}").matches(code)) return code
        }
        return ""
    }

    private fun deviceId(ctx: Context): String {
        val p = ctx.getSharedPreferences("mj-auth", Context.MODE_PRIVATE)
        p.getString("device_id", null)?.let { if (it.isNotEmpty()) return it }
        val id = UUID.randomUUID().toString()
        p.edit().putString("device_id", id).apply()
        return id
    }

    private fun upsertDevice(ctx: Context, uid: String, ip: String, seenAt: String) {
        val manufacturer = (Build.MANUFACTURER ?: "").trim()
        val model = (Build.MODEL ?: "").trim()
        val fullModel = when {
            model.isEmpty() -> manufacturer
            manufacturer.isEmpty() ||
                model.lowercase().startsWith(manufacturer.lowercase()) -> model
            else -> "$manufacturer $model"
        }.take(80)
        val tablet = ctx.resources.configuration.smallestScreenWidthDp >= 600
        val base = JSONObject()
            .put("user_id", uid)
            .put("device_id", deviceId(ctx))
            .put("device_type", if (tablet) "tablet" else "phone")
            .put("model", fullModel)
            .put("os", "Android ${Build.VERSION.RELEASE ?: ""}".trim().take(40))
            .put("browser", "MJ Music Android")
            .put("last_seen_at", seenAt)
        val full = JSONObject(base.toString()).put("platform", PLATFORM)
        if (ip.isNotEmpty()) full.put("ip_country", ip)
        val headers = headers() +
            mapOf("Prefer" to "resolution=merge-duplicates,return=minimal")
        // Full row first; pre-migration databases reject the new columns,
        // so retry with the original column set instead of losing the row.
        runCatching {
            Http.post("$URL/rest/v1/user_devices?on_conflict=user_id,device_id",
                full.toString(), headers)
        }.getOrElse {
            Http.post("$URL/rest/v1/user_devices?on_conflict=user_id,device_id",
                base.toString(), headers)
        }
    }

    private fun patchOwnPresence(uid: String, ip: String, seenAt: String) {
        val body = JSONObject()
            .put("last_seen_at", seenAt)
            .put("last_platform", PLATFORM)
        if (ip.isNotEmpty()) body.put("ip_country", ip)
        runCatching {
            Http.patch("$URL/rest/v1/profiles?id=eq.$uid", body.toString(),
                headers() + mapOf("Prefer" to "return=minimal"))
        }
    }

    suspend fun updateProfile(nameIn: String? = null, countryIn: String? = null) =
        withContext(Dispatchers.IO) {
            val uid = userId ?: return@withContext
            val body = JSONObject()
            if (nameIn != null) body.put("name", nameIn)
            if (countryIn != null) body.put("country", countryIn)
            if (body.length() == 0) return@withContext
            runCatching {
                Http.patch("$URL/rest/v1/profiles?id=eq.$uid", body.toString(),
                    headers() + mapOf("Prefer" to "return=minimal"))
                if (nameIn != null) name = nameIn
                if (countryIn != null) country = countryIn
            }
            Unit
        }

    suspend fun pushLibrary(playlists: JSONArray, favorites: JSONArray, history: JSONArray): String =
        withContext(Dispatchers.IO) {
            val uid = userId ?: return@withContext "signed-out"
            val row = JSONObject().put("user_id", uid).put("playlists", playlists)
                .put("favorites", favorites).put("history", history)
            Http.post("$URL/rest/v1/libraries", row.toString(),
                headers() + mapOf("Prefer" to "resolution=merge-duplicates,return=minimal"))
            "ok"
        }

    suspend fun pullLibrary(): JSONObject? = withContext(Dispatchers.IO) {
        val uid = userId ?: return@withContext null
        runCatching {
            val arr = JSONArray(Http.get(
                "$URL/rest/v1/libraries?user_id=eq.$uid&select=playlists,favorites,history", headers()))
            if (arr.length() > 0) arr.getJSONObject(0) else null
        }.getOrNull()
    }

    suspend fun announcement(): String = withContext(Dispatchers.IO) {
        runCatching {
            val arr = JSONArray(Http.get(
                "$URL/rest/v1/app_config?id=eq.1&select=announcement", headers(false)))
            if (arr.length() > 0) arr.getJSONObject(0).optString("announcement") else ""
        }.getOrDefault("")
    }

    /* ---------- admin ---------- */

    data class AdminDevice(
        val deviceType: String, val model: String, val os: String,
        val browser: String, val platform: String, val ipCountry: String,
        val lastSeenAt: String,
    )

    data class AdminUser(
        val id: String, val name: String, val email: String,
        val role: String, val banned: Boolean,
        /** Country chosen at signup. */ val country: String,
        /** Country detected from the IP address. */ val ipCountry: String,
        val lastSeenAt: String, val lastPlatform: String,
        val createdAt: String, val devices: List<AdminDevice>,
    )

    suspend fun adminUsers(): List<AdminUser> = withContext(Dispatchers.IO) {
        // New presence columns first, pre-migration select as fallback.
        val selects = listOf(
            "id,name,email,role,banned,country,ip_country,last_seen_at," +
                "last_platform,created_at",
            "id,name,email,role,banned,country,created_at",
        )
        var arr: JSONArray? = null
        var lastError: Exception? = null
        for (select in selects) {
            try {
                arr = JSONArray(Http.get(
                    "$URL/rest/v1/profiles?select=$select" +
                        "&order=created_at.desc&limit=200", headers()))
                break
            } catch (e: Exception) { lastError = e }
        }
        val profiles = arr ?: throw (lastError ?: RuntimeException("failed"))
        val devicesByUser = adminDevices()
        (0 until profiles.length()).map { i ->
            val o = profiles.getJSONObject(i)
            val id = o.optString("id")
            AdminUser(
                id = id, name = o.optString("name"), email = o.optString("email"),
                role = o.optString("role", "user"), banned = o.optBoolean("banned"),
                country = o.optString("country"),
                ipCountry = o.optString("ip_country"),
                lastSeenAt = o.optString("last_seen_at"),
                lastPlatform = o.optString("last_platform"),
                createdAt = o.optString("created_at"),
                devices = devicesByUser[id] ?: emptyList(),
            )
        }
    }

    /** Device rows grouped by user (Admin-only by RLS); [] if unavailable. */
    private fun adminDevices(): Map<String, List<AdminDevice>> {
        val selects = listOf(
            "user_id,device_type,model,os,browser,platform,ip_country,last_seen_at",
            "user_id,device_type,model,os,browser,last_seen_at",
        )
        for (select in selects) {
            val arr = runCatching {
                JSONArray(Http.get(
                    "$URL/rest/v1/user_devices?select=$select" +
                        "&order=last_seen_at.desc&limit=500", headers()))
            }.getOrNull() ?: continue
            val byUser = mutableMapOf<String, MutableList<AdminDevice>>()
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                byUser.getOrPut(o.optString("user_id")) { mutableListOf() }.add(
                    AdminDevice(
                        deviceType = o.optString("device_type"),
                        model = o.optString("model"), os = o.optString("os"),
                        browser = o.optString("browser"),
                        platform = o.optString("platform"),
                        ipCountry = o.optString("ip_country"),
                        lastSeenAt = o.optString("last_seen_at"),
                    ))
            }
            return byUser
        }
        return emptyMap()
    }

    suspend fun adminSetBanned(userIdIn: String, bannedIn: Boolean) = withContext(Dispatchers.IO) {
        Http.patch("$URL/rest/v1/profiles?id=eq.$userIdIn",
            JSONObject().put("banned", bannedIn)
                .put("ban_reason", if (bannedIn) "suspicious activity" else "").toString(),
            headers() + mapOf("Prefer" to "return=minimal"))
        Unit
    }

    suspend fun adminSetAnnouncement(text: String) = withContext(Dispatchers.IO) {
        Http.patch("$URL/rest/v1/app_config?id=eq.1",
            JSONObject().put("announcement", text).toString(),
            headers() + mapOf("Prefer" to "return=minimal"))
        Unit
    }

    suspend fun requestAccountDeletion() = withContext(Dispatchers.IO) {
        val uid = userId ?: throw RuntimeException("signed-out")
        runCatching {
            Http.post("$URL/rest/v1/account_deletion_requests",
                JSONObject().put("user_id", uid).put("email", email).toString(),
                headers() + mapOf("Prefer" to "return=minimal"))
        }.getOrElse { throw RuntimeException(friendly(it as Exception)) }
        Unit
    }

    /* ---------- collaborative playlists ---------- */

    data class SharedPlaylist(val id: String, val name: String, val inviteCode: String,
                              val ownerId: String)
    data class SharedTrack(val rowId: String, val track: Track, val addedBy: String)

    suspend fun collabList(): List<SharedPlaylist> = withContext(Dispatchers.IO) {
        val uid = userId ?: return@withContext emptyList()
        val members = JSONArray(Http.get(
            "$URL/rest/v1/shared_playlist_members?user_id=eq.$uid&select=playlist_id", headers()))
        if (members.length() == 0) return@withContext emptyList()
        val ids = (0 until members.length()).joinToString(",") {
            members.getJSONObject(it).optString("playlist_id")
        }
        val arr = JSONArray(Http.get(
            "$URL/rest/v1/shared_playlists?id=in.($ids)&select=id,name,invite_code,owner_id" +
                "&order=updated_at.desc", headers()))
        (0 until arr.length()).map { i ->
            val o = arr.getJSONObject(i)
            SharedPlaylist(o.optString("id"), o.optString("name"),
                o.optString("invite_code"), o.optString("owner_id"))
        }
    }

    suspend fun collabCreate(nameIn: String): SharedPlaylist = withContext(Dispatchers.IO) {
        val uid = userId ?: throw RuntimeException("Sign in first.")
        val alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
        val code = (1..8).map { alphabet.random() }.joinToString("")
        val arr = JSONArray(Http.post("$URL/rest/v1/shared_playlists",
            JSONObject().put("owner_id", uid).put("name", nameIn.ifBlank { "Shared playlist" })
                .put("invite_code", code).toString(),
            headers() + mapOf("Prefer" to "return=representation")))
        val o = arr.getJSONObject(0)
        Http.post("$URL/rest/v1/shared_playlist_members",
            JSONObject().put("playlist_id", o.optString("id")).put("user_id", uid)
                .put("role", "owner").toString(),
            headers() + mapOf("Prefer" to "return=minimal"))
        SharedPlaylist(o.optString("id"), o.optString("name"),
            o.optString("invite_code", code), uid)
    }

    suspend fun collabJoin(code: String): SharedPlaylist = withContext(Dispatchers.IO) {
        try {
            val body = Http.post("$URL/rest/v1/rpc/join_shared_playlist",
                JSONObject().put("code", code.trim().uppercase()).toString(), headers())
            val o = JSONObject(body)
            SharedPlaylist(o.optString("id"), o.optString("name"),
                o.optString("invite_code"), o.optString("owner_id"))
        } catch (e: Exception) {
            throw RuntimeException(
                if ((e.message ?: "").contains("invite-not-found")) "That invite code was not found."
                else friendly(e))
        }
    }

    suspend fun collabTracks(playlistId: String): List<SharedTrack> = withContext(Dispatchers.IO) {
        val arr = JSONArray(Http.get(
            "$URL/rest/v1/shared_playlist_tracks?playlist_id=eq.$playlistId" +
                "&select=id,track_id,source,source_id,title,artist,album,cover,duration,added_by" +
                "&order=added_at.asc", headers()))
        (0 until arr.length()).map { i ->
            val o = arr.getJSONObject(i)
            SharedTrack(
                rowId = o.optString("id"),
                track = Track(
                    id = o.optString("track_id"), title = o.optString("title"),
                    artist = o.optString("artist"), album = o.optString("album"),
                    artwork = o.optString("cover"), durationSec = o.optInt("duration"),
                    source = o.optString("source", "saavn")),
                addedBy = o.optString("added_by"))
        }
    }

    suspend fun collabAdd(playlistId: String, t: Track) = withContext(Dispatchers.IO) {
        val uid = userId ?: throw RuntimeException("Sign in first.")
        val source = if (t.source == "audius") "audius" else "saavn"
        try {
            Http.post("$URL/rest/v1/shared_playlist_tracks",
                JSONObject().put("playlist_id", playlistId).put("track_id", t.id)
                    .put("source", source)
                    .put("source_id", t.id.substringAfter(":", ""))
                    .put("title", t.title).put("artist", t.artist)
                    .put("album", t.album).put("cover", t.artwork)
                    .put("duration", t.durationSec).put("added_by", uid).toString(),
                headers() + mapOf("Prefer" to "return=minimal"))
        } catch (e: Exception) {
            if ((e.message ?: "").contains("409") || (e.message ?: "").contains("duplicate"))
                throw RuntimeException("Already in this playlist.")
            throw e
        }
        Unit
    }

    suspend fun collabRemove(rowId: String) = withContext(Dispatchers.IO) {
        Http.delete("$URL/rest/v1/shared_playlist_tracks?id=eq.$rowId", headers())
        Unit
    }

    suspend fun collabLeave(playlistId: String) = withContext(Dispatchers.IO) {
        val uid = userId ?: return@withContext
        Http.delete(
            "$URL/rest/v1/shared_playlist_members?playlist_id=eq.$playlistId&user_id=eq.$uid",
            headers())
        Unit
    }

    suspend fun collabDelete(playlistId: String) = withContext(Dispatchers.IO) {
        Http.delete("$URL/rest/v1/shared_playlists?id=eq.$playlistId", headers())
        Unit
    }
}
