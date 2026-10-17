const express=require('express');
const path=require('path');
const {getDb}=require('../db/db');
const {renderAdmin}=require('../utils/render');
const {requireAdmin}=require('../middleware/auth');
const {uploadedFile}=require('../middleware/upload');
const {slugify}=require('../utils/helpers');
const {saveImage}=require('../utils/storage');
const {updateOrderStatus}=require('../services/orderService');
const router=express.Router();
router.use(requireAdmin);

const SETTING_KEYS=[
  'store_name','store_tagline','store_phone','store_email','store_address',
  'contact_phone','contact_email','facebook_url','whatsapp_number',
  'currency','currency_symbol','default_delivery_fee','free_delivery_above',
  'cod_enabled','cod_full_enabled','cod_advance_required','cod_advance_percent','cod_min_order',
  'inventory_decrement','cancellation_window_hours','low_stock_threshold',
  'payment_instructions','order_note','cancellation_policy'
];

function ipOf(req){return (req.headers['x-forwarded-for']||req.ip||'').slice(0,45);}
function flash(req,type,msg){ req.session.flash={type,msg}; }
function intOr(v,dflt=null){ const n=parseInt(v,10); return Number.isFinite(n)?n:dflt; }
function numOr(v,dflt=0){ const n=parseFloat(v); return Number.isFinite(n)?n:dflt; }
function bool(v){ return (v==='1'||v==='true'||v==='on'||v===1||v===true)?1:0; }
// Parse + validate the bulk/wholesale tiers sent by the product form. The form
// submits a JSON array of {min_qty, price}. Returns {tiers, error}.
function parseTiersInput(raw){
  if(raw==null||String(raw).trim()==='') return {tiers:[], error:null};
  let arr;
  try{ arr=JSON.parse(raw); }catch(_){ return {tiers:[], error:'Bulk pricing could not be read. Please re-enter the quantity and price tiers.'}; }
  if(!Array.isArray(arr)) return {tiers:[], error:'Bulk pricing could not be read. Please re-enter the quantity and price tiers.'};
  const out=[], seen=new Set();
  for(const t of arr){
    if(t==null||String(t).trim()==='') continue;
    const q=intOr(t.min_qty,0), p=numOr(t.price,0);
    if(!(q>=1)) return {tiers:[], error:'Minimum quantity must be a whole number of 1 or more.'};
    if(!(p>0)) return {tiers:[], error:'Price per unit must be a number greater than 0.'};
    if(seen.has(q)) return {tiers:[], error:'Duplicate minimum quantity '+q+'. Each tier needs a unique quantity.'};
    seen.add(q); out.push({min_qty:q, price:p});
  }
  out.sort((a,b)=>a.min_qty-b.min_qty);
  return {tiers:out, error:null};
}

async function audit(db,req,action,entity,entityId,details){
  await db.run('INSERT INTO audit_logs(admin_id,action,entity,entity_id,details,ip) VALUES(?,?,?,?,?,?)',
    [req.session.adminId,action,entity,entityId==null?null:String(entityId),details||null,ipOf(req)]);
}

// ---------------------------------------------------------------- dashboard
router.get('/',async(req,res,next)=>{
  try{
    const db=await getDb();
    const stats={
      total: (await db.get('SELECT COUNT(*) v FROM orders')).v,
      pending: (await db.get("SELECT COUNT(*) v FROM orders WHERE status='pending'")).v,
      confirmed: (await db.get("SELECT COUNT(*) v FROM orders WHERE status='confirmed'")).v,
      processing: (await db.get("SELECT COUNT(*) v FROM orders WHERE status='processing'")).v,
      shipped: (await db.get("SELECT COUNT(*) v FROM orders WHERE status='shipped'")).v,
      delivered: (await db.get("SELECT COUNT(*) v FROM orders WHERE status='delivered'")).v,
      cancelled: (await db.get("SELECT COUNT(*) v FROM orders WHERE status='cancelled'")).v,
      revenue: (await db.get("SELECT COALESCE(SUM(total),0) v FROM orders WHERE status NOT IN ('cancelled')")).v,
      paid: (await db.get('SELECT COALESCE(SUM(amount_paid),0) v FROM orders')).v,
      outstanding: (await db.get("SELECT COALESCE(SUM(total-amount_paid),0) v FROM orders WHERE status NOT IN ('cancelled') AND payment_status!='paid'")).v,
      products: (await db.get('SELECT COUNT(*) v FROM products')).v,
      activeProducts: (await db.get('SELECT COUNT(*) v FROM products WHERE is_active=1')).v,
      lowStock: (await db.get('SELECT COUNT(*) v FROM products WHERE is_active=1 AND stock IS NOT NULL AND low_stock_threshold IS NOT NULL AND stock <= low_stock_threshold')).v
    };
    const lowStockProducts=await db.all('SELECT id,name,stock,low_stock_threshold FROM products WHERE is_active=1 AND stock IS NOT NULL AND low_stock_threshold IS NOT NULL AND stock <= low_stock_threshold ORDER BY stock ASC LIMIT 10');
    const recentOrders=await db.all('SELECT * FROM orders ORDER BY created_at DESC LIMIT 8');
    const recentLogs=await db.all('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 10');
    await renderAdmin(res,'dashboard',{title:'Dashboard',stats,recentOrders,recentLogs,lowStockProducts},'dashboard');
  }catch(e){next(e);}
});

