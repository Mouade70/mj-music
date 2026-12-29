import { useCallback, useEffect, useRef, useState } from 'react';
import { Spinner } from './anim';
import { StateView } from './ui';
import { Icon } from '../icons';
import { db } from '../db';
import { usePlayer } from '../store';
import { fmtTime, type Track } from '../types';
import { enrichArtwork, stripYouTubeThumb } from '../engine/artwork';
import { T, type Lang } from '../i18n';
import {
  addToSharedPlaylist, collabOnline, collabSignedIn, createSharedPlaylist,
  deleteOrLeaveSharedPlaylist, joinSharedPlaylist, listSharedPlaylists,
  normalizeInviteCode, removeFromSharedPlaylist, type SharedPlaylist,
} from '../engine/collab';


interface Source { id: string; label: string; tracks: Track[] }

/** Collaborative playlists entry for the Library view. Cloud when signed
 *  in (Supabase + invite code), on-device list otherwise. */
export function CollabSection({ lang }: { lang: Lang }) {
  const base = T[lang];
  const t = { ...base, title: base.sharedPlaylists, namePh: base.playlistName, codePh: base.inviteCode, invite: base.inviteCode, empty: base.noShared, recent: base.recently, del: base.delete, confirmDelete: base.confirmDeleteShared, confirmLeave: base.confirmLeaveShared, errCode: base.errInviteCode, errNotFound: base.errInviteNotFound, errSignIn: base.errSignInJoin, errSetup: base.errSharedSetup, errGeneric: base.genericError };
  const playTracks = usePlayer((s) => s.playTracks);
  const [lists, setLists] = useState<SharedPlaylist[] | null>(null);
  const [loadErr, setLoadErr] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  /* Per-operation state: the button that was pressed shows the spinner
     and only that operation is labelled busy, instead of one global
     flag freezing the whole section with no explanation. */
  const [op, setOp] = useState<string | null>(null);
  const opRef = useRef<string | null>(null);
  const busy = op !== null;
  const [msg, setMsg] = useState<{ text: string; kind: 'ok' | 'error' } | null>(null);
  const [sources, setSources] = useState<Source[]>([]);
  const [sourceByPlaylist, setSourceByPlaylist] = useState<Record<string, string>>({});
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true); const off = () => setOnline(false);
    window.addEventListener('online', on); window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);

  const errText = useCallback((e: unknown) => {
    const m = e instanceof Error ? e.message : '';
    if (m === 'invite-invalid') return t.errCode;
    if (m === 'invite-needs-signin' || m === 'signed-out') return t.errSignIn;
    if (m === 'collab-not-set-up') return t.errSetup;
    if (/invite-not-found|not found/i.test(m)) return t.errNotFound;
    return t.errGeneric;
  }, [t]);

  const refresh = useCallback(async () => {
    try {
      const r = await listSharedPlaylists();
      setLists(await Promise.all(r.playlists.map(async (pl) => ({ ...pl, tracks: await enrichArtwork(pl.tracks) }))));
      setLoadErr('');
    } catch (e) {
      // Keep whatever we already have: a failed refresh is an error
      // state with retry, not an empty library.
      setLoadErr(errText(e));
    }
  }, [errText]);

  useEffect(() => {
    void refresh();
    const on = () => void refresh();
    window.addEventListener('mj-account', on);
    window.addEventListener('online', on);
    return () => {
      window.removeEventListener('mj-account', on);
      window.removeEventListener('online', on);
    };
  }, [refresh]);

  useEffect(() => {
    void (async () => {
      const [playlists, favorites, history] = await Promise.all([
        db.playlists.orderBy('createdAt').reverse().toArray().catch(() => []),
        db.favorites.toArray().catch(() => []),
        db.history.orderBy('at').reverse().limit(50).toArray().catch(() => []),
      ]);
      const next: Source[] = [
        { id: 'favorites', label: t.favorites, tracks: favorites.map((f) => f.track) },
        { id: 'recent', label: t.recent, tracks: history.map((h) => h.track) },
        ...playlists.map((p) => ({ id: `pl:${p.id}`, label: p.name, tracks: p.tracks })),
      ].filter((s) => s.tracks.length > 0);
      setSources(next);
    })();
  }, [t.favorites, t.recent]);

  const run = async (key: string, fn: () => Promise<void>) => {
    if (opRef.current) return; // double-submit / double-tap guard
    opRef.current = key; setOp(key); setMsg(null);
    try { await fn(); }
    catch (e) { setMsg({ text: errText(e), kind: 'error' }); }
    opRef.current = null; setOp(null);
  };
  const ok = (text: string) => setMsg({ text, kind: 'ok' });
  const replace = (pl: SharedPlaylist) =>
    setLists((cur) => (cur || []).map((p) => (p.id === pl.id ? pl : p)));

  const shareCode = (pl: SharedPlaylist) => run(`share:${pl.id}`, async () => {
    const text = `${pl.name} · MJ Music · ${pl.inviteCode}`;
    if (navigator.share) {
      try { await navigator.share({ title: pl.name, text }); return; }
      catch (e) {
        // User dismissed the share sheet: that is not a failure and
        // must not silently copy the code instead.
        if (e instanceof DOMException && e.name === 'AbortError') return;
        throw e;
      }
    }
    try { await navigator.clipboard.writeText(pl.inviteCode); ok(t.copied); }
    catch { ok(pl.inviteCode); }
  });

  return (
    <section className="section collab" aria-label={t.title}>
      <div className="section-head"><h2>{t.title}</h2></div>

      <div className="collab-forms">
        <form className="collab-form" aria-busy={op === 'create'} onSubmit={(e) => { e.preventDefault();
          void run('create', async () => {
            const pl = await createSharedPlaylist(name);
            setName(''); setOpenId(pl.id); await refresh();
            ok(base.playlistCreated.replace('{name}', pl.name));
          }); }}>
          <input className="text-input" value={name} maxLength={80} disabled={op === 'create'}
            onChange={(e) => setName(e.target.value)} placeholder={t.namePh}
            aria-label={t.namePh} />
          <button className="btn btn-primary" type="submit" disabled={busy || !name.trim()}>
            {op === 'create' ? <Spinner size={18} /> : <Icon name="plus" size={18} />}{t.create}</button>
        </form>
        <form className="collab-form" aria-busy={op === 'join'} onSubmit={(e) => { e.preventDefault();
          void run('join', async () => {
            const pl = await joinSharedPlaylist(code);
            setCode(''); setOpenId(pl.id); await refresh();
            ok(`${t.title}: ${pl.name}`);
          }); }}>
          <input className="text-input" value={code} dir="ltr" maxLength={12} disabled={op === 'join'}
            autoCapitalize="characters" autoCorrect="off" spellCheck={false}
            onChange={(e) => setCode(normalizeInviteCode(e.target.value))}
            placeholder={t.codePh} aria-label={t.codePh} />
          <button className="btn" type="submit" disabled={busy || code.length < 6}>
            {op === 'join' ? <Spinner size={18} /> : null}{t.join}</button>
        </form>
      </div>

      {!online && <p className="collab-msg" role="status">{base.networkError}</p>}
      {msg && <p className={`collab-msg${msg.kind === 'error' ? ' collab-msg-error' : ''}`}
        role={msg.kind === 'error' ? 'alert' : 'status'}>{msg.text}</p>}
      {lists === null && !loadErr && <StateView kind="loading" title={t.loading} compact />}
      {loadErr && lists === null && <StateView kind="error" title={loadErr} compact
        actionLabel={base.retry} onAction={() => void run('refresh', refresh)} />}
      {loadErr && lists !== null && (
        <p className="partial-banner" role="alert">{loadErr}
          <button type="button" className="partial-retry" disabled={busy}
            onClick={() => void run('refresh', refresh)}>{base.retry}</button>
        </p>)}
      {lists !== null && lists.length === 0 && !loadErr && (
        <StateView kind="empty" title={t.title} hint={t.empty} compact />)}

      <div className="rows">
        {(lists || []).map((pl) => {
          const open = openId === pl.id;
          const source = sources.find((s) => s.id === (sourceByPlaylist[pl.id] || sources[0]?.id));
          return (
            <div key={pl.id} className="collab-item">
              <div className="row">
                <button type="button" className="row-hit" aria-expanded={open}
                  aria-controls={`collab-detail-${pl.id}`}
                  onClick={() => setOpenId(open ? null : pl.id)}>
                  <span className="row-icon"><Icon name="share" size={20} /></span>
                  <span className="row-main">
                    <span className="row-title">{pl.name}</span>
                    <span className="row-sub">
                      {pl.tracks.length} {t.songs} ·{' '}
                      {pl.source === 'local' || !collabSignedIn() || !collabOnline()
                        ? t.onDevice
                        : `${pl.memberCount} ${t.members} · ${pl.role === 'owner' ? t.owner : t.editor}`}
                    </span>
                  </span>
                </button>
                <span className="row-end">
                  <button type="button" className="icon-btn small" aria-label={`${t.play}: ${pl.name}`}
                    disabled={!pl.tracks.length}
                    onClick={() => playTracks(pl.tracks, 0)}>
                    <Icon name="play" size={18} /></button>
                  <Icon name="chevD" size={16} className="dim" />
                </span>
              </div>

              {open && (
                <div className="collab-detail" id={`collab-detail-${pl.id}`}>
                  <div className="collab-invite">
                    <span className="dim">{t.invite}</span>
                    <strong dir="ltr">{pl.inviteCode}</strong>
                    <button type="button" className="chip" disabled={busy}
                      aria-busy={op === `share:${pl.id}`}
                      onClick={() => void shareCode(pl)}>
                      {op === `share:${pl.id}` ? <Spinner size={14} /> : <Icon name="share" size={14} />}{t.share}</button>
                  </div>

                  {sources.length > 0 && (
                    <div className="collab-add">
                      <label className="dim" htmlFor={`collab-src-${pl.id}`}>{t.addFrom}</label>
                      <select id={`collab-src-${pl.id}`} className="text-input"
                        value={source?.id || ''}
                        onChange={(e) => setSourceByPlaylist((m) => ({ ...m, [pl.id]: e.target.value }))}>
                        {sources.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.label} ({s.tracks.length})</option>
                        ))}
                      </select>
                      <button type="button" className="btn" disabled={busy || !source}
                        aria-busy={op === `add:${pl.id}`}
                        onClick={() => void run(`add:${pl.id}`, async () => {
                          replace(await addToSharedPlaylist(pl, source?.tracks || []));
                          ok(t.added);
                        })}>{op === `add:${pl.id}` ? <Spinner size={16} /> : null}{t.add}</button>
                    </div>
                  )}

                  <div className="rows">
                    {pl.tracks.map((tr, i) => (
                      <div key={tr.id} className="row">
                        <button type="button" className="row-hit"
                          aria-label={`${t.play}: ${tr.title} — ${tr.artist}`}
                          onClick={() => playTracks(pl.tracks, i)}>
                          {tr.cover
                            ? <img className="row-art" src={stripYouTubeThumb(tr.cover)} alt="" loading="lazy" />
                            : <span className="row-art cover-empty"><Icon name="disc" size={20} /></span>}
                          <span className="row-main">
                            <span className="row-title">{tr.title}</span>
                            <span className="row-sub">{tr.artist}</span>
                          </span>
                        </button>
                        <span className="row-end">{fmtTime(tr.duration)}
                          <button type="button" className="icon-btn small"
                            aria-label={`${t.remove}: ${tr.title}`} disabled={busy}
                            aria-busy={op === `remove:${pl.id}:${tr.id}`}
                            onClick={() => void run(`remove:${pl.id}:${tr.id}`, async () => {
                              replace(await removeFromSharedPlaylist(pl, tr.id));
                              ok(`${t.remove}: ${tr.title}`);
                            })}>
                            {op === `remove:${pl.id}:${tr.id}`
                              ? <Spinner size={16} /> : <Icon name="x" size={16} />}</button>
                        </span>
                      </div>
                    ))}
                  </div>

                  {confirmId === pl.id ? (
                    <div className="collab-confirm" role="alertdialog"
                      aria-label={pl.role === 'owner' || pl.source === 'local'
                        ? t.confirmDelete : t.confirmLeave}
                      onKeyDown={(e) => { if (e.key === 'Escape') setConfirmId(null); }}>
                      <span>{pl.role === 'owner' || pl.source === 'local'
                        ? t.confirmDelete : t.confirmLeave}</span>
                      <button type="button" className="btn" disabled={busy}
                        aria-busy={op === `delete:${pl.id}`}
                        onClick={() => void run(`delete:${pl.id}`, async () => {
                          await deleteOrLeaveSharedPlaylist(pl);
                          setConfirmId(null); setOpenId(null); await refresh();
                          ok(`${pl.role === 'owner' || pl.source === 'local' ? t.del : t.leave}: ${pl.name}`);
                        })}>{op === `delete:${pl.id}` ? <Spinner size={16} /> : null}
                        {pl.role === 'owner' || pl.source === 'local' ? t.del : t.leave}</button>
                      <button type="button" className="btn btn-ghost" autoFocus disabled={busy}
                        onClick={() => setConfirmId(null)}>{t.cancel}</button>
                    </div>
                  ) : (
                    <button type="button" className="btn btn-ghost" disabled={busy}
                      onClick={() => setConfirmId(pl.id)}>
                      <Icon name="trash" size={16} />
                      {pl.role === 'owner' || pl.source === 'local' ? t.del : t.leave}
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
