const express=require('express');
const { renderWithLayout }=require('../utils/render');
const { getOrderByRef, customerCancel }=require('../services/orderService');
const { phonesMatch }=require('../utils/helpers');
const { getDb }=require('../db/db');
const router=express.Router();
router.get('/track', async(req,res,next)=>{
  try{
    const ref=(req.query.ref||'').trim();
    const phone=(req.query.phone||'').trim();
    let order=null, error=null;
    if(ref||phone){
      if(!ref||!phone) error='Both order reference and phone are required';
      else{
        const db=await getDb();
        const o=await db.get(`SELECT * FROM orders WHERE order_ref=?`,[ref]);
        if(!o) error='Order not found';
        else if(!phonesMatch(o.customer_phone, phone)) error='The phone number does not match this order. Please check and try again.';
        else order=await getOrderByRef(ref);
      }
    }
    await renderWithLayout(res,'pages/track',{title:'Track Order', ref, phone, order, error},'layout');
  }catch(e){ next(e); }
});
router.post('/track/cancel', async(req,res,next)=>{
  try{
    const {ref, phone, reason}=req.body;
    try{
      await customerCancel(ref, phone, reason);
      res.redirect(`/track?ref=${encodeURIComponent(ref)}&phone=${encodeURIComponent(phone)}`);
    }catch(err){
      await renderWithLayout(res,'pages/track',{title:'Track Order', ref, phone, order: await getOrderByRef(ref).catch(()=>null), error: err.message},'layout');
    }
  }catch(e){ next(e); }
});
module.exports=router;
