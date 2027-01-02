const express=require('express');const crypto=require('crypto');const path=require('path');const zlib=require('zlib');
const app=express();const PORT=process.env.PORT||4100;
// Structured JSON logging (one line per event, no bodies/query strings/secrets —
// safe for Vercel/Render log search) + rolling p95 latency over the last 500 requests.
function logEvent(level,event,fields={}){const line=JSON.stringify({ts:new Date().toISOString(),level,event,...fields});
 (level==='error'?console.error:console.log)(line)}
const latencySamples=[];
const routeName=req=>{const r=req.route&&req.route.path;return Array.isArray(r)?r.join('|'):(r||String(req.originalUrl||req.path).split('?')[0])};
function p95Latency(){if(!latencySamples.length)return 0;
 const sorted=[...latencySamples].sort((a,b)=>a-b);
 return Math.round(sorted[Math.min(sorted.length-1,Math.ceil(sorted.length*0.95)-1)]*10)/10}
app.use((req,res,next)=>{req.id=crypto.randomUUID();res.set('X-Request-Id',req.id);
 const started=process.hrtime.bigint();
 res.on('finish',()=>{const ms=Number(process.hrtime.bigint()-started)/1e6;
  latencySamples.push(ms);if(latencySamples.length>500)latencySamples.shift();
  logEvent(ms>1000?'warn':'info','http_request',{request_id:req.id,method:req.method,
   route:routeName(req),status:res.statusCode,
   duration_ms:Math.round(ms*10)/10,p95_ms:p95Latency(),samples:latencySamples.length})});
 next()});
// Brotli/gzip compression for text responses (HTML/JSON/CSS/JS/XML) when the
// client accepts it. Images/PDF/APK and already-encoded responses pass through;
// Vercel may also compress at the edge, in which case Content-Encoding is set
// downstream and this stays a no-op for those responses.
app.use((req,res,next)=>{const origSend=res.send.bind(res);
 res.send=body=>{try{
  const accept=String(req.headers['accept-encoding']||'');
  const type=String(res.get('Content-Type')||(typeof body==='string'?'text/html':''));
  const buf=Buffer.isBuffer(body)?body:(typeof body==='string'?Buffer.from(body):null);
  if(req.method!=='HEAD'&&buf&&buf.length>=1024&&!res.get('Content-Encoding')
   &&/text\/|application\/(json|javascript|xml)|image\/svg/.test(type)
   &&/\b(br|gzip)\b/.test(accept)){
   const useBr=/\bbr\b/.test(accept);
   const out=useBr?zlib.brotliCompressSync(buf,{params:{[zlib.constants.BROTLI_PARAM_QUALITY]:5}})
    :zlib.gzipSync(buf,{level:6});
   if(out.length<buf.length){res.set('Content-Encoding',useBr?'br':'gzip');
    res.set('Vary','Accept-Encoding');res.removeHeader('Content-Length');res.removeHeader('ETag');
    return origSend(out)}}}
  catch(e){logEvent('warn','compression_failed',{request_id:req.id,error:e.message})}
  return origSend(body)};
 next()});
// Database: Postgres (Neon) when DATABASE_URL is set — persistent school data on Vercel.
// Without DATABASE_URL it falls back to local SQLite (dev/tests; /tmp on Vercel is ephemeral,
// so production MUST set DATABASE_URL). All queries below use ? placeholders; the layer
// translates them to $1,$2,... for Postgres. SQL is written in the common subset of both.
const USE_PG=!!process.env.DATABASE_URL;
let pool=null,sqliteDb=null;
if(USE_PG){const {Pool,types}=require('pg');
 types.setTypeParser(20,v=>parseInt(v,10)); // int8 COUNT(*) -> number, not string
 types.setTypeParser(1700,v=>parseFloat(v)); // numeric -> number
 let conn=process.env.DATABASE_URL,ssl=false;
 try{const u=new URL(conn);const mode=u.searchParams.get('sslmode');
  if(mode==='verify-ca'||mode==='verify-full')ssl={rejectUnauthorized:true};
  else if(mode!=='disable'&&!['localhost','127.0.0.1','::1'].includes(u.hostname))ssl={rejectUnauthorized:false};
  u.searchParams.delete('sslmode');u.searchParams.delete('channel_binding');conn=u.toString()}catch(e){}
 pool=new Pool({connectionString:conn,ssl,max:5,idleTimeoutMillis:30000,connectionTimeoutMillis:10000,query_timeout:30000});
 pool.on('error',e=>logEvent('error','postgres_pool_error',{error:e.message}));
}else{const {DatabaseSync}=require('node:sqlite');
 sqliteDb=new DatabaseSync(process.env.DB_PATH||(process.env.VERCEL?'/tmp/school.db':path.join(__dirname,'school.db')));sqliteDb.exec('PRAGMA busy_timeout=5000')}
const toPg=sql=>{let i=0;return sql.replace(/\?/g,()=>' $'+(++i)).trim()};
const normParams=params=>(params||[]).map(v=>v===undefined?null:v);
async function dbAll(sql,params=[]){if(pool)return (await pool.query(toPg(sql),normParams(params))).rows;
 return sqliteDb.prepare(sql).all(...normParams(params))}
async function dbGet(sql,params=[]){const rows=await dbAll(sql,params);return rows[0]}
async function dbRun(sql,params=[]){
 if(pool){let q=sql;const m=q.match(/^\s*INSERT\s+INTO\s+(\w+)/i);
  if(m&&!['conversion_events','sessions','meta','idempotency_keys'].includes(m[1].toLowerCase())&&!/RETURNING/i.test(q))q+=' RETURNING id';
  const r=await pool.query(toPg(q),normParams(params));
  return{changes:r.rowCount,lastInsertRowid:r.rows[0]?r.rows[0].id:undefined}}
 const r=sqliteDb.prepare(sql).run(...normParams(params));
 return{changes:Number(r.changes),lastInsertRowid:Number(r.lastInsertRowid)}}
