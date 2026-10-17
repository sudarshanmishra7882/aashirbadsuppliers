const { getDb } = require('../db/db');
const { calcTieredPrice } = require('../utils/helpers');

async function listProducts({q, category, sort='created_at', order='DESC', page=1, limit=12, activeOnly=true}){
  const db=await getDb();
  let where=['1=1'];
  let params=[];
  if(activeOnly){ where.push('p.is_active=1 AND p.is_archived=0 AND p.is_hidden=0'); }
  if(q){
    where.push('(p.name LIKE ? OR p.sku LIKE ? OR p.description LIKE ?)');
    const like=`%${q}%`;
    params.push(like,like,like);
  }
  if(category){
    // category slug
    where.push('c.slug=?');
    params.push(category);
  }
  const allowedSort=['price','name','created_at','stock'];
  if(!allowedSort.includes(sort)) sort='created_at';
  order = order.toUpperCase()==='ASC'?'ASC':'DESC';
  const whereSql=where.join(' AND ');
  const offset=(Math.max(1,page)-1)*limit;
  const countRow=await db.get(`SELECT COUNT(*) as cnt FROM products p LEFT JOIN categories c ON c.id=p.category_id WHERE ${whereSql}`, params);
  const total=countRow.cnt;
  const rows=await db.all(`SELECT p.*, c.name as category_name, c.slug as category_slug FROM products p LEFT JOIN categories c ON c.id=p.category_id WHERE ${whereSql} ORDER BY p.${sort} ${order} LIMIT ? OFFSET ?`, [...params, limit, offset]);
  return {rows, total, page: Math.max(1,page), limit, totalPages: Math.ceil(total/limit)};
}

async function getProductBySlug(slug){
  const db=await getDb();
  const p=await db.get(`SELECT p.*, c.name as category_name, c.slug as category_slug FROM products p LEFT JOIN categories c ON c.id=p.category_id WHERE p.slug=?`,[slug]);
  if(!p) return null;
  const tiers=await db.all(`SELECT * FROM tiered_prices WHERE product_id=? ORDER BY min_qty ASC`,[p.id]);
  const images=await db.all(`SELECT * FROM product_images WHERE product_id=? ORDER BY sort_order ASC`,[p.id]);
  return {...p, tiers, images};
}
async function getProductById(id){
  const db=await getDb();
  const p=await db.get(`SELECT * FROM products WHERE id=?`,[id]);
  if(!p) return null;
  const tiers=await db.all(`SELECT * FROM tiered_prices WHERE product_id=? ORDER BY min_qty ASC`,[p.id]);
  return {...p, tiers};
}
function priceForQty(product, qty){
  return calcTieredPrice(product.price, product.tiers||[], qty);
}
async function listCategories(){
  const db=await getDb();
  const rows=await db.all(`SELECT c.*, (SELECT COUNT(*) FROM products p WHERE p.category_id=c.id AND p.is_active=1 AND p.is_archived=0 AND p.is_hidden=0) as product_count FROM categories c WHERE c.is_active=1 ORDER BY c.sort_order, c.name`);
  return rows;
}
module.exports={listProducts,getProductBySlug,getProductById,priceForQty,listCategories};
