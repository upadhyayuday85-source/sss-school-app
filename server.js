const express=require('express');const crypto=require('crypto');const path=require('path');
const {DatabaseSync}=require('node:sqlite');
const app=express();const PORT=process.env.PORT||4100;
const db=new DatabaseSync(process.env.DB_PATH||(process.env.VERCEL?'/tmp/school.db':path.join(__dirname,'school.db')));
db.exec(`PRAGMA journal_mode=WAL;PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS classes(id INTEGER PRIMARY KEY,name TEXT,section TEXT,class_teacher_id INTEGER);
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,username TEXT UNIQUE,password_hash TEXT,role TEXT CHECK(role IN('admin','teacher','student')),name TEXT,class_id INTEGER,student_id INTEGER,phone TEXT,active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS students(id INTEGER PRIMARY KEY,name TEXT,roll_no TEXT,class_id INTEGER,parent_name TEXT,phone TEXT,dob TEXT,address TEXT,user_id INTEGER);
CREATE TABLE IF NOT EXISTS fees(id INTEGER PRIMARY KEY,student_id INTEGER,month TEXT,amount REAL,paid_amount REAL DEFAULT 0,due_date TEXT);
CREATE TABLE IF NOT EXISTS attendance(id INTEGER PRIMARY KEY,student_id INTEGER,date TEXT,status TEXT,marked_by INTEGER,UNIQUE(student_id,date));
CREATE TABLE IF NOT EXISTS marks(id INTEGER PRIMARY KEY,student_id INTEGER,subject TEXT,exam TEXT,obtained REAL,max_marks REAL);
CREATE TABLE IF NOT EXISTS notices(id INTEGER PRIMARY KEY,title TEXT,body TEXT,audience TEXT DEFAULT 'all',created_by INTEGER,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS access_requests(id INTEGER PRIMARY KEY,teacher_id INTEGER,class_id INTEGER,reason TEXT,status TEXT DEFAULT 'pending',expires_at TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY,user_id INTEGER,csrf TEXT,expires_at INTEGER);
CREATE TABLE IF NOT EXISTS contact_messages(id INTEGER PRIMARY KEY,name TEXT,contact TEXT,message TEXT,status TEXT DEFAULT 'queued',created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS documents(id INTEGER PRIMARY KEY,title TEXT,category TEXT CHECK(category IN('syllabus','datesheet','notice','other')),class_id INTEGER,filename TEXT,mime TEXT,size INTEGER,data_base64 TEXT,uploaded_by INTEGER,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS conversion_events(event TEXT,page TEXT,day TEXT,count INTEGER DEFAULT 0,PRIMARY KEY(event,page,day));`);
function hash(p){const s=crypto.randomBytes(16).toString('hex');return s+':'+crypto.scryptSync(p,s,64).toString('hex')}
function verify(p,h){const[s,x]=h.split(':');return crypto.timingSafeEqual(Buffer.from(x,'hex'),crypto.scryptSync(p,s,64))}
function seed(){if(db.prepare('SELECT COUNT(*) c FROM users').get().c)return;
 const insC=db.prepare('INSERT INTO classes(name,section) VALUES(?,?)');const c10=insC.run('10','A').lastInsertRowid,c9=insC.run('9','A').lastInsertRowid,c12=insC.run('12','Science').lastInsertRowid;
 const insU=db.prepare('INSERT INTO users(username,password_hash,role,name,class_id,phone) VALUES(?,?,?,?,?,?)');
 insU.run('principal',hash('admin123'),'admin','Principal',null,'');
 const t1=insU.run('teacher1',hash('teacher123'),'teacher','Demo Teacher (10-A)',c10,'').lastInsertRowid;
 const t2=insU.run('teacher2',hash('teacher123'),'teacher','Demo Teacher (9-A)',c9,'').lastInsertRowid;
 db.prepare('UPDATE classes SET class_teacher_id=? WHERE id=?').run(t1,c10);db.prepare('UPDATE classes SET class_teacher_id=? WHERE id=?').run(t2,c9);
 const names=[['Aarav Kumar',c10],['Priya Sharma',c10],['Rohan Singh',c10],['Sneha Verma',c9],['Kunal Tyagi',c9],['Anjali Yadav',c12]];
 const insS=db.prepare('INSERT INTO students(name,roll_no,class_id,parent_name,phone) VALUES(?,?,?,?,?)');
 names.forEach(([n,c],i)=>{const sid=insS.run(n,String(i+1),c,'Parent of '+n.split(' ')[0],'98XXXXXXXX').lastInsertRowid;
  const uid=insU.run('student'+(i+1),hash('student123'),'student',n,c,'').lastInsertRowid;
  db.prepare('UPDATE students SET user_id=? WHERE id=?').run(uid,sid);db.prepare('UPDATE users SET student_id=? WHERE id=?').run(sid,uid);
  db.prepare('INSERT INTO fees(student_id,month,amount,paid_amount,due_date) VALUES(?,?,?,?,?)').run(sid,'December 2026',1500,i%2?1500:500,'2026-12-31');
  db.prepare('INSERT INTO attendance(student_id,date,status,marked_by) VALUES(?,?,?,?)').run(sid,new Date().toISOString().slice(0,10),i%3?'present':'absent',t1);
  [['Hindi',78],['English',84],['Mathematics',72],['Science',88]].forEach(([s,m])=>db.prepare('INSERT INTO marks(student_id,subject,exam,obtained,max_marks) VALUES(?,?,?,?,100)').run(sid,s,'Half Yearly',m-i*2));});
}
seed();
// School notices (from school site) — inserted once by title, also on already-seeded DBs
[['Christmas Holiday','School will remain closed on 25/12/2026 for Christmas.'],
 ['Class 10 & 12 Pre-Board Exams','Class 10 and 12 pre-board examinations will be held from 2 January 2027 to 16 January 2027.'],
 ['Practical Exams','Practical examinations will be held from 11 January 2027 to 28 January 2027.'],
 ['Welcome','Welcome to Swami Sukhdevanand Saraswati Inter College, Daha, Bagpat (UP) digital portal. UDISE Code: 09084113734. Admission Helpline: 8865908022.']]