// ---------------------------------------------------------------- products
router.get('/products',async(req,res,next)=>{
  try{
    const db=await getDb();
    const cats=await db.all('SELECT * FROM categories ORDER BY name');
    const q=(req.query.q||'').trim();
    const status=req.query.status||'';
    const category=(req.query.category||'').trim();
    let where='1=1', params=[];
    if(q){ where+=' AND (p.name LIKE ? OR p.sku LIKE ?)'; params.push('%'+q+'%','%'+q+'%'); }
    if(category){ where+=' AND c.slug=?'; params.push(category); }
    switch(status){
      case 'active': where+=' AND p.is_active=1 AND p.is_archived=0 AND p.is_hidden=0'; break;
      case 'inactive': where+=' AND p.is_active=0 AND p.is_archived=0'; break;
      case 'archived': where+=' AND p.is_archived=1'; break;
      case 'hidden': where+=' AND p.is_hidden=1 AND p.is_archived=0'; break;
      case 'out': where+=' AND p.stock IS NOT NULL AND p.stock<=0 AND p.is_archived=0'; break;
      case 'low': where+=' AND p.stock IS NOT NULL AND p.low_stock_threshold IS NOT NULL AND p.stock<=p.low_stock_threshold AND p.stock>0 AND p.is_archived=0'; break;
    }
    const products=await db.all(`SELECT p.*,c.name catName FROM products p LEFT JOIN categories c ON c.id=p.category_id WHERE ${where} ORDER BY p.created_at DESC`,params);
    const tiers=await db.all('SELECT product_id,min_qty,price FROM tiered_prices ORDER BY min_qty');
    const tierMap={};
    tiers.forEach(t=>{ (tierMap[t.product_id]=tierMap[t.product_id]||[]).push({min_qty:t.min_qty,price:t.price}); });
    products.forEach(p=>{ p.tiersJson=tierMap[p.id]?JSON.stringify(tierMap[p.id]):''; });
    await renderAdmin(res,'products',{title:'Products',products,categories:cats,q,status,category},'products');
  }catch(e){next(e);}
});
router.post('/products',async(req,res,next)=>{
  try{
    const {name,sku,description,price,stock,category_id,min_order_qty,qty_increment,low_stock_threshold}=req.body;
    if(!name||name.trim().length<2){ flash(req,'danger','Product name is required.'); return res.redirect('/dashboard-admin/products'); }
    if(!price||isNaN(parseFloat(price))){ flash(req,'danger','A valid price is required.'); return res.redirect('/dashboard-admin/products'); }
    const tierCheck=parseTiersInput(req.body.tiers);
    if(tierCheck.error){ flash(req,'danger',tierCheck.error); return res.redirect('/dashboard-admin/products'); }
    const db=await getDb();
    const skuVal=sku?sku.trim():null;
    if(skuVal){const ex=await db.get('SELECT id FROM products WHERE sku=?',[skuVal]);if(ex){ flash(req,'danger','That SKU is already used by another product.'); return res.redirect('/dashboard-admin/products'); }}
    const slug=slugify(name)+'-'+Date.now().toString(36);
    const file=uploadedFile(req,'image');
    let imgPath=null;
    if(file){
      try{ imgPath=await saveImage(file); }
      catch(err){ flash(req,'danger','Image upload failed: '+err.message); return res.redirect('/dashboard-admin/products'); }
    }
    const r=await db.run('INSERT INTO products(slug,name,sku,description,price,stock,category_id,min_order_qty,qty_increment,low_stock_threshold,is_featured,is_active,image) VALUES(?,?,?,?,?,?,?,?,?,?,?,1,?)',
      [slug,name.trim(),skuVal,description||'',numOr(price,0),stock?intOr(stock,0):null,category_id||null,intOr(min_order_qty,1),intOr(qty_increment,1),low_stock_threshold?intOr(low_stock_threshold,null):null,bool(req.body.is_featured),imgPath]);
    const pid=r.lastID;
    if(file) await db.run('INSERT INTO product_images(product_id,image_path,sort_order) VALUES(?,?,0)',[pid,imgPath]);
    for(const t of tierCheck.tiers) await db.run('INSERT INTO tiered_prices(product_id,min_qty,price) VALUES(?,?,?)',[pid,t.min_qty,t.price]);
    await audit(db,req,'create','products',pid,name.trim());
    flash(req,'success','Product created.');
    res.redirect('/dashboard-admin/products');
  }catch(e){next(e);}
});
router.post('/products/:id/update',async(req,res,next)=>{
  try{
    const db=await getDb(); const id=intOr(req.params.id);
    const {name,sku,description,price,stock,category_id,min_order_qty,qty_increment,low_stock_threshold}=req.body;
    if(!name||name.trim().length<2){ flash(req,'danger','Product name is required.'); return res.redirect('/dashboard-admin/products'); }
    const tierCheck=parseTiersInput(req.body.tiers);
    if(tierCheck.error){ flash(req,'danger',tierCheck.error); return res.redirect('/dashboard-admin/products'); }
    const file=uploadedFile(req,'image');
    let imgPath=null;
    if(file){
      try{ imgPath=await saveImage(file); }
      catch(err){ flash(req,'danger','Image upload failed: '+err.message); return res.redirect('/dashboard-admin/products'); }
    }
    if(imgPath){
      await db.run("UPDATE products SET name=?,sku=?,description=?,price=?,stock=?,category_id=?,min_order_qty=?,qty_increment=?,low_stock_threshold=?,is_featured=?,is_active=?,image=?,updated_at=datetime('now') WHERE id=?",
        [name.trim(),sku?sku.trim():null,description||'',numOr(price,0),stock?intOr(stock,0):null,category_id||null,intOr(min_order_qty,1),intOr(qty_increment,1),low_stock_threshold?intOr(low_stock_threshold,null):null,bool(req.body.is_featured),bool(req.body.is_active),imgPath,id]);
      await db.run('INSERT INTO product_images(product_id,image_path,sort_order) VALUES(?,?,0)',[id,imgPath]);
    } else {
      await db.run("UPDATE products SET name=?,sku=?,description=?,price=?,stock=?,category_id=?,min_order_qty=?,qty_increment=?,low_stock_threshold=?,is_featured=?,is_active=?,updated_at=datetime('now') WHERE id=?",
        [name.trim(),sku?sku.trim():null,description||'',numOr(price,0),stock?intOr(stock,0):null,category_id||null,intOr(min_order_qty,1),intOr(qty_increment,1),low_stock_threshold?intOr(low_stock_threshold,null):null,bool(req.body.is_featured),bool(req.body.is_active),id]);
    }
    await db.run('DELETE FROM tiered_prices WHERE product_id=?',[id]);
    for(const t of tierCheck.tiers) await db.run('INSERT INTO tiered_prices(product_id,min_qty,price) VALUES(?,?,?)',[id,t.min_qty,t.price]);
    await audit(db,req,'update','products',id,name.trim());
    flash(req,'success','Product updated.');
    res.redirect('/dashboard-admin/products');
  }catch(e){next(e);}
});
router.post('/products/:id/delete',async(req,res,next)=>{
  try{
    const db=await getDb(); const id=intOr(req.params.id);
    const used=await db.get('SELECT COUNT(*) v FROM order_items WHERE product_id=?',[id]);
    if(used.v>0){
      await db.run('UPDATE products SET is_active=0 WHERE id=?',[id]);
      await audit(db,req,'delete','products',id,'deactivated (used in orders)');
      flash(req,'warning','This product appears in past orders, so it was deactivated instead of deleted.');
    } else {
      await db.run('DELETE FROM tiered_prices WHERE product_id=?',[id]);
      await db.run('DELETE FROM product_images WHERE product_id=?',[id]);
      await db.run('DELETE FROM products WHERE id=?',[id]);
      await audit(db,req,'delete','products',id,'deleted');
      flash(req,'success','Product deleted.');
    }
    res.redirect('/dashboard-admin/products');
  }catch(e){next(e);}
});
router.post('/products/:id/duplicate',async(req,res,next)=>{
  try{
    const db=await getDb(); const id=intOr(req.params.id);
    const p=await db.get('SELECT * FROM products WHERE id=?',[id]); if(!p){flash(req,'danger','Product not found.');return res.redirect('/dashboard-admin/products');}
    const slug=slugify(p.name)+'-dup-'+Date.now().toString(36);
    const r=await db.run('INSERT INTO products(slug,name,sku,description,price,stock,category_id,min_order_qty,qty_increment,low_stock_threshold,is_featured,is_active,image) VALUES(?,?,?,?,?,?,?,?,?,?,?,0,?)',
      [slug,p.name+' (Copy)',null,p.description,p.price,p.stock,p.category_id,p.min_order_qty,p.qty_increment,p.low_stock_threshold,0,p.image]);
    const nid=r.lastID;
    const tiers=await db.all('SELECT * FROM tiered_prices WHERE product_id=?',[id]);
    for(const t of tiers) await db.run('INSERT INTO tiered_prices(product_id,min_qty,price) VALUES(?,?,?)',[nid,t.min_qty,t.price]);
    const imgs=await db.all('SELECT * FROM product_images WHERE product_id=?',[id]);
    for(const im of imgs) await db.run('INSERT INTO product_images(product_id,image_path,sort_order) VALUES(?,?,?)',[nid,im.image_path,im.sort_order]);
    await audit(db,req,'duplicate','products',nid,'from '+id);
    flash(req,'success','Product copied.');
    res.redirect('/dashboard-admin/products');
  }catch(e){next(e);}
});
router.post('/products/:id/archive',async(req,res,next)=>{
  try{
    const db=await getDb(); const id=intOr(req.params.id);
    await db.run('UPDATE products SET is_archived=1, is_active=0 WHERE id=?',[id]);
    await audit(db,req,'archive','products',id);
    flash(req,'success','Product archived. It is now hidden from the storefront.');
    res.redirect('/dashboard-admin/products');
  }catch(e){next(e);}
});
router.post('/products/:id/restore',async(req,res,next)=>{
  try{
    const db=await getDb(); const id=intOr(req.params.id);
    await db.run('UPDATE products SET is_archived=0, is_active=1, is_hidden=0 WHERE id=?',[id]);
    await audit(db,req,'restore','products',id);
    flash(req,'success','Product restored and active.');
    res.redirect('/dashboard-admin/products');
  }catch(e){next(e);}
});
router.post('/products/:id/activate',async(req,res,next)=>{
  try{
    const db=await getDb(); const id=intOr(req.params.id);
    await db.run('UPDATE products SET is_active=1, is_archived=0, is_hidden=0 WHERE id=?',[id]);
    await audit(db,req,'activate','products',id);
    flash(req,'success','Product is now active.');
    res.redirect('/dashboard-admin/products');
  }catch(e){next(e);}
});
router.post('/products/:id/hide',async(req,res,next)=>{
  try{
    const db=await getDb(); const id=intOr(req.params.id);
    await db.run('UPDATE products SET is_hidden=1 WHERE id=?',[id]);
    await audit(db,req,'hide','products',id);
    flash(req,'success','Product hidden from the storefront.');
    res.redirect('/dashboard-admin/products');
  }catch(e){next(e);}
});
router.post('/products/:id/show',async(req,res,next)=>{
  try{
    const db=await getDb(); const id=intOr(req.params.id);
    await db.run('UPDATE products SET is_hidden=0, is_active=1, is_archived=0 WHERE id=?',[id]);
    await audit(db,req,'show','products',id);
    flash(req,'success','Product is now visible.');
    res.redirect('/dashboard-admin/products');
  }catch(e){next(e);}
});