async function dbExec(sql){if(pool){await pool.query(sql);return}sqliteDb.exec(sql)}
function schemaSql(){const id=USE_PG?'SERIAL PRIMARY KEY':'INTEGER PRIMARY KEY';
 const real=USE_PG?'DOUBLE PRECISION':'REAL';
 const ts=USE_PG?"TEXT DEFAULT to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS')":'TEXT DEFAULT CURRENT_TIMESTAMP';
 return `${USE_PG?'':'PRAGMA journal_mode=WAL;PRAGMA foreign_keys=ON;'}
CREATE TABLE IF NOT EXISTS classes(id ${id},name TEXT,section TEXT,class_teacher_id INTEGER);
CREATE TABLE IF NOT EXISTS users(id ${id},username TEXT UNIQUE,password_hash TEXT,role TEXT CHECK(role IN('admin','teacher','student')),name TEXT,class_id INTEGER,student_id INTEGER,phone TEXT,active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS students(id ${id},name TEXT,roll_no TEXT,class_id INTEGER,parent_name TEXT,phone TEXT,dob TEXT,address TEXT,user_id INTEGER);
CREATE TABLE IF NOT EXISTS fees(id ${id},student_id INTEGER,month TEXT,amount ${real},paid_amount ${real} DEFAULT 0,due_date TEXT);
CREATE TABLE IF NOT EXISTS attendance(id ${id},student_id INTEGER,date TEXT,status TEXT,marked_by INTEGER,UNIQUE(student_id,date));
CREATE TABLE IF NOT EXISTS marks(id ${id},student_id INTEGER,subject TEXT,exam TEXT,obtained ${real},max_marks ${real});
CREATE TABLE IF NOT EXISTS notices(id ${id},title TEXT,body TEXT,audience TEXT DEFAULT 'all',created_by INTEGER,created_at ${ts});
CREATE TABLE IF NOT EXISTS access_requests(id ${id},teacher_id INTEGER,class_id INTEGER,reason TEXT,status TEXT DEFAULT 'pending',expires_at TEXT,created_at ${ts});
CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY,user_id INTEGER,csrf TEXT,expires_at INTEGER);
CREATE TABLE IF NOT EXISTS contact_messages(id ${id},name TEXT,contact TEXT,message TEXT,status TEXT DEFAULT 'queued',created_at ${ts});
CREATE TABLE IF NOT EXISTS documents(id ${id},title TEXT,category TEXT CHECK(category IN('syllabus','datesheet','notice','other')),class_id INTEGER,filename TEXT,mime TEXT,size INTEGER,data_base64 TEXT,uploaded_by INTEGER,created_at ${ts});
CREATE TABLE IF NOT EXISTS admission_applications(id ${id},student_name TEXT,class_applying TEXT,parent_name TEXT,phone TEXT,email TEXT,previous_school TEXT,message TEXT,email_status TEXT DEFAULT 'queued',created_at ${ts},photo_mime TEXT,photo_size INTEGER,photo_data TEXT,aadhaar_number_enc TEXT,aadhaar_masked TEXT,aadhaar_mime TEXT,aadhaar_size INTEGER,aadhaar_data TEXT,pan_number_enc TEXT,pan_masked TEXT,pan_mime TEXT,pan_size INTEGER,pan_data TEXT);
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT);
CREATE TABLE IF NOT EXISTS conversion_events(event TEXT,page TEXT,day TEXT,count INTEGER DEFAULT 0,PRIMARY KEY(event,page,day));
CREATE TABLE IF NOT EXISTS idempotency_keys(key_hash TEXT PRIMARY KEY,request_hash TEXT,status INTEGER DEFAULT 0,response_json TEXT,created_at INTEGER);`}
// Express 4 does not forward async handler rejections; wrap every route handler/middleware.
const h=fn=>(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(next);
['get','post','put','delete'].forEach(m=>{const orig=app[m].bind(app);
 app[m]=(p,...handlers)=>orig(p,...handlers.map(fn=>typeof fn==='function'?h(fn):fn))});
function hash(p){const s=crypto.randomBytes(16).toString('hex');return s+':'+crypto.scryptSync(p,s,64).toString('hex')}
function verify(p,h){const[s,x]=h.split(':');return crypto.timingSafeEqual(Buffer.from(x,'hex'),crypto.scryptSync(p,s,64))}
async function initSchema(){
 await dbExec(schemaSql());
 // Migration: must_change_password / session_version for existing DBs
 const userCols=(USE_PG
  ?await dbAll("SELECT column_name AS name FROM information_schema.columns WHERE table_name='users' AND table_schema='public'",[])
  :await dbAll('PRAGMA table_info(users)',[])).map(c=>c.name);
 if(!userCols.includes('must_change_password'))await dbExec('ALTER TABLE users ADD COLUMN must_change_password INTEGER DEFAULT 0');
 if(!userCols.includes('session_version'))await dbExec('ALTER TABLE users ADD COLUMN session_version INTEGER DEFAULT 0');
 // Migration: admission photo/Aadhaar/PAN columns for existing DBs
 const admCols=(USE_PG
  ?await dbAll("SELECT column_name AS name FROM information_schema.columns WHERE table_name='admission_applications' AND table_schema='public'",[])
  :await dbAll('PRAGMA table_info(admission_applications)',[])).map(c=>c.name);
 for(const [col,type] of [['photo_mime','TEXT'],['photo_size','INTEGER'],['photo_data','TEXT'],
  ['aadhaar_number_enc','TEXT'],['aadhaar_masked','TEXT'],['aadhaar_mime','TEXT'],['aadhaar_size','INTEGER'],['aadhaar_data','TEXT'],
  ['pan_number_enc','TEXT'],['pan_masked','TEXT'],['pan_mime','TEXT'],['pan_size','INTEGER'],['pan_data','TEXT']])
  if(!admCols.includes(col))await dbExec('ALTER TABLE admission_applications ADD COLUMN '+col+' '+type);
}
// Stateless signed sessions: survive across Vercel serverless instances (and DB resets).
// SESSION_SECRET also derives the admission-document encryption key, so it must
// stay stable. In production there is NO fallback: a missing/placeholder secret
// stops startup instead of silently signing sessions (and encrypting Aadhaar/PAN
// docs) with a value anyone can read in this public repo. The dev-only fallback
// below is used solely for local runs/tests without NODE_ENV=production/VERCEL.
const IS_PRODUCTION=process.env.NODE_ENV==='production'||!!process.env.VERCEL;
if(IS_PRODUCTION&&(!process.env.SESSION_SECRET||process.env.SESSION_SECRET.includes('demo-secret')))
 throw new Error('SESSION_SECRET env is required in production (set a long random value in Vercel env and keep it stable)');
const SESSION_SECRET=process.env.SESSION_SECRET||'sss-dev-only-secret-not-for-production';
const b64=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
const sign=x=>crypto.createHmac('sha256',SESSION_SECRET).update(x).digest('base64url');
function issueSession(res,u){const payload=b64({uid:u.id,sv:u.session_version||0,exp:Date.now()+7*864e5,nonce:crypto.randomBytes(8).toString('hex')});
 const token=payload+'.'+sign(payload);
 res.set('Set-Cookie',`sid=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=604800${process.env.NODE_ENV==='production'||process.env.VERCEL?'; Secure':''}`);
 return sign('csrf:'+token)}
function readSession(req){const m=(req.headers.cookie||'').match(/sid=([A-Za-z0-9_\-.]+)/);if(!m)return null;
 const[payload,sig]=m[1].split('.');if(!payload||!sig)return null;
 const expected=sign(payload);if(sig.length!==expected.length||!crypto.timingSafeEqual(Buffer.from(sig),Buffer.from(expected)))return null;
 let d;try{d=JSON.parse(Buffer.from(payload,'base64url').toString())}catch(e){return null}
 if(!d.uid||d.exp<Date.now())return null;return{...d,csrf:sign('csrf:'+m[1])}}
// Unique random temporary password per student (unambiguous chars, shown once, never stored in plain text)
function tempPassword(){const chars='ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
 return Array.from(crypto.randomBytes(10),b=>chars[b%chars.length]).join('')}
// Username from full name + roll, made unique with a counter suffix if needed
async function makeUsername(name,roll){const base=String(name).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,'.').replace(/^\.+|\.+$/g,'')||'student';
 const rollPart=String(roll||'').toLowerCase().replace(/[^a-z0-9]+/g,'');
 let candidate=rollPart?base+'.'+rollPart:base,n=2;
 while((await dbGet('SELECT 1 FROM users WHERE username=?',[candidate])))candidate=(rollPart?base+'.'+rollPart:base)+'.'+(n++);
 return candidate}
// Clean start for the principal: only the principal admin account is seeded.
// No demo students/teachers/classes/fees/attendance/marks. Real school notices below stay.
// Legacy demo rows from earlier builds are purged once on startup so an already-seeded
// DB also comes up clean; real rows added by the principal are left untouched.
async function seed(){
 const demoUsers=(await dbAll("SELECT id,student_id,class_id FROM users WHERE username IN('teacher1','teacher2','student1','student2','student3','student4','student5','student6')",[]));
 if(demoUsers.length){
  const demoIds=demoUsers.map(u=>u.id);
  const demoStudentIds=[...new Set(demoUsers.map(u=>u.student_id).filter(Boolean)
   .concat((await dbAll("SELECT id FROM students WHERE user_id IN("+demoIds.join(',')+")",[])).map(r=>r.id)))];
  const demoClassIds=[...new Set((await dbAll("SELECT id FROM classes WHERE class_teacher_id IN("+demoIds.join(',')+")",[])).map(r=>r.id)
   .concat(demoUsers.map(u=>u.class_id).filter(Boolean)))];
   if(demoStudentIds.length){const q=demoStudentIds.join(',');
    await dbExec(`DELETE FROM fees WHERE student_id IN(${q});DELETE FROM attendance WHERE student_id IN(${q});
     DELETE FROM marks WHERE student_id IN(${q});DELETE FROM students WHERE id IN(${q})`)}
   const q=demoIds.join(',');
   await dbExec(`DELETE FROM access_requests WHERE teacher_id IN(${q});DELETE FROM documents WHERE uploaded_by IN(${q});
    UPDATE notices SET created_by=NULL WHERE created_by IN(${q});DELETE FROM users WHERE id IN(${q})`);
   // Remove the old demo classes only if nothing real uses them now
   for(const cid of demoClassIds){
    const used=(await dbGet(`SELECT (SELECT COUNT(*) FROM students WHERE class_id=?)+(SELECT COUNT(*) FROM users WHERE class_id=?)
     +(SELECT COUNT(*) FROM documents WHERE class_id=?)+(SELECT COUNT(*) FROM access_requests WHERE class_id=?) c`,[cid,cid,cid,cid])).c;
    if(!used)(await dbRun('DELETE FROM classes WHERE id=?',[cid]))}
 }
 if(!(await dbGet("SELECT 1 FROM users WHERE username='principal'",[])))
  (await dbRun('INSERT INTO users(username,password_hash,role,name,class_id,phone) VALUES(?,?,?,?,?,?)',['principal',hash('admin123'),'admin','Principal',null,'']));
}
// School notices (from school site) — inserted once by title, also on already-seeded DBs
const SCHOOL_NOTICES=[['Christmas Holiday','School will remain closed on 25/12/2026 for Christmas.'],
 ['Class 10 & 12 Pre-Board Exams','Class 10 and 12 pre-board examinations will be held from 2 January 2027 to 16 January 2027.'],
 ['Practical Exams','Practical examinations will be held from 11 January 2027 to 28 January 2027.'],
 ['Welcome','Welcome to S.S.S. Inter College, Daha, Bagpat (UP) digital portal. UDISE Code: 09084113734. Admission Helpline: 8865908022.']]
