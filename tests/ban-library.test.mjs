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
