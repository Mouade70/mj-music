package app.mjmusic.nativeapp

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

/**
 * Supabase (same project/database as the web/PWA app).
 * Database guidance: see docs/NATIVE_DATABASE.md in the repo.
 * Tables used: profiles (id,email,name,country,avatar_url,role,banned),
 * libraries (user_id,playlists,favorites,history,taste), app_config.
 * Only the public publishable key ships in the client; RLS enforces access.
 */
object Supabase {
    private const val URL = "https://eahgoyorawuynpzlblhu.supabase.co"
    private const val KEY = "sb_publishable_rFO3PycJHQmKkZ_f7e9HeA_EeR-z14-"

    var accessToken: String? = null
    var refreshToken: String? = null
    var userId: String? = null
    var email: String = ""
    var name: String = ""
    var role: String = "user"
    var banned: Boolean = false
    val signedIn get() = accessToken != null && userId != null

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
        accessToken = null; refreshToken = null; userId = null; email = ""; name = ""; banned = false
        ctx.getSharedPreferences("mj-auth", Context.MODE_PRIVATE).edit().clear().apply()
    }

    private fun headers(auth: Boolean = true): Map<String, String> = buildMap {
        put("apikey", KEY)
        if (auth && accessToken != null) put("Authorization", "Bearer $accessToken")
    }

    private fun applySession(ctx: Context, j: JSONObject) {
        accessToken = j.optString("access_token").ifEmpty { accessToken }
        refreshToken = j.optString("refresh_token").ifEmpty { refreshToken }
        val user = j.optJSONObject("user")
        if (user != null) {
            userId = user.optString("id").ifEmpty { userId }
            email = user.optString("email", email)
        }
        persist(ctx)
    }

    suspend fun signIn(ctx: Context, emailIn: String, password: String): String = withContext(Dispatchers.IO) {
        val body = JSONObject().put("email", emailIn.trim()).put("password", password).toString()
        val j = JSONObject(Http.post("$URL/auth/v1/token?grant_type=password", body, headers(false)))
        applySession(ctx, j); fetchProfile(); "ok"
    }

    /** Returns "confirm" when an email code must be entered, else "ok". */
    suspend fun signUp(ctx: Context, nameIn: String, emailIn: String, password: String): String =
        withContext(Dispatchers.IO) {
            val body = JSONObject().put("email", emailIn.trim()).put("password", password)
                .put("data", JSONObject().put("name", nameIn)).toString()
            val j = JSONObject(Http.post("$URL/auth/v1/signup", body, headers(false)))
            if (j.optString("access_token").isNotEmpty()) { applySession(ctx, j); fetchProfile(); "ok" }
            else "confirm"
        }

    suspend fun verifyCode(ctx: Context, emailIn: String, code: String): String = withContext(Dispatchers.IO) {
        val body = JSONObject().put("type", "signup").put("email", emailIn.trim()).put("token", code.trim()).toString()
        val j = JSONObject(Http.post("$URL/auth/v1/verify", body, headers(false)))
        applySession(ctx, j); fetchProfile(); "ok"
    }

    suspend fun refresh(ctx: Context): Boolean = withContext(Dispatchers.IO) {
        val rt = refreshToken ?: return@withContext false
        runCatching {
            val j = JSONObject(Http.post("$URL/auth/v1/token?grant_type=refresh_token",
                JSONObject().put("refresh_token", rt).toString(), headers(false)))
            applySession(ctx, j); true
        }.getOrDefault(false)
    }

    suspend fun fetchProfile() = withContext(Dispatchers.IO) {
        val uid = userId ?: return@withContext
        runCatching {
            val arr = JSONArray(Http.get(
                "$URL/rest/v1/profiles?id=eq.$uid&select=name,role,banned,email", headers()))
            if (arr.length() > 0) {
                val p = arr.getJSONObject(0)
                name = p.optString("name"); role = p.optString("role", "user")
                banned = p.optBoolean("banned")
                if (email.isEmpty()) email = p.optString("email")
            }
        }
    }

    /** Push local library to public.libraries (upsert on user_id). */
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
            val arr = JSONArray(Http.get("$URL/rest/v1/app_config?id=eq.1&select=announcement", headers(false)))
            if (arr.length() > 0) arr.getJSONObject(0).optString("announcement") else ""
        }.getOrDefault("")
    }
}
