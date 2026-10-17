function slugify(text){
  return text.toLowerCase().trim().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,80);
}
function genOrderRef(){
  const d=new Date();
  const y=d.getFullYear().toString().slice(2);
  const m=(d.getMonth()+1).toString().padStart(2,'0');
  const day=d.getDate().toString().padStart(2,'0');
  const rand=Math.random().toString(36).toUpperCase().slice(2,6);
  return `AS-${y}${m}${day}-${rand}`;
}
function sanitizePhone(p){
  return (p||'').replace(/\D/g,'').slice(-15);
}
// Keep an optional leading "+" and strip every other non-digit.
function normalizePhone(p){
  const s=String(p==null?'':p).trim();
  const plus=s.startsWith('+');
  const digits=s.replace(/\D/g,'').slice(0,15);
  return (plus?'+':'')+digits;
}
// Validate a phone number, accepting Nepali local / +977 / 977 formats and
// general international "+" numbers. Returns {ok, value, error}.
function validatePhone(raw){
  const s=String(raw==null?'':raw).trim();
  if(!s) return {ok:false, value:null, error:'Phone number is required.'};
  if(/[a-zA-Z]/.test(s)) return {ok:false, value:null, error:'Phone number can only contain digits, spaces, +, - or parentheses.'};
  const digits=s.replace(/\D/g,'');
  if(digits.length<7) return {ok:false, value:null, error:'Phone number is too short. Enter a valid contact number.'};
  if(digits.length>15) return {ok:false, value:null, error:'Phone number is too long.'};
  if(s.startsWith('00')) return {ok:true, value:'+'+digits.slice(2), error:null}; // international 00 prefix
  if(s.startsWith('+') && !digits.startsWith('977')) return {ok:true, value:'+'+digits, error:null}; // other country code
  let local=digits.startsWith('977')?digits.slice(3):digits; // strip Nepali country code
  if(local.startsWith('0')) local=local.slice(1);            // strip trunk 0
  if(/^9[6-9]\d{8}$/.test(local)) return {ok:true, value:'+977'+local, error:null}; // mobile 98/97/96/99
  if(/^\d{7,10}$/.test(local)) return {ok:true, value:'+977'+local, error:null};    // landline / general local
  return {ok:false, value:null, error:'Please enter a valid Nepali number, e.g. 98XXXXXXXX or +977 98XXXXXXXX.'};
}
// Compare two phone numbers by their last 10 digits so "+977 98..." and "98..." match.
function phonesMatch(a,b){
  const da=String(a||'').replace(/\D/g,'');
  const db=String(b||'').replace(/\D/g,'');
  if(!da||!db) return false;
  return da.slice(-10)===db.slice(-10);
}
function calcTieredPrice(basePrice, tiers, qty){
  if(!tiers || !tiers.length) return basePrice;
  let price=basePrice;
  // tiers sorted asc min_qty
  tiers.sort((a,b)=>a.min_qty-b.min_qty);
  for(const t of tiers){
    if(qty >= t.min_qty) price=t.price;
  }
  return price;
}
function formatNPR(n){
  return '₨ ' + Number(n).toFixed(2);
}
function escapeHtml(v){
  return String(v == null ? '' : v)
    .replace(/&/g,'&amp;')
    .replace(/</g,'&lt;')
    .replace(/>/g,'&gt;')
    .replace(/"/g,'&quot;')
    .replace(/'/g,'&#39;');
}
module.exports={slugify, genOrderRef, sanitizePhone, normalizePhone, validatePhone, phonesMatch, calcTieredPrice, formatNPR, escapeHtml};
