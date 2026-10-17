document.addEventListener('DOMContentLoaded', () => {
  const csrfMeta = document.querySelector('meta[name="csrf-token"]');
  const csrfToken = csrfMeta ? csrfMeta.getAttribute('content') : '';

  document.querySelectorAll('form[method="POST"], form[method="post"]').forEach((form) => {
    if (csrfToken && !form.querySelector('input[name="_csrf"]')) {
      const input = document.createElement('input');
      input.type = 'hidden';
      input.name = '_csrf';
      input.value = csrfToken;
      form.appendChild(input);
    }
  });

  function updateBadges(count) {
    document.querySelectorAll('.my_cart_quantity').forEach((b) => {
      b.textContent = count;
      if (count > 0) b.classList.remove('d-none');
      else b.classList.add('d-none');
    });
  }

  document.querySelectorAll('form[action^="/api/cart/"]').forEach((form) => {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const btn = form.querySelector('button');
      const orig = btn ? btn.innerHTML : '';
      if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa fa-spinner fa-spin"></i>'; }
      const isAdd = form.action.endsWith('/add');
      try {
        const res = await fetch(form.action, {
          method: 'POST',
          body: new URLSearchParams(fd),
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Requested-With': 'fetch', 'Accept': 'application/json', 'x-csrf-token': csrfToken }
        });
        const data = await res.json();
        if (data.ok) {
          updateBadges(data.count || 0);
          if (isAdd && btn) {
            btn.innerHTML = '<i class="fa fa-check"></i> Added';
            setTimeout(() => { btn.innerHTML = orig; btn.disabled = false; }, 1000);
          } else {
            window.location.reload();
          }
        } else {
          alert(data.error || 'Could not update cart');
          if (btn) { btn.innerHTML = orig; btn.disabled = false; }
        }
      } catch (err) {
        alert('Network error');
        if (btn) { btn.innerHTML = orig; btn.disabled = false; }
      }
    });
  });

  const areaSel = document.querySelector('select[name=deliveryArea]');
  if (areaSel) {
    const feeEl = document.getElementById('feePreview');
    const update = () => {
      const opt = areaSel.selectedOptions[0];
      if (opt && feeEl) feeEl.textContent = 'Rs ' + opt.dataset.fee;
    };
    areaSel.addEventListener('change', update);
    update();
  }
});