// ---------------------------------------------------------------- categories
router.get('/categories',async(req,res,next)=>{
  try{const db=await getDb();const cats=await db.all('SELECT c.*, (SELECT COUNT(*) FROM products WHERE category_id=c.id) cnt FROM categories c ORDER BY c.sort_order,c.name');
  await renderAdmin(res,'categories',{title:'Categories',categories:cats},'categories');}catch(e){next(e);}
});
router.post('/categories',async(req,res,next)=>{
  try{
    const {name,parent_id,sort_order}=req.body; if(!name||!name.trim()){flash(req,'danger','Category name is required.');return res.redirect('/dashboard-admin/categories');}
    const slug=slugify(name); const db=await getDb();
    const ex=await db.get('SELECT id FROM categories WHERE slug=?',[slug]); if(ex){flash(req,'danger','A category with that name already exists.');return res.redirect('/dashboard-admin/categories');}
    await db.run('INSERT INTO categories(name,slug,parent_id,sort_order,is_active) VALUES(?,?,?,?,1)',[name.trim(),slug,parent_id||null,intOr(sort_order,0)]);
    await audit(db,req,'create','categories',slug,name.trim());
    flash(req,'success','Category created.');
    res.redirect('/dashboard-admin/categories');
  }catch(e){next(e);}
});
router.post('/categories/:id/update',async(req,res,next)=>{
  try{const db=await getDb();const id=intOr(req.params.id);const {name,parent_id,sort_order,is_active}=req.body;
  if(!name||!name.trim()){flash(req,'danger','Category name is required.');return res.redirect('/dashboard-admin/categories');}
  const slug=slugify(name||'cat');await db.run("UPDATE categories SET name=?,slug=?,parent_id=?,sort_order=?,is_active=?,updated_at=datetime('now') WHERE id=?",[name.trim(),slug,parent_id||null,intOr(sort_order,0),bool(is_active),id]);
  await audit(db,req,'update','categories',id,name.trim());
  flash(req,'success','Category updated.');
  res.redirect('/dashboard-admin/categories');}catch(e){next(e);}
});
router.post('/categories/:id/delete',async(req,res,next)=>{
  try{const db=await getDb();const id=intOr(req.params.id);const used=await db.get('SELECT COUNT(*) v FROM products WHERE category_id=?',[id]); if(used.v>0){flash(req,'danger','This category still has products. Move or delete them first.');return res.redirect('/dashboard-admin/categories');}
  await db.run('DELETE FROM categories WHERE id=?',[id]);
  await audit(db,req,'delete','categories',id);
  flash(req,'success','Category deleted.');
  res.redirect('/dashboard-admin/categories');}catch(e){next(e);}
});

