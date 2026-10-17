const express=require('express');
const { getDb }=require('../db/db');
const { listProducts, getProductBySlug, listCategories }=require('../services/productService');
const { enrichCart }=require('../services/cartService');
const { getAllSettings }=require('../services/settingsService');
const { renderWithLayout }=require('../utils/render');
const { renderHome }=require('../utils/homePage');
const { createOrder, getOrderByRef, customerCancel }=require('../services/orderService');
const { v4:uuidv4 }=require('uuid');
const router=express.Router();

router.get('/', async(req,res,next)=>{
  try{
    const db=await getDb();
    const settings=await getAllSettings();
    const products=await db.all(`SELECT p.*, c.name as category_name FROM products p LEFT JOIN categories c ON c.id=p.category_id WHERE p.is_active=1 AND p.is_archived=0 AND p.is_hidden=0 ORDER BY p.is_featured DESC, p.created_at DESC LIMIT 8`);
    const banner=await db.get(`SELECT body FROM content_pages WHERE slug='home-banner'`);
    const data=await enrichCart(req.session).catch(()=>({items:[]}));
    const cartCount=(data.items||[]).reduce((s,i)=>s+(i.qty||0),0);
    const html=await renderHome({products, cartCount, bannerHtml: banner&&banner.body?banner.body:'', symbol: settings.currency_symbol||'\u20A8', csrfToken: (req.session&&req.session.csrfToken)||'', active:'home'});
    res.send(html);
  }catch(e){ next(e); }
});

router.get('/shop', async(req,res,next)=>{
  try{
    const q=(req.query.q||'').trim();
    const category=(req.query.category||'').trim();
    const sort=req.query.sort||'created_at';
    const order=req.query.order||'DESC';
    const page=parseInt(req.query.page,10)||1;
    const result=await listProducts({q: q||undefined, category: category||undefined, sort, order, page, limit:12});
    const categories=await listCategories();
    await renderWithLayout(res,'pages/shop',{title:'Products | Aashirbad Suppliers', q, activeCat:category, sort, order, page, total: result.total, totalPages: result.totalPages, rows: result.rows, categories},'layout');
  }catch(e){ next(e); }
});

router.get('/product/:slug', async(req,res,next)=>{
  try{
    const p=await getProductBySlug(req.params.slug);
    if(!p) return res.status(404).send('<h1>Product not found</h1><a href="/shop">Back</a>');
    await renderWithLayout(res,'pages/product',{title: p.name+' | Aashirbad', product:p},'layout');
  }catch(e){ next(e); }
});

router.get('/cart', async(req,res,next)=>{
  try{
    const data=await enrichCart(req.session);
    await renderWithLayout(res,'pages/cart',{title:'Cart | Aashirbad', items:data.items, subtotal:data.subtotal},'layout');
  }catch(e){ next(e); }
});

router.get('/checkout', async(req,res,next)=>{
  try{
    const data=await enrichCart(req.session);
    if(!data.items.length) return res.redirect('/cart');
    const db=await getDb();
    const deliveryAreas=await db.all(`SELECT * FROM delivery_areas WHERE is_active=1`);
    const settings=await getAllSettings();
    const form=req.session.checkoutForm||{};
    await renderWithLayout(res,'pages/checkout',{title:'Checkout | Aashirbad', items:data.items, subtotal:data.subtotal, deliveryAreas, settings, form, error:null},'layout');
  }catch(e){ next(e); }
});
// Legacy static page links -> live routes
const LEGACY_PAGES={
  'shop.html':'/shop', 'cart.html':'/cart', 'our-services.html':'/services',
  'privacy.html':'/privacy', 'page.html':'/shop',
  'baby-product-1.html':'/shop?category=baby-products',
  'baby-diaper-3.html':'/shop?category=baby-diapers',
  'adult-diaper-4.html':'/shop?category=adult-diapers',
  'wipes-5.html':'/shop?category=wipes',
  'dettol-products-6.html':'/shop?category=dettol-hygiene',
  'baby-formula-milk-7.html':'/shop?category=baby-formula-milk',
  'himalaya-products-8.html':'/shop?category=himalaya',
  'others-2.html':'/shop?category=others'
};
router.get('/pages/:file',(req,res)=>{
  const target=LEGACY_PAGES[String(req.params.file).toLowerCase()]||'/shop';
  res.redirect(301, target);
});

module.exports=router;