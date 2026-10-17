const express=require('express');
const { getDb }=require('../db/db');
const { enrichCart }=require('../services/cartService');
const { renderWithLayout }=require('../utils/render');
const { createOrder }=require('../services/orderService');
const { v4:uuidv4 }=require('uuid');
const { getAllSettings }=require('../services/settingsService');
const { validatePhone, escapeHtml }=require('../utils/helpers');
const router=express.Router();
router.post('/checkout', async(req,res,next)=>{
  try{
    const {name, phone, phone2, email, address, city, landmark, deliveryArea, paymentMethod, promoCode}=req.body;
    const errors=[];
    if(!name||name.trim().length<2) errors.push('Full name required');
    const phoneCheck=validatePhone(phone);
    if(!phoneCheck.ok) errors.push(phoneCheck.error);
    let phone2Val='';
    if(phone2 && String(phone2).trim()){
      const p2=validatePhone(phone2);
      if(!p2.ok) errors.push('Secondary phone: '+p2.error);
      else phone2Val=p2.value;
    }
    if(!address||address.trim().length<5) errors.push('Street address required');
    if(!city||city.trim().length<2) errors.push('City required');
    if(email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push('Invalid email');
    const db=await getDb();
    const area=await db.get(`SELECT * FROM delivery_areas WHERE id=?`,[deliveryArea]);
    if(!area) errors.push('Invalid delivery area');
    const pm=['cod','advance','online'].includes(paymentMethod)?paymentMethod:'cod';
    const settings=await getAllSettings();
    if(pm==='cod' && settings.cod_enabled!=='1') errors.push('COD disabled');
    const data=await enrichCart(req.session);
    if(!data.items.length) return res.redirect('/cart');
    if(errors.length){
      const deliveryAreas=await db.all(`SELECT * FROM delivery_areas WHERE is_active=1`);
      return await renderWithLayout(res,'pages/checkout',{title:'Checkout', items:data.items, subtotal:data.subtotal, deliveryAreas, settings, form:req.body, error: errors.join(', ')},'layout');
    }
    let promo=null, discount=0;
    if(promoCode){
      promo=await db.get(`SELECT * FROM promotions WHERE code=? AND is_active=1`,[promoCode.trim()]);
      if(promo){
        const now=new Date().toISOString();
        if(promo.starts_at && promo.starts_at>now) promo=null;
        else if(promo.ends_at && promo.ends_at<now) promo=null;
        else if(promo.max_uses && promo.used_count>=promo.max_uses) promo=null;
        else if(promo.min_order_value && data.subtotal < promo.min_order_value) promo=null;
        else{
          if(promo.discount_type==='percent') discount=data.subtotal*(promo.discount_value/100);
          else discount=promo.discount_value;
        }
      }
    }
    req.session.checkoutForm=req.body;
    req.session.checkout={
      customer:{name:name.trim(), phone:phoneCheck.value, phone2:phone2Val, email:email||'', address:address.trim(), city:city.trim(), landmark:landmark||''},
      deliveryAreaId: area.id, paymentMethod: pm, promoCode: promo?promo.code:null, discount, promoId: promo?promo.id:null
    };
    res.redirect('/checkout/review');
  }catch(e){ next(e); }
});
router.get('/checkout/review', async(req,res,next)=>{
  try{
    if(!req.session.checkout) return res.redirect('/checkout');
    const data=await enrichCart(req.session);
    if(!data.items.length) return res.redirect('/cart');
    const db=await getDb();
    const area=await db.get(`SELECT * FROM delivery_areas WHERE id=?`,[req.session.checkout.deliveryAreaId]);
    const promo= req.session.checkout.promoId ? await db.get(`SELECT * FROM promotions WHERE id=?`,[req.session.checkout.promoId]) : null;
    const deliveryFee=area?area.fee:0;
    const subtotal=data.subtotal;
    const discount=req.session.checkout.discount||0;
    const total=subtotal+deliveryFee-discount;
    if(!req.session.idempotencyKey) req.session.idempotencyKey=uuidv4();
    await renderWithLayout(res,'pages/checkout_review',{title:'Review Order', items:data.items, subtotal, deliveryArea:area, deliveryFee, discount, total, customer:req.session.checkout.customer, paymentMethod:req.session.checkout.paymentMethod, promo, idempotencyKey:req.session.idempotencyKey},'layout');
  }catch(e){ next(e); }
});
router.post('/checkout/confirm', async(req,res,next)=>{
  try{
    if(!req.session.checkout) return res.redirect('/checkout');
    const data=await enrichCart(req.session);
    if(!data.items.length) return res.redirect('/cart');
    const db=await getDb();
    const area=await db.get(`SELECT * FROM delivery_areas WHERE id=?`,[req.session.checkout.deliveryAreaId]);
    const deliveryFee=area?area.fee:0;
    const discount=req.session.checkout.discount||0;
    const idempotencyKey=req.body.idempotencyKey||req.session.idempotencyKey||uuidv4();
    const order=await createOrder({
      customer:req.session.checkout.customer,
      items:data.items.map(i=>({productId:i.product.id, qty:i.qty})),
      paymentMethod:req.session.checkout.paymentMethod, deliveryFee, discount, idempotencyKey
    });
    if(req.session.checkout.promoId){
      await db.run(`UPDATE promotions SET used_count=used_count+1 WHERE id=?`,[req.session.checkout.promoId]);
    }
    req.session.cart={items:[]};
    delete req.session.checkout;
    delete req.session.checkoutForm;
    delete req.session.idempotencyKey;
    await renderWithLayout(res,'pages/order_success',{title:'Order Success', order},'layout');
  }catch(e){
    if(e.status===400) return res.status(400).send(`<h1>Checkout error</h1><p>${escapeHtml(e.message)}</p><a href="/checkout">Back</a>`);
    next(e);
  }
});
module.exports=router;
