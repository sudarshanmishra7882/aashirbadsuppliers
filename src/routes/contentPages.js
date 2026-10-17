const express=require('express');
const { getDb }=require('../db/db');
const { renderWithLayout }=require('../utils/render');
const router=express.Router();

const SLUGS=['privacy','terms','shipping','cancellation','returns','services','contact'];

async function renderContent(req,res,next,slug){
  try{
    const db=await getDb();
    const page=await db.get(`SELECT * FROM content_pages WHERE slug=?`,[slug]);
    if(!page){
      req.session.flash={type:'warning',msg:'That page is not available yet.'};
      return res.status(404).send('<h1>Page not found</h1><a href="/">Home</a>');
    }
    const active=slug==='services'?'services':(slug==='contact'?'contact':'policies');
    await renderWithLayout(res,'pages/content',{title:page.title, page, active},'layout');
  }catch(e){next(e);}
}

for(const slug of SLUGS){
  router.get('/'+slug,(req,res,next)=>renderContent(req,res,next,slug));
}
router.get('/about',(req,res)=>res.redirect('/services'));

module.exports=router;
