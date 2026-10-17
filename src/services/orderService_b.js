const { getDb } = require('../db/db');
const { canTransition } = require('./orderService_a');
const { phonesMatch } = require('../utils/helpers');
async function updateOrderStatus(orderId, newStatus, adminId, reason, ip){
  const db=await getDb();
  const order=await db.get(`SELECT * FROM orders WHERE id=?`,[orderId]);
  if(!order) throw new Error('Order not found');
  const VALID=['pending','confirmed','processing','shipped','delivered','cancelled','returned'];
  if(!VALID.includes(newStatus)) throw new Error('Invalid status');
  if(!canTransition(order.status,newStatus)) throw Object.assign(new Error(`Cannot transition from ${order.status} to ${newStatus}`),{status:400});
  await db.exec('BEGIN IMMEDIATE');
  try{
    await db.run(`UPDATE orders SET status=?, updated_at=datetime('now') WHERE id=?`,[newStatus, orderId]);
    await db.run(`INSERT INTO order_status_history(order_id,from_status,to_status,changed_by,reason) VALUES(?,?,?,?,?)`,[orderId, order.status, newStatus, adminId||null, reason||null]);
    if(newStatus==='cancelled'){
      const items=await db.all(`SELECT * FROM order_items WHERE order_id=?`,[orderId]);
      for(const it of items){
        if(it.product_id){
          const exists=await db.get(`SELECT id FROM inventory_movements WHERE order_id=? AND product_id=? AND reason='order_cancelled'`,[orderId, it.product_id]);
          if(!exists){
            await db.run(`UPDATE products SET stock = stock + ? WHERE id=?`,[it.qty, it.product_id]);
            await db.run(`INSERT INTO inventory_movements(product_id,change_qty,reason,order_id,created_by) VALUES(?,?,?,?,?)`,[it.product_id, it.qty, 'order_cancelled', orderId, adminId||null]);
          }
        }
      }
    }
    if(adminId){ await db.run(`INSERT INTO audit_logs(admin_id,action,entity,entity_id,details,ip) VALUES(?,?,?,?,?,?)`,[adminId,'update_order_status','orders',String(orderId),`status ${order.status} -> ${newStatus} reason:${reason||''}`, ip||null]); }
    await db.exec('COMMIT');
    return await db.get(`SELECT * FROM orders WHERE id=?`,[orderId]);
  }catch(e){ await db.exec('ROLLBACK'); throw e; }
}
async function customerCancel(orderRef, phone, reason){
  const db=await getDb();
  const order=await db.get(`SELECT * FROM orders WHERE order_ref=?`,[orderRef]);
  if(!order) throw Object.assign(new Error('Order not found'),{status:404});
  if(order.customer_phone !== phone && !phonesMatch(order.customer_phone, phone)) throw Object.assign(new Error('Phone does not match order'),{status:403});
  if(!['pending','confirmed'].includes(order.status)) throw Object.assign(new Error('Order cannot be cancelled at this stage'),{status:400});
  return await updateOrderStatus(order.id,'cancelled',null, reason||'Customer cancelled');
}
module.exports={updateOrderStatus,customerCancel};
