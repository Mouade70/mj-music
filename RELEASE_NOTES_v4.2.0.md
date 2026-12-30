# MJ Music 4.2.0 — Admin & presence pass (native Android)

True native Android app: Kotlin + Jetpack Compose + Media3 (ExoPlayer).
No WebView, not a wrapped website. This release makes the Admin panel
show who each user really is, where they signed up from, and what they
last used the app on.

## Download
- `mj-music-4.2.0.apk` (14 MB) — Android 8.0+ (API 26+), versionCode 420
- SHA-256: `b798e0c4caf05a55f34783e1ebac030f6ba5b1d8c6c9c6ed1ec5c97d45dc9732`
- Signed with the same MJ Music release key as 3.2.0/3.3.0/4.0.0/4.1.0 —
  installs over them, keeps your library

## Signup: full name + country are mandatory
- Create-account form now requires a full name (first + last) and an
  explicitly chosen country (no silent default) before it submits
- Both are stored on the account profile (`profiles.name` /
  `profiles.country`) through signup metadata, so they are saved even
  when the email-code confirmation step is used; the profile row is
  repaired after sign-in if anything differs
- Onboarding enforces the same for signed-in accounts

## Presence: device + last use
- On sign-in, signup, code verification and every app open, the app
  records this device: model, Android version, phone/tablet,
  `MJ Music Android`, platform `android-native`, last-seen time
- It also stamps the own profile with last use, last platform and the
  country detected from the IP address (ipapi.co, ipwho.is fallback).
  Only the country code is stored — never the IP address itself
- Fire-and-forget and throttled: it never blocks or fails sign-in,
  and device records stay readable by Admin only (row-level security)

## Admin panel
- Every user card now shows: full name, email, admin/banned badges,
  chosen country and IP country (flag + name + code), last use with
  relative time and platform (Android app / Web / …), join date
- Each user's devices are listed with model, OS, platform/browser,
  IP country and last seen; refresh button added
- Ban/unban and the announcement editor work as before

## Notes
- Requires the presence database migration
  (`profiles.ip_country/last_seen_at/last_platform`,
  `user_devices.ip_country/platform`). Until it runs, the app falls
  back to the old column set automatically — sign-in and Admin keep
  working, the new fields simply stay empty.
- Everything from 4.1.0 (design, engine, library, lyrics, downloads,
  collaborative playlists, 9 languages) is unchanged.

Web/PWA version: https://mj-music-zeta.vercel.app
