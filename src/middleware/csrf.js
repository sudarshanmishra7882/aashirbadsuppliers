const crypto=require('crypto');

// Session-based CSRF protection. A random token is stored in the session and
// must be echoed back on every state-changing request (form field `_csrf` or
// header `x-csrf-token`). Tokens are issued on GET requests automatically.
function csrfProtection(req,res,next){
  if(!req.session){
    return res.status(500).send('Session unavailable');
  }
  if(!req.session.csrfToken){
    req.session.csrfToken=crypto.randomBytes(32).toString('hex');
  }
  res.locals.csrfToken=req.session.csrfToken;

  const method=(req.method||'GET').toUpperCase();
  if(method==='GET'||method==='HEAD'||method==='OPTIONS'){
    return next();
  }
  const sent=(req.body && req.body._csrf) || req.get('x-csrf-token') || req.get('x-xsrf-token') || '';
  let valid=false;
  try{
    valid=sent.length===req.session.csrfToken.length &&
      crypto.timingSafeEqual(Buffer.from(sent),Buffer.from(req.session.csrfToken));
  }catch(_){ valid=false; }
  if(valid) return next();

  if(req.path.startsWith('/api/')) return res.status(403).json({error:'Invalid or missing security token. Please reload the page and try again.'});
  return res.status(403).send('<h1>Security check failed</h1><p>Your form session expired or the security token was missing. Please go back, reload the page and try again.</p><p><a href="/">Home</a></p>');
}

module.exports={csrfProtection};
