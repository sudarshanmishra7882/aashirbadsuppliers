const { getProductById } = require('./productService');
const { calcTieredPrice } = require('../utils/helpers');

// cart stored in session as { items: [{productId, qty}] }
function getCart(session){
  if(!session.cart) session.cart={items:[]};
  if(!Array.isArray(session.cart.items)) session.cart.items=[];
  return session.cart;
}

async function addToCart(session, productId, qty){
  const cart=getCart(session);
  const product=await getProductById(productId);
  if(!product) throw new Error('Product not found');
  if(product.is_active!==1 || product.is_archived===1 || product.is_hidden===1) throw new Error('Product unavailable');
  qty = parseInt(qty,10);
  if(isNaN(qty) || qty < product.min_order_qty) qty=product.min_order_qty;
  // enforce increment
  const inc=product.qty_increment||1;
  if(qty % inc !==0) qty = Math.ceil(qty/inc)*inc;
  if(product.stock!==null && qty > product.stock) throw new Error('Insufficient stock');
  const existing=cart.items.find(i=>i.productId===productId);
  if(existing){
    let newQty=existing.qty+qty;
    if(newQty % inc !==0) newQty=Math.ceil(newQty/inc)*inc;
    if(newQty < product.min_order_qty) newQty=product.min_order_qty;
    if(product.stock!==null && newQty>product.stock) throw new Error('Insufficient stock');
    existing.qty=newQty;
  } else {
    cart.items.push({productId, qty});
  }
  return cart;
}
function removeFromCart(session, productId){
  const cart=getCart(session);
  cart.items=cart.items.filter(i=>i.productId!==productId);
  return cart;
}
async function updateQty(session, productId, qty){
  const cart=getCart(session);
  const product=await getProductById(productId);
  if(!product) throw new Error('Product not found');
  qty=parseInt(qty,10);
  if(isNaN(qty) || qty<=0){ return removeFromCart(session, productId); }
  if(qty < product.min_order_qty) throw new Error(`Minimum order quantity is ${product.min_order_qty}`);
  const inc=product.qty_increment||1;
  if(qty % inc !==0) throw new Error(`Quantity must be in increments of ${inc}`);
  if(product.stock!==null && qty>product.stock) throw new Error('Insufficient stock');
  const it=cart.items.find(i=>i.productId===productId);
  if(!it) throw new Error('Item not in cart');
  it.qty=qty;
  return cart;
}
async function enrichCart(session){
  const cart=getCart(session);
  let subtotal=0;
  let enriched=[];
  for(const it of cart.items){
    const p=await getProductById(it.productId);
    if(!p){ continue; }
    const unitPrice=calcTieredPrice(p.price, p.tiers, it.qty);
    const lineTotal=unitPrice*it.qty;
    subtotal+=lineTotal;
    enriched.push({product:p, qty:it.qty, unitPrice, lineTotal});
  }
  // filter out missing
  // update session to remove missing products
  cart.items=enriched.map(e=>({productId:e.product.id, qty:e.qty}));
  return {items: enriched, subtotal};
}
async function cartCount(session){
  const cart=getCart(session);
  return cart.items.reduce((s,i)=>s+i.qty,0);
}
function clearCart(session){
  session.cart={items:[]};
}
module.exports={getCart,addToCart,removeFromCart,updateQty,enrichCart,cartCount,clearCart};