// ---------------------------------------------------------------- orders
router.get('/orders',async(req,res,next)=>{
  try{
    const db=await getDb(); const status=req.query.status||''; const search=(req.query.q||'').trim();
    let where='1=1',params=[];
    if(status){where+=' AND status=?'; params.push(status);}
    if(search){where+=' AND (order_ref LIKE ? OR customer_name LIKE ? OR customer_phone LIKE ?)'; params.push(`%${search}%`,`%${search}%`,`%${search}%`);}
    const orders=await db.all(`SELECT * FROM orders WHERE ${where} ORDER BY created_at DESC LIMIT 100`,params);
    await renderAdmin(res,'orders',{title:'Orders',orders,status,search},'orders');
  }catch(e){next(e);}
});
router.get('/orders/:id',async(req,res,next)=>{
  try{
    const db=await getDb(); const id=intOr(req.params.id);
    const order=await db.get('SELECT * FROM orders WHERE id=?',[id]); if(!order) return res.status(404).send('<h1>Order not found</h1><a href="/dashboard-admin/orders">Back</a>');
    const items=await db.all('SELECT * FROM order_items WHERE order_id=?',[id]);
    const history=await db.all('SELECT * FROM order_status_history WHERE order_id=? ORDER BY created_at DESC',[id]);
    const refunds=await db.all('SELECT * FROM refund_records WHERE order_id=? ORDER BY created_at DESC',[id]);
    await renderAdmin(res,'order_detail',{title:'Order '+order.order_ref,order,items,history,refunds},'orders');
  }catch(e){next(e);}
});
router.get('/orders/:id/print',async(req,res,next)=>{
  try{
    const db=await getDb(); const id=intOr(req.params.id);
    const order=await db.get('SELECT * FROM orders WHERE id=?',[id]); if(!order) return res.status(404).send('Order not found');
    const items=await db.all('SELECT * FROM order_items WHERE order_id=?',[id]);
    const {getAllSettings}=require('../services/settingsService');
    const settings=await getAllSettings();
    const ejs=require('ejs');
    res.send(await ejs.renderFile(path.join(__dirname,'../../views/admin/order_print.ejs'),{order,items,settings}));
  }catch(e){next(e);}
});
router.post('/orders/:id/status',async(req,res,next)=>{
  try{
    const id=intOr(req.params.id); const {status,reason}=req.body;
    await updateOrderStatus(id,status,req.session.adminId,reason||'',ipOf(req));
    flash(req,'success','Order status updated to '+status+'.');
    res.redirect('/dashboard-admin/orders/'+id);
  }catch(e){ flash(req,'danger',e.message); res.redirect('/dashboard-admin/orders/'+req.params.id); }
});
router.post('/orders/:id/cancel',async(req,res,next)=>{
  try{
    const id=intOr(req.params.id); const {reason}=req.body;
    await updateOrderStatus(id,'cancelled',req.session.adminId,reason||'Admin cancelled',ipOf(req));
    flash(req,'success','Order cancelled.');
    res.redirect('/dashboard-admin/orders/'+id);
  }catch(e){ flash(req,'danger',e.message); res.redirect('/dashboard-admin/orders/'+req.params.id); }
});
router.post('/orders/:id/payment',async(req,res,next)=>{
  try{
    const db=await getDb(); const id=intOr(req.params.id);
    const {payment_status,amount_paid,txn_ref}=req.body;
    const allowed=['pending','paid','partial','refunded','failed'];
    if(!allowed.includes(payment_status)){flash(req,'danger','Invalid payment status.');return res.redirect('/dashboard-admin/orders/'+id);}
    await db.run("UPDATE orders SET payment_status=?,amount_paid=?,transaction_ref=?,updated_at=datetime('now') WHERE id=?",[payment_status,numOr(amount_paid,0),txn_ref||null,id]);
    await audit(db,req,'update_payment','orders',id,payment_status);
    flash(req,'success','Payment details saved.');
    res.redirect('/dashboard-admin/orders/'+id);
  }catch(e){next(e);}
});
router.post('/orders/:id/refund',async(req,res,next)=>{
  try{
    const db=await getDb(); const id=intOr(req.params.id);
    const {amount,reason,status}=req.body;
    if(!amount||isNaN(parseFloat(amount))){flash(req,'danger','Enter a valid refund amount.');return res.redirect('/dashboard-admin/orders/'+id);}
    await db.run('INSERT INTO refund_records(order_id,amount,reason,status,created_by) VALUES(?,?,?,?,?)',[id,numOr(amount,0),reason||'',status||'pending',req.session.adminId]);
    await audit(db,req,'create_refund','orders',id,`amount ${amount}`);
    flash(req,'success','Refund recorded.');
    res.redirect('/dashboard-admin/orders/'+id);
  }catch(e){next(e);}
});
router.post('/orders/:id/refund/:rid',async(req,res,next)=>{
  try{
    const db=await getDb(); const {status}=req.body;
    await db.run('UPDATE refund_records SET status=? WHERE id=?',[status,intOr(req.params.rid)]);
    if(status==='completed'){const r=await db.get('SELECT order_id FROM refund_records WHERE id=?',[intOr(req.params.rid)]); if(r) await db.run("UPDATE orders SET payment_status='refunded' WHERE id=?",[r.order_id]);}
    await audit(db,req,'update_refund','refund_records',req.params.rid,status);
    flash(req,'success','Refund status updated.');
    res.redirect('/dashboard-admin/orders/'+req.params.id);
  }catch(e){next(e);}
});

