const express = require('express');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const multer = require('multer');
const {
  db,
  VALID_DEPARTMENTS,
  hashPassword,
  verifyPassword,
  makeAvatarSvg,
  getInitials,
  inferDepartmentFromRegNo
} = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;
const AUTH_SECRET = process.env.AUTH_SECRET || 'campus-classroom-hackathon-secret-2026';

const UPLOADS_DIR = path.join(__dirname, 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase() || '.png';
    const safeExt = ['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext) ? ext : '.png';
    cb(null, `issue-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${safeExt}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!file.mimetype || file.mimetype.startsWith('image/')) {
      cb(null, true);
    } else {
      cb(new Error('Only image files are allowed'));
    }
  }
});

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use('/uploads', express.static(UPLOADS_DIR));
app.use(express.static(path.join(__dirname, 'public')));

// --- Token Helpers ---
function signToken(payload) {
  const data = Buffer.from(JSON.stringify({ ...payload, exp: Date.now() + 24 * 60 * 60 * 1000 })).toString('base64url');
  const sig = crypto.createHmac('sha256', AUTH_SECRET).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifyToken(token) {
  if (!token || !token.includes('.')) return null;
  const [data, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', AUTH_SECRET).update(data).digest('base64url');
  try {
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
    const payload = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    if (!payload.exp || payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

function authenticate(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : null;
  const payload = verifyToken(token);
  if (!payload) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  const user = db
    .prepare('SELECT id, role, identifier, name, department, avatar_url FROM users WHERE id = ?')
    .get(payload.id);
  if (!user) {
    return res.status(401).json({ error: 'User no longer exists' });
  }
  req.user = user;
  next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Access denied for this role' });
    }
    next();
  };
}

// --- Room Query Helper ---
function getEnrichedRooms(filters = {}) {
  const conditions = [];
  const params = [];

  if (filters.complex) {
    conditions.push('r.complex = ?');
    params.push(String(filters.complex).trim());
  }
  if (filters.department) {
    conditions.push('r.department = ?');
    params.push(String(filters.department).trim());
  }
  if (filters.minCapacity !== null && filters.minCapacity !== undefined && filters.minCapacity !== '') {
    const cap = Number(filters.minCapacity);
    if (!Number.isFinite(cap) || cap < 0) {
      return [];
    }
    if (cap > 0) {
      conditions.push('r.capacity >= ?');
      params.push(cap);
    }
  }
  if (filters.smartBoard) {
    conditions.push('r.smart_board = 1');
  }
  if (filters.whiteboard) {
    conditions.push('r.whiteboard = 1');
  }
  if (filters.projector) {
    conditions.push('r.projector = 1');
  }
  if (filters.q && String(filters.q).trim()) {
    const trimmed = String(filters.q).trim();
    const lower = trimmed.toLowerCase();
    const like = `%${trimmed}%`;
    const orParts = [
      'r.name LIKE ?',
      'r.code LIKE ?',
      'r.room_number LIKE ?',
      "COALESCE(r.department, '') LIKE ?",
      'r.complex LIKE ?',
      'r.floor LIKE ?',
      "COALESCE(r.other_facilities, '') LIKE ?"
    ];
    params.push(like, like, like, like, like, like, like);

    if (lower.includes('smart')) orParts.push('r.smart_board = 1');
    if (lower.includes('white')) orParts.push('r.whiteboard = 1');
    if (lower.includes('project')) orParts.push('r.projector = 1');

    conditions.push(`(${orParts.join(' OR ')})`);
  }

  const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const sql = `
    SELECT
      r.*,
      (
        SELECT COUNT(*)
        FROM issues i
        WHERE i.room_id = r.id
          AND i.priority = 'High'
          AND i.status IN ('Pending', 'In Progress')
      ) AS open_high_issues
    FROM rooms r
    ${whereClause}
    ORDER BY r.complex, COALESCE(r.department, ''), r.floor_order, CAST(r.room_number AS INTEGER), r.room_number
  `;

  const rows = db.prepare(sql).all(...params);
  return rows.map((r) => ({
    ...r,
    other_facilities: r.other_facilities || '',
    smart_board: Boolean(r.smart_board),
    whiteboard: Boolean(r.whiteboard),
    projector: Boolean(r.projector),
    status: r.open_high_issues > 0 ? 'Under Maintenance' : r.base_status
  }));
}

function getRoomById(id) {
  const row = db.prepare(`
    SELECT
      r.*,
      (
        SELECT COUNT(*)
        FROM issues i
        WHERE i.room_id = r.id
          AND i.priority = 'High'
          AND i.status IN ('Pending', 'In Progress')
      ) AS open_high_issues
    FROM rooms r
    WHERE r.id = ?
  `).get(id);
  if (!row) return null;
  return {
    ...row,
    other_facilities: row.other_facilities || '',
    smart_board: Boolean(row.smart_board),
    whiteboard: Boolean(row.whiteboard),
    projector: Boolean(row.projector),
    status: row.open_high_issues > 0 ? 'Under Maintenance' : row.base_status
  };
}

function handleCreateUser(req, res, forcedRole = null) {
  const body = req.body || {};
  const role = forcedRole || body.role;
  const { identifier, name, department, password } = body;

  if (!['student', 'staff'].includes(role)) {
    return res.status(400).json({ error: 'Role must be student or staff' });
  }
  const cleanId = String(identifier || body.register_number || body.staff_id || '').trim();
  const cleanName = String(name || '').trim();
  const cleanDept = String(department || '').trim();
  const cleanPass = String(password || '');

  if (!cleanId || !cleanName || !cleanDept || !cleanPass) {
    return res.status(400).json({ error: 'Name, ID / Register Number, Department, and Password are required' });
  }
  if (cleanPass.length < 4) {
    return res.status(400).json({ error: 'Password must be at least 4 characters long' });
  }
  if (role === 'student' && !VALID_DEPARTMENTS.includes(cleanDept)) {
    return res.status(400).json({ error: `Student department must be one of: ${VALID_DEPARTMENTS.join(', ')}` });
  }

  const dup = db.prepare('SELECT id FROM users WHERE LOWER(identifier) = LOWER(?)').get(cleanId);
  if (dup) {
    return res.status(409).json({
      error: role === 'student' ? 'Register Number already exists.' : 'Staff ID already exists.'
    });
  }

  const palette = role === 'student' ? ['#2563eb', '#4f46e5'] : ['#059669', '#0d9488'];
  const avatar = makeAvatarSvg(getInitials(cleanName), palette[0], palette[1]);
  const info = db.prepare(`
    INSERT INTO users (role, identifier, name, department, avatar_url, password_hash)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(role, cleanId, cleanName, cleanDept, avatar, hashPassword(cleanPass));

  const created = db
    .prepare('SELECT id, role, identifier, name, department, avatar_url, created_at FROM users WHERE id = ?')
    .get(Number(info.lastInsertRowid));
  return res.status(201).json({ user: created });
}

function safeRoute(handler) {
  return (req, res, next) => {
    try {
      const result = handler(req, res, next);
      if (result && typeof result.catch === 'function') {
        result.catch(next);
      }
    } catch (err) {
      next(err);
    }
  };
}

// --- AUTH ROUTES ---
app.post('/api/auth/login', safeRoute((req, res) => {
  const { role, identifier, password } = req.body || {};
  if (!['student', 'staff', 'admin'].includes(role)) {
    return res.status(400).json({ error: 'Invalid role specified' });
  }
  if (!identifier || !password) {
    return res.status(400).json({ error: 'ID / Register Number and Password are required' });
  }

  const user = db
    .prepare('SELECT * FROM users WHERE role = ? AND LOWER(identifier) = LOWER(?)')
    .get(role, String(identifier).trim());

  if (!user || !verifyPassword(String(password), user.password_hash)) {
    return res.status(401).json({ error: 'Invalid credentials for this login portal' });
  }

  const dept = user.department || (user.role === 'student' ? inferDepartmentFromRegNo(user.identifier) : null);
  const token = signToken({ id: user.id, role: user.role, identifier: user.identifier });
  res.json({
    token,
    user: {
      id: user.id,
      role: user.role,
      identifier: user.identifier,
      name: user.name,
      department: dept,
      avatar_url: user.avatar_url
    }
  });
}));

app.get('/api/auth/me', authenticate, safeRoute((req, res) => {
  const dept = req.user.department || (req.user.role === 'student' ? inferDepartmentFromRegNo(req.user.identifier) : null);
  res.json({ user: { ...req.user, department: dept } });
}));

app.get('/api/staff', authenticate, safeRoute((req, res) => {
  const requestedDept = req.query.department ? String(req.query.department).trim() : null;
  let filterDept = requestedDept;
  if (req.user.role === 'student') {
    filterDept = req.user.department || inferDepartmentFromRegNo(req.user.identifier) || '__NONE__';
  }

  let staff;
  if (filterDept) {
    staff = db
      .prepare("SELECT id, identifier, name, department, avatar_url FROM users WHERE role = 'staff' AND UPPER(COALESCE(department, '')) = UPPER(?) ORDER BY name")
      .all(filterDept);
  } else {
    staff = db
      .prepare("SELECT id, identifier, name, department, avatar_url FROM users WHERE role = 'staff' ORDER BY name")
      .all();
  }
  res.json({ staff });
}));

// --- ADMIN USER MANAGEMENT ROUTES ---
app.get('/api/users', authenticate, requireRole('admin'), safeRoute((req, res) => {
  const roleFilter = req.query.role ? String(req.query.role).trim() : null;
  let users;
  if (roleFilter && ['student', 'staff', 'admin'].includes(roleFilter)) {
    users = db
      .prepare('SELECT id, role, identifier, name, department, avatar_url, created_at FROM users WHERE role = ? ORDER BY name')
      .all(roleFilter);
  } else {
    users = db
      .prepare('SELECT id, role, identifier, name, department, avatar_url, created_at FROM users ORDER BY role, name')
      .all();
  }
  res.json({ users });
}));

app.post('/api/users', authenticate, requireRole('admin'), safeRoute((req, res) => handleCreateUser(req, res, null)));
app.post('/api/admin/students', authenticate, requireRole('admin'), safeRoute((req, res) => handleCreateUser(req, res, 'student')));
app.post('/api/admin/staff', authenticate, requireRole('admin'), safeRoute((req, res) => handleCreateUser(req, res, 'staff')));

app.put('/api/users/:id', authenticate, requireRole('admin'), safeRoute((req, res) => {
  const userId = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (!existing) return res.status(404).json({ error: 'User not found' });

  const { role, identifier, name, department, password } = req.body || {};
  const nextRole = role && ['student', 'staff', 'admin'].includes(role) ? role : existing.role;
  const cleanId = identifier !== undefined ? String(identifier).trim() : existing.identifier;
  const cleanName = name !== undefined ? String(name).trim() : existing.name;
  const cleanDept = department !== undefined ? String(department).trim() : existing.department;
  const cleanPass = password !== undefined ? String(password) : '';

  if (!cleanId || !cleanName || !cleanDept) {
    return res.status(400).json({ error: 'Name, ID / Register Number, and Department are required' });
  }
  if (cleanPass && cleanPass.length < 4) {
    return res.status(400).json({ error: 'Password must be at least 4 characters long' });
  }
  if (nextRole === 'student' && !VALID_DEPARTMENTS.includes(cleanDept)) {
    return res.status(400).json({ error: `Student department must be one of: ${VALID_DEPARTMENTS.join(', ')}` });
  }

  const dup = db.prepare('SELECT id FROM users WHERE LOWER(identifier) = LOWER(?) AND id != ?').get(cleanId, userId);
  if (dup) {
    return res.status(409).json({ error: 'Another user with that Register Number / Staff ID already exists.' });
  }

  const nextHash = cleanPass ? hashPassword(cleanPass) : existing.password_hash;
  const palette = nextRole === 'student' ? ['#2563eb', '#4f46e5'] : nextRole === 'staff' ? ['#059669', '#0d9488'] : ['#0f172a', '#334155'];
  const avatar = makeAvatarSvg(getInitials(cleanName), palette[0], palette[1]);

  db.prepare(`
    UPDATE users
    SET role = ?, identifier = ?, name = ?, department = ?, avatar_url = ?, password_hash = ?
    WHERE id = ?
  `).run(nextRole, cleanId, cleanName, cleanDept, avatar, nextHash, userId);

  const updated = db
    .prepare('SELECT id, role, identifier, name, department, avatar_url, created_at FROM users WHERE id = ?')
    .get(userId);
  res.json({ user: updated });
}));

app.delete('/api/users/:id', authenticate, requireRole('admin'), safeRoute((req, res) => {
  const userId = Number(req.params.id);
  if (userId === req.user.id) {
    return res.status(400).json({ error: 'You cannot delete the currently signed-in admin account.' });
  }
  const info = db.prepare('DELETE FROM users WHERE id = ?').run(userId);
  if (info.changes === 0) return res.status(404).json({ error: 'User not found' });
  res.json({ deleted: true });
}));

// --- ROOM ROUTES ---
app.get('/api/rooms', authenticate, (req, res) => {
  try {
    const { complex, department, minCapacity, smartBoard, whiteboard, projector, q } = req.query;
    const rooms = getEnrichedRooms({
      complex: complex || null,
      department: department || null,
      minCapacity: minCapacity !== undefined && minCapacity !== '' ? minCapacity : null,
      smartBoard: smartBoard === 'true' || smartBoard === '1',
      whiteboard: whiteboard === 'true' || whiteboard === '1',
      projector: projector === 'true' || projector === '1',
      q: q || null
    });

    // For students, attach which rooms they currently have Approved bookings for (unlocks "Raise an Issue")
    let approvedRoomIds = new Set();
    if (req.user.role === 'student') {
      const approved = db
        .prepare("SELECT DISTINCT room_id FROM requests WHERE student_id = ? AND status = 'Approved'")
        .all(req.user.id);
      approvedRoomIds = new Set(approved.map((r) => r.room_id));
    }

    const enriched = rooms.map((r) => ({
      ...r,
      canRaiseIssue: approvedRoomIds.has(r.id)
    }));

    const totalRooms = enriched.length;
    const availableRooms = enriched.filter((r) => r.status === 'Free').length;
    const occupiedRooms = enriched.filter((r) => r.status === 'Occupied').length;
    const maintenanceRooms = enriched.filter((r) => r.status === 'Under Maintenance').length;

    res.json({
      rooms: enriched,
      summary: { totalRooms, availableRooms, occupiedRooms, maintenanceRooms }
    });
  } catch (err) {
    console.error('Error querying rooms:', err);
    res.status(500).json({ error: 'Unable to search classrooms right now' });
  }
});

app.post('/api/rooms', authenticate, requireRole('admin'), safeRoute((req, res) => {
  const {
    complex,
    department,
    floor,
    room_number,
    name,
    capacity,
    smart_board,
    whiteboard,
    projector,
    other_facilities,
    base_status
  } = req.body || {};

  if (!['LHC', 'RLHC', 'Department'].includes(complex)) {
    return res.status(400).json({ error: 'Complex must be LHC, RLHC, or Department' });
  }
  if (complex === 'Department' && !department) {
    return res.status(400).json({ error: 'Department is required for Department rooms' });
  }
  if (!floor || !room_number || !capacity) {
    return res.status(400).json({ error: 'Floor, room number, and capacity are required' });
  }

  const floorOrderMap = {
    'Ground Floor': 0,
    'First Floor': 1,
    'Second Floor': 2,
    'Third Floor': 3,
    '2nd Floor': 2,
    '3rd Floor': 3
  };
  const floorOrder = floorOrderMap[floor] ?? 0;
  const cleanNum = String(room_number).trim();
  const codePrefix = complex === 'Department' ? `DEPT-${department}` : `${complex}-${floorOrder === 0 ? 'G' : floorOrder}`;
  const code = `${codePrefix}-${cleanNum}-${Date.now().toString().slice(-3)}`;
  const finalName = (name && String(name).trim()) || (complex === 'Department' ? `${department} Lab ${cleanNum}` : `${complex} ${floor} - ${cleanNum}`);

  const info = db.prepare(`
    INSERT INTO rooms (code, complex, department, floor, floor_order, room_number, name, capacity, smart_board, whiteboard, projector, other_facilities, base_status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    code,
    complex,
    complex === 'Department' ? department : null,
    floor,
    floorOrder,
    cleanNum,
    finalName,
    Number(capacity),
    smart_board ? 1 : 0,
    whiteboard !== false ? 1 : 0,
    projector ? 1 : 0,
    String(other_facilities || '').trim(),
    base_status === 'Occupied' ? 'Occupied' : 'Free'
  );

  const created = getRoomById(Number(info.lastInsertRowid));
  res.status(201).json({ room: created });
}));

app.put('/api/rooms/:id', authenticate, requireRole('admin'), safeRoute((req, res) => {
  const room = getRoomById(Number(req.params.id));
  if (!room) return res.status(404).json({ error: 'Room not found' });

  const {
    complex,
    department,
    floor,
    room_number,
    name,
    capacity,
    smart_board,
    whiteboard,
    projector,
    other_facilities,
    base_status
  } = req.body || {};

  const floorOrderMap = {
    'Ground Floor': 0,
    'First Floor': 1,
    'Second Floor': 2,
    'Third Floor': 3,
    '2nd Floor': 2,
    '3rd Floor': 3
  };
  const nextFloor = floor || room.floor;
  const nextComplex = complex || room.complex;

  db.prepare(`
    UPDATE rooms
    SET complex = ?,
        department = ?,
        floor = ?,
        floor_order = ?,
        room_number = ?,
        name = ?,
        capacity = ?,
        smart_board = ?,
        whiteboard = ?,
        projector = ?,
        other_facilities = ?,
        base_status = ?
    WHERE id = ?
  `).run(
    nextComplex,
    nextComplex === 'Department' ? (department ?? room.department) : null,
    nextFloor,
    floorOrderMap[nextFloor] ?? room.floor_order,
    room_number ?? room.room_number,
    name ?? room.name,
    capacity !== undefined ? Number(capacity) : room.capacity,
    smart_board !== undefined ? (smart_board ? 1 : 0) : (room.smart_board ? 1 : 0),
    whiteboard !== undefined ? (whiteboard ? 1 : 0) : (room.whiteboard ? 1 : 0),
    projector !== undefined ? (projector ? 1 : 0) : (room.projector ? 1 : 0),
    other_facilities !== undefined ? String(other_facilities).trim() : (room.other_facilities || ''),
    base_status === 'Occupied' ? 'Occupied' : 'Free',
    room.id
  );

  res.json({ room: getRoomById(room.id) });
}));

app.delete('/api/rooms/:id', authenticate, requireRole('admin'), safeRoute((req, res) => {
  const info = db.prepare('DELETE FROM rooms WHERE id = ?').run(Number(req.params.id));
  if (info.changes === 0) return res.status(404).json({ error: 'Room not found' });
  res.json({ deleted: true });
}));

// --- CLASSROOM REQUEST ROUTES ---
app.get('/api/requests', authenticate, safeRoute((req, res) => {
  let where = '';
  const params = [];
  if (req.user.role === 'student') {
    where = 'WHERE req.student_id = ?';
    params.push(req.user.id);
  } else if (req.user.role === 'staff') {
    where = 'WHERE req.staff_id = ?';
    params.push(req.user.id);
  }

  const rows = db.prepare(`
    SELECT
      req.*,
      r.code AS room_code,
      r.name AS room_name,
      r.complex AS room_complex,
      r.department AS room_department,
      r.floor AS room_floor,
      r.room_number AS room_number,
      s.name AS student_name,
      s.identifier AS student_reg_no,
      s.department AS student_department,
      st.identifier AS staff_identifier,
      (
        SELECT COUNT(*)
        FROM issues i
        WHERE i.room_id = r.id AND i.priority = 'High' AND i.status IN ('Pending', 'In Progress')
      ) AS open_high_issues
    FROM requests req
    JOIN rooms r ON r.id = req.room_id
    JOIN users s ON s.id = req.student_id
    JOIN users st ON st.id = req.staff_id
    ${where}
    ORDER BY req.created_at DESC, req.id DESC
  `).all(...params);

  res.json({ requests: rows });
}));

app.post('/api/requests', authenticate, requireRole('student'), safeRoute((req, res) => {
  const { room_id, booking_date, from_time, to_time, semester, subject_title, staff_id } = req.body || {};

  if (!room_id || !from_time || !to_time || !semester || !subject_title || !staff_id) {
    return res.status(400).json({ error: 'All classroom request fields are required' });
  }

  const dateStr = booking_date || new Date().toISOString().slice(0, 10);
  if (from_time >= to_time) {
    return res.status(400).json({ error: 'To time must be later than From time' });
  }

  const room = getRoomById(Number(room_id));
  if (!room) return res.status(404).json({ error: 'Classroom not found' });

  if (room.status === 'Under Maintenance') {
    return res.status(400).json({ error: 'This classroom is under maintenance and cannot be requested.' });
  }
  if (room.status === 'Occupied') {
    return res.status(400).json({ error: 'This classroom is currently occupied.' });
  }

  const staff = db.prepare("SELECT id, name, department FROM users WHERE id = ? AND role = 'staff'").get(Number(staff_id));
  if (!staff) {
    return res.status(400).json({ error: 'Please select a valid staff member' });
  }
  const studentDept = req.user.department || inferDepartmentFromRegNo(req.user.identifier);
  if (studentDept && String(staff.department || '').toUpperCase() !== String(studentDept).toUpperCase()) {
    return res.status(400).json({ error: `Please select a staff member from your department (${studentDept}).` });
  }

  // Time conflict check: cannot overlap existing Pending or Approved requests on same room & date
  const conflict = db.prepare(`
    SELECT id, from_time, to_time, subject_title, status
    FROM requests
    WHERE room_id = ?
      AND booking_date = ?
      AND status IN ('Pending', 'Approved')
      AND from_time < ?
      AND to_time > ?
    LIMIT 1
  `).get(room.id, dateStr, to_time, from_time);

  if (conflict) {
    return res.status(409).json({
      error: `Time conflict: ${room.name} already has a ${conflict.status.toLowerCase()} booking (${conflict.from_time} - ${conflict.to_time} for "${conflict.subject_title}").`
    });
  }

  const info = db.prepare(`
    INSERT INTO requests (room_id, student_id, staff_id, staff_name, booking_date, from_time, to_time, semester, subject_title, status, staff_decision, admin_decision)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending', 'Pending', 'Pending')
  `).run(
    room.id,
    req.user.id,
    staff.id,
    staff.name,
    dateStr,
    from_time,
    to_time,
    String(semester).trim(),
    String(subject_title).trim()
  );

  const created = db.prepare('SELECT * FROM requests WHERE id = ?').get(Number(info.lastInsertRowid));
  res.status(201).json({ request: created });
}));

app.patch('/api/requests/:id/decision', authenticate, requireRole('staff', 'admin'), safeRoute((req, res) => {
  const reqId = Number(req.params.id);
  const { decision, note } = req.body || {};
  if (!['Approved', 'Rejected'].includes(decision)) {
    return res.status(400).json({ error: 'Decision must be Approved or Rejected' });
  }

  const existing = db.prepare('SELECT * FROM requests WHERE id = ?').get(reqId);
  if (!existing) return res.status(404).json({ error: 'Request not found' });

  if (req.user.role === 'staff' && existing.staff_id !== req.user.id) {
    return res.status(403).json({ error: 'You can only respond to requests that name you' });
  }

  if (decision === 'Approved') {
    const room = getRoomById(existing.room_id);
    if (room && room.status === 'Under Maintenance') {
      return res.status(400).json({ error: 'Cannot approve: this classroom is currently under maintenance.' });
    }
    const conflict = db.prepare(`
      SELECT id, from_time, to_time, subject_title
      FROM requests
      WHERE id != ?
        AND room_id = ?
        AND booking_date = ?
        AND status = 'Approved'
        AND from_time < ?
        AND to_time > ?
      LIMIT 1
    `).get(existing.id, existing.room_id, existing.booking_date, existing.to_time, existing.from_time);

    if (conflict) {
      return res.status(409).json({
        error: `Cannot approve due to time conflict with "${conflict.subject_title}" (${conflict.from_time} - ${conflict.to_time}).`
      });
    }
  }

  if (req.user.role === 'staff') {
    db.prepare(`
      UPDATE requests
      SET staff_decision = ?, status = ?, decision_note = COALESCE(?, decision_note)
      WHERE id = ?
    `).run(decision, decision, note || null, existing.id);
  } else {
    db.prepare(`
      UPDATE requests
      SET admin_decision = ?, status = ?, decision_note = COALESCE(?, decision_note)
      WHERE id = ?
    `).run(decision, decision, note || null, existing.id);
  }

  const updated = db.prepare('SELECT * FROM requests WHERE id = ?').get(existing.id);
  res.json({ request: updated });
}));

const handleRescheduleRequest = safeRoute((req, res) => {
  const reqId = Number(req.params.id);
  const { room_id, booking_date, from_time, to_time } = req.body || {};
  const existing = db.prepare(`
    SELECT req.*, r.name AS room_name, r.code AS room_code
    FROM requests req
    JOIN rooms r ON r.id = req.room_id
    WHERE req.id = ?
  `).get(reqId);
  if (!existing) return res.status(404).json({ error: 'Request not found' });

  if (req.user.role === 'staff' && existing.staff_id !== req.user.id) {
    return res.status(403).json({ error: 'You can only reschedule classroom requests that belong to you' });
  }
  if (!['Pending', 'Approved'].includes(existing.status)) {
    return res.status(400).json({ error: 'Only pending or approved bookings can be rescheduled' });
  }

  const targetRoomId = room_id ? Number(room_id) : existing.room_id;
  const targetDate = booking_date || existing.booking_date;
  const targetFrom = from_time || existing.from_time;
  const targetTo = to_time || existing.to_time;

  if (targetFrom >= targetTo) {
    return res.status(400).json({ error: 'To time must be later than From time' });
  }

  const room = getRoomById(targetRoomId);
  if (!room) return res.status(404).json({ error: 'Target room not found' });
  if (room.status === 'Under Maintenance') {
    return res.status(400).json({ error: 'Cannot reschedule into a room that is under maintenance' });
  }

  const conflict = db.prepare(`
    SELECT id, from_time, to_time, subject_title, status
    FROM requests
    WHERE id != ?
      AND room_id = ?
      AND booking_date = ?
      AND status IN ('Pending', 'Approved')
      AND from_time < ?
      AND to_time > ?
    LIMIT 1
  `).get(existing.id, targetRoomId, targetDate, targetTo, targetFrom);

  if (conflict) {
    return res.status(409).json({
      error: `Time conflict in ${room.name} on ${targetDate} (${conflict.from_time} - ${conflict.to_time} for "${conflict.subject_title}")`
    });
  }

  const actorLabel = req.user.role === 'staff' ? `Staff (${req.user.name})` : 'Admin';
  const note = `Rescheduled by ${actorLabel}`;

  db.prepare(`
    UPDATE requests
    SET room_id = ?, booking_date = ?, from_time = ?, to_time = ?, decision_note = ?
    WHERE id = ?
  `).run(targetRoomId, targetDate, targetFrom, targetTo, note, existing.id);

  db.prepare("UPDATE notifications SET is_resolved = 1 WHERE request_id = ? AND recipient_role = 'admin'").run(existing.id);

  const notifMsg = `Class Rescheduled: ${room.name} (${room.code}) booking for "${existing.subject_title}" moved to ${targetDate} (${targetFrom}-${targetTo}) by ${actorLabel}.`;
  const insertNotif = db.prepare(`
    INSERT INTO notifications (recipient_role, recipient_user_id, request_id, room_id, message)
    VALUES (?, ?, ?, ?, ?)
  `);
  // Notify the student
  insertNotif.run('student', existing.student_id, existing.id, room.id, notifMsg);
  // Notify the admin when rescheduled by staff
  if (req.user.role === 'staff') {
    insertNotif.run('admin', null, existing.id, room.id, notifMsg);
  }

  res.json({ request: db.prepare('SELECT * FROM requests WHERE id = ?').get(existing.id) });
});

app.patch('/api/requests/:id/reschedule', authenticate, requireRole('admin', 'staff'), handleRescheduleRequest);
app.put('/api/requests/:id/reschedule', authenticate, requireRole('admin', 'staff'), handleRescheduleRequest);

app.patch('/api/requests/:id/cancel', authenticate, requireRole('admin', 'staff'), safeRoute((req, res) => {
  const reqId = Number(req.params.id);
  const { reason } = req.body || {};
  const existing = db.prepare(`
    SELECT req.*, r.name AS room_name, r.code AS room_code, s.name AS student_name, s.identifier AS student_reg_no
    FROM requests req
    JOIN rooms r ON r.id = req.room_id
    JOIN users s ON s.id = req.student_id
    WHERE req.id = ?
  `).get(reqId);
  if (!existing) return res.status(404).json({ error: 'Request not found' });

  if (req.user.role === 'staff' && existing.staff_id !== req.user.id) {
    return res.status(403).json({ error: 'You can only cancel approved classes that belong to you' });
  }
  if (existing.status === 'Cancelled') {
    return res.status(400).json({ error: 'This booking is already cancelled' });
  }

  const cleanReason = reason ? String(reason).trim() : '';
  const actorLabel = req.user.role === 'staff' ? `Staff (${req.user.name})` : 'Admin';
  const note = cleanReason ? `Cancelled by ${actorLabel}: ${cleanReason}` : `Cancelled by ${actorLabel}`;

  db.prepare("UPDATE requests SET status = 'Cancelled', decision_note = ? WHERE id = ?").run(note, reqId);
  // Make the room Free again (unless it has an open High-priority issue, which getRoomById handles dynamically)
  db.prepare("UPDATE rooms SET base_status = 'Free' WHERE id = ?").run(existing.room_id);
  db.prepare("UPDATE notifications SET is_resolved = 1 WHERE request_id = ? AND recipient_role = 'admin'").run(reqId);

  const notifMsg = `Class Cancelled: ${existing.room_name} (${existing.room_code}) booking for "${existing.subject_title}" on ${existing.booking_date} (${existing.from_time}-${existing.to_time}) was cancelled by ${actorLabel}.${cleanReason ? ` Reason: ${cleanReason}` : ''}`;

  const insertNotif = db.prepare(`
    INSERT INTO notifications (recipient_role, recipient_user_id, request_id, room_id, message)
    VALUES (?, ?, ?, ?, ?)
  `);
  // Notify the student
  insertNotif.run('student', existing.student_id, reqId, existing.room_id, notifMsg);
  // Notify admin if cancelled by staff
  if (req.user.role === 'staff') {
    insertNotif.run('admin', null, reqId, existing.room_id, notifMsg);
  }

  res.json({
    request: db.prepare('SELECT * FROM requests WHERE id = ?').get(reqId),
    room: getRoomById(existing.room_id)
  });
}));

// --- MAINTENANCE ISSUE ROUTES ---
app.get('/api/issues', authenticate, safeRoute((req, res) => {
  let where = '';
  const params = [];
  if (req.user.role === 'student') {
    where = 'WHERE i.student_id = ?';
    params.push(req.user.id);
  } else if (req.user.role === 'staff') {
    where = 'WHERE i.assigned_staff_id = ?';
    params.push(req.user.id);
  }

  const rows = db.prepare(`
    SELECT
      i.*,
      r.code AS room_code,
      r.name AS room_name,
      r.complex AS room_complex,
      r.department AS room_department,
      r.floor AS room_floor,
      s.name AS student_name,
      s.identifier AS student_reg_no,
      st.name AS assigned_staff_name,
      st.identifier AS assigned_staff_identifier
    FROM issues i
    JOIN rooms r ON r.id = i.room_id
    JOIN users s ON s.id = i.student_id
    LEFT JOIN users st ON st.id = i.assigned_staff_id
    ${where}
    ORDER BY
      CASE i.priority WHEN 'High' THEN 1 WHEN 'Medium' THEN 2 ELSE 3 END,
      i.created_at DESC,
      i.id DESC
  `).all(...params);

  res.json({ issues: rows });
}));

app.post('/api/issues', authenticate, requireRole('student'), (req, res, next) => {
  upload.single('image')(req, res, (err) => {
    if (err) {
      return res.status(400).json({ error: err.message || 'Image upload failed' });
    }
    try {

    const { room_id, request_id, category, priority, description } = req.body || {};
    if (!room_id || !category || !priority || !description) {
      return res.status(400).json({ error: 'Room, category, priority, and description are required' });
    }
    if (!['Low', 'Medium', 'High'].includes(priority)) {
      return res.status(400).json({ error: 'Priority must be Low, Medium, or High' });
    }

    const room = getRoomById(Number(room_id));
    if (!room) return res.status(404).json({ error: 'Classroom not found' });

    // Rule 7: Only allowed if student has an Approved request for that classroom
    const approvedReq = db.prepare(`
      SELECT id
      FROM requests
      WHERE student_id = ? AND room_id = ? AND status = 'Approved'
      ORDER BY id DESC
      LIMIT 1
    `).get(req.user.id, room.id);

    if (!approvedReq) {
      return res.status(403).json({
        error: 'You can only raise an issue for a classroom after your request is approved.'
      });
    }

    const imagePath = req.file ? `/uploads/${req.file.filename}` : null;
    const info = db.prepare(`
      INSERT INTO issues (room_id, request_id, student_id, category, priority, description, image_path, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'Pending')
    `).run(
      room.id,
      request_id ? Number(request_id) : approvedReq.id,
      req.user.id,
      String(category).trim(),
      priority,
      String(description).trim(),
      imagePath
    );

    const issueId = Number(info.lastInsertRowid);
    let affectedBookings = [];

    // Rule 7A: High-priority issue -> room becomes Under Maintenance + notify Admin of existing approved bookings
    if (priority === 'High') {
      affectedBookings = db.prepare(`
        SELECT req.id, req.booking_date, req.from_time, req.to_time, req.subject_title, u.name AS student_name, u.identifier AS student_reg_no
        FROM requests req
        JOIN users u ON u.id = req.student_id
        WHERE req.room_id = ? AND req.status = 'Approved'
      `).all(room.id);

      const insertNotif = db.prepare(`
        INSERT INTO notifications (recipient_role, issue_id, request_id, room_id, message)
        VALUES ('admin', ?, ?, ?, ?)
      `);

      for (const bk of affectedBookings) {
        insertNotif.run(
          issueId,
          bk.id,
          room.id,
          `Urgent: High-priority issue raised for ${room.name} (${room.code}). Approved booking for "${bk.subject_title}" by ${bk.student_name} (${bk.student_reg_no}) on ${bk.booking_date} (${bk.from_time}-${bk.to_time}) requires rescheduling or cancellation.`
        );
      }
    }

    const created = db.prepare('SELECT * FROM issues WHERE id = ?').get(issueId);
    res.status(201).json({
      issue: created,
      underMaintenance: priority === 'High',
      affectedBookingsCount: affectedBookings.length
    });
    } catch (innerErr) {
      next(innerErr);
    }
  });
});

app.patch('/api/issues/:id', authenticate, requireRole('admin', 'staff'), safeRoute((req, res) => {
  const issueId = Number(req.params.id);
  const { status, assigned_staff_id } = req.body || {};
  const existing = db.prepare('SELECT * FROM issues WHERE id = ?').get(issueId);
  if (!existing) return res.status(404).json({ error: 'Issue not found' });

  if (req.user.role === 'staff' && existing.assigned_staff_id !== req.user.id) {
    return res.status(403).json({ error: 'You can only update maintenance tasks assigned to you' });
  }

  const nextStatus = status || existing.status;
  if (!['Pending', 'In Progress', 'Completed'].includes(nextStatus)) {
    return res.status(400).json({ error: 'Invalid status' });
  }

  let nextAssigned = existing.assigned_staff_id;
  if (req.user.role === 'admin' && assigned_staff_id !== undefined) {
    nextAssigned = assigned_staff_id ? Number(assigned_staff_id) : null;
  }

  db.prepare(`
    UPDATE issues
    SET status = ?, assigned_staff_id = ?, updated_at = datetime('now')
    WHERE id = ?
  `).run(nextStatus, nextAssigned, issueId);

  // Rule 7A: When High-priority issue is Completed and no other open High-priority issues exist, room returns to Free
  if (nextStatus === 'Completed' && existing.priority === 'High') {
    const remaining = db.prepare(`
      SELECT COUNT(*) AS cnt
      FROM issues
      WHERE room_id = ? AND priority = 'High' AND status IN ('Pending', 'In Progress')
    `).get(existing.room_id).cnt;

    if (remaining === 0) {
      db.prepare("UPDATE rooms SET base_status = 'Free' WHERE id = ?").run(existing.room_id);
      db.prepare('UPDATE notifications SET is_resolved = 1 WHERE issue_id = ?').run(issueId);
    }
  }

  const updated = db.prepare('SELECT * FROM issues WHERE id = ?').get(issueId);
  const room = getRoomById(existing.room_id);
  res.json({ issue: updated, room });
}));

// --- ADMIN OVERVIEW & NOTIFICATIONS ---
app.get('/api/admin/overview', authenticate, requireRole('admin'), safeRoute((_req, res) => {
  const rooms = getEnrichedRooms();
  const totalRooms = rooms.length;
  const availableRooms = rooms.filter((r) => r.status === 'Free').length;
  const occupiedRooms = rooms.filter((r) => r.status === 'Occupied').length;
  const maintenanceRooms = rooms.filter((r) => r.status === 'Under Maintenance').length;

  const pendingRequests = db.prepare("SELECT COUNT(*) AS cnt FROM requests WHERE status = 'Pending'").get().cnt;
  const openIssues = db.prepare("SELECT COUNT(*) AS cnt FROM issues WHERE status IN ('Pending', 'In Progress')").get().cnt;

  const notifications = db.prepare(`
    SELECT n.*, r.name AS room_name, r.code AS room_code, req.booking_date, req.from_time, req.to_time, req.subject_title, req.status AS booking_status
    FROM notifications n
    LEFT JOIN rooms r ON r.id = n.room_id
    LEFT JOIN requests req ON req.id = n.request_id
    WHERE n.is_resolved = 0 AND n.recipient_role = 'admin'
    ORDER BY n.created_at DESC, n.id DESC
  `).all();

  res.json({
    summary: {
      totalRooms,
      availableRooms,
      occupiedRooms,
      maintenanceRooms,
      pendingRequests,
      openIssues
    },
    notifications
  });
}));

app.get('/api/notifications', authenticate, safeRoute((req, res) => {
  let rows = [];
  if (req.user.role === 'admin') {
    rows = db.prepare(`
      SELECT n.*, r.name AS room_name, r.code AS room_code
      FROM notifications n
      LEFT JOIN rooms r ON r.id = n.room_id
      WHERE n.is_resolved = 0 AND n.recipient_role = 'admin'
      ORDER BY n.created_at DESC, n.id DESC
    `).all();
  } else if (req.user.role === 'student') {
    rows = db.prepare(`
      SELECT n.*, r.name AS room_name, r.code AS room_code
      FROM notifications n
      LEFT JOIN rooms r ON r.id = n.room_id
      WHERE n.is_resolved = 0 AND n.recipient_role = 'student' AND n.recipient_user_id = ?
      ORDER BY n.created_at DESC, n.id DESC
    `).all(req.user.id);
  }
  res.json({ notifications: rows });
}));

app.post('/api/notifications/:id/resolve', authenticate, requireRole('admin', 'student'), safeRoute((req, res) => {
  const notifId = Number(req.params.id);
  if (req.user.role === 'student') {
    db.prepare("UPDATE notifications SET is_resolved = 1 WHERE id = ? AND recipient_role = 'student' AND recipient_user_id = ?")
      .run(notifId, req.user.id);
  } else {
    db.prepare("UPDATE notifications SET is_resolved = 1 WHERE id = ? AND recipient_role = 'admin'").run(notifId);
  }
  res.json({ resolved: true });
}));

// Global JSON error handler so API routes never leak unhandled stack traces
app.use('/api', (err, _req, res, _next) => {
  console.error('API Error:', err);
  res.status(err.status || 500).json({ error: err.message || 'Internal server error' });
});

// --- HTML PAGE ROUTES ---
app.get('/', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.get('/login/student', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'login-student.html')));
app.get('/login/staff', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'login-staff.html')));
app.get('/login/admin', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'login-admin.html')));
app.get('/student', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'student.html')));
app.get('/staff', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'staff.html')));
app.get('/admin', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));

app.listen(PORT, () => {
  console.log(`Integrated Campus Classroom & Maintenance Management System running on http://localhost:${PORT}`);
});
