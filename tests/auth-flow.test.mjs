import './ts-loader.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
globalThis.localStorage = { _:{}, getItem(k){return this._[k]??null}, setItem(k,v){this._[k]=v}, removeItem(k){delete this._[k]} };
globalThis.window = { dispatchEvent(){} };
globalThis.CustomEvent = class { constructor(n){this.type=n} };
const calls=[];
let handler=()=>({ok:true,json:async()=>({})});
globalThis.fetch=async(url,init={})=>{calls.push({url,body:JSON.parse(init.body||'{}'),method:init.method});return handler(url,init);};
const sb=await import('../src/engine/supabase.ts');
test('signup outcomes: session vs confirm (incl existing empty identities)',()=>{
  assert.equal(sb.signupOutcome({access_token:'x'}),'signed-in');
  assert.equal(sb.signupOutcome({user:{identities:[]}}),'confirm-email');
  assert.equal(sb.signupOutcome({user:{id:'1'}}),'confirm-email');
});
test('resend uses /resend type signup; verify tries signup then email',async()=>{
  handler=()=>({ok:true,json:async()=>({})});
  await sb.resendSignupCode('a@b.com');
  assert.match(calls.at(-1).url,/\/resend$/); assert.equal(calls.at(-1).body.type,'signup');
  let n=0; handler=()=> (++n===1?{ok:false,json:async()=>({msg:'bad'})}:{ok:true,json:async()=>({access_token:'t',user:{id:'1',email:'a@b.com'}})});
  await sb.verifyEmailOtp('a@b.com','123456');
  assert.deepEqual(calls.filter(c=>c.url.endsWith('/verify')).slice(-2).map(c=>c.body.type),['signup','email']);
});
test('forgot password: recover + verify recovery + PUT new password',async()=>{
  handler=(url,init)=>({ok:true,json:async()=> url.endsWith('/verify')?{access_token:'t',user:{id:'1',email:'a@b.com'}}:{}});
  await sb.requestPasswordReset('a@b.com');
  assert.match(calls.filter(c=>c.url.includes('/auth/v1/')).at(-1).url,/\/recover$/);
  await sb.resetPasswordWithCode('a@b.com','123456','newpass1');
  const v=calls.filter(c=>c.url.endsWith('/verify')).at(-1),u=calls.filter(c=>c.method==='PUT').at(-1);
  assert.equal(v.body.type,'recovery'); assert.match(u.url,/\/user$/);
  assert.equal(u.method,'PUT'); assert.equal(u.body.password,'newpass1');
});
