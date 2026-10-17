const { getDb } = require('../db/db');
const { genOrderRef, calcTieredPrice } = require('../utils/helpers');
const VALID_STATUSES=['pending','confirmed','processing','shipped','delivered','cancelled','returned'];
const VALID_TRANSITIONS={pending:['confirmed','cancelled'],confirmed:['processing','cancelled'],processing:['shipped','cancelled'],shipped:['delivered','returned'],delivered:['returned'],cancelled:[],returned:[]};
function canTransition(from,to){ return (VALID_TRANSITIONS[from]||[]).includes(to); }
async function createOrder({customer, items, paymentMethod, deliveryFee, discount, idempotencyKey}){
  const db=await getDb();
  if(idempotencyKey){
    const existing=await db.get(`SELECT * FROM orders WHERE idempotency_key=?`,[idempotencyKey]);
    if(existing) return existing;
  }
  let subtotal=0;
  const orderItems=[];
  for(const it of items){
    const p=await db.get(`SELECT * FROM products WHERE id=?`,[it.productId]);
    if(!p) throw Object.assign(new Error(`Product ${it.productId} not found`),{status:400});
    if(p.is_active!==1 || p.is_archived===1 || p.is_hidden===1) throw Object.assign(new Error(`${p.name} unavailable`),{status:400});
    const tiers=await db.all(`SELECT * FROM tiered_prices WHERE product_id=? ORDER BY min_qty ASC`,[p.id]);
    const unitPrice=calcTieredPrice(p.price, tiers, it.qty);
    if(it.qty < p.min_order_qty) throw Object.assign(new Error(`${p.name} minimum qty ${p.min_order_qty}`),{status:400});
    const inc=p.qty_increment||1;
    if(it.qty % inc !==0) throw Object.assign(new Error(`${p.name} qty must be multiple of ${inc}`),{status:400});
    if(p.stock!==null && it.qty > p.stock) throw Object.assign(new Error(`${p.name} insufficient stock`),{status:400});
    const lineTotal=unitPrice*it.qty;
    subtotal+=lineTotal;
    orderItems.push({product:p, qty:it.qty, unitPrice, lineTotal});
  }
  const total = subtotal + (deliveryFee||0) - (discount||0);
  if(total<0) throw Object.assign(new Error('Invalid total'),{status:400});
  const orderRef=genOrderRef();
  await db.exec('BEGIN IMMEDIATE');
  try{
    const res=await db.run(`INSERT INTO orders(order_ref,status,payment_method,payment_status,subtotal,delivery_fee,discount,total,amount_paid,customer_name,customer_phone,customer_phone2,customer_email,customer_address,customer_city,customer_landmark,notes,idempotency_key) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,[orderRef,'pending',paymentMethod||'cod','pending',subtotal,deliveryFee||0,discount||0,total,0,customer.name,customer.phone,customer.phone2||null,customer.email||null,customer.address,customer.city,customer.landmark||null,customer.notes||null,idempotencyKey||null]);
    const orderId=res.lastID;
    for(const oi of orderItems){
      await db.run(`INSERT INTO order_items(order_id,product_id,product_name,sku,qty,unit_price,line_total) VALUES(?,?,?,?,?,?,?)`,[orderId, oi.product.id, oi.product.name, oi.product.sku, oi.qty, oi.unitPrice, oi.lineTotal]);
      const invPolicy=(await db.get(`SELECT value FROM store_settings WHERE key='inventory_decrement'`))?.value || 'on_order';
      if(invPolicy==='on_order'){
        await db.run(`UPDATE products SET stock = stock - ? WHERE id=?`,[oi.qty, oi.product.id]);
        await db.run(`INSERT INTO inventory_movements(product_id,change_qty,reason,order_id) VALUES(?,?,?,?)`,[oi.product.id, -oi.qty, 'order_placed', orderId]);
      }
    }
    await db.run(`INSERT INTO order_status_history(order_id,from_status,to_status,reason) VALUES(?,?,?,?)`,[orderId,null,'pending','Order created']);
    await db.run(`INSERT INTO payments(order_id,amount,method,status) VALUES(?,?,?,?)`,[orderId,total,paymentMethod||'cod','pending']);
    await db.exec('COMMIT');
    const order=await db.get(`SELECT * FROM orders WHERE id=?`,[orderId]);
    return order;
  }catch(e){ await db.exec('ROLLBACK'); throw e; }
}
async function getOrderByRef(ref){
  const db=await getDb();
  const o=await db.get(`SELECT * FROM orders WHERE order_ref=?`,[ref]);
  if(!o) return null;
  const items=await db.all(`SELECT * FROM order_items WHERE order_id=?`,[o.id]);
  const history=await db.all(`SELECT * FROM order_status_history WHERE order_id=? ORDER BY created_at ASC`,[o.id]);
  const payments=await db.all(`SELECT * FROM payments WHERE order_id=?`,[o.id]);
  const refunds=await db.all(`SELECT * FROM refund_records WHERE order_id=?`,[o.id]);
  return {...o, items, history, payments, refunds};
}
module.exports={createOrder,getOrderByRef,VALID_STATUSES,canTransition};
