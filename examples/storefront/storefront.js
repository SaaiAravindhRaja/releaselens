const form = document.querySelector('#coupon-form');

if (form) {
  const input = form.querySelector('#coupon');
  const message = form.querySelector('#coupon-message');
  const discount = document.querySelector('.discount');
  const total = document.querySelector('#order-total');

  form.addEventListener('submit', event => {
    event.preventDefault();
    const code = input.value.trim().toUpperCase();
    const valid = code === 'FORMA10';
    discount.hidden = !valid;
    total.textContent = valid ? '$43.20' : '$48.00';
    input.setAttribute('aria-invalid', String(!valid));
    message.dataset.error = String(!valid);
    message.textContent = valid
      ? 'Forma10 applied. You saved $4.80.'
      : code ? 'That code is not recognised. Try FORMA10.' : 'Enter a code to apply a discount.';
  });
}
