const adminAuth = requireRoleSession('admin');
if (adminAuth) {
  initAdminDashboard(adminAuth);
}

function initAdminDashboard(auth) {
  const DEPARTMENTS = ['IT', 'CT', 'ECE', 'PT', 'RPT', 'E&I', 'AERO', 'AUTO'];

  const state = {
    staffList: [],
    users: [],
    rooms: [],
    requests: [],
    issues: [],
    notifications: []
  };

  document.getElementById('admin-avatar').src = auth.user.avatar_url || '';
  document.getElementById('admin-name').textContent = auth.user.name;
  document.getElementById('admin-id').textContent = `${auth.user.identifier} • Admin`;
  document.getElementById('logout-btn').addEventListener('click', () => {
    clearAuth('admin');
    window.location.href = '/login/admin';
  });

  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
      document.getElementById('tab-requests').classList.toggle('hidden', tab !== 'requests');
      document.getElementById('tab-issues').classList.toggle('hidden', tab !== 'issues');
      document.getElementById('tab-rooms').classList.toggle('hidden', tab !== 'rooms');
      document.getElementById('tab-users').classList.toggle('hidden', tab !== 'users');
    });
  });

  document.getElementById('refresh-all-btn').addEventListener('click', refreshAll);
  document.getElementById('add-room-btn').addEventListener('click', () => openRoomFormModal(null));
  document.getElementById('admin-room-search').addEventListener('input', renderRoomsTable);
  document.getElementById('add-student-btn').addEventListener('click', () => openUserFormModal(null, 'student'));
  document.getElementById('add-staff-btn').addEventListener('click', () => openUserFormModal(null, 'staff'));
  document.getElementById('admin-user-role-filter').addEventListener('change', renderUsersTable);
  document.getElementById('admin-user-search').addEventListener('input', renderUsersTable);

  async function refreshAll() {
    try {
      const [overviewRes, staffRes, reqRes, issueRes, roomRes, usersRes] = await Promise.all([
        apiFetch('admin', '/api/admin/overview'),
        apiFetch('admin', '/api/staff?department=Maintenance'),
        apiFetch('admin', '/api/requests'),
        apiFetch('admin', '/api/issues'),
        apiFetch('admin', '/api/rooms'),
        apiFetch('admin', '/api/users')
      ]);

      const s = overviewRes.summary;
      document.getElementById('kpi-total-rooms').textContent = s.totalRooms;
      document.getElementById('kpi-avail-rooms').textContent = s.availableRooms;
      document.getElementById('kpi-pending-requests').textContent = s.pendingRequests;
      document.getElementById('kpi-open-issues').textContent = s.openIssues;

      state.notifications = overviewRes.notifications || [];
      state.staffList = staffRes.staff || [];
      state.users = usersRes.users || [];
      state.requests = reqRes.requests || [];
      state.issues = issueRes.issues || [];
      state.rooms = roomRes.rooms || [];

      renderNotifications();
      renderRequestsTable();
      renderIssuesTable();
      renderRoomsTable();
      renderUsersTable();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function renderNotifications() {
    const wrap = document.getElementById('admin-notifications-wrap');
    const list = document.getElementById('admin-notifications-list');
    if (!state.notifications.length) {
      wrap.classList.add('hidden');
      return;
    }
    wrap.classList.remove('hidden');
    list.innerHTML = state.notifications.map((n) => {
      const msg = String(n.message || '');
      const isCancelled = msg.startsWith('Class Cancelled:');
      const isRescheduled = msg.startsWith('Class Rescheduled:');
      const titleText = isCancelled
        ? 'Class Cancellation Alert'
        : isRescheduled
          ? 'Class Rescheduled Alert'
          : 'Booking Conflict Alert';
      return `
      <div class="alert-banner">
        <div style="flex:1;min-width:240px;">
          <div style="font-weight:700;color:var(--yellow-text);">${titleText}</div>
          <div style="font-size:0.88rem;margin-top:0.2rem;">${escapeHtml(n.message)}</div>
        </div>
        <div style="display:flex;gap:0.45rem;flex-wrap:wrap;">
          ${n.request_id && n.booking_status === 'Approved'
            ? `<button type="button" class="btn btn-primary btn-sm notif-resched-btn" data-req-id="${n.request_id}">Reschedule</button>
               <button type="button" class="btn btn-danger btn-sm notif-cancel-btn" data-req-id="${n.request_id}">Cancel Booking</button>`
            : ''
          }
          <button type="button" class="btn btn-secondary btn-sm notif-resolve-btn" data-id="${n.id}">Dismiss</button>
        </div>
      </div>
    `;
    }).join('');

    list.querySelectorAll('.notif-resched-btn').forEach((btn) => {
      const req = state.requests.find((r) => r.id === Number(btn.dataset.reqId));
      if (req) btn.addEventListener('click', () => openRescheduleModal(req));
    });
    list.querySelectorAll('.notif-cancel-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await cancelBooking(Number(btn.dataset.reqId));
      });
    });
    list.querySelectorAll('.notif-resolve-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await apiFetch('admin', `/api/notifications/${btn.dataset.id}/resolve`, { method: 'POST' });
        refreshAll();
      });
    });
  }

  async function cancelBooking(requestId) {
    try {
      await apiFetch('admin', `/api/requests/${requestId}/cancel`, { method: 'PATCH' });
      showToast('Booking cancelled', 'success');
      refreshAll();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function openRescheduleModal(req) {
    const freeRooms = state.rooms.filter((r) => r.status !== 'Under Maintenance');
    const roomOpts = freeRooms.map((r) =>
      `<option value="${r.id}" ${r.id === req.room_id ? 'selected' : ''}>${escapeHtml(r.name)} (${escapeHtml(r.status)})</option>`
    ).join('');

    openModal(`Reschedule Booking #${req.id}`, `
      <form id="resched-form">
        <div class="form-group">
          <label class="form-label" for="rs-room">Classroom / Lab</label>
          <select id="rs-room" class="select">${roomOpts}</select>
        </div>
        <div class="form-group">
          <label class="form-label" for="rs-date">Date</label>
          <input id="rs-date" class="input" type="date" value="${escapeHtml(req.booking_date)}" required />
        </div>
        <div class="form-grid">
          <div class="form-group">
            <label class="form-label" for="rs-from">From Time</label>
            <input id="rs-from" class="input" type="time" value="${escapeHtml(req.from_time)}" required />
          </div>
          <div class="form-group">
            <label class="form-label" for="rs-to">To Time</label>
            <input id="rs-to" class="input" type="time" value="${escapeHtml(req.to_time)}" required />
          </div>
        </div>
        <div id="rs-err" class="alert-banner hidden" style="background:var(--red-soft);border-color:#fca5a5;border-left-color:var(--red);color:var(--red-text);font-size:0.86rem;"></div>
        <button type="submit" class="btn btn-primary" style="width:100%;">Save Rescheduled Booking</button>
      </form>
    `);

    document.getElementById('resched-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('rs-err');
      errEl.classList.add('hidden');
      try {
        await apiFetch('admin', `/api/requests/${req.id}/reschedule`, {
          method: 'PATCH',
          body: JSON.stringify({
            room_id: Number(document.getElementById('rs-room').value),
            booking_date: document.getElementById('rs-date').value,
            from_time: document.getElementById('rs-from').value,
            to_time: document.getElementById('rs-to').value
          })
        });
        closeModal();
        showToast('Booking rescheduled successfully!', 'success');
        refreshAll();
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
      }
    });
  }

  function renderRequestsTable() {
    const container = document.getElementById('admin-requests-list');
    if (!state.requests.length) {
      container.innerHTML = `<p style="color:var(--muted);margin:0;">No classroom requests found.</p>`;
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
              <th>Subject &amp; Staff</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${state.requests.map((r) => `
              <tr>
                <td>
                  <strong>${escapeHtml(r.student_name)}</strong>
                  <div style="font-size:0.78rem;color:var(--muted);">${escapeHtml(r.student_reg_no)}</div>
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
                  <div>${escapeHtml(r.subject_title)} (${escapeHtml(r.semester)})</div>
                  <div style="font-size:0.78rem;color:var(--muted);">Staff: ${escapeHtml(r.staff_name)}</div>
                </td>
                <td>
                  ${statusBadge(r.status)}
                  ${r.open_high_issues > 0 ? `<div style="margin-top:0.2rem;">${statusBadge('Under Maintenance')}</div>` : ''}
                </td>
                <td>
                  <div style="display:flex;gap:0.4rem;flex-wrap:wrap;">
                    ${r.status === 'Pending'
                      ? `<button type="button" class="btn btn-success btn-sm adm-decide-btn" data-id="${r.id}" data-decision="Approved">Approve</button>
                         <button type="button" class="btn btn-danger btn-sm adm-decide-btn" data-id="${r.id}" data-decision="Rejected">Reject</button>`
                      : ''
                    }
                    ${r.status === 'Approved'
                      ? `<button type="button" class="btn btn-secondary btn-sm adm-resched-btn" data-id="${r.id}">Reschedule</button>
                         <button type="button" class="btn btn-danger btn-sm adm-cancel-btn" data-id="${r.id}">Cancel</button>`
                      : ''
                    }
                  </div>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;

    container.querySelectorAll('.adm-decide-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await apiFetch('admin', `/api/requests/${btn.dataset.id}/decision`, {
            method: 'PATCH',
            body: JSON.stringify({ decision: btn.dataset.decision })
          });
          showToast(`Request ${btn.dataset.decision.toLowerCase()}!`, 'success');
          refreshAll();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    container.querySelectorAll('.adm-resched-btn').forEach((btn) => {
      const req = state.requests.find((r) => r.id === Number(btn.dataset.id));
      if (req) btn.addEventListener('click', () => openRescheduleModal(req));
    });

    container.querySelectorAll('.adm-cancel-btn').forEach((btn) => {
      btn.addEventListener('click', () => cancelBooking(Number(btn.dataset.id)));
    });
  }

  function renderIssuesTable() {
    const container = document.getElementById('admin-issues-list');
    if (!state.issues.length) {
      container.innerHTML = `<p style="color:var(--muted);margin:0;">No maintenance issues reported.</p>`;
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
              <th>Image</th>
              <th>Assign Staff</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            ${state.issues.map((i) => `
              <tr>
                <td>
                  <strong>${escapeHtml(i.room_name)}</strong>
                  <div style="font-size:0.78rem;color:var(--muted);">By ${escapeHtml(i.student_name)} (${escapeHtml(i.student_reg_no)})</div>
                </td>
                <td>
                  <div><strong>${escapeHtml(i.category)}</strong></div>
                  <div style="margin-top:0.2rem;">${statusBadge(i.priority)}</div>
                </td>
                <td style="max-width:240px;">${escapeHtml(i.description)}</td>
                <td>
                  ${i.image_path
                    ? `<img src="${escapeHtml(i.image_path)}" class="issue-thumb" alt="Issue image" onclick="viewImageModal('${escapeHtml(i.image_path)}', '${escapeHtml(i.room_name)}')" />`
                    : `<span style="font-size:0.8rem;color:var(--muted);">No image</span>`
                  }
                </td>
                <td>
                  <select class="select issue-assign-select" data-id="${i.id}" style="min-width:170px;">
                    ${(() => {
                      const hasMaint = state.staffList.length > 0;
                      const existingOutside =
                        i.assigned_staff_id && !state.staffList.some((st) => st.id === i.assigned_staff_id);
                      let opts = `<option value="">${hasMaint ? '-- Unassigned --' : 'No maintenance staff available'}</option>`;
                      if (existingOutside) {
                        opts += `<option value="${i.assigned_staff_id}" selected>${escapeHtml(i.assigned_staff_name || 'Assigned Staff')}</option>`;
                      }
                      opts += state.staffList.map((st) => `
                        <option value="${st.id}" ${i.assigned_staff_id === st.id ? 'selected' : ''}>
                          ${escapeHtml(st.name)} (${escapeHtml(st.department || 'Maintenance')})
                        </option>
                      `).join('');
                      return opts;
                    })()}
                  </select>
                </td>
                <td>
                  <select class="select issue-status-select" data-id="${i.id}" style="min-width:135px;">
                    <option value="Pending" ${i.status === 'Pending' ? 'selected' : ''}>Pending</option>
                    <option value="In Progress" ${i.status === 'In Progress' ? 'selected' : ''}>In Progress</option>
                    <option value="Completed" ${i.status === 'Completed' ? 'selected' : ''}>Completed</option>
                  </select>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;

    container.querySelectorAll('.issue-assign-select').forEach((sel) => {
      sel.addEventListener('change', async () => {
        try {
          await apiFetch('admin', `/api/issues/${sel.dataset.id}`, {
            method: 'PATCH',
            body: JSON.stringify({ assigned_staff_id: sel.value ? Number(sel.value) : null })
          });
          showToast('Maintenance staff assigned!', 'success');
          refreshAll();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    container.querySelectorAll('.issue-status-select').forEach((sel) => {
      sel.addEventListener('change', async () => {
        try {
          const res = await apiFetch('admin', `/api/issues/${sel.dataset.id}`, {
            method: 'PATCH',
            body: JSON.stringify({ status: sel.value })
          });
          showToast(`Issue marked ${sel.value}`, 'success');
          if (res.room && res.room.status === 'Free' && sel.value === 'Completed') {
            showToast(`${res.room.name} automatically returned to Free!`, 'info');
          }
          refreshAll();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  }

  function renderRoomsTable() {
    const q = document.getElementById('admin-room-search').value.trim().toLowerCase();
    const filtered = q
      ? state.rooms.filter((r) =>
          r.name.toLowerCase().includes(q) ||
          r.code.toLowerCase().includes(q) ||
          r.complex.toLowerCase().includes(q) ||
          (r.department || '').toLowerCase().includes(q)
        )
      : state.rooms;

    const container = document.getElementById('admin-rooms-list');
    container.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Room</th>
              <th>Location</th>
              <th>Capacity</th>
              <th>Facilities</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${filtered.map((r) => `
              <tr>
                <td>
                  <strong>${escapeHtml(r.name)}</strong>
                  <div style="font-size:0.75rem;color:var(--muted);">${escapeHtml(r.code)}</div>
                </td>
                <td>${escapeHtml(r.complex)}${r.department ? ' • ' + escapeHtml(r.department) : ''} • ${escapeHtml(r.floor)}</td>
                <td><strong>${r.capacity}</strong></td>
                <td style="font-size:0.82rem;">
                  Smart Board: <strong>${r.smart_board ? 'Yes' : 'No'}</strong><br/>
                  Whiteboard: <strong>${r.whiteboard ? 'Yes' : 'No'}</strong> &middot;
                  Projector: <strong>${r.projector ? 'Yes' : 'No'}</strong>
                  ${r.other_facilities ? `<div style="color:var(--muted);">Other: <strong>${escapeHtml(r.other_facilities)}</strong></div>` : ''}
                </td>
                <td>${statusBadge(r.status)}</td>
                <td>
                  <div style="display:flex;gap:0.4rem;">
                    <button type="button" class="btn btn-secondary btn-sm edit-room-btn" data-id="${r.id}">Edit Classroom</button>
                    <button type="button" class="btn btn-danger btn-sm del-room-btn" data-id="${r.id}">Delete</button>
                  </div>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;

    container.querySelectorAll('.edit-room-btn').forEach((btn) => {
      const room = state.rooms.find((r) => r.id === Number(btn.dataset.id));
      if (room) btn.addEventListener('click', () => openRoomFormModal(room));
    });

    container.querySelectorAll('.del-room-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await apiFetch('admin', `/api/rooms/${btn.dataset.id}`, { method: 'DELETE' });
          showToast('Classroom deleted', 'success');
          refreshAll();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  }

  function openRoomFormModal(room) {
    const isEdit = Boolean(room);
    const deptOpts = DEPARTMENTS.map((d) => `<option value="${d}" ${room && room.department === d ? 'selected' : ''}>${d}</option>`).join('');

    openModal(isEdit ? `Edit ${room.name}` : 'Add New Classroom / Lab', `
      <form id="room-crud-form">
        <div class="form-grid">
          <div class="form-group">
            <label class="form-label" for="rm-complex">Complex</label>
            <select id="rm-complex" class="select">
              <option value="LHC" ${!room || room.complex === 'LHC' ? 'selected' : ''}>LHC</option>
              <option value="RLHC" ${room && room.complex === 'RLHC' ? 'selected' : ''}>RLHC</option>
              <option value="Department" ${room && room.complex === 'Department' ? 'selected' : ''}>Department</option>
            </select>
          </div>
          <div class="form-group" id="rm-dept-wrap">
            <label class="form-label" for="rm-dept">Department</label>
            <select id="rm-dept" class="select">${deptOpts}</select>
          </div>
        </div>
        <div class="form-grid">
          <div class="form-group">
            <label class="form-label" for="rm-floor">Floor</label>
            <select id="rm-floor" class="select">
              <option value="Ground Floor" ${room && room.floor === 'Ground Floor' ? 'selected' : ''}>Ground Floor</option>
              <option value="First Floor" ${room && room.floor === 'First Floor' ? 'selected' : ''}>First Floor</option>
              <option value="Second Floor" ${room && room.floor === 'Second Floor' ? 'selected' : ''}>Second Floor</option>
              <option value="Third Floor" ${room && room.floor === 'Third Floor' ? 'selected' : ''}>Third Floor</option>
              <option value="2nd Floor" ${room && room.floor === '2nd Floor' ? 'selected' : ''}>2nd Floor (Dept Lab)</option>
              <option value="3rd Floor" ${room && room.floor === '3rd Floor' ? 'selected' : ''}>3rd Floor (Dept Lab)</option>
            </select>
          </div>
          <div class="form-group">
            <label class="form-label" for="rm-number">Room Number</label>
            <input id="rm-number" class="input" type="text" value="${room ? escapeHtml(room.room_number) : '008'}" required />
          </div>
        </div>
        <div class="form-grid">
          <div class="form-group">
            <label class="form-label" for="rm-name">Room Display Name</label>
            <input id="rm-name" class="input" type="text" value="${room ? escapeHtml(room.name) : ''}" placeholder="e.g. LHC Ground Floor - 008" />
          </div>
          <div class="form-group">
            <label class="form-label" for="rm-cap">Capacity</label>
            <input id="rm-cap" class="input" type="number" min="1" value="${room ? room.capacity : 60}" required />
          </div>
        </div>
        <div class="form-group">
          <label class="form-label" for="rm-status">Base Availability Status</label>
          <select id="rm-status" class="select">
            <option value="Free" ${!room || room.base_status === 'Free' ? 'selected' : ''}>Free</option>
            <option value="Occupied" ${room && room.base_status === 'Occupied' ? 'selected' : ''}>Occupied</option>
          </select>
        </div>
        <div class="facility-chips" style="margin-bottom:0.9rem;">
          <label class="chip-toggle"><input type="checkbox" id="rm-smart" ${room && room.smart_board ? 'checked' : ''} /> Smart Board</label>
          <label class="chip-toggle"><input type="checkbox" id="rm-white" ${!room || room.whiteboard ? 'checked' : ''} /> Whiteboard</label>
          <label class="chip-toggle"><input type="checkbox" id="rm-proj" ${!room || room.projector ? 'checked' : ''} /> Projector</label>
        </div>
        <div class="form-group">
          <label class="form-label" for="rm-other">Other Facilities</label>
          <input id="rm-other" class="input" type="text" value="${room ? escapeHtml(room.other_facilities || '') : ''}" placeholder="e.g. AC, Podium Mic, Audio System" />
        </div>
        <button type="submit" class="btn btn-primary" style="width:100%;">${isEdit ? 'Save Changes' : 'Create Classroom'}</button>
      </form>
    `);

    const complexSel = document.getElementById('rm-complex');
    const deptWrap = document.getElementById('rm-dept-wrap');
    const toggleDept = () => {
      deptWrap.classList.toggle('hidden', complexSel.value !== 'Department');
    };
    complexSel.addEventListener('change', toggleDept);
    toggleDept();

    document.getElementById('room-crud-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = {
        complex: complexSel.value,
        department: complexSel.value === 'Department' ? document.getElementById('rm-dept').value : null,
        floor: document.getElementById('rm-floor').value,
        room_number: document.getElementById('rm-number').value.trim(),
        name: document.getElementById('rm-name').value.trim(),
        capacity: Number(document.getElementById('rm-cap').value),
        base_status: document.getElementById('rm-status').value,
        smart_board: document.getElementById('rm-smart').checked,
        whiteboard: document.getElementById('rm-white').checked,
        projector: document.getElementById('rm-proj').checked,
        other_facilities: document.getElementById('rm-other').value.trim()
      };

      try {
        if (isEdit) {
          await apiFetch('admin', `/api/rooms/${room.id}`, { method: 'PUT', body: JSON.stringify(payload) });
          showToast('Classroom updated!', 'success');
        } else {
          await apiFetch('admin', '/api/rooms', { method: 'POST', body: JSON.stringify(payload) });
          showToast('Classroom added!', 'success');
        }
        closeModal();
        refreshAll();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  }

  function renderUsersTable() {
    const roleFilter = document.getElementById('admin-user-role-filter').value;
    const q = document.getElementById('admin-user-search').value.trim().toLowerCase();

    const filtered = state.users.filter((u) => {
      if (roleFilter && u.role !== roleFilter) return false;
      if (!q) return true;
      return (
        u.name.toLowerCase().includes(q) ||
        u.identifier.toLowerCase().includes(q) ||
        (u.department || '').toLowerCase().includes(q)
      );
    });

    const container = document.getElementById('admin-users-list');
    if (!filtered.length) {
      container.innerHTML = `<p style="color:var(--muted);margin:0;">No users match the filter.</p>`;
      return;
    }

    container.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>User</th>
              <th>Role</th>
              <th>Register No / Staff ID</th>
              <th>Department</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${filtered.map((u) => `
              <tr>
                <td>
                  <div style="display:flex;align-items:center;gap:0.6rem;">
                    <img src="${escapeHtml(u.avatar_url || '')}" alt="" style="width:32px;height:32px;border-radius:50%;border:1px solid var(--border);" />
                    <strong>${escapeHtml(u.name)}</strong>
                  </div>
                </td>
                <td><span class="badge ${u.role === 'student' ? 'badge-info' : u.role === 'staff' ? 'badge-approved' : 'badge-pending'}">${escapeHtml(u.role.toUpperCase())}</span></td>
                <td><strong>${escapeHtml(u.identifier)}</strong></td>
                <td>${escapeHtml(u.department || '—')}</td>
                <td>
                  <div style="display:flex;gap:0.4rem;">
                    ${u.role !== 'admin'
                      ? `<button type="button" class="btn btn-secondary btn-sm edit-user-btn" data-id="${u.id}">Edit</button>
                         <button type="button" class="btn btn-danger btn-sm del-user-btn" data-id="${u.id}">Delete</button>`
                      : `<span style="font-size:0.8rem;color:var(--muted);">Protected</span>`
                    }
                  </div>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;

    container.querySelectorAll('.edit-user-btn').forEach((btn) => {
      const user = state.users.find((u) => u.id === Number(btn.dataset.id));
      if (user) btn.addEventListener('click', () => openUserFormModal(user, user.role));
    });

    container.querySelectorAll('.del-user-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await apiFetch('admin', `/api/users/${btn.dataset.id}`, { method: 'DELETE' });
          showToast('User deleted', 'success');
          refreshAll();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  }

  function openUserFormModal(user, defaultRole = 'student') {
    const isEdit = Boolean(user);
    const activeRole = user ? user.role : defaultRole;
    const allStaffDepts = [...DEPARTMENTS, 'Maintenance', 'AV & IT Support'];

    const renderDeptOptions = (roleVal, selectedDept) => {
      const list = roleVal === 'staff' ? allStaffDepts : DEPARTMENTS;
      return list.map((d) => `<option value="${d}" ${selectedDept === d ? 'selected' : ''}>${d}</option>`).join('');
    };

    openModal(isEdit ? `Edit ${user.name}` : `Add New ${activeRole === 'staff' ? 'Staff' : 'Student'}`, `
      <form id="user-crud-form">
        <div class="form-grid">
          <div class="form-group">
            <label class="form-label" for="usr-role">Role</label>
            <select id="usr-role" class="select" ${isEdit ? 'disabled' : ''}>
              <option value="student" ${activeRole === 'student' ? 'selected' : ''}>Student</option>
              <option value="staff" ${activeRole === 'staff' ? 'selected' : ''}>Staff</option>
            </select>
          </div>
          <div class="form-group">
            <label class="form-label" for="usr-dept">Department</label>
            <select id="usr-dept" class="select" required>
              ${renderDeptOptions(activeRole, user ? user.department : 'IT')}
            </select>
          </div>
        </div>
        <div class="form-group">
          <label class="form-label" for="usr-name">Full Name</label>
          <input id="usr-name" class="input" type="text" value="${user ? escapeHtml(user.name) : ''}" placeholder="e.g. Ananya Krishnan" required />
        </div>
        <div class="form-group">
          <label class="form-label" id="usr-id-label" for="usr-identifier">${activeRole === 'staff' ? 'Staff ID' : 'Register Number'}</label>
          <input id="usr-identifier" class="input" type="text" value="${user ? escapeHtml(user.identifier) : ''}" placeholder="${activeRole === 'staff' ? 'e.g. STF201' : 'e.g. 2024IT105'}" required />
        </div>
        <div class="form-group">
          <label class="form-label" for="usr-password">${isEdit ? 'New Password (leave blank to keep current)' : 'Password'}</label>
          <input id="usr-password" class="input" type="password" placeholder="${isEdit ? 'Optional new password' : 'Minimum 4 characters'}" ${isEdit ? '' : 'required'} minlength="4" />
        </div>
        <div id="usr-err" class="alert-banner hidden" style="background:var(--red-soft);border-color:#fca5a5;border-left-color:var(--red);color:var(--red-text);font-size:0.86rem;"></div>
        <button type="submit" class="btn btn-primary" style="width:100%;">${isEdit ? 'Save User Changes' : 'Create User'}</button>
      </form>
    `);

    const roleSel = document.getElementById('usr-role');
    const deptSel = document.getElementById('usr-dept');
    const idLabel = document.getElementById('usr-id-label');
    const idInput = document.getElementById('usr-identifier');

    roleSel.addEventListener('change', () => {
      const r = roleSel.value;
      deptSel.innerHTML = renderDeptOptions(r, deptSel.value);
      idLabel.textContent = r === 'staff' ? 'Staff ID' : 'Register Number';
      idInput.placeholder = r === 'staff' ? 'e.g. STF201' : 'e.g. 2024IT105';
    });

    document.getElementById('user-crud-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('usr-err');
      errEl.classList.add('hidden');
      const payload = {
        role: roleSel.value,
        name: document.getElementById('usr-name').value.trim(),
        identifier: idInput.value.trim(),
        department: deptSel.value,
        password: document.getElementById('usr-password').value
      };

      try {
        if (isEdit) {
          await apiFetch('admin', `/api/users/${user.id}`, { method: 'PUT', body: JSON.stringify(payload) });
          showToast('User updated!', 'success');
        } else {
          await apiFetch('admin', '/api/users', { method: 'POST', body: JSON.stringify(payload) });
          showToast(`${payload.role === 'staff' ? 'Staff' : 'Student'} added! They can log in immediately.`, 'success');
        }
        closeModal();
        refreshAll();
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
      }
    });
  }

  refreshAll();
}
