// Terms of Use & Privacy Policy content (EN/AR). Written to match what the
// code actually does — verified 2026-12-29: no analytics/tracking/ads code,
// optional Supabase account (email code/password/Google; only profile
// incl. selected country, taste and library sync, RLS), collaborative
// shared playlists (track metadata only, invite code, RLS; on-device
// fallback when offline/signed out), library data in IndexedDB (Dexie) +
// localStorage, downloads in IndexedDB/Cache storage on the device.
// If behaviour changes, update this file in the same change.

export interface LegalDoc {
  title: string;
  updated: string;
  intro: string;
  sections: { h: string; body: string[] }[];
}

export const LEGAL_UPDATED = '2026-12-29';

const en: Record<'terms' | 'privacy', LegalDoc> = {
  terms: {
    title: 'Terms of Use',
    updated: `Last updated ${LEGAL_UPDATED}`,
    intro: 'MJ Music is a free, local-first music player. By using it you agree to these terms. They are written plainly, without fine-print tricks.',
    sections: [
      { h: 'What MJ Music is', body: [
        'MJ Music searches and plays music through third-party sources and keeps your library — playlists, favorites, history and downloads — on your own device. An optional account (Supabase) can sync only your profile, taste and library, and lets you create or join collaborative shared playlists; as a guest, or offline, everything stays on your device and shared playlists are kept on-device only.',
        'MJ Music does not host the music catalogue. Streams, artwork, metadata and lyrics come from the third-party services listed in the Privacy Policy, and they remain the property of their respective owners.',
      ] },
      { h: 'Your responsibility', body: [
        'You are responsible for how you use MJ Music, including making sure your use complies with the laws that apply to you and with the terms of any third-party service you connect or import from.',
        'Only import playlists and files you have the right to use. When you send a playlist to another service through TuneMyMusic, you log in on TuneMyMusic itself — MJ Music never sees or stores your password for any service.',
        'Downloads are stored on your device for your personal use. Do not redistribute downloaded content.',
      ] },
      { h: 'Accounts and shared playlists', body: [
        'An account is optional. You can sign in with email and password, with a one-time verification code sent to your email (a code you type in the app, not a sign-in link), or with Google, or continue as a guest. Keep your password and email codes to yourself — anyone with them can sign in as you. You can delete your account yourself in Settings → Account: we email a single-use confirmation link (valid 30 minutes) to the account address, and confirming after opening it permanently deletes the account, profile, synced library, shared playlists and avatar. This works for Google accounts too.',
        'Your profile includes the name and country you choose. The country (shown with its flag where a flag is displayed) shapes charts and recommendations; it is first detected from your IP address country (via ipapi.co / ipwho.is, country code only) or your device timezone, and you can change it at any time. It is a preference, not your precise location — MJ Music does not use GPS and does not store your IP address.',
        'A shared playlist can be joined by anyone signed in who has its invite code, and members can add songs to it. Only share an invite code with people you trust: members can see the playlist name, its songs, and that you are a member, and the owner can delete the playlist for everyone while an editor can leave it. Do not add content you have no right to share.',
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
    intro: 'Short version: MJ Music has no ads, no analytics and no tracking. Your library lives on your device; an optional Supabase account syncs only your profile (including your selected country), taste and library, and powers collaborative shared playlists. The only data that leaves your device is what a search, stream, lyrics lookup or import needs to send to the third-party service providing it.',
    sections: [
      { h: 'Data stored on your device', body: [
        'Your playlists, favorite songs, listening history, search history signals used for recommendations, and downloaded songs are stored locally in your browser (IndexedDB). Preferences such as language, theme, audio quality, equalizer and your last TuneMyMusic destination are stored in localStorage.',
        'This data stays on your device unless you create the optional Supabase account and sync, which stores only your profile (name, selected country — shown with its flag where a flag is displayed — and avatar), taste profile and library (playlists, favorites, history) under Row Level Security. Your country is first detected from your IP address country (country code only, via ipapi.co / ipwho.is) or your device timezone, is changeable in Settings, and is used for charts and recommendations; MJ Music does not store your IP address and does not collect GPS or precise location. Downloads never sync. Recommendations (“Made for You”, radio) are computed on your device from your local history. While you are signed in, MJ Music also records each signed-in device — type (phone/tablet/laptop/desktop), model when your browser exposes it, operating system, browser, platform (web/PWA/Android app), the country code of your IP address and last-use time — so the admin can see which devices use an account. Only the admin can read these device records (Row Level Security); the IP address itself and fingerprinting signals are never stored, only its country code, and they are deleted with the account.',
        'Account sign-in: if you use an email verification code, Supabase sends a one-time code to your email and you type that code in the app — MJ Music does not ask you to sign in through an email link. If you sign in with Google, Google and Supabase process that sign-in under their own policies; MJ Music receives your account identity (such as email, name and avatar) from Supabase.',
        'Shared playlists: when signed in and online, a shared playlist stores its name, invite code, member account ids and roles, and the metadata of its songs (title, artist, album, cover, duration and source id) in Supabase under Row Level Security, so members — and only members, plus anyone you give the invite code to so they can join — can see and add songs. Stream URLs, downloads and audio are never uploaded. When you are offline or not signed in, a shared playlist and its code are stored only in localStorage on this device and are not visible to anyone else.',
      ] },
      { h: 'What is sent to third parties, and when', body: [
        'Searching and playing: your search text and the track you play are sent to the music sources that answer the request — JioSaavn (through public API instances), Audius, and the iTunes and Deezer catalogues used to verify and enrich results. Streaming a song contacts the source hosting that stream, which will see your IP address like any website you visit.',
        'Lyrics: the song title, artist and duration are sent to LRCLIB to find matching lyrics.',
        'Importing: if you paste a playlist link, that link is sent to MJ Music’s small import function (hosted on Vercel) and, where needed, to public resolver services, so the playlist’s track list can be read. The track titles and artists are then searched against the music sources above to match them. If you import a file, the file is read on your device and only the track titles/artists are searched the same way.',
        'TuneMyMusic: when you create a TuneMyMusic link, the playlist name and its track titles/artists are sent to TuneMyMusic’s API to build the share link. When you open TuneMyMusic and log in there, that happens entirely on TuneMyMusic under its own privacy policy — MJ Music receives no signal back and never sees your credentials.',
        'App announcement and feature flags: the app may read a public announcement/feature-flag configuration from Supabase; that request carries no library or profile data beyond the standard connection data any web request carries.',
        'Hosting and fonts: the app itself is hosted on Vercel, which processes standard web-server logs (such as IP address and browser type) to deliver the site. Fonts are loaded from Google Fonts, which receives your IP address when the font files are fetched.',
      ] },
      { h: 'What MJ Music does not do', body: [
        'The account is optional; as a guest no email is collected and no library data is synced or shared. No advertising, no analytics, no tracking pixels, no fingerprinting, and no sale or sharing of personal data — MJ Music does not collect personal data to sell in the first place.',
        'Each third-party service above has its own privacy policy, which governs what it does with the requests it receives. MJ Music cannot control that.',
      ] },
      { h: 'Deleting your data', body: [
        'On your device, you delete data yourself: clear this site’s data in your browser settings (site data / cookies and storage) to erase your library, history, preferences and any on-device shared playlists, and delete downloaded songs from the Downloads screen or by clearing site data. For a cloud shared playlist, the owner can delete it for everyone and an editor can leave it, in the Library. If you created the optional account, delete it yourself in Settings → Account → Delete Account: MJ Music emails a single-use confirmation link (valid 30 minutes) to the account address — including for Google accounts — and confirming after opening it permanently deletes the account and its synced profile, taste, library, device records, shared-playlist memberships and avatar, and signs you out. Downloads and imported local files on your device are not synced and stay until you delete them.',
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
        'يبحث MJ Music عن الموسيقى ويشغّلها عبر مصادر خارجية، ويحتفظ بمكتبتك — قوائم التشغيل والمفضلة والسجل والتنزيلات — على جهازك أنت. حساب اختياري (Supabase) يمكنه مزامنة ملفك وذوقك ومكتبتك فقط، ويتيح إنشاء قوائم مشتركة تعاونية أو الانضمام إليها؛ وكضيف أو دون اتصال يبقى كل شيء على جهازك وتبقى القوائم المشتركة على الجهاز فقط.',
        'MJ Music لا يستضيف كتالوج الموسيقى. البث والصور والبيانات والكلمات تأتي من الخدمات الخارجية المذكورة في سياسة الخصوصية، وتبقى ملكاً لأصحابها.',
      ] },
      { h: 'مسؤوليتك', body: [
        'أنت مسؤول عن طريقة استعمالك لـ MJ Music، بما في ذلك التأكد أن استعمالك يحترم القوانين المطبقة عليك وشروط أي خدمة خارجية تربطها أو تستورد منها.',
        'استورد فقط القوائم والملفات التي لك الحق في استعمالها. عندما ترسل قائمة إلى خدمة أخرى عبر TuneMyMusic، تسجّل دخولك في TuneMyMusic نفسه — MJ Music لا يرى ولا يخزّن كلمة سرّك لأي خدمة.',
        'التنزيلات تُحفظ على جهازك لاستعمالك الشخصي. لا تعيد توزيع المحتوى المنزّل.',
      ] },
      { h: 'الحسابات والقوائم المشتركة', body: [
        'الحساب اختياري. يمكنك تسجيل الدخول بالبريد وكلمة السر، أو برمز تحقق لمرة واحدة يُرسَل إلى بريدك (رمز تكتبه داخل التطبيق، وليس رابط تسجيل دخول)، أو بـGoogle، أو المتابعة كضيف. احتفظ بكلمة سرّك ورموز بريدك لنفسك — من يملكها يستطيع تسجيل الدخول باسمك. يمكنك حذف حسابك بنفسك من الإعدادات ← الحساب: نرسل رابط تأكيد لمرة واحدة (صالح 30 دقيقة) إلى بريد الحساب، والتأكيد بعد فتحه يحذف نهائياً الحساب والملف والمكتبة المتزامنة والقوائم المشتركة والصورة. يعمل هذا لحسابات Google أيضاً.',
        'يشمل ملفك الاسم والبلد اللذين تختارهما. البلد (يظهر مع علمه حيث يُعرَض العلم) يشكّل القوائم والتوصيات؛ يُخمَّن أولاً من المنطقة الزمنية/لغة جهازك ويمكنك تغييره في أي وقت. هو تفضيل، وليس موقعك الدقيق — MJ Music لا يستعمل GPS.',
        'أي شخص مسجّل الدخول ويملك رمز دعوة قائمة مشتركة يستطيع الانضمام إليها، والأعضاء يستطيعون إضافة أغانٍ. شارك رمز الدعوة فقط مع من تثق بهم: الأعضاء يرون اسم القائمة وأغانيها وأنّك عضو فيها، والمالك يستطيع حذف القائمة للجميع بينما المحرّر يستطيع مغادرتها. لا تضف محتوى لا حقّ لك في مشاركته.',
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
    intro: 'باختصار: MJ Music بلا إعلانات، بلا تحليلات، وبلا تتبّع. مكتبتك تعيش على جهازك؛ وحساب Supabase اختياري يزامن فقط ملفك (بما فيه بلدك المختار) وذوقك ومكتبتك، ويشغّل القوائم المشتركة التعاونية. البيانات الوحيدة التي تغادر جهازك هي ما يحتاجه البحث أو البث أو جلب الكلمات أو الاستيراد لإرساله إلى الخدمة الخارجية التي توفّره.',
    sections: [
      { h: 'بيانات تُحفظ على جهازك', body: [
        'قوائم التشغيل والأغاني المفضلة وسجل الاستماع وإشارات سجل البحث المستعملة في التوصيات والأغاني المنزّلة تُحفظ محلياً في متصفحك (IndexedDB). التفضيلات مثل اللغة والمظهر وجودة الصوت والمعادل وآخر وجهة TuneMyMusic اخترتها تُحفظ في localStorage.',
        'تبقى هذه البيانات على جهازك ما لم تنشئ حساب Supabase الاختياري وتزامن، فيُحفظ فقط ملفك (الاسم والبلد المختار — يظهر مع علمه حيث يُعرَض العلم — والصورة) وملف ذوقك ومكتبتك (القوائم والمفضلة والسجل) تحت Row Level Security. بلدك يُخمَّن أولاً من المنطقة الزمنية/لغة جهازك، ويمكن تغييره في الإعدادات، ويُستعمل للقوائم والتوصيات؛ MJ Music لا يجمع GPS ولا موقعاً دقيقاً. التنزيلات لا تتزامن أبداً. التوصيات («صُنع لك» والراديو) تُحسب على جهازك من سجلّك المحلي. وأثناء تسجيل دخولك، يسجّل MJ Music أيضاً كل جهاز مسجّل — النوع (هاتف/لوحي/حاسوب محمول/مكتبي) والطراز عندما يتيحه متصفحك ونظام التشغيل والمتصفح والمنصة (ويب/PWA/تطبيق Android) وكود بلد عنوان IP ووقت آخر استخدام — حتى يرى المشرف أي أجهزة تستعمل الحساب. المشرف وحده يستطيع قراءة سجلات الأجهزة هذه (Row Level Security)؛ لا يُحفظ عنوان IP نفسه ولا إشارات بصمة، فقط كود البلد، وتُحذف مع الحساب.',
        'تسجيل الدخول: إذا استعملت رمز تحقق بالبريد، يرسل Supabase رمزاً لمرة واحدة إلى بريدك وتكتب ذلك الرمز داخل التطبيق — MJ Music لا يطلب منك تسجيل الدخول عبر رابط في البريد. وإذا سجّلت الدخول بـGoogle، تعالج Google وSupabase ذلك التسجيل تحت سياساتهما؛ ويتلقى MJ Music هوية حسابك (مثل البريد والاسم والصورة) من Supabase.',
        'القوائم المشتركة: عند تسجيل الدخول والاتصال، تحفظ القائمة المشتركة اسمها ورمز دعوتها ومعرّفات حسابات أعضائها وأدوارهم وبيانات أغانيها (العنوان والفنان والألبوم والصورة والمدة ومعرّف المصدر) في Supabase تحت Row Level Security، فيراها الأعضاء فقط — ومن تعطيه رمز الدعوة لينضم — ويضيفون أغاني. روابط البث والتنزيلات والصوت لا تُرفع أبداً. ودون اتصال أو دون تسجيل دخول، تُحفظ القائمة المشتركة ورمزها فقط في localStorage على هذا الجهاز ولا يراها أحد آخر.',
      ] },
      { h: 'ما يُرسَل إلى أطراف خارجية، ومتى', body: [
        'البحث والتشغيل: نصّ بحثك والأغنية التي تشغّلها يُرسَلان إلى مصادر الموسيقى التي تجيب الطلب — JioSaavn (عبر نسخ API عمومية) وAudius وكتالوجا iTunes وDeezer المستعملان للتحقق من النتائج وإغنائها. بثّ أغنية يتصل بالمصدر الذي يستضيف ذلك البث، وسيرى عنوان IP الخاص بك كما يراه أي موقع تزوره.',
        'الكلمات: عنوان الأغنية والفنان والمدة تُرسَل إلى LRCLIB للعثور على الكلمات المطابقة.',
        'الاستيراد: إذا لصقت رابط قائمة تشغيل، يُرسَل ذلك الرابط إلى دالة الاستيراد الصغيرة الخاصة بـ MJ Music (مستضافة على Vercel) وعند الحاجة إلى خدمات حلّ عمومية، حتى تُقرأ قائمة أغاني القائمة. ثم تُبحَث عناوين الأغاني والفنانون في مصادر الموسيقى أعلاه لمطابقتها. إذا استوردت ملفاً، يُقرأ الملف على جهازك وتُبحَث عناوين الأغاني والفنانون فقط بنفس الطريقة.',
        'TuneMyMusic: عندما تنشئ رابط TuneMyMusic، يُرسَل اسم القائمة وعناوين أغانيها وفنانوها إلى API الخاص بـ TuneMyMusic لبناء رابط المشاركة. وعندما تفتح TuneMyMusic وتسجّل دخولك هناك، يحدث ذلك بالكامل داخل TuneMyMusic تحت سياسة خصوصيته — MJ Music لا يتلقى أي إشارة رجوع ولا يرى بيانات دخولك أبداً.',
        'إعلان التطبيق وأعلام الميزات: قد يقرأ التطبيق إعداد إعلان/أعلام ميزات عمومياً من Supabase؛ ذلك الطلب لا يحمل بيانات مكتبة أو ملف سوى بيانات الاتصال المعتادة لأي طلب ويب.',
        'الاستضافة والخطوط: التطبيق نفسه مستضاف على Vercel، الذي يعالج سجلات خادم الويب المعتادة (مثل عنوان IP ونوع المتصفح) لتوصيل الموقع. الخطوط تُحمَّل من Google Fonts، الذي يتلقى عنوان IP الخاص بك عند جلب ملفات الخط.',
      ] },
      { h: 'ما لا يفعله MJ Music', body: [
        'الحساب اختياري؛ وكضيف لا يُجمع بريد إلكتروني ولا تُزامن أو تُشارك بيانات مكتبتك. لا إعلانات، لا تحليلات، لا بكسلات تتبّع، لا بصمة متصفح، ولا بيع أو مشاركة لبيانات شخصية — MJ Music لا يجمع بيانات شخصية ليبيعها أصلاً.',
        'لكل خدمة خارجية أعلاه سياسة خصوصيتها الخاصة، وهي التي تحكم ما تفعله بالطلبات التي تتلقاها. MJ Music لا يستطيع التحكم في ذلك.',
      ] },
      { h: 'حذف بياناتك', body: [
        'على جهازك تحذف البيانات بنفسك: امسح بيانات هذا الموقع من إعدادات متصفحك (بيانات الموقع / الكوكيز والتخزين) لمحو مكتبتك وسجلّك وتفضيلاتك وأي قوائم مشتركة على الجهاز، واحذف الأغاني المنزّلة من شاشة التنزيلات أو بمسح بيانات الموقع. ولقائمة مشتركة سحابية، المالك يستطيع حذفها للجميع والمحرّر مغادرتها، من المكتبة. وإذا أنشأت الحساب الاختياري، احذفه بنفسك من الإعدادات ← الحساب ← حذف الحساب: يرسل MJ Music رابط تأكيد لمرة واحدة (صالح 30 دقيقة) إلى بريد الحساب — بما فيه حسابات Google — والتأكيد بعد فتحه يحذف نهائياً الحساب وملفه وذوقه ومكتبته المتزامنة وسجلات أجهزته وعضوياته في القوائم المشتركة وصورته، ويسجّل خروجك. التنزيلات والملفات المحلية المستوردة على جهازك لا تتزامن وتبقى حتى تحذفها بنفسك.',
      ] },
      { h: 'التغييرات', body: [
        'إذا تغيّر سلوك MJ Music مع البيانات، ستُحدَّث هذه السياسة ويتغيّر معها تاريخ «آخر تحديث» أعلاه.',
      ] },
    ],
  },
};

import { fr, de, es, ru, uk, zh, ja } from './legal-locales';
export const LEGAL: Record<string, Record<'terms' | 'privacy', LegalDoc>> = { en, ar, fr, de, es, ru, uk, zh, ja };
