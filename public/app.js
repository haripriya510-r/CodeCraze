// Shared client utilities for auth, API requests, modals, and toasts

function getAuthKey(role) {
  return `campus_auth_${role}`;
}

function saveAuth(role, data) {
  localStorage.setItem(getAuthKey(role), JSON.stringify(data));
}

function getAuth(role) {
  try {
    const raw = localStorage.getItem(getAuthKey(role));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function clearAuth(role) {
  localStorage.removeItem(getAuthKey(role));
}

function requireRoleSession(role) {
  const auth = getAuth(role);
  if (!auth || !auth.token || !auth.user || auth.user.role !== role) {
    window.location.href = `/login/${role}`;
    return null;
  }
  return auth;
}

async function apiFetch(role, url, options = {}) {
  const auth = getAuth(role);
  const headers = new Headers(options.headers || {});
  if (auth && auth.token) {
    headers.set('Authorization', `Bearer ${auth.token}`);
  }
  if (!(options.body instanceof FormData) && !headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    clearAuth(role);
    window.location.href = `/login/${role}`;
    throw new Error('Session expired');
  }
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

function showToast(message, type = 'info') {
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    container.className = 'toast-container';
    document.body.appendChild(container);
  }
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 4200);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function statusBadge(status) {
  const s = String(status || '').toLowerCase();
  let cls = 'badge-info';
  if (['free', 'approved', 'completed'].includes(s)) cls = 'badge-approved';
  else if (['occupied', 'rejected', 'cancelled', 'high'].includes(s)) cls = 'badge-rejected';
  else if (['under maintenance', 'pending', 'medium'].includes(s)) cls = 'badge-pending';
  else if (['in progress', 'low'].includes(s)) cls = 'badge-inprogress';
  return `<span class="badge ${cls}">${escapeHtml(status)}</span>`;
}

function openModal(title, bodyHtml) {
  let backdrop = document.getElementById('global-modal-backdrop');
  if (!backdrop) {
    backdrop = document.createElement('div');
    backdrop.id = 'global-modal-backdrop';
    backdrop.className = 'modal-backdrop';
    backdrop.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true">
        <div class="modal-header">
          <h3 class="modal-title" id="global-modal-title"></h3>
          <button type="button" class="modal-close" id="global-modal-close" aria-label="Close">&times;</button>
        </div>
        <div id="global-modal-body"></div>
      </div>
    `;
    document.body.appendChild(backdrop);
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeModal();
    });
    document.getElementById('global-modal-close').addEventListener('click', closeModal);
  }
  document.getElementById('global-modal-title').textContent = title;
  document.getElementById('global-modal-body').innerHTML = bodyHtml;
  backdrop.classList.add('open');
}

function closeModal() {
  const backdrop = document.getElementById('global-modal-backdrop');
  if (backdrop) backdrop.classList.remove('open');
}

function viewImageModal(src, caption = 'Uploaded Maintenance Image') {
  openModal(caption, `
    <div style="text-align:center;">
      <img src="${escapeHtml(src)}" alt="${escapeHtml(caption)}" style="max-width:100%;max-height:68vh;border-radius:10px;border:1px solid var(--border);" />
    </div>
  `);
}
