// Attacks a local copy (npm run dev, fresh database, ADMIN_PASSWORD=correct-horse-battery). Run: node test/security.mjs
const B='http://localhost:8787/api/'; let bad=0;
const call=async(path,body={},cookie='',h={})=>{const r=await fetch(B+path,{method:'POST',headers:{'content-type':'application/json',...(cookie?{cookie}:{}),...h},body:typeof body==='string'?body:JSON.stringify(body)});const t=await r.text();let j;try{j=JSON.parse(t)}catch{};return{s:r.status,t,j,c:(r.headers.get('set-cookie')||'').split(';')[0],full:r.headers.get('set-cookie')}};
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
console.log(bad?`${bad} FAILED`:'ALL PASSED');