.forEach(([t,b])=>{if(!db.prepare('SELECT 1 FROM notices WHERE title=?').get(t))db.prepare('INSERT INTO notices(title,body,audience) VALUES(?,?,?)').run(t,b,'all')});
const fs=require('fs');
const SITE_URL=(process.env.SITE_URL||'').replace(/\/$/,'');
const CONTACT_EMAIL=process.env.CONTACT_EMAIL||'sssintercollege2026gmail.com@gmail.com'; // as displayed on school site; looks odd (double gmail) — verify
const origin=req=>SITE_URL||(req.protocol+'://'+req.get('host'));
app.set('trust proxy',1);app.disable('x-powered-by');
// Security headers (item 9) on every response, before static files
app.use((req,res,next)=>{res.set({
 'Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'",
 'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'strict-origin-when-cross-origin',
 'Permissions-Policy':'camera=(), microphone=(), geolocation=(), payment=()',
 'Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Resource-Policy':'same-origin',
 'X-Permitted-Cross-Domain-Policies':'none'});
 if(req.secure||req.get('x-forwarded-proto')==='https')res.set('Strict-Transport-Security','max-age=31536000; includeSubDomains');
 next()});
function page(req,res,file,status=200){let html=fs.readFileSync(path.join(__dirname,'public',file),'utf8');
 html=html.replaceAll('__SITE_URL__',origin(req));
 res.status(status).type('html').set('Cache-Control','no-cache').send(html)}
app.get(['/', '/index.html','/login','/contact'],(req,res)=>page(req,res,'index.html'));
app.get('/robots.txt',(req,res)=>res.type('text').set('Cache-Control','public,max-age=86400')
 .send('User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: '+origin(req)+'/sitemap.xml\n'));
app.get('/sitemap.xml',(req,res)=>{const o=origin(req),today=new Date().toISOString().slice(0,10);
 const urls=[['/', '1.0'],['/login','0.8'],['/contact','0.6']];
 res.type('application/xml').set('Cache-Control','public,max-age=86400')
 .send('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
  +urls.map(([u,pr])=>`<url><loc>${o}${u}</loc><lastmod>${today}</lastmod><priority>${pr}</priority></url>`).join('\n')+'\n</urlset>\n')});
