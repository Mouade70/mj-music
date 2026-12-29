import test from 'node:test'; import assert from 'node:assert';
import { readFileSync } from 'node:fs';
const read=(p)=>readFileSync(new URL(p,import.meta.url),'utf8');
test('ban schema + RLS',()=>{const sql=read('../supabase/ban.sql');assert.match(sql,/banned boolean/);assert.match(sql,/is_banned/);assert.match(sql,/not public\.is_banned/);});
test('admin ban + ban screen + autosync + offline library',()=>{
 const sb=read('../src/engine/supabase.ts'),app=read('../src/App.tsx'),acc=read('../src/components/Account.tsx');
 assert.match(sb,/adminSetBanned/);assert.match(sb,/scheduleLibrarySync/);
 assert.match(app,/ban-screen/);assert.match(app,/downloadLibrary/);assert.ok((app.match(/scheduleLibrarySync\(\)/g)||[]).length>=4);
 assert.match(acc,/adminSetBanned/);});
test('ban write is verified, never a silent RLS no-op',()=>{
 const sb=read('../src/engine/supabase.ts');
 assert.match(sb,/select=id,banned,ban_reason,banned_at/);
 assert.match(sb,/ban-not-applied/);
 assert.match(sb,/role-not-applied/);
 assert.match(sb,/banned_at: banned \? new Date\(\)\.toISOString\(\) : null/);});
test('ban is re-checked live, not only on mount',()=>{
 const sb=read('../src/engine/supabase.ts'),app=read('../src/App.tsx');
 assert.match(sb,/export async function checkMyBan/);
 assert.match(sb,/select=banned,ban_reason/);
 assert.match(app,/checkMyBan\(\)/);
 assert.match(app,/setInterval\(check, 30_000\)/);
 assert.match(app,/visibilitychange/);
 assert.match(app,/addEventListener\('focus', check\)/);
 assert.match(app,/addEventListener\('mj-account', check\)/);
 assert.match(app,/if \(banned\) return/);
 assert.match(app,/usePlayer\.getState\(\)\.pause\(\)/);});
test('profile backfill cannot drop the banned flag',()=>{
 const sb=read('../src/engine/supabase.ts');
 assert.match(sb,/banned: profile\.banned, banReason: profile\.banReason/);
 assert.match(sb,/resolution=ignore-duplicates/);});
test('ban screen copy, support mailto, all languages',()=>{
 const app=read('../src/App.tsx'),i18n=read('../src/i18n.ts'),fr=read('../src/locales/fr-de-es.ts'),ru=read('../src/locales/ru-uk-zh-ja.ts');
 assert.match(app,/t\.bannedTitle/);assert.match(app,/t\.bannedSupport/);
 assert.match(app,/mailto:djallelmouade06@gmail\.com/);
 assert.match(i18n,/تم حظرك لنشاط مشبوه/);
 assert.match(i18n,/إذا كنت تعتقد أن هناك مشكلة، اتصل بالدعم/);
 assert.equal((i18n.match(/bannedTitle:/g)||[]).length,2);
 assert.equal((fr.match(/bannedTitle:/g)||[]).length,3);
 assert.equal((ru.match(/bannedTitle:/g)||[]).length,4);});
test('ban title visible in light and dark themes',()=>{
 const css=read('../src/styles.css');
 assert.match(css,/\.ban-screen\{[^}]*background:var\(--bg\);color:var\(--label\)/);
 assert.match(css,/\.ban-screen h1\{[^}]*color:var\(--label\)/);
 assert.doesNotMatch(css,/\.ban-screen\{[^}]*var\(--text/);});