// ---------------------------------------------------------------- inventory
router.get('/inventory',async(req,res,next)=>{
  try{
    const db=await getDb();
    const products=await db.all('SELECT * FROM products ORDER BY (stock IS NULL), stock ASC, name');
    const movements=await db.all('SELECT m.*,p.name FROM inventory_movements m LEFT JOIN products p ON p.id=m.product_id ORDER BY m.created_at DESC LIMIT 50');
    await renderAdmin(res,'inventory',{title:'Inventory',products,movements},'inventory');
  }catch(e){next(e);}
});
router.post('/inventory/adjust',async(req,res,next)=>{
  try{
    const db=await getDb(); const {product_id,delta,reason}=req.body;
    const pid=intOr(product_id); const d=intOr(delta);
    if(!pid||d===null){flash(req,'danger','Select a product and a valid quantity.');return res.redirect('/dashboard-admin/inventory');}
    const p=await db.get('SELECT stock FROM products WHERE id=?',[pid]); if(!p){flash(req,'danger','Product not found.');return res.redirect('/dashboard-admin/inventory');}
    const newStock=(p.stock||0)+d;
    if(newStock<0){flash(req,'danger','Stock cannot go negative.');return res.redirect('/dashboard-admin/inventory');}
    await db.run('UPDATE products SET stock=? WHERE id=?',[newStock,pid]);
    await db.run('INSERT INTO inventory_movements(product_id,change_qty,reason,created_by) VALUES(?,?,?,?)',[pid,d,reason||'manual',req.session.adminId]);
    await audit(db,req,'stock_adjust','products',pid,`delta ${d}`);
    flash(req,'success','Stock updated.');
    res.redirect('/dashboard-admin/inventory');
  }catch(e){next(e);}
});