app.get('/logo.jpeg',(req,res)=>{res.type('jpeg');res.set('Cache-Control','public,max-age=86400');res.send(Buffer.from(require('./logo-data'),'base64'))});
const jsonSmall=express.json({limit:'200kb'});
app.use((req,res,next)=>(req.method==='POST'&&req.path==='/api/documents')?next():jsonSmall(req,res,next));
app.use(express.static(path.join(__dirname,'public'),{index:false,setHeaders:(res,file)=>{
 if(/\.(png|jpe?g|webp|avif|ico)$/.test(file))res.set('Cache-Control','public,max-age=604800');
 else if(/\.(json|js)$/.test(file))res.set('Cache-Control','public,max-age=86400');
 else res.set('Cache-Control','no-cache')}}));
const attempts=new Map();
function auth(req,res,next){const m=(req.headers.cookie||'').match(/sid=([a-f0-9]+)/);if(!m)return res.status(401).json({error:'Login required'});
 const th=crypto.createHash('sha256').update(m[1]).digest('hex');const s=db.prepare('SELECT * FROM sessions WHERE token_hash=? AND expires_at>?').get(th,Date.now());
 if(!s)return res.status(401).json({error:'Session expired'});
 if(req.method!=='GET'&&req.headers['x-csrf-token']!==s.csrf)return res.status(403).json({error:'Invalid CSRF token'});
 req.user=db.prepare('SELECT id,username,role,name,class_id,student_id FROM users WHERE id=? AND active=1').get(s.user_id);req.csrf=s.csrf;next()}
const admin=(req,res,next)=>req.user.role==='admin'?next():res.status(403).json({error:'Principal only'});
function canClass(u,cid){cid=+cid;if(u.role==='admin')return true;if(u.role==='teacher'){if(u.class_id===cid)return true;
 return !!db.prepare("SELECT 1 FROM access_requests WHERE teacher_id=? AND class_id=? AND status='approved' AND expires_at>datetime('now')").get(u.id,cid)}return false}
function studentGuard(req,res,next){const sid=+req.params.id;const st=db.prepare('SELECT * FROM students WHERE id=?').get(sid);if(!st)return res.status(404).json({error:'Student not found'});
 if(req.user.role==='student'&&req.user.student_id!==sid)return res.status(403).json({error:'You can see only your own data'});
 if(req.user.role==='teacher'&&!canClass(req.user,st.class_id))return res.status(403).json({error:'No access to this class'});
 req.student=st;next()}
app.post('/api/login',(req,res)=>{const{username,password}=req.body||{};const key=req.ip+username;const a=attempts.get(key)||{n:0,t:Date.now()};
 if(a.n>=8&&Date.now()-a.t<900000)return res.status(429).json({error:'Too many attempts, try later'});
 const u=db.prepare('SELECT * FROM users WHERE username=? AND active=1').get(String(username||''));
 if(!u||!verify(String(password||''),u.password_hash)){attempts.set(key,{n:a.n+1,t:a.t});return res.status(401).json({error:'Wrong username or password'})}
 attempts.delete(key);const token=crypto.randomBytes(32).toString('hex'),csrf=crypto.randomBytes(24).toString('hex');
 db.prepare('INSERT INTO sessions VALUES(?,?,?,?)').run(crypto.createHash('sha256').update(token).digest('hex'),u.id,csrf,Date.now()+7*864e5);
 res.set('Set-Cookie',`sid=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=604800${process.env.NODE_ENV==='production'?'; Secure':''}`);
 res.json({user:{id:u.id,username:u.username,role:u.role,name:u.name,class_id:u.class_id,student_id:u.student_id},csrf})});