async function seedNotices(){
 // Seed once only (meta flag): after that the principal owns the list, so a
 // deleted seeded notice (e.g. Christmas) never comes back on restart/redeploy.
 if(!(await dbGet("SELECT 1 FROM meta WHERE key='notices_seeded'",[]))){
  for(const [t,b] of SCHOOL_NOTICES){
   if(!(await dbGet('SELECT 1 FROM notices WHERE title=?',[t])))
    await dbRun('INSERT INTO notices(title,body,audience) VALUES(?,?,?)',[t,b,'all'])}
  await dbRun("INSERT INTO meta(key,value) VALUES('notices_seeded','1')",[])}
// Rename school in the seeded Welcome notice on DBs created before the SSS-only naming
 await dbRun("UPDATE notices SET body=? WHERE title='Welcome' AND body LIKE '%digital portal%'",['Welcome to S.S.S. Inter College, Daha, Bagpat (UP) digital portal. UDISE Code: 09084113734. Admission Helpline: 8865908022.']);
}
// DB init (schema + seed) runs once; /api requests wait for it, so first hit on a cold
// serverless instance / fresh Neon DB creates tables + principal + notices automatically.
const ready=(async()=>{await initSchema();await seed();await seedNotices()})();
ready.catch(e=>logEvent('error','db_init_failed',{error:e.message}));
app.use('/api',(req,res,next)=>{ready.then(()=>next(),next)});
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
app.get(['/', '/index.html','/login','/contact','/admission'],async(req,res)=>page(req,res,'index.html'));
app.get('/robots.txt',async(req,res)=>res.type('text').set('Cache-Control','public,max-age=86400')
 .send('User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: '+origin(req)+'/sitemap.xml\n'));
app.get('/sitemap.xml',async(req,res)=>{const o=origin(req),today=new Date().toISOString().slice(0,10);
 const urls=[['/', '1.0'],['/login','0.8'],['/admission','0.8'],['/contact','0.6']];
 res.type('application/xml').set('Cache-Control','public,max-age=86400')
 .send('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
  +urls.map(([u,pr])=>`<url><loc>${o}${u}</loc><lastmod>${today}</lastmod><priority>${pr}</priority></url>`).join('\n')+'\n</urlset>\n')});
app.get('/logo.jpeg',async(req,res)=>{res.type('jpeg');res.set('Cache-Control','public,max-age=86400');res.send(Buffer.from(require('./logo-data'),'base64'))});
const jsonSmall=express.json({limit:'200kb'});
app.use((req,res,next)=>(req.method==='POST'&&['/api/documents','/api/admission-applications'].includes(req.path))?next():jsonSmall(req,res,next));
app.use(express.static(path.join(__dirname,'public'),{index:false,setHeaders:(res,file)=>{
 if(/\.(png|jpe?g|webp|avif|ico)$/.test(file))res.set('Cache-Control','public,max-age=604800');
 else if(/\.(json|js)$/.test(file))res.set('Cache-Control','public,max-age=86400');
 else res.set('Cache-Control','no-cache')}}));
const attempts=new Map();
// Idempotency for POSTs: a client retry/double-submit carrying the same
// Idempotency-Key (scoped to method+path+logged-in user, or IP when public)
// replays the first successful response instead of creating a duplicate
// student/notice/fee/application. Keys live in the DB so this also holds
// across serverless instances; completed keys expire after 24h, stuck
// in-progress keys after 2 minutes. Login/logout/password changes/events are
// excluded (session side effects / aggregates). Stored responses are redacted:
// temporary passwords and CSRF tokens are never written to the DB, so a replay
// of student/teacher creation returns id+username without the one-time password
// (principal can reset it from Accounts if the slip was lost).
const IDEMPOTENT_EXCLUDE=/^\/api\/(login|logout|change-password|events)$|\/reset-password$/;
function redactForStore(v){if(Array.isArray(v))return v.map(redactForStore);
 if(v&&typeof v==='object'){const o={};for(const[k,val]of Object.entries(v))
  if(k!=='temporary_password'&&k!=='csrf')o[k]=redactForStore(val);return o}return v}
app.use('/api',async(req,res,next)=>{
 const key=req.headers['idempotency-key'];
 if(req.method!=='POST'||!key||IDEMPOTENT_EXCLUDE.test(req.path))return next();
 if(!/^[A-Za-z0-9._-]{8,128}$/.test(key))return res.status(400).json({error:'Invalid Idempotency-Key'});
 try{
  const session=readSession(req);
  const scope=req.method+' '+req.path+' '+(session?'user:'+session.uid:'ip:'+req.ip);
  const keyHash=crypto.createHash('sha256').update(scope+'\n'+key).digest('hex');
  // documents/admission bodies are parsed later by their route parser, so for
  // those the hash covers the key+scope only (same-key retry still dedupes).
  const requestHash=crypto.createHash('sha256')
   .update(req.body?JSON.stringify(req.body):'').digest('hex');
  for(let attempt=0;attempt<2;attempt++){
   const existing=await dbGet('SELECT * FROM idempotency_keys WHERE key_hash=?',[keyHash]);
   if(existing){
    const age=Date.now()-Number(existing.created_at);
    if((existing.status&&age>864e5)||(!existing.status&&age>120000)){
     await dbRun('DELETE FROM idempotency_keys WHERE key_hash=?',[keyHash]);continue}
    if(existing.request_hash!==requestHash)
     return res.status(409).json({error:'Idempotency-Key already used with a different request'});
    if(!existing.status)return res.status(409).json({error:'Same request is already being processed, retry in a moment'});
    res.set('Idempotency-Replayed','true');
    return res.status(existing.status).json(JSON.parse(existing.response_json||'{}'))}
   try{await dbRun('INSERT INTO idempotency_keys(key_hash,request_hash,status,created_at) VALUES(?,?,0,?)',
     [keyHash,requestHash,Date.now()]);break}
   catch(e){if(attempt===1)throw e} // lost a concurrent insert race: re-read and replay/409
  }
  const origJson=res.json.bind(res);let settled=false;
  res.json=body=>{if(settled)return origJson(body);settled=true;
   const status=res.statusCode||200;
   const store=status>=200&&status<300
    ?dbRun('UPDATE idempotency_keys SET status=?,response_json=? WHERE key_hash=?',
      [status,JSON.stringify(redactForStore(body)),keyHash])
    :dbRun('DELETE FROM idempotency_keys WHERE key_hash=?',[keyHash]);
   store.catch(e=>logEvent('warn','idempotency_store_failed',{request_id:req.id,error:e.message}))
    .finally(()=>origJson(body));
   return res};
  res.on('finish',()=>{if(!settled)dbRun('DELETE FROM idempotency_keys WHERE key_hash=? AND status=0',[keyHash]).catch(()=>{})});
  next();
 }catch(e){next(e)}});
async function auth(req,res,next){const s=readSession(req);if(!s)return res.status(401).json({error:'Login required'});
 if(req.method!=='GET'&&req.headers['x-csrf-token']!==s.csrf)return res.status(403).json({error:'Invalid CSRF token'});
 req.user=(await dbGet('SELECT id,username,role,name,class_id,student_id,must_change_password,session_version FROM users WHERE id=? AND active=1',[s.uid]));
 if(!req.user||(req.user.session_version||0)!==s.sv)return res.status(401).json({error:'Session expired'});
 req.csrf=s.csrf;
 if(req.user.must_change_password&&!['/api/change-password','/api/logout','/api/me'].includes(req.path))
  return res.status(403).json({error:'Please change your temporary password first',must_change_password:true});
 next()}