// ---------------------------------------------------------------- customers
router.get('/customers',async(req,res,next)=>{
  try{
    const db=await getDb();
    const rows=await db.all('SELECT customer_phone, MAX(customer_name) customer_name, MAX(customer_email) customer_email, MAX(customer_city) customer_city, COUNT(*) orders, SUM(total) totalSpent, MAX(created_at) lastOrder FROM orders GROUP BY customer_phone ORDER BY lastOrder DESC LIMIT 100');
    await renderAdmin(res,'customers',{title:'Customers',customers:rows},'customers');
  }catch(e){next(e);}
});
router.get('/customers/:phone',async(req,res,next)=>{
  try{
    const db=await getDb(); const phone=req.params.phone;
    const orders=await db.all('SELECT * FROM orders WHERE customer_phone=? ORDER BY created_at DESC',[phone]);
    await renderAdmin(res,'customer_detail',{title:'Customer '+phone,phone,orders},'customers');
  }catch(e){next(e);}
});

// ---------------------------------------------------------------- delivery areas
router.get('/shipping',async(req,res,next)=>{
  try{const db=await getDb();const areas=await db.all('SELECT * FROM delivery_areas ORDER BY name');await renderAdmin(res,'shipping',{title:'Delivery Areas',areas},'shipping');}catch(e){next(e);}
});
router.post('/shipping',async(req,res,next)=>{
  try{const db=await getDb();const {name,fee,is_active}=req.body;if(!name||!name.trim()){flash(req,'danger','Area name is required.');return res.redirect('/dashboard-admin/shipping');}
  await db.run('INSERT INTO delivery_areas(name,fee,is_active) VALUES(?,?,?)',[name.trim(),numOr(fee,0),bool(is_active)]);
  await audit(db,req,'create','delivery_areas',name.trim());
  flash(req,'success','Delivery area added.');
  res.redirect('/dashboard-admin/shipping');}catch(e){next(e);}
});
router.post('/shipping/:id/update',async(req,res,next)=>{
  try{const db=await getDb();const {name,fee,is_active}=req.body;if(!name||!name.trim()){flash(req,'danger','Area name is required.');return res.redirect('/dashboard-admin/shipping');}await db.run('UPDATE delivery_areas SET name=?,fee=?,is_active=? WHERE id=?',[name.trim(),numOr(fee,0),bool(is_active),intOr(req.params.id)]);
  await audit(db,req,'update','delivery_areas',req.params.id,name.trim());
  flash(req,'success','Delivery area updated.');
  res.redirect('/dashboard-admin/shipping');}catch(e){next(e);}
});
router.post('/shipping/:id/delete',async(req,res,next)=>{
  try{const db=await getDb();await db.run('DELETE FROM delivery_areas WHERE id=?',[intOr(req.params.id)]);
  await audit(db,req,'delete','delivery_areas',req.params.id);
  flash(req,'success','Delivery area deleted.');
  res.redirect('/dashboard-admin/shipping');}catch(e){next(e);}
});

