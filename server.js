require('dotenv').config();
const express=require('express');
const helmet=require('helmet');
const session=require('express-session');
const cookieParser=require('cookie-parser');
const path=require('path');

const app=express();
const PORT=process.env.PORT||3000;
const IS_PROD=process.env.NODE_ENV==='production';

app.use(helmet({contentSecurityPolicy:false}));
app.use(express.urlencoded({extended:true}));
app.use(express.json());
app.use(cookieParser());

// Correct client IP / protocol when deployed behind a reverse proxy (nginx,
// caddy, a load balancer). Only enable this when the proxy is actually trusted,
// otherwise clients could spoof X-Forwarded-For. Set TRUST_PROXY=1 (or a
// trusted subnet like 127.0.0.1 / loopback) in production.
if(process.env.TRUST_PROXY && process.env.TRUST_PROXY!=='false' && process.env.TRUST_PROXY!=='0'){
  const v=process.env.TRUST_PROXY;
  app.set('trust proxy', v==='true' ? true : (/^\d+$/.test(v) ? parseInt(v,10) : v));
} else if(IS_PROD){
  console.warn('[security] TRUST_PROXY is not set. If you run behind a reverse proxy, set TRUST_PROXY so secure cookies and rate limiting see the real client IP.');
}

let sessionSecret;
try{
  sessionSecret=require('./src/utils/security').resolveSessionSecret(process.env.SESSION_SECRET, IS_PROD);
}catch(e){
  console.error('[security] '+e.message);
  process.exit(1);
}
if(sessionSecret.generated){
  // Expose the generated secret to other helpers (reset-token HMAC) in
  // development only; production always uses the operator-provided secret.
  process.env.SESSION_SECRET=sessionSecret.secret;
}

const sessionOptions={
  secret:sessionSecret.secret,
  resave:false,
  saveUninitialized:false,
  proxy:true,
  cookie:{
    httpOnly:true,
    secure: IS_PROD || process.env.FORCE_SECURE_COOKIE==='1',
    sameSite: process.env.SESSION_SAMESITE||'lax',
    maxAge: 7*24*60*60*1000
  }
};

// Serverless (Vercel) runs many short-lived instances, so the default in-memory
// session store loses the CSRF token and admin login between requests. When a
// Postgres database is configured, persist sessions there instead. Local/dev
// (SQLite) keeps the default in-memory store.
if(require('./src/db/db').isPostgres()){
  try{
    const pg=require('pg');
    const PgStore=require('connect-pg-simple')(session);
    const pool=new pg.Pool({
      connectionString: process.env.DATABASE_URL,
      ssl:{rejectUnauthorized:false},
      max: 2,
      idleTimeoutMillis: 30000,
    });
    pool.on('error', (e)=>console.error('[session] pg pool error:', e.message));
    sessionOptions.store=new PgStore({ pool, tableName:'user_sessions', createTableIfMissing:true });
    console.log('[session] using PostgreSQL session store');
  }catch(e){
    console.error('[session] failed to configure PostgreSQL session store, falling back to in-memory:', e.message);
  }
}

app.use(session(sessionOptions));

// static (assets live under public/ so Vercel's CDN serves them)
app.use('/images', express.static(path.join(__dirname,'public','images')));
app.use('/styles', express.static(path.join(__dirname,'public','styles')));
app.use('/scripts', express.static(path.join(__dirname,'public','scripts')));
app.use('/uploads', express.static(path.join(__dirname,'uploads'), {
  setHeaders:(res)=>{
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; sandbox");
  }
}));
app.use('/js', express.static(path.join(__dirname,'public/js')));
app.use(express.static(path.join(__dirname,'public')));

app.set('view engine','ejs');
app.set('views', path.join(__dirname,'views'));

// per-request DB context (transaction ownership) — must precede routes
app.use(require('./src/db/db').dbMiddleware);

// Multipart upload bodies must be parsed before the CSRF check so the hidden
// `_csrf` field is readable. Only the upload routes are pre-parsed; every other
// path keeps the strict, body-less default.
app.use('/dashboard-admin/products', require('./src/middleware/upload').preparseMultipart);

// CSRF protection for all state-changing requests
app.use(require('./src/middleware/csrf').csrfProtection);

// cart count + flash + admin hydration
app.use(async(req,res,next)=>{
  res.locals.cartCount=req.session?.cart?.items?.reduce((s,i)=>s+(i.qty||0),0)||0;
  res.locals.flash=req.session.flash||null;
  delete req.session.flash;
  if(req.session && req.session.adminId){
    try{
      const {getDb}=require('./src/db/db');
      const db=await getDb();
      const a=await db.get('SELECT id,username,email FROM admins WHERE id=?',[req.session.adminId]);
      res.locals.admin=a||{username:'Admin'};
    }catch(_){ res.locals.admin={username:'Admin'}; }
  } else {
    res.locals.admin=null;
  }
  next();
});
function setFlash(req,type,msg){ req.session.flash={type,msg}; }

// routes
const publicRoutes=require('./src/routes/public');
const cartRoutes=require('./src/routes/cart');
const checkoutRoutes=require('./src/routes/checkout');
const contentRoutes=require('./src/routes/contentPages');
const trackRoutes=require('./src/routes/track');
const adminAuthRoutes=require('./src/routes/adminAuth');
const adminRoutes=require('./src/routes/adminMain');

app.use(publicRoutes);
app.use(cartRoutes);
app.use(checkoutRoutes);
app.use(contentRoutes);
app.use(trackRoutes);
app.use('/dashboard-admin', adminAuthRoutes);
app.use('/dashboard-admin', adminRoutes);

// error handler
app.use((err,req,res,next)=>{
  console.error(err);
  const status=err.status||500;
  if(req.path.startsWith('/api')) return res.status(status).json({error: err.message||'Server error'});
  res.status(status).send(`<h1>Error ${status}</h1><p>${err.message}</p><a href="/">Home</a>`);
});

// start after migrate + seed + bootstrap
async function start(){
  const {migrate}=require('./src/db/migrate');
  await migrate();
  const {bootstrap}=require('./src/db/bootstrap-admin');
  await bootstrap();
  // seed if empty
  const {getDb}=require('./src/db/db');
  const db=await getDb();
  const cnt=(await db.get(`SELECT COUNT(*) as c FROM products`)).c;
  if(cnt===0){
    const {seed}=require('./src/db/seed');
    await seed();
  }
  app.listen(PORT, ()=>console.log(`Aashirbad Suppliers running on http://localhost:${PORT}`));
}
if(require.main===module) start();
// Export the Express app itself so Vercel's Express preset recognizes `server.js`
// as the deployment entry point. `app`/`setFlash` remain attached for local tooling.
module.exports=app;
module.exports.app=app;
module.exports.setFlash=setFlash;
