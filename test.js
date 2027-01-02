delete process.env.DATABASE_URL; // tests always run on SQLite fallback, never real Postgres
process.env.DB_PATH='/tmp/sss-test.db';require('fs').rmSync('/tmp/sss-test.db',{force:true});require('fs').rmSync('/tmp/sss-test.db-wal',{force:true});require('fs').rmSync('/tmp/sss-test.db-shm',{force:true});
const app=require('./server');const s=app.listen(0,async()=>{const base='http://127.0.0.1:'+s.address().port;let pass=0,total=0;
 async function login(u,p){const r=await fetch(base+'/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:u,password:p})});const d=await r.json();return{cookie:r.headers.get('set-cookie').split(';')[0],csrf:d.csrf,user:d.user}}
 async function call(l,url,opt={}){const r=await fetch(base+url,{...opt,headers:{'Content-Type':'application/json',Cookie:l.cookie,'X-CSRF-Token':l.csrf}});return{status:r.status,data:await r.json()}}
 const check=(n,c)=>{total++;console.log(c?'PASS':'FAIL',n);if(c)pass++;else process.exitCode=1};
 const landing=await (await fetch(base+'/')).text();check('landing logo+download',landing.includes('Download App')&&landing.includes('/logo.jpeg'));
 const admin=await login('principal','admin123');check('admin login',admin.user.role==='admin');
 check('sqlite fallback when no DATABASE_URL',app.dbInfo.usePg===false);
 // Clean start: no demo seed — only principal + real school notices
 let r0=await call(admin,'/api/dashboard');
 check('clean dashboard zeros',r0.data.students===0&&r0.data.teachers===0&&r0.data.classes===0&&r0.data.feesDue===0&&r0.data.pendingRequests===0);
 r0=await call(admin,'/api/students');check('no demo students',r0.data.length===0);
 r0=await call(admin,'/api/teachers');check('no demo teachers',r0.data.length===0);
 r0=await call(admin,'/api/classes');check('no demo classes',r0.data.length===0);
 for(const [u,pw] of [['teacher1','teacher123'],['teacher2','teacher123'],['student1','student123'],['student6','student123']]){
  const bad=await fetch(base+'/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:u,password:pw})});
  check('demo login gone '+u,bad.status===401)}
 check('empty states in ui',landing.includes('No students added yet')&&landing.includes('No teachers added yet')&&landing.includes('No classes added yet')&&landing.includes('No fee records yet')&&landing.includes('No marks entered yet'));
 // Fixture data created through admin API (like the principal would)
 const mkClass=async(name,section)=>(await call(admin,'/api/classes',{method:'POST',body:JSON.stringify({name,section})})).data.id;
 const c10=await mkClass('10','A'),c9=await mkClass('9','A'),c12=await mkClass('12','Science');
 async function makeLogin(path,body,newPw){const d=(await call(admin,path,{method:'POST',body:JSON.stringify(body)})).data;
  const l=await login(d.username,d.temporary_password);
  await call(l,'/api/change-password',{method:'POST',body:JSON.stringify({current_password:d.temporary_password,new_password:newPw,confirm_password:newPw})});
  return{created:d,session:await login(d.username,newPw)}}
 const tMade=await makeLogin('/api/teachers',{name:'Fixture Teacher',class_id:c10},'Teacher123');
 const t1=tMade.session;
 const stuIds=[];
 for(const [name,cid] of [['Fixture One',c10],['Fixture Two',c10],['Fixture Three',c10],['Fixture Four',c9],['Fixture Five',c9],['Fixture Six',c12]]){
  const d=(await call(admin,'/api/students',{method:'POST',body:JSON.stringify({name,roll_no:String(stuIds.length+1),class_id:cid,parent_name:'Parent'})})).data;
  stuIds.push(d.id);if(stuIds.length===1)var firstStu=d}
 const stLogin=await login(firstStu.username,firstStu.temporary_password);
 await call(stLogin,'/api/change-password',{method:'POST',body:JSON.stringify({current_password:firstStu.temporary_password,new_password:'Student123',confirm_password:'Student123'})});
 const st=await login(firstStu.username,'Student123');
 for(const [subject,obtained] of [['Hindi',78],['English',84],['Mathematics',72],['Science',88]])
  await call(admin,'/api/marks',{method:'POST',body:JSON.stringify({student_id:st.user.student_id,subject,exam:'Half Yearly',obtained,max_marks:100})});
 let r=await call(t1,'/api/students');check('teacher only own class students',r.data.length===3&&r.data.every(x=>x.class_id===t1.user.class_id));
 r=await call(st,'/api/students/'+stuIds[1]+'/fees');check('student cannot see other fees 403',r.status===403);
 r=await call(st,'/api/students/'+st.user.student_id+'/marks');check('student own marks',r.status===200&&r.data.length===4);
 r=await call(t1,'/api/access-requests',{method:'POST',body:JSON.stringify({class_id:c9,reason:'test'})});const rid=r.data.id;check('teacher request',!!rid);
 r=await call(t1,'/api/students?class_id='+c9);check('before approval blocked',r.status===403);
 await call(admin,'/api/access-requests/'+rid,{method:'PUT',body:JSON.stringify({status:'approved',hours:1})});
 r=await call(t1,'/api/students?class_id='+c9);check('after approval access',r.status===200&&r.data.length===2);
 r=await call(st,'/api/teachers');check('student not admin',r.status===403);
 
 const nf=await fetch(base+'/no-such-page');check('custom 404',nf.status===404&&(await nf.text()).includes('Page Not Found'));
 const robots=await (await fetch(base+'/robots.txt')).text();check('robots+sitemap link',robots.includes('Sitemap:')&&robots.includes('/sitemap.xml'));
 const sm=await (await fetch(base+'/sitemap.xml')).text();check('sitemap xml',sm.includes('<urlset')&&sm.includes('/login'));
 const home=await fetch(base+'/');const hh=await home.text();
 check('security headers',!!home.headers.get('content-security-policy')&&home.headers.get('x-frame-options')==='DENY');
 check('og+canonical+schema+favicon',hh.includes('og:image')&&hh.includes('rel="canonical"')&&hh.includes('application/ld+json')&&hh.includes('favicon.ico'));
 check('consent+toast+skeleton+reduced-motion',hh.includes('Cookie Preferences')&&hh.includes('function toast')&&hh.includes('function skeleton')&&hh.includes('prefers-reduced-motion'));
 check('comet loader login+page, reduced-motion',hh.includes('function cometLoader')&&hh.includes('comet-orbit')&&hh.includes("cometLoader('large')")&&hh.includes('page-loading')&&hh.includes('@media(prefers-reduced-motion:reduce){.comet-orbit{animation:none}}')&&!hh.includes('class="spinner"'));
 const ct=await fetch(base+'/api/contact',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'Test Parent',contact:'98XXXXXXXX',message:'Admission enquiry'})});
 check('contact form stored',ct.status===200&&(await ct.json()).ok===true);
 const ev=await fetch(base+'/api/events',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({event:'download_click',page:'/'})});
 check('conversion event aggregate',ev.status===200);
 const mf=await (await fetch(base+'/manifest.json')).json();check('manifest icons',mf.icons.length===3);
 check('school info landing',hh.includes('S.S.S. Inter College')&&hh.includes('09084113734')&&hh.includes('Acharya Vikrant Kaushik')&&hh.includes('Shri Madan Singh')&&hh.includes('8865908022')&&hh.includes('9084867012')&&hh.includes('Science (PCM')&&hh.includes('UP Board, Prayagraj')&&hh.includes('Monday'));
 check('contact email no placeholder',hh.includes('sssintercollege2026gmail.com@gmail.com')&&!hh.includes('__CONTACT_EMAIL__'));
 check('full school name footer hidden on dashboard',hh.includes('<footer id="siteFooter">')&&hh.includes("$('siteFooter').style.display='none'"));
 check('secure app line removed',!hh.includes('all school data in one secure app'));
 const FULL_NAME='Swa'+'mi Sukh'+'devanand Sara'+'swati Inter College',FULL_NAME_HI='स्वा'+'मी सुख'+'देवानंद सर'+'स्वती इंटर कॉलेज';
 check('full school name absent everywhere (hero/meta/schema/footer/Hindi dict), SSS kept',!hh.includes(FULL_NAME)&&!hh.includes(FULL_NAME_HI)&&hh.includes('<div class="sub">S.S.S. Inter College, Daha, Bagpat (UP)')&&hh.includes('<footer id="siteFooter"><div>S.S.S. Inter College, Daha, Bagpat (UP)')&&hh.includes('"name":"S.S.S. Inter College"'));
 check('role cards inside login only',!hh.includes('Principal login →')&&!hh.includes('Teacher login →')&&!hh.includes('Student login →')&&hh.includes('id="roleStep"')&&hh.includes("chooseRole('admin')")&&hh.includes("chooseRole('teacher')")&&hh.includes("chooseRole('student')")&&hh.includes('id="credStep"'));
 r=await call(admin,'/api/notices');check('school notices seeded, SSS-only naming',r.data.some(n=>n.title.includes('Christmas')&&n.body.includes('25/12/2026'))&&r.data.some(n=>n.title.includes('Pre-Board'))&&r.data.some(n=>n.title.includes('Practical'))&&r.data.some(n=>n.title==='Welcome'&&n.body.includes('Welcome to S.S.S. Inter College'))&&!r.data.some(n=>(n.title+n.body).includes(FULL_NAME)||(n.title+n.body).includes(FULL_NAME_HI)));

 // Documents: PDF/photo upload, role checks
 const pdf=Buffer.from('%PDF-1.4 test syllabus').toString('base64');
 const png=Buffer.concat([Buffer.from([0x89,0x50,0x4E,0x47,0x0D,0x0A,0x1A,0x0A]),Buffer.from('pngdata')]).toString('base64');
 r=await call(admin,'/api/documents',{method:'POST',body:JSON.stringify({title:'Class 12 Datesheet',category:'datesheet',class_id:c12,filename:'datesheet.pdf',data_base64:pdf})});
 check('admin upload pdf other class',r.status===200&&r.data.mime==='application/pdf');const doc12=r.data.id;
 r=await call(admin,'/api/documents',{method:'POST',body:JSON.stringify({title:'School Notice Photo',category:'notice',class_id:null,filename:'notice.png',data_base64:png})});
 check('admin upload school-wide png',r.status===200&&r.data.mime==='image/png');const docAll=r.data.id;
 r=await call(t1,'/api/documents',{method:'POST',body:JSON.stringify({title:'Class 10 Syllabus',category:'syllabus',class_id:t1.user.class_id,filename:'syllabus.pdf',data_base64:pdf})});
 check('teacher upload own class',r.status===200);const doc10=r.data.id;
 r=await call(t1,'/api/documents',{method:'POST',body:JSON.stringify({title:'Wrong Class',category:'syllabus',class_id:c12,filename:'x.pdf',data_base64:pdf})});
 check('teacher upload other class 403',r.status===403);
 r=await call(st,'/api/documents',{method:'POST',body:JSON.stringify({title:'Student Upload',category:'other',class_id:c10,filename:'x.pdf',data_base64:pdf})});
 check('student upload 403',r.status===403);
 r=await call(admin,'/api/documents',{method:'POST',body:JSON.stringify({title:'Fake PDF',category:'other',class_id:null,filename:'fake.pdf',data_base64:Buffer.from('not a pdf').toString('base64')})});
 check('bad magic bytes 400',r.status===400);
 const big=Buffer.concat([Buffer.from('%PDF-'),Buffer.alloc(10*1024*1024)]).toString('base64');
 r=await call(admin,'/api/documents',{method:'POST',body:JSON.stringify({title:'Too Big',category:'other',class_id:null,filename:'big.pdf',data_base64:big})});
 check('oversize 413',r.status===413);
 r=await call(st,'/api/documents');check('student list own+school-wide only',r.data.some(d=>d.id===doc10)&&r.data.some(d=>d.id===docAll)&&!r.data.some(d=>d.id===doc12)&&!('data_base64' in r.data[0]));
 const dl=await fetch(base+'/api/documents/'+doc10+'/download',{headers:{Cookie:st.cookie}});
 check('student download own class pdf',dl.status===200&&dl.headers.get('content-type').includes('application/pdf')&&(await dl.text()).startsWith('%PDF-'));
 const dl2=await fetch(base+'/api/documents/'+doc12+'/download',{headers:{Cookie:st.cookie}});
 check('student download other class 403',dl2.status===403);
 r=await call(st,'/api/documents/'+doc10,{method:'DELETE'});check('student delete 403',r.status===403);
 r=await call(t1,'/api/documents/'+doc10,{method:'DELETE'});check('teacher delete own upload',r.status===200);
 check('documents tab in ui',hh.includes('Documents')&&hh.includes('uploadDoc'));

 // Student/staff temporary passwords + forced first-login change
 r=await call(admin,'/api/students',{method:'POST',body:JSON.stringify({name:'Test Student',roll_no:'99',class_id:c10,parent_name:'P'})});
 check('student auto username name+roll',r.data.username==='test.student.99'&&r.data.must_change_password===true);
 check('student temp password generated',typeof r.data.temporary_password==='string'&&r.data.temporary_password.length===10);
 const tempPw=r.data.temporary_password,newStudentId=r.data.id;
 r=await call(admin,'/api/students',{method:'POST',body:JSON.stringify({name:'Test Student',roll_no:'99',class_id:c10})});
 check('duplicate name+roll unique username+password',r.data.username==='test.student.99.2'&&r.data.temporary_password!==tempPw);
 const ns=await login('test.student.99',tempPw);
 check('first login must_change flag',ns.user.must_change_password===true);
 r=await call(ns,'/api/dashboard');check('dashboard blocked before change 403',r.status===403&&r.data.must_change_password===true);
 r=await call(ns,'/api/change-password',{method:'POST',body:JSON.stringify({current_password:'wrong',new_password:'NewPass123',confirm_password:'NewPass123'})});
 check('change wrong current 401',r.status===401);
 r=await call(ns,'/api/change-password',{method:'POST',body:JSON.stringify({current_password:tempPw,new_password:'short1',confirm_password:'short1'})});
 check('change weak password 400',r.status===400);
 r=await call(ns,'/api/change-password',{method:'POST',body:JSON.stringify({current_password:tempPw,new_password:tempPw+'A1',confirm_password:'Mismatch123'})});
 check('change confirm mismatch 400',r.status===400);
 r=await call(ns,'/api/change-password',{method:'POST',body:JSON.stringify({current_password:tempPw,new_password:'NewPass123',confirm_password:'NewPass123'})});
 check('change password success',r.status===200&&r.data.must_change_password===false);ns.csrf=r.data.csrf;
 // cookie was reissued on change; re-login with new password
 const ns2=await login('test.student.99','NewPass123');
 check('new password login, flag cleared',ns2.user.must_change_password===false);
 r=await call(ns2,'/api/dashboard');check('dashboard after change 200',r.status===200);
 const oldTry=await fetch(base+'/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'test.student.99',password:tempPw})});
 check('temporary password no longer works',oldTry.status===401);
 // session persistence: /api/me with cookie (stateless signed cookie, survives instance/DB reset)
 r=await call(ns2,'/api/me');check('session persists via /api/me',r.status===200&&r.data.user.username==='test.student.99');
 const tamper=await fetch(base+'/api/me',{headers:{Cookie:ns2.cookie+'x'}});
 check('tampered session cookie 401',tamper.status===401);
 // principal reset issues fresh temp + forces change again
 r=await call(admin,'/api/students/'+newStudentId+'/reset-password',{method:'POST'});
 check('admin reset student password',r.status===200&&r.data.temporary_password.length===10&&r.data.must_change_password===true);
 r=await call(ns2,'/api/me');check('old session invalid after reset',r.status===401);
 // staff same system
 r=await call(admin,'/api/teachers',{method:'POST',body:JSON.stringify({name:'New Teacher',class_id:c9})});
 check('teacher auto username+temp',r.data.username==='new.teacher.teacher'&&r.data.temporary_password.length===10&&r.data.must_change_password===true);
 const nt=await login(r.data.username,r.data.temporary_password);
 check('teacher first login must change',nt.user.must_change_password===true);
 r=await call(nt,'/api/students');check('teacher blocked before change',r.status===403);
 // Principal master accounts list + reset (passwords hashed: original never shown)
 r=await call(admin,'/api/students',{method:'POST',body:JSON.stringify({name:'Phone Student',roll_no:'100',class_id:c10,parent_name:'P',phone:'9876543210'})});
 const phoneStu=r.data;
 r=await call(admin,'/api/accounts');
 const accPrincipal=r.data.find(a=>a.username==='principal'),accTeacher=r.data.find(a=>a.username===tMade.created.username),
  accStudent=r.data.find(a=>a.username==='test.student.99'),accPhone=r.data.find(a=>a.username===phoneStu.username);
 check('accounts list all roles',r.status===200&&accPrincipal.role==='admin'&&accTeacher.role==='teacher'&&accStudent.role==='student');
 check('accounts list fields, no password hash',accStudent.name==='Test Student'&&accStudent.class_name==='10'&&accPhone.phone==='9876543210'&&r.data.every(a=>!('password_hash' in a)&&!('temporary_password' in a)));
 check('accounts password status',accStudent.must_change_password===1&&accPhone.must_change_password===1&&accTeacher.must_change_password===0);
 r=await call(t1,'/api/accounts');check('teacher cannot see accounts list 403',r.status===403);
 r=await call(admin,'/api/accounts/'+accPrincipal.id+'/reset-password',{method:'POST'});
 check('principal reset from list blocked 400',r.status===400);
 r=await call(admin,'/api/accounts/'+accPhone.id+'/reset-password',{method:'POST'});
 check('accounts reset new temp shown once',r.status===200&&r.data.username===phoneStu.username&&r.data.temporary_password.length===10&&r.data.temporary_password!==phoneStu.temporary_password&&r.data.must_change_password===true);
 const phoneLogin=await login(phoneStu.username,r.data.temporary_password);
 check('accounts reset login must change',phoneLogin.user.must_change_password===true);
 const oldPhoneTry=await fetch(base+'/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:phoneStu.username,password:phoneStu.temporary_password})});
 check('accounts reset old password dead',oldPhoneTry.status===401);
 check('accounts tab in ui',hh.includes("'accounts','Accounts'")&&hh.includes('resetAccountPw')&&hh.includes('original password cannot be shown'));
 check('change-password + slips ui',hh.includes('Change Password')&&hh.includes('printSlips')&&hh.includes('temporary'));
 check('button press ripple+sweep dark/light reduced-motion',hh.includes('press-ripple')&&hh.includes('press-sweep')&&hh.includes('is-pressed')
  &&hh.includes("closest('button,.btn')")&&hh.includes('(prefers-reduced-motion: reduce)')
  &&hh.includes('html[data-theme="dark"]{--press-ripple')&&hh.includes('.eye-btn.is-pressed'));
 check('dark theme toggle+system+persist',hh.includes('id="themeToggle"')&&hh.includes('function toggleTheme')
  &&hh.includes("localStorage.getItem('sss-theme')")&&hh.includes("localStorage.setItem('sss-theme'")
  &&hh.includes('(prefers-color-scheme: dark)')&&hh.includes('html[data-theme="dark"]')&&hh.includes('ic-moon')&&hh.includes('ic-sun'));
 // Admission application form: public submit, validation, honeypot, principal list, email outbox/webhook
 const jpg=Buffer.concat([Buffer.from([0xFF,0xD8,0xFF,0xE0]),Buffer.from('jpegdata')]).toString('base64');
 const admBody={student_name:'Admission Kid',class_applying:'Class 9',parent_name:'Kid Parent',phone:'9876543210',email:'parent@example.com',previous_school:'Old School',message:'Admission chahiye',
  photo_data:jpg,aadhaar_number:'2345 6789 0124',aadhaar_card_data:pdf}; // no PAN: optional
 let adm=await fetch(base+'/api/admission-applications',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(admBody)});
 let admData=await adm.json();
 check('admission submit stored, email queued without webhook',adm.status===200&&admData.ok===true&&admData.email_status==='queued'&&admData.email_to.includes('@'));
 r=await call(admin,'/api/admission-applications');
 check('principal applications list',r.status===200&&r.data.length===1&&r.data[0].student_name==='Admission Kid'&&r.data[0].class_applying==='Class 9'&&r.data[0].email_status==='queued');
 r=await call(t1,'/api/admission-applications');check('teacher cannot see applications 403',r.status===403);
 const admRow=r0=>r0.data[0];
 r=await call(admin,'/api/admission-applications');
 check('application list masked aadhaar, no pan, no file data',r.data[0].aadhaar_masked==='XXXX XXXX 0124'&&!r.data[0].pan_masked&&r.data[0].photo_mime==='image/jpeg'&&r.data[0].aadhaar_mime==='application/pdf'&&!('photo_data' in r.data[0])&&!('aadhaar_data' in r.data[0])&&!JSON.stringify(r.data).includes('234567890124'));
 const admId=r.data[0].id;
 const photoRes=await fetch(base+'/api/admission-applications/'+admId+'/files/photo',{headers:{Cookie:admin.cookie}});
 check('principal views student photo',photoRes.status===200&&photoRes.headers.get('content-type').includes('image/jpeg'));
 const aadRes=await fetch(base+'/api/admission-applications/'+admId+'/files/aadhaar',{headers:{Cookie:admin.cookie}});
 check('principal views aadhaar card',aadRes.status===200&&aadRes.headers.get('content-type').includes('application/pdf'));
 const panRes=await fetch(base+'/api/admission-applications/'+admId+'/files/pan',{headers:{Cookie:admin.cookie}});
 check('no pan card uploaded 404',panRes.status===404);
 const tFile=await fetch(base+'/api/admission-applications/'+admId+'/files/photo',{headers:{Cookie:t1.cookie}});
 check('teacher cannot view admission photo 403',tFile.status===403);
 const pubFile=await fetch(base+'/api/admission-applications/'+admId+'/files/aadhaar');
 check('public cannot view aadhaar card 401',pubFile.status===401);
 const admBad=await fetch(base+'/api/admission-applications',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({student_name:'X'})});
 check('admission missing fields 400',admBad.status===400);
 const admPhone=await fetch(base+'/api/admission-applications',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...admBody,phone:'123'})});
 check('admission bad phone 400',admPhone.status===400);
 const admEmail=await fetch(base+'/api/admission-applications',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...admBody,email:'not-an-email'})});
 check('admission bad email 400',admEmail.status===400);
 const admNoPhoto=await fetch(base+'/api/admission-applications',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...admBody,photo_data:''})});
 check('admission photo mandatory 400',admNoPhoto.status===400);
 const admPdfPhoto=await fetch(base+'/api/admission-applications',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...admBody,photo_data:pdf})});
 check('admission photo pdf rejected 400',admPdfPhoto.status===400);
 const admBadAadhaar=await fetch(base+'/api/admission-applications',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...admBody,aadhaar_number:'234567890125'})});
 check('admission bad aadhaar checksum 400',admBadAadhaar.status===400);
 const admNoCard=await fetch(base+'/api/admission-applications',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...admBody,aadhaar_card_data:''})});
 check('admission aadhaar card mandatory 400',admNoCard.status===400);
 const admBadPan=await fetch(base+'/api/admission-applications',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...admBody,pan_number:'12345'})});
 check('admission bad pan 400',admBadPan.status===400);
 const admHoney=await fetch(base+'/api/admission-applications',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...admBody,student_name:'Bot Kid',website:'http://spam'})});
 r=await call(admin,'/api/admission-applications');
 check('admission honeypot dropped',admHoney.status===200&&r.data.length===1);
 // Webhook configured -> email notification to school email, status sent
 const http=require('http');let hookPayload=null;
 const hook=http.createServer((req,res)=>{let b='';req.on('data',c=>b+=c);req.on('end',()=>{hookPayload=JSON.parse(b);res.end('{}')})});
 await new Promise(res=>hook.listen(0,res));
 process.env.CONTACT_WEBHOOK_URL='http://127.0.0.1:'+hook.address().port+'/mail';
 adm=await fetch(base+'/api/admission-applications',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...admBody,student_name:'Second Kid',pan_number:'abcde1234f',pan_card_data:png})});
 admData=await adm.json();delete process.env.CONTACT_WEBHOOK_URL;hook.close();
 check('admission email sent via webhook to school email',admData.email_status==='sent'&&hookPayload.to===admData.email_to&&hookPayload.student_name==='Second Kid'&&hookPayload.subject.includes('Admission'));
 r=await call(admin,'/api/admission-applications');
 check('applications list email statuses',r.data.length===2&&r.data[0].email_status==='sent'&&r.data[1].email_status==='queued');
 check('pan optional stored masked, card viewable metadata',r.data[0].pan_masked==='******234F'&&r.data[0].pan_mime==='image/png');
 check('webhook payload has no full aadhaar/pan/file data',!JSON.stringify(hookPayload).includes('234567890124')&&!JSON.stringify(hookPayload).includes('ABCDE1234F')&&!('photo_data' in hookPayload)&&hookPayload.aadhaar_masked==='XXXX XXXX 0124');
 // Rate limit: 5 stored submissions/hour/IP (2 done), next 3 ok, 6th blocked
 for(let i=0;i<3;i++)await fetch(base+'/api/admission-applications',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...admBody,student_name:'Kid '+(i+3)})});
 const admRate=await fetch(base+'/api/admission-applications',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...admBody,student_name:'Kid 6'})});
 check('admission rate limit 429',admRate.status===429);
 check('admission form + applications tab in ui',hh.includes('id="admissionBox"')&&hh.includes('id="adStudent"')&&hh.includes('id="adClass"')&&hh.includes('id="adParent"')&&hh.includes('id="adPhone"')&&hh.includes('id="adEmail"')&&hh.includes('id="adPrevSchool"')&&hh.includes('id="adPhoto"')&&hh.includes('id="adAadhaar"')&&hh.includes('id="adAadhaarCard"')&&hh.includes('id="adPan"')&&hh.includes('id="adPanCard"')&&hh.includes('PAN number (optional)')&&hh.includes('View Aadhaar Card')&&hh.includes('sendAdmission')&&hh.includes("'applications','Applications'")&&hh.includes('queued (outbox)'));
 check('contact+admission forms collapsed by default, tap to expand',hh.includes('id="admissionToggle" aria-expanded="false" aria-controls="admissionBody"')&&hh.includes('id="contactToggle" aria-expanded="false" aria-controls="contactBody"')&&hh.includes('id="admissionBody" role="region" aria-labelledby="admissionToggle" hidden')&&hh.includes('id="contactBody" role="region" aria-labelledby="contactToggle" hidden')&&hh.includes('function toggleFold')&&hh.includes('function setFold')&&hh.includes("setFold('admission',true)")&&hh.includes("setFold('contact',true)")&&hh.includes('.fold-body.open{grid-template-rows:1fr}'));
 const admPage=await fetch(base+'/admission');check('admission page route',admPage.status===200&&(await admPage.text()).includes('Admission Application'));
 check('hindi/english toggle top-right, persisted, dictionary',hh.includes('id="langToggle"')&&hh.includes('toggleLang')&&hh.includes('sss-lang')&&hh.includes('प्रवेश आवेदन')&&hh.includes('डैशबोर्ड')&&hh.includes('MutationObserver'));
 check('download hidden in app/webview/standalone + spacious front page',hh.includes('id="downloadAppBtn"')&&hh.includes('html.in-app #downloadAppBtn')&&hh.includes('(display-mode:standalone)')&&hh.includes('appinstalled')&&hh.includes('getInstalledRelatedApps')&&hh.includes('sss-app-installed')&&hh.includes('hero-top')&&hh.includes('notice-card'));
 check('classes+leadership collapsed behind buttons, helpline inside admission',hh.includes('id="classesToggle" aria-expanded="false" aria-controls="classesBody"')&&hh.includes('id="leadershipToggle" aria-expanded="false" aria-controls="leadershipBody"')&&hh.includes('id="classesBody" role="region" aria-labelledby="classesToggle" hidden')&&hh.includes('id="leadershipBody" role="region" aria-labelledby="leadershipToggle" hidden')&&hh.includes("toggleFold('classes')")&&hh.includes("toggleFold('leadership')")&&!hh.includes('<div class="card"><h3>Classes & Streams</h3>')&&!hh.includes('<div class="card"><h3>School Leadership</h3>')&&!hh.includes('<div class="card"><h3>Admission Helpline</h3>')&&hh.indexOf('class="helpline-box"')>hh.indexOf('id="admissionBody"')&&hh.indexOf('class="helpline-box"')<hh.indexOf('id="adStudent"')&&hh.includes('8865908022'));
 check('secure+latest notices collapsed buttons, smaller type roomier gaps',hh.includes('id="secureToggle" aria-expanded="false" aria-controls="secureBody"')&&hh.includes('id="latestNoticesToggle" aria-expanded="false" aria-controls="latestNoticesBody"')&&hh.includes('id="secureBody" role="region" aria-labelledby="secureToggle" hidden')&&hh.includes('id="latestNoticesBody" role="region" aria-labelledby="latestNoticesToggle" hidden')&&hh.includes("toggleFold('secure')")&&hh.includes("toggleFold('latestNotices')")&&!hh.includes('<div class="cards">')&&!hh.includes('<div class="card"><h3>Secure Access</h3>')&&!hh.includes('<h3>Latest Notices</h3>')&&hh.includes('.fold-btn{font-size:16px')&&hh.includes('margin-bottom:18px'));
 // Voluntary Change Password from dashboard: visible to every logged-in role, incl. principal
 check('dashboard change password option for all roles',hh.includes('id="dashboardChangePwBtn"')&&hh.includes('onclick="showChangePassword()"')&&hh.includes('function showChangePassword')&&hh.includes('function cancelChangePassword')&&hh.includes('id="cpBackBtn"')&&hh.includes('Back to Dashboard')&&hh.includes('Current Password'));
 const principalFresh=await login('principal','admin123');
 r=await call(principalFresh,'/api/change-password',{method:'POST',body:JSON.stringify({current_password:'admin123',new_password:'Principal123',confirm_password:'Principal123'})});
 check('principal voluntary change password',r.status===200&&r.data.must_change_password===false);
 const principalNew=await login('principal','Principal123');
 check('principal new password login',principalNew.user.role==='admin'&&principalNew.user.must_change_password===false);
 const principalOldTry=await fetch(base+'/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'principal',password:'admin123'})});
 check('principal old password dead after change',principalOldTry.status===401);
 const teacherFresh=await login(tMade.created.username,'Teacher123');
 r=await call(teacherFresh,'/api/change-password',{method:'POST',body:JSON.stringify({current_password:'Teacher123',new_password:'Teacher456',confirm_password:'Teacher456'})});
 check('teacher voluntary change password',r.status===200);
 const studentFresh=await login(firstStu.username,'Student123');
 r=await call(studentFresh,'/api/change-password',{method:'POST',body:JSON.stringify({current_password:'Student123',new_password:'Student456',confirm_password:'Student456'})});
 check('student voluntary change password',r.status===200);
 // Delete Class: principal only, blocked while students/teachers are in the class
 check('delete class ui principal only',hh.includes('Delete Class')&&hh.includes('function deleteClass')&&hh.includes("method:'DELETE'")&&hh.includes("me.role==='admin'"));
 const emptyClass=(await call(principalNew,'/api/classes',{method:'POST',body:JSON.stringify({name:'8',section:'B'})})).data.id;
 const teacherDel=await login(tMade.created.username,'Teacher456');
 r=await call(teacherDel,'/api/classes/'+emptyClass,{method:'DELETE'});
 check('teacher cannot delete class 403',r.status===403);
 const studentDel=await login(firstStu.username,'Student456');
 r=await call(studentDel,'/api/classes/'+emptyClass,{method:'DELETE'});
 check('student cannot delete class 403',r.status===403);
 r=await call(principalNew,'/api/classes/'+c10,{method:'DELETE'});
 check('delete class with students+teacher blocked 409',r.status===409&&r.data.students>0&&r.data.teachers>0&&/Cannot delete Class 10-A/.test(r.data.error)&&/student/.test(r.data.error)&&/teacher/.test(r.data.error));
 r=await call(principalNew,'/api/classes');check('blocked class still exists',r.data.some(c=>c.id===c10));
 const teacherOnlyClass=(await call(principalNew,'/api/classes',{method:'POST',body:JSON.stringify({name:'7',section:'A'})})).data.id;
 await call(principalNew,'/api/teachers',{method:'POST',body:JSON.stringify({name:'Only Teacher',class_id:teacherOnlyClass})});
 r=await call(principalNew,'/api/classes/'+teacherOnlyClass,{method:'DELETE'});
 check('delete class with only teacher blocked 409',r.status===409&&r.data.students===0&&r.data.teachers===1);
 const studentOnlyClass=(await call(principalNew,'/api/classes',{method:'POST',body:JSON.stringify({name:'6',section:'A'})})).data.id;
 await call(principalNew,'/api/students',{method:'POST',body:JSON.stringify({name:'Only Student',roll_no:'1',class_id:studentOnlyClass})});
 r=await call(principalNew,'/api/classes/'+studentOnlyClass,{method:'DELETE'});
 check('delete class with only student blocked 409',r.status===409&&r.data.students===1&&r.data.teachers===0);
 r=await call(principalNew,'/api/classes/'+emptyClass,{method:'DELETE'});
 check('principal deletes empty class',r.status===200&&r.data.ok===true&&r.data.deleted.id===emptyClass);
 r=await call(principalNew,'/api/classes');check('deleted class gone from list',!r.data.some(c=>c.id===emptyClass));
 r=await call(principalNew,'/api/classes/'+emptyClass,{method:'DELETE'});
 check('delete missing class 404',r.status===404);

 // Delete options: notice/student/teacher/fee/marks/attendance/application, principal only
 check('delete ui buttons all tabs',hh.includes('function deleteNotice')&&hh.includes('function deleteStudent')&&hh.includes('function deleteTeacher')
  &&hh.includes('function deleteFee')&&hh.includes('function deleteMarks')&&hh.includes('function deleteAttendance')&&hh.includes('function deleteApplication')
  &&hh.includes('id="latestNoticesList"')&&hh.includes('loadLatestNotices'));
 // public notices: audience all only, no login
 r=await call(principalNew,'/api/notices',{method:'POST',body:JSON.stringify({title:'Staff Only Note',body:'internal',audience:'teachers'})});
 const staffNotice=r.data.id;
 let pub=await (await fetch(base+'/api/public-notices')).json();
 check('public notices audience all only',pub.some(n=>n.title==='Christmas Holiday')&&!pub.some(n=>n.id===staffNotice)&&pub.every(n=>!('created_by' in n)));
 // teacher/student cannot delete anything
 const delUrls=['/api/notices/'+staffNotice,'/api/students/'+stuIds[0],'/api/teachers/'+tMade.created.id,'/api/fees/1','/api/marks/1','/api/attendance/1','/api/admission-applications/1','/api/contact/1'];
 let all403=true;for(const u of delUrls){const x=await call(teacherDel,u,{method:'DELETE'});if(x.status!==403)all403=false}
 check('teacher cannot delete any record 403',all403);
 all403=true;for(const u of delUrls){const x=await call(studentDel,u,{method:'DELETE'});if(x.status!==403)all403=false}
 check('student cannot delete any record 403',all403);
 // notice delete incl. seeded Christmas; gone from dashboard + public list
 r=await call(principalNew,'/api/notices');const xmas=r.data.find(n=>n.title==='Christmas Holiday');
 r=await call(principalNew,'/api/notices/'+xmas.id,{method:'DELETE'});
 check('principal deletes seeded Christmas notice',r.status===200&&r.data.deleted.title==='Christmas Holiday');
 r=await call(principalNew,'/api/notices/'+staffNotice,{method:'DELETE'});
 check('principal deletes notice',r.status===200);
 pub=await (await fetch(base+'/api/public-notices')).json();
 check('deleted notice gone from public list',!pub.some(n=>n.title==='Christmas Holiday'));
 r=await call(principalNew,'/api/notices/'+xmas.id,{method:'DELETE'});
 check('delete missing notice 404',r.status===404);
 // fee / marks / attendance record deletes
 r=await call(principalNew,'/api/fees',{method:'POST',body:JSON.stringify({student_id:stuIds[0],month:'Jan',amount:1000,paid_amount:0})});
 const feeId=r.data.id;
 r=await call(principalNew,'/api/fees/'+feeId,{method:'DELETE'});
 check('principal deletes fee record',r.status===200);
 r=await call(principalNew,'/api/students/'+stuIds[0]+'/fees');
 check('deleted fee gone',!r.data.some(f=>f.id===feeId));
 r=await call(principalNew,'/api/fees/'+feeId,{method:'DELETE'});check('delete missing fee 404',r.status===404);
 r=await call(principalNew,'/api/students/'+stuIds[0]+'/marks');const markId=r.data[0].id;
 r=await call(principalNew,'/api/marks/'+markId,{method:'DELETE'});
 check('principal deletes marks record',r.status===200);
 r=await call(principalNew,'/api/students/'+stuIds[0]+'/marks');
 check('deleted marks gone',!r.data.some(m=>m.id===markId));
 await call(principalNew,'/api/attendance',{method:'POST',body:JSON.stringify({date:'2026-12-30',records:[{student_id:stuIds[0],status:'present'}]})});
 r=await call(principalNew,'/api/students/'+stuIds[0]+'/attendance');const attId=r.data[0].id;
 r=await call(principalNew,'/api/attendance/'+attId,{method:'DELETE'});
 check('principal deletes attendance record',r.status===200);
 r=await call(principalNew,'/api/students/'+stuIds[0]+'/attendance');
 check('deleted attendance gone',!r.data.some(a=>a.id===attId));
 // application + contact deletes
 r=await call(principalNew,'/api/admission-applications');const appId=r.data[0].id,appCount=r.data.length;
 r=await call(principalNew,'/api/admission-applications/'+appId,{method:'DELETE'});
 check('principal deletes application',r.status===200);
 r=await call(principalNew,'/api/admission-applications');
 check('deleted application gone',r.data.length===appCount-1&&!r.data.some(a=>a.id===appId));
 const goneFile=await fetch(base+'/api/admission-applications/'+appId+'/files/photo',{headers:{Cookie:principalNew.cookie}});
 check('deleted application photo gone 404',goneFile.status===404);
 r=await call(principalNew,'/api/contact');const contactId=r.data[0].id;
 r=await call(principalNew,'/api/contact/'+contactId,{method:'DELETE'});
 check('principal deletes contact message',r.status===200);
 // student delete cascades login+fees+marks+attendance
 r=await call(principalNew,'/api/students',{method:'POST',body:JSON.stringify({name:'Delete Me',roll_no:'77',class_id:c10})});
 const delStu=r.data;
 await call(principalNew,'/api/fees',{method:'POST',body:JSON.stringify({student_id:delStu.id,month:'Jan',amount:500})});
 await call(principalNew,'/api/marks',{method:'POST',body:JSON.stringify({student_id:delStu.id,subject:'Hindi',exam:'Test',obtained:50})});
 await call(principalNew,'/api/attendance',{method:'POST',body:JSON.stringify({date:'2026-12-30',records:[{student_id:delStu.id,status:'absent'}]})});
 r=await call(principalNew,'/api/students/'+delStu.id,{method:'DELETE'});
 check('principal deletes student',r.status===200&&r.data.deleted.name==='Delete Me');
 r=await call(principalNew,'/api/students');check('deleted student gone from list',!r.data.some(x=>x.id===delStu.id));
 r=await call(principalNew,'/api/students/'+delStu.id+'/fees');check('deleted student data gone 404',r.status===404);
 const delStuLogin=await fetch(base+'/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:delStu.username,password:delStu.temporary_password})});
 check('deleted student login dead',delStuLogin.status===401);
 r=await call(principalNew,'/api/accounts');check('deleted student account gone',!r.data.some(a=>a.username===delStu.username));
 r=await call(principalNew,'/api/students/'+delStu.id,{method:'DELETE'});check('delete missing student 404',r.status===404);
 // teacher delete unassigns class, kills login, keeps class
 const delClassId=(await call(principalNew,'/api/classes',{method:'POST',body:JSON.stringify({name:'5',section:'A'})})).data.id;
 r=await call(principalNew,'/api/teachers',{method:'POST',body:JSON.stringify({name:'Delete Teacher',class_id:delClassId})});
 const delTeacher=r.data;
 r=await call(principalNew,'/api/teachers/'+delTeacher.id,{method:'DELETE'});
 check('principal deletes teacher',r.status===200&&r.data.deleted.username===delTeacher.username);
 r=await call(principalNew,'/api/teachers');check('deleted teacher gone',!r.data.some(t=>t.id===delTeacher.id));
 r=await call(principalNew,'/api/classes');
 check('class kept, teacher unassigned',r.data.some(c=>c.id===delClassId&&!c.class_teacher_id&&!c.teacher_name));
 const delTeacherLogin=await fetch(base+'/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:delTeacher.username,password:delTeacher.temporary_password})});
 check('deleted teacher login dead',delTeacherLogin.status===401);
 r=await call(principalNew,'/api/teachers/'+delTeacher.id,{method:'DELETE'});check('delete missing teacher 404',r.status===404);
 // principal account itself cannot be deleted via teacher/student routes
 r=await call(principalNew,'/api/accounts');const principalId=r.data.find(a=>a.username==='principal').id;
 const rT=await call(principalNew,'/api/teachers/'+principalId,{method:'DELETE'});
 check('principal not deletable via teacher route',rT.status===404);
 // Checklist hardening: pagination caps, API timeout, optimistic delete, debounce, lazy photos
 r=await call(principalNew,'/api/students?limit=2');check('pagination students limit',r.status===200&&r.data.length===2);
 r=await call(principalNew,'/api/students?limit=2&offset=2');check('pagination students offset differs',r.status===200&&r.data.length>0);
 r=await call(principalNew,'/api/accounts?limit=1');check('pagination accounts limit',r.status===200&&r.data.length===1);
 r=await call(principalNew,'/api/notices?limit=1');check('pagination notices limit',r.status===200&&r.data.length===1);
 r=await call(principalNew,'/api/students?limit=999999');check('pagination limit clamped, still array',r.status===200&&Array.isArray(r.data));
 check('ui api timeout+optimistic delete+debounce+lazy photo',hh.includes('AbortSignal.timeout(45000)')&&hh.includes("closest('.row-item,tr')")&&hh.includes('debouncedRenderAccounts')&&hh.includes('loading="lazy"'));
 // 32-checklist hardening: compression, structured-log request id + p95,
 // idempotency, production SESSION_SECRET, layout-shift/transitions UI
 const gz=await fetch(base+'/',{headers:{'Accept-Encoding':'gzip'}});
 check('gzip compression on html',gz.headers.get('content-encoding')==='gzip'&&(await gz.text()).includes('S.S.S. Inter College'));
 const br=await fetch(base+'/',{headers:{'Accept-Encoding':'br'}});
 check('brotli compression on html',br.headers.get('content-encoding')==='br'&&(await br.text()).includes('S.S.S. Inter College'));
 check('request id header + p95 metrics',!!gz.headers.get('x-request-id')&&app.metrics().samples>0&&typeof app.metrics().p95_ms==='number');
 const idemHeaders={'Content-Type':'application/json',Cookie:principalNew.cookie,'X-CSRF-Token':principalNew.csrf,'Idempotency-Key':'test-notice-key-123'};
 const n1=await fetch(base+'/api/notices',{method:'POST',headers:idemHeaders,body:JSON.stringify({title:'Idempotent Notice',body:'once only'})});
 const n1d=await n1.json();
 const n2=await fetch(base+'/api/notices',{method:'POST',headers:idemHeaders,body:JSON.stringify({title:'Idempotent Notice',body:'once only'})});
 const n2d=await n2.json();
 check('idempotent POST replay same id, no duplicate',n1.status===200&&n2.status===200&&n1d.id===n2d.id&&n2.headers.get('idempotency-replayed')==='true');
 r=await call(principalNew,'/api/notices');check('idempotent notice stored once',r.data.filter(x=>x.title==='Idempotent Notice').length===1);
 const n3=await fetch(base+'/api/notices',{method:'POST',headers:idemHeaders,body:JSON.stringify({title:'Different',body:'conflict'})});
 check('idempotency key reuse with different body 409',n3.status===409);
 const stuHeaders={'Content-Type':'application/json',Cookie:principalNew.cookie,'X-CSRF-Token':principalNew.csrf,'Idempotency-Key':'test-student-key-123'};
 const sBody=JSON.stringify({name:'Idem Student',roll_no:'55',class_id:c10});
 const st1=await (await fetch(base+'/api/students',{method:'POST',headers:stuHeaders,body:sBody})).json();
 const st2=await (await fetch(base+'/api/students',{method:'POST',headers:stuHeaders,body:sBody})).json();
 check('idempotent student replay redacts temp password',st1.id===st2.id&&st1.username===st2.username&&!!st1.temporary_password&&!('temporary_password' in st2));
 r=await call(principalNew,'/api/students');check('idempotent student stored once',r.data.filter(x=>x.name==='Idem Student').length===1);
 let prodErr='';
 try{require('child_process').execFileSync(process.execPath,['-e',"delete process.env.SESSION_SECRET;require('./server')"],
  {cwd:__dirname,env:{...process.env,NODE_ENV:'production',DB_PATH:'/tmp/sss-prod-test.db'},encoding:'utf8',stdio:'pipe'})}
 catch(e){prodErr=String(e.stderr||e.stdout||e.message)}
 check('production without SESSION_SECRET refuses to start',prodErr.includes('SESSION_SECRET env is required in production'));
 check('ui idempotency+layout-shift+transitions',hh.includes('Idempotency-Key')&&hh.includes('pendingPosts')&&hh.includes('scrollbar-gutter:stable')&&hh.includes('adm-photo')&&hh.includes('width="84" height="100"')&&hh.includes('@keyframes view-in'));
 console.log(pass+'/'+total+' passed');s.close()});