// ---------------------------------------------------------------- promotions
router.get('/promotions',async(req,res,next)=>{
  try{const db=await getDb();const promos=await db.all('SELECT * FROM promotions ORDER BY created_at DESC');await renderAdmin(res,'promotions',{title:'Promotions',promos},'promotions');}catch(e){next(e);}
});
router.post('/promotions',async(req,res,next)=>{
  try{const db=await getDb();const {code,discount_type,discount_value,min_order_value,max_uses,starts_at,ends_at,is_active}=req.body;
  if(!code||!code.trim()){flash(req,'danger','Promo code is required.');return res.redirect('/dashboard-admin/promotions');}
  try{
    await db.run('INSERT INTO promotions(code,discount_type,discount_value,min_order_value,max_uses,starts_at,ends_at,is_active) VALUES(?,?,?,?,?,?,?,?)',[code.trim().toUpperCase(),discount_type||'fixed',numOr(discount_value,0),numOr(min_order_value,0),max_uses?intOr(max_uses,null):null,starts_at||null,ends_at||null,bool(is_active)]);
    await audit(db,req,'create','promotions',code.trim().toUpperCase());
    flash(req,'success','Promotion created.');
  }catch(e2){ flash(req,'danger','That promo code already exists.'); }
  res.redirect('/dashboard-admin/promotions');}catch(e){next(e);}
});
router.post('/promotions/:id/update',async(req,res,next)=>{
  try{const db=await getDb();const {code,discount_type,discount_value,min_order_value,max_uses,starts_at,ends_at,is_active}=req.body;
  if(!code||!code.trim()){flash(req,'danger','Promo code is required.');return res.redirect('/dashboard-admin/promotions');}
  await db.run('UPDATE promotions SET code=?,discount_type=?,discount_value=?,min_order_value=?,max_uses=?,starts_at=?,ends_at=?,is_active=? WHERE id=?',[code.trim().toUpperCase(),discount_type,numOr(discount_value,0),numOr(min_order_value,0),max_uses?intOr(max_uses,null):null,starts_at||null,ends_at||null,bool(is_active),intOr(req.params.id)]);
  await audit(db,req,'update','promotions',req.params.id,code);
  flash(req,'success','Promotion updated.');
  res.redirect('/dashboard-admin/promotions');}catch(e){next(e);}
});
router.post('/promotions/:id/delete',async(req,res,next)=>{
  try{const db=await getDb();await db.run('DELETE FROM promotions WHERE id=?',[intOr(req.params.id)]);
  await audit(db,req,'delete','promotions',req.params.id);
  flash(req,'success','Promotion deleted.');
  res.redirect('/dashboard-admin/promotions');}catch(e){next(e);}
});

// ---------------------------------------------------------------- content pages
router.get('/content',async(req,res,next)=>{
  try{const db=await getDb();const pages=await db.all('SELECT * FROM content_pages ORDER BY slug');await renderAdmin(res,'content',{title:'Content Pages',pages},'content');}catch(e){next(e);}
});
router.get('/content/:slug',async(req,res,next)=>{
  try{const db=await getDb();const page=await db.get('SELECT * FROM content_pages WHERE slug=?',[req.params.slug]);if(!page){flash(req,'danger','Page not found.');return res.redirect('/dashboard-admin/content');}await renderAdmin(res,'content_edit',{title:'Edit '+page.title,page},'content');}catch(e){next(e);}
});
router.post('/content/:slug',async(req,res,next)=>{
  try{const db=await getDb();const {title,body}=req.body;
  if(!title||!title.trim()){flash(req,'danger','Title is required.');return res.redirect('/dashboard-admin/content/'+req.params.slug);}
  const sanitizeHtml=require('sanitize-html');
  const richTags=['h1','h2','h3','h4','h5','h6','p','div','span','strong','b','em','i','u','s','strike','sub','sup','ul','ol','li','a','blockquote','pre','code','table','thead','tbody','tfoot','tr','td','th','img','br','hr','figure','figcaption'];
  const clean=sanitizeHtml(body||'',{
    allowedTags:sanitizeHtml.defaults.allowedTags.concat(richTags),
    allowedAttributes:{
      '*':['class','style','id','title','colspan','rowspan','align'],
      a:['href','target','rel'],
      img:['src','alt','width','height','style']
    },
    allowedSchemes:['http','https','mailto','tel','data'],
    transformTags:{'a':sanitizeHtml.simpleTransform('a',{rel:'noopener noreferrer'})}
  });
  await db.run("UPDATE content_pages SET title=?,body=?,updated_at=datetime('now') WHERE slug=?",[title.trim(),clean,req.params.slug]);
  await audit(db,req,'update_content','content_pages',req.params.slug,title.trim());
  flash(req,'success','Page saved.');
  res.redirect('/dashboard-admin/content');}catch(e){next(e);}
});

