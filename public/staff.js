const staffAuth = requireRoleSession('staff');
if (staffAuth) {
  initStaffDashboard(staffAuth);
}

function initStaffDashboard(auth) {
  document.getElementById('staff-avatar').src = auth.user.avatar_url || '';
  document.getElementById('staff-name').textContent = auth.user.name;
  document.getElementById('staff-id').textContent = `${auth.user.identifier} • ${auth.user.department || 'Staff'}`;
  document.getElementById('logout-btn').addEventListener('click', () => {
    clearAuth('staff');
    window.location.href = '/login/staff';
  });

  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
      document.getElementById('tab-requests').classList.toggle('hidden', tab !== 'requests');
      document.getElementById('tab-tasks').classList.toggle('hidden', tab !== 'tasks');
    });
  });

  document.getElementById('refresh-req-btn').addEventListener('click', loadStaffRequests);
  document.getElementById('refresh-tasks-btn').addEventListener('click', loadStaffTasks);

  async function loadStaffRequests() {
    try {
      const data = await apiFetch('staff', '/api/requests');
      const requests = data.requests || [];
      document.getElementById('kpi-total-req').textContent = requests.length;
      document.getElementById('kpi-pending-req').textContent = requests.filter((r) => r.status === 'Pending').length;

      const container = document.getElementById('staff-requests-list');
      if (!requests.length) {
        container.innerHTML = `<p style="color:var(--muted);margin:0;">No classroom requests currently name you.</p>`;
        return;
      }

      container.innerHTML = `
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Student</th>
                <th>Room</th>
                <th>Date &amp; Time</th>
                <th>Subject &amp; Sem</th>
                <th>Status</th>
                <th>Respond</th>
              </tr>
            </thead>
            <tbody>
              ${requests.map((r) => `
                <tr>
                  <td>
                    <strong>${escapeHtml(r.student_name)}</strong>
                    <div style="font-size:0.78rem;color:var(--muted);">${escapeHtml(r.student_reg_no)} • ${escapeHtml(r.student_department || '')}</div>
                  </td>
                  <td>
                    <strong>${escapeHtml(r.room_name)}</strong>
                    <div style="font-size:0.78rem;color:var(--muted);">${escapeHtml(r.room_complex)} • ${escapeHtml(r.room_floor)}</div>
                  </td>
                  <td>
                    <div>${escapeHtml(r.booking_date)}</div>
                    <div style="font-size:0.8rem;color:var(--muted);">${escapeHtml(r.from_time)} – ${escapeHtml(r.to_time)}</div>
                  </td>
                  <td>
                    <div>${escapeHtml(r.subject_title)}</div>
                    <div style="font-size:0.78rem;color:var(--muted);">${escapeHtml(r.semester)}</div>
                  </td>
                  <td>${statusBadge(r.status)}
                    ${r.decision_note ? `<div style="font-size:0.74rem;color:var(--muted);margin-top:0.2rem;">${escapeHtml(r.decision_note)}</div>` : ''}
                  </td>
                  <td>
                    ${r.status === 'Pending'
                      ? `<div style="display:flex;gap:0.4rem;flex-wrap:wrap;">
                           <button type="button" class="btn btn-success btn-sm staff-decide-btn" data-id="${r.id}" data-decision="Approved">Approve</button>
                           <button type="button" class="btn btn-danger btn-sm staff-decide-btn" data-id="${r.id}" data-decision="Rejected">Reject</button>
                           <button type="button" class="btn btn-secondary btn-sm staff-resched-btn" data-id="${r.id}">Reschedule</button>
                         </div>`
                      : r.status === 'Approved'
                        ? `<div style="display:flex;gap:0.4rem;flex-wrap:wrap;">
                             <button type="button" class="btn btn-secondary btn-sm staff-resched-btn" data-id="${r.id}">Reschedule</button>
                             <button type="button" class="btn btn-danger btn-sm staff-cancel-btn" data-id="${r.id}">Cancel Class</button>
                           </div>`
                        : `<span style="font-size:0.8rem;color:var(--muted);">${escapeHtml(r.decision_note || r.status)}</span>`
                    }
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;

      container.querySelectorAll('.staff-decide-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          try {
            await apiFetch('staff', `/api/requests/${btn.dataset.id}/decision`, {
              method: 'PATCH',
              body: JSON.stringify({ decision: btn.dataset.decision })
            });
            showToast(`Request ${btn.dataset.decision.toLowerCase()}!`, 'success');
            loadStaffRequests();
          } catch (err) {
            showToast(err.message, 'error');
            btn.disabled = false;
          }
        });
      });

      container.querySelectorAll('.staff-cancel-btn').forEach((btn) => {
        const booking = requests.find((r) => r.id === Number(btn.dataset.id));
        if (booking) {
          btn.addEventListener('click', () => openCancelClassModal(booking));
        }
      });

      container.querySelectorAll('.staff-resched-btn').forEach((btn) => {
        const booking = requests.find((r) => r.id === Number(btn.dataset.id));
        if (booking) {
          btn.addEventListener('click', () => openStaffRescheduleModal(booking));
        }
      });
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function openStaffRescheduleModal(booking) {
    openModal(`Reschedule Class — ${booking.room_name}`, `
      <p style="margin-top:0;color:var(--muted);font-size:0.9rem;">
        <strong>${escapeHtml(booking.subject_title)}</strong> (${escapeHtml(booking.semester)}) &middot;
        Student: <strong>${escapeHtml(booking.student_name)}</strong>
      </p>
      <form id="staff-resched-form">
        <div class="form-group">
          <label class="form-label" for="st-rs-date">Date</label>
          <input id="st-rs-date" class="input" type="date" value="${escapeHtml(booking.booking_date)}" required />
        </div>
        <div class="form-grid">
          <div class="form-group">
            <label class="form-label" for="st-rs-from">From Time</label>
            <input id="st-rs-from" class="input" type="time" value="${escapeHtml(booking.from_time)}" required />
          </div>
          <div class="form-group">
            <label class="form-label" for="st-rs-to">To Time</label>
            <input id="st-rs-to" class="input" type="time" value="${escapeHtml(booking.to_time)}" required />
          </div>
        </div>
        <div id="st-rs-err" class="alert-banner hidden" style="background:var(--red-soft);border-color:#fca5a5;border-left-color:var(--red);color:var(--red-text);font-size:0.86rem;"></div>
        <div style="display:flex;gap:0.6rem;justify-content:flex-end;">
          <button type="button" class="btn btn-secondary" onclick="closeModal()">Cancel</button>
          <button type="submit" id="st-rs-submit" class="btn btn-primary">Save New Time</button>
        </div>
      </form>
    `);

    document.getElementById('staff-resched-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('st-rs-err');
      const submitBtn = document.getElementById('st-rs-submit');
      errEl.classList.add('hidden');
      submitBtn.disabled = true;
      try {
        await apiFetch('staff', `/api/requests/${booking.id}/reschedule`, {
          method: 'PATCH',
          body: JSON.stringify({
            booking_date: document.getElementById('st-rs-date').value,
            from_time: document.getElementById('st-rs-from').value,
            to_time: document.getElementById('st-rs-to').value
          })
        });
        closeModal();
        showToast('Class rescheduled! Student and Admin have been notified.', 'success');
        loadStaffRequests();
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
        submitBtn.disabled = false;
      }
    });
  }

  function openCancelClassModal(booking) {
    openModal('Confirm Cancel Class', `
      <p style="margin-top:0;color:var(--muted);font-size:0.92rem;">
        Are you sure you want to cancel <strong>${escapeHtml(booking.subject_title)}</strong> in
        <strong>${escapeHtml(booking.room_name)}</strong> on <strong>${escapeHtml(booking.booking_date)}</strong>
        (${escapeHtml(booking.from_time)} – ${escapeHtml(booking.to_time)})?
      </p>
      <p style="font-size:0.85rem;color:var(--muted);margin-bottom:0.9rem;">
        This will make the room <strong>Free</strong> again and notify both the student and Admin.
      </p>
      <form id="staff-cancel-form">
        <div class="form-group">
          <label class="form-label" for="cancel-reason">Reason (optional)</label>
          <textarea id="cancel-reason" class="textarea" placeholder="e.g. Faculty unavailable due to urgent meeting"></textarea>
        </div>
        <div style="display:flex;gap:0.6rem;justify-content:flex-end;">
          <button type="button" class="btn btn-secondary" onclick="closeModal()">Keep Booking</button>
          <button type="submit" id="confirm-cancel-btn" class="btn btn-danger">Confirm Cancel Class</button>
        </div>
      </form>
    `);

    document.getElementById('staff-cancel-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const submitBtn = document.getElementById('confirm-cancel-btn');
      submitBtn.disabled = true;
      try {
        await apiFetch('staff', `/api/requests/${booking.id}/cancel`, {
          method: 'PATCH',
          body: JSON.stringify({ reason: document.getElementById('cancel-reason').value.trim() })
        });
        closeModal();
        showToast('Class cancelled. Room is now Free and student & admin were notified.', 'success');
        loadStaffRequests();
      } catch (err) {
        showToast(err.message, 'error');
        submitBtn.disabled = false;
      }
    });
  }

  async function loadStaffTasks() {
    try {
      const data = await apiFetch('staff', '/api/issues');
      const tasks = data.issues || [];
      document.getElementById('kpi-total-tasks').textContent = tasks.length;
      document.getElementById('kpi-open-tasks').textContent = tasks.filter((t) => t.status !== 'Completed').length;

      const container = document.getElementById('staff-tasks-list');
      if (!tasks.length) {
        container.innerHTML = `<p style="color:var(--muted);margin:0;">No maintenance tasks are currently assigned to you.</p>`;
        return;
      }

      container.innerHTML = `
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Room</th>
                <th>Category &amp; Priority</th>
                <th>Description</th>
                <th>Photo</th>
                <th>Reported By</th>
                <th>Status</th>
                <th>Update Status</th>
              </tr>
            </thead>
            <tbody>
              ${tasks.map((t) => `
                <tr>
                  <td>
                    <strong>${escapeHtml(t.room_name)}</strong>
                    <div style="font-size:0.78rem;color:var(--muted);">${escapeHtml(t.room_complex)} • ${escapeHtml(t.room_floor)}</div>
                  </td>
                  <td>
                    <div><strong>${escapeHtml(t.category)}</strong></div>
                    <div style="margin-top:0.2rem;">${statusBadge(t.priority)}</div>
                  </td>
                  <td style="max-width:250px;">${escapeHtml(t.description)}</td>
                  <td>
                    ${t.image_path
                      ? `<img src="${escapeHtml(t.image_path)}" class="issue-thumb" alt="Issue photo" onclick="viewImageModal('${escapeHtml(t.image_path)}', '${escapeHtml(t.room_name)}')" />`
                      : `<span style="font-size:0.8rem;color:var(--muted);">No image</span>`
                    }
                  </td>
                  <td>
                    <div>${escapeHtml(t.student_name)}</div>
                    <div style="font-size:0.78rem;color:var(--muted);">${escapeHtml(t.student_reg_no)}</div>
                  </td>
                  <td>${statusBadge(t.status)}</td>
                  <td>
                    <select class="select task-status-select" data-id="${t.id}" style="min-width:140px;">
                      <option value="Pending" ${t.status === 'Pending' ? 'selected' : ''}>Pending</option>
                      <option value="In Progress" ${t.status === 'In Progress' ? 'selected' : ''}>In Progress</option>
                      <option value="Completed" ${t.status === 'Completed' ? 'selected' : ''}>Completed</option>
                    </select>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;

      container.querySelectorAll('.task-status-select').forEach((sel) => {
        sel.addEventListener('change', async () => {
          try {
            const res = await apiFetch('staff', `/api/issues/${sel.dataset.id}`, {
              method: 'PATCH',
              body: JSON.stringify({ status: sel.value })
            });
            showToast(`Task updated to ${sel.value}`, 'success');
            if (res.room && res.room.status === 'Free' && sel.value === 'Completed') {
              showToast(`${res.room.name} is now Free again!`, 'info');
            }
            loadStaffTasks();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      });
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  loadStaffRequests();
  loadStaffTasks();
}