app.post('/api/logout',auth,(req,res)=>{const m=req.headers.cookie.match(/sid=([a-f0-9]+)/);db.prepare('DELETE FROM sessions WHERE token_hash=?').run(crypto.createHash('sha256').update(m[1]).digest('hex'));res.set('Set-Cookie','sid=; HttpOnly; Path=/; Max-Age=0');res.json({ok:true})});
app.get('/api/me',auth,(req,res)=>res.json({user:req.user,csrf:req.csrf}));
app.get('/api/dashboard',auth,(req,res)=>{const u=req.user;let q='';
 if(u.role==='admin')return res.json({students:db.prepare('SELECT COUNT(*) c FROM students').get().c,teachers:db.prepare("SELECT COUNT(*) c FROM users WHERE role='teacher'").get().c,classes:db.prepare('SELECT COUNT(*) c FROM classes').get().c,feesDue:db.prepare('SELECT COALESCE(SUM(amount-paid_amount),0) c FROM fees').get().c,pendingRequests:db.prepare("SELECT COUNT(*) c FROM access_requests WHERE status='pending'").get().c});
 if(u.role==='teacher')return res.json({students:db.prepare('SELECT COUNT(*) c FROM students WHERE class_id=?').get(u.class_id).c,myClass:db.prepare('SELECT * FROM classes WHERE id=?').get(u.class_id)});
 const sid=u.student_id;res.json({attendance:db.prepare("SELECT COUNT(*) total,SUM(status='present') present FROM attendance WHERE student_id=?").get(sid),feesDue:db.prepare('SELECT COALESCE(SUM(amount-paid_amount),0) c FROM fees WHERE student_id=?').get(sid).c})});
app.get('/api/classes',auth,(req,res)=>{let rows=db.prepare('SELECT c.*,u.name teacher_name FROM classes c LEFT JOIN users u ON u.id=c.class_teacher_id ORDER BY c.id').all();
 if(req.user.role==='teacher')rows=rows.map(r=>({...r,accessible:canClass(req.user,r.id)}));res.json(rows)});
app.post('/api/classes',auth,admin,(req,res)=>{const{name,section}=req.body;if(!name)return res.status(400).json({error:'Class name required'});res.json({id:db.prepare('INSERT INTO classes(name,section) VALUES(?,?)').run(name,section||'').lastInsertRowid})});
app.get('/api/students',auth,(req,res)=>{const u=req.user;if(u.role==='student')return res.json(db.prepare('SELECT s.*,c.name class_name,c.section FROM students s JOIN classes c ON c.id=s.class_id WHERE s.id=?').all(u.student_id));
 const cid=req.query.class_id;if(cid&&!canClass(u,cid))return res.status(403).json({error:'No access to this class'});
 let rows=db.prepare('SELECT s.*,c.name class_name,c.section FROM students s JOIN classes c ON c.id=s.class_id ORDER BY s.class_id,s.roll_no').all();
 if(u.role==='teacher')rows=rows.filter(r=>canClass(u,r.class_id));if(cid)rows=rows.filter(r=>r.class_id==cid);res.json(rows)});
app.post('/api/students',auth,admin,(req,res)=>{const{name,roll_no,class_id,parent_name,phone,username,password}=req.body;if(!name||!class_id)return res.status(400).json({error:'Name and class required'});
 const sid=db.prepare('INSERT INTO students(name,roll_no,class_id,parent_name,phone) VALUES(?,?,?,?,?)').run(name,roll_no||'',class_id,parent_name||'',phone||'').lastInsertRowid;
 if(username&&password){const uid=db.prepare('INSERT INTO users(username,password_hash,role,name,class_id,student_id) VALUES(?,?,?,?,?,?)').run(username,hash(password),'student',name,class_id,sid).lastInsertRowid;db.prepare('UPDATE students SET user_id=? WHERE id=?').run(uid,sid)}
 res.json({id:sid})});
app.get('/api/teachers',auth,admin,(req,res)=>res.json(db.prepare("SELECT u.id,u.username,u.name,u.class_id,c.name class_name,c.section FROM users u LEFT JOIN classes c ON c.id=u.class_id WHERE u.role='teacher'").all()));
app.post('/api/teachers',auth,admin,(req,res)=>{const{name,username,password,class_id}=req.body;if(!name||!username||!password)return res.status(400).json({error:'Name, username, password required'});
 try{const id=db.prepare('INSERT INTO users(username,password_hash,role,name,class_id) VALUES(?,?,?,?,?)').run(username,hash(password),'teacher',name,class_id||null).lastInsertRowid;
 if(class_id)db.prepare('UPDATE classes SET class_teacher_id=? WHERE id=?').run(id,class_id);res.json({id})}catch(e){res.status(400).json({error:'Username already exists'})}});
