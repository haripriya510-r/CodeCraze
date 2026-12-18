const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const DB_PATH = path.join(__dirname, 'campus.db');
const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA journal_mode = WAL;');

const VALID_DEPARTMENTS = ['IT', 'CT', 'ECE', 'PT', 'RPT', 'E&I', 'AERO', 'AUTO'];

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, expected] = String(stored || '').split(':');
  if (!salt || !expected) return false;
  const actual = crypto.scryptSync(password, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(actual, 'hex'), Buffer.from(expected, 'hex'));
}

function makeAvatarSvg(initials, bg1 = '#2563eb', bg2 = '#4f46e5') {
  const safeInitials = String(initials || 'U').slice(0, 2).toUpperCase().replace(/[^A-Z0-9]/g, '') || 'U';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120" viewBox="0 0 120 120">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${bg1}"/>
        <stop offset="100%" stop-color="${bg2}"/>
      </linearGradient>
    </defs>
    <rect width="120" height="120" rx="60" fill="url(#g)"/>
    <text x="60" y="68" text-anchor="middle" font-family="Inter,Segoe UI,Arial,sans-serif" font-size="42" font-weight="700" fill="#ffffff">${safeInitials}</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

function getInitials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function inferDepartmentFromRegNo(identifier) {
  const upper = String(identifier || '').toUpperCase();
  // Match longer tokens before shorter ones (e.g. RPT before PT, E&I / EI)
  if (upper.includes('E&I') || upper.includes('EI')) return 'E&I';
  for (const dept of ['AERO', 'AUTO', 'RPT', 'ECE', 'IT', 'CT', 'PT']) {
    if (upper.includes(dept)) return dept;
  }
  return null;
}

function hasColumn(tableName, colName) {
  const cols = db.prepare(`PRAGMA table_info(${tableName})`).all();
  return cols.some((c) => c.name === colName);
}

function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      role TEXT NOT NULL CHECK(role IN ('student', 'staff', 'admin')),
      identifier TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      department TEXT,
      avatar_url TEXT,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS rooms (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      complex TEXT NOT NULL CHECK(complex IN ('LHC', 'RLHC', 'Department')),
      department TEXT,
      floor TEXT NOT NULL,
      floor_order INTEGER NOT NULL DEFAULT 0,
      room_number TEXT NOT NULL,
      name TEXT NOT NULL,
      capacity INTEGER NOT NULL,
      smart_board INTEGER NOT NULL DEFAULT 0,
      whiteboard INTEGER NOT NULL DEFAULT 1,
      projector INTEGER NOT NULL DEFAULT 1,
      other_facilities TEXT NOT NULL DEFAULT '',
      base_status TEXT NOT NULL CHECK(base_status IN ('Free', 'Occupied')) DEFAULT 'Free',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      staff_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      staff_name TEXT NOT NULL,
      booking_date TEXT NOT NULL,
      from_time TEXT NOT NULL,
      to_time TEXT NOT NULL,
      semester TEXT NOT NULL,
      subject_title TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('Pending', 'Approved', 'Rejected', 'Cancelled')) DEFAULT 'Pending',
      staff_decision TEXT NOT NULL CHECK(staff_decision IN ('Pending', 'Approved', 'Rejected')) DEFAULT 'Pending',
      admin_decision TEXT NOT NULL CHECK(admin_decision IN ('Pending', 'Approved', 'Rejected')) DEFAULT 'Pending',
      decision_note TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS issues (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      request_id INTEGER REFERENCES requests(id) ON DELETE SET NULL,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      assigned_staff_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      category TEXT NOT NULL,
      priority TEXT NOT NULL CHECK(priority IN ('Low', 'Medium', 'High')),
      description TEXT NOT NULL,
      image_path TEXT,
      status TEXT NOT NULL CHECK(status IN ('Pending', 'In Progress', 'Completed')) DEFAULT 'Pending',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recipient_role TEXT NOT NULL DEFAULT 'admin',
      recipient_user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      issue_id INTEGER REFERENCES issues(id) ON DELETE CASCADE,
      request_id INTEGER REFERENCES requests(id) ON DELETE CASCADE,
      room_id INTEGER REFERENCES rooms(id) ON DELETE CASCADE,
      message TEXT NOT NULL,
      is_resolved INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  // Safe migrations for existing databases
  if (!hasColumn('rooms', 'other_facilities')) {
    db.exec("ALTER TABLE rooms ADD COLUMN other_facilities TEXT NOT NULL DEFAULT '';");
  }
  if (!hasColumn('notifications', 'recipient_user_id')) {
    db.exec('ALTER TABLE notifications ADD COLUMN recipient_user_id INTEGER REFERENCES users(id) ON DELETE CASCADE;');
  }
}

const LHC_FLOORS = [
  { label: 'Ground Floor', order: 0, prefix: 'G', base: 0 },
  { label: 'First Floor', order: 1, prefix: '1', base: 100 },
  { label: 'Second Floor', order: 2, prefix: '2', base: 200 },
  { label: 'Third Floor', order: 3, prefix: '3', base: 300 }
];

const DEPT_LAB_NAMES = {
  IT: ['Web Engineering Lab', 'Cloud Computing Lab', 'AI & ML Lab'],
  CT: ['Compiler Design Lab', 'Systems Programming Lab', 'Cyber Security Lab'],
  ECE: ['VLSI Design Lab', 'Embedded Systems Lab', 'Digital Signal Processing Lab'],
  PT: ['Printing Technology Lab', 'Packaging Design Lab', 'Colorimetry Lab'],
  RPT: ['Polymer Testing Lab', 'Rubber Processing Lab', 'Plastics Moulding Lab'],
  'E&I': ['Process Control Lab', 'Industrial Instrumentation Lab', 'Sensors & Transducers Lab'],
  AERO: ['Aerodynamics Lab', 'Propulsion Lab', 'Flight Simulation Lab'],
  AUTO: ['Automotive Engines Lab', 'Vehicle Dynamics Lab', 'CAD/CAM Lab']
};

function randomStatus(forceFree) {
  if (forceFree) return 'Free';
  return Math.random() < 0.32 ? 'Occupied' : 'Free';
}

function seedUsers() {
  const insertUser = db.prepare(`
    INSERT OR IGNORE INTO users (role, identifier, name, department, avatar_url, password_hash)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  const studentHash = hashPassword('student123');
  const staffHash = hashPassword('staff123');
  const adminHash = hashPassword('admin123');

  insertUser.run('student', '2023IT101', 'Arul Kumar', 'IT', makeAvatarSvg('AK', '#2563eb', '#4f46e5'), studentHash);
  insertUser.run('student', '2023ECE102', 'Divya Sharma', 'ECE', makeAvatarSvg('DS', '#0d9488', '#0284c7'), studentHash);
  insertUser.run('student', '2023CT103', 'Karthik Raja', 'CT', makeAvatarSvg('KR', '#7c3aed', '#db2777'), studentHash);

  // Ensure every department has faculty staff for department-filtered classroom requests
  insertUser.run('staff', 'STF101', 'Dr. Priya Nair', 'IT', makeAvatarSvg('PN', '#059669', '#0d9488'), staffHash);
  insertUser.run('staff', 'STF106', 'Prof. Arvind Krishnan', 'IT', makeAvatarSvg('AK', '#0284c7', '#2563eb'), staffHash);
  insertUser.run('staff', 'STF102', 'Prof. Rajesh Kumar', 'ECE', makeAvatarSvg('RK', '#d97706', '#ea580c'), staffHash);
  insertUser.run('staff', 'STF107', 'Dr. Shalini Menon', 'ECE', makeAvatarSvg('SM', '#0d9488', '#059669'), staffHash);
  insertUser.run('staff', 'STF103', 'Dr. Meena Sundaram', 'CT', makeAvatarSvg('MS', '#4f46e5', '#7c3aed'), staffHash);
  insertUser.run('staff', 'STF108', 'Prof. Vignesh Rao', 'PT', makeAvatarSvg('VR', '#7c3aed', '#db2777'), staffHash);
  insertUser.run('staff', 'STF109', 'Dr. Anitha Balaji', 'RPT', makeAvatarSvg('AB', '#2563eb', '#4f46e5'), staffHash);
  insertUser.run('staff', 'STF110', 'Prof. Mohan Raj', 'E&I', makeAvatarSvg('MR', '#059669', '#10b981'), staffHash);
  insertUser.run('staff', 'STF111', 'Dr. Siddharth Verma', 'AERO', makeAvatarSvg('SV', '#1d4ed8', '#3b82f6'), staffHash);
  insertUser.run('staff', 'STF112', 'Prof. Deepak Cholan', 'AUTO', makeAvatarSvg('DC', '#b45309', '#d97706'), staffHash);

  // Maintenance / support staff for admin issue assignment
  insertUser.run('staff', 'STF104', 'Mr. Suresh Babu', 'Maintenance', makeAvatarSvg('SB', '#dc2626', '#ea580c'), staffHash);
  insertUser.run('staff', 'STF105', 'Ms. Kavitha Devi', 'AV & IT Support', makeAvatarSvg('KD', '#0284c7', '#2563eb'), staffHash);

  insertUser.run('admin', 'ADM001', 'Dr. Venkatesh Iyer', 'Administration', makeAvatarSvg('VI', '#0f172a', '#334155'), adminHash);
}

function migrateExistingRoomsIfNeeded() {
  const roomCount = db.prepare('SELECT COUNT(*) AS cnt FROM rooms').get().cnt;
  if (roomCount === 0) return;

  const insertRoom = db.prepare(`
    INSERT OR IGNORE INTO rooms (code, complex, department, floor, floor_order, room_number, name, capacity, smart_board, whiteboard, projector, other_facilities, base_status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  // 1. Migrate legacy LHC/RLHC First Floor (001-007 -> 101-107) and Second Floor (001-007 -> 201-207)
  const legacyRooms = db.prepare(`
    SELECT id, complex, floor, floor_order, room_number
    FROM rooms
    WHERE complex IN ('LHC', 'RLHC')
      AND ((floor_order = 1 AND room_number LIKE '00%') OR (floor_order = 2 AND room_number LIKE '00%'))
  `).all();

  if (legacyRooms.length > 0) {
    const updRoom = db.prepare('UPDATE rooms SET code = ?, room_number = ?, name = ? WHERE id = ?');
    for (const r of legacyRooms) {
      const idx = Number(r.room_number);
      const newNum = String(r.floor_order * 100 + idx);
      const prefix = String(r.floor_order);
      updRoom.run(`${r.complex}-${prefix}-${newNum}`, newNum, `${r.complex} ${r.floor} - ${newNum}`, r.id);
    }
  }

  // 2. Ensure LHC & RLHC each have Third Floor (301 to 307)
  for (const complex of ['LHC', 'RLHC']) {
    const thirdCount = db.prepare(
      "SELECT COUNT(*) AS cnt FROM rooms WHERE complex = ? AND floor = 'Third Floor'"
    ).get(complex).cnt;
    if (thirdCount === 0) {
      for (let i = 1; i <= 7; i++) {
        const num = String(300 + i);
        const code = `${complex}-3-${num}`;
        const capacity = [45, 60, 75, 90, 120][(i + 3) % 5];
        const smartBoard = (i + 3) % 2 === 0 ? 1 : 0;
        const projector = i % 3 === 0 ? 0 : 1;
        const otherFac = i % 2 === 0 ? 'AC, Podium Mic' : 'AC';
        insertRoom.run(
          code,
          complex,
          null,
          'Third Floor',
          3,
          num,
          `${complex} Third Floor - ${num}`,
          capacity,
          smartBoard,
          1,
          projector,
          otherFac,
          randomStatus(i === 1)
        );
      }
    }
  }

  // 3. Ensure Department floors have at most 3 labs (remove seeded 204/205/304/305 if present)
  db.exec(`
    DELETE FROM rooms
    WHERE complex = 'Department'
      AND room_number IN ('204', '205', '304', '305')
      AND code LIKE 'DEPT-%';
  `);
}

function seedDatabase() {
  seedUsers();

  const roomCount = db.prepare('SELECT COUNT(*) AS cnt FROM rooms').get().cnt;
  if (roomCount === 0) {
    const insertRoom = db.prepare(`
      INSERT INTO rooms (code, complex, department, floor, floor_order, room_number, name, capacity, smart_board, whiteboard, projector, other_facilities, base_status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const complex of ['LHC', 'RLHC']) {
      for (const fl of LHC_FLOORS) {
        for (let i = 1; i <= 7; i++) {
          const num = String(fl.base + i).padStart(3, '0');
          const code = `${complex}-${fl.prefix}-${num}`;
          const capacity = [45, 60, 75, 90, 120][(i + fl.order) % 5];
          const smartBoard = (i + fl.order) % 2 === 0 ? 1 : 0;
          const whiteboard = 1;
          const projector = i % 3 === 0 ? 0 : 1;
          const otherFac = i % 2 === 0 ? 'AC, Podium Mic' : 'AC';
          const status = randomStatus(i <= 2 && fl.order === 0);
          insertRoom.run(
            code,
            complex,
            null,
            fl.label,
            fl.order,
            num,
            `${complex} ${fl.label} - ${num}`,
            capacity,
            smartBoard,
            whiteboard,
            projector,
            otherFac,
            status
          );
        }
      }
    }

    for (const [dept, labs] of Object.entries(DEPT_LAB_NAMES)) {
      for (const floorSpec of [
        { label: '2nd Floor', order: 2, base: 200 },
        { label: '3rd Floor', order: 3, base: 300 }
      ]) {
        for (let i = 1; i <= 3; i++) {
          const num = String(floorSpec.base + i);
          const code = `DEPT-${dept}-${num}`;
          const labName = `${dept} ${labs[(i + floorSpec.order) % labs.length]} (${num})`;
          const capacity = [30, 40, 50][(i + floorSpec.order) % 3];
          const smartBoard = i % 2 === 1 ? 1 : 0;
          const status = randomStatus(i === 1);
          insertRoom.run(
            code,
            'Department',
            dept,
            floorSpec.label,
            floorSpec.order,
            num,
            labName,
            capacity,
            smartBoard,
            1,
            1,
            'AC, Lab Workstations',
            status
          );
        }
      }
    }
  } else {
    migrateExistingRoomsIfNeeded();
  }

  // Seed realistic sample requests & issues once
  const reqCount = db.prepare('SELECT COUNT(*) AS cnt FROM requests').get().cnt;
  if (reqCount === 0) {
    const student1 = db.prepare('SELECT id FROM users WHERE identifier = ?').get('2023IT101');
    const student2 = db.prepare('SELECT id FROM users WHERE identifier = ?').get('2023ECE102');
    const staff1 = db.prepare('SELECT id, name FROM users WHERE identifier = ?').get('STF101');
    const staff2 = db.prepare('SELECT id, name FROM users WHERE identifier = ?').get('STF102');
    const maintStaff = db.prepare('SELECT id FROM users WHERE identifier = ?').get('STF104');

    const lhcG001 = db.prepare('SELECT id FROM rooms WHERE code = ?').get('LHC-G-001');
    const lhc1104 = db.prepare('SELECT id FROM rooms WHERE code = ?').get('LHC-1-104');
    const rlhcG002 = db.prepare('SELECT id FROM rooms WHERE code = ?').get('RLHC-G-002');
    const itLab201 = db.prepare('SELECT id FROM rooms WHERE code = ?').get('DEPT-IT-201');

    const today = new Date().toISOString().slice(0, 10);

    const insertReq = db.prepare(`
      INSERT INTO requests (room_id, student_id, staff_id, staff_name, booking_date, from_time, to_time, semester, subject_title, status, staff_decision, admin_decision)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    let approvedReqId = null;
    if (student1 && staff1 && lhcG001) {
      const info = insertReq.run(
        lhcG001.id, student1.id, staff1.id, staff1.name,
        today, '09:00', '10:30', 'Semester 5', 'Distributed Systems Seminar',
        'Approved', 'Approved', 'Approved'
      );
      approvedReqId = Number(info.lastInsertRowid);
    }

    if (student1 && staff1 && itLab201) {
      insertReq.run(
        itLab201.id, student1.id, staff1.id, staff1.name,
        today, '14:00', '16:00', 'Semester 5', 'Cloud Computing Workshop',
        'Pending', 'Pending', 'Pending'
      );
    }

    if (student2 && staff2 && rlhcG002) {
      insertReq.run(
        rlhcG002.id, student2.id, staff2.id, staff2.name,
        today, '11:00', '12:30', 'Semester 4', 'Digital Signal Processing',
        'Approved', 'Approved', 'Approved'
      );
    }

    const issueCount = db.prepare('SELECT COUNT(*) AS cnt FROM issues').get().cnt;
    if (issueCount === 0 && student1 && lhcG001 && lhc1104) {
      const insertIssue = db.prepare(`
        INSERT INTO issues (room_id, request_id, student_id, assigned_staff_id, category, priority, description, image_path, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      insertIssue.run(
        lhcG001.id,
        approvedReqId,
        student1.id,
        maintStaff ? maintStaff.id : null,
        'Projector',
        'Medium',
        'Projector bulb flickers intermittently during presentations.',
        null,
        'In Progress'
      );
      insertIssue.run(
        lhc1104.id,
        null,
        student1.id,
        maintStaff ? maintStaff.id : null,
        'Electrical',
        'High',
        'Main AC breaker tripping with sparking near podium switchboard.',
        null,
        'Pending'
      );
    }
  }
}

initSchema();
seedDatabase();

module.exports = {
  db,
  VALID_DEPARTMENTS,
  hashPassword,
  verifyPassword,
  makeAvatarSvg,
  getInitials,
  inferDepartmentFromRegNo
};
