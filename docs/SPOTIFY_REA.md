# Spotify algorithm — REA notes (clean-room, behaviour only)
Observed/public behaviour copied as ideas, no Spotify code/assets:
- Personal history + current popularity + overall popularity rank search.
- Taste profile: artist/language/tag/energy vectors, recency decay,
  skip = negative signal, like/complete = strong positive.
- Collaborative filtering: implicit item-item cosine + matrix
  factorization over user/session/graph contexts (taste.ts).
- Context: hour-of-day session boost; MMR diversity + exploration slot.
- Verified/original prior + freshness prior (2026-12-29): official
  catalogue matches and new releases surface first; AI/cover/tribute
  uploads are filtered before ranking (originals.ts).
