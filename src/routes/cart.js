const express=require('express');
const { addToCart, removeFromCart, updateQty, cartCount }=require('../services/cartService');
const router=express.Router();

// JSON for JS/fetch clients; redirect back for plain HTML form posts (no-JS fallback).
function wantsJson(req){
  const accept=req.headers.accept||'';
  if(req.headers['x-requested-with']==='fetch') return true;
  if(accept.includes('application/json')) return true;
  if(accept.includes('text/html')) return false;
  return true;
}
function backUrl(req, fallback){
  const ref=req.get('Referer');
  if(ref){
    try{
      const u=new URL(ref);
      if(u.host===req.get('host')) return u.pathname+(u.search||'');
    }catch(_){ /* ignore */ }
  }
  return fallback;
}
function respond(req,res,{count, ok=true, error=null, message=null, fallback='/cart'}){
  if(wantsJson(req)) return res.status(ok?200:400).json({ok, count, error});
  if(message) req.session.flash={type: ok?'success':'danger', msg: message};
  return res.redirect(backUrl(req, fallback));
}

router.post('/api/cart/add', async(req,res)=>{
  try{
    const pid=parseInt(req.body.productId,10);
    const qty=parseInt(req.body.qty,10)||1;
    await addToCart(req.session, pid, qty);
    const count=await cartCount(req.session);
    respond(req,res,{count, message:'Added to cart.'});
  }catch(e){
    respond(req,res,{ok:false, count:0, error:e.message, message:e.message, fallback:'/cart'});
  }
});

router.post('/api/cart/remove', async(req,res)=>{
  try{
    const pid=parseInt(req.body.productId,10);
    removeFromCart(req.session, pid);
    const count=await cartCount(req.session);
    respond(req,res,{count, message:'Item removed.', fallback:'/cart'});
  }catch(e){
    respond(req,res,{ok:false, count:0, error:e.message, message:e.message, fallback:'/cart'});
  }
});

router.post('/api/cart/update', async(req,res)=>{
  try{
    const pid=parseInt(req.body.productId,10);
    const qty=parseInt(req.body.qty,10);
    await updateQty(req.session, pid, qty);
    const count=await cartCount(req.session);
    respond(req,res,{count, message:'Cart updated.', fallback:'/cart'});
  }catch(e){
    respond(req,res,{ok:false, count:0, error:e.message, message:e.message, fallback:'/cart'});
  }
});

// legacy form endpoints
router.post('/cart/add', async(req,res)=>{
  try{ await addToCart(req.session, parseInt(req.body.productId,10), parseInt(req.body.qty,10)||1); req.session.flash={type:'success',msg:'Added to cart.'}; }
  catch(e){ req.session.flash={type:'danger',msg:e.message}; }
  res.redirect(backUrl(req,'/cart'));
});

module.exports=router;
