/**
 * HSK Learning App — app.js
 * ─────────────────────────
 * Frontend application logic + REST API sync with Backend & SQLite Database.
 */

/* ═══════════════════════════════════════════
   API CLIENT (Backend & SQLite Sync)
   ═══════════════════════════════════════════ */
const ApiClient = {
  available: false,
  async request(path, options = {}) {
    try {
      const res = await fetch(path, {
        headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
        ...options
      });
      const data = await res.json().catch(() => ({}));
      return { ok: res.ok, status: res.status, data };
    } catch {
      return { ok: false, status: 0, data: {} };
    }
  },
  async syncFromServer() {
    const health = await this.request('/api/health');
    if (!health.ok) return false;
    this.available = true;

    const [usersRes, asgnRes, annRes] = await Promise.all([
      this.request('/api/users'),
      this.request('/api/assignments'),
      this.request('/api/announcements')
    ]);

    if (usersRes.ok && Array.isArray(usersRes.data.users)) {
      const localUsers = Auth.getUsers();
      const pwMap = new Map(localUsers.map(u => [u.id, u.password]));
      const merged = usersRes.data.users.map(u => ({
        ...u,
        password: pwMap.get(u.id) || ''
      }));
      localStorage.setItem('hsk_users_list', JSON.stringify(merged));
    }
    if (asgnRes.ok && Array.isArray(asgnRes.data.assignments)) {
      localStorage.setItem('hsk_class_assignments', JSON.stringify(asgnRes.data.assignments));
    }
    if (annRes.ok && Array.isArray(annRes.data.announcements)) {
      localStorage.setItem('hsk_class_announcements', JSON.stringify(annRes.data.announcements));
    }

    const activeId = Auth.getActiveUserId();
    if (activeId) {
      await this.syncUserLearning(activeId);
    }
    return true;
  },
  async syncUserLearning(userId) {
    if (!this.available || !userId) return;
    const res = await this.request(`/api/users/${encodeURIComponent(userId)}/learning`);
    if (!res.ok) return;
    const prefix = `hsk_user_${userId}_`;
    if (res.data.progress) {
      localStorage.setItem(prefix + 'progress', JSON.stringify(res.data.progress));
    }
    if (Array.isArray(res.data.srsQueue)) {
      localStorage.setItem(prefix + 'srs', JSON.stringify(res.data.srsQueue));
    }
    if (typeof res.data.streak === 'number') {
      localStorage.setItem(prefix + 'streak', JSON.stringify({
        streak: res.data.streak,
        last: res.data.lastStudyDate || ''
      }));
    }
    if (res.data.quizStats) {
      localStorage.setItem(prefix + 'quiz_stats', JSON.stringify(res.data.quizStats));
    }
    if (Array.isArray(res.data.readNotifs)) {
      localStorage.setItem(prefix + 'read_notifs', JSON.stringify(res.data.readNotifs));
    }
    Storage.load();
  },
  pushProgress() {
    const uid = Auth.getActiveUserId();
    if (!this.available || !uid) return;
    this.request(`/api/users/${encodeURIComponent(uid)}/progress`, {
      method: 'PUT',
      body: JSON.stringify({ progress: State.progress, srsQueue: State.srsQueue })
    });
  },
  pushStreak() {
    const uid = Auth.getActiveUserId();
    if (!this.available || !uid) return;
    this.request(`/api/users/${encodeURIComponent(uid)}/streak`, { method: 'POST' });
  },
  pushQuizResult(score, total) {
    const uid = Auth.getActiveUserId();
    if (!this.available || !uid) return;
    this.request(`/api/users/${encodeURIComponent(uid)}/quiz-stats`, {
      method: 'POST',
      body: JSON.stringify({ score, total })
    });
  },
  pushReset() {
    const uid = Auth.getActiveUserId();
    if (!this.available || !uid) return;
    this.request(`/api/users/${encodeURIComponent(uid)}/reset`, { method: 'POST' });
  }
};

/* ═══════════════════════════════════════════
   STATE
   ═══════════════════════════════════════════ */
const State = {
  currentPage:   'dashboard',
  currentLevel:  'all',      // 'all' | 1..9
  fcIndex:       0,
  fcWords:       [],
  fcFlipped:     false,
  fcShuffle:     false,
  fcShowPinyin:  true,
  quizWords:     [],
  quizIndex:     0,
  quizScore:     0,
  quizAnswered:  false,
  quizTotal:     10,
  quizLevel:     'all',
  quizMode:      'hanzi_to_meaning', // 'hanzi_to_meaning' | 'meaning_to_hanzi' | 'hanzi_to_pinyin' | 'listening'
  quizHistory:   [],
  quizWrongWords:[],
  dictFilter:    'all',
  progress:      {},         // { 'lv-id': 'know'|'again' }
  srsQueue:      [],         // [{ word, nextReview, interval, ease }]
};

/* ═══════════════════════════════════════════
   AUTHENTICATION & MULTI-USER SYSTEM
   ═══════════════════════════════════════════ */
const Auth = {
  getUsers() {
    try {
      let users = JSON.parse(localStorage.getItem('hsk_users_list')) || [];
      if (!users.some(u => u.username && u.username.toLowerCase() === 'admin')) {
        const adminUser = {
          id: 'u_admin',
          name: 'Giáo viên Quản trị',
          username: 'admin',
          password: 'admin123',
          role: 'admin',
          avatar: '👑',
          createdAt: '01/01/2025',
          lastLogin: new Date().toISOString()
        };
        users.unshift(adminUser);
        localStorage.setItem('hsk_users_list', JSON.stringify(users));
      }
      return users;
    } catch {
      return [];
    }
  },
  saveUsers(users) {
    localStorage.setItem('hsk_users_list', JSON.stringify(users));
  },
  getActiveUserId() {
    return localStorage.getItem('hsk_active_user_id') || null;
  },
  setActiveUserId(id) {
    if (id) {
      localStorage.setItem('hsk_active_user_id', id);
    } else {
      localStorage.removeItem('hsk_active_user_id');
    }
  },
  getCurrentUser() {
    const activeId = this.getActiveUserId();
    if (!activeId) return null;
    const users = this.getUsers();
    return users.find(u => u.id === activeId) || null;
  },
  register(name, username, password, avatar = '🐼') {
    const cleanUser = username.trim().toLowerCase();
    const cleanName = name.trim();
    if (!cleanUser || !cleanName || !password) {
      showToast('⚠️ Vui lòng điền đầy đủ thông tin!');
      return false;
    }
    const users = this.getUsers();
    if (users.some(u => u.username.toLowerCase() === cleanUser)) {
      showToast('⚠️ Tên đăng nhập này đã được sử dụng!');
      return false;
    }

    const newUser = {
      id: 'u_' + Date.now(),
      name: cleanName,
      username: cleanUser,
      password: password,
      role: 'student',
      avatar: avatar || '🐼',
      createdAt: new Date().toLocaleDateString('vi-VN'),
      lastLogin: new Date().toISOString()
    };

    // Tự động chuyển tiến độ khách hiện tại vào tài khoản này nếu có
    const guestProgress = localStorage.getItem('hsk_progress');
    const guestSrs = localStorage.getItem('hsk_srs');
    const guestStreak = localStorage.getItem('hsk_streak');

    if (guestProgress && !localStorage.getItem(`hsk_user_${newUser.id}_progress`)) {
      localStorage.setItem(`hsk_user_${newUser.id}_progress`, guestProgress);
    }
    if (guestSrs && !localStorage.getItem(`hsk_user_${newUser.id}_srs`)) {
      localStorage.setItem(`hsk_user_${newUser.id}_srs`, guestSrs);
    }
    if (guestStreak && !localStorage.getItem(`hsk_user_${newUser.id}_streak`)) {
      localStorage.setItem(`hsk_user_${newUser.id}_streak`, guestStreak);
    }

    users.push(newUser);
    this.saveUsers(users);
    this.setActiveUserId(newUser.id);
    Storage.load();
    if (ApiClient.available) {
      ApiClient.request('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({ name: cleanName, username: cleanUser, password, avatar: newUser.avatar })
      }).then(res => {
        if (res.ok && res.data.user) {
          const serverUser = { ...res.data.user, password };
          const list = Auth.getUsers().filter(u => u.username.toLowerCase() !== cleanUser);
          list.push(serverUser);
          Auth.saveUsers(list);
          Auth.setActiveUserId(serverUser.id);
          ApiClient.pushProgress();
          updateAuthDisplay();
        }
      });
    }
    updateAuthDisplay();
    renderDashboard();
    renderProfile();
    showToast(`🎉 Chào mừng học viên ${cleanName} gia nhập HSK Learn!`);
    return true;
  },
  login(username, password) {
    const cleanUser = username.trim().toLowerCase();
    const users = this.getUsers();
    const user = users.find(u => u.username.toLowerCase() === cleanUser && u.password === password);
    if (!user) {
      if (ApiClient.available) {
        ApiClient.request('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ username: cleanUser, password })
        }).then(async res => {
          if (res.ok && res.data.user) {
            const u = { ...res.data.user, password };
            const list = Auth.getUsers().filter(x => x.id !== u.id);
            list.push(u);
            Auth.saveUsers(list);
            Auth.setActiveUserId(u.id);
            await ApiClient.syncUserLearning(u.id);
            updateAuthDisplay();
            closeAuthModal();
            if (u.role === 'admin') { setPage('admin'); showToast(`👑 Chào mừng Giáo viên ${u.name} vào Trang Quản Trị!`); }
            else { renderDashboard(); renderProfile(); showToast(`👋 Chào mừng trở lại, ${u.name}!`); }
          } else {
            showToast('❌ Tên đăng nhập hoặc mật khẩu không chính xác!');
          }
        });
        return false;
      }
      showToast('❌ Tên đăng nhập hoặc mật khẩu không chính xác!');
      return false;
    }
    user.lastLogin = new Date().toISOString();
    this.saveUsers(users);
    this.setActiveUserId(user.id);
    Storage.load();
    if (ApiClient.available) {
      ApiClient.syncUserLearning(user.id).then(() => {
        if (user.role === 'admin') renderAdminPage();
        else { renderDashboard(); renderProfile(); }
      });
    }
    if (user.role === 'admin') {
      setPage('admin');
      showToast(`👑 Chào mừng Giáo viên ${user.name} vào Trang Quản Trị!`);
    } else {
      renderDashboard();
      renderProfile();
      showToast(`👋 Chào mừng trở lại, ${user.name}!`);
    }
    return true;
  },
  logout() {
    const curr = this.getCurrentUser();
    const name = curr ? curr.name : '';
    this.setActiveUserId(null);
    State.progress = {};
    State.srsQueue = [];
    Storage.load(); // tải tiến độ mặc định/khách
    updateAuthDisplay();
    renderDashboard();
    renderProfile();
    showToast(`🚪 Đã đăng xuất khỏi tài khoản ${name}!`);
    setPage('dashboard');
  },
  switchUser(userId) {
    const users = this.getUsers();
    const user = users.find(u => u.id === userId);
    if (!user) return;
    if (user.role === 'admin') {
      showToast('🔒 Chỉ tài khoản Giáo viên có mật khẩu mới đăng nhập được!');
      openAuthModal('login');
      const loginU = document.getElementById('login-username');
      if (loginU) loginU.value = user.username;
      return;
    }
    this.setActiveUserId(userId);
    Storage.load();
    updateAuthDisplay();
    renderDashboard();
    renderProfile();
    showToast(`🔄 Đã chuyển sang học viên: ${user.name}`);
  },
  exportData() {
    const user = this.getCurrentUser();
    const data = {
      version: 'HSK_3.0',
      exportedAt: new Date().toISOString(),
      user: user || { id: 'guest', name: 'Khách', username: 'guest', avatar: '🐼' },
      progress: State.progress,
      srsQueue: State.srsQueue,
      streak: getStreak(),
      quizStats: Storage.getQuizStats()
    };
    return JSON.stringify(data, null, 2);
  },
  importData(jsonString) {
    try {
      const data = JSON.parse(jsonString);
      if (!data || typeof data !== 'object') throw new Error('Dữ liệu không hợp lệ');

      let targetUser = this.getCurrentUser();
      if (!targetUser && data.user && data.user.username) {
        // Tạo tài khoản từ bản sao lưu nếu chưa có
        const users = this.getUsers();
        let existing = users.find(u => u.username === data.user.username);
        if (!existing) {
          existing = {
            id: 'u_' + Date.now(),
            name: data.user.name || 'Học viên',
            username: data.user.username || ('user_' + Date.now()),
            password: data.user.password || '1234',
            avatar: data.user.avatar || '🐼',
            createdAt: new Date().toLocaleDateString('vi-VN')
          };
          users.push(existing);
          this.saveUsers(users);
        }
        this.setActiveUserId(existing.id);
        targetUser = existing;
      }

      if (data.progress) State.progress = data.progress;
      if (data.srsQueue) State.srsQueue = data.srsQueue;
      if (data.streak !== undefined) {
        const uId = targetUser ? targetUser.id : null;
        const key = uId ? `hsk_user_${uId}_streak` : 'hsk_streak';
        localStorage.setItem(key, JSON.stringify({ streak: data.streak, last: new Date().toDateString() }));
      }
      if (data.quizStats) {
        Storage.saveQuizStats(data.quizStats);
      }
      Storage.save();
      updateAuthDisplay();
      renderDashboard();
      renderProfile();
      return true;
    } catch (e) {
      showToast('❌ Mã sao lưu không đúng định dạng!');
      return false;
    }
  }
};

/* ═══════════════════════════════════════════
   PERSISTENCE (ĐỘC LẬP THEO TỪNG HỌC VIÊN)
   ═══════════════════════════════════════════ */
const Storage = {
  getUserPrefix() {
    const id = Auth.getActiveUserId();
    return id ? `hsk_user_${id}_` : 'hsk_';
  },
  save() {
    const prefix = this.getUserPrefix();
    localStorage.setItem(prefix + 'progress', JSON.stringify(State.progress));
    localStorage.setItem(prefix + 'srs', JSON.stringify(State.srsQueue));
    ApiClient.pushProgress();
  },
  load() {
    const prefix = this.getUserPrefix();
    try { State.progress = JSON.parse(localStorage.getItem(prefix + 'progress')) || {}; } catch { State.progress = {}; }
    try { State.srsQueue  = JSON.parse(localStorage.getItem(prefix + 'srs'))      || []; } catch { State.srsQueue = []; }
  },
  getQuizStats() {
    const prefix = this.getUserPrefix();
    try {
      return JSON.parse(localStorage.getItem(prefix + 'quiz_stats')) || { totalQuizzes: 0, totalQuestions: 0, totalScore: 0 };
    } catch {
      return { totalQuizzes: 0, totalQuestions: 0, totalScore: 0 };
    }
  },
  saveQuizStats(stats) {
    const prefix = this.getUserPrefix();
    localStorage.setItem(prefix + 'quiz_stats', JSON.stringify(stats));
  },
  recordQuizResult(score, total) {
    const stats = this.getQuizStats();
    stats.totalQuizzes += 1;
    stats.totalQuestions += total;
    stats.totalScore += score;
    this.saveQuizStats(stats);
    ApiClient.pushQuizResult(score, total);
  }
};

/* ═══════════════════════════════════════════
   CLASSROOM & ASSIGNMENT MANAGEMENT
   ═══════════════════════════════════════════ */