const admin=(req,res,next)=>req.user.role==='admin'?next():res.status(403).json({error:'Principal only'});
// Bounded lists (pagination): ?limit=&offset=, clamped. Defaults are high enough
// that the existing UI (which expects a plain array) is unchanged for one school,
// but no list endpoint can return an unbounded result set any more.
function pageOf(req,def=500,max=2000){const lim=parseInt(req.query.limit,10),off=parseInt(req.query.offset,10);
 return{limit:Number.isFinite(lim)?Math.min(Math.max(lim,1),max):def,offset:Number.isFinite(off)?Math.max(off,0):0}}
const pageSlice=(req,rows,def,max)=>{const{limit,offset}=pageOf(req,def,max);return rows.slice(offset,offset+limit)};
async function canClass(u,cid){cid=+cid;if(u.role==='admin')return true;if(u.role==='teacher'){if(u.class_id===cid)return true;
 return !!(await dbGet("SELECT 1 FROM access_requests WHERE teacher_id=? AND class_id=? AND status='approved' AND expires_at>?",[u.id,cid,new Date().toISOString().replace('T',' ').slice(0,19)]))}return false}
async function studentGuard(req,res,next){const sid=+req.params.id;const st=(await dbGet('SELECT * FROM students WHERE id=?',[sid]));if(!st)return res.status(404).json({error:'Student not found'});
 if(req.user.role==='student'&&req.user.student_id!==sid)return res.status(403).json({error:'You can see only your own data'});
 if(req.user.role==='teacher'&&!(await canClass(req.user,st.class_id)))return res.status(403).json({error:'No access to this class'});
 req.student=st;next()}
app.post('/api/login',async(req,res)=>{const{username,password}=req.body||{};const key=req.ip+username;const a=attempts.get(key)||{n:0,t:Date.now()};
 if(a.n>=8&&Date.now()-a.t<900000)return res.status(429).json({error:'Too many attempts, try later'});
 const u=(await dbGet('SELECT * FROM users WHERE username=? AND active=1',[String(username||'')]));
 if(!u||!verify(String(password||''),u.password_hash)){attempts.set(key,{n:a.n+1,t:a.t});return res.status(401).json({error:'Wrong username or password'})}
 attempts.delete(key);const csrf=issueSession(res,u);
 res.json({user:{id:u.id,username:u.username,role:u.role,name:u.name,class_id:u.class_id,student_id:u.student_id,must_change_password:!!u.must_change_password},csrf})});
app.post('/api/logout',auth,async(req,res)=>{res.set('Set-Cookie','sid=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0');res.json({ok:true})});
app.post('/api/change-password',auth,async(req,res)=>{const{current_password,new_password,confirm_password}=req.body||{};
 const u=(await dbGet('SELECT * FROM users WHERE id=?',[req.user.id]));
 if(!current_password||!verify(String(current_password),u.password_hash))return res.status(401).json({error:'Current password is wrong'});
 const np=String(new_password||'');
 if(np.length<8)return res.status(400).json({error:'New password must be at least 8 characters'});
 if(!/[A-Za-z]/.test(np)||!/[0-9]/.test(np))return res.status(400).json({error:'New password must contain letters and numbers'});
 if(np===String(current_password))return res.status(400).json({error:'New password cannot be the same as current password'});
 if(confirm_password!==undefined&&np!==String(confirm_password))return res.status(400).json({error:'Passwords do not match'});
 (await dbRun('UPDATE users SET password_hash=?,must_change_password=0,session_version=COALESCE(session_version,0)+1 WHERE id=?',[hash(np),u.id]));
 const fresh=(await dbGet('SELECT * FROM users WHERE id=?',[u.id]));const csrf=issueSession(res,fresh); // other sessions invalidated by version bump
 res.json({ok:true,must_change_password:false,csrf})});
app.get('/api/me',auth,async(req,res)=>res.json({user:{...req.user,must_change_password:!!req.user.must_change_password},csrf:req.csrf}));
app.get('/api/dashboard',auth,async(req,res)=>{const u=req.user;let q='';
 if(u.role==='admin')return res.json({students:(await dbGet('SELECT COUNT(*) c FROM students',[])).c,teachers:(await dbGet("SELECT COUNT(*) c FROM users WHERE role='teacher'",[])).c,classes:(await dbGet('SELECT COUNT(*) c FROM classes',[])).c,feesDue:(await dbGet('SELECT COALESCE(SUM(amount-paid_amount),0) c FROM fees',[])).c,pendingRequests:(await dbGet("SELECT COUNT(*) c FROM access_requests WHERE status='pending'",[])).c,applications:(await dbGet('SELECT COUNT(*) c FROM admission_applications',[])).c});
 if(u.role==='teacher')return res.json({students:(await dbGet('SELECT COUNT(*) c FROM students WHERE class_id=?',[u.class_id])).c,myClass:(await dbGet('SELECT * FROM classes WHERE id=?',[u.class_id]))});
 const sid=u.student_id;res.json({attendance:(await dbGet("SELECT COUNT(*) total,SUM(CASE WHEN status='present' THEN 1 ELSE 0 END) present FROM attendance WHERE student_id=?",[sid])),feesDue:(await dbGet('SELECT COALESCE(SUM(amount-paid_amount),0) c FROM fees WHERE student_id=?',[sid])).c})});
app.get('/api/classes',auth,async(req,res)=>{let rows=(await dbAll('SELECT c.*,u.name teacher_name FROM classes c LEFT JOIN users u ON u.id=c.class_teacher_id ORDER BY c.id',[]));
 if(req.user.role==='teacher')rows=await Promise.all(rows.map(async r=>({...r,accessible:await canClass(req.user,r.id)})));res.json(rows)});
app.post('/api/classes',auth,admin,async(req,res)=>{const{name,section}=req.body;if(!name)return res.status(400).json({error:'Class name required'});res.json({id:(await dbRun('INSERT INTO classes(name,section) VALUES(?,?)',[name,section||''])).lastInsertRowid})});
// Principal only. Never delete a class that still has people/data attached —
// deleting it would orphan students, teacher logins, documents and access requests.
app.delete('/api/classes/:id',auth,admin,async(req,res)=>{
 const id=+req.params.id;
 const cls=await dbGet('SELECT * FROM classes WHERE id=?',[id]);
 if(!cls)return res.status(404).json({error:'Class not found'});
 const label='Class '+cls.name+(cls.section?'-'+cls.section:'');
 const students=(await dbGet('SELECT COUNT(*) c FROM students WHERE class_id=?',[id])).c;
 const teachers=(await dbGet("SELECT COUNT(*) c FROM users WHERE role='teacher' AND class_id=?",[id])).c;
 if(students||teachers||cls.class_teacher_id){
  const parts=[];
  if(students)parts.push(students+(students===1?' student':' students'));
  const teacherCount=Math.max(teachers,cls.class_teacher_id?1:0);
  if(teacherCount)parts.push(teacherCount+(teacherCount===1?' teacher':' teachers'));
  return res.status(409).json({error:'Cannot delete '+label+': '+parts.join(' and ')+' still in this class. Remove or move them first.',students,teachers:teacherCount})}
 const documents=(await dbGet('SELECT COUNT(*) c FROM documents WHERE class_id=?',[id])).c;
 const requests=(await dbGet('SELECT COUNT(*) c FROM access_requests WHERE class_id=?',[id])).c;
 if(documents||requests)return res.status(409).json({error:'Cannot delete '+label+': '+(documents?documents+' document(s) ':'')+(requests?requests+' access request(s)':'')+' still linked to this class. Delete them first.',documents,requests});
 await dbRun('DELETE FROM classes WHERE id=?',[id]);
 res.json({ok:true,deleted:{id:cls.id,name:cls.name,section:cls.section}})});
