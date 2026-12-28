// Terms of Use & Privacy Policy content (EN/AR). Written to match what the
// code actually does — verified 2026-12-28: no analytics/tracking/ads code,
// optional Supabase account (only account+taste+library sync, RLS), library data in IndexedDB (Dexie) + localStorage,
// downloads in IndexedDB/Cache storage on the device. If behaviour changes,
// update this file in the same change.
import type { Lang } from './i18n';

export interface LegalDoc {
  title: string;
  updated: string;
  intro: string;
  sections: { h: string; body: string[] }[];
}

export const LEGAL_UPDATED = '2026-12-28';

const en: Record<'terms' | 'privacy', LegalDoc> = {
  terms: {
    title: 'Terms of Use',
    updated: `Last updated ${LEGAL_UPDATED}`,
    intro: 'MJ Music is a free, local-first music player. By using it you agree to these terms. They are written plainly, without fine-print tricks.',
    sections: [
      { h: 'What MJ Music is', body: [
        'MJ Music searches and plays music through third-party sources and keeps your library — playlists, favorites, history and downloads — on your own device. An optional account (Supabase) can sync only your profile, taste and library; without it everything stays on your device.',
        'MJ Music does not host the music catalogue. Streams, artwork, metadata and lyrics come from the third-party services listed in the Privacy Policy, and they remain the property of their respective owners.',
      ] },
      { h: 'Your responsibility', body: [
        'You are responsible for how you use MJ Music, including making sure your use complies with the laws that apply to you and with the terms of any third-party service you connect or import from.',
        'Only import playlists and files you have the right to use. When you send a playlist to another service through TuneMyMusic, you log in on TuneMyMusic itself — MJ Music never sees or stores your password for any service.',
        'Downloads are stored on your device for your personal use. Do not redistribute downloaded content.',
      ] },
      { h: 'Availability — no guarantees', body: [
        'MJ Music is provided “as is”, free of charge, without warranties of any kind. Third-party sources can change, slow down, remove content or stop working at any time, so a song, source or feature that works today may not work tomorrow. Availability of any track is not guaranteed.',
        'Search results and matches are automated and can be wrong — a result may be a different recording, a cover, or mislabelled. Lyrics are provided by LRCLIB and may be incomplete or inaccurate.',
      ] },
      { h: 'Trademarks', body: [
        'Spotify, Apple Music, YouTube Music, Deezer, TIDAL, Amazon Music and TuneMyMusic are trademarks of their respective owners. Their names and icons appear in MJ Music only to identify where a playlist comes from or goes to. MJ Music is not affiliated with, sponsored or endorsed by any of them.',
      ] },
      { h: 'Changes', body: [
        'These terms may be updated as the app changes. The “last updated” date above always shows the current version; continuing to use MJ Music after a change means you accept the updated terms.',
      ] },
    ],
  },
  privacy: {
    title: 'Privacy Policy',
    updated: `Last updated ${LEGAL_UPDATED}`,
    intro: 'Short version: MJ Music has no ads, no analytics and no tracking. Your library lives on your device; an optional Supabase account syncs only your profile, taste and library. The only data that leaves your device is what a search, stream, lyrics lookup or import needs to send to the third-party service providing it.',
    sections: [
      { h: 'Data stored on your device', body: [
        'Your playlists, favorite songs, listening history, search history signals used for recommendations, and downloaded songs are stored locally in your browser (IndexedDB). Preferences such as language, theme, audio quality, equalizer and your last TuneMyMusic destination are stored in localStorage.',
        'This data stays on your device unless you create the optional Supabase account and sync, which stores only your profile (name, country, avatar), taste profile and library (playlists, favorites, history) under Row Level Security. Downloads never sync. Recommendations (“Made for You”, radio) are computed on your device from your local history.',
      ] },
      { h: 'What is sent to third parties, and when', body: [
        'Searching and playing: your search text and the track you play are sent to the music sources that answer the request — JioSaavn (through public API instances), Audius, and the iTunes and Deezer catalogues used to verify and enrich results. Streaming a song contacts the source hosting that stream, which will see your IP address like any website you visit.',
        'Lyrics: the song title, artist and duration are sent to LRCLIB to find matching lyrics.',
        'Importing: if you paste a playlist link, that link is sent to MJ Music’s small import function (hosted on Vercel) and, where needed, to public resolver services, so the playlist’s track list can be read. The track titles and artists are then searched against the music sources above to match them. If you import a file, the file is read on your device and only the track titles/artists are searched the same way.',
        'TuneMyMusic: when you create a TuneMyMusic link, the playlist name and its track titles/artists are sent to TuneMyMusic’s API to build the share link. When you open TuneMyMusic and log in there, that happens entirely on TuneMyMusic under its own privacy policy — MJ Music receives no signal back and never sees your credentials.',
        'Hosting and fonts: the app itself is hosted on Vercel, which processes standard web-server logs (such as IP address and browser type) to deliver the site. Fonts are loaded from Google Fonts, which receives your IP address when the font files are fetched.',
      ] },
      { h: 'What MJ Music does not do', body: [
        'The account is optional; without it no email is collected. No advertising, no analytics, no tracking pixels, no fingerprinting, and no sale or sharing of personal data — MJ Music does not collect personal data to sell in the first place.',
        'Each third-party service above has its own privacy policy, which governs what it does with the requests it receives. MJ Music cannot control that.',
      ] },
      { h: 'Deleting your data', body: [
        'Because everything is on your device, you delete it yourself: clear this site’s data in your browser settings (site data / cookies and storage) to erase your library, history and preferences, and delete downloaded songs from the Downloads screen or by clearing site data. If you created the optional account, sign out and ask the admin to delete it, or delete the user in Supabase.',
      ] },
      { h: 'Changes', body: [
        'If MJ Music’s data behaviour changes, this policy will be updated and the “last updated” date above will change with it.',
      ] },
    ],
  },
};