const ClassManager = {
  getAssignments() {
    try {
      return JSON.parse(localStorage.getItem('hsk_class_assignments')) || [];
    } catch {
      return [];
    }
  },
  saveAssignments(list) {
    localStorage.setItem('hsk_class_assignments', JSON.stringify(list));
  },
  addAssignment(item) {
    const list = this.getAssignments();
    list.unshift(item);
    this.saveAssignments(list);
    if (ApiClient.available) {
      ApiClient.request('/api/assignments', { method: 'POST', body: JSON.stringify(item) });
    }
  },
  deleteAssignment(id) {
    let list = this.getAssignments();
    list = list.filter(a => a.id !== id);
    this.saveAssignments(list);
    if (ApiClient.available) {
      ApiClient.request(`/api/assignments/${encodeURIComponent(id)}`, { method: 'DELETE' });
    }
  },
  getAnnouncements() {
    try {
      return JSON.parse(localStorage.getItem('hsk_class_announcements')) || [];
    } catch {
      return [];
    }
  },
  saveAnnouncements(list) {
    localStorage.setItem('hsk_class_announcements', JSON.stringify(list));
  },
  addAnnouncement(item) {
    const list = this.getAnnouncements();
    list.unshift(item);
    this.saveAnnouncements(list);
    if (ApiClient.available) {
      ApiClient.request('/api/announcements', { method: 'POST', body: JSON.stringify(item) });
    }
  },
  deleteAnnouncement(id) {
    let list = this.getAnnouncements();
    list = list.filter(a => a.id !== id);
    this.saveAnnouncements(list);
    if (ApiClient.available) {
      ApiClient.request(`/api/announcements/${encodeURIComponent(id)}`, { method: 'DELETE' });
    }
  },
  checkStudentAssignment(studentId, assignment) {
    const prefix = studentId ? `hsk_user_${studentId}_` : 'hsk_';
    let userProgress = {};
    let userQuizStats = { totalQuizzes: 0, totalQuestions: 0, totalScore: 0 };
    try { userProgress = JSON.parse(localStorage.getItem(prefix + 'progress')) || {}; } catch {}
    try { userQuizStats = JSON.parse(localStorage.getItem(prefix + 'quiz_stats')) || { totalQuizzes: 0, totalQuestions: 0, totalScore: 0 }; } catch {}

    const targetVal = parseInt(assignment.target) || 1;
    let currentVal = 0;

    if (assignment.type === 'learn_words') {
      const words = assignment.level === 'all' ? ALL_WORDS : ALL_WORDS.filter(w => w.level === parseInt(assignment.level));
      currentVal = words.filter(w => userProgress[`${w.level}-${w.id}`] === 'know').length;
    } else if (assignment.type === 'quiz_score') {
      currentVal = userQuizStats.totalQuizzes;
    } else if (assignment.type === 'srs_review') {
      let srsQueue = [];
      try { srsQueue = JSON.parse(localStorage.getItem(prefix + 'srs')) || []; } catch {}
      currentVal = srsQueue.length;
    } else if (assignment.type === 'stroke_practice') {
      currentVal = Object.values(userProgress).filter(v => v === 'know').length;
    }

    const pct = Math.min(100, Math.round((currentVal / targetVal) * 100));
    const isCompleted = currentVal >= targetVal;
    return { currentVal, targetVal, pct, isCompleted };
  },
  getReadNotifs(userId) {
    const key = userId ? `hsk_user_${userId}_read_notifs` : 'hsk_read_notifs';
    try { return JSON.parse(localStorage.getItem(key)) || []; } catch { return []; }
  },
  markNotifRead(userId, notifId) {
    const key = userId ? `hsk_user_${userId}_read_notifs` : 'hsk_read_notifs';
    const list = this.getReadNotifs(userId);
    if (!list.includes(notifId)) {
      list.push(notifId);
      localStorage.setItem(key, JSON.stringify(list));
    }
  },
  markAllNotifsRead(userId) {
    const key = userId ? `hsk_user_${userId}_read_notifs` : 'hsk_read_notifs';
    const all = [...this.getAssignments().map(a => 'asgn_' + a.id), ...this.getAnnouncements().map(a => 'ann_' + a.id)];
    localStorage.setItem(key, JSON.stringify(all));
  },
  exportClassPackage() {
    return JSON.stringify({
      version: 'HSK_CLASS_1.0',
      exportedAt: new Date().toISOString(),
      teacher: 'Cô Phương Thảo',
      assignments: this.getAssignments(),
      announcements: this.getAnnouncements()
    }, null, 2);
  },
  importClassPackage(jsonString) {
    try {
      const data = JSON.parse(jsonString);
      if (!data || (!data.assignments && !data.announcements)) {
        throw new Error('Định dạng không hợp lệ');
      }
      if (Array.isArray(data.assignments)) {
        const curr = this.getAssignments();
        const map = new Map(curr.map(a => [a.id, a]));
        data.assignments.forEach(a => map.set(a.id, a));
        this.saveAssignments(Array.from(map.values()));
      }
      if (Array.isArray(data.announcements)) {
        const curr = this.getAnnouncements();
        const map = new Map(curr.map(a => [a.id, a]));
        data.announcements.forEach(a => map.set(a.id, a));
        this.saveAnnouncements(Array.from(map.values()));
      }
      return true;
    } catch {
      return false;
    }
  },
  seedInitialDataIfEmpty() {
    if (!localStorage.getItem('hsk_class_assignments')) {
      const initialAssignments = [
        {
          id: 'asgn_1',
          title: 'Học thuộc 20 từ vựng cơ bản HSK 1',
          type: 'learn_words',
          level: '1',
          target: 20,
          deadline: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
          desc: 'Các em xem thẻ flashcard HSK 1 và ghi nhớ nghĩa tiếng Việt cùng pinyin nhé!',
          createdAt: new Date().toISOString().slice(0, 10)
        },
        {
          id: 'asgn_2',
          title: 'Hoàn thành 3 bài kiểm tra trắc nghiệm Quiz',
          type: 'quiz_score',
          level: 'all',
          target: 3,
          deadline: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10),
          desc: 'Làm trắc nghiệm để củng cố phản xạ nhận diện chữ Hán và phát âm.',
          createdAt: new Date().toISOString().slice(0, 10)
        }
      ];
      this.saveAssignments(initialAssignments);
    }
    if (!localStorage.getItem('hsk_class_announcements')) {
      const initialAnnouncements = [
        {
          id: 'ann_1',
          title: 'Chào mừng các bạn học viên đến với khóa học Tiếng Trung HSK!',
          tag: '🎉 Sự kiện',
          content: 'Chào mừng các em! Lớp học HSK của cô Phương Thảo đã mở trên web. Các em hãy học đều đặn mỗi ngày từ 15-20 phút và hoàn thành bài tập giao nhé!',
          pinned: true,
          createdAt: new Date().toISOString().slice(0, 10)
        },
        {
          id: 'ann_2',
          title: 'Nhắc nhở ôn tập SRS đều đặn hàng ngày',
          tag: '🔔 Nhắc nhở',
          content: 'Mỗi ngày hãy bấm vào mục "Ôn tập SRS" để ôn lại các từ sắp quên theo thuật toán khoa học. Chúc các em học tốt!',
          pinned: false,
          createdAt: new Date().toISOString().slice(0, 10)
        }
      ];
      this.saveAnnouncements(initialAnnouncements);
    }
    // Seed demo students if no students exist
    try {
      const users = Auth.getUsers();
      const students = users.filter(u => u.role !== 'admin');
      if (students.length === 0) {
        const demoStudents = [
          {
            id: 'u_demo_1',
            name: 'Nguyễn Thu Hà',
            username: 'ha_nguyen',
            password: '123',
            role: 'student',
            avatar: '🌸',
            createdAt: '15/01/2025',
            lastLogin: new Date().toISOString()
          },
          {
            id: 'u_demo_2',
            name: 'Trần Minh Quân',
            username: 'quan_tm',
            password: '123',
            role: 'student',
            avatar: '🐯',
            createdAt: '18/01/2025',
            lastLogin: new Date().toISOString()
          },
          {
            id: 'u_demo_3',
            name: 'Lê Bảo Anh',
            username: 'baoanh_le',
            password: '123',
            role: 'student',
            avatar: '🐼',
            createdAt: '22/01/2025',
            lastLogin: new Date().toISOString()
          }
        ];

        const hsk1Words = typeof getWords === 'function' ? getWords(1) : [];
        if (hsk1Words.length) {
          const prog1 = {};
          hsk1Words.slice(0, 48).forEach(w => { prog1[`1-${w.id}`] = 'know'; });
          localStorage.setItem('hsk_user_u_demo_1_progress', JSON.stringify(prog1));
          localStorage.setItem('hsk_user_u_demo_1_streak', JSON.stringify({ streak: 5, lastDate: new Date().toISOString().slice(0, 10) }));
          localStorage.setItem('hsk_user_u_demo_1_quiz_stats', JSON.stringify({ totalQuizzes: 4, totalQuestions: 40, totalScore: 36 }));

          const prog2 = {};
          hsk1Words.slice(0, 115).forEach(w => { prog2[`1-${w.id}`] = 'know'; });
          localStorage.setItem('hsk_user_u_demo_2_progress', JSON.stringify(prog2));
          localStorage.setItem('hsk_user_u_demo_2_streak', JSON.stringify({ streak: 12, lastDate: new Date().toISOString().slice(0, 10) }));
          localStorage.setItem('hsk_user_u_demo_2_quiz_stats', JSON.stringify({ totalQuizzes: 9, totalQuestions: 90, totalScore: 84 }));

          const prog3 = {};
          hsk1Words.slice(0, 25).forEach(w => { prog3[`1-${w.id}`] = 'know'; });
          localStorage.setItem('hsk_user_u_demo_3_progress', JSON.stringify(prog3));
          localStorage.setItem('hsk_user_u_demo_3_streak', JSON.stringify({ streak: 2, lastDate: new Date().toISOString().slice(0, 10) }));
          localStorage.setItem('hsk_user_u_demo_3_quiz_stats', JSON.stringify({ totalQuizzes: 2, totalQuestions: 20, totalScore: 18 }));
        }

        users.push(...demoStudents);
        Auth.saveUsers(users);
      }
    } catch (e) {
      console.error('Demo students seed error:', e);
    }
  }
};

/* ═══════════════════════════════════════════
   HELPERS
   ═══════════════════════════════════════════ */
function getWords(level = 'all') {
  return level === 'all' ? ALL_WORDS : ALL_WORDS.filter(w => w.level === parseInt(level));
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function progressKey(word) { return `${word.level}-${word.id}`; }

function learnedCount(level) {
  const words = getWords(level);
  return words.filter(w => State.progress[progressKey(w)] === 'know').length;
}

function levelColor(lv) {
  return [
    '',
    '#E53935', // HSK 1
    '#F57C00', // HSK 2
    '#F9A825', // HSK 3
    '#388E3C', // HSK 4
    '#1565C0', // HSK 5
    '#6A1B9A', // HSK 6
    '#C2185B', // HSK 7
    '#00838F', // HSK 8
    '#E65100'  // HSK 9
  ][lv] || '#E53935';
}

function levelName(lv) {
  return `HSK ${lv}`;
}

function speak(text) {
  if (!window.speechSynthesis) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'zh-CN';
  u.rate = 0.85;
  window.speechSynthesis.speak(u);
}

function showToast(msg, ms = 2000) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), ms);
}

function setPage(page, keepCustomWords = false) {
  // BẢO VỆ NGHIÊM NGẶT: Chỉ tài khoản Giáo viên (role: admin) mới được vào trang quản trị
  if (page === 'admin') {
    const user = Auth.getCurrentUser();
    if (!user || user.role !== 'admin') {
      showToast('⛔ Chỉ tài khoản Giáo viên Quản trị mới được quyền vào trang này!');
      if (!user) {
        openAuthModal('login');
      }
      return;
    }
  }

  State.currentPage = page;
  document.querySelectorAll('.nav-item').forEach(el =>
    el.classList.toggle('active', el.dataset.page === page));
  document.querySelectorAll('.page-section').forEach(el =>
    el.classList.toggle('hidden', el.id !== `page-${page}`));
  document.querySelector('.topbar-title').textContent = {
    dashboard: '🏠 Tổng quan',
    flashcard: State.isSRSSession ? '🔁 Ôn tập SRS' : '📚 Flashcard',
    quiz:      '✏️ Kiểm tra',
    dictionary:'🔍 Từ điển',
    strokes:   '✍️ Luyện viết chữ & Bộ thủ',
    srs:       '🔁 Ôn tập SRS',
    profile:   '👤 Hồ sơ học viên',
    admin:     '🛡️ Quản trị lớp học',
  }[page] || '🏠 Tổng quan';
  // init each section
  if (page === 'dashboard')  renderDashboard();
  if (page === 'flashcard' && !keepCustomWords) {
    State.isSRSSession = false;
    initFlashcard();
  }
  if (page === 'quiz')       initQuiz();
  if (page === 'dictionary') renderDictionary();
  if (page === 'strokes')    initStrokes();
  if (page === 'srs')        renderSRS();
  if (page === 'profile')    renderProfile();
  if (page === 'admin')      renderAdmin();
  // close sidebar on mobile
  document.getElementById('sidebar').classList.remove('open');
}

/* ═══════════════════════════════════════════
   DASHBOARD
   ═══════════════════════════════════════════ */
function renderDashboard() {
  const total   = ALL_WORDS.length;
  const learned = Object.values(State.progress).filter(v => v === 'know').length;
  const due     = State.srsQueue.filter(s => new Date(s.nextReview) <= new Date()).length;

  document.getElementById('dash-total').textContent   = total;
  document.getElementById('dash-learned').textContent = learned;
  document.getElementById('dash-due').textContent     = due;
  document.getElementById('dash-streak').textContent  = getStreak();

  renderDashboardAssignments();
  updateNotifBadge();

  const levelsEl = document.getElementById('dash-levels');
  levelsEl.innerHTML = '';
  for (let lv = 1; lv <= 9; lv++) {
    const words  = getWords(lv);
    const cnt    = words.length;
    const done   = learnedCount(lv);
    const pct    = cnt ? Math.round(done / cnt * 100) : 0;
    const title  = levelName(lv);
    levelsEl.innerHTML += `
      <div class="level-card lv${lv}" onclick="selectLevel(${lv})" title="Học ${title}">
        <div class="level-title">${title}</div>
        <div class="level-count">${done}/${cnt} từ</div>
        <div class="level-progress"><div class="level-progress-bar" style="width:${pct}%"></div></div>
        <div class="level-pct">${pct}%</div>
      </div>`;
  }
}

function getStreak() {
  const prefix = Storage.getUserPrefix();
  const data = JSON.parse(localStorage.getItem(prefix + 'streak') || '{"streak":0,"last":""}');
  const today = new Date().toDateString();
  if (data.last === today) return data.streak;
  return data.streak;
}
function bumpStreak() {
  const prefix = Storage.getUserPrefix();
  const data = JSON.parse(localStorage.getItem(prefix + 'streak') || '{"streak":0,"last":""}');
  const today = new Date().toDateString();
  if (data.last === today) return;
  const yest = new Date(); yest.setDate(yest.getDate() - 1);
  data.streak = data.last === yest.toDateString() ? data.streak + 1 : 1;
  data.last = today;
  localStorage.setItem(prefix + 'streak', JSON.stringify(data));
  ApiClient.pushStreak();
}

function selectLevel(lv) {
  State.currentLevel = lv;
  setPage('flashcard');
}

/* ═══════════════════════════════════════════
   FLASHCARD
   ═══════════════════════════════════════════ */
function initFlashcard() {
  let words = getWords(State.currentLevel);
  State.fcWords   = State.fcShuffle ? shuffle(words) : words;
  State.fcIndex   = 0;
  State.fcFlipped = false;
  renderFlashcard();
  updateFCProgress();
}

function renderFlashcard() {
  const words = State.fcWords;
  if (!words.length) {
    document.getElementById('fc-scene').innerHTML =
      '<p class="text-muted" style="text-align:center;padding:40px">Chưa có từ vựng cho cấp độ này.</p>';
    return;
  }
  const idx  = State.fcIndex;
  const word = words[idx];
  const key  = progressKey(word);
  const known = State.progress[key] === 'know';

  document.getElementById('fc-counter').textContent = `${idx + 1} / ${words.length}`;
  document.getElementById('fc-level-label').textContent = State.isSRSSession ? `🔁 Ôn SRS (HSK ${word.level})` : levelName(State.currentLevel === 'all' ? word.level : State.currentLevel);

  // Front face
  document.getElementById('fc-hanzi').textContent    = word.hanzi;
  document.getElementById('fc-pinyin-f').textContent = (State.fcShowPinyin && word.pinyin) ? word.pinyin : '';
  document.getElementById('fc-type-badge').textContent = word.type || '';

  // Back face
  document.getElementById('fc-pinyin-b').textContent  = word.pinyin  || '— chưa có pinyin —';
  document.getElementById('fc-meaning').textContent   = word.meaning || '— chưa có nghĩa —';
  document.getElementById('fc-ex-cn').textContent     = word.example || '';
  document.getElementById('fc-ex-py').textContent     = word.example_pinyin  || '';
  document.getElementById('fc-ex-vn').textContent     = word.example_meaning || '';

  // Reset flip
  const wrap = document.getElementById('fc-card-wrap');
  wrap.classList.toggle('flipped', false);
  State.fcFlipped = false;

  // Known marker
  document.getElementById('btn-know').style.opacity  = known ? '0.5' : '1';

  updateFCProgress();
}

function flipCard() {
  State.fcFlipped = !State.fcFlipped;
  document.getElementById('fc-card-wrap').classList.toggle('flipped', State.fcFlipped);
  if (State.fcFlipped) {
    const word = State.fcWords[State.fcIndex];
    speak(word.hanzi);
  }
}

function updateFCProgress() {
  const total = State.fcWords.length;
  const pct   = total ? ((State.fcIndex / total) * 100) : 0;
  document.getElementById('fc-progress-fill').style.width = pct + '%';
}

function fcNavigate(dir) {
  const total = State.fcWords.length;
  if (!total) return;
  State.fcIndex = (State.fcIndex + dir + total) % total;
  State.fcFlipped = false;
  renderFlashcard();
}

function markWord(result) {
  // result: 'know' | 'again'
  const word = State.fcWords[State.fcIndex];
  if (!word) return;
  State.progress[progressKey(word)] = result;
  if (result === 'know') {
    bumpStreak();
    updateSRS(word, true);
    showToast('✅ Đã thuộc từ này!');
  } else {
    updateSRS(word, false);
    showToast('🔁 Đã thêm vào mục "Cần ôn hôm nay"!');
  }
  Storage.save();
  if (State.fcIndex < State.fcWords.length - 1) {
    fcNavigate(1);
  } else {
    showToast('🎉 Hết thẻ! Bạn đã học xong lượt này.');
    renderFlashcard(); // stay at last card
  }
}

/* ═══════════════════════════════════════════
   SRS — Spaced Repetition (SM-2 simplified)
   ═══════════════════════════════════════════ */
function updateSRS(word, correct) {
  const key   = progressKey(word);
  const now   = Date.now();
  let entry   = State.srsQueue.find(s => s.key === key);

  if (!entry) {
    entry = { key, level: word.level, id: word.id, interval: 1, ease: 2.5, nextReview: now };
    State.srsQueue.push(entry);
  }

  if (correct) {
    entry.interval = Math.max(1, Math.round(entry.interval * entry.ease));
    entry.ease     = Math.min(3.0, entry.ease + 0.1);
    // Thuộc rồi -> Xếp lịch ôn vào các ngày tiếp theo (sau 1 ngày, 3 ngày, 7 ngày...)
    entry.nextReview = now + entry.interval * 24 * 60 * 60 * 1000;
  } else {
    entry.interval = 1;
    entry.ease     = Math.max(1.3, entry.ease - 0.2);
    // Chưa thuộc -> Đưa vào danh sách CẦN ÔN NGAY HÔM NAY!
    entry.nextReview = now - 1000;
  }
  Storage.save();
}

/* ═══════════════════════════════════════════
   QUIZ
   ═══════════════════════════════════════════ */
/* ═══════════════════════════════════════════
   QUIZ SYSTEM
   ═══════════════════════════════════════════ */
