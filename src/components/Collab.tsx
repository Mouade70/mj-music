import { useCallback, useEffect, useState } from 'react';
import { Icon } from '../icons';
import { db } from '../db';
import { usePlayer } from '../store';
import { fmtTime, type Track } from '../types';
import { enrichArtwork, stripYouTubeThumb } from '../engine/artwork';
import type { Lang } from '../i18n';
import {
  addToSharedPlaylist, collabOnline, collabSignedIn, createSharedPlaylist,
  deleteOrLeaveSharedPlaylist, joinSharedPlaylist, listSharedPlaylists,
  normalizeInviteCode, removeFromSharedPlaylist, type SharedPlaylist,
} from '../engine/collab';

const L = {
  en: {
    title: 'Shared Playlists', create: 'Create', namePh: 'Playlist name',
    join: 'Join', codePh: 'Invite code', invite: 'Invite code',
    copy: 'Copy', copied: 'Copied', share: 'Share', play: 'Play',
    songs: 'songs', members: 'members', onDevice: 'On this device',
    owner: 'Owner', editor: 'Editor', empty: 'No shared playlists yet.',
    addFrom: 'Add songs from', favorites: 'Favorite Songs', recent: 'Recently Played',
    add: 'Add', added: 'Added', remove: 'Remove', del: 'Delete', leave: 'Leave',
    confirmDelete: 'Delete for everyone?', confirmLeave: 'Leave this playlist?',
    cancel: 'Cancel', loading: 'Loading…',
    errCode: 'That code is not valid.',
    errNotFound: 'No playlist with that code.',
    errSignIn: 'Sign in to join with a code.',
    errSetup: 'Shared playlists are not set up yet.',
    errGeneric: 'Something went wrong. Try again.',
  },
  ar: {
    title: 'قوائم مشتركة', create: 'إنشاء', namePh: 'اسم القائمة',
    join: 'انضم', codePh: 'رمز الدعوة', invite: 'رمز الدعوة',
    copy: 'نسخ', copied: 'تم النسخ', share: 'مشاركة', play: 'تشغيل',
    songs: 'أغنية', members: 'أعضاء', onDevice: 'على هذا الجهاز',
    owner: 'المالك', editor: 'محرّر', empty: 'لا قوائم مشتركة بعد.',
    addFrom: 'أضف أغاني من', favorites: 'الأغاني المفضلة', recent: 'استمعت مؤخراً',
    add: 'أضف', added: 'تمت الإضافة', remove: 'حذف', del: 'حذف', leave: 'مغادرة',
    confirmDelete: 'حذف للجميع؟', confirmLeave: 'مغادرة هذه القائمة؟',
    cancel: 'إلغاء', loading: 'جارٍ التحميل…',
    errCode: 'هذا الرمز غير صالح.',
    errNotFound: 'لا قائمة بهذا الرمز.',
    errSignIn: 'سجّل دخولك للانضمام برمز.',
    errSetup: 'القوائم المشتركة غير مهيأة بعد.',
    errGeneric: 'حدث خطأ. حاول مجدداً.',
  },
} as const;

interface Source { id: string; label: string; tracks: Track[] }

/** Collaborative playlists entry for the Library view. Cloud when signed
 *  in (Supabase + invite code), on-device list otherwise. */