app.get('/api/students',auth,async(req,res)=>{const u=req.user;if(u.role==='student')return res.json((await dbAll('SELECT s.*,c.name class_name,c.section,u.username,u.must_change_password FROM students s JOIN classes c ON c.id=s.class_id LEFT JOIN users u ON u.id=s.user_id WHERE s.id=?',[u.student_id])));
 const cid=req.query.class_id;if(cid&&!(await canClass(u,cid)))return res.status(403).json({error:'No access to this class'});
 let rows=(await dbAll('SELECT s.*,c.name class_name,c.section,u.username,u.must_change_password FROM students s JOIN classes c ON c.id=s.class_id LEFT JOIN users u ON u.id=s.user_id ORDER BY s.class_id,s.roll_no',[]));
 if(u.role==='teacher'){const ok=await Promise.all(rows.map(r=>canClass(u,r.class_id)));rows=rows.filter((r,i)=>ok[i])}if(cid)rows=rows.filter(r=>r.class_id==cid);res.json(pageSlice(req,rows,2000,5000))});
app.post('/api/students',auth,admin,async(req,res)=>{const{name,roll_no,class_id,parent_name,phone}=req.body;if(!name||!class_id)return res.status(400).json({error:'Name and class required'});
 if(!(await dbGet('SELECT 1 FROM classes WHERE id=?',[class_id])))return res.status(400).json({error:'Class not found'});
 const sid=(await dbRun('INSERT INTO students(name,roll_no,class_id,parent_name,phone) VALUES(?,?,?,?,?)',[name,roll_no||'',class_id,parent_name||'',phone||''])).lastInsertRowid;
 const username=await makeUsername(name,roll_no),temporary_password=tempPassword();
 const uid=(await dbRun('INSERT INTO users(username,password_hash,role,name,class_id,student_id,phone,must_change_password) VALUES(?,?,?,?,?,?,?,1)',[username,hash(temporary_password),'student',name,class_id,sid,phone||''])).lastInsertRowid;
 (await dbRun('UPDATE students SET user_id=? WHERE id=?',[uid,sid]));
 // temporary_password is returned only here, once — principal prints/hands it to the student
 res.json({id:sid,username,temporary_password,must_change_password:true})});
// Principal can issue a fresh temporary password if the slip is lost (old password + sessions stop working)
app.post('/api/students/:id/reset-password',auth,admin,async(req,res)=>{
 const st=(await dbGet('SELECT * FROM students WHERE id=?',[+req.params.id]));
 if(!st||!st.user_id)return res.status(404).json({error:'Student login not found'});
 const temporary_password=tempPassword();
 (await dbRun('UPDATE users SET password_hash=?,must_change_password=1,session_version=COALESCE(session_version,0)+1 WHERE id=?',[hash(temporary_password),st.user_id]));
 const u=(await dbGet('SELECT username FROM users WHERE id=?',[st.user_id]));
 res.json({id:st.id,username:u.username,temporary_password,must_change_password:true})});
// Principal only. Deleting a student also deletes their login and their
// fees/attendance/marks, so nothing orphaned is left behind.
app.delete('/api/students/:id',auth,admin,async(req,res)=>{
 const st=await dbGet('SELECT * FROM students WHERE id=?',[+req.params.id]);
 if(!st)return res.status(404).json({error:'Student not found'});
 await dbRun('DELETE FROM fees WHERE student_id=?',[st.id]);
 await dbRun('DELETE FROM attendance WHERE student_id=?',[st.id]);
 await dbRun('DELETE FROM marks WHERE student_id=?',[st.id]);
 await dbRun('DELETE FROM users WHERE student_id=? OR id=?',[st.id,st.user_id||0]);
 await dbRun('DELETE FROM students WHERE id=?',[st.id]);
 res.json({ok:true,deleted:{id:st.id,name:st.name}})});
// Principal's master accounts list: every login in one place. Passwords are stored only as
// scrypt hashes, so the original password can never be shown — Reset issues a new temporary
// password (shown once) and forces a change at next login.
app.get('/api/accounts',auth,admin,async(req,res)=>{const{limit,offset}=pageOf(req,2000,5000);res.json((await dbAll(`SELECT u.id,u.username,u.name,u.role,u.class_id,u.student_id,
 COALESCE(NULLIF(u.phone,''),s.phone,'') phone,u.must_change_password,u.active,
 c.name class_name,c.section,s.roll_no FROM users u
 LEFT JOIN classes c ON c.id=u.class_id LEFT JOIN students s ON s.id=u.student_id
 ORDER BY CASE u.role WHEN 'admin' THEN 0 WHEN 'teacher' THEN 1 ELSE 2 END,c.name,c.section,u.name LIMIT ? OFFSET ?`,[limit,offset])))});
app.post('/api/accounts/:id/reset-password',auth,admin,async(req,res)=>{
 const u=(await dbGet('SELECT * FROM users WHERE id=?',[+req.params.id]));
 if(!u)return res.status(404).json({error:'Account not found'});
 if(u.role==='admin')return res.status(400).json({error:'Principal password cannot be reset from the accounts list'});
 const temporary_password=tempPassword();
 (await dbRun('UPDATE users SET password_hash=?,must_change_password=1,session_version=COALESCE(session_version,0)+1 WHERE id=?',[hash(temporary_password),u.id]));
 res.json({id:u.id,username:u.username,name:u.name,role:u.role,temporary_password,must_change_password:true})});
app.get('/api/teachers',auth,admin,async(req,res)=>{const{limit,offset}=pageOf(req,500,2000);res.json((await dbAll("SELECT u.id,u.username,u.name,u.class_id,u.phone,u.must_change_password,c.name class_name,c.section FROM users u LEFT JOIN classes c ON c.id=u.class_id WHERE u.role='teacher' ORDER BY u.name LIMIT ? OFFSET ?",[limit,offset])))});
app.post('/api/teachers',auth,admin,async(req,res)=>{const{name,class_id,phone}=req.body;if(!name)return res.status(400).json({error:'Name required'});
 const username=await makeUsername(name,'teacher'),temporary_password=tempPassword();
 const id=(await dbRun('INSERT INTO users(username,password_hash,role,name,class_id,phone,must_change_password) VALUES(?,?,?,?,?,?,1)',[username,hash(temporary_password),'teacher',name,class_id||null,phone||''])).lastInsertRowid;
 if(class_id)(await dbRun('UPDATE classes SET class_teacher_id=? WHERE id=?',[id,class_id]));
 res.json({id,username,temporary_password,must_change_password:true})});
app.post('/api/teachers/:id/reset-password',auth,admin,async(req,res)=>{
 const u=(await dbGet("SELECT * FROM users WHERE id=? AND role='teacher'",[+req.params.id]));
 if(!u)return res.status(404).json({error:'Teacher not found'});
 const temporary_password=tempPassword();
 (await dbRun('UPDATE users SET password_hash=?,must_change_password=1,session_version=COALESCE(session_version,0)+1 WHERE id=?',[hash(temporary_password),u.id]));
 res.json({id:u.id,username:u.username,temporary_password,must_change_password:true})});
// Principal only. Deleting a teacher deletes their login and access requests
// and unassigns them as class teacher; documents/notices they created stay,
// with the creator reference cleared.
app.delete('/api/teachers/:id',auth,admin,async(req,res)=>{
 const u=await dbGet("SELECT * FROM users WHERE id=? AND role='teacher'",[+req.params.id]);
 if(!u)return res.status(404).json({error:'Teacher not found'});
 await dbRun('UPDATE classes SET class_teacher_id=NULL WHERE class_teacher_id=?',[u.id]);
 await dbRun('DELETE FROM access_requests WHERE teacher_id=?',[u.id]);
 await dbRun('UPDATE documents SET uploaded_by=NULL WHERE uploaded_by=?',[u.id]);
 await dbRun('UPDATE notices SET created_by=NULL WHERE created_by=?',[u.id]);
 await dbRun('UPDATE attendance SET marked_by=NULL WHERE marked_by=?',[u.id]);
 await dbRun('DELETE FROM users WHERE id=?',[u.id]);
 res.json({ok:true,deleted:{id:u.id,name:u.name,username:u.username}})});
app.get('/api/students/:id/fees',auth,studentGuard,async(req,res)=>{const{limit,offset}=pageOf(req);res.json((await dbAll('SELECT * FROM fees WHERE student_id=? ORDER BY id DESC LIMIT ? OFFSET ?',[req.params.id,limit,offset])))});
app.post('/api/fees',auth,admin,async(req,res)=>{const{student_id,month,amount,paid_amount,due_date}=req.body;res.json({id:(await dbRun('INSERT INTO fees(student_id,month,amount,paid_amount,due_date) VALUES(?,?,?,?,?)',[student_id,month,amount,paid_amount||0,due_date||''])).lastInsertRowid})});
app.put('/api/fees/:id/pay',auth,admin,async(req,res)=>{(await dbRun('UPDATE fees SET paid_amount=? WHERE id=?',[req.body.paid_amount,req.params.id]));res.json({ok:true})});
app.delete('/api/fees/:id',auth,admin,async(req,res)=>{
 const f=await dbGet('SELECT * FROM fees WHERE id=?',[+req.params.id]);
 if(!f)return res.status(404).json({error:'Fee record not found'});
 await dbRun('DELETE FROM fees WHERE id=?',[f.id]);res.json({ok:true,deleted:{id:f.id}})});
