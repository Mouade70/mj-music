# Engine providers — borrowed strength, legally

MJ Music's engine is a set of providers behind capabilities
(`src/engine/providers.ts`, Spotube-style separation, clean-room):

| Capability | Primary | Fallback |
|---|---|---|
| Playback (full songs) | JioSaavn instances (`src/engine/saavn.ts`) | Audius |
| Catalogue verification/artwork | iTunes | Deezer |
| Recommendation graph | ListenBrainz (open, multi-user) | Deezer related, Last.fm (user key), on-device CF |
| Arabic catalogue | EG/SA/AE iTunes charts + Maghreb seeds | global chart |
| Lyrics | LRCLIB + on-device alignment | plain lyrics |

No GPL/AGPL code was copied from Metrolist, Spotube, Navidrome or Vivi.
Ideas (provider separation, graph recommendations) were reimplemented;
data comes from public/open APIs (ListenBrainz/MusicBrainz/Wikidata CC0 —
see CREDITS.md). The previous engine remains the fallback everywhere:
every new source fails soft to the old behaviour.

## Health / monitoring

`providerHealth()` probes every provider in parallel (5-minute cache,
never throws) and reports `{id, kind, ok, ms}` — including each Saavn
instance separately, so a dead public instance is visible instead of
silent. `playbackAvailable()` answers "can anything play right now?".

## Self-hosting jiosaavn-api (the important one)

The playback heart is currently borrowed public instances. To own it:

1. Fork/deploy the open-source `jiosaavn-api` (sumitkolhe/jiosaavn-api,
   MIT) as its own Vercel project.
2. **Region: Mumbai `bom1`** — JioSaavn is geo-sensitive; instances
   outside India get blocked/empty results. In the new project:
   Settings → Functions → Function Region → `bom1` (Mumbai).
3. Verify: `GET https://<your-project>.vercel.app/api/search/songs?query=believer&limit=1`
   must return `success: true` with `downloadUrl` entries.
4. Point MJ Music at it (tried first, public instances stay fallback):
   - Vercel project `mj-music` → Settings → Environment Variables →
     `VITE_SAAVN_INSTANCES=https://<your-project>.vercel.app`
     (comma-separate several), then redeploy; or
   - local `.env` with the same variable (see `.env.example`).
5. Watch it with `providerHealth()`; if your instance dies, playback
   falls back to the public ones automatically.

Legal note: jiosaavn-api is an unofficial API. Self-hosting removes the
"someone else's instance dies" risk, not the terms-of-service grey area —
MJ Music is a free, non-commercial, GPL project and presents no
affiliation. Do not build a paid product on it without licensed sources.