function initQuiz() {
  // Đồng bộ cấp độ được chọn hiện tại sang quiz level nếu chưa đặt
  if (State.currentLevel !== 'all') {
    State.quizLevel = State.currentLevel;
  }
  // Cập nhật giao diện lobby
  document.querySelectorAll('#quiz-level-options .quiz-pill-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.val === String(State.quizLevel));
  });
  document.querySelectorAll('#quiz-mode-options .quiz-mode-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.mode === State.quizMode);
  });
  document.querySelectorAll('#quiz-count-options .quiz-pill-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.count === String(State.quizTotal));
  });

  document.getElementById('quiz-lobby').classList.remove('hidden');
  document.getElementById('quiz-body').classList.add('hidden');
  document.getElementById('quiz-result').classList.add('hidden');
}

function startQuiz(customWords = null) {
  let pool = customWords || getWords(State.quizLevel);
  if (!pool.length) {
    showToast('Chưa có từ vựng cho cấp độ này!');
    return;
  }
  State.quizWords = shuffle(pool).slice(0, Math.min(State.quizTotal, pool.length));
  State.quizIndex = 0;
  State.quizScore = 0;
  State.quizAnswered = false;
  State.quizHistory = [];
  State.quizWrongWords = [];

  document.getElementById('quiz-lobby').classList.add('hidden');
  document.getElementById('quiz-result').classList.add('hidden');
  document.getElementById('quiz-body').classList.remove('hidden');
  renderQuizQuestion();
}

function renderQuizQuestion() {
  const words = State.quizWords;
  if (!words.length || State.quizIndex >= words.length) {
    showQuizResult();
    return;
  }

  const word = words[State.quizIndex];
  const total = words.length;
  const pct = (State.quizIndex / total) * 100;

  document.getElementById('quiz-progress-fill').style.width = pct + '%';
  document.getElementById('quiz-counter').textContent = `Câu ${State.quizIndex + 1} / ${total}`;
  document.getElementById('quiz-score-badge').textContent = `⭐ ${State.quizScore}`;
  document.getElementById('quiz-feedback').className = 'quiz-feedback';
  document.getElementById('quiz-next-btn').classList.remove('show');
  State.quizAnswered = false;

  const typeLabelEl = document.getElementById('quiz-type-label');
  const hanziEl = document.getElementById('quiz-hanzi');
  const pinyinEl = document.getElementById('quiz-pinyin');
  const audioWrapEl = document.getElementById('quiz-audio-wrap');

  // Lấy các phương án gây nhiễu (distractors)
  const others = ALL_WORDS.filter(w => progressKey(w) !== progressKey(word));
  const poolDistractors = shuffle(others).slice(0, 3);
  const choices = shuffle([word, ...poolDistractors]);

  // Cấu hình giao diện câu hỏi theo chế độ thi
  if (State.quizMode === 'hanzi_to_meaning') {
    typeLabelEl.textContent = `Chọn nghĩa đúng của từ HSK ${word.level}:`;
    hanziEl.textContent = word.hanzi;
    pinyinEl.textContent = word.pinyin || '';
    audioWrapEl.style.display = 'block';
  } else if (State.quizMode === 'meaning_to_hanzi') {
    typeLabelEl.textContent = `Chọn chữ Hán tương ứng với nghĩa:`;
    hanziEl.textContent = word.meaning || '—';
    hanziEl.style.fontSize = '36px';
    pinyinEl.textContent = `Cấp HSK ${word.level}`;
    audioWrapEl.style.display = 'none';
  } else if (State.quizMode === 'hanzi_to_pinyin') {
    typeLabelEl.textContent = `Chọn phiên âm Pinyin đúng:`;
    hanziEl.textContent = word.hanzi;
    pinyinEl.textContent = word.meaning ? `(${word.meaning})` : '';
    audioWrapEl.style.display = 'block';
  } else if (State.quizMode === 'listening') {
    typeLabelEl.textContent = `🔊 Nghe phát âm và chọn từ đúng:`;
    hanziEl.textContent = '🔊 ???';
    pinyinEl.textContent = 'Nhấn nút loa nếu muốn nghe lại';
    audioWrapEl.style.display = 'block';
    // Tự động phát âm khi mở câu hỏi
    setTimeout(() => speak(word.hanzi), 300);
  }

  // Render 4 phương án
  const optWrap = document.getElementById('quiz-options');
  optWrap.innerHTML = '';
  choices.forEach((ch, optIdx) => {
    const btn = document.createElement('button');
    btn.className = 'quiz-option';

    let labelText = '';
    if (State.quizMode === 'hanzi_to_meaning') {
      labelText = ch.meaning || ch.hanzi;
    } else if (State.quizMode === 'meaning_to_hanzi') {
      labelText = `${ch.hanzi}  <span style="font-size:12px;color:var(--brand);margin-left:6px">${ch.pinyin || ''}</span>`;
    } else if (State.quizMode === 'hanzi_to_pinyin') {
      labelText = ch.pinyin || ch.hanzi;
    } else if (State.quizMode === 'listening') {
      labelText = `${ch.hanzi}  <span style="font-size:12px;color:var(--text-muted);margin-left:6px">(${ch.meaning || ''})</span>`;
    }

    btn.innerHTML = `<span style="display:inline-block;width:24px;color:var(--text-muted);font-weight:700">${optIdx + 1}.</span> ${labelText}`;
    btn.dataset.key = progressKey(ch);
    btn.dataset.correct = progressKey(ch) === progressKey(word) ? '1' : '0';
    btn.addEventListener('click', () => answerQuiz(btn, word, ch));
    optWrap.appendChild(btn);
  });
}

function answerQuiz(btn, word, chosenWord) {
  if (State.quizAnswered) return;
  State.quizAnswered = true;

  const correct = btn.dataset.correct === '1';
  const fb = document.getElementById('quiz-feedback');

  // Ghi lại lịch sử câu hỏi
  State.quizHistory.push({
    word: word,
    chosen: chosenWord,
    correct: correct
  });

  if (!correct) {
    State.quizWrongWords.push(word);
  }

  // Đổi trạng thái hiển thị các nút đáp án
  document.querySelectorAll('.quiz-option').forEach(b => {
    b.disabled = true;
    if (b.dataset.correct === '1') b.classList.add('correct');
    else if (b === btn) b.classList.add('wrong');
  });

  if (correct) {
    State.quizScore++;
    fb.innerHTML = `✅ <b>Chính xác!</b> <span>${word.hanzi} [${word.pinyin}] : ${word.meaning}</span>`;
    fb.className = 'quiz-feedback correct';
    updateSRS(word, true);
    bumpStreak();
  } else {
    fb.innerHTML = `❌ <b>Chưa đúng!</b> Đáp án chuẩn: <b style="color:var(--text)">${word.hanzi}</b> [${word.pinyin}] : ${word.meaning}`;
    fb.className = 'quiz-feedback wrong';
    updateSRS(word, false);
  }

  State.progress[progressKey(word)] = correct ? 'know' : 'again';
  Storage.save();
  document.getElementById('quiz-next-btn').classList.add('show');
}

function nextQuiz() {
  State.quizIndex++;
  if (State.quizIndex >= State.quizWords.length) {
    showQuizResult();
  } else {
    renderQuizQuestion();
  }
}

function showQuizResult() {
  document.getElementById('quiz-body').classList.add('hidden');
  document.getElementById('quiz-result').classList.remove('hidden');

  const total = State.quizWords.length;
  const score = State.quizScore;
  const pct = total ? Math.round((score / total) * 100) : 0;

  const emoji = pct >= 90 ? '🏆' : pct >= 70 ? '🎉' : pct >= 50 ? '😊' : '💪';
  const msg = pct >= 90 ? 'Xuất Sắc! Đạt Điểm Tuyệt Đối!' : pct >= 70 ? 'Rất Tốt! Bạn Đã Nắm Vững!' : pct >= 50 ? 'Khá Tốt! Cần Luyện Thêm Một Chút!' : 'Hãy Cố Gắng Luyện Tập Lại Nhé!';

  const modeLabels = {
    hanzi_to_meaning: 'Chữ Hán ➔ Nghĩa Tiếng Việt',
    meaning_to_hanzi: 'Nghĩa Tiếng Việt ➔ Chữ Hán',
    hanzi_to_pinyin: 'Chữ Hán ➔ Phiên âm Pinyin',
    listening: 'Luyện nghe phát âm ➔ Chọn từ'
  };
  const modeText = modeLabels[State.quizMode] || 'Trắc nghiệm';
  document.getElementById('result-subtitle').textContent = `Chế độ: ${modeText} — Cấp độ: ${levelName(State.quizLevel)}`;
  document.getElementById('result-score').textContent = score;
  document.getElementById('result-total').textContent = total;
  document.getElementById('result-pct').textContent = pct + '%';

  // Hiển thị danh sách chi tiết các câu đã làm
  const reviewListEl = document.getElementById('quiz-review-list');
  reviewListEl.innerHTML = '';
  State.quizHistory.forEach((item, idx) => {
    const isOk = item.correct;
    reviewListEl.innerHTML += `
      <div class="quiz-review-item ${isOk ? 'correct' : 'wrong'}">
        <div style="display:flex;align-items:center;gap:12px;flex:1">
          <span style="font-weight:800;font-size:16px">${isOk ? '✓' : '✗'}</span>
          <div>
            <div style="font-weight:700;font-size:15px">
              ${item.word.hanzi} <span style="color:var(--brand);font-size:13px">[${item.word.pinyin}]</span>
            </div>
            <div style="font-size:12px;color:var(--text-muted)">
              Nghĩa: <b>${item.word.meaning}</b>
            </div>
          </div>
        </div>
        <button class="tts-btn" onclick="speak('${item.word.hanzi.replace(/'/g,"\\'")}')" title="Nghe phát âm">🔊</button>
      </div>`;
  });

  // Hiện nút luyện lại câu sai nếu có
  const retryBtn = document.getElementById('quiz-retry-wrong');
  if (State.quizWrongWords.length > 0) {
    retryBtn.style.display = 'inline-flex';
    retryBtn.textContent = `⚠️ Ôn lại ${State.quizWrongWords.length} câu sai`;
  } else {
    retryBtn.style.display = 'none';
  }

  // Ghi nhận thống kê bài kiểm tra cho học viên
  Storage.recordQuizResult(score, total);
}

/* ═══════════════════════════════════════════
   DICTIONARY
   ═══════════════════════════════════════════ */
function renderDictionary(query = '', filterLevel = 'all') {
  let words = getWords(filterLevel);
  if (query.trim()) {
    const q = query.trim().toLowerCase();
    words = words.filter(w =>
      w.hanzi.includes(q) ||
      (w.pinyin  && w.pinyin.toLowerCase().includes(q)) ||
      (w.meaning && w.meaning.toLowerCase().includes(q))
    );
  }
  const el = document.getElementById('dict-results');
  if (!words.length) {
    el.innerHTML = `<div class="srs-empty"><div class="srs-empty-icon">🔍</div><div class="srs-empty-text">Không tìm thấy từ nào</div></div>`;
    return;
  }

  // show count
  document.getElementById('dict-count').textContent = `${words.length} từ`;

  el.innerHTML = words.slice(0, 200).map(w => {
    const bg = levelColor(w.level);
    const py  = w.pinyin  || '<span style="color:var(--text-dim);font-style:italic">chưa có pinyin</span>';
    const mn  = w.meaning || '<span style="color:var(--text-dim);font-style:italic">chưa có nghĩa</span>';
    return `
      <div class="dict-item" onclick="dictSpeak('${w.hanzi.replace(/'/g,"\\'")}')">
        <div class="dict-hanzi">${w.hanzi}</div>
        <div class="dict-info">
          <div class="dict-pinyin">${py}</div>
          <div class="dict-meaning">${mn}</div>
          ${w.example ? `<div class="dict-example">${w.example}</div>` : ''}
        </div>
        <div class="dict-badge-wrap">
          <span class="lv-badge" style="background:${bg}">${levelName(w.level)}</span>
          <div style="display:flex;gap:6px">
            <button class="tts-btn" style="padding:6px 10px;font-size:12px" onclick="event.stopPropagation();jumpToStrokePractice('${w.hanzi.replace(/'/g,"\\'")}')" title="Tập viết chữ này">✍️ Viết</button>
            <button class="tts-btn" style="padding:6px 10px;font-size:12px" onclick="event.stopPropagation();speak('${w.hanzi.replace(/'/g,"\\'")}')">🔊</button>
          </div>
        </div>
      </div>`;
  }).join('');

  if (words.length > 200) {
    el.innerHTML += `<div style="text-align:center;padding:16px;color:var(--text-muted);font-size:13px">Đang hiển thị 200/${words.length} kết quả. Hãy thu hẹp tìm kiếm.</div>`;
  }
}

function jumpToStrokePractice(raw) {
  const char = raw.trim().charAt(0);
  setPage('strokes');
  switchStrokeTab('practice');
  loadStrokeChar(char);
}

function dictSpeak(hanzi) { speak(hanzi); }

/* ═══════════════════════════════════════════
   SRS REVIEW
   ═══════════════════════════════════════════ */
function renderSRS() {
  const now = Date.now();
  const due = State.srsQueue.filter(s => new Date(s.nextReview).getTime() <= now);
  const el  = document.getElementById('srs-content');

  if (!due.length) {
    el.innerHTML = `
      <div class="srs-empty">
        <div class="srs-empty-icon">🌟</div>
        <div class="srs-empty-text">Tuyệt vời! Không có từ nào cần ôn hôm nay.</div>
        <div class="srs-empty-sub">Hãy quay lại vào ngày mai hoặc học thêm từ mới.</div>
      </div>`;
    return;
  }

  const dueWords = due.map(s => ALL_WORDS.find(w => progressKey(w) === s.key)).filter(Boolean);
  el.innerHTML = `
    <div class="section-title">📋 ${dueWords.length} từ cần ôn hôm nay</div>
    <div class="quick-actions">
      <button class="action-btn primary" onclick="startSRSSession()">▶ Bắt đầu ôn tập (${dueWords.length} từ)</button>
    </div>
    <div class="srs-queue-list">
      ${dueWords.map(w => {
        const bg = levelColor(w.level);
        return `
        <div class="srs-item" onclick="dictSpeak('${w.hanzi.replace(/'/g,"\\'")}')" style="cursor:pointer">
          <div class="srs-hanzi">${w.hanzi}</div>
          <div class="srs-meta">
            <div style="font-size:15px;font-weight:700;color:var(--brand);margin-bottom:4px">${w.pinyin || ''}</div>
            <div style="font-size:14px;color:var(--text);font-weight:600;margin-bottom:4px">${w.meaning || ''}</div>
            <div class="srs-due">⏰ Cần ôn ngay hôm nay</div>
          </div>
          <div class="dict-badge-wrap">
            <span class="lv-badge" style="background:${bg}">${levelName(w.level)}</span>
            <div style="display:flex;gap:6px">
              <button class="tts-btn" style="padding:6px 10px;font-size:12px;font-weight:700;color:var(--brand);background:#FFF1F2;border-color:#FECDD3" onclick="event.stopPropagation();jumpToStrokePractice('${w.hanzi.replace(/'/g,"\\'")}')" title="Tập viết chữ này">✍️ Viết</button>
              <button class="tts-btn" style="padding:6px 10px;font-size:12px" onclick="event.stopPropagation();speak('${w.hanzi.replace(/'/g,"\\'")}')" title="Nghe phát âm">🔊</button>
            </div>
          </div>
        </div>`;
      }).join('')}
    </div>`;
}

function startSRSSession() {
  const now = Date.now();
  const dueKeys = State.srsQueue
    .filter(s => new Date(s.nextReview).getTime() <= now)
    .map(s => s.key);
  const dueWords = ALL_WORDS.filter(w => dueKeys.includes(progressKey(w)));
  if (!dueWords.length) {
    showToast('🌟 Bạn không có từ nào cần ôn hôm nay!');
    return;
  }
  State.isSRSSession = true;
  State.fcWords   = shuffle(dueWords);
  State.fcIndex   = 0;
  State.fcFlipped = false;
  setPage('flashcard', true);
  renderFlashcard();
  updateFCProgress();
  showToast(`🔁 Bắt đầu ôn tập ${dueWords.length} từ cần nhớ hôm nay!`);
}

/* ═══════════════════════════════════════════
   STROKE WRITER & RADICALS MODULE
   ═══════════════════════════════════════════ */
let currentWriterInstance = null;
let canvasCtx = null;
let isDrawingOnCanvas = false;
let currentDrawColor = '#0F172A';
let isCanvasInitialized = false;

function initStrokes() {
  // Mặc định nạp chữ hiện tại hoặc chữ '你'
  const char = document.getElementById('stroke-char-input').value.trim() || '你';
  loadStrokeChar(char);
  renderRadicals();
  renderStrokeRules();
  initFreeDrawingCanvas();
}

function switchStrokeTab(tab) {
  document.querySelectorAll('#page-strokes .filter-chip').forEach(b => b.classList.remove('active'));
  document.getElementById(`tab-btn-${tab}`).classList.add('active');

  document.getElementById('stroke-tab-practice').classList.toggle('hidden', tab !== 'practice');
  document.getElementById('stroke-tab-radicals').classList.toggle('hidden', tab !== 'radicals');
  document.getElementById('stroke-tab-rules').classList.toggle('hidden', tab !== 'rules');
}

