const {describe,it}=require('node:test');
const assert=require('node:assert/strict');
const {canTransition}=require('../src/services/orderService_a');
describe('order status transitions',()=>{
  it('pending -> confirmed',()=>assert.equal(canTransition('pending','confirmed'),true));
  it('pending -> cancelled',()=>assert.equal(canTransition('pending','cancelled'),true));
  it('delivered -> confirmed is blocked',()=>assert.equal(canTransition('delivered','confirmed'),false));
});
