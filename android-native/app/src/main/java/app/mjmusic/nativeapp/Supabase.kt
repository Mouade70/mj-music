package app.mjmusic.nativeapp

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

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
    var name: String = ""
    var country: String = ""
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
        email = ""; name = ""; banned = false; role = "user"
        ctx.getSharedPreferences("mj-auth", Context.MODE_PRIVATE).edit().clear().apply()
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
                applySession(ctx, j); fetchProfile(); "ok"
            } catch (e: Exception) { throw RuntimeException(friendly(e)) }
        }

    /** Returns "confirm" when an email code must be entered, else "ok". */
    suspend fun signUp(ctx: Context, nameIn: String, emailIn: String, password: String): String =
        withContext(Dispatchers.IO) {
            try {
                val body = JSONObject().put("email", emailIn.trim()).put("password", password)
                    .put("data", JSONObject().put("name", nameIn)).toString()
                val j = JSONObject(Http.post("$URL/auth/v1/signup", body, headers(false)))
                if (j.optString("access_token").isNotEmpty()) {
                    applySession(ctx, j); fetchProfile(); "ok"
                } else "confirm"
            } catch (e: Exception) { throw RuntimeException(friendly(e)) }
        }

    suspend fun verifyCode(ctx: Context, emailIn: String, code: String): String =
        withContext(Dispatchers.IO) {
            try {
                val body = JSONObject().put("type", "signup")
                    .put("email", emailIn.trim()).put("token", code.trim()).toString()
                val j = JSONObject(Http.post("$URL/auth/v1/verify", body, headers(false)))
                applySession(ctx, j); fetchProfile(); "ok"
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
        runCatching {
            val arr = JSONArray(Http.get(
                "$URL/rest/v1/profiles?id=eq.$uid" +
                    "&select=name,role,banned,ban_reason,email,country,avatar_url", headers()))
            if (arr.length() > 0) {
                val p = arr.getJSONObject(0)
                name = p.optString("name"); role = p.optString("role", "user")
                banned = p.optBoolean("banned"); banReason = p.optString("ban_reason")
                country = p.optString("country"); avatarUrl = p.optString("avatar_url")
                if (email.isEmpty()) email = p.optString("email")
                true
            } else false
        }.getOrDefault(false)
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

    data class AdminUser(val id: String, val name: String, val email: String,
                         val role: String, val banned: Boolean, val country: String)

    suspend fun adminUsers(): List<AdminUser> = withContext(Dispatchers.IO) {
        val arr = JSONArray(Http.get(
            "$URL/rest/v1/profiles?select=id,name,email,role,banned,country" +
                "&order=created_at.desc&limit=100", headers()))
        (0 until arr.length()).map { i ->
            val o = arr.getJSONObject(i)
            AdminUser(o.optString("id"), o.optString("name"), o.optString("email"),
                o.optString("role", "user"), o.optBoolean("banned"), o.optString("country"))
        }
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
