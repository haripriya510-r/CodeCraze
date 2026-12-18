const EYE_ICON_SVG = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>`;
const EYE_OFF_ICON_SVG = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`;

function initLoginForm({ role, redirectTo }) {
  const form = document.getElementById('login-form');
  const idInput = document.getElementById('identifier');
  const pwInput = document.getElementById('password');
  const toggleBtn = document.getElementById('toggle-password');
  const errBox = document.getElementById('login-error');
  const submitBtn = document.getElementById('login-submit');

  if (toggleBtn && pwInput) {
    const syncIcon = () => {
      const visible = pwInput.type === 'text';
      toggleBtn.innerHTML = visible ? EYE_OFF_ICON_SVG : EYE_ICON_SVG;
      toggleBtn.setAttribute('aria-label', visible ? 'Hide password' : 'Show password');
      toggleBtn.setAttribute('title', visible ? 'Hide password' : 'Show password');
      toggleBtn.setAttribute('data-state', visible ? 'visible' : 'hidden');
    };
    syncIcon();
    toggleBtn.addEventListener('click', () => {
      pwInput.type = pwInput.type === 'password' ? 'text' : 'password';
      syncIcon();
    });
  }

  document.querySelectorAll('.demo-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      idInput.value = pill.dataset.id || '';
      pwInput.value = pill.dataset.pw || '';
      errBox.classList.add('hidden');
    });
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errBox.classList.add('hidden');
    submitBtn.disabled = true;
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          role,
          identifier: idInput.value.trim(),
          password: pwInput.value
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Login failed');
      }
      saveAuth(role, data);
      window.location.href = redirectTo;
    } catch (err) {
      errBox.textContent = err.message;
      errBox.classList.remove('hidden');
    } finally {
      submitBtn.disabled = false;
    }
  });
}