function loadStrokeChar(rawChar) {
  if (!rawChar) return;
  const char = rawChar.trim().charAt(0);
  document.getElementById('stroke-char-input').value = char;

  // Cập nhật thông tin chữ
  document.getElementById('stroke-info-hanzi').textContent = char;
  const watermark = document.getElementById('canvas-watermark');
  if (watermark) watermark.textContent = char;

  // Tìm thông tin chữ trong ALL_WORDS hoặc RADICALS_DATA
  const foundWord = ALL_WORDS.find(w => w.hanzi === char || w.hanzi.includes(char));
  const foundRadical = (typeof RADICALS_DATA !== 'undefined') ? RADICALS_DATA.find(r => r.radical.includes(char)) : null;

  const py = foundWord ? foundWord.pinyin : (foundRadical ? foundRadical.pinyin : '');
  const mn = foundWord ? foundWord.meaning : (foundRadical ? `${foundRadical.name} — ${foundRadical.meaning}` : '');

  document.getElementById('stroke-info-pinyin').textContent = py || '';
  document.getElementById('stroke-info-meaning').textContent = mn || '—';

  // Khởi tạo Hanzi Writer
  const box = document.getElementById('hanzi-writer-box');
  box.innerHTML = '';

  currentWriterInstance = null;
  if (window.HanziWriter) {
    try {
      currentWriterInstance = HanziWriter.create('hanzi-writer-box', char, {
        width: 250,
        height: 250,
        padding: 15,
        showOutline: true,
        strokeAnimationSpeed: 1.2,
        delayBetweenStrokes: 200,
        strokeColor: '#E11D48',
        outlineColor: '#CBD5E1',
        drawingColor: '#0284C7',
        showHintAfterMisses: 1,
        highlightOnComplete: true,
        charDataLoader: function(c, onComplete, onErr) {
          if (typeof STROKES_CACHE !== 'undefined' && STROKES_CACHE[c]) {
            onComplete(STROKES_CACHE[c]);
            return;
          }
          fetch('https://cdn.jsdelivr.net/npm/hanzi-writer-data@2.0/' + encodeURIComponent(c) + '.json')
            .then(res => {
              if (!res.ok) throw new Error('CDN error');
              return res.json();
            })
            .then(data => {
              if (typeof STROKES_CACHE !== 'undefined') STROKES_CACHE[c] = data;
              onComplete(data);
            })
            .catch(() => {
              fetch('https://unpkg.com/hanzi-writer-data@2.0/' + encodeURIComponent(c) + '.json')
                .then(res => res.json())
                .then(data => {
                  if (typeof STROKES_CACHE !== 'undefined') STROKES_CACHE[c] = data;
                  onComplete(data);
                })
                .catch(err => {
                  if (onErr) onErr(err);
                  renderFallbackStrokeAnimation(c);
                });
            });
        },
        onLoadCharDataError: function() {
          renderFallbackStrokeAnimation(char);
        }
      });

      // Tự động chạy nét sau khi khởi tạo
      setTimeout(() => {
        if (currentWriterInstance) {
          try { currentWriterInstance.animateCharacter(); } catch(e) {}
        }
      }, 200);
    } catch (e) {
      renderFallbackStrokeAnimation(char);
    }
  } else {
    renderFallbackStrokeAnimation(char);
  }

  // Khởi tạo lại canvas vẽ tay
  initFreeDrawingCanvas();
  clearStrokeCanvas();
}

function renderFallbackStrokeAnimation(char) {
  const box = document.getElementById('hanzi-writer-box');
  if (!box) return;
  box.innerHTML = `
    <div style="width:100%;height:100%;display:grid;place-items:center;position:relative">
      <svg viewBox="0 0 200 200" width="220" height="220">
        <text x="50%" y="50%" dominant-baseline="central" text-anchor="middle"
          font-family="'Noto Sans SC', sans-serif" font-size="140" font-weight="900"
          fill="none" stroke="#E11D48" stroke-width="4" stroke-dasharray="800" stroke-dashoffset="800">
          ${char}
          <animate attributeName="stroke-dashoffset" values="800;0" dur="2.5s" repeatCount="indefinite" />
        </text>
        <text x="50%" y="50%" dominant-baseline="central" text-anchor="middle"
          font-family="'Noto Sans SC', sans-serif" font-size="140" font-weight="900"
          fill="#0F172A" opacity="0.12">
          ${char}
        </text>
      </svg>
    </div>
  `;
}

function initFreeDrawingCanvas() {
  const canvas = document.getElementById('stroke-canvas');
  if (!canvas) return;

  canvasCtx = canvas.getContext('2d');
  let isDown = false;
  let lastX = 0;
  let lastY = 0;

  function getPos(e) {
    const rect = canvas.getBoundingClientRect();
    let cx, cy;
    if (e.touches && e.touches.length > 0) {
      cx = e.touches[0].clientX;
      cy = e.touches[0].clientY;
    } else if (e.changedTouches && e.changedTouches.length > 0) {
      cx = e.changedTouches[0].clientX;
      cy = e.changedTouches[0].clientY;
    } else {
      cx = e.clientX;
      cy = e.clientY;
    }
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return {
      x: (cx - rect.left) * scaleX,
      y: (cy - rect.top) * scaleY
    };
  }

  function start(e) {
    e.preventDefault();
    isDown = true;
    const pos = getPos(e);
    lastX = pos.x;
    lastY = pos.y;

    canvasCtx.beginPath();
    canvasCtx.arc(pos.x, pos.y, 4, 0, Math.PI * 2);
    canvasCtx.fillStyle = currentDrawColor;
    canvasCtx.fill();
  }

  function move(e) {
    if (!isDown) return;
    e.preventDefault();
    const pos = getPos(e);

    canvasCtx.beginPath();
    canvasCtx.moveTo(lastX, lastY);
    canvasCtx.lineTo(pos.x, pos.y);
    canvasCtx.strokeStyle = currentDrawColor;
    canvasCtx.lineWidth = 8;
    canvasCtx.lineCap = 'round';
    canvasCtx.lineJoin = 'round';
    canvasCtx.stroke();

    lastX = pos.x;
    lastY = pos.y;
  }

  function end(e) {
    if (isDown) {
      isDown = false;
    }
  }

  canvas.onmousedown = start;
  canvas.onmousemove = move;
  canvas.onmouseup = end;
  canvas.onmouseleave = end;

  canvas.ontouchstart = start;
  canvas.ontouchmove = move;
  canvas.ontouchend = end;
  canvas.ontouchcancel = end;
}

function clearStrokeCanvas() {
  const canvas = document.getElementById('stroke-canvas');
  if (canvas && canvasCtx) {
    canvasCtx.clearRect(0, 0, canvas.width, canvas.height);
  }
}

function setCanvasColor(color) {
  currentDrawColor = color;
  document.querySelectorAll('#stroke-tab-practice .fc-btn').forEach(btn => {
    if (btn.id.startsWith('btn-color-')) {
      btn.classList.remove('active');
    }
  });
  if (color === '#0F172A') document.getElementById('btn-color-black')?.classList.add('active');
  if (color === '#E11D48') document.getElementById('btn-color-red')?.classList.add('active');
  if (color === '#0284C7') document.getElementById('btn-color-blue')?.classList.add('active');
}

function renderRadicals(query = '') {
  if (typeof RADICALS_DATA === 'undefined') return;
  const grid = document.getElementById('radicals-grid');
  if (!grid) return;

  let list = RADICALS_DATA;
  if (query.trim()) {
    const q = query.trim().toLowerCase();
    list = list.filter(r =>
      r.radical.toLowerCase().includes(q) ||
      r.pinyin.toLowerCase().includes(q) ||
      r.name.toLowerCase().includes(q) ||
      r.meaning.toLowerCase().includes(q) ||
      String(r.strokes) === q
    );
  }

  document.getElementById('radical-count').textContent = `${list.length} bộ thủ`;

  grid.innerHTML = list.map(r => `
    <div class="radical-card" onclick="practiceRadical('${r.radical.replace(/'/g,"\\'")}')" title="Nhấn để tập viết bộ ${r.radical}">
      <span class="radical-strokes-badge">${r.strokes} nét</span>
      <div class="radical-char">${r.radical}</div>
      <div class="radical-pinyin">${r.pinyin}</div>
      <div class="radical-name">Bộ ${r.name}</div>
      <div class="radical-meaning">${r.meaning}</div>
    </div>
  `).join('');
}

function practiceRadical(rawRadical) {
  const char = rawRadical.replace(/[()（）]/g, '').trim().charAt(0);
  switchStrokeTab('practice');
  loadStrokeChar(char);
  showToast(`✍️ Đang nạp bộ thủ: ${char}`);
}

function renderStrokeRules() {
  if (typeof STROKE_RULES === 'undefined') return;
  const listEl = document.getElementById('stroke-rules-list');
  if (!listEl) return;

  listEl.innerHTML = STROKE_RULES.map(rule => `
    <div class="stroke-rule-card">
      <div class="rule-title">${rule.rule}</div>
      <div class="rule-desc">${rule.desc}</div>
      <div style="font-size:11px;font-weight:700;color:var(--text-muted);margin-bottom:8px">BẤM VÀO CHỮ ĐỂ TẬP VIẾT:</div>
      <div class="rule-examples">
        ${rule.examples.map(ex => `
          <button class="rule-example-chip" onclick="practiceRuleChar('${ex}')" title="Tập viết chữ ${ex}">${ex}</button>
        `).join('')}
      </div>
    </div>
  `).join('');
}

function practiceRuleChar(char) {
  switchStrokeTab('practice');
  loadStrokeChar(char);
  showToast(`✍️ Đang nạp chữ: ${char}`);
}

/* ═══════════════════════════════════════════
   LEVEL MODAL
   ═══════════════════════════════════════════ */
function openLevelModal() {
  const overlay = document.getElementById('level-modal');
  overlay.classList.add('open');
  // highlight current
  overlay.querySelectorAll('.modal-lv-btn').forEach(btn => {
    const lv = btn.dataset.level;
    btn.classList.toggle('selected', lv === String(State.currentLevel));
  });
}
function closeLevelModal() {
  document.getElementById('level-modal').classList.remove('open');
}
function chooseLevel(lv) {
  State.currentLevel = lv === 'all' ? 'all' : parseInt(lv);
  document.querySelectorAll('.modal-lv-btn').forEach(b => b.classList.toggle('selected', b.dataset.level === lv));
  closeLevelModal();
  updateLevelDisplay();
  // Re-init current page
  if (State.currentPage === 'flashcard') initFlashcard();
  if (State.currentPage === 'quiz')      initQuiz();
  if (State.currentPage === 'dictionary') renderDictionary(document.getElementById('dict-input').value);
}
function updateLevelDisplay() {
  const lv = State.currentLevel;
  document.getElementById('level-label').textContent = lv === 'all' ? 'Tất cả' : levelName(lv);
}

let selectedRegAvatar = '🐼';

function updateAuthDisplay() {
  const user = Auth.getCurrentUser();
  const isTeacher = user && user.role === 'admin';

  const sideNavStudent = document.getElementById('sidebar-nav-student');
  const sideNavTeacher = document.getElementById('sidebar-nav-teacher');
  const logoText = document.getElementById('sidebar-logo-text');
  const logoSub = document.getElementById('sidebar-logo-sub');
  const levelBtn = document.getElementById('level-btn');
  const notifBell = document.getElementById('btn-notif-bell');

  if (isTeacher) {
    if (sideNavStudent) sideNavStudent.classList.add('hidden');
    if (sideNavTeacher) sideNavTeacher.classList.remove('hidden');
    if (logoText) logoText.textContent = 'HSK Quản Trị';
    if (logoSub) logoSub.textContent = 'Cổng Giáo Viên';
    if (levelBtn) levelBtn.classList.add('hidden');
    if (notifBell) notifBell.classList.add('hidden');
  } else {
    if (sideNavStudent) sideNavStudent.classList.remove('hidden');
    if (sideNavTeacher) sideNavTeacher.classList.add('hidden');
    if (logoText) logoText.textContent = 'HSK Learn';
    if (logoSub) logoSub.textContent = 'Học tiếng Trung';
    if (levelBtn) levelBtn.classList.remove('hidden');
    if (notifBell) notifBell.classList.remove('hidden');
  }

  const sideAvatar = document.getElementById('sidebar-avatar');
  const sideName = document.getElementById('sidebar-name');
  const sideSub = document.getElementById('sidebar-sub');
  const topAvatar = document.getElementById('topbar-avatar');
  const topName = document.getElementById('topbar-name');
  const topLogoutBtn = document.getElementById('topbar-logout-btn');
  const sideLogoutBtn = document.getElementById('sidebar-logout-btn');

  if (user) {
    if (topLogoutBtn) {
      topLogoutBtn.classList.remove('hidden');
      topLogoutBtn.textContent = isTeacher ? '🚪 Đăng xuất quản trị' : '🚪 Đăng xuất';
    }
    if (sideLogoutBtn) sideLogoutBtn.classList.remove('hidden');
    if (sideAvatar) sideAvatar.textContent = user.avatar || (isTeacher ? '👑' : '🐼');
    if (sideName) sideName.textContent = user.name;
    if (sideSub) sideSub.textContent = isTeacher ? `Giáo viên Quản trị • @${user.username}` : `Học viên • @${user.username}`;
    if (topAvatar) topAvatar.textContent = user.avatar || (isTeacher ? '👑' : '🐼');
    if (topName) topName.textContent = isTeacher ? 'Cô Phương Thảo (Quản trị)' : user.name;
  } else {
    if (topLogoutBtn) topLogoutBtn.classList.add('hidden');
    if (sideLogoutBtn) sideLogoutBtn.classList.add('hidden');
    if (sideAvatar) sideAvatar.textContent = '👤';
    if (sideName) sideName.textContent = 'Chưa đăng nhập';
    if (sideSub) sideSub.textContent = 'Bấm để đăng nhập / đăng ký';
    if (topAvatar) topAvatar.textContent = '👤';
    if (topName) topName.textContent = 'Đăng nhập';
  }

  updateNotifBadge();
}

function renderProfile() {
  const user = Auth.getCurrentUser();
  const profAvatar = document.getElementById('prof-avatar');
  const profName = document.getElementById('prof-name');
  const profUserBadge = document.getElementById('prof-username-badge');
  const profStatusBadge = document.getElementById('prof-status-badge');
  const profMeta = document.getElementById('prof-meta');
  const authActionBtn = document.getElementById('btn-prof-auth-action');

  const learnedCountAll = Object.values(State.progress).filter(v => v === 'know').length;
  const totalWords = ALL_WORDS.length;
  const totalPct = totalWords ? Math.round(learnedCountAll / totalWords * 100) : 0;
  const now = Date.now();
  const dueCount = State.srsQueue.filter(s => new Date(s.nextReview).getTime() <= now).length;
  const streak = getStreak();
  const quizStats = Storage.getQuizStats();

  document.getElementById('prof-learned-count').textContent = `${learnedCountAll} / ${totalWords}`;
  document.getElementById('prof-progress-pct').textContent = `${totalPct}%`;
  document.getElementById('prof-srs-due').textContent = dueCount;
  document.getElementById('prof-streak').textContent = `${streak} ngày 🔥`;

  if (user) {
    if (profAvatar) profAvatar.textContent = user.avatar || '🐼';
    if (profName) profName.textContent = user.name;
    if (profUserBadge) profUserBadge.textContent = `@${user.username}`;
    if (profStatusBadge) {
      profStatusBadge.textContent = '● Đang hoạt động';
      profStatusBadge.style.background = '#ECFDF5';
      profStatusBadge.style.color = '#059669';
    }
    if (profMeta) profMeta.textContent = `Tham gia: ${user.createdAt || 'Gần đây'} • Đã làm ${quizStats.totalQuizzes} bài test`;
    if (authActionBtn) {
      authActionBtn.textContent = '🚪 Đăng xuất';
      authActionBtn.className = 'action-btn warn';
      authActionBtn.onclick = () => Auth.logout();
    }
  } else {
    if (profAvatar) profAvatar.textContent = '👤';
    if (profName) profName.textContent = 'Học viên Khách';
    if (profUserBadge) profUserBadge.textContent = '@khach';
    if (profStatusBadge) {
      profStatusBadge.textContent = '● Chưa đăng nhập';
      profStatusBadge.style.background = '#FEF3C7';
      profStatusBadge.style.color = '#B45309';
    }
    if (profMeta) profMeta.textContent = 'Đăng ký tài khoản để theo dõi tiến độ học tập riêng biệt';
    if (authActionBtn) {
      authActionBtn.textContent = '🔑 Đăng nhập / Đăng ký';
      authActionBtn.className = 'action-btn primary';
      authActionBtn.onclick = () => openAuthModal('login');
    }
  }

  // 9 Cấp độ HSK thanh tiến độ
  const levelsListEl = document.getElementById('prof-levels-list');
  if (levelsListEl) {
    levelsListEl.innerHTML = '';
    for (let lv = 1; lv <= 9; lv++) {
      const words = getWords(lv);
      const cnt = words.length;
      const done = learnedCount(lv);
      const pct = cnt ? Math.round(done / cnt * 100) : 0;
      const bg = levelColor(lv);
      levelsListEl.innerHTML += `
        <div class="profile-level-row">
          <div class="profile-lv-tag" style="background:${bg}">HSK ${lv}</div>
          <div class="profile-lv-info">
            <div class="profile-lv-text">
              <span>Đã thuộc: <b>${done}/${cnt}</b> từ</span>
              <span style="color:${bg}">${pct}%</span>
            </div>
            <div class="profile-lv-bar-wrap">
              <div class="profile-lv-bar-fill" style="width:${pct}%;background:${bg}"></div>
            </div>
          </div>
          <button class="tts-btn" style="padding:6px 12px;font-size:12px;font-weight:700" onclick="selectLevel(${lv})" title="Học Flashcard HSK ${lv}">Học ngay →</button>
        </div>
      `;
    }
  }

  // Danh sách các học viên trên máy (chỉ hiển thị học viên, bảo mật tài khoản giáo viên)
  const accountsEl = document.getElementById('prof-accounts-list');
  if (accountsEl) {
    const studentUsers = Auth.getUsers().filter(u => u.role !== 'admin');
    if (!studentUsers.length) {
      accountsEl.innerHTML = '<div style="color:var(--text-muted);font-size:13px;grid-column:1/-1;text-align:center;padding:12px">Chưa có tài khoản học viên nào được tạo trên thiết bị này.</div>';
    } else {
      const currId = Auth.getActiveUserId();
      accountsEl.innerHTML = studentUsers.map(u => {
        const isCurrent = u.id === currId;
        return `
          <div class="account-item-card ${isCurrent ? 'current' : ''}" onclick="Auth.switchUser('${u.id}')">
            <div class="user-avatar-badge">${u.avatar || '🐼'}</div>
            <div style="flex:1;min-width:0">
              <div style="font-weight:800;font-size:14px;color:#0F172A">${u.name} ${isCurrent ? '<span style="color:var(--brand);font-size:11px">(Đang học)</span>' : ''}</div>
              <div style="font-size:12px;color:var(--text-muted)">@${u.username}</div>
            </div>
          </div>
        `;
      }).join('');
    }
  }
}