app.get('/api/students/:id/attendance',auth,studentGuard,async(req,res)=>{const{limit,offset}=pageOf(req);res.json((await dbAll('SELECT * FROM attendance WHERE student_id=? ORDER BY date DESC LIMIT ? OFFSET ?',[req.params.id,limit,offset])))});
app.post('/api/attendance',auth,async(req,res)=>{if(req.user.role==='student')return res.status(403).json({error:'Not allowed'});const{date,records}=req.body;
 for(const r of records||[]){const st=(await dbGet('SELECT * FROM students WHERE id=?',[r.student_id]));if(!st||!(await canClass(req.user,st.class_id)))return res.status(403).json({error:'No access to a student class'});
  (await dbRun('INSERT INTO attendance(student_id,date,status,marked_by) VALUES(?,?,?,?) ON CONFLICT(student_id,date) DO UPDATE SET status=excluded.status',[r.student_id,date,r.status,req.user.id]))}res.json({ok:true})});
app.delete('/api/attendance/:id',auth,admin,async(req,res)=>{
 const a=await dbGet('SELECT * FROM attendance WHERE id=?',[+req.params.id]);
 if(!a)return res.status(404).json({error:'Attendance record not found'});
 await dbRun('DELETE FROM attendance WHERE id=?',[a.id]);res.json({ok:true,deleted:{id:a.id}})});
app.get('/api/students/:id/marks',auth,studentGuard,async(req,res)=>{const{limit,offset}=pageOf(req);res.json((await dbAll('SELECT * FROM marks WHERE student_id=? ORDER BY exam,subject LIMIT ? OFFSET ?',[req.params.id,limit,offset])))});
app.post('/api/marks',auth,async(req,res)=>{if(req.user.role==='student')return res.status(403).json({error:'Not allowed'});const{student_id,subject,exam,obtained,max_marks}=req.body;
 const st=(await dbGet('SELECT * FROM students WHERE id=?',[student_id]));if(!st||!(await canClass(req.user,st.class_id)))return res.status(403).json({error:'No access to this class'});
 res.json({id:(await dbRun('INSERT INTO marks(student_id,subject,exam,obtained,max_marks) VALUES(?,?,?,?,?)',[student_id,subject,exam,obtained,max_marks||100])).lastInsertRowid})});
app.get('/api/notices',auth,async(req,res)=>{const{limit,offset}=pageOf(req);res.json((await dbAll('SELECT * FROM notices ORDER BY id DESC LIMIT ? OFFSET ?',[limit,offset])))});
app.post('/api/notices',auth,async(req,res)=>{if(req.user.role==='student')return res.status(403).json({error:'Not allowed'});res.json({id:(await dbRun('INSERT INTO notices(title,body,audience,created_by) VALUES(?,?,?,?)',[req.body.title,req.body.body,req.body.audience||'all',req.user.id])).lastInsertRowid})});
app.delete('/api/marks/:id',auth,admin,async(req,res)=>{
 const m=await dbGet('SELECT * FROM marks WHERE id=?',[+req.params.id]);
 if(!m)return res.status(404).json({error:'Marks record not found'});
 await dbRun('DELETE FROM marks WHERE id=?',[m.id]);res.json({ok:true,deleted:{id:m.id}})});
// Principal only: teachers can post notices, only the principal can delete them
// (including the seeded Christmas/pre-board/practical notices).
app.delete('/api/notices/:id',auth,admin,async(req,res)=>{
 const n=await dbGet('SELECT * FROM notices WHERE id=?',[+req.params.id]);
 if(!n)return res.status(404).json({error:'Notice not found'});
 await dbRun('DELETE FROM notices WHERE id=?',[n.id]);res.json({ok:true,deleted:{id:n.id,title:n.title}})});
// Front-page Latest Notices: public, audience 'all' only, so deleting a notice
// in the dashboard also removes it from the landing page.
app.get('/api/public-notices',async(req,res)=>res.json((await dbAll("SELECT id,title,body,created_at FROM notices WHERE audience='all' ORDER BY id DESC LIMIT 5",[]))));
app.get('/api/access-requests',auth,async(req,res)=>{const{limit,offset}=pageOf(req);if(req.user.role==='admin')return res.json((await dbAll('SELECT r.*,u.name teacher_name,c.name class_name,c.section FROM access_requests r JOIN users u ON u.id=r.teacher_id JOIN classes c ON c.id=r.class_id ORDER BY r.id DESC LIMIT ? OFFSET ?',[limit,offset])));
 if(req.user.role==='teacher')return res.json((await dbAll('SELECT r.*,c.name class_name,c.section FROM access_requests r JOIN classes c ON c.id=r.class_id WHERE teacher_id=? ORDER BY r.id DESC LIMIT ? OFFSET ?',[req.user.id,limit,offset])));res.json([])});
app.post('/api/access-requests',auth,async(req,res)=>{if(req.user.role!=='teacher')return res.status(403).json({error:'Teacher only'});
 res.json({id:(await dbRun('INSERT INTO access_requests(teacher_id,class_id,reason) VALUES(?,?,?)',[req.user.id,req.body.class_id,req.body.reason||''])).lastInsertRowid})});
app.put('/api/access-requests/:id',auth,admin,async(req,res)=>{const{status,hours}=req.body;const exp=status==='approved'?new Date(Date.now()+(+hours||24)*36e5).toISOString().replace('T',' ').slice(0,19):null;
 (await dbRun('UPDATE access_requests SET status=?,expires_at=? WHERE id=?',[status,exp,req.params.id]));res.json({ok:true,expires_at:exp})});
// Contact form (item 10): stored in outbox; emailed via CONTACT_WEBHOOK_URL if configured, else principal reads /api/contact. No secrets in code.
const contactHits=new Map();
// Email webhook: 10s timeout + simple circuit breaker. After 3 straight failures
// the webhook is skipped for 5 minutes (messages stay safely 'queued' in the
// outbox) instead of every form submit waiting on a dead endpoint.
let hookFails=0,hookOpenUntil=0;
async function sendWebhook(payload){if(!process.env.CONTACT_WEBHOOK_URL||Date.now()<hookOpenUntil)return false;
 try{const r=await fetch(process.env.CONTACT_WEBHOOK_URL,{method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify(payload),signal:AbortSignal.timeout(10000)});
  if(r.ok){hookFails=0;return true}throw new Error('webhook '+r.status)}
 catch(e){if(++hookFails>=3)hookOpenUntil=Date.now()+300000;return false}}
app.post('/api/contact',async(req,res)=>{const{name,contact,message,website}=req.body||{};
 if(website)return res.json({ok:true}); // honeypot
 if(!name||!contact||!message||String(message).length>2000)return res.status(400).json({error:'Name, contact and message required'});
 const now=Date.now(),hits=(contactHits.get(req.ip)||[]).filter(t=>now-t<3600000);
 if(hits.length>=5)return res.status(429).json({error:'Too many messages, try later'});
 hits.push(now);contactHits.set(req.ip,hits);
 const id=(await dbRun('INSERT INTO contact_messages(name,contact,message) VALUES(?,?,?)',[String(name).slice(0,100),String(contact).slice(0,120),String(message)])).lastInsertRowid;
 let status='queued';
 if(process.env.CONTACT_WEBHOOK_URL){status=(await sendWebhook({to:CONTACT_EMAIL,subject:'SSS Inter College contact form',name,contact,message}))?'sent':'queued';
  (await dbRun('UPDATE contact_messages SET status=? WHERE id=?',[status,id]))}
 res.json({ok:true,id,status,mailto:CONTACT_EMAIL?'mailto:'+CONTACT_EMAIL+'?subject='+encodeURIComponent('SSS Inter College enquiry')+'&body='+encodeURIComponent(message):null})});