const ar: Record<'terms' | 'privacy', LegalDoc> = {
  terms: {
    title: 'شروط الاستخدام',
    updated: `آخر تحديث ${LEGAL_UPDATED}`,
    intro: 'MJ Music مشغّل موسيقى مجاني يعمل محلياً أولاً. باستعمالك له توافق على هذه الشروط. مكتوبة بلغة واضحة، بلا حيل في الحروف الصغيرة.',
    sections: [
      { h: 'ما هو MJ Music', body: [
        'يبحث MJ Music عن الموسيقى ويشغّلها عبر مصادر خارجية، ويحتفظ بمكتبتك — قوائم التشغيل والمفضلة والسجل والتنزيلات — على جهازك أنت. لا يوجد حساب MJ Music ولا خادم MJ Music يخزّن مكتبتك.',
        'MJ Music لا يستضيف كتالوج الموسيقى. البث والصور والبيانات والكلمات تأتي من الخدمات الخارجية المذكورة في سياسة الخصوصية، وتبقى ملكاً لأصحابها.',
      ] },
      { h: 'مسؤوليتك', body: [
        'أنت مسؤول عن طريقة استعمالك لـ MJ Music، بما في ذلك التأكد أن استعمالك يحترم القوانين المطبقة عليك وشروط أي خدمة خارجية تربطها أو تستورد منها.',
        'استورد فقط القوائم والملفات التي لك الحق في استعمالها. عندما ترسل قائمة إلى خدمة أخرى عبر TuneMyMusic، تسجّل دخولك في TuneMyMusic نفسه — MJ Music لا يرى ولا يخزّن كلمة سرّك لأي خدمة.',
        'التنزيلات تُحفظ على جهازك لاستعمالك الشخصي. لا تعيد توزيع المحتوى المنزّل.',
      ] },
      { h: 'التوفر — بلا ضمانات', body: [
        'يُقدَّم MJ Music «كما هو»، مجاناً، دون أي ضمانات. المصادر الخارجية قد تتغيّر أو تبطأ أو تحذف محتوى أو تتوقف في أي وقت، فأغنية أو مصدر أو ميزة تعمل اليوم قد لا تعمل غداً. توفر أي أغنية غير مضمون.',
        'نتائج البحث والمطابقة آلية وقد تخطئ — قد تكون النتيجة تسجيلاً مختلفاً أو نسخة مقلّدة أو مصنّفة خطأً. الكلمات يوفرها LRCLIB وقد تكون ناقصة أو غير دقيقة.',
      ] },
      { h: 'العلامات التجارية', body: [
        'Spotify وApple Music وYouTube Music وDeezer وTIDAL وAmazon Music وTuneMyMusic علامات تجارية لأصحابها. أسماؤها وأيقوناتها تظهر في MJ Music فقط لتعريف من أين تأتي القائمة أو إلى أين تذهب. MJ Music غير تابع لأيٍّ منها ولا مدعوم ولا معتمد من طرفها.',
      ] },
      { h: 'التغييرات', body: [
        'قد تُحدَّث هذه الشروط مع تطوّر التطبيق. تاريخ «آخر تحديث» أعلاه يبيّن دائماً النسخة الحالية؛ استمرارك في استعمال MJ Music بعد أي تغيير يعني قبولك الشروط المحدّثة.',
      ] },
    ],
  },
  privacy: {
    title: 'سياسة الخصوصية',
    updated: `آخر تحديث ${LEGAL_UPDATED}`,
    intro: 'باختصار: MJ Music بلا حساب، بلا إعلانات، بلا تحليلات، وبلا تتبّع. مكتبتك تعيش على جهازك. البيانات الوحيدة التي تغادر جهازك هي ما يحتاجه البحث أو البث أو جلب الكلمات أو الاستيراد لإرساله إلى الخدمة الخارجية التي توفّره.',
    sections: [
      { h: 'بيانات تُحفظ على جهازك', body: [
        'قوائم التشغيل والأغاني المفضلة وسجل الاستماع وإشارات سجل البحث المستعملة في التوصيات والأغاني المنزّلة تُحفظ محلياً في متصفحك (IndexedDB). التفضيلات مثل اللغة والمظهر وجودة الصوت والمعادل وآخر وجهة TuneMyMusic اخترتها تُحفظ في localStorage.',
        'هذه البيانات لا تذهب أبداً إلى خادم MJ Music — لا يوجد خادم لمكتبتك أصلاً. التوصيات («صُنع لك» والراديو) تُحسب على جهازك من سجلّك المحلي.',
      ] },
      { h: 'ما يُرسَل إلى أطراف خارجية، ومتى', body: [
        'البحث والتشغيل: نصّ بحثك والأغنية التي تشغّلها يُرسَلان إلى مصادر الموسيقى التي تجيب الطلب — JioSaavn (عبر نسخ API عمومية) وAudius وكتالوجا iTunes وDeezer المستعملان للتحقق من النتائج وإغنائها. بثّ أغنية يتصل بالمصدر الذي يستضيف ذلك البث، وسيرى عنوان IP الخاص بك كما يراه أي موقع تزوره.',
        'الكلمات: عنوان الأغنية والفنان والمدة تُرسَل إلى LRCLIB للعثور على الكلمات المطابقة.',
        'الاستيراد: إذا لصقت رابط قائمة تشغيل، يُرسَل ذلك الرابط إلى دالة الاستيراد الصغيرة الخاصة بـ MJ Music (مستضافة على Vercel) وعند الحاجة إلى خدمات حلّ عمومية، حتى تُقرأ قائمة أغاني القائمة. ثم تُبحَث عناوين الأغاني والفنانون في مصادر الموسيقى أعلاه لمطابقتها. إذا استوردت ملفاً، يُقرأ الملف على جهازك وتُبحَث عناوين الأغاني والفنانون فقط بنفس الطريقة.',
        'TuneMyMusic: عندما تنشئ رابط TuneMyMusic، يُرسَل اسم القائمة وعناوين أغانيها وفنانوها إلى API الخاص بـ TuneMyMusic لبناء رابط المشاركة. وعندما تفتح TuneMyMusic وتسجّل دخولك هناك، يحدث ذلك بالكامل داخل TuneMyMusic تحت سياسة خصوصيته — MJ Music لا يتلقى أي إشارة رجوع ولا يرى بيانات دخولك أبداً.',
        'الاستضافة والخطوط: التطبيق نفسه مستضاف على Vercel، الذي يعالج سجلات خادم الويب المعتادة (مثل عنوان IP ونوع المتصفح) لتوصيل الموقع. الخطوط تُحمَّل من Google Fonts، الذي يتلقى عنوان IP الخاص بك عند جلب ملفات الخط.',
      ] },
      { h: 'ما لا يفعله MJ Music', body: [
        'لا حساب، لا تسجيل، لا جمع بريد إلكتروني. لا إعلانات، لا تحليلات، لا بكسلات تتبّع، لا بصمة متصفح، ولا بيع أو مشاركة لبيانات شخصية — MJ Music لا يجمع بيانات شخصية ليبيعها أصلاً.',
        'لكل خدمة خارجية أعلاه سياسة خصوصيتها الخاصة، وهي التي تحكم ما تفعله بالطلبات التي تتلقاها. MJ Music لا يستطيع التحكم في ذلك.',
      ] },
      { h: 'حذف بياناتك', body: [
        'لأن كل شيء على جهازك، تحذفه بنفسك: امسح بيانات هذا الموقع من إعدادات متصفحك (بيانات الموقع / الكوكيز والتخزين) لمحو مكتبتك وسجلّك وتفضيلاتك، واحذف الأغاني المنزّلة من شاشة التنزيلات أو بمسح بيانات الموقع. لا يوجد حساب لإغلاقه ولا شيء تطلبه منا.',
      ] },
      { h: 'التغييرات', body: [
        'إذا تغيّر سلوك MJ Music مع البيانات، ستُحدَّث هذه السياسة ويتغيّر معها تاريخ «آخر تحديث» أعلاه.',
      ] },
    ],
  },
};

export const LEGAL: Record<Lang, Record<'terms' | 'privacy', LegalDoc>> = { en, ar };