function openAuthOrProfile() {
  const user = Auth.getCurrentUser();
  if (user) {
    if (user.role === 'admin') {
      setPage('admin');
    } else {
      setPage('profile');
    }
  } else {
    openAuthModal('login', 'student');
  }
}

let currentAuthRole = 'student';

function selectAuthRole(role) {
  currentAuthRole = role;
  const btnStudent = document.getElementById('role-btn-student');
  const btnTeacher = document.getElementById('role-btn-teacher');
  const title = document.getElementById('auth-modal-title');
  const subtitle = document.getElementById('auth-modal-subtitle');
  const logo = document.getElementById('auth-modal-logo');
  const hint = document.getElementById('teacher-login-hint');
  const regTab = document.getElementById('tab-auth-register');
  const loginUser = document.getElementById('login-username');

  if (role === 'teacher') {
    if (btnStudent) {
      btnStudent.style.borderColor = 'var(--border)';
      btnStudent.style.background = '#FFFFFF';
      btnStudent.style.color = 'var(--text-secondary)';
      btnStudent.style.fontWeight = '700';
    }
    if (btnTeacher) {
      btnTeacher.style.borderColor = 'var(--brand)';
      btnTeacher.style.background = '#FFF1F2';
      btnTeacher.style.color = 'var(--brand)';
      btnTeacher.style.fontWeight = '800';
    }
    if (title) title.textContent = 'Cổng Đăng Nhập Giáo Viên';
    if (subtitle) subtitle.textContent = 'Trang quản trị lớp học, quản lý học viên và bài tập';
    if (logo) logo.textContent = '🛡️';
    if (hint) hint.classList.remove('hidden');
    if (regTab) regTab.style.display = 'none';
    switchAuthTab('login');
    if (loginUser && !loginUser.value) loginUser.value = 'admin';
  } else {
    if (btnStudent) {
      btnStudent.style.borderColor = 'var(--brand)';
      btnStudent.style.background = '#FFF1F2';
      btnStudent.style.color = 'var(--brand)';
      btnStudent.style.fontWeight = '800';
    }
    if (btnTeacher) {
      btnTeacher.style.borderColor = 'var(--border)';
      btnTeacher.style.background = '#FFFFFF';
      btnTeacher.style.color = 'var(--text-secondary)';
      btnTeacher.style.fontWeight = '700';
    }
    if (title) title.textContent = 'Tài Khoản Học Viên';
    if (subtitle) subtitle.textContent = 'Lưu trữ và theo dõi tiến độ học tiếng Trung riêng biệt';
    if (logo) logo.textContent = '🀄';
    if (hint) hint.classList.add('hidden');
    if (regTab) regTab.style.display = '';
    if (loginUser && loginUser.value === 'admin') loginUser.value = '';
  }
}

function openAuthModal(tab = 'login', role = 'student') {
  const modal = document.getElementById('auth-modal');
  if (!modal) return;
  modal.classList.add('open');
  selectAuthRole(role);
  switchAuthTab(tab);
}

function closeAuthModal() {
  document.getElementById('auth-modal')?.classList.remove('open');
}

function switchAuthTab(tab) {
  document.getElementById('tab-auth-login')?.classList.toggle('active', tab === 'login');
  document.getElementById('tab-auth-register')?.classList.toggle('active', tab === 'register');
  document.getElementById('form-login')?.classList.toggle('hidden', tab !== 'login');
  document.getElementById('form-register')?.classList.toggle('hidden', tab !== 'register');
  const title = document.getElementById('auth-modal-title');
  if (title) {
    if (currentAuthRole === 'teacher') {
      title.textContent = 'Cổng Đăng Nhập Giáo Viên';
    } else {
      title.textContent = tab === 'login' ? 'Đăng Nhập Học Viên' : 'Đăng Ký Học Viên Mới';
    }
  }
}

function handleLoginSubmit(e) {
  e.preventDefault();
  const u = document.getElementById('login-username').value;
  const p = document.getElementById('login-password').value;
  if (Auth.login(u, p)) {
    closeAuthModal();
    const curr = Auth.getCurrentUser();
    if (curr && curr.role === 'admin') {
      setPage('admin');
    } else {
      setPage('dashboard');
    }
  }
}

function handleRegisterSubmit(e) {
  e.preventDefault();
  const name = document.getElementById('reg-name').value;
  const u = document.getElementById('reg-username').value;
  const p = document.getElementById('reg-password').value;
  if (Auth.register(name, u, p, selectedRegAvatar)) {
    closeAuthModal();
    setPage('profile');
  }
}

function switchAdminSubPage(tab) {
  setPage('admin');
  switchAdminTab(tab);
  document.querySelectorAll('#sidebar-nav-teacher .nav-item').forEach(btn => btn.classList.remove('active'));
  document.getElementById(`tnav-${tab}`)?.classList.add('active');
  document.getElementById('sidebar')?.classList.remove('open');
}

function openBackupModal() {
  const modal = document.getElementById('backup-modal');
  if (!modal) return;
  modal.classList.add('open');
  switchBackupTab('export');
  const codeBox = document.getElementById('export-code-box');
  if (codeBox) {
    codeBox.value = Auth.exportData();
  }
}

function closeBackupModal() {
  document.getElementById('backup-modal')?.classList.remove('open');
}

function switchBackupTab(tab) {
  document.getElementById('tab-backup-export')?.classList.toggle('active', tab === 'export');
  document.getElementById('tab-backup-import')?.classList.toggle('active', tab === 'import');
  document.getElementById('panel-backup-export')?.classList.toggle('hidden', tab !== 'export');
  document.getElementById('panel-backup-import')?.classList.toggle('hidden', tab !== 'import');
  if (tab === 'export') {
    const codeBox = document.getElementById('export-code-box');
    if (codeBox) codeBox.value = Auth.exportData();
  }
}

function copyBackupCode() {
  const box = document.getElementById('export-code-box');
  if (!box) return;
  box.select();
  navigator.clipboard.writeText(box.value).then(() => {
    showToast('📋 Đã sao chép mã tiến độ vào bộ nhớ tạm!');
  }).catch(() => {
    document.execCommand('copy');
    showToast('📋 Đã sao chép mã tiến độ!');
  });
}