app.get('/api/contact',auth,admin,async(req,res)=>{const{limit,offset}=pageOf(req,100,500);res.json((await dbAll('SELECT * FROM contact_messages ORDER BY id DESC LIMIT ? OFFSET ?',[limit,offset])))});
app.delete('/api/contact/:id',auth,admin,async(req,res)=>{
 const c=await dbGet('SELECT * FROM contact_messages WHERE id=?',[+req.params.id]);
 if(!c)return res.status(404).json({error:'Message not found'});
 await dbRun('DELETE FROM contact_messages WHERE id=?',[c.id]);res.json({ok:true,deleted:{id:c.id}})});
// Admission application form: public submit -> stored for principal (Applications tab) +
// email notification to the school email via CONTACT_WEBHOOK_URL if configured.
// Without a webhook (or if it fails) email_status stays 'queued' — clearly an outbox,
// never claimed as emailed. Principal can still read every application in the tab.
const admissionHits=new Map();
// Admission identity docs: student photo + Aadhaar (number + card) are mandatory,
// PAN (number + card) is optional. Files and full Aadhaar/PAN numbers are stored
// AES-256-GCM encrypted (key derived from SESSION_SECRET, which must stay stable
// in Vercel env or old docs become unreadable); lists show masked numbers only and
// files are served only to the principal. Nothing sensitive goes in the email webhook.
const ADM_FILE_MAX=5*1024*1024;
const admKey=crypto.createHash('sha256').update(SESSION_SECRET+':admission-docs').digest();
function admEnc(buf){const iv=crypto.randomBytes(12);const c=crypto.createCipheriv('aes-256-gcm',admKey,iv);
 return Buffer.concat([iv,c.update(buf),c.final(),c.getAuthTag()]).toString('base64')}
function admDec(b64){const b=Buffer.from(b64,'base64');const d=crypto.createDecipheriv('aes-256-gcm',admKey,b.subarray(0,12));
 d.setAuthTag(b.subarray(b.length-16));return Buffer.concat([d.update(b.subarray(12,b.length-16)),d.final()])}
// Verhoeff checksum (Aadhaar's check digit)
const VH_D=[[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]];
const VH_P=[[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]];
function validAadhaar(n){if(!/^[2-9][0-9]{11}$/.test(n))return false;let c=0;
 const digits=n.split('').reverse().map(Number);
 for(let i=0;i<digits.length;i++)c=VH_D[c][VH_P[i%8][digits[i]]];return c===0}
function admFile(data,label,allowPdf){ // returns {buf,mime} or {error}
 if(!data)return{error:label+' is required'};
 let buf;try{buf=Buffer.from(String(data).replace(/^data:[^;]+;base64,/,''),'base64')}catch(e){return{error:label+': invalid file data'}}
 if(!buf.length)return{error:label+' is required'};
 if(buf.length>ADM_FILE_MAX)return{error:label+' is too large, max 5MB'};
 const mime=docMime(buf); // magic bytes, defined with Documents below (hoisted)
 if(!mime||(!allowPdf&&mime==='application/pdf'))
  return{error:label+': only '+(allowPdf?'PDF, JPG or PNG':'JPG or PNG photo')+' allowed'};
 return{buf,mime}}
