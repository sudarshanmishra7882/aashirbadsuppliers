const {describe,it}=require('node:test');
const assert=require('node:assert/strict');
const {slugify,calcTieredPrice,genOrderRef,sanitizePhone,formatNPR}=require('../src/utils/helpers');
describe('helpers.slugify',()=>{
  it('slugifies name',()=>assert.equal(slugify('Baby Oil 100ml'),'baby-oil-100ml'));
  it('trims and deduplicates dashes',()=>assert.equal(slugify('  Hello -- World  '),'hello-world'));
});
describe('helpers.calcTieredPrice',()=>{
  it('returns base when no tiers',()=>assert.equal(calcTieredPrice(100,[],5),100));
  it('picks tier at/above qty',()=>assert.equal(calcTieredPrice(100,[{min_qty:5,price:90},{min_qty:10,price:80}],7),90));
  it('picks highest tier',()=>assert.equal(calcTieredPrice(100,[{min_qty:5,price:90},{min_qty:10,price:80}],12),80));
});
describe('helpers.genOrderRef',()=>{
  it('matches AS-YYMMDD-XXXX',()=>{
    const r=genOrderRef();
    assert.match(r,/^AS-\d{6}-[A-Z0-9]{4}$/);
  });
});
describe('helpers.sanitizePhone',()=>{
  it('strips non-digits',()=>assert.equal(sanitizePhone('+977 981 234 5678'),'9779812345678'));
});
describe('helpers.formatNPR',()=>{
  it('formats',()=>assert.equal(formatNPR(123.5),'₨ 123.50'));
});
