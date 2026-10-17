const fs = require('fs');
const path = require('path');
const ejs = require('ejs');
const { escapeHtml } = require('./helpers');
const VIEWS_DIR = path.join(__dirname, '../../views');

const HOME_FILE = path.join(__dirname, '../../index.html');
let baseTemplate = null;

function loadTemplate() {
  if (baseTemplate !== null) return baseTemplate;
  let html = fs.readFileSync(HOME_FILE, 'utf8');

  // Drop Odoo runtime scripts (no Odoo backend on localhost) and load Bootstrap JS instead.
  html = html.replace(/<script[^>]*src="\.\/scripts\/web\.assets_frontend_minimal\.min\.js"[^>]*><\/script>/g, '');
  html = html.replace(/<script[^>]*src="\.\/scripts\/web\.assets_frontend_lazy\.min\.js"[^>]*><\/script>/g, '');
  html = html.replace('</body>',
    '<script src="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/js/bootstrap.bundle.min.js"></script>\n' +
    '<script src="/js/app.js"></script>\n</body>');

  // Rewrite static asset paths
  html = html.replace(/"(\.\/)(images|styles|scripts)\//g, '"/$2/');

  // Rewrite page links to live routes
  html = html.replace(/href="\.\/pages\/shop\.html"/g, 'href="/shop"');
  html = html.replace(/href="\.\/pages\/cart\.html"/g, 'href="/cart"');
  html = html.replace(/href="\.\/pages\/our-services\.html"/g, 'href="/services"');
  html = html.replace(/href="\.\/pages\/privacy\.html"/g, 'href="/privacy"');
  html = html.replace(/href="\.\/pages\/[^"]*"/g, 'href="/shop"');

  // Cart quantity badges -> placeholder
  html = html.replace(/<sup class="my_cart_quantity[^"]*">0<\/sup>/g, '<!--CART_BADGE-->');
  // Homepage banner lead paragraph -> editable placeholder
  html = html.replace(/<p class="lead"[^>]*>[\s\S]*?<\/p>/, '<!--HOME_BANNER-->');

  // Featured products section injected before shared blocks
  html = html.replace('<div id="o_shared_blocks"', '<!--FEATURED_PRODUCTS-->\n<div id="o_shared_blocks"');

  baseTemplate = html;
  return baseTemplate;
}

function productCard(p, symbol) {
  const name = escapeHtml(p.name);
  const cat = escapeHtml(p.category_name || '');
  const img = p.image ? p.image.replace('../', '/') : null;
  const price = Number(p.price).toFixed(2);
  const out = p.stock != null && p.stock <= 0;
  const imgHtml = img
    ? `<a href="/product/${encodeURIComponent(p.slug)}"><img src="${img}" class="card-img-top" style="height:180px;object-fit:contain;background:#f8f9fa;padding:8px" alt="${name}"></a>`
    : `<a href="/product/${encodeURIComponent(p.slug)}"><div class="d-flex align-items-center justify-content-center" style="height:180px;background:#f8f9fa"><i class="fa fa-image fa-2x text-muted"></i></div></a>`;
  return `<div class="col-6 col-md-4 col-lg-3">
    <div class="card h-100 border-0 shadow-sm">
      ${imgHtml}
      <div class="card-body d-flex flex-column">
        <h6 class="card-title mb-1"><a href="/product/${encodeURIComponent(p.slug)}" class="text-decoration-none text-dark">${name}</a></h6>
        <div class="small text-muted mb-1">${cat}</div>
        <div class="fw-bold mb-2" style="color:var(--o-color-1,#0F1013)">${symbol} ${price}</div>
        <div class="small text-muted mb-2">Min qty: ${p.min_order_qty}${out ? ' &middot; <span class="text-danger">Out of stock</span>' : ''}</div>
        <form method="POST" action="/api/cart/add" class="mt-auto d-flex gap-1">
          <input type="hidden" name="productId" value="${p.id}">
          <input type="number" name="qty" value="${p.min_order_qty}" min="${p.min_order_qty}" step="${p.qty_increment || 1}" class="form-control form-control-sm" style="max-width:80px" ${out ? 'disabled' : ''}>
          <button class="btn btn-primary btn-sm flex-grow-1" ${out ? 'disabled' : ''}>Add</button>
        </form>
      </div>
    </div>
  </div>`;
}

function featuredSection(products, symbol) {
  const cards = (products || []).map((p) => productCard(p, symbol)).join('\n');
  return `<section class="pt48 pb48 o_colored_level o_cc o_cc1" id="featured-products">
  <div class="container">
    <h2 class="text-center mb-2">Featured Products</h2>
    <p class="text-center text-muted mb-4">A selection of our best-selling wholesale baby care essentials.</p>
    <div class="row g-4">
      ${cards}
    </div>
    <div class="text-center mt-4"><a href="/shop" class="btn btn-primary rounded-pill px-4">View All Products</a></div>
  </div>
</section>
<section class="pt48 pb48 o_colored_level o_cc" id="how-to-order">
  <div class="container">
    <h2 class="text-center mb-4">How to Order</h2>
    <div class="row g-4 text-center">
      <div class="col-md-4">
        <div class="p-3 h-100">
          <i class="fa fa-search fa-2x mb-3"></i>
          <h5>1. Browse Products</h5>
          <p class="text-muted mb-0">Open the Products page, search or filter by category, and check wholesale prices and minimum quantities.</p>
        </div>
      </div>
      <div class="col-md-4">
        <div class="p-3 h-100">
          <i class="fa fa-shopping-cart fa-2x mb-3"></i>
          <h5>2. Add to Cart &amp; Checkout</h5>
          <p class="text-muted mb-0">Add the items you need, review your cart, enter your delivery details, and confirm your order online.</p>
        </div>
      </div>
      <div class="col-md-4">
        <div class="p-3 h-100">
          <i class="fa fa-headphones fa-2x mb-3"></i>
          <h5>3. Get Support</h5>
          <p class="text-muted mb-0">Questions about bulk orders? Call or message us and our team will guide you through the process.</p>
        </div>
      </div>
    </div>
  </div>
</section>`;
}

function cartBadge(count) {
  const hidden = count > 0 ? '' : ' d-none';
  return `<sup class="my_cart_quantity badge bg-primary position-absolute top-0 end-0 mt-n1 me-n1 rounded-pill${hidden}">${count}</sup>`;
}

async function renderHome({ products = [], cartCount = 0, bannerHtml = '', symbol = '\u20A8', csrfToken = '', active = 'home' } = {}) {
  // Render the shared header/footer components so the homepage uses the exact
  // same navigation and footer as every other public page.
  const [headerHtml, footerHtml] = await Promise.all([
    ejs.renderFile(path.join(VIEWS_DIR, 'partials/header.ejs'), { active, cartCount, q: '' }, { async: true }),
    ejs.renderFile(path.join(VIEWS_DIR, 'partials/footer.ejs'), {}, { async: true })
  ]);
  return loadTemplate()
    .replace('<!--SITE_HEADER-->', headerHtml)
    .replace('<!--SITE_FOOTER-->', footerHtml)
    .replace(/<!--CART_BADGE-->/g, cartBadge(cartCount))
    .replace('<!--FEATURED_PRODUCTS-->', featuredSection(products, symbol))
    .replace('<!--HOME_BANNER-->', bannerHtml || '<p class="lead" style="text-align: justify;">Welcome to Aashirbad Suppliers &mdash; trusted wholesale baby products across Nepal.</p>')
    .replace('</head>', `<meta name="csrf-token" content="${escapeHtml(csrfToken)}">\n</head>`);
}

module.exports = { renderHome, loadTemplate, productCard };