app.get('/api/students/:id/fees',auth,studentGuard,(req,res)=>res.json(db.prepare('SELECT * FROM fees WHERE student_id=? ORDER BY id DESC').all(req.params.id)));
app.post('/api/fees',auth,admin,(req,res)=>{const{student_id,month,amount,paid_amount,due_date}=req.body;res.json({id:db.prepare('INSERT INTO fees(student_id,month,amount,paid_amount,due_date) VALUES(?,?,?,?,?)').run(student_id,month,amount,paid_amount||0,due_date||'').lastInsertRowid})});
app.put('/api/fees/:id/pay',auth,admin,(req,res)=>{db.prepare('UPDATE fees SET paid_amount=? WHERE id=?').run(req.body.paid_amount,req.params.id);res.json({ok:true})});
app.get('/api/students/:id/attendance',auth,studentGuard,(req,res)=>res.json(db.prepare('SELECT * FROM attendance WHERE student_id=? ORDER BY date DESC').all(req.params.id)));
app.post('/api/attendance',auth,(req,res)=>{if(req.user.role==='student')return res.status(403).json({error:'Not allowed'});const{date,records}=req.body;
 for(const r of records||[]){const st=db.prepare('SELECT * FROM students WHERE id=?').get(r.student_id);if(!st||!canClass(req.user,st.class_id))return res.status(403).json({error:'No access to a student class'});
  db.prepare('INSERT INTO attendance(student_id,date,status,marked_by) VALUES(?,?,?,?) ON CONFLICT(student_id,date) DO UPDATE SET status=excluded.status').run(r.student_id,date,r.status,req.user.id)}res.json({ok:true})});
app.get('/api/students/:id/marks',auth,studentGuard,(req,res)=>res.json(db.prepare('SELECT * FROM marks WHERE student_id=? ORDER BY exam,subject').all(req.params.id)));
app.post('/api/marks',auth,(req,res)=>{if(req.user.role==='student')return res.status(403).json({error:'Not allowed'});const{student_id,subject,exam,obtained,max_marks}=req.body;
 const st=db.prepare('SELECT * FROM students WHERE id=?').get(student_id);if(!st||!canClass(req.user,st.class_id))return res.status(403).json({error:'No access to this class'});
 res.json({id:db.prepare('INSERT INTO marks(student_id,subject,exam,obtained,max_marks) VALUES(?,?,?,?,?)').run(student_id,subject,exam,obtained,max_marks||100).lastInsertRowid})});
app.get('/api/notices',auth,(req,res)=>res.json(db.prepare('SELECT * FROM notices ORDER BY id DESC').all()));
app.post('/api/notices',auth,(req,res)=>{if(req.user.role==='student')return res.status(403).json({error:'Not allowed'});res.json({id:db.prepare('INSERT INTO notices(title,body,audience,created_by) VALUES(?,?,?,?)').run(req.body.title,req.body.body,req.body.audience||'all',req.user.id).lastInsertRowid})});
app.get('/api/access-requests',auth,(req,res)=>{if(req.user.role==='admin')return res.json(db.prepare('SELECT r.*,u.name teacher_name,c.name class_name,c.section FROM access_requests r JOIN users u ON u.id=r.teacher_id JOIN classes c ON c.id=r.class_id ORDER BY r.id DESC').all());
 if(req.user.role==='teacher')return res.json(db.prepare('SELECT r.*,c.name class_name,c.section FROM access_requests r JOIN classes c ON c.id=r.class_id WHERE teacher_id=? ORDER BY r.id DESC').all(req.user.id));res.json([])});