function downloadBackupFile() {
  const jsonStr = Auth.exportData();
  const user = Auth.getCurrentUser();
  const filename = `hsk_backup_${user ? user.username : 'guest'}_${new Date().toISOString().slice(0,10)}.json`;
  const blob = new Blob([jsonStr], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  showToast('💾 Đã tải file sao lưu về máy!');
}

function handleBackupFileUpload(e) {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (evt) => {
    document.getElementById('import-code-box').value = evt.target.result;
    showToast('📄 Đã nạp nội dung file sao lưu!');
  };
  reader.readAsText(file);
}

function applyBackupImport() {
  const code = document.getElementById('import-code-box').value.trim();
  if (!code) {
    showToast('⚠️ Vui lòng dán mã hoặc chọn file sao lưu!');
    return;
  }
  if (Auth.importData(code)) {
    closeBackupModal();
    showToast('🎉 Khôi phục toàn bộ tiến độ thành công!');
    setPage('profile');
  }
}

/* ═══════════════════════════════════════════
   ADMIN PORTAL & CLASS NOTIFICATIONS
   ═══════════════════════════════════════════ */
function switchAdminTab(tab) {
  ['students', 'assignments', 'announcements'].forEach(t => {
    document.getElementById(`tab-btn-admin-${t}`)?.classList.toggle('active', t === tab);
    document.getElementById(`admin-tab-${t}`)?.classList.toggle('hidden', t !== tab);
    document.getElementById(`tnav-${t}`)?.classList.toggle('active', t === tab);
  });
  if (tab === 'students') renderAdminStudents();
  if (tab === 'assignments') renderAdminAssignments();
  if (tab === 'announcements') renderAdminAnnouncements();
}

function renderAdmin() {
  const users = Auth.getUsers().filter(u => u.role !== 'admin');
  const assignments = ClassManager.getAssignments();
  const announcements = ClassManager.getAnnouncements();

  const totalStudentsEl = document.getElementById('admin-total-students');
  const totalAsgnEl = document.getElementById('admin-total-assignments');
  const totalAnnEl = document.getElementById('admin-total-announcements');
  const avgWordsEl = document.getElementById('admin-avg-words');

  if (totalStudentsEl) totalStudentsEl.textContent = users.length;
  if (totalAsgnEl) totalAsgnEl.textContent = assignments.length;
  if (totalAnnEl) totalAnnEl.textContent = announcements.length;

  let totalWordsLearnedAcrossAll = 0;
  users.forEach(u => {
    try {
      const prog = JSON.parse(localStorage.getItem(`hsk_user_${u.id}_progress`)) || {};
      totalWordsLearnedAcrossAll += Object.values(prog).filter(v => v === 'know').length;
    } catch {}
  });
  const avg = users.length ? Math.round(totalWordsLearnedAcrossAll / users.length) : 0;
  if (avgWordsEl) avgWordsEl.textContent = avg;

  renderAdminStudents();
  renderAdminAssignments();
  renderAdminAnnouncements();
}

function renderAdminStudents() {
  const tbody = document.getElementById('admin-students-tbody');
  const countEl = document.getElementById('admin-student-count');
  const searchInput = document.getElementById('admin-search-student');
  const q = (searchInput?.value || '').trim().toLowerCase();

  const users = Auth.getUsers().filter(u => u.role !== 'admin');
  const filtered = users.filter(u => {
    if (!q) return true;
    return (u.name && u.name.toLowerCase().includes(q)) ||
           (u.username && u.username.toLowerCase().includes(q));
  });

  if (countEl) countEl.textContent = `${filtered.length} học viên`;

  if (!tbody) return;
  if (!filtered.length) {
    tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;padding:24px;color:var(--text-muted)">Không có học viên nào phù hợp.</td></tr>`;
    return;
  }

  const totalWords = ALL_WORDS.length;
  tbody.innerHTML = filtered.map(u => {
    let prog = {};
    let streak = 0;
    let quizStats = { totalQuizzes: 0, totalQuestions: 0, totalScore: 0 };
    try { prog = JSON.parse(localStorage.getItem(`hsk_user_${u.id}_progress`)) || {}; } catch {}
    try {
      const sData = JSON.parse(localStorage.getItem(`hsk_user_${u.id}_streak`) || '{}');
      streak = sData.streak || 0;
    } catch {}
    try { quizStats = JSON.parse(localStorage.getItem(`hsk_user_${u.id}_quiz_stats`)) || quizStats; } catch {}

    const learned = Object.values(prog).filter(v => v === 'know').length;
    const pct = totalWords ? Math.round((learned / totalWords) * 100) : 0;

    return `
      <tr>
        <td>
          <div style="display:flex;align-items:center;gap:10px">
            <span style="font-size:22px">${u.avatar || '🐼'}</span>
            <span style="font-weight:800;color:#0F172A">${u.name}</span>
          </div>
        </td>
        <td><span class="badge" style="background:var(--surface2);color:var(--text)">@${u.username}</span></td>
        <td>${u.createdAt || 'Mới tham gia'}</td>
        <td><b style="color:var(--brand)">${learned}</b> / ${totalWords}</td>
        <td>
          <div style="display:flex;align-items:center;gap:8px">
            <div style="width:60px;height:6px;background:#E2E8F0;border-radius:99px;overflow:hidden">
              <div style="width:${pct}%;height:100%;background:var(--brand);border-radius:99px"></div>
            </div>
            <span style="font-weight:700;font-size:12px">${pct}%</span>
          </div>
        </td>
        <td><b>${quizStats.totalQuizzes}</b> bài</td>
        <td>🔥 <b>${streak}</b> ngày</td>
        <td>
          <div style="display:flex;align-items:center;gap:6px">
            <button class="tts-btn" onclick="viewStudentDetail('${u.id}')" style="padding:6px 10px;font-size:12px;font-weight:700" title="Xem chi tiết tiến độ">🔍 Chi tiết</button>
            <button class="action-btn" onclick="deleteStudentAccount('${u.id}')" style="background:#FFF1F2;color:var(--brand);border:1px solid #FECDD3;padding:6px 10px;font-size:12px" title="Xóa tài khoản học viên">🗑️</button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

function viewStudentDetail(userId) {
  const users = Auth.getUsers();
  const u = users.find(x => x.id === userId);
  if (!u) return;

  let prog = {};
  let streak = 0;
  let quizStats = { totalQuizzes: 0, totalQuestions: 0, totalScore: 0 };
  try { prog = JSON.parse(localStorage.getItem(`hsk_user_${u.id}_progress`)) || {}; } catch {}
  try {
    const sData = JSON.parse(localStorage.getItem(`hsk_user_${u.id}_streak`) || '{}');
    streak = sData.streak || 0;
  } catch {}
  try { quizStats = JSON.parse(localStorage.getItem(`hsk_user_${u.id}_quiz_stats`)) || quizStats; } catch {}

  const learned = Object.values(prog).filter(v => v === 'know').length;
  const totalWords = ALL_WORDS.length;
  const pct = totalWords ? Math.round((learned / totalWords) * 100) : 0;

  const admAvatar = document.getElementById('adm-modal-avatar');
  const admName = document.getElementById('adm-modal-name');
  const admUser = document.getElementById('adm-modal-username');
  const admLearned = document.getElementById('adm-modal-learned');
  const admPct = document.getElementById('adm-modal-pct');
  const admStreak = document.getElementById('adm-modal-streak');

  if (admAvatar) admAvatar.textContent = u.avatar || '🐼';
  if (admName) admName.textContent = u.name;
  if (admUser) admUser.textContent = `@${u.username} • Tham gia: ${u.createdAt || 'Gần đây'} • Đã làm ${quizStats.totalQuizzes} bài kiểm tra`;
  if (admLearned) admLearned.textContent = `${learned}/${totalWords}`;
  if (admPct) admPct.textContent = `${pct}%`;
  if (admStreak) admStreak.textContent = `${streak} ngày 🔥`;

  const levelsListEl = document.getElementById('adm-modal-levels-list');
  if (levelsListEl) {
    levelsListEl.innerHTML = '';
    for (let lv = 1; lv <= 9; lv++) {
      const words = getWords(lv);
      const cnt = words.length;
      const done = words.filter(w => prog[`${w.level}-${w.id}`] === 'know').length;
      const lvPct = cnt ? Math.round((done / cnt) * 100) : 0;
      const bg = levelColor(lv);
      levelsListEl.innerHTML += `
        <div class="profile-level-row" style="padding:10px 14px">
          <div class="profile-lv-tag" style="background:${bg}">HSK ${lv}</div>
          <div class="profile-lv-info">
            <div class="profile-lv-text">
              <span>Đã thuộc: <b>${done}/${cnt}</b> từ</span>
              <span style="color:${bg}">${lvPct}%</span>
            </div>
            <div class="profile-lv-bar-wrap">
              <div class="profile-lv-bar-fill" style="width:${lvPct}%;background:${bg}"></div>
            </div>
          </div>
        </div>
      `;
    }
  }

  document.getElementById('admin-student-modal')?.classList.add('open');
}

function closeAdminStudentModal() {
  document.getElementById('admin-student-modal')?.classList.remove('open');
}

let selectedAdmStudentAvatar = '🐼';

function openCreateStudentModal() {
  document.getElementById('sidebar')?.classList.remove('open');
  const modal = document.getElementById('create-student-modal');
  if (!modal) return;
  document.getElementById('form-create-student')?.reset();
  selectedAdmStudentAvatar = '🐼';
  document.querySelectorAll('#adm-avatar-picker-grid .avatar-opt').forEach((btn, idx) => {
    btn.classList.toggle('active', idx === 0);
  });
  modal.classList.add('open');
}

function closeCreateStudentModal() {
  document.getElementById('create-student-modal')?.classList.remove('open');
}

function handleCreateStudentSubmit(e) {
  e.preventDefault();
  const name = document.getElementById('adm-new-name').value.trim();
  const username = document.getElementById('adm-new-username').value.trim().toLowerCase();
  const password = document.getElementById('adm-new-password').value;
  const avatar = selectedAdmStudentAvatar || '🐼';

  if (!name || !username || !password) {
    showToast('⚠️ Vui lòng điền đủ thông tin học viên!');
    return;
  }

  const users = Auth.getUsers();
  if (users.some(u => u.username.toLowerCase() === username)) {
    showToast('⚠️ Tên đăng nhập này đã được sử dụng!');
    return;
  }

  const newStudent = {
    id: 'u_' + Date.now(),
    name,
    username,
    password,
    role: 'student',
    avatar,
    createdAt: new Date().toLocaleDateString('vi-VN'),
    lastLogin: null
  };

  users.push(newStudent);
  Auth.saveUsers(users);
  closeCreateStudentModal();
  document.getElementById('form-create-student')?.reset();
  renderAdmin();
  showToast(`🎉 Đã thêm thành công học viên ${name}!`);
}

function deleteStudentAccount(userId) {
  const users = Auth.getUsers();
  const u = users.find(x => x.id === userId);
  if (!u) return;
  if (!confirm(`Bạn có chắc chắn muốn xóa tài khoản học viên "${u.name}" (@${u.username}) không?\n\nToàn bộ tiến độ và kết quả làm bài của học viên này sẽ bị xóa vĩnh viễn.`)) {
    return;
  }
  const remaining = users.filter(x => x.id !== userId);
  Auth.saveUsers(remaining);
  try {
    localStorage.removeItem(`hsk_user_${userId}_progress`);
    localStorage.removeItem(`hsk_user_${userId}_srs`);
    localStorage.removeItem(`hsk_user_${userId}_streak`);
    localStorage.removeItem(`hsk_user_${userId}_quiz_stats`);
    localStorage.removeItem(`hsk_user_${userId}_read_notifs`);
  } catch {}
  renderAdmin();
  showToast(`🗑️ Đã xóa tài khoản học viên ${u.name}!`);
}

function renderAdminAssignments() {
  const container = document.getElementById('admin-assignments-list');
  if (!container) return;
  const list = ClassManager.getAssignments();
  if (!list.length) {
    container.innerHTML = `<div style="grid-column:1/-1;text-align:center;padding:28px;color:var(--text-muted);background:var(--surface2);border-radius:var(--radius-sm)">Chưa có bài tập nào được giao. Hãy bấm "Giao Bài Mới" để tạo bài tập cho học viên!</div>`;
    return;
  }
  const typeMap = {
    learn_words: '📖 Học từ vựng',
    quiz_score: '🎯 Điểm thi Quiz',
    srs_review: '🔁 Ôn tập SRS',
    stroke_practice: '✍️ Luyện viết chữ'
  };

  container.innerHTML = list.map(a => {
    return `
      <div class="assignment-card">
        <div>
          <div class="assignment-header">
            <span class="badge" style="background:#FFF1F2;color:var(--brand)">${typeMap[a.type] || a.type}</span>
            <span class="badge" style="background:var(--surface2);color:var(--text-muted)">HSK: ${a.level === 'all' ? 'Tất cả' : a.level}</span>
          </div>
          <div class="assignment-title">${a.title}</div>
          <div class="assignment-meta" style="margin-top:8px">
            <div>🎯 <b>Mục tiêu:</b> ${a.target} ${a.type === 'learn_words' ? 'từ thuộc' : (a.type === 'quiz_score' ? 'bài kiểm tra' : 'lượt')}</div>
            <div>⏰ <b>Hạn nộp:</b> ${a.deadline || 'Không giới hạn'}</div>
            ${a.desc ? `<div style="margin-top:6px;font-style:italic;color:var(--text-secondary)">"${a.desc}"</div>` : ''}
          </div>
        </div>
        <div style="display:flex;justify-content:flex-end;margin-top:12px;border-top:1px solid var(--border);padding-top:10px">
          <button class="action-btn" onclick="deleteAssignment('${a.id}')" style="background:#FFF1F2;color:var(--brand);border:1px solid #FECDD3;padding:6px 12px;font-size:12px">🗑️ Xóa bài này</button>
        </div>
      </div>
    `;
  }).join('');
}

function deleteAssignment(id) {
  if (confirm('Bạn có chắc muốn xóa bài tập này?')) {
    ClassManager.deleteAssignment(id);
    renderAdminAssignments();
    renderDashboardAssignments();
    updateNotifBadge();
    showToast('🗑️ Đã xóa bài tập!');
  }
}

function renderAdminAnnouncements() {
  const container = document.getElementById('admin-announcements-list');
  if (!container) return;
  const list = ClassManager.getAnnouncements();
  if (!list.length) {
    container.innerHTML = `<div style="text-align:center;padding:28px;color:var(--text-muted);background:var(--surface2);border-radius:var(--radius-sm)">Chưa có thông báo nào được đăng. Hãy bấm "Đăng Thông Báo Mới"!</div>`;
    return;
  }

  const sorted = [...list].sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));

  container.innerHTML = sorted.map(ann => {
    return `
      <div class="announcement-card ${ann.pinned ? 'pinned' : ''}">
        <div class="announcement-header">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            ${ann.pinned ? '<span class="badge" style="background:#FFF1F2;color:var(--brand);font-weight:800">📌 Đã ghim</span>' : ''}
            <span class="badge" style="background:var(--surface2);color:var(--text)">${ann.tag || '📢 Thông báo'}</span>
            <span style="font-size:12px;color:var(--text-muted)">${ann.createdAt || ''}</span>
          </div>
          <button class="action-btn" onclick="deleteAnnouncement('${ann.id}')" style="background:#FFF1F2;color:var(--brand);border:1px solid #FECDD3;padding:4px 8px;font-size:11px">🗑️ Xóa</button>
        </div>
        <div class="announcement-title" style="margin-bottom:6px">${ann.title}</div>
        <div class="announcement-body">${ann.content}</div>
      </div>
    `;
  }).join('');
}

function deleteAnnouncement(id) {
  if (confirm('Bạn có chắc muốn xóa thông báo này?')) {
    ClassManager.deleteAnnouncement(id);
    renderAdminAnnouncements();
    updateNotifBadge();
    showToast('🗑️ Đã xóa thông báo!');
  }
}

function openCreateAssignmentModal() {
  document.getElementById('sidebar')?.classList.remove('open');
  const modal = document.getElementById('create-assignment-modal');
  if (!modal) return;
  modal.classList.add('open');
  const d = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  const dlInput = document.getElementById('asgn-deadline');
  if (dlInput && !dlInput.value) dlInput.value = d;
}

function closeCreateAssignmentModal() {
  document.getElementById('create-assignment-modal')?.classList.remove('open');
}

function updateAssignmentTargetLabel() {
  const type = document.getElementById('asgn-type')?.value;
  const label = document.getElementById('asgn-target-label');
  if (!label) return;
  if (type === 'learn_words') label.textContent = 'Mục tiêu (Số từ cần thuộc)';
  else if (type === 'quiz_score') label.textContent = 'Mục tiêu (Số bài kiểm tra đã làm)';
  else if (type === 'srs_review') label.textContent = 'Mục tiêu (Số từ ôn tập SRS)';
  else if (type === 'stroke_practice') label.textContent = 'Mục tiêu (Số chữ luyện viết)';
}

function handleCreateAssignmentSubmit(e) {
  e.preventDefault();
  const title = document.getElementById('asgn-title').value.trim();
  const type = document.getElementById('asgn-type').value;
  const level = document.getElementById('asgn-level').value;
  const target = parseInt(document.getElementById('asgn-target').value) || 1;
  const deadline = document.getElementById('asgn-deadline').value;
  const desc = document.getElementById('asgn-desc').value.trim();

  const newAsgn = {
    id: 'asgn_' + Date.now(),
    title,
    type,
    level,
    target,
    deadline,
    desc,
    createdAt: new Date().toISOString().slice(0, 10)
  };

  ClassManager.addAssignment(newAsgn);
  closeCreateAssignmentModal();
  document.getElementById('form-create-assignment')?.reset();
  renderAdminAssignments();
  renderDashboardAssignments();
  updateNotifBadge();
  switchAdminTab('assignments');
  showToast('🎉 Đã giao bài tập mới thành công!');
}

function openCreateAnnouncementModal() {
  document.getElementById('sidebar')?.classList.remove('open');
  document.getElementById('create-announcement-modal')?.classList.add('open');
}

function closeCreateAnnouncementModal() {
  document.getElementById('create-announcement-modal')?.classList.remove('open');
}

function handleCreateAnnouncementSubmit(e) {
  e.preventDefault();
  const title = document.getElementById('ann-title').value.trim();
  const tag = document.getElementById('ann-tag').value;
  const content = document.getElementById('ann-content').value.trim();
  const pinned = document.getElementById('ann-pinned')?.checked || false;

  const newAnn = {
    id: 'ann_' + Date.now(),
    title,
    tag,
    content,
    pinned,
    createdAt: new Date().toISOString().slice(0, 10)
  };

  ClassManager.addAnnouncement(newAnn);
  closeCreateAnnouncementModal();
  document.getElementById('form-create-announcement')?.reset();
  renderAdminAnnouncements();
  updateNotifBadge();
  switchAdminTab('announcements');
  showToast('📢 Đã đăng thông báo mới!');
}

function openClassExportModal() {
  document.getElementById('sidebar')?.classList.remove('open');
  const modal = document.getElementById('class-sync-modal');
  if (!modal) return;
  modal.classList.add('open');
  switchClassSyncTab('export');
}

function openStudentSyncModal() {
  document.getElementById('sidebar')?.classList.remove('open');
  const modal = document.getElementById('class-sync-modal');
  if (!modal) return;
  modal.classList.add('open');
  switchClassSyncTab('import');
}

function closeClassSyncModal() {
  document.getElementById('class-sync-modal')?.classList.remove('open');
}

function switchClassSyncTab(tab) {
  document.getElementById('tab-class-export')?.classList.toggle('active', tab === 'export');
  document.getElementById('tab-class-import')?.classList.toggle('active', tab === 'import');
  document.getElementById('panel-class-export')?.classList.toggle('hidden', tab !== 'export');
  document.getElementById('panel-class-import')?.classList.toggle('hidden', tab !== 'import');
  if (tab === 'export') {
    const box = document.getElementById('class-export-box');
    if (box) box.value = ClassManager.exportClassPackage();
  }
}

function copyClassExportCode() {
  const box = document.getElementById('class-export-box');
  if (!box) return;
  box.select();
  navigator.clipboard.writeText(box.value).then(() => {
    showToast('📋 Đã sao chép mã gói lớp học!');
  }).catch(() => {
    document.execCommand('copy');
    showToast('📋 Đã sao chép mã gói lớp học!');
  });
}

function downloadClassExportFile() {
  const jsonStr = ClassManager.exportClassPackage();
  const filename = `hsk_class_package_${new Date().toISOString().slice(0, 10)}.json`;
  const blob = new Blob([jsonStr], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  showToast('💾 Đã tải file gói bài tập lớp về máy!');
}

function handleClassFileUpload(e) {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (evt) => {
    const box = document.getElementById('class-import-box');
    if (box) box.value = evt.target.result;
    showToast('📄 Đã nạp file bài tập từ cô giáo!');
  };
  reader.readAsText(file);
}

function applyClassImport() {
  const code = document.getElementById('class-import-box')?.value.trim();
  if (!code) {
    showToast('⚠️ Vui lòng dán mã hoặc chọn file bài tập từ cô!');
    return;
  }
  if (ClassManager.importClassPackage(code)) {
    closeClassSyncModal();
    renderDashboardAssignments();
    updateNotifBadge();
    showToast('🎉 Nhận bài tập & thông báo từ cô thành công!');
  } else {
    showToast('❌ Mã bài tập không đúng định dạng!');
  }
}

function updateNotifBadge() {
  const user = Auth.getCurrentUser();
  const uId = user ? user.id : null;
  const readList = ClassManager.getReadNotifs(uId);

  const assignments = ClassManager.getAssignments();
  const announcements = ClassManager.getAnnouncements();

  let unread = 0;
  assignments.forEach(a => {
    if (!readList.includes('asgn_' + a.id)) unread++;
  });
  announcements.forEach(ann => {
    if (!readList.includes('ann_' + ann.id)) unread++;
  });

  const badge = document.getElementById('notif-badge');
  if (badge) {
    badge.textContent = unread;
    badge.classList.toggle('hidden', unread === 0);
  }
  const unreadText = document.getElementById('notif-unread-text');
  if (unreadText) {
    unreadText.textContent = `${unread} thông báo / bài tập mới`;
  }
}

function openNotifModal() {
  const modal = document.getElementById('notif-modal');
  if (!modal) return;
  modal.classList.add('open');

  const container = document.getElementById('notif-list-container');
  if (!container) return;

  const user = Auth.getCurrentUser();
  const uId = user ? user.id : null;
  const readList = ClassManager.getReadNotifs(uId);

  const assignments = ClassManager.getAssignments();
  const announcements = ClassManager.getAnnouncements();

  let items = [];
  announcements.forEach(ann => {
    items.push({
      id: 'ann_' + ann.id,
      type: 'announcement',
      title: `${ann.pinned ? '📌 ' : ''}${ann.title}`,
      tag: ann.tag || '📢 Thông báo',
      desc: ann.content,
      time: ann.createdAt || 'Mới đây',
      isUnread: !readList.includes('ann_' + ann.id)
    });
  });
  assignments.forEach(asgn => {
    const status = ClassManager.checkStudentAssignment(uId, asgn);
    items.push({
      id: 'asgn_' + asgn.id,
      type: 'assignment',
      title: `📝 Bài tập: ${asgn.title}`,
      tag: status.isCompleted ? '✅ Đã hoàn thành' : `🎯 Tiến độ: ${status.currentVal}/${status.targetVal}`,
      desc: asgn.desc || `Mục tiêu: Đạt ${asgn.target} • Hạn nộp: ${asgn.deadline || 'Không giới hạn'}`,
      time: `Hạn: ${asgn.deadline || 'Không giới hạn'}`,
      isUnread: !readList.includes('asgn_' + asgn.id)
    });
  });

  if (!items.length) {
    container.innerHTML = `<div style="text-align:center;padding:24px;color:var(--text-muted)">Hiện chưa có thông báo hay bài tập nào.</div>`;
    return;
  }

  container.innerHTML = items.map((item, idx) => {
    const compList = ['bunny', 'cat', 'panda', 'fox', 'shiba', 'chick'];
    const compId = item.title.includes('📌') ? 'panda' : (item.type === 'assignment' ? compList[(idx + 3) % compList.length] : compList[idx % 3]);
    const compObj = STUDY_COMPANIONS.find(c => c.id === compId) || STUDY_COMPANIONS[0];
    return `
      <div class="notif-item ${item.isUnread ? 'unread' : ''}" onclick="ClassManager.markNotifRead('${uId}', '${item.id}'); updateNotifBadge(); this.classList.remove('unread');">
        <div class="notif-item-row">
          <div class="notif-animal-avatar" aria-hidden="true">${compObj.svg}</div>
          <div class="notif-item-body">
            <div class="notif-item-header">
              <div class="notif-item-title">${item.title}</div>
              <span class="badge" style="font-size:10px;background:var(--surface);color:var(--brand)">${item.tag}</span>
            </div>
            <div class="notif-item-desc">${item.desc}</div>
            <div class="notif-item-time" style="margin-top:6px">${item.time}</div>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

function closeNotifModal() {
  document.getElementById('notif-modal')?.classList.remove('open');
}

function markAllNotifsRead() {
  const user = Auth.getCurrentUser();
  const uId = user ? user.id : null;
  ClassManager.markAllNotifsRead(uId);
  document.querySelectorAll('.notif-item').forEach(el => el.classList.remove('unread'));
  updateNotifBadge();
  showToast('✓ Đã đánh dấu đọc toàn bộ thông báo!');
}

function renderDashboardAssignments() {
  const container = document.getElementById('dash-assignments-container');
  if (!container) return;

  const assignments = ClassManager.getAssignments();
  const user = Auth.getCurrentUser();
  const uId = user ? user.id : null;

  if (!assignments.length) {
    container.innerHTML = `<div style="grid-column:1/-1;font-size:13px;color:var(--text-muted);text-align:center;padding:16px">Hiện chưa có bài tập nào cần làm. Hãy tiếp tục luyện tập tự do nhé!</div>`;
    return;
  }

  container.innerHTML = assignments.map(a => {
    const status = ClassManager.checkStudentAssignment(uId, a);
    return `
      <div class="assignment-card ${status.isCompleted ? 'completed' : ''}" style="margin:0">
        <div class="assignment-header">
          <span class="badge" style="${status.isCompleted ? 'background:#ECFDF5;color:#059669' : 'background:#FFF1F2;color:var(--brand)'}">
            ${status.isCompleted ? '✅ Đã hoàn thành' : `⏳ Còn thiếu ${Math.max(0, status.targetVal - status.currentVal)}`}
          </span>
          <span style="font-size:11px;color:var(--text-muted)">Hạn: ${a.deadline || 'Không'}</span>
        </div>
        <div class="assignment-title" style="font-size:14px;margin-bottom:6px">${a.title}</div>
        <div class="assignment-meta" style="margin-bottom:8px">
          <div style="font-size:12px;display:flex;justify-content:space-between">
            <span>Tiến độ của bạn:</span>
            <b>${status.currentVal} / ${status.targetVal} (${status.pct}%)</b>
          </div>
          <div class="assignment-bar-wrap">
            <div class="assignment-bar-fill" style="width:${status.pct}%;background:${status.isCompleted ? '#10B981' : 'var(--brand)'}"></div>
          </div>
          ${a.desc ? `<div style="font-size:11px;color:var(--text-secondary);font-style:italic;margin-top:4px">"${a.desc}"</div>` : ''}
        </div>
        <div style="display:flex;justify-content:flex-end">
          <button class="tts-btn" style="padding:4px 10px;font-size:11px;font-weight:700" onclick="setPage('${a.type === 'quiz_score' ? 'quiz' : (a.type === 'srs_review' ? 'srs' : (a.type === 'stroke_practice' ? 'strokes' : 'flashcard'))}')">Làm bài ngay →</button>
        </div>
      </div>
    `;
  }).join('');
}

/* ═══════════════════════════════════════════
   INIT
   ═══════════════════════════════════════════ */
document.addEventListener('DOMContentLoaded', () => {
  Storage.load();
  ClassManager.seedInitialDataIfEmpty();
  updateAuthDisplay();

  // Nav clicks
  document.querySelectorAll('.nav-item').forEach(el => {
    el.addEventListener('click', () => setPage(el.dataset.page));
  });

  // Hamburger
  document.getElementById('hamburger').addEventListener('click', () => {
    document.getElementById('sidebar').classList.toggle('open');
  });

  // Flashcard — card click to flip
  document.getElementById('fc-card-wrap').addEventListener('click', flipCard);

  // Flashcard controls
  document.getElementById('btn-prev').addEventListener('click',  () => fcNavigate(-1));
  document.getElementById('btn-next').addEventListener('click',  () => fcNavigate(1));
  document.getElementById('btn-shuffle').addEventListener('click', () => {
    State.fcShuffle = !State.fcShuffle;
    document.getElementById('btn-shuffle').classList.toggle('active', State.fcShuffle);
    initFlashcard();
    showToast(State.fcShuffle ? '🔀 Đã bật chế độ ngẫu nhiên' : '📋 Đã tắt ngẫu nhiên');
  });
  document.getElementById('btn-pinyin').addEventListener('click', () => {
    State.fcShowPinyin = !State.fcShowPinyin;
    document.getElementById('btn-pinyin').classList.toggle('active', State.fcShowPinyin);
    renderFlashcard();
  });
  document.getElementById('btn-tts').addEventListener('click', () => {
    const word = State.fcWords[State.fcIndex];
    if (word) speak(word.hanzi);
  });
  document.getElementById('btn-fc-write')?.addEventListener('click', () => {
    const word = State.fcWords[State.fcIndex];
    if (word) jumpToStrokePractice(word.hanzi);
  });

  // Flashcard action buttons
  document.getElementById('btn-again').addEventListener('click', () => markWord('again'));
  document.getElementById('btn-skip').addEventListener('click',  () => fcNavigate(1));
  document.getElementById('btn-know').addEventListener('click',  () => markWord('know'));

  // Quiz Setup Listeners
  document.querySelectorAll('#quiz-level-options .quiz-pill-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#quiz-level-options .quiz-pill-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      State.quizLevel = btn.dataset.val === 'all' ? 'all' : parseInt(btn.dataset.val);
    });
  });

  document.querySelectorAll('#quiz-mode-options .quiz-mode-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#quiz-mode-options .quiz-mode-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      State.quizMode = btn.dataset.mode;
    });
  });

  document.querySelectorAll('#quiz-count-options .quiz-pill-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#quiz-count-options .quiz-pill-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      State.quizTotal = parseInt(btn.dataset.count);
    });
  });

  document.getElementById('btn-start-quiz').addEventListener('click', () => startQuiz());
  document.getElementById('btn-quit-quiz').addEventListener('click', () => initQuiz());
  document.getElementById('quiz-tts-btn').addEventListener('click', () => {
    const word = State.quizWords[State.quizIndex];
    if (word) speak(word.hanzi);
  });
  document.getElementById('quiz-next-btn').addEventListener('click', nextQuiz);
  document.getElementById('quiz-restart').addEventListener('click', initQuiz);
  document.getElementById('quiz-retry-wrong').addEventListener('click', () => {
    if (State.quizWrongWords.length > 0) {
      startQuiz(State.quizWrongWords);
    }
  });

  // Keyboard shortcuts for Quiz (1, 2, 3, 4 to answer, Space/Enter for next)
  document.addEventListener('keydown', (e) => {
    if (State.currentPage !== 'quiz') return;
    if (document.getElementById('quiz-body').classList.contains('hidden')) return;

    if (['1', '2', '3', '4'].includes(e.key) && !State.quizAnswered) {
      const idx = parseInt(e.key) - 1;
      const options = document.querySelectorAll('.quiz-option');
      if (options[idx]) options[idx].click();
    } else if ((e.key === 'Enter' || e.key === ' ') && State.quizAnswered) {
      e.preventDefault();
      nextQuiz();
    }
  });

  // Dictionary search
  const dictInput = document.getElementById('dict-input');
  dictInput.addEventListener('input', () =>
    renderDictionary(dictInput.value, State.dictFilter));

  // Dictionary filter chips
  document.querySelectorAll('.filter-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      State.dictFilter = chip.dataset.level;
      document.querySelectorAll('.filter-chip').forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      renderDictionary(dictInput.value, State.dictFilter);
    });
  });

  // Level modal
  document.getElementById('level-btn').addEventListener('click', openLevelModal);
  document.getElementById('modal-close').addEventListener('click', closeLevelModal);
  document.getElementById('level-modal').addEventListener('click', e => {
    if (e.target === e.currentTarget) closeLevelModal();
  });
  document.querySelectorAll('.modal-lv-btn').forEach(btn => {
    btn.addEventListener('click', () => chooseLevel(btn.dataset.level));
  });

  // Quick action buttons on dashboard
  document.getElementById('dash-btn-fc').addEventListener('click',   () => setPage('flashcard'));
  document.getElementById('dash-btn-quiz').addEventListener('click', () => setPage('quiz'));
  document.getElementById('dash-btn-srs').addEventListener('click',  () => setPage('srs'));
  document.getElementById('dash-btn-reset').addEventListener('click', () => {
    if (confirm('Đặt lại toàn bộ tiến độ học?')) {
      State.progress = {};
      State.srsQueue = [];
      Storage.save();
      ApiClient.pushReset();
      renderDashboard();
      showToast('🔄 Đã đặt lại tiến độ');
    }
  });

  // Stroke Writer Event Listeners
  document.getElementById('btn-load-stroke-char')?.addEventListener('click', () => {
    const input = document.getElementById('stroke-char-input');
    if (input.value.trim()) {
      loadStrokeChar(input.value.trim());
    }
  });

  document.getElementById('stroke-char-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const input = document.getElementById('stroke-char-input');
      if (input.value.trim()) {
        loadStrokeChar(input.value.trim());
      }
    }
  });

  document.getElementById('btn-stroke-tts')?.addEventListener('click', () => {
    const char = document.getElementById('stroke-char-input').value.trim();
    if (char) speak(char);
  });

  document.getElementById('btn-animate-stroke')?.addEventListener('click', () => {
    if (currentWriterInstance) {
      currentWriterInstance.animateCharacter();
    } else {
      const char = document.getElementById('stroke-char-input').value.trim() || '你';
      renderFallbackStrokeAnimation(char);
    }
  });

  document.getElementById('btn-loop-stroke')?.addEventListener('click', () => {
    if (currentWriterInstance) {
      currentWriterInstance.loopCharacterAnimation();
    } else {
      const char = document.getElementById('stroke-char-input').value.trim() || '你';
      renderFallbackStrokeAnimation(char);
    }
  });

  document.getElementById('btn-quiz-stroke')?.addEventListener('click', () => {
    if (currentWriterInstance) {
      showToast('🎯 Hãy dùng chuột hoặc ngón tay vẽ theo từng nét trong khung!');
      currentWriterInstance.quiz({
        onComplete: function() {
          showToast('🎉 Xuất sắc! Bạn đã hoàn thành đúng thứ tự tất cả các nét!');
        }
      });
    } else {
      showToast('✍️ Chế độ đố nét viết đang chuẩn bị dữ liệu!');
    }
  });

  document.getElementById('btn-clear-canvas')?.addEventListener('click', clearStrokeCanvas);

  document.getElementById('btn-toggle-watermark')?.addEventListener('click', () => {
    const wm = document.getElementById('canvas-watermark');
    if (wm) {
      wm.style.display = (wm.style.display === 'none') ? 'grid' : 'none';
      document.getElementById('btn-toggle-watermark').classList.toggle('active', wm.style.display !== 'none');
    }
  });

  document.getElementById('radical-search-input')?.addEventListener('input', (e) => {
    renderRadicals(e.target.value);
  });

  // Avatar picker listener
  document.querySelectorAll('#avatar-picker-grid .avatar-opt').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#avatar-picker-grid .avatar-opt').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      selectedRegAvatar = btn.dataset.avatar;
    });
  });

  // Admin Student Avatar picker listener
  document.querySelectorAll('#adm-avatar-picker-grid .avatar-opt').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#adm-avatar-picker-grid .avatar-opt').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      selectedAdmStudentAvatar = btn.dataset.avatar;
    });
  });

  // Modal overlay click to close
  document.getElementById('auth-modal')?.addEventListener('click', e => {
    if (e.target === e.currentTarget) closeAuthModal();
  });
  document.getElementById('backup-modal')?.addEventListener('click', e => {
    if (e.target === e.currentTarget) closeBackupModal();
  });
  document.getElementById('notif-modal')?.addEventListener('click', e => {
    if (e.target === e.currentTarget) closeNotifModal();
  });
  document.getElementById('create-student-modal')?.addEventListener('click', e => {
    if (e.target === e.currentTarget) closeCreateStudentModal();
  });
  document.getElementById('create-assignment-modal')?.addEventListener('click', e => {
    if (e.target === e.currentTarget) closeCreateAssignmentModal();
  });
  document.getElementById('create-announcement-modal')?.addEventListener('click', e => {
    if (e.target === e.currentTarget) closeCreateAnnouncementModal();
  });
  document.getElementById('admin-student-modal')?.addEventListener('click', e => {
    if (e.target === e.currentTarget) closeAdminStudentModal();
  });
  document.getElementById('class-sync-modal')?.addEventListener('click', e => {
    if (e.target === e.currentTarget) closeClassSyncModal();
  });

  // Default page
  const currUser = Auth.getCurrentUser();
  if (currUser && currUser.role === 'admin') {
    setPage('admin');
  } else {
    setPage('dashboard');
  }
  updateLevelDisplay();

  // Sync with SQLite Backend API on startup
  ApiClient.syncFromServer().then(synced => {
    if (!synced) return;
    updateAuthDisplay();
    const active = Auth.getCurrentUser();
    if (active && active.role === 'admin') {
      renderAdminPage();
    } else {
      renderDashboard();
      if (State.currentPage === 'profile') renderProfile();
    }
  });

  // Init Study Companion (Bạn động vật đồng hành)
  CompanionManager.init();

  // Init Interactive Railway Journey Map
  JourneyMap.init();
});

