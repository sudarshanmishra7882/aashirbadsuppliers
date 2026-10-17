const ejs=require('ejs');
const path=require('path');

function activeFromPath(p){
  if(p==='/'||p==='') return 'home';
  if(p.startsWith('/shop')||p.startsWith('/product')) return 'shop';
  if(p.startsWith('/cart')||p.startsWith('/checkout')) return 'cart';
  if(p.startsWith('/track')) return 'track';
  if(p.startsWith('/services')) return 'services';
  if(p.startsWith('/contact')) return 'contact';
  if(p.startsWith('/privacy')||p.startsWith('/terms')||p.startsWith('/shipping')||p.startsWith('/cancellation')||p.startsWith('/returns')) return 'policies';
  return '';
}

async function renderWithLayout(res, view, data={}, layout='layout'){
  const viewsDir=path.join(__dirname,'../../views');
  data.cartCount = data.cartCount ?? (res.locals.cartCount||0);
  data.q = data.q || '';
  data.active = data.active || activeFromPath(res.req ? res.req.path : '');
  if(typeof data.csrfToken==='undefined') data.csrfToken = res.locals.csrfToken||'';
  if(typeof data.flash === 'undefined') data.flash = res.locals.flash || null;
  const body = await ejs.renderFile(path.join(viewsDir, view+'.ejs'), data, {async:true});
  const full = await ejs.renderFile(path.join(viewsDir, layout+'.ejs'), {...data, body}, {async:true});
  res.send(full);
}
async function renderAdmin(res, view, data={}, active='dashboard'){
  const viewsDir=path.join(__dirname,'../../views');
  const adminData = {...data, active, admin: data.admin || res.locals.admin || {username:'Admin'}, flash: res.locals.flash || null, csrfToken: res.locals.csrfToken||''};
  const body = await ejs.renderFile(path.join(viewsDir, 'admin/'+view+'.ejs'), adminData, {async:true});
  const full = await ejs.renderFile(path.join(viewsDir, 'admin/layout_admin.ejs'), {...adminData, body, active}, {async:true});
  res.send(full);
}
module.exports={renderWithLayout, renderAdmin};