app.post('/api/access-requests',auth,(req,res)=>{if(req.user.role!=='teacher')return res.status(403).json({error:'Teacher only'});
 res.json({id:db.prepare('INSERT INTO access_requests(teacher_id,class_id,reason) VALUES(?,?,?)').run(req.user.id,req.body.class_id,req.body.reason||'').lastInsertRowid})});
app.put('/api/access-requests/:id',auth,admin,(req,res)=>{const{status,hours}=req.body;const exp=status==='approved'?new Date(Date.now()+(+hours||24)*36e5).toISOString().replace('T',' ').slice(0,19):null;
 db.prepare('UPDATE access_requests SET status=?,expires_at=? WHERE id=?').run(status,exp,req.params.id);res.json({ok:true,expires_at:exp})});
// Contact form (item 10): stored in outbox; emailed via CONTACT_WEBHOOK_URL if configured, else principal reads /api/contact. No secrets in code.
const contactHits=new Map();
app.post('/api/contact',async(req,res)=>{const{name,contact,message,website}=req.body||{};
 if(website)return res.json({ok:true}); // honeypot
 if(!name||!contact||!message||String(message).length>2000)return res.status(400).json({error:'Name, contact and message required'});
 const now=Date.now(),hits=(contactHits.get(req.ip)||[]).filter(t=>now-t<3600000);
 if(hits.length>=5)return res.status(429).json({error:'Too many messages, try later'});
 hits.push(now);contactHits.set(req.ip,hits);
 const id=db.prepare('INSERT INTO contact_messages(name,contact,message) VALUES(?,?,?)').run(String(name).slice(0,100),String(contact).slice(0,120),String(message)).lastInsertRowid;
 let status='queued';
 if(process.env.CONTACT_WEBHOOK_URL){try{const r=await fetch(process.env.CONTACT_WEBHOOK_URL,{method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({to:CONTACT_EMAIL,subject:'SSS Inter College contact form',name,contact,message})});
  status=r.ok?'sent':'queued';}catch(e){status='queued'}
  db.prepare('UPDATE contact_messages SET status=? WHERE id=?').run(status,id)}
 res.json({ok:true,id,status,mailto:CONTACT_EMAIL?'mailto:'+CONTACT_EMAIL+'?subject='+encodeURIComponent('SSS Inter College enquiry')+'&body='+encodeURIComponent(message):null})});
app.get('/api/contact',auth,admin,(req,res)=>res.json(db.prepare('SELECT * FROM contact_messages ORDER BY id DESC LIMIT 100').all()));
// Conversion tracking (item 7): anonymous daily aggregates only, sent by client only after analytics consent. No IP/UA/cookies stored.
app.post('/api/events',(req,res)=>{const{event,page:pg}=req.body||{};
 if(!/^[a-z_]{2,40}$/.test(event||''))return res.status(400).json({error:'Bad event'});
 db.prepare('INSERT INTO conversion_events(event,page,day,count) VALUES(?,?,date(\'now\'),1) ON CONFLICT(event,page,day) DO UPDATE SET count=count+1')
  .run(event,String(pg||'/').slice(0,80));res.json({ok:true})});
app.get('/api/events',auth,admin,(req,res)=>res.json(db.prepare('SELECT * FROM conversion_events ORDER BY day DESC,event').all()));

// Documents (syllabus/datesheet/notice PDF or photo): stored base64 in DB so no filesystem needed.
// CAVEAT: on Vercel the SQLite DB lives in /tmp (ephemeral) — uploads vanish on redeploy/restart until a persistent DB (Neon Postgres) is connected.
const DOC_MAX=10*1024*1024;
function docMime(buf){ // magic bytes only, never trust claimed type/extension
 if(buf.length>4&&buf.subarray(0,5).toString('latin1')==='%PDF-')return'application/pdf';
 if(buf.length>3&&buf[0]===0xFF&&buf[1]===0xD8&&buf[2]===0xFF)return'image/jpeg';
 if(buf.length>8&&buf.subarray(0,8).equals(Buffer.from([0x89,0x50,0x4E,0x47,0x0D,0x0A,0x1A,0x0A])))return'image/png';
 return null}