/* ═══════════════════════════════════════════
   INTERACTIVE RAILWAY JOURNEY MAP (Du Hoa Ký)
   ═══════════════════════════════════════════ */
const JOURNEY_STATIONS = [
  {
    lv: 1, city: 'Đông Hưng', cn: '东兴', x: 17.7, y: 74.3,
    desc: 'Chặng bay khởi hành — Làm quen phát âm, chào hỏi và 150+ từ vựng nền tảng.',
    landmark: `<svg viewBox="0 0 32 32"><path d="M4 13 L16 6 L28 13 Z" fill="#c0392b"/><rect x="7" y="13" width="3" height="13" fill="currentColor"/><rect x="22" y="13" width="3" height="13" fill="currentColor"/><path d="M12 26 V19 A4 4 0 0 1 20 19 V26 Z" fill="#d97706"/><rect x="4" y="26" width="24" height="2.5" rx="1" fill="currentColor"/></svg>`
  },
  {
    lv: 2, city: 'Nam Ninh', cn: '南宁', x: 26.8, y: 67.8,
    desc: 'Thành phố Xanh — Giao tiếp sinh hoạt hằng ngày, mua sắm và hỏi đường.',
    landmark: `<svg viewBox="0 0 32 32"><rect x="11" y="7" width="10" height="19" rx="2" fill="currentColor" opacity="0.9"/><rect x="6" y="14" width="5" height="12" rx="1" fill="#10b981"/><rect x="21" y="14" width="5" height="12" rx="1" fill="#10b981"/><line x1="16" y1="3" x2="16" y2="7" stroke="#c0392b" stroke-width="2"/><rect x="13" y="10" width="2" height="2" fill="#fff"/><rect x="17" y="10" width="2" height="2" fill="#fff"/><rect x="13" y="15" width="2" height="2" fill="#fff"/><rect x="17" y="15" width="2" height="2" fill="#fff"/></svg>`
  },
  {
    lv: 3, city: 'Quế Lâm', cn: '桂林', x: 36.2, y: 60.8,
    desc: 'Non nước hữu tình — Mở rộng ngữ pháp, du lịch, thời tiết và sở thích.',
    landmark: `<svg viewBox="0 0 32 32"><path d="M3 25 L10 11 L17 25 Z" fill="#10b981" opacity="0.65"/><path d="M15 25 L22 13 L29 25 Z" fill="#059669" opacity="0.75"/><rect x="13.5" y="10" width="5" height="15" fill="currentColor"/><path d="M11 11 L16 6 L21 11 Z" fill="#d97706"/><path d="M12 16 L20 16" stroke="#fff" stroke-width="1.5"/></svg>`
  },
  {
    lv: 4, city: 'Trùng Khánh', cn: '重庆', x: 41.1, y: 48.9,
    desc: 'Thành phố sương mù — Thảo luận công việc, học tập và văn hóa Trung Hoa.',
    landmark: `<svg viewBox="0 0 32 32"><path d="M5 12 L16 6 L27 12 Z" fill="#c0392b"/><rect x="7" y="12" width="18" height="4.5" fill="currentColor"/><path d="M6 17 L26 17 L24 21 L8 21 Z" fill="#d97706"/><rect x="8" y="21" width="16" height="5" fill="currentColor"/><rect x="11" y="22.5" width="3" height="3.5" fill="#fef3c7"/><rect x="18" y="22.5" width="3" height="3.5" fill="#fef3c7"/></svg>`
  },
  {
    lv: 5, city: 'Thành Đô', cn: '成都', x: 33.5, y: 41.3,
    desc: 'Quê hương gấu trúc — Đọc hiểu đoạn văn dài và diễn đạt quan điểm tự nhiên.',
    landmark: `<svg viewBox="0 0 32 32"><path d="M4 14 Q16 8 28 14 L25 16 L7 16 Z" fill="#c0392b"/><path d="M7 19 Q16 14 25 19 L23 21 L9 21 Z" fill="#d97706"/><rect x="10" y="21" width="12" height="5" fill="currentColor"/><rect x="14" y="22" width="4" height="4" fill="#fef3c7"/></svg>`
  },
  {
    lv: 6, city: 'Tây An', cn: '西安', x: 48.1, y: 33.7,
    desc: 'Cố đô Trường An — Thành ngữ, văn phong trang trọng và tin tức.',
    landmark: `<svg viewBox="0 0 32 32"><rect x="12" y="7" width="8" height="19" fill="currentColor"/><path d="M10 10 L16 4 L22 10 Z" fill="#d97706"/><line x1="10" y1="15" x2="22" y2="15" stroke="#d97706" stroke-width="2"/><line x1="9" y1="20" x2="23" y2="20" stroke="#d97706" stroke-width="2"/><rect x="7" y="25" width="18" height="2.5" fill="currentColor"/></svg>`
  },
  {
    lv: 7, city: 'Hàng Châu', cn: '杭州', x: 67.2, y: 50.4,
    desc: 'Thiên đường Tây Hồ — Từ vựng học thuật và giao tiếp chuyên sâu.',
    landmark: `<svg viewBox="0 0 32 32"><path d="M10 10 L16 4 L22 10 Z" fill="#d97706"/><path d="M9 15 L16 11 L23 15 Z" fill="#c0392b"/><path d="M8 20 L16 16 L24 20 Z" fill="#d97706"/><rect x="11" y="10" width="10" height="15" fill="currentColor" opacity="0.85"/><path d="M4 26 Q16 23 28 26" fill="none" stroke="#38bdf8" stroke-width="2"/></svg>`
  },
  {
    lv: 8, city: 'Thượng Hải', cn: '上海', x: 77.6, y: 47.8,
    desc: 'Đô thị hiện đại — Kinh tế, công nghệ và phản xạ tiếng Trung cao cấp.',
    landmark: `<svg viewBox="0 0 32 32"><line x1="16" y1="3" x2="16" y2="26" stroke="currentColor" stroke-width="2.2"/><line x1="11" y1="26" x2="16" y2="18" stroke="currentColor" stroke-width="2"/><line x1="21" y1="26" x2="16" y2="18" stroke="currentColor" stroke-width="2"/><circle cx="16" cy="11" r="3.5" fill="#c0392b"/><circle cx="16" cy="20" r="4.5" fill="#d97706"/></svg>`
  },
  {
    lv: 9, city: 'Bắc Kinh', cn: '北京', x: 68.9, y: 22.1,
    desc: 'Đích đến Thủ đô — Làm chủ toàn bộ hệ thống HSK 3.0 đỉnh cao!',
    landmark: `<svg viewBox="0 0 32 32"><path d="M6 12 L16 5 L26 12 Z" fill="#1e40af"/><path d="M4 16 L16 11 L28 16 Z" fill="#c0392b"/><rect x="8" y="16" width="16" height="8" fill="#d97706"/><rect x="5" y="24" width="22" height="3" rx="1" fill="currentColor"/></svg>`
  }
];

