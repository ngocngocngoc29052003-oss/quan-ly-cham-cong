const express = require('express');
const bodyParser = require('body-parser');
const cors = require('cors');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();
const fs = require('fs');

const app = express();
const PORT = 3000;

// Middleware
app.use(cors());
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));
app.use(express.static('public'));

// Database setup
const dbPath = path.join(__dirname, 'database.db');
const db = new sqlite3.Database(dbPath, (err) => {
  if (err) console.error('Database connection error:', err);
  else console.log('Connected to SQLite database');
});

// Initialize database
function initDatabase() {
  db.serialize(() => {
    // Bảng users
    db.run(`CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      full_name TEXT NOT NULL,
      employee_id TEXT UNIQUE NOT NULL,
      position TEXT,
      email TEXT,
      phone TEXT,
      role TEXT DEFAULT 'employee',
      status TEXT DEFAULT 'active',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // Bảng attendance (chấm công)
    db.run(`CREATE TABLE IF NOT EXISTS attendance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      date TEXT NOT NULL,
      shift TEXT NOT NULL,
      check_in_time TEXT,
      check_out_time TEXT,
      status TEXT DEFAULT 'present',
      notes TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id),
      UNIQUE(user_id, date, shift)
    )`);

    // Bảng leave request (đơn nghỉ phép)
    db.run(`CREATE TABLE IF NOT EXISTS leave_request (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      date TEXT NOT NULL,
      shift TEXT NOT NULL,
      reason TEXT,
      status TEXT DEFAULT 'pending',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      approved_by INTEGER,
      approved_at DATETIME,
      FOREIGN KEY (user_id) REFERENCES users(id),
      FOREIGN KEY (approved_by) REFERENCES users(id)
    )`);

    console.log('Database tables initialized');
  });
}

initDatabase();

// ==================== AUTH APIs ====================

// Login
app.post('/api/login', (req, res) => {
  const { username, password } = req.body;

  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password required' });
  }

  db.get(
    'SELECT * FROM users WHERE username = ? AND password = ?',
    [username, password],
    (err, user) => {
      if (err) return res.status(500).json({ error: err.message });
      if (!user) return res.status(401).json({ error: 'Invalid credentials' });

      res.json({
        id: user.id,
        username: user.username,
        full_name: user.full_name,
        role: user.role,
        employee_id: user.employee_id
      });
    }
  );
});

// ==================== ADMIN APIs ====================

// Get all employees
app.get('/api/employees', (req, res) => {
  db.all(
    'SELECT id, username, full_name, employee_id, position, email, phone, status FROM users WHERE role = ?',
    ['employee'],
    (err, employees) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json(employees);
    }
  );
});

// Create employee
app.post('/api/employees', (req, res) => {
  const { full_name, employee_id, position, email, phone } = req.body;
  const username = employee_id;
  const password = '123456';

  db.run(
    'INSERT INTO users (username, password, full_name, employee_id, position, email, phone, role) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [username, password, full_name, employee_id, position, email, phone, 'employee'],
    function(err) {
      if (err) return res.status(500).json({ error: err.message });
      res.json({
        id: this.lastID,
        username,
        full_name,
        employee_id,
        message: 'Mật khẩu mặc định: 123456'
      });
    }
  );
});

// Update employee
app.put('/api/employees/:id', (req, res) => {
  const { full_name, position, email, phone, status } = req.body;
  const { id } = req.params;

  db.run(
    'UPDATE users SET full_name = ?, position = ?, email = ?, phone = ?, status = ? WHERE id = ?',
    [full_name, position, email, phone, status, id],
    function(err) {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ message: 'Updated successfully' });
    }
  );
});

// Delete employee
app.delete('/api/employees/:id', (req, res) => {
  const { id } = req.params;

  db.run('UPDATE users SET status = ? WHERE id = ?', ['inactive', id], function(err) {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ message: 'Employee deactivated' });
  });
});

// Get attendance for a specific date or month
app.get('/api/attendance', (req, res) => {
  const { employee_id, date, month, year } = req.query;
  let query = 'SELECT a.*, u.full_name, u.employee_id FROM attendance a JOIN users u ON a.user_id = u.id WHERE 1=1';
  let params = [];

  if (employee_id) {
    query += ' AND u.employee_id = ?';
    params.push(employee_id);
  }

  if (date) {
    query += ' AND a.date = ?';
    params.push(date);
  }

  if (month && year) {
    query += ' AND strftime("%Y-%m", a.date) = ?';
    params.push(`${year}-${String(month).padStart(2, '0')}`);
  }

  query += ' ORDER BY a.date DESC, a.shift';

  db.all(query, params, (err, records) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(records);
  });
});

// Update attendance (Admin)
app.put('/api/attendance/:id', (req, res) => {
  const { id } = req.params;
  const { check_in_time, check_out_time, status, notes } = req.body;

  db.run(
    'UPDATE attendance SET check_in_time = ?, check_out_time = ?, status = ?, notes = ? WHERE id = ?',
    [check_in_time, check_out_time, status, notes, id],
    function(err) {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ message: 'Attendance updated' });
    }
  );
});

// ==================== EMPLOYEE APIs ====================

// Check-in / Check-out
app.post('/api/attendance/checkin', (req, res) => {
  const { user_id, shift } = req.body;
  const today = new Date().toISOString().split('T')[0];
  const now = new Date().toTimeString().split(' ')[0];

  // Check if already checked in
  db.get(
    'SELECT * FROM attendance WHERE user_id = ? AND date = ? AND shift = ?',
    [user_id, today, shift],
    (err, record) => {
      if (err) return res.status(500).json({ error: err.message });

      if (record && record.check_in_time && record.check_out_time) {
        return res.status(400).json({ error: 'Already checked out for this shift' });
      }

      if (record && record.check_in_time) {
        // Check out
        db.run(
          'UPDATE attendance SET check_out_time = ? WHERE id = ?',
          [now, record.id],
          function(err) {
            if (err) return res.status(500).json({ error: err.message });
            res.json({ message: 'Checked out successfully', type: 'checkout' });
          }
        );
      } else {
        // Check in
        const shiftStart = shift === 'morning' ? '09:00:00' : '16:00:00';
        const status = now > '09:10:00' && shift === 'morning' || now > '16:10:00' && shift === 'afternoon' ? 'late' : 'present';

        db.run(
          'INSERT INTO attendance (user_id, date, shift, check_in_time, status) VALUES (?, ?, ?, ?, ?)',
          [user_id, today, shift, now, status],
          function(err) {
            if (err) return res.status(500).json({ error: err.message });
            res.json({ message: 'Checked in successfully', type: 'checkin', status });
          }
        );
      }
    }
  );
});

// Get my attendance
app.get('/api/my-attendance/:user_id', (req, res) => {
  const { user_id } = req.params;
  const { month, year } = req.query;

  let query = 'SELECT * FROM attendance WHERE user_id = ?';
  let params = [user_id];

  if (month && year) {
    query += ' AND strftime("%Y-%m", date) = ?';
    params.push(`${year}-${String(month).padStart(2, '0')}`);
  }

  query += ' ORDER BY date DESC, shift';

  db.all(query, params, (err, records) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(records);
  });
});

// ==================== LEAVE REQUEST APIs ====================

// Submit leave request
app.post('/api/leave-request', (req, res) => {
  const { user_id, date, shift, reason } = req.body;

  if (!user_id || !date || !shift) {
    return res.status(400).json({ error: 'Missing required fields' });
  }

  db.run(
    'INSERT INTO leave_request (user_id, date, shift, reason, status) VALUES (?, ?, ?, ?, ?)',
    [user_id, date, shift, reason || '', 'pending'],
    function(err) {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ id: this.lastID, message: 'Leave request submitted' });
    }
  );
});

// Get leave requests
app.get('/api/leave-request', (req, res) => {
  const { status, user_id } = req.query;
  let query = 'SELECT lr.*, u.full_name, u.employee_id FROM leave_request lr JOIN users u ON lr.user_id = u.id WHERE 1=1';
  let params = [];

  if (status) {
    query += ' AND lr.status = ?';
    params.push(status);
  }

  if (user_id) {
    query += ' AND lr.user_id = ?';
    params.push(user_id);
  }

  query += ' ORDER BY lr.created_at DESC';

  db.all(query, params, (err, records) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(records);
  });
});

// Approve/Reject leave request
app.put('/api/leave-request/:id', (req, res) => {
  const { id } = req.params;
  const { status, approved_by } = req.body;

  if (!['approved', 'rejected'].includes(status)) {
    return res.status(400).json({ error: 'Invalid status' });
  }

  db.run(
    'UPDATE leave_request SET status = ?, approved_by = ?, approved_at = CURRENT_TIMESTAMP WHERE id = ?',
    [status, approved_by, id],
    function(err) {
      if (err) return res.status(500).json({ error: err.message });

      // If approved, update attendance
      if (status === 'approved') {
        db.get('SELECT * FROM leave_request WHERE id = ?', [id], (err, leave) => {
          if (leave) {
            db.run(
              'UPDATE attendance SET status = ? WHERE user_id = ? AND date = ? AND shift = ?',
              ['approved_leave', leave.user_id, leave.date, leave.shift],
              (err) => {
                res.json({ message: 'Leave request approved' });
              }
            );
          }
        });
      } else {
        res.json({ message: 'Leave request rejected' });
      }
    }
  );
});

// ==================== EXCEL EXPORT ====================

app.get('/api/export-excel', (req, res) => {
  const { month, year } = req.query;

  if (!month || !year) {
    return res.status(400).json({ error: 'Month and year required' });
  }

  const ExcelJS = require('exceljs');
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet('Chấm công');

  db.all(
    'SELECT DISTINCT u.id, u.employee_id, u.full_name FROM users u WHERE u.role = ? ORDER BY u.employee_id',
    ['employee'],
    (err, employees) => {
      if (err) return res.status(500).json({ error: err.message });

      // Get all attendance data for the month
      db.all(
        'SELECT * FROM attendance WHERE strftime("%Y-%m", date) = ? ORDER BY user_id, date, shift',
        [`${year}-${String(month).padStart(2, '0')}`],
        (err, attendances) => {
          if (err) return res.status(500).json({ error: err.message });

          // Header
          worksheet.columns = [
            { header: 'ID', key: 'employee_id', width: 10 },
            { header: 'Tên nhân viên', key: 'full_name', width: 20 }
          ];

          const daysInMonth = new Date(year, month, 0).getDate();
          for (let i = 1; i <= daysInMonth; i++) {
            worksheet.columns.push({
              header: `${i}`,
              key: `day_${i}`,
              width: 8
            });
          }

          worksheet.columns.push(
            { header: 'Tổng công', key: 'total_days', width: 10 },
            { header: 'Tổng đi trễ', key: 'total_late', width: 10 },
            { header: 'Tổng vắng', key: 'total_absent', width: 10 },
            { header: 'Tổng phép', key: 'total_leave', width: 10 }
          );

          // Data
          employees.forEach((emp) => {
            const row = {
              employee_id: emp.employee_id,
              full_name: emp.full_name
            };

            let totalDays = 0, totalLate = 0, totalAbsent = 0, totalLeave = 0;

            for (let day = 1; day <= daysInMonth; day++) {
              const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
              const dayAttendance = attendances.filter(
                (a) => a.user_id === emp.id && a.date === dateStr
              );

              let dayStatus = 'V'; // Vắng mặc định

              if (dayAttendance.length > 0) {
                if (dayAttendance.some((a) => a.status === 'approved_leave')) {
                  dayStatus = 'P'; // Phép
                  totalLeave++;
                } else if (dayAttendance.some((a) => a.status === 'late')) {
                  dayStatus = 'T'; // Trễ
                  totalLate++;
                  totalDays++;
                } else if (dayAttendance.some((a) => a.status === 'present')) {
                  dayStatus = 'X'; // Có mặt
                  totalDays++;
                } else if (dayAttendance.some((a) => a.status === 'absent')) {
                  dayStatus = 'V'; // Vắng
                  totalAbsent++;
                }
              } else {
                // Check if it's a weekend
                const date = new Date(dateStr);
                if (date.getDay() !== 0 && date.getDay() !== 6) {
                  totalAbsent++;
                }
              }

              row[`day_${day}`] = dayStatus;
            }

            row.total_days = totalDays;
            row.total_late = totalLate;
            row.total_absent = totalAbsent;
            row.total_leave = totalLeave;

            worksheet.addRow(row);
          });

          // Style header
          worksheet.getRow(1).fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FFD3D3D3' }
          };
          worksheet.getRow(1).font = { bold: true };

          // Generate file
          const fileName = `cham-cong-${year}-${String(month).padStart(2, '0')}.xlsx`;
          res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
          res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);

          workbook.xlsx.write(res).then(() => {
            res.end();
          });
        }
      );
    }
  );
});

// Start server
app.listen(PORT, () => {
  console.log(`Server is running on http://localhost:${PORT}`);
});