function docVisible(u,d){if(u.role==='admin')return true;if(d.class_id==null)return true; // school-wide
 if(u.role==='teacher')return canClass(u,d.class_id);
 return u.class_id===d.class_id} // student/parent: own class only
app.post('/api/documents',express.json({limit:'14mb'}),auth,(req,res)=>{
 const u=req.user;if(u.role==='student')return res.status(403).json({error:'Principal or teacher only'});
 const{title,category,class_id,filename,data_base64}=req.body||{};
 if(!title||!data_base64)return res.status(400).json({error:'Title and file required'});
 if(!['syllabus','datesheet','notice','other'].includes(category))return res.status(400).json({error:'Category must be syllabus, datesheet, notice or other'});
 let cid=(class_id===null||class_id===''||class_id===undefined)?null:+class_id;
 if(u.role==='teacher'){if(cid===null)cid=u.class_id;if(cid!==u.class_id)return res.status(403).json({error:'Teacher can upload only for own class'})}
 if(cid!==null&&!db.prepare('SELECT 1 FROM classes WHERE id=?').get(cid))return res.status(400).json({error:'Class not found'});
 let buf;try{buf=Buffer.from(String(data_base64).replace(/^data:[^;]+;base64,/,''),'base64')}catch(e){return res.status(400).json({error:'Invalid file data'})}
 if(!buf.length)return res.status(400).json({error:'Empty file'});
 if(buf.length>DOC_MAX)return res.status(413).json({error:'File too large, max 10MB'});
 const mime=docMime(buf);if(!mime)return res.status(400).json({error:'Only PDF, JPG or PNG files allowed'});
 const ext=mime==='application/pdf'?'pdf':mime==='image/jpeg'?'jpg':'png';
 const safe=String(filename||title).replace(/[^\w.\- ]+/g,'_').slice(0,80).replace(/\.[^.]*$/,'')+'.'+ext;
 const id=db.prepare('INSERT INTO documents(title,category,class_id,filename,mime,size,data_base64,uploaded_by) VALUES(?,?,?,?,?,?,?,?)')
  .run(String(title).slice(0,150),category,cid,safe,mime,buf.length,buf.toString('base64'),u.id).lastInsertRowid;
 res.json({id,filename:safe,mime,size:buf.length})});
app.get('/api/documents',auth,(req,res)=>{
 const rows=db.prepare(`SELECT d.id,d.title,d.category,d.class_id,d.filename,d.mime,d.size,d.uploaded_by,d.created_at,
  c.name class_name,c.section,u.name uploader_name FROM documents d
  LEFT JOIN classes c ON c.id=d.class_id LEFT JOIN users u ON u.id=d.uploaded_by ORDER BY d.id DESC`).all();
 res.json(rows.filter(d=>docVisible(req.user,d)))});
app.get('/api/documents/:id/download',auth,(req,res)=>{
 const d=db.prepare('SELECT * FROM documents WHERE id=?').get(+req.params.id);
 if(!d)return res.status(404).json({error:'Document not found'});
 if(!docVisible(req.user,d))return res.status(403).json({error:'No access to this document'});
 res.set({'Content-Type':d.mime,'Content-Length':d.size,'Cache-Control':'private,no-store',
  'Content-Security-Policy':'sandbox',
  'Content-Disposition':(req.query.view?'inline':'attachment')+'; filename="'+d.filename.replace(/"/g,'')+'"'});
 res.send(Buffer.from(d.data_base64,'base64'))});
app.delete('/api/documents/:id',auth,(req,res)=>{
 const d=db.prepare('SELECT * FROM documents WHERE id=?').get(+req.params.id);
 if(!d)return res.status(404).json({error:'Document not found'});
 if(req.user.role!=='admin'&&d.uploaded_by!==req.user.id)return res.status(403).json({error:'Only principal or uploader can delete'});
 db.prepare('DELETE FROM documents WHERE id=?').run(d.id);res.json({ok:true})});
app.use('/api',(req,res)=>res.status(404).json({error:'Not found'}));
app.get('*',(req,res)=>page(req,res,'404.html',404));
if(require.main===module)app.listen(PORT,()=>console.log('SSS School App http://localhost:'+PORT));
module.exports=app;