const JourneyMap = {
  selectedLv: 1,
  scale: 1,
  filterGroup: 'all',
  init() {
    this.renderPins();
    this.selectStation(1);
  },
  renderPins() {
    const wrap = document.getElementById('map-station-pins');
    if (!wrap) return;
    wrap.innerHTML = JOURNEY_STATIONS.map(st => {
      let dimmed = false;
      if (this.filterGroup === '1-3' && st.lv > 3) dimmed = true;
      if (this.filterGroup === '4-6' && (st.lv < 4 || st.lv > 6)) dimmed = true;
      if (this.filterGroup === '7-9' && st.lv < 7) dimmed = true;
      return `
        <button type="button"
          class="station-pin ${st.lv === this.selectedLv ? 'active' : ''} ${dimmed ? 'dimmed' : ''}"
          style="left:${st.x}%;top:${st.y}%"
          onclick="JourneyMap.selectStation(${st.lv})"
          title="Chặng HSK ${st.lv}: ${st.city} (${st.cn})">
          <span class="station-dot">${st.landmark}</span>
          <span class="station-label">${st.city} · HSK ${st.lv}</span>
        </button>`;
    }).join('');
  },
  selectStation(lv) {
    this.selectedLv = lv;
    this.renderPins();
    this.renderStrip();
    const st = JOURNEY_STATIONS.find(s => s.lv === lv) || JOURNEY_STATIONS[0];

    const train = document.getElementById('map-train-marker');
    if (train) {
      train.style.left = `${st.x}%`;
      train.style.top = `${st.y}%`;
    }

    const panel = document.getElementById('station-detail-panel');
    if (!panel) return;
    const words = typeof getWords === 'function' ? getWords(lv) : [];
    const done = typeof learnedCount === 'function' ? learnedCount(lv) : 0;
    const pct = words.length ? Math.round((done / words.length) * 100) : 0;
    const sampleWords = words.slice(0, 4);

    panel.innerHTML = `
      <div class="station-detail-left">
        <div class="station-badge-big">${st.cn}</div>
        <div>
          <div style="font-size:12px;font-weight:800;color:var(--crimson);text-transform:uppercase">Chặng bay ${st.lv} • HSK ${st.lv} (${done}/${words.length} từ — ${pct}%)</div>
          <div style="font-size:18px;font-weight:800;color:var(--pine)">${st.city} (${st.cn})</div>
          <div style="font-size:13px;color:var(--text-secondary);margin-top:2px">${st.desc}</div>
          <div class="station-preview-words">
            ${sampleWords.map(w => `
              <button type="button" class="station-word-chip" onclick="speak('${w.hanzi.replace(/'/g, "\\'")}')" title="Bấm để nghe phát âm">
                <span class="station-word-cn">${w.hanzi}</span>
                <span style="color:var(--crimson);font-weight:700">${w.pinyin || ''}</span>
                <span style="color:var(--text-muted)">${w.meaning || ''}</span>
              </button>
            `).join('')}
          </div>
        </div>
      </div>
      <div class="station-detail-actions">
        <button type="button" class="btn-crimson-pill" onclick="JourneyMap.enterFlashcard(${st.lv})">✈️ Bay vào học Flashcard</button>
        <button type="button" class="btn-mint-pill" onclick="JourneyMap.enterQuiz(${st.lv})">🎯 Thi qua chặng</button>
      </div>
    `;
  },
  renderStrip() {
    const strip = document.getElementById('map-station-cards');
    if (!strip) return;
    strip.innerHTML = JOURNEY_STATIONS.map(st => {
      const words = typeof getWords === 'function' ? getWords(st.lv) : [];
      const done = typeof learnedCount === 'function' ? learnedCount(st.lv) : 0;
      const pct = words.length ? Math.round((done / words.length) * 100) : 0;
      return `
        <div class="station-strip-card ${st.lv === this.selectedLv ? 'active' : ''}" onclick="JourneyMap.selectStation(${st.lv})">
          <div class="station-strip-top">
            <span>CHẶNG ${st.lv} · HSK ${st.lv}</span>
            <span>${pct}%</span>
          </div>
          <div style="display:flex;align-items:center;gap:8px">
            <div style="width:28px;height:28px;flex-shrink:0;color:var(--pine)">${st.landmark}</div>
            <div>
              <div class="station-strip-city">${st.city}</div>
              <div class="station-strip-cn">${st.cn} · ${done}/${words.length} từ</div>
            </div>
          </div>
          <div class="level-progress" style="height:5px"><div class="level-progress-bar" style="width:${pct}%;background:var(--crimson)"></div></div>
        </div>
      `;
    }).join('');
  },
  filter(group, btn) {
    this.filterGroup = group;
    document.querySelectorAll('#map-filters .filter-chip').forEach(b => b.classList.remove('active'));
    if (btn) btn.classList.add('active');
    this.renderPins();
  },
  zoom(delta) {
    this.scale = Math.min(1.6, Math.max(0.85, this.scale + delta));
    const canvas = document.getElementById('journey-map-canvas');
    if (canvas) canvas.style.transform = `scale(${this.scale})`;
  },
  resetZoom() {
    this.scale = 1;
    const canvas = document.getElementById('journey-map-canvas');
    if (canvas) canvas.style.transform = 'scale(1)';
  },
  enterFlashcard(lv) {
    State.currentLevel = lv;
    updateLevelDisplay();
    setPage('flashcard');
  },
  enterQuiz(lv) {
    State.quizLevel = String(lv);
    setPage('quiz');
  }
};

/* ═══════════════════════════════════════════
   STUDY COMPANION MANAGER (Bạn động vật đồng hành)
   ═══════════════════════════════════════════ */
const STUDY_COMPANIONS = [
  {
    id: 'panda',
    name: 'BaoBao',
    emoji: '🐼',
    role: 'Gấu Trúc Chăm Chỉ',
    quote: '一起加油! Cùng BaoBao học thật vui nhé!',
    svg: `<img src="assets/images/companion-panda.jpg" alt="BaoBao Panda" />`
  },
  {
    id: 'cat',
    name: 'Mochi',
    emoji: '🐱',
    role: 'Mèo Hồng Dễ Thương',
    quote: '好棒! Mochi sẽ cùng bạn lật thật nhiều thẻ!',
    svg: `<svg viewBox="0 0 120 120"><defs><radialGradient id="catBg" cx="50%" cy="40%" r="60%"><stop offset="0%" stop-color="#fff8fa"/><stop offset="100%" stop-color="#ffe4ec"/></radialGradient><linearGradient id="catFur" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#ffffff"/><stop offset="100%" stop-color="#fff1f5"/></linearGradient></defs><rect width="120" height="120" rx="28" fill="url(#catBg)"/><path d="M24 52 L28 18 L54 36 Z" fill="#fbcfe8" stroke="#be185d" stroke-width="2.5" stroke-linejoin="round"/><path d="M96 52 L92 18 L66 36 Z" fill="#fbcfe8" stroke="#be185d" stroke-width="2.5" stroke-linejoin="round"/><path d="M30 44 L33 25 L48 36 Z" fill="#f472b6"/><path d="M90 44 L87 25 L72 36 Z" fill="#f472b6"/><ellipse cx="60" cy="68" rx="39" ry="33" fill="url(#catFur)" stroke="#be185d" stroke-width="2.5"/><ellipse cx="44" cy="64" rx="6.5" ry="7.5" fill="#1e293b"/><ellipse cx="76" cy="64" rx="6.5" ry="7.5" fill="#1e293b"/><circle cx="46" cy="61" r="2.6" fill="#fff"/><circle cx="78" cy="61" r="2.6" fill="#fff"/><circle cx="42" cy="67" r="1.3" fill="#fff"/><circle cx="74" cy="67" r="1.3" fill="#fff"/><ellipse cx="30" cy="74" rx="7" ry="4" fill="#fda4af" opacity="0.75"/><ellipse cx="90" cy="74" rx="7" ry="4" fill="#fda4af" opacity="0.75"/><polygon points="56,71 64,71 60,76" fill="#f43f5e"/><path d="M51 79 Q60 85 69 79" fill="none" stroke="#be185d" stroke-width="2.5" stroke-linecap="round"/><path d="M36 96 Q60 106 84 96" fill="none" stroke="#c0392b" stroke-width="6" stroke-linecap="round"/><circle cx="60" cy="102" r="5.5" fill="#fbbf24" stroke="#b45309" stroke-width="1.5"/></svg>`
  },
  {
    id: 'bunny',
    name: 'Thỏ Bông',
    emoji: '🐰',
    role: 'Thỏ Trắng Đáng Yêu',
    quote: '努力学习! Thỏ Bông nhắc bạn ôn SRS đúng giờ!',
    svg: `<svg viewBox="0 0 120 120"><defs><radialGradient id="bunBg" cx="50%" cy="40%" r="60%"><stop offset="0%" stop-color="#ffffff"/><stop offset="100%" stop-color="#e6f4ea"/></radialGradient></defs><rect width="120" height="120" rx="28" fill="url(#bunBg)"/><ellipse cx="42" cy="28" rx="10" ry="23" transform="rotate(-8 42 28)" fill="#fff" stroke="#0f3d38" stroke-width="2.5"/><ellipse cx="42" cy="28" rx="5" ry="14" transform="rotate(-8 42 28)" fill="#fda4af"/><ellipse cx="78" cy="28" rx="10" ry="23" transform="rotate(8 78 28)" fill="#fff" stroke="#0f3d38" stroke-width="2.5"/><ellipse cx="78" cy="28" rx="5" ry="14" transform="rotate(8 78 28)" fill="#fda4af"/><circle cx="60" cy="71" r="35" fill="#fff" stroke="#0f3d38" stroke-width="2.5"/><circle cx="46" cy="66" r="8.5" fill="#fef3c7" fill-opacity="0.5" stroke="#d97706" stroke-width="2"/><circle cx="74" cy="66" r="8.5" fill="#fef3c7" fill-opacity="0.5" stroke="#d97706" stroke-width="2"/><line x1="54.5" y1="66" x2="65.5" y2="66" stroke="#d97706" stroke-width="2"/><circle cx="46" cy="66" r="4.5" fill="#0f3d38"/><circle cx="74" cy="66" r="4.5" fill="#0f3d38"/><circle cx="47.5" cy="64" r="1.8" fill="#fff"/><circle cx="75.5" cy="64" r="1.8" fill="#fff"/><ellipse cx="33" cy="76" rx="6" ry="3.5" fill="#fda4af" opacity="0.8"/><ellipse cx="87" cy="76" rx="6" ry="3.5" fill="#fda4af" opacity="0.8"/><ellipse cx="60" cy="75" rx="3.5" ry="2.5" fill="#c0392b"/><path d="M53 81 Q60 86 67 81" fill="none" stroke="#0f3d38" stroke-width="2.4" stroke-linecap="round"/></svg>`
  },
  {
    id: 'fox',
    name: 'Kitsune',
    emoji: '🦊',
    role: 'Cáo Cam Thông Minh',
    quote: '太聪明了! Học cùng Kitsune siêu nhanh thuộc!',
    svg: `<svg viewBox="0 0 120 120"><defs><radialGradient id="foxBg" cx="50%" cy="40%" r="60%"><stop offset="0%" stop-color="#fffbeb"/><stop offset="100%" stop-color="#fed7aa"/></radialGradient><linearGradient id="foxFur" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#fb923c"/><stop offset="100%" stop-color="#ea580c"/></linearGradient></defs><rect width="120" height="120" rx="28" fill="url(#foxBg)"/><polygon points="22,52 28,16 54,36" fill="url(#foxFur)" stroke="#9a3412" stroke-width="2.5"/><polygon points="98,52 92,16 66,36" fill="url(#foxFur)" stroke="#9a3412" stroke-width="2.5"/><ellipse cx="60" cy="68" rx="40" ry="34" fill="url(#foxFur)" stroke="#9a3412" stroke-width="2.5"/><path d="M23 70 Q60 55 97 70 Q84 100 60 100 Q36 100 23 70Z" fill="#fff7ed"/><ellipse cx="44" cy="64" rx="5.5" ry="6.5" fill="#1e293b"/><ellipse cx="76" cy="64" rx="5.5" ry="6.5" fill="#1e293b"/><circle cx="46" cy="61.5" r="2.2" fill="#fff"/><circle cx="78" cy="61.5" r="2.2" fill="#fff"/><ellipse cx="60" cy="76" rx="4.5" ry="3.2" fill="#1e293b"/><path d="M53 83 Q60 88 67 83" fill="none" stroke="#9a3412" stroke-width="2.5" stroke-linecap="round"/></svg>`
  },
  {
    id: 'shiba',
    name: 'Shiba',
    emoji: '🐶',
    role: 'Cún Vàng Năng Động',
    quote: '真厉害! Cùng Shiba phá đảo bài Quiz thôi!',
    svg: `<svg viewBox="0 0 120 120"><defs><radialGradient id="shibaBg" cx="50%" cy="40%" r="60%"><stop offset="0%" stop-color="#fefce8"/><stop offset="100%" stop-color="#fde68a"/></radialGradient></defs><rect width="120" height="120" rx="28" fill="url(#shibaBg)"/><polygon points="24,48 32,18 52,36" fill="#f59e0b" stroke="#92400e" stroke-width="2.5"/><polygon points="96,48 88,18 68,36" fill="#f59e0b" stroke="#92400e" stroke-width="2.5"/><ellipse cx="60" cy="67" rx="40" ry="34" fill="#fbbf24" stroke="#92400e" stroke-width="2.5"/><ellipse cx="60" cy="77" rx="28" ry="20" fill="#fffbeb"/><ellipse cx="44" cy="61" rx="5.5" ry="6.5" fill="#1e293b"/><ellipse cx="76" cy="61" rx="5.5" ry="6.5" fill="#1e293b"/><circle cx="46" cy="58.5" r="2.2" fill="#fff"/><circle cx="78" cy="58.5" r="2.2" fill="#fff"/><ellipse cx="31" cy="71" rx="6" ry="3.5" fill="#fda4af"/><ellipse cx="89" cy="71" rx="6" ry="3.5" fill="#fda4af"/><ellipse cx="60" cy="71" rx="5" ry="3.5" fill="#1e293b"/><path d="M52 79 Q60 86 68 79" fill="none" stroke="#92400e" stroke-width="2.5" stroke-linecap="round"/><path d="M35 97 L60 107 L85 97" fill="#c0392b"/></svg>`
  },
  {
    id: 'chick',
    name: 'Piyo',
    emoji: '🐥',
    role: 'Vịt Vàng Tươi Tắn',
    quote: '天天向上! Mỗi ngày tiến bộ một chút nha!',
    svg: `<svg viewBox="0 0 120 120"><defs><radialGradient id="chickBg" cx="50%" cy="40%" r="60%"><stop offset="0%" stop-color="#ffffff"/><stop offset="100%" stop-color="#fef08a"/></radialGradient></defs><rect width="120" height="120" rx="28" fill="url(#chickBg)"/><circle cx="60" cy="66" r="37" fill="#fde047" stroke="#a16207" stroke-width="2.5"/><path d="M60 29 Q54 14 64 16 Q72 18 60 29Z" fill="#4ade80" stroke="#15803d" stroke-width="2"/><ellipse cx="44" cy="61" rx="5.5" ry="6.5" fill="#1e293b"/><ellipse cx="76" cy="61" rx="5.5" ry="6.5" fill="#1e293b"/><circle cx="46" cy="58.5" r="2.2" fill="#fff"/><circle cx="78" cy="58.5" r="2.2" fill="#fff"/><ellipse cx="31" cy="71" rx="6.5" ry="3.5" fill="#fda4af"/><ellipse cx="89" cy="71" rx="6.5" ry="3.5" fill="#fda4af"/><polygon points="52,68 68,68 60,78" fill="#f97316" stroke="#c2410c" stroke-width="2" stroke-linejoin="round"/></svg>`
  }
];

const CompanionManager = {
  getId() {
    return localStorage.getItem('hsk_study_companion') || null;
  },
  get() {
    const id = this.getId() || 'panda';
    return STUDY_COMPANIONS.find(c => c.id === id) || STUDY_COMPANIONS[0];
  },
  set(id) {
    localStorage.setItem('hsk_study_companion', id);
    this.render();
  },
  render() {
    const comp = this.get();
    const topIcon = document.getElementById('topbar-companion-icon');
    const topName = document.getElementById('topbar-companion-name');
    if (topIcon) topIcon.innerHTML = comp.svg;
    if (topName) topName.textContent = comp.name;

    const heroWrap = document.getElementById('hero-mascot-wrap');
    const heroKicker = document.getElementById('hero-kicker');
    const heroHeading = document.getElementById('hero-heading');
    const heroSub = document.getElementById('hero-sub');
    if (heroWrap) heroWrap.innerHTML = comp.svg;
    if (heroKicker) heroKicker.textContent = `方草汉语 · Đồng hành cùng ${comp.name}`;
    if (heroHeading) heroHeading.textContent = `Chào bạn! ${comp.name} sẵn sàng học cùng bạn rồi nè!`;
    if (heroSub) heroSub.textContent = comp.quote;

    const fcCorner = document.getElementById('fc-companion-corner');
    if (fcCorner) fcCorner.innerHTML = comp.svg;

    const quizMascot = document.getElementById('quiz-lobby-mascot');
    const quizBadge = document.getElementById('quiz-lobby-badge');
    if (quizMascot) quizMascot.innerHTML = comp.svg;
    if (quizBadge) quizBadge.textContent = `Đấu trường cùng ${comp.name}`;

    const bunnyComp = STUDY_COMPANIONS.find(c => c.id === 'bunny') || comp;
    const teacherBunny = document.getElementById('teacher-bunny-avatar');
    if (teacherBunny) teacherBunny.innerHTML = bunnyComp.svg;

    this.renderGrid();
  },
  renderGrid() {
    const grid = document.getElementById('companion-grid');
    if (!grid) return;
    const activeId = this.get().id;
    grid.innerHTML = STUDY_COMPANIONS.map(c => `
      <div class="companion-card ${c.id === activeId ? 'selected' : ''}" onclick="selectStudyCompanion('${c.id}')">
        <div class="companion-svg-box">${c.svg}</div>
        <div class="companion-name">${c.name}</div>
        <div class="companion-role">${c.role}</div>
        <div class="companion-quote">${c.quote}</div>
      </div>
    `).join('');
  },
  init() {
    this.render();
    document.getElementById('companion-modal')?.addEventListener('click', e => {
      if (e.target === e.currentTarget) closeCompanionModal();
    });
    // Prompt user to choose a companion on their very first visit
    if (!this.getId()) {
      setTimeout(() => openCompanionModal(), 450);
    }
  }
};

function openCompanionModal() {
  CompanionManager.renderGrid();
  document.getElementById('companion-modal')?.classList.add('open');
}

function closeCompanionModal() {
  if (!CompanionManager.getId()) {
    CompanionManager.set('panda');
  }
  document.getElementById('companion-modal')?.classList.remove('open');
}

function selectStudyCompanion(id) {
  CompanionManager.set(id);
  const comp = CompanionManager.get();
  showToast(`${comp.emoji} Bạn đã chọn ${comp.name} làm bạn đồng hành!`);
}
