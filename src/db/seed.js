require('dotenv').config();
const { getDb } = require('./db');
const data1 = require('./seed_data1');
const data2 = require('./seed_data2');
const products = [...data1, ...data2];

function slugify(s){
  return s.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,60)+'-'+Math.random().toString(36).slice(2,6);
}
async function seed(){
  const db=await getDb();
  const catData=[
    {name:'Baby Products', slug:'baby-products'},
    {name:'Baby Diapers', slug:'baby-diapers', parent:'baby-products'},
    {name:'Baby Formula Milk', slug:'baby-formula-milk', parent:'baby-products'},
    {name:'Wipes', slug:'wipes', parent:'baby-products'},
    {name:'Adult Diapers', slug:'adult-diapers'},
    {name:'Dettol & Hygiene', slug:'dettol-hygiene'},
    {name:'Himalaya', slug:'himalaya'},
    {name:'Others', slug:'others'},
  ];
  const catMap={};
  for(const c of catData){
    let parentId=null;
    if(c.parent) parentId=catMap[c.parent];
    await db.run(`INSERT OR IGNORE INTO categories(name,slug,parent_id,sort_order,is_active) VALUES(?,?,?,?,?)`,[c.name,c.slug,parentId,0,1]);
    const row=await db.get(`SELECT id FROM categories WHERE slug=?`,[c.slug]);
    catMap[c.slug]=row.id;
  }
  let count=0;
  for(const p of products){
    const slug=slugify(p.name);
    const sku='SKU-'+p.name.toUpperCase().replace(/[^A-Z0-9]+/g,'').slice(0,8)+'-'+(100+count);
    const catId=catMap[p.cat]||catMap['others'];
    const imgPath=p.image||null;
    const stock=20+(count%30);
    const minQty= (p.cat==='others'?1:2);
    await db.run(`INSERT OR IGNORE INTO products(name,slug,sku,description,category_id,price,stock,low_stock_threshold,is_active,min_order_qty,qty_increment,image) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,[p.name,slug,sku,'Wholesale product - update description/pricing.',catId,p.price,stock,5,1,minQty,1,imgPath]);
    count++;
  }
  const total=await db.get(`SELECT COUNT(*) as c FROM products`);
  console.log('Products in DB:', total.c);
  const sample=await db.all(`SELECT id, price FROM products LIMIT 5`);
  for(const s of sample){
    await db.run(`INSERT OR IGNORE INTO tiered_prices(product_id,min_qty,price) VALUES(?,?,?)`,[s.id,10,Math.round(s.price*0.92)]);
    await db.run(`INSERT OR IGNORE INTO tiered_prices(product_id,min_qty,price) VALUES(?,?,?)`,[s.id,50,Math.round(s.price*0.88)]);
  }
  console.log('Seed complete inserted '+count+' products');
}
if(require.main===module){ seed().then(()=>process.exit(0)).catch(e=>{console.error(e);process.exit(1);});}
module.exports={seed};
