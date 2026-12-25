// Attacks a local copy (npm run dev, fresh database, ADMIN_PASSWORD=correct-horse-battery). Run: node test/security.mjs
const B='http://localhost:8787/api/'; let bad=0;
// The page that opened the test last holds a seat. These calls play that page unless they name a seat.
const seats={};
const call=async(path,body={},cookie='',h={})=>{if(path.startsWith('student/attempt/')&&body?.constructor===Object&&!('seat' in body))body={seat:seats[cookie],...body};const r=await fetch(B+path,{method:'POST',headers:{'content-type':'application/json',...(cookie?{cookie}:{}),...h},body:typeof body==='string'?body:JSON.stringify(body)});const t=await r.text();let j;try{j=JSON.parse(t)}catch{};if(j?.seat)seats[cookie]=j.seat;return{s:r.status,t,j,c:(r.headers.get('set-cookie')||'').split(';')[0],full:r.headers.get('set-cookie')}};
const ok=(name,pass,extra='')=>{if(!pass)bad++;console.log(pass?'PASS':'FAIL',name,extra)};
const admin=(await call('admin/login',{user:'admin',password:'correct-horse-battery'})).c;
await call('admin/students/add',{names:['<img src=x onerror=alert(1)>',"Bob'); DROP TABLE students;--"]},admin);
let o=(await call('admin/overview',{},admin)).j; const T=o.tests[0].id;
await call('admin/tests/update',{id:T,field:'open',value:true},admin);
const [s1,s2]=await Promise.all(o.students.map(async s=>(await call('student/login',{code:s.code})).c));
const adminPaths=['overview','live','students/add','students/remove','tests/add','tests/save','tests/copy','tests/update','tests/remove','tests/get','attempts/get','attempts/release','attempts/reset','settings','desmos'];
for(const [n,c] of [['no cookie',''],['student cookie',s1],['student cookie renamed',s1.replace(/^student=/,'admin=')],['role edited',s1.replace(/student/g,'admin')],['garbage','admin=admin.admin.99999999999999.00']]) { const r=await Promise.all(adminPaths.map(p=>call('admin/'+p,{id:1},c))); ok(`admin API refused: ${n}`,r.every(x=>x.s===401),r.map(x=>x.s).join()); }
const a1=(await call('student/start',{testId:T},s1)); const id=a1.j.id;
ok('no answers or domains sent to student',!/"(answer|domain|correct)"/.test(a1.t));
ok("another student's attempt refused",(await Promise.all(['save','submit','resume'].map(x=>call(`student/attempt/${id}/${x}`,{stage:0},s2)))).every(x=>x.s===404));
ok('skipping ahead ignored',(await call(`student/attempt/${id}/submit`,{stage:3},s1)).j.stage===0);
ok('resume outside the break ignored',(await call(`student/attempt/${id}/resume`,{},s1)).j.stage===0);
for(const [n,b] of [['nulls',{stage:0,responses:null,leaves:[null,1,'x',{}]}],['wrong types',{stage:0,responses:{0:{a:{x:1},x:'zz',m:[]},1:5,'__proto__':{a:'A'}},leaves:{length:9}}],['array',[]],['deep string','"x"'],['bad json','{'],['null','null']]){const r=await call(`student/attempt/${id}/save`,b,s1);ok('malformed save: '+n,r.s<500,r.s)}
ok('huge body refused',(await call(`student/attempt/${id}/save`,{x:'a'.repeat(200000)},s1)).s===413);
await call(`student/attempt/${id}/save`,{stage:0,responses:{0:{a:'A'}},leaves:[{id:'q',why:'<script>alert(1)</script>',ms:5}]},s1);
await call(`student/attempt/${id}/save`,{stage:0,leaves:[{id:'fake',why:'x',ms:9,calc:true}]},s1);
ok('an exit cannot pass as calculator use',(await call('admin/overview',{},admin)).j.attempts.find(x=>x.id===id).leaves===3);
// race: slow saves around a submit must not roll the module back
const race=await Promise.all([...Array(6)].map((_,i)=>call(`student/attempt/${id}/${i==2?'submit':'save'}`,{stage:0,responses:{0:{a:'A'}}},s1)));
const after=await call(`student/attempt/${id}/save`,{stage:9},s1); ok('saves racing a submit keep the new module',after.j.stage===1,race.map(r=>r.s).join());
await call(`student/attempt/${id}/save`,{stage:0,responses:{0:{a:'B'}}},s1);
let det=(await call('admin/attempts/get',{id},admin)).j; ok('finished module cannot be changed',det.result.sections[0].modules[0].questions[0].given==='A');
for(let s=1;s<4;s++){if(s===2){await call(`student/attempt/${id}/save`,{stage:2,leaves:[{id:'math',why:'x',ms:9,calc:true}],noCalculator:true},s1);await call(`student/attempt/${id}/save`,{stage:2},s1);const m=(await call('admin/overview',{},admin)).j.attempts.find(x=>x.id===id);ok('...nor in Math',m.leaves===4,m.leaves);ok('a missing calculator stays on record',m.noCalculator===1&&(await call('admin/attempts/get',{id},admin)).j.noCalculator.until>0);}await call(`student/attempt/${id}/submit`,{stage:s},s1); if(s===1) await call(`student/attempt/${id}/resume`,{},s1);}
const fin=await call('student/start',{testId:T},s1); const home=await call('student/home',{},s1); ok('score hidden before release',fin.j.phase==='done'&&fin.j.result===null&&!/correct|total/.test(fin.t+home.t));
ok('cannot restart a finished test',(await call(`student/attempt/${id}/resume`,{},s1)).j.phase==='done');
await call('admin/attempts/release',{id,value:true},admin); ok('score visible after release',(await call('student/start',{testId:T},s1)).j.result?.total===28);
await call('admin/tests/save',{id:T,test:{title:'x'}},admin).then(r=>ok('live test cannot be edited',r.s===409));
ok('SQL text stored as text',(await call('admin/overview',{},admin)).j.students.length===2);
for(const inj of ["' OR 1=1 --",'" OR ""="']) ok('SQL injection sign-in refused',(await call('student/login',{code:inj})).s===401);
ok('SQL injection in id',(await call('admin/attempts/get',{id:'1 OR 1=1'},admin)).s===404);
ok('form post from another site refused',(await fetch(B+'admin/students/remove',{method:'POST',headers:{'content-type':'text/plain',cookie:admin},body:'{"id":1}'})).status===405);
const ck=await call('admin/login',{user:'admin',password:'correct-horse-battery'}); ok('cookie flags',/HttpOnly; SameSite=Strict/.test(ck.full));
for(const f of ['.dev.vars','src/worker.js','src/sample-test.json','sample-test.json','wrangler.jsonc','package.json','..%2f.dev.vars','.git/config']){const r=await fetch('http://localhost:8787/'+f);const t=await r.text();ok('not served: '+f,r.status===404||!/ADMIN|answer|main/.test(t),r.status)}
await call('admin/tests/update',{id:T,field:'requireSeb',value:true},admin);
ok('Safe Exam Browser rule enforced',(await call('student/start',{testId:T},s2)).s===403);
ok('...but released score still opens',(await call('student/start',{testId:T},s1)).s===200);
const burst=await Promise.all([...Array(60)].map(()=>call('admin/login',{user:'admin',password:'guess'}))); const n401=burst.filter(r=>r.s===401).length; ok('parallel password guessing is cut off',n401<=30&&burst.some(r=>r.s===429),`${n401} got through`);
const h=(await fetch('http://localhost:8787/')).headers; ok('security headers',!!h.get('content-security-policy')&&h.get('x-frame-options')==='DENY');
// a cheating student with a second device, using the same code
await call('admin/tests/update',{id:T,field:'requireSeb',value:false},admin);
await call('admin/students/add',{names:['Cheater','Honest']},admin); o=(await call('admin/overview',{},admin)).j;
const code=n=>o.students.find(s=>s.name===n).code; const exits=async()=>(await call('admin/live',{},admin)).j.violations.filter(v=>v.student==='Cheater');
const laptop=(await call('student/login',{code:code('Cheater')})).c; const mine=(await call('student/start',{testId:T},laptop)).j;
const spy=await Promise.all([['save',{stage:99}],['submit',{stage:99}],['resume',{}],['save',{stage:0,responses:{0:{a:'A'}}}]].map(([a,b])=>call(`student/attempt/${mine.id}/${a}`,{...b,seat:'x'},laptop)));
ok('a second device reads and changes nothing',spy.every(r=>r.s===409&&!r.j.module),spy.map(r=>r.s).join());
const again=(await call('student/start',{testId:T},laptop)).j; ok('opening the test again is recorded',/another device/.test((await exits())[0]?.why)&&again.seat!==mine.seat);
ok('...and shuts out the first page',(await call(`student/attempt/${mine.id}/save`,{stage:0,seat:mine.seat},laptop)).s===409);
await call(`student/attempt/${mine.id}/save`,{stage:0,leaves:[{id:'z',why:'My tutor allowed it',ms:1000,ago:9e9}]},laptop); const z=(await exits()).find(v=>v.id==='z');
ok('an exit cannot be given a made-up reason or time',z?.why==='Left the test'&&Date.now()-z.at<60_000);
// guessing and flooding
const many=(n,f)=>Promise.all(Array.from({length:n},(_,i)=>f(i))); const from=ip=>({'CF-Connecting-IP':ip}); const right={user:'admin',password:'correct-horse-battery'};
await many(60,i=>call('student/login',{code:'WRONG'+i},'',from('203.0.113.7')));
ok('one prankster cannot lock out the class',(await call('student/login',{code:code('Honest')},'',from('203.0.113.7'))).s===200); ok('...or the tutor',(await call('admin/login',right,'',from('203.0.113.7'))).s===200);
const v6=await many(100,i=>call('admin/login',{user:'admin',password:'guess'+i},'',from(`2001:db8:1:2::${i.toString(16)}`))); ok('changing IPv6 address gives no extra guesses',v6.filter(r=>r.s===401).length<=10,v6.filter(r=>r.s===401).length);
ok('...and other networks still get in',(await call('admin/login',right,'',from('2001:db8:1:3::1'))).s===200);
// a stranger sending a huge body without saying how large it is
const pour=(path,cookie='')=>fetch(B+path,{method:'POST',duplex:'half',headers:{'content-type':'application/json',...(cookie?{cookie}:{})},body:new ReadableStream({i:0,pull(c){this.i=(this.i??0)+1;this.i<=160?c.enqueue(new Uint8Array(65536).fill(32)):c.close()}})}).then(r=>r.status,()=>'cut off');
ok('10 MB of unknown length refused',[await pour('admin/tests/save'),await pour('student/login'),await pour('admin/tests/save',admin)].every((r,i)=>r==='cut off'||r===[401,413,413][i]));
for(const [f,c] of [['','/'],['admin',"/admin"],['quit','/quit']]) ok('page is locked down: '+c,/frame-ancestors 'none'/.test((await fetch('http://localhost:8787/'+f)).headers.get('content-security-policy')));
console.log(bad?`${bad} FAILED`:'ALL PASSED');