app.post('/api/admission-applications',express.json({limit:'22mb'}),async(req,res)=>{
 const{student_name,class_applying,parent_name,phone,email,previous_school,message,website,
  photo_data,aadhaar_number,aadhaar_card_data,pan_number,pan_card_data}=req.body||{};
 if(website)return res.json({ok:true}); // honeypot: silently drop bots
 const clean=(v,n)=>String(v||'').trim().slice(0,n);
 const appData={student_name:clean(student_name,100),class_applying:clean(class_applying,40),
  parent_name:clean(parent_name,100),phone:clean(phone,20),email:clean(email,120),
  previous_school:clean(previous_school,150),message:clean(message,2000)};
 if(!appData.student_name||!appData.class_applying||!appData.parent_name||!appData.phone)
  return res.status(400).json({error:'Student name, class applying for, parent name and phone are required'});
 if(!/^[+()\-\s0-9]{10,20}$/.test(appData.phone)||appData.phone.replace(/\D/g,'').length<10||appData.phone.replace(/\D/g,'').length>15)
  return res.status(400).json({error:'Enter a valid phone number'});
 if(appData.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(appData.email))
  return res.status(400).json({error:'Enter a valid email address'});
 // Mandatory: student photo + Aadhaar number + Aadhaar card. Optional: PAN.
 const photo=admFile(photo_data,'Student photo',false);
 if(photo.error)return res.status(400).json({error:photo.error});
 const aadhaar=String(aadhaar_number||'').replace(/[\s-]/g,'');
 if(!validAadhaar(aadhaar))return res.status(400).json({error:'Enter a valid 12-digit Aadhaar number'});
 const aadhaarCard=admFile(aadhaar_card_data,'Aadhaar card',true);
 if(aadhaarCard.error)return res.status(400).json({error:aadhaarCard.error});
 const pan=String(pan_number||'').trim().toUpperCase();
 if(pan&&!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan))return res.status(400).json({error:'Enter a valid PAN number (e.g. ABCDE1234F) or leave it blank'});
 let panCard=null;
 if(pan_card_data){panCard=admFile(pan_card_data,'PAN card',true);
  if(panCard.error)return res.status(400).json({error:panCard.error})}
 const now=Date.now(),hits=(admissionHits.get(req.ip)||[]).filter(t=>now-t<3600000);
 if(hits.length>=5)return res.status(429).json({error:'Too many applications, try later'});
 hits.push(now);admissionHits.set(req.ip,hits);
 const aadhaar_masked='XXXX XXXX '+aadhaar.slice(-4);
 const pan_masked=pan?'******'+pan.slice(-4):'';
 const id=(await dbRun(`INSERT INTO admission_applications(student_name,class_applying,parent_name,phone,email,previous_school,message,
   photo_mime,photo_size,photo_data,aadhaar_number_enc,aadhaar_masked,aadhaar_mime,aadhaar_size,aadhaar_data,
   pan_number_enc,pan_masked,pan_mime,pan_size,pan_data)
  VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  [appData.student_name,appData.class_applying,appData.parent_name,appData.phone,appData.email,appData.previous_school,appData.message,
   photo.mime,photo.buf.length,admEnc(photo.buf),
   admEnc(Buffer.from(aadhaar)),aadhaar_masked,aadhaarCard.mime,aadhaarCard.buf.length,admEnc(aadhaarCard.buf),
   pan?admEnc(Buffer.from(pan)):null,pan_masked,panCard?panCard.mime:null,panCard?panCard.buf.length:null,panCard?admEnc(panCard.buf):null])).lastInsertRowid;
 let email_status='queued';
 if(process.env.CONTACT_WEBHOOK_URL){email_status=(await sendWebhook({to:CONTACT_EMAIL,subject:'New Admission Application — '+appData.student_name+' ('+appData.class_applying+')',
    type:'admission_application',application_id:id,...appData,aadhaar_masked,pan_masked:pan_masked||null,
    has_photo:true,has_aadhaar_card:true,has_pan_card:!!panCard,
    text:'New admission application\nStudent: '+appData.student_name+'\nClass applying for: '+appData.class_applying+
     '\nParent: '+appData.parent_name+'\nPhone: '+appData.phone+'\nEmail: '+(appData.email||'-')+
     '\nPrevious school: '+(appData.previous_school||'-')+'\nAadhaar: '+aadhaar_masked+(pan_masked?'\nPAN: '+pan_masked:'')+
     '\nPhoto/Aadhaar card'+(panCard?'/PAN card':'')+': uploaded, principal can view in Applications tab'+
     '\nMessage: '+(appData.message||'-')}))?'sent':'queued';
  (await dbRun('UPDATE admission_applications SET email_status=? WHERE id=?',[email_status,id]))}
 res.json({ok:true,id,email_status,email_to:CONTACT_EMAIL})});
// Principal list: masked numbers + file metadata only, never file data/full numbers
app.get('/api/admission-applications',auth,admin,async(req,res)=>{const{limit,offset}=pageOf(req,200,1000);res.json((await dbAll(
 `SELECT id,student_name,class_applying,parent_name,phone,email,previous_school,message,email_status,created_at,
  photo_mime,photo_size,aadhaar_masked,aadhaar_mime,aadhaar_size,pan_masked,pan_mime,pan_size
  FROM admission_applications ORDER BY id DESC LIMIT ? OFFSET ?`,[limit,offset])))});
// Principal only: view/download one uploaded photo/card (decrypted on the fly)
app.get('/api/admission-applications/:id/files/:kind',auth,admin,async(req,res)=>{
 const kinds={photo:['photo_data','photo_mime','student-photo'],aadhaar:['aadhaar_data','aadhaar_mime','aadhaar-card'],pan:['pan_data','pan_mime','pan-card']};
 const k=kinds[req.params.kind];if(!k)return res.status(404).json({error:'File not found'});
 const a=await dbGet('SELECT '+k[0]+' data,'+k[1]+' mime FROM admission_applications WHERE id=?',[+req.params.id]);
 if(!a||!a.data)return res.status(404).json({error:'File not found'});
 let buf;try{buf=admDec(a.data)}catch(e){return res.status(500).json({error:'File could not be read'})}
 const ext=a.mime==='application/pdf'?'pdf':a.mime==='image/png'?'png':'jpg';
 res.set({'Content-Type':a.mime,'Content-Length':buf.length,'Cache-Control':'private,no-store',
  'Content-Security-Policy':'sandbox',
  'Content-Disposition':(req.query.download?'attachment':'inline')+'; filename="'+k[2]+'-'+(+req.params.id)+'.'+ext+'"'});
 res.send(buf)});
app.delete('/api/admission-applications/:id',auth,admin,async(req,res)=>{
 const a=await dbGet('SELECT * FROM admission_applications WHERE id=?',[+req.params.id]);
 if(!a)return res.status(404).json({error:'Application not found'});
 await dbRun('DELETE FROM admission_applications WHERE id=?',[a.id]);
 res.json({ok:true,deleted:{id:a.id,student_name:a.student_name}})});
// Conversion tracking (item 7): anonymous daily aggregates only, sent by client only after analytics consent. No IP/UA/cookies stored.
const eventHits=new Map();
app.post('/api/events',async(req,res)=>{const{event,page:pg}=req.body||{};
 if(!/^[a-z_]{2,40}$/.test(event||''))return res.status(400).json({error:'Bad event'});
 const now=Date.now(),hits=(eventHits.get(req.ip)||[]).filter(t=>now-t<3600000);
 if(hits.length>=120)return res.status(429).json({error:'Too many events'});
 hits.push(now);eventHits.set(req.ip,hits);
 await dbRun('INSERT INTO conversion_events(event,page,day,count) VALUES(?,?,?,1) ON CONFLICT(event,page,day) DO UPDATE SET count=conversion_events.count+1',[event,String(pg||'/').slice(0,80),new Date().toISOString().slice(0,10)]);res.json({ok:true})});
app.get('/api/events',auth,admin,async(req,res)=>{const{limit,offset}=pageOf(req);res.json((await dbAll('SELECT * FROM conversion_events ORDER BY day DESC,event LIMIT ? OFFSET ?',[limit,offset])))});

// Documents (syllabus/datesheet/notice PDF or photo): stored base64 in DB so no filesystem needed.
// Stored in DB (Postgres when DATABASE_URL set, so uploads persist; SQLite fallback on Vercel /tmp is ephemeral).
const DOC_MAX=10*1024*1024;
function docMime(buf){ // magic bytes only, never trust claimed type/extension
 if(buf.length>4&&buf.subarray(0,5).toString('latin1')==='%PDF-')return'application/pdf';
 if(buf.length>3&&buf[0]===0xFF&&buf[1]===0xD8&&buf[2]===0xFF)return'image/jpeg';
 if(buf.length>8&&buf.subarray(0,8).equals(Buffer.from([0x89,0x50,0x4E,0x47,0x0D,0x0A,0x1A,0x0A])))return'image/png';
 return null}
async function docVisible(u,d){if(u.role==='admin')return true;if(d.class_id==null)return true; // school-wide
 if(u.role==='teacher')return await canClass(u,d.class_id);
 return u.class_id===d.class_id} // student/parent: own class only
app.post('/api/documents',express.json({limit:'14mb'}),auth,async(req,res)=>{
 const u=req.user;if(u.role==='student')return res.status(403).json({error:'Principal or teacher only'});
 const{title,category,class_id,filename,data_base64}=req.body||{};
 if(!title||!data_base64)return res.status(400).json({error:'Title and file required'});
 if(!['syllabus','datesheet','notice','other'].includes(category))return res.status(400).json({error:'Category must be syllabus, datesheet, notice or other'});
 let cid=(class_id===null||class_id===''||class_id===undefined)?null:+class_id;
 if(u.role==='teacher'){if(cid===null)cid=u.class_id;if(cid!==u.class_id)return res.status(403).json({error:'Teacher can upload only for own class'})}
 if(cid!==null&&!(await dbGet('SELECT 1 FROM classes WHERE id=?',[cid])))return res.status(400).json({error:'Class not found'});
 let buf;try{buf=Buffer.from(String(data_base64).replace(/^data:[^;]+;base64,/,''),'base64')}catch(e){return res.status(400).json({error:'Invalid file data'})}
 if(!buf.length)return res.status(400).json({error:'Empty file'});
 if(buf.length>DOC_MAX)return res.status(413).json({error:'File too large, max 10MB'});
 const mime=docMime(buf);if(!mime)return res.status(400).json({error:'Only PDF, JPG or PNG files allowed'});
 const ext=mime==='application/pdf'?'pdf':mime==='image/jpeg'?'jpg':'png';
 const safe=String(filename||title).replace(/[^\w.\- ]+/g,'_').slice(0,80).replace(/\.[^.]*$/,'')+'.'+ext;
 const id=(await dbRun('INSERT INTO documents(title,category,class_id,filename,mime,size,data_base64,uploaded_by) VALUES(?,?,?,?,?,?,?,?)',[String(title).slice(0,150),category,cid,safe,mime,buf.length,buf.toString('base64'),u.id])).lastInsertRowid;
 res.json({id,filename:safe,mime,size:buf.length})});
app.get('/api/documents',auth,async(req,res)=>{
 const rows=(await dbAll(`SELECT d.id,d.title,d.category,d.class_id,d.filename,d.mime,d.size,d.uploaded_by,d.created_at,
  c.name class_name,c.section,u.name uploader_name FROM documents d
  LEFT JOIN classes c ON c.id=d.class_id LEFT JOIN users u ON u.id=d.uploaded_by ORDER BY d.id DESC`,[]));
 const ok=await Promise.all(rows.map(d=>docVisible(req.user,d)));res.json(pageSlice(req,rows.filter((d,i)=>ok[i])))});
app.get('/api/documents/:id/download',auth,async(req,res)=>{
 const d=(await dbGet('SELECT * FROM documents WHERE id=?',[+req.params.id]));
 if(!d)return res.status(404).json({error:'Document not found'});
 if(!(await docVisible(req.user,d)))return res.status(403).json({error:'No access to this document'});
 res.set({'Content-Type':d.mime,'Content-Length':d.size,'Cache-Control':'private,no-store',
  'Content-Security-Policy':'sandbox',
  'Content-Disposition':(req.query.view?'inline':'attachment')+'; filename="'+d.filename.replace(/"/g,'')+'"'});
 res.send(Buffer.from(d.data_base64,'base64'))});
app.delete('/api/documents/:id',auth,async(req,res)=>{
 const d=(await dbGet('SELECT * FROM documents WHERE id=?',[+req.params.id]));
 if(!d)return res.status(404).json({error:'Document not found'});
 if(req.user.role!=='admin'&&d.uploaded_by!==req.user.id)return res.status(403).json({error:'Only principal or uploader can delete'});
 (await dbRun('DELETE FROM documents WHERE id=?',[d.id]));res.json({ok:true})});
app.use('/api',async(req,res)=>res.status(404).json({error:'Not found'}));
app.use('/api',(err,req,res,next)=>{logEvent('error','api_error',{request_id:req.id,method:req.method,route:routeName(req),error:err&&err.message});res.status(500).json({error:'Server error'})});
app.get('*',async(req,res)=>page(req,res,'404.html',404));
if(require.main===module)ready.then(()=>app.listen(PORT,()=>logEvent('info','server_started',{port:+PORT,database:USE_PG?'postgres':'sqlite'})))
 .catch(e=>{logEvent('error','db_init_failed',{error:e.message});process.exit(1)});
app.dbInfo={usePg:USE_PG};app.ready=ready;
app.metrics=()=>({samples:latencySamples.length,p95_ms:p95Latency()});
module.exports=app;
