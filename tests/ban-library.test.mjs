import test from 'node:test'; import assert from 'node:assert';
import { readFileSync } from 'node:fs';
const read=(p)=>readFileSync(new URL(p,import.meta.url),'utf8');
test('ban schema + RLS',()=>{const sql=read('../supabase/ban.sql');assert.match(sql,/banned boolean/);assert.match(sql,/is_banned/);assert.match(sql,/not public\.is_banned/);});
test('admin ban + ban screen + autosync + offline library',()=>{
 const sb=read('../src/engine/supabase.ts'),app=read('../src/App.tsx'),acc=read('../src/components/Account.tsx');
 assert.match(sb,/adminSetBanned/);assert.match(sb,/scheduleLibrarySync/);
 assert.match(app,/ban-screen/);assert.match(app,/downloadLibrary/);assert.ok((app.match(/scheduleLibrarySync\(\)/g)||[]).length>=4);
 assert.match(acc,/adminSetBanned/);});
