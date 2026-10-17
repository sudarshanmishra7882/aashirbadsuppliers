const {describe,it,before}=require('node:test');
const assert=require('node:assert/strict');
const {enrichCart,cartCount}=require('../src/services/cartService');
describe('cartService.enrichCart',()=>{
  it('enriches with tiered price',async()=>{
    const session={cart:{items:[{productId:1,qty:2}]}};
    const {subtotal,items}=await enrichCart(session);
    assert.ok(typeof subtotal==='number');
    assert.ok(items.length>0);
  });
  it('cartCount sums qty',async()=>{
    const session={cart:{items:[{productId:1,qty:3},{productId:2,qty:7}]}};
    assert.equal(await cartCount(session),10);
  });
});
