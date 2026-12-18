const auth = requireRoleSession('student');
if (auth) {
  initStudentDashboard(auth);
}

function initStudentDashboard(auth) {
  const DEPARTMENTS = ['IT', 'CT', 'ECE', 'PT', 'RPT', 'E&I', 'AERO', 'AUTO'];

  const state = {
    activeMenu: 'classrooms',
    selectedComplex: 'LHC',
    selectedDepartment: null,
    floorWiseOpen: false,
    rooms: [],
    staffList: [],
    requests: [],
    issues: []
  };

  // Top bar user info
  document.getElementById('student-avatar').src = auth.user.avatar_url || '';
  document.getElementById('student-name').textContent = auth.user.name;
  document.getElementById('student-reg').textContent = `${auth.user.identifier} • ${auth.user.department || 'Student'}`;
  document.getElementById('logout-btn').addEventListener('click', () => {
    clearAuth('student');
    window.location.href = '/login/student';
  });

  // Top-left menu switching: Classrooms vs Raised Complaints
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      const view = btn.dataset.view;
      state.activeMenu = view;
      document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
      document.getElementById('view-classrooms').classList.toggle('hidden', view !== 'classrooms');
      document.getElementById('view-complaints').classList.toggle('hidden', view !== 'complaints');
      if (view === 'complaints') loadComplaints();
    });
  });

  // Populate scrollable Department dropdown
  const deptMenu = document.getElementById('dept-dropdown');
  deptMenu.innerHTML = DEPARTMENTS.map((dept) => `
    <button type="button" class="dept-option" data-dept="${dept}">
      <span>${dept} Department</span>
      <span style="font-size:0.75rem;color:var(--muted);">2nd &amp; 3rd Floor Labs</span>
    </button>
  `).join('');

  const optLhc = document.getElementById('opt-lhc');
  const optRlhc = document.getElementById('opt-rlhc');
  const optDept = document.getElementById('opt-department');

  function updateComplexButtons() {
    optLhc.classList.toggle('active', state.selectedComplex === 'LHC');
    optRlhc.classList.toggle('active', state.selectedComplex === 'RLHC');
    optDept.classList.toggle('active', state.selectedComplex === 'Department');
    document.getElementById('dept-card-title').innerHTML = state.selectedComplex === 'Department' && state.selectedDepartment
      ? `Department: ${escapeHtml(state.selectedDepartment)} &#9662;`
      : 'Department &#9662;';
  }

  optLhc.addEventListener('click', () => {
    deptMenu.classList.remove('open');
    state.selectedComplex = 'LHC';
    state.selectedDepartment = null;
    state.floorWiseOpen = false;
    updateComplexButtons();
    loadComplexRooms();
  });

  optRlhc.addEventListener('click', () => {
    deptMenu.classList.remove('open');
    state.selectedComplex = 'RLHC';
    state.selectedDepartment = null;
    state.floorWiseOpen = false;
    updateComplexButtons();
    loadComplexRooms();
  });

  optDept.addEventListener('click', (e) => {
    e.stopPropagation();
    deptMenu.classList.toggle('open');
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.dept-dropdown-wrap')) {
      deptMenu.classList.remove('open');
    }
  });

  deptMenu.querySelectorAll('.dept-option').forEach((btn) => {
    btn.addEventListener('click', () => {
      const dept = btn.dataset.dept;
      state.selectedComplex = 'Department';
      state.selectedDepartment = dept;
      // Department view shows 2nd & 3rd floor labs immediately
      state.floorWiseOpen = true;
      deptMenu.classList.remove('open');
      deptMenu.querySelectorAll('.dept-option').forEach((o) => o.classList.toggle('active', o.dataset.dept === dept));
      updateComplexButtons();
      loadComplexRooms();
    });
  });

  // View Floor Wise button
  const floorBtn = document.getElementById('view-floor-wise-btn');
  floorBtn.addEventListener('click', () => {
    state.floorWiseOpen = !state.floorWiseOpen;
    renderFloorCards();
  });

  // Facility chip styling
  [
    ['filter-smartboard', 'chip-smartboard'],
    ['filter-whiteboard', 'chip-whiteboard'],
    ['filter-projector', 'chip-projector']
  ].forEach(([chkId, chipId]) => {
    const chk = document.getElementById(chkId);
    chk.addEventListener('change', () => {
      document.getElementById(chipId).classList.toggle('active', chk.checked);
    });
  });

  // Search bar handlers
  document.getElementById('search-btn').addEventListener('click', runSearch);
  document.getElementById('search-query').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') runSearch();
  });
  document.getElementById('search-reset-btn').addEventListener('click', clearSearch);
  document.getElementById('close-search-btn').addEventListener('click', clearSearch);
  document.getElementById('refresh-complaints-btn').addEventListener('click', loadComplaints);

  function clearSearch() {
    document.getElementById('search-query').value = '';
    document.getElementById('search-capacity').value = '';
    ['filter-smartboard', 'filter-whiteboard', 'filter-projector'].forEach((id) => {
      document.getElementById(id).checked = false;
    });
    ['chip-smartboard', 'chip-whiteboard', 'chip-projector'].forEach((id) => {
      document.getElementById(id).classList.remove('active');
    });
    document.getElementById('search-results-card').classList.add('hidden');
  }

  async function runSearch() {
    const q = document.getElementById('search-query').value.trim();
    const minCap = document.getElementById('search-capacity').value.trim();
    const smartBoard = document.getElementById('filter-smartboard').checked;
    const whiteboard = document.getElementById('filter-whiteboard').checked;
    const projector = document.getElementById('filter-projector').checked;

    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (minCap !== '') params.set('minCapacity', minCap);
    if (smartBoard) params.set('smartBoard', '1');
    if (whiteboard) params.set('whiteboard', '1');
    if (projector) params.set('projector', '1');

    try {
      const data = await apiFetch('student', `/api/rooms?${params.toString()}`);
      const card = document.getElementById('search-results-card');
      const grid = document.getElementById('search-results-grid');
      document.getElementById('search-results-title').textContent = `Search Results (${data.rooms.length} found)`;
      card.classList.remove('hidden');

      if (!data.rooms.length) {
        grid.innerHTML = `<p style="color:var(--muted);margin:0;">No classrooms found</p>`;
        return;
      }

      grid.innerHTML = data.rooms.map((r) => {
        const badge = statusBadge(r.status);
        const canReq = r.status === 'Free';
        return `
          <div class="floor-card" style="display:flex;flex-direction:column;gap:0.5rem;">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:0.5rem;">
              <div>
                <div style="font-weight:700;">${escapeHtml(r.name)}</div>
                <div style="font-size:0.8rem;color:var(--muted);">${escapeHtml(r.complex)}${r.department ? ' • ' + escapeHtml(r.department) : ''} • ${escapeHtml(r.floor)}</div>
              </div>
              ${badge}
            </div>
            <div style="font-size:0.84rem;color:var(--muted);">
              Capacity: <strong>${r.capacity}</strong> &middot;
              Smart Board: <strong>${r.smart_board ? 'Yes' : 'No'}</strong> &middot;
              Whiteboard: <strong>${r.whiteboard ? 'Yes' : 'No'}</strong> &middot;
              Projector: <strong>${r.projector ? 'Yes' : 'No'}</strong>
              ${r.other_facilities ? `<div>Other Facilities: <strong>${escapeHtml(r.other_facilities)}</strong></div>` : ''}
            </div>
            <div style="margin-top:auto;display:flex;gap:0.5rem;flex-wrap:wrap;">
              ${canReq
                ? `<button type="button" class="btn btn-primary btn-sm search-req-btn" data-id="${r.id}">Request Classroom</button>`
                : `<button type="button" class="btn btn-secondary btn-sm" disabled>${r.status === 'Under Maintenance' ? 'Under Maintenance' : 'Occupied'}</button>`
              }
              ${r.canRaiseIssue
                ? `<button type="button" class="btn btn-warning btn-sm search-issue-btn" data-id="${r.id}">Raise an Issue</button>`
                : ''
              }
            </div>
          </div>
        `;
      }).join('');

      grid.querySelectorAll('.search-req-btn').forEach((btn) => {
        const room = data.rooms.find((x) => x.id === Number(btn.dataset.id));
        btn.addEventListener('click', () => openRequestModal(room));
      });
      grid.querySelectorAll('.search-issue-btn').forEach((btn) => {
        const room = data.rooms.find((x) => x.id === Number(btn.dataset.id));
        btn.addEventListener('click', () => openIssueModal(room));
      });
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function loadComplexRooms() {
    const params = new URLSearchParams();
    params.set('complex', state.selectedComplex);
    if (state.selectedComplex === 'Department' && state.selectedDepartment) {
      params.set('department', state.selectedDepartment);
    }

    try {
      const data = await apiFetch('student', `/api/rooms?${params.toString()}`);
      state.rooms = data.rooms;

      const labelEl = document.getElementById('active-complex-label');
      if (state.selectedComplex === 'LHC') labelEl.textContent = 'Lecture Hall Complex (LHC)';
      else if (state.selectedComplex === 'RLHC') labelEl.textContent = 'Rajam Lecture Hall Complex (RLHC)';
      else labelEl.textContent = `${state.selectedDepartment} Department Labs (2nd & 3rd Floor)`;

      document.getElementById('avail-ratio').textContent = `${data.summary.availableRooms} / ${data.summary.totalRooms}`;
      floorBtn.classList.toggle('hidden', state.selectedComplex === 'Department');
      renderFloorCards();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function renderFloorCards() {
    const container = document.getElementById('floors-container');
    const hint = document.getElementById('floor-wise-hint');

    if (state.selectedComplex !== 'Department') {
      floorBtn.textContent = state.floorWiseOpen ? 'Hide Floor Wise' : 'View Floor Wise';
      hint.classList.toggle('hidden', state.floorWiseOpen);
      container.classList.toggle('hidden', !state.floorWiseOpen);
      if (!state.floorWiseOpen) return;
    } else {
      hint.classList.add('hidden');
      container.classList.remove('hidden');
    }

    const grouped = new Map();
    for (const room of state.rooms) {
      if (!grouped.has(room.floor)) grouped.set(room.floor, []);
      grouped.get(room.floor).push(room);
    }

    if (grouped.size === 0) {
      container.innerHTML = `<div class="card">No rooms found in this section.</div>`;
      return;
    }

    container.innerHTML = Array.from(grouped.entries()).map(([floorName, rooms]) => {
      const freeCount = rooms.filter((r) => r.status === 'Free').length;
      return `
        <div class="floor-card">
          <div class="floor-header">
            <span class="floor-title">${escapeHtml(floorName)}</span>
            <span style="font-size:0.8rem;color:var(--muted);font-weight:600;">${freeCount} / ${rooms.length} Free</span>
          </div>
          <div class="room-icons-grid">
            ${rooms.map((r) => {
              const cls = r.status === 'Free' ? 'free' : r.status === 'Occupied' ? 'occupied' : 'maintenance';
              const shortLabel = r.status === 'Free' ? 'Free' : r.status === 'Occupied' ? 'Occupied' : 'Maint.';
              return `
                <button type="button" class="room-icon-btn ${cls}" data-room-id="${r.id}" title="${escapeHtml(r.name)} (${escapeHtml(r.status)})">
                  <span class="room-icon-num">${escapeHtml(r.room_number)}</span>
                  <span class="room-icon-state">${shortLabel}</span>
                </button>
              `;
            }).join('')}
          </div>
        </div>
      `;
    }).join('');

    container.querySelectorAll('.room-icon-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const room = state.rooms.find((r) => r.id === Number(btn.dataset.roomId));
        if (room) handleRoomTap(room);
      });
    });
  }

  function handleRoomTap(room) {
    if (room.status === 'Occupied') {
      showToast(`${room.name} is Occupied`, 'error');
      return;
    }
    if (room.status === 'Under Maintenance') {
      openModal(room.name, `
        <div class="alert-banner" style="margin-bottom:0.75rem;">
          <div>
            <strong>This classroom is under maintenance</strong>
            <div style="font-size:0.85rem;color:var(--yellow-text);margin-top:0.2rem;">
              A high-priority maintenance issue is currently open. Requests are disabled until resolved.
            </div>
          </div>
        </div>
        <div style="font-size:0.9rem;color:var(--muted);">
          Capacity: <strong>${room.capacity}</strong> &middot;
          Smart Board: <strong>${room.smart_board ? 'Yes' : 'No'}</strong> &middot;
          Whiteboard: <strong>${room.whiteboard ? 'Yes' : 'No'}</strong>
        </div>
      `);
      return;
    }

    // Free room details
    openModal(`${room.name} — Details`, `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:1rem;">
        <span style="color:var(--muted);font-size:0.9rem;">${escapeHtml(room.complex)}${room.department ? ' • ' + escapeHtml(room.department) : ''} • ${escapeHtml(room.floor)}</span>
        ${statusBadge(room.status)}
      </div>
      <div class="form-grid" style="background:var(--surface-2);padding:0.9rem;border-radius:10px;border:1px solid var(--border);margin-bottom:1.1rem;">
        <div><span style="font-size:0.78rem;color:var(--muted);">Capacity</span><div style="font-weight:700;">${room.capacity} Seats</div></div>
        <div><span style="font-size:0.78rem;color:var(--muted);">Smart Board</span><div style="font-weight:700;">${room.smart_board ? 'Yes' : 'No'}</div></div>
        <div><span style="font-size:0.78rem;color:var(--muted);">Whiteboard</span><div style="font-weight:700;">${room.whiteboard ? 'Yes' : 'No'}</div></div>
        <div><span style="font-size:0.78rem;color:var(--muted);">Projector</span><div style="font-weight:700;">${room.projector ? 'Yes' : 'No'}</div></div>
        ${room.other_facilities ? `<div style="grid-column:1 / -1;"><span style="font-size:0.78rem;color:var(--muted);">Other Facilities</span><div style="font-weight:700;">${escapeHtml(room.other_facilities)}</div></div>` : ''}
      </div>
      <div style="display:flex;gap:0.65rem;flex-wrap:wrap;">
        <button type="button" id="modal-req-btn" class="btn btn-primary" style="flex:1;">Request Classroom</button>
        ${room.canRaiseIssue ? `<button type="button" id="modal-issue-btn" class="btn btn-warning">Raise an Issue</button>` : ''}
      </div>
    `);

    document.getElementById('modal-req-btn').addEventListener('click', () => openRequestModal(room));
    const issueBtn = document.getElementById('modal-issue-btn');
    if (issueBtn) issueBtn.addEventListener('click', () => openIssueModal(room));
  }

  function openRequestModal(room) {
    const today = new Date().toISOString().slice(0, 10);
    const hasStaff = state.staffList.length > 0;
    const staffOptions = hasStaff
      ? state.staffList
          .map((s) => `<option value="${s.id}">${escapeHtml(s.name)} (${escapeHtml(s.department || 'Faculty')})</option>`)
          .join('')
      : `<option value="">No staff available for ${escapeHtml(auth.user.department || 'your department')}</option>`;

    openModal(`Request ${room.name}`, `
      <form id="classroom-request-form">
        <div class="form-group">
          <label class="form-label" for="req-date">Date</label>
          <input id="req-date" class="input" type="date" value="${today}" required />
        </div>
        <div class="form-grid">
          <div class="form-group">
            <label class="form-label" for="req-from">From Time</label>
            <input id="req-from" class="input" type="time" value="10:00" required />
          </div>
          <div class="form-group">
            <label class="form-label" for="req-to">To Time</label>
            <input id="req-to" class="input" type="time" value="11:00" required />
          </div>
        </div>
        <div class="form-group">
          <label class="form-label" for="req-sem">Semester</label>
          <select id="req-sem" class="select" required>
            <option value="Semester 1">Semester 1</option>
            <option value="Semester 2">Semester 2</option>
            <option value="Semester 3">Semester 3</option>
            <option value="Semester 4">Semester 4</option>
            <option value="Semester 5" selected>Semester 5</option>
            <option value="Semester 6">Semester 6</option>
            <option value="Semester 7">Semester 7</option>
            <option value="Semester 8">Semester 8</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label" for="req-subject">Subject Title</label>
          <input id="req-subject" class="input" type="text" placeholder="e.g. Operating Systems Lab" required />
        </div>
        <div class="form-group">
          <label class="form-label" for="req-staff">Staff Name (${escapeHtml(auth.user.department || 'Department')} Staff)</label>
          <select id="req-staff" class="select" required ${hasStaff ? '' : 'disabled'}>
            ${staffOptions}
          </select>
        </div>
        <div id="req-error" class="alert-banner hidden" style="background:var(--red-soft);border-color:#fca5a5;border-left-color:var(--red);color:var(--red-text);font-size:0.86rem;"></div>
        <button type="submit" id="req-submit-btn" class="btn btn-primary" style="width:100%;" ${hasStaff ? '' : 'disabled'}>Submit Request to Staff &amp; Admin</button>
      </form>
    `);

    document.getElementById('classroom-request-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('req-error');
      const submitBtn = document.getElementById('req-submit-btn');
      errEl.classList.add('hidden');
      submitBtn.disabled = true;

      try {
        await apiFetch('student', '/api/requests', {
          method: 'POST',
          body: JSON.stringify({
            room_id: room.id,
            booking_date: document.getElementById('req-date').value,
            from_time: document.getElementById('req-from').value,
            to_time: document.getElementById('req-to').value,
            semester: document.getElementById('req-sem').value,
            subject_title: document.getElementById('req-subject').value.trim(),
            staff_id: Number(document.getElementById('req-staff').value)
          })
        });
        closeModal();
        showToast('Classroom request sent to Staff & Admin!', 'success');
        loadRequests();
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
      } finally {
        submitBtn.disabled = false;
      }
    });
  }

  function openIssueModal(room, requestId = null) {
    openModal(`Raise Maintenance Issue — ${room.name}`, `
      <form id="raise-issue-form" enctype="multipart/form-data">
        <div class="form-grid">
          <div class="form-group">
            <label class="form-label" for="issue-category">Category</label>
            <select id="issue-category" class="select" required>
              <option value="Electrical">Electrical</option>
              <option value="Furniture">Furniture</option>
              <option value="Projector">Projector</option>
              <option value="Cleaning">Cleaning</option>
              <option value="Smart Board">Smart Board</option>
              <option value="AC / Ventilation">AC / Ventilation</option>
              <option value="Other">Other</option>
            </select>
          </div>
          <div class="form-group">
            <label class="form-label" for="issue-priority">Priority</label>
            <select id="issue-priority" class="select" required>
              <option value="Low">Low</option>
              <option value="Medium" selected>Medium</option>
              <option value="High">High (Marks room Under Maintenance)</option>
            </select>
          </div>
        </div>
        <div class="form-group">
          <label class="form-label" for="issue-desc">Description of Maintenance Problem</label>
          <textarea id="issue-desc" class="textarea" placeholder="Describe what needs repair or attention..." required></textarea>
        </div>
        <div class="form-group">
          <label class="form-label" for="issue-image">Upload Image (optional)</label>
          <input id="issue-image" class="input" type="file" accept="image/*" />
        </div>
        <div id="issue-error" class="alert-banner hidden" style="background:var(--red-soft);border-color:#fca5a5;border-left-color:var(--red);color:var(--red-text);font-size:0.86rem;"></div>
        <button type="submit" id="issue-submit-btn" class="btn btn-warning" style="width:100%;">Submit Issue to Admin</button>
      </form>
    `);

    document.getElementById('raise-issue-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('issue-error');
      const submitBtn = document.getElementById('issue-submit-btn');
      errEl.classList.add('hidden');
      submitBtn.disabled = true;

      try {
        const fd = new FormData();
        fd.append('room_id', String(room.id));
        if (requestId) fd.append('request_id', String(requestId));
        fd.append('category', document.getElementById('issue-category').value);
        fd.append('priority', document.getElementById('issue-priority').value);
        fd.append('description', document.getElementById('issue-desc').value.trim());
        const fileInput = document.getElementById('issue-image');
        if (fileInput.files && fileInput.files[0]) {
          fd.append('image', fileInput.files[0]);
        }

        const res = await apiFetch('student', '/api/issues', { method: 'POST', body: fd });
        closeModal();
        if (res.underMaintenance) {
          showToast('High-priority issue submitted! Room is now marked Under Maintenance.', 'warning');
        } else {
          showToast('Maintenance issue submitted to Admin!', 'success');
        }
        await Promise.all([loadComplexRooms(), loadRequests(), loadComplaints()]);
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
      } finally {
        submitBtn.disabled = false;
      }
    });
  }

  async function loadRequests() {
    try {
      const data = await apiFetch('student', '/api/requests');
      state.requests = data.requests;
      const container = document.getElementById('student-requests-list');

      if (!data.requests.length) {
        container.innerHTML = `<p style="color:var(--muted);margin:0;">You haven't requested any classrooms yet. Tap a green Free room above to request one.</p>`;
        return;
      }

      container.innerHTML = `
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Room</th>
                <th>Date &amp; Time</th>
                <th>Subject &amp; Sem</th>
                <th>Staff</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              ${data.requests.map((r) => `
                <tr>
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
                  <td>${escapeHtml(r.staff_name)}</td>
                  <td>
                    ${statusBadge(r.status)}
                    ${r.decision_note ? `<div style="font-size:0.74rem;color:var(--muted);margin-top:0.2rem;">${escapeHtml(r.decision_note)}</div>` : ''}
                  </td>
                  <td>
                    ${r.status === 'Approved'
                      ? `<button type="button" class="btn btn-warning btn-sm req-raise-issue-btn" data-req-id="${r.id}" data-room-id="${r.room_id}" data-room-name="${escapeHtml(r.room_name)}">Raise an Issue</button>`
                      : `<span style="font-size:0.78rem;color:var(--muted);">Available after approval</span>`
                    }
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;

      container.querySelectorAll('.req-raise-issue-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          openIssueModal({ id: Number(btn.dataset.roomId), name: btn.dataset.roomName }, Number(btn.dataset.reqId));
        });
      });
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function loadComplaints() {
    try {
      const data = await apiFetch('student', '/api/issues');
      state.issues = data.issues;
      const container = document.getElementById('student-complaints-list');

      if (!data.issues.length) {
        container.innerHTML = `<p style="color:var(--muted);margin:0;">No maintenance complaints raised yet.</p>`;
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
                <th>Assigned Staff</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              ${data.issues.map((i) => `
                <tr>
                  <td>
                    <strong>${escapeHtml(i.room_name)}</strong>
                    <div style="font-size:0.78rem;color:var(--muted);">${escapeHtml(i.room_complex)} • ${escapeHtml(i.room_floor)}</div>
                  </td>
                  <td>
                    <div><strong>${escapeHtml(i.category)}</strong></div>
                    <div style="margin-top:0.2rem;">${statusBadge(i.priority)}</div>
                  </td>
                  <td style="max-width:260px;">${escapeHtml(i.description)}</td>
                  <td>
                    ${i.image_path
                      ? `<img src="${escapeHtml(i.image_path)}" class="issue-thumb" alt="Issue photo" onclick="viewImageModal('${escapeHtml(i.image_path)}', '${escapeHtml(i.room_name)}')" />`
                      : `<span style="font-size:0.8rem;color:var(--muted);">No image</span>`
                    }
                  </td>
                  <td>${i.assigned_staff_name ? escapeHtml(i.assigned_staff_name) : '<span style="color:var(--muted);">Unassigned</span>'}</td>
                  <td>${statusBadge(i.status)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function loadStudentNotifications() {
    try {
      const data = await apiFetch('student', '/api/notifications');
      const notifs = data.notifications || [];
      const wrap = document.getElementById('student-notifications-wrap');
      const list = document.getElementById('student-notifications-list');
      if (!notifs.length) {
        wrap.classList.add('hidden');
        return;
      }
      wrap.classList.remove('hidden');
      list.innerHTML = notifs.map((n) => {
        const isResched = String(n.message || '').startsWith('Class Rescheduled:');
        const style = isResched
          ? 'background:var(--yellow-soft);border-color:#fcd34d;border-left-color:var(--yellow);'
          : 'background:var(--red-soft);border-color:#fca5a5;border-left-color:var(--red);';
        const titleColor = isResched ? 'var(--yellow-text)' : 'var(--red-text)';
        const titleText = isResched ? 'Class Rescheduled Notice' : 'Class Cancellation Notice';
        return `
        <div class="alert-banner" style="${style}">
          <div style="flex:1;min-width:220px;">
            <div style="font-weight:700;color:${titleColor};">${titleText}</div>
            <div style="font-size:0.88rem;margin-top:0.2rem;">${escapeHtml(n.message)}</div>
          </div>
          <button type="button" class="btn btn-secondary btn-sm stu-notif-dismiss" data-id="${n.id}">Dismiss</button>
        </div>
      `;
      }).join('');

      list.querySelectorAll('.stu-notif-dismiss').forEach((btn) => {
        btn.addEventListener('click', async () => {
          await apiFetch('student', `/api/notifications/${btn.dataset.id}/resolve`, { method: 'POST' });
          loadStudentNotifications();
        });
      });
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function init() {
    try {
      const staffRes = await apiFetch('student', '/api/staff');
      state.staffList = staffRes.staff || [];
      await Promise.all([loadComplexRooms(), loadRequests(), loadStudentNotifications()]);
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  init();
}