export function CollabSection({ lang }: { lang: Lang }) {
  const t = lang === 'ar' ? L.ar : L.en;
  const playTracks = usePlayer((s) => s.playTracks);
  const [lists, setLists] = useState<SharedPlaylist[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [sources, setSources] = useState<Source[]>([]);
  const [sourceId, setSourceId] = useState('');
  const [confirmId, setConfirmId] = useState<string | null>(null);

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
    } catch (e) {
      setLists([]);
      setMsg(errText(e));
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
      setSourceId((cur) => cur || next[0]?.id || '');
    })();
  }, [t.favorites, t.recent]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setMsg('');
    try { await fn(); } catch (e) { setMsg(errText(e)); }
    setBusy(false);
  };
  const replace = (pl: SharedPlaylist) =>
    setLists((cur) => (cur || []).map((p) => (p.id === pl.id ? pl : p)));

  const shareCode = async (pl: SharedPlaylist) => {
    const text = `${pl.name} · MJ Music · ${pl.inviteCode}`;
    try {
      if (navigator.share) { await navigator.share({ title: pl.name, text }); return; }
      throw new Error('no-share');
    } catch {
      try { await navigator.clipboard.writeText(pl.inviteCode); setMsg(t.copied); }
      catch { setMsg(pl.inviteCode); }
    }
  };

  return (
    <section className="section collab" aria-label={t.title}>
      <div className="section-head"><h2>{t.title}</h2></div>

      <div className="collab-forms">
        <form className="collab-form" onSubmit={(e) => { e.preventDefault();
          void run(async () => {
            const pl = await createSharedPlaylist(name);
            setName(''); setOpenId(pl.id); await refresh();
          }); }}>
          <input className="text-input" value={name} maxLength={80}
            onChange={(e) => setName(e.target.value)} placeholder={t.namePh}
            aria-label={t.namePh} />
          <button className="btn btn-primary" type="submit" disabled={busy || !name.trim()}>
            <Icon name="plus" size={18} />{t.create}</button>
        </form>
        <form className="collab-form" onSubmit={(e) => { e.preventDefault();
          void run(async () => {
            const pl = await joinSharedPlaylist(code);
            setCode(''); setOpenId(pl.id); await refresh();
          }); }}>
          <input className="text-input" value={code} dir="ltr" maxLength={12}
            autoCapitalize="characters" autoCorrect="off" spellCheck={false}
            onChange={(e) => setCode(normalizeInviteCode(e.target.value))}
            placeholder={t.codePh} aria-label={t.codePh} />
          <button className="btn" type="submit" disabled={busy || code.length < 6}>
            {t.join}</button>
        </form>
      </div>

      {msg && <p className="collab-msg" role="status">{msg}</p>}
      {lists === null && <p className="dim" role="status">{t.loading}</p>}
      {lists !== null && lists.length === 0 && <p className="dim">{t.empty}</p>}

      <div className="rows">
        {(lists || []).map((pl) => {
          const open = openId === pl.id;
          const source = sources.find((s) => s.id === sourceId);
          return (
            <div key={pl.id} className="collab-item">
              <div className="row">
                <button type="button" className="row-hit" aria-expanded={open}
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
                <div className="collab-detail">
                  <div className="collab-invite">
                    <span className="dim">{t.invite}</span>
                    <strong dir="ltr">{pl.inviteCode}</strong>
                    <button type="button" className="chip" onClick={() => void shareCode(pl)}>
                      <Icon name="share" size={14} />{t.share}</button>
                  </div>

                  {sources.length > 0 && (
                    <div className="collab-add">
                      <label className="dim" htmlFor={`collab-src-${pl.id}`}>{t.addFrom}</label>
                      <select id={`collab-src-${pl.id}`} className="text-input"
                        value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
                        {sources.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.label} ({s.tracks.length})</option>
                        ))}
                      </select>
                      <button type="button" className="btn" disabled={busy || !source}
                        onClick={() => void run(async () => {
                          replace(await addToSharedPlaylist(pl, source?.tracks || []));
                          setMsg(t.added);
                        })}>{t.add}</button>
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
                            onClick={() => void run(async () =>
                              replace(await removeFromSharedPlaylist(pl, tr.id)))}>
                            <Icon name="x" size={16} /></button>
                        </span>
                      </div>
                    ))}
                  </div>

                  {confirmId === pl.id ? (
                    <div className="collab-confirm" role="alert">
                      <span>{pl.role === 'owner' || pl.source === 'local'
                        ? t.confirmDelete : t.confirmLeave}</span>
                      <button type="button" className="btn" disabled={busy}
                        onClick={() => void run(async () => {
                          await deleteOrLeaveSharedPlaylist(pl);
                          setConfirmId(null); setOpenId(null); await refresh();
                        })}>{pl.role === 'owner' || pl.source === 'local' ? t.del : t.leave}</button>
                      <button type="button" className="btn btn-ghost"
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