// ---------------------------------------------------------------- settings
router.get('/settings',async(req,res,next)=>{
  try{const db=await getDb();const rows=await db.all('SELECT * FROM store_settings');const s={};rows.forEach(r=>s[r.key]=r.value);
  await renderAdmin(res,'settings',{title:'Store Settings',settings:s},'settings');}catch(e){next(e);}
});
router.post('/settings',async(req,res,next)=>{
  try{
    const db=await getDb();
    for(const k of SETTING_KEYS){if(req.body[k]!==undefined){const v=String(req.body[k]).trim();
    await db.run("INSERT INTO store_settings(key,value,updated_at) VALUES(?,?,datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=datetime('now')",[k,v]);}}
    await audit(db,req,'update_settings','store_settings',null,'bulk');
    flash(req,'success','Settings saved.');
    res.redirect('/dashboard-admin/settings');
  }catch(e){next(e);}
});

// ---------------------------------------------------------------- payments & audit
router.get('/payments',async(req,res,next)=>{
  try{const db=await getDb();const orders=await db.all('SELECT * FROM orders ORDER BY created_at DESC LIMIT 100');
  const refunds=await db.all('SELECT r.*,o.order_ref FROM refund_records r LEFT JOIN orders o ON o.id=r.order_id ORDER BY r.created_at DESC LIMIT 50');
  await renderAdmin(res,'payments',{title:'Payments & Refunds',orders,refunds},'payments');}catch(e){next(e);}
});
router.get('/audit',async(req,res,next)=>{
  try{const db=await getDb();const logs=await db.all('SELECT a.*,ad.username FROM audit_logs a LEFT JOIN admins ad ON ad.id=a.admin_id ORDER BY a.created_at DESC LIMIT 100');
  await renderAdmin(res,'audit',{title:'Audit Logs',logs},'audit');}catch(e){next(e);}
});
router.get('/password',async(req,res,next)=>{
  try{
    const {isConfigured}=require('../utils/email');
    await renderAdmin(res,'password',{title:'Change Password',emailReady:isConfigured()},'password');
  }catch(e){next(e);}
});

// ---------------------------------------------------------------- security (2FA)
router.get('/security',async(req,res,next)=>{
  try{
    const db=await getDb();
    const admin=await db.get('SELECT id,username,email,totp_enabled FROM admins WHERE id=?',[req.session.adminId]);
    const pendingSecret=req.session.pendingTotpSecret||null;
    const {keyuri}=require('../utils/totp');
    const otpauth=pendingSecret?keyuri(pendingSecret,{account:admin && admin.email||admin && admin.username||'admin'}):null;
    await renderAdmin(res,'security',{title:'Security',admin,pendingSecret,otpauth},'security');
  }catch(e){next(e);}
});
router.post('/security/2fa/start',async(req,res,next)=>{
  try{
    const {generateSecret}=require('../utils/totp');
    req.session.pendingTotpSecret=generateSecret();
    flash(req,'info','Scan the setup key in your authenticator app, then enter the 6-digit code to enable 2FA.');
    res.redirect('/dashboard-admin/security');
  }catch(e){next(e);}
});
router.post('/security/2fa/enable',async(req,res,next)=>{
  try{
    const {verifyTotp}=require('../utils/totp');
    const secret=req.session.pendingTotpSecret;
    if(!secret){flash(req,'danger','Start the 2FA setup first.');return res.redirect('/dashboard-admin/security');}
    const code=(req.body && req.body.code)||'';
    if(!verifyTotp(secret,code)){flash(req,'danger','That verification code is not valid. Check your authenticator app and try again.');return res.redirect('/dashboard-admin/security');}
    const db=await getDb();
    await db.run('UPDATE admins SET totp_secret=?, totp_enabled=1 WHERE id=?',[secret,req.session.adminId]);
    delete req.session.pendingTotpSecret;
    await audit(db,req,'enable_2fa','admins',req.session.adminId,'2FA enabled');
    flash(req,'success','Two-factor authentication is now enabled.');
    res.redirect('/dashboard-admin/security');
  }catch(e){next(e);}
});
router.post('/security/2fa/disable',async(req,res,next)=>{
  try{
    const {verifyPassword}=require('../utils/password');
    const db=await getDb();
    const admin=await db.get('SELECT * FROM admins WHERE id=?',[req.session.adminId]);
    const ok=await verifyPassword((req.body && req.body.current)||'',admin.password_hash);
    if(!ok){flash(req,'danger','Your current password is incorrect.');return res.redirect('/dashboard-admin/security');}
    await db.run('UPDATE admins SET totp_enabled=0, totp_secret=NULL WHERE id=?',[admin.id]);
    delete req.session.pendingTotpSecret;
    await audit(db,req,'disable_2fa','admins',admin.id,'2FA disabled');
    flash(req,'success','Two-factor authentication disabled.');
    res.redirect('/dashboard-admin/security');
  }catch(e){next(e);}
});
module.exports=router;
